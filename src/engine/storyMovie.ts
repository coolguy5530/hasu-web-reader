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
 * as the game's wait does; a movie that can't play at all releases them.
 */
export class StoryMovie {
  private shown = false;
  private stagePaused = false;
  private held = false;
  private volumeTimer: number | null = null;

  constructor(
    private readonly el: HTMLVideoElement,
    private readonly hooks: {
      /** the movie went up or came down (the reader hides the subtitles under it) */
      onShow: (shown: boolean) => void;
      /** the line's timeline must wait (the movie is buffering) or may go on */
      onHold: (held: boolean) => void;
      /** the player's movie level: master x music, 0 when muted */
      volume: () => number;
    }
  ) {
    el.playsInline = true;
    el.preload = "none";
    el.addEventListener("waiting", this.onWaiting);
    el.addEventListener("playing", this.onPlaying);
    el.addEventListener("ended", this.onEnded);
    el.addEventListener("error", this.onError);
  }

  private onWaiting = () => {
    if (this.shown && !this.el.ended) this.setHeld(true);
  };
  private onPlaying = () => this.setHeld(false);
  private onEnded = () => this.setHeld(false);
  private onError = () => {
    // a movie that can't load mustn't stop the story: go on without it
    if (this.shown) console.warn("[StoryMovie] movie failed to load:", this.el.currentSrc);
    this.setHeld(false);
  };

  private setHeld(held: boolean) {
    if (held === this.held) return;
    this.held = held;
    this.hooks.onHold(held);
  }

  private setShown(shown: boolean) {
    if (shown === this.shown) return;
    this.shown = shown;
    this.el.style.display = shown ? "block" : "none";
    if (shown) {
      this.syncVolume();
      this.volumeTimer = window.setInterval(() => this.syncVolume(), 250);
    } else if (this.volumeTimer !== null) {
      window.clearInterval(this.volumeTimer);
      this.volumeTimer = null;
    }
    this.hooks.onShow(shown);
  }

  private syncVolume() {
    const v = Math.min(1, Math.max(0, this.hooks.volume()));
    if (Math.abs(this.el.volume - v) > 0.001) this.el.volume = v;
    // iOS ignores `volume`: mute is the one level it takes
    if (!this.el.dataset.forcedMute) this.el.muted = v <= 0;
  }

  /** Start fetching the line's movie (`preload`), or drop the one held when the line has none. */
  preload(url: string | null) {
    const current = this.el.getAttribute("src");
    if (url === current) return;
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
    delete this.el.dataset.forcedMute;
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
        // sound not allowed without a gesture (iOS): the picture plays on muted rather than not at all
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
    this.el.pause();
    this.setShown(true);
    const toEnd = () => {
      this.el.currentTime = Math.max(0, (Number.isFinite(this.el.duration) ? this.el.duration : movie.durationSec) - 0.05);
    };
    if (this.el.readyState >= HTMLMediaElement.HAVE_METADATA) toEnd();
    else this.el.addEventListener("loadedmetadata", toEnd, { once: true });
  }

  /** 動画非表示 */
  hide() {
    if (!this.shown) return;
    this.el.pause();
    this.setHeld(false);
    this.setShown(false);
  }

  /** The stage paused (tab hidden, waiting for the start tap) or resumed. */
  setPaused(paused: boolean) {
    this.stagePaused = paused;
    if (!this.shown || this.el.ended) return;
    if (paused) this.el.pause();
    else if (this.el.currentTime < (this.el.duration || Infinity) - 0.06) this.start();
  }

  dispose() {
    this.hide();
    this.el.removeEventListener("waiting", this.onWaiting);
    this.el.removeEventListener("playing", this.onPlaying);
    this.el.removeEventListener("ended", this.onEnded);
    this.el.removeEventListener("error", this.onError);
    this.el.removeAttribute("src");
    this.el.load();
  }
}
