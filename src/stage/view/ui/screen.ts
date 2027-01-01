/**
 * One of the game's screens, live: its tree laid out by RectTransform's rules and drawn in uGUI's order (canvases by sorting layer and
 * order, then the tree's), numbers, words and particles among the pictures. The view code changes nodes; `draw` does the rest.
 */
import { RODIN, rodinReady } from "../../fonts";
import * as THREE from "three";
import { frameRect, mm, mmc, particleMesh, particleQuad, quatMatrix, SystemSim, STEP, type CameraBasis, type Particle, type SystemJson } from "../../../live/particles";
import { assetUrl } from "../../../remoteAssets";
import type { SpineMesh } from "../spine";
import { Batch, MASK, MIX, type Clip, type Point } from "./batch";
import type { Field, LayoutDef, Material, NodeDef, RGBA, ScreenJson, ScriptDef, TextDef, UiSystem } from "./data";
import { filled, simple, sliced, tiled, type Picture } from "./pictures";
import { drawWords, layoutDigits, spriteChars, WEB_FONTS, type Glyph, type Words } from "./text";
import { en } from "../../english";

/** SortingLayers, back to front (TagManager) */
const LAYERS = new Map([[0, 0], [113535743, 1], [67446675, 2], [224605143, 3], [505732573, 4]]);
const LAYER_IDS = [...LAYERS.keys()];
/** TextureWrapMode: again, its edge, mirrored */
export const WRAPS = [THREE.RepeatWrapping, THREE.ClampToEdgeWrapping, THREE.MirroredRepeatWrapping];
const wrapped = new WeakMap<THREE.Texture, Map<string, THREE.Texture>>();
export type Mat = [number, number, number, number, number, number];
type V3 = [number, number, number];
type Quat = [number, number, number, number];
const mul = (p: Mat, m: Mat): Mat => [
  p[0] * m[0] + p[2] * m[1], p[1] * m[0] + p[3] * m[1], p[0] * m[2] + p[2] * m[3], p[1] * m[2] + p[3] * m[3],
  p[0] * m[4] + p[2] * m[5] + p[4], p[1] * m[4] + p[3] * m[5] + p[5],
];
function invert(m: Mat): Mat {
  const d = m[0] * m[3] - m[1] * m[2] || 1e-12;
  return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d];
}

/** Where something is in the UI camera's world: place, turn, scale down the tree (componentwise, as lossyScale) and the whole 3 x 3 */
export interface World { p: V3; q: Quat; s: V3; m: number[] }
const qmul = (a: Quat, b: Quat): Quat => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
/** Unity's Euler degrees (z, then x, then y) as a quaternion */
function quat([x, y, z]: V3): Quat {
  const h = Math.PI / 360;
  return qmul(qmul([0, Math.sin(y * h), 0, Math.cos(y * h)], [Math.sin(x * h), 0, 0, Math.cos(x * h)]), [0, 0, Math.sin(z * h), Math.cos(z * h)]);
}
const mul3 = (m: number[], v: V3): V3 => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
/** The UI camera as the particle player wants one: so far off that everything's the size it is, 19.2 high */
const FAR = 1e5;

export class ImageState {
  sprite: Picture | null = null;
  color: RGBA;
  fill: number;
  on: boolean;
  /** filled round from the top, anticlockwise, whatever the scene has (CardView.SetCardMaskFillAmount) */
  radial = false;
  /** a sprite filled by a quarter turn from its bottom left (SpriteCardView.SetFillAmount) */
  quarter = false;
  constructor(readonly def: NonNullable<NodeDef["img"]>) {
    this.color = [...def.c];
    this.fill = def.fa ?? 1;
    this.on = !def.off;
  }
}
export class TextState {
  /** TextMeshPro markup, digits as `<sprite=n>` */
  text: string;
  color: RGBA;
  on: boolean;
  /** an outline colour of its own */
  outline: RGBA | null = null;
  /** DOTweenTMPAnimator: how each digit is moved, scaled about its middle and faded */
  each: ((i: number) => { dy: number; scale: number; alpha: number }) | null = null;
  constructor(readonly def: TextDef, public digits: string | null) {
    // the scene's own words in English (english.ts); digits and the game's placeholders stay
    this.text = digits ? def.s : en(def.s);
    this.color = [...def.c];
    this.on = !def.off;
  }
}

/** A particle system on a node. */
export class Particles {
  sim: SystemSim | null = null;
  playing = false;
  /** multiplies its start colours (MainModule.startColor set by the game's code) */
  color: RGBA | null = null;
  private left = 0;
  /** the nodes whose systems each of its particles carries, and whether this is one of those */
  subs: UiNode[] = [];
  carried = false;
  /** a timeline starts this one itself */
  timed = false;
  /** what a timeline sets on the start colour's alpha and the start rotation */
  startAlpha: number | null = null;
  startTurn: number | null = null;
  constructor(readonly node: UiNode, readonly sys: UiSystem) {}

  play(): void {
    if (this.playing && this.sim && (this.sys.looping || this.sim.time < this.sys.duration)) return;
    this.start();
  }
  /** The system as it is where its node is now, in the world. */
  private placed(): Pick<SystemJson, "pos" | "rot" | "scale"> {
    const w = this.node.world!;
    return { pos: [...w.p], rot: [...w.q], scale: this.sys.scaling === 0 ? [...w.s] : this.sys.scaling === 1 ? [...this.node.scale] : [1, 1, 1] };
  }
  start(): void {
    if (this.node.world) {
      const sys: SystemJson = { ...(this.sys as unknown as SystemJson), path: this.node.path, windows: [], ...this.placed(), emission: { ...this.sys.emission } };
      this.dress(sys);
      // its prewarm (as long as Unity's: particles.ts) once it's set up as carried, trailed and carrying
      this.sim = new SystemSim(sys, (Math.random() * 2 ** 31) | 0, this.sys.sim === 1, "later");
      this.sim.trailStep = this.sys.trail ? this.sys.trail.min : null;
      this.sim.carriedOnly = this.carried;
      for (const n of this.subs) {
        n.ps!.start();
        this.sim.subs.push(n.ps!.sim!);
      }
      this.sim.warm(Infinity);
      this.playing = true;
      this.left = 0;
      return;
    }
    const k = this.node.lossy() * this.node.screen.unit;
    const world = this.sys.sim === 1;
    const sys: SystemJson = {
      ...(this.sys as unknown as SystemJson), path: this.node.path, windows: [], pos: [0, 0, 0], rot: [0, 0, 0, 1], scale: [k, k, k],
      emission: { ...this.sys.emission },
    };
    this.sim = new SystemSim(sys, (Math.random() * 2 ** 31) | 0, world); // (its Play prewarms as long as Unity's: particles.ts)
    this.playing = true;
    this.left = 0;
  }
  private dress(sys: SystemJson): void {
    if (this.startAlpha !== null) sys.color = { ...this.sys.color, max: [...this.sys.color.max.slice(0, 3), this.startAlpha] };
    if (this.startTurn !== null) sys.rotation = this.startTurn;
  }
  /** no more new ones; those there live out */
  stop(): void {
    if (this.sim) this.sim.sys.emission.on = false;
    this.playing = false;
  }
  clear(): void {
    this.sim = null;
    this.playing = false;
  }
  update(dt: number): void {
    const { sim } = this;
    if (!sim) return;
    this.left += dt * this.sys.speedup;
    if (this.node.world) {
      const at = this.placed();
      if (this.sys.sim === 1) sim.setEmitter(at.pos, at.rot, [0, 0, 0]);
      else sim.place(at.pos, at.rot, at.scale);
      this.dress(sim.sys);
    } else if (this.sys.sim === 1) {
      const { m } = this.node;
      const u = this.node.screen.unit;
      sim.setEmitter([m[4] * u, m[5] * u, 0], [0, 0, Math.sin(Math.atan2(m[1], m[0]) / 2), Math.cos(Math.atan2(m[1], m[0]) / 2)], [0, 0, 0]);
    }
    while (this.left >= STEP) {
      this.left -= STEP;
      sim.step(STEP);
    }
    if (!this.sys.looping && sim.time > this.sys.duration + mm(this.sys.delay, 0, 1) && !sim.particles.length) this.playing = false;
  }
}

