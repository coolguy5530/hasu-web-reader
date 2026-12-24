/**
 * One live on the page, from the countdown to the result: the engine, the picture and the sound, with the song as the clock.
 * The React page (src/stage/page) opens it on a canvas and gets told what phase it's in.
 */
import type { StageSet } from "./engine/data";
import { Live } from "./engine/live";
import { StageSound } from "./view/sound";
import { StageView, type StageCast } from "./view/stage";

export type Phase = "loading" | "ready" | "countdown" | "playing" | "paused" | "clear" | "result";
const FRAME = 1 / 60;

export interface PlayOptions {
  set: StageSet;
  cast: StageCast;
  onPhase(p: Phase): void;
  /** back to the page, from the result's own button */
  onLeave(): void;
}

export class Play {
  private live!: Live;
  /** song time, seconds */
  private t = 0;
  phase: Phase = "loading";
  /** held at a moment, for pictures */
  held: number | null = null;
  private frameId = 0;
  private closed = false;
  private readonly off: (() => void)[] = [];

  private constructor(readonly view: StageView, readonly sound: StageSound | null, private readonly o: PlayOptions, private readonly root: HTMLElement) {
    view.onSound = (cue) => sound?.effect(cue);
    view.screen.onPause = () => this.pause();
    const fit = () => view.resize(root.clientWidth, root.clientHeight, Math.min(devicePixelRatio, 2));
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(root);
    const hidden = () => document.hidden && this.pause();
    document.addEventListener("visibilitychange", hidden);
    this.off.push(() => watch.disconnect(), () => document.removeEventListener("visibilitychange", hidden));
    this.touch();
    this.begin();
    let last = performance.now();
    const frame = (now: number) => {
      this.frame(Math.min((now - last) / 1000, 0.1));
      last = now;
      root.dataset.ready = "1";
      if (!this.closed) this.frameId = requestAnimationFrame(frame);
    };
    this.frameId = requestAnimationFrame(frame);
    this.go("ready");
  }

  /** Fetches everything the live needs. `signal` gives up on it (the page went back). */
  static async open(root: HTMLElement, canvas: HTMLCanvasElement, o: PlayOptions, signal: AbortSignal, silent = false): Promise<Play> {
    const view = new StageView(canvas);
    const loads = Promise.all([silent ? null : StageSound.load(o.set.music.sound), view.load(o.cast, o.set)]);
    let sound: StageSound | null = null;
    try {
      [sound] = await loads;
      signal.throwIfAborted();
      return new Play(view, sound, o, root);
    } catch (e) {
      view.dispose();
      void sound?.close();
      throw e;
    }
  }
  close(): void {
    this.closed = true;
    cancelAnimationFrame(this.frameId);
    for (const f of this.off.splice(0)) f();
    void this.sound?.close();
    this.view.dispose();
  }

  private begin(): void {
    this.live = new Live(this.o.set, { love: 0, fanLevels: {} }, (n) => Math.floor(Math.random() * n));
    this.view.bind(this.live);
    this.t = 0;
    this.view.seek(0);
  }
  private go(phase: Phase): void {
    this.phase = phase;
    this.view.showResult = phase === "result";
    this.o.onPhase(phase);
  }

  /** From a tap, so the browser lets it make sound. */
  async start(): Promise<void> {
    if (this.phase !== "ready" && this.phase !== "paused" && this.phase !== "result") return;
    this.sound?.stop();
    this.sound?.pause(false);
    this.begin();
    this.go("countdown");
    await this.sound?.unlock();
    void this.view.loadResult();
    this.view.screen.overlays.countdown(() => {
      if (this.closed) return;
      this.sound?.start();
      this.live.start();
      this.go("playing");
    });
  }
  pause(): void {
    if (this.phase !== "playing") return;
    this.sound?.pause(true);
    this.go("paused");
  }
  resume(): void {
    if (this.phase !== "paused") return;
    this.sound?.pause(false);
    this.go("playing");
  }
  private finish(): void {
    this.go("clear");
    this.sound?.effect("se_quest_livefinish_0001");
    this.view.screen.overlays.finish(() => void this.result());
  }
  private async result(): Promise<void> {
    const screen = await this.view.loadResult();
    if (this.closed) return;
    const { stage, music } = this.o.set;
    const love = this.live.score.total;
    const before = bestLove(stage.id);
    const best = love > before ? love : before;
    localStorage.setItem(bestKey(stage.id), String(best));
    screen.show({ stage: `${stage.name} ${music.title}`, love, best, isBest: love > before, scores: stage.scores, cleared: love >= BigInt(stage.scores[0]) });
    this.go("result");
    this.sound?.effect("se_quest_result_0001");
  }

  private step(dt: number): void {
    this.t += dt;
    this.live.tick(this.t);
    this.view.advance(this.t, dt);
  }
  /** play through to a moment, without drawing */
  reach(at: number): void {
    this.held = at;
    this.begin();
    this.live.start();
    this.go("playing");
    while (this.t + FRAME <= at) this.step(FRAME);
  }
  private frame(dt: number): void {
    if (this.held === null) {
      if (this.phase === "playing") {
        // the song is the clock
        const at = this.sound!.time;
        if (at > this.t) this.step(at - this.t);
        if (this.live.state === "finished") this.finish();
      } else if (this.phase !== "paused") this.view.idle(dt);
    }
    this.view.render();
  }

  // --- a finger on the canvas
  private touch(): void {
    const { canvas } = this.view;
    let finger: number | null = null;
    const at = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      return this.view.at(e.clientX - r.left, e.clientY - r.top);
    };
    const on = (type: string, f: (e: PointerEvent) => void) => {
      canvas.addEventListener(type, f as EventListener);
      this.off.push(() => canvas.removeEventListener(type, f as EventListener));
    };
    on("pointerdown", (e) => {
      if (finger !== null) return;
      finger = e.pointerId;
      canvas.setPointerCapture(e.pointerId);
      const [x, y] = at(e);
      if (this.phase === "result") {
        if (this.view.result!.screen.hit(this.view.result!.ok, x, y)) {
          this.sound?.effect("se_quest_tap_0001");
          this.o.onLeave();
        }
      } else if (this.phase === "playing") this.view.screen.down(x, y);
    });
    on("pointermove", (e) => {
      if (e.pointerId === finger && this.phase === "playing") this.view.screen.hand.move(...at(e));
    });
    for (const type of ["pointerup", "pointercancel"])
      on(type, (e) => {
        if (e.pointerId !== finger) return;
        finger = null;
        this.view.screen.hand.up(...at(e), type === "pointerup" && this.phase === "playing");
      });
  }
  /** for src/stage/tools */
  now() {
    return { t: this.t, sound: this.sound?.time, phase: this.phase, score: String(this.live.score.total), hearts: this.live.hearts.count };
  }
}

const bestKey = (stage: number) => `idol-stage:best:${stage}`;
export function bestLove(stage: number): bigint {
  try {
    return BigInt(localStorage.getItem(bestKey(stage)) ?? 0);
  } catch {
    return 0n;
  }
}
