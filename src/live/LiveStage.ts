/**
 * Three.js scene for the Fes×LIVE choreo viewer: one rig per member, posed every frame from the
 * decoded live motion (motion.ts) through the humanoid solver (humanoid.ts).
 *
 * Costume models come from public/assets/3d/costume/<id>/<id>.glb (scripts/export_costume.py, the story
 * reader's too) and their avatars from <id>_avatar.json beside them (scripts/export_live_avatar.py). A member whose model
 * isn't available is drawn as a skeleton; the skeleton overlay can also be shown on top of models.
 * Hand props (items.ts) follow their member's bone.
 */
import { type ChunkCacheStats } from "./chunkCache";
import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { KTX2Loader } from "three/examples/jsm/loaders/KTX2Loader.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { HumanoidSolver, qmul, qrot, scaleBody, toGltfQ, toGltfT, type AvatarJson, type Pose, type Quat, type Vec3 } from "./humanoid";
import { createSubBoneController } from "../engine/subBoneController";
import { ChunkStore, LEGACY_ROOT, MUSCLE_COUNT, type LiveIndex } from "./motion";
import { FaceRig, LipStore, recordedFace, type ExpressionTrack, type FaceJson } from "./face";
import { SubBoneStore } from "./subbones";
import { InspixBloom } from "./bloom";
import type { RendererTrack, AvatarValues } from "./stageLighting";
import { LiveVenue } from "./liveVenue";
import {
  AvatarTrackWriter, LIGHT_GLOBALS, bindAvatarTrack, concertFaceShadow, useLiveLighting,
  type AvatarBinding,
  type MemberMaterialSlot,
} from "./memberToon";
import { bindObjectSpace, objectSpaceOf, setToonTime, toonGlobals } from "../engine/gameToonMaterial";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import { createFaceBonesCopier, type FaceBonePairs } from "../engine/faceBonesCopier";
import { CLOTH_STEP_S, type CostumeCloth } from "../engine/cloth";
import { markOccluder } from "./dmxRender";
import { EYE_LIMITS, eyeLookRotation, inFrontOfFace } from "./eyeLookAt";
import { humanBoneName, itemAssetId, itemsAt, prepareItem, type ItemTable, type ItemsJson } from "./items";
import { CROSS_SHADOW_TEXTURE, CrossShadow, CrossShadowKit, MetaballShadow, footShadowOn, type FootShadow } from "./footShadow";
import type { CameraPose } from "./broadcastCamera";
import { IdolCamera, IdolCameraInput, focusable, type FocusTarget } from "./idolCamera";
import { OnAirCamera } from "./onAirCamera";
import { TimelineCameraPlayer, lookRotation, type TimelineCameraJson } from "./timelineCamera";
import { PathRecorder, type KeyClip } from "./myCamera";
import { FixedCamera, stageCameras, type FixedView } from "./fixedCamera";
import { borrowCanvas } from "./costumePreview";
import { LivePlayer } from "./player/player";
import { PLAIN_SPOT, findSpot, type PlayerSpot } from "./player/placement";
import { isTouch } from "./touch";

import { MEMBER_COLORS } from "./memberColors";
import { writePose } from "./writePose";
import { TEXTURE_CAP_PX } from "./textureCap";
import { CostumeKit, cutoutsOf, materialList, type BuiltModel, type LookMesh, type MaterialSlot, type PreviewModel } from "./costumeKit";
import { materialTextures, texturesBytes } from "../engine/perfInfo";
import { UPLOAD_BUDGET_MS, warmUp } from "../engine/gpuWarmup";
import { characterOf, expressionRemap, faceOf, outfitOf, rigKey, type Cast } from "./wardrobe";
import { attachCastSwap, type CastSwap } from "../engine/castSwap/castSwap";
import { PjskHumanoid, loadPjskAvatar } from "./pjskHumanoid";
import { loadPjskCatalog } from "../castSwapStore";
export { MEMBER_COLORS };

export type CameraPreset = "front" | "back" | "left" | "right" | "top";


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
   * The game's FaceBonesCopier (createFaceBonesCopier, sanitizedPairs): the face rig's spine takes the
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
  /**
   * The cloth's pre-roll after a paused landing at `t` (PREROLL_S): `step` is the next of its steps (0 resets it), `fresh`
   * starts it over at the next pose (she wasn't on stage in this costume, or her motion wasn't there, at the last).
   * `inView` and `px` (her height on screen) as of the last frame drawn: those in view run first, the biggest first.
   */
  preroll: { t: number; step: number; fresh: boolean; inView: boolean; px: number } | null;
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
export type { BuiltModel, PreviewModel } from "./costumeKit";
const RIG_SWEEP_MS = 5_000;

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
/**
 * A paused landing (a `t=` link, a seek or a drag's end while paused): the cloth is run through the motion's last
 * PREROLL_S before it at the game's step rate (CLOTH_STEP_S), so the frame shows it as playing leaves it, not reset (#538).
 * The run is spread over frames, at most PREROLL_SLICE_MS of it a frame, the last frame drawn staying up meanwhile.
 */