export class UiNode {
  /** the text a ContentSizeFitter last sized this to, and that size */
  private fitted?: { text: string; size: [number, number] };
  readonly children: UiNode[] = [];
  parent: UiNode | null = null;
  active: boolean;
  /** anchored position (RectTransforms), or local position */
  x: number;
  y: number;
  z: number;
  /** sizeDelta */
  w: number;
  h: number;
  scale: [number, number, number];
  /** Euler degrees about x, y and z */
  turn: [number, number, number] = [0, 0, 0];
  alpha = 1;
  img: ImageState | null = null;
  txt: TextState | null = null;
  ps: Particles | null = null;
  /** a SpriteRenderer's picture, in world units about its pivot */
  spr: ImageState | null = null;
  /** a Spine model (a cut-in's dancer) */
  spine: { mesh: SpineMesh; order: [number, number] } | null = null;
  /** its place in the world, for a cut-in's nodes */
  world: World | null = null;
  /** a sprite mask's picture and cutoff */
  hole: { sprite: Picture | null; cut: number } | null = null;
  /** what the last layout came to: matrix to canvas units, size, opacity, shown or not */
  m: Mat = [1, 0, 0, 1, 0, 0];
  width = 0;
  height = 0;
  shown = false;
  sort: [number, number] | null = null;
  clipped: Clip | null = null;
  opacity = 1;
  private words: { key: string; words: Words | null } | null = null;
  private digits: { key: string; at: { glyphs: Glyph[]; width: number; height: number } } | null = null;

  constructor(readonly screen: Screen, readonly def: NodeDef, readonly index: number) {
    this.active = !def.off;
    [this.x, this.y, this.z] = [0, 0, 0];
    [this.w, this.h] = [0, 0];
    this.scale = [1, 1, 1];
    this.rest();
    this.alpha = def.cg ?? 1;
    this.sort = def.cv && def.cv[0] !== null ? [def.cv[0], def.cv[1]!] : def.sg ?? null;
  }
  /** Back to how the scene has it: placed, sized, turned, coloured. */
  rest(): void {
    const { r, t = [0, 0, 0], s = [1, 1, 1], q, sr, sm } = this.def;
    this.x = r ? r[4] : t[0];
    this.y = r ? r[5] : t[1];
    this.z = t[2];
    [this.w, this.h] = r ? [r[6], r[7]] : sr ? [sr.size[0], sr.size[1]] : [0, 0];
    this.scale = [...s];
    this.turn = q ? eulers(q) : [0, 0, 0];
    if (sr && this.spr) {
      this.spr.color = [...sr.c];
      this.spr.sprite = sr.sp ? this.screen.picture(sr.sp) : null;
    }
    if (sm && this.hole) this.hole.cut = sm.cut;
    if (this.ps) this.ps.startAlpha = this.ps.startTurn = null;
  }
  get name(): string {
    return this.def.n;
  }
  get path(): string {
    return this.parent ? `${this.parent.path}/${this.name}` : this.name;
  }
  /** a descendant by its path */
  find(path: string): UiNode {
    let n: UiNode = this;
    for (const part of path.split("/")) {
      const c = n.children.find((x) => x.name === part);
      if (!c) throw new Error(`${this.path} has no ${path}`);
      n = c;
    }
    return n;
  }
  /** Put it, and all under it, where they are in the world. */
  place(parent: World): void {
    const q = quat(this.turn);
    const [r, [sx, sy, sz]] = [quatMatrix(q), this.scale];
    const l = [r[0] * sx, r[1] * sy, r[2] * sz, r[3] * sx, r[4] * sy, r[5] * sz, r[6] * sx, r[7] * sy, r[8] * sz];
    const p = parent.m;
    const m = [0, 1, 2].flatMap((i) => [0, 1, 2].map((j) => p[i * 3] * l[j] + p[i * 3 + 1] * l[3 + j] + p[i * 3 + 2] * l[6 + j]));
    const at = mul3(p, [this.x, this.y, this.z]);
    this.world = { p: [at[0] + parent.p[0], at[1] + parent.p[1], at[2] + parent.p[2]], q: qmul(parent.q, q), s: [parent.s[0] * sx, parent.s[1] * sy, parent.s[2] * sz], m };
    const u = 1 / this.screen.unit;
    this.m = [m[0] * u, m[3] * u, m[1] * u, m[4] * u, this.world.p[0] * u, this.world.p[1] * u];
    for (const c of this.children) c.place(this.world);
  }
  lossy(): number {
    return Math.hypot(this.m[0], this.m[1]);
  }
  *all(): Iterable<UiNode> {
    yield this;
    for (const c of this.children) yield* c.all();
  }
  get activeInTree(): boolean {
    return this.active && (!this.parent || this.parent.activeInTree);
  }

  /** ContentSizeFitter on a text: on each axis it fits and no layout group drives (`free`), the rect takes the text's preferred
   *  size (SetSizeWithCurrentAnchors, so stretched anchors' span in the parent `pw` × `ph` comes off), measured when the text changes */
  fit(pw: number, ph: number, free: [boolean, boolean]): void {
    const { fit, r } = this.def;
    if (!fit || !r || !this.txt) return;
    if (this.fitted?.text !== this.txt.text) this.fitted = { text: this.txt.text, size: this.preferred() };
    const [w, h] = this.fitted.size;
    if (fit[0] === 2 && free[0]) this.w = w - (r[2] - r[0]) * pw;
    if (fit[1] === 2 && free[1]) this.h = h - (r[3] - r[1]) * ph;
  }
  /** which of a child's axes `lay` leaves alone */
  static free(lay: LayoutDef | undefined): [boolean, boolean] {
    if (!lay || lay.off) return [true, true];
    if (lay.k === "G") return [false, false];
    return [!lay.ChildControlWidth, !lay.ChildControlHeight];
  }

