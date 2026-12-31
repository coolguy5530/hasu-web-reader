/**
 * The particle effects the live timelines switch on (effects.json, scripts/export_live_effects.py): confetti,
 * ribbons, sparks and floor gobos, simulated by particles.ts and drawn as Unity's URP Particles/Unlit draws them.
 * Each system plays from the start of each window in which its ActivationTracks have it on (its particles vanish
 * when the window ends, like a disabled GameObject's), simulated at a fixed step from the window start so any
 * moment looks the same however it's reached; after a seek it catches up in budgeted slices (hidden until then).
 * The systems draw after the members, as URP's transparent pass comes after the character pass.
 */
import * as THREE from "three";
import type { ProjectorJson } from "./avatarGobos";
import { STEP, SystemSim, frameRect, hash, maxOf, mmc, particleMesh, particleQuad, type CameraBasis, type SimMods, type SystemJson } from "./particles";

export interface EffectsJson {
  format: string;
  timelines: Record<string, string | null>;
  standIns?: Record<string, string>;
}
export interface EffectsTimelineJson {
  systems: SystemJson[];
  meshes: Record<string, { position: number[]; uv: number[]; index: number[] }>;
  /** light patterns projected onto the members (avatarGobos.ts) */
  projectors?: ProjectorJson[];
}

/** Simulation time a frame may spend catching up after a seek (ms). */
const CATCH_UP_MS = 6;
/** URP's transparent pass comes after the characters (members draw at their Unity queues, up to the 3000s). */
const RENDER_ORDER = 5000;

/** Unity BlendMode -> three's factor. */
const BLEND: Record<number, THREE.BlendingSrcFactor> = {
  0: THREE.ZeroFactor, 1: THREE.OneFactor, 2: THREE.DstColorFactor, 3: THREE.SrcColorFactor, 4: THREE.OneMinusDstColorFactor,
  5: THREE.SrcAlphaFactor, 6: THREE.OneMinusSrcColorFactor, 7: THREE.DstAlphaFactor, 8: THREE.OneMinusDstAlphaFactor,
  9: THREE.SrcAlphaSaturateFactor, 10: THREE.OneMinusSrcAlphaFactor,
};

// URP Particles/Unlit, as its forward pass computes it with these materials' keywords: albedo = texture × _BaseColor
// × the particle's colour (colour mode Multiply), clipped below _Cutoff (_ALPHATEST_ON), plus _EmissionMap ×
// _EmissionColor (_EMISSION). Gamma space: the texture is sampled as stored, no output conversion.
const FRAG = /* glsl */ `
uniform sampler2D map;
uniform sampler2D emissionMap;
uniform vec4 uBase;
uniform vec3 uEmission;
uniform float uCutoff;
varying vec2 vUv;
varying vec4 vColor;
void main() {
  vec4 albedo = texture2D(map, vUv) * uBase * vColor;
  if (albedo.a < uCutoff) discard;
  vec3 c = albedo.rgb + texture2D(emissionMap, vUv).rgb * uEmission;
  gl_FragColor = vec4(c, albedo.a);
}`;