const PREROLL_S = 2;
const PREROLL_SLICE_MS = 10;
/** frameMembers: room round the joints (m) for hair, a skirt and fingertips, and the share of the frame they fill. */
const FRAME_MARGIN = 0.12;
const FRAME_FILL = 0.9;
const TMP_FRUSTUM = new THREE.Frustum();
const TMP_PROJ = new THREE.Matrix4();
const TMP_BOX = new THREE.Box3();
const TMP_V = new THREE.Vector3();
const TMP_SPHERE = new THREE.Sphere();
const TMP_MAT = new THREE.Matrix4();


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
  /** Placeholder floor and grid, hidden while the venue model is shown. */
  private floor: THREE.Mesh;
  private grid: THREE.GridHelper;
  /** What the avatar tracks wrote into member materials, put back before each update. */
  private avatarWriter = new AvatarTrackWriter();
  /** The Fes×LIVE foot shadows' texture, material and quad (footShadow.ts CrossShadow), shared by every member. */
  private crossShadowKit: CrossShadowKit | null = null;
  private dmxViewport = new THREE.Vector4();
  /** The live's venue (liveVenue.ts): its model, lighting, moving lights, screens, effects and crowd. */
  private readonly v: LiveVenue;
  /** Show the venue (setStage). */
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
  private readonly bloomSupported: boolean;
  /** The bloom scene target's format and MSAA samples (InspixBloom.target). */
  private readonly bloomTarget: { samples: number; noAlpha: boolean };
  private bloomPass: InspixBloom | null = null;
  /** The props each member is given in the recording (items.json), and the props' records. */
  private items: ItemsJson["members"] = {};
  private itemTable: ItemTable["items"] = {};
  /** The clock as the viewer last saw it: the screens' video plays along (set before each update). */
  playback = { playing: false, rate: 1 };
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
  /** Optional Photo Studio lighting override (direction in glTF space + RGB tint). */
  private photoLight: { dir: [number, number, number]; color: [number, number, number] } | null = null;
  /** Optional Photo Studio gaze override (applied to eye bones during renderOnce / update). */
  private photoGaze: { mode: "recorded" | "camera" | "front"; cid: number | null } = { mode: "recorded", cid: null };
  /** Optional Photo Studio expression override per member cid. */
  private photoExpr = new Map<number, string>();
  /** When true, render() skips bloom even if enabled (multi-tile screenshots avoid tile-edge bloom seams). */
  private suppressBloom = false;
  private onAir = false;
  /** The stream's own camera (onAirCamera.ts: the switcher, its song cameras and Target shots), where the live has one. */
  private onAirCam: OnAirCamera | null = null;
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
  /** What the song cameras read from the stage: members' bones (boneWorldAt), with its muscle buffer. */
  private boneLookup = (cid: number, bone: number, t: number) => this.boneWorldAt(cid, bone, t);
  private aimMuscles = new Float32Array(MUSCLE_COUNT);
  /** The player character ("otaku mode", player/): built on first use, null while off. */
  private player: LivePlayer | null = null;
  /** Where it stands in the venue (findSpot), worked out once the venue has loaded. */
  private venueSpot: PlayerSpot | null = null;
  /** A player view had the camera last frame (see playerViewChanged). */
  private playerViewWas = false;
  /** Drag-to-look in the player views (the site's pointer handlers). */
  private playerDrag: { id: number; x: number; y: number } | null = null;
  /** Exporting an MP4 (videoExport.ts): the player, which runs on wall-clock time, stays out of it. */
  offline = false;
  /** The venue's bounds when it is a room (see setCamera), and the last camera preset chosen. */
  private roomBox: THREE.Box3 | null = null;
  private lastPreset: CameraPreset = "front";
  /** The user orbited since the last preset (a room loading late then leaves the view alone). */
  private cameraTouched = false;
  /** One placed holder per member and prop id ("cid:item"), its model added once loaded. */
  private itemHolders = new Map<string, THREE.Object3D>();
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
  /** Builds the members' costume models (costumeKit.ts). */
  private kit: CostumeKit;
  /**
   * Load costumes' ASTC versions where the GPU has ASTC (CostumeKit.useAstc). `?astc=0` turns it off to compare.
   */
  get useAstc(): boolean {
    return this.kit.useAstc;
  }
  set useAstc(on: boolean) {
    this.kit.useAstc = on;
  }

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
    if (OnAirCamera.offered(index)) this.onAirCam = new OnAirCamera(index, liveBase, () => this.invalidate());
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
    // its `alpha` option says (r170, still in r187), which showed the page through those pixels, so the context is
    // made here with alpha: false and otherwise three's attributes; the bloom's scene target has no alpha either where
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
    // a lost context back (phones short of memory, #436): three rebuilds its programs and textures, but a paused view
    // draws only on a change, and the targets the venue draws once and keeps come back empty
    canvas.addEventListener("webglcontextrestored", this.contextRestored);
    useLiveLighting();
    this.renderer.setPixelRatio(this.pixelRatio());
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // the ASTC costumes are raw-format KTX2 (no Basis transcoder needed)
    this.loader.setKTX2Loader(this.ktx2.detectSupport(this.renderer));
    this.kit = new CostumeKit(this.renderer, this.loader, assetBase, {
      textureCap: this.textureCap,
      stillUsed: () => ({ roots: [this.scene, ...this.clones], looks: this.rigLooks() }),
      onAvatar: (costume, av) => {
        this.humanScales.set(costume, av.scale);
        this.invalidate();
      },
      onFace: (costume, face) => {
        if (face !== undefined) this.faceReady.set(costume, face);
        this.invalidate();
      },
      worn: () => this.wornScenes(),
      onTopMip: (scene) => {
        for (const m of this.members.values()) {
          for (const rig of m.ready.values()) if (rig.model === scene) rig.textureBytes = textureBytes(scene, rig.looks);
        }
        this.invalidate();
      },
    });
    this.v = new LiveVenue({
      renderer: this.renderer, parent: this.scene, scene: this.scene, loader: this.loader,
      cameras: [this.camera, this.mirrorCamera],
      invalidate: () => this.invalidate(),
      warm: (root) => this.warm(root),
      applyAvatarTrack: (track, values) => this.applyAvatarTrack(track, values),
      memberMeshes: () => this.memberMeshes(),
      bone: (cid, bone, t) => this.boneWorldAt(cid, bone, t),
      loaded: (venue) => {
        this.venueSpot = null; // the player's spot, found on the venue's meshes when needed
        // a room (the With×MEETS venues, a few metres across) bounds the camera presets
        const box = new THREE.Box3().setFromObject(venue);
        const size = box.getSize(new THREE.Vector3());
        if (size.x < 20 && size.z < 20) {
          this.roomBox = box;
          // re-frame the preset inside the room, unless the view was taken over meanwhile (the stream's
          // camera, following a member, or the user orbiting)
          if (!this.onAir && this.follow === null && !this.cameraTouched) this.setCamera(this.lastPreset);
        }
      },
      settled: () => this.applyStage(),
    }, index, assetBase, liveBase);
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
    this.renderer.domElement.addEventListener("pointerdown", this.onPlayerPointerDown);
    window.addEventListener("pointermove", this.onPlayerPointerMove);
    window.addEventListener("pointerup", this.onPlayerPointerUp);
    window.addEventListener("pointercancel", this.onPlayerPointerUp);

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

  private contextRestored = () => {
    this.v.contextRestored();
    this.invalidate();
  };

  dispose() {
    this.renderer.domElement.removeEventListener("pointerdown", this.onPlayerPointerDown);
    window.removeEventListener("pointermove", this.onPlayerPointerMove);
    window.removeEventListener("pointerup", this.onPlayerPointerUp);
    window.removeEventListener("pointercancel", this.onPlayerPointerUp);
    this.player?.dispose();
    this.renderer.domElement.removeEventListener("webglcontextrestored", this.contextRestored);
    this.v.dispose();
    this.idolInput.dispose();
    clearTimeout(this.prerollWake);
    this.disposed = true;
    this.controls.dispose();
    this.bloomPass?.dispose();
    this.kit.dispose();
    this.ktx2.dispose();
    this.crossShadowKit?.dispose();
    for (const m of this.members.values()) {
      m.shadow?.dispose();
      for (const rig of m.ready.values()) rig.cloth?.dispose();
    }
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
    if (!this.disposed && this.time) {
      this.finishPrerolls();
      this.render();
    }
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
      this.finishPrerolls();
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
    this.leavePlayerView();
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
    const room = this.showStage && this.v.object ? this.roomBox : null;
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
    const bloom = !this.suppressBloom && this.bloom && this.v.bloom && this.bloomSupported;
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
    this.v.drawParticles(this.camera); // the particles face the camera as it is now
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
        this.v.beforeRender(this.renderer, this.scene, this.camera, this.dmxViewport);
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
        this.v.beforeRender(this.renderer, this.scene, mc, this.dmxViewport);
        draw(mc);
      } finally {
        this.scene.scale.x = 1;
        lightPos.x = -lightPos.x;
        this.updateWorld(true); // posing next frame reads world matrices, hidden ones' included
      }
    } finally {
      if (savedLightPos) lightPos.copy(savedLightPos);
      if (savedLightCol) lightCol.copy(savedLightCol);
      this.scene.matrixWorldAutoUpdate = true;
    }
  }

  /**
   * Work out the world matrices while render() has turned the renderer's own update off. That flag also
   * keeps scene.updateMatrixWorld() from recomputing the scene's own matrix (the mirror's scale): inside
   * render(), update the scene through this, never scene.updateMatrixWorld() directly.
   *
   * Hidden top-level objects aren't drawn, so their subtrees are skipped unless `all`: the costumes a member isn't
   * wearing, members off stage or out of view, the venue while it's off (3,601 of 9,092 nodes at BGP 47:32,
   * docs/choreo-viewer-performance.md, N). Their matrices are then as old as the last frame they were shown in:
   * whatever poses them works out the matrices it reads itself (the cloth, the items, getWorldQuaternion's chain
   * walks), and captureProbes refreshes the venue's.
   */
  private updateWorld(all = false) {
    const scene = this.scene;
    scene.updateMatrix();
    scene.matrixWorld.copy(scene.matrix);
    scene.matrixWorldNeedsUpdate = false;
    for (const c of scene.children) if (all || c.visible) c.updateMatrixWorld(true);
    this.v.worldUpdated(all);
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
      // (never for a mesh the prefab has inactive: Kozue's Hair_Ponytail_FesOnly drew its outline alone in every live)
      for (const l of m.active!.looks) if (l.outline) l.outline.visible = (l.outlineOn ?? true) && l.mesh.visible && !thin && !swapped;
    }
  }

  /**
   * The player character on or off (player/: idol-live-house-simulator.ai.studio's otaku at the venue's front
   * row). Returns it, for the controls; turning it on hands the camera to its third-person view.
   */
  setPlayer(on: boolean): LivePlayer | null {
    if (on && !this.player) {
      this.player = new LivePlayer(this.scene);
      this.placePlayer();
    } else if (!on && this.player) {
      if (this.playerViewWas) this.exitPlayerView(true);
      this.player.dispose();
      this.player = null;
      this.playerDrag = null;
    }
    this.invalidate();
    return this.player;
  }

  get livePlayer(): LivePlayer | null {
    return this.player;
  }

  /** A player view (first person, third person, …) has the camera. */
  private get playerView(): boolean {
    return !!this.player?.cameraMode;
  }

  /** Stand the player at the venue's front row while the venue is shown, else on the plain floor. */
  private placePlayer() {
    if (!this.player) return;
    const venue = this.v.object;
    const shown = this.showStage && venue;
    if (shown && !this.venueSpot) this.venueSpot = findSpot(venue, this.v.meshes, this.index.stage);
    this.player.place(shown ? this.venueSpot! : PLAIN_SPOT);
  }

  /**
   * A player view taking the camera or giving it back: like the fan cam, it replaces orbiting, the stream's
   * camera and the Arena / Stand view; giving it back returns to the last preset.
   */
  private playerViewChanged(on: boolean) {
    this.playerViewWas = on;
    if (on) {
      this.leaveMyCamera(); // (My camera, beta)
      if (this.fanCamActive) {
        this.fanCamActive = false;
        this.follow = null;
      }
      this.fixedView = null;
      this.onAir = false;
      this.controls.enabled = false;
      this.idolInput.enabled = false;
      return;
    }
    this.exitPlayerView(true);
  }

  /**
   * A player view gives the camera back: its camera mode off, the camera's fov, up and rotation order reset, and
   * orbiting or the idol camera's input on for whichever camera has the view. `restore`: no other camera takes over
   * (the HUD's Viewer button, the player turned off), so the view goes back to the last preset.
   */
  private exitPlayerView(restore: boolean) {
    this.player?.state.setCameraMode(null);
    this.playerViewWas = false;
    this.playerDrag = null;
    this.camera.fov = DEFAULT_FOV;
    this.camera.up.set(0, 1, 0);
    this.camera.rotation.order = "XYZ";
    this.camera.updateProjectionMatrix();
    this.controls.enabled = !this.fanCamActive && !this.onAir && !this.fixedView;
    this.idolInput.enabled = this.fanCamActive || this.fixedView !== null;
    if (restore && !this.fanCamActive && !this.onAir && !this.fixedView) this.setCamera(this.lastPreset);
    this.invalidate();
  }

  /** Another camera chosen while a player view had it: the player view gives way. */
  private leavePlayerView() {
    if (this.player?.cameraMode || this.playerViewWas) this.exitPlayerView(false);
  }

  private onPlayerPointerDown = (e: PointerEvent) => {
    if (!this.playerView || this.lent || this.playerDrag) return;
    this.playerDrag = { id: e.pointerId, x: e.clientX, y: e.clientY };
  };
  private onPlayerPointerMove = (e: PointerEvent) => {
    const d = this.playerDrag;
    if (!d || e.pointerId !== d.id) return;
    this.player?.state.look(e.clientX - d.x, e.clientY - d.y);
    d.x = e.clientX;
    d.y = e.clientY;
    this.invalidate();
  };
  private onPlayerPointerUp = (e: PointerEvent) => {
    if (this.playerDrag?.id === e.pointerId) this.playerDrag = null;
  };

  /**
   * How lit the members are (1 = ChLight in full): a song's CharacterLighting track replaces the key light
   * with _KeyLightColor × _MainLightIntensity (_OverrideMainLightColor), read from a member's clothes. The
   * player dims with it. Tracks only apply with the venue shown.
   */
  private memberLightLevel(): number {
    if (!this.v.visible) return 1;
    for (const m of this.members.values()) {
      const slots = m.present ? m.active?.slots : undefined;
      const u = (slots?.find((s) => s.category === 2) ?? slots?.[0])?.materials[0]?.uniforms;
      if (!u) continue;
      if (!((u._OverrideMainLightColor?.value ?? 0) > 0.5)) return 1;
      const c = u._KeyLightColor?.value as { x?: number; y?: number; z?: number; r?: number; g?: number; b?: number } | undefined;
      if (!c) return 1;
      const [r, g, b] = [c.x ?? c.r ?? 1, c.y ?? c.g ?? 1, c.z ?? c.b ?? 1];
      return (0.2126 * r + 0.7152 * g + 0.0722 * b) * (u._MainLightIntensity?.value ?? 1);
    }
    return 1;
  }

  /**
   * Fan cam: the game's idol camera on one member (idolCamera.ts IdolCamera, the player's LiveCameraType 4):
   * 5 m audience-side of her head, trailing her, with the game's drag / right-drag / wheel gestures
   * instead of orbiting. null turns it off.
   */
  fanCam(cid: number | null) {
    if (cid !== null) this.leavePlayerView();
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
      this.leavePlayerView();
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
    this.leavePlayerView(); // a preset takes the view back from the player's camera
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
    const room = this.showStage && this.v.object ? this.roomBox : null;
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
    // a head key's body is scaled to the head's height (bodyScale), so are her hips: loadRig keeps it under the key
    const height = this.humanScales.get(c.costume) ?? this.humanScales.get(outfitOf(c.costume)) ?? 1;
    const recorded = this.entryAt(m.costumes, t)?.costume;
    let ground = this.humanScales.get(outfitOf(c.costume)) ?? 1;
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
    return this.kit.avatar(costume);
  }

  /** The face JSON of a costume, or null without one (fetched once for the whole stage). */
  private faceJson(costume: string): Promise<FaceJson | null> {
    return this.kit.faceJson(costume);
  }

  /** Every look of every member's loaded rigs (what CostumeKit.freeParts must keep). */
  private *rigLooks(): Iterable<LookMesh> {
    for (const m of this.members.values()) for (const r of m.ready.values()) yield* r.looks;
  }

  /**
   * The recorded expression and blink for this rig's face (expressionAt, switchBlink): the recording's expression
   * indices as they are when the source performer is the same character, else through expressionRemap from her own
   * face (the costume she wore at t), which is loaded on first use (identity until it arrives).
   */
  private faceAt(rig: Rig, source: Member, t: number) {
    const face = rig.face!;
    let table: Int16Array | null = null;
    const from = this.entryAt(source.costumes, t)?.costume;
    if (from && characterOf(from) !== characterOf(rig.faceCostume)) {
      if (rig.remap?.from !== from || !rig.remap.table) {
        const src = this.faceReady.get(from);
        if (src === undefined) void this.faceJson(from);
        rig.remap = { from, table: src ? expressionRemap(src, face.face) : null };
      }
      table = rig.remap.table;
    }
    return recordedFace(face, this.expressions[String(source.cid)], t, table);
  }

  /** The costume a member wears in the recording at the time last drawn (the picker's "As recorded"). */
  recordedCostume(cid: number): string | null {
    const m = this.members.get(cid);
    return m ? (this.entryAt(m.costumes, this.time) ?? m.costumes[0])?.costume ?? null : null;
  }

  /**
   * A worn key's model from the kit (CostumeKit.buildModel), with a concert's faces as its timelines'
   * ShadowFather_Face sets them (memberToon.ts concertFaceShadow): the stage's rigs and the costume picker's previews.
   */
  private async buildModel(key: string, av: AvatarJson, who: string, fallbackColor: string, s = 1): Promise<BuiltModel | null> {
    const built = await this.kit.buildModel(key, av, who, fallbackColor, s);
    if (built && this.index.timelines?.length) concertFaceShadow(built.slots);
    return built;
  }

  /** How much a worn key's outfit body is scaled to stand at its head's height (CostumeKit.bodyScale). */
  private bodyScale(key: string, av: AvatarJson): Promise<number> {
    return this.kit.bodyScale(key, av);
  }

  private costumeAt(m: Member, t: number): string | null {
    return this.costumeEntryAt(m, t)?.costume ?? null;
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
        if (faceOf(costume) !== outfit) void this.avatar(faceOf(costume)).catch(() => null); // with the outfit's
        const av = await this.avatar(outfit);
        // a grafted head's body is posed at the head's height (bodyScale, buildModel)
        const s = await this.bodyScale(costume, av);
        const posed = s !== 1 ? scaleBody(av, s) : av;
        // the 2023 SyncMotionData lives recorded rotations whose twist is already placed (twistDistribution false)
        const solver = new HumanoidSolver(posed, this.index.twistDistribution !== false);
        this.humanScales.set(outfit, av.scale);
        if (s !== 1) this.humanScales.set(costume, posed.scale);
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
          preroll: null,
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

        const built = await this.buildModel(costume, av, m.name, MEMBER_COLORS[m.cid] ?? "#ffffff", s);
        if (this.disposed) {
          rig.loading = false;
          return rig;
        }
        if (built) {
          const { model } = built;
          if (built.bodyScale !== s) {
            // the head didn't graft: the outfit's own body and head, posed as such
            rig.solver = new HumanoidSolver(av, this.index.twistDistribution !== false);
            this.humanScales.delete(costume);
          }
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
          rig.preroll = null;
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
   * A worn key's model for the costume picker's preview (costumePreview.ts), built like a stage rig (game looks,
   * grafted head) but not in the stage's scene, with its costume look on. `free` releases what only it uses.
   */
  async previewModel(key: string): Promise<PreviewModel | null> {
    for (const m of this.members.values()) {
      const rig = m.ready.get(key);
      if (rig?.model && !rig.loading) return this.cloneRig(rig);
    }
    const av = await this.avatar(outfitOf(key));
    const built = await this.buildModel(key, av, "preview", "#ffffff", await this.bodyScale(key, av));
    if (!built) return null;
    this.applyLook(built.looks, false);
    return {
      model: built.model, face: built.face, copyFaceBones: built.copyFaceBones, faceCostume: built.faceCostume,
      subBones: createSubBoneController(built.model),
      cutouts: cutoutsOf(built.looks),
      free: () => {
        // (its top mip levels, and its grafted head's, if queued, are dropped)
        this.kit.unloaded(built.model);
        built.cloth?.dispose();
        this.freeParts([built.model], built.looks);
      },
    };
  }

  /**
   * A costume already on stage, copied for the preview without downloading or uploading anything again: the
   * clone shares the rig's geometry and textures (one renderer, see lendRenderer) and has its own skeleton,
   * materials (their object space bound to its own root bones) and morph weights, at rest where the stage
   * posed the rig (props left out, helper bones and the cloth at their rest pose: the preview has no cloth, and the
   * stage's last cloth step left hair and skirts flung out, mid-turn).
   */
  private cloneRig(rig: Rig): PreviewModel {
    const src = rig.model!;
    const holders = new Set(this.itemHolders.values());
    const held = src.children.filter((c) => holders.has(c));
    for (const h of held) src.remove(h);
    // the light-pattern passes (avatarGobos.ts) belong to the stage's rig, not to a preview copy
    const gobos = this.v.gobos;
    const model = gobos ? gobos.withoutOverlays(() => cloneSkinned(src)) : cloneSkinned(src);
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
    for (const [n, rest] of rig.cloth?.restPose() ?? []) {
      const copy = twin.get(n);
      copy?.quaternion.copy(rest.quaternion);
      if (rest.position) copy?.position.copy(rest.position);
    }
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
      // a cloth skirt's own geometry is the stage's deformed one: the clone takes the skirt's original
      const mesh = o as THREE.Mesh;
      const rest = mesh.isMesh ? (mesh.geometry.userData.clothRestGeometry as THREE.BufferGeometry | undefined) : undefined;
      if (rest) mesh.geometry = rest;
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
   * Show or hide the venue model (live/stage/<index.stage>.glb), downloading it on first show. It
   * is exported in the same game space as the members, so it goes in at the origin.
   */
  setStage(show: boolean) {
    this.showStage = show;
    this.v.show(show);
    this.applyStage();
  }

  /** Nothing of the venue left to wait for: it's off, the live has none, or it and its lighting have loaded (or failed). */
  get stageReady(): boolean {
    return this.v.ready;
  }

  /** The venue model is shown but still downloading. */
  get stageLoading(): boolean {
    return this.v.loading;
  }

  private applyStage() {
    this.invalidate();
    const shown = this.showStage && !!this.v.object;
    this.floor.visible = !shown;
    this.grid.visible = !shown;
    this.placePlayer();
  }

  /**
   * A concert whose song and MC timelines aren't in any dump (it lists timelines, but no renderers.json exists): the
   * venue keeps its materials' own values. Not set for rooms (With×MEETS lists no timelines: the game lit them with
   * their lightmaps alone) or when the download failed for another reason.
   */
  get lightingMissing(): boolean {
    return this.v.lightingMissing;
  }
  /**
   * The concert has lighting, but some segments' timelines aren't in any dump: they play another hall stage's
   * version (`standIn`) or the export's `fallback` house lights, or stay unlit.
   */
  get lightingPartial(): boolean {
    return this.v.lightingPartial;
  }

  /** Offline export: the screens show the frame for t (true without screens). */
  screensReady(t: number): boolean {
    return this.v.screensReady(t);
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

  /** The members' drawn meshes (their costume looks, not the outline twins), for the projected light patterns. */
  private *memberMeshes(): Iterable<THREE.Mesh> {
    for (const m of this.members.values()) for (const l of m.active?.looks ?? []) yield l.mesh;
  }

  /** The DMX engine and renderer, for debugging in devtools (window.__liveStage.lights). */
  get lights() {
    return this.v.lights;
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
    this.kit.applyLook(looks, plain);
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

  /** Whether some costume's textures are still waiting for their top mip level (the thumbnail driver waits for them). */
  topMipsPending(): boolean {
    return this.kit.topMipsPending();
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
      venueBatched: this.v.batched,
      venueHidden: this.v.hidden,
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
   * placeShadow, memberBounds). That also covers a rig render() skipped while hidden (updateWorld): a costume just
   * switched in or a member back in view has matrices from the last frame she was drawn in, or from loading.
   */
  private applyPose(rig: Rig, pose: Pose) {
    writePose(rig, pose);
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
    // its top mip levels, and its grafted head's, if still queued or downloading, are dropped
    this.kit.unloaded(model);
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

  /** CostumeKit.freeParts: what the scene, the preview's clones and the other rigs still use is kept. */
  private freeParts(roots: THREE.Object3D[], looks: LookMesh[], keep: THREE.Object3D[] = []) {
    this.kit.freeParts(roots, looks, keep);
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

  /** Whether a paused landing's cloth is still being run in (PREROLL_S) as of the last frame: capture tools wait for it. */
  clothSettling(): boolean {
    return this.prerolling.some(([, rig]) => rig.preroll);
  }

  /** The members whose cloth a paused landing at prerollT is running in (or waiting to), as of the last frame. */
  private prerolling: [Member, Rig][] = [];
  private prerollT = NaN;
  /** A member in view was still being run in at the last frame: the frames since have drawn nothing. */
  private prerollHeld = false;
  /** prerollCloth left a run to go on with (not just ones waiting for their motion). */
  private prerollRunning = false;
  /** Those prerollCloth left out of the frame, out of view with their run under way. */
  private prerollHidden: [Member, Rig][] = [];

  /**
   * Finish a run under way at once, for a frame drawn outside update (a resize, a screenshot): its rigs are posed at an
   * earlier time meanwhile.
   */
  private finishPrerolls() {
    if (!this.prerollRunning) return;
    const hidden = this.prerollHidden;
    this.prerollCloth(this.prerolling, Infinity);
    // those left out of the last frame while under way are posed at its time now
    for (const [m, rig] of hidden) {
      if (!rig.model || m.active !== rig) continue;
      rig.model.visible = m.visible;
      m.drawn = m.visible;
    }
  }

  /**
   * Run the paused landings' cloth through the motion's PREROLL_S before them, one CLOTH_STEP_S step per pose, for up
   * to PREROLL_SLICE_MS, those in view first (the biggest on screen first; `see` works that out for this frame's
   * camera). False while one in view is still to run or under way: update draws nothing till they're done. One out of
   * view still under way is hidden from the frame drawn meanwhile (she's posed at an earlier time); turned to, she holds
   * the frame too. One whose motion back there is still loading waits, its cloth shown reset meanwhile; a chunk landing
   * asks for a frame.
   */
  private prerollCloth(list: [Member, Rig][], budgetMs = PREROLL_SLICE_MS, see = false): boolean {
    const end = performance.now() + budgetMs;
    const steps = Math.round(PREROLL_S / CLOTH_STEP_S);
    const ready = (t: number) => this.store.isReady(t) && (!this.subBones || this.subs.ready(t));
    if (see) this.seePrerolls(list);
    const order = list
      .filter(([, rig]) => rig.preroll && rig.cloth) // (dropped, or her rig unloaded meanwhile)
      .sort(([, a], [, b]) => Number(b.preroll!.inView) - Number(a.preroll!.inView) || b.preroll!.px - a.preroll!.px);
    let held = false;
    this.prerollRunning = false;
    this.prerollHidden = [];
    for (const [m, rig] of order) {
      const pre = rig.preroll!;
      const cloth = rig.cloth!;
      const at = (i: number) => pre.t - (steps - i) * CLOTH_STEP_S;
      // the motion and helper bones there and at the landing (a sub-bone chunk landing later would redraw the frame
      // with other helper bones than the cloth ran on)
      if (pre.step === 0 && (!ready(Math.max(0, at(0))) || !ready(pre.t))) continue;
      if (performance.now() >= end) {
        held ||= pre.inView; // her turn next frame
        this.prerollRunning = true;
        continue;
      }
      while (pre.step <= steps && (pre.step === 0 || performance.now() < end)) {
        const t = at(pre.step++);
        if (t < 0 || !this.poseAt(m, rig, t)) {
          pre.fresh = true; // starts over where she's next on stage in this costume
          continue;
        }
        if (pre.fresh) {
          cloth.reset();
          cloth.update(0);
          pre.fresh = false;
        } else cloth.update(CLOTH_STEP_S);
      }
      if (pre.step <= steps) {
        // under way: in view she holds the frame; out of it she's left out of the one drawn
        held ||= pre.inView;
        this.prerollRunning = true;
        if (!pre.inView && rig.model) {
          rig.model.visible = false;
          m.drawn = false;
          this.prerollHidden.push([m, rig]);
        }
        continue;
      }
      // its last step was at the landing's own time, so she's posed as the frame is
      rig.preroll = null;
      rig.lastClothT = pre.t;
    }
    return !held;
  }

  /** Which pre-rolling members this frame's camera sees, and how big (prerollCloth's order); they're posed at its time. */
  private seePrerolls(list: [Member, Rig][]) {
    this.layout();
    this.camera.updateMatrixWorld();
    const cam = this.camera;
    TMP_FRUSTUM.setFromProjectionMatrix(TMP_PROJ.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    for (const [m, rig] of list) {
      const pre = rig.preroll;
      if (!pre || !m.pose || !rig.model) continue;
      if (!(this.cullMembers && m.bounds.radius > 0)) this.memberBounds(m, rig, m.pose, rig.model); // (else this frame's)
      pre.inView = TMP_FRUSTUM.intersectsSphere(m.bounds);
      pre.px = this.pxTall(m.height, m.bounds.center, cam);
    }
  }

  /** setTimeout for the frame a drag's end needs to run the cloth in (prerollCloth). */
  private prerollWake: ReturnType<typeof setTimeout> | undefined;

  /**
   * Pose member m's rig at time t as update does (body, face bones, helper bones; not the cloth), for the cloth's
   * pre-roll. False where she isn't on stage in that costume or her motion there isn't loaded.
   */
  private poseAt(m: Member, rig: Rig, t: number): boolean {
    const entry = this.costumeEntryAt(m, t);
    if (!entry || m.ready.get(entry.costume) !== rig || !this.visibleAt(m, t)) return false;
    const src = m.source === m.cid ? m : this.members.get(m.source)!;
    if (src !== m && !this.visibleAt(src, t)) return false;
    const s = this.store.sample(src.cid, t, this.muscles);
    const rootT = s && this.stageRoot(m, entry, t, s.pos, [0, 0, 0]);
    if (!s || !rootT) return false;
    this.applyPose(rig, rig.solver.solve(s.muscles, rootT, this.stageRotation(entry, s.rot)));
    this.poseHelperBones(rig, src, entry.costume, t, s.blend);
    return true;
  }

  /** The helper bones at t: the stream's sub-bone sample, else the game's SubBoneController, else their rest. */
  private poseHelperBones(rig: Rig, src: Member, costume: string, t: number, blend: boolean) {
    const sb = this.subBones ? this.subs.sample(src.cid, t, blend) : null;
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
  }

  /** Something changed that update(t) would draw differently: a load finished, a setting moved. */
  invalidate() {
    this.dirty = true;
  }

  /**
   * The lips and helper bones at t have arrived (or don't exist), and the costumes on stage have their textures' top
   * mip level (deferredMip0.ts): what an offline render (Export MP4, live_capture.mjs) waits for besides motion.
   */
  timedReady(t: number): boolean {
    return this.lips.ready(t) && (!this.subBones || this.subs.ready(t)) && !this.topMipsOnStage();
  }

  /** Whether a costume worn on stage still waits for its textures' top mip level (deferredMip0.ts). */
  private topMipsOnStage(): boolean {
    return this.kit.topMipsPendingFor(this.wornScenes());
  }

  /** The loaded GLBs' scenes drawn on stage: the members' models and the heads grafted onto them (their donors). */
  private wornScenes(): Set<THREE.Object3D> {
    const worn = new Set<THREE.Object3D>();
    for (const m of this.members.values()) {
      if (!m.present || !m.active?.model) continue;
      worn.add(m.active.model);
      for (const d of this.kit.scenesOf(m.active.model)) worn.add(d);
    }
    return worn;
  }

  /** Whether update(t) would draw a different frame from the last one (see `dirty`). */
  needsUpdate(t: number): boolean {
    // the stores retry a failed chunk on a later prefetch, and while idle update() doesn't run
    this.store.prefetch(t);
    this.lips.prefetch(t);
    if (this.subBones) this.subs.prefetch(t);
    if (this.lent) return false;
    // (a paused landing's cloth runs on out of view: prerollCloth)
    return this.dirty || this.prerollRunning || t !== this.drawnT || this.settingsKey() !== this.drawnKey;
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
    // a paused landing's cloth run at this time (prerollCloth)
    const landed = t === this.prerollT && stepDt === undefined && !this.playback.playing && this.cloth && performance.now() >= this.scrubUntil;
    let sliced = false;
    if (this.prerollHeld && landed) {
      // one in view still to finish: only its next slice, the frame held till it's done
      if (!this.prerollCloth(this.prerolling)) {
        this.dirty = true;
        return;
      }
      sliced = true;
    } else if (this.prerollRunning && landed && !this.dirty && this.settingsKey() === this.drawnKey) {
      // only those out of view left, and nothing else to draw: their slices, no frame (they aren't in it)
      this.prerollCloth(this.prerolling);
      return;
    }
    this.prerollHeld = false;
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
    // paused on screen (not an offline export's frame): a landing runs the cloth in (PREROLL_S)
    const paused = !this.playback.playing && stepDt === undefined;
    const prerolls: [Member, Rig][] = [];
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
          this.poseHelperBones(rig, src, costume, t, s.blend);
          if (rig.cloth && !rig.pjsk) {
            // (not while a stand-in is drawn: her hidden skirt and hair aren't copied; it resets when she's back)
            if (this.cloth) {
              // a pre-roll that no longer fits (played, another seek, a drag) goes, as a jump
              const dropped = !!rig.preroll && (rig.preroll.t !== t || !paused || scrubbing);
              if (dropped) rig.preroll = null;
              const dt = Number.isFinite(rig.lastClothT) ? t - rig.lastClothT : 0;
              if (rig.preroll && rig.preroll.step > 0) {
                // under way: prerollCloth steps it (this frame isn't drawn till it's done)
              } else if (dropped || scrubbing || dt < -0.05 || dt > 0.25 || (paused && !Number.isFinite(rig.lastClothT))) {
                rig.cloth.reset();
                rig.cloth.update(0);
                rig.lastClothT = t;
                // landed paused (a link, a seek, the first frame she's drawn in): run it in (a drag's waits for its end)
                if (paused) rig.preroll ??= { t, step: 0, fresh: true, inView: true, px: 0 };
              } else if (dt > 0) {
                rig.cloth.update(dt);
                rig.lastClothT = t;
              } else {
                rig.cloth.update(0);
                if (!Number.isFinite(rig.lastClothT)) rig.lastClothT = t;
              }
              if (rig.preroll) prerolls.push([m, rig]);
            } else {
              rig.preroll = null;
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
            const face = this.faceAt(rig, src, t);
            rig.face.apply(face.expr, this.lips.sample(src.cid, t), face.blink);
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
    this.prerolling = prerolls;
    this.prerollT = t;
    if (prerolls.length && scrubbing) {
      // the drag's end lands: run them in once its hold is over (nothing else asks for a frame then)
      clearTimeout(this.prerollWake);
      this.prerollWake = setTimeout(() => this.invalidate(), this.scrubUntil - performance.now() + 1);
    }
    this.boneCache.clear(); // the members are posed: bone positions for this frame's lights and cameras
    // The timelines' material lighting, venue and members (after the loop: avatar tracks write to
    // each member's active rig). Without the venue the members keep their own material values.
    this.avatarWriter.reset();
    const now = performance.now();
    // after an idle stretch (nothing redrawn while paused) step one frame, not the whole gap
    const gap = (now - this.lastFrame) / 1000;
    const dt = stepDt !== undefined ? stepDt : (gap > 0.25 ? 1 / 60 : Math.min(0.1, gap));
    this.lastFrame = now;
    this.v.movingLights = this.movingLights;
    this.v.crowd = this.crowd;
    this.v.plain = this.plain;
    // offline export steps frame by frame (stepDt): the screens' video seeks, it doesn't play
    if (this.v.update(t, { playing: this.playback.playing && stepDt === undefined, rate: this.playback.rate, dt, camera: this.camera })) {
      this.dirty = true;
    }
    if (this.player) {
      this.player.group.visible = !this.offline;
      if (!this.offline) this.player.update(dt, this.memberLightLevel());
      this.dirty = true; // it keeps moving (the beat, its eased values), paused or not
      // an MP4 export keeps a player view's camera (the player itself is hidden and holds still meanwhile)
      if (this.playerView !== this.playerViewWas) this.playerViewChanged(this.playerView);
    }
    if (this.follow !== null && !this.fanCamActive && !this.fixedView && !this.playerViewWas) {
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
    if (this.playerViewWas && this.player!.applyCamera(this.camera, dt)) {
      // the orbit target ahead of the camera: split view's back camera turns about it, and a preset hands over from it
      const fwd = this.camera.getWorldDirection(new THREE.Vector3());
      this.controls.target.copy(this.camera.position).addScaledVector(fwd, 3);
    } else if (this.fanCamActive && this.follow !== null) {
      const target = this.focusTarget(this.follow);
      this.applyCameraPose(this.idolCam.step(target, t, dt));
      // the orbit target on her head, where orbiting starts when the fan cam hands the view back
      if (target) this.controls.target.set(-target.head[0], target.head[1], target.head[2]);
      if (this.idolCam.settling) this.dirty = true;
    } else if (this.fixedView && this.fixedCams) this.applyCameraPose(this.fixedCams[this.fixedView].pose());
    else if (this.onAir && this.onAirCam?.ready) this.applyBroadcastCamera(t);
    else if (this.myCam) this.applyMyCamera(t);
    else this.controls.update();
    this.applyPhotoGazeOverride();
    this.v.updateCrowd(t, this.camera); // its LODs follow this frame's camera
    // a paused landing's cloth, those this frame's camera sees first: the frame waits for them (prerollCloth)
    if (prerolls.length && !scrubbing) {
      // (no second slice in a frame the held one above ran in)
      if (!this.prerollCloth(prerolls, sliced ? 0 : PREROLL_SLICE_MS, true)) {
        this.prerollHeld = true;
        this.dirty = true; // the rest next frame: the last frame drawn stays up till then
        return;
      }
    } else this.prerollRunning = false;
    this.render();
  }

  /**
   * Follow the stream's own camera (camera.json: whichever camera its switcher had on air; see
   * broadcastCamera.ts). Orbiting is off meanwhile; setOnAir(false) or a preset hands the view back.
   */
  setOnAir(on: boolean) {
    if (on) this.leavePlayerView();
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
    const pose = this.onAirCam?.pose(t, { bone: this.boneLookup, focus: (cid) => this.focusTarget(cid) });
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
      this.leavePlayerView(); // (otaku mode's player views, beta)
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
    const pose = this.myCamPlayer.pose("my", t, 0, this.boneLookup);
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
