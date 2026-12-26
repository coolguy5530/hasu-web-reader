/**
 * The planar floor reflection of a Project Sekai MV (stageInfo.enablePlanarReflection: Henceforth [0484], 失敗作少女
 * [0510], 征け [0600] and Henceforth's six cut-ins; docs/pjsk-mv.md, "Floor reflections"), from the 7.2.0 client's
 * PlanarReflectionFeature / PlanarReflectionPass (TypeDefIndex 26481 / 26483) and the PlanarReflection component (11375):
 *
 * - The target: 1024 × 1024, R8G8B8A8_UNorm, point-filtered, clamped (SetPass, 0xAEEDE44: RTHandles.Alloc), with a 24-bit
 *   depth-stencil target; cleared to (0, 0, 0, 0) each frame (Configure, 0xAEEE264: ClearFlag.All), before the opaques
 *   (renderPassEvent 250), only while the pass is enabled (AddRenderPasses, 0xAEEDFFC).
 * - Execute (0xAEEE2AC): the PlanarReflection's meshes drawn with `Sekai/Live/DrawStencil` (no colour, ZWrite off, stencil
 *   ref 1 Replace) at its transform under the camera's own view; then the view × CalculateReflectionMatrix of the plane
 *   through the transform's position (+ world up × planeOffset) with normal its up, an oblique projection clipped at the
 *   plane 0.1 m below that point (CameraSpacePlane(pos − up × 0.1, up, 1)), and every renderer's `ReflectionCaster` pass:
 *   Hidden/Sekai/Live/Reflection's Character-Caster (Character/Toon-v3), MusicItem-Caster (Character/Toon, the props),
 *   LightMap-Caster (Stage/LightMap only) and Monitor-Caster (Brightness/Monitor); all ZWrite on, Cull Front (the mirror
 *   flips the winding), stencil Equal 1. Nothing else reflects: no effects, no transparent or other stage shaders, not
 *   the floor.
 * - The floors (Stage/LightMap-Reflection's `_USE_PLANAR_REFLECTION` program, MvEnvironment's stageMaterial) sample the
 *   target at their own screen position.
 *
 * Here: three's Reflector's mirrored camera (examples/jsm/objects/Reflector.js; its camera maths, without its "facing
 * away" skip, which the game doesn't have) instead of the game's reflected view matrix: the same picture turned left to
 * right (a proper camera, so the winding isn't flipped and the casters cull their back faces), which the floor samples at
 * 1 − x. The casters draw on PLANAR_LAYER with their own materials, the stencil test on and their other faces culled for
 * the pass; the dancers' and props' colour blend (CharacterReflectionColorBlendTrack) swaps in a flat material.
 */
import * as THREE from "three";

/** stage.json `planarReflection` (export_pjsk_mv_stage.py): a PlanarReflection component's node and the meshes its Start collects */
export interface PlanarReflectionJson {
  node: string;
  enabled?: boolean;
  meshes: string[];
}

/** stage.json `reflectionColorBlend`: CharacterReflectionColorBlendClip's BlendMode (0 None, 1 Normal, 2 Additive, 3 Multiplication) and colour */
export interface ReflectionColorBlendJson {
  start: number;
  duration: number;
  mode: number;
  color: number[];
}

/** the layer the reflection's casters draw on (beside 0) */
export const PLANAR_LAYER = 5;

/** PlanarReflectionInfo's target size (the feature's serialized width × height) */
const SIZE = 1024;
/** CameraSpacePlane's point: the plane's, less world up × 0.1 (the float at 0x1FAE67C, 7.2.0) */
const CLIP_BELOW = 0.1;

/** The ReflectionCaster passes' shaders: "stage" (LightMap-Caster, Monitor-Caster), "item" (MusicItem-Caster, colour-blended). */
export function casterKind(shader: string | undefined): "stage" | "item" | null {
  if (shader === "Sekai/Live/Stage/LightMap" || shader === "Sekai/Live/Brightness/Monitor") return "stage";
  if (shader === "Sekai/Live/Character/Toon") return "item";
  return null;
}