  /** the text's size as TextMeshPro would prefer it */
  preferred(): [number, number] {
    const { txt } = this;
    if (!txt) return [0, 0];
    const def = { ...txt.def, auto: null, wrap: 0, mg: [0, 0, 0, 0], size: txt.def.auto ? txt.def.auto[1] : txt.def.size };
    const chars = txt.digits ? spriteChars(txt.text, this.screen.sheet(txt.digits).chars) : null;
    if (chars) {
      const d = layoutDigits(def, chars, 0, 0, [0, 0]);
      return [d.width, d.height];
    }
    const w = drawWords(def, txt.text, 1e4, 1e4, [0, 0], 0.01);
    return w ? [w.width, w.height] : [0, 0];
  }
  digitsAt(): Glyph[] | null {
    const { txt } = this;
    if (!txt?.digits) return null;
    const key = `${txt.digits}|${txt.text}|${this.width}|${this.height}`;
    if (this.digits?.key !== key) {
      const chars = spriteChars(txt.text, this.screen.sheet(txt.digits).chars);
      if (!chars) return null;
      this.digits = { key, at: layoutDigits(txt.def, chars, this.width, this.height, this.pivot) };
    }
    return this.digits.at.glyphs;
  }
  wordsAt(): Words | null {
    const { txt } = this;
    if (!txt) return null;
    // words in the world are a fraction of a unit high: lay them out in hundredths
    const k = txt.def.sort ? 100 : 1;
    const scale = Math.max(0.5, Math.min(4, (this.screen.pixels * (this.screen.steady ? 1 : this.lossy())) / k));
    const outline = txt.outline?.join() ?? "";
    const key = `${txt.text}|${this.width}|${this.height}|${scale.toFixed(2)}|${outline}`;
    if (this.words?.key !== key) {
      if (this.words?.words) {
        this.screen.batch.forget(this.words.words.map);
        this.words.words.map.dispose();
      }
      let def = txt.def;
      if (txt.outline) def = { ...def, matc: { ...def.matc, _OutlineColor: txt.outline } };
      if (k !== 1) def = { ...def, size: def.size * k, auto: def.auto && [def.auto[0] * k, def.auto[1] * k], mg: def.mg.map((v) => v * k) };
      const w = drawWords(def, txt.text, this.width * k, this.height * k, this.pivot, scale);
      if (w && k !== 1) for (const f of ["x", "y", "w", "h", "width", "height"] as const) w[f] /= k;
      this.words = { key, words: w };
    }
    return this.words.words;
  }
  get pivot(): [number, number] {
    const { r } = this.def;
    return r ? [r[8], r[9]] : [0.5, 0.5];
  }
}

/** a quaternion as Unity's Euler angles (degrees; z, then x, then y) */
function eulers([x, y, z, w]: [number, number, number, number]): [number, number, number] {
  const d = 180 / Math.PI;
  const sx = 2 * (w * x - y * z);
  if (Math.abs(sx) > 0.99999) return [Math.sign(sx) * 90, 2 * Math.atan2(y, w) * d, 0];
  return [Math.asin(sx) * d, Math.atan2(2 * (w * y + x * z), 1 - 2 * (x * x + y * y)) * d, Math.atan2(2 * (w * z + x * y), 1 - 2 * (x * x + z * z)) * d];
}

/** how the node's x and y axes look from the front */
function facing(n: UiNode): Mat {
  const [ax, ay, az] = n.turn;
  const [sx, sy] = n.scale;
  if (!ax && !ay && !az) return [sx, 0, 0, sy, 0, 0];
  const r = Math.PI / 180;
  const [cx, snx, cy, sny, cz, snz] = [Math.cos(ax * r), Math.sin(ax * r), Math.cos(ay * r), Math.sin(ay * r), Math.cos(az * r), Math.sin(az * r)];
  return [(cy * cz + sny * snx * snz) * sx, cx * snz * sx, (-cy * snz + sny * snx * cz) * sy, cx * cz * sy, 0, 0];
}

/** A mask inside another: what both leave open, for upright ones (a list's cards in its window). */
function within(a: Clip, b: Clip): Clip {
  if ([a, b].some(({ at }) => Math.abs(at[1]) > 1e-6 || Math.abs(at[2]) > 1e-6)) return b;
  const rect = ({ at, half }: Clip) => {
    const [x, y, w, h] = [-at[4] / at[0], -at[5] / at[3], half[0] / Math.abs(at[0]), half[1] / Math.abs(at[3])];
    return [x - w, y - h, x + w, y + h];
  };
  const [p, q] = [rect(a), rect(b)];
  if (q[0] >= p[0] && q[1] >= p[1] && q[2] <= p[2] && q[3] <= p[3]) return b;
  const [x0, y0, x1, y1] = [Math.max(p[0], q[0]), Math.max(p[1], q[1]), Math.min(p[2], q[2]), Math.min(p[3], q[3])];
  return { at: [1, 0, 0, 1, -(x0 + x1) / 2, -(y0 + y1) / 2], half: [Math.max(0, x1 - x0) / 2, Math.max(0, y1 - y0) / 2], radius: 0 };
}

/** what: the node's picture and words, its particles, its Spine model, or a sorting group's all */
type Item = { key: number; far: number; node: UiNode; what: 0 | 1 | 2; group?: Group };
/** What a sorting group (or the screen) draws, in its own order, and the masks that cut it */
interface Group { items: Item[]; masks: UiNode[] }

export class Screen {
  readonly nodes: UiNode[];
  readonly batch = new Batch(0);
  readonly object = new THREE.Group();
  /** a canvas unit in the world the particles' gravity and speeds are set in (the UI camera's 19.2 high over the canvas's height) */
  unit = 0.01;
  /** screen pixels a canvas unit, for sharp words */
  pixels = 1;
  /** words are drawn once for the size they rest at, and stretched while a popup grows (drawing them takes a while) */
  steady = false;
  readonly white: THREE.Texture;
  private readonly byClass = new Map<string, ScriptDef[]>();
  private readonly pictures = new Map<string, Picture>();
  /** digit sheets from elsewhere (the cards' costs), and their pictures */
  extra: { digits: ScreenJson["digits"]; sprite: (name: string) => Picture | undefined } | null = null;
  /** extra drawing for a node, in its place among the pictures */
  readonly paint = new Map<UiNode, (batch: Batch, node: UiNode) => void>();

  private constructor(readonly json: ScreenJson, private readonly pages: THREE.Texture[], readonly textures: Map<string, THREE.Texture>) {
    this.white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    this.white.needsUpdate = true;
    this.nodes = json.nodes.map((d, i) => new UiNode(this, d, i));
    for (const n of this.nodes) this.dress(n);
    for (const n of this.nodes) {
      const { def } = n;
      if (def.p >= 0) {
        n.parent = this.nodes[def.p];
        n.parent.children.push(n);
      }
      if (def.sr) {
        n.spr = new ImageState({ c: def.sr.c, sp: def.sr.sp, off: def.sr.off });
        n.spr.sprite = def.sr.sp ? this.picture(def.sr.sp) : null;
      }
      if (def.sm) n.hole = { sprite: def.sm.sp ? this.picture(def.sm.sp) : null, cut: def.sm.cut };
      if (def.ps && def.ps.i !== undefined) n.ps = new Particles(n, json.systems[def.ps.i]);
    }
    for (const n of this.nodes) {
      for (const i of n.def.ps?.subs ?? []) {
        const sub = this.nodes[i];
        if (!sub.ps || !n.ps) continue;
        n.ps.subs.push(sub);
        sub.ps.carried = sub.ps.timed = true;
      }
    }
    for (const s of json.scripts) {
      const list = this.byClass.get(s.cls);
      if (list) list.push(s);
      else this.byClass.set(s.cls, [s]);
    }
    this.object.add(this.batch.mesh);
  }

  private dress(n: UiNode): void {
    const { img, txt } = n.def;
    if (img) {
      n.img = new ImageState(img);
      n.img.sprite = img.sp ? this.picture(img.sp) : null;
    }
    if (txt) n.txt = new TextState(txt, txt.digits);
  }
  /** Instantiate: another of a node and all under it (pictures and words), on its own until it's given a parent; `own` is what
   *  the copy has of its own that the code changes, as a layout group's cell size */
  copy(n: UiNode, r = n.def.r, own: Partial<NodeDef> = {}): UiNode {
    const c = new UiNode(this, { ...n.def, r, ...own }, n.index);
    this.dress(c);
    for (const k of n.children) {
      const kid = this.copy(k);
      kid.parent = c;
      c.children.push(kid);
    }
    return c;
  }