// A billboard-type particle: the quad from its uv (0, 0) corner along u and v (particleQuad), Unity space
// mirrored into the page's (x flipped) on the CPU.
const QUAD_VERT = /* glsl */ `
attribute vec3 iO;
attribute vec3 iU;
attribute vec3 iV;
attribute vec4 iColor;
attribute vec4 iRect;
uniform vec4 uST;
varying vec2 vUv;
varying vec4 vColor;
void main() {
  vec3 p = iO + uv.x * iU + uv.y * iV;
  vUv = (iRect.xy + uv * iRect.zw) * uST.xy + uST.zw;
  vColor = iColor;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;

// A mesh particle: the render mesh placed on its centre and axes (particleMesh).
const MESH_VERT = /* glsl */ `
attribute vec3 iO;
attribute vec3 iU;
attribute vec3 iV;
attribute vec3 iW;
attribute vec4 iColor;
attribute vec4 iRect;
uniform vec4 uST;
varying vec2 vUv;
varying vec4 vColor;
void main() {
  vec3 p = iO + position.x * iU + position.y * iV + position.z * iW;
  vUv = (iRect.xy + uv * iRect.zw) * uST.xy + uST.zw;
  vColor = iColor;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;

const WHITE = (() => {
  const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  t.needsUpdate = true;
  return t;
})();

/** One system's instanced draw, sized for its maxParticles. */
export class SystemDraw {
  readonly mesh: THREE.Mesh;
  private geo: THREE.InstancedBufferGeometry;
  private attrs: Record<string, THREE.InstancedBufferAttribute> = {};
  private quad = { o: [0, 0, 0] as [number, number, number], u: [0, 0, 0] as [number, number, number], v: [0, 0, 0] as [number, number, number] };
  private place = { c: [0, 0, 0] as [number, number, number], x: [0, 0, 0] as [number, number, number], y: [0, 0, 0] as [number, number, number], z: [0, 0, 0] as [number, number, number] };
  private rect = [0, 0, 1, 1];
  private color = [1, 1, 1, 1];
  /** The textures it samples: drawn only once they've arrived (an unloaded one samples black). */
  readonly textures: THREE.Texture[] = [];

  constructor(readonly sys: SystemJson, meshes: EffectsTimelineJson["meshes"], tex: (name: string) => THREE.Texture, order: number) {
    const cap = Math.max(1, sys.max);
    const isMesh = sys.renderer.mode === 4 && !!sys.renderer.mesh && !!meshes[sys.renderer.mesh];
    const geo = new THREE.InstancedBufferGeometry();
    if (isMesh) {
      const m = meshes[sys.renderer.mesh!];
      geo.setAttribute("position", new THREE.Float32BufferAttribute(m.position, 3));
      geo.setAttribute("uv", new THREE.Float32BufferAttribute(m.uv, 2));
      geo.setIndex(m.index);
    } else {
      geo.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], 3));
      geo.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
      geo.setIndex([0, 1, 2, 0, 2, 3]);
    }
    for (const [name, n] of [["iO", 3], ["iU", 3], ["iV", 3], ["iW", 3], ["iColor", 4], ["iRect", 4]] as const) {
      if (name === "iW" && !isMesh) continue;
      const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * n), n);
      a.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute(name, a);
      this.attrs[name] = a;
    }
    geo.instanceCount = 0;
    this.geo = geo;
    const mat = sys.material;
    const map = tex(mat.tex);
    // an unassigned _EmissionMap is Unity's "white"
    const emissionMap = mat.emissionTex && mat.emissionTex !== "white" ? tex(mat.emissionTex) : WHITE;
    this.textures.push(map, emissionMap);
    const material = new THREE.ShaderMaterial({
      uniforms: {
        map: { value: map },
        emissionMap: { value: emissionMap },
        uBase: { value: new THREE.Vector4(...mat.base) },
        uEmission: { value: new THREE.Vector3(...(mat.emission ?? [0, 0, 0])) },
        uCutoff: { value: mat.cutoff ?? -1 },
        uST: { value: new THREE.Vector4(...mat.st) },
      },
      vertexShader: isMesh ? MESH_VERT : QUAD_VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide, // billboards face the camera anyway; the mirrored world flips the mesh winding
      blending: THREE.CustomBlending,
      blendSrc: BLEND[mat.src] ?? THREE.SrcAlphaFactor,
      blendDst: (BLEND[mat.dst] ?? THREE.OneMinusSrcAlphaFactor) as THREE.BlendingDstFactor,
      blendEquation: THREE.AddEquation,
    });
    this.mesh = new THREE.Mesh(geo, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = RENDER_ORDER + order;
    this.mesh.visible = false;
  }

  /** Fill the instances from the simulation, for this camera (Unity space, written mirrored). */
  fill(sim: SystemSim, cam: CameraBasis) {
    const { iO, iU, iV, iW, iColor, iRect } = this.attrs;
    const isMesh = !!iW;
    const co = this.sys.colorOverLife;
    let n = 0;
    for (const p of sim.particles) {
      if (n >= iO.count) break;
      const a = p.age / p.life;
      if (isMesh) {
        const m = this.place;
        particleMesh(sim, p, cam, m);
        iO.setXYZ(n, -m.c[0], m.c[1], m.c[2]);
        iU.setXYZ(n, -m.x[0], m.x[1], m.x[2]);
        iV.setXYZ(n, -m.y[0], m.y[1], m.y[2]);
        iW.setXYZ(n, -m.z[0], m.z[1], m.z[2]);
      } else {
        const q = this.quad;
        particleQuad(sim, p, cam, q);
        iO.setXYZ(n, -q.o[0], q.o[1], q.o[2]);
        iU.setXYZ(n, -q.u[0], q.u[1], q.u[2]);
        iV.setXYZ(n, -q.v[0], q.v[1], q.v[2]);
      }
      const c = this.color;
      if (co) {
        mmc(co, a, p.r[5], c);
        iColor.setXYZW(n, c[0] * p.color0[0], c[1] * p.color0[1], c[2] * p.color0[2], c[3] * p.color0[3]);
      } else iColor.setXYZW(n, p.color0[0], p.color0[1], p.color0[2], p.color0[3]);
      frameRect(sim, p, this.rect);
      iRect.setXYZW(n, this.rect[0], this.rect[1], this.rect[2], this.rect[3]);
      n++;
    }
    this.geo.instanceCount = n;
    for (const a of Object.values(this.attrs)) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, n * a.itemSize);
      a.needsUpdate = true;
    }
    this.mesh.visible = n > 0 && this.textures.every((t) => t.image);
  }

  dispose() {
    this.geo.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

interface Segment { start: number; end: number; timeline: string; index: number }

/** A system playing in one window of one segment. */
interface Playing { sim: SystemSim; draw: SystemDraw; steps: number; seen: boolean; caught: boolean }

export class TimelineEffects {
  readonly group = new THREE.Group();
  private segments: Segment[];
  private data = new Map<string, EffectsTimelineJson | null | Promise<void>>();
  private textures = new Map<string, THREE.Texture>();
  private loader = new THREE.TextureLoader();
  private playing = new Map<string, Playing>();
  private basis: CameraBasis = { pos: [0, 0, 0], right: [1, 0, 0], up: [0, 1, 0], fwd: [0, 0, 1] };
  /** Every active system has caught up to the time asked for. */
  ready = true;
  /** The projectors in force at the last update(), with their textures (avatarGobos.ts draws them). */
  projectors: { p: ProjectorJson; map: THREE.Texture }[] = [];

  constructor(
    private json: EffectsJson,
    timelines: { start: number; timeline: string }[],
    private base: string,
    private invalidate: () => void,
  ) {
    const sorted = timelines.map((t, i) => ({ ...t, i })).sort((a, b) => a.start - b.start);
    this.segments = sorted.map((t, k) => ({ start: t.start, end: sorted[k + 1]?.start ?? Infinity, timeline: t.timeline, index: t.i }));
    this.group.name = "timeline effects";
  }

  /** The segment's effects, loading them (and their textures) on first use; null while loading or if it has none. */
  private effectsOf(timeline: string): EffectsTimelineJson | null {
    const have = this.data.get(timeline);
    if (have instanceof Promise) return null;
    if (have !== undefined) return have;
    const path = this.json.timelines[timeline];
    if (!path) {
      this.data.set(timeline, null);
      return null;
    }
    this.data.set(timeline, fetch(`${this.base}/${path}`)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
      .then((d: EffectsTimelineJson | null) => {
        this.data.set(timeline, d);
        // its textures too, so they're there when a window starts (the next segment's load ahead of time)
        for (const sys of d?.systems ?? []) {
          this.texture(sys.material.tex);
          if (sys.material.emissionTex && sys.material.emissionTex !== "white") this.texture(sys.material.emissionTex);
        }
        for (const pj of d?.projectors ?? []) this.texture(pj.tex);
        this.invalidate();
      }));
    return null;
  }

  private texture(name: string): THREE.Texture {
    // (lossless WebP since 2026-12-21, the same pixels as the PNGs before: export_live_effects.py)
    return cachedTexture(this.textures, this.loader, `${this.base}/effects/${encodeURIComponent(name)}.webp`, name, this.invalidate);
  }

  /** Play the effects to video time t (the simulation; draw() builds what the camera sees). */
  update(t: number) {
    for (const p of this.playing.values()) p.seen = false;
    const deadline = performance.now() + CATCH_UP_MS;
    this.ready = true;
    // the segment at t, and the next one's data ahead of time
    const k = this.segments.findIndex((s) => t >= s.start && t < s.end);
    if (k >= 0 && this.segments[k + 1]) this.effectsOf(this.segments[k + 1].timeline);
    const seg = k >= 0 ? this.segments[k] : null;
    const fx = seg ? this.effectsOf(seg.timeline) : null;
    this.projectors = [];
    if (seg && fx) {
      const local = t - seg.start;
      for (const pj of fx.projectors ?? []) {
        if (pj.windows.some(([ws, we]) => local >= ws && local < we)) this.projectors.push({ p: pj, map: this.texture(pj.tex) });
      }
      fx.systems.forEach((sys, si) => {
        sys.windows.forEach(([ws, we], wi) => {
          if (local < ws || local >= we) return;
          const key = `${seg.index}/${si}/${wi}`;
          let p = this.playing.get(key);
          if (!p) {
            const draw = new SystemDraw(sys, fx.meshes, (n) => this.texture(n), si);
            this.group.add(draw.mesh);
            p = { sim: new SystemSim(sys, hash(`${seg.timeline}/${sys.path}/${wi}`)), draw, steps: 0, seen: true, caught: false };
            this.playing.set(key, p);
          }
          p.seen = true;
          const target = Math.floor((local - ws) / STEP + 1e-6);
          if (target < p.steps) {
            p.sim.reset();
            p.steps = 0;
          }
          while (p.steps < target && (target - p.steps < 3 || performance.now() < deadline)) {
            p.sim.step(STEP);
            p.steps++;
          }
          p.caught = p.steps >= target;
          if (!p.caught) this.ready = false;
        });
      });
    }
    for (const [key, p] of this.playing) {
      if (p.seen) continue;
      this.group.remove(p.draw.mesh);
      p.draw.dispose();
      this.playing.delete(key);
    }
  }

  /** Build the particles' quads for this camera, once its world matrix is final for the frame. */
  draw(camera: THREE.Camera) {
    this.basis = cameraBasis(camera);
    for (const p of this.playing.values()) {
      if (p.caught) p.draw.fill(p.sim, this.basis);
      else p.draw.mesh.visible = false; // still catching up after a seek
    }
  }

  hide() {
    for (const p of this.playing.values()) {
      this.group.remove(p.draw.mesh);
      p.draw.dispose();
    }
    this.playing.clear();
    this.projectors = [];
    this.ready = true;
  }

  dispose() {
    this.hide();
    for (const t of this.textures.values()) t.dispose();
    this.textures.clear();
  }
}

/** A particle texture by name, loaded once (gamma-space project: sampled as stored). */
export function cachedTexture(cache: Map<string, THREE.Texture>, loader: THREE.TextureLoader, url: string, name: string, onLoad: () => void): THREE.Texture {
  let t = cache.get(name);
  if (!t) {
    const tex: THREE.Texture = loader.load(url, () => onLoad(), undefined, () => {
      // (no .webp: a live exported before 2026-12-21, whose textures are only PNG; the same name as .png)
      if (!url.endsWith(".webp")) return;
      loader.load(`${url.slice(0, -5)}.png`, (png) => {
        tex.image = png.image;
        tex.needsUpdate = true;
        onLoad();
      });
    });
    tex.colorSpace = THREE.NoColorSpace;
    cache.set(name, (t = tex));
  }
  return t;
}

/** The page's camera axes mirrored back into Unity space (x flipped); three cameras look down -z. */
export function cameraBasis(camera: THREE.Camera): CameraBasis {
  const e = camera.matrixWorld.elements;
  return {
    pos: [-e[12], e[13], e[14]], right: [-e[0], e[1], e[2]], up: [-e[4], e[5], e[6]], fwd: [e[8], -e[9], -e[10]],
    tanHalfFov: camera instanceof THREE.PerspectiveCamera ? Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) : undefined,
    aspect: camera instanceof THREE.PerspectiveCamera ? camera.aspect : undefined,
  };
}

