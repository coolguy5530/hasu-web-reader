/**
 * The stage's background: a picture and the particle systems over it, on the live's StageCanvas (QuestLive.unity; the
 * prefab is quest_bg_<BackGroundId>, scripts/export_stage_background.py).
 *
 * The canvas is Screen Space - Camera, 100 in front of the live camera, scaled to a reference of 864 x 864 with the
 * whole of it always in view (CanvasScaler, Expand). Hierarchy-scaled particles take the canvas's scale too.
 */
import * as THREE from "three";
import { cachedTexture, SystemDraw, type EffectsTimelineJson } from "../../live/timelineEffects";
import { hash, STEP, SystemSim, type CameraBasis, type SystemJson } from "../../live/particles";
import { assetUrl } from "../../remoteAssets";
import type { Material } from "./ui/data";
import { WRAPS } from "./ui/screen";

const PLANE = 100;
const REFERENCE = 864;

interface BackgroundJson {
  image: { tex: string; pos: [number, number]; size: [number, number]; uv: [number, number, number, number]; color: [number, number, number, number] };
  /** `steps`: a system's simulationSpeed, 2 where it isn't 1: that many steps of the clock a step */
  systems: (SystemJson & { steps?: number })[];
  meshes: EffectsTimelineJson["meshes"];
}

/**
 * The picture's own material, URP's Unlit as an opaque surface: the texture as stored × the graphic's colour, no blending,
 * and depth written, so particles that drift behind its plane are hidden.
 */
function picture(map: THREE.Texture, color: number[]): THREE.RawShaderMaterial {
  return new THREE.RawShaderMaterial({
    uniforms: { map: { value: map }, color: { value: new THREE.Vector4(...color) } },
    vertexShader: `
      attribute vec3 position; attribute vec2 uv;
      uniform mat4 modelViewMatrix, projectionMatrix; varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      precision mediump float;
      uniform sampler2D map; uniform vec4 color; varying vec2 vUv;
      void main() { gl_FragColor = texture2D(map, vUv) * color; }`,
  });
}

/**
 * The rest of Unity's prewarm. SystemSim runs one cycle; Unity goes on for as many as the longest-lived particle needs, so
 * the system starts full (measured 2026-12-24: 280 orbs that live 4 s, at 70 a 1 s cycle).
 */
function prewarm(sim: SystemSim): void {
  const { life, duration, prewarm, looping } = sim.sys;
  if (!prewarm || !looping) return;
  if (typeof life !== "number" && life.s !== 0 && life.s !== 3) throw new Error(`${sim.sys.path}: prewarm with a lifetime curve isn't handled`);
  const longest = typeof life === "number" ? life : life.s === 3 ? Math.max(life.k, life.kmin) : life.k;
  const steps = Math.round(((Math.ceil(longest / duration) - 1) * duration) / STEP);
  for (let i = 0; i < steps; i++) sim.step(STEP);
}

export class Background {
  readonly object = new THREE.Group();
  private readonly canvas = new THREE.Group();
  private readonly textures = new Map<string, THREE.Texture>();
  private playing: { sim: SystemSim; draw: SystemDraw; steps: number }[] = [];
  /**
   * The particle draws write Unity's (x, y, z) as (-x, y, z), the live viewer's way round, straight into the view (their
   * shaders skip the mesh's own matrix). Ours is (x, y, -z), so the systems and their camera are handed over turned half
   * way round the y axis.
   */
  private camera: CameraBasis = { pos: [0, 0, 0], right: [-1, 0, 0], up: [0, 1, 0], fwd: [0, 0, -1] };
  private placedAt = "";
  private left = 0;

