/**
 * Everything flat on a screen in one buffer, in the order it's drawn: pictures, digits, words and particles. A draw call per
 * run of one texture.
 *
 * Colours are written premultiplied with one blend (One, OneMinusSrcAlpha): Unity's alpha blend is (rgb·a, a), its additive one
 * (rgb·a, 0), so both can follow each other without a state change. The project is in gamma space: nothing is converted.
 */
import * as THREE from "three";
import type { RGBA } from "./data";

export type Point = [x: number, y: number, u: number, v: number];
/** What a run of triangles has to do with the sprite masks: nothing, be one, wipe one, or show only inside or outside of them */
export const MASK = { none: 0, set: 1, wipe: 2, inside: 3, outside: 4 } as const;
export type MaskUse = (typeof MASK)[keyof typeof MASK];
/** How a triangle mixes with what's under it: alpha, additive, colours premultiplied already (Spine's), multiplied (its own blend state),
 * plain added, solid; and 開花宣言's two gauges, whose shaders are the game's own (`flower`) */
export const MIX = { alpha: 0, add: 1, premultiplied: 2, multiply: 3, plain: 4, solid: 5, wave: 6, bar: 7 } as const;
/** A rounded rectangle everything inside a mask is cut to, in its own space: `at` maps the screen into it. */
export interface Clip { at: number[]; half: [number, number]; radius: number }

const STRIDE = 14;
const VERTEX = `
in vec2 position; in vec2 uv; in vec4 color; in float add; in vec4 clip; in float radius;
uniform mat4 to;
out vec2 vUv; out vec4 vColor; out float vAdd; out vec2 vIn, vHalf; out float vRadius;
void main() {
  vUv = uv; vColor = color; vAdd = add;
  vIn = clip.xy; vHalf = abs(clip.zw); vRadius = radius;
  gl_Position = to * vec4(position, -1.0, 1.0);
}`;
const FRAGMENT = `
precision highp float;
uniform sampler2D map; uniform float cutoff;
in vec2 vUv; in vec4 vColor; in float vAdd; in vec2 vIn, vHalf; in float vRadius;
out vec4 pixel;
float smooth1(float x) { x = clamp(x, 0.0, 1.0); return x * x * (3.0 - 2.0 * x); }
/** the picture alone, wherever it is on its page */
vec4 own(vec2 p) { return texture(map, vIn + clamp(p, 0.002, 0.998) * vHalf); }
/** Shader Graphs/GenesisVerticalGauge and GenesisGaugeBarEffect, from the client's GLSL with their materials' values.
 * vColor: the time, how full, nothing, the canvas's opacity */
vec4 flower() {
  float t = vColor.r;
  if (vAdd < 6.5) {
    // filled to a surface that waves; what's in it moves a little with it
    float wave = 0.01 * sin(vUv.x * 2.0 * 6.28318501 + t * 3.0);
    float deep = smooth1(vUv.y * 10.0) * 0.6;
    vec4 c = own(vUv);
    c.rgb = mix(c.rgb, own(vUv + vec2(0.0, wave * deep)).rgb, deep);
    c.a *= 1.0 - smooth1((vUv.y - wave - vColor.g + 0.01) / 0.02);
    return vec4(c.rgb * c.a, c.a) * vColor.a;
  }
  // only when it's full: a light that jumps along the bar 8.1 times a second, and flares now and then
  float x = fract(vUv.x);
  float ends = smooth1(x * 10.0) * smooth1((1.0 - x) * 10.0);
  float beat = clamp(fract(t * 0.8) / 0.1, 0.0, 1.0);
  float flare = fract(sin(floor(t * 0.8) * (12.9898005 + 78.2330017)) * 43758.5469) >= 0.4 ? 1.0 : 0.0;
  flare *= smooth1(beat * 5.0) * smooth1((1.0 - beat) * 5.0) * 2.0;
  vec4 c = own(vec2(fract(floor(t * 8.1) * 0.600000024 + vUv.x), vUv.y));
  return vec4(c.rgb * ends * (1.0 + flare) * min(c.a * step(1.0, vColor.g), 0.8), 0.0) * vColor.a;
}
void main() {
  if (vAdd > 5.5) { pixel = flower(); return; }
  vec4 c = texture(map, vUv) * vColor;
  if (c.a < cutoff) discard;
  float k = 1.0;
  if (vHalf.x > 0.0) {
    vec2 q = abs(vIn) - vHalf + vRadius;
    float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - vRadius;
    k = clamp(0.5 - d / max(fwidth(d), 1e-5), 0.0, 1.0);
  }
  pixel = vAdd < 1.5 ? vec4(c.rgb * c.a, c.a * (1.0 - vAdd)) * k
    : vAdd < 2.5 ? c * k
    : vAdd < 3.5 ? vec4(mix(vec3(1.0), c.rgb, c.a * k), 1.0)
    : vec4(c.rgb, vAdd < 4.5 ? 0.0 : 1.0) * k;
}`;