  static async load(name: string): Promise<Screen> {
    const base = "/assets/live/idol-stage/ui";
    const r = await fetch(assetUrl(`${base}/${name}.json`));
    if (!r.ok) throw new Error(`no screen ${name}: ${r.status}`);
    const json = (await r.json()) as ScreenJson;
    const loader = new THREE.TextureLoader();
    const load = async (n: string) => {
      const t = await loader.loadAsync(assetUrl(`${base}/${n}.webp`));
      t.colorSpace = THREE.NoColorSpace;
      t.generateMipmaps = false;
      t.minFilter = THREE.LinearFilter;
      return t;
    };
    const names = [...new Set(json.systems.map((s) => s.material.tex).filter(Boolean))];
    const [pages, tex] = await Promise.all([
      Promise.all(json.pages.map(([n]) => load(n))),
      Promise.all(names.map(async (n) => [n, await load(n)] as const)),
      // Rodin once its faces are registered (fonts.load finds nothing before), and only its Latin files: the stage is in English
      ...WEB_FONTS.map((f) => (f.includes(RODIN) ? rodinReady().then(() => document.fonts.load(f, "0")) : document.fonts.load(f, "あ0")).catch(() => [])),
    ]);
    return new Screen(json, pages, new Map(tex));
  }

  /** A cut-in, whose pictures are files of their own that many share. */
  static async cutin(name: string): Promise<Screen> {
    const base = "/assets/live/idol-stage/fx";
    const r = await fetch(assetUrl(`${base}/${name}.json`));
    if (!r.ok) throw new Error(`no cut-in ${name}: ${r.status}`);
    const json = (await r.json()) as ScreenJson;
    const names = [...new Set([...json.pages.map(([n]) => n), ...json.systems.map((s) => s.material.tex).filter(Boolean)])];
    const maps = new Map(await Promise.all(names.map(async (n) => [n, await shared(`${base}/${n}.webp`)] as const)));
    return new Screen(json, json.pages.map(([n]) => maps.get(n)!), maps);
  }
  /** Something to draw other screens' nodes with. */
  static blank(order: number): Screen {
    const s = new Screen({ nodes: [], sprites: {}, digits: {}, scripts: [], systems: [], meshes: {}, pages: [], clips: {} }, [], new Map());
    s.batch.mesh.renderOrder = order;
    return s;
  }

  /** a material's picture; one that's taken past its edges, a copy that goes on there as the game's does */
  map({ tex, wrap }: Material): THREE.Texture {
    if (!tex) return this.white;
    const own = this.textures.get(tex)!;
    if (!wrap) return own;
    let list = wrapped.get(own);
    if (!list) wrapped.set(own, (list = new Map()));
    const key = wrap.join();
    let t = list.get(key);
    if (!t) {
      t = own.clone();
      [t.wrapS, t.wrapT] = [WRAPS[wrap[0]], WRAPS[wrap[1]]];
      t.needsUpdate = true;
      list.set(key, t);
      own.addEventListener("dispose", () => t!.dispose());
    }
    return t;
  }
  /** a node that fills whatever it's drawn in with a colour */
  sheetOf(c: RGBA): UiNode {
    const n = new UiNode(this, { n: "sheet", p: -1, r: [0, 0, 1, 1, 0, 0, 0, 0, 0.5, 0.5], img: { c, sp: null } }, -1);
    this.dress(n);
    return n;
  }
  sheet(name: string): ScreenJson["digits"][string] {
    const d = this.json.digits[name] ?? this.extra?.digits[name];
    if (!d) throw new Error(`no digits ${name}`);
    return d;
  }
  picture(name: string): Picture {
    let p = this.pictures.get(name) ?? this.extra?.sprite(name);
    if (!p) {
      const s = this.json.sprites[name];
      if (!s) throw new Error(`no picture ${name}`);
      const [, w, h] = this.json.pages[s.pg];
      this.pictures.set(name, (p = { ...s, map: this.pages[s.pg], size: [w, h] }));
    }
    return p;
  }
  /** a whole texture as a picture */
  static whole(map: THREE.Texture, w: number, h: number): Picture {
    return { pg: 0, xy: [0, 0, w, h], full: [w, h], off: [0, 0], b: [0, 0, 0, 0], ppu: 100, pv: [0.5, 0.5], map, size: [w, h] };
  }

  /** the game's own component: its first one of a class, or the `i`th */
  script(cls: string, i = 0): Script {
    const s = this.byClass.get(cls)?.[i];
    if (!s) throw new Error(`no ${cls} on this screen`);
    return new Script(this, s);
  }
  scripts(cls: string): Script[] {
    return (this.byClass.get(cls) ?? []).map((s) => new Script(this, s));
  }

  /** whether a point of the canvas is inside a node's rectangle, where the last layout put it */
  hit(n: UiNode, x: number, y: number): boolean {
    if (!n.activeInTree) return false;
    const m = invert(n.m);
    const [px, py] = n.pivot;
    const u = m[0] * x + m[2] * y + m[4] + px * n.width;
    const v = m[1] * x + m[3] * y + m[5] + py * n.height;
    return u >= 0 && v >= 0 && u <= n.width && v <= n.height;
  }

  /** Move the particles on. */
  update(dt: number): void {
    for (const n of this.nodes) {
      const { ps } = n;
      if (!ps) continue;
      const on = n.activeInTree;
      if (on && !n.shown && ps.sys.awake && !ps.timed) ps.start();
      else if (!on && ps.sim) ps.clear();
      n.shown = on;
      if (on) ps.update(dt);
    }
  }

  /** Lay `root` out in a canvas `width` × `height` with its middle at the origin, and draw it. */
  draw(roots: { node: UiNode; m: Mat; width: number; height: number }[]): void {
    this.width = roots[0]?.width ?? 1080;
    this.height = roots[0]?.height ?? 1920;
    const { width: w, height: h } = this;
    this.batch.to.value.makeOrthographic(-w / 2, w / 2, h / 2, -h / 2, 0, 10);
    const key = (layer: number, order: number) => (LAYERS.get(layer) ?? 0) * 1e6 + order;
    const walk = (n: UiNode, pm: Mat, pw: number, ph: number, pp: [number, number], alpha: number, sort: number, clip: Clip | null, out: Group) => {
      if (!n.active) return;
      const { r } = n.def;
      const [px, py] = n.pivot;
      if (!n.world) {
        let x = n.x;
        let y = n.y;
        n.fit(pw, ph, UiNode.free(n.parent?.def.lay));
        if (r) {
          n.width = (r[2] - r[0]) * pw + n.w;
          n.height = (r[3] - r[1]) * ph + n.h;
          x += (r[0] + (r[2] - r[0]) * px - pp[0]) * pw;
          y += (r[1] + (r[3] - r[1]) * py - pp[1]) * ph;
        } else n.width = n.height = 0;
        const f = facing(n);
        f[4] = x;
        f[5] = y;
        n.m = mul(pm, f);
      }
      n.opacity = alpha * n.alpha;
      const far = n.world?.p[2] ?? 0;
      const inside = n.def.sg ? { items: [], masks: [] } : out;
      const put = (k: number, what: 0 | 1 | 2, fudge = 0) => inside.items.push({ key: k, far: far + fudge, node: n, what });
      if (n.sort) {
        sort = key(n.sort[0], n.sort[1]);
        if (n.def.sg) out.items.push({ key: sort, far, node: n, what: 0, group: inside });
      }
      n.clipped = clip;
      if (n.def.lay) this.arrange(n, n.def.lay);
      if (n.img || (n.txt && !n.def.txt!.sort) || n.screen.paint.has(n)) put(sort, 0);
      else if (n.txt) put(key(...n.def.txt!.sort!), 0);
      if (n.spr) put(key(n.def.sr!.l, n.def.sr!.o), 0);
      if (n.hole) inside.masks.push(n);
      if (n.spine) put(key(...n.spine.order), 2);
      if (n.ps?.sim) {
        const [l, o, fudge] = n.def.ps!.o;
        put(key(l, o), 1, fudge);
      }
      if (n.def.mask || n.def.clip) {
        const w = n.width;
        const h = n.height;
        const at = mul([1, 0, 0, 1, (px - 0.5) * w, (py - 0.5) * h], invert(n.m));
        const k = n.def.round ? Math.min(Math.max(...n.def.round), w / 2, h / 2) : 0;
        const own: Clip = { at, half: [Math.abs(w) / 2, Math.abs(h) / 2], radius: k };
        clip = clip ? within(clip, own) : own;
      }
      for (const c of n.children) walk(c, n.m, n.width, n.height, [px, py], n.opacity, sort, clip, inside);
    };
    const all: Group = { items: [], masks: [] };
    for (const r of roots) walk(r.node, r.m, r.width, r.height, [0.5, 0.5], 1, 0, null, all);

    const { batch } = this;
    batch.begin();
    this.drawGroup(all);
    batch.end();
  }
  private width = 1080;
  private height = 1920;

