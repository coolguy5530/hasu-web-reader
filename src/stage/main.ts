/** stage.html: School Idol Stage (beta only, docs/school-idol-stage.md). `?t=<seconds>` holds the song at a moment. */
import { installRemoteAssets, dataUrl } from "../remoteAssets";
import { StageView } from "./view/stage";

installRemoteAssets();

interface SetData {
  music: { id: number; center: number; singers: number[]; timeline: number };
  dancers: (string | null)[];
}

async function start(): Promise<void> {
  const root = document.getElementById("stage")!;
  const canvas = root.querySelector("canvas")!;
  const set = (await (await fetch(dataUrl("idol-stage/heart-ni-q.json"))).json()) as SetData;
  const view = new StageView(canvas);
  await view.load({ music: set.music.id, models: set.dancers });
  const fit = () => view.resize(root.clientWidth, root.clientHeight, Math.min(devicePixelRatio, 2));
  fit();
  new ResizeObserver(fit).observe(root);

  let held = new URLSearchParams(location.search).get("t");
  let t = Number(held ?? 0);
  view.seek(t);
  if (import.meta.env.DEV) {
    // for src/stage/tools/shots.mjs: hold the song at a moment
    Object.assign(window, { __stage: { hold: (at: number) => { held = String(at); t = at; view.seek(at); view.render(at); } } });
  }
  let last = performance.now();
  const frame = (now: number) => {
    if (held === null) t = (t + (now - last) / 1000) % set.music.timeline;
    last = now;
    view.render(t);
    root.dataset.ready = "1";
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

start().catch((e: unknown) => {
  console.error(e);
  document.getElementById("stage")!.dataset.error = String(e);
});