/**
 * The venue scene's own particles (live/stage-fx/<stage>.json + <stage>/<texture>.webp, export_live_effects.py
 * --venue): the hall's drifting pale-light motes, The Buds' clouds and snow. They start when the venue loads and
 * loop for as long as it's shown, through the whole live, so a moment isn't replayed from the start: a looping
 * system runs from a loop boundary at least one particle lifetime before it, stepping on from there while it plays
 * and starting over after a seek (back, or ahead by more than a lifetime once caught up). A prewarmed one, whose
 * Play already fills a whole lifetime and so looks the same at any time, plays its prewarm from the venue's load on, a
 * frame's share at a time (those switched on first, drawn as it fills in; those off with the time left), and then just
 * carries on after a seek or a switch; a one-shot plays once from the live's start. Drawn like the timeline effects.
 */
export class VenueEffects {
  readonly group = new THREE.Group();
  private textures = new Map<string, THREE.Texture>();
  private loader = new THREE.TextureLoader();
  private playing: {
    sys: SystemJson; sim: SystemSim; draw: SystemDraw; base: number; steps: number; caught: boolean; warm: number; prewarmed: boolean;
    /** still playing its prewarm (sim.warm) */
    warming: boolean;
    /**
     * the tracked paths covering it (setActivations) with the scene state of their object, when it was last switched
     * on, whether it's off now, and whether nothing ever switches it on (an inactive object above it no track names)
     */
    paths: { path: string; initial: boolean }[]; since: number; off: boolean; never: boolean;
  }[];
  private activation: ((path: string, t: number, initial: boolean) => { on: boolean; since: number }) | null = null;
  /** The timelines' module values on a system at a time (setParticleTracks), and the systems they name. */
  private values: ((path: string, t: number) => SimMods | null) | null = null;
  private tracked = new Set<string>();
  /** Every system has caught up to the time asked for. */
  ready = true;
  /**
   * Systems left out (by path and material name: the campus walk's snow, clouds and motes by day), neither stepped nor
   * drawn; shown again, a prewarmed one carries on from where it was.
   */
  hidden: ((path: string, material: string) => boolean) | null = null;