  /** by layer and order, then the farther first (particles' fudge added), then as the tree has them */
  private drawGroup(g: Group): void {
    const { batch } = this;
    const masked = g.masks.length > 0 && g.items.some((i) => i.node.def.mi);
    if (masked) for (const m of g.masks) this.drawMask(m, true);
    g.items.sort((a, b) => a.key - b.key || b.far - a.far);
    for (const i of g.items) {
      if (i.group) {
        this.drawGroup(i.group);
        continue;
      }
      const { node, what } = i;
      batch.clip = node.clipped;
      batch.mask = node.def.mi === 1 ? MASK.inside : node.def.mi === 2 ? MASK.outside : MASK.none;
      if (what === 1) this.drawParticles(node);
      else if (what === 2) node.spine!.mesh.into(batch, node.m);
      else this.drawNode(node);
      batch.mask = MASK.none;
    }
    batch.clip = null;
    if (masked) for (const m of g.masks) this.drawMask(m, false);
  }
  /** A sprite mask opens where its picture's alpha is over its cutoff. */
  private drawMask(n: UiNode, open: boolean): void {
    const p = n.hole!.sprite;
    if (!p) return;
    const { batch } = this;
    batch.clip = null;
    batch.mask = open ? MASK.set : MASK.wipe;
    batch.cutoff = open ? Math.max(1 / 512, n.hole!.cut) : 0;
    const [w, h] = [p.full[0] / p.ppu, p.full[1] / p.ppu];
    batch.shape(simple(p, [-p.pv[0] * w, -p.pv[1] * h, w, h]), n.m, [1, 1, 1, 1], p.map);
    batch.mask = MASK.none;
    batch.cutoff = 0;
  }

  private drawNode(n: UiNode): void {
    const { batch } = this;
    const [px, py] = n.pivot;
    const rect: [number, number, number, number] = [-px * n.width, -py * n.height, n.width, n.height];
    const { img, spr, txt } = n;
    if (img?.on && !n.def.mask) {
      const c = [img.color[0], img.color[1], img.color[2], img.color[3] * n.opacity];
      const add = img.def.mat?.[1] === "Mobile/Particles/Additive" ? 1 : 0;
      const p = img.sprite;
      const { round } = n.def;
      if (img.radial) batch.shape(filled(p ?? Screen.whole(this.white, 1, 1), rect, 4, 2, img.fill, false), n.m, c, p?.map ?? this.white, add);
      else if (!p) {
        if (!img.def.raw) {
          const old = batch.clip;
          if (round?.some((v) => v > 0)) {
            batch.clip = { at: mul([1, 0, 0, 1, (px - 0.5) * n.width, (py - 0.5) * n.height], invert(n.m)), half: [n.width / 2, n.height / 2], radius: Math.max(...round) };
          }
          batch.shape(box(rect), n.m, c, this.white, add);
          batch.clip = old;
        }
      } else if (img.def.ty === 1) for (const s of sliced(p, rect, !img.def.nc, img.def.ppu ?? 1)) batch.shape(s, n.m, c, p.map, add);
      else if (img.def.ty === 3) batch.shape(filled(p, rect, img.def.fm!, img.def.fo!, img.fill, !!img.def.cw), n.m, c, p.map, add);
      else batch.shape(simple(p, rect, !!img.def.pa), n.m, c, p.map, add);
    }
    n.screen.paint.get(n)?.(batch, n);
    if (spr?.on && spr.sprite) {
      const p = spr.sprite;
      const { dm, flip } = n.def.sr!;
      const [w, h] = dm ? [n.w, n.h] : [p.full[0] / p.ppu, p.full[1] / p.ppu];
      const at: [number, number, number, number] = [-p.pv[0] * w, -p.pv[1] * h, w, h];
      const m = flip ? mul(n.m, [flip[0] ? -1 : 1, 0, 0, flip[1] ? -1 : 1, 0, 0]) : n.m;
      const c = [spr.color[0], spr.color[1], spr.color[2], spr.color[3] * n.opacity];
      for (const s of dm === 1 ? sliced(p, at, true, 1, 1 / p.ppu) : dm === 2 ? tiled(p, at) : [spr.quarter ? filled(p, at, 2, 0, spr.fill, false) : simple(p, at)]) batch.shape(s, m, c, p.map);
    }
    if (txt?.on && txt.text) {
      const glyphs = n.digitsAt();
      if (glyphs) {
        const c = txt.def.tint ? txt.color : [1, 1, 1, txt.color[3]];
        glyphs.forEach((g, i) => {
          const p = n.screen.picture(g.sp);
          const e = txt.each?.(i);
          const k = e?.scale ?? 1;
          batch.shape(simple(p, [g.x + (g.w * (1 - k)) / 2, g.y + (g.h * (1 - k)) / 2 + (e?.dy ?? 0), g.w * k, g.h * k]), n.m, [c[0], c[1], c[2], c[3] * n.opacity * (e?.alpha ?? 1)], p.map);
        });
      } else {
        const w = n.wordsAt();
        if (w) batch.shape([[w.x, w.y, 0, 0], [w.x + w.w, w.y, 1, 0], [w.x + w.w, w.y + w.h, 1, 1], [w.x, w.y + w.h, 0, 1]], n.m, [txt.color[0], txt.color[1], txt.color[2], txt.color[3] * n.opacity], w.map);
      }
    }
  }

