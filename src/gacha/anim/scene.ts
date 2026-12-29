import * as THREE from "three";
import { assetUrl } from "../../remoteAssets";
import { loadFailed } from "../telemetry";
import { hash, STEP, SystemSim, type CameraBasis, type SystemJson } from "../../live/particles";
import { cachedTexture, SystemDraw } from "../../live/timelineEffects";
import type { Pose, SceneJson, SceneNode } from "./timeline";

/** gacha/anim/particles.json: the scene's ParticleSystems in particles.ts's form, keyed by their path id */
export interface ParticlesJson {
  systems: Record<string, SystemJson & { node: number; playOnAwake?: boolean; rendererEnabled?: boolean; sorting?: { layerValue: number; order: number } }>;
  meshes: Record<string, { position: number[]; uv: number[]; index: number[] }>;
}

interface Playing {
  sim: SystemSim;
  draw: SystemDraw;
  holder: THREE.Group;
  /** simulation time not stepped yet */
  acc: number;
}

/**
 * The GetCardAnimation scene (gacha/anim/scene.json) in three.js: each GameObject an Object3D, each SpriteRenderer a
 * textured quad, drawn in Unity's sprite order (sorting layer, order in layer, then distance), seen by the scene's
 * perspective camera (vertical fov 60° at z −15). Unity is left-handed with the camera looking down +z; three is
 * right-handed looking down −z, so z and the x / y rotations flip sign (Unity's euler order ZXY is three's "YXZ").
 * Sprites the game's code sets at run time (the pack art, the card faces, the UR backgrounds) go in by setSprite.
 */

const ANIM = "/assets/gacha/anim";
const loader = new THREE.TextureLoader();
loader.setCrossOrigin("anonymous");
const textures = new Map<string, Promise<THREE.Texture>>();

function texture(url: string): Promise<THREE.Texture> {
  let p = textures.get(url);
  if (!p) {
    p = loader.loadAsync(assetUrl(url)).then((t) => {
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 4;
      return t;
    });
    textures.set(url, p);
  }
  return p;
}

/** Whether a run-time sprite's texture loads (from the same cache setSprite uses): false on a 404 or a decode error. */
export function textureLoads(url: string): Promise<boolean> {
  return texture(url).then(
    () => true,
    () => false,
  );
}

/** Load a run-time sprite's texture ahead (the pull's files before it starts: assets.ts loadPull); setSprite then finds
 * it in the same cache. */
export function preloadTexture(url: string): Promise<void> {
  return texture(url).then(
    () => {},
    () => loadFailed(url),
  );
}

interface SpriteSlot {
  node: SceneNode;
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  /** the sprite's world size and pivot when drawn simple: [w, h, pivotX, pivotY] in units */
  geom: [number, number, number, number] | null;
  /** the sprite last set, so a texture that arrives after a newer one doesn't replace it */
  url: string | null;
  baseColor: THREE.Color;
  baseAlpha: number;
}

/** A SpriteMask: its sprite's shape written to the stencil buffer (where its alpha passes the cutoff), which the sprites
 * whose maskInteraction is 1 (inside) or 2 (outside) are tested against, as Unity draws them. */
interface MaskSlot {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  url: string | null;
}

export interface RuntimeSprite {
  url: string;
  w: number;
  h: number;
  pivot?: [number, number];
  ppu?: number;
}

