import type { AmbienceBed } from "../types/scenario";
import { BgmLoop } from "./bgmLoop";
import { BusSnapshotFx, prefetchReverbs } from "./busSnapshot";

export type Vowel = "A" | "I" | "U" | "E" | "O";

export interface VoicePlayOptions {
  startSec?: number;
  endSec?: number | null;
  /** Keep playing past endSec (auto mode: the next line continues the same recording). */
  autoContinue?: boolean;
  /** The line's voice (or its sub-clip) finished. */
  onEnded?: () => void;
  /** Playback could not start (missing file, autoplay policy). */
  onError?: () => void;
  /** The voice is playing (or already was: the next sub-clip of the recording playing on). */
  onStarted?: () => void;
}

export interface LipSyncFrame {
  /** 0..1 mouth opening derived from the voice loudness */
  level: number;
  /** rough vowel estimate from the voice spectrum, for picking the mouth shape */
  vowel: Vowel;
}

interface Fade {
  from: number;
  to: number;
  start: number;
  dur: number;
  onDone?: () => void;
}

/** One HTMLAudioElement playing a sound effect (a looping ambience bed or a one-shot), or a voice the
 * script plays outside a message line ([ボイス再生]). */
interface SeTrack {
  el: HTMLAudioElement;
  id: string;
  kind: "bed" | "oneshot" | "voice";
  scriptVol: number;
  /** fade multiplier 0..1 (a start's fade-in, a stop's fade-out) */
  gain: number;
  fade: Fade | null;
  /** [SEボリューム変更]: scriptVol fading to a new level */
  volFade: Fade | null;
  /** the track's own gain (script volume × fade), into the voice gain or the SE bus (Web Audio: iOS ignores an
   * element's volume) */
  out: GainNode | null;
  /** the element routed through Web Audio, into `out` (and from there the bus snapshot's reverb send) */
  source: MediaElementAudioSourceNode | null;
  /** a voice's: called when it plays to its end (the line it took over from finishes then) */
  onEnded: (() => void) | null;
}

const FADE_TICK_MS = 30; // setInterval, not rAF: fades must keep running in background tabs
const SEGMENT_TICK_MS = 25;

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** A linear fade from `from` to `to` over `durSec` starting at `start` (ms), or null when it's instant. */
const makeFade = (from: number, to: number, durSec: number, start: number, onDone?: () => void): Fade | null =>
  durSec <= 0.01 ? null : { from, to, start, dur: durSec * 1000, onDone };

/** Decoded BGM kept in memory: the current track plus one prefetched (~35 MB each). */
const BGM_BUFFER_CACHE = 2;

/**
 * WebKit (every iPhone browser, 2026-12-17 on iOS 27) hands a MediaElementAudioSourceNode silence for a WebM
 * element (the voices are Opus .webm) while the element itself plays out loud; AAC and MP3 come through, and so
 * does the WebM in Chrome (desktop and Android). Where the analyser hasn't heard a voice yet, the voice clip is
 * decoded and its loudness read from that at the element's time instead (#210, docs/story-reader.md). An envelope is
 * small (~37 KB for a 100 s clip), so the preloader's whole lookahead window fits.
 */
const VOICE_ENVELOPE_CACHE = 24;
/** decodes failing in a row before the reader stops trying (a WebKit that can't decode WebM): the procedural flap */
const VOICE_DECODE_GIVE_UP = 2;
/**
 * Voices are decoded for their envelope at 8 kHz, not the clip's 48 kHz: 1/6 of the samples to hold and walk (the 103 s
 * recording: 6.6 MB instead of 39.6, 2 ms instead of 15 on the main thread in iOS 27 Simulator Safari, 2026-12-17).
 * Speech's energy is mostly below 4 kHz: against the 48 kHz envelope the open/shut gate differed on 3–5% of 10 ms
 * frames, at its threshold, with no time shift (0 ms matched best of ±20 ms).
 */
const ENVELOPE_RATE = 8000;
/** the envelope's step, about half the analyser's window (1024 samples at the context's 48 kHz); a window is two steps */
const ENVELOPE_HOP_SEC = 512 / 48000;
/** what counts as the analyser hearing the voice (-80 dBFS; WebKit's silent source reads exactly 0) */
const MEDIA_SOURCE_HEARD_RMS = 1e-4;

/** A clip's loudness: the RMS of the two steps up to each step's end (`rms[k]` ends at k / stepsPerSec seconds). */
interface VoiceEnvelope {
  rms: Float32Array;
  stepsPerSec: number;
}

function voiceEnvelope(buf: AudioBuffer): VoiceEnvelope {
  const n = buf.length;
  const hop = Math.max(1, Math.round(buf.sampleRate * ENVELOPE_HOP_SEC));
  // mixed down to mono (most voices are mono: no copy; a few long ones are stereo)
  let mono = buf.getChannelData(0);
  if (buf.numberOfChannels > 1) {
    mono = Float32Array.from(mono);
    for (let c = 1; c < buf.numberOfChannels; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < n; i++) mono[i] += d[i];
    }
    for (let i = 0; i < n; i++) mono[i] /= buf.numberOfChannels;
  }
  const steps = Math.ceil(n / hop);
  // each step's sum of squares; a window is the two steps before its end
  const rms = new Float32Array(steps + 1);
  let prev = 0;
  for (let k = 0; k < steps; k++) {
    let sum = 0;
    for (let i = k * hop, end = Math.min(n, i + hop); i < end; i++) sum += mono[i] * mono[i];
    rms[k + 1] = Math.sqrt((prev + sum) / (2 * hop));
    prev = sum;
  }
  return { rms, stepsPerSec: buf.sampleRate / hop };
}

/** ~-48 dBFS closed .. ~-18 dBFS fully open */
const levelOfRms = (rms: number) => clamp01((20 * Math.log10(rms + 1e-8) + 48) / 30);

