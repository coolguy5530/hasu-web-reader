/**
 * stage.html: School Idol Stage (beta only, docs/school-idol-stage.md): pick a live, play it, see the result.
 * `?t=<seconds>` holds a live at a moment, for pictures.
 */
import { dataUrl, installRemoteAssets } from "../remoteAssets";
import type { StageSet } from "./engine/data";
import { Live } from "./engine/live";
import { StageSound } from "./view/sound";
import { StageView } from "./view/stage";

installRemoteAssets();

type SetData = StageSet & { dancers: (string | null)[]; stage: { bg: number } };
type Phase = "menu" | "countdown" | "playing" | "paused" | "clear" | "result";
const FRAME = 1 / 60;
const $ = (id: string) => document.getElementById(id)!;

class Game {
  private live!: Live;
  /** song time, seconds */
  private t = 0;
  private phase: Phase = "menu";
  held: number | null = null;

  constructor(readonly set: SetData, readonly view: StageView, readonly sound: StageSound | null) {
    view.onSound = (cue) => sound?.effect(cue);
    view.screen.onPause = () => this.pause();
  }
  private begin(): void {
    this.live = new Live(this.set, { love: 0 }, (n) => Math.floor(Math.random() * n));
    this.view.bind(this.live);
    this.t = 0;
    this.view.seek(0);
  }
  /** the stage as it is before a live, under the menu */
  idle(): void {
    this.begin();
    this.go("menu");
  }
  private go(phase: Phase): void {
    this.phase = phase;
    $("menu").hidden = phase !== "menu" || this.held !== null;
    $("pause").hidden = phase !== "paused";
    this.view.showResult = phase === "result";
  }

  async play(): Promise<void> {
    await this.sound?.unlock();
    this.begin();
    this.go("countdown");
    void this.view.loadResult();
    this.view.screen.overlays.countdown(() => {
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
  quit(): void {
    this.sound?.stop();
    this.sound?.pause(false);
    this.idle();
  }
  private finish(): void {
    this.go("clear");
    this.sound?.effect("se_quest_livefinish_0001");
    this.view.screen.overlays.finish(() => void this.result());
  }
  private async result(): Promise<void> {
    const screen = await this.view.loadResult();
    const { stage, music } = this.set;
    const key = `idol-stage:best:${stage.id}`;
    const love = this.live.score.total;
    const before = BigInt(localStorage.getItem(key) ?? 0);
    const best = love > before ? love : before;
    localStorage.setItem(key, String(best));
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
  frame(dt: number): void {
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
  down(x: number, y: number): void {
    if (this.phase === "result") {
      if (this.view.result!.screen.hit(this.view.result!.ok, x, y)) {
        this.sound?.effect("se_quest_tap_0001");
        this.quit();
      }
    } else if (this.phase === "playing") this.view.screen.down(x, y);
  }
  move(x: number, y: number): void {
    if (this.phase === "playing") this.view.screen.hand.move(x, y);
  }
  up(x: number, y: number, let_go: boolean): void {
    this.view.screen.hand.up(x, y, let_go && this.phase === "playing");
  }
  /** for src/stage/tools */
  now() {
    return { t: this.t, sound: this.sound?.time, phase: this.phase, score: String(this.live?.score.total), hearts: this.live?.hearts.count };
  }
}

async function start(): Promise<void> {
  const root = $("stage");
  const set = (await (await fetch(dataUrl("idol-stage/heart-ni-q.json"))).json()) as SetData;
  const view = new StageView(root.querySelector("canvas")!);
  const held = new URLSearchParams(location.search).get("t");
  const [sound] = await Promise.all([
    held === null ? StageSound.load(set.music.sound) : null,
    view.load({ music: set.music.id, background: set.stage.bg, models: set.dancers }, set),
  ]);
  const game = new Game(set, view, sound);
  const fit = () => view.resize(root.clientWidth, root.clientHeight, Math.min(devicePixelRatio, 2));
  fit();
  new ResizeObserver(fit).observe(root);
  if (held !== null) game.reach(Number(held));
  else game.idle();

  $("play").addEventListener("click", () => void game.play());
  $("resume").addEventListener("click", () => game.resume());
  $("quit").addEventListener("click", () => game.quit());
  $("restart").addEventListener("click", () => {
    game.quit();
    void game.play();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) game.pause();
  });

  const { canvas } = view;
  let finger: number | null = null;
  const at = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    return view.at(e.clientX - r.left, e.clientY - r.top);
  };
  canvas.addEventListener("pointerdown", (e) => {
    if (finger !== null) return;
    finger = e.pointerId;
    canvas.setPointerCapture(e.pointerId);
    game.down(...at(e));
  });
  canvas.addEventListener("pointermove", (e) => {
    if (e.pointerId === finger) game.move(...at(e));
  });
  for (const type of ["pointerup", "pointercancel"] as const) {
    canvas.addEventListener(type, (e) => {
      if (e.pointerId !== finger) return;
      finger = null;
      game.up(...at(e), type === "pointerup");
    });
  }
  if (import.meta.env.DEV) Object.assign(window, { __stage: { hold: (t: number) => game.reach(t), now: () => game.now(), view, game } });

  let last = performance.now();
  const frame = (now: number) => {
    game.frame(Math.min((now - last) / 1000, 0.1));
    last = now;
    root.dataset.ready = "1";
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

start().catch((e: unknown) => {
  console.error(e);
  $("stage").dataset.error = String(e);
});