  constructor(data: EffectsTimelineJson, private base: string, private invalidate: () => void) {
    this.group.name = "venue effects";
    this.playing = data.systems.map((sys, si) => {
      const draw = new SystemDraw(sys, data.meshes, (n) => this.texture(n), si);
      this.group.add(draw.mesh);
      // the prewarm is played by update(), a frame's share at a time: stage 38's took 1.8 s at once on a Mac (2026-12-26)
      const prewarmed = sys.prewarm && sys.looping;
      const warm = maxOf(sys.life) + maxOf(sys.delay);
      return { sys, sim: new SystemSim(sys, hash(sys.path), false, "later"), draw, base: NaN, steps: 0, caught: false, warm, prewarmed, warming: prewarmed, paths: [], since: -Infinity, off: !!sys.inactive?.length, never: !!sys.inactive?.length };
    });
  }

  /**
   * The timelines' ActivationTracks on venue objects (venueActivations.ts): a system under a switched path plays
   * only while it's on, from the moment it's switched on (a disabled ParticleSystem loses its particles; enabling
   * it plays it from the start, playOnAwake). Tracks name the full scene path, the systems' paths leave out the
   * scene's root object (export_live_effects.py --venue): matched below the root.
   */
  setActivations(paths: string[], state: (path: string, t: number, initial: boolean) => { on: boolean; since: number }) {
    this.activation = state;
    for (const p of this.playing) {
      // a track on a root object itself can't be matched (the paths don't say which root a system is under); as of
      // 2026-12-15 none of those (ShadowWall_2512, MirrorBall, FireWorks_2508) holds a system
      const covering = paths
        .map((path) => ({ path, below: path.includes("/") ? path.slice(path.indexOf("/") + 1) : null }))
        .filter(({ below }) => below !== null && (p.sys.path === below || p.sys.path.startsWith(`${below}/`)));
      const inactive = p.sys.inactive ?? [];
      p.paths = covering.map(({ path, below }) => ({ path, initial: !inactive.includes(below!) }));
      // every object the scene stores inactive above it has to be switched on by some track
      p.never = inactive.some((q) => !covering.some(({ below }) => below === q));
      p.off = p.never;
    }
  }