const audioContextCtor = (): typeof AudioContext | undefined =>
  window.AudioContext ||
  (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

const offlineAudioContextCtor = (): typeof OfflineAudioContext | undefined =>
  window.OfflineAudioContext ||
  (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;

export class AudioMixer {
  public masterVolume = 0.85;
  public bgmVolume = 0.45;
  public seVolume = 0.65;
  public voiceVolume = 1.0;
  public muted = false;

  // --- voice ---
  private voiceAudio: HTMLAudioElement;
  // a line's onStarted still waiting for its voice: a replay of the voice while it opens takes it over
  private voiceStartedPending: (() => void) | null = null;
  private ctx: AudioContext | null = null;
  private voiceGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private timeData: Float32Array | null = null;
  private freqData: Uint8Array | null = null;
  private currentVoiceUrl: string | null = null;
  private currentStartSec = 0;
  private currentEndSec: number | null = null;
  private currentAutoContinue = false;
  /** bumped on every play/stop so callbacks from a previous line never fire late */
  private voiceToken = 0;
  /** paused by holdVoice, to go on where it is */
  private voiceHeld = false;
  private onVoiceEnded: (() => void) | null = null;
  private segmentTimer: number | null = null;
  private vowel: Vowel = "A";
  private vowelCandidate: Vowel = "A";
  private vowelCandidateSince = 0;
  /** the analyser has heard a voice: the element's audio reaches Web Audio, no decoded envelopes needed */
  private mediaSourceHeard = false;
  /** decoded voice clips' loudness by URL, least recently used first (a failed one is dropped, to try again) */
  private voiceEnvelopes = new Map<string, Promise<VoiceEnvelope | null>>();
  private voiceDecodeFailures = 0;
  /** the current voice's envelope once decoded */
  private voiceEnvelopeReady: { url: string; env: VoiceEnvelope | null } | null = null;

  // --- music & sound effects ---
  /** fallback when Web Audio can't play the track (no AudioContext, decode failure) */
  private bgmAudio: HTMLAudioElement;
  private bgmFallback = false;
  private bgmLoop: BgmLoop | null = null;
  private bgmLoopPoints: [number, number] | null = null;
  /** what <audio> plays if Web Audio can't (the older MP3: browsers without Opus) */
  private bgmFallbackUrl: string | null = null;
  /** decoded tracks, least recently used first */
  private bgmBuffers = new Map<string, Promise<AudioBuffer | null>>();
  /** without an AudioContext: tracks fetched into the HTTP cache */
  private bgmFetches = new Map<string, Promise<void>>();
  private ctxFailed = false;
  /** bumped on every track change so a late decode never starts an old track */
  private bgmToken = 0;
  private currentBgmUrl: string | null = null;
  private scriptBgmVol = 1.0;
  /** [BGMボリューム変更]: scriptBgmVol fading to a new level */
  private bgmFade: Fade | null = null;
  /** every live SE element, including ones that are fading out */
  private tracks = new Set<SeTrack>();
  /** active ambience beds by id */
  private ambience = new Map<string, SeTrack>();
  private fadeTimer: number | null = null;
  /** called when the AudioContext starts running (autoplay allowed, or the first gesture) */
  private audioStartListeners = new Set<() => void>();

  // --- DSP bus snapshot (スナップショット設定: reverb on voices and SEs) ---
  /** the SE elements' dry path into Web Audio (they're routed through it so the snapshot's reverb can take them) */
  private seBus: GainNode | null = null;
  private busFx: BusSnapshotFx | null = null;
  private busSnapshot: string | null = null;
  /** the loaded part's snapshots, for an AudioContext made after the part loaded */
  private partSnapshots: string[] = [];

  private readonly unlock = () => {
    this.ensureContext();
    for (const t of this.ambience.values()) {
      if (t.el.paused) t.el.play().catch(() => {});
    }
    // and the BGM, if it should be playing: an <audio> fallback whose play() was refused before any tap would
    // otherwise wait for the next track (#211)
    if (this.currentBgmUrl && !this.bgmUserPaused && !this.hiddenPausedState) this.startBgm();
  };

  constructor() {
    this.voiceAudio = new Audio();
    this.voiceAudio.crossOrigin = "anonymous";
    this.voiceAudio.preload = "auto";
    this.bgmAudio = new Audio();
    this.bgmAudio.crossOrigin = "anonymous";
    this.bgmAudio.loop = true;

    this.voiceAudio.addEventListener("ended", () => {
      this.clearSegmentMonitor();
      this.fireVoiceEnded();
    });

    // Browsers only start audio after a user gesture, unless the site may autoplay (Chrome allows
    // it on sites the user plays a lot of media on: its Media Engagement Index). Create the
    // context now so its state tells which (autoplayBlocked), and resume it on the first gesture.
    this.ensureContext();
    window.addEventListener("pointerdown", this.unlock, { capture: true });
    window.addEventListener("keydown", this.unlock, { capture: true });
    // (iOS takes a touch's end as the gesture that may start audio, not its start)
    window.addEventListener("pointerup", this.unlock, { capture: true });
  }

  /** True while the browser holds audio until the page gets a user gesture. */
  public get autoplayBlocked(): boolean {
    // Safari opens a page it reloaded by itself (its process killed for memory, #211) with the context "interrupted"
    if (this.ctx) return this.ctx.state === "suspended" || (this.ctx.state as string) === "interrupted";
    const policy = (
      navigator as unknown as { getAutoplayPolicy?: (type: string) => string }
    ).getAutoplayPolicy?.("mediaelement");
    if (policy) return policy === "disallowed";
    return !(navigator.userActivation?.hasBeenActive ?? false);
  }

  /** Calls `cb` whenever the AudioContext starts running; returns an unsubscribe function. */
  public onAudioStarted(cb: () => void): () => void {
    this.audioStartListeners.add(cb);
    return () => this.audioStartListeners.delete(cb);
  }

  // -------------------------------------------------------------------------
  // Volume
  // -------------------------------------------------------------------------

  private get effMaster() {
    return this.muted ? 0 : this.masterVolume;
  }

  private volumeListeners = new Set<() => void>();

  /** Calls `cb` after every volume or mute change (applyVolumes); returns an unsubscribe function. */
  public onVolumesChanged(cb: () => void): () => void {
    this.volumeListeners.add(cb);
    return () => this.volumeListeners.delete(cb);
  }

  public applyVolumes() {
    for (const cb of this.volumeListeners) cb();
    const master = this.effMaster;
    if (this.voiceGain) {
      // Routed through Web Audio: keep the element at full level so lip-sync analysis
      // sees the real signal regardless of the user's voice volume.
      this.voiceAudio.volume = 1;
      this.voiceGain.gain.value = master * this.voiceVolume;
    } else {
      this.voiceAudio.volume = clamp01(master * this.voiceVolume);
    }
    if (this.seBus) this.seBus.gain.value = master * this.seVolume;
    this.applyBgmVolume();
    for (const t of this.tracks) this.applySeVolume(t);
  }

  private applyBgmVolume() {
    const v = this.effMaster * this.bgmVolume * this.scriptBgmVol;
    this.bgmAudio.volume = clamp01(v);
    if (this.bgmLoop) this.bgmLoop.volume = v;
  }

  private applySeVolume(t: SeTrack) {
    if (t.out) {
      t.el.volume = 1;
      t.out.gain.value = t.scriptVol * t.gain; // the voice gain / SE bus after it applies master × user volume
      return;
    }
    const user = t.kind === "voice" ? this.voiceVolume : this.seVolume;
    t.el.volume = clamp01(this.effMaster * user * t.scriptVol * t.gain);
  }

  /** When a fade started now begins (held at the hidden-tab pause's start while that's on). */
  private get fadeNow(): number {
    return this.hiddenPausedState?.pausedAt ?? performance.now();
  }

  private ensureContext() {
    if (!this.ctx) {
      const Ctx = audioContextCtor();
      if (!Ctx) return;
      try {
        const ctx = new Ctx();
        const source = ctx.createMediaElementSource(this.voiceAudio);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        analyser.smoothingTimeConstant = 0.45;
        const gain = ctx.createGain();
        source.connect(analyser);
        analyser.connect(gain);
        gain.connect(ctx.destination);
        const seBus = ctx.createGain();
        seBus.connect(ctx.destination);
        // the reverb returns into the voice gain and the SE bus, so the user's volumes scale it with the dry sound
        const busFx = new BusSnapshotFx(ctx, gain, seBus);
        source.connect(busFx.voiceInput);
        busFx.prepare(this.partSnapshots);
        busFx.apply(this.busSnapshot);
        ctx.addEventListener("statechange", () => {
          if (ctx.state === "running") for (const cb of this.audioStartListeners) cb();
        });
        this.ctx = ctx;
        this.analyser = analyser;
        this.voiceGain = gain;
        this.seBus = seBus;
        this.busFx = busFx;
        this.timeData = new Float32Array(analyser.fftSize);
        this.freqData = new Uint8Array(analyser.frequencyBinCount);
        this.applyVolumes();
        if (this.currentBgmUrl && !this.bgmLoop && !this.bgmFallback) this.attachBgm(this.bgmToken);
      } catch {
        this.ctx = null;
        this.analyser = null;
        this.voiceGain = null;
        this.seBus = null;
        this.busFx = null;
        this.ctxFailed = true;
        if (this.currentBgmUrl && !this.bgmFallback) this.attachBgm(this.bgmToken);
      }
    }
    // "interrupted" (Safari, after a call or the screen locking) needs a resume too: the SEs play through the context
    if (this.ctx && this.ctx.state !== "running" && this.ctx.state !== "closed") {
      this.ctx.resume().catch(() => {});
    }
  }

  // -------------------------------------------------------------------------
  // Voice
  // -------------------------------------------------------------------------

  public playVoice(url: string | null, opts: VoicePlayOptions = {}) {
    const token = ++this.voiceToken;
    const startSec = opts.startSec ?? 0;
    const endSec = opts.endSec ?? null;
    this.currentStartSec = startSec;
    this.currentEndSec = endSec;
    this.currentAutoContinue = Boolean(opts.autoContinue);
    this.onVoiceEnded = opts.onEnded ?? null;
    const onStarted = opts.onStarted ?? (url === this.currentVoiceUrl ? this.voiceStartedPending : null);
    this.voiceStartedPending = onStarted ?? null;
    const started = () => {
      this.voiceStartedPending = null;
      onStarted?.();
    };

    if (!url) {
      this.voiceHeld = false;
      this.clearSegmentMonitor();
      this.voiceAudio.pause();
      this.currentVoiceUrl = null;
      return;
    }

    // the game plays every voice on one source: a message's voice cuts a [ボイス再生] one
    this.stopScriptVoice();
    this.ensureContext();
    this.applyVolumes();
    this.loadVoiceEnvelope(url);

    // Seamlessly continuing into the next sub-clip of the same multi-line recording: playing on from its start, or held
    // (holdVoice) while the line's stage came in, anywhere in this line's part of it, so nothing is heard twice
    const sameUrl = this.currentVoiceUrl === url;
    const held = this.voiceHeld;
    this.voiceHeld = false;
    const at = this.voiceAudio.currentTime;
    const fail = () => {
      if (token === this.voiceToken) opts.onError?.();
    };
    // play from where the element is, then watch for the line's end
    const playHere = () => {
      this.voiceAudio
        .play()
        .then(() => {
          if (token !== this.voiceToken) return;
          this.startSegmentMonitor(token);
          started();
        })
        .catch((err: unknown) => {
          // AbortError = superseded by a newer play/pause (user moved on); not a failure
          if ((err as { name?: string })?.name !== "AbortError") fail();
        });
    };
    if (
      sameUrl &&
      startSec > 0 &&
      (held
        ? at > startSec - 0.45 && (endSec === null || at < endSec - 0.05)
        : !this.voiceAudio.paused && Math.abs(at - startSec) < 0.45)
    ) {
      if (this.voiceAudio.paused) {
        playHere();
      } else {
        this.startSegmentMonitor(token);
        started();
      }
      return;
    }

    this.clearSegmentMonitor();
    if (!sameUrl) {
      this.currentVoiceUrl = url;
      this.voiceAudio.src = url;
    }

    const seekAndPlay = () => {
      if (token !== this.voiceToken) return;
      try {
        this.voiceAudio.currentTime = startSec;
      } catch {
        // not seekable yet; plays from 0
      }
      playHere();
    };

    if (this.voiceAudio.readyState >= 1) {
      seekAndPlay();
    } else {
      const cleanup = () => {
        this.voiceAudio.removeEventListener("loadedmetadata", onMeta);
        this.voiceAudio.removeEventListener("error", onErr);
      };
      const onMeta = () => {
        cleanup();
        seekAndPlay();
      };
      const onErr = () => {
        cleanup();
        fail();
      };
      this.voiceAudio.addEventListener("loadedmetadata", onMeta);
      this.voiceAudio.addEventListener("error", onErr);
      this.voiceAudio.load();
    }
  }

  /** Update whether the voice should run on past the current sub-clip (auto mode toggled). */
  public setAutoContinue(autoContinue: boolean) {
    this.currentAutoContinue = autoContinue;
    if (
      !autoContinue &&
      this.currentEndSec !== null &&
      !this.voiceAudio.paused &&
      this.voiceAudio.currentTime > this.currentEndSec
    ) {
      // past the split by the time it takes to get here (0.1–0.5 s on a slowed phone): the next part goes on from here;
      // the line's part has played, so it's finished if the segment timer hadn't said so yet
      this.holdVoice();
      this.fireVoiceEnded();
    }
  }

  /**
   * Pause the voice where it is, to go on from there with the next playVoice of the same recording: auto mode reading on
   * into the next part of a recording while that line's stage is still loading (a slow network), which would otherwise
   * run on into the line and be brought back to its start (#193).
   */
  public holdVoice() {
    if (this.voiceAudio.paused || this.voiceAudio.ended) return;
    this.voiceToken++;
    this.clearSegmentMonitor();
    this.voiceAudio.pause();
    this.voiceHeld = true;
  }

  public replayVoice() {
    if (!this.currentVoiceUrl) return;
    this.voiceHeld = false; // from the line's start, not where a hold left it
    this.playVoice(this.currentVoiceUrl, {
      startSec: this.currentStartSec,
      endSec: this.currentEndSec,
      autoContinue: false,
    });
  }

  public stopVoice() {
    this.voiceToken++;
    this.voiceHeld = false;
    this.clearSegmentMonitor();
    this.onVoiceEnded = null;
    this.voiceAudio.pause();
  }

  public isVoicePlaying(): boolean {
    return !this.voiceAudio.paused && !this.voiceAudio.ended && this.voiceAudio.currentTime > 0;
  }

  /**
   * [ボイス再生]: a voice outside a message line (VoicePlayCommand -> StorySoundManager.PlayVoice with
   * isLipSync false). It goes on its own element, outside the lip-sync analysis, so no mouth moves; like the
   * game's single voice source, it cuts the line's voice, and the next line's voice cuts it. A line voice it cuts
   * finishes when this one ends (its onEnded moves over), not at the cut.
   */
  public playScriptVoice(id: string, url: string, scriptVol = 1.0, fadeSec = 0) {
    let lineEnded: (() => void) | null = null;
    this.voiceHeld = false;
    if (!this.voiceAudio.paused) {
      lineEnded = this.onVoiceEnded;
      this.onVoiceEnded = null;
      this.voiceToken++;
      this.clearSegmentMonitor();
      this.voiceAudio.pause();
    }
    for (const t of this.tracks) if (t.kind === "voice" && t.onEnded) lineEnded ??= t.onEnded;
    this.stopScriptVoice();
    const t = this.createTrack(id, url, "voice", scriptVol, fadeSec > 0 ? 0 : 1);
    t.onEnded = lineEnded;
    if (fadeSec > 0) this.fadeTrack(t, 1, fadeSec);
  }


  public stopScriptVoice() {
    for (const t of Array.from(this.tracks)) {
      if (t.kind === "voice") this.disposeTrack(t);
    }
  }

  private fireVoiceEnded() {
    const cb = this.onVoiceEnded;
    this.onVoiceEnded = null;
    cb?.();
  }

  private clearSegmentMonitor() {
    if (this.segmentTimer !== null) {
      window.clearInterval(this.segmentTimer);
      this.segmentTimer = null;
    }
  }

  private startSegmentMonitor(token: number) {
    this.clearSegmentMonitor();
    if (this.currentEndSec === null) return; // the element's "ended" event covers full clips
    this.segmentTimer = window.setInterval(() => {
      if (token !== this.voiceToken) {
        this.clearSegmentMonitor();
        return;
      }
      if (this.voiceAudio.paused || this.currentEndSec === null) return;
      if (this.voiceAudio.currentTime >= this.currentEndSec - 0.03) {
        this.clearSegmentMonitor();
        // Manual reading: stop at the boundary so the next line's part doesn't bleed in
        if (!this.currentAutoContinue) this.voiceAudio.pause();
        this.fireVoiceEnded();
      }
    }, SEGMENT_TICK_MS);
  }

  /** Lip-sync reads decoded envelopes: the analyser hasn't heard a voice yet, and decoding works here. */
  private get needsVoiceEnvelopes(): boolean {
    return !this.mediaSourceHeard && this.voiceDecodeFailures < VOICE_DECODE_GIVE_UP && this.ctx !== null;
  }

  /** decodes voices at ENVELOPE_RATE (an OfflineAudioContext never rendered); undefined before the first, null once
   * it couldn't be made or failed a decode the AudioContext managed (then the AudioContext decodes them) */
  private envelopeCtx: OfflineAudioContext | null | undefined;

  /** A voice decoded for its envelope: at ENVELOPE_RATE, or at the AudioContext's rate where that doesn't work. */
  private decodeForEnvelope(ctx: AudioContext, data: ArrayBuffer): Promise<AudioBuffer> {
    if (this.envelopeCtx === undefined) {
      const Offline = offlineAudioContextCtor();
      try {
        this.envelopeCtx = Offline ? new Offline(1, 1, ENVELOPE_RATE) : null;
      } catch {
        this.envelopeCtx = null;
      }
    }
    const offline = this.envelopeCtx;
    if (!offline) return ctx.decodeAudioData(data);
    const copy = data.slice(0); // decodeAudioData takes the buffer
    return offline.decodeAudioData(data).catch((e: unknown) =>
      ctx.decodeAudioData(copy).then((buf) => {
        console.warn("[AudioMixer] voices decode at the AudioContext's rate from now on (8 kHz failed)", e);
        this.envelopeCtx = null;
        return buf;
      })
    );
  }

  /** A voice clip's loudness envelope, fetched and decoded once (see VOICE_ENVELOPE_CACHE). */
  private voiceEnvelopeOf(ctx: AudioContext, url: string): Promise<VoiceEnvelope | null> {
    let env = this.voiceEnvelopes.get(url);
    if (env) {
      this.voiceEnvelopes.delete(url); // re-insert as most recently used
    } else {
      // force-cache: the copy the preloader or an earlier play downloaded
      const p: Promise<VoiceEnvelope | null> = fetch(url, { cache: "force-cache" })
        .then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.arrayBuffer();
        })
        .then((data) =>
          this.decodeForEnvelope(ctx, data).then(
            (buf) => {
              this.voiceDecodeFailures = 0;
              return buf;
            },
            (e: unknown) => {
              this.voiceDecodeFailures++;
              throw e;
            }
          )
        )
        .then((buf) => (this.mediaSourceHeard ? null : voiceEnvelope(buf)))
        .catch((e: unknown) => {
          console.warn(`[AudioMixer] voice decode for lip-sync failed: ${url}`, e);
          if (this.voiceEnvelopes.get(url) === p) this.voiceEnvelopes.delete(url);
          return null;
        });
      env = p;
    }
    this.voiceEnvelopes.set(url, env);
    for (const key of this.voiceEnvelopes.keys()) {
      if (this.voiceEnvelopes.size <= VOICE_ENVELOPE_CACHE) break;
      if (key !== this.currentVoiceUrl && key !== url) this.voiceEnvelopes.delete(key);
    }
    return env;
  }

  /** The voice about to play: its envelope for getLipSync, where lip-sync reads one. */
  private loadVoiceEnvelope(url: string) {
    const ctx = this.ctx;
    if (!ctx || !this.needsVoiceEnvelopes) return;
    if (this.voiceEnvelopeReady?.url === url && this.voiceEnvelopeReady.env) return;
    this.voiceEnvelopeReady = null;
    void this.voiceEnvelopeOf(ctx, url).then((env) => {
      if (this.currentVoiceUrl === url) this.voiceEnvelopeReady = { url, env };
    });
  }

  /**
   * The preloader's lookahead for a voice: its envelope, where lip-sync reads one, so it's ready when the line starts
   * (the download warms the HTTP cache for the element too); null where it isn't needed.
   */
  public prefetchVoice(url: string): Promise<void> | null {
    const ctx = this.ctx;
    if (!ctx || !this.needsVoiceEnvelopes) return null;
    return this.voiceEnvelopeOf(ctx, url).then(() => {});
  }

  /** Loudness + vowel estimate of the voice for 3D lip-sync (call once per frame). */
  public getLipSync(): LipSyncFrame {
    if (!this.isVoicePlaying()) return { level: 0, vowel: this.vowel };
    const analyser = this.analyser;
    const timeData = this.timeData;
    const freqData = this.freqData;
    // No analysis available: a gentle procedural flap rather than a frozen mouth
    const flap = (): LipSyncFrame => {
      const t = performance.now() / 1000;
      return { level: 0.25 + 0.25 * Math.abs(Math.sin(t * 9.5) * Math.sin(t * 3.7)), vowel: "A" };
    };
    if (!analyser || !timeData || !freqData || !this.ctx || this.ctx.state !== "running") return flap();

    analyser.getFloatTimeDomainData(timeData);
    let sum = 0;
    for (let i = 0; i < timeData.length; i++) sum += timeData[i] * timeData[i];
    const rms = Math.sqrt(sum / timeData.length);
    if (rms > MEDIA_SOURCE_HEARD_RMS && !this.mediaSourceHeard) {
      this.mediaSourceHeard = true;
      this.voiceEnvelopes.clear();
      this.voiceEnvelopeReady = null;
    }
    if (!this.mediaSourceHeard) {
      // the analyser hears nothing (WebKit and WebM): the decoded clip's loudness at the element's time
      const ready = this.voiceEnvelopeReady;
      if (ready?.url === this.currentVoiceUrl && ready.env) {
        const { rms: env, stepsPerSec } = ready.env;
        const k = Math.round(this.voiceAudio.currentTime * stepsPerSec);
        return { level: levelOfRms(env[Math.min(env.length - 1, k)] ?? 0), vowel: this.vowel };
      }
      if (ready?.url === this.currentVoiceUrl || !this.needsVoiceEnvelopes) return flap(); // failed, or can't decode
      return { level: 0, vowel: this.vowel }; // still decoding
    }
    const level = levelOfRms(rms);

    if (level > 0.08) {
      analyser.getByteFrequencyData(freqData);
      const binHz = this.ctx.sampleRate / analyser.fftSize;
      const band = (lo: number, hi: number) => {
        const a = Math.max(1, Math.floor(lo / binHz));
        const b = Math.min(freqData.length - 1, Math.ceil(hi / binHz));
        let s = 0;
        for (let i = a; i <= b; i++) s += freqData[i];
        return s / Math.max(1, b - a + 1);
      };
      // Very rough formant buckets: open vowels (あ) have a high F1, front vowels (い/え)
      // a high F2, rounded vowels (う/お) most energy low.
      const low = band(250, 750);
      const mid = band(750, 1500);
      const high = band(1500, 3500);
      let v: Vowel;
      if (mid >= low * 0.9 && mid >= high) v = "A";
      else if (high > mid * 1.05) v = high > low * 0.95 ? "I" : "E";
      else v = low > mid * 1.35 ? "U" : "O";

      const now = performance.now();
      if (v !== this.vowelCandidate) {
        this.vowelCandidate = v;
        this.vowelCandidateSince = now;
      } else if (v !== this.vowel && now - this.vowelCandidateSince > 70) {
        this.vowel = v; // hold briefly so the mouth doesn't flicker between shapes
      }
    }
    return { level, vowel: this.vowel };
  }

  // -------------------------------------------------------------------------
  // BGM
  // -------------------------------------------------------------------------

  private bgmUserPaused = false;
  private hiddenPausedState: {
    voice: boolean;
    seIds: string[];
    oneShotTracks: SeTrack[];
    pausedAt: number;
  } | null = null;

  public syncBgm(
    url: string | null,
    scriptVolume = 1.0,
    loop: [number, number] | null = null,
    fallbackUrl: string | null = null,
    /** reading on to the next line: a [BGMボリューム変更] fade heading for this level runs on (the game's fade
     * outlasts a tap to the next message); a jump lands on the line's own level */
    keepFade = false
  ) {
    if (!(keepFade && this.bgmFade && url === this.currentBgmUrl && this.bgmFade.to === scriptVolume)) {
      this.bgmFade = null;
      this.bgmPausedAt = null;
      this.scriptBgmVol = scriptVolume;
    }
    this.applyVolumes();
    if (url === this.currentBgmUrl) {
      if (url && !this.bgmUserPaused && !this.hiddenPausedState) this.startBgm();
      return;
    }
    this.detachBgm();
    this.currentBgmUrl = url;
    this.bgmLoopPoints = loop;
    this.bgmFallbackUrl = fallbackUrl;
    this.bgmUserPaused = false;
    if (url) this.attachBgm(this.bgmToken);
  }

  /**
   * [BGMボリューム変更]: the BGM's volume to `to` over `durSec`, linearly from where it is (SoundManager.DOFade, 5.1.0
   * RVA 0x41967DC), or at once for 0 s. Absolute, like [BGM再生]'s volume.
   */
  public fadeBgmVolume(to: number, durSec: number) {
    this.bgmFade = makeFade(this.scriptBgmVol, to, durSec, this.fadeNow);
    if (this.bgmFade) {
      this.bgmPausedAt = this.bgmUserPaused ? performance.now() : null;
      this.ensureFadeTimer();
    } else {
      this.scriptBgmVol = to;
      this.applyBgmVolume();
    }
  }

  /** when the reader paused the BGM, while a volume fade runs: the fade holds (DOFade waits while its source is paused) */
  private bgmPausedAt: number | null = null;

  private detachBgm() {
    this.bgmToken++;
    this.bgmError = null;
    this.bgmLoop?.destroy();
    this.bgmLoop = null;
    this.bgmAudio.pause();
    this.bgmAudio.removeAttribute("src");
    this.bgmFallback = false;
  }

  /** Fetch and decode a track into the small LRU cache (shared by playback and prefetch). */
  private decodeBgm(ctx: AudioContext, url: string): Promise<AudioBuffer | null> {
    let buffer = this.bgmBuffers.get(url);
    if (buffer) {
      this.bgmBuffers.delete(url); // re-insert as most recently used
    } else {
      buffer = fetch(url)
        .then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.arrayBuffer();
        })
        .then((data) => ctx.decodeAudioData(data))
        .catch((e) => {
          console.warn(`[AudioMixer] BGM decode failed, falling back to <audio loop>: ${url}`, e);
          // (the track playing: a lookahead's failure shows when its line comes)
          if (url === this.currentBgmUrl) this.bgmError = `${(e as Error)?.name ?? ""} ${(e as Error)?.message ?? e} (context ${ctx.state})`;
          this.bgmBuffers.delete(url);
          return null;
        });
    }
    this.bgmBuffers.set(url, buffer);
    for (const key of this.bgmBuffers.keys()) {
      if (this.bgmBuffers.size <= BGM_BUFFER_CACHE) break;
      if (key !== this.currentBgmUrl && key !== url) this.bgmBuffers.delete(key);
    }
    return buffer;
  }

  /** Decode an upcoming track ahead of its cue (the preloader's lookahead); without an
   * AudioContext (no Web Audio) only the HTTP cache is warmed. */
  public prefetchBgm(url: string): Promise<void> {
    if (this.ctx) return this.decodeBgm(this.ctx, url).then(() => {});
    // once per track (each line's stage gate asks for its BGM)
    let p = this.bgmFetches.get(url);
    if (!p) {
      p = fetch(url, { cache: "force-cache" })
        .then((r) => (r.ok ? r.arrayBuffer() : null))
        .then(() => {})
        .catch(() => {
          this.bgmFetches.delete(url);
        });
      this.bgmFetches.set(url, p);
    }
    return p;
  }

  /** Decode the current track and start its loop (on a suspended context it starts sounding when
   * the context resumes, on the first user gesture). */
  private attachBgm(token: number) {
    const url = this.currentBgmUrl;
    const ctx = this.ctx;
    if (!url) return;
    if (!ctx) {
      if (!audioContextCtor() || this.ctxFailed) this.useBgmFallback();
      return;
    }
    this.decodeBgm(ctx, url).then((buf) => {
      if (token !== this.bgmToken) return;
      if (!buf) {
        this.useBgmFallback();
        return;
      }
      this.bgmError = null;
      this.bgmLoop = new BgmLoop(ctx, ctx.destination, buf, this.bgmLoopPoints);
      this.applyVolumes();
      if (!this.bgmUserPaused && !this.hiddenPausedState) this.bgmLoop.play();
    });
  }

  private useBgmFallback() {
    this.bgmFallback = true;
    this.bgmAudio.src = this.bgmFallbackUrl ?? this.currentBgmUrl ?? "";
    this.bgmAudio.currentTime = 0;
    this.applyVolumes();
    if (!this.bgmUserPaused && !this.hiddenPausedState) this.bgmAudio.play().catch(() => {});
  }

  private startBgm() {
    if (this.bgmLoop) this.bgmLoop.play();
    else if (this.bgmFallback && this.bgmAudio.paused) this.bgmAudio.play().catch(() => {});
    // pending: attachBgm starts it when the decode lands, unless paused by then
  }

  private pauseBgm() {
    this.bgmLoop?.pause();
    if (this.bgmFallback) this.bgmAudio.pause();
  }

  public isBgmPlaying(): boolean {
    if (!this.currentBgmUrl) return false;
    // a loop on a context that isn't running is silent: shown paused, so the play button starts it (a tap on "pause"
    // would pause it for good, #211)
    if (this.bgmLoop) return !this.bgmLoop.paused && this.ctx?.state === "running";
    if (this.bgmFallback) return !this.bgmAudio.paused;
    return !this.bgmUserPaused && !this.hiddenPausedState; // pending: what will happen on decode
  }

  private bgmError: string | null = null;

  /** For the diagnostics panel: the AudioContext's state and what the BGM is doing. */
  public audioState(): { context: string; bgm: string } {
    const bgm = !this.currentBgmUrl ? "none"
      : this.bgmUserPaused ? "paused by the reader"
      : this.hiddenPausedState ? "paused (tab hidden)"
      : this.bgmLoop ? (this.bgmLoop.paused ? "paused" : "playing")
      : this.bgmFallback ? (this.bgmAudio.paused ? "paused (<audio>)" : "playing (<audio>)")
      : "decoding";
    return { context: this.ctx?.state ?? "none", bgm: this.bgmError ? `${bgm}; last decode failed: ${this.bgmError}` : bgm };
  }

  public toggleBgmPlayPause(): boolean {
    if (!this.currentBgmUrl) return false;
    if (this.isBgmPlaying()) {
      this.bgmUserPaused = true;
      if (this.bgmFade) this.bgmPausedAt = performance.now();
      this.pauseBgm();
      return false;
    }
    this.bgmUserPaused = false;
    if (this.bgmFade && this.bgmPausedAt !== null) this.bgmFade.start += performance.now() - this.bgmPausedAt;
    this.bgmPausedAt = null;
    this.startBgm();
    return true;
  }

  public getBgmTime(): { currentTime: number; duration: number } {
    if (this.bgmLoop) return { currentTime: this.bgmLoop.currentTime, duration: this.bgmLoop.duration };
    if (!this.bgmFallback) return { currentTime: 0, duration: 0 };
    const dur = Number.isFinite(this.bgmAudio.duration) ? this.bgmAudio.duration : 0;
    const cur = Number.isFinite(this.bgmAudio.currentTime) ? this.bgmAudio.currentTime : 0;
    return { currentTime: cur, duration: dur };
  }

  public seekBgm(timeSec: number) {
    if (this.bgmLoop) {
      this.bgmLoop.currentTime = Math.max(0, Math.min(this.bgmLoop.duration, timeSec));
      return;
    }
    if (!this.bgmFallback || !Number.isFinite(this.bgmAudio.duration)) return;
    try {
      this.bgmAudio.currentTime = Math.max(0, Math.min(this.bgmAudio.duration, timeSec));
    } catch {
      // ignore if metadata not loaded
    }
  }

  public pauseForHiddenTab() {
    const voiceWasPlaying = this.isVoicePlaying();
    const activeSeIds: string[] = [];
    const oneShotTracks: SeTrack[] = [];
    if (voiceWasPlaying) this.voiceAudio.pause();
    this.pauseBgm(); // (a loop on a suspended context too: resumeFromHiddenTab starts it again)
    for (const [id, t] of this.ambience.entries()) {
      if (!t.el.paused) {
        t.el.pause();
        activeSeIds.push(id);
      }
    }
    for (const t of this.tracks) {
      if (t.kind !== "bed" && !t.el.paused && !t.el.ended) {
        t.el.pause();
        oneShotTracks.push(t);
      }
    }
    this.hiddenPausedState = {
      voice: voiceWasPlaying,
      seIds: activeSeIds,
      oneShotTracks,
      pausedAt: performance.now(),
    };
  }

  public resumeFromHiddenTab() {
    if (!this.hiddenPausedState) return;
    const st = this.hiddenPausedState;
    this.hiddenPausedState = null;
    const pausedMs = Math.max(0, performance.now() - st.pausedAt);
    for (const t of this.tracks) {
      if (t.fade) t.fade.start += pausedMs;
      if (t.volFade) t.volFade.start += pausedMs;
    }
    if (this.bgmFade) this.bgmFade.start += pausedMs;
    if (st.voice && this.currentVoiceUrl) {
      this.voiceAudio.play().catch(() => {});
    }
    // A track that finished decoding while hidden hasn't started yet: start it too.
    if (this.currentBgmUrl && !this.bgmUserPaused) this.startBgm();
    for (const id of st.seIds) {
      const t = this.ambience.get(id);
      if (t && t.el.paused) t.el.play().catch(() => {});
    }
    for (const t of st.oneShotTracks) {
      if (this.tracks.has(t) && t.el.paused && !t.el.ended) {
        t.el.play().catch(() => {});
      }
    }
  }

  // -------------------------------------------------------------------------
  // Sound effects
  // -------------------------------------------------------------------------

  private createTrack(id: string, url: string, kind: SeTrack["kind"], scriptVol: number, startGain: number): SeTrack {
    const el = new Audio();
    el.crossOrigin = "anonymous";
    el.src = url;
    el.loop = kind === "bed";
    el.preload = "auto";
    const track: SeTrack = { el, id, kind, scriptVol, gain: startGain, fade: null, volFade: null, out: null, source: null, onEnded: null };
    if (kind === "voice" && this.ctx && this.voiceGain) {
      // into the voice gain (master × voice volume), after the lip-sync analyser, so no mouth reads it
      try {
        track.source = this.ctx.createMediaElementSource(el);
        track.out = this.ctx.createGain();
        track.source.connect(track.out);
        track.out.connect(this.voiceGain);
        if (this.busFx) track.out.connect(this.busFx.voiceInput);
      } catch {
        track.source = null;
        track.out = null;
      }
    } else if (kind !== "voice" && this.ctx && this.seBus && this.busFx) {
      // into the SE bus (master × SE volume) and the bus snapshot's SE reverb send
      try {
        track.source = this.ctx.createMediaElementSource(el);
        track.out = this.ctx.createGain();
        track.source.connect(track.out);
        track.out.connect(this.seBus);
        track.out.connect(this.busFx.seInput);
      } catch {
        track.source = null; // stays on the element's own output (its volume), without reverb
        track.out = null;
      }
    }
    this.tracks.add(track);
    this.applySeVolume(track);
    if (kind !== "bed") {
      el.addEventListener("ended", () => {
        const cb = track.onEnded;
        this.disposeTrack(track);
        cb?.();
      });
    }
    el.play().catch(() => {
      // Autoplay blocked: beds are retried on the next user gesture, one-shots are dropped
      if (kind !== "bed") this.disposeTrack(track);
    });
    return track;
  }

  private disposeTrack(t: SeTrack) {
    t.fade = null;
    t.volFade = null;
    t.onEnded = null;
    t.source?.disconnect();
    t.out?.disconnect();
    t.el.pause();
    t.el.removeAttribute("src");
    t.el.load();
    this.tracks.delete(t);
    if (this.ambience.get(t.id) === t) this.ambience.delete(t.id);
  }

  private fadeTrack(t: SeTrack, to: number, durSec: number, onDone?: () => void) {
    t.fade = makeFade(t.gain, to, durSec, this.fadeNow, onDone);
    if (t.fade) {
      this.ensureFadeTimer();
      return;
    }
    t.gain = to;
    this.applySeVolume(t);
    onDone?.();
  }

  /** Steps every running fade (SE gains, SE and BGM volume changes) until none is left. */
  private ensureFadeTimer() {
    if (this.fadeTimer !== null) return;
    this.fadeTimer = window.setInterval(() => {
      // Fades hold while the tab-hidden pause is on; resumeFromHiddenTab shifts their start.
      if (this.hiddenPausedState) return;
      const now = performance.now();
      let active = 0;
      /** the fade's value now (linear), and whether it's still running */
      const step = (f: Fade): [number, boolean] => {
        const k = Math.min(1, (now - f.start) / f.dur);
        return [f.from + (f.to - f.from) * k, k < 1];
      };
      for (const track of Array.from(this.tracks)) {
        const f = track.fade;
        const vf = track.volFade;
        if (!f && !vf) continue;
        if (vf) {
          const [v, running] = step(vf);
          track.scriptVol = v;
          if (running) active++;
          else track.volFade = null;
        }
        if (f) {
          const [g, running] = step(f);
          track.gain = g;
          if (running) active++;
          else track.fade = null;
        }
        this.applySeVolume(track);
        if (f && !track.fade) f.onDone?.();
      }
      if (this.bgmFade && this.bgmPausedAt !== null) active++;
      else if (this.bgmFade) {
        const [v, running] = step(this.bgmFade);
        this.scriptBgmVol = v;
        this.applyBgmVolume();
        if (running) active++;
        else this.bgmFade = null;
      }
      if (!active && this.fadeTimer !== null) {
        window.clearInterval(this.fadeTimer);
        this.fadeTimer = null;
      }
    }, FADE_TICK_MS);
  }

  /**
   * [SEボリューム変更]: that SE's volume to `to` over `durSec`, linearly from where it is (StorySoundManager.ChangeVolume
   * -> SoundManager.DOFade, as for the BGM), or at once for 0 s.
   */
  public fadeSeVolume(id: string, to: number, durSec: number) {
    for (const t of this.tracks) {
      if (t.id !== id || t.kind === "voice") continue;
      t.volFade = makeFade(t.scriptVol, to, durSec, this.fadeNow);
      if (t.volFade) {
        this.ensureFadeTimer();
      } else {
        t.scriptVol = to;
        this.applySeVolume(t);
      }
    }
  }

  /** Play a non-looping effect. `id` lets a later SE停止 stop it. */
  public playOneShotSe(id: string, url: string, scriptVol = 1.0, fadeSec = 0) {
    const t = this.createTrack(id, url, "oneshot", scriptVol, fadeSec > 0 ? 0 : 1);
    if (fadeSec > 0) this.fadeTrack(t, 1, fadeSec);
  }

  /** Stop every one-shot effect (used when jumping to another line). */
  public stopOneShotSes(fadeSec = 0.12) {
    for (const t of Array.from(this.tracks)) {
      if (t.kind === "oneshot") this.fadeTrack(t, 0, fadeSec, () => this.disposeTrack(t));
    }
  }

  public startAmbience(bed: AmbienceBed, fadeSec = 0) {
    const existing = this.ambience.get(bed.id);
    if (existing) {
      existing.scriptVol = bed.volume;
      existing.volFade = null;
      this.fadeTrack(existing, 1, fadeSec);
      if (existing.el.paused) existing.el.play().catch(() => {});
      return;
    }
    const t = this.createTrack(bed.id, bed.url, "bed", bed.volume, fadeSec > 0 ? 0 : 1);
    this.ambience.set(bed.id, t);
    if (fadeSec > 0) this.fadeTrack(t, 1, fadeSec);
  }

  /** SE停止: fade out an ambience bed (and any one-shot with the same id). */
  public stopAmbience(id: string, fadeSec = 0) {
    const bed = this.ambience.get(id);
    if (bed) {
      this.ambience.delete(id); // a restart during the fade-out gets a fresh element
      this.fadeTrack(bed, 0, fadeSec, () => this.disposeTrack(bed));
    }
    for (const t of Array.from(this.tracks)) {
      if (t.kind === "oneshot" && t.id === id) this.fadeTrack(t, 0, fadeSec, () => this.disposeTrack(t));
    }
  }

  /** Make the playing ambience beds match a line's snapshot (seek / new line), except `skipIds`. */
  public syncAmbience(beds: AmbienceBed[], fadeSec = 0.35, skipIds?: Set<string>, keepFades = false) {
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
        // reading on, a [SEボリューム変更] fade heading for this level runs on; otherwise the line's own level
        existing.scriptVol = bed.volume;
        existing.volFade = null;
        this.applySeVolume(existing);
      }
    }
  }

  // -------------------------------------------------------------------------
  // DSP bus snapshot
  // -------------------------------------------------------------------------

  /** スナップショット設定 / 解除: the game's CRI bus snapshot by name (null: none), applied at once like the game's
   * 0 ms fade (src/engine/busSnapshot.ts). `cutTails` (a jump, not the script's own change) drops the reverb still
   * ringing. */
  public setBusSnapshot(name: string | null, cutTails = false) {
    if (name === this.busSnapshot && !cutTails) return;
    this.busSnapshot = name;
    this.busFx?.apply(name, cutTails);
  }

  /** Load a part's reverbs (their impulse responses) once it's loaded, so they're ready by its first snapshot
   * command; without an AudioContext yet only the files are fetched, and decoded when it's made. */
  public prepareBusSnapshots(names: Iterable<string>) {
    this.partSnapshots = [...names];
    if (this.partSnapshots.length && !this.ctxFailed && audioContextCtor()) void this.busSnapshotsReady(this.partSnapshots);
  }

  /** Resolves once these snapshots' reverbs are built (or, before there's an AudioContext, their files fetched),
   * or have failed: the stage gate holds a line that uses one for it, so its first words don't play dry. */
  public busSnapshotsReady(names: Iterable<string>): Promise<void> {
    if (this.ctxFailed || !audioContextCtor()) return Promise.resolve();
    return this.busFx ? this.busFx.prepare(names) : prefetchReverbs(names);
  }

  public stopAll() {
    this.setBusSnapshot(null, true);
    this.stopVoice();
    this.detachBgm();
    this.currentBgmUrl = null;
    this.bgmFade = null;
    for (const t of Array.from(this.tracks)) this.disposeTrack(t);
    this.ambience.clear();
  }

  /** Tear down (Vite HMR replaces the module; don't leave orphaned audio playing). */
  public dispose() {
    this.stopAll();
    if (this.fadeTimer !== null) window.clearInterval(this.fadeTimer);
    this.fadeTimer = null;
    window.removeEventListener("pointerdown", this.unlock, { capture: true });
    window.removeEventListener("keydown", this.unlock, { capture: true });
    window.removeEventListener("pointerup", this.unlock, { capture: true });
    this.voiceAudio.removeAttribute("src");
    this.voiceAudio.load();
    this.bgmAudio.removeAttribute("src");
    this.bgmAudio.load();
    this.ctx?.close().catch(() => {});
    this.ctx = null;
  }
}
