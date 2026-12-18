import { DEFAULT_VOLUMES, type LipSyncFrame, type StageAudio, type VoicePlayOptions } from "../engine/AudioMixer";
import type { AmbienceBed } from "../types/scenario";
import { BusSnapshotFx } from "../engine/busSnapshot";

/**
 * AudioMixer's playback rules on an OfflineAudioContext, for an offline render (src/render/). The
 * stage and the render loop call the same methods the reader calls on AudioMixer, at the same points
 * on the stage clock; instead of playing, each call schedules sources and gain changes at `now()`.
 * `render()` then mixes the whole part at once. Volumes are the reader's defaults (DEFAULT_VOLUMES);
 * SE and BGM fades are linear ramps, as AudioMixer's stepped `volume` fades approximate. The bus snapshots' reverb
 * is AudioMixer's own (BusSnapshotFx), scheduled on the stage clock.
 *
 * Lip-sync reads the scheduled voice itself: the RMS of the 1024 samples (AudioMixer's analyser
 * fftSize) before the play position, so the mouth follows the same signal the live analyser sees.
 */

const LIP_WINDOW = 1024;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
/** fades that run together (a track's gain and its script volume) are scheduled as ramps this far apart */
const FADE_STEP_SEC = 0.02;

interface Fade {
  from: number;
  to: number;
  start: number;
  dur: number;
}

const fadeAt = (f: Fade | null, fallback: number, t: number) => {
  if (!f) return fallback;
  const k = f.dur <= 0 ? 1 : Math.min(1, Math.max(0, (t - f.start) / f.dur));
  return f.from + (f.to - f.from) * k;
};

interface SeTrack {
  id: string;
  /** "voice": a [ボイス再生] voice, outside the lip-sync (AudioMixer.playScriptVoice) */
  kind: "bed" | "oneshot" | "voice";
  src: AudioBufferSourceNode;
  gain: GainNode;
  /** the script's volume before `volFade` starts (or its result once done) */
  scriptVol: number;
  volFade: Fade | null;
  /** fade multiplier before `fade` starts (or its result once done) */
  g: number;
  fade: Fade | null;
  /** when the source stops (a one-shot's natural end, or a fade-out) */
  endAt: number;
}

interface VoiceState {
  url: string;
  buffer: AudioBuffer;
  src: AudioBufferSourceNode;
  /** context time the source started, and the buffer offset it started from */
  startAt: number;
  offset: number;
  stopAt: number;
}

export class OfflineStoryAudio implements StageAudio {
  readonly ctx: OfflineAudioContext;
  readonly muted = false;
  readonly masterVolume = DEFAULT_VOLUMES.master;
  private voice: VoiceState | null = null;
  private voiceGain: GainNode;
  private seBus: GainNode;
  private busFx: BusSnapshotFx;
  private busSnapshot: string | null = null;
  private bgm: { url: string; src: AudioBufferSourceNode; gain: GainNode } | null = null;
  private bgmScriptVol = 1;
  private bgmFade: Fade | null = null;
  private tracks = new Set<SeTrack>();
  private ambience = new Map<string, SeTrack>();
  private master = DEFAULT_VOLUMES.master;

  constructor(
    lengthSec: number,
    /** the stage clock (seconds since the part started) */
    private readonly now: () => number,
    /** decoded files by URL (decode them with `decode` before rendering starts) */
    private readonly buffers: Map<string, AudioBuffer>,
    sampleRate = 48000
  ) {
    this.ctx = new OfflineAudioContext(2, Math.ceil(lengthSec * sampleRate), sampleRate);
    this.voiceGain = this.ctx.createGain();
    this.voiceGain.gain.value = this.master * DEFAULT_VOLUMES.voice;
    this.voiceGain.connect(this.ctx.destination);
    this.seBus = this.ctx.createGain();
    this.seBus.gain.value = this.master * DEFAULT_VOLUMES.se;
    this.seBus.connect(this.ctx.destination);
    // AudioMixer's reverb: the voices' and SEs' sends, returning into the voice gain and the SE bus
    this.busFx = new BusSnapshotFx(this.ctx, this.voiceGain, this.seBus);
  }

  static async decode(urls: Iterable<string>, sampleRate = 48000): Promise<Map<string, AudioBuffer>> {
    const ctx = new OfflineAudioContext(2, 1, sampleRate);
    const out = new Map<string, AudioBuffer>();
    const queue = [...new Set(urls)];
    // two at a time: many parallel decodes fail now and then (EncodingError) in headless Chromium
    const worker = async () => {
      for (let url = queue.shift(); url; url = queue.shift()) {
        for (let attempt = 0; attempt < 3 && !out.has(url); attempt++) {
          try {
            const r = await fetch(url);
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            out.set(url, await ctx.decodeAudioData(await r.arrayBuffer()));
          } catch (err) {
            if (attempt === 2) console.warn(`[offlineAudio] can't decode ${url}`, err);
          }
        }
      }
    };
    await Promise.all(Array.from({ length: 2 }, worker));
    return out;
  }

