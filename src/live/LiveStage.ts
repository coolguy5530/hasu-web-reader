/**
 * Three.js scene for the Fes×LIVE choreo viewer: one rig per member, posed every frame from the
 * decoded live motion (motion.ts) through the humanoid solver (humanoid.ts).
 *
 * Costume models come from public/assets/3d/costume/<id>/<id>.glb (scripts/export_costume.py, the story
 * reader's too) and their avatars from <id>_avatar.json beside them (scripts/export_live_avatar.py). A member whose model
 * isn't available is drawn as a skeleton; the skeleton overlay can also be shown on top of models.
 * Hand props (items.ts) follow their member's bone.
 */
import { RETRY_MS, type ChunkCacheStats } from "./chunkCache";
import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { KTX2Loader } from "three/examples/jsm/loaders/KTX2Loader.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { HumanoidSolver, qmul, qrot, toGltfQ, toGltfT, type AvatarJson, type Pose, type Quat, type Vec3 } from "./humanoid";
import { createSubBoneController } from "../engine/subBoneController";
import { ChunkStore, MUSCLE_COUNT, type LiveIndex } from "./motion";
import { FaceRig, LipStore, blinkAt, expressionAt, type ExpressionTrack, type FaceJson } from "./face";
import { SubBoneStore } from "./subbones";
import { InspixBloom } from "./bloom";
import {
  StageLighting, copyGlassMaterial, copyLightbakeMaterial, createGlassMaterial, createLightbakeMaterial, createRoomBgMaterial,
  bindProbe, decodeProbeCube, readsProbe, copyOceanMaterial, createOceanMaterial, createSkyDomeMaterial, createUnlitGraphMaterial, RealtimeProbe, type RealtimeProbeJson, isGlass, isGlow, isLightbake, isOcean, isRoomBg,
  isSkyDome, isVertexWindAlpha, lightReaches, probeFor, UNITY_PROBES, type MainLight, type ReflectionProbe, type RendererTrack,
  type RenderersJson, type AvatarValues,
} from "./stageLighting";
import {
  AvatarTrackWriter, bindAvatarTrack, hasUnityMaterials, prepareLiveCostume, useLiveLighting,
  type AvatarBinding,
  type GameCostume, type MemberMaterialSlot,
} from "./memberToon";
import { bindObjectSpace, objectSpaceOf, setToonTime, toonGlobals } from "../engine/gameToonMaterial";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import { createFaceBonesCopier, recordedPairs, type FaceBonePairs } from "../engine/faceBonesCopier";
import { assetUrl } from "../remoteAssets";
import {
  createCostumeCloth, fetchCostumeClothJson, tagGltfOrigNames,
  type CostumeCloth, type CostumeClothJson,
} from "../engine/cloth";
import { DmxEngine, type DmxJson, type DmxTimelineJson } from "./dmx";
import { createMirrorBallDecalMaterial, DMX_LAYER, DmxRenderer, markOccluder } from "./dmxRender";
import { EYE_LIMITS, eyeLookRotation, inFrontOfFace } from "./eyeLookAt";
import type { LookAtEnv } from "./lightLookAt";
import { batchVenue } from "./venueBatch";
import { VenueSetSwitch } from "./venueSets";
import { VenueScreens, type ScreensJson } from "./venueScreens";
import { VenueActivations } from "./venueActivations";
import { humanBoneName, itemAssetId, itemsAt, prepareItem, type ItemTable, type ItemsJson } from "./items";
import { BUILTIN_UNLIT_TEXTURE, TvScreens, imagesAt, placeProp, prepareProp, propAssetId, venueHasProp, type PropEntry, type PropsJson } from "./props";
import { CROSS_SHADOW_TEXTURE, CrossShadow, CrossShadowKit, MetaballShadow, footShadowOn, type FootShadow } from "./footShadow";
import { broadcastPose, programCamera, type CameraJson, type CameraPose } from "./broadcastCamera";
import { BroadcastTargetCamera, IdolCamera, IdolCameraInput, focusable, type FocusTarget } from "./idolCamera";
import { FixedCamera, stageCameras, type FixedView } from "./fixedCamera";
import { TimelineCameraPlayer, lookRotation, type TimelineCameraJson } from "./timelineCamera";
import { PathRecorder, type KeyClip } from "./myCamera";
import { TimedAssets, wallSecondsAt, type TimedJson } from "./timedAssets";
import { TimelineProps, type TimelinePropsJson } from "./timelineProps";
import { TimelineEffects, VenueEffects, type EffectsJson, type EffectsTimelineJson } from "./timelineEffects";
import { Audience, AudienceTimeline, type AudienceJson, type AudienceStageJson } from "./audience";
import { borrowCanvas } from "./costumePreview";
import { isTouch } from "./touch";
import { AvatarGobos } from "./avatarGobos";

import { MEMBER_COLORS } from "./memberColors";
import { TextureCapper } from "./textureCap";
import { materialTextures, texturesBytes } from "../engine/perfInfo";
import { UPLOAD_BUDGET_MS, warmUp } from "../engine/gpuWarmup";
import { characterOf, expressionRemap, faceOf, outfitOf, rigKey, type Cast } from "./wardrobe";
import { attachCastSwap, type CastSwap } from "../engine/castSwap/castSwap";
import { PjskHumanoid, loadPjskAvatar } from "./pjskHumanoid";
import { loadPjskCatalog } from "../castSwapStore";
export { MEMBER_COLORS };

export type CameraPreset = "front" | "back" | "left" | "right" | "top";


/**
 * Materials (one per submesh) of each renderer in a venue GLB, by scene path (export_live_stage.py):
 * paths from the glTF node names (GLTFLoader renames duplicates, so they come from parser.json),
 * static-batched renderers from their extras.renderer. `nodes`, if given, gets each renderer node's path.
 */
function venuePaths(gltf: GLTF, nodes?: Map<THREE.Object3D, string>): Map<string, THREE.Material[]> {
  const json = gltf.parser.json as { nodes: { name?: string }[] };
  const assoc = gltf.parser.associations;
  const nodeName = (o: THREE.Object3D): string | null => {
    const a = assoc.get(o) as { nodes?: number } | undefined;
    return a?.nodes !== undefined ? (json.nodes[a.nodes].name ?? "") : null;
  };
  const materials = (o: THREE.Object3D): THREE.Material[] =>
    (o as THREE.Mesh).isMesh
      ? [(o as THREE.Mesh).material as THREE.Material]
      : o.children // a multi-primitive mesh: one child Mesh per primitive
          .filter((c) => (c as THREE.Mesh).isMesh && nodeName(c) === null)
          .map((c) => (c as THREE.Mesh).material as THREE.Material);
  const out = new Map<string, THREE.Material[]>();
  const visit = (o: THREE.Object3D, path: string) => {
    for (const c of o.children) {
      const n = nodeName(c);
      if (n === null) continue;
      const p = path ? `${path}/${n}` : n;
      const m = materials(c);
      if (c.userData.renderer) out.set(c.userData.renderer, m);
      else if (m.length) out.set(p, m);
      nodes?.set(c, c.userData.renderer ? c.userData.renderer : p);
      visit(c, p);
    }
  };
  for (const root of gltf.scene.children) visit(root, ""); // the root node (the stage id) isn't in the paths
  return out;
}

export interface StageDiagnostics {
  motion: ChunkCacheStats;
  lip: ChunkCacheStats;
  sub: ChunkCacheStats;
  /** Costume models loaded (lowMemory frees idle ones). */
  rigs: number;
  /**
   * Their textures' estimated GPU memory (MB). This, not the JS heap, is what runs a phone out of
   * memory: about 100–200 MB per costume as exported, and no browser reports GPU memory to pages.
   */
  textureMB: number;
  /** Largest costume texture side for new loads (0 = as exported). */
  textureCap: number;
  /** Costumes loaded with the game's ASTC textures (the rest as decoded RGBA). */
  astcRigs: number;
  rigsFreed: number;
  lowMemory: boolean;
  /** three.js resources uploaded to the GPU. */
  geometries: number;
  textures: number;
  drawCalls: number;
  canvas: string;
  venue: boolean;
  /** Venue renderers drawn by batches (venueBatch.ts), and how many batches. */
  venueBatched: { batched: number; batches: number };
  /** Venue materials not drawn because their shader isn't ported: shader -> material count. */
  venueHidden: Record<string, number>;
  /** cullMembers is on, and what it skipped in the last view drawn. */
  culled: { members: number; outlines: number } | null;
}

/** A worn key's model as LiveStage.buildModel assembles it. */
export interface BuiltModel {
  model: THREE.Object3D;
  astc: boolean;
  looks: LookMesh[];
  slots: MemberMaterialSlot[];
  copyFaceBones: (() => void) | null;
  /** The FaceBonesCopier pairs copyFaceBones was made from (a clone makes its own copier from them). */
  facePairs: FaceBonePairs | null;
  /** The costume whose face it shows: the grafted head's, or the outfit's. */
  faceCostume: string;
  face: FaceJson | null;
  cloth: CostumeCloth | null;
}

/** A worn key's model for the costume picker's preview (LiveStage.previewModel), outside the stage's scene. */
export interface PreviewModel {
  model: THREE.Object3D;
  face: FaceJson | null;
  copyFaceBones: (() => void) | null;
  faceCostume: string;
  /**
   * Her drawn meshes with the exported glTF materials they take their cut-out from (texture alpha, alpha test), for
   * a flat silhouette that keeps hair tips and lace their shape (none for the outline passes: drawn solid).
   */
  cutouts: { mesh: THREE.Mesh; src: THREE.Material[]; array: boolean }[];
  /** Release what only the preview uses (a clone of a stage rig shares the rest with it). */
  free: () => void;
  /** The game's SubBoneController for the story motions it plays (the stream's helper bones aren't there). */
  subBones: (() => void) | null;
  /** Her face each frame, where `face` is null: the story reader's EmotionHandler (smile, blinks). */
  animateFace?: (dt: number) => void;
}

interface Rig {
  costume: string;
  facePairs: FaceBonePairs | null;
  /** The costume whose face it shows: the grafted head's (wardrobe.faceOf), or the outfit's if that failed. */
  faceCostume: string;
  solver: HumanoidSolver;
  model: THREE.Object3D | null;
  loading: boolean;
  nodes: (THREE.Object3D | null)[];
  /**
   * The game's FaceBonesCopier (createFaceBonesCopier, faceBonePairs): the face rig's spine takes the
   * body's UpperChest world pose, its neck, head and eyes the body's local rotations. null without a
   * face rig to copy onto (or without the pairs the export records).
   */
  copyFaceBones: (() => void) | null;
  /** Expression/lip/blink driver, when the costume has a face rig export. */
  face: FaceRig | null;
  /** The face is at rest (FaceRig.rest) because the `faces` option stopped animating it. */
  faceResting?: boolean;
  /**
   * Another character's recorded expressions on this face: their expression indices -> this face's
   * (wardrobe.expressionRemap), for the source costume `from`; null while its face JSON loads.
   */
  remap?: { from: string; table: Int16Array | null };
  /** Helper bones driven by the packet's sub-bone transforms (packet order). */
  sub: { move: (THREE.Object3D | null)[]; rotate: (THREE.Object3D | null)[] };
  /** The helper bones' rest transforms, restored while no sub-bone sample is available. */
  subRest: { move: (THREE.Vector3 | null)[]; rotate: (THREE.Quaternion | null)[] };
  /** The game's SubBoneController, when the stream has no helper bones (createSubBoneController). */
  subBones: (() => void) | null;
  /** Secondary hair/ribbon/skirt physics (UTJ SpringBone or PBD MagicaCloth). */
  cloth: CostumeCloth | null;
  /** Stream time of the last cloth step (NaN before first step or after toggle off). */
  lastClothT: number;
  /** Both material sets of every mesh (costume / plain colour), switched by setLook. */
  looks: LookMesh[];
  lookKey: string;
  /** The game materials' Unity slots (costumes exported with extras.unity), for the avatar tracks. */
  slots: MemberMaterialSlot[];
  /** The uniforms each avatar track writes on this rig (bindAvatarTrack), worked out once. */
  trackBindings: Map<RendererTrack, AvatarBinding[]>;
  /** performance.now() when last drawn or needed (lowMemory frees rigs unused for a while). */
  lastUsed: number;
  /** Estimated GPU bytes of the model's textures (width × height × 4, + mipmaps), worked out on load. */
  textureBytes: number;
  /** Loaded from <id>_astc.glb: the game's own ASTC textures (export_astc.py). */
  astc: boolean;
  /**
   * Drawn at least once, so its textures, buffers and programs are on the GPU. cullMembers never skips
   * a rig before that: a costume that loaded out of view would upload all at once (~250 ms for eight)
   * on the frame she comes into view.
   */
  warm?: boolean;
  /** The inverse of the hips' parents' rest transform (applyPose), null when it's the identity; undefined until measured. */
  hipsParentInv?: THREE.Matrix4 | null;
  /** A Project Sekai stand-in drawn in her place (setPjskCast), the model it was asked for, and the stream time of
   * its last spring-bone step. */
  pjsk?: CastSwap | null;
  pjskWanted?: string | null;
  pjskT?: number;
  /** The stand-in posed on its own Avatar (when its avatar file exists), and this frame's stream sample for it. */
  pjskHumanoid?: PjskHumanoid | null;
  pjskFrame?: { muscles: Float32Array; bodyPos: Vec3; rootQ: Quat; performer: { solver: HumanoidSolver; pose: Pose; rootT: Vec3 } } | null;
}

interface LookMesh {
  mesh: THREE.Mesh;
  array: boolean;
  costume: THREE.Material[];
  plain: THREE.Material[];
  /** The exported glTF materials the look takes its cut-out from (texture alpha, alpha test). */
  exported: THREE.Material[];
  /** The game's Outline pass (memberToon.ts), drawn only with the costume look. */
  outline: THREE.Mesh | null;
  /** Whether the look draws its outline (setLook); prepareView may still drop it per view (cullMembers). */
  outlineOn?: boolean;
  /** Draw order among the member's meshes (the game's render queue; 0 for MeshToon looks). */
  order: number;
  /** The game material's per-draw object-space binding, detached while the plain look is on. */
  objectSpace: THREE.Object3D["onBeforeRender"] | null;
}

/**
 * Phones and tablets (a touch screen): the viewer used to load every costume of the live in the
 * background and keep them all, 22 for Bloom Garden Party, most of an iPhone tab's memory before any
 * scrubbing. With lowMemory it loads only the costumes needed around the playhead (update() already
 * starts those), shrinks their textures to TEXTURE_CAP_PX (textureCap.ts), and frees a costume's
 * geometry, materials and textures once it hasn't been needed for RIG_IDLE_MS (a member off stage and
 * not coming back within RIG_LOOKAHEAD_S doesn't need hers), checked every RIG_SWEEP_MS.
 */
const RIG_IDLE_MS = 30_000;
/** A costume starts loading this long before it's worn (a member coming on stage, a costume change). */
const RIG_LOOKAHEAD_S = 15;

export { isTouch };
const RIG_SWEEP_MS = 5_000;
/**
 * Largest costume texture side on phones. The fes sweep's worst song (whole cast, mid costume change)
 * needs about 1.6 GB of textures as exported (2048 px), 1.2 GB at 1024 and 320 MB at 512.
 */
const TEXTURE_CAP_PX = 512;

type MaterialSlot = THREE.Material | THREE.Material[] | null | undefined;

const materialList = (mat: MaterialSlot): THREE.Material[] => (Array.isArray(mat) ? mat : mat ? [mat] : []);

/** Estimated GPU bytes of the textures a costume's materials (both looks) use (perfInfo.texturesBytes). */
function textureBytes(model: THREE.Object3D, looks: LookMesh[]): number {
  const textures = new Set<THREE.Texture>();
  const add = (mat: MaterialSlot) => {
    for (const x of materialList(mat)) for (const tex of materialTextures(x)) textures.add(tex);
  };
  model.traverse((o) => add((o as THREE.Mesh).isMesh ? (o as THREE.Mesh).material : null));
  for (const l of looks) {
    add(l.costume);
    add(l.plain);
  }
  return texturesBytes(textures);
}


/**
 * With faces "near", a member's face is animated only while her head (~FACE_HEAD m) spans at least
 * this many CSS pixels in a view; the others rest on the normal expression. In the default 12 m
 * front view of an ~800 px canvas a head is ~30 px, so the lineup stays animated; small windows and
 * far cameras drop the faces nobody can read.
 */
const FACE_MIN_PX = 20;
const FACE_HEAD = 0.25;
const TMP_SIZE = new THREE.Vector2();

/**
 * cullMembers: a member's bounds are her solved joints' sphere plus this much for what the joints
 * don't reach (the top of her head and hair, a flared skirt, fingertips, a held mic or fan).
 */
const MEMBER_MARGIN = 0.4;
/** cullMembers: below this height on screen (CSS px) a member's outline pass is dropped. */
const OUTLINE_MIN_PX = 60;
/** The top of the head above the head joint (m), for a member's height on screen. */
const HEAD_TOP = 0.15;
/** Scrub LOD (LiveStage.scrubbed): how long after a drag's last seek the cloth stays unsimulated. */
const SCRUB_HOLD_MS = 200;
/** frameMembers: room round the joints (m) for hair, a skirt and fingertips, and the share of the frame they fill. */
const FRAME_MARGIN = 0.12;
const FRAME_FILL = 0.9;
const TMP_FRUSTUM = new THREE.Frustum();
const TMP_PROJ = new THREE.Matrix4();
const TMP_BOX = new THREE.Box3();
const TMP_V = new THREE.Vector3();
const TMP_SPHERE = new THREE.Sphere();
const TMP_MAT = new THREE.Matrix4();

/**
 * FaceBonesCopier's pairs for a costume (createFaceBonesCopier): the ones export_costume.py records from
 * the prefab's FaceBonesCopier (e.g. Kah_LEye on KahDeA_LEye; all 475 costumes have them, spine included),
 * as GLTFLoader names the nodes.
 */
function faceBonePairs(model: THREE.Object3D): FaceBonePairs {
  const name = THREE.PropertyBinding.sanitizeNodeName;
  const out: FaceBonePairs = {};
  for (const [k, [face, body]] of Object.entries(recordedPairs(model) ?? {}) as [keyof FaceBonePairs, [string, string]][]) {
    out[k] = [name(face), name(body)];
  }
  return out;
}

/**
 * The face copier for a costume, or null. Only with its spine pair: the face rig is beside the body, as the
 * prefab has it, and nothing else would bring it to the body.
 */
function liveFaceCopier(model: THREE.Object3D): { copy: () => void; pairs: FaceBonePairs } | null {
  const pairs = faceBonePairs(model);
  const spine = pairs.spine03;
  if (!spine || !model.getObjectByName(spine[0]) || !model.getObjectByName(spine[1])) return null;
  const copy = createFaceBonesCopier(model, pairs);
  return copy ? { copy, pairs } : null;
}

/** The toon shaders' light globals the songs' lighting tracks may change (lendRenderer puts them back). */
const LIGHT_GLOBALS = ["_MainLightPosition", "_MainLightColor", "unity_SHAr", "unity_SHAg", "unity_SHAb"];

/** The looks' meshes and outlines with the glTF materials they cut out by (PreviewModel.cutouts). */
function cutoutsOf(looks: LookMesh[]): PreviewModel["cutouts"] {
  return looks.flatMap((l) => [
    { mesh: l.mesh, src: l.exported, array: l.array },
    ...(l.outline ? [{ mesh: l.outline, src: [], array: false }] : []),
  ]);
}

interface Member {
  cid: number;
  name: string;
  /** The costume periods as recorded. */
  costumes: { from: number; costume: string; root: Vec3; rootRotation: Quat }[];
  /** The periods as drawn: the recorded ones, with the cast's costume in every period (setCast). */
  worn: Member["costumes"];
  /** The recorded performer whose motion, face and props drive her slot: cid itself unless the cast says. */
  source: number;
  visibility: { t: number; visible: boolean }[];
  /** On stage at the last update (from the recording's VisibleCommunicator). */
  onStage: boolean;
  rigs: Map<string, Promise<Rig | null>>;
  ready: Map<string, Rig>;
  /** Costumes whose avatar couldn't be loaded (drawn as nothing, not waited for). */
  failed: Set<string>;
  active: Rig | null;
  skeleton: THREE.LineSegments;
  hips: THREE.Vector3;
  /** Horizontal unit vector the body faces (three.js space). */
  facing: THREE.Vector3;
  visible: boolean;
  present: boolean;
  /** Drawn this frame (on stage, not hidden): prepareView leaves the others hidden. */
  drawn: boolean;
  /** Her solved pose at the last update (null while she isn't drawn), for the timeline camera's bone lookups. */
  pose: Pose | null;
  /** Where she is this frame (world space; radius 0 until worked out), and how tall, for cullMembers. */
  bounds: THREE.Sphere;
  height: number;
  /** The props she was holding at the last update, hidden when they aren't held any more. */
  heldItems: Set<THREE.Object3D>;
  /** Her foot shadow and its on/off commands (index.json footShadow; absent in older exports: no shadow). */
  shadow: FootShadow | null;
  shadowChanges?: [number, number][];
}

const UNLIT = /^(Face|Eye|Brow|EyeHi|EyeShadow|EyeLens)/i;
/** The viewer's own vertical field of view (the on-air camera brings the stream's). */
const DEFAULT_FOV = 32;
const SHADOW_POINTS = [0, 1, 2, 3, 4].map(() => new THREE.Vector3());
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _one = new THREE.Vector3(1, 1, 1);
const _mat = new THREE.Matrix4();
const _inv = new THREE.Matrix4();
/** Reflection through the x = 0 plane. */
const MIRROR_X = new THREE.Matrix4().makeScale(-1, 1, 1);
const HIDDEN_MESHES = /^(EyeLens|EyeShadow)$/;
/** Avatar root for indexes exported without costumes[].root: fes-20260330's spawns all carry this. */
const LEGACY_ROOT: Vec3 = [100, 0, 0];

