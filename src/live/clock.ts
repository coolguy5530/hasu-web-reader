/**
 * Playback clock for the viewer: the live's audio when it can play, otherwise (missing file,
 * unsupported codec, autoplay blocked) a silent wall-clock timer, so Play always works.
 *
 * The audio is the master clock, the way video players slave the picture to it: after Play or a
 * seek the clock holds still until the audio is actually playing (`playing` / `seeked` with data),
 * and it freezes while the audio stalls (`waiting`). Starting the wall clock at once ran the
 * animation ahead of the still-buffering audio, and the later snap back to it showed as a stutter
 * on every play, pause/play and ±5 s skip. It waits as long as the audio takes, as a video player
 * waits on its stream (`waiting` drives the viewer's spinner): running on after a timeout put the
 * picture seconds ahead of a first load's audio, then snapped it back when the sound came. Past
 * SLOW_START_MS the viewer offers to go on without sound (`playSilently`); it runs silently by
 * itself only when the audio fails, and past the audio's end (the motion can run on after the archive
 * video's audio stops). Play and pause from outside the viewer (lock screen, media keys) are followed
 * too, also while running without sound.
 */
// a phone seeking into an unbuffered stretch of a two-hour m4a over cellular can take this long
const SLOW_START_MS = 4000;
/** Drift beyond this is a real jump (a stall we missed, a seek): snap to the audio. */
const SNAP_DRIFT_S = 0.25;
/** Smaller drift is eased out over a few audio updates instead of jumping. */
const EASE_DRIFT_S = 0.03;
const EASE_FRACTION = 0.25;

export class PlaybackClock {
  private base = 0;
  /** performance.now() when the wall clock last started from `base`; null while held or paused. */
  private startedAt: number | null = null;
  /** Play was pressed (and not paused since): the clock is playing or waiting for the audio. */
  private running = false;
  /** Waiting for the audio to start after Play, a seek or a stall: `time` holds at `base`. */
  private holding = false;
  /** performance.now() when the current hold began. */
  private holdSince = 0;
  /** Our own pause() of the audio (playSilently, a seek past its end), which the `pause` listener must not take for the user's. */
  private ownPause = false;
  /** play() was retried once in this hold after an abort that wasn't our own pause. */
  private retried = false;
  /** Release from the audio's time (after a seek) rather than our own `base` (a resume that didn't seek). */
  private releaseFromAudio = true;
  /** The audio time at the last sync, to correct drift only on fresh samples (currentTime is coarse). */
  private lastAudioTime = -1;
  private rateValue = 1;
  /** Set when the audio failed to load or play; the clock then runs silently. */
  silentReason: string | null = null;

  constructor(private audio: HTMLAudioElement) {
    audio.addEventListener("error", () => {
      this.silentReason = audio.error?.message || "audio failed to load";
      this.release();
    });
    // the audio is (again) producing sound: start the clock from where it actually is
    const started = () => {
      if (this.holding && !audio.paused && audio.readyState >= 3) this.release(this.releaseFromAudio ? audio.currentTime : undefined);
    };
    audio.addEventListener("playing", started);
    audio.addEventListener("seeked", started);
    audio.addEventListener("canplay", started);
    // a stall while playing: freeze instead of running ahead of the silent audio
    audio.addEventListener("waiting", () => {
      if (this.running && this.audible && !this.holding) this.hold();
    });
    // play/pause from outside the viewer (lock screen, Control Center, media keys, unplugged headphones).
    // Our own play()/pause() change `running` before these events arrive, so they're ignored here, and so
    // is an event a later call has overtaken (`paused` is already current when the queued event runs);
    // the end of the audio isn't a pause (the clock runs on silently, and a seek back restarts the audio)
    audio.addEventListener("pause", () => {
      if (this.ownPause) {
        this.ownPause = false;
        return;
      }
      if (this.running && audio.paused && !audio.ended) this.pause();
    });
    // The system plays the audio (lock screen, media keys): play from the clock's time, with sound, whether the
    // clock was paused or running without it. The audio can be far from the clock: where playSilently paused it,
    // where a seek left it while silent (those don't move the audio), or at its end in the silent tail.
    audio.addEventListener("play", () => {
      if (audio.paused) return;
      const silent = this.silentReason !== null && !audio.error;
      if (this.running && !silent && !this.pastEnd(this.time)) return; // our own play(): already in step
      const t = this.time;
      this.running = true;
      if (!audio.error) this.silentReason = null;
      if (this.pastEnd(t)) {
        // nothing of the audio left to play there: the clock runs on silently
        this.parkAtEnd();
        this.clearHold();
        this.startedAt = performance.now();
        return;
      }
      this.releaseFromAudio = true;
      this.hold(t);
      if (Math.abs(audio.currentTime - t) > 0.1) this.seekAudio(t);
    });
    // seeking or playing on past the end of the audio (the motion can outlast it): run on silently
    audio.addEventListener("ended", () => this.release());
  }

  private get audible(): boolean {
    return this.silentReason === null && !this.audio.error;
  }

  get time(): number {
    // paused or held: exactly where it stopped (the paused audio's currentTime can be a step behind)
    if (this.startedAt === null) return this.base;
    return this.base + ((performance.now() - this.startedAt) / 1000) * this.rateValue;
  }

  set time(t: number) {
    this.base = t;
    if (this.running && this.audible && this.pastEnd(t)) {
      // nothing to wait for there (and play() at the end would restart the audio from 0); the audio goes to
      // its end, as if it had played out, or it plays on from where it was and the next sync() snaps back to it
      this.clearHold();
      this.startedAt = performance.now();
      this.parkAtEnd();
      return;
    }
    if (this.running && this.audible) {
      // playing: hold here until the audio has seeked and plays again
      this.releaseFromAudio = true;
      this.hold(t);
    } else if (this.startedAt !== null) this.startedAt = performance.now();
    if (this.audible) {
      this.seekAudio(t);
      // the audio had ended (or the system paused it): playing again is what releases the hold
      if (this.running && this.audio.paused) this.playAudio();
    }
  }