export class GachaScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly objects = new Map<number, THREE.Object3D>();
  private sprites = new Map<number, SpriteSlot>();
  private masks = new Map<number, MaskSlot>();
  private transforms = new Map<number, { pos: [number, number, number]; scale: [number, number, number] }>();
  private byPath = new Map<string, number>();
  private particles: ParticlesJson | null = null;
  private playing = new Map<string, Playing>();
  private particleTextures = new Map<string, THREE.Texture>();
  private particleLoader = new THREE.TextureLoader();

  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly data: SceneJson,
    /** the subtrees to build (by path prefix): the pack or card player's */
    roots: string[],
  ) {
    // stencil: the SpriteMasks (CardFullFocusView3d's card-shaped crop)
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, premultipliedAlpha: false, stencil: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    const cam = data.camera as SceneJson["camera"] & { fov?: number };
    this.camera = new THREE.PerspectiveCamera(cam.fov ?? 60, 1080 / 1920, cam.near ?? 0.3, cam.far ?? 1000);
    this.camera.position.set(cam.pos[0], cam.pos[1], -cam.pos[2]);
    this.camera.lookAt(cam.pos[0], cam.pos[1], 0);
    for (const n of data.nodes) this.byPath.set(n.path, n.id);
    const keep = (n: SceneNode) => roots.some((r) => n.path === r || n.path.startsWith(`${r}/`));
    // the kept subtrees' ancestors (AnimationRoot) go in too, for their transforms
    const above = (n: SceneNode) => roots.some((r) => r.startsWith(`${n.path}/`));
    for (const n of data.nodes) {
      const o = new THREE.Object3D();
      o.name = n.name;
      this.objects.set(n.id, o);
      const parent = this.objects.get(n.parent);
      if (parent) parent.add(o);
      else if (keep(n) || above(n)) this.scene.add(o);
      if (keep(n) && (n as SceneNode & { blend?: string }).blend !== undefined) this.addSprite(n, o);
      if (keep(n) && n.spriteMask?.enabled) this.addMask(n, o);
    }
    this.reset();
  }

  node(path: string): number | undefined {
    return this.byPath.get(path);
  }

  private addSprite(n: SceneNode, o: THREE.Object3D) {
    const blend = (n as { blend?: string }).blend;
    const material = new THREE.MeshBasicMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      // additive: SrcAlpha, One for the alpha too, as three's AdditiveBlending was until r178 (it now adds the source
      // alpha whole), which this see-through canvas shows: the glows over its transparent parts were checked so
      ...(blend === "additive"
        ? { blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneFactor }
        : { blending: THREE.NormalBlending }),
      color: 0xffffff,
      side: THREE.DoubleSide,
    });
    // inside / outside the SpriteMasks: tested against what they wrote to the stencil (addMask)
    if (n.maskInteraction === 1 || n.maskInteraction === 2) {
      material.stencilWrite = true;
      material.stencilRef = 1;
      material.stencilFunc = n.maskInteraction === 1 ? THREE.EqualStencilFunc : THREE.NotEqualStencilFunc;
      material.stencilFail = material.stencilZFail = material.stencilZPass = THREE.KeepStencilOp;
    }
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
    mesh.visible = false;
    o.add(mesh);
    const c = n.color ?? [1, 1, 1, 1];
    const slot: SpriteSlot = { node: n, mesh, geom: null, url: null, baseColor: new THREE.Color(c[0], c[1], c[2]), baseAlpha: c[3] };
    this.sprites.set(n.id, slot);
    if (n.sprite && this.data.sprites[n.sprite]) {
      const s = this.data.sprites[n.sprite];
      this.setSprite(n.id, { url: `${ANIM}/${s.file}`, w: s.w, h: s.h, pivot: s.pivot, ppu: s.ppu });
    }
  }

  /** A SpriteMask: no colour, its sprite's pixels above the alpha cutoff set the stencil to 1. Drawn before every
   * sprite (its range isn't custom, so it masks all of them), each frame's clear resetting it. */
  private addMask(n: SceneNode, o: THREE.Object3D) {
    const material = new THREE.MeshBasicMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      colorWrite: false,
      alphaTest: n.spriteMask!.alphaCutoff,
      side: THREE.DoubleSide,
      stencilWrite: true,
      stencilRef: 1,
      stencilFunc: THREE.AlwaysStencilFunc,
      stencilZPass: THREE.ReplaceStencilOp,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
    mesh.visible = false;
    mesh.renderOrder = -1e9;
    o.add(mesh);
    this.masks.set(n.id, { mesh, url: null });
  }

  /** SpriteMask.sprite = … (at its own size about its pivot, as setSprite). */
  setMaskSprite(id: number, s: RuntimeSprite): Promise<void> {
    const slot = this.masks.get(id);
    if (!slot) return Promise.resolve();
    const ppu = s.ppu ?? 100;
    const [px, py] = s.pivot ?? [0.5, 0.5];
    const [w, h] = [s.w / ppu, s.h / ppu];
    slot.url = s.url;
    slot.mesh.scale.set(w, h, 1);
    slot.mesh.position.set((0.5 - px) * w, (0.5 - py) * h, 0);
    return texture(s.url).then(
      (t) => {
        if (slot.url !== s.url || slot.mesh.material.map === t) return;
        slot.mesh.material.map = t;
        slot.mesh.material.needsUpdate = true;
      },
      () => loadFailed(s.url),
    );
  }

  /** A transform the code sets (Transform.localPosition / localScale, in Unity's axes), held over the stored state
   * until changed: the timeline doesn't animate it. */
  setTransform(id: number, pos: [number, number, number], scale: [number, number, number]) {
    this.transforms.set(id, { pos, scale });
    const o = this.objects.get(id);
    if (o) {
      o.position.set(pos[0], pos[1], -pos[2]);
      o.scale.set(scale[0], scale[1], scale[2]);
    }
  }

  /** A sprite the code sets (SpriteRenderer.sprite = …), drawn at its own size (px / ppu) about its pivot; a sliced or
   * tiled renderer (drawMode 1, 2) keeps its own size. Settles once its texture is on (or failed to load), so the
   * players can wait for what a step shows. */
  setSprite(id: number, s: RuntimeSprite | null): Promise<void> {
    const slot = this.sprites.get(id);
    if (!slot) return Promise.resolve();
    if (!s) {
      slot.mesh.material.map = null;
      slot.geom = null;
      slot.url = null;
      slot.mesh.visible = false;
      return Promise.resolve();
    }
    const n = slot.node as SceneNode & { drawMode?: number; size?: [number, number] };
    const ppu = s.ppu ?? 100;
    const [px, py] = s.pivot ?? [0.5, 0.5];
    const [w, h] = n.drawMode && n.size ? n.size : [s.w / ppu, s.h / ppu];
    slot.geom = [w, h, px, py];
    slot.url = s.url;
    slot.mesh.scale.set(w, h, 1);
    slot.mesh.position.set((0.5 - px) * w, (0.5 - py) * h, 0);
    return texture(s.url).then(
      (t) => {
        if (slot.url === s.url && slot.geom && slot.geom[0] === w && slot.geom[1] === h) {
          slot.mesh.material.map = t;
          slot.mesh.material.needsUpdate = true;
        }
      },
      () => loadFailed(s.url),
    );
  }

  /** Every node back to the scene's stored state. */
  reset() {
    for (const n of this.data.nodes) {
      const o = this.objects.get(n.id)!;
      o.position.set(n.pos[0], n.pos[1], -n.pos[2]);
      o.rotation.set(THREE.MathUtils.degToRad(-n.euler[0]), THREE.MathUtils.degToRad(-n.euler[1]), THREE.MathUtils.degToRad(n.euler[2]), "YXZ");
      o.scale.set(n.scale[0], n.scale[1], n.scale[2]);
      o.visible = n.active;
      const set = this.transforms.get(n.id);
      if (set) {
        o.position.set(set.pos[0], set.pos[1], -set.pos[2]);
        o.scale.set(set.scale[0], set.scale[1], set.scale[2]);
      }
    }
    for (const slot of this.sprites.values()) {
      slot.mesh.material.color.copy(slot.baseColor);
      slot.mesh.material.opacity = slot.baseAlpha;
      slot.mesh.renderOrder = ((slot.node.sortingLayerValue ?? 0) * 100000) + (slot.node.order ?? 0) * 10;
    }
  }

  /** A timeline frame: the stored state, then what the evaluated tracks set. */
  apply(pose: Pose) {
    this.reset();
    for (const [id, active] of pose.active) {
      const o = this.objects.get(id);
      if (o) o.visible = active;
    }
    const D = THREE.MathUtils.degToRad;
    for (const [id, props] of pose.props) {
      const o = this.objects.get(id);
      if (!o) continue;
      const slot = this.sprites.get(id);
      const tint = [1, 1, 1, 1];
      for (const [prop, v] of props) {
        switch (prop) {
          case "localPosition.x": o.position.x = v; break;
          case "localPosition.y": o.position.y = v; break;
          case "localPosition.z": o.position.z = -v; break;
          case "localEulerAngles.x": o.rotation.x = -D(v); break;
          case "localEulerAngles.y": o.rotation.y = -D(v); break;
          case "localEulerAngles.z": o.rotation.z = D(v); break;
          case "localScale.x": o.scale.x = v; break;
          case "localScale.y": o.scale.y = v; break;
          case "localScale.z": o.scale.z = v; break;
          // the renderer's colour sets a channel; the material's _Color tints on top (Sprites/Default multiplies both)
          case "m_Color.r": if (slot) slot.mesh.material.color.r = v; break;
          case "m_Color.g": if (slot) slot.mesh.material.color.g = v; break;
          case "m_Color.b": if (slot) slot.mesh.material.color.b = v; break;
          case "m_Color.a": if (slot) slot.mesh.material.opacity = v; break;
          case "material._Color.r": if (slot) tint[0] = v; break;
          case "material._Color.g": if (slot) tint[1] = v; break;
          case "material._Color.b": if (slot) tint[2] = v; break;
          case "material._Color.a": if (slot) tint[3] = v; break;
          case "m_SortingOrder": if (slot) slot.mesh.renderOrder = ((slot.node.sortingLayerValue ?? 0) * 100000) + v * 10; break;
        }
      }
      if (slot) {
        slot.mesh.material.color.multiply(new THREE.Color(tint[0], tint[1], tint[2]));
        slot.mesh.material.opacity *= tint[3];
      }
    }
    for (const slot of this.sprites.values()) slot.mesh.visible = !!slot.mesh.material.map;
    for (const slot of this.masks.values()) slot.mesh.visible = !!slot.mesh.material.map;
  }

  /** The scene's particle systems (particles.ts, drawn as the live viewer draws them: SystemDraw). */
  setParticles(p: ParticlesJson) {
    this.particles = p;
  }

  /** Nodes whose systems the code plays (ParticleSystem.Play: e.g. CardAnimationPlayer's EffectBackground), so they
   * run while on even without playOnAwake. */
  private codePlayed = new Set<number>();
  playedByCode(nodes: number[]) {
    for (const n of nodes) this.codePlayed.add(n);
  }

  private systemByNode: Map<number, { playOnAwake?: boolean }> | null = null;
  private awakeOf(node: number): boolean {
    if (!this.particles) return false;
    this.systemByNode ??= new Map(Object.values(this.particles.systems).map((sy) => [sy.node, sy]));
    const nodes = new Map(this.data.nodes.map((n) => [n.id, n]));
    let top: { playOnAwake?: boolean } | undefined;
    for (let n = nodes.get(node); n; n = nodes.get(n.parent)) {
      const sy = this.systemByNode.get(n.id);
      if (sy) top = sy;
    }
    return top?.playOnAwake !== false;
  }

  private underCodePlayed(o: THREE.Object3D): boolean {
    for (const [id, obj] of this.objects) {
      if (!this.codePlayed.has(id)) continue;
      let x: THREE.Object3D | null = o;
      while (x) {
        if (x === obj) return true;
        x = x.parent;
      }
    }
    return false;
  }

  /**
   * Play the particle systems: each starts when its GameObject is on in the hierarchy (playOnAwake) and stops when it
   * goes off, stepped at particles.ts's fixed step. A system simulates in its own space and draws under its node, so
   * the node's animated transform carries it (exact for Local simulation space, which most use). The camera doesn't
   * move: its axes go to each system in the node's frame, for the billboards.
   */
  updateParticles(dt: number) {
    const p = this.particles;
    if (!p) return;
    this.scene.updateMatrixWorld();
    const seen = new Set<string>();
    for (const [key, sys] of Object.entries(p.systems)) {
      const o = this.objects.get(sys.node);
      // a renderer off, or with no material (111 of the scene's systems), draws nothing
      if (!o || sys.rendererEnabled === false || !sys.material || !shown(o, this.scene)) continue;
      // Play On Awake is shared by a whole effect: the topmost system above (or this one) decides it
      if (!this.playing.has(key) && !this.awakeOf(sys.node) && !this.underCodePlayed(o)) continue;
      seen.add(key);
      let pl = this.playing.get(key);
      if (!pl) {
        // its own space: the node carries its place, rotation and scale
        const local: SystemJson = { ...sys, pos: [0, 0, 0], rot: [0, 0, 0, 1], scale: [1, 1, 1] };
        const draw = new SystemDraw(local, p.meshes, (name) => cachedTexture(this.particleTextures, this.particleLoader, assetUrl(`/assets/gacha/anim/textures/${name}.webp`), name, () => {}), 0);
        const mat = draw.mesh.material as THREE.ShaderMaterial;
        mat.depthTest = false;
        // the live viewer's particle shaders place particles in world space (its positions are written that way); here
        // they're in their node's frame, so its transform has to apply too
        mat.vertexShader = mat.vertexShader.replace("projectionMatrix * viewMatrix * vec4(p, 1.0)", "projectionMatrix * viewMatrix * modelMatrix * vec4(p, 1.0)");
        mat.needsUpdate = true;
        draw.mesh.renderOrder = (sys.sorting?.layerValue ?? 0) * 100000 + (sys.sorting?.order ?? 0) * 10 + 5;
        // SystemDraw writes Unity space with x mirrored; this frame is the node's, with z mirrored
        const holder = new THREE.Group();
        holder.scale.set(-1, 1, -1);
        holder.add(draw.mesh);
        o.add(holder);
        pl = { sim: new SystemSim(local, hash(key)), draw, holder, acc: 0 };
        this.playing.set(key, pl);
      }
      pl.acc += dt;
      while (pl.acc >= STEP) {
        pl.sim.step(STEP);
        pl.acc -= STEP;
      }
      pl.draw.fill(pl.sim, this.basisIn(o));
    }
    for (const [key, pl] of this.playing) {
      if (seen.has(key)) continue;
      pl.holder.removeFromParent();
      pl.draw.dispose();
      this.playing.delete(key);
    }
  }

  /** For inspection: the playing systems, their particle counts and whether they draw. */
  debugParticles() {
    return [...this.playing].map(([k, pl]) => ({ key: k, node: this.particles?.systems[k]?.node, n: pl.sim.particles.length, visible: pl.draw.mesh.visible, tex: pl.draw.textures.map((t) => !!t.image) }));
  }

  /** The camera's position and axes in a node's frame, in Unity's handedness (z flipped back). */
  private basisIn(o: THREE.Object3D): CameraBasis {
    const inv = new THREE.Matrix4().copy(o.matrixWorld).invert();
    const pos = this.camera.position.clone().applyMatrix4(inv);
    const dir = (v: THREE.Vector3) => v.transformDirection(inv);
    const right = dir(new THREE.Vector3(1, 0, 0));
    const up = dir(new THREE.Vector3(0, 1, 0));
    const fwd = dir(new THREE.Vector3(0, 0, -1));
    return {
      pos: [pos.x, pos.y, -pos.z], right: [right.x, right.y, -right.z], up: [up.x, up.y, -up.z], fwd: [fwd.x, fwd.y, -fwd.z],
      tanHalfFov: Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)),
      aspect: this.camera.aspect, // size limits go by the view's width (#505)
    };
  }

  resize(w: number, h: number) {
    this.renderer.setSize(w, h, false);
    // Unity keeps the vertical fov at any aspect
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    for (const pl of this.playing.values()) pl.draw.dispose();
    this.playing.clear();
    for (const t of this.particleTextures.values()) t.dispose();
    for (const slot of [...this.sprites.values(), ...this.masks.values()]) {
      slot.mesh.geometry.dispose();
      slot.mesh.material.dispose();
    }
    this.renderer.dispose();
  }
}

/** Whether an object and every parent up to the scene are on. */
function shown(o: THREE.Object3D, scene: THREE.Scene): boolean {
  for (let x: THREE.Object3D | null = o; x && x !== scene; x = x.parent) if (!x.visible) return false;
  return true;
}
