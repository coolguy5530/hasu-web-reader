/**
 * One of the game's screens, live: its tree laid out by RectTransform's rules and drawn in uGUI's order (canvases by sorting layer and
 * order, then the tree's), numbers, words and particles among the pictures. The view code changes nodes; `draw` does the rest.
 */
import * as THREE from "three";
import { frameRect, mm, mmc, SystemSim, STEP, type SystemJson } from "../../../live/particles";
import { assetUrl } from "../../../remoteAssets";
import { Batch, type Clip, type Point } from "./batch";
import type { Field, LayoutDef, NodeDef, RGBA, ScreenJson, ScriptDef, TextDef, UiSystem } from "./data";
import { filled, simple, sliced, type Picture } from "./pictures";
import { drawWords, layoutDigits, spriteChars, WEB_FONTS, type Glyph, type Words } from "./text";

/** SortingLayers, back to front (TagManager) */
const LAYERS = new Map([[0, 0], [113535743, 1], [67446675, 2], [224605143, 3], [505732573, 4]]);
const LAYER_IDS = [...LAYERS.keys()];
type Mat = [number, number, number, number, number, number];
const mul = (p: Mat, m: Mat): Mat => [
  p[0] * m[0] + p[2] * m[1], p[1] * m[0] + p[3] * m[1], p[0] * m[2] + p[2] * m[3], p[1] * m[2] + p[3] * m[3],
  p[0] * m[4] + p[2] * m[5] + p[4], p[1] * m[4] + p[3] * m[5] + p[5],
];
function invert(m: Mat): Mat {
  const d = m[0] * m[3] - m[1] * m[2] || 1e-12;
  return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d];
}

