// One exported game screen (scripts/export_stage_ui.py's JSON) drawn on its own, as the live draws its UI: a tool for looking at the
// game's own layouts (?screen=<name>, &hide=<node>,<node> to leave nodes out, &w=&h= the design size it's fitted into: 1080 × 1920, a
// phone's canvas, unless asked). Not part of the site's build.
import * as THREE from "three";
import { Screen } from "../../view/ui/screen";

const q = new URLSearchParams(location.search);
const canvas = document.getElementById("c") as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, stencil: true });
const scene = new THREE.Scene();
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 10);
const screen = await Screen.load(q.get("screen") ?? "result");
scene.add(screen.object);
for (const n of (q.get("hide") ?? "").split(",").filter(Boolean)) for (const x of screen.nodes) if (x.name === n) x.active = false;
const dpr = Math.min(devicePixelRatio, 2);
const [cw, ch] = [canvas.clientWidth, canvas.clientHeight];
renderer.setPixelRatio(dpr);
renderer.setSize(cw, ch, false);
const [bw, bh] = [Number(q.get("w")) || 1080, Number(q.get("h")) || 1920];
const unit = Math.min(cw / bw, ch / bh);
const [w, h] = [cw / unit, ch / unit];
Object.assign(camera, { left: -w / 2, right: w / 2, top: h / 2, bottom: -h / 2 });
camera.updateProjectionMatrix();
screen.pixels = unit * dpr;
screen.unit = (bh / 100) / h;
// the top canvases: nodes without a parent that carry a RectTransform
const roots = screen.nodes.filter((n) => !n.parent && n.def.r);
let last = performance.now();
const frame = (now: number) => {
  screen.update(Math.min(0.1, (now - last) / 1000));
  last = now;
  screen.draw(roots.flatMap((r) => r.children).map((node) => ({ node, m: [1, 0, 0, 1, 0, 0] as [number, number, number, number, number, number], width: w, height: h })));
  renderer.render(scene, camera);
  document.body.dataset.drawn = "1";
  requestAnimationFrame(frame);
};
requestAnimationFrame(frame);