  onVolumesChanged(): () => void {
    return () => {}; // the volumes are the defaults throughout
  }

  // ---------------------------------------------------------------- voice (App.tsx's line start)

  playVoice(url: string | null, opts: VoicePlayOptions = {}) {
    const t = this.now();
    const startSec = opts.startSec ?? 0;
    const endSec = opts.endSec ?? null;
    const buffer = url ? this.buffers.get(url) : undefined;
    const v = this.voice;
    // seamlessly continuing into the next sub-clip of the same recording (AudioMixer.playVoice)
    if (v && url === v.url && t < v.stopAt && startSec > 0 && Math.abs(v.offset + (t - v.startAt) - startSec) < 0.45) {
      if (endSec !== null && !opts.autoContinue) this.stopVoiceAt(t + (endSec - startSec));
      return;
    }
    this.stopVoice();
    if (!buffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.voiceGain);
    src.connect(this.busFx.voiceInput);
    src.start(t, startSec);
    this.voice = { url: url!, buffer, src, startAt: t, offset: startSec, stopAt: t + Math.max(0, buffer.duration - startSec) };
    if (endSec !== null && !opts.autoContinue) this.stopVoiceAt(t + (endSec - startSec));
  }

  stopVoice() {
    this.stopVoiceAt(this.now());
  }

  private stopVoiceAt(t: number) {
    const v = this.voice;
    if (!v || t >= v.stopAt) return;
    v.stopAt = Math.max(v.startAt, t);
    v.src.stop(v.stopAt);
  }

  /** [ボイス再生] (AudioMixer.playScriptVoice): cuts the line's voice and any other script voice; no mouth reads it. */
  playScriptVoice(id: string, url: string, scriptVol = 1.0, fadeSec = 0) {
    this.stopVoice();
    this.stopScriptVoice();
    const tr = this.createTrack(id, url, "voice", scriptVol, fadeSec > 0 ? 0 : 1);
    if (tr && fadeSec > 0) this.fadeTrack(tr, 1, fadeSec, false);
  }

  stopScriptVoice() {
    for (const tr of this.tracks) if (tr.kind === "voice" && this.live(tr)) this.fadeTrack(tr, 0, 0, true);
  }

  getLipSync(): LipSyncFrame {
    const t = this.now();
    const v = this.voice;
    if (!v || t < v.startAt || t >= v.stopAt) return { level: 0, vowel: "A" };
    const end = Math.floor((v.offset + (t - v.startAt)) * v.buffer.sampleRate);
    const begin = Math.max(0, end - LIP_WINDOW);
    const chans = Array.from({ length: v.buffer.numberOfChannels }, (_, c) => v.buffer.getChannelData(c));
    let sum = 0;
    for (let i = begin; i < end; i++) {
      let s = 0;
      for (const ch of chans) s += ch[i] ?? 0;
      s /= chans.length; // the analyser hears the mono downmix
      sum += s * s;
    }
    const rms = Math.sqrt(sum / LIP_WINDOW);
    const db = 20 * Math.log10(rms + 1e-8);
    return { level: clamp01((db + 48) / 30), vowel: "A" };
  }

  // ---------------------------------------------------------------- BGM

  prefetchBgm(): Promise<void> {
    return Promise.resolve(); // decoded up front
  }

  private bgmVol(v: number) {
    return this.master * DEFAULT_VOLUMES.bgm * v;
  }

