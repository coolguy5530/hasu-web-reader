/**
 * Playback clock for the viewer: the live's audio when it can play, otherwise (missing file,
 * unsupported codec, autoplay blocked) a silent wall-clock timer, so Play always works.
 *
 * The audio is the master clock, the way video players slave the picture to it: after Play or a
 * seek the clock holds still until the audio is actually playing, and it freezes while the audio
 * stalls (`waiting`). Starting the wall clock at once ran the animation ahead of the still-buffering
 * audio, and the later snap back to it showed as a stutter on every play, pause/play and ±5 s skip.
 * "Actually playing" is read off the audio's time, not its events: after a seek or Play, Chrome on a
 * Mac fires `seeked`, `canplay` and `playing` within a millisecond, its currentTime runs on by one
 * output buffer (17–20 ms on the built-in speakers, 170 ms with an 8192-frame buffer), holds there
 * while the output starts (50–270 ms), and only then runs (2026-12-18, every trace). Releasing on
 * the events ran the picture up to 290 ms ahead of the sound, then snapped it back: "jumps twice". So
 * the hold ends when the audio's time, having fallen STALL_MS behind the wall clock since it first
 * moved, is RESUME_S past that point and moving steadily, or once it has been moving RUN_MAX_MS
 * without such a pause. The picture never runs backwards either: up to MAX_WAIT_S ahead of the
 * audio, it waits for it. It waits as
 * long as the audio takes, as a video player waits on its stream (`waiting` drives the viewer's
 * spinner): running on after a timeout put the picture seconds ahead of a first load's audio, then
 * snapped it back when the sound came. Past SLOW_START_MS the viewer offers to go on without sound
 * (`playSilently`); it runs silently by itself only when the audio fails, and past the audio's end
 * (the motion can run on after the archive video's audio stops). Play and pause from outside the
 * viewer (lock screen, media keys) are followed too, also while running without sound.
 */
// a phone seeking into an unbuffered stretch of a two-hour m4a over cellular can take this long
const SLOW_START_MS = 4000;
/** Drift beyond this is a real jump (a stall we missed, a seek): snap to the audio. */
const SNAP_DRIFT_S = 0.25;
/** Smaller drift is eased out over a few audio updates instead of jumping. */
const EASE_DRIFT_S = 0.03;
const EASE_FRACTION = 0.25;
/** Ahead of the audio by more than this isn't output latency but a move the clock didn't make (a lock-screen scrub): snap. */
const MAX_WAIT_S = 1;
/**
 * The audio having fallen this far behind the wall clock since it first moved in a hold is its output starting
 * (Chrome: 49–270 ms). Counted from the audio's own progress, not frame gaps: slow frames during the buffer's run
 * don't add to it.
 */
const STALL_MS = 40;
/** Past where the hold put it by more than this, the audio has started running (above a seek's few ms of frame alignment). */
const MOVED_S = 0.005;
/** Off where steady playback could have taken it by more than this, the audio's time jumped (a dropped or late seek). */
const JUMP_S = 0.1;
/**
 * After that pause, it plays once it is this far past where it stalled, moving at least half the playback rate
 * (with an 8192-frame buffer it first steps 14 ms and holds again ~90 ms).
 */
const RESUME_S = 0.02;
/**
 * Moving this long with no such pause and the audio is taken as playing. Wall time, not distance: after a pause
 * with an 8192-frame buffer its currentTime reads 0.3 s off where it was put, before it has played anything.
 */
const RUN_MAX_MS = 300;
/**
 * The run-then-hold start above was measured in Chrome. Other engines (Safari, every iOS browser, Firefox) aren't
 * measured: their hold ends once the audio's time has moved RESUME_S on at a steady pace. userAgentData only exists in
 * secure contexts (not a dev server on a LAN IP), so the UA string too; iOS Chrome is WebKit and says CriOS.
 */
const CHROMIUM = typeof navigator !== "undefined" && ("userAgentData" in navigator || /\bChrome\/\d/.test(navigator.userAgent));

