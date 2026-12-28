/** Many textured rectangles in one draw, given one by one each frame: the hearts and their particles. */
import * as THREE from "three";

type V3 = readonly [number, number, number];
type V4 = readonly number[];

/** The two built-in particle shaders the live's sprites and particles use, as they come out in gamma space. */
export const LOOK = {
  /** Mobile/Particles/Additive: Blend SrcAlpha One */
  additive: { color: "c * vColor", src: THREE.SrcAlphaFactor, dst: THREE.OneFactor },
  /** Legacy Shaders/Particles/Alpha Blended Premultiply: Blend One OneMinusSrcAlpha, times the colour's alpha once more */
  premultiply: { color: "c * vColor * vColor.a", src: THREE.OneFactor, dst: THREE.OneMinusSrcAlphaFactor },
} as const;

const FIELDS = [["iO", 3], ["iU", 3], ["iV", 3], ["iColor", 4], ["iRect", 4]] as const;

export class Quads {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.RawShaderMaterial>;
  private capacity = 0;
  private n = 0;
  private data: Record<string, Float32Array> = {};

  constructor(map: THREE.Texture, look: (typeof LOOK)[keyof typeof LOOK], order: number) {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity);
    const material = new THREE.RawShaderMaterial({
      uniforms: { map: { value: map } },
      vertexShader: `
        attribute vec2 uv; attribute vec3 iO, iU, iV; attribute vec4 iColor, iRect;
        uniform mat4 modelViewMatrix, projectionMatrix; varying vec2 vUv; varying vec4 vColor;
        void main() {
          vUv = iRect.xy + uv * iRect.zw; vColor = iColor;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(iO + uv.x * iU + uv.y * iV, 1.0);
        }`,
      fragmentShader: `
        precision mediump float;
        uniform sampler2D map; varying vec2 vUv; varying vec4 vColor;
        void main() { vec4 c = texture2D(map, vUv); gl_FragColor = ${look.color}; }`,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.CustomBlending,
      blendSrc: look.src,
      blendDst: look.dst,
    });
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
    this.grow(64);
  }

  private grow(capacity: number): void {
    const { geometry } = this.mesh;
    geometry.dispose(); // three.js can't grow a buffer it has uploaded
    for (const [name, size] of FIELDS) {
      const a = new Float32Array(capacity * size);
      if (this.data[name]) a.set(this.data[name]);
      this.data[name] = a;
      geometry.setAttribute(name, new THREE.InstancedBufferAttribute(a, size).setUsage(THREE.DynamicDrawUsage));
    }
    this.capacity = capacity;
  }

  begin(): void {
    this.n = 0;
  }
  /** A rectangle facing the camera, `w` × `h` about `at` (Unity's x, y, z), turned clockwise by `turn` as particles are. */
  add(at: V3, w: number, h: number, turn: number, color: V4, rect: V4 = [0, 0, 1, 1]): void {
    if (this.n === this.capacity) this.grow(this.capacity * 2);
    const c = Math.cos(turn);
    const s = Math.sin(turn);
    const u = [c * w, -s * w, 0];
    const v = [s * h, c * h, 0];
    const o = [at[0] - (u[0] + v[0]) / 2, at[1] - (u[1] + v[1]) / 2, -at[2]]; // -z: camera.ts
    const { iO, iU, iV, iColor, iRect } = this.data;
    iO.set(o, this.n * 3);
    iU.set(u, this.n * 3);
    iV.set(v, this.n * 3);
    iColor.set(color, this.n * 4);
    iRect.set(rect, this.n * 4);
    this.n++;
  }
  end(): void {
    const { geometry } = this.mesh;
    geometry.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    for (const [name, size] of FIELDS) {
      const a = geometry.getAttribute(name) as THREE.InstancedBufferAttribute;
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.n * size);
      a.needsUpdate = true;
    }
  }
}