export class LiveStage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(DEFAULT_FOV, 1, 0.05, 200);
  readonly controls: OrbitControls;
  readonly members = new Map<number, Member>();
  follow: number | null = null;
  /** Fan cam: the game's idol camera on `follow` (idolCamera.ts), instead of orbiting. */
  fanCamActive = false;
  /** The fan cam (the game's IdolTargetingCamera) and its gestures on the canvas. */
  private readonly idolCam = new IdolCamera();
  /** The venue's Arena and Stand views (fixedCamera.ts; null without its camera settings), and the one in use. */
  private readonly fixedCams: Record<FixedView, FixedCamera> | null;
  fixedView: FixedView | null = null;
  private idolInput: IdolCameraInput;
  /** The broadcast switcher's Target cameras by camera id, started when one comes on air. */
  private targetCams = new Map<number, BroadcastTargetCamera>();
  /** Draw members in one flat colour each instead of their costume textures. */
  plain = false;
  /** Unit vector (three.js space) from the stage towards the audience: members face +z at MC lineups. */
  audience = new THREE.Vector3(0, 0, 1);
  /** Mirror the view left-right (a dance mirror). */
  mirror = false;
  /** The free camera glides on after a drag (OrbitControls damping); off, it stops where the pointer lets go. */
  set cameraGlide(on: boolean) {
    if (!on) {
      // a glide under way stops here: undamped, update() would apply all that's left of it in one frame
      const c = this.controls as unknown as { _sphericalDelta: THREE.Spherical; _panOffset: THREE.Vector3 };
      c._sphericalDelta.set(0, 0, 0);
      c._panOffset.set(0, 0, 0);
    }
    this.controls.enableDamping = on;
  }
  /** Time (s) of the last update. */
  time = 0;

  private loader = new GLTFLoader();
  private ktx2 = new KTX2Loader();
  private lips: LipStore;
  private subs: SubBoneStore;
  /** Apply the packet's helper-bone transforms (toggle to compare). */
  subBones = true;
  cloth = true;
  private expressions: Record<string, ExpressionTrack> = {};
  /**
   * Viewer options that trade the game's detail for speed (LiveViewer's Quality presets).
   * movingLights: the moving lights in full, cones and string lights without the floor pools (no depth
   * pass), or off. faces: expressions, blinks and lip-sync for everyone, only for members
   * big enough on screen (FACE_MIN_PX), or nobody (the others rest on the normal expression).
   */
  movingLights: "full" | "beams" | "off" = "full";
  faces: "all" | "near" | "off" = "all";
  /**
   * Skip members outside a view (per view, so split and mirror keep theirs), and the outline pass of
   * members under OUTLINE_MIN_PX tall in it (LiveViewer's Light and Minimal).
   */
  cullMembers = false;
  /**
   * Compile and upload a costume, the venue and props before they're first drawn (engine/gpuWarmup.ts), so
   * their first frame doesn't stall. Off only to compare (window.__liveStage.gpuWarmup).
   */
  gpuWarmup = true;
  /**
   * ms of warm-up texture uploads per frame. LiveViewer lifts it to Infinity while its loading cover is up:
   * nothing plays then, so spreading the uploads over frames would only make the load longer.
   */
  uploadBudgetMs = UPLOAD_BUDGET_MS;
  /** Members skipped in the last frame drawn, over its views: outside one, and without outlines (diagnostics). */
  culled = { members: 0, outlines: 0 };
  private resolution = 1;
  private muscles = new Float32Array(MUSCLE_COUNT);
  /** Scratch for positionAt, which only needs the root. */
  private aheadPos: Vec3 = [0, 0, 0];
  private aheadRoot: Vec3 = [0, 0, 0];
  private gradient: THREE.DataTexture;
  /** Placeholder floor and grid, hidden while the venue model is shown. */
  private floor: THREE.Mesh;
  private grid: THREE.GridHelper;
  /** The venue model (index.stage), downloaded on first show. */
  private venue: THREE.Object3D | null = null;
  private venueRequested = false;
  /** The venue GLB's meshes, and the shared material each per-renderer copy was made from (venueBatch.ts). */
  private venueMeshes: THREE.Mesh[] = [];
  private venueSources = new WeakMap<THREE.Material, THREE.Material>();
  /** The venue's per-renderer copies by glTF material (one per Unity material: GLTFLoader may clone one for meshes
   *  with other attributes), for the timelines' shared tracks (stageLighting.ts RendererTrack.shared). */
  private venueByGltfMaterial = new Map<number, THREE.Material[]>();
  private venueGltfMaterial = new WeakMap<THREE.Material, number>();
  /** Venue renderers drawn by batches, and how many batches. */
  private venueBatched = { batched: 0, batches: 0 };
  /** Which of the venue's stage dressings the playing timeline shows (venueSets.ts), for venues with two. */
  private venueSets: VenueSetSwitch | null = null;
  /** The venue shaders' time (Unity's _TimeParameters.x): the playback time, so a paused frame stays put. */
  private venueClock: THREE.IUniform<number> = { value: 0 };
  /** The venue's realtime reflection probes (stages 01, 18), rendered by the viewer. */
  private realtimeProbes: RealtimeProbe[] = [];
  /** The decoded probe cubes (decodeProbeCube), freed with the stage. */
  private probeTargets: THREE.WebGLCubeRenderTarget[] = [];
  private probeDecodeTable: Promise<Record<string, Record<string, [number, number]>>> | null = null;

  /** live/stage/probe-decode.json (scripts/export_probe_decode.py): stage -> cubemap -> decode, for older GLBs. */
  private probeDecode(): Promise<Record<string, Record<string, [number, number]>>> {
    return (this.probeDecodeTable ??= fetch(`${this.assetBase}/stage/probe-decode.json`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { stages?: Record<string, Record<string, [number, number]>> } | null) => j?.stages ?? {})
      .catch(() => ({})));
  }
  /** Re-render the realtime probes before the next frame (venue loaded, lighting changed). */
  private probesDirty = false;
  private probesRenderedAt = 0;
  private probesCapturedAt = NaN;
  /** Venue materials left out because the viewer doesn't port their shader: shader -> material count. */
  private venueHidden: Record<string, number> = {};
  /** The venue's renderer materials by scene path, and the timelines' material lighting on them. */
  private venuePaths = new Map<string, THREE.Material[]>();
  /** The venue's reflection probes, whose intensity the timelines' probe tracks set (stageLighting.ts
   *  probeIntensity). Names can repeat (3d_stage_18). */
  private venueProbes: ReflectionProbe[] = [];
  private lighting: StageLighting | null = null;
  /** What the avatar tracks wrote into member materials, put back before each update. */
  private avatarWriter = new AvatarTrackWriter();
  /** The venue's moving lights (dmx.json): cue playback and its drawing on the venue's nodes. */
  private dmx: DmxEngine | null = null;
  private dmxRender: DmxRenderer | null = null;
  /** The Fes×LIVE foot shadows' texture, material and quad (footShadow.ts CrossShadow), shared by every member. */
  private crossShadowKit: CrossShadowKit | null = null;
  private dmxViewport = new THREE.Vector4();
  private venueSettled = false;
  /** Its lighting (renderers.json, dmx.json) has settled too and the venue is batched: it looks as it will. */
  private venueLit = false;
  private showStage = false;
  private disposed = false;
  private lastFrame = performance.now();
  /**
   * Render on demand: update(t) is the costly part (motion solve, faces, lighting tracks, DMX,
   * render), so the viewer only calls it while needsUpdate(t). That's every frame while playing;
   * while paused, only after something that changes the picture: a seek, the camera moving (orbit,
   * its damping glide, follow, fan-cam swing), a setting, or a load finishing.
   */
  private dirty = true;
  private drawnT = NaN;
  /** performance.now() until which the timeline counts as being dragged (scrubbed()). */
  private scrubUntil = 0;
  private drawnKey = "";
  /**
   * Draws the mirrored main view: the main camera's world matrix conjugated by the x mirror, looking
   * at the scene scaled by -1 in x. That gives the mirror image of the main view, and since every
   * object matrix is then mirrored, three flips triangle winding (culling, two-sided normals) itself.
   */
  private readonly mirrorCamera = new THREE.PerspectiveCamera();
  /**
   * The venue's bloom (bloom.ts), on while the venue is shown: its InspixBloomVolume lives in the
   * venue scene, and without it the game's volume stack has intensity 0 and the pass draws nothing.
   * Set false to compare. One per view (main, back).
   */
  bloom = true;
  /** Does the venue scene have a bloom volume (stage GLB scenes[0].extras.bloom, false if not)? The With×MEETS rooms don't. */
  private venueBloom = true;
  private readonly bloomSupported: boolean;
  /** The bloom scene target's format and MSAA samples (InspixBloom.target). */
  private readonly bloomTarget: { samples: number; noAlpha: boolean };
  private bloomPass: InspixBloom | null = null;
  /** The props each member is given in the recording (items.json), and the props' records. */
  private items: ItemsJson["members"] = {};
  private itemTable: ItemTable["items"] = {};
  /** The venue's time-driven objects (loadTimed), once loaded. */
  private timed: TimedAssets | null = null;
  /** The timelines' particle effects (effects.json: confetti, ribbons, sparks, floor gobos), once loaded. */
  private effects: TimelineEffects | null = null;
  /** The video the timelines play on the venue's screens (venueScreens.ts), once loaded. */
  private screens: VenueScreens | null = null;
  /** The clock as the viewer last saw it: the screens' video plays along (set before each update). */
  playback = { playing: false, rate: 1 };
  /** The venue scene's own particles (live/stage-fx/<stage>.json: motes, clouds, snow), once loaded. */
  private venueFx: VenueEffects | null = null;
  /** The timelines' ActivationTracks on venue objects (venueActivations.ts), once the venue and its lighting are in. */
  private venueActs: VenueActivations | null = null;
  /** The DMX fixtures' scene paths (dmx.json): their parts' activations are dmx.ts's. */
  private dmxFixturePaths: string[] = [];
  /** The timeline prefabs' own meshes and the venue objects stored inactive (timelineProps.ts), once loaded. */
  private timelineProps: TimelineProps | null = null;
  /** renderers.json, kept for the activations (built after batching). */
  private renderersData: RenderersJson | null = null;
  /** The venue's crowd (audience.ts), once loaded, and its timeline tracks (the live's audience.json). */
  private crowdModel: Audience | null = null;
  private crowdTracks: AudienceTimeline | null = null;
  private showCrowd = true;
  /** Draw the crowd where the venue has one (the quality menu's choice). */
  get crowd() {
    return this.showCrowd;
  }
  set crowd(on: boolean) {
    if (on === this.showCrowd) return;
    this.showCrowd = on;
    this.invalidate(); // a paused frame redraws with or without it
  }
  /** The timelines' light patterns on the members (avatarGobos.ts), with the effects. */
  private gobos: AvatarGobos | null = null;
  /** Optional Photo Studio lighting override (direction in glTF space + RGB tint). */
  private photoLight: { dir: [number, number, number]; color: [number, number, number] } | null = null;
  /** Optional Photo Studio gaze override (applied to eye bones during renderOnce / update). */
  private photoGaze: { mode: "recorded" | "camera" | "front"; cid: number | null } = { mode: "recorded", cid: null };
  /** Optional Photo Studio expression override per member cid. */
  private photoExpr = new Map<number, string>();
  /** When true, render() skips bloom even if enabled (multi-tile screenshots avoid tile-edge bloom seams). */
  private suppressBloom = false;
  private onAir = false;
  private cameraTrack: CameraJson | null = null;
  /** The song timelines' cameras (index.json timelineCameras), shown on air while the switcher is on Timeline. */
  private timelineCams: TimelineCameraPlayer | null = null;
  /**
   * My camera (myCamera.ts): the viewer plays the user's camera work, compiled into a song camera timeline and played
   * by its own TimelineCameraPlayer on video time. While recording, the free camera has the view and is sampled.
   */
  private myCam = false;
  private readonly myCamPlayer = new TimelineCameraPlayer(null, () => this.invalidate()); // never fetches
  private myCamRecorder: PathRecorder | null = null;
  /** A My camera clip set the view at the last update (so its fov goes back to the viewer's when none does). */
  private myCamShown = false;
  /**
   * Framing: paused, the visitor dragged the view, so it's theirs (to Add key or Update a key) until the clock moves
   * again (play, a seek), when the camera goes back to the work. The time it was taken at.
   */
  private myCamFreeAt: number | null = null;
  /** Members' bone positions (Unity world) for this frame, worked out on demand for the aimed lights and timeline camera. */
  private boneCache = new Map<number, Vec3[] | null>();
  /** What the aimed lights read from the stage (DmxEngine.aim), and boneWorldAt's muscle buffer. */
  private lookAtEnv: LookAtEnv = {
    bone: (cid, bone, t) => this.boneWorldAt(cid, bone, t),
    node: (pid) => this.dmxRender?.nodePose(pid) ?? null,
  };
  private aimMuscles = new Float32Array(MUSCLE_COUNT);
  /** The venue's bounds when it is a room (see setCamera), and the last camera preset chosen. */
  private roomBox: THREE.Box3 | null = null;
  private lastPreset: CameraPreset = "front";
  /** The user orbited since the last preset (a room loading late then leaves the view alone). */
  private cameraTouched = false;
  /** A With×MEETS room's props (props.json): each spawn's prefab root, placed under the venue. */
  private roomProps: {
    entry: PropEntry; root: THREE.Object3D; rest: { position: THREE.Vector3; quaternion: THREE.Quaternion }; screens: TvScreens | null;
  }[] = [];
  /** One placed holder per member and prop id ("cid:item"), its model added once loaded. */
  private itemHolders = new Map<string, THREE.Object3D>();
  /** Avatar and face JSONs per costume (small; shared by every member who wears or performs in it). */
  private avatars = new Map<string, Promise<AvatarJson>>();
  private faceJsons = new Map<string, Promise<FaceJson | null>>();
  private clothJsons = new Map<string, Promise<CostumeClothJson | null>>();
  /** Avatar humanScale per costume, once its avatar JSON has loaded (see stageRoot). */
  private humanScales = new Map<string, number>();
  /** Face JSONs that have loaded (null: the costume has none), for remapping expressions. */
  private faceReady = new Map<string, FaceJson | null>();
  /** Scratch for a reassigned slot's own position. */
  private slotPos: Vec3 = [0, 0, 0];
  /** Load costumes only as needed and free idle ones (phones/tablets; see RIG_IDLE_MS). */
  readonly lowMemory = isTouch();
  private lastRigSweep = 0;
  /** Costumes freed so far (lowMemory), for the debug overlay. */
  freedRigs = 0;
  /** Largest costume texture side (0 = as exported). */
  readonly textureCap = this.lowMemory ? TEXTURE_CAP_PX : 0;
  /**
   * Load costumes' ASTC versions (<id>_astc.glb: the game's own compressed textures, ~22 MB of GPU memory
   * per costume instead of 100-200 MB decoded) where the GPU has ASTC: iPhones, Android, Apple Silicon.
   * Elsewhere, or for a costume without one, <id>.glb. `?astc=0` turns it off to compare.
   */
  useAstc: boolean;
  private capper: TextureCapper | null = null;
  /** Costume GLBs and avatars: the story reader's folder (one export for both viewers). */
  private readonly costumeBase = assetUrl("/assets/3d/costume");

  constructor(
    private container: HTMLElement,
    private store: ChunkStore,
    private index: LiveIndex,
    private assetBase: string,
    private liveBase: string,
  ) {
    const fixed = stageCameras(index.stage);
    this.fixedCams = fixed ? { arena: new FixedCamera(fixed.arena), stand: new FixedCamera(fixed.stand) } : null;
    this.lips = new LipStore(liveBase, index.chunkSeconds);
    this.subs = new SubBoneStore(liveBase, index.chunkSeconds);
    fetch(`${liveBase}/expressions.json`)
      .then((r) => (r.ok ? r.json() : {}))
      .then((e) => {
        this.expressions = e;
        this.invalidate();
      })
      .catch(() => undefined);
    // both optional: lives exported before items.json, or a store without the props
    fetch(`${liveBase}/items.json`)
      .then((r) => (r.ok ? (r.json() as Promise<ItemsJson>) : null))
      .then((j) => {
        if (j) this.items = j.members;
        this.invalidate();
      })
      .catch(() => undefined);
    if (index.timelineCameras?.length) this.timelineCams = new TimelineCameraPlayer(liveBase, () => this.invalidate());
    if (index.camera) {
      fetch(`${liveBase}/camera.json`)
        .then((r) => (r.ok ? (r.json() as Promise<CameraJson>) : null))
        .then((j) => {
          this.cameraTrack = j;
          this.invalidate();
        })
        .catch(() => undefined);
    }
    fetch(`${assetBase}/item/items.json`)
      .then((r) => (r.ok ? (r.json() as Promise<ItemTable>) : null))
      .then((j) => {
        if (j) this.itemTable = j.items;
        this.invalidate();
      })
      .catch(() => undefined);
    // No alpha in the frame, as in the game: the Fes view renders into B10G11R11_UFloatPack32 targets
    // (docs/live-viewer.md, Bloom), so the alpha its opaque shaders write (the crowd's atlas alpha, outline edges)
    // is dropped and blending that reads the destination alpha gets 1. three.js asks for an alpha canvas whatever
    // its `alpha` option says (r170), which showed the page through those pixels, so the context is made here
    // with alpha: false and otherwise three r170's attributes; the bloom's scene target has no alpha either where
    // the driver allows (bloom.ts)
    const canvas = document.createElement("canvas");
    canvas.addEventListener("webglcontextcreationerror", (e) => console.warn("[live] WebGL:", (e as WebGLContextEvent).statusMessage), { once: true });
    const context = canvas.getContext("webgl2", {
      alpha: false, depth: true, antialias: true,
      stencil: true, // the game's toon materials use it (brows and eyes show through the fringe)
      preserveDrawingBuffer: false, powerPreference: "default", failIfMajorPerformanceCaveat: false,
    });
    if (!context) throw new Error("Error creating WebGL context."); // what three throws when it can't make one
    this.renderer = new THREE.WebGLRenderer({ canvas, context });
    useLiveLighting();
    this.renderer.setPixelRatio(this.pixelRatio());
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // the ASTC costumes are raw-format KTX2 (no Basis transcoder needed)
    this.loader.setKTX2Loader(this.ktx2.detectSupport(this.renderer));
    this.useAstc = this.renderer.extensions.has("WEBGL_compressed_texture_astc");
    this.bloomSupported = InspixBloom.supported(this.renderer);
    this.bloomTarget = this.bloomSupported ? InspixBloom.target(this.renderer) : { samples: 0, noAlpha: false }; // once, while the context is new
    this.mirrorCamera.matrixAutoUpdate = false;
    this.mirrorCamera.matrixWorldAutoUpdate = false;
    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.display = "block";
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    // the idol camera's gestures drive it or the Arena / Stand view; neither while the costume picker has the canvas
    this.idolInput = new IdolCameraInput(
      this.renderer.domElement,
      () => (this.lent ? null : this.fanCamActive ? this.idolCam : this.fixedView ? (this.fixedCams?.[this.fixedView] ?? null) : null),
      () => this.invalidate(),
    );
    this.controls.enableDamping = true;
    this.controls.target.set(0, 1.0, 0);
    this.controls.addEventListener("change", () => this.invalidate());
    this.controls.addEventListener("start", () => {
      this.cameraTouched = true; // the user grabbed the view
      if (this.myCam && !this.myCamRecorder && !this.playback.playing) {
        this.myCamFreeAt = this.time; // My camera: framing
        this.camera.up.set(0, 1, 0); // orbit about world up, as the free camera does (a pose's tilted up would roll it)
      }
    });

    this.scene.background = new THREE.Color("#10131b");
    // Scene lights for the plain look and costumes exported without their Unity materials; the
    // game's toon materials take ChLight (and no ambient) from memberToon.ts instead.
    this.scene.add(new THREE.HemisphereLight("#ffffff", "#2a2f3d", 1.4));
    const sun = new THREE.DirectionalLight("#ffffff", 1.6);
    sun.position.set(3, 8, 6);
    this.scene.add(sun);
    this.floor = new THREE.Mesh(new THREE.CircleGeometry(14, 64), new THREE.MeshBasicMaterial({ color: "#1b2030" }));
    this.floor.rotation.x = -Math.PI / 2;
    this.scene.add(this.floor);
    this.grid = new THREE.GridHelper(28, 28, "#3a4258", "#262c3c");
    (this.grid.material as THREE.Material).transparent = true;
    (this.grid.material as THREE.Material).opacity = 0.6;
    this.scene.add(this.grid);

    const g = new Uint8Array([90, 90, 90, 255, 255, 255, 255, 255]);
    this.gradient = new THREE.DataTexture(g, 2, 1, THREE.RGBAFormat);
    this.gradient.magFilter = THREE.NearestFilter;
    this.gradient.minFilter = THREE.NearestFilter;
    this.gradient.needsUpdate = true;

    // FootShadowManipulator's shadow: CrossShadow in a Fes×LIVE (it has the concert's timelines), MetaballShadow
    // in a With×MEETS (footShadow.ts)
    const newShadow = (): FootShadow => {
      if (!index.timelines?.length) return new MetaballShadow();
      this.crossShadowKit ??= new CrossShadowKit(`${assetBase}/${CROSS_SHADOW_TEXTURE}`, () => this.invalidate());
      return new CrossShadow(this.crossShadowKit);
    };
    for (const m of index.members) {
      const color = new THREE.Color(MEMBER_COLORS[m.characterId] ?? "#ffffff");
      const skeleton = new THREE.LineSegments(
        new THREE.BufferGeometry(),
        new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true }),
      );
      skeleton.renderOrder = 1000; // over the members
      this.scene.add(skeleton);
      // the recording's FootShadowManipulator (exports before it was decoded have none: no shadow)
      const shadow = m.footShadow ? newShadow() : null;
      if (shadow) this.scene.add(shadow.object);
      const costumes = m.costumes.map((c) => ({ ...c, root: c.root ?? LEGACY_ROOT, rootRotation: c.rootRotation ?? [0, 0, 0, 1] as Quat }));
      this.members.set(m.characterId, {
        cid: m.characterId, name: m.name, costumes, worn: costumes, source: m.characterId,
        visibility: m.visibility ?? [], onStage: true, rigs: new Map(), ready: new Map(), failed: new Set(),
        active: null, skeleton, hips: new THREE.Vector3(), facing: new THREE.Vector3(0, 0, 1),
        visible: true, present: false, drawn: false, pose: null, bounds: new THREE.Sphere(new THREE.Vector3(), 0), height: 0, heldItems: new Set(),
        shadow, shadowChanges: m.footShadow,
      });
    }
    this.resize();
    this.setCamera("front");
  }

  dispose() {
    for (const r of this.realtimeProbes) r.dispose();
    this.realtimeProbes = [];
    for (const t of this.probeTargets) t.dispose();
    this.idolInput.dispose();
    this.disposed = true;
    this.controls.dispose();
    this.bloomPass?.dispose();
    this.capper?.dispose();
    this.ktx2.dispose();
    this.crossShadowKit?.dispose();
    for (const m of this.members.values()) {
      m.shadow?.dispose();
      for (const rig of m.ready.values()) rig.cloth?.dispose();
    }
    this.timed?.dispose();
    this.timelineProps?.dispose();
    this.effects?.dispose();
    this.screens?.dispose();
    this.venueFx?.dispose();
    this.crowdModel?.dispose();
    this.gobos?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  private pixelRatio(): number {
    return Math.min(window.devicePixelRatio, 2) * this.resolution;
  }

  /** Render at a fraction of the screen's resolution (1 = full). */
  setResolution(scale: number) {
    if (scale === this.resolution) return;
    this.resolution = scale;
    this.renderer.setPixelRatio(this.pixelRatio());
    this.resize();
  }

  resize() {
    if (this.lent) return; // the costume picker's preview has the canvas; release() resizes it back
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = "100%";
    this.renderer.domElement.style.height = "100%";
    this.layout();
    // setSize clears the canvas; redraw now so a capped frame rate doesn't show it blank
    if (!this.disposed && this.time) this.render();
    this.invalidate();
  }

  /** The view in CSS pixels: the whole canvas. Sets the camera's aspect and projection (every frame). */
  private layout(): { w: number; h: number } {
    const { x: w, y: h } = this.renderer.getSize(new THREE.Vector2());
    if (!this.camera.view?.enabled) {
      this.camera.aspect = Math.max(1, w) / Math.max(1, h);
    }
    this.camera.updateProjectionMatrix();
    return { w, h };
  }

  /** Draw the current posed scene once without advancing time (screenshots, Photo Studio). */
  renderOnce(opts?: { suppressBloom?: boolean }) {
    const prev = this.suppressBloom;
    if (opts?.suppressBloom !== undefined) this.suppressBloom = opts.suppressBloom;
    try {
      this.render();
    } finally {
      this.suppressBloom = prev;
    }
  }

  /** Current camera snapshot for Photo Studio bookmarks and restore. */
  getCameraSnapshot(): { position: [number, number, number]; target: [number, number, number]; fov: number } {
    return {
      position: this.camera.position.toArray() as [number, number, number],
      target: this.controls.target.toArray() as [number, number, number],
      fov: this.camera.fov,
    };
  }

  /** Recall a camera snapshot (hands control back to free orbit if onAir/fixed/fanCam/following were active). */
  setCameraSnapshot(snap: { position: [number, number, number]; target: [number, number, number]; fov: number }) {
    if (this.onAir) this.setOnAir(false);
    this.leaveMyCamera();
    if (this.fixedView) this.setFixedView(null);
    if (this.fanCamActive) this.fanCam(null);
    this.follow = null; // or following her would drag the shot back to her
    this.camera.position.set(snap.position[0], snap.position[1], snap.position[2]);
    this.controls.target.set(snap.target[0], snap.target[1], snap.target[2]);
    this.camera.up.set(0, 1, 0);
    this.camera.fov = snap.fov;
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.invalidate();
  }

  /**
   * Photo Studio's Subject: aim the free camera at members `cids` (every visible one when empty) as posed this frame,
   * looking from where it looks now and as close as fits them in `frame`, the part of the canvas the shot keeps (its
   * crop, as fractions of the width and height). False when none of them is drawn.
   */
  frameMembers(cids: number[], frame = { w: 1, h: 1 }): boolean {
    if (!(frame.w > 0 && frame.h > 0)) frame = { w: 1, h: 1 }; // a crop not measured yet
    const box = new THREE.Box3();
    for (const m of this.members.values()) {
      if (!m.visible || !m.present || !m.active?.model || !m.pose) continue;
      if (cids.length && !cids.includes(m.cid)) continue;
      this.jointBox(m.active, m.pose, box);
    }
    if (box.isEmpty()) return false;
    box.max.y += HEAD_TOP;
    box.expandByScalar(FRAME_MARGIN);
    const center = box.getCenter(new THREE.Vector3());
    const forward = new THREE.Vector3().subVectors(this.controls.target, this.camera.position).normalize();
    const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0));
    if (right.lengthSq() < 1e-8) right.set(1, 0, 0); // looking straight down
    right.normalize();
    const up = new THREE.Vector3().crossVectors(right, forward);
    const tanV = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2) * frame.h * FRAME_FILL;
    const tanH = (tanV / frame.h) * this.camera.aspect * frame.w;
    // the distance from the centre that keeps every corner of the box inside the frame (a corner nearer the camera
    // than the centre needs more room)
    let dist = 0.5;
    for (let i = 0; i < 8; i++) {
      TMP_V.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(center);
      const depth = TMP_V.dot(forward);
      dist = Math.max(dist, Math.abs(TMP_V.dot(right)) / tanH - depth, Math.abs(TMP_V.dot(up)) / tanV - depth);
    }
    const position = center.clone().addScaledVector(forward, -dist);
    // backing off from a view that looks up would sink it under the floor: no lower than it is now, or 0.3 m
    position.y = Math.max(position.y, Math.min(this.camera.position.y, 0.3));
    const room = this.showStage && this.venue ? this.roomBox : null;
    if (room) this.pullIntoRoom(position, center, room);
    this.setCameraSnapshot({ position: position.toArray(), target: center.toArray(), fov: this.camera.fov });
    return true;
  }

  /** Override toon main light direction & tint (Photo Studio presets); null restores live lighting. */
  setPhotoLighting(preset: { dir: [number, number, number]; color: [number, number, number] } | null) {
    this.photoLight = preset;
    this.invalidate();
  }

  /** Override eye gaze in Photo Studio ("recorded" restores live eye pose). */
  setPhotoGaze(mode: "recorded" | "camera" | "front", cid: number | null = null) {
    this.photoGaze = { mode, cid };
    this.invalidate();
  }

  /** Temporarily override one member's facial expression key (Photo Studio expression sheet). */
  setPhotoExpression(cid: number, key: string | null) {
    if (key === null) this.photoExpr.delete(cid);
    else this.photoExpr.set(cid, key);
    const m = this.members.get(cid);
    const rig = m?.active;
    if (rig?.face) {
      if (key !== null) rig.face.applyKey(key);
      else this.invalidate();
    }
  }

  /** Visible members currently on stage, ordered by proximity to camera (for Photo Studio selectors). */
  getVisibleMembers(): { cid: number; name: string; hasFace: boolean; expressionKeys: string[] }[] {
    const camPos = this.camera.position;
    const out: { cid: number; name: string; hasFace: boolean; expressionKeys: string[]; dist: number }[] = [];
    for (const m of this.members.values()) {
      if (!m.visible || !m.present || !m.active?.model) continue;
      const dx = m.hips.x - camPos.x, dy = m.hips.y - camPos.y, dz = m.hips.z - camPos.z;
      const face = m.active.face;
      out.push({
        cid: m.cid,
        name: m.name,
        hasFace: !!face?.hasMorphs,
        expressionKeys: face ? Object.keys(face.face.face) : [],
        dist: dx * dx + dy * dy + dz * dz,
      });
    }
    out.sort((a, b) => a.dist - b.dist);
    return out.map(({ dist: _d, ...rest }) => rest);
  }

  private applyPhotoGazeOverride() {
    const { mode, cid } = this.photoGaze;
    if (mode === "recorded") return;
    const camPos = this.camera.position;
    const local = new THREE.Vector3();
    const head = new THREE.Vector3();
    const forward = new THREE.Vector3();
    const inv = new THREE.Matrix4();
    for (const m of this.members.values()) {
      if (!m.visible || !m.present || !m.active?.model) continue;
      if (cid !== null && m.cid !== cid) continue;
      const rig = m.active;
      if (!rig.model) continue;
      rig.model.updateWorldMatrix(true, true);
      const { av } = rig.solver;
      const eyes = (["LeftEye", "RightEye"] as const).map((k) => ({ idx: av.bones[k], node: rig.nodes[av.bones[k] ?? -1] }));
      // "camera": the game's CharacterEyeController aimed at the camera (eyeLookAt.ts), which leaves the eyes
      // at rest while the camera is behind her face, and for a character it has no limits for (its zero default)
      const limits = EYE_LIMITS[characterOf(rig.faceCostume)];
      const headNode = rig.nodes[av.bones.Head ?? -1];
      let look = false;
      if (mode === "camera" && limits && headNode && eyes.every((e) => e.node?.parent)) {
        // the dummyHead: between the eyes' parents, facing the Head's +Y (the same in three's mirrored frames)
        head.setFromMatrixPosition(eyes[0].node!.parent!.matrixWorld);
        head.add(local.setFromMatrixPosition(eyes[1].node!.parent!.matrixWorld)).multiplyScalar(0.5);
        forward.setFromMatrixColumn(headNode.matrixWorld, 1).normalize();
        local.subVectors(camPos, head);
        look = inFrontOfFace([local.x, local.y, local.z], [forward.x, forward.y, forward.z]);
      }
      for (const [i, { idx, node: eye }] of eyes.entries()) {
        if (idx === undefined || !eye?.parent) continue;
        if (!look) {
          const rest = av.nodes[idx];
          if (rest) eye.quaternion.set(...toGltfQ(rest.r));
          continue;
        }
        // the camera in the eye's parent's frame (in Unity's: toGltfT is its own inverse), where the game's dummy
        // eye sits at the origin
        local.copy(camPos).applyMatrix4(inv.copy(eye.parent.matrixWorld).invert());
        eye.quaternion.set(...toGltfQ(eyeLookRotation(toGltfT([local.x, local.y, local.z]), limits!, i === 0)));
      }
      rig.copyFaceBones?.();
    }
  }

  /** Draw the frame, mirrored left-right when `mirror` (through mirrorCamera and a mirrored scene). */
  private render() {
    const { w, h } = this.layout();
    const bloom = !this.suppressBloom && this.bloom && this.venueBloom && this.bloomSupported && !!this.venue?.visible;
    if (!bloom && this.bloomPass) {
      // free the HDR targets (hundreds of MB at 4K) while unused
      this.bloomPass.dispose();
      this.bloomPass = null;
    }
    const draw = (cam: THREE.Camera) => {
      if (!bloom) return this.renderer.render(this.scene, cam);
      this.bloomPass ??= new InspixBloom(this.bloomTarget);
      this.bloomPass.render(this.renderer, this.scene, cam, w, h);
    };
    this.culled = { members: 0, outlines: 0 };
    // the camera isn't in the scene: OrbitControls leaves its world matrix a frame old, which the pools'
    // depth (its redraw check and inverse view) would read
    this.camera.updateMatrixWorld();
    if (this.effectsShown) {
      this.effects?.draw(this.camera); // the particles face the camera as it is now
      this.venueFx?.draw(this.camera);
    }
    this.renderer.setViewport(0, 0, w, h);
    this.prepareView(this.camera); // in unmirrored stage space: the mirror is applied below
    this.dmxViewport.set(0, 0, w, h);
    // Every renderer.render() works out all the world matrices again (~7,400 nodes with the venue, ~0.8 ms),
    // and a frame has more than one (the pools' depth pass, one per cull side). Posing is done by now, so
    // work them out once here and let every pass reuse them.
    const lightPos = toonGlobals._MainLightPosition.value as THREE.Vector4;
    const lightCol = toonGlobals._MainLightColor.value as THREE.Vector4;
    const savedLightPos = this.photoLight ? lightPos.clone() : null;
    const savedLightCol = this.photoLight ? lightCol.clone() : null;
    if (this.photoLight) {
      const [lx, ly, lz] = this.photoLight.dir;
      const len = Math.hypot(lx, ly, lz) || 1;
      lightPos.set(lx / len, ly / len, lz / len, 0);
      lightCol.set(this.photoLight.color[0], this.photoLight.color[1], this.photoLight.color[2], 1);
    }
    this.scene.matrixWorldAutoUpdate = false;
    try {
      if (!this.mirror) {
        this.updateWorld();
        if (this.venue?.visible) this.dmxRender?.beforeRender(this.renderer, this.scene, this.camera, this.dmxViewport);
        draw(this.camera);
        return;
      }
      const mc = this.mirrorCamera;
      mc.fov = this.camera.fov;
      mc.near = this.camera.near;
      mc.far = this.camera.far;
      mc.aspect = this.camera.aspect;
      if (this.camera.view?.enabled) {
        const v = this.camera.view;
        mc.setViewOffset(v.fullWidth, v.fullHeight, v.fullWidth - v.width - v.offsetX, v.offsetY, v.width, v.height);
      } else {
        mc.clearViewOffset();
      }
      mc.updateProjectionMatrix();
      mc.matrixWorld.copy(MIRROR_X).multiply(this.camera.matrixWorld).multiply(MIRROR_X);
      mc.matrixWorldInverse.copy(mc.matrixWorld).invert();
      // the toon shaders' light direction is a uniform, so mirror it with the scene
      lightPos.x = -lightPos.x;
      this.scene.scale.x = -1;
      try {
        this.updateWorld(); // the mirrored draw (and the decals' object space) needs the mirrored matrices
        if (this.venue?.visible) this.dmxRender?.beforeRender(this.renderer, this.scene, mc, this.dmxViewport);
        draw(mc);
      } finally {
        this.scene.scale.x = 1;
        lightPos.x = -lightPos.x;
        this.updateWorld(); // posing next frame reads world matrices
      }
    } finally {
      if (savedLightPos) lightPos.copy(savedLightPos);
      if (savedLightCol) lightCol.copy(savedLightCol);
      this.scene.matrixWorldAutoUpdate = true;
    }
  }

  /**
   * Work out the world matrices while render() has turned the renderer's own update off. The flag also
   * keeps updateMatrixWorld() from recomputing the scene's own matrix (the mirror's scale), so lift it:
   * inside render(), update the scene through this, never scene.updateMatrixWorld() directly.
   */
  private updateWorld() {
    this.scene.matrixWorldAutoUpdate = true;
    this.scene.updateMatrixWorld();
    this.scene.matrixWorldAutoUpdate = false;
  }

  /**
   * Per-view visibility: members outside this camera's view (cullMembers), and outlines too small to show.
   */
  private prepareView(cam: THREE.PerspectiveCamera) {
    const cull = this.cullMembers;
    if (cull) {
      TMP_FRUSTUM.setFromProjectionMatrix(TMP_PROJ.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    }
    const culled = this.culled; // summed over the frame's views (render resets it)
    for (const m of this.members.values()) {
      const model = m.active?.model;
      if (!model || !m.drawn) continue;
      const seen = !cull || !m.active!.warm || m.bounds.radius <= 0 || TMP_FRUSTUM.intersectsSphere(m.bounds);
      if (!seen) culled.members++;
      model.visible = seen;
      if (m.active!.pjsk) m.active!.pjsk.model.visible = seen;
      if (model.visible) m.active!.warm = true;
      // her outlines, unless she's too small in this view for them to show (or a PJSK stand-in is drawn instead)
      const thin = cull && model.visible && m.bounds.radius > 0 && this.pxTall(m.height, m.bounds.center, cam) < OUTLINE_MIN_PX;
      if (thin) culled.outlines++;
      const swapped = !!m.active!.pjsk;
      for (const l of m.active!.looks) if (l.outline) l.outline.visible = (l.outlineOn ?? true) && !thin && !swapped;
    }
  }

  /**
   * Fan cam: the game's idol camera on one member (idolCamera.ts IdolCamera, the player's LiveCameraType 4):
   * 5 m audience-side of her head, trailing her, with the game's drag / right-drag / wheel gestures
   * instead of orbiting. null turns it off.
   */
  fanCam(cid: number | null) {
    if (cid !== null && this.fixedView) this.fixedView = null;
    if (cid !== null) this.leaveMyCamera();
    this.follow = cid;
    this.fanCamActive = cid !== null;
    this.idolCam.reset(); // SetTargetIdol / Enable: the default framing
    this.idolInput.enabled = this.fanCamActive || this.fixedView !== null;
    this.controls.enabled = !this.fanCamActive && !this.onAir && !this.fixedView;
    if (!this.fanCamActive) {
      this.camera.fov = DEFAULT_FOV;
      this.camera.up.set(0, 1, 0);
      this.camera.updateProjectionMatrix();
      this.setCamera(this.lastPreset);
    }
    this.invalidate();
  }

  /** A member's head and hips in Unity world space for the game's cameras, or null while she isn't on stage. */
  private focusTarget(cid: number): FocusTarget | null {
    const m = this.members.get(cid);
    const head = this.boneWorld(cid, 10); // HumanBodyBones.Head
    return m?.present && head ? { head, hips: [-m.hips.x, m.hips.y, m.hips.z] } : null;
  }

  /**
   * Members the game's cameras can focus on now (IsFocusableChecker: on stage, hips inside the focus area), nearest the
   * stage's centre line first: who My camera's moves offer first (the others wait in the wings in some lives).
   */
  focusableMembers(): number[] {
    const out: { cid: number; x: number }[] = [];
    for (const m of this.members.values()) {
      const f = this.focusTarget(m.cid);
      if (focusable(f)) out.push({ cid: m.cid, x: Math.abs(f.hips[0]) });
    }
    return out.sort((a, b) => a.x - b.x).map((o) => o.cid);
  }

  /** The venue's fixed views the camera menu can offer: Arena and Stand, when its settings were exported. */
  get fixedViews(): FixedView[] {
    return this.fixedCams ? ["arena", "stand"] : [];
  }

  /**
   * The game's Arena view or Stand view (LiveCameraType 2 / 3, FesLiveFixedCamera): the venue's fixed camera,
   * reset to its default framing, which the idol camera's gestures turn, slide and zoom within its limits.
   * null hands the view back to the last preset.
   */
  setFixedView(view: FixedView | null) {
    if (view && !this.fixedCams) return;
    if (view) {
      if (this.onAir) this.setOnAir(false);
      this.leaveMyCamera();
      if (this.fanCamActive) {
        this.fanCamActive = false;
        this.follow = null;
      }
      this.fixedCams![view].reset(); // Enable → ResetToDefaultAngle
    }
    this.fixedView = view;
    this.idolInput.enabled = view !== null || this.fanCamActive;
    this.controls.enabled = !view && !this.fanCamActive && !this.onAir;
    if (!view) {
      this.camera.fov = DEFAULT_FOV;
      this.camera.up.set(0, 1, 0);
      this.camera.updateProjectionMatrix();
      this.setCamera(this.lastPreset);
    }
    this.invalidate();
  }

  /** The camera preset last chosen (what on air and the Arena / Stand view hand the view back to). */
  get preset(): CameraPreset {
    return this.lastPreset;
  }

  /** Pull camera position `pos` in along its line to `target` until it's inside the With×MEETS room's walls and ceiling. */
  private pullIntoRoom(pos: THREE.Vector3, target: THREE.Vector3, room: THREE.Box3) {
    const d = pos.clone().sub(target);
    let k = 1;
    for (const ax of ["x", "y", "z"] as const) {
      const lim = d[ax] > 0 ? room.max[ax] - 0.3 - target[ax] : room.min[ax] + 0.3 - target[ax];
      if (Math.abs(d[ax]) > 1e-6 && d[ax] * lim >= 0) k = Math.min(k, lim / d[ax]);
    }
    pos.copy(target).addScaledVector(d, Math.max(0.01, k)); // a floor only against a degenerate box
  }

  setCamera(preset: CameraPreset) {
    if (this.fixedView) {
      // a preset takes the view back from the Arena / Stand camera
      this.fixedView = null;
      this.idolInput.enabled = this.fanCamActive;
      this.controls.enabled = !this.fanCamActive && !this.onAir;
      this.camera.fov = DEFAULT_FOV;
      this.camera.up.set(0, 1, 0);
      this.camera.updateProjectionMatrix();
    }
    if (this.onAir) this.setOnAir(false); // a preset takes the view back from the stream's camera
    this.leaveMyCamera(); // and from My camera
    this.lastPreset = preset;
    this.cameraTouched = false;
    const target = new THREE.Vector3(0, 1.0, 0);
    const a = this.audience.clone().setY(0).normalize();
    const side = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), a);
    const pos = {
      front: a.clone().multiplyScalar(12).add(new THREE.Vector3(0, 1.4, 0)),
      back: a.clone().multiplyScalar(-12).add(new THREE.Vector3(0, 1.8, 0)),
      left: side.clone().multiplyScalar(-11).add(new THREE.Vector3(0, 1.4, 0)),
      right: side.clone().multiplyScalar(11).add(new THREE.Vector3(0, 1.4, 0)),
      top: a.clone().multiplyScalar(0.01).add(new THREE.Vector3(0, 16, 0)),
    }[preset];
    if (this.follow !== null) {
      const m = this.members.get(this.follow);
      if (m) {
        target.set(m.hips.x, 1.0, m.hips.z);
        pos.multiplyScalar(0.45).add(new THREE.Vector3(m.hips.x, 0.3, m.hips.z));
      }
    }
    // a With×MEETS room: the front view is the director's fixed camera from the stream (where the
    // broadcast watched from); the other views stay inside the walls and under the ceiling (the
    // concert distances are outside them), pulling the camera in along its line to the target
    const room = this.showStage && this.venue ? this.roomBox : null;
    const fixed = this.index.cameras?.[0];
    if (room && fixed && preset === "front" && this.follow === null) {
      const [ex, ey] = fixed.euler.map(THREE.MathUtils.degToRad);
      const fwd = toGltfT([Math.sin(ey) * Math.cos(ex), -Math.sin(ex), Math.cos(ey) * Math.cos(ex)]);
      pos.fromArray(toGltfT(fixed.position));
      target.copy(pos).addScaledVector(new THREE.Vector3(...fwd), Math.max(1, Math.abs(pos.z)));
    } else if (room) {
      this.pullIntoRoom(pos, target, room);
    }
    this.camera.position.copy(pos);
    this.controls.target.copy(target);
    this.controls.update();
  }

  private visibleAt(m: Member, t: number): boolean {
    let v = true;
    for (const e of m.visibility) {
      if (e.t > t) break;
      v = e.visible;
    }
    return v;
  }

  /** Character ids on stage at the last update. */
  onStageMembers(): Set<number> {
    return new Set([...this.members.values()].filter((m) => m.onStage).map((m) => m.cid));
  }

  /**
   * Body position on the stage (Unity space) from a packet's. The game spawns each costume's
   * avatar at a root carried in the stream (CharacterModelInitialData, in the index as
   * root/rootRotation), never moves its anchor in these lives, and applies the packet with
   * HumanPoseHandler.SetHumanPose (MotionController.UpdateHumanoidParameters), whose bodyPosition is
   * relative to that root and normalized by the avatar's humanScale.
   *
   * A costume from the cast scales the height by its own avatar (so her feet stay on the floor) but
   * the ground position by the recorded one's, so a taller or shorter body keeps the recorded formation
   * instead of spreading or closing it. Both are the same without one. A reassigned slot (cast source)
   * stands where her own recording puts her, from the slot's position track. Null while that isn't
   * loaded.
   */
  private stageRoot(m: Member, c: Member["costumes"][number], t: number, pos: Vec3, out: Vec3): Vec3 | null {
    const height = this.humanScales.get(outfitOf(c.costume)) ?? 1;
    const recorded = this.entryAt(m.costumes, t)?.costume;
    let ground = height;
    if (recorded && recorded !== outfitOf(c.costume)) {
      // setCast loads the recorded costumes' avatars; until then she isn't placed (rather than placed wrong)
      const s = this.humanScales.get(recorded);
      if (s === undefined) return null;
      ground = s;
    }
    let x = pos[0];
    let z = pos[2];
    if (m.source !== m.cid) {
      if (!this.store.samplePosition(m.cid, t, this.slotPos)) return null;
      x = this.slotPos[0];
      z = this.slotPos[2];
    }
    const p = qrot(c.rootRotation, [x * ground, pos[1] * height, z * ground]);
    for (let i = 0; i < 3; i++) out[i] = c.root[i] + p[i];
    return out;
  }

  /** Body rotation on the stage (Unity space): HumanPose.bodyRotation is relative to the root too. */
  private stageRotation(c: Member["costumes"][number], rot: Quat): Quat {
    return qmul(c.rootRotation, rot);
  }

  /**
   * Where member cid's hips are at time t (three.js world space, same placement as update), for
   * looking ahead of the playhead. False while she's off stage, that motion chunk isn't loaded or
   * her costume's avatar (with its humanScale) hasn't arrived.
   */
  positionAt(cid: number, t: number, out: THREE.Vector3): boolean {
    const m = this.members.get(cid);
    const src = m && this.members.get(m.source);
    const c = m && src && this.visibleAt(m, t) && this.visibleAt(src, t) ? this.costumeEntryAt(m, t) : null;
    if (!c || !this.humanScales.has(outfitOf(c.costume)) || !this.store.samplePosition(m!.source, t, this.aheadPos)) return false;
    const r = this.stageRoot(m!, c, t, this.aheadPos, this.aheadRoot);
    if (!r) return false;
    out.set(-r[0], r[1], r[2]); // toGltfT
    return true;
  }

  private entryAt(periods: Member["costumes"], t: number): Member["costumes"][number] | null {
    let c: Member["costumes"][number] | null = null;
    for (const e of periods) if (t >= e.from - 0.5) c = e;
    return c ?? periods[0] ?? null;
  }

  /**
   * The costume period she's drawn in at t: the cast's costume if it gives one, or what she wore if that
   * costume can't be loaded (not exported, a 404).
   */
  private costumeEntryAt(m: Member, t: number): Member["costumes"][number] | null {
    const e = this.entryAt(m.worn, t);
    return e && m.worn !== m.costumes && m.failed.has(e.costume) ? this.entryAt(m.costumes, t) : e;
  }

  /**
   * Override slots' costumes and motion sources (wardrobe.ts). A costume replaces every recorded period
   * (keeping each period's spawn root); a source drives the slot with another performer's recording.
   * Rigs of costumes no longer worn stay cached (lowMemory frees them as usual).
   */
  setCast(cast: Cast) {
    for (const m of this.members.values()) {
      const o = cast.get(m.cid);
      // a cast outfit and/or head: the rig key per recorded period (rigKey: "outfit+head")
      m.worn = o?.costume || o?.head ? m.costumes.map((c) => ({ ...c, costume: rigKey(o.costume ?? c.costume, o.head) })) : m.costumes;
      m.source = o?.source !== undefined && this.members.has(o.source) ? o.source : m.cid;
      if (o?.costume) {
        // the recorded costumes' humanScale places her on the recorded formation (stageRoot)
        for (const c of new Set(m.costumes.map((x) => x.costume))) void this.avatar(c).catch(() => undefined);
      }
      // a costume tried and dropped from the cast: free it (the recorded ones stay, as preload loaded them)
      const keep = new Set([...m.costumes, ...m.worn].map((c) => c.costume));
      for (const [costume, rig] of m.ready) if (!keep.has(costume) && !rig.loading) this.unloadRig(m, costume, rig);
    }
    this.invalidate();
  }

  /** Project Sekai stand-ins by character id (`?pjsk=1023:07airi`): the story reader's cast swap (castSwap.ts) on a
   * member, her own rig kept hidden and posed, its pose and face copied onto the stand-in every frame. */
  private pjskCast = new Map<number, string>();
  /** PJSK GLBs by URL, loaded once (the stand-ins are clones; the shader set-up is kept on the scene) */
  private pjskGltfs = new Map<string, Promise<GLTF>>();

  setPjskCast(cast: Record<number, string>) {
    this.pjskCast = new Map(Object.entries(cast).map(([c, id]) => [Number(c), id]));
    for (const m of this.members.values()) for (const rig of m.ready.values()) void this.syncPjsk(m, rig);
    this.invalidate();
  }

  private loadPjskGltf(url: string): Promise<GLTF> {
    let p = this.pjskGltfs.get(url);
    if (!p) {
      p = this.loader.loadAsync(url);
      p.catch(() => this.pjskGltfs.delete(url)); // forget a failure, so a later sync can try again
      this.pjskGltfs.set(url, p);
    }
    return p;
  }

  /** Take a stand-in off the stage and free its GPU side (the cached GLB re-uploads if it's cast again). */
  private dropPjsk(swap: CastSwap | null | undefined) {
    if (!swap) return;
    swap.detach();
    this.freeParts([swap.model], []);
  }

  private async syncPjsk(m: Member, rig: Rig) {
    const want = this.pjskCast.get(m.cid) ?? null;
    if (!rig.model || want === (rig.pjskWanted ?? null)) return;
    rig.pjskWanted = want;
    this.dropPjsk(rig.pjsk);
    rig.pjsk = null;
    rig.pjskHumanoid = null;
    if (!want) return;
    const entry = (await loadPjskCatalog()).find((e) => e.id === want);
    if (rig.pjskWanted !== want || !rig.model) return;
    if (!entry) {
      rig.pjskWanted = null; // the catalog failed or lacks it: try again on the next sync
      return;
    }
    try {
      const avatar = loadPjskAvatar(entry.glbUrl);
      const swap = await attachCastSwap({
        rootGroup: this.scene,
        source: rig.model,
        entry,
        loadGltf: (url) => this.loadPjskGltf(url),
        prepare: (root) => this.warm(root),
        posedInWorld: true, // her model stays at the origin, the hips carry her stage position
      });
      const av = await avatar;
      if (rig.pjskWanted !== want) this.dropPjsk(swap);
      else if (swap) {
        markOccluder(swap.model); // she hides the lens flares behind her, like the rig she stands in for
        // the stream's muscles on the stand-in's own Avatar with Unity's hand IK (no avatar file: the bone copy)
        const humanoid = av ? new PjskHumanoid(av, swap.model, this.index.twistDistribution !== false) : null;
        rig.pjskHumanoid = humanoid;
        rig.pjskFrame = null;
        if (humanoid) {
          swap.bodyPose = () => {
            const f = rig.pjskFrame;
            if (f) humanoid.apply(f.muscles, f.bodyPos, f.rootQ, f.performer);
          };
        }
        rig.pjsk = swap;
        rig.pjskT = NaN;
        this.invalidate();
      } else rig.pjskWanted = null;
    } catch (err) {
      console.warn(`[live] PJSK model ${want} for ${m.name}:`, err);
      if (rig.pjskWanted === want) rig.pjskWanted = null;
    }
  }

  /** Humanoid solvers of recorded costumes a cast-edited slot doesn't draw, for its PJSK stand-in's hand goals. */
  private goalSolvers = new Map<string, HumanoidSolver | null>();

  private goalSolver(costume: string): HumanoidSolver | null {
    if (!this.goalSolvers.has(costume)) {
      this.goalSolvers.set(costume, null); // loading
      this.avatar(costume)
        .then((av) => this.goalSolvers.set(costume, new HumanoidSolver(av, this.index.twistDistribution !== false)))
        .catch(() => this.goalSolvers.delete(costume));
    }
    return this.goalSolvers.get(costume) ?? null;
  }

  /** The avatar JSON of a costume (fetched once for the whole stage). */
  private avatar(costume: string): Promise<AvatarJson> {
    let p = this.avatars.get(costume);
    if (!p) {
      p = fetch(`${this.costumeBase}/${costume}/${costume}_avatar.json`).then((r) => {
        if (!r.ok) throw new Error(`avatar ${r.status}`);
        return r.json() as Promise<AvatarJson>;
      });
      p.then(
        (av) => {
          this.humanScales.set(costume, av.scale);
          this.invalidate();
        },
        () => setTimeout(() => this.avatars.delete(costume), RETRY_MS), // retried later, not on every frame
      );
      this.avatars.set(costume, p);
    }
    return p;
  }

  /** The face JSON of a costume, or null without one (fetched once for the whole stage). */
  private faceJson(costume: string): Promise<FaceJson | null> {
    let p = this.faceJsons.get(costume);
    if (!p) {
      // a 404 means the costume has no face rig; other failures are asked for again later
      let failed = false;
      p = fetch(`${this.assetBase}/face/${costume}_face.json`)
        .then((r) => {
          if (r.ok) return r.json() as Promise<FaceJson>;
          if (r.status !== 404) throw new Error(`HTTP ${r.status}`);
          return null;
        })
        .catch(() => {
          failed = true;
          setTimeout(() => this.faceJsons.delete(costume), RETRY_MS);
          return null;
        });
      void p.then((f) => {
        if (!failed) this.faceReady.set(costume, f);
        this.invalidate();
      });
      this.faceJsons.set(costume, p);
    }
    return p;
  }

  /** The cloth physics JSON of a costume, or null without one (fetched once for the whole stage). */
  private clothJson(costume: string): Promise<CostumeClothJson | null> {
    let p = this.clothJsons.get(costume);
    if (!p) {
      p = fetchCostumeClothJson(`${this.assetBase}/cloth/${costume}_cloth.json`)
        .catch(() => {
          setTimeout(() => this.clothJsons.delete(costume), RETRY_MS);
          return null;
        });
      this.clothJsons.set(costume, p);
    }
    return p;
  }

  /**
   * The recorded expression indices for this rig's face: as they are when the source performer is the
   * same character, else through expressionRemap from her own face (the costume she wore at t), which
   * is loaded on first use (identity until it arrives).
   */
  private faceExpression(rig: Rig, source: Member, t: number) {
    const e = expressionAt(this.expressions[String(source.cid)], t);
    const from = this.entryAt(source.costumes, t)?.costume;
    if (!from || !rig.face || characterOf(from) === characterOf(rig.faceCostume)) return e;
    if (rig.remap?.from !== from || !rig.remap.table) {
      const src = this.faceReady.get(from);
      if (src === undefined) void this.faceJson(from);
      rig.remap = { from, table: src ? expressionRemap(src, rig.face.face) : null };
    }
    const table = rig.remap.table;
    return table ? { next: table[e.next] ?? 0, last: table[e.last] ?? 0, w: e.w } : e;
  }

  /** The costume a member wears in the recording at the time last drawn (the picker's "As recorded"). */
  recordedCostume(cid: number): string | null {
    const m = this.members.get(cid);
    return m ? (this.entryAt(m.costumes, this.time) ?? m.costumes[0])?.costume ?? null : null;
  }

  private costumeAt(m: Member, t: number): string | null {
    return this.costumeEntryAt(m, t)?.costume ?? null;
  }

  /**
   * A costume's model, ready to draw: the ASTC GLB where the GPU takes it (else, or on any failure, the
   * plain one), with the game's toon materials when the export carries the Unity materials.
   */
  private async loadModel(costume: string): Promise<{ model: THREE.Object3D; game: GameCostume | null; astc: boolean } | null> {
    const dir = `${this.costumeBase}/${costume}`;
    const urls = [...(this.useAstc ? [`${dir}/${costume}_astc.glb`] : []), `${dir}/${costume}.glb`];
    for (const url of urls) {
      try {
        const g = await this.loader.loadAsync(url);
        if (this.disposed) return null;
        tagGltfOrigNames(g);
        const cap = this.textureCap;
        const capper = cap ? (this.capper ??= new TextureCapper(this.renderer)) : null;
        const loadTexture = (i: number) =>
          (g.parser.getDependency("texture", i) as Promise<THREE.Texture>).then((tex) =>
            capper && !this.disposed ? capper.cap(tex, cap) : tex,
          );
        // an ASTC export keeps Unity's bottom-up texture rows (export_astc.py)
        const astc = g.scene.userData.textureRows === "unity";
        // the game's toon shading when the export carries the Unity materials, else MeshToon
        const game = hasUnityMaterials(g.scene) ? await prepareLiveCostume(g.scene, loadTexture, astc) : null;
        return { model: g.scene, game, astc };
      } catch (e) {
        if (url === urls[urls.length - 1]) throw e;
        if (!url.endsWith("_astc.glb") || !String(e).includes("404")) console.warn(`[live] ${costume}: ${url} failed, using the plain GLB`, e);
      }
    }
    return null;
  }

  /** Compile `root`'s programs and upload its textures before it's first drawn (gpuWarmup). */
  private warm(root: THREE.Object3D): Promise<void> {
    if (!this.gpuWarmup) return Promise.resolve();
    return warmUp(this.renderer, root, this.camera, this.scene, { stop: () => this.disposed, budgetMs: () => this.uploadBudgetMs });
  }

  /** Load a member's rig for a worn key: an outfit costume, or "outfit+head" (wardrobe.rigKey). */
  private loadRig(m: Member, costume: string): Promise<Rig | null> {
    if (!m.rigs.has(costume)) {
      const outfit = outfitOf(costume);
      const p = (async () => {
        const av = await this.avatar(outfit);
        // the 2023 SyncMotionData lives recorded rotations whose twist is already placed (twistDistribution false)
        const solver = new HumanoidSolver(av, this.index.twistDistribution !== false);
        this.humanScales.set(outfit, av.scale);
        // Publish a skeleton-capable rig as soon as the tiny avatar JSON arrives so on-stage
        // performers appear immediately as skeletons while their multi-MB GLB streams in.
        const rig: Rig = {
          costume,
          faceCostume: outfit,
          facePairs: null,
          solver,
          model: null,
          loading: true,
          nodes: av.nodes.map(() => null),
          copyFaceBones: null,
          face: null,
          sub: { move: [], rotate: [] },
          subRest: { move: [], rotate: [] },
          subBones: null,
          cloth: null,
          lastClothT: NaN,
          looks: [],
          lookKey: "",
          slots: [],
          trackBindings: new Map(),
          lastUsed: performance.now(),
          textureBytes: 0,
          astc: false,
        };
        m.ready.set(costume, rig);
        this.invalidate(); // the skeleton can be drawn now

        const built = await this.buildModel(costume, av, m.name, MEMBER_COLORS[m.cid] ?? "#ffffff");
        if (this.disposed) {
          rig.loading = false;
          return rig;
        }
        if (built) {
          const { model } = built;
          rig.astc = built.astc;
          rig.looks = built.looks;
          rig.slots = built.slots;
          rig.faceCostume = built.faceCostume;
          rig.copyFaceBones = built.copyFaceBones;
          rig.facePairs = built.facePairs;
          // on the GPU in the look she'll be drawn in before she shows (she stays a skeleton meanwhile)
          rig.lookKey = "";
          this.setLook(rig, this.plain);
          await this.warm(model);
          if (this.disposed) {
            rig.loading = false;
            return rig;
          }
          model.visible = false;
          markOccluder(model); // she hides the lens flares behind her (dmxRender.ts)
          this.scene.add(model);
          const byName = (n: string) => model.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(n)) ?? null;
          const sub = { move: (av.subBones?.move ?? []).map(byName), rotate: (av.subBones?.rotate ?? []).map(byName) };
          rig.nodes = av.nodes.map((n) => byName(n.name));
          rig.face = built.face ? new FaceRig(built.face, model) : null;
          rig.sub = sub;
          rig.subRest = {
            move: sub.move.map((n) => n?.position.clone() ?? null),
            rotate: sub.rotate.map((n) => n?.quaternion.clone() ?? null),
          };
          // the game's SubBoneController, for frames the stream has no helper bones for (sub-bones off, a gap):
          // set up now, at rest; the hand takes the forearm's twist, so resting helpers would pinch the wrist
          rig.subBones = this.index.twistDistribution !== false ? createSubBoneController(model) : null;
          rig.cloth = built.cloth;
          rig.lastClothT = NaN;
          rig.model = model;
          rig.textureBytes = textureBytes(model, rig.looks);
          if (this.pjskCast.has(m.cid)) void this.syncPjsk(m, rig);
        }
        rig.loading = false;
        this.invalidate();
        return rig;
      })().catch((e) => {
        console.warn(`[live] ${m.name} ${costume}:`, e);
        m.failed.add(costume);
        return null;
      });
      m.rigs.set(costume, p);
    }
    return m.rigs.get(costume)!;
  }

  /**
   * A worn key's model, ready to draw but not in the scene: the outfit's game looks in the colour of whoever's
   * face it shows, with the head's face rig and hair grafted on (graftHead) when the key has one. A head that
   * fails to load or graft leaves the outfit with its own. null if the outfit can't load (or the stage is gone).
   */
  private async buildModel(key: string, av: AvatarJson, who: string, fallbackColor: string): Promise<BuiltModel | null> {
    const outfit = outfitOf(key);
    const head = faceOf(key) !== outfit ? faceOf(key) : null;
    const donorPromise = head
      ? Promise.all([this.loadModel(head), this.avatar(head), this.faceJson(head)]).catch((e) => {
          console.warn(`[live] ${who} head ${head}:`, e);
          return null;
        })
      : null;
    const ownFace = head ? null : this.faceJson(outfit);
    const [loaded, donorParts, outfitCloth] = await Promise.all([
      this.loadModel(outfit), donorPromise, this.clothJson(outfit),
    ]);
    const [donor, donorAv, donorFace] = donorParts?.[0] ? donorParts : [null, null, null];
    if (!loaded || this.disposed) return null;
    const { model, game } = loaded;
    // the plain look in the colour of whoever the face belongs to (a cast costume can be another's)
    const color = MEMBER_COLORS[characterOf(donor ? head! : outfit)] ?? fallbackColor;
    const built: BuiltModel = {
      model,
      astc: loaded.astc,
      looks: game ? this.gameLooks(game, color, loaded.astc) : this.toonify(model, color),
      slots: game?.slots ?? [],
      copyFaceBones: null,
      facePairs: null,
      faceCostume: outfit,
      face: null,
      cloth: null,
    };
    const own = liveFaceCopier(model);
    built.copyFaceBones = own?.copy ?? null;
    built.facePairs = own?.pairs ?? null;
    if (donor && donorAv) {
      const donorLooks = donor.game ? this.gameLooks(donor.game, color, donor.astc) : this.toonify(donor.model, color);
      const grafted = this.graftHead(built, key, av, donor.model, donorLooks, donor.game?.slots ?? [], donorAv);
      if (grafted) {
        built.faceCostume = head!;
        built.copyFaceBones = grafted.copyFaceBones;
        built.facePairs = grafted.copyFaceBones ? grafted.pairs : null;
      }
    }
    built.face = built.faceCostume === head ? donorFace : await (ownFace ?? this.faceJson(outfit));
    built.cloth = outfitCloth ? createCostumeCloth(model, outfitCloth) : null;
    return built;
  }

  /**
   * A worn key's model for the costume picker's preview (costumePreview.ts), built like a stage rig (game looks,
   * grafted head) but not in the stage's scene, with its costume look on. `free` releases what only it uses.
   */
  async previewModel(key: string): Promise<PreviewModel | null> {
    for (const m of this.members.values()) {
      const rig = m.ready.get(key);
      if (rig?.model && !rig.loading) return this.cloneRig(rig);
    }
    const av = await this.avatar(outfitOf(key));
    const built = await this.buildModel(key, av, "preview", "#ffffff");
    if (!built) return null;
    this.applyLook(built.looks, false);
    return {
      model: built.model, face: built.face, copyFaceBones: built.copyFaceBones, faceCostume: built.faceCostume,
      subBones: createSubBoneController(built.model),
      cutouts: cutoutsOf(built.looks),
      free: () => {
        built.cloth?.dispose();
        this.freeParts([built.model], built.looks);
      },
    };
  }

  /**
   * A costume already on stage, copied for the preview without downloading or uploading anything again: the
   * clone shares the rig's geometry and textures (one renderer, see lendRenderer) and has its own skeleton,
   * materials (their object space bound to its own root bones) and morph weights, at rest where the stage
   * posed the rig (props left out, helper bones at their rest pose).
   */
  private cloneRig(rig: Rig): PreviewModel {
    const src = rig.model!;
    const holders = new Set(this.itemHolders.values());
    const held = src.children.filter((c) => holders.has(c));
    for (const h of held) src.remove(h);
    // the light-pattern passes (avatarGobos.ts) belong to the stage's rig, not to a preview copy
    const model = this.gobos ? this.gobos.withoutOverlays(() => cloneSkinned(src)) : cloneSkinned(src);
    const twin = new Map<THREE.Object3D, THREE.Object3D>();
    const walk = (a: THREE.Object3D, b: THREE.Object3D) => {
      twin.set(a, b);
      a.children.forEach((c, i) => walk(c, b.children[i]));
    };
    walk(src, model); // before the props go back: the clone has the same children as the source now
    for (const h of held) src.add(h);
    model.position.set(0, 0, 0);
    model.quaternion.identity();
    model.scale.set(1, 1, 1);
    model.visible = true;
    rig.sub.move.forEach((n, i) => n && rig.subRest.move[i] && twin.get(n)!.position.copy(rig.subRest.move[i]!));
    rig.sub.rotate.forEach((n, i) => n && rig.subRest.rotate[i] && twin.get(n)!.quaternion.copy(rig.subRest.rotate[i]!));
    // own materials (object space), sharing the stage's textures
    const materials: THREE.Material[] = [];
    const own = (m: THREE.Material) => {
      const c = m.clone();
      const uniforms = (m as THREE.ShaderMaterial).uniforms;
      const copied = (c as THREE.ShaderMaterial).uniforms;
      if (uniforms) {
        for (const k in uniforms) {
          // the same textures (no second upload), and the shared light and time globals (clone() copies them)
          if (toonGlobals[k] && uniforms[k] === toonGlobals[k]) copied[k] = toonGlobals[k];
          else if ((uniforms[k].value as THREE.Texture | null)?.isTexture) copied[k].value = uniforms[k].value;
          else {
            // the material's own value, not what a song's track has set this frame (a dimmed key light
            // would leave the preview a silhouette)
            const own = this.avatarWriter.ownValue(uniforms[k]);
            if (own !== undefined) copied[k].value = typeof own === "number" ? own : own.clone();
          }
        }
      }
      materials.push(c);
      return c;
    };
    const rebind = (orig: THREE.Mesh, copy: THREE.Mesh) => {
      const space = objectSpaceOf(orig);
      if (space) bindObjectSpace(copy, twin.get(space) ?? null);
    };
    const looks = rig.looks.map((l): LookMesh => {
      const mesh = twin.get(l.mesh) as THREE.Mesh;
      const outline = l.outline ? (twin.get(l.outline) as THREE.Mesh) : null;
      const costume = l.costume.map(own);
      if (outline) {
        outline.material = own(l.outline!.material as THREE.Material);
        outline.morphTargetInfluences = mesh.morphTargetInfluences; // the outline follows the face's expression
        rebind(l.outline!, outline);
      }
      if (l.objectSpace) rebind(l.mesh, mesh);
      return {
        ...l, mesh, outline, costume, plain: costume, objectSpace: l.objectSpace ? mesh.onBeforeRender : null,
      };
    });
    this.applyLook(looks, false);
    const skeletons = new Set<THREE.Skeleton>();
    model.traverse((o) => {
      const sk = (o as THREE.SkinnedMesh).skeleton;
      if (sk) skeletons.add(sk);
    });
    // while it's shown, unloading the rig must leave the geometry and textures they share (freeParts keeps them)
    this.clones.add(model);
    return {
      model,
      face: rig.face?.face ?? null,
      copyFaceBones: rig.facePairs ? createFaceBonesCopier(model, rig.facePairs) : null,
      faceCostume: rig.faceCostume,
      // the stage rig recorded its rest pose at build; the clone inherits it with the userData
      subBones: createSubBoneController(model),
      cutouts: cutoutsOf(looks),
      free: () => {
        this.clones.delete(model);
        const onStage = [...this.members.values()].some((m) => [...m.ready.values()].includes(rig));
        if (!onStage) return this.freeParts([model], looks); // the rig went meanwhile: what they shared is the clone's now
        for (const m of materials) m.dispose();
        for (const sk of skeletons) sk.dispose(); // its bone texture; geometry and textures are the rig's
      },
    };
  }

  /** Clones of stage rigs the costume picker shows (cloneRig): what they share isn't freed with the rig. */
  private clones = new Set<THREE.Object3D>();

  /** The costume picker's preview has the renderer (lendRenderer): the stage neither draws nor takes input. */
  private lent = false;

  /**
   * Lend the renderer, canvas and all, to the costume picker's preview (costumePreview.ts), like the game's
   * render studio drawing into the same GPU: costumes already on stage are drawn from the textures they have
   * uploaded instead of a second WebGL context holding copies. The canvas moves into `container`; the stage
   * stops drawing and taking gestures until release() puts it back. The modal covers the stage meanwhile.
   */
  lendRenderer(container: HTMLElement): { renderer: THREE.WebGLRenderer; release: () => void } {
    this.lent = true;
    const controls = this.controls.enabled;
    this.controls.enabled = false;
    // full resolution for one small figure, under the venue's base light (the songs' light tracks set their own)
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    const light = LIGHT_GLOBALS.map((k) => (toonGlobals[k].value as THREE.Vector4).clone());
    useLiveLighting();
    const putBack = borrowCanvas(this.renderer.domElement, container, this.container);
    return {
      renderer: this.renderer,
      release: () => {
        if (!this.lent) return;
        this.lent = false;
        if (this.disposed) return; // dispose() took the canvas out; don't put a dead one back
        this.controls.enabled = controls; // off while fan cam or on air drives the camera
        LIGHT_GLOBALS.forEach((k, i) => (toonGlobals[k].value as THREE.Vector4).copy(light[i]));
        this.renderer.setPixelRatio(this.pixelRatio());
        putBack();
        this.renderer.setScissorTest(false);
        this.renderer.autoClear = true;
        this.resize();
      },
    };
  }

  /**
   * Put another costume's head and hair on an outfit (the cast's `head`; the game never mixes them):
   * the outfit's own face rig and hair go, and the donor's face rig (`3d_face_*`) and hair meshes move
   * onto the outfit. Only the bones the recording drives (humanoid and sub-bones) map to the outfit's by
   * name. Every other bone the hair is weighted to (its spring chains and hair roots, even where the
   * outfit has bones of the same name at other offsets) stays the donor's, grafted under its nearest
   * driven ancestor at its offset from it in the donor's rest pose. The hair skins are rebound with the
   * donor's bind inverses, the game materials' object space follows, the donor's looks and avatar-track
   * slots move to the rig, and the rest of the donor is freed. Returns the face copier for the grafted
   * face (the donor's face bones on the outfit's UpperChest, neck, head and eyes), or null if the head
   * can't be grafted, leaving the outfit as it was.
   */
  private graftHead(
    built: BuiltModel, key: string, av: AvatarJson,
    donor: THREE.Object3D, donorLooks: LookMesh[], donorSlots: MemberMaterialSlot[], donorAv: AvatarJson,
  ): { copyFaceBones: (() => void) | null; pairs: FaceBonePairs } | null {
    const model = built.model;
    const name = THREE.PropertyBinding.sanitizeNodeName;
    const prefix = av.nodes[av.hips].name.replace(/Hips$/, ""); // e.g. CerTrA_
    const donorPrefix = donorAv.nodes[donorAv.hips].name.replace(/Hips$/, "");
    const toOutfit = (n: string) => (n.startsWith(donorPrefix) ? prefix + n.slice(donorPrefix.length) : n);
    const driven = new Set(
      [...donorAv.nodes.map((n) => n.name), ...(donorAv.subBones?.move ?? []), ...(donorAv.subBones?.rotate ?? [])].map(name),
    );
    const mapped = (o: THREE.Object3D) => (driven.has(o.name) ? model.getObjectByName(name(toOutfit(o.name))) ?? null : null);
    const isFaceRoot = (o: THREE.Object3D) => o.name.startsWith("3d_face");
    const hairNode = (slots: MemberMaterialSlot[]) => new Set(slots.filter((x) => x.category === 1).map((x) => x.node));
    const inSubtree = (o: THREE.Object3D, roots: THREE.Object3D[]) => {
      for (let p: THREE.Object3D | null = o; p; p = p.parent) if (roots.includes(p)) return true;
      return false;
    };

    // the donor's parts, measured in its rest pose (it has never been posed)
    donor.updateWorldMatrix(true, true);
    const donorHair = hairNode(donorSlots);
    let faceRoot: THREE.Object3D | null = null;
    donor.traverse((o) => { if (!faceRoot && isFaceRoot(o)) faceRoot = o; });
    const donorPairs = faceBonePairs(donor); // read before the face rig (which records them) moves
    const outfitPairs = built.facePairs ?? {}; // the outfit's own, before its face rig goes
    // The face rig is beside the body, as the prefab has it, under no driven bone: it takes the place of the
    // outfit's own (FaceBonesCopier then puts its spine on the outfit's UpperChest).
    let outfitFaceParent: THREE.Object3D | null = null;
    model.traverse((o) => { if (!outfitFaceParent && isFaceRoot(o)) outfitFaceParent = o.parent; });
    const besideBody = (a: THREE.Object3D) => a === (faceRoot as THREE.Object3D | null)?.parent && !!outfitFaceParent;
    const target = (a: THREE.Object3D) => mapped(a) ?? (besideBody(a) ? outfitFaceParent : null);
    const hairLooks = donorLooks.filter((l) => {
      const sm = l.mesh as THREE.SkinnedMesh;
      return sm.isSkinnedMesh && (donorHair.has(sm.name) || /^Hair/.test(sm.name));
    });
    const faceLooks = faceRoot ? donorLooks.filter((l) => inSubtree(l.mesh, [faceRoot!])) : [];
    // the bones the hair is weighted to and their ancestors up to a driven bone: the donor's own
    const own = new Set<THREE.Object3D>();
    for (const l of hairLooks) {
      const h = l.mesh as THREE.SkinnedMesh;
      const idx = h.geometry.getAttribute("skinIndex");
      const wt = h.geometry.getAttribute("skinWeight");
      if (!idx || !wt) continue;
      const get = [idx.getX, idx.getY, idx.getZ, idx.getW];
      const weight = [wt.getX, wt.getY, wt.getZ, wt.getW];
      for (let v = 0; v < idx.count; v++) {
        for (let k = 0; k < 4; k++) {
          if (!(weight[k].call(wt, v) > 0)) continue;
          for (let o: THREE.Object3D | null = h.skeleton.bones[get[k].call(idx, v)]; o && o !== donor && !own.has(o) && !mapped(o); o = o.parent) own.add(o);
        }
      }
    }
    // each run of them, and the face rig, hangs from a driven bone
    const tops = [...own].filter((b) => !own.has(b.parent!));
    if (faceRoot) tops.push(faceRoot);
    const anchors = tops.map((n) => {
      let a = n.parent;
      while (a && a !== donor && !mapped(a)) a = a.parent;
      if (n === faceRoot && (!a || a === donor) && n.parent && besideBody(n.parent)) return n.parent;
      return a && a !== donor ? a : null;
    });
    if (!faceRoot || anchors.includes(null)) {
      console.warn(`[live] ${key}: the head's ${faceRoot ? "hair bones don't hang from the body" : "costume has no face rig"}; keeping the outfit's own`);
      this.freeParts([donor], donorLooks, [model]);
      return null;
    }
    // Unity draws a skinned mesh in its root bone's space (read before the mesh leaves its parent)
    const rootOf = new Map(hairLooks.map((l) => {
      const n: string | undefined = l.mesh.userData.rootBone ?? l.mesh.parent?.userData.rootBone;
      return [l, n ? donor.getObjectByName(name(n)) ?? null : null] as const;
    }));

    // the outfit's own face rig and hair: out of the scene graph, their looks and slots dropped
    const ownHair = hairNode(built.slots);
    const drop: THREE.Object3D[] = [];
    model.traverse((o) => {
      if (isFaceRoot(o) || ((o as THREE.Mesh).isMesh && (ownHair.has(o.name) || /^Hair/.test(o.name)))) drop.push(o);
    });
    const dropped = built.looks.filter((l) => inSubtree(l.mesh, drop));
    for (const l of dropped) if (l.outline) drop.push(l.outline);
    built.looks = built.looks.filter((l) => !dropped.includes(l));
    built.slots = built.slots.filter((x) => !ownHair.has(x.node) && !dropped.some((l) => l.mesh.name === x.node));
    for (const o of drop) o.removeFromParent();

    tops.forEach((n, i) => {
      const anc = anchors[i]!;
      const rel = anc.matrixWorld.clone().invert().multiply(n.matrixWorld);
      target(anc)!.add(n);
      rel.decompose(n.position, n.quaternion, n.scale);
    });

    // the hair skins (their outline and depth twins share the skeleton) onto the outfit; bones without
    // weight only need to be somewhere on it
    const meshGroup = model.getObjectByName("Cos")?.parent ?? model;
    const anywhere = (model.getObjectByName(name(av.nodes[av.hips].name)) ?? model) as THREE.Bone;
    const skeletons = new Map<THREE.Skeleton, THREE.Skeleton>();
    const rebind = (mesh: THREE.SkinnedMesh) => {
      let sk = skeletons.get(mesh.skeleton);
      if (!sk) {
        sk = new THREE.Skeleton(mesh.skeleton.bones.map((b) => (own.has(b) ? b : (mapped(b) as THREE.Bone) ?? anywhere)), mesh.skeleton.boneInverses);
        skeletons.set(mesh.skeleton, sk);
      }
      mesh.bind(sk, mesh.bindMatrix);
    };
    const objectSpaced = (mesh: THREE.Mesh | null) =>
      !!mesh && materialList(mesh.material).some((x) => (x as THREE.ShaderMaterial).uniforms?.uObjectToWorld);
    for (const l of hairLooks) {
      meshGroup.add(l.mesh);
      if (l.outline) meshGroup.add(l.outline);
      for (const mesh of [l.mesh, l.outline]) if ((mesh as THREE.SkinnedMesh | null)?.isSkinnedMesh) rebind(mesh as THREE.SkinnedMesh);
      const root = rootOf.get(l);
      if (root && objectSpaced(l.mesh)) {
        const space = own.has(root) ? root : mapped(root);
        bindObjectSpace(l.mesh, space);
        l.objectSpace = l.mesh.onBeforeRender;
        if (objectSpaced(l.outline)) bindObjectSpace(l.outline!, space);
      }
    }
    const grafted = [...hairLooks, ...faceLooks];
    built.looks.push(...grafted);
    const graftedNodes = new Set(grafted.map((l) => l.mesh.name));
    built.slots.push(...donorSlots.filter((x) => graftedNodes.has(x.node)));
    this.freeParts(drop, dropped, [model]);
    this.freeParts([donor], donorLooks.filter((l) => !grafted.includes(l)), [model]);

    // FaceBonesCopier for the grafted face: the donor's face bones, the outfit's body bones (its own recorded
    // pairs: what GetBoneTransform finds on its Avatar)
    const pairs: FaceBonePairs = {};
    for (const [k, v] of Object.entries(donorPairs) as [keyof FaceBonePairs, [string, string]][]) {
      pairs[k] = [v[0], outfitPairs[k]?.[1] ?? name(toOutfit(v[1]))];
    }
    const spine = pairs.spine03;
    const ok = spine && model.getObjectByName(spine[0]) && model.getObjectByName(spine[1]);
    return { copyFaceBones: ok ? createFaceBonesCopier(model, pairs) : null, pairs };
  }

  /**
   * Swap the exported PBR materials for toon ones, and build the plain-colour alternative: the
   * member's colour with toon shading, keeping only the texture's alpha so hair cards and lace
   * stay cut out instead of turning into solid quads.
   */
  private toonify(root: THREE.Object3D, memberColor: string): LookMesh[] {
    const plainColor = new THREE.Color(memberColor).lerp(new THREE.Color("#ffffff"), 0.35);
    const looks: LookMesh[] = [];
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.frustumCulled = false; // skinned bounds don't follow the animation
      // EyeLens is the game's (nearly invisible) refraction mesh and EyeShadow is drawn by its own
      // shader; neither has a texture here, so as plain materials they'd paint the eyes flat white.
      if (HIDDEN_MESHES.test(mesh.name) || HIDDEN_MESHES.test(mesh.parent?.name ?? "")) {
        mesh.visible = false;
        return;
      }
      const array = Array.isArray(mesh.material);
      const mats = array ? (mesh.material as THREE.Material[]) : [mesh.material as THREE.Material];
      const look: LookMesh = {
        mesh, array, costume: [], plain: [], exported: [], outline: null, order: 0, objectSpace: null,
      };
      for (const mat of mats) {
        const src = mat as THREE.MeshStandardMaterial;
        const common = {
          map: src.map ?? null, transparent: src.transparent, opacity: src.opacity, alphaTest: src.alphaTest,
          side: src.side, depthWrite: src.depthWrite,
        };
        const unlit = UNLIT.test(mesh.name) || UNLIT.test(src.name);
        const m = unlit ? new THREE.MeshBasicMaterial(common) : new THREE.MeshToonMaterial({ ...common, gradientMap: this.gradient });
        m.name = src.name;
        const plain = this.plainMaterial(src, plainColor);
        if (/EyeHi|Highlight|Lens/i.test(src.name)) {
          m.blending = THREE.AdditiveBlending;
          m.depthWrite = false;
          plain.visible = false; // eye sparkles would read as stray white dots on a flat figure
        }
        look.costume.push(m);
        look.plain.push(plain);
        look.exported.push(m);
      }
      mesh.material = array ? look.costume : look.costume[0];
      looks.push(look);
    });
    return looks;
  }

  /**
   * The plain-colour look of an exported material: the member's colour with toon shading, keeping
   * only the texture's alpha so hair cards and lace stay cut out instead of turning into solid quads.
   */
  private plainMaterial(src: THREE.MeshStandardMaterial, color: THREE.Color): THREE.MeshToonMaterial {
    const plain = new THREE.MeshToonMaterial({
      map: src.map ?? null, transparent: src.transparent, opacity: src.opacity, alphaTest: src.alphaTest,
      side: src.side, depthWrite: src.depthWrite, color, gradientMap: this.gradient,
    });
    plain.name = `${src.name} (plain)`;
    plain.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace(
        "#include <map_fragment>",
        "#ifdef USE_MAP\n\tdiffuseColor.a *= texture2D( map, vMapUv ).a;\n#endif",
      );
    };
    plain.customProgramCacheKey = () => "live-plain-alpha";
    return plain;
  }

  /** Looks for a costume with the game's materials (memberToon.ts), plus the plain alternative. */
  private gameLooks(game: GameCostume, memberColor: string, unityRows = false): LookMesh[] {
    const plainColor = new THREE.Color(memberColor).lerp(new THREE.Color("#ffffff"), 0.35);
    const looks = game.meshes.map((g): LookMesh => {
      const src = g.src as THREE.MeshStandardMaterial;
      // the plain look and the depth twins sample src.map through three's uv transform: flip v for an
      // ASTC export's bottom-up rows (the game shaders ignore the transform; they use UNITY_TEXTURE_ROWS)
      if (unityRows && src.map) {
        src.map.repeat.set(1, -1);
        src.map.offset.set(0, 1);
      }
      const plain = this.plainMaterial(src, plainColor);
      plain.visible = !g.plainHidden;
      return {
        mesh: g.mesh, array: false, costume: [g.mesh.material as THREE.Material], plain: [plain],
        exported: [src], outline: g.outline,
        order: g.order, objectSpace: g.objectSpace,
      };
    });
    return looks;
  }

  /**
   * Show or hide the venue model (live/stage/<index.stage>.glb), downloading it on first show. It
   * is exported in the same game space as the members, so it goes in at the origin.
   */
  setStage(show: boolean) {
    this.showStage = show;
    const id = this.index.stage;
    if (show && id && !this.venueRequested) {
      this.venueRequested = true;
      this.loader
        .loadAsync(`${this.assetBase}/stage/${id}.glb`)
        .then(async (gltf) => {
          await this.prepareVenue(gltf);
          await this.warm(gltf.scene); // with every set shown, so switching one in later doesn't stall
          if (this.disposed) return;
          this.venueSets = VenueSetSwitch.create(id, gltf.scene, this.index.timelines ?? []);
          this.venue = gltf.scene;
          this.scene.add(gltf.scene);
          // a room (the With×MEETS venues, a few metres across) bounds the camera presets
          const box = new THREE.Box3().setFromObject(gltf.scene);
          const size = box.getSize(new THREE.Vector3());
          if (size.x < 20 && size.z < 20) {
            this.roomBox = box;
            // re-frame the preset inside the room, unless the view was taken over meanwhile (the stream's
            // camera, following a member, or the user orbiting)
            if (!this.onAir && this.follow === null && !this.cameraTouched) this.setCamera(this.lastPreset);
          }
          // batch once the lighting tracks (which materials stay apart) and DMX setup (layers) are in
          void Promise.allSettled([this.loadStageLighting(), this.loadDmx(gltf.scene)]).then(async (loads) => {
            for (const l of loads) if (l.status === "rejected") console.warn(`[live] stage ${id}:`, l.reason);
            if (this.disposed) return;
            // every set goes into the batches (they leave hidden renderers out), which then follow the switch
            if (this.venueSets) this.venueSets.withAllShown(() => this.batchVenue(gltf.scene));
            else this.batchVenue(gltf.scene);
            this.setupActivations(gltf.scene);
            await this.warm(gltf.scene); // the batches' programs are another variant (USE_BATCHING)
            this.venueLit = true;
            this.invalidate();
          });
          void this.loadProps(gltf.scene);
          void this.loadTimed(id);
          void this.loadEffects();
          void this.loadScreens();
          void this.loadTimelineProps();
          void this.loadVenueEffects(id);
          void this.loadAudience(id);
        })
        .catch((e) => {
          console.warn(`[live] stage ${id}:`, e);
          this.venueLit = true; // nothing more is coming
        })
        .finally(() => {
          this.venueSettled = true;
          this.applyStage();
        });
    }
    this.applyStage();
  }

  /** Nothing of the venue left to wait for: it's off, the live has none, or it and its lighting have loaded (or failed). */
  get stageReady(): boolean {
    return !this.showStage || !this.index.stage || (this.venueSettled && this.venueLit);
  }

  /** The venue model is shown but still downloading. */
  get stageLoading(): boolean {
    return this.showStage && this.venueRequested && !this.venueSettled;
  }

  private applyStage() {
    this.invalidate();
    const shown = this.showStage && !!this.venue;
    if (this.venue) this.venue.visible = shown;
    this.floor.visible = !shown;
    this.grid.visible = !shown;
  }

  /**
   * Swap the venue's exported PBR materials (the Unity shader is in their extras) for unlit ones:
   * the hall is lit by its baked lightmaps, not by the scene lights that shade the members. The
   * game renders in gamma space, so colour factors are read as sRGB like the textures, and three's
   * linear-space product then encodes back to the game's plain product.
   */
  private async prepareVenue(gltf: GLTF, timed = false) {
    // false = the scene has no InspixBloomVolume; older exports don't say (the concert stages all have one)
    if (!timed) this.venueBloom = gltf.scene.userData.bloom !== false;
    const off = new THREE.MeshBasicMaterial({ visible: false });
    const texture = (i: number) => gltf.parser.getDependency("texture", i) as Promise<THREE.Texture>;
    // Reflection probes (export_live_stage.py): six face images each, reflected by the URP Lit variants
    const parser = gltf.parser as unknown as {
      loadImageSource(i: number, loader: THREE.Loader): Promise<THREE.Texture>;
      textureLoader: THREE.Loader;
    };
    type ProbeJson = {
      name: string; intensity: number; faces?: number[]; position?: number[]; boxSize?: number[]; importance?: number;
      realtime?: RealtimeProbeJson; cubemap?: string; decode?: [number, number];
    };
    const halfFloat = InspixBloom.supported(this.renderer);
    // how URP decodes each cubemap: the export's "decode", else (GLBs from before 2026-12-15) live/stage/probe-decode.json
    const table = (gltf.scene.userData.reflectionProbes ?? []).some((p: ProbeJson) => p.faces && !p.decode) ||
      (gltf.scene.userData.skyboxReflection && !gltf.scene.userData.skyboxReflection.decode)
      ? (await this.probeDecode())[this.index.stage ?? ""] ?? {} : {};
    /** A probe's cube (decoded into a half-float target, three's axes, where it isn't read as stored) and its flip. */
    const cubeOf = async (faces: number[], cubemap?: string, decode?: [number, number]) => {
      const images = await Promise.all(faces.map((i) => parser.loadImageSource(i, parser.textureLoader)));
      const cube = new THREE.CubeTexture(images.map((t) => t.image));
      cube.colorSpace = THREE.NoColorSpace;
      cube.needsUpdate = true;
      const d = decode ?? (cubemap !== undefined ? table[cubemap] : undefined);
      if (!d || (d[0] === 1 && d[1] === 0)) return { cube: cube as THREE.Texture, flip: -1 };
      const target = decodeProbeCube(this.renderer, cube, d, halfFloat);
      cube.dispose();
      this.probeTargets.push(target);
      return { cube: target.texture as THREE.Texture, flip: 1 };
    };
    const realtime: RealtimeProbe[] = [];
    const probes: ReflectionProbe[] = (await Promise.all(
      ((gltf.scene.userData.reflectionProbes ?? []) as ProbeJson[]).map(async (p): Promise<ReflectionProbe | null> => {
        if (p.realtime) {
          // rendered by the viewer (RealtimeProbe), like the engine does each frame
          const rt = new RealtimeProbe(p.name, p.realtime, p.intensity, p.position, p.boxSize, p.importance, halfFloat);
          realtime.push(rt);
          return rt.probe;
        }
        if (!p.faces) return null;
        return {
          name: p.name, intensity: p.intensity, ...(await cubeOf(p.faces, p.cubemap, p.decode)), position: p.position, boxSize: p.boxSize,
          importance: p.importance, users: new Set(),
        };
      }),
    )).filter((p): p is ReflectionProbe => !!p);
    // what URP reflects where no probe covers a renderer: the scene's generated skybox reflection, or
    // (false: 02 and 04 have no skybox) nothing, the engine's default cube, taken to be black
    const skyJson = gltf.scene.userData.skyboxReflection as { faces: number[]; intensity: number; cubemap?: string; decode?: [number, number] } | false | undefined;
    const sky: ReflectionProbe | undefined = skyJson
      ? { name: "skybox", intensity: skyJson.intensity, ...(await cubeOf(skyJson.faces, skyJson.cubemap, skyJson.decode)), users: new Set() }
      : skyJson === false ? { name: "skybox (none)", intensity: 0, cube: null, flip: -1, users: new Set() } : undefined;
    if (!timed) {
      this.venueProbes = probes;
      for (const r of this.realtimeProbes) r.dispose();
      this.realtimeProbes = realtime;
      this.probesDirty = true;
    } else for (const r of realtime) r.dispose(); // only the main venue's probes are rendered
    // the venue's own renderers only: UNITY_PROBES comes from the stage scenes, not the timed objects or props
    const unityProbes = timed ? undefined : UNITY_PROBES[this.index.stage ?? ""];
    const nodePaths = new Map<THREE.Object3D, string>();
    if (unityProbes) venuePaths(gltf, nodePaths);
    const unityMatched = new Set<string>();
    const meshes: THREE.Mesh[] = [];
    gltf.scene.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
    });
    // a renderer's world bounds (its own geometry), to pick its reflection probe the way Unity does
    gltf.scene.updateMatrixWorld(true);
    const bounds = (mesh: THREE.Mesh) => {
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      return mesh.geometry.boundingBox!.clone().applyMatrix4(mesh.matrixWorld);
    };
    // ChLight (export_live_stage.py): URP Lit surfaces on a layer its culling mask has are lit by it
    const light = gltf.scene.userData.mainLight as MainLight | undefined;
    const hidden = timed ? this.venueHidden : (this.venueHidden = {});
    const convert = async (src: THREE.MeshStandardMaterial, lit: boolean, probe: ReflectionProbe | undefined): Promise<THREE.Material> => {
      src.dispose();
      const shader: string = src.userData.unityShader ?? "";
      // Every additive material here is a light the show's cues drive (DMX beams and their floor
      // decals, Densyoku string and flower lights, blinders, penlights). At rest they're dimmed to
      // nothing, so the static stage leaves them out; the DMX fixtures' own meshes get their
      // materials back from DmxRenderer (loadDmx).
      // 竜胆祭's mirror ball dots (timeline props): a projector the DmxRenderer gives its depth (adoptDecals)
      if (shader === "Inspix/InGame/Light/MirrorBallDecal") {
        const u = (src.userData.unity ?? {}) as { floats?: Record<string, number>; colors?: Record<string, number[]>; textures?: Record<string, number>; textureST?: Record<string, number[]> };
        const i = u.textures?._MainTex;
        const tex = i !== undefined ? await texture(i).catch(() => null) : null;
        return createMirrorBallDecalMaterial({ name: src.name, floats: u.floats ?? {}, colors: u.colors ?? {}, st: u.textureST?._MainTex }, tex);
      }
      if (src.userData.additive) return off;
      // Venue exports with the full Unity material (export_live_stage.py): the game's lightbake
      // shading, which the timelines' renderer tracks drive (stageLighting.ts).
      if (isLightbake(src)) return createLightbakeMaterial(src, texture, probe, lit ? light : undefined);
      // With×MEETS rooms: their own background shader (an unlit base × lightmap on uv1)
      if (isRoomBg(src)) return createRoomBgMaterial(src.name, src.userData.unity, texture);
      // RS_Glass (3d_stage_02's dome): its probe's reflection at the glass colour's alpha (the probe is
      // per renderer, below)
      if (isGlass(src) && (probes.length || sky)) return createGlassMaterial(src);
      if (isSkyDome(src)) return createSkyDomeMaterial(src, texture);
      // RS_Ocean (the beach's sea): its probe and tangents are per renderer, below
      if (isOcean(src)) return createOceanMaterial(src, texture, this.venueClock, lit ? light : undefined);
      // RS_Glow (moons, glow balls) and RS_VertexWind_Alpha (the sea's reflection band): unlit, alpha-blended
      if (isGlow(src) || isVertexWindAlpha(src)) return createUnlitGraphMaterial(src, texture, this.venueClock);
      // URP Unlit (texture × _BaseColor), Unity's built-in Unlit/Texture (its texture alone) and
      // Unlit/Color (_Color alone): what three's basic material draws
      const builtin = BUILTIN_UNLIT_TEXTURE.test(shader);
      const unlitColor = shader === "Unlit/Color";
      if (shader === "Universal Render Pipeline/Unlit" || builtin || unlitColor) {
        const c = unlitColor ? (src.userData.unity?.colors?._Color ?? [1, 1, 1, 1]) : builtin ? [1, 1, 1] : src.color.toArray();
        const m = new THREE.MeshBasicMaterial({
          name: src.name, map: unlitColor ? null : src.map, color: new THREE.Color().setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace),
          // the built-in Unlit/Texture is opaque and culls back faces whatever its material kept from other shaders
          transparent: builtin ? false : src.transparent, opacity: builtin ? 1 : src.opacity,
          alphaTest: builtin ? 0 : src.alphaTest, side: builtin ? THREE.FrontSide : src.side,
          depthWrite: builtin ? true : src.depthWrite,
        });
        // Unity alpha-tests the texture alone; the factor's alpha would cut it all.
        if (src.alphaTest > 0) m.opacity = 1;
        return m;
      }
      // Anything else is a shader the viewer hasn't ported (RS_Ocean, RS_Glow, URP Lit, ...): left out
      // rather than drawn as a flat texture, like the story reader's prepareGameCostume. Listed in the
      // diagnostics (scripts/audit_live_shaders.py lists them for every venue).
      hidden[shader || "(no shader)"] = (hidden[shader || "(no shader)"] ?? 0) + 1;
      return off;
    };
    // a renderer's layer (export_live_stage.py node extras.layer; a multi-primitive node's meshes sit
    // under it), for the main light's culling mask
    const layerOf = (mesh: THREE.Mesh): number =>
      (mesh.userData.layer ?? (mesh.userData.pid === undefined && mesh.userData.renderer === undefined ? mesh.parent?.userData.layer : 0)) ?? 0;
    const converted = new Map<string, Promise<THREE.Material>>();
    const probeIds = new Map<ReflectionProbe, number>();
    await Promise.all(
      meshes.map(async (mesh) => {
        const srcs = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        const lit = lightReaches(light, layerOf(mesh));
        // the reflection URP gives this renderer (the URP Lit variants read it): Unity's own pick where
        // it sits in two probes (UNITY_PROBES), else probeFor's rule
        const path = unityProbes && (nodePaths.get(mesh) ?? (mesh.parent ? nodePaths.get(mesh.parent) : undefined));
        const named = path ? unityProbes[path] : undefined;
        const unityProbe = named !== undefined ? probes.find((p) => p.name === named) : undefined;
        if (unityProbe) unityMatched.add(path!);
        const probe = unityProbe ?? probeFor(probes, bounds(mesh), sky);
        const mats = await Promise.all(
          srcs.map(async (s) => {
            // one conversion per material, light state and (for the materials that reflect one) probe:
            // batches group renderers by it (batchVenue). By probe object, not name: stage 18 has two
            // probes called "Reflection Probe"
            const own = readsProbe(s) ? probe : undefined;
            const key = `${s.uuid}|${lit}|${own ? (probeIds.get(own) ?? probeIds.set(own, probeIds.size).get(own)) : ""}`;
            if (!converted.has(key)) converted.set(key, convert(s as THREE.MeshStandardMaterial, lit, own));
            const m = await converted.get(key)!;
            // one instance per renderer: the timelines set properties per renderer, like Unity's
            // material instances
            if (m === off) return m;
            if (m.userData.glass) return copyGlassMaterial(m as THREE.ShaderMaterial, own);
            if (m.userData.ocean) return copyOceanMaterial(m as THREE.ShaderMaterial, own, !!mesh.geometry.attributes.tangent);
            const copy = m.userData.lightbake || m.userData.roomBg || m.userData.skyDome || m.userData.unlitGraph
              ? copyLightbakeMaterial(m as THREE.ShaderMaterial) : m.clone();
            // the copy's uniforms are its own: give the swaying ones the stage's clock back, and register
            // the reflecting ones with their probe (a realtime probe hands its users each new render)
            if (m.userData.unlitGraph) (copy as THREE.ShaderMaterial).uniforms.uTime = this.venueClock;
            if (m.userData.lightbake && own) bindProbe(copy as THREE.ShaderMaterial, own);
            this.venueSources.set(copy, m);
            return copy;
          }),
        );
        mesh.material = Array.isArray(mesh.material) ? mats : mats[0];
        if (!timed) {
          srcs.forEach((s, i) => {
            const gi = (gltf.parser.associations.get(s) as { materials?: number } | undefined)?.materials;
            if (gi !== undefined && mats[i] !== off) this.venueGltfMaterial.set(mats[i], gi);
          });
        }
      }),
    );
    // a re-export that renames a listed renderer or drops its probe would quietly fall back to probeFor
    for (const path of Object.keys(unityProbes ?? {})) {
      if (!unityMatched.has(path)) console.warn(`UNITY_PROBES: ${this.index.stage} has no renderer ${path} or no probe ${unityProbes![path]}`);
    }
    if (!timed) {
      this.venueMeshes = meshes;
      this.venueByGltfMaterial.clear();
      for (const mesh of meshes) {
        for (const c of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
          const gi = this.venueGltfMaterial.get(c);
          if (gi === undefined) continue;
          const list = this.venueByGltfMaterial.get(gi);
          if (list) list.push(c);
          else this.venueByGltfMaterial.set(gi, [c]);
        }
      }
    }
    // Renderers the game starts disabled (DMX beams, effects) stay hidden.
    gltf.scene.traverse((o) => {
      if (o.userData.rendererEnabled === false) o.visible = false;
    });
    if (!timed) this.venuePaths = venuePaths(gltf); // the timed objects' GLB (loadTimed) borrows only the materials
  }

  /**
   * The venue's time-driven objects (timedAssets.ts: 3d_stage_02's fountain clocks and Shinkansen), for
   * lives whose index has the stream's wall clock (dateTime). They go in with the venue and show with it.
   */
  private async loadTimed(stage: string) {
    if (!this.index.dateTime) return;
    const json: TimedJson | null = await fetch(`${this.assetBase}/stage/${stage}_timed.json`)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    if (!json || this.disposed) return;
    const glb = json.triggers.length
      ? await this.loader.loadAsync(`${this.assetBase}/stage/${stage}_timed.glb`).catch(() => null)
      : null;
    if (glb) await this.prepareVenue(glb, true);
    const file = json.clocks[0]?.particles.texture;
    const texture = file
      ? await new THREE.TextureLoader().loadAsync(`${this.assetBase}/stage/${file}`).catch(() => null)
      : null;
    if (texture) texture.colorSpace = THREE.NoColorSpace; // gamma-space project: sample as stored
    if (this.disposed) return texture?.dispose();
    this.timed = new TimedAssets(json, glb, this.renderer, texture);
    this.scene.add(this.timed.group);
    this.invalidate();
  }

  /**
   * The room props the recording spawns (props.json, scripts/alst_export.py; With×MEETS only), from
   * live/prop/<3d_prop_NNN>/ (export_costume.py), only those the venue lists, as in the game. They go under
   * the venue, so they show with it.
   */
  private async loadProps(venue: THREE.Object3D) {
    if (!this.index.props) return;
    const data: PropsJson | null = await fetch(`${this.liveBase}/props.json`)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    if (!data || this.disposed) return;
    const entries = data.props.filter((e) => venueHasProp(this.index.stage, e.prop));
    const models = new Map<number, Promise<THREE.Object3D | null>>();
    for (const entry of entries) {
      if (!models.has(entry.prop)) {
        const id = propAssetId(entry.prop);
        models.set(entry.prop, this.loader.loadAsync(`${this.assetBase}/prop/${id}/${id}.glb`).then(prepareProp)
          .then(async (model) => (await this.warm(model), model)) // its copies share its materials and textures
          .catch((e) => (console.warn(`[live] prop ${id}:`, e), null)));
      }
    }
    for (const entry of entries) {
      const model = await models.get(entry.prop)!;
      if (!model || this.disposed) continue;
      // every spawn is a copy of the untouched model (one shown already may have a picture on its screen)
      const scene = model.clone();
      const root = scene.children[0] ?? scene; // the prefab root: what WorldPosition/WorldRotation move
      venue.add(scene);
      const screens = entry.images?.length ? new TvScreens(scene, this.assetBase, () => this.invalidate()) : null;
      this.roomProps.push({ entry, root, rest: { position: root.position.clone(), quaternion: root.quaternion.clone() }, screens });
    }
    this.invalidate();
  }

  /**
   * The realtime reflection probes (stages 01, 18), after this frame's venue lighting: the engine
   * re-renders them every frame, and the venue changes only with the timelines' lighting (a function of
   * t), so recapture after loading and whenever the lighting's time moved, at most 10 times a second. A
   * skipped capture asks for another frame, so a paused seek still ends with a current one.
   */
  private captureProbes(t: number) {
    if (!this.realtimeProbes.length || !this.venue) return;
    const moved = !!this.lighting && t !== this.probesCapturedAt;
    if (!this.probesDirty && !moved) return;
    const now = performance.now();
    if (!this.probesDirty && now - this.probesRenderedAt < 100) {
      this.dirty = true;
      return;
    }
    // world matrices are current after posing; don't let each of the six renders recompute them
    const auto = this.scene.matrixWorldAutoUpdate;
    this.scene.matrixWorldAutoUpdate = false;
    for (const r of this.realtimeProbes) r.capture(this.renderer, this.scene, this.venue);
    this.scene.matrixWorldAutoUpdate = auto;
    this.probesDirty = false;
    this.probesRenderedAt = now;
    this.probesCapturedAt = t;
  }

  /**
   * A concert whose song and MC timelines aren't in any dump (it lists timelines, but no renderers.json exists): the
   * venue keeps its materials' own values. Not set for rooms (With×MEETS lists no timelines: the game lit them with
   * their lightmaps alone) or when the download failed for another reason.
   */
  lightingMissing = false;
  /**
   * The concert has lighting, but some segments' timelines aren't in any dump: they play another hall stage's
   * version (`standIn`) or the export's `fallback` house lights, or stay unlit.
   */
  lightingPartial = false;

  /** Per-segment material lighting of the live (renderers.json), once the venue is in. */
  private async loadStageLighting() {
    let status = 0;
    const data: RenderersJson | null = await fetch(`${this.liveBase}/renderers.json`)
      .then((r) => ((status = r.status), r.ok ? r.json() : null))
      .catch(() => null);
    this.lightingMissing = !data && status === 404 && !!this.index.timelines?.length;
    this.lightingPartial = !!data && (this.index.timelines ?? []).some((s) => !data.timelines[s.timeline] || !!data.timelines[s.timeline].standIn);
    if (!data || this.disposed) return;
    this.renderersData = data;
    const paths = this.venuePaths;
    this.lighting = new StageLighting(
      data, this.index.timelines, (p, tl) => paths.get(p) ?? this.timelineProps?.materialsAt(p, tl) ?? [], this.liveBase,
      (track, values) => this.applyAvatarTrack(track, values),
      () => this.invalidate(),
    );
    this.probesDirty = true; // the venue's look changed
    // venue renderers only: timeline props (timeline-props.glb) aren't grouped, nor with the venue's (BGP's `Wire_Densyoku (1)`
    // names the prop Densyoku_2603_merge, alone on its material there)
    this.lighting.sharedWith = (m) => this.venueByGltfMaterial.get(this.venueGltfMaterial.get(m) ?? -1) ?? [m];
    this.lighting.probeTarget = {
      own: (name) => this.venueProbes.find((p) => p.name === name)?.intensity,
      // a track binds by name: every probe of that name (Unity's path binding can't tell them apart either)
      set: (name, intensity) => {
        for (const p of this.venueProbes) {
          if (p.name !== name) continue;
          for (const m of p.users) m.uniforms.uEnvIntensity.value = intensity ?? p.intensity;
        }
      },
    };
    this.invalidate();
  }

  /** The members' CharacterLighting: an avatar track's values on the matching members' materials. */
  private applyAvatarTrack(track: RendererTrack, values: AvatarValues) {
    for (const cid of track.characters ?? []) {
      const rig = this.members.get(cid)?.active;
      if (!rig?.slots.length) continue;
      let bindings = rig.trackBindings.get(track);
      if (!bindings) rig.trackBindings.set(track, (bindings = bindAvatarTrack(track, rig.slots)));
      this.avatarWriter.apply(values, bindings);
    }
  }

  /**
   * The venue's moving lights (dmx.json, scripts/export_live_dmx.py): the cues the timelines play on
   * the fixtures (dmx.ts), drawn as beam cones, floor pools and string lights on the venue's own
   * nodes (dmxRender.ts). Absent for lives exported before it.
   */
  private async loadDmx(venue: THREE.Object3D) {
    const data: DmxJson | null = await fetch(`${this.liveBase}/dmx.json`)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    if (!data || this.disposed) return;
    // a segment's cues load when it's first reached: redraw when they arrive (it may be paused there)
    const load = (path: string): Promise<DmxTimelineJson | null> =>
      fetch(`${this.liveBase}/${path}`)
        .then((r) => (r.ok ? r.json() : null))
        .finally(() => this.invalidate());
    this.dmxFixturePaths = data.fixtures.map((f) => f.path);
    this.dmx = new DmxEngine(data, this.index.timelines, load);
    this.dmxRender = new DmxRenderer(this.dmx, venue, this.liveBase, () => this.invalidate());
    if (this.timelineProps) this.dmxRender.adoptDecals(this.timelineProps.decals); // whichever loads last
    this.invalidate();
    for (const cam of [this.camera, this.mirrorCamera]) cam.layers.enable(DMX_LAYER);
  }

  /** The members' drawn meshes (their costume looks, not the outline twins), for the projected light patterns. */
  private *memberMeshes(): Iterable<THREE.Mesh> {
    for (const m of this.members.values()) for (const l of m.active?.looks ?? []) yield l.mesh;
  }

  /** The timelines' particle effects are part of the show on the 3D stage, left out of Practice's plain look. */
  /** The video on the venue's screens (screens.json, scripts/export_live_screens.py; venueScreens.ts). */
  private async loadScreens() {
    if (!this.index.timelines?.length) return; // only the concerts' timelines play any
    const data: ScreensJson | null = await fetch(`${this.liveBase}/screens.json`)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    if (!data || this.disposed) return;
    const screens = new VenueScreens(data, this.index.timelines, this.liveBase, this.assetBase, () => this.invalidate());
    this.scene.add(screens.group, screens.venueGroup);
    screens.buildAll();
    await this.warm(screens.group); // their programs compile now, not on a song's first frame
    await this.warm(screens.venueGroup);
    screens.hide();
    screens.showVenue(false, () => false); // until the frame loop shows them with the venue
    if (this.disposed) return screens.dispose();
    this.screens = screens;
    this.invalidate();
  }

  /**
   * The timeline prefabs' own meshes (timeline-props.json + .glb, scripts/export_live_timeline_props.py), drawn
   * with the venue's materials; part of the venue, shown with it.
   */
  private async loadTimelineProps() {
    if (!this.index.timelines?.length) return;
    const json: TimelinePropsJson | null = await fetch(`${this.liveBase}/timeline-props.json`)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    if (!json || this.disposed) return;
    const glb = await this.loader.loadAsync(`${this.liveBase}/timeline-props.glb`).catch(() => null);
    if (!glb || this.disposed) return;
    await this.prepareVenue(glb, true);
    // a venue object is on while renderers.json's activations have it on, from its inactive scene state
    const props = new TimelineProps(json, glb, this.index.timelines, (p, t) => this.venueActs?.stateAt(p, t, false).on ?? false);
    if (this.disposed) return props.dispose();
    this.scene.add(props.group);
    this.timelineProps = props;
    this.dmxRender?.adoptDecals(props.decals); // the mirror ball's dots read the moving lights' depth
    this.lighting?.rebind(); // their renderer tracks find their materials now
    this.invalidate();
  }

  /** Offline export: the screens show the frame for t (true without screens). */
  screensReady(t: number): boolean {
    return !this.screens || !this.effectsShown || this.screens.readyAt(t);
  }

  private get effectsShown() {
    return !!this.venue?.visible && !this.plain;
  }

  /**
   * The particle effects the timelines switch on (effects.json, scripts/export_live_effects.py; timelineEffects.ts).
   * They go in with the venue and show with it. Absent for lives exported without them.
   */
  private async loadEffects() {
    if (!this.index.timelines?.length) return; // only the concerts' timelines have any
    const data: EffectsJson | null = await fetch(`${this.liveBase}/effects.json`)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    if (!data || this.disposed) return;
    this.effects = new TimelineEffects(data, this.index.timelines, this.liveBase, () => this.invalidate());
    this.scene.add(this.effects.group);
    this.gobos = new AvatarGobos();
    this.invalidate();
  }

  /**
   * The venue's crowd (export_live_audience.py: live/crowd/<id>_audience.json + .glb; audience.ts) and the live's
   * audience tracks (audience.json). Absent for venues without one (the rooms) and lives exported before it.
   */
  private async loadAudience(id: string) {
    const base = `${this.assetBase}/crowd`;
    const data: AudienceStageJson | null = await fetch(`${base}/${id}_audience.json`)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    if (!data || this.disposed) return;
    const [gltf, tracks] = await Promise.all([
      this.loader.loadAsync(`${base}/${id}_audience.glb`).catch((e) => (console.warn(`[live] audience ${id}:`, e), null)),
      this.index.timelines?.length
        ? fetch(`${this.liveBase}/audience.json`).then((r) => (r.ok ? (r.json() as Promise<AudienceJson>) : null)).catch(() => null)
        : Promise.resolve(null),
    ]);
    if (!gltf || this.disposed) return;
    this.crowdModel = new Audience(gltf.scene, data, base, () => this.invalidate(), tracks?.penlights);
    // a live without audience tracks (no timeline bundles) still has the operator's reactions
    const reactions = this.index.audienceReactions ?? [];
    if (tracks || (reactions.length && this.index.timelines?.length)) {
      const data: AudienceJson = tracks ?? { stage: this.index.stage ?? null, timelines: {} };
      this.crowdTracks = new AudienceTimeline(data, this.index.timelines, this.liveBase, () => this.invalidate(), reactions);
    }
    this.scene.add(this.crowdModel.group);
    this.invalidate();
  }

  /** The venue's own particles (export_live_effects.py --venue; timelineEffects.ts VenueEffects); absent for most venues. */
  private async loadVenueEffects(id: string) {
    const base = `${this.assetBase}/stage-fx`;
    const data: EffectsTimelineJson | null = await fetch(`${base}/${id}.json`)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    if (!data || this.disposed) return;
    this.venueFx = new VenueEffects(data, `${base}/${id}`, () => this.invalidate());
    this.scene.add(this.venueFx.group);
    this.wireActivations();
    this.invalidate();
  }

  /**
   * The venue objects the timelines switch (renderers.json activations; venueActivations.ts). Built after batchVenue,
   * whose batches leave hidden renderers out and then follow their visibility.
   */
  private setupActivations(venue: THREE.Object3D) {
    const tls = this.renderersData?.timelines ?? {};
    // the fixtures' own parts (竜胆祭's laser BeamRoots) are switched by DmxEngine.inactiveParts, from dmx.json
    const fixture = (p: string) => this.dmxFixturePaths.some((f) => p === f || p.startsWith(`${f}/`));
    const acts = Object.fromEntries(Object.entries(tls).map(([k, v]) => [k, v.activations?.filter((a) => !fixture(a.path))]));
    if (!Object.values(acts).some((a) => a?.length)) return;
    this.venueActs = new VenueActivations(venue, this.index.timelines ?? [], acts);
    const missing = this.venueActs.missing;
    if (missing.length) console.info(`[live] activations on objects the venue export doesn't have: ${missing.join(", ")}`);
    this.wireActivations();
  }

  /** The venue's particle systems follow the activations too, whichever of the two loads last. */
  private wireActivations() {
    const acts = this.venueActs;
    if (acts && this.venueFx) this.venueFx.setActivations(acts.trackedPaths, (p, t, initial) => acts.stateAt(p, t, initial));
  }

  /** Draw the venue's like renderers as batches (venueBatch.ts). */
  private batchVenue(venue: THREE.Object3D) {
    if (this.disposed) return;
    try {
      batchVenue(venue, this.venueMeshes, {
        sourceOf: (m) => this.venueSources.get(m),
        driven: this.lighting?.drivenMaterials() ?? new Set(),
        skipLayer: DMX_LAYER,
        onBatch: (batch, meshes) => {
          this.dmxRender?.replaceReceivers(batch, meshes);
          this.venueBatched = { batched: this.venueBatched.batched + meshes.length, batches: this.venueBatched.batches + 1 };
        },
      });
    } catch (e) {
      console.warn("[live] venue batching:", e); // the batches made so far stand; the rest draw as before
    }
    this.invalidate();
  }

  /** The DMX engine and renderer, for debugging in devtools (window.__liveStage.lights). */
  get lights() {
    return this.dmx ? { engine: this.dmx, renderer: this.dmxRender } : null;
  }

  /** Costume or plain materials (the `plain` option). */
  private setLook(rig: Rig, plain: boolean) {
    const key = plain ? "plain" : "costume";
    if (rig.lookKey === key) return;
    rig.lookKey = key;
    this.applyLook(rig.looks, plain);
  }

  /** Put the costume or plain materials on `looks` (see setLook). */
  private applyLook(looks: LookMesh[], plain: boolean) {
    for (const l of looks) {
      const mats = plain ? l.plain : l.costume;
      l.mesh.material = l.array ? mats : mats[0];
      // the game pass reads its object space per draw; MeshToon has no such uniforms
      if (l.objectSpace) l.mesh.onBeforeRender = plain ? () => {} : l.objectSpace;
      if (l.outline) l.outline.visible = l.outlineOn = !plain;
      l.mesh.renderOrder = l.order;
      if (l.outline) l.outline.renderOrder = l.order + 0.5;
    }
  }

  /** Earliest time >= t when member m is on stage (t itself if she is; Infinity if never again). */
  private nextOnStage(m: Member, t: number): number {
    if (this.visibleAt(m, t)) return t;
    for (const v of m.visibility) if (v.visible && v.t >= t) return v.t;
    return Infinity;
  }

  /**
   * Preload costumes in priority order: first the active costumes of members on stage at `t0`,
   * then remaining costumes two at a time in the background so initial motion/model fetches aren't
   * starved by off-stage members or encore outfits.
   */
  preload(t0 = 0) {
    if (this.lowMemory) {
      // the rest load when the playhead needs them (update)
      for (const m of this.members.values()) {
        const costume = this.costumeAt(m, t0);
        if (costume && this.visibleAt(m, t0)) void this.loadRig(m, costume);
      }
      return;
    }
    const first: Promise<Rig | null>[] = [];
    const later: { m: Member; costume: string; sortKey: number }[] = [];
    for (const m of this.members.values()) {
      const active = this.costumeAt(m, t0);
      const staged = this.visibleAt(m, t0);
      const nextOnStage = this.nextOnStage(m, t0);
      for (const c of m.worn) {
        if (staged && c.costume === active) {
          first.push(this.loadRig(m, c.costume));
        } else {
          const dist = c.costume === active ? nextOnStage : Math.max(nextOnStage, c.from);
          later.push({ m, costume: c.costume, sortKey: dist });
        }
      }
    }
    later.sort((a, b) => a.sortKey - b.sortKey);
    void Promise.all(first).then(async () => {
      let idx = 0;
      const worker = async () => {
        while (!this.disposed && idx < later.length) {
          const item = later[idx++];
          // the cast may have replaced it since this list was made
          if (item.m.worn.some((c) => c.costume === item.costume)) await this.loadRig(item.m, item.costume);
        }
      };
      await Promise.all([worker(), worker()]);
    });
  }

  /** Grow `box` round a member's solved joints in world space (cullMembers, Photo Studio's framing). */
  private jointBox(rig: Rig, pose: Pose, box: THREE.Box3) {
    rig.solver.globalPositions(pose).forEach((p, i) => {
      // the hips' ancestors (the avatar root) sit at the costume root in the solver's frame, not on her
      if (!rig.solver.hipsAncestors.has(i)) box.expandByPoint(TMP_V.set(-p[0], p[1], p[2])); // toGltfT
    });
  }

  /**
   * Member m's bounds for cullMembers: the sphere round her solved joints plus MEMBER_MARGIN, and round
   * the props she holds this frame (placeItems has placed them; a flag can reach well past her).
   */
  private memberBounds(m: Member, rig: Rig, pose: Pose, model: THREE.Object3D) {
    this.jointBox(rig, pose, TMP_BOX.makeEmpty());
    TMP_BOX.getBoundingSphere(m.bounds);
    m.bounds.radius += MEMBER_MARGIN;
    // her largest extent, so a kneeling or lying member (or one seen from above) isn't taken for a far one
    TMP_BOX.getSize(TMP_V);
    m.height = Math.max(TMP_V.x, TMP_V.y, TMP_V.z) + HEAD_TOP;
    model.updateWorldMatrix(true, false); // posing leaves world matrices to render()
    for (const h of m.heldItems) {
      const local = h.userData.sphere as THREE.Sphere | undefined; // prepared on load (itemHolder)
      if (h.visible && local) m.bounds.union(TMP_SPHERE.copy(local).applyMatrix4(TMP_MAT.multiplyMatrices(model.matrixWorld, h.matrix)));
    }
  }

  /** How tall (CSS px) something `size` m tall at `pos` looks in a view. */
  private pxTall(size: number, pos: THREE.Vector3, cam: THREE.PerspectiveCamera): number {
    const d = Math.max(0.1, cam.position.distanceTo(pos));
    return (size / (2 * d * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)))) * this.renderer.getSize(TMP_SIZE).y;
  }

  setVisible(cid: number, visible: boolean) {
    const m = this.members.get(cid);
    if (m) m.visible = visible;
    this.invalidate();
  }

  /** Costumes whose model is still downloading or being set up (Auto quality waits these out). */
  rigsLoading(): number {
    let n = 0;
    for (const m of this.members.values()) for (const r of m.ready.values()) if (r.loading) n++;
    return n;
  }

  /** Memory and load counters for the debug overlay and the crash detector (diagnostics.ts). */
  diagnostics(): StageDiagnostics {
    let rigs = 0;
    let astcRigs = 0;
    let texBytes = 0;
    for (const m of this.members.values()) {
      for (const r of m.ready.values()) {
        if (!r.model) continue;
        rigs++;
        if (r.astc) astcRigs++;
        texBytes += r.textureBytes;
      }
    }
    const mem = this.renderer.info.memory;
    const canvas = this.renderer.domElement;
    return {
      motion: this.store.stats(),
      lip: this.lips.stats(),
      sub: this.subs.stats(),
      rigs,
      textureMB: texBytes / 1e6,
      astcRigs,
      textureCap: this.textureCap,
      rigsFreed: this.freedRigs,
      lowMemory: this.lowMemory,
      geometries: mem.geometries,
      textures: mem.textures,
      drawCalls: this.renderer.info.render.calls,
      canvas: `${canvas.width}×${canvas.height}`,
      venue: this.showStage,
      venueBatched: this.venueBatched,
      venueHidden: this.venueHidden,
      culled: this.cullMembers ? this.culled : null,
    };
  }

  loadedModels(): { loaded: number; total: number; missing: number } {
    let loaded = 0, total = 0, missing = 0;
    for (const m of this.members.values()) {
      for (const costume of new Set(m.worn.map((c) => c.costume))) {
        total++;
        const r = m.ready.get(costume);
        if (r && !r.loading) r.model ? loaded++ : missing++;
        else if (m.failed.has(costume)) missing++;
      }
    }
    return { loaded, total, missing };
  }

  /** Names of visible on-stage members at time `t` whose 3D costume GLB is still loading. */
  pendingStageModels(t: number): string[] {
    const out: string[] = [];
    for (const m of this.members.values()) {
      if (!m.visible || !this.visibleAt(m, t)) continue;
      const costume = this.costumeAt(m, t);
      if (!costume || m.failed.has(costume)) continue;
      const r = m.ready.get(costume);
      if (!r || r.loading) out.push(m.name);
    }
    return out;
  }

  /**
   * Write a solved pose into the rig's bones (local transforms) and copy the body's spine, neck, head and
   * eyes onto the face rig (FaceBonesCopier). It leaves the model's world matrices for render() to work out (once per frame), so
   * code that reads a bone's matrixWorld before then updates that bone's chain itself (placeItems,
   * placeShadow, memberBounds).
   */
  private applyPose(rig: Rig, pose: Pose) {
    const { solver, nodes } = rig;
    const hips = solver.av.hips;
    pose.localR.forEach((q, i) => {
      const n = nodes[i];
      if (!n || solver.hipsAncestors.has(i) || i === hips) return;
      const g = toGltfQ(q);
      n.quaternion.set(g[0], g[1], g[2], g[3]);
    });
    const hn = nodes[hips];
    if (hn) {
      // The solved hips are in the costume root's space (the Animator's). Unity places them there whatever the nodes
      // above them hold, and leaves those nodes as they are: undo their rest transforms instead of zeroing them
      // (Tsuzuri's 3d_costume_3018102201 has Reference at (0, -0.849, 0.056) under Model at (0, 0.849, -0.056);
      // zeroing Reference alone lifted her 0.85 m).
      const t = toGltfT(pose.hipsT);
      const g = toGltfQ(pose.localR[hips]);
      if (rig.hipsParentInv === undefined) rig.hipsParentInv = hipsParentInverse(hn, rig.model);
      if (rig.hipsParentInv) {
        _mat.compose(_pos.set(t[0], t[1], t[2]), _quat.set(g[0], g[1], g[2], g[3]), _one)
          .premultiply(rig.hipsParentInv)
          .decompose(hn.position, hn.quaternion, _scale);
      } else {
        hn.position.set(t[0], t[1], t[2]);
        hn.quaternion.set(g[0], g[1], g[2], g[3]);
      }
    }
    // the game's FaceBonesCopier: the face rig takes the body's spine, neck, head and eyes
    rig.copyFaceBones?.();
  }

  /**
   * Put the props member m holds at time t on their bones (call after posing): a holder under the
   * rig's model at the bone's world position and rotation without its scale, like ItemSyncTransform,
   * with the prefab inside it keeping its root's grip offset. A prop belongs to the costume it was
   * spawned with (the game destroys and respawns them at each costume change), so it isn't carried
   * onto the next costume, which the viewer shows slightly early. A reassigned slot holds her source performer's props, and
   * a cast costume holds those of the recorded costume it stands in for. A PJSK stand-in holds them at its own bone,
   * turned like her hidden bone: its hand IK gives its hand her hand's normalized rotation (handIk.ts), and the bone
   * copy without an Avatar her rotation outright, so her bone's frame is the grip's either way.
   */
  private placeItems(m: Member, rig: Rig, t: number, show: boolean) {
    const model = rig.model;
    const held = new Set<THREE.Object3D>();
    const src = this.members.get(m.source) ?? m;
    for (const entry of show && model ? itemsAt(this.items[String(src.cid)], t) : []) {
      let owner = src.costumes[0]?.costume;
      for (const c of src.costumes) if (c.from <= entry.from) owner = c.costume;
      if (owner !== this.entryAt(src.costumes, t)?.costume) continue;
      const record = this.itemTable[String(entry.item)];
      const boneName = record ? humanBoneName(record.bone) : null;
      const bone = boneName !== null ? rig.nodes[rig.solver.av.bones[boneName] ?? -1] : null;
      if (!bone || !model) continue;
      const holder = this.itemHolder(m.cid, entry.item);
      if (holder.parent !== model) model.add(holder);
      bone.updateWorldMatrix(true, false);
      bone.matrixWorld.decompose(_pos, _quat, _scale);
      const standIn = rig.pjsk?.targetOf(bone); // rig.pjsk.update() has posed it
      if (standIn) {
        standIn.updateWorldMatrix(true, false);
        _pos.setFromMatrixPosition(standIn.matrixWorld);
      }
      holder.matrix.copy(_inv.copy(model.matrixWorld).invert()).multiply(_mat.compose(_pos, _quat, _one));
      holder.matrixWorldNeedsUpdate = true;
      holder.visible = true;
      held.add(holder);
    }
    for (const h of m.heldItems) if (!held.has(h)) h.visible = false;
    m.heldItems = held;
  }

  /**
   * The costumes member m needs around t (update() loads and marks them): her current one while she's
   * on stage or comes on within RIG_LOOKAHEAD_S, and the next one if she changes into it within
   * RIG_LOOKAHEAD_S and is on stage then.
   */
  private neededCostumes(m: Member, t: number): { current: string | null; next: string | null } {
    const current = this.nextOnStage(m, t) < t + RIG_LOOKAHEAD_S ? (this.costumeEntryAt(m, t)?.costume ?? null) : null;
    const change = m.worn.find((c) => c.from > t && c.from < t + RIG_LOOKAHEAD_S);
    const next = change && this.nextOnStage(m, change.from) < change.from + RIG_LOOKAHEAD_S ? change.costume : null;
    return { current, next };
  }

  /** lowMemory: free costumes that aren't needed at t and haven't been for RIG_IDLE_MS. */
  private sweepRigs(t: number) {
    const now = performance.now();
    if (now - this.lastRigSweep < RIG_SWEEP_MS) return;
    this.lastRigSweep = now;
    for (const m of this.members.values()) {
      const { current, next } = this.neededCostumes(m, t);
      for (const [costume, rig] of m.ready) {
        if (costume === current || costume === next) continue;
        if (!rig.loading && rig.model && now - rig.lastUsed > RIG_IDLE_MS) this.unloadRig(m, costume, rig);
      }
    }
  }

  /**
   * Free a loaded costume's GPU memory: its geometry, materials (both looks) and textures. Props held
   * on it are detached first (their holders are reused by the next costume), and the stage's shared
   * toon gradient is kept. loadRig fetches it again (from the browser cache) if it's needed later.
   */
  private unloadRig(m: Member, costume: string, rig: Rig) {
    const model = rig.model;
    if (!model) return;
    this.dropPjsk(rig.pjsk);
    rig.pjsk = null;
    rig.pjskWanted = null;
    rig.pjskHumanoid = null;
    rig.pjskFrame = null;
    const holders = new Set(this.itemHolders.values());
    for (const child of [...model.children]) {
      if (holders.has(child)) {
        model.remove(child);
        child.visible = false;
        m.heldItems.delete(child);
      }
    }
    rig.cloth?.dispose();
    rig.cloth = null;
    this.scene.remove(model);
    this.freeParts([model], rig.looks);
    if (m.active === rig) m.active = null;
    m.ready.delete(costume);
    m.rigs.delete(costume);
    this.freedRigs++;
  }

  /**
   * Free the GPU side of the meshes under `roots` (out of the scene) and of `looks`' materials, keeping
   * whatever is still used elsewhere: the stage's gradient, and textures, geometries and skeletons the
   * scene, `keep` (a model being built) or any other look shares (gameToonMaterial's 1×1 defaults, …).
   */
  private freeParts(roots: THREE.Object3D[], looks: LookMesh[], keep: THREE.Object3D[] = []) {
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    const textures = new Set<THREE.Texture>();
    const skeletons = new Set<THREE.Skeleton>();
    const addMaterial = (mat: MaterialSlot) => {
      for (const x of materialList(mat)) {
        if (materials.has(x)) continue;
        materials.add(x);
        for (const tex of materialTextures(x)) textures.add(tex);
      }
    };
    for (const root of roots) {
      root.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh || AvatarGobos.isOverlay(o)) return; // the overlays share their mesh's geometry and one material
        geometries.add(mesh.geometry);
        addMaterial(mesh.material);
        const skin = (o as THREE.SkinnedMesh).skeleton;
        if (skin) skeletons.add(skin); // its bone texture
      });
    }
    for (const l of looks) {
      addMaterial(l.costume);
      addMaterial(l.plain);
      addMaterial(l.exported);
    }
    textures.delete(this.gradient);
    const inUse = (mat: MaterialSlot) => {
      for (const x of materialList(mat)) for (const tex of materialTextures(x)) textures.delete(tex);
    };
    const used = (o: THREE.Object3D) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      inUse(mesh.material);
      geometries.delete(mesh.geometry);
      const skin = (o as THREE.SkinnedMesh).skeleton;
      if (skin) skeletons.delete(skin);
    };
    this.scene.traverse(used);
    for (const k of [...keep, ...this.clones]) k.traverse(used);
    const freed = new Set(looks);
    for (const other of this.members.values()) {
      for (const r of other.ready.values()) {
        for (const l of r.looks) {
          if (freed.has(l)) continue;
          inUse(l.costume);
          inUse(l.plain);
          inUse(l.exported);
        }
      }
    }
    for (const g of geometries) g.dispose();
    for (const mat of materials) mat.dispose();
    for (const tex of textures) tex.dispose();
    for (const s of skeletons) s.dispose();
  }

  /** Her foot shadow from the posed hips, feet and toes (footShadow.ts), at the avatar root's height. */
  private placeShadow(m: Member, rig: Rig, entry: Member["costumes"][number]) {
    const bone = (name: string, out: THREE.Vector3) => {
      const n = rig.nodes[rig.solver.av.bones[name] ?? -1];
      if (!n) return false;
      n.updateWorldMatrix(true, false);
      out.setFromMatrixPosition(n.matrixWorld);
      return true;
    };
    const p = SHADOW_POINTS;
    if (!(bone("Hips", p[0]) && bone("LeftFoot", p[1]) && bone("RightFoot", p[3]))) return;
    if (!bone("LeftToes", p[2])) p[2].copy(p[1]);
    if (!bone("RightToes", p[4])) p[4].copy(p[3]);
    m.shadow!.place(p[0], p[1], p[2], p[3], p[4], entry.root[1]);
    m.shadow!.object.visible = true;
  }

  /** Start loading the props member m (or her slot's source) is given anywhere in the live (a few small GLBs each). */
  private preloadItems(m: Member) {
    for (const e of this.items[String(m.source)] ?? []) this.itemHolder(m.cid, e.item);
  }

  private itemHolder(cid: number, item: number): THREE.Object3D {
    const key = `${cid}:${item}`;
    let holder = this.itemHolders.get(key);
    if (!holder) {
      const h = new THREE.Group();
      h.name = `item:${key}`;
      h.matrixAutoUpdate = false;
      h.visible = false;
      h.userData.castSwapKeep = true; // under her rig, but placeItems puts it in a PJSK stand-in's hand: not hidden with her
      holder = h;
      this.itemHolders.set(key, h);
      const id = itemAssetId(item);
      this.loader
        .loadAsync(`${this.assetBase}/item/${id}/${id}.glb`)
        .then(prepareItem)
        .then(async (model) => (await this.warm(model), model))
        .then((model) => {
          if (this.disposed) return;
          // its bounds in the holder's space, for cullMembers (memberBounds)
          model.updateMatrixWorld(true);
          h.userData.sphere = new THREE.Box3().setFromObject(model).getBoundingSphere(new THREE.Sphere());
          markOccluder(model);
          h.add(model);
          this.invalidate();
        })
        .catch((e) => console.warn(`[live] item ${id}:`, e));
    }
    return holder;
  }

  private drawSkeleton(m: Member, rig: Rig, pose: Pose, show: boolean) {
    m.skeleton.visible = show;
    if (!show) return;
    const g = rig.solver.globalPositions(pose);
    const av = rig.solver.av;
    const pts: number[] = [];
    av.nodes.forEach((nd, i) => {
      if (nd.parent < 0 || rig.solver.hipsAncestors.has(nd.parent)) return;
      const a = toGltfT(g[nd.parent]);
      const b = toGltfT(g[i]);
      pts.push(...a, ...b);
    });
    const geom = m.skeleton.geometry;
    const attr = geom.getAttribute("position") as THREE.BufferAttribute | undefined;
    if (!attr || attr.count * 3 !== pts.length) geom.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    else {
      (attr.array as Float32Array).set(pts);
      attr.needsUpdate = true;
    }
    geom.computeBoundingSphere();
  }

  /** Whether member m's face is animated this frame (the `faces` option). */
  private facesFor(m: Member): boolean {
    if (this.faces === "all") return true;
    if (this.faces === "off") return false;
    const big = (cam: THREE.PerspectiveCamera) => this.pxTall(FACE_HEAD, m.hips, cam) >= FACE_MIN_PX;
    return big(this.camera);
  }

  /**
   * Scrub LOD: the timeline is being dragged (call on each of the drag's seeks). For SCRUB_HOLD_MS after, the cloth
   * isn't simulated: each frame starts it over from the pose, as a jump does, instead of stepping it through the small
   * seeks a drag makes (up to five 50 Hz steps a frame, the costliest frames on a phone's CPU); a PJSK stand-in's
   * springs aren't stepped either. Where the drag stops the cloth is as a click there leaves it. (The hold, not the
   * pointer's release, ends it: the drag's last seek may be drawn after the release.)
   */
  scrubbed() {
    this.scrubUntil = performance.now() + SCRUB_HOLD_MS;
  }

  /** Something changed that update(t) would draw differently: a load finished, a setting moved. */
  invalidate() {
    this.dirty = true;
  }

  /** The lips and helper bones at t have arrived (or don't exist): what an offline render waits for besides motion. */
  timedReady(t: number): boolean {
    return this.lips.ready(t) && (!this.subBones || this.subs.ready(t));
  }

  /** Whether update(t) would draw a different frame from the last one (see `dirty`). */
  needsUpdate(t: number): boolean {
    // the stores retry a failed chunk on a later prefetch, and while idle update() doesn't run
    this.store.prefetch(t);
    this.lips.prefetch(t);
    if (this.subBones) this.subs.prefetch(t);
    if (this.lent) return false;
    return this.dirty || t !== this.drawnT || this.settingsKey() !== this.drawnKey;
  }

  /**
   * The settings the viewer assigns directly, and the chunk stores' load counters: a change in any
   * of them means the next update(t) draws something new.
   */
  private settingsKey(): string {
    return [
      this.plain, this.mirror, this.follow, this.fanCamActive,
      this.subBones, this.cloth, this.movingLights, this.faces, this.bloom, this.cullMembers,
      this.store.version, this.lips.version, this.subs.version,
    ].join();
  }

  /** Pose everyone for time t and render. */
  update(t: number, stepDt?: number) {
    if (this.disposed || this.lent) return;
    if (this.lowMemory) this.sweepRigs(t);
    // before the work, so anything it sets off (controls' change, a load) asks for the next frame
    this.dirty = false;
    this.drawnT = t;
    this.drawnKey = this.settingsKey();
    this.time = t;
    setToonTime(t); // _TimeParameters: the eye highlights' shimmer runs on the show's clock
    this.store.prefetch(t);
    this.lips.prefetch(t);
    if (this.subBones) this.subs.prefetch(t);
    const scrubbing = performance.now() < this.scrubUntil;
    for (const m of this.members.values()) {
      m.drawn = false;
      const entry = this.costumeEntryAt(m, t);
      if (!entry) continue;
      const costume = entry.costume;
      m.onStage = this.visibleAt(m, t);
      // Also start members entering soon, so they don't pop in as skeletons, and a costume change
      // coming up (with lowMemory nothing loaded it in the background).
      const needed = this.neededCostumes(m, t);
      if (needed.current) {
        this.loadRig(m, costume);
        this.preloadItems(m);
      }
      if (needed.next) {
        this.loadRig(m, needed.next);
        const r = m.ready.get(needed.next);
        if (r) r.lastUsed = performance.now();
      }
      const rig = m.ready.get(costume) ?? null;
      if (rig && needed.current) rig.lastUsed = performance.now();
      for (const r of m.ready.values()) {
        if (r !== rig && r.model) r.model.visible = false;
        if (r !== rig && r.pjsk) r.pjsk.model.visible = false;
      }
      if (m.shadow) m.shadow.object.visible = false; // shown below once she's posed
      // a reassigned slot is danced by her source performer, while both are on stage
      const src = m.source === m.cid ? m : this.members.get(m.source)!;
      const s = m.onStage && (src === m || this.visibleAt(src, t)) ? this.store.sample(src.cid, t, this.muscles) : null;
      const rootT = s && rig ? this.stageRoot(m, entry, t, s.pos, [0, 0, 0]) : null;
      m.present = !!s && (!rig || !!rootT);
      if (!rig || !s || !rootT) {
        if (rig?.model) rig.model.visible = false;
        if (rig?.pjsk) rig.pjsk.model.visible = false;
        m.skeleton.visible = false;
        m.pose = null;
        continue;
      }
      const rootQ = this.stageRotation(entry, s.rot);
      const pose = rig.solver.solve(s.muscles, rootT, rootQ);
      m.pose = pose;
      m.bounds.radius = 0; // worked out below if she's drawn and culling is on (no stale spheres)
      const hipsWorld = toGltfT(rootT);
      m.hips.set(hipsWorld[0], hipsWorld[1], hipsWorld[2]);
      const rq = toGltfQ(rootQ);
      const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(new THREE.Quaternion(rq[0], rq[1], rq[2], rq[3])).setY(0);
      if (fwd.lengthSq() > 1e-6) m.facing.copy(fwd.normalize());
      if (rig.model) {
        const shown = m.visible;
        rig.model.visible = shown;
        m.drawn = shown;
        if (shown) {
          this.setLook(rig, this.plain);
          this.applyPose(rig, pose);
          const sb = this.subBones ? this.subs.sample(src.cid, t, s.blend) : null;
          // the helper bones' offsets are the performer's own proportions: another character's body
          // keeps its own, and takes only the rotations
          const ownBody = characterOf(outfitOf(costume)) === characterOf(this.entryAt(src.costumes, t)?.costume ?? costume);
          if (sb) {
            rig.sub.move.forEach((n, i) => {
              if (!n) return;
              if (ownBody) n.position.set(-sb.pos[i * 3], sb.pos[i * 3 + 1], sb.pos[i * 3 + 2]);
              else if (rig.subRest.move[i]) n.position.copy(rig.subRest.move[i]!);
            });
            rig.sub.rotate.forEach((n, i) => {
              if (n) n.quaternion.set(sb.rot[i * 4], -sb.rot[i * 4 + 1], -sb.rot[i * 4 + 2], sb.rot[i * 4 + 3]);
            });
          } else if (rig.subBones) {
            rig.subBones();
          } else {
            rig.sub.move.forEach((n, i) => n && rig.subRest.move[i] && n.position.copy(rig.subRest.move[i]!));
            rig.sub.rotate.forEach((n, i) => n && rig.subRest.rotate[i] && n.quaternion.copy(rig.subRest.rotate[i]!));
          }
          if (rig.cloth && !rig.pjsk) {
            // (not while a stand-in is drawn: her hidden skirt and hair aren't copied; it resets when she's back)
            if (this.cloth) {
              const dt = Number.isFinite(rig.lastClothT) ? t - rig.lastClothT : 0;
              if (scrubbing || dt < -0.05 || dt > 0.25) {
                rig.cloth.reset();
                rig.cloth.update(0);
                rig.lastClothT = t;
              } else if (dt > 0) {
                rig.cloth.update(dt);
                rig.lastClothT = t;
              } else {
                rig.cloth.update(0);
                if (!Number.isFinite(rig.lastClothT)) rig.lastClothT = t;
              }
            } else {
              if (Number.isFinite(rig.lastClothT)) {
                rig.cloth.reset();
                rig.cloth.update(0);
                rig.lastClothT = NaN;
              }
              rig.cloth.pose();
            }
          }
          if (rig.face && this.photoExpr.has(m.cid)) {
            rig.face.applyKey(this.photoExpr.get(m.cid)!);
            rig.faceResting = false;
          } else if (rig.face && this.facesFor(m)) {
            rig.face.apply(this.faceExpression(rig, src, t), this.lips.sample(src.cid, t), blinkAt(m.cid, t));
            rig.faceResting = false;
          } else if (rig.face && !rig.faceResting) {
            rig.face.rest(); // not mid-blink or mid-syllable for as long as it isn't animated
            rig.faceResting = true;
          }
          if (rig.pjsk) {
            // her hidden rig is posed and her face set: copy both onto the stand-in, springs stepped on stream time
            if (rig.pjskHumanoid) {
              // the hand goals come from the body that recorded the stream: her recorded costume's Avatar (the one
              // drawn unless the cast editor changed it)
              const recorded = this.entryAt(src.costumes, t)?.costume;
              const own = recorded && recorded !== outfitOf(costume) ? this.goalSolver(recorded) : null;
              const performer = own ? { solver: own, pose: own.solve(s.muscles, rootT, rootQ), rootT } : { solver: rig.solver, pose, rootT };
              const f = (rig.pjskFrame ??= { muscles: new Float32Array(s.muscles.length), bodyPos: [0, 0, 0], rootQ, performer });
              f.muscles.set(s.muscles);
              f.bodyPos[0] = s.pos[0]; f.bodyPos[1] = s.pos[1]; f.bodyPos[2] = s.pos[2];
              f.rootQ = rootQ;
              f.performer = performer;
            }
            const last = rig.pjskT ?? NaN;
            // (not stepped through a drag's seeks either: as for a jump, dt 0)
            const dt = !scrubbing && Number.isFinite(last) && t >= last && t - last < 0.25 ? t - last : 0;
            rig.pjsk.update(dt);
            rig.pjskT = t;
          }
        }
        if (rig.pjsk) rig.pjsk.model.visible = shown;
        this.placeItems(m, rig, t, shown);
        if (this.cullMembers && shown) this.memberBounds(m, rig, pose, rig.model);
        if (m.shadow && shown && footShadowOn(m.shadowChanges, t)) this.placeShadow(m, rig, entry);
      }
      this.drawSkeleton(m, rig, pose, m.visible && !rig.model); // stands in until her model loads
      m.active = rig;
    }
    this.boneCache.clear(); // the members are posed: bone positions for this frame's lights and cameras
    // The timelines' material lighting, venue and members (after the loop: avatar tracks write to
    // each member's active rig). Without the venue the members keep their own material values.
    this.avatarWriter.reset();
    if (this.timelineProps) this.timelineProps.group.visible = !!this.venue?.visible; // part of the venue
    if (!this.venue?.visible) this.screens?.showVenue(false, () => false); // so are the scene's own screens
    if (this.venue?.visible) {
      this.venueClock.value = t;
      // switched objects change what the DMX pools land on and what the realtime probes see, like the sets
      const switched = this.venueActs?.update(t) ?? false;
      if ((this.venueSets?.update(t) ?? false) || switched) {
        this.dmxRender?.venueChanged();
        this.probesDirty = true;
      }
      this.screens?.showVenue(true, (name) => this.venueSets?.shows(name) ?? true); // the scene's own screens
      this.timelineProps?.update(t);
      for (const p of this.roomProps) {
        p.root.visible = placeProp(p.root, p.rest, p.entry, t);
        p.screens?.show(imagesAt(p.entry, t));
      }
      this.lighting?.update(t);
      this.captureProbes(t);
      if (this.dmxRender) this.dmxRender.pools = this.movingLights === "full";
      this.dmxRender?.setTime(t); // the mirror ball's dots (timeline props) run on it with the lights off too
      if (this.movingLights === "off") this.dmxRender?.hide();
      else {
        this.dmx?.update(t);
        this.dmxRender?.update(t, this.dmx?.aim(this.lookAtEnv));
        // after a seek the engine catches up in budgeted slices: keep drawing until it's there
        if (this.dmx && !this.dmx.ready) this.dirty = true;
      }
    }
    if (this.venueFx) {
      if (this.effectsShown) {
        this.venueFx.update(t);
        if (!this.venueFx.ready) this.dirty = true; // catching up after a seek
      } else this.venueFx.hide();
    }
    if (this.screens) {
      // offline export steps frame by frame (stepDt): the video seeks, it doesn't play
      if (this.effectsShown) {
        const lighting = this.lighting;
        this.screens.update(t, this.playback.playing && stepDt === undefined, this.playback.rate, lighting ? {
          value: (path, prop) => lighting.rendererValue(path, prop, t),
          texture: (path, prop) => lighting.rendererTexture(path, prop, t),
        } : undefined);
      }
      else this.screens.hide();
    }
    if (this.effects) {
      if (this.effectsShown) {
        this.effects.update(t); // drawn in render(), once the camera has moved for this frame
        if (!this.effects.ready) this.dirty = true; // catching up after a seek
        const active = this.effects.projectors.map(({ p, map }) => ({
          p, map,
          color: (this.lighting?.rendererValue(p.path, "_Color", t) as number[] | null) ?? p.color,
          baseScroll: (this.lighting?.rendererValue(p.path, "_BaseScroll", t) as number | null) ?? p.baseScroll,
        }));
        // global_GoboIntensity is the moving lights' cue value: only kept current while they play (0 when off)
        const gobo = this.movingLights === "off" ? 0 : (this.dmx?.goboIntensity ?? 0);
        if (active.length) this.gobos?.update(active, t, gobo, this.memberMeshes());
        else this.gobos?.hide();
      } else {
        this.effects.hide();
        this.gobos?.hide();
      }
    }
    const now = performance.now();
    // after an idle stretch (nothing redrawn while paused) step one frame, not the whole gap
    const gap = (now - this.lastFrame) / 1000;
    const dt = stepDt !== undefined ? stepDt : (gap > 0.25 ? 1 / 60 : Math.min(0.1, gap));
    this.lastFrame = now;
    if (this.timed && this.index.dateTime) {
      this.timed.group.visible = !!this.venue?.visible; // part of the venue
      if (this.timed.group.visible) {
        this.timed.resize(this.renderer.domElement.height, this.camera.fov); // sparkles are world-sized
        this.timed.update(wallSecondsAt(this.index.dateTime, t), dt);
        if (this.timed.animating) this.dirty = true; // the sparkles keep moving
      }
    }
    if (this.follow !== null && !this.fanCamActive && !this.fixedView) {
      const m = this.members.get(this.follow);
      if (m?.present) {
        const goal = new THREE.Vector3(m.hips.x, this.controls.target.y, m.hips.z);
        const delta = goal.sub(this.controls.target).multiplyScalar(0.15);
        this.controls.target.add(delta);
        this.camera.position.add(delta);
        // the camera eases towards her over many frames: keep drawing until it arrives (the controls'
        // change event stops below 1 mm of movement per frame)
        if (delta.lengthSq() > 1e-8) this.dirty = true;
      }
    }
    if (this.fanCamActive && this.follow !== null) {
      const target = this.focusTarget(this.follow);
      this.applyCameraPose(this.idolCam.step(target, t, dt));
      // the orbit target on her head, where orbiting starts when the fan cam hands the view back
      if (target) this.controls.target.set(-target.head[0], target.head[1], target.head[2]);
      if (this.idolCam.settling) this.dirty = true;
    } else if (this.fixedView && this.fixedCams) this.applyCameraPose(this.fixedCams[this.fixedView].pose());
    else if (this.onAir && (this.cameraTrack || this.timelineCams)) this.applyBroadcastCamera(t);
    else if (this.myCam) this.applyMyCamera(t);
    else this.controls.update();
    this.applyPhotoGazeOverride();
    if (this.crowdModel) {
      const show = !!this.venue?.visible && this.crowd && !this.plain;
      this.crowdModel.group.visible = show;
      if (show) {
        // the crowd's pose follows the show's clock (still while paused, the same after a seek), and its LODs
        // this frame's camera
        this.crowdModel.update(t, this.camera, this.crowdTracks?.at(t) ?? { body: null, penlight: null, animation: null });
      }
    }
    this.render();
  }

  /**
   * Follow the stream's own camera (camera.json: whichever camera its switcher had on air; see
   * broadcastCamera.ts). Orbiting is off meanwhile; setOnAir(false) or a preset hands the view back.
   */
  setOnAir(on: boolean) {
    if (on === this.onAir) return;
    if (on && this.fixedView) {
      this.fixedView = null;
      this.idolInput.enabled = this.fanCamActive;
    }
    if (on) this.leaveMyCamera();
    this.onAir = on;
    this.controls.enabled = !on;
    if (!on) {
      this.camera.fov = DEFAULT_FOV;
      this.camera.up.set(0, 1, 0);
      this.camera.updateProjectionMatrix();
      this.setCamera(this.lastPreset);
    }
    this.invalidate();
  }

  /**
   * The song timeline's camera at t (timelineCamera.ts), or null outside a song with an exported camera. Its
   * clips follow members' bones: their world positions come from this frame's solved poses (members are
   * posed before this runs, as in the game, where LiveCameraTrackCore works in LateUpdate).
   */
  private timelinePose(t: number): CameraPose | null {
    const cams = this.timelineCams;
    if (!cams) return null;
    const list = this.index.timelineCameras ?? [];
    const tls = this.index.timelines;
    let i = -1;
    for (let k = 0; k < tls.length; k++) if (tls[k].start <= t) i = k;
    const seg = tls[i];
    const next = tls[i + 1];
    const current = seg && list.includes(seg.timeline) ? seg.timeline : null;
    cams.keep(current, next && list.includes(next.timeline) && next.start - t < 30 ? next.timeline : null);
    if (!current) return null;
    return cams.pose(current, t - seg.start, seg.start, this.lookAtEnv.bone);
  }

  /** A member's HumanBodyBones bone in Unity world space from her pose this frame, or null if she isn't there. */
  private boneWorld(cid: number, bone: number): Vec3 | null {
    const m = this.members.get(cid);
    const rig = m?.active;
    if (!m?.present || !m.pose || !rig) return null;
    if (!this.boneCache.has(cid)) this.boneCache.set(cid, rig.solver.globalPositions(m.pose));
    const name = humanBoneName(bone);
    const node = name === null ? undefined : rig.solver.av.bones[name];
    return node === undefined ? null : (this.boneCache.get(cid)?.[node] ?? null);
  }

  /**
   * boneWorld at any time t: now, this frame's pose; at another time, her motion there solved on her current
   * rig (null while that chunk isn't loaded). The aimed lights take their point at their clip's start.
   */
  private boneWorldAt(cid: number, bone: number, t: number): Vec3 | null {
    if (Math.abs(t - this.time) < 1e-6) return this.boneWorld(cid, bone);
    const m = this.members.get(cid);
    const rig = m?.active;
    const src = m && this.members.get(m.source);
    const entry = m && src && rig && this.visibleAt(m, t) && this.visibleAt(src, t) ? this.costumeEntryAt(m, t) : null;
    if (!entry) return null;
    const s = this.store.sample(src!.cid, t, this.aimMuscles);
    const rootT = s && this.stageRoot(m!, entry, t, s.pos, [0, 0, 0]);
    if (!s || !rootT) return null;
    const name = humanBoneName(bone);
    const node = name === null ? undefined : rig!.solver.av.bones[name];
    if (node === undefined) return null;
    return rig!.solver.globalPositions(rig!.solver.solve(s.muscles, rootT, this.stageRotation(entry, s.rot)))[node] ?? null;
  }

  private applyBroadcastCamera(t: number) {
    // a live without the switcher's track (camera.json) but with song cameras follows the songs' cameras;
    // one with it holds the view until the track has loaded
    if (this.index.camera && !this.cameraTrack) return;
    const [type, id] = this.cameraTrack ? (programCamera(this.cameraTrack, t) ?? [0, 0]) : [10, 0];
    let pose: CameraPose | null;
    if (type === 10) pose = this.timelinePose(t);
    else if (type === 2) {
      let cam = this.targetCams.get(id);
      if (!cam) this.targetCams.set(id, (cam = new BroadcastTargetCamera()));
      pose = cam.step(this.focusTarget(Math.floor(id / 100)), t);
    } else pose = broadcastPose(this.cameraTrack!, this.index.cameras ?? [], t);
    if (!pose) return; // a camera type camera.json doesn't have: hold the last view
    this.applyCameraPose(pose);
  }

  /** Whether My camera is the view (setMyCamera). */
  get myCamera(): boolean {
    return this.myCam;
  }

  /**
   * My camera (myCamera.ts): the user's camera work plays, compiled into a song camera timeline (setMyCameraWork).
   * Before its first clip, and while recording, the free camera has the view. Off hands the view back to the preset.
   */
  setMyCamera(on: boolean) {
    if (on === this.myCam) return;
    if (on) {
      if (this.onAir) this.setOnAir(false);
      if (this.fixedView || this.fanCamActive) {
        // from the Arena / Stand view or the fan cam: the free camera with the viewer's own fov, as they hand it back
        this.fixedView = null;
        this.fanCamActive = false;
        this.idolInput.enabled = false;
        this.camera.fov = DEFAULT_FOV;
        this.camera.up.set(0, 1, 0);
        this.camera.updateProjectionMatrix();
      }
      this.follow = null;
    }
    this.myCam = on;
    this.myCamShown = false;
    this.myCamFreeAt = null;
    this.controls.enabled = true;
    if (!on) {
      this.myCamRecorder = null;
      this.camera.fov = DEFAULT_FOV;
      this.camera.up.set(0, 1, 0);
      this.camera.updateProjectionMatrix();
      this.setCamera(this.lastPreset);
    }
    this.invalidate();
  }

  /** Another view takes over from My camera: its state goes, without handing the view back (the caller sets it). */
  private leaveMyCamera() {
    if (!this.myCam) return;
    this.myCam = false;
    this.myCamShown = false;
    this.myCamFreeAt = null;
    this.myCamRecorder = null;
  }

  /** The user's camera work, compiled (myCamera.ts compileWork); null: none. */
  setMyCameraWork(json: TimelineCameraJson | null) {
    this.myCamPlayer.set("my", json);
    this.invalidate();
  }

  /** Record the free camera (My camera's Record): from now on every drawn frame is sampled until stopRecording. */
  startRecording() {
    if (!this.myCam) this.setMyCamera(true);
    this.myCamRecorder = new PathRecorder();
    this.camera.up.set(0, 1, 0); // orbit about world up (a key's or shot's tilted up would roll the recording)
    this.myCamShown = false; // keep the fov the camera has now: the recording starts from the view on screen
    this.controls.enabled = true;
    this.invalidate();
  }

  /** The recorder while recording: what's recorded so far, and whether a jump in time ended it. */
  get recorder(): PathRecorder | null {
    return this.myCamRecorder;
  }

  /** End the recording and hand back what it took as keys in `group` (null: nothing, or too short). */
  stopRecording(group: string): KeyClip[] | null {
    const rec = this.myCamRecorder;
    this.myCamRecorder = null;
    this.invalidate();
    return rec?.finish(group) ?? null;
  }

  /** My camera's view is the visitor's (framing, paused) rather than the work's. */
  get myCameraFree(): boolean {
    return this.myCamFreeAt !== null;
  }

  private applyMyCamera(t: number) {
    if (this.myCamRecorder) {
      this.controls.enabled = true;
      this.controls.update();
      this.myCamRecorder.add(t, this.cameraPose());
      return;
    }
    if (this.myCamFreeAt !== null && (t !== this.myCamFreeAt || this.playback.playing)) this.myCamFreeAt = null; // back to the work
    if (this.myCamFreeAt !== null) {
      this.controls.enabled = true;
      this.controls.update();
      return;
    }
    const pose = this.myCamPlayer.pose("my", t, 0, this.lookAtEnv.bone);
    // paused, the view can be grabbed to frame a key (the controls' start event makes it the visitor's)
    this.controls.enabled = !pose || !this.playback.playing;
    if (pose) {
      this.applyCameraPose(pose);
      this.myCamShown = true;
      return;
    }
    if (this.myCamShown) {
      // before the first clip (a seek back): the free camera again, with the viewer's fov
      this.myCamShown = false;
      this.camera.fov = DEFAULT_FOV;
      this.camera.up.set(0, 1, 0);
      this.camera.updateProjectionMatrix();
    }
    this.controls.update();
  }

  /** The main camera as a Unity camera pose (the inverse of applyCameraPose), for recording it. */
  cameraPose(): CameraPose {
    this.camera.updateMatrixWorld();
    const e = this.camera.matrixWorld.elements;
    // three's camera looks down -z with +y up, Unity's down +z: forward = -(column 2), up = column 1
    const fwd = toGltfT([-e[8], -e[9], -e[10]]);
    const up = toGltfT([e[4], e[5], e[6]]);
    return { position: toGltfT(this.camera.position.toArray() as Vec3), rotation: lookRotation(fwd, up), fov: this.camera.fov };
  }

  /** Point the main camera like a Unity camera pose (position, rotation looking down +z, vertical fov). */
  private applyCameraPose(pose: CameraPose) {
    const pos = toGltfT(pose.position);
    const fwd = toGltfT(qrot(pose.rotation, [0, 0, 1]));
    const up = toGltfT(qrot(pose.rotation, [0, 1, 0]));
    this.camera.position.set(pos[0], pos[1], pos[2]);
    this.camera.up.set(up[0], up[1], up[2]);
    this.camera.lookAt(pos[0] + fwd[0], pos[1] + fwd[1], pos[2] + fwd[2]);
    // keep the orbit target ahead of the camera, so handing the view back doesn't jump
    this.controls.target.set(pos[0] + fwd[0] * 3, pos[1] + fwd[1] * 3, pos[2] + fwd[2] * 3);
    if (this.camera.fov !== pose.fov) {
      this.camera.fov = pose.fov;
      this.camera.updateProjectionMatrix();
    }
  }
}


/**
 * The inverse of the hips' parents' rest transform in the costume root's space, or null when it's the identity. Measured
 * once per rig: nothing moves those nodes. Every live costume's are translations (2026-12-15: only 3d_costume_3018102201
 * isn't the identity), so the hips' local transform decomposes exactly; a parent with rotation and non-uniform scale
 * would shear it.
 */
function hipsParentInverse(hips: THREE.Object3D, root: THREE.Object3D | null): THREE.Matrix4 | null {
  const m = new THREE.Matrix4();
  for (let n = hips.parent; n && n !== root; n = n.parent) {
    n.updateMatrix();
    m.premultiply(n.matrix);
  }
  const identity = m.elements.every((v, i) => Math.abs(v - (i % 5 === 0 ? 1 : 0)) < 1e-6);
  return identity ? null : m.invert();
}