  get paused(): boolean {
    return !this.running;
  }

  /** Play was pressed and the clock is waiting for the audio (buffering): the viewer shows a spinner. */
  get waiting(): boolean {
    return this.running && this.holding && this.audible;
  }

  /** How long the clock has been waiting for the audio, in ms (0 when it isn't). */
  get waitedMs(): number {
    return this.waiting ? performance.now() - this.holdSince : 0;
  }

  /** The audio has kept the clock waiting past SLOW_START_MS (the viewer offers to play on without it). */
  get slowStart(): boolean {
    return this.waitedMs > SLOW_START_MS;
  }

  /** Go on without sound while the audio is slow to start; the next Play tries the audio again. */
  playSilently() {
    if (!this.waiting) return;
    this.silentReason = "Playing without sound: the audio was slow to load";
    this.pauseOwn();
    this.release();
  }

  /** Pause the audio ourselves (the `pause` listener lets it pass). */
  private pauseOwn() {
    if (this.audio.paused) return;
    this.ownPause = true;
    this.audio.pause();
  }

  /** Move the audio (unless it can't seek yet: it starts from 0 then, and play() / a seek lines it up). */
  private seekAudio(t: number) {
    try {
      this.audio.currentTime = t;
    } catch {
      // not seekable yet
    }
  }

  /**
   * The clock is past the end of the audio: put the audio at its end, stopped, the state it's in after
   * playing out (which the `pause` and `play` listeners know), not paused somewhere in the middle, where an
   * outside play would resume it and sync() pull the clock back to it.
   */
  private parkAtEnd() {
    this.pauseOwn();
    const d = this.audio.duration;
    if (Number.isFinite(d) && this.audio.currentTime < d) this.seekAudio(d);
  }

  /** At or past the end of the audio (the motion can run longer than the archive video's audio). */
  private pastEnd(t: number): boolean {
    const d = this.audio.duration;
    return Number.isFinite(d) && t >= d - 0.05;
  }

  get rate(): number {
    return this.rateValue;
  }

  set rate(r: number) {
    this.base = this.time;
    if (this.startedAt !== null) this.startedAt = performance.now();
    this.rateValue = r;
    this.audio.playbackRate = r;
    this.audio.preservesPitch = true;
  }

  play() {
    if (this.running) return;
    this.base = this.time;
    this.running = true;
    // a refused play() (autoplay policy) only silences this run: try the audio again each Play
    if (!this.audio.error) this.silentReason = null;
    // buffer the whole stream from the first Play on (metadata only until then, to spare page loads)
    if (this.audio.preload !== "auto") this.audio.preload = "auto";
    if (!this.audible || this.pastEnd(this.base)) {
      if (this.audible) this.parkAtEnd(); // the silent tail: the audio waits at its end, not mid-stream
      this.startedAt = performance.now();
      return;
    }
    // seeking to where the audio already is (give or take its coarse currentTime) only makes it buffer
    // again; without a seek the clock resumes from its own exact time (sync eases the small difference)
    this.releaseFromAudio = Math.abs(this.audio.currentTime - this.base) > 0.1;
    if (this.releaseFromAudio) this.audio.currentTime = this.base;
    this.hold(this.base);
    this.playAudio();
  }

  private playAudio() {
    this.audio.play().catch((e: unknown) => {
      // AbortError: pause() (ours, or the system's) or a load() rejected the pending play; not a failure. One
      // we didn't cause can leave the audio paused with the clock waiting for it for good: try once more (the
      // viewer offers to go on without sound past SLOW_START_MS either way)
      if (e instanceof DOMException && e.name === "AbortError") {
        if (this.running && this.holding && this.audio.paused && !this.retried) {
          this.retried = true;
          window.setTimeout(() => {
            if (this.running && this.holding && this.audio.paused) this.playAudio();
          });
        }
        return;
      }
      this.silentReason = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
      this.release();
    });
  }

  pause() {
    if (!this.running) return;
    this.base = this.time;
    this.running = false;
    this.clearHold();
    this.startedAt = null;
    this.audio.pause();
  }

  /** Hold the clock at `at` (default: now) until the audio plays. */
  private hold(at = this.time) {
    this.base = at;
    this.startedAt = null;
    this.holding = true;
    this.holdSince = performance.now();
    this.retried = false;
    this.lastAudioTime = -1;
  }

  /** Start (or resume) the wall clock, from `from` (the audio's time) when given. */
  private release(from?: number) {
    if (!this.holding) return;
    this.clearHold();
    if (!this.running) return;
    if (from !== undefined) this.base = from;
    this.startedAt = performance.now();
  }

  private clearHold() {
    this.holding = false;
  }

  /**
   * Keep the wall clock with the audio while it plays (the audio is the authority). currentTime only
   * advances in steps, so drift is measured when it has just changed: small drift is eased out,
   * a large one (a missed stall or seek) snaps.
   */
  sync() {
    if (!this.running || this.holding || !this.audible || this.audio.paused || this.audio.readyState < 2) return;
    const at = this.audio.currentTime;
    if (at === this.lastAudioTime) return;
    this.lastAudioTime = at;
    const drift = at - this.time;
    if (Math.abs(drift) > SNAP_DRIFT_S) {
      this.base = at;
      this.startedAt = performance.now();
    } else if (Math.abs(drift) > EASE_DRIFT_S) {
      this.base += drift * EASE_FRACTION;
    }
  }
}
