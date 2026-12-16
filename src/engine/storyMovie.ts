import type { MovieState } from "../types/scenario";

/**
 * The story's movies (`[動画表示 <name>]` / `[動画非表示]`, Tecotec.VideoShowCommand / VideoHideCommand, 5.1.0).
 *
 * The game plays `<name>.usm` with CriManaMovieHelper on StoryTransitionWindow's `Video Player`, a RawImage stretched
 * over the window's 1920 x 1080 rect: over the 3D view and the message window, under the transition layer (fades)
 * (ShowVideo, RVA 0x416AFAC). It plays once from the start, the story's timeline waiting for it to end
 * (IsWaitPlayEnd true), and its last frame stays up until 動画非表示 (HideVideo, RVA 0x416AB98). Pausing the story
 * pauses it (StoryTransitionWindow.PauseVideo, RVA 0x416B12C).
 *
 * Here it's an HTML <video> (scripts/export_story_movies.py: H.264 720p MP4) between the stage canvas and the fade
 * overlay. While it waits for data the line's timers hold (`onHold`), so the commands after it keep to the picture,
 * as the game's wait does; a movie that fails, or stalls for STALL_MS, releases them.
 */

/** a movie stuck this long without data lets the line go on without it */
const STALL_MS = 20000;

export class StoryMovie {
  private shown = false;
  /** shown as its last frame (a line's snapshot), not playing */
  private still = false;
  private stagePaused = false;
  private held = false;
  private stallTimer: number | null = null;
  private pendingSeek: (() => void) | null = null;
  /** the element has been played inside a user gesture, so it may play with sound later (iOS) */
  private unlocked = false;

  constructor(
    private readonly el: HTMLVideoElement,
    private readonly hooks: {
      /** the movie went up or came down (the reader hides the subtitles under it) */
      onShow: (shown: boolean) => void;
      /** the line's timeline must wait (the movie is buffering) or may go on */
      onHold: (held: boolean) => void;
      /** the movie's level (0 when muted) */
      volume: () => number;
    }
  ) {
    el.playsInline = true;
    el.preload = "none";
    el.addEventListener("waiting", this.onWaiting);
    el.addEventListener("playing", this.onPlaying);
    el.addEventListener("ended", this.onEnded);
    el.addEventListener("error", this.onError);
    // iOS lets a media element play with sound only once it has been played inside a gesture: the movie starts from
    // a timer 8 s into its line, so play it (and stop it at once) on the reader's taps until that has happened
    for (const type of ["pointerdown", "keydown", "touchend"]) window.addEventListener(type, this.unlock, { capture: true });
  }

  private unlock = () => {
    if (this.unlocked || this.shown) return;
    this.unlocked = true;
    for (const type of ["pointerdown", "keydown", "touchend"]) window.removeEventListener(type, this.unlock, { capture: true });
    const wasMuted = this.el.muted;
    this.el.muted = false;
    this.el.play().catch(() => {});
    this.el.pause();
    this.el.muted = wasMuted;
  };

  private onWaiting = () => {
    // after a network error the element can still play what it has, then wait for data that won't come
    if (this.shown && !this.still && !this.el.ended && !this.el.error) this.setHeld(true);
  };
  private onPlaying = () => this.setHeld(false);
  private onEnded = () => this.setHeld(false);
  private onError = () => {
    // a movie that can't load mustn't stop the story: go on without it
    if (this.shown) console.warn("[StoryMovie] movie failed to load:", this.el.currentSrc);
    this.setHeld(false);
  };

  private setHeld(held: boolean) {
    if (this.stallTimer !== null) {
      window.clearTimeout(this.stallTimer);
      this.stallTimer = null;
    }
    if (held && !this.stagePaused) this.armStallTimer();
    if (held === this.held) return;
    this.held = held;
    this.hooks.onHold(held);
  }

  private armStallTimer() {
    this.stallTimer = window.setTimeout(() => {
      this.stallTimer = null;
      console.warn("[StoryMovie] movie stalled, going on without it:", this.el.currentSrc);
      if (this.held) {
        this.held = false;
        this.hooks.onHold(false);
      }
    }, STALL_MS);
  }

