/**
 * Tells a finger's tap on the stage from a drag, the way video players do. OrbitControls starts its
 * gesture on pointerdown and turns the camera on the first pointermove, so a fingertip's few pixels of
 * jitter during a tap turned (and, with damping, kept turning) the view. Here a touch reaches the
 * controls only once it has moved TAP_SLOP_PX; until then it's a tap candidate, and lifting it calls
 * onTap. The YouTube app does the same with 360° videos (Android emulator, 420 dpi): a 12 px (4.6 dp)
 * drag toggled the controls without turning the view, a 25 px (9.5 dp) one panned; Android's
 * ViewConfiguration.TOUCH_SLOP is 8 dp.
 *
 * Mouse and pen pass straight through; a press of one that never moved TAP_SLOP_PX (a click, not a
 * drag that came back) is reported to onClick. Listens in the capture phase on the canvas's container, so it
 * runs before OrbitControls' own listeners on the canvas in every browser. A tap's events aren't
 * stopped (the page's "tap elsewhere to close" listeners, like the share menu's, still see them); the
 * controls are switched off for its pointerdown instead, which they ignore while disabled. Only the
 * click the browser sends after a tap (or a mouse or pen click) is swallowed: onTap / onClick have
 * already brought the player's controls up under the finger, and it landed on whichever was there (a
 * tap in the middle that showed them also paused). Caught on the window by where and when it comes,
 * so it doesn't matter whether the browser also sends touch events, or in which order.
 */
const TAP_SLOP_PX = 10;
/** Held longer than this without moving: a press, not a tap. */
const TAP_MAX_MS = 500;
/** A tap's click comes this soon after it lifts (no 300 ms delay with a device-width viewport). */
const GHOST_CLICK_MS = 600;

export class StageTaps {
  /** The touch that might still be a tap, with where it went down and where it is now. */
  private pending: { id: number; x0: number; y0: number; t0: number; last: PointerEvent } | null = null;
  /** Touches handed to the controls (dragging, pinching). */
  private handed = new Set<number>();
  /** Set while replaying a pointerdown for the controls, so it isn't filtered again. */
  private replaying = false;
  /** The click that follows a tap or click on the stage, to swallow: where it lifted, and until when. */
  private ghost: { x: number; y: number; until: number } | null = null;
  /** The mouse or pen press that might still be a click. */
  private press: { id: number; x0: number; y0: number; t0: number } | null = null;

  constructor(
    private container: HTMLElement,
    private canvas: HTMLElement,
    /** The OrbitControls (their enabled flag), kept out of a touch until it's a drag. */
    private controls: { enabled: boolean },
    /** A tap at client coordinates x, y, lifted at time t (the event's timeStamp: a double tap is timed
     * by when the fingers lifted, not by when a slow frame let the handler run). */
    private onTap: (x: number, y: number, t: number) => void,
    /** A mouse or pen click on the stage. */
    private onClick: () => void = () => {},
  ) {
    container.addEventListener("pointerdown", this.down, true);
    container.addEventListener("pointermove", this.move, true);
    container.addEventListener("pointerup", this.up, true);
    container.addEventListener("pointercancel", this.up, true);
    window.addEventListener("click", this.click, true);
  }

  dispose() {
    this.container.removeEventListener("pointerdown", this.down, true);
    this.container.removeEventListener("pointermove", this.move, true);
    this.container.removeEventListener("pointerup", this.up, true);
    this.container.removeEventListener("pointercancel", this.up, true);
    window.removeEventListener("click", this.click, true);
  }

  private down = (e: PointerEvent) => {
    if (this.replaying || e.target !== this.canvas) return;
    if (e.pointerType !== "touch") {
      this.press = e.button === 0 ? { id: e.pointerId, x0: e.clientX, y0: e.clientY, t0: e.timeStamp } : null;
      return;
    }
    if (this.pending) {
      // a second finger: the first was the start of a pinch, so both go to the controls
      this.handOver(this.pending.last);
      this.handed.add(e.pointerId);
      return;
    }
    if (this.handed.size) {
      this.handed.add(e.pointerId);
      return;
    }
    this.pending = { id: e.pointerId, x0: e.clientX, y0: e.clientY, t0: e.timeStamp, last: e };
    // keep getting this finger's moves if it slides off the canvas before it counts as a drag
    this.canvas.setPointerCapture(e.pointerId);
    // the controls don't start a gesture from this pointerdown; back on once it has been dispatched (a
    // timeout: a microtask could run between listeners, before the controls')
    if (this.controls.enabled) {
      this.controls.enabled = false;
      window.setTimeout(() => (this.controls.enabled = true));
    }
  };

  private move = (e: PointerEvent) => {
    const m = this.press;
    if (m && e.pointerId === m.id && Math.hypot(e.clientX - m.x0, e.clientY - m.y0) >= TAP_SLOP_PX) this.press = null;
    const p = this.pending;
    if (!p || e.pointerId !== p.id) return;
    p.last = e;
    if (Math.hypot(e.clientX - p.x0, e.clientY - p.y0) >= TAP_SLOP_PX) this.handOver(e);
  };

  private up = (e: PointerEvent) => {
    const m = this.press;
    if (m && e.pointerId === m.id) {
      this.press = null;
      if (e.type === "pointerup" && e.timeStamp - m.t0 <= TAP_MAX_MS) {
        this.swallowClick(e);
        this.onClick();
      }
    }
    this.handed.delete(e.pointerId);
    const p = this.pending;
    if (!p || e.pointerId !== p.id) return;
    this.pending = null;
    if (e.type === "pointerup" && e.timeStamp - p.t0 <= TAP_MAX_MS) {
      this.swallowClick(e);
      this.onTap(e.clientX, e.clientY, e.timeStamp);
    }
  };

  private swallowClick(e: PointerEvent) {
    this.ghost = { x: e.clientX, y: e.clientY, until: performance.now() + GHOST_CLICK_MS };
  }

  private click = (e: MouseEvent) => {
    const g = this.ghost;
    if (!g) return;
    this.ghost = null;
    if (performance.now() > g.until || Math.hypot(e.clientX - g.x, e.clientY - g.y) >= TAP_SLOP_PX) return;
    e.preventDefault();
    e.stopPropagation();
  };

  /** The pending touch is a drag: replay its pointerdown where the finger is now, so the controls start
   * the gesture from here instead of jumping by the slop. */
  private handOver(at: PointerEvent) {
    const p = this.pending!;
    this.pending = null;
    this.handed.add(p.id);
    this.replaying = true;
    try {
      this.canvas.dispatchEvent(
        new PointerEvent("pointerdown", {
          pointerId: p.id,
          pointerType: "touch",
          isPrimary: at.isPrimary,
          clientX: at.clientX,
          clientY: at.clientY,
          screenX: at.screenX,
          screenY: at.screenY,
          button: 0,
          buttons: 1,
          // the controls listen on the canvas itself; not bubbling keeps the page from treating a
          // drag as a tap on the stage
          bubbles: false,
          cancelable: true,
        }),
      );
    } finally {
      this.replaying = false;
    }
  }
}
