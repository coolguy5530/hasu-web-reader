import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { KTX2Loader } from "three/examples/jsm/loaders/KTX2Loader.js";
import { astcSupported, costumeKtx2Loader } from "../engine/astcSupport";
import { slowConnection } from "../engine/slowLink";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { CostumeKit, type LookMesh } from "../live/costumeKit";
import { useLiveLighting } from "../live/memberToon";
import { setToonTime } from "../engine/gameToonMaterial";
import { createSubBoneController } from "../engine/subBoneController";
import { storyMotionClipList, storyMotionClock, type StoryMotionClock } from "../engine/storyMotion";
import { restHipsHeight, retargetMotionClips } from "../engine/UberToonMaterial";
import type { CostumeCloth } from "../engine/cloth";
import { FaceRig, type FaceJson, type Mouth } from "../live/face";
import { blinkTimingOf, storyBlinkAt } from "../live/storyBlink";
import type { AvatarJson } from "../live/humanoid";
import { BREATHING, contactShadow, loadMotion } from "../live/costumePreview";
import { TEXTURE_CAP_PX } from "../live/textureCap";
import { isTouch } from "../live/touch";
import { characterOf, outfitOf } from "../live/wardrobe";
import { assetUrl } from "../remoteAssets";
import { qrot, scaleBody, toGltfT, type HumanoidSolver } from "../live/humanoid";
import { IdolCamera, IdolCameraInput } from "../live/idolCamera";
import { Performance, releaseLive, type LiveInfo } from "./performance";
import { SelectionOutline } from "./selectionOutline";
import { disposeRoom, loadStorySet, loadVenueRoom, storySet } from "./room";
import { LiveSetting, type Dancer, type LiveCamera } from "./liveSetting";
import type { LiveVenue } from "../live/liveVenue";
import type { MemberMaterialSlot } from "../live/memberToon";
import { groupBox, lineUpPlaces } from "./group";
import type { LiveSong } from "../live/setlist";
import { DEFAULT_LIGHT, applyLight, lightPreset, shadeMaterials, type LightId } from "./lightPresets";
import { JOINTS, PoseHandles, PoseLayer, cleanPose, type Pose } from "./poseEdit";
import type { VoiceLip } from "./voiceLines";
import { REDUCED_MOTION } from "../home/visibility";

/**
 * The character viewer's 3D stage: one costume (a worn key, wardrobe.rigKey) built by CostumeKit like a choreo
 * viewer rig, playing one of the game's story motions (`mot_0N_*`) with a scrubbable clock, a chosen expression,
 * the auto blink, and its cloth. Drag to turn the view round her, scroll or pinch to zoom (OrbitControls).
 *
 * A story motion is played the way the game plays it from a script's playType 2 (storyMotion.ts): its @a once,
 * then its @l on repeat, with the additive breathing layer. Here the clock is the viewer's: [0, @a) is the @a and
 * then one breath of the @l, so the play bar can scrub both, and "repeat" keeps going round. No props: no game
 * file says which a motion is held with (the scripts show props on their own commands). Or she dances a recorded performer's part in a live's song
 * (performance.ts), on a clock the live's audio can drive.
 *
 * She stands on a spot of the floor (`place`: position and facing) that the arrow keys and Q/E move and turn, or,
 * with Move on, dragging her and the ring at her feet (as Cleista's viewer does).
 */

/** Story motions kept retargeted per model (motionClips). */
const MOTIONS_KEPT = 6;
/** Costume models kept for going back and forth between a few (just the shown one on phones, as the choreo viewer's lowMemory). */
const KEEP_MODELS = 3;
const REST_MOUTH: Mouth = [0, 0, 0, 0, 0, 1];
/** The page's background (docs/ui.md `ink`). */
const INK = "#0b0e14";
/** The view's vertical field of view at the start (a 43 mm lens on the Photo Studio's scale). */
export const DEFAULT_FOV = 31;
/** How long of the motion before a jump the cloth is run through, so a paused frame shows it settled. */
const CLOTH_LEAD_S = 0.6;
const CLOTH_STEP_S = 1 / 60;
/**
 * Seated coats and skirts drape (seatedDrape, an approved exception: docs/data-not-from-the-dump.md); dev ?drape=0 builds
 * the game's, to compare. Read as the page opens: the viewer rewrites the address without it.
 */
const SEATED_DRAPE = !(import.meta.env.DEV && new URLSearchParams(location.search).get("drape") === "0");
/** While the play bar is dragged the cloth only resets; the run-up waits until the drag has been still this long (LiveStage SCRUB_HOLD_MS). */
const SCRUB_HOLD_MS = 200;
/** A shot or angle picked on the page: how long the camera takes to swing round to it (s). */
const GLIDE_S = 0.6;
/** The longest a place stays up waiting for the one replacing it (settlePlace). */
const PLACE_HOLD_MAX_MS = 8000;
/** Whether a place may stay up while the next loads: two at once only where memory allows (not touch devices). */
const HOLD_PLACES = () => matchMedia("(pointer: fine)").matches;
const MATTE_BLACK = new THREE.Color("#000000");
const MATTE_WHITE = new THREE.Color("#ffffff");
/** Behind the live's venue: the choreo viewer's background (LiveStage). */
const VENUE_BACKGROUND = new THREE.Color("#10131b");
/** The transparent background's checkerboard (as image editors show see-through): squares this many CSS px, these shades. */
const CHECKER_PX = 10;
const CHECKER = ["#ffffff", "#d9dde3"];
/** How far in front of the camera the background picture hangs (inside the camera's far plane). */
const BACKDROP_DISTANCE = 60;

/** A shot of the chosen member, or of everyone on the stage ("all": each one's full body, all in view). */
export type Shot = "full" | "upper" | "face" | "all";
export type Angle = "front" | "left" | "right" | "side" | "back" | "above" | "below";

/** Camera angles relative to the way she faces: azimuth (degrees, towards the viewer's right) and elevation. */
const ANGLES: Record<Angle, { az: number; el: number }> = {
  front: { az: 0, el: 4 },
  left: { az: -40, el: 4 },
  right: { az: 40, el: 4 },
  side: { az: 90, el: 2 },
  back: { az: 180, el: 4 },
  above: { az: 0, el: 42 },
  below: { az: 0, el: -24 },
};

export interface CameraView {
  target: [number, number, number];
  position: [number, number, number];
  fov: number;
}

export type StageStatus = "loading" | "ready" | "failed";

interface Shown {
  key: string;
  cid: number;
  model: THREE.Object3D;
  av: AvatarJson;
  looks: LookMesh[];
  /** The game materials' Unity slots, for the live venue's avatar tracks (liveSetting.ts). */
  slots: MemberMaterialSlot[];
  face: FaceRig | null;
  faceJson: FaceJson | null;
  copyFaceBones: (() => void) | null;
  subBones: (() => void) | null;
  cloth: CostumeCloth | null;
  mixer: THREE.AnimationMixer;
  /** Story motions retargeted to this model, by motion id (null: the motion couldn't load), the last few used. */
  motions: Map<string, Promise<THREE.AnimationClip[] | null>>;
  /** Her humanoid bones' nodes, looked up once (boneNode). */
  bones: Map<string, THREE.Object3D | null>;
  /** For a performance (PerformanceTarget): her avatar's nodes, its helper bones and their rest, the solver in use. */
  outfit: string;
  faceCostume: string;
  nodes: (THREE.Object3D | null)[];
  sub: { move: (THREE.Object3D | null)[]; rotate: (THREE.Object3D | null)[] };
  subRest: { move: (THREE.Vector3 | null)[]; rotate: (THREE.Quaternion | null)[] };
  hipsParentInv?: THREE.Matrix4 | null;
  solver: HumanoidSolver | null;
  /** The avatar nodes' rest transforms, put back when a performance gives way to a story motion. */
  rest: { q: THREE.Quaternion; p: THREE.Vector3 }[];
  /** She has been posed (not in her bind pose) since she was built. */
  posed: boolean;
  /** Her Face-slot materials (CharacterMeshCategory 0), which the Concert light draws without their own shadow step. */
  faces: Set<THREE.Material>;
  /** Her joints bent by hand (Edit pose), an additive action on her mixer (poseEdit.ts); made when first needed. */
  poseLayer: PoseLayer | null;
  free: () => void;
}

/** What drives her: a story motion on its clock, or a recorded performance. */
type Source = { kind: "story"; id: string; clock: StoryMotionClock } | { kind: "live"; perf: Performance };
type Want = { kind: "story"; id: string; intro: boolean } | { kind: "live"; perf: Performance };

/**
 * Where she stands: metres on the floor, facing in degrees (0: towards the camera's front view, +z), and `y` metres
 * up off it (to sit her on something in a background; Cleista's viewer keeps them on the floor).
 */
export interface Place {
  x: number;
  z: number;
  yaw: number;
  y: number;
}

/** Arrow keys and Q/E: a step and a turn, Shift for big ones (Cleista's viewer's steps); Page Up/Down lift her as far. */
const STEP = { move: 0.05, moveBig: 0.25, turn: 5, turnBig: 15 };
/** How high she can be lifted (m); the floor is as low as she goes. */
export const MAX_LIFT = 3;
/** The bones her body's box for grabbing her is drawn round (bodyBox; the motion thumbnails pass their own). */
const BODY_BONES = ["Hips", "Spine", "Chest", "Head", "LeftHand", "RightHand", "LeftFoot", "RightFoot", "LeftLowerLeg", "RightLowerLeg"];
/**
 * The mouse's cursor over the ring, which turns her: a flat loop with an arrowhead, as turntables are drawn turning
 * (the user's pick: the level loop of Lucide's rotate-3d icon, the set the page's buttons use; CSS has no turning
 * cursor), dark on a white edge to read on any background, its middle the hotspot; a grab hand where a browser won't
 * draw it.
 */