  /**
   * The timelines' AnimationTracks on venue systems' module values (renderers.json "particles"; stageLighting.ts
   * particleValues): The Buds' snow, whose emission rate, lifetime, gravity and noise each segment sets. Such a system
   * runs through the live with those values changing, so after a seek it's played in from a lifetime before (all it
   * shows then was born in that time), not carried on like the other prewarmed ones.
   */
  setParticleTracks(paths: Set<string>, values: (path: string, t: number) => SimMods | null) {
    const first = !this.values;
    this.tracked = paths;
    this.values = values;
    // the first time: played in again with the values (they may come after the system started without them)
    if (first) for (const p of this.playing) if (paths.has(p.sys.path)) p.base = NaN;
  }

  private texture(name: string): THREE.Texture {
    return cachedTexture(this.textures, this.loader, `${this.base}/${encodeURIComponent(name)}.webp`, name, this.invalidate);
  }

  update(t: number) {
    const deadline = performance.now() + CATCH_UP_MS;
    this.ready = true;
    for (const p of this.playing) {
      if (p.never || this.left(p)) continue;
      if (p.paths.length && this.activation) {
        let on = true, since = -Infinity;
        for (const { path, initial } of p.paths) {
          const st = this.activation(path, t, initial);
          on &&= st.on;
          since = Math.max(since, st.since);
        }
        p.off = !on;
        if (p.off) continue;
        if (since !== p.since) {
          // switched on at `since`: the seek below plays it from there (a prewarmed one carries on as it is: a fresh
          // prewarm would look the same)
          p.since = since;
          p.base = NaN;
        }
      }
      const tracked = this.tracking(p);
      p.warming = p.prewarmed && !tracked && !p.sim.warm(deadline);
      if (p.warming) {
        // still prewarming: drawn as far as it's got (it fills in), stepped on once it's done
        p.caught = false;
        this.ready = false;
        continue;
      }
      // when it started playing: the moment it was last switched on, else the live's start
      const origin = Number.isFinite(p.since) ? p.since : 0;
      const at = p.base + p.steps * STEP;
      const seek = Number.isNaN(at) || t < at - 1e-6 || (p.caught && t - at > Math.max(p.warm, 1));
      if (seek && tracked && p.prewarmed) {
        // its state depends on the values of the last lifetime: from there, prewarmed with the values then
        p.base = Math.max(origin, t - p.warm);
        p.sim.mods = tracked(p.sys.path, p.base);
        p.sim.reset(false); // the play-in covers a whole lifetime: a prewarm would be gone by t
        p.steps = 0;
      } else if (seek && p.prewarmed) {
        // steady from its first frame: carry on from here (re-prewarming would stall a frame on every seek)
        p.base = t;
        p.steps = 0;
      } else if (seek) {
        // a looping system from its last whole period (a warm-up's worth before t)
        const period = Math.max(p.sys.duration, STEP);
        p.base = !p.sys.looping ? origin : Math.max(origin, origin + Math.floor((t - p.warm - origin) / period) * period);
        p.sim.reset();
        p.steps = 0;
        // a one-shot long over: nothing left to simulate
        if (!p.sys.looping && t > origin + p.sys.duration + p.warm) p.steps = Math.floor((t - origin) / STEP + 1e-6);
      }
      const target = Math.floor((t - p.base) / STEP + 1e-6);
      while (p.steps < target && (target - p.steps < 3 || performance.now() < deadline)) {
        if (tracked) p.sim.mods = tracked(p.sys.path, p.base + p.steps * STEP);
        p.sim.step(STEP);
        p.steps++;
      }
      p.caught = p.steps >= target;
      if (!p.caught) this.ready = false;
    }
    // the rest of the time on the prewarms of those switched off, so they're ready when a timeline switches them on
    for (const p of this.playing) {
      if (!p.off || p.never || !p.prewarmed || this.tracking(p) || this.left(p)) continue;
      if (!p.sim.warm(deadline)) this.ready = false; // (a frame more, even paused, until every one is done)
    }
  }

  private tracking(p: { sys: SystemJson }) {
    return this.values && this.tracked.has(p.sys.path) ? this.values : null;
  }

  /** Left out by `hidden`. */
  private left(p: { sys: SystemJson }) {
    return !!this.hidden?.(p.sys.path, p.sys.material.name);
  }

  draw(camera: THREE.Camera) {
    const basis = cameraBasis(camera);
    for (const p of this.playing) {
      if ((p.caught || p.warming) && !p.off && !this.left(p)) p.draw.fill(p.sim, basis);
      else p.draw.mesh.visible = false;
    }
  }

  hide() {
    for (const p of this.playing) p.draw.mesh.visible = false;
  }

  dispose() {
    for (const p of this.playing) p.draw.dispose();
    for (const t of this.textures.values()) t.dispose();
    this.textures.clear();
  }
}