/** Meshes the pass draws: `drawn(material)` says which of a mesh's materials (its submeshes) have a caster pass. */
export interface CasterSet {
  meshes: readonly THREE.Mesh[];
  drawn(material: THREE.Material): boolean;
  /** the colour blend applies (CharacterModel / MusicItemModel.UpdateReflectionColorBlend: the dancers and props) */
  blend: boolean;
}

const BLACK = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
BLACK.needsUpdate = true;

/**
 * The colour blend's caster output and blend state (CharacterModel.UpdateReflectionColorBlend, 0x5625984: per mode the
 * _StencilPassOperation / _ReflectionCasterSrcBlend / DstBlend it sets; the Character-Caster program's output): Normal
 * the colour, SrcAlpha / OneMinusSrcAlpha; Additive colour × a, One / One; Multiplication lerp(1, colour, a), DstColor /
 * Zero; each with the stencil zeroed where it draws, so overlapping parts blend once. None (0) draws the lit caster.
 */
function blendMaterial(mode: number, color: number[]): THREE.MeshBasicMaterial {
  const [r, g, b, a] = [color[0] ?? 1, color[1] ?? 1, color[2] ?? 1, color[3] ?? 1];
  const m = new THREE.MeshBasicMaterial({ toneMapped: false, transparent: true, depthWrite: true, side: THREE.FrontSide, blending: THREE.CustomBlending });
  m.stencilWrite = true;
  m.stencilFunc = THREE.EqualStencilFunc;
  m.stencilRef = 1;
  m.stencilZPass = THREE.ZeroStencilOp;
  const k = mode === 2 ? a : 1;
  if (mode === 3) m.color.setRGB(1 + (r - 1) * a, 1 + (g - 1) * a, 1 + (b - 1) * a, THREE.LinearSRGBColorSpace);
  else m.color.setRGB(r * k, g * k, b * k, THREE.LinearSRGBColorSpace);
  m.opacity = mode === 3 ? 0 : a;
  const [src, dst] = mode === 1 ? [THREE.SrcAlphaFactor, THREE.OneMinusSrcAlphaFactor] : mode === 2 ? [THREE.OneFactor, THREE.OneFactor] : [THREE.DstColorFactor, THREE.ZeroFactor];
  m.blendSrc = m.blendSrcAlpha = src;
  m.blendDst = m.blendDstAlpha = dst;
  return m;
}

interface SavedMaterial {
  side: THREE.Side;
  visible: boolean;
  stencilWrite: boolean;
  stencilFunc: THREE.StencilFunc;
  stencilRef: number;
  stencilZPass: THREE.StencilOp;
  stencilFail: THREE.StencilOp;
  stencilZFail: THREE.StencilOp;
}

export class PlanarReflection {
  /** the floors' `_ReflectionTex`: this target while the pass draws, black (the cleared target) without a mirror */
  readonly texture: { value: THREE.Texture } = { value: BLACK };
  private readonly target: THREE.WebGLRenderTarget | null;
  private readonly camera = new THREE.PerspectiveCamera();
  private readonly stencilScene = new THREE.Scene();
  private readonly stencilMaterial: THREE.MeshBasicMaterial;
  private readonly proxies: THREE.Mesh[] = [];
  private readonly blends: { start: number; end: number; material: THREE.MeshBasicMaterial | null }[];
  private readonly saved = new Map<THREE.Material, SavedMaterial>();
  private readonly swapped: [THREE.Mesh, THREE.Mesh["material"]][] = [];