const ROTATE_CURSOR = (() => {
  const paths = [
    "m15.194 13.707 3.814 1.86-1.86 3.814",
    "M19 15.57c-1.804.885-4.274 1.43-7 1.43-5.523 0-10-2.239-10-5s4.477-5 10-5c4.838 0 8.873 1.718 9.8 4",
  ];
  const draw = (colour: string, width: number) => paths.map((d) => `<path d="${d}" stroke="${colour}" stroke-width="${width}"/>`).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke-linecap="round" stroke-linejoin="round">`
    + `${draw("#fff", 5)}${draw("#1b2230", 2.2)}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 12 12, grab`;
})();
/** The ring at her feet (Move on): its inner and outer radius and how far out it can still be grabbed (m). */
const RING = { inner: 0.32, outer: 0.38, grab: 0.5 };
/**
 * The handle beside her (Move on): a pole up from the floor at her side as the camera sees it, a knob on top that lifts
 * her and one at its foot that slides her over the floor. The pole's distance from her middle and the top knob's
 * height over her feet (m), the knobs' size on screen, how far off one can be grabbed, how far they keep from the
 * screen's top and bottom, clear of the buttons over the stage and the play bar, and from each other (CSS px).
 */
// (gapPx leaves room for the turning ring round the slide knob, TURN, under the lift knob)
const LIFT = { side: 0.6, height: 0.8, px: 40, grabPx: 30, topPx: 90, bottomPx: 120, gapPx: 72 };
/**
 * The turning ring round the slide knob (Move on; the user's ask, 2026-12-20: the floor ring goes edge-on, and can't
 * be caught, when the camera is level with her feet, as with her lifted onto a staircase): it faces the camera, so
 * it's always a full circle, as Unity's and Blender's view-facing rotate rings are; a drag round it turns her by the
 * angle it sweeps on screen round the knob, as Blender's R does. Its size on screen and where it's caught, from the
 * knob's middle (CSS px); inside, the knob itself.
 */
const TURN = { px: 96, grabIn: 32, grabOut: 56 };
/** The floor's height (m) and tilt (degrees: forward, the far side down, and to the side, the right down). */
export interface Floor {
  height: number;
  pitch: number;
  roll: number;
}
export const LEVEL_FLOOR: Floor = { height: 0, pitch: 0, roll: 0 };
/** How far the floor goes: up or down (m) and tilted either way (degrees). */
export const FLOOR_LIMITS = { height: 2, tilt: 60 };
/** A line drawn on the canvas, two points in CSS px (matchPicture). */
export type CanvasLine = [{ x: number; y: number }, { x: number; y: number }];
/** How far to the right of the rightmost member another one comes on (m), as Cleista's 0.62 m with room for skirts. */
const MEMBER_SPACING = 0.7;
/** A press that moves less than this (CSS px) before it's let go is a tap, not a drag. */
const TAP_PX = 8;

/** A drag along the floor seen from this low (degrees) runs along a tilted plane, so it doesn't fly to the horizon. */
const DRAG_MIN_ANGLE = 30;

/**
 * One member on the stage: her costume models (the last few worn, built for her alone: a model is in one place at a
 * time, though one in the same outfit as another member's shares its GLB's geometry and textures: CostumeKit `share`),
 * what drives her (a story motion or a performance) and the hand-over state between performances, the stand she's
 * placed on, her contact shadow, her expression and blink, and her own motion clock. The stage's play/pause, speed,
 * camera, background and controls are shared; the ring, lift handle and floor grid go with the selected member.
 */
/** Member ids, never reused, not even by a stage made again (a page's hot reload keeps its own list of them). */
let actorCount = 0;
const nextActorId = () => `m${++actorCount}`;

class Actor {
  models = new Map<string, Promise<Shown | null>>();
  current: Shown | null = null;
  source: Source | null = null;
  /** The motion asked for last (played on every costume she's shown in). */
  want: Want | null = null;
  /** She stands on it (place); the model and a performance's held items are inside. */
  stand = new THREE.Group();
  place: Place = { x: 0, z: 0, yaw: 0, y: 0 };
  shadow = contactShadow();
  /** Her expression (a face JSON key, or null for her normal face) and auto blink. */
  expression: string | null = null;
  blink = true;
  /** Her loading state, which the page hears while she's selected. */
  status: StageStatus = "loading";
  token = 0;
  motionToken = 0;
  /** A link's performance is loading: a costume shown meanwhile waits hidden (setPerformance shows her). */
  awaitingPerformance = false;
  /** The last performance pose waited for a chunk (tick tries again each frame). */
  livePending = false;
  /** The performer has no frame at the clock (off stage, or not in this song): she isn't drawn. */
  absent = false;
  absentShown = false;
  absentReported = false;
  /** The model whose bones go back to rest when the next story motion starts on it (leavePerformance). */
  restPending: Shown | null = null;
  /** The model whose story motion actions stop at the performance's first pose (setPerformance). */
  mixerPending: Shown | null = null;
  /** The performance whose last frame she holds while the next one's first pose loads (leavePerformance). */
  outgoing: Performance | null = null;
  /** Leaving a group's performance: where she was dancing, her stand once the story motion takes over (startMotion). */
  placeOnRest: Place | null = null;
  /**
   * Her motion clock (s), her own: a story motion runs from when it was picked, whatever the others play (a
   * performance's is its song's). `run` is it unwrapped, which she's posed at: Repeat folds `time` back into the
   * bar's window, but the @l and the breathing layer go on from where they are (their lengths don't divide each
   * other: folding them would jump).
   */
  time = 0;
  run = 0;
  /** A jump in her clock: the cloth is run up to the new time once the play bar has been still SCRUB_HOLD_MS. */
  seeked = true;
  seekedAt = 0;
  /** Her joints bent by hand (Edit pose, poseEdit.ts), on whichever costume she wears. */
  pose: Pose = {};
  /** Her mouth while one of her voice lines plays (voiceLines.ts). */
  lip: VoiceLip | null = null;

  constructor(readonly id: string) {}
}

export class CharacterStage {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera = new THREE.PerspectiveCamera(DEFAULT_FOV, 1, 0.05, 100);
  readonly controls: OrbitControls;
  private scene = new THREE.Scene();
  private loader = new GLTFLoader();
  private ktx2 = new KTX2Loader();
  private kit: CostumeKit;
  /** The members on the stage, and the one selected: the panels, the keys and the handles act on her. */
  private actors: Actor[] = [new Actor(nextActorId())];
  private sel: Actor = this.actors[0];
  // the selected member's state, for everything that acts on her alone
  private get current() {
    return this.sel.current;
  }
  private get source() {
    return this.sel.source;
  }
  private get stand() {
    return this.sel.stand;
  }
  private get placeAt() {
    return this.sel.place;
  }
  private ring = footRing();
  private lifter = liftHandle();
  private floor = floorGrid();
  /** The floor grid shows with Move on (the View panel turns it off). */
  private floorGrid = true;
  /**
   * The fan cam: the game's idol camera (idolCamera.ts, IdolTargetingCamera) on her head, 5 m audience-side of it,
   * trailing her with its smoothing as she dances; its own drag, two-finger drag and pinch (IdolCameraInput) turn,
   * slide and zoom it within the game's limits.
   */
  private idolCam = new IdolCamera();
  private idolInput: IdolCameraInput;
  private fanCamOn = false;
  /** Move on: dragging her moves her, dragging the ring turns her (else drags turn the view). */
  private moveMode = false;
  /**
   * `tap`: where a press on her with Move off began; she stays put until it's a drag, and a click turns Move on.
   * `spin`: the turning ring's drag, round `at` (the slide knob on screen, CSS px), `angle` the pointer's last (rad).
   */
  private dragging: {
    id: number; kind: "move" | "turn" | "lift" | "spin"; from: Place; grab: { x: number; y: number; z: number }; angle: number; plane: THREE.Plane;
    tap?: { x: number; y: number } | null;
    at?: { x: number; y: number };
  } | null = null;
  /** The live's audio as the clock while a performance plays (song seconds, null while it isn't playing). */
  private externalClock: (() => number | null) | null = null;
  private raf = 0;
  private last = performance.now();
  private disposed = false;
  private dirty = true;
  /** The story background behind her (setBackground), a plane on the camera; hidden without one. */
  private backdrop = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ depthTest: false, depthWrite: false, toneMapped: false }),
  );
  private backgroundToken = 0;
  private plainColor = new THREE.Color(INK);
  /** The transparent background (setBackground "transparent"): a checkerboard instead of the plain colour. */
  private checker: THREE.DataTexture | null = null;
  private checkered = false;
  private faceColor = new THREE.Color("#ffffff");
  private resizeObserver: ResizeObserver;

  /** The play bar's clock (s): the selected member's own; and the settings every member's clock runs by. */
  get time(): number {
    return this.clockActor.time;
  }
  /** Where the song is (s) while anyone dances a performance (its audio follows it), else null. */
  get songTime(): number | null {
    return this.songActor?.time ?? null;
  }
  paused = false;
  speed = 1;
  repeat = true;
  /** The selected member's expression (a face JSON key, or null for her normal face) and auto blink. */
  get expression(): string | null {
    return this.sel.expression;
  }
  get blink(): boolean {
    return this.sel.blink;
  }
  /** The shot and angle last asked for, refitted when the canvas changes size until the view is moved by hand. */
  private framed: { shot: Shot; angle: Angle | null } | null = { shot: "full", angle: "front" };
  /** The framed view's target less her hips (across the floor), which a performance's shot keeps as she dances. */
  private follow: THREE.Vector2 | null = null;
  /** A shot or angle picked on the page: the camera on its way there (frame's `glide`), `t` 0 to 1. */
  private glide: { from: THREE.Spherical; fromTarget: THREE.Vector3; to: THREE.Spherical; toTarget: THREE.Vector3; t: number } | null = null;
  private lowMemory = isTouch();
  /** The canvas's top and bottom (CSS px) the page's controls cover: shots fit between them. */
  private insets = { top: 0, bottom: 0, left: 0, right: 0 };
  /** A drag on the view is under way, and whether it has moved the camera yet. */
  private gesture = false;
  private matte: "black" | "white" | null = null;
  /** A picture is being drawn (renderOnce): no controls, no outline. */
  private picture = false;
  /** The selected member's outline, with others on the stage (made when first needed). */
  private outline: SelectionOutline | null = null;
  /**
   * The floor and all that stands on it (members, shadows, ring, handle, grid), raised or lowered and tilted to sit on
   * a background picture's floor (setFloor); the picture and the lights stay. Places are in its frame, and the handles'
   * and drags' sums are done in it (toGround).
   */
  private ground = new THREE.Group();
  /**
   * A room around the members (setRoom), on the ground with them; the page drops the picture meanwhile. A With×MEETS
   * room's or a concert stage's is a still LiveVenue (`venue`), a story set's isn't.
   */
  private room: { id: string; scene: THREE.Object3D; venue: LiveVenue | null } | null = null;
  /**
   * A performance's own setting (liveSetting.ts): the live's venue behind it (setLiveStage, while one plays) and the
   * stream's camera as the view (setLiveCamera).
   */
  private setting: LiveSetting;
  private liveStageWanted = false;
  /**
   * A change of place, settled each frame (settlePlace) so what shows stays until what replaces it is ready and the two
   * swap in one frame, the song going on (the user, 2026-12-23: a stage switched mid-song cut through a blank second).
   * `liveStageRequested` is what the page asked for (setLiveStage); liveStageWanted, what's drawn, follows it once
   * nothing has to wait. `clearBackdrop`: the picture (or the checkerboard) goes once a room or the live's stage is up;
   * `roomLeaving`: the room goes once the live's stage or the picture is up; `roomLoadingId`: the room loading, the
   * place shown staying until it's in; `backdropLoading`: a picture loading, the 3D place staying until it's in. Held
   * PLACE_HOLD_MAX_MS at most (a live with no stage, a load that never ends), and only where memory allows two places at
   * once (HOLD_PLACES: not on touch devices, where a room is 50-413 MB and Safari reloads a tab it runs out on, #211).
   */
  private liveStageRequested = false;
  private clearBackdrop = false;
  private roomLeaving = false;
  private roomLoadingId: string | null = null;
  private backdropLoading = false;
  /** When the place change waiting now began (performance.now()), 0 for none. */
  private placeHoldSince = 0;
  private liveCam: LiveCamera | null = null;
  private fovBeforeLiveCam = 0;
  /** A performance played at the last step (its end leaves the live camera). */
  private hadPerf = false;
  /** This frame's members dancing the live, for the setting's lookups (made once per frame). */
  private dancerList: Dancer[] | null = null;
  /** The live camera was turned off (a shot, an angle, the fan cam, the performance over) or on. */
  onLiveCamera: ((mode: LiveCamera | null) => void) | null = null;
  private roomToken = 0;
  private floorSet: Floor = { ...LEVEL_FLOOR };
  /** The grid shows for a moment after the floor is moved, to set it by (ms, performance.now()). */
  private floorShownUntil = 0;

  onStatus: ((status: StageStatus) => void) | null = null;
  /** Called each frame the clock moved, and when the motion changes: the time, the clock's length, whether it's paused. */
  private timeListeners = new Set<(time: number, duration: number, paused: boolean) => void>();
  addTimeListener(fn: (time: number, duration: number, paused: boolean) => void): () => void {
    this.timeListeners.add(fn);
    return () => this.timeListeners.delete(fn);
  }
  private emitTime() {
    for (const fn of this.timeListeners) fn(this.time, this.duration, this.paused);
  }
  /** The fan cam was turned on or off (by the page, or off by a shot or angle). */
  onFanCam: ((on: boolean) => void) | null = null;
  /** The view was turned, zoomed or moved by hand (the shot and angle buttons let go). */
  onViewMoved: (() => void) | null = null;
  /** The motion asked for couldn't load (for the costume just shown, or when it was picked). */
  onMotionFailed: (() => void) | null = null;
  /** The play bar (or a key) moved the clock: the page moves the live's audio with it. */
  onSeek: ((t: number) => void) | null = null;
  /** She was moved or turned (keys or a drag), once a drag ends. */
  onPlace: ((place: Place) => void) | null = null;
  /** The browser took the 3D view away (webglcontextlost): nothing draws until the page is reloaded. */
  onContextLost: (() => void) | null = null;
  contextLost = false;

  constructor(private container: HTMLElement) {
    const canvas = document.createElement("canvas");
    // as LiveStage: no alpha (the game's opaque shaders write alpha that isn't coverage), and a stencil for the eyes
    const context = canvas.getContext("webgl2", {
      alpha: false, depth: true, antialias: true, stencil: true,
      preserveDrawingBuffer: false, powerPreference: "default", failIfMajorPerformanceCaveat: false,
    });
    if (!context) throw new Error("Error creating WebGL context.");
    this.renderer = new THREE.WebGLRenderer({ canvas, context });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    useLiveLighting();
    this.loader.setKTX2Loader(this.ktx2.detectSupport(this.renderer));
    this.kit = new CostumeKit(this.renderer, this.loader, assetUrl("/assets/live"), {
      textureCap: this.lowMemory ? TEXTURE_CAP_PX : 0,
      stillUsed: () => ({ roots: [this.scene], looks: this.allLooks() }),
      // the members' costumes (and their grafted heads) get their textures' top level first
      worn: () => new Set(this.actors.flatMap((a) => (a.current ? this.kit.scenesOf(a.current.model) : []))),
      onTopMip: () => (this.dirty = true),
      // members in the same outfit draw from one copy of its GLB's geometry and textures, each with her own skeleton,
      // materials and cloth (#387)
      share: true,
    });
    // the browser can take the 3D view away (the GPU out of memory, or its process gone): the page says so, the
    // stage stops drawing (#320: "the whole page goes blank until you reload")
    canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      this.contextLost = true;
      this.onContextLost?.();
    });
    canvas.style.display = "block";
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.touchAction = "none";
    container.appendChild(canvas);

    // for the plain toon fallback; the game materials take ChLight (no ambient) from memberToon.ts
    this.scene.add(new THREE.HemisphereLight("#ffffff", "#2a2f3d", 1.4));
    const sun = new THREE.DirectionalLight("#ffffff", 1.6);
    sun.position.set(3, 8, 6);
    this.scene.add(sun);
    // everything that stands on the floor goes on the ground, which the floor's height and tilt move (setFloor)
    this.scene.add(this.ground);
    this.ground.add(this.sel.stand);
    this.ground.add(this.sel.shadow); // placed under her hips each frame
    this.ring.visible = false;
    this.sel.stand.add(this.ring);
    this.lifter.visible = false; // shown with the ring, placed beside her each frame (draw)
    this.ground.add(this.lifter);
    this.floor.visible = false; // with the handle, or while the floor is set (draw)
    this.ground.add(this.floor);
    // the backdrop rides on the camera, drawn first and behind everything
    this.backdrop.renderOrder = -1;
    this.backdrop.visible = false;
    this.camera.add(this.backdrop);
    this.scene.add(this.camera);
    this.scene.background = this.plainColor;
    this.setTint(null);

    this.setting = new LiveSetting({
      renderer: this.renderer, scene: this.scene, ground: this.ground, loader: this.loader, camera: this.camera,
      invalidate: () => (this.dirty = true),
      dancers: () => (this.dancerList ??= this.dancers()),
    });

    this.controls = new OrbitControls(this.camera, canvas);
    this.idolInput = new IdolCameraInput(canvas, () => (this.fanCamOn ? this.idolCam : null), () => (this.dirty = true));
    this.controls.enableDamping = true;
    this.controls.minDistance = 0.25;
    this.controls.maxDistance = 30;
    this.controls.target.set(0, 0.8, 0);
    this.camera.position.set(0, 0.85, 5);
    // a press that doesn't move the camera (a tap to hide the controls) keeps the shot
    this.controls.addEventListener("start", () => {
      this.gesture = true;
      this.glide = null; // (a wheel too)
    });
    this.controls.addEventListener("end", () => (this.gesture = false));
    this.controls.addEventListener("change", () => {
      this.dirty = true;
      if (this.gesture && this.framed) {
        this.framed = null;
        this.onViewMoved?.();
      }
    });

    // grabbing her or the ring (Move on) comes before the view's own drag: listened for on the way down to the canvas
    container.addEventListener("pointerdown", this.down, { capture: true });
    window.addEventListener("pointermove", this.drag);
    window.addEventListener("pointerup", this.up);
    window.addEventListener("pointercancel", this.up);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
    this.raf = requestAnimationFrame(this.tick);
    (window as unknown as { __characterStage?: CharacterStage }).__characterStage = this; // for debugging in devtools
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObserver.disconnect();
    this.container.removeEventListener("pointerdown", this.down, { capture: true });
    window.removeEventListener("pointermove", this.drag);
    window.removeEventListener("pointerup", this.up);
    window.removeEventListener("pointercancel", this.up);
    this.controls.dispose();
    this.idolInput.dispose();
    this.handles?.dispose();
    this.checker?.dispose();
    for (const a of this.actors) this.dropActor(a, true);
    this.showBackdrop(null);
    this.backdrop.geometry.dispose();
    (this.backdrop.material as THREE.Material).dispose();
    this.outline?.dispose();
    if (this.room) disposeRoom(this.room.scene);
    this.setting.dispose();
    this.kit.dispose();
    this.ktx2.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  /**
   * A member leaves: her performance (and its live's chunks, unless another member still dances it, or `all`: the
   * stage is going), her models, her stand and shadow.
   */
  private dropActor(a: Actor, all = false) {
    for (const p of [a.outgoing, a.source?.kind === "live" ? a.source.perf : a.want?.kind === "live" ? a.want.perf : null]) {
      p?.dispose();
      if (p && (all || !this.liveInUse(p, a))) releaseLive(p.live);
    }
    a.outgoing = null;
    a.source = null;
    a.want = null;
    a.current = null;
    for (const p of a.models.values()) void p.then((s) => s && this.free(s));
    a.models.clear();
    this.ground.remove(a.stand, a.shadow);
    a.shadow.geometry.dispose();
    (a.shadow.material as THREE.MeshBasicMaterial).map?.dispose();
    (a.shadow.material as THREE.Material).dispose();
  }

  /** The shown costume's character, its face's expressions and whether it's ready. */
  get shown(): { key: string; cid: number; expressions: FaceJson["expressions"] } | null {
    const s = this.current;
    return s ? { key: s.key, cid: s.cid, expressions: s.faceJson?.expressions.filter((e) => e.enable && s.faceJson!.face[e.key]) ?? [] } : null;
  }

  /** The clock's length: the selected member's performance's or story motion's. */
  get duration(): number {
    return this.durationOf(this.clockActor);
  }

  /** A member's clock's length: her performance's, or her story motion's @a and one @l (0 without either). */
  private durationOf(a: Actor): number {
    const src = a.source;
    return !src ? 0 : src.kind === "story" ? src.clock.intro + src.clock.cycle : src.perf.duration;
  }

  /** A member's clock put at t, within her clock's length. */
  private setClockOf(a: Actor, t: number) {
    a.time = a.run = Math.min(Math.max(0, t), Math.max(0, this.durationOf(a) - 1e-3));
  }

  /**
   * The member the play bar shows and moves: the selected one, so one who leaves a performance for a story motion gets
   * her motion's bar while the others dance on.
   */
  private get clockActor(): Actor {
    return this.sel;
  }

  /** Whoever dances a performance (its song is the audio's and the live setting's clock): the selected one first. */
  private get songActor(): Actor | null {
    return this.sel.source?.kind === "live" ? this.sel : (this.actors.find((a) => a.source?.kind === "live") ?? null);
  }

  /** A member by id, or the selected one. */
  private actorOf(id?: string): Actor {
    return (id !== undefined ? this.actors.find((a) => a.id === id) : undefined) ?? this.sel;
  }

  /** The story motion playing, or null for none or a performance. */
  get motionId(): string | null {
    return this.source?.kind === "story" ? this.source.id : null;
  }

  /** Show a worn key (an outfit, or "outfit+head"); the last call wins while models load. The motion carries on. */
  async show(key: string) {
    const a = this.sel; // the member selected now, whoever is by the time it's built
    const token = ++a.token;
    if (a.current?.key === key) {
      this.status(a, "ready");
      return;
    }
    this.status(a, "loading");
    const shown = await this.model(a, key);
    // the motion wanted when its clips are in (another may be picked while they load)
    let want = a.want;
    let clips = shown && want?.kind === "story" ? await this.motionClips(a, shown, want.id) : null;
    while (shown && a.want !== want && token === a.token && !this.disposed) {
      want = a.want;
      clips = want?.kind === "story" ? await this.motionClips(a, shown, want.id) : null;
    }
    if (token !== a.token || this.disposed || !this.actors.includes(a)) return;
    if (!shown) {
      this.status(a, "failed");
      return;
    }
    if (a.current) {
      a.current.mixer.stopAllAction();
      a.stand.remove(a.current.model);
    }
    a.current = shown;
    a.stand.add(shown.model);
    this.applyPose(a);
    if (a === this.sel && this.poseMode) this.handles?.show(this.poseTarget());
    if (want?.kind === "live") a.source = { kind: "live", perf: want.perf };
    else {
      if (a.source?.kind === "story") a.source = null;
      if (want && clips) this.startMotion(a, shown, want.id, clips, want.intro);
      else if (want && a === this.sel) this.onMotionFailed?.();
    }
    this.setClockOf(a, a.time);
    this.settle(a);
    // nothing to play yet while a link's performance loads: hidden rather than in her bind pose
    if (!want && a.awaitingPerformance) shown.model.visible = false;
    this.status(a, shown.model.visible ? "ready" : "loading"); // a performance whose chunk isn't in yet says ready when it is
    this.emitTime();
    this.evict(a);
  }

  /** The story motion the selected member plays (or is loading), and whether from its @a. */
  get wanted(): { id: string; intro: boolean } | null {
    const w = this.sel.want;
    return w?.kind === "story" ? { id: w.id, intro: w.intro } : null;
  }

  /** A member's loading state, passed on to the page while she's the one selected. */
  private status(a: Actor, st: StageStatus) {
    a.status = st;
    if (a === this.sel) this.onStatus?.(st);
  }


  /**
   * Play story motion `id` (its name: `mot_00_30030`). `intro` false starts in its @l (a pose whose @a is a whole scene); `at` puts the
   * clock there (else at the start). onMotionFailed if it can't load.
   */
  async setMotion(id: string, opts: { intro?: boolean; at?: number } = {}, actorId?: string) {
    const a = this.actorOf(actorId);
    const token = ++a.motionToken;
    a.awaitingPerformance = false;
    this.leavePerformance(a);
    a.want = { kind: "story", id, intro: opts.intro ?? true };
    a.time = a.run = Math.max(0, opts.at ?? 0); // her own clock starts over (the others' go on)
    const s = a.current;
    if (!s) return; // show() starts it
    const clips = await this.motionClips(a, s, id);
    // another motion was picked meanwhile, or another costume came on (show() started the motion on it)
    if (token !== a.motionToken || s !== a.current || this.disposed || !this.actors.includes(a)) return;
    if (!clips) {
      if (a === this.sel) this.onMotionFailed?.();
      return;
    }
    this.startMotion(a, s, id, clips, opts.intro ?? true);
    this.setClockOf(a, a.time);
    this.settle(a);
    this.emitTime();
  }

  /**
   * Dance a recorded performance (performance.ts) instead of a story motion, from song time `at`; null goes back to
   * no motion. The page drives its clock from the live's audio (setClock).
   */
  setPerformance(perf: Performance, at = 0, actorId?: string) {
    const a = this.actorOf(actorId);
    ++a.motionToken;
    a.awaitingPerformance = false;
    a.restPending = null; // the performance poses every bone
    a.placeOnRest = null;
    this.leavePerformance(a, perf);
    a.want = { kind: "live", perf };
    const s = a.current;
    // the story motion's actions stop at the performance's first pose (pose): stopping them restores the bones they
    // animated to the bind pose, which she'd show while the chunks load
    if (s) a.mixerPending = s;
    a.source = { kind: "live", perf };
    this.setClockOf(a, at);
    if (s) this.settle(a);
    this.emitTime();
  }

  /**
   * A performance of `live`'s `song` by `performer` for a member (the selected one without `actorId`), ready for
   * setPerformance, loading what it needs through the stage.
   */
  createPerformance(live: LiveInfo, song: LiveSong, performer: number, actorId?: string): Performance {
    return new Performance(live, song, performer, {
      avatar: (c) => this.kit.avatar(c),
      faceJson: (c) => this.kit.faceJson(c),
      loader: this.loader,
      stage: this.actorOf(actorId).stand,
      changed: () => (this.dirty = true),
    });
  }

  /** A link's performance is loading: a costume shown meanwhile waits hidden (setPerformance shows her); false: it won't come. */
  awaitPerformance(on = true, actorId?: string) {
    this.actorOf(actorId).awaitingPerformance = on;
  }

  /** The performance a member dances (or is about to), if any. */
  performanceOf(id: string): Performance | null {
    const a = this.actors.find((b) => b.id === id);
    return a?.source?.kind === "live" ? a.source.perf : a?.want?.kind === "live" ? a.want.perf : null;
  }

  /** What a member was last asked to play: a story motion, a performance, or nothing yet. */
  wantOf(id: string): "story" | "live" | null {
    return this.actors.find((b) => b.id === id)?.want?.kind ?? null;
  }

  /** Whether a performance of the same live as `p` is on the stage (or held) for anyone but `except`. */
  private liveInUse(p: Performance, except?: Actor): boolean {
    return this.actors.some((b) => b !== except && [b.outgoing, b.source?.kind === "live" ? b.source.perf : null, b.want?.kind === "live" ? b.want.perf : null]
      .some((q) => q && q !== p && q.live === p.live));
  }
  /** The performer went off stage at the clock, or came back (absent false). */
  onAbsent: ((absent: boolean) => void) | null = null;

  /** The performance playing, if one is. */
  get performance(): Performance | null {
    return this.source?.kind === "live" ? this.source.perf : null;
  }

  /**
   * Done with a performance (another motion, or `keep`'s successor): its props go, her bones go back to rest. For
   * another performance she holds her last frame, props and all, until it first poses her (pose: dropOutgoing).
   */
  private leavePerformance(a: Actor, keep?: Performance) {
    const old = a.source?.kind === "live" ? a.source.perf : a.want?.kind === "live" ? a.want.perf : null;
    if (!keep) this.dropOutgoing(a, null);
    if (!old || old === keep) return;
    // out of a group's formation: she stays where she was dancing, turned as she was (once the story motion is on)
    if (!keep && old.centred) a.placeOnRest = this.whereDancing(a);
    if (a.source?.kind === "live") a.source = null;
    const s = a.current;
    if (keep && s?.posed) {
      // a third pick before the second came on: the frame held stays the one she was last posed in
      if (a.outgoing && !old.everPosed) this.retire(a, old, keep);
      else {
        if (a.outgoing) this.retire(a, a.outgoing, keep, old);
        a.outgoing = old;
      }
    } else this.retire(a, old, keep ?? null);
    // her bones go back to rest when the story motion starts (startMotion): until its clips are in (or if they can't
    // load) she holds the performance's last pose rather than her bind pose
    if (s && !keep) a.restPending = s;
  }

  /** Where a dancing member is on the floor now (her hips), facing the way her shoulders do; null if she isn't shown. */
  private whereDancing(a: Actor): Place | null {
    const s = a.current;
    const hips = s?.model.visible ? this.bonePoint(s, "Hips", true) : null;
    if (!s || !hips) return null;
    const f = this.facing(s, true);
    return { x: hips.x, z: hips.z, yaw: THREE.MathUtils.radToDeg(Math.atan2(f.x, f.z)), y: a.place.y };
  }


  /** The held frame gives way: its performance goes (and its live's chunks, unless `next` is of the same live). */
  private dropOutgoing(a: Actor, next: Performance | null) {
    const p = a.outgoing;
    a.outgoing = null;
    if (p) this.retire(a, p, next);
  }

  /**
   * A performance is over: its props go, and its live's chunks and tracks are let go of (releaseLive) unless a
   * performance still on the stage (`next`, `also`, the held one) is of the same live: the seamless switch of
   * performer within a live keeps them.
   */
  private retire(a: Actor, p: Performance, next: Performance | null, also: Performance | null = null) {
    p.dispose();
    // (another member dancing the same live keeps it too)
    const inUse = [next, also, a.outgoing].some((q) => q && q !== p && q.live === p.live) || this.liveInUse(p, a);
    if (!inUse) releaseLive(p.live);
  }

  /**
   * The live's audio as the clock: called each frame while playing, it gives the song time (or null while the audio
   * isn't playing yet), which the clock follows instead of counting frames.
   */
  setClock(clock: (() => number | null) | null) {
    this.externalClock = clock;
  }

  /** Pose her at the clock with the cloth run up to it, and frame her again unless the view was moved by hand. */
  private settle(a: Actor) {
    if (a.current) this.runClothUpTo(a, a.current, a.run);
    a.seeked = false;
    if ((a === this.sel || this.framed?.shot === "all") && this.framed) this.frame(this.framed.shot, this.framed.angle);
    this.dirty = true;
  }

  /**
   * Move the play bar's clock: the clock member's (the others' story motions go on as they are); a song's moves
   * everyone dancing it, as they share its audio.
   */
  seek(t: number) {
    const c = this.clockActor;
    const song = c.source?.kind === "live";
    for (const a of song ? this.actors.filter((b) => b.source?.kind === "live") : [c]) this.seekActor(a, t);
    this.emitTime();
    if (song) this.onSeek?.(this.time);
  }

  private seekActor(a: Actor, t: number) {
    this.setClockOf(a, t);
    a.seeked = true;
    a.seekedAt = performance.now();
    this.dirty = true;
  }

  setPaused(paused: boolean) {
    // play at the end starts again from the beginning (as a video does): each member who's at her end
    if (!paused && this.paused && !this.repeat) {
      for (const a of this.actors) {
        if (!a.source || a.time < this.durationOf(a) - 0.01) continue;
        this.seekActor(a, 0);
        if (a === this.songActor) this.onSeek?.(0);
      }
    }
    this.paused = paused;
    this.dirty = true;
    this.emitTime();
  }

  setExpression(key: string | null) {
    this.sel.expression = key;
    this.dirty = true;
  }

  setBlink(on: boolean) {
    this.sel.blink = on;
    this.dirty = true;
  }

  /** Without a background picture: a flat dark shade of the shown character's colour. */
  setTint(color: string | null | undefined) {
    this.plainColor.set(INK).lerp(new THREE.Color(color ?? "#64748b"), 0.22);
    this.dirty = true;
  }

  /**
   * A story background behind her (`story/backgrounds/<id>.webp`), as the story draws its 3D characters over a
   * still: it stays put while the view turns, filling the frame like a photo backdrop; or a picture's data URL. null: none.
   */
  setBackground(id: string | null) {
    const token = ++this.backgroundToken;
    this.clearBackdrop = false;
    this.backdropLoading = false;
    if (!id) {
      // (a room or the live's stage coming: the picture or the checkerboard stays until it's up: settlePlace)
      this.clearBackdrop = true;
      this.dirty = true;
      return;
    }
    this.checkered = id === "transparent";
    if (this.checkered) {
      this.showBackdrop(null);
      return;
    }
    // (the 3D place stays until it's in: settlePlace)
    this.backdropLoading = true;
    // a story background's id, or a picture of the viewer's own (a data URL: ownPicture.ts)
    const own = id.startsWith("data:");
    const url = own ? id : assetUrl(`/assets/story/backgrounds/${id}.webp`);
    // where WebGL takes ASTC (and the link isn't slow: it's 698 KB against the WebP's 265), the game's own ASTC 6x6
    // copy (story/backgrounds/astc/, PR #377): 0.95 MB on the GPU against 11.4 MB for the WebP with its mip levels.
    // One level, Unity's bottom-up rows, which unflipped look as the WebP does under TextureLoader's flipY; the WebP
    // where it's missing or fails
    const astc = !own && astcSupported() && !slowConnection()
      ? costumeKtx2Loader().loadAsync(assetUrl(`/assets/story/backgrounds/astc/${id}.ktx2`)).then((tex: THREE.Texture) => {
          tex.minFilter = tex.magFilter = THREE.LinearFilter;
          return tex;
        })
      : Promise.reject(new Error("no ASTC"));
    astc.catch(() => new THREE.TextureLoader().loadAsync(url)).then(
      (tex) => {
        if (token !== this.backgroundToken || this.disposed) return tex.dispose();
        tex.colorSpace = THREE.SRGBColorSpace;
        this.backdropLoading = false;
        this.showBackdrop(tex);
      },
      (e) => {
        console.warn(`[viewer] background ${id.slice(0, 40)}:`, e);
        if (token !== this.backgroundToken || this.disposed) return;
        this.backdropLoading = false;
        this.onBackgroundFailed?.(id.startsWith("data:"));
      },
    );
  }

  private showBackdrop(tex: THREE.Texture | null) {
    const m = this.backdrop.material as THREE.MeshBasicMaterial;
    m.map?.dispose();
    m.map = tex;
    m.needsUpdate = true;
    this.backdrop.visible = !!tex;
    this.dirty = true;
  }

  /** The transparent background's checkerboard, its squares CHECKER_PX CSS px at the canvas's size. */
  private checkerboard(): THREE.Texture {
    if (!this.checker) {
      const [a, b] = CHECKER.map((c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)));
      this.checker = new THREE.DataTexture(new Uint8Array([a, b, b, a].flatMap((c) => [...c, 255])), 2, 2, THREE.RGBAFormat);
      this.checker.colorSpace = THREE.SRGBColorSpace;
      this.checker.wrapS = this.checker.wrapT = THREE.RepeatWrapping;
      this.checker.magFilter = this.checker.minFilter = THREE.NearestFilter;
      this.checker.needsUpdate = true;
    }
    const size = this.renderer.getSize(new THREE.Vector2());
    this.checker.repeat.set(size.x / (2 * CHECKER_PX), size.y / (2 * CHECKER_PX));
    return this.checker;
  }

  /** The backdrop as a plane at the far end of the view, covering it (as CSS object-fit: cover) at any lens. */
  /** A tile of a bigger picture is being drawn (renderOnce's `tile`). */
  private tiling = false;

  private placeBackdrop() {
    const tex = (this.backdrop.material as THREE.MeshBasicMaterial).map;
    const img = tex?.image as { width?: number; height?: number } | undefined;
    if (!img?.width || !img.height) return;
    const d = BACKDROP_DISTANCE;
    const fullH = 2 * d * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const fullW = fullH * this.camera.aspect;
    // with a view offset (the fan cam's) the canvas is a window of its own size and place onto that frame
    const v = this.camera.view?.enabled ? this.camera.view : null;
    const w = v ? (fullW * v.width) / v.fullWidth : fullW;
    const h = v ? (fullH * v.height) / v.fullHeight : fullH;
    const x = v ? ((v.offsetX + v.width / 2) / v.fullWidth - 0.5) * fullW : 0;
    const y = v ? (0.5 - (v.offsetY + v.height / 2) / v.fullHeight) * fullH : 0;
    const ia = img.width / img.height;
    const [sw, sh] = w / h > ia ? [w, w / ia] : [h * ia, h];
    this.backdrop.scale.set(sw, sh, 1);
    this.backdrop.position.set(x, y, -d);
  }

  /**
   * Her face in each expression (a face JSON key), rendered from the front on the current pose with the eyes open, as
   * small square pictures (data URLs) for the face picker. Drawn in one go on the stage's canvas, then the view put back.
   */
  renderFaces(keys: string[], size = 160): { key: string; url: string }[] {
    const s = this.current;
    if (!s?.face) return [];
    const r = this.renderer;
    const prevSize = r.getSize(new THREE.Vector2());
    const prevRatio = r.getPixelRatio();
    const cam = new THREE.PerspectiveCamera(18, 1, 0.05, 20);
    const box = this.shotBox(s, "face");
    const dist = box.height / 2 / Math.tan(THREE.MathUtils.degToRad(9));
    cam.position.copy(box.center).addScaledVector(this.facing(s), dist);
    cam.lookAt(box.center);
    const tile = document.createElement("canvas");
    tile.width = tile.height = size;
    const pen = tile.getContext("2d")!;
    const out: { key: string; url: string }[] = [];
    const backdrop = this.backdrop.visible;
    const ring = this.ring.visible;
    const bg = this.scene.background;
    try {
      this.ring.visible = false;
      this.setting.root.visible = false;
      r.setPixelRatio(1);
      r.setSize(size, size, false);
      this.backdrop.visible = false;
      this.scene.background = this.faceColor;
      for (const key of keys) {
        const e = s.faceJson?.expressions.find((x) => x.key === key && x.enable);
        if (!e) continue;
        s.face.apply({ next: e.index, last: e.index, w: 1 }, REST_MOUTH, 0);
        r.render(this.scene, cam);
        pen.clearRect(0, 0, size, size);
        pen.drawImage(r.domElement, 0, 0, size, size);
        out.push({ key, url: tile.toDataURL("image/webp", 0.85) });
      }
    } finally {
      this.backdrop.visible = backdrop;
      this.ring.visible = ring;
      this.setting.root.visible = true;
      this.scene.background = bg;
      r.setPixelRatio(prevRatio);
      r.setSize(prevSize.x, prevSize.y, false);
      this.dirty = true;
      this.draw();
    }
    return out;
  }

  /** The face pictures' background: a light shade of her colour (the face panel is a light window). */
  setFaceColor(color: string | null | undefined) {
    this.faceColor.set("#ffffff").lerp(new THREE.Color(color ?? "#64748b"), 0.18);
  }

  // ---------------------------------------------------------------- the view

  /**
   * Frame her: full body, from the hips up, or her face, centred, from `angle` (relative to the way she faces) or
   * from where the camera looks now. Measured on the pose on screen. `glide`: the camera swings round to it over
   * GLIDE_S (a shot or angle picked on the page, as Cleista's do) instead of cutting; a refit on the way (the pose
   * moved, the canvas resized) moves where it's going.
   */
  frame(shot: Shot, angle: Angle | null = null, glide = false) {
    if (this.fanCamOn) this.setFanCam(false);
    if (this.liveCam) this.setLiveCamera(null);
    this.framed = { shot, angle };
    const s = this.current;
    if (!s) return;
    // worked out from where the camera's going (an angle of null keeps that one), then it's put back on its way
    const shownPos = this.camera.position.clone();
    const shownTarget = this.controls.target.clone();
    const g = this.glide;
    if (g) {
      this.controls.target.copy(g.toTarget);
      this.camera.position.setFromSpherical(g.to).add(g.toTarget);
    }
    // everyone: each member shown's full body, the angle from the way they face on the whole
    const group = shot === "all" ? this.actors.filter((a) => a.current?.model.visible).map((a) => a.current!) : [];
    if (!group.length) group.push(s);
    // worked out in the floor's frame and used as it is: the view is the one a level floor would have, and the
    // floor's height and tilt move her in it, against the background picture
    let dir: THREE.Vector3;
    if (angle) {
      const { az, el } = ANGLES[angle];
      const facing = shot === "all" ? this.groupFacing(group) : this.facing(s, true);
      // the viewer's right as she faces them: her left
      const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), facing).normalize();
      const a = THREE.MathUtils.degToRad(az);
      const e = THREE.MathUtils.degToRad(el);
      dir = facing.clone().multiplyScalar(Math.cos(a)).addScaledVector(right, Math.sin(a)).multiplyScalar(Math.cos(e));
      dir.y = Math.sin(e);
    } else {
      dir = this.camera.position.clone().sub(this.controls.target).normalize();
    }
    // a box round all of them as this view sees them, the camera backed off so the nearest fits too
    const all = shot === "all" ? groupBox(group.map((m) => this.shotBox(m, "full", true)), dir) : null;
    const box = all ?? this.shotBox(s, shot, true);
    const halfV = THREE.MathUtils.degToRad(this.camera.fov / 2);
    const aspect = this.camera.aspect || 1;
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    const { top, bottom, left, right } = this.insets;
    // the share of the height and width not under the page's controls
    const openV = Math.max(0.3, (h - top - bottom) / h);
    const openH = Math.max(0.3, (w - left - right) / w);
    const fit = Math.max(box.height / 2 / (Math.tan(halfV) * openV), box.width / 2 / (Math.tan(halfV) * aspect * openH));
    const dist = fit + (all?.depth ?? 0);
    this.controls.target.copy(box.center);
    this.camera.position.copy(box.center).addScaledVector(dir, dist);
    this.camera.lookAt(box.center);
    // centred in the open part: camera and target move together by its offset from the middle of the canvas
    const perPx = (2 * dist * Math.tan(halfV)) / h;
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
    const across = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
    const shift = up.multiplyScalar(((top - bottom) / 2) * perPx).addScaledVector(across, ((right - left) / 2) * perPx);
    this.controls.target.add(shift);
    this.camera.position.add(shift);
    this.controls.update();
    const hips = this.followPoint();
    this.follow = hips ? new THREE.Vector2(this.controls.target.x - hips.x, this.controls.target.z - hips.z) : null;
    this.dirty = true;
    if (g || (glide && !matchMedia(REDUCED_MOTION).matches)) {
      const to = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(this.controls.target));
      const toTarget = this.controls.target.clone();
      this.glide = g
        ? { ...g, to, toTarget }
        : { from: new THREE.Spherical().setFromVector3(shownPos.clone().sub(shownTarget)), fromTarget: shownTarget, to, toTarget, t: 0 };
      this.controls.target.copy(shownTarget);
      this.camera.position.copy(shownPos);
      this.camera.lookAt(shownTarget);
    }
  }

  /** The camera a step further on its glide to a shot: round her (the angle the short way round), eased in and out. */
  private stepGlide(dt: number) {
    const g = this.glide!;
    g.t = Math.min(1, g.t + dt / GLIDE_S);
    const k = g.t < 0.5 ? 4 * g.t ** 3 : 1 - (-2 * g.t + 2) ** 3 / 2;
    let turn = g.to.theta - g.from.theta;
    turn -= Math.round(turn / (2 * Math.PI)) * 2 * Math.PI;
    const at = new THREE.Spherical(
      THREE.MathUtils.lerp(g.from.radius, g.to.radius, k),
      THREE.MathUtils.lerp(g.from.phi, g.to.phi, k),
      g.from.theta + turn * k,
    );
    this.controls.target.lerpVectors(g.fromTarget, g.toTarget, k);
    this.camera.position.setFromSpherical(at).add(this.controls.target);
    this.camera.lookAt(this.controls.target);
    this.dirty = true;
    if (g.t >= 1) this.glide = null;
  }

  /** A glide to a shot cut short where it's going (the camera taken over by a fan cam, a view, a clip). */
  private landGlide() {
    const g = this.glide;
    if (!g) return;
    this.glide = null;
    this.controls.target.copy(g.toTarget);
    this.camera.position.setFromSpherical(g.to).add(g.toTarget);
    this.camera.lookAt(g.toTarget);
    this.dirty = true;
  }

  /** The way a group faces on the whole (their facings summed), else the selected member's. */
  private groupFacing(group: Shown[]): THREE.Vector3 {
    const sum = new THREE.Vector3();
    for (const m of group) sum.add(this.facing(m, true));
    return sum.lengthSq() > 1e-4 ? sum.normalize() : this.current ? this.facing(this.current, true) : new THREE.Vector3(0, 0, 1);
  }

  /** What a shot follows across the floor: the selected member's hips, or for everyone the middle of all theirs (ground frame). */
  private followPoint(): THREE.Vector3 | null {
    if (this.framed?.shot !== "all") return this.current ? this.bonePoint(this.current, "Hips", true) : null;
    const sum = new THREE.Vector3();
    let n = 0;
    for (const a of this.actors) {
      const p = a.current?.model.visible ? this.bonePoint(a.current, "Hips", true) : null;
      if (!p) continue;
      sum.add(p);
      n++;
    }
    return n ? sum.divideScalar(n) : null;
  }

  /** A shot on a dancing performer (or a dancing group) keeps them in it: the view slides across the floor after her hips. */
  private followHer(dt: number) {
    const hips = this.followPoint();
    if (!hips || !this.follow) return;
    const k = 1 - Math.exp(-dt / 0.3);
    // on its way to a shot (a glide) the shot's two ends follow her, so the camera never comes to a stop and then
    // catches up with her after it (it eased to 0.04 m/s, then the follow pulled it on at 0.1–0.3: a bounce, 2026-12-23)
    const g = this.glide;
    const at = g ? g.toTarget : this.controls.target;
    const dx = (hips.x + this.follow.x - at.x) * k;
    const dz = (hips.z + this.follow.y - at.z) * k;
    if (Math.abs(dx) < 1e-5 && Math.abs(dz) < 1e-5) return;
    if (g) {
      g.toTarget.x += dx;
      g.toTarget.z += dz;
      g.fromTarget.x += dx;
      g.fromTarget.z += dz;
      this.dirty = true;
      return;
    }
    this.controls.target.x += dx;
    this.controls.target.z += dz;
    this.camera.position.x += dx;
    this.camera.position.z += dz;
    this.dirty = true;
  }

  /** The canvas's edges the page's controls cover (CSS px); a shot refits to the rest. */
  setInsets(insets: { top: number; bottom: number; left: number; right: number }) {
    const i = this.insets;
    if (insets.top === i.top && insets.bottom === i.bottom && insets.left === i.left && insets.right === i.right) return;
    this.insets = { ...insets };
    if (this.framed) this.frame(this.framed.shot, this.framed.angle);
    if (this.fanCamOn) {
      // its picture moves into what's left open now (a panel opened or closed), paused too
      this.fitFanCam();
      this.dirty = true;
    }
  }

  /**
   * The fan cam on her (the view the game gives a Fes×LIVE's idol camera) or back to the free view, from where it
   * leaves off, its orbit round her head.
   */
  setFanCam(on: boolean) {
    if (on === this.fanCamOn) return;
    this.landGlide();
    if (on && this.liveCam) this.setLiveCamera(null);
    this.fanCamOn = on;
    this.idolCam.reset(); // SetTargetIdol: the default framing
    this.idolInput.enabled = on;
    this.controls.enabled = !on;
    if (on) {
      this.fovBeforeFanCam = this.camera.fov;
      this.framed = null;
      this.follow = null;
    } else {
      this.camera.fov = this.fovBeforeFanCam; // the lens slider's
      this.camera.clearViewOffset();
      this.camera.aspect = (this.container.clientWidth || 1) / (this.container.clientHeight || 1);
      this.camera.updateProjectionMatrix();
      this.camera.up.set(0, 1, 0);
      const head = this.current ? boneNode(this.current, "Head")?.getWorldPosition(new THREE.Vector3()) : null;
      if (head) this.controls.target.copy(head);
      this.controls.update();
    }
    this.dirty = true;
    this.onFanCam?.(on);
  }

  private fovBeforeFanCam = 0;

  get fanCam(): boolean {
    return this.fanCamOn;
  }

  /**
   * The fan cam's pose this frame, on her head and hips. The game's idol camera works in the stage's world: it sits
   * at the head (SmoothDamped) + the player's track + Vector3.forward × 5 in world space and turns under AudienceRoot
   * (IdolFrontCraneCamera.FollowTarget, RVA 0x4425664), so it always looks back along the world's -z, at the side of
   * her the recording faces the audience with. Here that world is the spot she was moved to and turned on (the
   * stand, whose frame is the recording's): the camera runs in the stand's frame (Unity's handedness) and is carried
   * out with it, so it stays 5 m in front of her however she was moved and turned.
   */
  private fanCamStep(s: Shown, dt: number) {
    this.stand.updateMatrixWorld();
    // a performance's stage: the stand's frame plus where the song's start put her (the focus area and arena view)
    const [sx, sy, sz] = this.performance?.stageOffset ?? [0, 0, 0];
    const local = (v: THREE.Vector3 | undefined): [number, number, number] | null => {
      if (!v) return null;
      const [x, y, z] = toGltfT(this.stand.worldToLocal(v).toArray() as [number, number, number]);
      return [x + sx, y + sy, z + sz];
    };
    const head = local(boneNode(s, "Head")?.getWorldPosition(new THREE.Vector3()));
    const hips = local(boneNode(s, "Hips")?.getWorldPosition(new THREE.Vector3()));
    const target = head && hips && s.model.visible ? { head, hips } : null;
    const pose = this.idolCam.step(target, this.sel.run, dt);
    const m = this.stand.matrixWorld;
    const [px, py, pz] = pose.position;
    const pos = new THREE.Vector3(...toGltfT([px - sx, py - sy, pz - sz])).applyMatrix4(m);
    const fwd = new THREE.Vector3(...toGltfT(qrot(pose.rotation, [0, 0, 1]))).transformDirection(m);
    const up = new THREE.Vector3(...toGltfT(qrot(pose.rotation, [0, 1, 0]))).transformDirection(m);
    this.camera.position.copy(pos);
    this.camera.up.copy(up);
    this.camera.lookAt(pos.add(fwd));
    this.camera.fov = pose.fov;
    this.fitFanCam();
    if (this.idolCam.settling) this.dirty = true; // paused, it still eases to its goal
  }

  /**
   * The fan cam's picture fills the part of the canvas the page's controls leave open (a phone's panel covers the
   * lower half): that part is the camera's frame and the canvas a wider window onto it.
   */
  private fitFanCam() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    const { top, bottom, left, right } = this.insets;
    const openW = Math.max(w * 0.3, w - left - right);
    const openH = Math.max(h * 0.3, h - top - bottom);
    this.camera.aspect = openW / openH;
    this.camera.setViewOffset(openW, openH, -left, -top, w, h);
  }

  /** The shot and angle the view is fitted to, or null once it was moved by hand (for a link). */
  get shot(): { shot: Shot; angle: Angle | null } | null {
    return this.framed ? { ...this.framed } : null;
  }

  /** The camera as it is (for a link), and back. */
  getView(): CameraView {
    return {
      target: this.controls.target.toArray() as CameraView["target"],
      position: this.camera.position.toArray() as CameraView["position"],
      fov: this.camera.fov,
    };
  }

  setView(v: CameraView) {
    this.glide = null;
    if (this.liveCam) this.setLiveCamera(null);
    this.framed = null;
    this.controls.target.fromArray(v.target);
    this.camera.position.fromArray(v.position);
    this.setFov(v.fov);
    this.controls.update();
    this.dirty = true;
  }

  setFov(fov: number) {
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  /**
   * The box a shot fits: her height span with a little room, the width it needs, and its centre. `ground`: in the
   * floor's frame (frame: a shot frames her as on a level floor, so the floor's height and tilt show).
   */
  private shotBox(s: Shown, shot: Shot, ground = false): { center: THREE.Vector3; height: number; width: number } {
    s.model.updateMatrixWorld(true);
    const bone = (human: string) => this.bonePoint(s, human, ground);
    const hips = bone("Hips") ?? new THREE.Vector3(0, 0.85, 0);
    const head = bone("Head") ?? hips.clone().add(new THREE.Vector3(0, 0.6, 0));
    const neck = bone("Neck") ?? head.clone().add(new THREE.Vector3(0, -0.08, 0));
    // the top of her head is about 0.14 m above the head bone (costumePreview), or a raised hand above it
    let top = head.y + 0.14;
    for (const h of ["LeftHand", "RightHand"]) {
      const p = bone(h);
      if (p) top = Math.max(top, p.y + 0.12);
    }
    let bottom = 0;
    for (const f of ["LeftFoot", "RightFoot", "LeftToes", "RightToes"]) {
      const p = bone(f);
      if (p) bottom = Math.min(bottom, p.y - 0.06);
    }
    if (shot === "face") {
      // the head bone sits about at her jaw: a little neck below, the top of her hair above
      const lo = neck.y - 0.03;
      const hi = head.y + 0.19;
      return { center: new THREE.Vector3(head.x, (lo + hi) / 2, head.z), height: (hi - lo) * 1.12, width: 0.3 };
    }
    if (shot === "upper") {
      const lo = hips.y - 0.08;
      return { center: new THREE.Vector3(hips.x, (lo + top) / 2, hips.z), height: (top - lo) * 1.1, width: 0.62 };
    }
    return { center: new THREE.Vector3(hips.x, (bottom + top) / 2, hips.z), height: (top - bottom) * 1.1, width: 0.8 };
  }

  /** A bone's point in the world, or in the floor's frame. */
  private bonePoint(s: Shown, human: string, ground: boolean): THREE.Vector3 | null {
    const p = boneNode(s, human)?.getWorldPosition(new THREE.Vector3()) ?? null;
    return p && ground ? this.toGround(p) : p;
  }

  /** The horizontal way she faces: from her right shoulder to her left, turned a quarter (+z at rest). */
  private facing(s: Shown, ground = false): THREE.Vector3 {
    const at = (human: string) => this.bonePoint(s, human, ground);
    const l = at("LeftUpperArm") ?? at("LeftUpperLeg");
    const r = at("RightUpperArm") ?? at("RightUpperLeg");
    if (!l || !r) return new THREE.Vector3(0, 0, 1);
    const across = l.sub(r);
    across.y = 0;
    if (across.lengthSq() < 1e-6) return new THREE.Vector3(0, 0, 1);
    return across.normalize().cross(new THREE.Vector3(0, 1, 0)).normalize();
  }

  resize() {
    if (this.disposed) return;
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    if (this.fanCamOn) this.fitFanCam();
    else this.camera.updateProjectionMatrix();
    if (this.framed) this.frame(this.framed.shot, this.framed.angle);
    this.dirty = true;
    this.draw();
  }

  /** Draw the frame as it is, without moving the clock (pictures). `matte`: over plain black or white. */
  renderOnce(opts?: { matte?: "black" | "white"; suppressBloom?: boolean; tile?: boolean }) {
    this.matte = opts?.matte ?? null;
    this.noBloom = !!opts?.suppressBloom;
    this.tiling = !!opts?.tile;
    const ring = this.ring.visible;
    this.ring.visible = false; // pictures are of her, not the controls
    this.picture = true;
    try {
      this.draw();
    } finally {
      this.matte = null;
      this.noBloom = false;
      this.tiling = false;
      this.picture = false;
      this.ring.visible = ring;
    }
  }
  /** A picture drawn in tiles: no bloom, whose edges would seam (captureStagePng's suppressBloom). */
  private noBloom = false;

  // ---------------------------------------------------------------- where she stands

  get place(): Place {
    return { ...this.placeAt };
  }

  /** The floor's height (m) and tilt (degrees, forward and to the side), to sit on a background picture's floor. */
  get floorSetting(): Floor {
    return { ...this.floorSet };
  }

  // ---------------------------------------------------------------- light, voice lines and Edit pose

  private light: LightId = DEFAULT_LIGHT;

  get lightId(): LightId {
    return this.light;
  }

  /** The light the members are drawn in (lightPresets.ts): its light on the toon shaders, its shading on every costume. */
  setLight(id: LightId) {
    this.light = id;
    applyLight(id);
    this.setting.lightChanged(); // the live's stage, if on, puts this light back when it goes
    const shading = lightPreset(id).shading;
    for (const s of this.loaded) shadeMaterials(s.model, shading, s.faces);
    this.dirty = true;
  }

  /** The chosen member's mouth while her voice line plays (one at a time: anyone else's stops), or null for none. */
  setVoiceLip(lip: VoiceLip | null) {
    for (const a of this.actors) a.lip = null;
    this.sel.lip = lip;
    this.dirty = true;
  }

  /** The member a voice line is hers: the selected member's character (null while her costume loads). */
  get voiceCid(): number | null {
    return this.current?.cid ?? null;
  }

  /** The selected member's bent joints (Edit pose). */
  get editedPose(): Pose {
    return { ...this.sel.pose };
  }

  /** A member's bent joints (the selected one's without an id), on every costume she wears from now. */
  setEditedPose(pose: Pose, actorId?: string) {
    const a = this.actorOf(actorId);
    a.pose = cleanPose(pose);
    this.applyPose(a);
    if (a === this.sel) this.handles?.show(this.poseMode ? this.poseTarget() : null);
  }

  private applyPose(a: Actor) {
    const s = a.current;
    if (!s) return;
    if (!s.poseLayer && !Object.keys(a.pose).length) return;
    s.poseLayer ??= new PoseLayer(s.mixer, (h) => boneNode(s, h));
    s.poseLayer.set(a.pose);
    this.dirty = true;
  }

  /** Edit pose's dots and gizmo, made when it's first turned on. */
  private handles: PoseHandles | null = null;
  private poseMode = false;
  /** A joint was picked on the stage (a dot tapped), or the gizmo turned one: the page's window follows. */
  onPoseJoint: ((human: string | null) => void) | null = null;
  onPose: ((pose: Pose) => void) | null = null;

  private poseTarget() {
    const a = this.sel;
    const s = a.current;
    return s ? { bone: (h: string) => boneNode(s, h), pose: a.pose } : null;
  }

  /** Edit pose on the selected member, or off. The joint picked stays for the next time. */
  setPoseMode(on: boolean) {
    this.poseMode = on;
    if (on && !this.handles) {
      const h = new PoseHandles(this.scene, this.camera, this.renderer.domElement, this.lowMemory, () => this.renderer.getPixelRatio());
      h.onDragging = (dragging) => {
        this.controls.enabled = !dragging;
        this.dirty = true;
      };
      h.onBend = (human, rotation) => {
        const a = this.sel;
        this.setEditedPose({ ...a.pose, [human]: rotation }, a.id);
        this.onPose?.(this.editedPose);
      };
      h.gizmo.addEventListener("change", () => (this.dirty = true));
      this.handles = h;
    }
    this.handles?.show(on ? this.poseTarget() : null);
    this.dirty = true;
  }

  get editingPose(): boolean {
    return this.poseMode;
  }

  /** The joints Edit pose can bend on the chosen member's costume (humanoid names her avatar maps). */
  get poseJoints(): Set<string> {
    const s = this.current;
    return new Set(s ? JOINTS.map((j) => j.human).filter((h) => boneNode(s, h)) : []);
  }

  /** The joint Edit pose's gizmo is on (a humanoid bone name), or none. */
  get poseJoint(): string | null {
    return this.handles?.joint ?? null;
  }

  setPoseJoint(human: string | null) {
    if (!this.handles) return;
    this.handles.pick(human);
    this.dirty = true;
  }

  /**
   * A press with Edit pose on: on a joint's dot, that joint is picked (unless the gizmo's rings are there: they turn
   * it). True where it was taken.
   */
  private downInPose(e: PointerEvent): boolean {
    const h = this.handles;
    if (!h || !this.poseMode) return false;
    const r = this.renderer.domElement.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    if (h.overGizmo({ x: (x / r.width) * 2 - 1, y: -(y / r.height) * 2 + 1 })) return false; // the gizmo's own drag
    const joint = h.jointAt(x, y, e.pointerType !== "mouse");
    if (!joint) return false;
    e.stopPropagation(); // not a drag of the view
    e.preventDefault();
    this.pickedAt = performance.now(); // (nor a tap that hides the controls)
    if (joint !== h.joint) {
      this.setPoseJoint(joint);
      this.onPoseJoint?.(joint);
    }
    return true;
  }

  /**
   * A With×MEETS room or a story set around the members (room.ts: "03" for 部室, "139_courtyard" for the story's
   * courtyard), or null for none; the last call wins while one loads. Resolves false where it couldn't load (or another was asked for meanwhile).
   */
  async setRoom(id: string | null): Promise<boolean> {
    const token = ++this.roomToken;
    this.roomLeaving = false;
    this.roomLoadingId = null;
    if (!id) {
      // none: it goes next frame, or once the live's stage or the picture replacing it is up (settlePlace)
      if (this.room) this.roomLeaving = true;
      this.dirty = true;
      return true;
    }
    if (this.room?.id === id) return true;
    // the room shown stays until this one is in, and the two swap in one frame (where two at once fit in memory)
    if (!HOLD_PLACES()) this.dropRoom();
    this.roomLoadingId = id;
    try {
      const set = storySet(id);
      const scene = set ? await loadStorySet(this.loader, set)
        : await loadVenueRoom(id, (parent, index, hooks) => this.setting.makeVenue(index, null, parent, hooks));
      if (token !== this.roomToken || this.disposed) {
        disposeRoom(scene);
        return false;
      }
      this.roomLoadingId = null;
      this.dropRoom();
      this.room = { id, scene, venue: (scene.userData.venue as LiveVenue | undefined) ?? null };
      this.ground.add(scene);
      this.dirty = true;
      this.settlePlace();
      // a story set's half-size ASTC textures: their top levels now it's shown (loadStorySet)
      const upgrade = scene.userData.__upgradeMip0 as (() => Promise<void>) | undefined;
      void upgrade?.().then(() => {
        if (this.room?.scene === scene) this.dirty = true;
      }, (e) => console.warn(`[viewer] room ${id}'s full textures:`, e));
      return true;
    } catch (e) {
      // (the place shown stays: the page asks for another, or settlePlace lets go after PLACE_HOLD_MAX_MS)
      console.warn(`[viewer] room ${id}:`, e);
      return false;
    }
  }

  /** The room shown taken down and freed. */
  private dropRoom() {
    if (!this.room) return;
    this.ground.remove(this.room.scene);
    disposeRoom(this.room.scene);
    this.room = null;
    this.roomLeaving = false;
    this.dirty = true;
  }

  /**
   * Each frame: a change of place carried out once what replaces it is ready (liveStageRequested and friends, above).
   * The live's stage goes off once no room or picture replacing it is loading; the room asked to go, once the live's
   * stage or the picture is up; the picture, once a room or the live's stage is up (at once, with neither coming).
   */
  private settlePlace() {
    const hold = HOLD_PLACES() && (!this.placeHoldSince || performance.now() - this.placeHoldSince < PLACE_HOLD_MAX_MS);
    const roomLoading = hold && this.roomLoadingId !== null;
    const backdropLoading = hold && this.backdropLoading;
    let waiting = false;
    if (this.liveStageWanted !== this.liveStageRequested) {
      if (this.liveStageRequested || !(roomLoading || backdropLoading)) {
        this.liveStageWanted = this.liveStageRequested;
        this.dirty = true;
      } else waiting = true;
    }
    // (the live's stage counts as coming only for a performance whose live has one)
    const liveLoading = hold && this.liveStageLoading && !!this.livePerf?.live.index.stage;
    if (this.roomLeaving) {
      if (liveLoading || backdropLoading) waiting = true;
      else this.dropRoom();
    }
    if (this.clearBackdrop) {
      if (roomLoading || liveLoading) waiting = true;
      else {
        this.clearBackdrop = false;
        this.checkered = false;
        this.showBackdrop(null);
      }
    }
    if (!waiting) this.placeHoldSince = 0;
    else if (!this.placeHoldSince) this.placeHoldSince = performance.now();
  }


  /**
   * The floor's tilt (and, with `lens`, the lens) that fits a background picture's floor, from two pairs of lines drawn
   * along it, as fSpy matches a camera to a photo: each pair is parallel on the floor, so it meets at a vanishing
   * point, and the camera's projection turns that point into the floor direction it stands for. The two directions
   * span the floor, whose normal gives the tilt. The pairs are taken to be at right angles on the floor, which fixes
   * the lens: the one at which their directions are square (none where the points don't allow it: the lens stays).
   * The floor's height stays (nothing in lines says how far the floor is). Lines in CSS px on the canvas. null where
   * a pair's lines don't meet in front of the camera or the two directions are the same.
   */
  matchPicture(a: CanvasLine[], b: CanvasLine[], lens: boolean): { floor: Floor; fov: number } | null {
    const el = this.renderer.domElement;
    const w = el.clientWidth || 1, h = el.clientHeight || 1;
    /** Where a pair meets, homogeneous (z 0: parallel on screen, a point at infinity along them). */
    const meet = (pair: CanvasLine[]) => {
      const line = ([p, q]: CanvasLine) => new THREE.Vector3(p.x, p.y, 1).cross(new THREE.Vector3(q.x, q.y, 1));
      return line(pair[0]).cross(line(pair[1]));
    };
    const va = meet(a), vb = meet(b);
    /** The floor direction a vanishing point stands for, with the camera's projection now (its view offset too). */
    const direction = (v: THREE.Vector3) => {
      // a point at infinity: far along the lines, which the projection still unprojects to their direction
      const px = Math.abs(v.z) > 1e-9 ? { x: v.x / v.z, y: v.y / v.z } : { x: w / 2 + v.x * 1e6, y: h / 2 + v.y * 1e6 };
      const ndc = new THREE.Vector3((px.x / w) * 2 - 1, 1 - (px.y / h) * 2, 0.5);
      return ndc.unproject(this.camera).sub(this.camera.position).normalize();
    };
    const fov0 = this.camera.fov;
    const dirsAt = (fov: number) => {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
      return [direction(va), direction(vb)] as const;
    };
    let fov = fov0;
    try {
      this.camera.updateMatrixWorld();
      if (lens) {
        // square directions: their dot product falls from +1 (a long lens, both straight ahead) as the lens widens
        let lo = 5, hi = 150;
        const dot = (f: number) => { const [d1, d2] = dirsAt(f); return d1.dot(d2); };
        if (dot(lo) > 0 && dot(hi) < 0) {
          for (let i = 0; i < 40; i++) {
            const mid = (lo + hi) / 2;
            if (dot(mid) > 0) lo = mid;
            else hi = mid;
          }
          fov = (lo + hi) / 2;
        }
      }
      const [d1, d2] = dirsAt(fov);
      const n = d1.clone().cross(d2);
      if (n.lengthSq() < 1e-8) return null;
      n.normalize();
      if (n.y < 0) n.negate();
      // the ground turns X then Z (rotation (pitch, 0, roll)): its up is (-sin roll, cos roll cos pitch, cos roll sin pitch)
      const roll = THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(-n.x, -1, 1)));
      const pitch = THREE.MathUtils.radToDeg(Math.atan2(n.z, n.y));
      const lim = FLOOR_LIMITS.tilt;
      if (Math.abs(pitch) > lim || Math.abs(roll) > lim) return null;
      return { floor: { height: this.floorSet.height, pitch, roll }, fov };
    } finally {
      this.camera.fov = fov0;
      this.camera.updateProjectionMatrix();
    }
  }

  /** `show`: the grid shows for a moment, to set it by (not when a link or a scene puts it there). */
  setFloor(f: Floor, show = true) {
    this.floorSet = {
      height: THREE.MathUtils.clamp(f.height, -FLOOR_LIMITS.height, FLOOR_LIMITS.height),
      pitch: THREE.MathUtils.clamp(f.pitch, -FLOOR_LIMITS.tilt, FLOOR_LIMITS.tilt),
      roll: THREE.MathUtils.clamp(f.roll, -FLOOR_LIMITS.tilt, FLOOR_LIMITS.tilt),
    };
    this.ground.position.y = this.floorSet.height;
    this.ground.rotation.set(THREE.MathUtils.degToRad(this.floorSet.pitch), 0, THREE.MathUtils.degToRad(this.floorSet.roll));
    this.ground.updateMatrixWorld(true);
    if (show) {
      this.floorShownUntil = performance.now() + 1500;
      setTimeout(() => (this.dirty = true), 1600);
    }
    this.dirty = true;
  }

  /** A world point or direction in the ground's frame, and back. */
  private toGround(v: THREE.Vector3, direction = false): THREE.Vector3 {
    this.ground.updateMatrixWorld();
    return direction ? v.applyQuaternion(this.ground.quaternion.clone().invert()) : this.ground.worldToLocal(v);
  }
  private fromGround(v: THREE.Vector3): THREE.Vector3 {
    this.ground.updateMatrixWorld();
    return this.ground.localToWorld(v);
  }

  /**
   * A small picture of the stage as it is (a saved scene's): drawn as Save draws one, without the ring and handles,
   * cut to `w` x `h` from the middle of what the page's controls leave open below the top (insets: on a phone the open
   * sheet covers the bottom, and shots frame her above it). A WebP data URL, or null where the canvas can't be read.
   */
  thumbnail(w: number, h: number): string | null {
    this.renderOnce();
    const src = this.renderer.domElement;
    const k = src.width / (src.clientWidth || src.width);
    // (from the canvas's top: the header floats over the picture, and heads go under it)
    const { bottom, left, right } = this.insets;
    const ox = left * k, oy = 0;
    const ow = Math.max(1, src.width - (left + right) * k), oh = Math.max(1, src.height - bottom * k);
    const tile = document.createElement("canvas");
    tile.width = w;
    tile.height = h;
    const scale = Math.max(w / ow, h / oh);
    const sw = w / scale, sh = h / scale;
    tile.getContext("2d")!.drawImage(src, ox + (ow - sw) / 2, oy + (oh - sh) / 2, sw, sh, 0, 0, w, h);
    this.dirty = true;
    try {
      return tile.toDataURL("image/webp", 0.8);
    } catch {
      return null;
    }
  }

  setPlace(p: Place) {
    this.placeActor(this.sel, p);
  }

  /** Members leaving a group's performance keep the places they have, not where they were dancing (an undo's). */
  forgetDancingPlaces() {
    for (const a of this.actors) a.placeOnRest = null;
  }

  /** Where a member stands, and put her there (a group's formation, a link's others). */
  placeOf(id: string): Place | null {
    const a = this.actors.find((b) => b.id === id);
    return a ? { ...a.place } : null;
  }
  setPlaceOf(id: string, p: Place) {
    const a = this.actors.find((b) => b.id === id);
    if (a) this.placeActor(a, p);
  }

  /**
   * Line up: every member in a row across the floor in the bar's order, evenly spaced, centred on the stage's middle,
   * facing the camera's front, each at the height she's lifted to. A shot of everyone refits to the row.
   */
  lineUp() {
    const places = lineUpPlaces(this.actors.map((a) => a.place.y));
    this.actors.forEach((a, i) => this.placeActor(a, places[i]));
    if (this.framed) this.frame(this.framed.shot, this.framed.angle);
    this.onPlace?.(this.place);
  }

  /**
   * Lock places: drags, keys, the ring and the handles leave every member where she is (a tap still chooses one, and
   * the view still turns); the page's own moves (a group's formation, a link) still place them.
   */
  setLocked(on: boolean) {
    this.locked = on;
    if (on) {
      this.dragging = null;
      this.renderer.domElement.style.cursor = "";
    }
    this.dirty = true;
  }
  private locked = false;

  private placeActor(a: Actor, p: Place) {
    a.place = { x: p.x, z: p.z, yaw: ((p.yaw % 360) + 540) % 360 - 180, y: THREE.MathUtils.clamp(p.y, 0, MAX_LIFT) };
    a.stand.position.set(a.place.x, a.place.y, a.place.z);
    a.stand.rotation.y = THREE.MathUtils.degToRad(a.place.yaw);
    this.dirty = true;
  }

  /**
   * Move on: dragging her moves her, the ring at her feet turns her, and the handle beside her lifts and slides her.
   * Without it she can still be dragged while her feet are on the screen (draggable); the ring is Move's alone.
   */
  setMoveMode(on: boolean) {
    this.moveMode = on;
    if (!on) this.renderer.domElement.style.cursor = "";
    this.dirty = true;
  }

  /**
   * The selected member can be dragged on the stage: Move on, or her feet on the screen. Cleista's
   * viewer lets her be dragged whenever there are others on the stage; here she's dragged alone too (the user's ask),
   * and a close shot, which she fills, keeps its drags for turning the view.
   */
  private get draggable(): boolean {
    if (this.locked) return false;
    if (this.moveMode) return true;
    if (!this.current) return false;
    const at = this.placeAt;
    this.camera.updateMatrixWorld();
    const v = this.fromGround(new THREE.Vector3(at.x, at.y, at.z)).project(this.camera);
    return v.z < 1 && Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1;
  }

  setFloorGrid(on: boolean) {
    this.floorGrid = on;
    this.dirty = true;
  }

  get moving(): boolean {
    return this.moveMode;
  }

  /** A step across the floor as the camera sees it (right, forward: -1, 0 or 1), as the arrow keys move her. */
  nudge(right: number, forward: number, big = false) {
    if (this.locked) return;
    const look = this.toGround(this.camera.getWorldDirection(new THREE.Vector3()), true);
    let fx = look.x, fz = look.z;
    const n = Math.hypot(fx, fz) || 1;
    fx /= n;
    fz /= n;
    const d = big ? STEP.moveBig : STEP.move;
    const p = this.placeAt;
    this.setPlace({ ...p, x: p.x + (-fz * right + fx * forward) * d, z: p.z + (fx * right + fz * forward) * d });
    this.onPlace?.(this.place);
  }

  /** A turn (dir -1 or 1), as Q and E turn her. */
  turn(dir: number, big = false) {
    if (this.locked) return;
    this.setPlace({ ...this.placeAt, yaw: this.placeAt.yaw + dir * (big ? STEP.turnBig : STEP.turn) });
    this.onPlace?.(this.place);
  }

  /** A step up or down (dir 1 or -1), as Page Up and Page Down lift her. */
  lift(dir: number, big = false) {
    if (this.locked) return;
    this.setPlace({ ...this.placeAt, y: this.placeAt.y + dir * (big ? STEP.moveBig : STEP.move) });
    this.onPlace?.(this.place);
  }

  /** One of the handle's knobs on screen (CSS px in the canvas), if it's shown and in front of the camera. */
  private knobOnScreen(which: "knob" | "slider"): { x: number; y: number } | null {
    if (!this.lifter.visible) return null;
    const el = this.renderer.domElement;
    const v = (this.lifter.userData[which] as THREE.Sprite).getWorldPosition(new THREE.Vector3()).project(this.camera);
    if (v.z > 1) return null;
    return { x: (v.x + 1) / 2 * el.clientWidth, y: (1 - v.y) / 2 * el.clientHeight };
  }

  /** The knob under the pointer: the top one lifts her, the one at the pole's foot slides her, the ring round it turns her. */
  private overKnob(e: PointerEvent): "lift" | "slide" | "spin" | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    const near = (which: "knob" | "slider") => {
      const k = this.knobOnScreen(which);
      return k ? Math.hypot(e.clientX - r.left - k.x, e.clientY - r.top - k.y) : Infinity;
    };
    const lift = near("knob"), slide = near("slider");
    if (Math.min(lift, slide) <= LIFT.grabPx) return lift <= slide ? "lift" : "slide";
    return slide >= TURN.grabIn && slide <= TURN.grabOut ? "spin" : null;
  }

  /**
   * Beside her as the camera sees it, the knobs at a fixed size on screen; the pole runs up from the floor. The floor
   * grid goes under her. Closer in where LIFT.side would put it off the screen's edge (a phone's full shot), inside the
   * ring only if outside it would be off the screen (a close shot). The lift knob goes lower or higher on its pole where her height would put it off the top or bottom
   * (lifted under a view that stayed put); the slide knob sits on the floor, or up the pole as far as it takes to be on
   * screen (a close shot), with the lift knob kept LIFT.gapPx above it.
   */
  private placeLifter() {
    const at = this.placeAt;
    const look = this.toGround(this.camera.getWorldDirection(new THREE.Vector3()), true);
    const n = Math.hypot(look.x, look.z);
    const right = n > 1e-4 ? new THREE.Vector3(-look.z / n, 0, look.x / n) : new THREE.Vector3(1, 0, 0);
    this.camera.updateMatrixWorld();
    const w = this.renderer.domElement.clientWidth || 1;
    const h = this.renderer.domElement.clientHeight || 1;
    const project = (side: number, y: number) => this.fromGround(new THREE.Vector3(at.x + right.x * side, y, at.z + right.z * side)).project(this.camera);
    const screenX = (side: number, y: number) => (project(side, y).x + 1) / 2 * w;
    const screenYAt = (side: number, y: number) => (1 - project(side, y).y) / 2 * h;
    /** The height on the pole that's `px` down the screen, between `lo` and `hi` (screenY falls as y rises). */
    const heightAt = (side: number, px: number, lo: number, hi: number) => {
      for (let i = 0; i < 20; i++) {
        const mid = (lo + hi) / 2;
        if (screenYAt(side, mid) > px) lo = mid;
        else hi = mid;
      }
      return (lo + hi) / 2;
    };
    // clear of what covers the stage's right side (the rail, an open window: insets)
    const edge = w - this.insets.right - LIFT.grabPx;
    // the turning ring round the slide knob whole above what covers the stage's foot (the play bar, the tabs)
    const top = LIFT.topPx, bottom = h - Math.max(LIFT.bottomPx, this.insets.bottom + TURN.px / 2 + 4);
    let side = LIFT.side, ky = at.y + LIFT.height, sy = 0;
    // twice: the side at the knobs' heights, then the heights on the pole at that side
    for (let pass = 0; pass < 2; pass++) {
      const room = Math.min(...[ky, sy].map((y) => {
        const x0 = screenX(0, y), perM = (screenX(LIFT.side, y) - x0) / LIFT.side;
        return perM > 0 ? (edge - x0) / perM : LIFT.side;
      }));
      // outside the ring where there's room, else over her at the screen's edge (a close shot: the ring is off screen,
      // and the knobs come before her body when grabbed)
      side = THREE.MathUtils.clamp(room < RING.outer + 0.05 ? room : Math.max(room, RING.outer + 0.05), 0, LIFT.side);
      // on screen between LIFT.topPx from the top and LIFT.bottomPx from the bottom, found by halving
      ky = at.y + LIFT.height;
      if (screenYAt(side, ky) < top) ky = heightAt(side, top, 0, ky);
      else if (screenYAt(side, ky) > bottom) ky = heightAt(side, bottom, ky, ky + 10);
      sy = screenYAt(side, 0) > bottom ? heightAt(side, bottom, 0, ky + 10) : 0;
      if (screenYAt(side, sy) - screenYAt(side, ky) < LIFT.gapPx) ky = heightAt(side, screenYAt(side, sy) - LIFT.gapPx, sy, sy + 10);
    }
    const kx = at.x + right.x * side, kz = at.z + right.z * side;
    this.lifter.position.set(kx, 0, kz);
    const { knob, slider, pole, turner } = this.lifter.userData as { knob: THREE.Sprite; slider: THREE.Sprite; pole: THREE.Mesh; turner: THREE.Sprite };
    knob.position.y = ky;
    slider.position.y = turner.position.y = sy;
    pole.scale.y = Math.max(ky, 1e-3);
    // a chevron fades where she can't go further
    const knobs = this.lifter.userData.knobs as Record<"both" | "up" | "down", THREE.Texture>;
    const map = at.y <= 1e-4 ? knobs.up : at.y >= MAX_LIFT - 1e-4 ? knobs.down : knobs.both;
    const material = knob.material as THREE.SpriteMaterial;
    if (material.map !== map) material.map = map;
    const size = (y: number) =>
      (LIFT.px / h) * 2 * this.camera.position.distanceTo(this.fromGround(new THREE.Vector3(kx, y, kz))) * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);
    knob.scale.setScalar(size(ky));
    slider.scale.setScalar(size(sy));
    turner.scale.setScalar((size(sy) * TURN.px) / LIFT.px);
  }

  private ray(e: PointerEvent): THREE.Ray | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    const caster = new THREE.Raycaster();
    this.camera.updateMatrixWorld();
    caster.setFromCamera(ndc, this.camera);
    // in the ground's frame, where places, the floor and the handles are
    this.ground.updateMatrixWorld();
    return caster.ray.clone().applyMatrix4(this.ground.matrixWorld.clone().invert());
  }

  /** Her body's box in the ground's frame (from her bones, with room for hair, skirt and hands), for grabbing her. */
  private bodyBox(s: Shown, bones: readonly string[] = BODY_BONES): THREE.Box3 {
    s.model.updateMatrixWorld(true);
    const box = new THREE.Box3();
    for (const b of bones) {
      const node = boneNode(s, b);
      if (node) box.expandByPoint(this.toGround(node.getWorldPosition(new THREE.Vector3())));
    }
    if (box.isEmpty()) return box;
    box.expandByVector(new THREE.Vector3(0.12, 0.12, 0.12));
    box.max.y += 0.08; // the top of her head
    return box;
  }

  private down = (e: PointerEvent) => {
    this.tapping = null;
    this.glide = null; // a press on the way to a shot keeps the view it was made on (her, a handle or the view grabbed)
    if (this.dragging || e.button > 0 || !e.isPrimary) return;
    // Edit pose: a dot picks a joint, the gizmo turns it, anything else turns the view (nobody is grabbed)
    if (this.poseMode) {
      this.downInPose(e);
      return;
    }
    const ray = this.ray(e);
    if (!ray) return;
    if (!this.current) return;
    if (!this.draggable) {
      // a close shot, Move off: drags turn the view, and a tap on a member chooses her and turns Move on
      const her = this.actorAt(ray, false);
      if (her) this.tapping = { id: e.pointerId, x: e.clientX, y: e.clientY, actor: her };
      return;
    }
    let at = this.placeAt;
    const knob = this.overKnob(e);
    if (knob === "slide") {
      // the slide knob: along the floor, as dragging her does, from where it was grabbed
      e.stopPropagation();
      e.preventDefault();
      const plane = dragPlane(this.toGround(this.camera.getWorldPosition(new THREE.Vector3())), at);
      const grab = this.floorAt(ray, plane, at) ?? { x: at.x, z: at.z };
      this.dragging = { id: e.pointerId, kind: "move", from: { ...at }, plane, grab: { x: grab.x - at.x, y: 0, z: grab.z - at.z }, angle: 0 };
      return;
    }
    if (knob === "spin") {
      // the turning ring: the angle the pointer sweeps round the slide knob on screen
      e.stopPropagation();
      e.preventDefault();
      const k = this.knobOnScreen("slider")!;
      const r = this.renderer.domElement.getBoundingClientRect();
      const at = { x: r.left + k.x, y: r.top + k.y };
      this.dragging = {
        id: e.pointerId, kind: "spin", from: { ...this.placeAt }, plane: new THREE.Plane(), grab: { x: 0, y: 0, z: 0 },
        angle: Math.atan2(e.clientY - at.y, e.clientX - at.x), at,
      };
      return;
    }
    if (knob === "lift") {
      // the lift handle: up and down on an upright plane through the knob, square to the view
      e.stopPropagation();
      e.preventDefault();
      const top = this.toGround((this.lifter.userData.knob as THREE.Sprite).getWorldPosition(new THREE.Vector3()));
      const look = this.toGround(this.camera.getWorldDirection(new THREE.Vector3()), true).setY(0);
      if (look.lengthSq() < 1e-8) look.set(0, 0, -1);
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(look.normalize(), top);
      const grab = ray.intersectPlane(plane, new THREE.Vector3()) ?? top;
      this.dragging = { id: e.pointerId, kind: "lift", from: { ...at }, plane, grab: { x: grab.x, y: grab.y, z: grab.z }, angle: 0 };
      return;
    }
    const { onRing, p } = this.overRing(ray, at);
    const her = onRing ? null : this.actorAt(ray, false);
    if (!onRing && !her) return; // a drag anywhere else turns the view
    if (her && her !== this.sel && !this.moveMode) {
      // another member, Move off: a tap chooses her and turns Move on (a drag still turns the view), as Cleista's
      this.tapping = { id: e.pointerId, x: e.clientX, y: e.clientY, actor: her };
      return;
    }
    e.stopPropagation(); // before the canvas's own drag (OrbitControls)
    e.preventDefault();
    if (e.pointerType === "mouse") this.renderer.domElement.style.cursor = onRing ? ROTATE_CURSOR : "move";
    if (her && her !== this.sel) {
      // another member grabbed: she's chosen, and moved
      this.pick(her);
      at = this.placeAt;
    }
    const plane = dragPlane(this.toGround(this.camera.getWorldPosition(new THREE.Vector3())), at);
    const grab = this.floorAt(ray, plane, at) ?? { x: at.x, z: at.z };
    this.dragging = {
      id: e.pointerId, kind: onRing ? "turn" : "move", from: { ...at }, plane,
      grab: { x: grab.x - at.x, y: 0, z: grab.z - at.z },
      angle: p ? Math.atan2(p.x - at.x, p.z - at.z) : 0,
      tap: this.moveMode ? null : { x: e.clientX, y: e.clientY },
    };
  };

  private drag = (e: PointerEvent) => {
    const g = this.dragging;
    if (!g) {
      // a mouse over a handle: up and down on the lift knob, four ways on the slide knob and on her, a turning arrow
      // on the ring
      if (e.pointerType !== "mouse" || e.target !== this.renderer.domElement) return;
      let cursor = "";
      if (this.draggable && this.current && !this.poseMode) {
        const knob = this.overKnob(e);
        const ray = knob ? null : this.ray(e);
        if (knob) cursor = knob === "lift" ? "ns-resize" : knob === "spin" ? ROTATE_CURSOR : "move";
        else if (ray && this.overRing(ray, this.placeAt).onRing) cursor = ROTATE_CURSOR;
        else if (ray && this.actorAt(ray, false) === this.sel) cursor = "move";
      }
      if (this.renderer.domElement.style.cursor !== cursor) this.renderer.domElement.style.cursor = cursor;
      return;
    }
    if (e.pointerId !== g.id) return;
    if (g.tap) {
      if (Math.hypot(e.clientX - g.tap.x, e.clientY - g.tap.y) < TAP_PX) return; // still a click
      g.tap = null;
    }
    if (g.kind === "spin" && g.at) {
      // clockwise on screen turns her clockwise as seen from above (yaw down), as the floor ring does from above;
      // each step's angle taken the short way round, so a drag can go round and round
      const a = Math.atan2(e.clientY - g.at.y, e.clientX - g.at.x);
      const step = Math.atan2(Math.sin(a - g.angle), Math.cos(a - g.angle));
      g.angle = a;
      this.setPlace({ ...this.placeAt, yaw: this.placeAt.yaw - THREE.MathUtils.radToDeg(step) });
      return;
    }
    const ray = this.ray(e);
    if (!ray) return;
    if (g.kind === "lift") {
      const q = ray.intersectPlane(g.plane, new THREE.Vector3());
      if (q) {
        this.setPlace({ ...g.from, y: g.from.y + q.y - g.grab.y });
        this.onPlace?.(this.place); // the height slider follows
      }
    } else if (g.kind === "move") {
      const f = this.floorAt(ray, g.plane, g.from);
      if (f) this.setPlace({ ...g.from, x: f.x - g.grab.x, z: f.z - g.grab.z });
    } else {
      const p = ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -g.from.y), new THREE.Vector3());
      if (p) {
        const a = Math.atan2(p.x - g.from.x, p.z - g.from.z);
        this.setPlace({ ...g.from, yaw: g.from.yaw + THREE.MathUtils.radToDeg(a - g.angle) });
      }
    }
  };

  private up = (e: PointerEvent) => {
    const t = this.tapping;
    if (t && e.pointerId === t.id) {
      this.tapping = null;
      if (Math.hypot(e.clientX - t.x, e.clientY - t.y) < TAP_PX && this.actors.includes(t.actor)) this.tapped(t.actor);
    }
    const g = this.dragging;
    if (!g || e.pointerId !== g.id) return;
    this.dragging = null;
    if (g.tap) this.tapped(this.sel); // pressed and let go without moving her
    else this.onPlace?.(this.place);
  };

  /** A click on a member (not a drag): she's chosen, and Move comes on (the user's ask, 2026-12-20). */
  private tapped(a: Actor) {
    if (a !== this.sel) this.pick(a);
    else this.pickedAt = performance.now(); // nor does it hide the controls
    if (!this.moveMode && !this.locked) this.onMoveTap?.();
  }

  /** Whether a ray meets the ring round her feet (shown with Move on only), and where it meets the floor she's on. */
  private overRing(ray: THREE.Ray, at: Place): { onRing: boolean; p: THREE.Vector3 | null } {
    const floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), -at.y); // the floor she stands on, lifted with her
    const p = ray.intersectPlane(floor, new THREE.Vector3());
    const d = p ? Math.hypot(p.x - at.x, p.z - at.z) : Infinity;
    return { onRing: this.moveMode && d >= RING.inner * 0.8 && d <= RING.grab, p };
  }

  /** A press on a member that may be a tap (choosing her, Move on) rather than a drag of the view. */
  private tapping: { id: number; x: number; y: number; actor: Actor } | null = null;

  /** The member a ray meets (the selected one first), or with `othersOnly` only one who isn't selected. */
  private actorAt(ray: THREE.Ray, othersOnly: boolean): Actor | null {
    const order = [this.sel, ...this.actors.filter((a) => a !== this.sel)];
    let best: { a: Actor; d: number } | null = null;
    for (const a of order) {
      if ((othersOnly && a === this.sel) || !a.current?.model.visible) continue;
      const hit = ray.intersectBox(this.bodyBox(a.current), new THREE.Vector3());
      if (!hit) continue;
      const d = hit.distanceTo(ray.origin);
      // the selected one wins where they overlap, else the nearest
      if (a === this.sel && !othersOnly) return a;
      if (!best || d < best.d) best = { a, d };
    }
    return best?.a ?? null;
  }

  /** A member chosen on the stage: she's selected, and the page hears of it. */
  private pick(a: Actor) {
    this.select(a.id);
    this.pickedAt = performance.now();
    this.onPick?.(a.id);
  }
  private pickedAt = -Infinity;

  /** A member was just chosen by a tap or a drag on the stage (that tap shouldn't also hide the controls). */
  get justPicked(): boolean {
    return performance.now() - this.pickedAt < 400;
  }

  // ---------------------------------------------------------------- the members

  /** The members on the stage, in the order they came on: each one's id, the costume she wears (null while loading), her place and her clock. */
  get members(): { id: string; key: string | null; place: Place; time: number; pose: Pose }[] {
    return this.actors.map((a) => ({ id: a.id, key: a.current?.key ?? null, place: { ...a.place }, time: a.time, pose: { ...a.pose } }));
  }

  get selected(): string {
    return this.sel.id;
  }

  /**
   * Another member on the stage, chosen: she stands 0.7 m to the right of whoever stands furthest right, facing the
   * same way as the front; the page then shows her costume and motion (show, setMotion act on her). Her id.
   */
  addMember(): string {
    const a = new Actor(nextActorId());
    const right = this.actors.reduce((r, b) => (b.place.x > r.place.x ? b : r), this.actors[0]);
    this.actors.push(a);
    this.ground.add(a.stand, a.shadow);
    this.placeActor(a, { x: right.place.x + MEMBER_SPACING, z: right.place.z, yaw: 0, y: 0 });
    this.select(a.id);
    return a.id;
  }

  /** A member leaves the stage (not the last one); if she was selected, `next` is (else the one before her). */
  removeMember(id: string, next?: string) {
    const i = this.actors.findIndex((a) => a.id === id);
    if (i < 0 || this.actors.length < 2) return;
    const a = this.actors[i];
    if (a === this.sel) this.select(next && next !== id ? next : this.actors[i === 0 ? 1 : i - 1].id);
    this.actors.splice(i, 1);
    this.dropActor(a);
    if (this.framed?.shot === "all") this.frame("all", this.framed.angle);
    this.dirty = true;
  }

  /** Choose the member the panels, keys and handles act on: the ring and handles go to her, a shot frames her. */
  select(id: string) {
    const a = this.actors.find((b) => b.id === id);
    if (!a || a === this.sel) return;
    this.sel = a;
    a.stand.add(this.ring);
    this.dragging = null;
    if (this.poseMode) this.handles?.show(this.poseTarget());
    this.onStatus?.(a.status);
    if (this.framed && a.current) this.frame(this.framed.shot, this.framed.angle);
    this.dirty = true;
    this.emitTime();
  }

  /** A member was chosen on the stage (tapped, or grabbed with Move on): her id. */
  onPick: ((id: string) => void) | null = null;
  /** A background didn't load (`own`: the viewer's own picture). */
  onBackgroundFailed: ((own: boolean) => void) | null = null;
  /** A member was clicked with Move off: the page turns Move on. */
  onMoveTap: (() => void) | null = null;

  /** Where a ray meets the drag's plane, carried back onto the floor (dragPlane). */
  private floorAt(ray: THREE.Ray, plane: THREE.Plane, anchor: Place): { x: number; z: number } | null {
    const q = ray.intersectPlane(plane, new THREE.Vector3());
    if (!q) return null;
    const n = plane.normal;
    const flat = Math.hypot(n.x, n.z);
    // the plane's own ahead and across directions, and the floor's
    const fx = flat > 1e-6 ? -n.x / flat : 0;
    const fz = flat > 1e-6 ? -n.z / flat : 1;
    const ahead = new THREE.Vector3(fx * n.y, flat, fz * n.y);
    const right = new THREE.Vector3(-fz, 0, fx);
    const rel = q.sub(new THREE.Vector3(anchor.x, anchor.y, anchor.z));
    const across = rel.dot(right);
    const along = rel.dot(ahead);
    if (Math.hypot(across, along) > 12) return null; // off towards the horizon
    return { x: anchor.x + right.x * across + fx * along, z: anchor.z + right.z * across + fz * along };
  }

  // ---------------------------------------------------------------- models and motions

  private *allLooks(): Iterable<LookMesh> {
    for (const s of this.loaded) yield* s.looks;
  }

  /** Models that finished building (CostumeKit.freeParts keeps what they use). */
  private loaded = new Set<Shown>();

  private model(a: Actor, key: string): Promise<Shown | null> {
    let p = a.models.get(key);
    if (!p) {
      const settled: Promise<Shown | null> = (async () => {
        const outfit = outfitOf(key);
        const outfitAv = await this.kit.avatar(outfit);
        // a grafted head's body stands at the head's height, as in the live viewer (CostumeKit.bodyScale, #280)
        // a seated coat or skirt drapes over her knees, where the game's stands out (it never framed it): an approved
        // exception for this viewer only (createUtjSpringBonesFromJson, docs/data-not-from-the-dump.md; SEATED_DRAPE)
        const built = await this.kit.buildModel(key, outfitAv, "viewer", "#ffffff", await this.kit.bodyScale(key, outfitAv), { seatedDrape: SEATED_DRAPE });
        if (!built) return null;
        if (this.disposed) {
          built.cloth?.dispose();
          this.kit.freeParts([built.model], built.looks);
          return null;
        }
        this.kit.applyLook(built.looks, false);
        const model = built.model;
        // the scaled body (a head that didn't graft leaves it as it was): a performance's solver poses it, its
        // humanScale lifting the hips to match (scaleBody), and a story motion's hips go up or down with it, as
        // retargetMotionClips scales them by the rest hips' height, which scaleGraftedBody measured again on the
        // scaled body (its hips' rest position scaled with it)
        const av = built.bodyScale !== 1 ? scaleBody(outfitAv, built.bodyScale) : outfitAv;
        model.traverse((o) => {
          if (!(o as THREE.Mesh).isMesh) return;
          o.frustumCulled = false; // skinned bounds don't follow the motion
        });
        // the light preset's shading (lightPresets.ts): unshaded by default, the user's pick on 2026-12-18
        const faces = new Set<THREE.Material>(built.slots.filter((x) => x.category === 0).flatMap((x) => x.materials));
        shadeMaterials(model, lightPreset(this.light).shading, faces);
        // the avatar's nodes and helper bones by name (as LiveStage.loadRig), at rest
        const byName = (n: string) => model.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(n)) ?? null;
        const nodes = av.nodes.map((n) => byName(n.name));
        const sub = { move: (av.subBones?.move ?? []).map(byName), rotate: (av.subBones?.rotate ?? []).map(byName) };
        const shown: Shown = {
          key, cid: characterOf(built.faceCostume), model, av, looks: built.looks, slots: built.slots,
          face: built.face ? new FaceRig(built.face, model) : null, faceJson: built.face,
          copyFaceBones: built.copyFaceBones,
          // set up at rest, before any motion (it records the rest pose)
          subBones: createSubBoneController(model),
          cloth: built.cloth, mixer: new THREE.AnimationMixer(model), motions: new Map(), bones: new Map(),
          outfit, faceCostume: built.faceCostume, nodes, sub,
          subRest: { move: sub.move.map((n) => n?.position.clone() ?? null), rotate: sub.rotate.map((n) => n?.quaternion.clone() ?? null) },
          solver: null,
          rest: nodes.map((n) => ({ q: n?.quaternion.clone() ?? new THREE.Quaternion(), p: n?.position.clone() ?? new THREE.Vector3() })),
          posed: false,
          faces,
          poseLayer: null,
          free: () => {
            built.cloth?.dispose();
            this.kit.freeParts([model], built.looks);
          },
        };
        this.loaded.add(shown);
        return shown;
      })().catch((e: unknown) => {
        console.warn(`[viewer] ${key}:`, e);
        if (a.models.get(key) === settled) a.models.delete(key); // asked for again next time
        return null;
      });
      p = settled;
      a.models.set(key, p);
    }
    return p;
  }

  private free(s: Shown) {
    this.kit.unloaded(s.model); // (its top mip levels, and its grafted head's, are dropped or stopped: CostumeKit)
    s.mixer.stopAllAction();
    s.mixer.uncacheRoot(s.model);
    this.loaded.delete(s);
    s.free();
  }

  /** Free a member's least recently shown models beyond KEEP_MODELS (never the one she wears). */
  private evict(a: Actor) {
    const current = a.current?.key;
    if (current) {
      const p = a.models.get(current)!;
      a.models.delete(current);
      a.models.set(current, p);
    }
    const keys = [...a.models.keys()];
    const keep = this.lowMemory ? 1 : KEEP_MODELS;
    for (const key of keys.slice(0, Math.max(0, keys.length - keep))) {
      if (key === current) continue;
      const p = a.models.get(key);
      a.models.delete(key);
      void p?.then((s) => s && this.free(s));
    }
  }

  /**
   * A story motion's clips on this model, loaded and retargeted once; the MOTIONS_KEPT last used are kept, the
   * older ones' clips and actions dropped from the mixer (the list offers 2522).
   */
  private motionClips(a: Actor, s: Shown, id: string): Promise<THREE.AnimationClip[] | null> {
    let p = s.motions.get(id);
    if (p) s.motions.delete(id); // to the end: the most recently used
    else {
      p = loadMotion(id).then((m) => {
        if (!m) {
          s.motions.delete(id);
          return null;
        }
        return retargetMotionClips(m.scene, storyMotionClipList(m.clips, id), s.model);
      });
    }
    s.motions.set(id, p);
    for (const old of [...s.motions.keys()].slice(0, Math.max(0, s.motions.size - MOTIONS_KEPT))) {
      if (a.source?.kind === "story" && old === a.source.id && s === a.current) continue;
      const q = s.motions.get(old);
      s.motions.delete(old);
      void q?.then((clips) => {
        if (s.motions.has(old)) return; // asked for again meanwhile
        for (const c of clips ?? []) s.mixer.uncacheClip(c);
      });
    }
    return p;
  }

  private startMotion(a: Actor, s: Shown, id: string, clips: THREE.AnimationClip[], intro = true) {
    a.mixerPending = null; // (storyMotionClock stops the old actions)
    if (a.restPending) {
      // a performance's pose gives way: bones the motion doesn't animate go back to rest
      if (a.restPending === s) {
        s.nodes.forEach((n, i) => {
          if (n && s.rest[i]) {
            n.quaternion.copy(s.rest[i].q);
            n.position.copy(s.rest[i].p);
          }
        });
      }
      a.restPending = null;
    }
    if (a.placeOnRest) {
      // out of a group's formation: she stands where she was dancing (her bones went back to rest with it)
      this.placeActor(a, a.placeOnRest);
      a.placeOnRest = null;
      if (a === this.sel) this.onPlace?.(this.place);
    }
    const clock = storyMotionClock(s.mixer, clips, id, { intro, breathing: BREATHING });
    a.source = clock ? { kind: "story", id, clock } : null;
    if (!clock && a === this.sel) this.onMotionFailed?.(); // it loaded, but has no @l to play
  }

  /** Pose the shown model at motion time t: its motion (or performance), helper bones and face bones (not the cloth). */
  private pose(a: Actor, s: Shown, t: number) {
    const src = a.source;
    if (src?.kind === "live") {
      s.solver = src.perf.solverFor(s.av);
      const first = !src.perf.everPosed;
      // the cloth's run-up poses earlier times: only its last pose moves the chunk caches' playhead (asking for an
      // earlier chunk would abort the look-ahead download)
      const prefetch = !this.clothRunning || t >= this.clothTarget;
      s.poseLayer?.beforeSolver(); // (her bends go on over the solver's pose: overSolver)
      let posed = src.perf.pose(s as Shown & { solver: HumanoidSolver }, t, prefetch);
      if (posed && a.mixerPending === s) {
        // the story motion's actions stop now (their bones go to the bind pose), and the pose goes on again
        a.mixerPending = null;
        s.mixer.stopAllAction();
        posed = src.perf.pose(s as Shown & { solver: HumanoidSolver }, t, prefetch);
      }
      s.poseLayer?.overSolver();
      const absent = !posed && !src.perf.waiting;
      a.livePending = !posed && !absent; // drawn again next frame, until its chunks are in
      a.absent = absent;
      if ((posed || absent) && a.outgoing) this.dropOutgoing(a, src.perf); // the held frame (and its props) goes
      if (posed && first && s.cloth && !this.clothRunning) {
        // the frames she held didn't move the cloth with her: run it up to her first pose
        this.runClothUpTo(a, s, t);
        return;
      }
      // hidden (not in her bind pose) until the recording's first chunk is in; posed before (another performer, a
      // story motion), she holds that pose meanwhile. Not in the recording at t (off stage): not drawn, as the game
      // doesn't draw a member who isn't on stage
      if (posed) s.posed = true;
      if (posed && !s.model.visible) {
        s.model.visible = true;
        this.status(a, "ready");
        // a dancer coming on joins a shot of everyone (not from inside the cloth's run-up)
        if (this.framed?.shot === "all" && !this.clothRunning) this.frame("all", this.framed.angle);
      } else if (absent && (s.model.visible || !a.absentShown)) {
        s.model.visible = false;
        this.status(a, "ready");
      } else if (!posed && !absent && !s.posed && s.model.visible) {
        s.model.visible = false;
        this.status(a, "loading");
      }
      a.absentShown = absent;
      return;
    }
    a.absent = false;
    if (!src) return; // a story motion's clips are loading: she holds her last pose (or stays hidden, without one)
    if (!s.model.visible) {
      s.model.visible = true;
      this.status(a, "ready");
    }
    s.posed = true;
    s.poseLayer?.replay(); // her bends, on the mixer with the motion (a motion starting stopped every action)
    src?.clock.pose(t);
    s.subBones?.();
    s.copyFaceBones?.();
  }

  private tick = (now: number) => {
    this.raf = requestAnimationFrame(this.tick);
    this.settlePlace(); // (a clip being recorded too: its frames draw the place)
    if (this.clip) {
      this.last = now; // a clip being recorded drives the stage (beginClip)
      return;
    }
    const frameS = (now - this.last) / 1000;
    const dt = Math.min(0.1, frameS);
    this.last = now;
    if (this.glide && !this.fanCamOn && !this.liveCam) this.stepGlide(dt);
    if (!this.fanCamOn && !this.liveCam && this.controls.update()) this.dirty = true;
    const s = this.current;
    // each member's clock runs on its own (a performance's on the live's audio); the play bar shows the clock member's
    const steps = new Map<Actor, number>();
    if (!this.paused) for (const a of this.actors) {
      const step = this.advance(a, frameS, dt);
      if (step !== null) steps.set(a, step);
    }
    if (steps.size) {
      // played once (Repeat off): she holds at her end, and the stage pauses once everyone has come to theirs
      if (!this.repeat && this.actors.every((a) => !a.source || a.time >= this.durationOf(a) - 1e-3)) this.paused = true;
      this.dirty = true;
      if (steps.has(this.clockActor) || this.paused) this.emitTime();
    }
    if (this.actors.some((a) => a.livePending && a.source?.kind === "live")) this.dirty = true; // a pose waited for a chunk: again
    for (const a of this.actors) {
      // a voice line playing: her mouth moves on the frame's clock, paused or not
      if (!a.lip) continue;
      a.lip.update(dt);
      this.dirty = true;
    }
    const dancing = this.framed?.shot === "all" ? this.actors.some((a) => a.source?.kind === "live") : this.source?.kind === "live";
    if (dancing && s && this.framed) this.followHer(dt);
    if (this.fanCamOn && s && !this.paused) this.dirty = true; // a camera that trails her moves each frame
    if (!this.dirty) return;
    this.dirty = false;
    for (const a of this.actors) {
      const scrubbing = a.seeked && now - a.seekedAt < SCRUB_HOLD_MS;
      if (scrubbing) this.dirty = true;
      const m = a.current;
      if (m && scrubbing) {
        // the play bar is being dragged: the cloth starts over at each frame, and is run up once it's still
        this.pose(a, m, a.run);
        m.cloth?.reset();
        m.cloth?.update(0);
      } else if (m && a.seeked) this.runClothUpTo(a, m, a.run);
      else if (m) {
        this.pose(a, m, a.run);
        m.cloth?.update(steps.get(a) ?? 0);
      }
      if (!scrubbing) a.seeked = false;
    }
    if (this.fanCamOn && s) this.fanCamStep(s, dt); // on this frame's pose
    const again = this.stepSetting(dt);
    this.draw();
    if (again) this.dirty = true; // a catch-up after a seek, sparkles, a probe capture held back
    const a = this.sel;
    if (a.absent !== a.absentReported) {
      a.absentReported = a.absent;
      this.onAbsent?.(a.absent);
    }
  };

  /**
   * A frame of a member's clock: a performance's follows the live's audio, a story motion's counts the frame at the
   * speed. Its step (s) for her cloth, or null where it didn't move (nothing to play, at her end played once, the
   * audio not playing yet).
   */
  private advance(a: Actor, frameS: number, dt: number): number | null {
    const src = a.source;
    const length = this.durationOf(a);
    if (!src || length <= 0) return null;
    if (src.kind === "live" && this.externalClock) {
      const outside = this.externalClock();
      if (outside === null) return null;
      // the live's audio is the clock: follow it (a jump, its loop or a seek, runs the cloth up again). A step the
      // frame's own length explains is playback, however slow the frames (a phone at 2×): the cloth takes it in
      // steps no longer than the frame-counting clock's, rather than being run up again every frame
      let step = outside - a.run;
      if (step < 0 || step > Math.max(0.25, 2 * frameS * this.speed)) {
        step = 0;
        a.seeked = true;
        a.seekedAt = 0;
      } else step = Math.min(step, 0.1 * this.speed);
      a.time = a.run = Math.min(Math.max(0, outside), length - 1e-3);
      return step;
    }
    if (!this.repeat && a.time >= length - 1e-3) return null;
    const step = dt * this.speed;
    a.run += step;
    if (a.run < length) a.time = a.run;
    else if (this.repeat && src.kind === "story") {
      const { intro, cycle } = src.clock;
      a.time = intro + ((a.run - intro) % cycle);
    } else if (this.repeat) {
      // a song goes back to its start
      a.time = a.run = 0;
      a.seeked = true;
      a.seekedAt = 0;
    } else a.time = a.run = length - 1e-3;
    return step;
  }

  /**
   * After a jump: run the cloth through the motion's last CLOTH_LEAD_S up to t at CLOTH_STEP_S, so it hangs as if it
   * had been playing. Before the clock's start she stands still in its first pose, which the cloth settles to.
   */
  private runClothUpTo(a: Actor, s: Shown, t: number) {
    if (!s.cloth) {
      this.pose(a, s, t);
      return;
    }
    const steps = Math.max(1, Math.round(CLOTH_LEAD_S / CLOTH_STEP_S));
    const at = (i: number) => Math.max(0, t - (steps - i) * CLOTH_STEP_S);
    this.clothRunning = true;
    this.clothTarget = t;
    try {
      this.pose(a, s, at(0));
      s.cloth.reset();
      s.cloth.update(0);
      for (let i = 1; i <= steps; i++) {
        this.pose(a, s, at(i));
        s.cloth.update(CLOTH_STEP_S);
      }
    } finally {
      this.clothRunning = false;
    }
  }

  /** runClothUpTo is posing her (a first pose inside it doesn't start another run). */
  private clothRunning = false;
  /** The time runClothUpTo runs up to. */
  private clothTarget = 0;

  private draw() {
    const s = this.current;
    setToonTime(this.clockActor.run); // the eye highlights' shimmer, on the play bar's clock
    for (const a of this.actors) {
      const m = a.current;
      a.shadow.visible = !!m?.model.visible;
      if (!m) continue;
      if (m.face && a.source?.kind !== "live") {
        const e = m.faceJson?.expressions.find((x) => x.key === (a.expression ?? "expression_normal") && x.enable);
        const index = e?.index ?? 0;
        // her blink outside a live: story mode's, on her own EmotionData (storyBlink.ts), where the expression allows one
        const timing = a.blink && m.face.ableBlink(index) ? blinkTimingOf(m.cid) : null;
        m.face.apply({ next: index, last: index, w: 1 }, REST_MOUTH, timing ? storyBlinkAt(timing, a.run) : 0);
        a.lip?.apply(m.model); // a voice line's flap over her expression's mouth
      }
      // the contact shadow under her hips
      const hips = boneNode(m, "Hips");
      if (hips) {
        const p = this.toGround(hips.getWorldPosition(new THREE.Vector3()));
        a.shadow.position.set(p.x, 0.002, p.z);
      }
      // it stays on the floor when she's lifted, fainter the higher she is
      (a.shadow.material as THREE.MeshBasicMaterial).opacity = Math.max(0.15, 1 - a.place.y / 2);
    }
    // the ring at her feet and the handle with Move on (pictures hide both)
    this.ring.visible = this.moveMode && !this.locked && !this.picture;
    this.lifter.visible = this.moveMode && this.ring.visible && !!s;
    // the grid: with the handle (unless turned off), and for a moment after the floor is moved
    this.floor.visible = !this.picture && !!s && ((this.lifter.visible && this.floorGrid) || performance.now() < this.floorShownUntil);
    if (this.floor.visible) this.floor.position.set(this.placeAt.x, 0.001, this.placeAt.z);
    if (this.lifter.visible) this.placeLifter();
    this.handles?.update(this.picture || !s?.model.visible);
    const backdrop = this.backdrop.visible;
    // the live's venue (or a With×MEETS room's or a concert stage's) is drawn as the choreo viewer draws it, over its
    // background colour
    const venue = this.setting.venueShown ? null : this.room?.venue ?? null;
    const live = this.setting.venueShown || !!venue;
    if (this.matte) {
      // a see-through picture is of the members alone: no picture, no room, no venue
      this.scene.background = this.matte === "black" ? MATTE_BLACK : MATTE_WHITE;
      this.backdrop.visible = false;
      if (this.room) this.room.scene.visible = false;
      this.setting.root.visible = false;
    } else if (this.setting.venueShown) {
      this.backdrop.visible = false;
      this.scene.background = VENUE_BACKGROUND;
    } else if (backdrop) {
      // a tile of a bigger picture: the backdrop stays fitted to the whole frame, as on screen (fitted to the tile, it was
      // drawn again in each one: a big Save PNG showed it twice side by side, 2026-12-21)
      if (!this.tiling) this.placeBackdrop();
    }
    else if (this.checkered) this.scene.background = this.checkerboard();
    try {
      // (no venue with bloom drawn, as a With×MEETS room has none: its targets go)
      if (!this.setting.venueShown && !this.setting.blooms(venue)) this.setting.releaseBloom();
      if (live && !this.matte) this.setting.render(this.camera, !this.noBloom, venue);
      else this.renderer.render(this.scene, this.camera);
    } finally {
      this.scene.background = this.plainColor;
      this.backdrop.visible = backdrop;
      if (this.room) this.room.scene.visible = true;
      this.setting.root.visible = true;
    }
    if (!this.picture && this.actors.length > 1 && s?.model.visible) this.drawOutline();
  }

  /** Outline the selected member: everything else on the stage hidden while her silhouette is drawn (SelectionOutline). */
  private drawOutline() {
    this.outline ??= new SelectionOutline();
    const hidden: THREE.Object3D[] = [this.backdrop, this.lifter, this.floor, this.ring, this.setting.root, ...(this.room ? [this.room.scene] : []), ...(this.handles?.objects ?? [])];
    for (const a of this.actors) {
      hidden.push(a.shadow);
      if (a !== this.sel) hidden.push(a.stand);
    }
    const was = hidden.map((o) => o.visible);
    for (const o of hidden) o.visible = false;
    try {
      this.outline.draw(this.renderer, this.scene, this.camera);
    } finally {
      hidden.forEach((o, i) => (o.visible = was[i]));
    }
  }

  // ---------------------------------------------------------------- a performance's setting (liveSetting.ts)

  /** The performance playing on the stage (the play bar's clock is its song's), if any. */
  private get livePerf(): Performance | null {
    const a = this.songActor;
    return a?.source?.kind === "live" ? a.source.perf : null;
  }

  /**
   * The live's own stage behind a performance, as the choreo viewer draws it (on only while one plays: the page leaves
   * the room and the picture waits). Freed whole when it's turned off or the performance ends.
   */
  setLiveStage(on: boolean) {
    this.liveStageRequested = on;
    // (where two places don't fit at once, the room it replaces goes first, as it always did)
    if (!on && !HOLD_PLACES()) this.liveStageWanted = false;
    this.dirty = true;
  }

  /** The live's stage is wanted but still loading. */
  get liveStageLoading(): boolean {
    return this.liveStageWanted && !!this.livePerf && (this.setting.venueLoading || !this.setting.venueShown);
  }

  /** Which live cameras the performance playing has (null: none plays). */
  get liveCameras(): { stream: boolean; song: boolean } | null {
    const p = this.livePerf;
    return p ? LiveSetting.cameras(p.live.index) : null;
  }

  get liveCamera(): LiveCamera | null {
    return this.liveCam;
  }

  /**
   * The stream's own camera as the view (`stream`: the broadcast's switcher; `song`: the song's own camera), or the
   * free view back (null). Orbiting is off meanwhile, as the choreo viewer's On air; a shot, an angle, the fan cam or a
   * view of one's own leaves it, and so does the performance's end.
   */
  setLiveCamera(mode: LiveCamera | null) {
    if (mode === this.liveCam) return;
    this.landGlide();
    const was = this.liveCam;
    this.liveCam = mode;
    this.controls.enabled = !mode && !this.fanCamOn;
    if (mode && !was) {
      if (this.fanCamOn) this.setFanCam(false);
      this.fovBeforeLiveCam = this.camera.fov;
      this.framed = null;
      this.follow = null;
      this.camera.clearViewOffset();
    } else if (!mode) {
      this.camera.fov = this.fovBeforeLiveCam || DEFAULT_FOV; // the lens slider's
      this.camera.up.set(0, 1, 0);
      this.camera.updateProjectionMatrix();
      this.controls.update();
    }
    this.dirty = true;
    this.onLiveCamera?.(mode);
  }

  /** The members dancing the live, as the setting reads them (liveSetting.ts Dancer). */
  private dancers(): Dancer[] {
    const out: Dancer[] = [];
    for (const a of this.actors) {
      const s = a.current;
      if (a.source?.kind !== "live" || !s?.model.visible) continue;
      const perf = a.source.perf;
      out.push({
        performer: perf.performer, model: s.model, slots: s.slots, meshes: s.looks.map((l) => l.mesh), stand: a.stand,
        boneNow: (h) => boneNode(s, h)?.getWorldPosition(new THREE.Vector3()) ?? null,
        boneAt: (v, h) => (s.solver ? perf.boneAt(s as Shown & { solver: HumanoidSolver }, v, h) : null),
      });
    }
    return out;
  }

  /**
   * The setting at this frame, once the members are posed: the live's venue on or off (freed when it goes), stepped
   * at the song's video time, and the camera put where the stream's camera is. A venue room steps too (a concert
   * stage's probes). True where another frame is needed.
   */
  private stepSetting(dt: number): boolean {
    this.dancerList = null;
    const perf = this.livePerf;
    this.setting.setVenue(this.liveStageWanted && perf ? perf.live : null);
    if (this.room?.venue) this.room.scene.visible = !this.setting.venueShown;
    let again = this.room?.venue && !this.setting.venueShown
      ? this.room.venue.update(0, { playing: false, rate: 1, dt, camera: this.camera }) : false;
    const had = this.hadPerf;
    this.hadPerf = !!perf;
    if (!perf) {
      // (a link's camera waits for its performance; one that ended leaves it)
      if (this.liveCam && had) this.setLiveCamera(null);
      return again;
    }
    const v = perf.song.start + this.songActor!.run;
    again = this.setting.update(v, { playing: !this.paused, rate: this.speed, dt }) || again;
    if (this.liveCam) {
      this.setting.setCameraLive(perf.live);
      const pose = this.setting.cameraPose(v, this.liveCam === "song");
      if (pose) {
        this.setting.applyPose(pose, this.camera);
        // the orbit target ahead of the camera, so handing the view back doesn't jump (LiveStage.applyCameraPose)
        this.controls.target.copy(this.camera.position).addScaledVector(this.camera.getWorldDirection(new THREE.Vector3()), 3);
      }
    }
    this.setting.afterCamera(v);
    this.dancerList = null;
    return again;
  }

  // ---------------------------------------------------------------- the lens, turnarounds and clips (saveTools.tsx)

  /**
   * The lens; `keepSize`: she stays the same size on the screen (a dolly zoom). The camera moves along its line to the
   * view's target so that the target's distance times tan(half the field of view) stays, which is what a shot's fit
   * works out (frame: the distance goes as 1 / tan), so a framed shot stays framed. A long lens can take the camera
   * past the orbit's furthest (a phone's full shot at 200 mm is 36 m out): that goes out with it, within the far plane.
   */
  setLens(fov: number, keepSize: boolean) {
    this.landGlide();
    if (keepSize && !this.fanCamOn) {
      const offset = this.camera.position.clone().sub(this.controls.target);
      const d = offset.length();
      const k = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) / Math.tan(THREE.MathUtils.degToRad(fov / 2));
      const next = THREE.MathUtils.clamp(d * k, this.controls.minDistance, this.camera.far * 0.8);
      this.controls.maxDistance = Math.max(this.controls.maxDistance, next);
      if (d > 1e-6) this.camera.position.copy(this.controls.target).addScaledVector(offset, next / d);
      this.controls.update();
    }
    this.setFov(fov);
  }

  /**
   * The chosen member from each of `azimuths` (degrees round her from her front, to the viewer's right, as the angles'),
   * level, full body, all from one distance so she's the same size in each, through a `fov` lens: `w` x `h` px each,
   * drawn over black and over white (unmatte them for see-through pictures); `room`: that much more round her than a
   * Full body shot's box. The others on the stage, the picture, the room and the controls are left out; the view is
   * put back after.
   */
  renderTurnaround(azimuths: number[], w: number, h: number, fov: number, room = 1): { black: ImageData; white: ImageData }[] {
    const s = this.current;
    if (!s || this.clip) return [];
    const box = this.shotBox(s, "full", true);
    const facing = this.facing(s, true);
    const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), facing).normalize();
    const dirOf = (az: number) => {
      const a = THREE.MathUtils.degToRad(az);
      return facing.clone().multiplyScalar(Math.cos(a)).addScaledVector(right, Math.sin(a));
    };
    // how wide she is from each side: her outermost bones across the view, plus a hand's or a sleeve's room
    const points = ["Head", "Hips", "LeftHand", "RightHand", "LeftLowerArm", "RightLowerArm", "LeftFoot", "RightFoot", "LeftToes", "RightToes"]
      .map((b) => this.bonePoint(s, b, true))
      .filter((p): p is THREE.Vector3 => !!p);
    let halfW = box.width / 2;
    for (const az of azimuths) {
      const across = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), dirOf(az)).normalize();
      for (const p of points) halfW = Math.max(halfW, Math.abs(p.clone().sub(box.center).dot(across)) + 0.15);
    }
    const tanV = Math.tan(THREE.MathUtils.degToRad(fov / 2));
    const dist = room * Math.max(box.height / 2 / tanV, halfW / (tanV * (w / h)));

    const r = this.renderer;
    const cam = this.camera;
    const saved = {
      size: r.getSize(new THREE.Vector2()), ratio: r.getPixelRatio(), position: cam.position.clone(), quaternion: cam.quaternion.clone(),
      up: cam.up.clone(), fov: cam.fov, aspect: cam.aspect, view: cam.view?.enabled ? { ...cam.view } : null,
    };
    const others = this.actors.filter((a) => a !== this.sel);
    const wasShown = others.map((a) => [a.stand.visible, a.shadow.visible] as const);
    const grab = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    grab.canvas.width = w;
    grab.canvas.height = h;
    const out: { black: ImageData; white: ImageData }[] = [];
    try {
      for (const a of others) a.stand.visible = a.shadow.visible = false;
      r.setPixelRatio(1);
      r.setSize(w, h, false);
      cam.clearViewOffset();
      cam.fov = fov;
      cam.aspect = w / h;
      cam.updateProjectionMatrix();
      // the camera in the floor's frame (a tilted floor's sheet is drawn square to it)
      cam.up.copy(this.ground.localToWorld(new THREE.Vector3(0, 1, 0)).sub(this.ground.localToWorld(new THREE.Vector3())).normalize());
      const center = this.fromGround(box.center.clone());
      for (const az of azimuths) {
        cam.position.copy(this.fromGround(box.center.clone().addScaledVector(dirOf(az), dist)));
        cam.lookAt(center);
        cam.updateMatrixWorld();
        const shot = (matte: "black" | "white") => {
          this.renderOnce({ matte });
          grab.clearRect(0, 0, w, h);
          grab.drawImage(r.domElement, 0, 0);
          return grab.getImageData(0, 0, w, h);
        };
        out.push({ black: shot("black"), white: shot("white") });
      }
    } finally {
      others.forEach((a, i) => ([a.stand.visible, a.shadow.visible] = wasShown[i]));
      cam.position.copy(saved.position);
      cam.quaternion.copy(saved.quaternion);
      cam.up.copy(saved.up);
      cam.fov = saved.fov;
      cam.aspect = saved.aspect;
      if (saved.view) cam.setViewOffset(saved.view.fullWidth, saved.view.fullHeight, saved.view.offsetX, saved.view.offsetY, saved.view.width, saved.view.height);
      cam.updateProjectionMatrix();
      r.setPixelRatio(saved.ratio);
      r.setSize(saved.size.x, saved.size.y, false);
      this.dirty = true;
      this.draw();
    }
    return out;
  }

  /** A clip is being recorded (beginClip): the frame loop leaves the stage to it. */
  private clip: {
    camera: { position: THREE.Vector3; target: THREE.Vector3 }; play: boolean; repeat: boolean; checkered: boolean;
    clocks: Map<Actor, { time: number; run: number }>; first: boolean;
    /** What a turn goes round: the chosen member's hips when the clip began. */
    pivot: THREE.Vector3;
  } | null = null;

  /**
   * What a clip of the stage can be (recordClip.ts): the clock member's loop (a story motion's @l, from the end of its
   * @a, which Repeat goes round), or for a performance the song and where its playhead is.
   */
  get clipSource(): { kind: "story"; start: number; length: number } | { kind: "live"; at: number; length: number } | null {
    const a = this.songActor ?? this.clockActor;
    const src = a.source;
    if (!src || !a.current) return null;
    if (src.kind === "live") return { kind: "live", at: a.time, length: src.perf.duration };
    return { kind: "story", start: src.clock.intro, length: src.clock.cycle };
  }

  /**
   * Record a clip (recordClip.ts): the frame loop stops posing and drawing, and clipFrame draws each frame; `play`:
   * the clocks clipFrame isn't given run on (else they hold). endClip puts the clocks, the camera and the loop back.
   */
  beginClip(play: boolean) {
    if (this.clip) return;
    this.landGlide();
    this.clip = {
      camera: { position: this.camera.position.clone(), target: this.controls.target.clone() },
      play, repeat: this.repeat, checkered: this.checkered,
      clocks: new Map(this.actors.map((a) => [a, { time: a.time, run: a.run }])),
      first: true,
      pivot: (this.current && boneNode(this.current, "Hips")?.getWorldPosition(new THREE.Vector3())) || this.controls.target.clone(),
    };
    this.repeat = true;
    // a video has no see-through: the stage's plain colour rather than the checkerboard
    this.checkered = false;
  }

  /**
   * A clip's frame: `at` puts the clock member's clock there (a story loop's time, a performance's song time; null: it
   * runs on as the others do), every other clock moves on by `dt` if the clip plays them, the cloth steps by
   * `dt`, the view turns `turn` radians round her (about the floor's up through her hips; null: it stays, or slides
   * after a dancing performer as playing does), and the frame is drawn as Save draws one. `region` (CSS px of the
   * canvas): the part of the view the clip is of.
   */
  clipFrame(at: number | null, dt: number, turn: number | null, region: { x: number; y: number; w: number; h: number } | null) {
    const c = this.clip;
    if (!c) return;
    const first = c.first;
    c.first = false;
    const clockA = this.songActor ?? this.clockActor;
    for (const a of this.actors) {
      const m = a.current;
      let step = 0;
      if (a === clockA && at !== null) {
        this.setClockOf(a, at);
        step = dt;
      } else if (c.play) {
        // (a performance is danced alone, so only story clocks run here)
        step = this.advance(a, dt, dt) ?? 0;
      }
      if (!m) continue;
      if (first) this.runClothUpTo(a, m, a.run);
      else {
        this.pose(a, m, a.run);
        m.cloth?.update(step);
      }
    }
    const s = this.current;
    if (this.fanCamOn && s) this.fanCamStep(s, first ? 0 : dt);
    else if (turn !== null) {
      // the camera and its target both go round her, so she stays where she was in the picture as it turns
      const up = this.ground.localToWorld(new THREE.Vector3(0, 1, 0)).sub(this.ground.localToWorld(new THREE.Vector3())).normalize();
      const round = (v: THREE.Vector3) => v.clone().sub(c.pivot).applyAxisAngle(up, turn).add(c.pivot);
      this.controls.target.copy(round(c.camera.target));
      this.camera.position.copy(round(c.camera.position));
      this.camera.lookAt(this.controls.target);
    } else if (s && this.framed && (this.framed.shot === "all" ? this.actors.some((a) => a.source?.kind === "live") : this.source?.kind === "live")) this.followHer(dt);
    // the live's venue at this frame's time (its screens seek, as the choreo viewer's offline export's), and its camera
    this.stepSetting(first ? 0 : dt);
    this.clipRegion(region);
    this.renderOnce();
  }

  /** Is the clock member's performance posed at song time t (its chunks in)? Asks for them if not. */
  clipReady(t: number): boolean {
    const a = this.songActor ?? this.clockActor;
    const m = a.current;
    if (a.source?.kind !== "live" || !m) return true;
    this.pose(a, m, t);
    return !a.livePending && this.setting.screensReady(a.source.perf.song.start + t);
  }

  /** The camera's picture narrowed to `region` of the canvas (CSS px), the fan cam's window onto its frame kept. */
  private clipRegion(r: { x: number; y: number; w: number; h: number } | null) {
    const cw = this.container.clientWidth || 1;
    const ch = this.container.clientHeight || 1;
    const box = r ?? { x: 0, y: 0, w: cw, h: ch };
    const v = this.fanCamOn && this.camera.view?.enabled ? { ...this.camera.view } : null;
    if (v) this.camera.setViewOffset(v.fullWidth, v.fullHeight, v.offsetX + box.x, v.offsetY + box.y, box.w, box.h);
    else {
      this.camera.aspect = cw / ch;
      this.camera.setViewOffset(cw, ch, box.x, box.y, box.w, box.h);
    }
  }

  endClip() {
    const c = this.clip;
    if (!c) return;
    this.clip = null;
    this.repeat = c.repeat;
    this.checkered = c.checkered;
    for (const [a, t] of c.clocks) {
      if (!this.actors.includes(a)) continue;
      a.time = t.time;
      a.run = t.run;
      if (a.current) this.runClothUpTo(a, a.current, a.run);
    }
    if (!this.fanCamOn) {
      this.camera.position.copy(c.camera.position);
      this.controls.target.copy(c.camera.target);
      this.camera.lookAt(this.controls.target);
      this.camera.clearViewOffset();
    }
    this.resize();
    this.emitTime();
  }
}