export class Batch {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.RawShaderMaterial[]>;
  private data = new Float32Array(0);
  private index = new Uint32Array(0);
  private buffer!: THREE.InterleavedBuffer;
  private nv = 0;
  private ni = 0;
  private runs: { map: THREE.Texture; mask: MaskUse; cutoff: number; multiply: boolean; from: number; count: number }[] = [];
  private readonly materials = new Map<THREE.Texture, Map<string, number>>();
  clip: Clip | null = null;
  mask: MaskUse = MASK.none;
  /** from the canvas to the picture */
  readonly to = { value: new THREE.Matrix4() };
  /** a mask's alpha cutoff */
  cutoff = 0;

  constructor(order: number) {
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), []);
    this.mesh.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
    this.grow(4096, 8192);
  }

  private grow(vertices: number, indices: number): void {
    const { geometry } = this.mesh;
    geometry.dispose();
    const data = new Float32Array(vertices * STRIDE);
    data.set(this.data);
    this.data = data;
    const index = new Uint32Array(indices);
    index.set(this.index);
    this.index = index;
    this.buffer = new THREE.InterleavedBuffer(data, STRIDE).setUsage(THREE.DynamicDrawUsage);
    let at = 0;
    for (const [name, size] of [["position", 2], ["uv", 2], ["color", 4], ["add", 1], ["clip", 4], ["radius", 1]] as const) {
      geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(this.buffer, size, at));
      at += size;
    }
    geometry.setIndex(new THREE.BufferAttribute(index, 1).setUsage(THREE.DynamicDrawUsage));
  }

  begin(): void {
    this.nv = this.ni = 0;
    this.runs = [];
    this.clip = null;
    this.mask = MASK.none;
    this.cutoff = 0;
  }

  /** A convex shape, its points in order. `m`: the 2 × 3 matrix [a, b, c, d, x, y] from its space to the screen's. */
  shape(points: Point[], m: ArrayLike<number>, color: RGBA | number[], map: THREE.Texture, add = 0): void {
    const n = points.length;
    if (n < 3 || color[3] <= 0) return;
    if ((this.nv + n) * STRIDE > this.data.length || this.ni + (n - 2) * 3 > this.index.length) {
      this.grow((this.data.length / STRIDE) * 2 + n, this.index.length * 2 + n * 3);
    }
    const { index } = this;
    const first = this.nv;
    for (const p of points) this.point(p[0], p[1], p[2], p[3], m, color, add);
    const start = this.ni;
    for (let i = 2; i < n; i++) {
      index[this.ni++] = first;
      index[this.ni++] = first + i - 1;
      index[this.ni++] = first + i;
    }
    this.run(map, start, add === MIX.multiply);
  }
  /** 開花宣言's gauges: a whole picture over `rect`, at `time` seconds and this full */
  flower(kind: typeof MIX.wave | typeof MIX.bar, page: [u: number, v: number, w: number, h: number], [x, y, w, h]: [number, number, number, number], m: ArrayLike<number>, time: number, full: number, opacity: number, map: THREE.Texture): void {
    const old = this.clip;
    const first = this.nv;
    this.clip = null;
    this.shape([[x, y, 0, 0], [x + w, y, 1, 0], [x + w, y + h, 1, 1], [x, y + h, 0, 1]], m, [time, full, 0, opacity], map, kind);
    this.clip = old;
    // (where a mask's box goes, the picture's place on its page)
    for (let i = first; i < this.nv; i++) this.data.set(page, i * STRIDE + 9);
  }
  /** Triangles by index: `xy` and `uv` in pairs, `colors` four bytes a point. */
  triangles(xy: ArrayLike<number>, uv: ArrayLike<number>, colors: ArrayLike<number>, index: ArrayLike<number>, from: number, count: number, m: ArrayLike<number>, map: THREE.Texture, add = 0): void {
    let lo = Infinity;
    let hi = -1;
    for (let i = from; i < from + count; i++) {
      lo = Math.min(lo, index[i]);
      hi = Math.max(hi, index[i]);
    }
    if (hi < 0) return;
    const n = hi - lo + 1;
    if ((this.nv + n) * STRIDE > this.data.length || this.ni + count > this.index.length) this.grow((this.data.length / STRIDE) * 2 + n, this.index.length * 2 + count);
    const first = this.nv;
    const c = [0, 0, 0, 0];
    for (let k = lo; k <= hi; k++) {
      for (let j = 0; j < 4; j++) c[j] = colors[k * 4 + j] / 255;
      this.point(xy[k * 2], xy[k * 2 + 1], uv[k * 2], uv[k * 2 + 1], m, c, add);
    }
    const start = this.ni;
    for (let i = from; i < from + count; i++) this.index[this.ni++] = first + index[i] - lo;
    this.run(map, start, add === MIX.multiply);
  }

  private point(px: number, py: number, u: number, v: number, m: ArrayLike<number>, color: ArrayLike<number>, add: number): void {
    const { data, clip } = this;
    const x = m[0] * px + m[2] * py + m[4];
    const y = m[1] * px + m[3] * py + m[5];
    const o = this.nv++ * STRIDE;
    data[o] = x;
    data[o + 1] = y;
    data[o + 2] = u;
    data[o + 3] = v;
    data[o + 4] = color[0];
    data[o + 5] = color[1];
    data[o + 6] = color[2];
    data[o + 7] = color[3];
    data[o + 8] = add;
    if (clip) {
      const c = clip.at;
      data[o + 9] = c[0] * x + c[2] * y + c[4];
      data[o + 10] = c[1] * x + c[3] * y + c[5];
      data[o + 11] = clip.half[0];
      data[o + 12] = clip.half[1];
      data[o + 13] = clip.radius;
    } else data[o + 11] = data[o + 12] = 0;
  }
  private run(map: THREE.Texture, start: number, multiply: boolean): void {
    const { mask, cutoff } = this;
    const last = this.runs[this.runs.length - 1];
    if (last && last.map === map && last.mask === mask && last.cutoff === cutoff && last.multiply === multiply) last.count += this.ni - start;
    else this.runs.push({ map, mask, cutoff, multiply, from: start, count: this.ni - start });
  }
  /** Forget a picture that's gone. */
  forget(map: THREE.Texture): void {
    for (const k of this.materials.get(map)?.values() ?? []) this.mesh.material[k].dispose();
    this.materials.delete(map);
  }

  end(): void {
    const { geometry, material } = this.mesh;
    geometry.clearGroups();
    for (const r of this.runs) {
      let uses = this.materials.get(r.map);
      if (!uses) this.materials.set(r.map, (uses = new Map()));
      const key = `${r.mask}:${r.cutoff}:${r.multiply}`;
      let k = uses.get(key);
      if (k === undefined) {
        uses.set(key, (k = material.length));
        const drawn = r.mask === MASK.none || r.mask >= MASK.inside;
        material.push(new THREE.RawShaderMaterial({
          glslVersion: THREE.GLSL3, uniforms: { to: this.to, map: { value: r.map }, cutoff: { value: r.cutoff } },
          colorWrite: drawn, stencilWrite: r.mask !== MASK.none, stencilRef: r.mask === MASK.wipe ? 0 : 1,
          stencilFunc: r.mask === MASK.inside ? THREE.EqualStencilFunc : r.mask === MASK.outside ? THREE.NotEqualStencilFunc : THREE.AlwaysStencilFunc,
          stencilZPass: drawn ? THREE.KeepStencilOp : THREE.ReplaceStencilOp,
          vertexShader: VERTEX, fragmentShader: FRAGMENT, transparent: true, depthTest: false, depthWrite: false,
          side: THREE.DoubleSide, blending: THREE.CustomBlending, 
          blendSrc: r.multiply ? THREE.ZeroFactor : THREE.OneFactor, blendDst: r.multiply ? THREE.SrcColorFactor : THREE.OneMinusSrcAlphaFactor,
          blendSrcAlpha: r.multiply ? THREE.ZeroFactor : THREE.OneFactor, blendDstAlpha: r.multiply ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor,
        }));
      }
      geometry.addGroup(r.from, r.count, k);
    }
    this.buffer.clearUpdateRanges();
    this.buffer.addUpdateRange(0, this.nv * STRIDE);
    this.buffer.needsUpdate = true;
    const index = geometry.index!;
    index.clearUpdateRanges();
    index.addUpdateRange(0, this.ni);
    index.needsUpdate = true;
    this.mesh.visible = this.ni > 0;
  }
  get draws(): number {
    return this.runs.length;
  }
}