export class PlaybackClock {
  private base = 0;
  /**
   * performance.now() when the wall clock last started from `base`; null while held or paused. Later than now
   * while the picture waits for audio it ran ahead of (sync()).
   */
  private startedAt: number | null = null;
  /** Play was pressed (and not paused since): the clock is playing or waiting for the audio. */
  private running = false;
  /** Waiting for the audio to start after Play, a seek or a stall: `time` holds at `base`. */
  private holding = false;
  /** performance.now() when the current hold began. */
  private holdSince = 0;
  /**
   * This hold restarts the audio's output (a seek or Play: Chrome's run-then-hold start), rather than waiting out a
   * stall mid-play (`waiting`), where the sound comes back as soon as the data does.
   */
  private outputRestarts = true;
  /** What sync() watches in a hold (watch() resets it): where the hold put the audio (a seek's target, else where it was), */
  private holdFrom = 0;
  /** the last value it saw, and since when (performance.now()), */
  private heldValue = Number.NaN;
  private heldSince = 0;
  /** when the audio first moved past holdFrom, and epoch() (in sync) then, */
  private movedSince = Number.NaN;
  private movedEpoch = Number.NaN;
  /** and where it stood still (fell STALL_MS behind), once it has: it plays once RESUME_S past it. */
  private stalledAt = Number.NaN;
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
    // `playing`, `seeked` and `canplay` come before the sound does, so sync() ends a hold off the audio's time; but
    // sync() runs on animation frames, which stop in a hidden tab or with the screen locked: there, end it on these
    const started = () => {
      if (this.holding && document.hidden && !audio.paused && audio.readyState >= 3) this.release(this.releaseFromAudio ? audio.currentTime : undefined);
    };
    audio.addEventListener("playing", started);
    audio.addEventListener("seeked", started);
    audio.addEventListener("canplay", started);
    document.addEventListener("visibilitychange", started);
    // a stall while playing: freeze instead of running ahead of the silent audio
    audio.addEventListener("waiting", () => {
      if (this.running && this.audible && !this.holding) this.hold(this.time, false);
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
    return this.base + (Math.max(0, performance.now() - this.startedAt) / 1000) * this.rateValue;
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
      if (this.holding) this.watch(t);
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
    const now = performance.now();
    // a picture waiting for the audio (sync()) keeps waiting for the same stretch of it, at the new rate
    if (this.startedAt !== null) this.startedAt = now + (Math.max(0, this.startedAt - now) * this.rateValue) / r;
    // a hold's watch measures the audio against the wall clock at one rate: start it over
    if (this.holding) this.watch(this.audio.currentTime);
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
  private hold(at = this.time, outputRestarts = true) {
    this.base = at;
    this.startedAt = null;
    this.holding = true;
    this.holdSince = performance.now();
    this.outputRestarts = outputRestarts;
    this.watch(this.audio.currentTime); // a seek after this watches from its target (seekAudio)
    this.retried = false;
    this.lastAudioTime = -1;
  }

  /** Watch the audio's time from `from` for the sound starting (sync()). */
  private watch(from: number) {
    this.holdFrom = from;
    this.heldValue = Number.NaN;
    this.heldSince = performance.now();
    this.movedSince = this.movedEpoch = this.stalledAt = Number.NaN;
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
   * a large one (a missed stall or seek) snaps. Ahead of the audio, the picture waits for it instead
   * of stepping back (the whole lead for a snap, an ease's share of it otherwise). Also ends a hold
   * once the audio really plays (see the top of the file).
   */
  sync() {
    if (!this.running || !this.audible || this.audio.paused || this.audio.readyState < 2) return;
    const at = this.audio.currentTime;
    if (this.holding) {
      if (this.audio.readyState < 3) return;
      const now = performance.now();
      const ref = Number.isNaN(this.heldValue) ? this.holdFrom : this.heldValue;
      if (at < ref - JUMP_S || at > ref + ((now - this.heldSince) / 1000) * this.rateValue + JUMP_S) {
        // off where steady playback could have taken it: a jump (Chrome can drop the seek play() makes after a
        // pause, and plays on from where it was); watch it from here, and follow it on release
        this.watch(at);
        this.releaseFromAudio = true;
      }
      const moved = at - this.holdFrom > MOVED_S;
      // the wall time the audio would have started at, had it run steadily to `v`
      const epoch = (v: number) => now - ((v - this.holdFrom) / this.rateValue) * 1000;
      if (moved && Number.isNaN(this.movedSince)) {
        this.movedSince = now;
        this.movedEpoch = epoch(at);
      }
      if (moved && Number.isNaN(this.stalledAt) && epoch(at) - this.movedEpoch >= STALL_MS) this.stalledAt = at;
      if (at === this.heldValue) return;
      // moving at half the playback rate or more since the last value showed
      const steady = at - this.heldValue >= ((now - this.heldSince) / 1000) * this.rateValue * 0.5;
      const plays =
        CHROMIUM && this.outputRestarts
          ? (steady && at - this.stalledAt >= RESUME_S) || (Number.isNaN(this.stalledAt) && now - this.movedSince >= RUN_MAX_MS)
          : steady && at - this.holdFrom >= RESUME_S;
      if (plays) {
        // the sound has started: run from where the audio is (after a seek), or from our own exact time plus
        // how far the audio has run (a resume that didn't seek)
        this.release(this.releaseFromAudio ? at : this.base + (at - this.holdFrom));
        this.lastAudioTime = at;
        return;
      }
      this.heldValue = at;
      this.heldSince = now;
      return;
    }
    if (at === this.lastAudioTime) return;
    this.lastAudioTime = at;
    const drift = at - this.time;
    if (drift > SNAP_DRIFT_S || drift < -MAX_WAIT_S) {
      this.base = at;
      this.startedAt = performance.now();
    } else if (drift > EASE_DRIFT_S) {
      this.base += drift * EASE_FRACTION;
    } else if (drift < -EASE_DRIFT_S) {
      const wait = (drift < -SNAP_DRIFT_S ? -drift : -drift * EASE_FRACTION) / this.rateValue;
      this.base = this.time;
      this.startedAt = performance.now() + wait * 1000;
    }
  }
}
