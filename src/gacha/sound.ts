import { useSyncExternalStore } from "react";
import { BgmLoop } from "../engine/bgmLoop";
import { assetUrl } from "../remoteAssets";

/**
 * The gacha's sound (#156, docs/gacha.md; scripts/export_gacha_sound.py): its BGMs (bgm_gacha_home / start / result,
 * looped at the waves' loop points as the CRI player loops them), the `se_gacha_*` effects and the cards' gacha voices,
 * on Web Audio. The timings that depend on a voice (the UR cut-in ends when the start voice does) come from
 * gacha/sound.json's durations, not from playback, so they hold with the sound off or a file missing.
 */

export interface SoundJson {
  se: Record<string, number>;
  bgm: Record<string, { duration: number; loop: [number, number] | null }>;
  /** card series → [start voice (vo_card_<series>_gacha_0001), get voice (_0002)] durations in seconds */
  voice: Record<string, [number, number]>;
}

let jsonPromise: Promise<SoundJson | null> | null = null;
export function loadSoundJson(): Promise<SoundJson | null> {
  jsonPromise ??= fetch(assetUrl("/assets/gacha/sound.json")).then((r) => (r.ok ? r.json() : null), () => null);
  return jsonPromise;
}

export const bgmPath = (id: string) => `/assets/gacha/sound/${id}.webm`;
export const sePath = (key: string) => `/assets/gacha/sound/${key}.webm`;
export const voicePath = (series: number, k: 1 | 2) => `/assets/gacha/voice/${series}_${k}.webm`;

const STORE = "gacha:sound";
/** the card viewer's get movie: the pull's BGM under the movie, its fades, and when the get voice starts */
const MOMENT_BGM = "bgm_gacha_start_0001";
const FADE_S = 0.4;
const VOICE_DELAY_S = 5;

/** A download's bytes, reporting progress as they arrive (from Content-Length, readable cross-origin). */
export async function fetchWithProgress(url: string, onProgress: (loaded: number, total: number) => void): Promise<ArrayBuffer | null> {
  const r = await fetch(url);
  if (!r.ok) return null;
  const total = Number(r.headers.get("content-length")) || 0;
  if (!r.body || !total) {
    const b = await r.arrayBuffer();
    onProgress(b.byteLength, b.byteLength);
    return b;
  }
  const reader = r.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    onProgress(Math.min(loaded, total), total);
  }
  const all = new Uint8Array(loaded);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.length;
  }
  return all.buffer;
}

class GachaSound {
  on = (() => {
    try {
      return localStorage.getItem(STORE) !== "0";
    } catch {
      return true;
    }
  })();
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  private bytes = new Map<string, Promise<ArrayBuffer | null>>();
  private decoded = new Map<string, Promise<AudioBuffer | null>>();
  private bgm: { id: string; loop: BgmLoop } | null = null;
  private wantBgm: string | null = null;
  private voice: AudioBufferSourceNode | null = null;
  private voiceToken = 0;
  private ses = new Set<AudioBufferSourceNode>();
  private listeners = new Set<() => void>();

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** From a tap or click: makes (or resumes) the audio context, which browsers only allow in a user gesture. */
  unlock(): void {
    if (!this.on) return;
    if (!this.ctx) {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      this.ctx = new Ctx();
      this.out = this.ctx.createGain();
      this.out.gain.value = 0.7; // SoundManager.DEFAULT_SETTING_VOLUME, the volume settings' default
      this.out.connect(this.ctx.destination);
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
    if (this.wantBgm && !this.bgm) this.playBgm(this.wantBgm);
  }

  setOn(on: boolean): void {
    this.on = on;
    try {
      localStorage.setItem(STORE, on ? "1" : "0");
    } catch {
      // private mode: the choice lasts the page
    }
    if (on) this.unlock();
    else {
      this.endMoment();
      this.stopBgm(true);
      this.stopVoice();
      this.stopSe();
    }
    this.notify();
  }

  /** Fetch files ahead (decoded once the context exists). */
  preload(paths: string[]): void {
    for (const p of paths) this.fetchBytes(p);
  }

  private fetchBytes(path: string): Promise<ArrayBuffer | null> {
    let b = this.bytes.get(path);
    if (!b) {
      b = fetchWithProgress(assetUrl(path), (loaded, total) => {
        this.progress.set(path, total ? loaded / total : 0);
        if (this.wantBgm && path === bgmPath(this.wantBgm)) this.notify();
      }).catch(() => null);
      this.bytes.set(path, b);
    }
    return b;
  }

  /** Download progress (0..1) by path */
  private progress = new Map<string, number>();

  private notify() {
    this.listeners.forEach((fn) => fn());
  }

  /**
   * The BGM the screen wants, while it isn't playing yet (downloading, then decoding): its download's progress, 0..1,
   * or -1 when nothing is waiting (no BGM wanted, it's playing, or the sound is off or not started yet).
   */
  bgmLoading(): number {
    if (!this.on || !this.ctx || !this.wantBgm || this.bgm) return -1;
    return Math.round((this.progress.get(bgmPath(this.wantBgm)) ?? 0) * 100) / 100;
  }

  private buffer(path: string): Promise<AudioBuffer | null> {
    const ctx = this.ctx;
    if (!ctx) return Promise.resolve(null);
    let d = this.decoded.get(path);
    if (!d) {
      // decodeAudioData detaches the bytes: decode a copy, so a failed decode can't spoil the cache
      d = this.fetchBytes(path).then((b) => (b ? ctx.decodeAudioData(b.slice(0)).catch(() => null) : null));
      this.decoded.set(path, d);
    }
    return d;
  }

  /** BgmPlayManager.PlayGachaHome / PlayGachaStart / PlayGachaResult: one BGM at a time, looped. */
  playBgm(id: string): void {
    if (this.bgm?.id !== id) this.stopBgm();
    this.wantBgm = id;
    if (this.bgm) return;
    const ctx = this.ctx;
    const out = this.out;
    if (!this.on || !ctx || !out) return;
    void Promise.all([this.buffer(bgmPath(id)), loadSoundJson()]).then(([buf, json]) => {
      if (!buf || this.wantBgm !== id || this.bgm || !this.on) return;
      this.bgm = { id, loop: new BgmLoop(ctx, out, buf, json?.bgm[id]?.loop ?? null) };
      this.bgm.loop.play();
      this.notify();
    });
    this.notify();
  }

  /** keepWanted: the BGM comes back when the sound is turned on again */
  stopBgm(keepWanted = false): void {
    this.bgm?.loop.destroy();
    this.bgm = null;
    if (!keepWanted) this.wantBgm = null;
  }

  private start(buf: AudioBuffer): AudioBufferSourceNode | null {
    if (!this.ctx || !this.out) return null;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.out);
    src.start();
    return src;
  }