/** A humanoid bone's node on the shown model (av.bones), looked up once. */
function boneNode(s: Shown, human: string): THREE.Object3D | null {
  let node = s.bones.get(human);
  if (node === undefined) {
    const i = s.av.bones[human];
    node = i !== undefined ? s.model.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(s.av.nodes[i].name)) ?? null : null;
    s.bones.set(human, node);
  }
  return node;
}

/** The ring at her feet while Move is on: drag it to turn her; its notch points the way she faces. */
function footRing(): THREE.Group {
  const group = new THREE.Group();
  const material = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide });
  const band = new THREE.Mesh(new THREE.RingGeometry(RING.inner, RING.outer, 64), material);
  band.rotation.x = -Math.PI / 2;
  const notch = new THREE.Shape();
  notch.moveTo(-0.05, RING.outer - 0.005);
  notch.lineTo(0.05, RING.outer - 0.005);
  notch.lineTo(0, RING.outer + 0.07);
  notch.closePath();
  const tip = new THREE.Mesh(new THREE.ShapeGeometry(notch), material);
  tip.rotation.x = Math.PI / 2; // lying on the floor, pointing at +z (her front)
  group.add(band, tip);
  group.position.y = 0.004;
  group.renderOrder = 2;
  return group;
}

/**
 * The handle while Move is on: a round knob with up and down chevrons (drag it to lift her) on a thin rod that stands
 * on a disc on the floor, so how high she is reads at a glance and the floor shows as where it stops, and at the rod's
 * foot a knob with four arrows (drag it to slide her over the floor, as Unity's and Blender's move gizmos have a handle
 * for the floor's plane). A chevron fades where she can't go further (the floor, MAX_LIFT): `knobs` has the three
 * faces, placeLifter picks one and puts the handle beside her; the knobs draw over everything.
 */