  syncBgm(url: string | null, scriptVolume = 1.0, loop: [number, number] | null = null, fallbackUrl: string | null = null, keepFade = false) {
    const t = this.now();
    if (!(keepFade && this.bgmFade && url === this.bgm?.url && this.bgmFade.to === scriptVolume)) {
      this.bgmFade = null;
      this.bgmScriptVol = scriptVolume;
      if (this.bgm && url === this.bgm.url) {
        this.bgm.gain.gain.cancelScheduledValues(t);
        this.bgm.gain.gain.setValueAtTime(this.bgmVol(scriptVolume), t);
      }
    }
    if (this.bgm && url === this.bgm.url) return;
    if (this.bgm) {
      this.bgm.src.stop(t);
      this.bgm = null;
    }
    if (!url) return;
    let buffer = this.buffers.get(url);
    let points = loop;
    if (!buffer && fallbackUrl) {
      buffer = this.buffers.get(fallbackUrl);
      points = null; // AudioMixer's fallback is <audio loop>: the whole file
    }
    if (!buffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    // BgmLoop: play from the start, then loop the wave's loop region
    const valid = points && points[0] >= 0 && points[1] > points[0] && points[1] <= buffer.duration + 0.01;
    src.loopStart = valid ? points![0] : 0;
    src.loopEnd = valid ? Math.min(points![1], buffer.duration) : buffer.duration;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(this.bgmVol(this.bgmScriptVol), t);
    src.connect(gain).connect(this.ctx.destination);
    src.start(t, 0);
    this.bgm = { url, src, gain };
  }

  /** [BGMボリューム変更] (AudioMixer.fadeBgmVolume): linearly from where it is to `to`, or at once. */
  fadeBgmVolume(to: number, durSec: number) {
    const t = this.now();
    const from = fadeAt(this.bgmFade, this.bgmScriptVol, t);
    this.bgmFade = durSec <= 0.01 ? null : { from, to, start: t, dur: durSec };
    this.bgmScriptVol = to;
    const p = this.bgm?.gain.gain;
    if (!p) return;
    p.cancelScheduledValues(t);
    p.setValueAtTime(this.bgmVol(durSec <= 0.01 ? to : from), t);
    if (durSec > 0.01) p.linearRampToValueAtTime(this.bgmVol(to), t + durSec);
  }

  // ---------------------------------------------------------------- sound effects

  private vol(tr: SeTrack, t: number): number {
    return fadeAt(tr.volFade, tr.scriptVol, t) * fadeAt(tr.fade, tr.g, t);
  }

  /** Re-schedule a track's gain from `t` on: its current value, then its fades (two at once: in short ramps). */
  private applyGain(tr: SeTrack, t: number) {
    const p = tr.gain.gain;
    p.cancelScheduledValues(t);
    p.setValueAtTime(this.vol(tr, t), t);
    const ends = [tr.fade, tr.volFade].filter((f): f is Fade => f !== null).map((f) => f.start + f.dur);
    const end = Math.max(t, ...ends);
    if (end <= t) return;
    const step = tr.fade && tr.volFade ? FADE_STEP_SEC : end - t;
    for (let at = Math.min(end, t + step); ; at = Math.min(end, at + step)) {
      p.linearRampToValueAtTime(this.vol(tr, at), at);
      if (at >= end) break;
    }
  }

  private fadeTrack(tr: SeTrack, to: number, durSec: number, stopAfter: boolean) {
    const t = this.now();
    const from = fadeAt(tr.fade, tr.g, t);
    tr.fade = durSec <= 0.01 ? null : { from, to, start: t, dur: durSec };
    tr.g = to;
    this.applyGain(tr, t);
    if (stopAfter) {
      const at = t + (durSec <= 0.01 ? 0 : durSec);
      if (at < tr.endAt) {
        tr.endAt = at;
        tr.src.stop(at);
      }
    }
  }

  private createTrack(id: string, url: string, kind: SeTrack["kind"], scriptVol: number, startGain: number): SeTrack | null {
    const buffer = this.buffers.get(url);
    if (!buffer) return null;
    const t = this.now();
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = kind === "bed";
    const gain = this.ctx.createGain();
    src.connect(gain);
    // into the voice gain or the SE bus, and that one's reverb send (AudioMixer.createTrack)
    gain.connect(kind === "voice" ? this.voiceGain : this.seBus);
    gain.connect(kind === "voice" ? this.busFx.voiceInput : this.busFx.seInput);
    const tr: SeTrack = { id, kind, src, gain, scriptVol, volFade: null, g: startGain, fade: null, endAt: kind === "bed" ? Infinity : t + buffer.duration };
    gain.gain.setValueAtTime(this.vol(tr, t), t);
    src.start(t);
    this.tracks.add(tr);
    return tr;
  }

  private live(tr: SeTrack): boolean {
    return this.now() < tr.endAt;
  }

  playOneShotSe(id: string, url: string, scriptVol = 1.0, fadeSec = 0) {
    const tr = this.createTrack(id, url, "oneshot", scriptVol, fadeSec > 0 ? 0 : 1);
    if (tr && fadeSec > 0) this.fadeTrack(tr, 1, fadeSec, false);
  }

  stopOneShotSes(fadeSec = 0.12) {
    for (const tr of this.tracks) if (tr.kind === "oneshot" && this.live(tr)) this.fadeTrack(tr, 0, fadeSec, true);
  }

  /** [SEボリューム変更] (AudioMixer.fadeSeVolume): the script volume of every SE with this id. */
  fadeSeVolume(id: string, to: number, durSec: number) {
    const t = this.now();
    for (const tr of this.tracks) {
      if (tr.id !== id || tr.kind === "voice" || !this.live(tr)) continue;
      const from = fadeAt(tr.volFade, tr.scriptVol, t);
      tr.volFade = durSec <= 0.01 ? null : { from, to, start: t, dur: durSec };
      tr.scriptVol = to;
      this.applyGain(tr, t);
    }
  }

  startAmbience(bed: AmbienceBed, fadeSec = 0) {
    const existing = this.ambience.get(bed.id);
    if (existing) {
      existing.scriptVol = bed.volume;
      existing.volFade = null;
      this.fadeTrack(existing, 1, fadeSec, false);
      return;
    }
    const tr = this.createTrack(bed.id, bed.url, "bed", bed.volume, fadeSec > 0 ? 0 : 1);
    if (!tr) return;
    this.ambience.set(bed.id, tr);
    if (fadeSec > 0) this.fadeTrack(tr, 1, fadeSec, false);
  }

  stopAmbience(id: string, fadeSec = 0) {
    const bed = this.ambience.get(id);
    if (bed) {
      this.ambience.delete(id);
      this.fadeTrack(bed, 0, fadeSec, true);
    }
    for (const tr of this.tracks) {
      if (tr.kind === "oneshot" && tr.id === id && this.live(tr)) this.fadeTrack(tr, 0, fadeSec, true);
    }
  }

  syncAmbience(beds: AmbienceBed[], fadeSec = 0.35, skipIds?: Set<string>, keepFades = false) {
    const wanted = new Map(beds.map((b) => [b.id, b]));
    for (const id of Array.from(this.ambience.keys())) {
      if (!wanted.has(id) && !skipIds?.has(id)) this.stopAmbience(id, fadeSec);
    }
    for (const bed of beds) {
      if (skipIds?.has(bed.id)) continue;
      const existing = this.ambience.get(bed.id);
      if (!existing) {
        this.startAmbience(bed, fadeSec);
      } else if (!(keepFades && existing.volFade?.to === bed.volume)) {
        existing.scriptVol = bed.volume;
        existing.volFade = null;
        this.applyGain(existing, this.now());
      }
    }
  }

  /** A movie's soundtrack from `atSec` on the stage clock, at the master level (StoryMovie's: the movie bus has no
   * setting of its own). */
  playMovie(url: string, atSec: number) {
    const buffer = this.buffers.get(url);
    if (!buffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const gain = this.ctx.createGain();
    gain.gain.value = this.master;
    src.connect(gain).connect(this.ctx.destination);
    src.start(Math.max(0, atSec));
  }

  // ---------------------------------------------------------------- DSP bus snapshot

  /** スナップショット設定 / 解除 at the stage clock. (Tails always ring on: a render never jumps lines, and a fresh
   * convolver would replace the old one for the whole offline graph.) */
  setBusSnapshot(name: string | null) {
    if (name === this.busSnapshot) return;
    this.busSnapshot = name;
    this.busFx.apply(name, false, this.now());
  }

  busSnapshotsReady(names: Iterable<string>): Promise<void> {
    return this.busFx.prepare(names);
  }

  /** Mix everything scheduled so far. */
  render(): Promise<AudioBuffer> {
    return this.ctx.startRendering();
  }
}

/** 16-bit PCM WAV of the first `seconds` of a buffer. */
export function encodeWav(buf: AudioBuffer, seconds: number): ArrayBuffer {
  const n = Math.min(buf.length, Math.round(seconds * buf.sampleRate));
  const chans = buf.numberOfChannels;
  const out = new ArrayBuffer(44 + n * chans * 2);
  const dv = new DataView(out);
  const str = (o: number, s: string) => [...s].forEach((c, i) => dv.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF");
  dv.setUint32(4, 36 + n * chans * 2, true);
  str(8, "WAVE");
  str(12, "fmt ");
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true);
  dv.setUint16(22, chans, true);
  dv.setUint32(24, buf.sampleRate, true);
  dv.setUint32(28, buf.sampleRate * chans * 2, true);
  dv.setUint16(32, chans * 2, true);
  dv.setUint16(34, 16, true);
  str(36, "data");
  dv.setUint32(40, n * chans * 2, true);
  const data = Array.from({ length: chans }, (_, c) => buf.getChannelData(c));
  let o = 44;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < chans; c++) {
      dv.setInt16(o, Math.round(Math.max(-1, Math.min(1, data[c][i])) * 32767), true);
      o += 2;
    }
  }
  return out;
}