  /** The card viewer's get movie: its own BGM and the card's get voice, the screen's BGM faded under it. */
  private moment: { series: number; loop: BgmLoop | null; timers: number[]; token: number; started?: boolean } | null = null;
  private momentToken = 0;

  /**
   * Start a card's get movie sound (the card viewer's "Get movie"): the screen's BGM fades out while the pull's own BGM
   * under the movie (bgm_gacha_start_0001) fades in. `movieStarted` then times the get voice as the pull does (5 s
   * into the movie: EndCardGet at 26.5 s, the Start state at 21.5 s), and the moment ends when the voice does.
   */
  startMoment(series: number): void {
    this.endMoment();
    const ctx = this.ctx;
    const out = this.out;
    if (!this.on || !ctx || !out) return;
    const token = ++this.momentToken;
    this.moment = { series, loop: null, timers: [], token };
    if (this.bgm) {
      const screen = this.bgm.loop;
      screen.fadeTo(0, FADE_S);
      this.moment.timers.push(window.setTimeout(() => this.moment?.token === token && screen.pause(), FADE_S * 1000));
    }
    void Promise.all([this.buffer(bgmPath(MOMENT_BGM)), loadSoundJson()]).then(([buf, json]) => {
      if (!buf || this.moment?.token !== token) return;
      const loop = new BgmLoop(ctx, out, buf, json?.bgm[MOMENT_BGM]?.loop ?? null);
      loop.volume = 0;
      loop.play();
      loop.fadeTo(1, FADE_S);
      this.moment.loop = loop;
    });
  }

  /** The get movie has started playing: its voice 5 s in, and the moment's end when the voice ends. */
  movieStarted(): void {
    const m = this.moment;
    if (!m || m.started) return;
    m.started = true;
    void loadSoundJson().then((json) => {
      if (this.moment !== m) return;
      const length = json?.voice[String(m.series)]?.[1];
      m.timers.push(window.setTimeout(() => this.moment === m && this.playVoice(m.series, 2), VOICE_DELAY_S * 1000));
      // no voice (a music card): the moment lasts while the movie does, until the viewer moves on
      if (length) m.timers.push(window.setTimeout(() => this.moment === m && this.endMoment(), (VOICE_DELAY_S + length) * 1000));
    });
  }

  /** End the get movie's sound: its BGM fades out, the screen's fades back in where it was. */
  endMoment(): void {
    const m = this.moment;
    if (!m) return;
    this.moment = null;
    m.timers.forEach((id) => clearTimeout(id));
    this.stopVoice();
    if (m.loop) {
      const loop = m.loop;
      loop.fadeTo(0, FADE_S);
      window.setTimeout(() => loop.destroy(), FADE_S * 1000 + 50);
    }
    if (this.bgm && this.on) {
      const screen = this.bgm.loop;
      if (screen.paused) {
        screen.volume = 0;
        screen.play();
      }
      screen.fadeTo(1, FADE_S);
    }
  }

  /** SoundManager.PlaySe */
  playSe(key: string): void {
    if (!this.on || !this.ctx) return;
    void this.buffer(sePath(key)).then((buf) => {
      const src = buf && this.on ? this.start(buf) : null;
      if (!src) return;
      this.ses.add(src);
      src.onended = () => this.ses.delete(src);
    });
  }

  stopSe(): void {
    for (const s of this.ses) s.stop();
    this.ses.clear();
  }

  /** PlayVoice: a card's gacha voice, stopping the one before (one voice channel). */
  playVoice(series: number, k: 1 | 2): void {
    this.stopVoice();
    if (!this.on || !this.ctx) return;
    const token = this.voiceToken;
    void this.buffer(voicePath(series, k)).then((buf) => {
      if (!buf || token !== this.voiceToken || !this.on) return;
      this.voice = this.start(buf);
    });
  }

  stopVoice(): void {
    this.voiceToken++;
    this.voice?.stop();
    this.voice = null;
  }
}

export const gachaSound = new GachaSound();
// dev builds: for inspection from the console and the test scripts
if (import.meta.env.DEV) (window as unknown as { __gachaSound?: GachaSound }).__gachaSound = gachaSound;

/** Whether the sound is on (the header's speaker button). */
export function useSoundOn(): boolean {
  return useSyncExternalStore(
    (fn) => gachaSound.subscribe(fn),
    () => gachaSound.on,
  );
}

/** The wanted BGM's download progress while it isn't playing yet (gachaSound.bgmLoading), or -1. */
export function useBgmLoading(): number {
  return useSyncExternalStore(
    (fn) => gachaSound.subscribe(fn),
    () => gachaSound.bgmLoading(),
  );
}