  private drawParticles(n: UiNode): void {
    const { sim, sys, color } = n.ps!;
    if (!sim) return;
    if (n.world) return this.drawWorldParticles(n);
    const map = this.map(sys.material);
    const add = sys.material.dst === 1 ? 1 : 0;
    const world = sys.sim === 1;
    const own = world ? 1 / this.unit : n.lossy();
    const l = n.lossy() || 1;
    // hierarchy scaling takes the whole tree's scale, local only its own (over the canvas's units)
    const grow = sys.scaling === 0 ? n.lossy() : sys.scaling === 1 ? Math.abs(n.scale[0]) / this.unit : 1 / this.unit;
    const over = sys.colorOverLife;
    const tint = [1, 1, 1, 1];
    const rect = [0, 0, 1, 1];
    const [su, sv, ou, ov] = sys.material.st;
    const { mode, align, maxSize = 1, minSize = 0 } = sys.renderer;
    // a share of the view's width, for billboards and across stretched ones (BakeMesh, Unity 2022.3, 2026-12-24)
    const cap = (v: number) => (mode === 4 ? v : Math.max(minSize * this.width, Math.min(maxSize * this.width, v)));
    for (const p of sim.particles) {
      const a = p.age / p.life;
      if (over) mmc(over, a, p.r[5], tint);
      const c = [0, 1, 2, 3].map((k) => tint[k] * p.color0[k] * (color?.[k] ?? 1) * (k === 3 ? n.opacity : 1));
      const size = sim.size(p, a);
      const at: [number, number] = world
        ? [p.pos[0] * own, p.pos[1] * own]
        : [((n.m[0] * p.pos[0] + n.m[2] * p.pos[1]) / l) * grow + n.m[4], ((n.m[1] * p.pos[0] + n.m[3] * p.pos[1]) / l) * grow + n.m[5]];
      const w = cap(size[0] * grow);
      const h = mode === 1 ? size[1] * grow : cap(size[1] * grow);
      frameRect(sim, p, rect);
      const u0 = rect[0] * su + ou;
      const v0 = rect[1] * sv + ov;
      const u1 = u0 + rect[2] * su;
      const v1 = v0 + rect[3] * sv;
      let m: Mat;
      if (mode === 1) {
        const v = p.total;
        const dx = world ? v[0] : n.m[0] * v[0] + n.m[2] * v[1];
        const dy = world ? v[1] : n.m[1] * v[0] + n.m[3] * v[1];
        const fast = Math.hypot(v[0], v[1], v[2]);
        const d = Math.hypot(dx, dy) || 1;
        const length = h * sys.renderer.lenScale + fast * own * sys.renderer.velScale;
        const [ex, ey] = [dx / d, dy / d];
        m = [-ex * length, -ey * length, -ey * w, ex * w, at[0], at[1]];
        batch_quad(this.batch, m, [0, -0.5, 1, 0.5], [u0, v0, u1, v1], c, map, add);
        continue;
      }
      // billboards turn clockwise by their rotation, meshes the other way (BakeMesh)
      const turn = mode === 4 ? p.rot : -p.rot;
      const cs = Math.cos(turn);
      const sn = Math.sin(turn);
      m = [cs * w, sn * w, -sn * h, cs * h, at[0], at[1]];
      if (mode === 4) {
        if (align === 2) m = mul([n.m[0] / l, n.m[1] / l, n.m[2] / l, n.m[3] / l, at[0], at[1]], [cs * w, sn * w, -sn * h, cs * h, 0, 0]);
        const mesh = sys.renderer.mesh ? this.json.meshes[sys.renderer.mesh] : null;
        if (mesh && !sys.renderer.mesh!.startsWith("builtin")) {
          for (let i = 0; i < mesh.index.length; i += 3) {
            const tri = [0, 1, 2].map((k): Point => {
              const j = mesh.index[i + k];
              return [mesh.position[j * 3], mesh.position[j * 3 + 1], u0 + mesh.uv[j * 2] * (u1 - u0), v0 + mesh.uv[j * 2 + 1] * (v1 - v0)];
            });
            this.batch.shape(tri, m, c, map, add);
          }
          continue;
        }
      }
      batch_quad(this.batch, m, [-0.5, -0.5, 0.5, 0.5], [u0, v0, u1, v1], c, map, add);
    }
  }

  private readonly camera: CameraBasis = { pos: [0, 0, -FAR], right: [1, 0, 0], up: [0, 1, 0], fwd: [0, 0, 1], tanHalfFov: 9.6 / FAR, aspect: 1080 / 1920 };
  private readonly corners = { o: [0, 0, 0] as V3, u: [0, 0, 0] as V3, v: [0, 0, 0] as V3 };
  private readonly axes = { c: [0, 0, 0] as V3, x: [0, 0, 0] as V3, y: [0, 0, 0] as V3, z: [0, 0, 0] as V3 };

  /** A cut-in's particles, in the UI camera's world as the live viewer's are in the live camera's. */
  private drawWorldParticles(n: UiNode): void {
    const { batch, camera, corners, axes } = this;
    const { sim, sys } = n.ps!;
    const { material, renderer } = sys;
    camera.aspect = this.width / this.height;
    const map = n.screen.map(material);
    const add = mixOf(material);
    if (sys.trail) this.drawTrails(n);
    if (renderer.mode === 5) return;
    const [su, sv, ou, ov] = material.st;
    const u = 1 / n.screen.unit;
    const m: Mat = [u, 0, 0, u, 0, 0];
    const mesh = renderer.mode === 4 ? n.screen.json.meshes[renderer.mesh!] : null;
    const tint = [1, 1, 1, 1];
    const rect = [0, 0, 1, 1];
    const of = (p: Particle, k: number) => { const x = p.r[k] * 7919.123; return x - Math.floor(x); };
    for (const p of sim!.particles) {
      if (sys.colorOverLife) mmc(sys.colorOverLife, p.age / p.life, p.r[5], tint);
      const c = [0, 1, 2, 3].map((k) => Math.min(1, tint[k] * p.color0[k]) * material.base[k]);
      frameRect(sim!, p, rect);
      let [u0, v0, du, dv] = [rect[0] * su + ou, rect[1] * sv + ov, rect[2] * su, rect[3] * sv];
      if (mesh) {
        particleMesh(sim!, p, camera, axes);
        const { c: o, x, y, z } = axes;
        const count = mesh.position.length / 3;
        const xy = new Float32Array(count * 2);
        const uv = new Float32Array(count * 2);
        const colors = new Float32Array(count * 4);
        for (let i = 0; i < count; i++) {
          const [a, b, d] = [mesh.position[i * 3], mesh.position[i * 3 + 1], mesh.position[i * 3 + 2]];
          xy[i * 2] = o[0] + a * x[0] + b * y[0] + d * z[0];
          xy[i * 2 + 1] = o[1] + a * x[1] + b * y[1] + d * z[1];
          uv[i * 2] = u0 + mesh.uv[i * 2] * du;
          uv[i * 2 + 1] = v0 + mesh.uv[i * 2 + 1] * dv;
          for (let k = 0; k < 4; k++) colors[i * 4 + k] = c[k] * 255;
        }
        batch.triangles(xy, uv, colors, mesh.index, 0, mesh.index.length, m, map, add);
        continue;
      }
      particleQuad(sim!, p, camera, corners);
      const { o, u: a, v: b } = corners;
      if (renderer.pivot) {
        const [px, py] = renderer.pivot;
        // a stretched one goes on along its way, by twice the pivot in its size (BakeMesh, Unity 2022.3, 2026-12-24)
        const far = renderer.mode === 1 ? (2 * py * sim!.size(p, p.age / p.life)[1] * sim!.scaleMag) / (Math.hypot(a[0], a[1], a[2]) || 1) : 0;
        for (const k of [0, 1]) o[k] += renderer.mode === 1 ? -a[k] * far : a[k] * px + b[k] * py;
      }
      if (renderer.flip) {
        if (of(p, 2) < renderer.flip[0]) [u0, du] = [u0 + du, -du];
        if (of(p, 3) < renderer.flip[1]) [v0, dv] = [v0 + dv, -dv];
      }
      batch.shape([[o[0], o[1], u0, v0], [o[0] + a[0], o[1] + a[1], u0 + du, v0], [o[0] + a[0] + b[0], o[1] + a[1] + b[1], u0 + du, v0 + dv], [o[0] + b[0], o[1] + b[1], u0, v0 + dv]], m, c, map, add);
    }
  }

