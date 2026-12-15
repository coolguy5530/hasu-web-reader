import { DEFAULT_VOLUMES, type LipSyncFrame, type StageAudio, type VoicePlayOptions } from "../engine/AudioMixer";
import type { AmbienceBed } from "../types/scenario";

/**
 * AudioMixer's playback rules on an OfflineAudioContext, for an offline render (src/render/). The
 * stage and the render loop call the same methods the reader calls on AudioMixer, at the same points
 * on the stage clock; instead of playing, each call schedules sources and gain changes at `now()`.
 * `render()` then mixes the whole part at once. Volumes are the reader's defaults (DEFAULT_VOLUMES);
 * SE fades are linear ramps, as AudioMixer's stepped `volume` fades approximate.
 *
 * Lip-sync reads the scheduled voice itself: the RMS of the 1024 samples (AudioMixer's analyser
 * fftSize) before the play position, so the mouth follows the same signal the live analyser sees.
 */

const LIP_WINDOW = 1024;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

interface Fade {
  from: number;
  to: number;
  start: number;
  dur: number;
}

interface SeTrack {
  id: string;
  kind: "bed" | "oneshot";
  src: AudioBufferSourceNode;
  gain: GainNode;
  scriptVol: number;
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
  private voice: VoiceState | null = null;
  private voiceGain: GainNode;
  private bgm: { url: string; src: AudioBufferSourceNode; gain: GainNode } | null = null;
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

  syncBgm(url: string | null, scriptVolume = 1.0, loop: [number, number] | null = null, fallbackUrl: string | null = null) {
    const t = this.now();
    const vol = this.master * DEFAULT_VOLUMES.bgm * scriptVolume;
    if (this.bgm && url === this.bgm.url) {
      this.bgm.gain.gain.setValueAtTime(vol, t);
      return;
    }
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
    gain.gain.setValueAtTime(vol, t);
    src.connect(gain).connect(this.ctx.destination);
    src.start(t, 0);
    this.bgm = { url, src, gain };
  }

  // ---------------------------------------------------------------- sound effects

  private gAt(tr: SeTrack, t: number): number {
    const f = tr.fade;
    if (!f) return tr.g;
    const k = f.dur <= 0 ? 1 : Math.min(1, Math.max(0, (t - f.start) / f.dur));
    return f.from + (f.to - f.from) * k;
  }

  private seVol(tr: SeTrack, g: number): number {
    return this.master * DEFAULT_VOLUMES.se * tr.scriptVol * g;
  }

  /** Re-schedule a track's gain from `t` on (its current value, then any fade still to run). */
  private applyGain(tr: SeTrack, t: number) {
    const p = tr.gain.gain;
    p.cancelScheduledValues(t);
    p.setValueAtTime(this.seVol(tr, this.gAt(tr, t)), t);
    const f = tr.fade;
    if (f && t < f.start + f.dur) p.linearRampToValueAtTime(this.seVol(tr, f.to), f.start + f.dur);
  }

  private fadeTrack(tr: SeTrack, to: number, durSec: number, stopAfter: boolean) {
    const t = this.now();
    const from = this.gAt(tr, t);
    if (durSec <= 0.01) {
      tr.g = to;
      tr.fade = null;
    } else {
      tr.fade = { from, to, start: t, dur: durSec };
      tr.g = to;
    }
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
    src.connect(gain).connect(this.ctx.destination);
    const tr: SeTrack = { id, kind, src, gain, scriptVol, g: startGain, fade: null, endAt: kind === "bed" ? Infinity : t + buffer.duration };
    gain.gain.setValueAtTime(this.seVol(tr, startGain), t);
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

  startAmbience(bed: AmbienceBed, fadeSec = 0) {
    const existing = this.ambience.get(bed.id);
    if (existing) {
      existing.scriptVol = bed.volume;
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

  syncAmbience(beds: AmbienceBed[], fadeSec = 0.35, skipIds?: Set<string>) {
    const wanted = new Map(beds.map((b) => [b.id, b]));
    for (const id of Array.from(this.ambience.keys())) {
      if (!wanted.has(id) && !skipIds?.has(id)) this.stopAmbience(id, fadeSec);
    }
    for (const bed of beds) {
      if (skipIds?.has(bed.id)) continue;
      const existing = this.ambience.get(bed.id);
      if (!existing) {
        this.startAmbience(bed, fadeSec);
      } else if (existing.scriptVol !== bed.volume) {
        existing.scriptVol = bed.volume;
        this.applyGain(existing, this.now());
      }
    }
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