function liftHandle(): THREE.Group {
  const face = (draw: (g: CanvasRenderingContext2D) => void) => {
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const g = c.getContext("2d")!;
    g.beginPath();
    g.arc(64, 64, 58, 0, Math.PI * 2);
    g.fillStyle = "#ffffff";
    g.fill();
    g.lineWidth = 4;
    g.strokeStyle = "rgba(27,34,48,0.25)";
    g.stroke();
    g.lineCap = g.lineJoin = "round";
    draw(g);
    const texture = new THREE.CanvasTexture(c);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  };
  const chevrons = (up: boolean, down: boolean) => face((g) => {
    g.lineWidth = 9;
    for (const [dir, on] of [[-1, up], [1, down]] as const) {
      g.strokeStyle = on ? "#1b2230" : "rgba(27,34,48,0.18)";
      g.beginPath();
      g.moveTo(42, 64 + dir * 10);
      g.lineTo(64, 64 + dir * 32);
      g.lineTo(86, 64 + dir * 10);
      g.stroke();
    }
  });
  const knobs = { both: chevrons(true, true), up: chevrons(true, false), down: chevrons(false, true) };
  const knob = new THREE.Sprite(new THREE.SpriteMaterial({ map: knobs.both, depthTest: false, depthWrite: false }));
  knob.renderOrder = 3;
  // four arrowheads round a cross, as the move button over the stage has
  const arrows = face((g) => {
    g.strokeStyle = "#1b2230";
    g.lineWidth = 7;
    g.beginPath();
    g.moveTo(64, 30);
    g.lineTo(64, 98);
    g.moveTo(30, 64);
    g.lineTo(98, 64);
    for (let i = 0; i < 4; i++) {
      const [ax, ay] = [[0, -1], [1, 0], [0, 1], [-1, 0]][i];
      const tx = 64 + ax * 34, ty = 64 + ay * 34;
      g.moveTo(tx - ay * 11 - ax * 11, ty + ax * 11 - ay * 11);
      g.lineTo(tx, ty);
      g.lineTo(tx + ay * 11 - ax * 11, ty - ax * 11 - ay * 11);
    }
    g.stroke();
  });
  const slider = new THREE.Sprite(new THREE.SpriteMaterial({ map: arrows, depthTest: false, depthWrite: false }));
  slider.renderOrder = 3;
  const white = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide });
  // a rod 1 m tall from its foot (placeLifter scales it to the knob), thick enough to read on a light background
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 1, 8).translate(0, 0.5, 0), white);
  pole.renderOrder = 2;
  // its foot on the floor: the stop
  const base = new THREE.Mesh(new THREE.CircleGeometry(0.06, 32), white);
  base.rotation.x = -Math.PI / 2;
  base.position.y = 0.003;
  base.renderOrder = 2;
  // the turning ring round the slide knob, facing the camera: a white band edged in dark, with an arrowhead each side
  const ringCanvas = document.createElement("canvas");
  ringCanvas.width = ringCanvas.height = 256;
  const rg = ringCanvas.getContext("2d")!;
  const R = 128 * (40 / 48); // the band's middle: TURN's 40 px of the 48 px half-size
  rg.lineCap = rg.lineJoin = "round";
  for (const [colour, width] of [["rgba(27,34,48,0.35)", 22], ["#ffffff", 14]] as const) {
    rg.strokeStyle = colour;
    rg.lineWidth = width;
    rg.beginPath();
    rg.arc(128, 128, R, 0, Math.PI * 2);
    rg.stroke();
  }
  rg.fillStyle = "#1b2230";
  for (const side of [-1, 1]) {
    // at the ring's left and right, pointing round it (down on the right, up on the left: clockwise)
    const x = 128 + side * R;
    rg.beginPath();
    rg.moveTo(x - 11, 128 - side * 2);
    rg.lineTo(x + 11, 128 - side * 2);
    rg.lineTo(x, 128 + side * 14);
    rg.closePath();
    rg.fill();
  }
  const ringTexture = new THREE.CanvasTexture(ringCanvas);
  ringTexture.colorSpace = THREE.SRGBColorSpace;
  const turner = new THREE.Sprite(new THREE.SpriteMaterial({ map: ringTexture, depthTest: false, depthWrite: false }));
  turner.renderOrder = 3;
  const group = new THREE.Group();
  group.add(pole, base, turner, knob, slider);
  group.userData = { knob, slider, pole, knobs, turner };
  return group;
}