  /**
   * `node`: the PlanarReflection's node (its transform: the mirror), `meshes` its renderers' meshes (the stencil), null
   * when the stage has none (ルーマー [0490]: the pass runs, Execute stops at the missing transform, the floors read the
   * cleared target).
   */
  constructor(private readonly node: THREE.Object3D | null, meshes: THREE.Mesh[], blends: ReflectionColorBlendJson[] = []) {
    this.target = node
      ? new THREE.WebGLRenderTarget(SIZE, SIZE, {
          depthBuffer: true, stencilBuffer: true, colorSpace: THREE.NoColorSpace, generateMipmaps: false,
          minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping,
        })
      : null;
    // Sekai/Live/DrawStencil: ColorMask 0, ZTest LEqual, ZWrite off, Cull Back, stencil ref 1 Always Replace
    this.stencilMaterial = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.FrontSide });
    this.stencilMaterial.stencilWrite = true;
    this.stencilMaterial.stencilFunc = THREE.AlwaysStencilFunc;
    this.stencilMaterial.stencilRef = 1;
    this.stencilMaterial.stencilZPass = THREE.ReplaceStencilOp;
    for (const mesh of meshes) {
      // (CommandBuffer.DrawMesh of the shared mesh: unskinned, at the PlanarReflection's transform)
      const proxy = new THREE.Mesh(mesh.geometry, this.stencilMaterial);
      proxy.matrixAutoUpdate = proxy.matrixWorldAutoUpdate = false;
      proxy.frustumCulled = false;
      this.stencilScene.add(proxy);
      this.proxies.push(proxy);
    }
    this.blends = blends.map((b) => ({ start: b.start, end: b.start + b.duration, material: b.mode >= 1 && b.mode <= 3 ? blendMaterial(b.mode, b.color) : null }));
  }

  /** the colour blend's material at song time t (null: None, the lit caster) */
  private blendAt(t: number): THREE.MeshBasicMaterial | null {
    for (const b of this.blends) if (t >= b.start && t < b.end) return b.material;
    return null;
  }

  /**
   * Draw the reflection for `camera` (before the frame that samples it), its casters `sets`; `t` the song time (the
   * colour blend). The scene's other objects, its background and the camera's own layers are as they were after.
   */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, sets: CasterSet[], t: number) {
    const node = this.node, target = this.target;
    if (!node || !target || !visible(node)) {
      this.texture.value = BLACK;
      return;
    }
    this.texture.value = target.texture;
    node.updateWorldMatrix(true, false);
    camera.updateMatrixWorld();
    this.mirror(node, camera);

    const before = renderer.getRenderTarget();
    const autoClear = renderer.autoClear;
    const clear = renderer.getClearColor(new THREE.Color());
    const clearAlpha = renderer.getClearAlpha();
    const background = scene.background;
    renderer.setRenderTarget(target);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, true);
    renderer.autoClear = false;
    // the stencil: the mirror's meshes as the camera sees them
    for (const p of this.proxies) p.matrixWorld.copy(node.matrixWorld);
    renderer.render(this.stencilScene, camera);
    // the casters through the mirrored camera
    const blend = this.blendAt(t);
    for (const set of sets) {
      for (const mesh of set.meshes) {
        mesh.layers.enable(PLANAR_LAYER);
        if (set.blend && blend) {
          this.swapped.push([mesh, mesh.material]);
          mesh.material = blend;
          continue;
        }
        for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) this.prepare(m, set.drawn(m));
      }
    }
    scene.background = null;
    renderer.render(scene, this.camera);
    scene.background = background;
    for (const [mesh, material] of this.swapped) mesh.material = material;
    this.swapped.length = 0;
    for (const [m, s] of this.saved) Object.assign(m, s);
    this.saved.clear();
    renderer.autoClear = autoClear;
    renderer.setClearColor(clear, clearAlpha);
    renderer.setRenderTarget(before);
  }

  /** a caster's material for the pass: its back faces culled, the stencil test on (or hidden: a submesh without a caster pass) */
  private prepare(m: THREE.Material, drawn: boolean) {
    if (this.saved.has(m)) return;
    this.saved.set(m, {
      side: m.side, visible: m.visible, stencilWrite: m.stencilWrite, stencilFunc: m.stencilFunc, stencilRef: m.stencilRef,
      stencilZPass: m.stencilZPass, stencilFail: m.stencilFail, stencilZFail: m.stencilZFail,
    });
    if (!drawn) {
      m.visible = false;
      return;
    }
    m.side = THREE.FrontSide;
    m.stencilWrite = true;
    m.stencilFunc = THREE.EqualStencilFunc;
    m.stencilRef = 1;
    m.stencilFail = m.stencilZFail = m.stencilZPass = THREE.KeepStencilOp;
  }

  private readonly planePoint = new THREE.Vector3();
  private readonly normal = new THREE.Vector3();
  private readonly rotation = new THREE.Matrix4();
  private readonly cameraPosition = new THREE.Vector3();
  private readonly view = new THREE.Vector3();
  private readonly lookAt = new THREE.Vector3();
  private readonly lookTarget = new THREE.Vector3();
  private readonly plane = new THREE.Plane();
  private readonly clipPlane = new THREE.Vector4();
  private readonly q = new THREE.Vector4();
  private readonly up = new THREE.Vector3(0, 1, 0);

  /**
   * The mirrored camera (Reflector.onBeforeRender's maths): reflected about the plane through the node's position
   * (PlanarReflectionInfo.planeOffset 0, clipPlaneOffset 0) with normal its up, its projection clipped obliquely 0.1 m
   * below that.
   */
  private mirror(node: THREE.Object3D, camera: THREE.PerspectiveCamera) {
    const { planePoint, normal, rotation, view, lookAt, lookTarget } = this;
    const vc = this.camera;
    planePoint.setFromMatrixPosition(node.matrixWorld);
    rotation.extractRotation(node.matrixWorld);
    normal.set(0, 1, 0).applyMatrix4(rotation).normalize();
    this.cameraPosition.setFromMatrixPosition(camera.matrixWorld);
    view.subVectors(planePoint, this.cameraPosition).reflect(normal).negate().add(planePoint);
    rotation.extractRotation(camera.matrixWorld);
    lookAt.set(0, 0, -1).applyMatrix4(rotation).add(this.cameraPosition);
    lookTarget.subVectors(planePoint, lookAt).reflect(normal).negate().add(planePoint);
    vc.position.copy(view);
    vc.up.set(0, 1, 0).applyMatrix4(rotation).reflect(normal);
    vc.lookAt(lookTarget);
    vc.near = camera.near;
    vc.far = camera.far;
    vc.layers.set(PLANAR_LAYER);
    vc.updateMatrixWorld();
    vc.projectionMatrix.copy(camera.projectionMatrix);
    // the oblique near plane (Lengyel), through the plane's point less world up × 0.1
    this.plane.setFromNormalAndCoplanarPoint(normal, lookAt.copy(planePoint).addScaledVector(this.up, -CLIP_BELOW));
    this.plane.applyMatrix4(vc.matrixWorldInverse);
    const clip = this.clipPlane.set(this.plane.normal.x, this.plane.normal.y, this.plane.normal.z, this.plane.constant);
    const e = vc.projectionMatrix.elements;
    const q = this.q.set((Math.sign(clip.x) + e[8]) / e[0], (Math.sign(clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
    clip.multiplyScalar(2 / clip.dot(q));
    e[2] = clip.x;
    e[6] = clip.y;
    e[10] = clip.z + 1;
    e[14] = clip.w;
    vc.projectionMatrixInverse.copy(vc.projectionMatrix).invert();
  }

  dispose() {
    this.target?.dispose();
    this.stencilMaterial.dispose();
    for (const b of this.blends) b.material?.dispose();
  }
}

/** whether a node and all its parents are shown (the game's PlanarReflection updates the pass only while active) */
function visible(o: THREE.Object3D): boolean {
  for (let n: THREE.Object3D | null = o; n; n = n.parent) if (!n.visible) return false;
  return true;
}
