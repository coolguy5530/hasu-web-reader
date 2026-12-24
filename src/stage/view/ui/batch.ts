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
/** A rounded rectangle everything inside a mask is cut to, in its own space: `at` maps the screen into it. */
export interface Clip { at: number[]; half: [number, number]; radius: number }

const STRIDE = 14;
const VERTEX = `
in vec2 position; in vec2 uv; in vec4 color; in float add; in vec4 clip; in float radius;
uniform mat4 projectionMatrix;
out vec2 vUv; out vec4 vColor; out float vAdd; out vec2 vIn, vHalf; out float vRadius;
void main() {
  vUv = uv; vColor = color; vAdd = add;
  vIn = clip.xy; vHalf = abs(clip.zw); vRadius = radius;
  gl_Position = projectionMatrix * vec4(position, -1.0, 1.0);
}`;
const FRAGMENT = `
precision highp float;
uniform sampler2D map;
in vec2 vUv; in vec4 vColor; in float vAdd; in vec2 vIn, vHalf; in float vRadius;
out vec4 pixel;
void main() {
  vec4 c = texture(map, vUv) * vColor;
  if (vHalf.x > 0.0) {
    vec2 q = abs(vIn) - vHalf + vRadius;
    float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - vRadius;
    c.a *= clamp(0.5 - d / max(fwidth(d), 1e-5), 0.0, 1.0);
  }
  pixel = vec4(c.rgb * c.a, c.a * (1.0 - vAdd));
}`;

export class Batch {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.RawShaderMaterial[]>;
  private data = new Float32Array(0);
  private index = new Uint32Array(0);
  private buffer!: THREE.InterleavedBuffer;
  private nv = 0;
  private ni = 0;
  private runs: { map: THREE.Texture; from: number; count: number }[] = [];
  private readonly materials = new Map<THREE.Texture, number>();
  clip: Clip | null = null;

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
  }

  /** A convex shape, its points in order. `m`: the 2 × 3 matrix [a, b, c, d, x, y] from its space to the screen's. */
  shape(points: Point[], m: ArrayLike<number>, color: RGBA | number[], map: THREE.Texture, add = 0): void {
    const n = points.length;
    if (n < 3 || color[3] <= 0) return;
    if ((this.nv + n) * STRIDE > this.data.length || this.ni + (n - 2) * 3 > this.index.length) {
      this.grow((this.data.length / STRIDE) * 2 + n, this.index.length * 2 + n * 3);
    }
    const { data, index, clip } = this;
    const first = this.nv;
    for (const [px, py, u, v] of points) {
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
    const start = this.ni;
    for (let i = 2; i < n; i++) {
      index[this.ni++] = first;
      index[this.ni++] = first + i - 1;
      index[this.ni++] = first + i;
    }
    const last = this.runs[this.runs.length - 1];
    if (last && last.map === map) last.count += this.ni - start;
    else this.runs.push({ map, from: start, count: this.ni - start });
  }

  end(): void {
    const { geometry, material } = this.mesh;
    geometry.clearGroups();
    for (const r of this.runs) {
      let k = this.materials.get(r.map);
      if (k === undefined) {
        this.materials.set(r.map, (k = material.length));
        material.push(new THREE.RawShaderMaterial({
          glslVersion: THREE.GLSL3, uniforms: { map: { value: r.map } }, vertexShader: VERTEX, fragmentShader: FRAGMENT, transparent: true, depthTest: false, depthWrite: false,
          side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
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
