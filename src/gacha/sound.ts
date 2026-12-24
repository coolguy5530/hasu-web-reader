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

export interface ActiveVoice {
  /** Monotonic playback id (changes on every new voice play, driving smooth subtitle cross-fades). */
  id: number;
  series: number;
  cue: string;
  source: "get" | "training" | "manual";
  /** `AudioContext.currentTime` when the voice started playing, or null while downloading/decoding. */
  startedAt: number | null;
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
  private voice: { src: AudioBufferSourceNode; gain: GainNode } | null = null;
  private voiceToken = 0;
  private currentVoice: ActiveVoice | null = null;
  private voiceIdSeq = 0;
  private ses = new Set<AudioBufferSourceNode>();
  private listeners = new Set<() => void>();
  private voiceListeners = new Set<() => void>();

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  subscribeVoice(fn: () => void): () => void {
    this.voiceListeners.add(fn);
    return () => this.voiceListeners.delete(fn);
  }

  private setActiveVoice(next: ActiveVoice | null): void {
    this.currentVoice = next;
    this.voiceListeners.forEach((fn) => fn());
  }

  activeVoice(): ActiveVoice | null {
    return this.currentVoice;
  }

  /** Current playback time (seconds) of `v` from the Web Audio hardware clock. */
  voiceTime(v: ActiveVoice | null): number {
    if (!v || v.startedAt === null || !this.ctx) return 0;
    return Math.max(0, this.ctx.currentTime - v.startedAt);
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
        this.watchers.get(path)?.(total ? loaded / total : 0);
        if (this.wantBgm && path === bgmPath(this.wantBgm)) this.notify();
      })
        .then((buf) => (buf ? buf : (loadFailed(path), null)))
        .catch(() => (loadFailed(path), null))
        .then((buf) => {
          // a failed download isn't kept: the next play or preload tries again (a phone's link drops for a moment)
          if (!buf && this.bytes.get(path) === b) this.bytes.delete(path);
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


  /** The card viewer's get movie: its own BGM and the card's get voice, the screen's BGM faded under it. */
  private moment: { series: number; bgm: MovieBgm | null; timers: number[]; voiceTimer: number | null; token: number; started?: boolean; overridden?: boolean; forceAudio?: boolean } | null = null;
  private momentToken = 0;

  /** The card page's training movie (`TrainingMovieAnimationSceneController.StartTrainingVideo`): plays `training_0001`
   * (EvolveTimes 1) or `message_0001` (EvolveTimes 2) on a timer once the movie starts playing. */
  private trainingMoment: { series: number; path: string; cue: string; delayS: number; timer: number | null; bgm: MovieBgm | null; started?: boolean; overridden?: boolean } | null = null;

  /** Before a movie's sound starts: the get movie's and training movie's moments end and any card voice fades out. */
  private clearCardSound(): void {
    const fade = this.voice ? VOICE_FADE_OUT_S : 0;
    this.endMoment(fade);
    this.endTrainingMoment(fade);
    this.stopVoice(fade);
  }

  /**
   * Start a card's get movie sound (the card viewer's "Get movie"): the screen's BGM fades out while the card's
   * collection BGM fades in. `movieStarted` then times the get voice (`gacha_0002`) as the pull
   * does (5 s into the movie: EndCardGet at 26.5 s, the Start state at 21.5 s), and the moment ends when the voice does.
   * `forceAudio`: a tap on the card page, which has no sound button, plays it with the gacha's sound off.
   */
  startMoment(series: number, override: number | undefined, opts: { forceAudio?: boolean } = {}): void {
    this.clearCardSound();
    const forceAudio = !!opts.forceAudio;
    if (forceAudio) {
      playbackSession();
      this.unlock(true);
    }
    const ctx = this.ctx;
    const bus = this.bgmBus;
    if ((!forceAudio && !this.on) || !ctx || !bus) return;
    const token = ++this.momentToken;
    this.moment = { series, bgm: null, timers: [], voiceTimer: null, token, forceAudio };
    // the voice on hand by the time it's due, 5 s on (a slow link would start it late, the line running behind)
    void this.fetchBytes(voicePath(series, 2));
    if (this.bgm) {
      const screen = this.bgm.loop;
      screen.fadeTo(0, FADE_S);
      this.moment.timers.push(window.setTimeout(() => this.moment?.token === token && screen.pause(), FADE_S * 1000));
    }
    const m = this.moment;
    this.playMovieBgm(override, DEFAULT_START_BGM, () => this.moment === m, (b) => (m.bgm = b));
  }

  /** A card movie's BGM fading in (BgmPlayManager.PlayCollectionBgm), or `fallback` when it can't load; `set` hands it
   * to the movie if `live` says the movie is still on. */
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
      set({ loop, path: bgmPath(id) });
      loop.volume = 0;
      loop.play();
      loop.fadeTo(json?.bgm[id]?.vol ?? 1, FADE_S);
    });
  }

  /** The get movie has started playing: its voice (`gacha_0002`) 5 s in; the moment ends when the voice does
   *  (playCardVoice). A music card has no voice: the moment lasts while the movie does, until the viewer moves on. */
  movieStarted(): void {
    const m = this.moment;
    if (!m || m.started || m.overridden) return;
    m.started = true;
    void loadSoundJson().then((json) => {
      if (this.moment !== m || m.overridden || !json?.voice[String(m.series)]?.[1]) return;
      m.voiceTimer = window.setTimeout(() => {
        if (this.moment === m && !m.overridden) this.playCardVoice(m.series, voicePath(m.series, 2), "gacha_0002", { source: "get", forceAudio: m.forceAudio });
      }, VOICE_DELAY_S * 1000);
    });
  }

  /** End the get movie's sound: its BGM fades out, the screen's fades back in where it was. */
  endMoment(voiceFadeS = 0): void {
    const m = this.moment;
    if (!m) return;
    this.moment = null;
    m.timers.forEach((id) => clearTimeout(id));
    if (m.voiceTimer !== null) clearTimeout(m.voiceTimer);
    if (this.currentVoice?.source === "get" || !this.currentVoice) this.stopVoice(voiceFadeS);
    this.forget(voicePath(m.series, 2));
    if (m.bgm) this.endMovieBgm(m.bgm);
    if (this.bgm && this.on) {
      const screen = this.bgm.loop;
      if (screen.paused) {
        screen.volume = 0;
        screen.play();
      }
      screen.fadeTo(this.bgm.vol, FADE_S);
    }
  }

  /**
   * Prepare the training movie's line (`training_0001` or `message_0001`, as
   * `TrainingMovieAnimationSceneController.StartTrainingVideo` plays them), fetching it ahead; `trainingMovieStarted()`
   * starts its timer once the movie plays. `bgm`: the movie's StyleMovies.OverrideBgm (DR cards and a few URs), which the
   * gallery's popup starts with the movie and keeps until it closes; without one, no BGM plays.
   */
  startTrainingMoment(series: number, path: string, cue: string, delayS: number, bgm?: number): void {
    this.clearCardSound();
    playbackSession();
    this.unlock(true);
    const tm = { series, path, cue, delayS, timer: null, bgm: null as MovieBgm | null };
    this.trainingMoment = tm;
    void this.fetchBytes(path);
    if (bgm) this.playMovieBgm(bgm, null, () => this.trainingMoment === tm, (b) => (tm.bgm = b));
  }

  /** The training movie has started playing: its line after `delayS`. */
  trainingMovieStarted(): void {
    const tm = this.trainingMoment;
    if (!tm || tm.started || tm.overridden) return;
    tm.started = true;
    const play = () => {
      if (this.trainingMoment === tm && !tm.overridden) this.playCardVoice(tm.series, tm.path, tm.cue, { source: "training", forceAudio: true });
    };
    if (tm.delayS <= 0.01) play();
    else tm.timer = window.setTimeout(play, tm.delayS * 1000);
  }

  /** Cancel the training movie's pending line, and fade it out if it's playing. */
  endTrainingMoment(voiceFadeS = VOICE_FADE_OUT_S): void {
    const tm = this.trainingMoment;
    if (!tm) return;
    this.trainingMoment = null;
    if (tm.timer !== null) clearTimeout(tm.timer);
    if (this.currentVoice?.source === "training") this.stopVoice(voiceFadeS);
    this.forget(tm.path);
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
    this.playCardVoice(series, voicePath(series, k), `gacha_000${k}`, { source: "get", fadeOutS: 0, fadeInS: VOICE_ANTI_CLICK_S });
  }

  /**
   * Play a card voice line on the voice channel, fading out the one playing. A line tapped in Voices (`manual`) over a
   * get or training movie cancels the movie's pending line; the get movie's BGM stays under it and fades out when it
   * ends, is stopped or fails to load.
   */
  playCardVoice(
    series: number,
    path: string,
    cue: string,
    opts: { source?: "get" | "training" | "manual"; fadeOutS?: number; fadeInS?: number; forceAudio?: boolean } = {},
  ): void {
    const source = opts.source ?? "manual";
    if (source === "get" && !opts.forceAudio && !this.on) return;
    if (source === "manual" || opts.forceAudio) playbackSession();
    // a tap or a card page's movie starts the context even with the gacha's sound off
    this.makeContext();
    const ctx = this.ctx;
    const bus = this.voiceBus;
    if (!ctx || !bus) return;
    if (ctx.state === "suspended") void ctx.resume().catch(() => {});

    const wasPlaying = !!this.voice;
    const fadeOutS = opts.fadeOutS ?? (wasPlaying ? VOICE_FADE_OUT_S : 0);
    const fadeInS = opts.fadeInS ?? (wasPlaying ? VOICE_FADE_IN_S : VOICE_ANTI_CLICK_S);
    if (source === "manual") {
      const m = this.moment;
      if (m) {
        if (m.voiceTimer !== null) clearTimeout(m.voiceTimer);
        m.voiceTimer = null;
        m.overridden = true;
      }
      const tm = this.trainingMoment;
      if (tm) {
        if (tm.timer !== null) clearTimeout(tm.timer);
        tm.timer = null;
        tm.overridden = true;
      }
    }

    this.fadeOutActiveSource(fadeOutS);
    const token = ++this.voiceToken;
    const id = ++this.voiceIdSeq;
    this.setActiveVoice({ id, series, cue, source, startedAt: null });
    // the movie this line belongs to, or the one a tapped line took over: it ends with the line
    const ownMoment = source === "get" || source === "manual" ? this.moment : null;
    const endOwnMoment = () => {
      if (ownMoment && this.moment === ownMoment && (source === "get" || ownMoment.overridden)) this.endMoment();
    };

    void Promise.all([this.buffer(path), loadSoundJson()]).then(([buf, json]) => {
      // a pull's own voices (playVoice, no moment) stay: the pull preloaded them and its result can play them again
      if (source !== "get" || ownMoment) this.forget(path);
      if (token !== this.voiceToken || (source === "get" && !opts.forceAudio && !this.on)) return;
      if (!buf) {
        if (this.currentVoice?.id === id) this.setActiveVoice(null);
        endOwnMoment();
        return;
      }
      const now = ctx.currentTime;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(1, now + Math.max(VOICE_ANTI_CLICK_S, fadeInS));
      gain.connect(bus);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(gain);
      src.start(now);
      const entry = { src, gain };
      this.voice = entry;
      this.setActiveVoice({ id, series, cue, source, startedAt: now });

      // the card's voice category's ducking (the ACF's ReactTable); a card without one ducks nothing, as in the game
      const duckLevel = json?.duck?.[String(series)] ?? 1;
      if (duckLevel < 1) this.duck(duckLevel);

      src.onended = () => {
        try {
          gain.disconnect();
        } catch {
          // already disconnected
        }
        if (this.voice !== entry) return;
        this.voice = null;
        this.duck(1);
        if (this.currentVoice?.id === id) this.setActiveVoice(null);
        endOwnMoment();
      };
    });
  }

  /** Fade out and stop the card voice playing (Voices' stop, leaving the card); a tapped line's get movie ends too. */
  stopCardVoice(fadeOutS = VOICE_FADE_OUT_S): void {
    const overrode = this.currentVoice?.source === "manual" && !!this.moment?.overridden;
    this.stopVoice(fadeOutS);
    if (overrode) this.endMoment();
  }

  private fadeOutActiveSource(fadeS: number): void {
    const v = this.voice;
    this.voice = null;
    if (!v) return;
    v.src.onended = null;
    const ctx = this.ctx;
    if (ctx && fadeS > 0.005) {
      const now = ctx.currentTime;
      v.gain.gain.cancelScheduledValues(now);
      v.gain.gain.setValueAtTime(v.gain.gain.value, now);
      v.gain.gain.linearRampToValueAtTime(0, now + fadeS);
      try {
        v.src.stop(now + fadeS + 0.02);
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
    } else {
      try {
        v.src.stop();
      } catch {
        // already stopped
      }
      try {
        v.gain.disconnect();
      } catch {
        // already disconnected
      }
    }
  }

  stopVoice(fadeS = 0): void {
    this.voiceToken++;
    const had = !!this.voice || !!this.currentVoice;
    this.fadeOutActiveSource(fadeS);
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
export function useActiveVoice(): ActiveVoice | null {
  return useSyncExternalStore(
    (fn) => gachaSound.subscribeVoice(fn),
    () => gachaSound.activeVoice(),
  );
}
