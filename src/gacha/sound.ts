import { useSyncExternalStore } from "react";
import { BgmLoop } from "../engine/bgmLoop";
import { assetUrl } from "../remoteAssets";
import { loadFailed } from "./telemetry";

/**
 * The gacha's sound (#156, docs/gacha.md; scripts/export_gacha_sound.py): its BGMs (bgm_gacha_home / start / result,
 * looped at the waves' loop points as the CRI player loops them), the `se_gacha_*` effects and the cards' gacha voices,
 * on Web Audio. The timings that depend on a voice (the UR cut-in ends when the start voice does) come from
 * gacha/sound.json's durations, not from playback, so they hold with the sound off or a file missing.
 */

export interface SoundJson {
  se: Record<string, number>;
  bgm: Record<string, { duration: number; loop: [number, number] | null; vol?: number }>;
  /** card series → [start voice (vo_card_<series>_gacha_0001), get voice (_0002)] durations in seconds */
  voice: Record<string, [number, number]>;
  /** card series → how far its voices duck the BGM (0.7 VO_system, 0.6 VO_adv); absent: no ducking */
  duck?: Record<string, number>;
}

let jsonPromise: Promise<SoundJson | null> | null = null;
export function loadSoundJson(): Promise<SoundJson | null> {
  jsonPromise ??= fetch(assetUrl("/assets/gacha/sound.json")).then((r) => (r.ok ? r.json() : null), () => null);
  return jsonPromise;
}

export const bgmPath = (id: string) => `/assets/gacha/sound/${id}.webm`;
/** what every bgmPath starts with (the BGMs are bgm_gacha_*) */
const BGM_PREFIX = bgmPath("bgm_").slice(0, -".webm".length);
/** The banner pull cue, also used for a collection override with the same ID and audio (docs/card-viewer.md). */
const DEFAULT_START_BGM = "bgm_gacha_start_0001";
export const startBgm = (id: number | undefined) =>
  id ? `bgm_gacha_start_${String(id).padStart(7, "0")}` : DEFAULT_START_BGM;
/** A card movie's BGM (StyleMovies.OverrideBgm, bgm_collection_gacha_<id:D8>): the pull cue with the same id and audio
 * where one is exported, else the collection cue's own file (the DR cards' 10000001). Without sound.json, the pull cue. */
const collectionBgm = (id: number | undefined, json: SoundJson | null) =>
  !id || !json || json.bgm[startBgm(id)] ? startBgm(id) : `bgm_collection_gacha_${String(id).padStart(8, "0")}`;
export const sePath = (key: string) => `/assets/gacha/sound/${key}.webm`;
export const voicePath = (series: number, k: 1 | 2) => `/assets/gacha/voice/${series}_${k}.webm`;

const STORE = "gacha:sound";
/** The card viewer's get movie fades and get voice timing. */
const FADE_S = 0.4;
const VOICE_DELAY_S = 5;
/** the BGM's ducking under a voice: its ramps, and the wait after the voice ends before it comes back */
const DUCK_S = 0.3;
const DUCK_DELAY_S = 0.1;
/** smooth voice cross-fade ramps when switching or overriding a playing card voice */
const VOICE_FADE_OUT_S = 0.22;
const VOICE_FADE_IN_S = 0.14;
const VOICE_ANTI_CLICK_S = 0.015;

/**
 * The card voice line on the voice channel, as the card page's play bar drives it: one clock that plays, pauses and
 * seeks. A line on its own (tapped in Voices, or a pull's) starts at 0 on its clock; a movie's line sits at the movie's
 * wait (`lead`: 5 s into the get movie, 4 s or 1 s into the training movie), the clock counting from the movie's start,
 * so the movie follows the clock (CardPage's Stage) and the line and picture stay together.
 */
export interface ActiveVoice {
  /** a new id for each line started (the subtitles fade between lines on it) */
  id: number;
  series: number;
  cue: string;
  source: "get" | "training" | "manual";
  /** a movie's line: the movie runs on this clock */
  movie: boolean;
  /** where the line starts on the clock, s */
  lead: number;
  /** the line's length, s (0 until its file is in) */
  length: number;
  /** the clock runs (false: paused, not started yet, or past the line's end) */
  playing: boolean;
  /** held by the bar (not just waiting for its movie to start): the movie holds too */
  paused: boolean;
  /** past the line's end: a movie's keeps looping its picture */
  ended: boolean;
  /** one more for each seek, for the movie to follow */
  seeks: number;
}

/** A card voice's file is let go once it has played (or its movie ended unplayed): a card page plays many long lines
 *  (message_0001 runs about 70 s, some 13 MB decoded), which kept would pile up on a phone; the browser's cache keeps
 *  the bytes for a replay. BGMs and SEs, few and reused, stay. */