  private constructor(private readonly data: BackgroundJson, private readonly tex: (name: string) => THREE.Texture) {
    const { image } = data;
    const plane = new THREE.PlaneGeometry(image.size[0], image.size[1]);
    const uv = plane.getAttribute("uv");
    for (let i = 0; i < uv.count; i++) uv.setXY(i, image.uv[0] + uv.getX(i) * image.uv[2], image.uv[1] + uv.getY(i) * image.uv[3]);
    const mesh = new THREE.Mesh(plane, picture(tex(image.tex), image.color));
    mesh.position.set(image.pos[0], image.pos[1], 0);
    this.canvas.add(mesh);
    this.object.add(this.canvas);
  }

  static async load(id: number): Promise<Background> {
    const base = `/assets/live/idol-stage/bg/${id}`;
    const r = await fetch(assetUrl(`${base}.json`));
    if (!r.ok) throw new Error(`no background ${id}: ${r.status}`);
    const cache = new Map<string, THREE.Texture>();
    const loader = new THREE.TextureLoader();
    const waiting: Promise<void>[] = [];
    const tex = (name: string) => {
      const have = cache.get(name);
      if (have) return have;
      let done!: () => void;
      waiting.push(new Promise((ok) => { done = ok; }));
      return cachedTexture(cache, loader, assetUrl(`${base}/${name}.webp`), name, done);
    };
    const bg = new Background((await r.json()) as BackgroundJson, tex);
    cache.forEach((t, k) => bg.textures.set(k, t));
    await Promise.all(waiting);
    for (const { material: m } of bg.data.systems as { material: Material }[]) {
      const t = m.wrap && bg.textures.get(m.tex);
      if (t) {
        [t.wrapS, t.wrapT] = [WRAPS[m.wrap![0]], WRAPS[m.wrap![1]]];
        t.needsUpdate = true;
      }
    }
    return bg;
  }

  /** Put the canvas in front of the camera. A change of shape starts the particles again. */
  fit(camera: THREE.PerspectiveCamera): void {
    const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const height = 2 * PLANE * tan;
    const width = height * camera.aspect;
    const scale = Math.max(width, height) === width ? height / REFERENCE : width / REFERENCE;
    const z = -camera.position.z; // Unity's
    this.canvas.position.set(0, 0, camera.position.z - PLANE);
    this.canvas.scale.setScalar(scale);
    this.camera = { ...this.camera, pos: [0, 0, -z], tanHalfFov: tan, aspect: camera.aspect };
    const at = `${scale} ${z}`;
    if (at === this.placedAt) return;
    this.placedAt = at;
    this.stop();
    this.playing = this.data.systems.map((s, i) => {
      if (s.sim !== 0) throw new Error(`${s.path}: only Local simulation space is handled`);
      if (s.velocity?.world || s.force?.world) throw new Error(`${s.path}: world-space velocity or force isn't handled`);
      const [x, y, dz] = s.pos;
      const [qx, qy, qz, qw] = s.rot;
      const placed: SystemJson = {
        ...s,
        pos: [-x * scale, y * scale, -(dz * scale + z + PLANE)],
        rot: [qz, qw, -qx, -qy], // a half turn about y, then its own
        scale: s.scaling === 0 ? [s.scale[0] * scale, s.scale[1] * scale, s.scale[2] * scale] : s.scale,
      };
      const draw = new SystemDraw(placed, this.data.meshes, this.tex, 0);
      draw.mesh.renderOrder = 1 + i;
      this.object.add(draw.mesh);
      const sim = new SystemSim(placed, hash(s.path));
      prewarm(sim);
      return { sim, draw, steps: s.steps ?? 1 };
    });
  }

  advance(dt: number): void {
    this.left += dt;
    while (this.left >= STEP) {
      this.left -= STEP;
      for (const p of this.playing) for (let i = 0; i < p.steps; i++) p.sim.step(STEP);
    }
    for (const p of this.playing) p.draw.fill(p.sim, this.camera);
  }

  private stop(): void {
    for (const p of this.playing) {
      this.object.remove(p.draw.mesh);
      p.draw.dispose();
    }
    this.playing = [];
  }

  dispose(): void {
    this.stop();
    for (const t of this.textures.values()) t.dispose();
  }
}