export class ImageState {
  sprite: Picture | null = null;
  color: RGBA;
  fill: number;
  on: boolean;
  /** filled round from the top, anticlockwise, whatever the scene has (CardView.SetCardMaskFillAmount) */
  radial = false;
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
  /** DOTweenTMPAnimator: how each digit is moved, scaled about its middle and faded */
  each: ((i: number) => { dy: number; scale: number; alpha: number }) | null = null;
  constructor(readonly def: TextDef, public digits: string | null) {
    this.text = def.s;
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
  constructor(readonly node: UiNode, readonly sys: UiSystem) {}

  play(): void {
    if (this.playing && this.sim && (this.sys.looping || this.sim.time < this.sys.duration)) return;
    this.start();
  }
  start(): void {
    const k = this.node.lossy() * this.node.screen.unit;
    const world = this.sys.sim === 1;
    const sys: SystemJson = {
      ...(this.sys as unknown as SystemJson), path: this.node.path, windows: [], pos: [0, 0, 0], rot: [0, 0, 0, 1], scale: [k, k, k],
      emission: { ...this.sys.emission },
    };
    this.sim = new SystemSim(sys, (Math.random() * 2 ** 31) | 0, world);
    if (sys.prewarm && sys.looping) {
      const { life, duration } = sys;
      const longest = typeof life === "number" ? life : life.s === 0 ? life.k : life.s === 3 ? Math.max(life.k, life.kmin) : duration;
      for (let i = Math.round(((Math.ceil(longest / duration) - 1) * duration) / STEP); i > 0; i--) this.sim.step(STEP);
    }
    this.playing = true;
    this.left = 0;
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
    if (this.sys.sim === 1) {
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
    const { r, t = [0, 0, 0], s = [1, 1, 1], q } = def;
    this.x = r ? r[4] : t[0];
    this.y = r ? r[5] : t[1];
    this.z = t[2];
    this.w = r ? r[6] : 0;
    this.h = r ? r[7] : 0;
    this.scale = [...s];
    if (q) this.turn = eulers(q);
    this.alpha = def.cg ?? 1;
    this.sort = def.cv && def.cv[0] !== null ? [def.cv[0], def.cv[1]!] : def.sg ?? null;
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
    const scale = Math.max(0.5, Math.min(4, this.screen.pixels * this.lossy()));
    const key = `${txt.text}|${this.width}|${this.height}|${scale.toFixed(2)}`;
    if (this.words?.key !== key) {
      this.words?.words?.map.dispose();
      this.words = { key, words: drawWords(txt.def, txt.text, this.width, this.height, this.pivot, scale) };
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

type Item = { node: UiNode; what: 0 | 1 };

export class Screen {
  readonly nodes: UiNode[];
  readonly batch = new Batch(0);
  readonly object = new THREE.Group();
  /** a canvas unit in the world the particles' gravity and speeds are set in (the UI camera's 19.2 high over the canvas's height) */
  unit = 0.01;
  /** screen pixels a canvas unit, for sharp words */
  pixels = 1;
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
    for (const n of this.nodes) {
      const { def } = n;
      if (def.p >= 0) {
        n.parent = this.nodes[def.p];
        n.parent.children.push(n);
      }
      if (def.img) {
        n.img = new ImageState(def.img);
        n.img.sprite = def.img.sp ? this.picture(def.img.sp) : null;
      }
      if (def.sr) {
        n.spr = new ImageState({ c: def.sr.c, sp: def.sr.sp, off: def.sr.off });
        n.spr.sprite = def.sr.sp ? this.picture(def.sr.sp) : null;
      }
      if (def.txt) n.txt = new TextState(def.txt, def.txt.digits);
      if (def.ps && def.ps.i !== undefined) n.ps = new Particles(n, json.systems[def.ps.i]);
    }
    for (const s of json.scripts) {
      const list = this.byClass.get(s.cls);
      if (list) list.push(s);
      else this.byClass.set(s.cls, [s]);
    }
    this.object.add(this.batch.mesh);
  }

  static async load(name: string): Promise<Screen> {
    const base = "/assets/idol-stage/ui";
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
      ...WEB_FONTS.map((f) => document.fonts.load(f, "あ0").catch(() => [])),
    ]);
    return new Screen(json, pages, new Map(tex));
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
      if (on && !n.shown && ps.sys.awake) ps.start();
      else if (!on && ps.sim) ps.clear();
      n.shown = on;
      if (on) ps.update(dt);
    }
  }

  /** Lay `root` out in a canvas `width` × `height` with its middle at the origin, and draw it. */
  draw(roots: { node: UiNode; m: Mat; width: number; height: number }[]): void {
    const buckets = new Map<number, Item[]>();
    const put = (key: number, item: Item) => {
      const b = buckets.get(key);
      if (b) b.push(item);
      else buckets.set(key, [item]);
    };
    const key = (layer: number, order: number) => (LAYERS.get(layer) ?? 0) * 1e6 + order * 4;
    const walk = (n: UiNode, pm: Mat, pw: number, ph: number, pp: [number, number], alpha: number, sort: number, clip: Clip | null, group: number | null) => {
      if (!n.active) return;
      const { r } = n.def;
      const [px, py] = n.pivot;
      let x = n.x;
      let y = n.y;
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
      n.opacity = alpha * n.alpha;
      if (n.sort) {
        sort = key(n.sort[0], n.sort[1]);
        if (n.def.sg) group = sort;
      }
      n.clipped = clip;
      if (n.def.lay) this.arrange(n, n.def.lay);
      if (n.img || n.txt || this.paint.has(n)) put(n.def.txt?.sort && !n.def.r ? key(n.def.txt.sort[0], n.def.txt.sort[1]) : sort, { node: n, what: 0 });
      if (n.spr) put(group ?? key(n.def.sr!.l, n.def.sr!.o), { node: n, what: 0 });
      if (n.ps?.sim) {
        const [l, o, fudge] = n.def.ps!.o;
        put((group ?? key(l, o)) + (fudge < 0 ? 1 : fudge > 0 ? -1 : 0), { node: n, what: 1 });
      }
      if (n.def.mask || n.def.clip) {
        const w = n.width;
        const h = n.height;
        const at = mul([1, 0, 0, 1, (px - 0.5) * w, (py - 0.5) * h], invert(n.m));
        const k = n.def.round ? Math.min(Math.max(...n.def.round), w / 2, h / 2) : 0;
        clip = { at, half: [Math.abs(w) / 2, Math.abs(h) / 2], radius: k };
      }
      for (const c of n.children) walk(c, n.m, n.width, n.height, [px, py], n.opacity, sort, clip, group);
    };
    for (const r of roots) walk(r.node, r.m, r.width, r.height, [0.5, 0.5], 1, 0, null, null);

    const { batch } = this;
    batch.begin();
    for (const k of [...buckets.keys()].sort((a, b) => a - b)) {
      for (const { node, what } of buckets.get(k)!) {
        batch.clip = node.clipped;
        if (what === 1) this.drawParticles(node);
        else this.drawNode(node);
      }
    }
    batch.clip = null;
    batch.end();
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
    this.paint.get(n)?.(batch, n);
    if (spr?.on && spr.sprite) {
      const p = spr.sprite;
      const w = p.full[0] / p.ppu;
      const h = p.full[1] / p.ppu;
      batch.shape(simple(p, [-p.pv[0] * w, -p.pv[1] * h, w, h]), n.m, [spr.color[0], spr.color[1], spr.color[2], spr.color[3] * n.opacity], p.map);
    }
    if (txt?.on && txt.text) {
      const glyphs = n.digitsAt();
      if (glyphs) {
        const c = txt.def.tint ? txt.color : [1, 1, 1, txt.color[3]];
        glyphs.forEach((g, i) => {
          const p = this.picture(g.sp);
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
    const map = sys.material.tex ? this.textures.get(sys.material.tex)! : this.white;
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
    const { mode, align } = sys.renderer;
    for (const p of sim.particles) {
      const a = p.age / p.life;
      if (over) mmc(over, a, p.r[5], tint);
      const c = [0, 1, 2, 3].map((k) => tint[k] * p.color0[k] * (color?.[k] ?? 1) * (k === 3 ? n.opacity : 1));
      const size = sim.size(p, a);
      const at: [number, number] = world
        ? [p.pos[0] * own, p.pos[1] * own]
        : [((n.m[0] * p.pos[0] + n.m[2] * p.pos[1]) / l) * grow + n.m[4], ((n.m[1] * p.pos[0] + n.m[3] * p.pos[1]) / l) * grow + n.m[5]];
      const w = size[0] * grow;
      const h = size[1] * grow;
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

  /** HorizontalLayoutGroup and VerticalLayoutGroup, with ContentSizeFitter (UnityEngine.UI, as the screens use them) */
  private arrange(n: UiNode, lay: LayoutDef): void {
    if (lay.k === "G") {
      // GridLayoutGroup, filled row by row from the top left, as many a row as fit
      const kids = n.children.filter((c) => c.active && c.def.r);
      const [cw, ch] = lay.CellSize!;
      const [gx, gy] = lay.Spacing as number[];
      const { m_Left, m_Right, m_Top } = lay.Padding;
      const columns = lay.Constraint === 1 ? lay.ConstraintCount! : Math.max(1, Math.floor((n.width - m_Left - m_Right + gx + 0.001) / (cw + gx)));
      kids.forEach((c, i) => {
        const r = c.def.r!;
        const [px, py] = c.pivot;
        c.w = cw - (r[2] - r[0]) * n.width;
        c.h = ch - (r[3] - r[1]) * n.height;
        c.x = m_Left + (i % columns) * (cw + gx) + cw * px - (r[0] + (r[2] - r[0]) * px) * n.width;
        c.y = -(m_Top + Math.floor(i / columns) * (ch + gy) + ch * (1 - py)) + (1 - (r[1] + (r[3] - r[1]) * py)) * n.height;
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
      if (!control) return row ? c.w : c.h;
      const le = c.def.le;
      const min = le ? le[row ? 0 : 1] : -1;
      let want = le ? le[row ? 2 : 3] : -1;
      if (want < 0) {
        const p = c.img?.sprite;
        want = c.txt ? c.preferred()[row ? 0 : 1] : p ? p.full[row ? 0 : 1] / (p.ppu / 100) : 0;
      }
      return Math.max(min, want);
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
        const free = n.height - pad.m_Top - pad.m_Bottom - c.h;
        c.y = -(pad.m_Top + free * down + c.h * (1 - py)) + (1 - (r[1] + (r[3] - r[1]) * py)) * n.height;
      } else {
        if (control) c.h = s - (r[3] - r[1]) * n.height;
        c.y = -(at + s * (1 - py)) + (1 - (r[1] + (r[3] - r[1]) * py)) * n.height;
        const free = n.width - pad.m_Left - pad.m_Right - c.w;
        c.x = pad.m_Left + free * across + c.w * px - (r[0] + (r[2] - r[0]) * px) * n.width;
      }
      at += s + gap;
    });
  }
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
