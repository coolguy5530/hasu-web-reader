/**
 * stage.html: School Idol Stage (beta only, docs/school-idol-stage.md). For now the game's own auto play runs ハートにQ,
 * without its cards or gauges. `?t=<seconds>` holds the live at a moment.
 */
import { dataUrl, installRemoteAssets } from "../remoteAssets";
import type { StageSet } from "./engine/data";
import { Live } from "./engine/live";
import { StageSound } from "./view/sound";
import { StageView } from "./view/stage";

installRemoteAssets();

type SetData = StageSet & { dancers: (string | null)[]; stage: { bg: number } };
const FRAME = 1 / 60;

async function start(): Promise<void> {
  const root = document.getElementById("stage")!;
  const set = (await (await fetch(dataUrl("idol-stage/heart-ni-q.json"))).json()) as SetData;
  const view = new StageView(root.querySelector("canvas")!);
  let held = new URLSearchParams(location.search).get("t");
  const [sound] = await Promise.all([
    held === null ? StageSound.load(set.music.sound) : null,
    view.load({ music: set.music.id, background: set.stage.bg, models: set.dancers }, set),
  ]);
  view.onSound = (cue) => sound?.effect(cue);
  const fit = () => view.resize(root.clientWidth, root.clientHeight, Math.min(devicePixelRatio, 2));
  fit();
  new ResizeObserver(fit).observe(root);

  let live!: Live;
  let t = 0;
  const begin = () => {
    live = new Live(set, { love: 0 }, (n) => Math.floor(Math.random() * n));
    view.bind(live);
    live.start();
    t = 0;
    view.seek(0);
  };
  const step = (dt: number) => {
    t += dt;
    live.tick(t);
    view.advance(t, dt);
  };
  /** play through to a moment, without drawing */
  const reach = (at: number) => {
    begin();
    while (t + FRAME <= at) step(FRAME);
  };
  if (held !== null) reach(Number(held));
  // for src/stage/tools: hold the live at a moment, or read where it is
  if (import.meta.env.DEV) {
    const now = () => ({ t, sound: sound?.time, score: String(live?.score.total), hearts: live?.hearts.count, state: live?.state });
    Object.assign(window, { __stage: { hold: (at: number) => { held = String(at); reach(at); }, now, view } });
  }

  const play = document.getElementById("play")!;
  play.hidden = held !== null;
  let playing = false;
  play.addEventListener("click", () => {
    play.hidden = true;
    void sound!.start().then(() => {
      begin();
      playing = true;
    });
  });
  // the game's touches: a finger on the hand, a button or the stage
  const canvas = view.canvas;
  let finger: number | null = null;
  const at = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    return view.at(e.clientX - r.left, e.clientY - r.top);
  };
  canvas.addEventListener("pointerdown", (e) => {
    if (finger !== null || !playing) return;
    finger = e.pointerId;
    canvas.setPointerCapture(e.pointerId);
    view.screen.down(...at(e));
  });
  canvas.addEventListener("pointermove", (e) => {
    if (e.pointerId === finger) view.screen.hand.move(...at(e));
  });
  for (const type of ["pointerup", "pointercancel"] as const) {
    canvas.addEventListener(type, (e) => {
      if (e.pointerId !== finger) return;
      finger = null;
      view.screen.hand.up(...at(e), type === "pointerup");
    });
  }
  document.addEventListener("visibilitychange", () => sound?.pause(document.hidden));

  let last = performance.now();
  const frame = (now: number) => {
    // while a song plays it's the clock; before and after, the stage idles
    if (playing && live.state === "playing") {
      const at = sound!.time;
      if (at > t) step(at - t);
    } else if (held === null) view.idle(Math.min((now - last) / 1000, 0.1));
    if (playing && live.state === "finished") {
      playing = false;
      play.hidden = false;
    }
    last = now;
    view.render();
    root.dataset.ready = "1";
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

start().catch((e: unknown) => {
  console.error(e);
  document.getElementById("stage")!.dataset.error = String(e);
});
