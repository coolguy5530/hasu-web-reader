/**
 * What AudioMixer uses of an <audio> element. HTMLAudioElement is one; BufferedAudio is the other.
 */
export interface AudioPlayer {
  src: string;
  currentTime: number;
  readonly paused: boolean;
  readonly ended: boolean;
  readonly readyState: number;
  volume: number;
  loop: boolean;
  playbackRate: number;
  play(): Promise<void>;
  pause(): void;
  load(): void;
  removeAttribute(name: string): void;
  addEventListener(type: "ended" | "loadedmetadata" | "error", listener: () => void): void;
  removeEventListener(type: "ended" | "loadedmetadata" | "error", listener: () => void): void;
}

/** Decoded clips by URL: the one in memory now, or loaded (fetched and decoded) for it. */
export interface ClipLoader {
  get(url: string): AudioBuffer | undefined;
  load(url: string): Promise<AudioBuffer>;
}

const domError = (name: string, message: string) => new DOMException(message, name);

/**
 * How long play() waits for a suspended or interrupted context it resumed, before refusing like the element would. WebKit
 * lets a page that has had a gesture resume after an interruption (a call, the screen locking) without another one.
 */
const RESUME_WAIT_MS = 1500;

/**
 * An <audio> element's playback on a decoded Web Audio buffer, for the parts AudioMixer uses (AudioPlayer).
 *
 * WebKit (every iPhone browser) hands a MediaElementAudioSourceNode silence for a WebM element while the element plays
 * out loud by itself, around the mixer: on iPhones the voices and SEs (Opus .webm) skipped the mute, the volume settings,
 * the script's SE fades and the reverb, and the lip-sync analyser heard nothing (#210, docs/story-reader.md). There,
 * AudioMixer plays them on this instead: `output` goes into the same gains as the element's source node did.
 *
 * Like the element: setting `src` starts loading (the clip whole, unlike the element's streaming); play() starts once
 * it's in, and rejects with AbortError if pause() or a new `src` comes first, NotAllowedError if the AudioContext won't
 * run (no gesture yet), or the load's error; "loadedmetadata" fires when it's in, "error" if it can't be, "ended" at
 * the end of a clip that doesn't loop.
 */
export class BufferedAudio extends EventTarget implements AudioPlayer {
  readonly output: GainNode;
  loop = false;
  /** set before play() (the motions' SEs, at their cue's pitch: resampled, so pitch and length change together) */
  playbackRate = 1;
  private url = "";
  private buffer: AudioBuffer | null = null;
  /** bumped on every new `src`, so a load for an earlier one is dropped */
  private loadToken = 0;
  private loading = false;
  private source: AudioBufferSourceNode | null = null;
  /** position in the clip (s) when playback last started or paused */
  private offset = 0;
  /** the context's time when the source started at `offset` */
  private startedAt = 0;
  private atEnd = false;
  /** a play() waiting for the clip or the context */
  private pending: { resolve: () => void; reject: (e: unknown) => void } | null = null;

  constructor(
    private readonly ctx: AudioContext,
    private readonly clips: ClipLoader
  ) {
    super();
    this.output = ctx.createGain();
  }

  get src(): string {
    return this.url;
  }

  set src(url: string) {
    this.stopSource();
    this.rejectPending(domError("AbortError", "The source changed"));
    this.loadToken++;
    this.loading = false;
    this.url = url;
    this.buffer = url ? this.clips.get(url) ?? null : null;
    this.offset = 0;
    this.atEnd = false;
    this.load();
  }

  removeAttribute(name: string): void {
    if (name === "src") this.src = "";
  }

  get readyState(): number {
    return this.buffer ? 4 : 0; // HAVE_ENOUGH_DATA : HAVE_NOTHING
  }

  get paused(): boolean {
    return !this.source && !this.pending;
  }

  get ended(): boolean {
    return this.atEnd && !this.source;
  }

  get volume(): number {
    return this.output.gain.value;
  }

  set volume(v: number) {
    this.output.gain.value = v;
  }

  get currentTime(): number {
    if (!this.source) return this.offset;
    const t = this.offset + (this.ctx.currentTime - this.startedAt) * this.playbackRate;
    const dur = this.buffer?.duration ?? Infinity;
    return this.loop && dur > 0 ? t % dur : Math.min(t, dur);
  }

  set currentTime(t: number) {
    const dur = this.buffer?.duration ?? Infinity;
    const running = Boolean(this.source);
    this.stopSource();
    this.offset = Math.max(0, Math.min(t, dur));
    this.atEnd = false;
    if (running) this.startSource();
  }

  /** Start loading `src`, unless it's in or on its way. */
  load(): void {
    if (!this.url || this.buffer || this.loading) return;
    const token = this.loadToken;
    const url = this.url;
    this.loading = true;
    this.clips.load(url).then(
      (buf) => {
        if (token !== this.loadToken) return;
        this.loading = false;
        this.buffer = buf;
        this.dispatchEvent(new Event("loadedmetadata"));
        if (this.pending) this.startWhenRunning();
      },
      (e: unknown) => {
        if (token !== this.loadToken) return;
        this.loading = false;
        this.dispatchEvent(new Event("error"));
        this.rejectPending(e);
      }
    );
  }