const isCardVoice = (path: string) => path.startsWith("/assets/gacha/voice/") || path.startsWith("/assets/gacha/card-voice/");

/** Web Audio on an iPhone follows the ringer switch unless the page's audio session says it plays media: a tapped
 *  voice line or movie should be heard as an <audio> element is (Safari 16.4+; elsewhere there's no such switch). */
function playbackSession(): void {
  const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
  if (session) session.type = "playback";
}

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

/** A card movie's BGM and its file. */
type MovieBgm = { loop: BgmLoop; path: string };

/** what counts as the first interaction that lets sound start (pointerdown alone misses a keyboard or a scroll-free tap) */
const GESTURES = ["pointerdown", "touchend", "click", "keydown"] as const;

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
  private bgmBus: GainNode | null = null;
  private seBus: GainNode | null = null;
  private voiceBus: GainNode | null = null;
  private bytes = new Map<string, Promise<ArrayBuffer | null>>();
  private decoded = new Map<string, Promise<AudioBuffer | null>>();
  private bgm: { id: string; loop: BgmLoop; vol: number } | null = null;
  private wantBgm: string | null = null;
  /** the line's file and, while it sounds, its source; `keep`: a pull's own voice, preloaded, stays cached */
  private line: { path: string; buf: AudioBuffer | null; src: { node: AudioBufferSourceNode; gain: GainNode } | null; timer: number | null; keep: boolean; forceAudio: boolean } | null = null;
  /** the line's clock: while it runs, the context time at its 0; while it doesn't, where it stands */
  private clock = { t0: 0, at: 0 };
  private voiceToken = 0;
  private currentVoice: ActiveVoice | null = null;
  private voiceIdSeq = 0;
  private ses = new Set<AudioBufferSourceNode>();
  private listeners = new Set<() => void>();
  private voiceListeners = new Set<() => void>();
  /** for the line's download (useLineLoading): told when it moves, and when the line changes */
  private lineListeners = new Set<() => void>();

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  subscribeLine(fn: () => void): () => void {
    this.lineListeners.add(fn);
    return () => this.lineListeners.delete(fn);
  }

  subscribeVoice(fn: () => void): () => void {
    this.voiceListeners.add(fn);
    return () => this.voiceListeners.delete(fn);
  }

  private setActiveVoice(next: ActiveVoice | null): void {
    this.currentVoice = next;
    this.voiceListeners.forEach((fn) => fn());
    this.lineListeners.forEach((fn) => fn());
  }

  activeVoice(): ActiveVoice | null {
    return this.currentVoice;
  }

  /** Where the line's clock stands, s (a movie's counts from the movie's start). */
  position(): number {
    const v = this.currentVoice;
    if (!v || !this.ctx) return 0;
    return v.playing ? Math.max(0, this.ctx.currentTime - this.clock.t0) : this.clock.at;
  }

  /** The line's file while it isn't in yet: its download, 0..1, or null once downloaded and being decoded (or where the
   *  server gives no size); -1 when it's in, or there's no line. */
  lineLoading(): number | null {
    const line = this.line;
    if (!line || line.buf) return -1;
    const p = this.progress.get(line.path);
    // (in hundredths: what's shown, so a listener isn't told of every chunk)
    return p === undefined || p >= 1 ? null : Math.floor(p * 100) / 100;
  }

  /** How far into its line `v` is, s: negative before a movie's line starts. */
  voiceTime(v: ActiveVoice | null): number {
    return v && v === this.currentVoice ? this.position() - v.lead : -1;
  }

  /**
   * As the page opens: the audio context, started if the browser lets a page play sound before a tap (Chrome on a site
   * the person uses often, or arriving by a click on the same site; the game, an app, starts its BGM at once), else left
   * suspended until the first tap, click or key anywhere on the page (unlock). Either way the wanted BGM downloads and
   * decodes now, so it starts the moment sound is allowed.
   */
  autoStart(): void {
    if (!this.on || typeof window === "undefined") return;
    this.makeContext();
    const ctx = this.ctx;
    if (!ctx) return;
    const started = () => {
      if (ctx.state !== "running") return;
      ctx.removeEventListener("statechange", started);
      if (this.wantBgm && !this.bgm) this.playBgm(this.wantBgm);
    };
    ctx.addEventListener("statechange", started);
    // (a browser that allows autoplay resumes it; one that doesn't leaves it suspended, without an error to handle)
    if (ctx.state === "suspended") void ctx.resume().catch(() => {});
    if (this.wantBgm && !this.bgm) this.playBgm(this.wantBgm);
    started();
    if (!this.gestureHooked) {
      this.gestureHooked = true;
      const gesture = () => {
        this.unlock();
        if (this.ctx?.state === "running") for (const t of GESTURES) document.removeEventListener(t, gesture, true);
      };
      for (const t of GESTURES) document.addEventListener(t, gesture, true);
    }
  }

  private gestureHooked = false;

  private makeContext(): void {
    if (this.ctx) return;
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    this.ctx = new Ctx();
    // the game's mix, measured on its own CRI runtime (docs/gacha.md "Sound"): the default setting 0.7 is a bus volume
    // of 1.0 (SoundManager.ConvertSettingToBus); each BGM at its sheet's AcbVolume (0.25 on the gacha's); SEs as
    // decoded; a mono voice panned to the centre at equal power (0.707 a channel; Web Audio would send it at 1.0); and
    // the BGM ducked under a voice by its category (the ACF's ReactTable: ×0.7 under VO_system, ×0.6 under VO_adv)
    this.out = this.ctx.createGain();
    this.out.connect(this.ctx.destination);
    this.bgmBus = this.ctx.createGain();
    this.bgmBus.connect(this.out);
    this.seBus = this.ctx.createGain();
    this.seBus.connect(this.out);
    this.voiceBus = this.ctx.createGain();
    this.voiceBus.gain.value = Math.SQRT1_2;
    this.voiceBus.connect(this.out);
  }

  /** From a tap, click or key: makes (or resumes) the audio context, which browsers only allow in a user gesture. */
  unlock(force = false): void {
    if (!force && !this.on) return;
    this.makeContext();
    if (!this.ctx) return;
    if (this.ctx.state === "suspended") void this.ctx.resume().catch(() => {});
    if (this.on && this.wantBgm && !this.bgm) this.playBgm(this.wantBgm);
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
      this.endTrainingMoment(0);
      this.stopBgm(true);
      this.stopVoice();
      this.stopSe();
    }
    this.notify();
  }

  /** Fetch files ahead (decoded once the context exists); settles when they've all arrived or failed. `onEach` reports
   * each file's progress (0..1). */
  preload(paths: string[], onEach?: (path: string, fraction: number) => void): Promise<void> {
    return Promise.all(
      paths.map((p) => {
        if (onEach) this.watchers.set(p, (f) => onEach(p, f));
        return this.fetchBytes(p).then(() => {
          this.watchers.delete(p);
          onEach?.(p, 1);
        });
      }),
    ).then(() => {});
  }

  /** per path, a listener for its download's progress (preload's onEach) */
  private watchers = new Map<string, (fraction: number) => void>();

  private fetchBytes(path: string): Promise<ArrayBuffer | null> {
    let b = this.bytes.get(path);
    if (!b) {
      b = fetchWithProgress(assetUrl(path), (loaded, total) => {
        this.progress.set(path, total ? loaded / total : 0);
        if (this.line?.path === path) this.lineListeners.forEach((fn) => fn());
        this.watchers.get(path)?.(total ? loaded / total : 0);
        if (this.wantBgm && path === bgmPath(this.wantBgm)) this.notify();
      })
        .then((buf) => (buf ? buf : (loadFailed(path), null)))
        .catch(() => (loadFailed(path), null))
        .then((buf) => {
          // a failed download isn't kept: the next play or preload tries again (a phone's link drops for a moment)
          if (!buf && this.bytes.get(path) === b) {
            this.bytes.delete(path);
            this.progress.delete(path); // a retry starts from nothing, not where this one stopped
          }
          return buf;
        })
        .finally(() => {
          if (!path.startsWith(BGM_PREFIX)) return;
          this.bgmSettled.add(path);
          if (this.wantBgm && path === bgmPath(this.wantBgm)) this.notify();
        });
      this.bytes.set(path, b);
      this.bgmSettled.delete(path);
      // the BGM pill shows from the download's start (a response without a length reports progress only at its end)
      if (this.wantBgm && path === bgmPath(this.wantBgm)) this.notify();
    }
    return b;
  }

  /** Download progress (0..1) by path */
  private progress = new Map<string, number>();
  /** BGM downloads that have finished, arrived or failed */
  private bgmSettled = new Set<string>();
  /** BGMs being fetched and decoded for playing (buffer), until their AudioBuffer is ready or failed */
  private decoding = new Set<string>();

  private notify() {
    this.listeners.forEach((fn) => fn());
  }

  /**
   * The BGM the screen wants, until it plays: its download's progress, 0..1, while it downloads (before the first tap
   * too, when nothing can play yet: a shared link's first seconds are spent on it); null once it's in but still being
   * decoded, after the tap (no progress to tell, so the bar slides); -1 when there's nothing to wait for (no BGM wanted,
   * it's playing, it failed, the sound is off, or it's downloaded and only waiting for the first tap).
   */
  bgmLoading(): number | null {
    if (!this.on || !this.wantBgm || this.bgm) return -1;
    const path = bgmPath(this.wantBgm);
    if (this.bytes.has(path) && !this.bgmSettled.has(path)) return Math.round((this.progress.get(path) ?? 0) * 100) / 100;
    return this.ctx && this.decoding.has(path) ? null : -1;
  }

  private buffer(path: string): Promise<AudioBuffer | null> {
    const ctx = this.ctx;
    if (!ctx) return Promise.resolve(null);
    let d = this.decoded.get(path);
    if (!d) {
      // decodeAudioData detaches the bytes: decode a copy, so a failed decode can't spoil the cache
      d = this.fetchBytes(path).then((b) => (b ? ctx.decodeAudioData(b.slice(0)).catch(() => null) : null));
      this.decoded.set(path, d);
      // nothing to play (the download or the decode failed): not kept, so the next play tries again
      const mine = d;
      void d.then((buf) => {
        if (!buf && this.decoded.get(path) === mine) this.decoded.delete(path);
      });
      if (path.startsWith(BGM_PREFIX)) {
        this.decoding.add(path);
        void d.finally(() => {
          this.decoding.delete(path);
          this.notify();
        });
      }
    }
    return d;
  }

  /** BgmPlayManager.PlayGachaHome / PlayGachaStart / PlayGachaResult: one BGM at a time, looped. `fallback`: played
   * instead when `id` can't be loaded (PlayGachaStart plays the default when IsExistCue doesn't find the banner's). */
  playBgm(id: string, fallback?: string): void {
    if (this.bgm?.id !== id) this.stopBgm();
    this.wantBgm = id;
    if (this.bgm) return;
    const ctx = this.ctx;
    const bus = this.bgmBus;
    if (!this.on || !ctx || !bus) {
      // before the first tap nothing can play, but the download can start now (the BGM pill follows it), so the music
      // is in by the time the tap comes
      if (this.on) void this.fetchBytes(bgmPath(id));
      this.notify();
      return;
    }
    void Promise.all([this.buffer(bgmPath(id)), loadSoundJson()]).then(([buf, json]) => {
      if (!buf && fallback && fallback !== id && this.wantBgm === id && !this.bgm && this.on) return this.playBgm(fallback);
      if (!buf || this.wantBgm !== id || this.bgm || !this.on) return;
      const loop = new BgmLoop(ctx, bus, buf, json?.bgm[id]?.loop ?? null);
      loop.volume = json?.bgm[id]?.vol ?? 1;
      this.bgm = { id, loop, vol: json?.bgm[id]?.vol ?? 1 };
      loop.play();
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

  private start(buf: AudioBuffer, bus: GainNode | null): AudioBufferSourceNode | null {
    if (!this.ctx || !bus) return null;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(bus);
    src.start();
    return src;
  }

  /** The BGM under a voice: down to `level` over 0.3 s, back 0.1 s after the voice ends, over 0.3 s (the ACF's
   * ducking curve, as measured). */
  private duck(level: number): void {
    const g = this.bgmBus?.gain;
    if (!g || !this.ctx) return;
    const now = this.ctx.currentTime;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    if (level < 1) g.linearRampToValueAtTime(level, now + DUCK_S);
    else {
      g.setValueAtTime(g.value, now + DUCK_DELAY_S);
      g.linearRampToValueAtTime(1, now + DUCK_DELAY_S + DUCK_S);
    }
  }


  /** The card viewer's get movie: its own BGM and the card's get voice, the screen's BGM faded under it. `music`: its BGM
   *  is on (off once the line has ended, back on a replay); `overridden`: a line tapped in Voices took over. */
  private moment: { override: number | undefined; bgm: MovieBgm | null; timers: number[]; token: number; music: boolean; started?: boolean; overridden?: boolean; forceAudio?: boolean } | null = null;
  private momentToken = 0;

  /** The card page's training movie (`TrainingMovieAnimationSceneController.StartTrainingVideo`): its line,
   *  `training_0001` (EvolveTimes 1) or `message_0001` (EvolveTimes 2), on the movie's clock, and its BGM if it has one. */
  private trainingMoment: { bgm: MovieBgm | null; started?: boolean } | null = null;

  /** Before a movie's sound starts: the get movie's and training movie's moments end and any card voice fades out. */
  private clearCardSound(): void {
    const fade = this.line?.src ? VOICE_FADE_OUT_S : 0;
    this.endMoment(fade);
    this.endTrainingMoment(fade);
    this.stopVoice(fade);
  }

  /**
   * Start a card's get movie sound (the card viewer's "Get movie"): the screen's BGM fades out while the card's
   * collection BGM fades in, and its get voice (`gacha_0002`) waits on the movie's clock 5 s in, as the pull plays it
   * (EndCardGet at 26.5 s, the Start state at 21.5 s); `movieStarted` starts the clock. The BGM fades out when the voice
   * ends. A music card has no voice: the BGM lasts while the movie does, until the viewer moves on.
   * `forceAudio`: a tap on the card page, which has no sound button, plays it with the gacha's sound off.
   */
  startMoment(series: number, override: number | undefined, opts: { forceAudio?: boolean } = {}): void {
    this.clearCardSound();
    const forceAudio = !!opts.forceAudio;
    if (forceAudio) {
      playbackSession();
      this.unlock(true);
    }
    if ((!forceAudio && !this.on) || !this.ctx || !this.bgmBus) return;
    const token = ++this.momentToken;
    const m: NonNullable<GachaSound["moment"]> = { override, bgm: null, timers: [], token, music: false, forceAudio };
    this.moment = m;
    this.momentMusic(m, true);
    void loadSoundJson().then((json) => {
      if (this.moment !== m || m.overridden || !json?.voice[String(series)]?.[1]) return;
      this.begin(series, voicePath(series, 2), "gacha_0002", "get", { lead: VOICE_DELAY_S, movie: true, forceAudio });
      if (m.started && !this.currentVoice?.paused) this.play();
    });
  }

  /** The get movie's BGM on (the screen's fades out and pauses) or off (the screen's fades back in where it was). */
  private momentMusic(m: NonNullable<GachaSound["moment"]>, on: boolean): void {
    if (m.music === on || !this.ctx || !this.bgmBus) return;
    m.music = on;
    const screen = this.bgm?.loop;
    if (!on) {
      if (m.bgm) this.endMovieBgm(m.bgm);
      m.bgm = null;
      if (screen && this.on) {
        if (screen.paused) {
          screen.volume = 0;
          screen.play();
        }
        screen.fadeTo(this.bgm!.vol, FADE_S);
      }
      return;
    }
    const token = m.token;
    if (screen) {
      screen.fadeTo(0, FADE_S);
      m.timers.push(window.setTimeout(() => this.moment?.token === token && m.music && screen.pause(), FADE_S * 1000));
    }
    this.playMovieBgm(m.override, DEFAULT_START_BGM, () => this.moment === m && m.music && !m.bgm, (b) => {
      m.bgm = b;
      this.syncMusic(); // held on the bar while it loaded
    });
  }

  /** A card movie's BGM fading in (BgmPlayManager.PlayCollectionBgm), or `fallback` when it can't load; `set` hands it
   * to the movie, once it plays, if `live` says the movie is still on. */
  private playMovieBgm(override: number | undefined, fallback: string | null, live: () => boolean, set: (bgm: MovieBgm) => void): void {
    const ctx = this.ctx;
    const bus = this.bgmBus;
    if (!ctx || !bus) return;
    void loadSoundJson().then(async (json) => {
      let id = collectionBgm(override, json);
      let buf = await this.buffer(bgmPath(id));
      if (!buf && fallback && fallback !== id && live()) buf = await this.buffer(bgmPath((id = fallback)));
      if (!buf || !live()) return;
      const loop = new BgmLoop(ctx, bus, buf, json?.bgm[id]?.loop ?? null);
      loop.volume = 0;
      loop.play();
      loop.fadeTo(json?.bgm[id]?.vol ?? 1, FADE_S);
      set({ loop, path: bgmPath(id) });
    });
  }

  /** The get movie has started playing: its clock starts (its voice 5 s on). */
  movieStarted(): void {
    const m = this.moment;
    if (!m || m.started || m.overridden) return;
    m.started = true;
    if (this.currentVoice?.movie && this.currentVoice.source === "get" && !this.currentVoice.paused) this.play();
  }

  /** End the get movie's sound: its BGM fades out, the screen's fades back in where it was. */
  endMoment(voiceFadeS = 0): void {
    const m = this.moment;
    if (!m) return;
    m.timers.forEach((id) => clearTimeout(id));
    if (this.currentVoice?.source === "get" || !this.currentVoice) this.stopVoice(voiceFadeS);
    this.momentMusic(m, false);
    this.moment = null;
  }

  /**
   * Start the training movie's line (`training_0001` or `message_0001`, as
   * `TrainingMovieAnimationSceneController.StartTrainingVideo` plays them) on the movie's clock, `lead` s in, fetching it
   * ahead; `trainingMovieStarted()` starts the clock once the movie plays. `bgm`: the movie's StyleMovies.OverrideBgm
   * (DR cards and a few URs), which the gallery's popup starts with the movie and keeps until it closes (here, held while
   * the bar holds the movie); without one, no BGM plays.
   */
  startTrainingMoment(series: number, path: string, cue: string, lead: number, bgm?: number): void {
    this.clearCardSound();
    playbackSession();
    this.unlock(true);
    const tm: NonNullable<GachaSound["trainingMoment"]> = { bgm: null };
    this.trainingMoment = tm;
    this.begin(series, path, cue, "training", { lead, movie: true, forceAudio: true });
    if (bgm) this.playMovieBgm(bgm, null, () => this.trainingMoment === tm && !tm.bgm, (b) => {
      tm.bgm = b;
      this.syncMusic();
    });
  }

  /** The training movie has started playing: its clock starts. */
  trainingMovieStarted(): void {
    const tm = this.trainingMoment;
    if (!tm || tm.started) return;
    tm.started = true;
    if (this.currentVoice?.movie && this.currentVoice.source === "training" && !this.currentVoice.paused) this.play();
  }

  /** End the training movie's line, fading it out if it's playing, and its BGM. */
  endTrainingMoment(voiceFadeS = VOICE_FADE_OUT_S): void {
    const tm = this.trainingMoment;
    if (!tm) return;
    this.trainingMoment = null;
    if (this.currentVoice?.source === "training") this.stopVoice(voiceFadeS);
    if (tm.bgm) this.endMovieBgm(tm.bgm);
  }

  /** A movie's BGM ending with it: faded out, then let go, its decoded copy too (40 MB or so for two minutes; the bytes
   *  stay for a replay), unless the screen plays it. */
  private endMovieBgm({ loop, path }: MovieBgm): void {
    loop.fadeTo(0, FADE_S);
    window.setTimeout(() => loop.destroy(), FADE_S * 1000 + 50);
    if (!this.wantBgm || path !== bgmPath(this.wantBgm)) this.decoded.delete(path);
  }

  /** Let a card voice's file go (isCardVoice); one playing keeps its own buffer until it ends. */
  private forget(path: string): void {
    if (!isCardVoice(path)) return;
    this.bytes.delete(path);
    this.decoded.delete(path);
    this.progress.delete(path);
  }

  /** SoundManager.PlaySe */
  playSe(key: string): void {
    if (!this.on || !this.ctx) return;
    void this.buffer(sePath(key)).then((buf) => {
      const src = buf && this.on ? this.start(buf, this.seBus) : null;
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
    if (!this.on) return;
    this.begin(series, voicePath(series, k), `gacha_000${k}`, "get", { keep: true, fadeOutS: 0 });
  }

  /**
   * A line tapped in Voices: it starts on its own clock once its file is in, fading out the one playing. Over a get
   * movie, the movie's line stops and its BGM stays under this one, fading out when this one ends or is stopped.
   */
  playCardVoice(series: number, path: string, cue: string): void {
    playbackSession();
    if (this.moment) this.moment.overridden = true;
    this.begin(series, path, cue, "manual", { forceAudio: true });
  }

  /** Start a line on a fresh clock (not running: `play`, the movie's start, or its file arriving for a line on its
   *  own starts it), fading out the one before. */
  private begin(
    series: number,
    path: string,
    cue: string,
    source: ActiveVoice["source"],
    opts: { lead?: number; movie?: boolean; keep?: boolean; forceAudio?: boolean; fadeOutS?: number } = {},
  ): void {
    // a tap or a card page's movie starts the context even with the gacha's sound off
    this.makeContext();
    const ctx = this.ctx;
    if (!ctx || !this.voiceBus) return;
    if (ctx.state === "suspended") void ctx.resume().catch(() => {});
    this.stopSource(opts.fadeOutS ?? (this.line?.src ? VOICE_FADE_OUT_S : 0));
    if (this.line?.timer != null) clearTimeout(this.line.timer);
    const token = ++this.voiceToken;
    const movie = !!opts.movie;
    const line = (this.line = { path, buf: null as AudioBuffer | null, src: null, timer: null, keep: !!opts.keep, forceAudio: !!opts.forceAudio });
    this.clock = { t0: 0, at: 0 };
    this.setActiveVoice({ id: ++this.voiceIdSeq, series, cue, source, movie, lead: opts.lead ?? 0, length: 0, playing: false, paused: false, ended: false, seeks: 0 });
    void this.buffer(path).then((buf) => {
      if (!line.keep) this.forget(path);
      if (token !== this.voiceToken) return;
      // a file that didn't load or decode: no line (no bar showing it played); a get movie it took over ends, and a get
      // movie's own BGM goes on as a music card's does
      if (!buf) {
        const overrode = source === "manual" && !!this.moment?.overridden;
        this.stopVoice(0);
        if (overrode) this.endMoment();
        return;
      }
      line.buf = buf;
      this.update({ length: buf.duration });
      // a line on its own waits for its file, so it starts at its start; a movie's follows the movie's clock
      if (movie) this.syncLine();
      else if (!this.currentVoice?.paused) this.play();
    });
  }

  private update(patch: Partial<ActiveVoice>): void {
    if (this.currentVoice) this.setActiveVoice({ ...this.currentVoice, ...patch });
  }

  /** The movie a movie's line runs on is playing (its clock starts with it, not before). */
  private movieRunning(v: ActiveVoice): boolean {
    return v.source === "get" ? !!this.moment?.started : !!this.trainingMoment?.started;
  }

  /**
   * Run the clock from where it stands. A movie's line whose movie hasn't started yet only stops being held: the clock
   * starts with the movie (movieStarted). From the end, a movie starts over: back to its intro, the clock waiting for it
   * again (and the get movie's BGM back on with it).
   */
  play(): void {
    const v = this.currentVoice;
    const ctx = this.ctx;
    if (!v || !ctx || v.playing) return;
    if (v.source === "get" && !this.line?.forceAudio && !this.on) return;
    if (v.source !== "get" || this.line?.forceAudio) playbackSession();
    if (ctx.state === "suspended") void ctx.resume().catch(() => {});
    // a line on its own still downloading: only no longer held, it starts when its file is in (begin)
    if (!v.movie && !this.line?.buf) {
      this.update({ paused: false });
      return;
    }
    // (only a movie's line ends without being dropped)
    if (v.movie && (v.ended || !this.movieRunning(v))) {
      if (v.ended) {
        this.clock.at = 0;
        if (v.source === "get" && this.moment) this.moment.started = false;
        if (v.source === "training" && this.trainingMoment) this.trainingMoment.started = false;
      }
      this.update({ ended: false, paused: false, seeks: v.ended ? v.seeks + 1 : v.seeks });
      return;
    }
    this.clock.t0 = ctx.currentTime - this.clock.at;
    this.update({ playing: true, paused: false });
    this.syncMusic();
    this.syncLine();
  }

  /** The line will start on its own (its file is downloading, or its movie hasn't started yet). */
  waiting(v: ActiveVoice | null = this.currentVoice): boolean {
    return !!v && !v.playing && !v.paused && !v.ended;
  }

  /** Every control's play / pause (the bar, a Voices row, the list on the picture, Space or K): one running or about to
   *  start on its own is held; otherwise it plays (from the end, again). */
  toggle(): void {
    const v = this.currentVoice;
    if (!v) return;
    if (v.playing || this.waiting(v)) this.pause();
    else this.play();
  }

  /** Hold the clock (and the get movie's BGM) where it is. */
  pause(): void {
    const v = this.currentVoice;
    if (!v || v.paused || v.ended) return;
    // (held before its movie started, it stays held when the movie does)
    if (v.playing) this.clock.at = this.position();
    this.stopSource(0.04);
    this.duck(1);
    if (this.line?.timer != null) clearTimeout(this.line.timer);
    this.update({ playing: false, paused: true });
    this.syncMusic();
  }

  /** Move the clock to `t` s (a movie's from the movie's start), clamped to the line's end. */
  seek(t: number): void {
    const v = this.currentVoice;
    const ctx = this.ctx;
    if (!v || !ctx || !v.length) return;
    const end = v.lead + v.length;
    // a line on its own stops just short of its end: reaching it drops the line, and its bar with it, mid-drag
    const to = Math.min(v.movie ? end : end - 0.05, Math.max(0, t));
    this.stopSource(0.03);
    this.clock.at = to;
    if (v.playing) this.clock.t0 = ctx.currentTime - to;
    const ended = to >= end - 0.01;
    // a seek back from the end holds there, as a video player's does
    this.update({ seeks: v.seeks + 1, ended, playing: v.playing && !ended, paused: !ended && (v.paused || v.ended) });
    this.syncMusic();
    if (!ended) this.syncLine();
    else this.finish();
  }

  /** The bar's stop: a line on its own ends; a movie goes back to its start, held. */
  stop(): void {
    const v = this.currentVoice;
    if (!v) return;
    if (!v.movie) return this.stopCardVoice();
    this.pause();
    this.seek(0);
  }

  /** A movie's BGM goes with its line: held while the bar holds it (the get movie's off once its line has ended, as the
   *  game ends the moment with the voice; the training movie's plays on, as the gallery keeps it until the movie closes);
   *  the get movie's under a line tapped over it, held while that one is. */
  private syncMusic(): void {
    const v = this.currentVoice;
    if (!v) return;
    const hold = (bgm: MovieBgm | null | undefined) => {
      if (!bgm) return;
      if (v.paused && !bgm.loop.paused) bgm.loop.pause();
      else if (!v.paused && bgm.loop.paused) bgm.loop.play();
    };
    const m = this.moment;
    if (m?.overridden) {
      if (v.source === "manual") hold(m.bgm);
      return;
    }
    if (v.movie && v.source === "training") return hold(this.trainingMoment?.bgm);
    if (!m || !v.movie || v.source !== "get") return;
    if (v.ended) return this.momentMusic(m, false);
    this.momentMusic(m, true);
    hold(m.bgm);
  }

  /** Sound the line where the clock stands: now from the right point, later (a timer) before it, ended after it. */
  private syncLine(): void {
    const v = this.currentVoice;
    const line = this.line;
    const ctx = this.ctx;
    const bus = this.voiceBus;
    if (!v || !line || !ctx || !bus || !v.playing || !line.buf) return;
    if (line.timer !== null) clearTimeout(line.timer);
    line.timer = null;
    this.stopSource(0.03);
    const at = this.position() - v.lead;
    if (at < 0) {
      line.timer = window.setTimeout(() => this.syncLine(), -at * 1000);
      return;
    }
    if (at >= line.buf.duration) return this.finish();
    const now = ctx.currentTime;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(1, now + (at > 0.05 ? VOICE_FADE_IN_S : VOICE_ANTI_CLICK_S));
    gain.connect(bus);
    const node = ctx.createBufferSource();
    node.buffer = line.buf;
    node.connect(gain);
    node.start(now, at);
    const src = { node, gain };
    line.src = src;
    void loadSoundJson().then((json) => {
      // the card's voice category's ducking (the ACF's ReactTable); a card without one ducks nothing, as in the game
      const level = json?.duck?.[String(v.series)] ?? 1;
      if (line.src === src && level < 1) this.duck(level);
    });
    node.onended = () => {
      try {
        gain.disconnect();
      } catch {
        // already disconnected
      }
      if (line.src !== src) return;
      line.src = null;
      this.finish();
    };
  }

  /** The line has reached its end: a movie's stays, ended, its picture looping on (the get movie's
   *  BGM fades out, as the game ends the moment with the voice); a line on its own is done, and a get movie it took
   *  over ends with it. */
  private finish(): void {
    const v = this.currentVoice;
    if (!v) return;
    this.stopSource(0);
    this.duck(1);
    if (v.movie) {
      if (this.line?.timer != null) clearTimeout(this.line.timer);
      this.clock.at = v.lead + v.length;
      this.update({ playing: false, paused: false, ended: true });
      this.syncMusic();
      return;
    }
    const overrode = v.source === "manual" && !!this.moment?.overridden;
    this.stopVoice(0);
    if (overrode) this.endMoment();
  }

  /** Fade out and stop the card voice playing (Voices' stop, leaving the card); a tapped line's get movie ends too. */
  stopCardVoice(fadeOutS = VOICE_FADE_OUT_S): void {
    const overrode = this.currentVoice?.source === "manual" && !!this.moment?.overridden;
    this.stopVoice(fadeOutS);
    if (overrode) this.endMoment();
  }

  /** Silence the line's source, fading over `fadeS`; the line and its clock stay. */
  private stopSource(fadeS: number): void {
    const line = this.line;
    const v = line?.src;
    if (!line || !v) return;
    line.src = null;
    v.node.onended = null;
    const ctx = this.ctx;
    const stopAt = ctx && fadeS > 0.005 ? ctx.currentTime + fadeS : 0;
    if (ctx && stopAt) {
      v.gain.gain.cancelScheduledValues(ctx.currentTime);
      v.gain.gain.setValueAtTime(v.gain.gain.value, ctx.currentTime);
      v.gain.gain.linearRampToValueAtTime(0, stopAt);
    }
    try {
      v.node.stop(stopAt);
    } catch {
      // already stopped
    }
    window.setTimeout(() => {
      try {
        v.gain.disconnect();
      } catch {
        // already disconnected
      }
    }, fadeS * 1000 + 60);
  }

  /** Stop the line and drop it (no line on the channel). */
  stopVoice(fadeS = 0): void {
    this.voiceToken++;
    const had = !!this.line?.src || !!this.currentVoice;
    this.stopSource(fadeS);
    if (this.line?.timer != null) clearTimeout(this.line.timer);
    this.line = null;
    if (this.currentVoice) this.setActiveVoice(null);
    if (had) this.duck(1);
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

/** The wanted BGM's wait until it plays (gachaSound.bgmLoading): its download's progress, null while it's decoded, or -1. */
export function useBgmLoading(): number | null {
  return useSyncExternalStore(
    (fn) => gachaSound.subscribe(fn),
    () => gachaSound.bgmLoading(),
  );
}

/** The card voice line currently playing on the shared Web Audio voice bus (get movie or manual). */
/** The line's download (gachaSound.lineLoading): 0..1 in hundredths, null while there's no size to go by or it's being
 *  decoded, -1 once it's in or with no line. */
export function useLineLoading(): number | null {
  return useSyncExternalStore(
    (fn) => gachaSound.subscribeLine(fn),
    () => gachaSound.lineLoading(),
  );
}

export function useActiveVoice(): ActiveVoice | null {
  return useSyncExternalStore(
    (fn) => gachaSound.subscribeVoice(fn),
    () => gachaSound.activeVoice(),
  );
}
