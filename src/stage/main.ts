/**
 * stage.html: School Idol Stage (beta only, docs/school-idol-stage.md). For now the game's own auto play runs ハートにQ,
 * without its cards, gauges or sound. `?t=<seconds>` holds the live at a moment.
 */
import { dataUrl, installRemoteAssets } from "../remoteAssets";
import type { StageSet } from "./engine/data";
import { Live } from "./engine/live";
import { StageView } from "./view/stage";

installRemoteAssets();

type SetData = StageSet & { dancers: (string | null)[]; stage: { bg: number } };
const FRAME = 1 / 60;

async function start(): Promise<void> {
  const root = document.getElementById("stage")!;
  const set = (await (await fetch(dataUrl("idol-stage/heart-ni-q.json"))).json()) as SetData;
  const view = new StageView(root.querySelector("canvas")!);
  await view.load({ music: set.music.id, background: set.stage.bg, models: set.dancers });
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
    if (live.state === "finished") begin();
  };
  /** play through to a moment, without drawing */
  const reach = (at: number) => {
    begin();
    while (t + FRAME <= at) step(FRAME);
  };
  begin();

  let held = new URLSearchParams(location.search).get("t");
  if (held !== null) reach(Number(held));
  // for src/stage/tools/shots.mjs: hold the live at a moment
  if (import.meta.env.DEV) Object.assign(window, { __stage: { hold: (at: number) => { held = String(at); reach(at); } } });
  let last = performance.now();
  const frame = (now: number) => {
    if (held === null) step(Math.min((now - last) / 1000, 0.1));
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