  play(): Promise<void> {
    if (this.source) return Promise.resolve();
    if (!this.url) return Promise.reject(domError("NotSupportedError", "No source"));
    this.rejectPending(domError("AbortError", "A newer play() came"));
    const p = new Promise<void>((resolve, reject) => {
      this.pending = { resolve, reject };
    });
    if (this.buffer) this.startWhenRunning();
    else this.load();
    return p;
  }

  pause(): void {
    this.rejectPending(domError("AbortError", "The play() request was interrupted by a call to pause()"));
    if (!this.source) return;
    this.offset = this.currentTime;
    this.stopSource();
  }

  /** The clip is in and a play() waits: start it once the context runs (resuming it, as a gesture allows). */
  private startWhenRunning() {
    const pending = this.pending;
    if (!pending) return;
    const begin = () => {
      if (this.pending !== pending) return; // paused or superseded meanwhile
      if (this.ctx.state !== "running") {
        this.rejectPending(domError("NotAllowedError", `The AudioContext is ${this.ctx.state}`));
        return;
      }
      this.pending = null;
      if (this.atEnd && !this.loop) this.offset = 0;
      this.atEnd = false;
      this.startSource();
      pending.resolve();
    };
    if (this.ctx.state === "running") {
      begin();
      return;
    }
    const resumed = this.ctx.resume().catch(() => {});
    void Promise.race([resumed, new Promise((r) => setTimeout(r, RESUME_WAIT_MS))]).then(begin);
  }

  private startSource() {
    const buf = this.buffer;
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = this.loop;
    src.playbackRate.value = this.playbackRate;
    src.connect(this.output);
    src.onended = () => {
      if (src !== this.source) return; // stopped by pause, a seek or a new src
      this.source = null;
      src.disconnect();
      this.offset = buf.duration;
      this.atEnd = true;
      this.dispatchEvent(new Event("ended"));
    };
    this.startedAt = this.ctx.currentTime;
    src.start(this.startedAt, Math.min(this.offset, buf.duration));
    this.source = src;
  }

  private stopSource() {
    const src = this.source;
    if (!src) return;
    this.source = null;
    src.onended = null;
    try {
      src.stop();
    } catch {
      // never started
    }
    src.disconnect();
  }

  private rejectPending(e: unknown) {
    const pending = this.pending;
    this.pending = null;
    pending?.reject(e);
  }
}

/**
 * 20 ms of silence as Opus in WebM (517 bytes, ffmpeg anullsrc + libopus): whether decodeAudioData takes WebM here,
 * so BufferedAudio can play the voices and SEs (webmDecodes).
 */
const WEBM_PROBE =
  "GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQRChYECGFOAZwEAAAAAAAHVEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHGTbuMU6uEElTDZ1OsggE8TbuMU6uEHFO7a1OsggG/7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmoCrXsYMPQkBNgIRMYXZmV0GETGF2ZkSJiEA8AAAAAAAAFlSua/GuAQAAAAAAAGjXgQFzxYgAAAAAAAAAAZyBACK1nIN1bmSIgQCGhkFfT1BVU1aqg2MuoFa7hATEtACDgQIj44OEATEtAOGRn4EBtYhA53AAAAAAAGJkgRBV7oEAY6KTT3B1c0hlYWQBATgBgLsAAAAAABJUw2fRc3POY8CLY8WIAAAAAAAAAAFnyJlFo4dFTkNPREVSRIeMTGF2YyBsaWJvcHVzZ8ihRaOIRFVSQVRJT05Eh5MwMDowMDowMC4wMjgwMDAwMDAAH0O2dajngQCji4EAAIAIC+Y7I6tgoJahioEAFQAICKyzDsabgQd1ooQAzf5gHFO7a5G7j7OBALeK94EB8YIBkvCBAw==";

/**
 * Whether the voices and SEs play on BufferedAudio: a WebKit browser, whose media source node is silent for WebM (measured
 * in iOS 27 Simulator Safari, 2026-12-17; Chrome on desktop and Android hears it). Known at once, so the first ambience bed
 * a part starts is on it too; webmDecodes says later whether the decoding it needs works. Elsewhere they stay on <audio>
 * elements, which stream.
 */
export function webmSourceIsSilent(): boolean {
  return typeof navigator !== "undefined" && /^Apple/.test(navigator.vendor ?? "");
}

/** Whether decodeAudioData takes WebM (Opus) here. */
export function webmDecodes(ctx: AudioContext): Promise<boolean> {
  try {
    const bytes = Uint8Array.from(atob(WEBM_PROBE), (c) => c.charCodeAt(0));
    return ctx.decodeAudioData(bytes.buffer).then(
      () => true,
      () => false
    );
  } catch {
    return Promise.resolve(false);
  }
}