/**
 * The floor while Move is on: a grid of 50 cm squares round her, fading out by 3 m, so where the floor is (and how far
 * over it she's lifted) shows over a background picture. White lines edged in dark, to read on light and dark ones.
 */
function floorGrid(): THREE.Mesh {
  const size = 6, px = 1024, cell = 0.5;
  const c = document.createElement("canvas");
  c.width = c.height = px;
  const g = c.getContext("2d")!;
  const lines = (style: string, width: number) => {
    g.strokeStyle = style;
    g.lineWidth = width;
    g.beginPath();
    for (let i = 0; i <= size / cell; i++) {
      const v = Math.round((i * cell / size) * (px - 1)) + 0.5;
      g.moveTo(v, 0);
      g.lineTo(v, px);
      g.moveTo(0, v);
      g.lineTo(px, v);
    }
    g.stroke();
  };
  lines("rgba(0,0,0,0.3)", 6);
  lines("rgba(255,255,255,0.85)", 2.5);
  // fade out from the middle
  g.globalCompositeOperation = "destination-in";
  const fade = g.createRadialGradient(px / 2, px / 2, 0, px / 2, px / 2, px / 2);
  fade.addColorStop(0, "rgba(0,0,0,0.9)");
  fade.addColorStop(0.55, "rgba(0,0,0,0.6)");
  fade.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = fade;
  g.fillRect(0, 0, px, px);
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  const grid = new THREE.Mesh(
    new THREE.PlaneGeometry(size, size),
    new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false }),
  );
  grid.rotation.x = -Math.PI / 2;
  grid.renderOrder = 1;
  return grid;
}

/**
 * The plane a drag along the floor runs on: the floor itself while the camera looks down at her from at least
 * DRAG_MIN_ANGLE, else tilted up towards the camera by what's missing, so a low camera's rays still meet it near her
 * (floorAt carries the point back down onto the floor).
 */
function dragPlane(eye: THREE.Vector3, at: Place): THREE.Plane {
  const to = new THREE.Vector3(at.x - eye.x, at.y - eye.y, at.z - eye.z);
  const down = Math.asin(Math.max(-1, Math.min(1, -to.y / (to.length() || 1))));
  const tilt = Math.max(0, THREE.MathUtils.degToRad(DRAG_MIN_ANGLE) - Math.max(0, down));
  const flat = Math.hypot(to.x, to.z) || 1;
  const fx = to.x / flat, fz = to.z / flat;
  const normal = new THREE.Vector3(-fx * Math.sin(tilt), Math.cos(tilt), -fz * Math.sin(tilt));
  return new THREE.Plane().setFromNormalAndCoplanarPoint(normal, new THREE.Vector3(at.x, at.y, at.z));
}