  private setShown(shown: boolean) {
    if (shown === this.shown) return;
    this.shown = shown;
    this.el.style.display = shown ? "block" : "none";
    if (shown) this.syncVolume();
    this.hooks.onShow(shown);
  }

  /** Apply the player's level (call when it changes). */
  syncVolume() {
    const v = Math.min(1, Math.max(0, this.hooks.volume()));
    if (Math.abs(this.el.volume - v) > 0.001) this.el.volume = v;
    // iOS ignores `volume`: mute is the one level it takes
    if (!this.el.dataset.forcedMute) this.el.muted = v <= 0;
  }

  private clearPendingSeek() {
    if (this.pendingSeek) this.el.removeEventListener("loadedmetadata", this.pendingSeek);
    this.pendingSeek = null;
  }

  /** Start fetching the line's movie (`preload`), or drop the one held when the line has none. */
  preload(url: string | null) {
    const current = this.el.getAttribute("src");
    if (url === current) return;
    this.clearPendingSeek();
    if (url) {
      this.el.preload = "auto";
      this.el.src = url;
    } else if (current) {
      this.hide();
      this.el.removeAttribute("src");
      this.el.load();
    }
  }

  /** 動画表示: from the start, full screen. */
  play(movie: MovieState) {
    this.preload(movie.url);
    this.clearPendingSeek();
    delete this.el.dataset.forcedMute;
    this.still = false;
    this.setShown(true);
    try {
      this.el.currentTime = 0;
    } catch {
      // no metadata yet: it starts at 0 anyway
    }
    if (this.el.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) this.setHeld(true);
    if (!this.stagePaused) this.start();
  }

  private start() {
    this.el.play().catch((err: DOMException) => {
      if (err?.name === "NotAllowedError" && !this.el.muted) {
        // sound not allowed without a gesture: the picture plays on muted rather than not at all
        this.el.dataset.forcedMute = "1";
        this.el.muted = true;
        this.el.play().catch(() => this.setHeld(false));
      } else if (err?.name !== "AbortError") {
        this.setHeld(false);
      }
    });
  }

  /**
   * The line's snapshot: a movie up when a line starts has always ended (its command holds the timeline until then),
   * so it shows its last frame; none hides it.
   */
  set(movie: MovieState | null | undefined) {
    if (!movie) {
      this.hide();
      return;
    }
    this.preload(movie.url);
    this.clearPendingSeek();
    this.el.pause();
    this.setHeld(false);
    this.still = true;
    this.setShown(true);
    const toEnd = () => {
      this.pendingSeek = null;
      const end = Number.isFinite(this.el.duration) ? this.el.duration : movie.durationSec;
      this.el.currentTime = Math.max(0, end - 0.05);
    };
    if (this.el.readyState >= HTMLMediaElement.HAVE_METADATA) toEnd();
    else {
      this.pendingSeek = toEnd;
      this.el.addEventListener("loadedmetadata", toEnd, { once: true });
    }
  }

  /** 動画非表示 */
  hide() {
    this.clearPendingSeek();
    this.still = false;
    if (!this.shown) return;
    this.el.pause();
    this.setHeld(false);
    this.setShown(false);
  }

  /** The stage paused (tab hidden, waiting for the start tap) or resumed. */
  setPaused(paused: boolean) {
    this.stagePaused = paused;
    if (this.held) this.setHeld(true); // the stall timer runs only while the stage does
    if (!this.shown || this.still || this.el.ended) return;
    if (paused) this.el.pause();
    else this.start();
  }

  dispose() {
    this.hide();
    if (this.stallTimer !== null) window.clearTimeout(this.stallTimer);
    for (const type of ["pointerdown", "keydown", "touchend"]) window.removeEventListener(type, this.unlock, { capture: true });
    this.el.removeEventListener("waiting", this.onWaiting);
    this.el.removeEventListener("playing", this.onPlaying);
    this.el.removeEventListener("ended", this.onEnded);
    this.el.removeEventListener("error", this.onError);
    this.el.removeAttribute("src");
    this.el.load();
  }
}