  /** Each particle's trail (ParticleSystemRenderer.BakeTrailsMesh, Unity 2022.3): a ribbon facing the camera from the particle back
   * through where it's been, as wide as the particle, the picture once along it. */
  private drawTrails(n: UiNode): void {
    const { batch } = this;
    const { sim, sys } = n.ps!;
    const t = sys.trail!;
    const map = n.screen.map(t.material);
    const add = mixOf(t.material);
    const [su, sv, ou, ov] = t.material.st;
    const u = 1 / n.screen.unit;
    const m: Mat = [u, 0, 0, u, 0, 0];
    const [life, over, own] = [[1, 1, 1, 1], [1, 1, 1, 1], [1, 1, 1, 1]];
    for (const p of sim!.particles) {
      if (!p.trail) continue;
      const a = p.age / p.life;
      const size = sim!.size(p, a)[0];
      const lasts = mm(t.life, a, p.r[0]) * p.life * (t.sizeLife ? size : 1);
      while (p.trail.length > 1 && p.trail[1].t < sim!.time - lasts) p.trail.shift();
      const line = [p.pos, ...p.trail.map((x) => x.p).reverse()].map((x) => sim!.toWorld(x));
      const at = [0];
      for (let i = 1; i < line.length; i++) at.push(at[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
      const long = at[at.length - 1];
      if (long < 1e-6) continue;
      if (t.inherit && sys.colorOverLife) mmc(sys.colorOverLife, a, p.r[5], own);
      mmc(t.overLife, a, p.r[6], life);
      const count = line.length;
      const xy = new Float32Array(count * 4);
      const uv = new Float32Array(count * 4);
      const colors = new Float32Array(count * 8);
      const index: number[] = [];
      line.forEach((x, i) => {
        // along: from the older point to the newer, a corner's the mean of its two sides
        const [b, c] = [line[Math.max(0, i - 1)], line[Math.min(count - 1, i + 1)]];
        const d = Math.hypot(b[0] - c[0], b[1] - c[1]) || 1;
        const [dx, dy] = [(b[0] - c[0]) / d, (b[1] - c[1]) / d];
        const s = at[i] / long;
        const w = (mm(t.width, s, p.r[1]) * (t.sizeWidth ? size * sim!.scaleMag : 1)) / 2;
        xy.set([x[0] + dy * w, x[1] - dx * w, x[0] - dy * w, x[1] + dx * w], i * 4);
        uv.set([s * su + ou, sv + ov, s * su + ou, ov], i * 4);
        mmc(t.over, s, p.r[7], over);
        for (let k = 0; k < 4; k++) {
          const v = life[k] * over[k] * (t.inherit ? own[k] * p.color0[k] : 1);
          colors[i * 8 + k] = colors[i * 8 + 4 + k] = Math.min(1, v) * t.material.base[k] * 255;
        }
        if (i) index.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2, i * 2 - 1, i * 2 + 1);
      });
      batch.triangles(xy, uv, colors, index, 0, index.length, m, map, add);
    }
  }

  /** HorizontalLayoutGroup and VerticalLayoutGroup, with ContentSizeFitter (UnityEngine.UI, as the screens use them) */
  private arrange(n: UiNode, lay: LayoutDef): void {
    if (lay.off) return;
    if (lay.k === "G") {
      // GridLayoutGroup.SetCellsAlongAxis (com.unity.ugui): cells per row and column by the constraint or by what fits, filled
      // from the start corner along the start axis, the whole block placed by the child alignment
      const kids = n.children.filter((c) => c.active && c.def.r);
      const [cw, ch] = lay.CellSize!;
      const [gx, gy] = lay.Spacing as number[];
      const { m_Left, m_Right, m_Top, m_Bottom } = lay.Padding;
      const count = kids.length;
      // ContentSizeFitter on a grid: its preferred size (GridLayoutGroup.CalculateLayoutInputHorizontal / Vertical)
      const fit = n.def.fit;
      if (fit && fit[0] === 2) {
        const cols = lay.Constraint === 1 ? lay.ConstraintCount! : lay.Constraint === 2 ? Math.ceil(count / lay.ConstraintCount!) : Math.ceil(Math.sqrt(count));
        n.width = m_Left + m_Right + (cw + gx) * cols - gx;
      }
      if (fit && fit[1] === 2) {
        const rows = lay.Constraint === 1 ? Math.ceil(count / lay.ConstraintCount!) : lay.Constraint === 2 ? lay.ConstraintCount!
          : Math.ceil(count / Math.max(1, Math.floor((n.width - m_Left - m_Right + gx + 0.001) / (cw + gx))));
        n.height = m_Top + m_Bottom + (ch + gy) * rows - gy;
      }
      let cellsX = 1;
      let cellsY = 1;
      if (lay.Constraint === 1) {
        cellsX = lay.ConstraintCount!;
        if (count > cellsX) cellsY = Math.ceil(count / cellsX);
      } else if (lay.Constraint === 2) {
        cellsY = lay.ConstraintCount!;
        if (count > cellsY) cellsX = Math.ceil(count / cellsY);
      } else {
        cellsX = cw + gx <= 0 ? Infinity : Math.max(1, Math.floor((n.width - m_Left - m_Right + gx + 0.001) / (cw + gx)));
        cellsY = ch + gy <= 0 ? Infinity : Math.max(1, Math.floor((n.height - m_Top - m_Bottom + gy + 0.001) / (ch + gy)));
      }
      const across = lay.StartAxis !== 1;
      const perLine = across ? cellsX : cellsY;
      const clamp = (v: number, hi: number) => Math.min(Math.max(v, 1), Math.max(1, hi));
      const usedX = across ? clamp(cellsX, count) : lay.Constraint === 1 ? Math.min(cellsX, count) : clamp(cellsX, Math.ceil(count / perLine));
      const usedY = !across ? clamp(cellsY, count) : lay.Constraint === 2 ? Math.min(cellsY, count) : clamp(cellsY, Math.ceil(count / perLine));
      const startX = m_Left + (n.width - (usedX * cw + (usedX - 1) * gx) - m_Left - m_Right) * ((lay.ChildAlignment % 3) * 0.5);
      const startY = m_Top + (n.height - (usedY * ch + (usedY - 1) * gy) - m_Top - m_Bottom) * (Math.floor(lay.ChildAlignment / 3) * 0.5);
      const corner = lay.StartCorner ?? 0;
      kids.forEach((c, i) => {
        let col = across ? i % perLine : Math.floor(i / perLine);
        let line = across ? Math.floor(i / perLine) : i % perLine;
        if (corner % 2 === 1) col = usedX - 1 - col;
        if (corner >= 2) line = usedY - 1 - line;
        const r = c.def.r!;
        const [px, py] = c.pivot;
        c.w = cw - (r[2] - r[0]) * n.width;
        c.h = ch - (r[3] - r[1]) * n.height;
        c.x = startX + col * (cw + gx) + cw * px - (r[0] + (r[2] - r[0]) * px) * n.width;
        c.y = -(startY + line * (ch + gy) + ch * (1 - py)) + (1 - (r[1] + (r[3] - r[1]) * py)) * n.height;
      });
      return;
    }
    const row = lay.k === "H";
    const kids = n.children.filter((c) => c.active && c.def.r);
    if (lay.ReverseArrangement) kids.reverse();
    const pad = lay.Padding;
    const gap = lay.Spacing as number;
    const control = row ? lay.ChildControlWidth : lay.ChildControlHeight;
    const size = (c: UiNode): number => {
      if (!control) {
        // a child's own fitter still sizes it on an axis the group leaves alone, before the group places it
        c.fit(n.width, n.height, UiNode.free(lay));
        return row ? c.w : c.h;
      }
      const le = c.def.le;
      const min = le ? le[row ? 0 : 1] : -1;
      let want = le ? le[row ? 2 : 3] : -1;
      if (want < 0) {
        const p = c.img?.sprite;
        want = c.txt ? c.preferred()[row ? 0 : 1] : p ? p.full[row ? 0 : 1] / (p.ppu / 100) : 0;
      }
      return Math.max(min, want);
    };
    // the other axis (HorizontalOrVerticalLayoutGroup.SetChildrenAlongAxis, alongOtherAxis): a child it controls takes the inner size,
    // clamped to its own min and, unless it's flexible (or the group expands it), its preferred size; null where it's left alone
    const crossControl = row ? lay.ChildControlHeight : lay.ChildControlWidth;
    const crossExpand = row ? lay.ChildForceExpandHeight : lay.ChildForceExpandWidth;
    const full = row ? n.height : n.width;
    const inner = full - (row ? pad.m_Top + pad.m_Bottom : pad.m_Left + pad.m_Right);
    const crossSize = (c: UiNode): number | null => {
      if (!crossControl) return null;
      const le = c.def.le;
      const min = Math.max(0, le ? le[row ? 1 : 0] : 0);
      let pref = le ? le[row ? 3 : 2] : -1;
      if (pref < 0) {
        const p = c.img?.sprite;
        pref = c.txt ? c.preferred()[row ? 1 : 0] : p ? p.full[row ? 1 : 0] / (p.ppu / 100) : 0;
      }
      const flexible = Math.max(le ? le[row ? 5 : 4] : 0, crossExpand ? 1 : 0);
      const most = flexible > 0 ? full : Math.max(min, pref);
      return inner < min ? min : inner > most ? most : inner;
    };
    const sizes = kids.map(size);
    const total = sizes.reduce((s, v) => s + v, 0) + gap * Math.max(0, kids.length - 1) + (row ? pad.m_Left + pad.m_Right : pad.m_Top + pad.m_Bottom);
    if (n.def.fit && n.def.fit[row ? 0 : 1] === 2) {
      if (row) n.width = total;
      else n.height = total;
    }
    const across = (lay.ChildAlignment % 3) * 0.5;
    const down = Math.floor(lay.ChildAlignment / 3) * 0.5;
    let at = row ? pad.m_Left + (n.width - total) * across : pad.m_Top + (n.height - total) * down;
    kids.forEach((c, i) => {
      const s = sizes[i];
      const [px, py] = c.pivot;
      const r = c.def.r!;
      // SetInsetAndSizeFromParentEdge: anchors go to the top left
      if (row) {
        if (control) c.w = s - (r[2] - r[0]) * n.width;
        c.x = at + s * px - (r[0] + (r[2] - r[0]) * px) * n.width;
        const cs = crossSize(c);
        if (cs !== null) c.h = cs - (r[3] - r[1]) * n.height;
        const h = cs ?? c.h;
        const free = n.height - pad.m_Top - pad.m_Bottom - h;
        c.y = -(pad.m_Top + free * down + h * (1 - py)) + (1 - (r[1] + (r[3] - r[1]) * py)) * n.height;
      } else {
        if (control) c.h = s - (r[3] - r[1]) * n.height;
        c.y = -(at + s * (1 - py)) + (1 - (r[1] + (r[3] - r[1]) * py)) * n.height;
        const cs = crossSize(c);
        if (cs !== null) c.w = cs - (r[2] - r[0]) * n.width;
        const w = cs ?? c.w;
        const free = n.width - pad.m_Left - pad.m_Right - w;
        c.x = pad.m_Left + free * across + w * px - (r[0] + (r[2] - r[0]) * px) * n.width;
      }
      at += s + gap;
    });
  }
}
const mixOf = ({ src, dst }: SystemJson["material"]): number =>
  src === 0 ? MIX.multiply : src === 5 ? (dst === 1 ? MIX.add : MIX.alpha) : dst === 1 ? MIX.plain : dst === 0 ? MIX.solid : MIX.premultiplied;

/** the cut-ins' pictures, each fetched once */
const pictures = new Map<string, Promise<THREE.Texture>>();
function shared(url: string): Promise<THREE.Texture> {
  let t = pictures.get(url);
  if (!t) {
    t = new THREE.TextureLoader().loadAsync(assetUrl(url)).then((map) => {
      map.colorSpace = THREE.NoColorSpace;
      map.generateMipmaps = false;
      map.minFilter = THREE.LinearFilter;
      return map;
    });
    pictures.set(url, t);
    t.catch(() => pictures.delete(url));
  }
  return t;
}
/** Let the graphics memory go: the next to need one uploads it again. */
export function dropPictures(): void {
  for (const t of pictures.values()) void t.then((map) => map.dispose(), () => {});
  pictures.clear();
}

const box = ([x, y, w, h]: [number, number, number, number]): Point[] => [[x, y, 0, 0], [x + w, y, 1, 0], [x + w, y + h, 1, 1], [x, y + h, 0, 1]];
function batch_quad(b: Batch, m: Mat, [x0, y0, x1, y1]: number[], [u0, v0, u1, v1]: number[], c: number[], map: THREE.Texture, add: number): void {
  b.shape([[x0, y0, u0, v0], [x1, y0, u1, v0], [x1, y1, u1, v1], [x0, y1, u0, v1]], m, c, map, add);
}
export const LAYER = { Default: LAYER_IDS[0], Stage: LAYER_IDS[1], Ui: LAYER_IDS[2], Tap: LAYER_IDS[3], Top: LAYER_IDS[4] };

/** One of the game's own components on the screen, its serialized fields by name. */
export class Script {
  constructor(readonly screen: Screen, readonly def: ScriptDef) {}
  get node(): UiNode {
    return this.screen.nodes[this.def.n];
  }
  raw(field: string): Field {
    const v = this.def.f?.[field];
    if (v === undefined) throw new Error(`${this.def.cls} has no ${field}`);
    return v;
  }
  num(field: string): number {
    return this.raw(field) as number;
  }
  to(field: string): UiNode {
    return this.asNode(this.raw(field), field);
  }
  list(field: string): UiNode[] {
    return (this.raw(field) as Field[]).map((v) => this.asNode(v, field));
  }
  private asNode(v: Field, field: string): UiNode {
    if (!v || typeof v !== "object" || !("n" in v)) throw new Error(`${this.def.cls}.${field} isn't on the screen`);
    return this.screen.nodes[v.n as number];
  }
  pictures(field: string): Picture[] {
    return (this.raw(field) as { sp: string }[]).map((v) => this.screen.picture(v.sp));
  }
  picture(field: string): Picture {
    return this.screen.picture((this.raw(field) as { sp: string }).sp);
  }
  sheet(field: string): string {
    return (this.raw(field) as { digits: string }).digits;
  }
}
