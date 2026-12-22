import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import {
  createEyeHighlightMaterial,
  createUberToonMaterial,
  restHipsHeight,
  retargetMotionClips,
  ToonMaterialParams,
} from "../engine/UberToonMaterial";
import { isGameCostume, prepareGameCostume, setToonLighting, setToonTime, toonGlobals } from "../engine/gameToonMaterial";
import { catchUpDeferredMip0, hasDeferredMip0, loGlbUrls, noLoGlb, upgradeDeferredMip0 } from "../engine/deferredMip0";
import { slowConnection, slowLink } from "../engine/slowLink";
import { astcSupported, costumeKtx2Loader } from "../engine/astcSupport";
import { FrameStats, deviceInfo, materialTextures, objectMaterials, texturesBytes, type DeviceInfo, type FrameSummary } from "../engine/perfInfo";
import { createFaceBonesCopier } from "../engine/faceBonesCopier";
import { graftBodyScale, graftHead, isFaceRoot, isHairMesh, scaleGraftedBody, type GraftAvatar, type HeadGraft } from "../engine/headGraft";
import { createSubBoneController } from "../engine/subBoneController";
import {
  bodyScaleAt,
  createCostumeCloth,
  fetchCostumeClothJson,
  tagGltfOrigNames,
  type CostumeCloth,
  type CostumeClothJson,
} from "../engine/cloth";
import { assetUrl } from "../remoteAssets";
import { EmotionData, StoryEmotion } from "../engine/storyEmotion";
import { FaceFlush } from "../engine/faceFlush";
import { StoryTears, type TearsJson } from "../engine/storyTears";
import { StoryLookAt } from "../engine/storyLookAt";
import { attachCastSwap, type CastSwap } from "../engine/castSwap/castSwap";
import { StoryDof } from "../engine/storyDof";
import { StoryPost } from "../engine/storyPost";
import { StoryCameraEffect } from "../engine/storyCameraEffect";
import { solveContactIk } from "../engine/castSwap/contactIk";
import { StoryStill, storyEase } from "../engine/storyStill";
import { StoryMovie } from "../engine/storyMovie";
import { getCastState, loadPjskCatalog, useCastState } from "../castSwapStore";
import { characterOf, outfitOf } from "../live/wardrobe";
import { borrowCanvas, type PreviewSource } from "../live/costumePreview";
import type { PreviewModel } from "../live/LiveStage";
import { isTouch } from "../live/touch";
import { setStoryPreviewSource } from "../storyPreview";
import { costumeGlb, costumeInstance, dressed, emotionDataUrl, headOf, outfitFace, wornAsset } from "../storyWardrobe";
import { LIGHTBAKE_SHADER, gamePropMaterial } from "../engine/gamePropMaterial";
import { propRoomBgMaterial } from "../engine/roomBgMaterial";
import type { StoryPropLighting } from "../live/stageLighting";
import { AudioMixer } from "../engine/AudioMixer";
import {
  MotionSeDispatcher, cueVaries, cueVolume, cueWaveUrls, loadMotionSe, motionSeUrlsFor, onCueTable, pickCuePlay,
} from "../engine/motionSe";
import * as SkeletonUtils from "three/examples/jsm/utils/SkeletonUtils.js";

import {
  DEFAULT_BREATHING_WEIGHT,
  MotionHost,
  playStoryMotion,
  playTypeToState,
  resetMotionSe,
  storyMotionClipList,
  StoryMotionStart,
  updateStoryMotion,
} from "../engine/storyMotion";
import {
  AssetManifest,
  CharacterItemState,
  CharacterState,
  DialogueTurn,
  IntraEvent,
  ManifestCharacterAsset,
  ManifestPropAsset,
  PrefetchMode,
  PropState,
  ScenarioData,
  StageResolution,
  StageSnapshot,
  TearsState,
} from "../types/scenario";

/** The game's StoryCamera prefab: vertical field of view 10 (only [カメラズーム] changes it). */
const STORY_CAMERA_FOV = 10;
/**
 * Scenarios built before backgrounds carried their size (and camera.fov was an unused 25) are
 * shown as they were then: a 19.2 x 10.8 m background quad and a 10.5 degree camera.
 */
const LEGACY_BG_SIZE: [number, number] = [19.2, 10.8];
const LEGACY_CAMERA_FOV = 10.5;
/** The orbit view turns about a member's chest this high above her feet, or this far ahead with no one in the shot (m) */
const ORBIT_PIVOT_HEIGHT_M = 1.2;
const ORBIT_PIVOT_FALLBACK_M = 5;
/** A press that moves further than this (CSS px) is a drag, not a tap */
const TAP_SLOP_PX = 8;

/**
 * A camera or background move's identity across lines: the copy a later line resumes it with (build_scenarios.py
 * resumed_moves) keeps the move's start time. (Within a part: a new part clears the stage's.)
 */
const moveId = (ev: { type: string; timestampSec?: number }) => `${ev.type}@${ev.timestampSec}`;

/**
 * A story command's Unity rotation (localEulerAngles in degrees, applied Z, then X, then Y) for a
 * model exported with x mirrored (scripts/export_costume.py) in the reader's z-flipped world:
 * S_z·R·S_x = Ry(180 - ry)·Rx(rx)·Rz(-rz), i.e. Euler (rx, 180 - ry, -rz) in YXZ order. For a pure
 * yaw this is the familiar 180 - ry; rotation.y stays the yaw (storyLookAt reads it).
 */
function setUnityEuler(obj: THREE.Object3D, r: number[]) {
  const d = THREE.MathUtils.degToRad;
  obj.rotation.set(d(r[0]), d(180 - r[1]), d(-r[2]), "YXZ");
}

export interface StageLoadProgress {
  done: number;
  total: number;
  assetName: string;
}

/** The line App has started (`turn`) and the stage's callback for it (StageCanvasProps.lineStartSignal) */
export interface LineStart {
  turn: DialogueTurn | null;
  onStart: (() => void) | null;
}

interface StageCanvasProps {
  turn: DialogueTurn;
  /** The part `turn` is from: a new one frees what the last one loaded and it doesn't use. */
  part?: ScenarioData | null;
  cameraMode: "adv" | "orbit";
  enable3D: boolean;
  resolution?: StageResolution;
  /** Freezes the stage timeline (clock, mid-line events, fades) along with the audio. */
  paused?: boolean;
  /** An overlay covers the stage: keep the timeline running in step with the audio, skip drawing. */
  obscured?: boolean;
  audioMixer: AudioMixer;
  onAdvance: () => void;
  /** Called with the turn once that line's stage assets (background, cast, their motions,
   * props) have loaded or failed: the reader holds the line until then. */
  onStageReady?: (turn: DialogueTurn) => void;
  /**
   * App's start of a line (its voice playing, or the reading timer without one), after onStageReady: App sets `turn`
   * and calls `onStart`. Until then the stage stands still and the line's timed events wait, so they start with it.
   */
  lineStartSignal?: React.MutableRefObject<LineStart>;
  /** Reports per-line asset loading progress for Cleista's top-center loading status pill. */
  onLoadProgress?: (progress: StageLoadProgress | null) => void;
  /** Set to a function that reads the stage's counters, for the diagnostics panel (StoryDiagnostics). */
  diagnosticsRef?: React.MutableRefObject<(() => StoryStageDiagnostics) | null>;
  /**
   * Play the part's opening (turn 0's preEvents: fades, establishing shots, walk-ons) before line 1, as the game does
   * when a part starts; otherwise line 1 opens at its message, as the game's SkipLine. Read when the turn is applied.
   */
  playOpening?: boolean;
  /** The opening started playing (true) or ended (false; `skipped` when cut short by skipOpening). */
  onOpeningChange?: (playing: boolean, skipped: boolean) => void;
  /** Set while the opening plays to a function that cuts it short to line 1 (a tap, like the game's). */
  openingSkipRef?: React.MutableRefObject<(() => void) | null>;
  /**
   * Set once the line has started, when it has a closing (its postEvents: a part's commands after its last novel text,
   * which run after that text's tap), to a function that plays it.
   */
  closingRef?: React.MutableRefObject<(() => void) | null>;
  /** The line's closing started playing (true), or the stage left it (false: another line, or the stage set up again). */
  onClosingChange?: (played: boolean) => void;
  /** True while a turn change came from auto mode (App), which plays the line before out rather than skipping it. */
  autoAdvanceRef?: React.MutableRefObject<boolean>;
  /** App's navigation type, read when the turn applies, before App resets it; adjacent slider/list jumps seek too. */
  navigationKindRef?: React.MutableRefObject<"advance" | "seek">;
  /** 暗転 / ブラックアウト / 円 fades: App's full-stage colour layer (over the picture, letterbox bars included) */
  fadeRef: React.RefObject<HTMLDivElement | null>;
  /** A movie ([動画表示]) went up over the stage (true) or came down (false): it covers the message window. */
  onMovieChange?: (shown: boolean) => void;
  /**
   * The novel page's text, drawn on the novel view (the game's NovelView: under the fades, over the frozen picture).
   * `cleared`: a [ノベルテキスト削除] has run in this line's lead-in, so the previous page is gone.
   */
  renderNovelPage?: (view: { cleared: boolean }) => React.ReactNode;
}

/** Stage commands a novel lead-in leaves to the line's snapshot: they change only what the frozen picture shows. */
const STAGE_EVENT = /^(char_|camera_|bg_|prop_|light_|post_effect)/;
/**
 * A lead-in's commands that start a character's motion, expression or gaze change (held until the last of them runs). Not
 * a gaze set by an angle: that one turns at once (OnIKPass, 5.1.0 RVA 0x497F184, aims straight at the point
 * SetLookAtAngle stored), so there's nothing for a capture to catch part way (10250102 line 143: Kozue's gaze given
 * again 1.5 s in held her idle motion, started 1.5 s before, still until then).
 */
const LEAD_IN_CHAR_START = new Set(["char_motion", "char_emotion", "char_lookat"]);
const ANGLE_GAZE = new Set(["向き指定", "角度指定"]);

/** What the story stage is holding and how fast it draws, for the diagnostics panel. */
export interface StoryStageDiagnostics {
  device: DeviceInfo;
  /** The last few seconds of drawn frames (perfInfo.FrameStats); null until there are enough. */
  frames: FrameSummary | null;
  /** Frames drawn since the stage started (the panel turns it into frames per second). */
  drawn: number;
  characters: number;
  /** Characters whose costume loaded with the game's ASTC textures (the rest decoded to RGBA). */
  astcCharacters: number;
  props: number;
  /** Estimated GPU memory of every texture in the scene (MB): costumes, props, background. */
  textureMB: number;
  /** three.js resources uploaded to the GPU, and the draw calls of the last frame. */
  geometries: number;
  textures: number;
  drawCalls: number;
  canvas: { width: number; height: number; pixelRatio: number };
  /** Model (GLB) downloads in flight. */
  downloads: number;
}

/** Model downloads in flight (loadGltfCached), for the diagnostics panel. */
let gltfInflight = 0;

interface LoadedCharacter extends MotionHost {
  name: string;
  costumeId: string;
  rootGroup: THREE.Group;
  modelScene: THREE.Object3D;
  /** the game's EmotionHandler (expression, blink, AB lip flap) */
  emotion: StoryEmotion;
  /** the game's FlushingController (cheek blush, [顔紅潮操作]) */
  flush: FaceFlush;
  /** the game's humanoid look-at controller (ModelHandler.OnIKPass + SightWeightSettings, [キャラ視線変更]) */
  lookAt: StoryLookAt;
  currentBlush: number | null;
  /** Start key (`motionCmd`) of the motion last requested, and of the one actually playing */
  requestedMotion: string | null;
  appliedMotion: string | null;
  /** Request sequence, including repeated commands: an older load cannot win an A → B → A jump. */
  motionRequestSeq: number;
  currentEmotion: string | null;
  /** Motion clips retargeted to this character, per motion id (reused so actions are too). */
  motionClips: Map<string, Promise<THREE.AnimationClip[]>>;
  /** The game's FaceBonesCopier: puts the separate face rig on the animated body each frame */
  copyFaceBones: (() => void) | null;
  characterId: number;
  /** PJSK cast swap: the stand-in model copying this character's pose and face, if one is cast */
  swap: CastSwap | null;
  /** model id the swap is being set to (a load can still be in flight) */
  swapWanted: string | null;
  /** syncCharacter calls so far, so one that waited on a stand-in can tell a newer one has run */
  syncSeq: number;
  /** The game's SubBoneController: the costume's twist/bend helper bones, from the posed arms and legs */
  subBones: (() => void) | null;
  /** The cloth this character last stepped: the shared costume scene's `__cloth`, picked up by the frame loop */
  cloth: CostumeCloth | null;
  /** Restart the cloth from the pose on screen at the next frame: hanging still, not swinging in from an old pose */
  clothReset: boolean;
  /** Hand props on the model's bones, by key */
  items: Map<string, { id: string; group: THREE.Group }>;
  /** The costume's tears ([涙生成], storyTears.ts), once loaded */
  tears: StoryTears | null;
  /** the tears asset this character's state asks for (a load can still be in flight) */
  tearsWanted: string | null;
  /** the newest tears state asked for (levels from the line or a command), applied when a load finishes */
  tearsLatest: TearsState | null;
}

interface LoadedProp {
  alias: string;
  id: string;
  group: THREE.Group;
}

/** Where a prop's model is: set props (PropState) and hand props (CharacterItemState) alike. */
type PropModel = Pick<PropState, "glbUrl" | "extraGlbUrls" | "textureDir" | "textureMap">;

/**
 * Unity's HumanBodyBones -> the bone's name after the rig's prefix (`KahDeA_` + `LHand`). The same
 * for every story body Avatar (dumped from Kaho's, Kozue's, Rurino's and Hime's SCSch0NN<Chr>DeA
 * Avatars); `ModelHandler.GetHumanBone` (RVA 0x4981C84) resolves the name through the Avatar.
 */
const HUMAN_BONE_SUFFIX: Record<string, string> = {
  Hips: "Hips", Spine: "Spine_01", Chest: "Spine_02", UpperChest: "Spine_03", Neck: "Neck", Head: "Head",
  LeftUpperLeg: "LUpLeg", LeftLowerLeg: "LLeg", LeftFoot: "LFoot", LeftToes: "LToeBase",
  RightUpperLeg: "RUpLeg", RightLowerLeg: "RLeg", RightFoot: "RFoot", RightToes: "RToeBase",
  LeftShoulder: "LShoulder", LeftUpperArm: "LArm", LeftLowerArm: "LForeArm", LeftHand: "LHand",
  RightShoulder: "RShoulder", RightUpperArm: "RArm", RightLowerArm: "RForeArm", RightHand: "RHand",
  LeftEye: "LEye", RightEye: "REye",
  ...Object.fromEntries(
    (["Left", "Right"] as const).flatMap((side) =>
      (
        [["Thumb", "Thumb"], ["Index", "Index"], ["Middle", "Middle"], ["Ring", "Ring"], ["Little", "Pinky"]] as const
      ).flatMap(([finger, rigFinger]) =>
        (["Proximal", "Intermediate", "Distal"] as const).map((phalanx, i) => [
          `${side}${finger}${phalanx}`,
          `${side[0]}Hand${rigFinger}_0${i + 1}`,
        ])
      )
    )
  ),
};

/** The body bone a hand prop hangs off: a HumanBodyBones name, or a ModelSocketData path from
 * the costume root (`Transform.Find`, so another costume's path finds nothing). */
function findItemParent(modelScene: THREE.Object3D, item: CharacterItemState): THREE.Object3D | null {
  if (item.socketPath) {
    let node: THREE.Object3D | undefined = modelScene.children.find((c) => c.name.startsWith("3d_costume_"));
    for (const name of item.socketPath.split("/")) {
      node = node?.children.find((c) => c.name === name);
    }
    return node ?? null;
  }
  const suffix = item.bone ? HUMAN_BONE_SUFFIX[item.bone] : undefined;
  if (!suffix) return null;
  // the body rig's `<Chr><Var>_Reference` (the face rig's bones have no variant prefix)
  let reference: THREE.Object3D | null = null;
  modelScene.traverse((n) => {
    if (!reference && n.name.endsWith("_Reference")) reference = n;
  });
  if (!reference) return null;
  const prefix = (reference as THREE.Object3D).name.slice(0, -"Reference".length);
  return (reference as THREE.Object3D).getObjectByName(`${prefix}${suffix}`) ?? null;
}


/** SetParent(bone, false) + localPosition / localEulerAngles / localScale, in glTF's mirrored
 * frame like the costume GLBs: position (-x, y, z), rotation (x, -y, -z, w). Quaternion.Euler
 * applies z, then x, then y: three's "YXZ" order. */
function setUnityLocalTransform(
  obj: THREE.Object3D,
  position: [number, number, number],
  euler: [number, number, number],
  scale: [number, number, number]
): void {
  const d = THREE.MathUtils.degToRad;
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(d(euler[0]), d(euler[1]), d(euler[2]), "YXZ"));
  obj.position.set(-position[0], position[1], position[2]);
  obj.quaternion.set(q.x, -q.y, -q.z, q.w);
  obj.scale.set(scale[0], scale[1], scale[2]);
}

const gltfCache = new Map<string, Promise<any>>();
const textureCache = new Map<string, THREE.Texture>();
const texturePromiseCache = new Map<string, Promise<THREE.Texture>>();
const emotionDataCache = new Map<string, Promise<EmotionData | null>>();
const toonParamsCache = new Map<string, Promise<Record<string, ToonMaterialParams>>>();
const audioWarmCache = new Map<string, Promise<void>>();
const warmedAssetKeys = new Set<string>();

/**
 * The story scene's (level9) RenderSettings ambient probe, m_AmbientProbe (Skybox ambient at intensity 1): a
 * SphericalHarmonicsL2, 9 coefficients per channel (scripts/export_story_reflection.py prints it).
 */
const STORY_AMBIENT_PROBE = [
  0.11336, 0.006004, -0.009842, 0.0000016, 0.0000006, -0.001514, 0.011977, -0.0000051, 0.016729,
  0.118218, 0.036989, -0.017446, 0.0000026, 0.0000012, -0.00327, 0.014232, -0.0000069, 0.018795,
  0.104856, 0.063683, -0.024111, 0.000004, 0.000002, -0.00674, 0.012021, -0.0000035, 0.01286,
];

/**
 * Scene lighting for the game's toon shader, from the story player's own scene (level9 in the
 * app's data.unity3d): `StoryScene.directionalLight` is a directional light with colour (1, 1, 1),
 * intensity 1 and rotation (0, 0, 0), i.e. shining along +z, the way the story camera looks.
 * `[ライト回転]` / `[ライト光源色変更]` change it per line (not used in episode 1, not built yet).
 * Ambient is the scene's skybox probe; the toon shader only uses it as a floor under the light
 * colour (max(sRGB(SH), 0.1)), so with this light it has no effect. Its constant term here is the
 * probe's L0 - L2(m=0) per channel (unity_SHA*.w; the sets' URP Lit materials use the whole probe).
 */
const STORY_LIGHTING = {
  lightEulerUnity: [0, 0, 0] as [number, number, number],
  color: [1, 1, 1] as [number, number, number],
  ambientSH: [0, 1, 2].map((c) => STORY_AMBIENT_PROBE[c * 9] - STORY_AMBIENT_PROBE[c * 9 + 6]) as [number, number, number],
};

/**
 * What the story scene (level9) gives the sets' URP Lit materials (RS_LightBake_Ref; propLightbakeMaterial): its
 * ambient probe and generated skybox reflection (m_GeneratedSkyboxReflection, no probes in the scene: 128² ETC2
 * faces, double-LDR so × 2, m_ReflectionIntensity 1; scripts/export_story_reflection.py), and the story light
 * (toonGlobals, which setToonLighting keeps current; its culling mask has every layer). Without the reflection's
 * faces the sets reflect black; a failed load is tried again with the next set. Mips are filtered from the faces,
 * as the venues' probes.
 */
let storyPropLighting: Promise<StoryPropLighting> | null = null;
function loadStoryPropLighting(): Promise<StoryPropLighting> {
  storyPropLighting ??= new THREE.CubeTextureLoader()
    .loadAsync([0, 1, 2, 3, 4, 5].map((i) => `/assets/story/scene/skybox_reflection_${i}.png`))
    .then((cube) => {
      cube.colorSpace = THREE.NoColorSpace; // gamma-space project: sampled as stored
      return cube as THREE.Texture;
    })
    .catch(() => {
      storyPropLighting = null;
      return null;
    })
    .then((cube) => ({
      reflection: { name: "skybox", intensity: 2 * 1, cube, flip: 1, users: new Set<THREE.ShaderMaterial>() },
      lightDir: toonGlobals._MainLightPosition,
      lightColor: toonGlobals._MainLightColor,
      ambientProbe: STORY_AMBIENT_PROBE,
    }));
  return storyPropLighting;
}

/** For a character without emotion data: the face keeps its rest shapes. */
const NO_EMOTION_DATA: EmotionData = {
  AvatarName: "", TransitionTime: 0, BlinkData: null, LipSyncData: [], LipABData: [], Emotions: [],
};
/**
 * The game gates its AB mouth flap on CRI's voice analysis returning any vowel energy; the reader
 * gates on its own loudness estimate (AudioMixer.getLipSync level, 0 = silent). UNKNOWN: the
 * threshold is ours, not the game's.
 */
const VOICE_AUDIBLE_LEVEL = 0.08;

const sharedGltfLoader = new GLTFLoader();

/** A timeline's events grouped by the moment they run at (the sum of the waits before them, seconds). */
function groupMoments(events: IntraEvent[]): { atSec: number; events: IntraEvent[] }[] {
  const moments: { atSec: number; events: IntraEvent[] }[] = [];
  let at = 0;
  for (const ev of events) {
    if (ev.type === "wait") {
      at += Number(ev.seconds || 0);
      continue;
    }
    const last = moments[moments.length - 1];
    if (last && last.atSec === at) last.events.push(ev);
    else moments.push({ atSec: at, events: [ev] });
  }
  return moments;
}

/** Whether each character a moment spawns, shows or hides is shown at its end (the game draws no frame in between). */
function momentVisibility(events: IntraEvent[], visible = new Map<string, boolean>()): Map<string, boolean> {
  for (const ev of events) {
    if (!ev.character) continue;
    if (ev.type === "char_spawn" && ev.characterState) visible.set(ev.character, ev.characterState.visible !== false);
    else if (ev.type === "char_visibility") visible.set(ev.character, Boolean(ev.visible));
    else if (ev.type === "char_hide") visible.set(ev.character, false);
  }
  return visible;
}

/**
 * A moment's events with each spawn shown as the moment leaves her: the game spawns a part's cast and hides most of
 * them in the same moment (105-ep6-part5's opening spawns nine at 8 s and hides eight), and a model that arrives
 * after that moment would otherwise show until the hide that waited for it.
 */
function settleSpawns(events: IntraEvent[]): IntraEvent[] {
  const end = momentVisibility(events);
  return events.map((ev) =>
    ev.type === "char_spawn" && ev.characterState && ev.characterState.visible !== end.get(ev.character)
      ? { ...ev, characterState: { ...ev.characterState, visible: Boolean(end.get(ev.character)) } }
      : ev
  );
}

/**
 * The characters a line shows (#196): visible in its state, or at the end of a moment of its opening (from the part's
 * empty start) or of its timeline. The stage gate waits only for these; the rest of the cast (8 of 105-ep6-part5's 9
 * on line 1, 36 MB of ASTC costumes) loads once the line is in.
 */
function charactersShown(snap: StageSnapshot, opening: IntraEvent[], timeline: IntraEvent[]): Set<string> {
  const shown = new Set(Object.values(snap.characters).filter((c) => c.visible).map((c) => c.name));
  const play = (events: IntraEvent[], visible: Map<string, boolean>) => {
    for (const moment of groupMoments(events)) {
      for (const [name, v] of momentVisibility(moment.events, visible)) if (v) shown.add(name);
    }
  };
  play(opening, new Map());
  play(timeline, new Map(Object.values(snap.characters).map((c) => [c.name, c.visible])));
  return shown;
}

/**
 * How long a line's preEvents run (the sum of their waits): turn 0's opening, or a later line's lead-in after a novel
 * text's tap; 0 when it has none.
 */
export function openingSeconds(turn: DialogueTurn): number {
  return turn.preEvents.reduce((t, ev) => t + (ev.type === "wait" ? Number(ev.seconds || 0) : 0), 0);
}

/** A motion command's start fields, from a snapshot (`motionImmediate`) or a char_motion event (`immediate`). */
interface MotionStartSource {
  motionPlayType?: number | null;
  motionImmediate?: boolean;
  immediate?: boolean;
  motionNormalizedTime?: number | null;
  motionBreathing?: number | null;
  motionElapsedSec?: number;
}

/** A motion a skip seeks a character to: its command, `motionElapsedSec` its time at the message. */
interface SkipSeek {
  motionId: string;
  motionUrl: string;
  startKey: string;
  start: MotionStartSource;
}

/** How far short of its end a line read in order must be left for Next to count as the game's skip (clock jitter). */
const SKIP_SEEK_MIN_SEC = 0.25;

/**
 * Where the game's tap during `prev` leaves each character's motion at `next`'s message: SkipLine runs prev's remaining
 * commands without playing a motion (CharaMotionCommand.DoExecute with skip), then sets every character to her last
 * motion command at or before the message, as far in as it would have got (StorySystem.SetSkipLine → SetMotionImmediately
 * → OnSkipAnimationCorrector.GetMotionState; docs/story-reader.md, "Story motions"). Only the motions prev's own commands
 * started, at its message or later: an older one has run since before prev, in its loop, and is left as it is, as are a
 * 即時再生 and a newly shown character's default pose at prev's message (held poses, already on screen; the snapshot
 * doesn't tell the two apart). A 即時再生 in prev's timeline, which the tap may have cut off, is sought like any command:
 * from the start of its state, its normalized time aside, as GetMotionState does.
 */
function skipSeeks(prev: DialogueTurn, next: DialogueTurn): Map<string, SkipSeek> {
  const at = Number(next.timestampSec);
  const seeks = new Map<string, SkipSeek>();
  for (const c of Object.values(prev.stateBefore.characters)) {
    if (c.motionStartTurn !== prev.index || c.motionImmediate || !c.motionUrl) continue;
    seeks.set(c.name, {
      motionId: c.motionId,
      motionUrl: c.motionUrl,
      startKey: c.motionCmd ?? c.motionId,
      start: {
        motionPlayType: c.motionPlayType,
        motionBreathing: c.motionBreathing,
        motionElapsedSec: at - Number(prev.timestampSec) + (c.motionElapsedSec ?? 0),
      },
    });
  }
  for (const ev of prev.intraEvents) {
    if (ev.type !== "char_motion" || !ev.character || !ev.motionUrl) continue;
    seeks.set(ev.character, {
      motionId: ev.motionId,
      motionUrl: ev.motionUrl,
      startKey: ev.motionCmd ?? ev.motionId,
      start: {
        motionPlayType: ev.motionPlayType,
        immediate: ev.immediate,
        motionNormalizedTime: ev.motionNormalizedTime,
        motionBreathing: ev.motionBreathing,
        motionElapsedSec: at - Number(ev.timestampSec),
      },
    });
  }
  return seeks;
}

/** A GLB's ASTC version: same directory, so the same ?v= */
const astcGlbUrl = (glbUrl: string) => glbUrl.replace(/\.glb(\?|$)/, "_astc.glb$1");
/** The plain GLB an ASTC version (or one of its lo GLBs) is of (itself for any other URL). */
const plainGlbUrl = (url: string) => url.replace(/_astc(_lo|_lo256)?\.glb(\?|$)/, ".glb$2");

/**
 * A costume or story prop GLB: its ASTC version (`<id>_astc.glb`, the game's own compressed textures; astcSupport.ts)
 * where WebGL takes ASTC, else, or if that fails (not exported, a texture that won't load), the plain one. Of the ASTC
 * version, a lo GLB first (`<id>_astc_lo.glb`, or `<id>_astc_lo256.glb` on a slow connection; its textures' top levels
 * after: deferredMip0.ts), where there is one. Props have ASTC versions where the reader draws all their shaders with
 * Unity's bottom-up rows (export_astc.py, why_not_astc).
 * `instance`: a copy of its own (storyWardrobe.costumeInstance), not the scene another character may be wearing.
 */
function loadAstcGltfCached(loader: GLTFLoader, glbUrl: string, instance = ""): Promise<any> {
  if (!astcSupported() || noAstcVersion.has(glbUrl)) return loadGltfCached(loader, glbUrl, instance);
  loader.setKTX2Loader(costumeKtx2Loader());
  const astcUrl = astcGlbUrl(glbUrl);
  const astc = () =>
    loadGltfCached(loader, astcUrl, instance).catch((e) => {
      noAstcVersion.add(glbUrl); // don't ask again (loadGltfCached forgets failures so they can retry)
      if (!String(e).includes("404")) console.warn(`[stage] ${astcUrl} failed, using the plain GLB`, e);
      return loadGltfCached(loader, glbUrl, instance);
    });
  // a lo GLB first (deferredMip0.ts; the 256 px one on a slow connection): its textures' top levels come once the line's
  // stage is in (onGateReady)
  const lo = (urls: string[]): Promise<any> => {
    const [loUrl, ...rest] = urls;
    if (!loUrl) return astc();
    return loadGltfCached(loader, loUrl, instance).then(
      (gltf) => {
        if (hasDeferredMip0(gltf)) {
          gltf.userData.__loUrl = loUrl;
          gltf.scene.userData.__upgradeMip0 ??= () =>
            upgradeDeferredMip0(gltf, loUrl, { alive: () => !gltf.userData.__disposed, signal: mip0Signal(gltf) });
        }
        return gltf;
      },
      (e) => {
        noLoGlb(loUrl);
        if (!String(e).includes("404")) console.warn(`[stage] ${loUrl} failed, trying the next GLB`, e);
        return lo(rest);
      }
    );
  };
  return lo(loGlbUrls(astcUrl));
}
/** Costume GLBs whose ASTC version is missing or failed. */
const noAstcVersion = new Set<string>();
/** Aborts a loaded GLB's top-mip downloads (its own, and a grafted head's) when it's freed (disposeGltf). */
function mip0Signal(gltf: any): AbortSignal {
  return ((gltf.userData.__mip0Abort as AbortController | undefined) ??= new AbortController()).signal;
}

let previewSeq = 0;
/** A costume GLB loaded as a copy of its own and not kept: the costume picker's preview frees it when it's done. */
async function loadCostumeGltfOnce(glbUrl: string): Promise<any> {
  const instance = `preview-${++previewSeq}`;
  try {
    const gltf = await loadAstcGltfCached(sharedGltfLoader, glbUrl, instance);
    gltf.scene.userData.__upgradeMip0WhenReady = true; // (one big figure: its top mip level once prepared)
    return gltf;
  } finally {
    for (const key of [...gltfCache.keys()]) if (key.endsWith(`#${instance}`)) gltfCache.delete(key);
  }
}

/** A costume's avatar JSON (`<id>_avatar.json`: its humanoid bones and sub-bones), for a head graft; null if missing. */
function loadAvatarCached(costume: string): Promise<GraftAvatar | null> {
  let p = avatarCache.get(costume);
  if (!p) {
    p = fetch(assetUrl(`/assets/3d/costume/${costume}/${costume}_avatar.json`))
      .then((r) => (r.ok ? (r.json() as Promise<GraftAvatar>) : null))
      .catch(() => {
        avatarCache.delete(costume); // asked for again by the next copy's graft
        return null;
      });
    avatarCache.set(costume, p);
  }
  return p;
}
const avatarCache = new Map<string, Promise<GraftAvatar | null>>();
/** Her copies of an outfit with a head grafted on (`url#instance`): their donor isn't loaded again. */
const graftedCopies = new Set<string>();
/** Worn rig keys whose head couldn't be grafted: she shows her outfit's own face, with its data (outfitFace). */
const headless = new Set<string>();

/** The textures a loaded glTF made (not the shared defaults its game materials also use). */
async function gltfTextures(gltf: any): Promise<Set<THREE.Texture>> {
  const count = gltf.parser.json.textures?.length ?? 0;
  const textures = await Promise.all(
    Array.from({ length: count }, (_, i) => (gltf.parser.cache.get(`texture:${i}`) as Promise<THREE.Texture> | undefined)?.catch(() => null))
  );
  return new Set(textures.filter((t): t is THREE.Texture => !!t));
}

/**
 * Put the head and hair of the costume a worn rig key names (`outfit+head`) on her prepared outfit, a copy of her own
 * (costumeInstance), once per copy: the choreo viewer's graft (headGraft.ts, LiveStage.graftHead), with the donor
 * loaded as a copy of its own (`donor`, when its load was started ahead) and prepared as the stage prepares a costume.
 * The face rig and hair move over; what's left of the donor is freed, and the textures that came with them are freed
 * with the outfit (disposeGltf). The rest pose is taken again, and the graft's cloth builder (HeadGraft.cloth, holding
 * what it needs of the donor until the cloth is built) waits on the scene as `__graftCloth`. True if grafted; a head
 * that fails to load or graft leaves her own.
 * `exported`: filled with the donor's exported materials before the game's replace them (the preview's cut-outs).
 */
function graftHeadOnce(
  gltf: any,
  key: string,
  texLoader: THREE.TextureLoader,
  exported?: Map<THREE.Mesh, THREE.Material | THREE.Material[]>,
  donor?: Promise<any>
): Promise<boolean> {
  const scene = gltf.scene as THREE.Object3D;
  if (scene.userData.__graft) {
    void donor?.then((g) => disposeGltf(g), () => {}); // (grafted already)
    return scene.userData.__graft;
  }
  scene.userData.__graft = (async (): Promise<boolean> => {
    const outfit = outfitOf(key);
    const head = headOf(key)!;
    const donorUrl = costumeGlb(head);
    let donorGltf: any = null;
    try {
      const [loaded, av, donorAv, toonParams] = await Promise.all([
        donor ?? loadCostumeGltfOnce(donorUrl), loadAvatarCached(outfit), loadAvatarCached(head), loadToonParamsCached(donorUrl),
      ]);
      donorGltf = loaded;
      delete donorGltf.scene.userData.__upgradeMip0WhenReady; // (its top mip level goes with the outfit's, below)
      if (!av || !donorAv) throw new Error("no avatar JSON");
      donorGltf.scene.traverse((o: THREE.Object3D) => {
        if ((o as THREE.Mesh).isMesh) exported?.set(o as THREE.Mesh, (o as THREE.Mesh).material);
      });
      const donorScene = await prepareCostumeScene(donorGltf, null, toonParams, texLoader);
      // the cloth files name nodes by their prefab paths, from the names before GLTFLoader's
      tagGltfOrigNames(gltf);
      tagGltfOrigNames(donorGltf);
      const shown = (o: THREE.Object3D) => {
        for (let p: THREE.Object3D | null = o; p && p !== donorScene; p = p.parent) if (!p.visible) return false;
        return true;
      };
      const hair: THREE.Mesh[] = [];
      donorScene.traverse((o) => {
        if ((o as THREE.SkinnedMesh).isSkinnedMesh && isHairMesh(o) && shown(o)) hair.push(o as THREE.Mesh);
      });
      const drop: THREE.Object3D[] = [];
      scene.traverse((o) => {
        if (isFaceRoot(o) || isHairMesh(o)) drop.push(o);
      });
      const graft = graftHead({ model: scene, av, donor: donorScene, donorAv, hair, drop });
      if (!graft) throw new Error("can't be grafted");
      // what came over (the hair, the face rig) is the outfit's now; the rest of the donor goes
      const own = await gltfTextures(donorGltf);
      const textures = new Set<THREE.Texture>();
      for (const root of [graft.faceRoot, ...hair]) {
        root.traverse((o) => {
          for (const m of objectMaterials(o)) for (const t of materialTextures(m)) if (own.has(t)) textures.add(t);
        });
      }
      scene.userData.__graftTextures = textures;
      // the head's top mip level (a lo GLB's: deferredMip0.ts) comes with the outfit's, for as long as the outfit lives
      const donorLo = donorGltf.userData.__loUrl as string | undefined;
      if (donorLo) {
        const donor = donorGltf;
        const outfitUpgrade = scene.userData.__upgradeMip0 as (() => Promise<void>) | undefined;
        scene.userData.__upgradeMip0 = () =>
          Promise.all([
            outfitUpgrade?.(),
            upgradeDeferredMip0(donor, donorLo, { alive: () => !gltf.userData.__disposed, signal: mip0Signal(gltf) }),
          ]).then(() => {});
      }
      void disposeGltf(donorGltf, textures as Set<unknown>);
      // she stands at the head's height, as in the choreo viewer (her motions' hips retarget by the scaled body's), and
      // that's her rest pose
      scaleGraftedBody(scene, av, graft, graftBodyScale(av, donorAv));
      scene.userData.__restPose = snapshotPose(scene);
      scene.userData.__graftCloth = graft.cloth;
      return true;
    } catch (e) {
      console.warn(`[StageCanvas] head ${head} on ${outfit}: keeping her own`, e);
      if (donorGltf) void disposeGltf(donorGltf);
      return false;
    }
  })();
  return scene.userData.__graft;
}

/**
 * Free a loaded glTF's GPU resources (a copy no one else draws): geometry, materials, skeletons and textures (with a
 * grafted head's, graftHeadOnce). `inUse`: geometry, materials and textures something else still draws (a prop's
 * copies share its geometry), kept.
 */
async function disposeGltf(gltf: any, inUse: Set<unknown> = new Set()) {
  gltf.userData.__disposed = true; // (a top mip level still downloading for it is dropped: deferredMip0.ts)
  (gltf.userData.__mip0Abort as AbortController | undefined)?.abort(); // (and its download stopped)
  for (const t of (gltf.scene.userData.__graftTextures as Set<THREE.Texture> | undefined) ?? []) if (!inUse.has(t)) t.dispose();
  const skeletons = new Set<THREE.Skeleton>();
  gltf.scene.traverse((o: THREE.Object3D) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (!inUse.has(mesh.geometry)) mesh.geometry.dispose();
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) if (m && !inUse.has(m)) m.dispose();
    if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) skeletons.add((mesh as THREE.SkinnedMesh).skeleton);
  });
  for (const sk of skeletons) sk.dispose(); // its bone texture
  // the textures it loaded (asking for the others would load them, from a binary that may be gone: releaseGlbBinary)
  const count = gltf.parser.json.textures?.length ?? 0;
  const textures = await Promise.all(
    Array.from({ length: count }, (_, i) => (gltf.parser.cache.get(`texture:${i}`) as Promise<THREE.Texture> | undefined)?.catch(() => null))
  );
  for (const t of textures) if (t && !inUse.has(t)) t.dispose();
}

/**
 * Let go of a loaded GLB's binary chunk and the buffer views GLTFParser copied out of it, which it keeps for later
 * loads: the geometry keeps views of its own and the textures their decoded data, so once nothing more is asked of the
 * parser they're a second (and for textures a third) copy of the file. Call it when every texture the scene uses has
 * been loaded (a texture asked for afterwards fails to load). #211: costumes, props and motions held twice what
 * they draw, and Safari killed the tab.
 */
function releaseGlbBinary(gltf: any) {
  const parser = gltf.parser;
  if (typeof parser?.cache?.remove !== "function") return; // (GLTFParser's internals: a three upgrade may change them)
  const bin = parser.extensions?.KHR_binary_glTF;
  if (bin) bin.body = null;
  parser.json.buffers?.forEach((_: unknown, i: number) => parser.cache.remove(`buffer:${i}`));
  parser.json.bufferViews?.forEach((_: unknown, i: number) => parser.cache.remove(`bufferView:${i}`));
}

/**
 * Every asset URL a part names (its turns' states and events, its manifest: every string, rewritten to the bucket or
 * not), and the costumes its cast wears now.
 */
function partAssetUrls(part: ScenarioData): Set<string> {
  const urls = new Set<string>();
  const walk = (v: unknown) => {
    if (typeof v === "string") urls.add(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(part.turns);
  walk(part.assetManifest);
  const wardrobe = getCastState().wardrobe;
  for (const c of part.assetManifest?.characters ?? []) {
    const worn = wornAsset(c, wardrobe);
    urls.add(worn.glbUrl);
    if (worn.eyeHighlightUrl) urls.add(worn.eyeHighlightUrl);
  }
  return urls;
}

/**
 * Free the cached models and textures `keep` doesn't name (a costume's ASTC copy goes by its plain GLB's URL),
 * except what `inUse` holds (drawn by the stage) and tears and Project SEKAI stand-ins (few, and kept by their own
 * caches). The preloader's record of what it warmed goes too.
 * (Models go once their GPU warm-up is done: `settled`.)
 */
function evictUnusedAssets(
  keep: Set<string>,
  /** the costume copies the new part's members wear now (`url#<instance>`, costumeInstance): other copies go */
  cast: Set<string>,
  /** the scene's objects, geometry, materials and textures (what's still drawn isn't disposed) */
  inUse: Set<unknown>,
  /** when a scene's GPU warm-up is done (three's compileAsync throws if its materials are disposed meanwhile) */
  settled: (root: THREE.Object3D) => Promise<void>
) {
  const kept = (url: string) => keep.has(url) || keep.has(plainGlbUrl(url)) || /\/(3d\/tears|pjsk)\//.test(url);
  for (const [key, p] of gltfCache) {
    const at = key.indexOf("#");
    if (at < 0 ? kept(key) : kept(key.slice(0, at)) && cast.has(key.slice(at + 1))) continue;
    gltfCache.delete(key);
    if (at >= 0) graftedCopies.delete(`${plainGlbUrl(key.slice(0, at))}${key.slice(at)}`);
    p.then(
      (gltf) => {
        if (!inUse.has(gltf.scene)) void settled(gltf.scene).then(() => disposeGltf(gltf, inUse));
      },
      () => {}
    );
  }
  for (const [key, tex] of textureCache) {
    if (kept(key.slice(0, key.lastIndexOf("::"))) || inUse.has(tex)) continue;
    tex.dispose();
    textureCache.delete(key);
    texturePromiseCache.delete(key);
  }
  warmedAssetKeys.clear();
}

/** The preview's face: a smile (微笑み, which every member's EmotionData has), blinking as the game's EmotionHandler does. */
const PREVIEW_EMOTION = "NORMAL_HOHOEMI";
const sharedTexLoader = new THREE.TextureLoader();

/**
 * A costume's loaded glTF scene made ready to draw, once per scene (a second call waits for the first): the game's
 * materials (prepareGameCostume) on a costume from export_costume.py, else the older GLBs' toon look; the hips' rest
 * height, helper bones and rest pose recorded before any motion. The stage's characters and the costume picker's
 * preview (storyPreview.ts) both use it.
 */
async function prepareCostumeScene(
  gltf: any,
  eyeHighlightUrl: string | null,
  toonParams: Record<string, ToonMaterialParams>,
  texLoader: THREE.TextureLoader
): Promise<THREE.Object3D> {
  // Process materials on the GLTF scene once
  const modelScene = gltf.scene as THREE.Object3D;
  if (!modelScene.userData.__toonProcessed && isGameCostume(modelScene)) {
    modelScene.userData.__toonProcessed = true;
    restHipsHeight(modelScene);
    createSubBoneController(modelScene); // records the helper bones' rest pose, before any motion
    modelScene.userData.__restPose = snapshotPose(modelScene); // for a cloth built after motion started
    // Shared, so a second sync of the same costume (React StrictMode mounts twice) waits
    // for the textures too instead of using a half-prepared model.
    modelScene.userData.__toonReady = prepareGameCostume(modelScene, (index) =>
      gltf.parser.getDependency("texture", index)
    ).finally(() => releaseGlbBinary(gltf)); // (its textures are all in now)
  }
  await modelScene.userData.__toonReady;
  // the costume picker's preview: its textures are all loaded now (prepareGameCostume), so level 0 can go in
  if (modelScene.userData.__upgradeMip0WhenReady) void modelScene.userData.__upgradeMip0?.().catch(() => {});
  if (!modelScene.userData.__toonProcessed) {
    modelScene.userData.__toonProcessed = true;
    // Record the hips' rest height before any motion moves them (retargeting scales by it).
    restHipsHeight(modelScene);
    createSubBoneController(modelScene);
    const eyeHiTex = eyeHighlightUrl
      ? loadTextureCached(texLoader, eyeHighlightUrl, false)
      : null;

    // Every texture embedded in the GLB, by image name. A game material can reference a
    // texture that its own GLB material doesn't carry (e.g. Brow's 2nd shadow is Face_col1).
    const texByName = new Map<string, THREE.Texture>();
    modelScene.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      for (const m of Array.isArray(node.material) ? node.material : [node.material]) {
        for (const t of [m?.map, m?.aoMap] as Array<THREE.Texture | null | undefined>) {
          if (t?.name && !texByName.has(t.name)) texByName.set(t.name, t);
        }
      }
    });
    // Shadow-colour textures ride in the glTF occlusion slot, which GLTFLoader marks as
    // non-colour data. They are colour textures like the main map, so decode them as sRGB.
    const asColorTex = (t: THREE.Texture | null | undefined) => {
      if (t && t.colorSpace !== THREE.SRGBColorSpace) {
        t.colorSpace = THREE.SRGBColorSpace;
        t.needsUpdate = true;
      }
      return t ?? null;
    };

    modelScene.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      if (node.name.includes("_outline")) {
        node.visible = false;
        return;
      }
      if (node.name === "IndoorShoes") {
        node.visible = false;
        return;
      }
      const mat = Array.isArray(node.material) ? node.material[0] : node.material;
      const matName = mat?.name || "";
      const mainTex = mat?.map as THREE.Texture | null;
      const shadowTex = mat?.aoMap as THREE.Texture | null;

      if (matName.includes("EyeHi") || matName.includes("Highlight")) {
        const hiTex = mainTex || eyeHiTex;
        if (hiTex) {
          node.material = createEyeHighlightMaterial(hiTex);
          node.renderOrder = 2;
        }
        return;
      }
      if (node.name === "Eye" || node.name.startsWith("Eye_")) {
        if (mainTex) {
          node.material = new THREE.MeshBasicMaterial({ map: mainTex });
          node.renderOrder = 1;
        }
        return;
      }
      if (node.name.includes("EyeShadow")) {
        node.material = new THREE.MeshBasicMaterial({
          color: 0x000000,
          transparent: true,
          opacity: 0.15,
          depthWrite: false,
        });
        node.renderOrder = 5;
        return;
      }
      if (mainTex && shadowTex) {
        const params = toonParams[matName] ?? null;
        const byName = (n?: string | null) => (n ? texByName.get(n) : undefined);
        node.material = createUberToonMaterial({
          mainTex,
          shadowTex: asColorTex(byName(params?.shadow1Tex) ?? shadowTex),
          shadow2ndTex: asColorTex(byName(params?.shadow2Tex) ?? shadowTex),
          params,
        });
      } else if (mainTex) {
        node.material = new THREE.MeshBasicMaterial({ map: mainTex });
      }
    });
    releaseGlbBinary(gltf);
  }
  return modelScene;
}

/** Game material values for a costume GLB (`<name>_materials.json` beside it); empty if absent. */
function loadToonParamsCached(glbUrl: string): Promise<Record<string, ToonMaterialParams>> {
  const url = glbUrl.replace(/\.glb(\?|$)/, "_materials.json$1"); // keeps the GLB's ?v= (same directory)
  let p = toonParamsCache.get(url);
  if (!p) {
    p = fetch(url)
      .then((r) => (r.ok ? r.json() : { materials: {} }))
      .then((d) => d.materials || {})
      .catch(() => ({}));
    toonParamsCache.set(url, p);
  }
  return p;
}

/**
 * A costume's secondary physics (hair, ribbons, skirt: MagicaCloth 2 or UTJ SpringBone), read from its
 * `3d_costume_*` prefab by export_live_cloth.py for the live viewer (`live/cloth/<id>_cloth.json`; the story
 * costumes are the same prefabs). Null without one (a few NPC costumes); a failed fetch is forgotten, so
 * the costume's next load tries again.
 */
function loadClothJsonCached(costumeId: string): Promise<CostumeClothJson | null> {
  let p = clothJsonCache.get(costumeId);
  if (!p) {
    p = fetchCostumeClothJson(assetUrl(`/assets/live/cloth/${costumeId}_cloth.json`)).catch(() => {
      clothJsonCache.delete(costumeId);
      return null;
    });
    clothJsonCache.set(costumeId, p);
  }
  return p;
}
const clothJsonCache = new Map<string, Promise<CostumeClothJson | null>>();
/** How long a loaded costume waits for its cloth file before going on stage without it (the physics is optional). */
const CLOTH_WAIT_MS = 3000;

/** Every node's local transform under `root`, to put the scene back in this pose later. */
type PoseSnapshot = Array<[THREE.Object3D, THREE.Vector3, THREE.Quaternion, THREE.Vector3]>;
function snapshotPose(root: THREE.Object3D): PoseSnapshot {
  const out: PoseSnapshot = [];
  root.traverse((o) => out.push([o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]));
  return out;
}
function applyPose(pose: PoseSnapshot) {
  for (const [o, p, q, s] of pose) {
    o.position.copy(p);
    o.quaternion.copy(q);
    o.scale.copy(s);
  }
}
/**
 * Build a costume's cloth in its rest pose (`rest`, taken before any motion) and put the pose on screen back
 * exactly, so the mixer's last written values stay true. The cloth takes the pose it's built in as its
 * initial pose, and it's shared by every later use of the cached scene.
 */
function buildClothAtRest(model: THREE.Object3D, rest: PoseSnapshot, build: () => CostumeCloth | null): CostumeCloth | null {
  const now = snapshotPose(model);
  applyPose(rest);
  model.updateMatrixWorld(true);
  try {
    return build();
  } finally {
    applyPose(now);
    model.updateMatrixWorld(true);
  }
}

/**
 * While the line's music downloads, GLB loads wait for it (#213): sharing a slow link with the stage's GLBs (13 MB for
 * 103-ep3-part1's line 1), its BGM came in after line 1's gate gave up (15 s), so the scene played without music for
 * its first 18 s at 1.6 Mbps. The gate waits for both, so on a link they share the stage is in at about the same time
 * either way. At most GLB_HOLD_MAX_MS: past it the link is too slow for the gate to get both, and the cast comes first.
 * Only on a link slow enough for the stage's downloads to be what the gate waits for (slowLink): on a fast one the gate
 * waits for the GLBs' parsing, and holding them cost line 1 the music's time to its first byte and then theirs (0.7 s
 * at 150 ms a round trip).
 */
let glbHold: Promise<void> | null = null;
const GLB_HOLD_MAX_MS = 10_000;
/** Hold new GLB loads until `until` settles (or GLB_HOLD_MAX_MS, or the returned release). */
function holdGlbs(until: Promise<unknown>): () => void {
  let release!: () => void;
  const hold = new Promise<void>((resolve) => (release = resolve));
  const timer = window.setTimeout(release, GLB_HOLD_MAX_MS);
  void until.finally(release);
  glbHold = hold;
  void hold.then(() => {
    window.clearTimeout(timer);
    if (glbHold === hold) glbHold = null;
  });
  return release;
}

/** One load (and one scene) per URL, or per URL and `instance` for a separate copy. */
function loadGltfCached(loader: GLTFLoader, url: string, instance = ""): Promise<any> {
  const key = instance ? `${url}#${instance}` : url;
  let p = gltfCache.get(key);
  if (!p) {
    const load = () =>
      new Promise((resolve, reject) => {
        gltfInflight++; // (a held load isn't downloading yet)
        loader.load(url, resolve, undefined, reject);
      });
    p = (glbHold ? glbHold.then(load) : load()).then((gltf: any) => {
      // without textures (a motion) nothing is loaded from it later
      if (!gltf.parser.json.textures?.length) releaseGlbBinary(gltf);
      return gltf;
    });
    p.finally(() => gltfInflight--).catch(() => {});
    gltfCache.set(key, p);
    // Forget failed loads so a later request can retry (callers still see the rejection).
    p.catch(() => gltfCache.delete(key));
  }
  return p;
}

/** A story background (`story/backgrounds/<id>.webp`, drawn with flipY) and its ASTC version (`…/backgrounds/astc/<id>.ktx2`:
 * a folder of its own, so its files don't change the WebPs' folder version). */
const BACKGROUND = /\/story\/backgrounds\/[^/?]+\.webp(\?|$)/;
const ktx2Url = (url: string) => url.replace(/\/([^/?]+)\.webp(\?|$)/, "/astc/$1.ktx2$2");
/** Backgrounds whose .ktx2 failed (missing or not decoded): the WebP from then on. */
const noKtx2 = new Set<string>();

/**
 * A texture, loaded once per URL and flipY. Returns at once (the texture fills in as it loads), except that a story
 * background on a GPU with ASTC loads its `.ktx2` (export_backgrounds.py: the game's own blocks, 0.95 MB of GPU memory
 * against 11.4 MB for the WebP with mipmaps): what this returns then is an empty stand-in, and the background itself is
 * what texturePromiseCache resolves to and textureCache holds once it's in (applyBackgroundState, the one caller that
 * draws one, swaps it in). Its rows are Unity's bottom-up ones, which is what flipY does for the WebP. The WebP loads
 * instead where the .ktx2 fails, and on a slow connection, where its 698 KB (gzip) against the WebP's 265 KB would hold
 * up the line's gate.
 */
function loadTextureCached(
  loader: THREE.TextureLoader,
  url: string,
  flipY = false
): THREE.Texture {
  const key = `${url}::${flipY}`;
  let tex = textureCache.get(key);
  if (!tex) {
    let resolvePromise!: (t: THREE.Texture) => void;
    const p = new Promise<THREE.Texture>((resolve) => {
      resolvePromise = resolve;
    });
    const image = () => {
      const t = loader.load(
        url,
        (loaded) => resolvePromise(loaded),
        undefined,
        () => resolvePromise(t)
      );
      t.flipY = flipY;
      t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = THREE.ClampToEdgeWrapping;
      t.wrapT = THREE.ClampToEdgeWrapping;
      return t;
    };
    if (flipY && BACKGROUND.test(url) && astcSupported() && !noKtx2.has(url) && !slowConnection()) {
      const standIn = (tex = new THREE.Texture());
      // (written only while the stand-in is still the cached one: the part change's sweep may have dropped it meanwhile)
      const mine = () => textureCache.get(key) === standIn;
      costumeKtx2Loader()
        .loadAsync(ktx2Url(url))
        .then((astc) => {
          astc.colorSpace = THREE.SRGBColorSpace; // as the WebP's (the KTX2 stores no transfer function)
          astc.wrapS = astc.wrapT = THREE.ClampToEdgeWrapping;
          astc.minFilter = astc.magFilter = THREE.LinearFilter; // (one level, as the game's)
          if (!mine()) {
            astc.dispose();
            return resolvePromise(standIn); // (nothing waits on it to draw: the part it was for has gone)
          }
          textureCache.set(key, astc);
          resolvePromise(astc);
        })
        .catch((e) => {
          noKtx2.add(url);
          if (!String(e).includes("404")) console.warn(`[stage] ${ktx2Url(url)} failed, using the WebP`, e);
          if (mine()) textureCache.set(key, image());
          else resolvePromise(standIn);
        });
    } else {
      tex = image();
    }
    textureCache.set(key, tex);
    texturePromiseCache.set(key, p);
  }
  return tex;
}

function prewarmTextureAsync(url: string, flipY = false): Promise<THREE.Texture> {
  const key = `${url}::${flipY}`;
  loadTextureCached(sharedTexLoader, url, flipY);
  return texturePromiseCache.get(key) ?? Promise.resolve(textureCache.get(key)!);
}

/**
 * A character's tears prefab (`3d/tears/<id>/<id>.glb` + `.json`, scripts/export_tears.py), prepared once with the
 * game's toon materials. One StoryTears per prefab: each is one character's (3d_tears_<charId>). The cached GLB scene
 * is set up at most once (a failed JSON can be fetched again without preparing the scene twice).
 */
function loadTearsCached(id: string): Promise<StoryTears | null> {
  let p = tearsCache.get(id);
  if (!p) {
    const base = `/assets/3d/tears/${id}/${id}`;
    p = Promise.all([
      loadGltfCached(sharedGltfLoader, assetUrl(`${base}.glb`)),
      fetch(assetUrl(`${base}.json`)).then((r) => (r.ok ? (r.json() as Promise<TearsJson>) : Promise.reject(new Error(`${r.status} ${base}.json`)))),
    ])
      .then(async ([gltf, json]) => {
        const scene = gltf.scene as THREE.Object3D;
        scene.userData.__tears ??= (async () => {
          tagGltfOrigNames(gltf);
          await prepareGameCostume(scene, (index) => gltf.parser.getDependency("texture", index));
          releaseGlbBinary(gltf);
          return new StoryTears(json, scene);
        })();
        return (await scene.userData.__tears) as StoryTears;
      })
      .catch((e) => {
        console.warn("[StageCanvas] tears failed to load:", e);
        tearsCache.delete(id);
        return null;
      });
    tearsCache.set(id, p);
  }
  return p;
}
const tearsCache = new Map<string, Promise<StoryTears | null>>();

/** A character's Tecotec.EmotionData (`3d/emotions/emotion_<name>.json`); null if missing. */
function loadEmotionDataCached(url: string): Promise<EmotionData | null> {
  let p = emotionDataCache.get(url);
  if (!p) {
    p = fetch(url)
      .then((r) => (r.ok ? (r.json() as Promise<EmotionData>) : null))
      .catch(() => null);
    emotionDataCache.set(url, p);
  }
  return p;
}

function prewarmAudioAsync(url: string): Promise<void> {
  let p = audioWarmCache.get(url);
  if (!p) {
    p = fetch(url, { cache: "force-cache" })
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .then(() => {})
      .catch(() => {
        audioWarmCache.delete(url);
      });
    audioWarmCache.set(url, p);
  }
  return p;
}

export async function prewarmCharacterAsset(script: ManifestCharacterAsset): Promise<void> {
  const c = wornAsset(script, getCastState().wardrobe); // in the outfit the cast gave her
  await Promise.all([
    loadAstcGltfCached(sharedGltfLoader, c.glbUrl, costumeInstance(script, c)).catch(() => null),
    c.emotionDataUrl ? loadEmotionDataCached(c.emotionDataUrl) : Promise.resolve(),
    loadToonParamsCached(c.glbUrl),
    c.eyeHighlightUrl ? prewarmTextureAsync(c.eyeHighlightUrl, false) : Promise.resolve(),
  ]);
}

export async function prewarmPropAsset(p: ManifestPropAsset): Promise<void> {
  await Promise.all([
    ...p.glbUrls.map((u) => loadAstcGltfCached(sharedGltfLoader, u).catch(() => null)), // (as loadPropModel loads it)
    ...p.textureUrls.map((u) => prewarmTextureAsync(u, false)),
  ]);
}

export function prewarmEpisodeCast(
  characters?: ManifestCharacterAsset[],
  initialBackgroundUrl?: string | null
): void {
  if (initialBackgroundUrl) {
    void prewarmTextureAsync(initialBackgroundUrl, true);
  }
  for (const c of characters ?? []) {
    void prewarmCharacterAsset(c);
  }
}

export interface PreloadProgress {
  loaded: number;
  total: number;
  tier: "idle" | "backbone" | "lookahead" | "episode" | "done";
}

interface PreloadTask {
  key: string;
  tier: "backbone" | "lookahead" | "episode";
  yieldMs?: number;
  run: () => Promise<void>;
}

/**
 * Order manifest entries relative to `anchorTurnIndex` without scanning `turns[]`:
 * upcoming items (`firstTurnIndex >= anchorTurnIndex`) in ascending order first,
 * followed by earlier items (`firstTurnIndex < anchorTurnIndex`) for backward scrubbing.
 */
function orderFromTurn<T extends { firstTurnIndex: number }>(
  items: T[],
  anchorTurnIndex: number
): T[] {
  const ahead: T[] = [];
  const behind: T[] = [];
  for (const item of items) {
    if (item.firstTurnIndex >= anchorTurnIndex) {
      ahead.push(item);
    } else {
      behind.push(item);
    }
  }
  ahead.sort((a, b) => a.firstTurnIndex - b.firstTurnIndex);
  behind.sort((a, b) => b.firstTurnIndex - a.firstTurnIndex);
  return [...ahead, ...behind];
}

/**
 * Build & run a tiered priority preloader from compile-time `scenario.assetManifest`.
 * Returns a cancellation function that aborts queued tasks when the user jumps lines or switches episodes.
 */
export function startTieredEpisodePreloader(
  scenario: ScenarioData,
  anchorTurnIndex: number,
  mode: PrefetchMode,
  enable3D: boolean,
  onProgress?: (progress: PreloadProgress) => void,
  /** decodes an upcoming BGM ahead of its cue (AudioMixer.prefetchBgm) */
  prefetchBgm: (url: string) => Promise<void> = prewarmAudioAsync,
  /**
   * The anchor line's stage is still loading: only its own sound (voice, BGM, SEs) and the motions its commands start
   * come now, so the rest of the part doesn't share the connection with the downloads the line waits for (#196). Run
   * it again once the stage is in.
   */
  lineOnly = false,
  /** a voice or SE in the lookahead window, decoded where they play from decoded audio (AudioMixer.prefetchClip; null:
   * just download it) */
  prefetchClip: (url: string, buffered?: boolean) => Promise<void> | null = () => null
): () => void {
  const prewarmClip = (url: string) => prefetchClip(url) ?? prewarmAudioAsync(url);
  // a cue's waves that play from decoded buffers everywhere (motionSe.ts: on time), decoded ahead where there's a context
  const prewarmCueWave = (url: string) => prefetchClip(url, true) ?? prewarmAudioAsync(url);
  // a motion's sound events' waves (motionSe.ts), with the motion
  // (`seEnv`: the line's [SE環境設定], whose footsteps those are)
  const enqueueMotionSe = (motionUrl: string, tier: "lookahead" | "episode", seEnv: Record<string, string> = {}) =>
    enqueue(`mse:${motionUrl}:${JSON.stringify(seEnv)}`, tier, async () => {
      await loadMotionSe();
      await Promise.all(motionSeUrlsFor(motionUrl, (cue) => seEnv[cue] ?? cue).map((url) => prewarmCueWave(url)));
    });
  const manifest: AssetManifest | undefined = scenario.assetManifest;
  if (!manifest || mode === "off") {
    onProgress?.({ loaded: 0, total: 0, tier: "idle" });
    return () => {};
  }

  let cancelled = false;
  const tasks: PreloadTask[] = [];
  const seenKeys = new Set<string>();

  const enqueue = (
    key: string,
    tier: "backbone" | "lookahead" | "episode",
    run: () => Promise<void>,
    yieldMs = 0
  ) => {
    if (!key || seenKeys.has(key)) return;
    seenKeys.add(key);
    tasks.push({ key, tier, yieldMs, run });
  };

  // a character's task is for the costume the cast dresses her in now (a re-cast since the last run warms the new one)
  const charKey = (c: ManifestCharacterAsset) => `char:${wornAsset(c, getCastState().wardrobe).costumeId}:${c.name}`;

  // the cast standing hidden in the window (a part spawns its whole cast at the start): warmed after what's shown
  const hiddenCast: ManifestCharacterAsset[] = [];

  // --- Tier 1: Episode Cast & Scene Backbone ---
  // In "all" mode, warm every character, background, and prop in the episode.
  // In "next1" / "next5" mode, only warm characters, backgrounds, and props used in the lookahead window.
  const lookaheadTurns = mode === "next1" ? 1 : mode === "next5" ? 5 : 12;
  const maxLookaheadIdx = anchorTurnIndex + lookaheadTurns;
  const sliceEnd = Math.min(scenario.turns.length, maxLookaheadIdx + 1);

  if (mode === "all") {
    if (enable3D) {
      for (const c of orderFromTurn(manifest.characters, anchorTurnIndex)) {
        enqueue(charKey(c), "backbone", () => prewarmCharacterAsset(c));
      }
    }
    for (const bg of orderFromTurn(manifest.backgrounds, anchorTurnIndex)) {
      enqueue(`bg:${bg.url}`, "backbone", async () => {
        await prewarmTextureAsync(bg.url, true);
      });
    }
    if (enable3D) {
      for (const p of orderFromTurn(manifest.props, anchorTurnIndex)) {
        enqueue(`prop:${p.id}`, "backbone", () => prewarmPropAsset(p));
      }
    }
  } else {
    const charByCostume = new Map(manifest.characters.map((c) => [c.costumeId, c]));
    const propById = new Map(manifest.props.map((p) => [p.id, p]));
    for (let i = anchorTurnIndex; i < sliceEnd; i++) {
      const t = scenario.turns[i];
      if (!t) continue;
      if (t.stateBefore.background.url) {
        const bgUrl = t.stateBefore.background.url;
        enqueue(`bg:${bgUrl}`, "backbone", async () => {
          await prewarmTextureAsync(bgUrl, true);
        });
      }
      if (t.stateBefore.still?.url) {
        const stillUrl = t.stateBefore.still.url;
        enqueue(`still:${stillUrl}`, "backbone", async () => {
          await prewarmTextureAsync(stillUrl, true);
        });
      }
      // (a hidden cast waits for the window's lookahead: StageCanvas loads it after its gate)
      const shown = charactersShown(t.stateBefore, i === 0 ? t.preEvents : [], t.intraEvents);
      if (enable3D) {
        for (const c of Object.values(t.stateBefore.characters)) {
          const entry = charByCostume.get(c.costumeId);
          if (entry && !shown.has(c.name)) hiddenCast.push(entry);
          else if (entry) enqueue(charKey(entry), "backbone", () => prewarmCharacterAsset(entry));
        }
        const handProps = Object.values(t.stateBefore.characters).flatMap((c) => Object.values(c.items ?? {}));
        for (const p of [...Object.values(t.stateBefore.props), ...handProps]) {
          const entry = propById.get(p.id);
          if (entry) {
            enqueue(`prop:${entry.id}`, "backbone", () => prewarmPropAsset(entry));
          }
        }
      }
      for (const ev of [...t.preEvents, ...t.intraEvents]) {
        if (ev.still?.url) {
          const stillUrl = String(ev.still.url);
          enqueue(`still:${stillUrl}`, "backbone", async () => {
            await prewarmTextureAsync(stillUrl, true);
          });
        }
        if (ev.background?.url) {
          const bgUrl = String(ev.background.url);
          enqueue(`bg:${bgUrl}`, "backbone", async () => {
            await prewarmTextureAsync(bgUrl, true);
          });
        }
        if (enable3D && ev.characterState?.costumeId) {
          const entry = charByCostume.get(ev.characterState.costumeId);
          if (entry && !shown.has(ev.character)) hiddenCast.push(entry);
          else if (entry) enqueue(charKey(entry), "backbone", () => prewarmCharacterAsset(entry));
        }
        const heldProp = enable3D && ev.type === "char_item" && ev.id ? propById.get(ev.id) : undefined;
        if (heldProp) enqueue(`prop:${heldProp.id}`, "backbone", () => prewarmPropAsset(heldProp));
      }
    }
  }

  // --- Tier 2: Immediate Sliding Lookahead Window (N .. N + lookaheadTurns) ---
  for (const v of manifest.audio.voices) {
    if (v.firstTurnIndex >= anchorTurnIndex && v.firstTurnIndex <= maxLookaheadIdx) {
      enqueue(`voice:${v.url}`, "lookahead", () => prewarmClip(v.url));
    }
  }
  if (enable3D) {
    for (const m of manifest.motions) {
      if (m.firstTurnIndex >= anchorTurnIndex && m.firstTurnIndex <= maxLookaheadIdx) {
        enqueue(`mot:${m.url}`, "lookahead", async () => {
          await loadGltfCached(sharedGltfLoader, m.url).catch(() => null);
        });
        enqueueMotionSe(m.url, "lookahead");
      }
    }
  }
  for (const b of manifest.audio.bgm) {
    if (b.firstTurnIndex >= anchorTurnIndex && b.firstTurnIndex <= maxLookaheadIdx) {
      enqueue(`bgm:${b.url}`, "lookahead", () => prefetchBgm(b.url));
    }
  }
  for (const s of manifest.audio.se) {
    if (s.firstTurnIndex >= anchorTurnIndex && s.firstTurnIndex <= maxLookaheadIdx) {
      enqueue(`se:${s.url}`, "lookahead", () => prewarmClip(s.url));
    }
  }

  // Also ensure any reused motion/voice/BGM/SE referenced directly by turns[anchorTurnIndex .. maxLookaheadIdx]
  // (whose firstTurnIndex was earlier in the episode) is in Tier 2 lookahead:
  for (let i = anchorTurnIndex; i < sliceEnd; i++) {
    const t = scenario.turns[i];
    if (!t) continue;
    if (t.voiceUrl) {
      enqueue(`voice:${t.voiceUrl}`, "lookahead", () => prewarmClip(t.voiceUrl!));
    }
    if (t.stateBefore.audio.bgmUrl) {
      const bUrl = t.stateBefore.audio.bgmUrl;
      enqueue(`bgm:${bUrl}`, "lookahead", () => prefetchBgm(bUrl));
    }
    if (enable3D) {
      for (const c of Object.values(t.stateBefore.characters)) {
        if (c.motionUrl) {
          enqueue(`mot:${c.motionUrl}`, "lookahead", async () => {
            await loadGltfCached(sharedGltfLoader, c.motionUrl).catch(() => null);
          });
          enqueueMotionSe(c.motionUrl, "lookahead", t.stateBefore.audio.seEnv);
        }
      }
      for (const ev of [...t.preEvents, ...t.intraEvents]) {
        if (ev.motionUrl) {
          const mUrl = String(ev.motionUrl);
          enqueue(`mot:${mUrl}`, "lookahead", async () => {
            await loadGltfCached(sharedGltfLoader, mUrl).catch(() => null);
          });
          enqueueMotionSe(mUrl, "lookahead", t.stateBefore.audio.seEnv);
        }
      }
    }
    for (const ev of [...t.preEvents, ...t.intraEvents]) {
      if (ev.seUrl) {
        // (a cue of several waves plays any of them, not this file: motionSe.pickCuePlay)
        const sUrl = String(ev.seUrl);
        const cue = String(ev.seId);
        enqueue(`se:${sUrl}`, "lookahead", async () => {
          await loadMotionSe();
          const waves = cueWaveUrls(cue);
          await Promise.all(waves.length ? waves.map((url) => prewarmCueWave(url)) : [prewarmClip(sUrl)]);
        });
      }
    }
  }

  for (const entry of hiddenCast) enqueue(charKey(entry), "lookahead", () => prewarmCharacterAsset(entry));

  // --- Tier 3: Idle Full-Episode Drain (only when the user explicitly selects "all") ---
  if (mode === "all") {
    const yieldMs = 10;
    for (const b of orderFromTurn(manifest.audio.bgm, anchorTurnIndex)) {
      enqueue(`bgm:${b.url}`, "episode", () => prewarmAudioAsync(b.url), yieldMs);
    }
    for (const s of orderFromTurn(manifest.audio.se, anchorTurnIndex)) {
      enqueue(`se:${s.url}`, "episode", () => prewarmAudioAsync(s.url), yieldMs);
    }
    for (const v of orderFromTurn(manifest.audio.voices, anchorTurnIndex)) {
      enqueue(`voice:${v.url}`, "episode", () => prewarmAudioAsync(v.url), yieldMs);
    }
    if (enable3D) {
      for (const m of orderFromTurn(manifest.motions, anchorTurnIndex)) {
        enqueue(
          `mot:${m.url}`,
          "episode",
          async () => {
            await loadGltfCached(sharedGltfLoader, m.url).catch(() => null);
          },
          yieldMs
        );
      }
    }
  }

  if (lineOnly) {
    const t = scenario.turns[anchorTurnIndex];
    const events = t ? [...t.preEvents, ...t.intraEvents] : [];
    const keep = new Set([
      `voice:${t?.voiceUrl}`,
      `bgm:${t?.stateBefore.audio.bgmUrl}`,
      ...events.map((ev) => `bgm:${ev.audio?.bgmUrl}`),
      ...events.map((ev) => `se:${ev.seUrl}`),
      ...events.map((ev) => `mot:${ev.motionUrl}`),
      ...events.map((ev) => `mse:${ev.motionUrl}:${JSON.stringify(t?.stateBefore.audio.seEnv ?? {})}`),
    ]);
    tasks.splice(0, tasks.length, ...tasks.filter((task) => keep.has(task.key)));
  }

  const total = tasks.length;
  let loaded = 0;

  // Fast-forward tasks that have already completed in previous runs
  const pendingTasks: PreloadTask[] = [];
  for (const t of tasks) {
    if (warmedAssetKeys.has(t.key)) {
      loaded++;
    } else {
      pendingTasks.push(t);
    }
  }

  const report = (tier: PreloadProgress["tier"]) => {
    if (!cancelled) {
      onProgress?.({ loaded, total, tier: loaded >= total ? "done" : tier });
    }
  };

  if (pendingTasks.length === 0) {
    report("done");
    return () => {
      cancelled = true;
    };
  }

  report(pendingTasks[0].tier);

  let cursor = 0;
  const maxConcurrency = mode === "all" ? 6 : mode === "next5" ? 3 : 2;

  const worker = async () => {
    while (!cancelled) {
      const idx = cursor++;
      if (idx >= pendingTasks.length) break;
      const task = pendingTasks[idx];
      report(task.tier);
      try {
        await task.run();
        warmedAssetKeys.add(task.key);
      } catch {
        // ignore individual asset prewarm errors
      }
      loaded++;
      report(task.tier);
      if (!cancelled && task.yieldMs && task.yieldMs > 0) {
        await new Promise((r) => window.setTimeout(r, task.yieldMs));
      }
    }
  };

  // Delay background workers slightly (120ms) so Tier 0 active turn claims first connections
  const startTimer = window.setTimeout(() => {
    if (cancelled) return;
    const workers = Array.from(
      { length: Math.min(maxConcurrency, pendingTasks.length) },
      () => worker()
    );
    void Promise.all(workers).then(() => {
      report("done");
    });
  }, 120);

  return () => {
    cancelled = true;
    window.clearTimeout(startTimer);
  };
}

interface PausableTimer {
  remainingMs: number;
  armedAt: number | null;
  id: number | null;
  fn: () => void;
  done: boolean;
}

/** The textures a model's shown meshes use. */
function texturesOf(root: THREE.Object3D): Set<THREE.Texture> {
  const out = new Set<THREE.Texture>();
  root.traverseVisible((node) => {
    for (const m of objectMaterials(node)) for (const t of materialTextures(m)) out.add(t);
  });
  return out;
}

/** Lets other work run, without the clamping and hidden-tab throttling that timers get. */
function yieldTask(): Promise<void> {
  return new Promise((resolve) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => resolve();
    ch.port2.postMessage(null);
  });
}

/** prepareGpu gives up waiting after this (a lost WebGL context never finishes compiling). */
const GPU_WARM_TIMEOUT_MS = 5000;

function assetBasename(url: string | null | undefined, fallback: string): string {
  if (!url) return fallback;
  const clean = url.split("?")[0];
  const parts = clean.split("/");
  return parts[parts.length - 1] || fallback;
}

export const StageCanvas: React.FC<StageCanvasProps> = ({
  turn,
  part = null,
  cameraMode,
  enable3D,
  resolution = "auto",
  paused = false,
  obscured = false,
  audioMixer,
  onAdvance,
  onStageReady,
  lineStartSignal,
  onLoadProgress,
  diagnosticsRef,
  playOpening = false,
  onOpeningChange,
  openingSkipRef,
  closingRef,
  onClosingChange,
  autoAdvanceRef,
  navigationKindRef,
  fadeRef,
  onMovieChange,
  renderNovelPage,
}) => {
  const onStageReadyRef = useRef(onStageReady);
  onStageReadyRef.current = onStageReady;
  const playOpeningRef = useRef(playOpening);
  playOpeningRef.current = playOpening;
  const onOpeningChangeRef = useRef(onOpeningChange);
  onOpeningChangeRef.current = onOpeningChange;
  const onClosingChangeRef = useRef(onClosingChange);
  onClosingChangeRef.current = onClosingChange;
  const onMovieChangeRef = useRef(onMovieChange);
  onMovieChangeRef.current = onMovieChange;
  const onLoadProgressRef = useRef(onLoadProgress);
  onLoadProgressRef.current = onLoadProgress;
  const mountRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const [ripples, setRipples] = useState<Array<{ id: number; x: number; y: number }>>([]);
  const [inView, setInView] = useState(true);
  const stagePaused = Boolean(paused);
  const stagePausedRef = useRef(stagePaused);
  stagePausedRef.current = stagePaused;
  // Scrolled out of view or covered: nothing to draw, but the timeline keeps pace with the voice.
  const skipRenderRef = useRef(false);
  // The renderer is lent to the costume picker's preview (storyPreview.ts): the stage doesn't draw meanwhile
  const lentRef = useRef(false);
  // The line's toon light (applyLighting), put back when the preview gives the renderer back
  const storyLightRef = useRef<Parameters<typeof setToonLighting>[0]>(STORY_LIGHTING);
  skipRenderRef.current = obscured || !inView;
  // Virtual stage clock (seconds): advances only while the stage is unpaused, so camera pans,
  // character walks, blink/lip timers, and skeletal animations freeze cleanly when the tab is
  // hidden and resume without a dt catch-up jump (matching Cleista's live2d.js & effect-clock.js).
  const stageNowSecRef = useRef(0);
  // The stage stands still from a line's snapshot until its voice plays (lineStartSignal; setLineHeld): the game runs the commands
  // before a message and the message itself in one StoryCore.Execute (5.1.0 RVA 0x4150918), so the line's motions,
  // blends and pans start with its voice, not while its loads settle or its voice file opens (#117)
  const lineHoldRef = useRef(false);
  const wakeLoopRef = useRef<(() => void) | null>(null);
  // draws the stage once now; false when it couldn't (covered, scrolled away: a novel capture is then drawn when it shows)
  const renderOnceRef = useRef<(() => boolean) | null>(null);
  // a lead-in's earlier capture whose drawing was put off: puts its characters back once it's drawn (poseForCapture)
  const capturePoseUndoRef = useRef<(() => void) | null>(null);
  const intraTimersRef = useRef<PausableTimer[]>([]);
  // Why the line's timers are on hold: the stage is paused ("stage"), a movie is buffering ("movie")
  const timerHoldsRef = useRef(new Set<string>());
  const firstGateDoneRef = useRef(false);
  // whether a model that arrives now fetches its textures' top mip level (deferredMip0.ts): once a line's stage is in
  const topMipsOpenRef = useRef(false);
  // Novel mode: NovelView.ShowAsync renders the story camera once and disables it (5.1.0 RVA 0x43F02C4) and only
  // [ノベル背景更新] renders it again (UpdateBackground, 0x43F06F4), so the picture stays still (no blinks, no lip flap)
  // under the novel view. The scripted camera only: a free orbit view keeps drawing.
  const novelFrozenRef = useRef(false);
  // A novel lead-in's characters whose motion, expression or gaze its commands change, and the stage time until which
  // they stand still (Infinity until the lead-in starts): their snapshot is loaded behind the frozen picture before the
  // lead-in plays, so held, they start where the game's commands start them, and a capture right after the commands
  // shows what the game's does (105-ep5-part7 line 134: Ceras still in her old pose, the new motion's blend just begun).
  const charHoldUntilRef = useRef(new Map<string, number>());
  // a capture asked for while nothing could be drawn (covered, scrolled away): drawn as soon as the stage shows again
  const novelCapturePendingRef = useRef(false);
  // the stage behind the frozen picture is already a later line's (a lead-in before its capture): redraws wait for it
  const novelStaleRef = useRef(false);
  // draws the frozen picture again (a resize clears the canvas) unless the stage behind it has moved on
  const redrawRef = useRef<(() => void) | null>(null);
  const [novelView, setNovelView] = useState({ shown: false, fadeSec: 0, cleared: false });

  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const bgMeshRef = useRef<THREE.Mesh | null>(null);
  const bgMatRef = useRef<THREE.MeshBasicMaterial | null>(null);
  const currentBgUrlRef = useRef<string | null>(null);
  const dirLightRef = useRef<THREE.DirectionalLight | null>(null);

  // Models whose shader programs and textures are on the GPU, per renderer (prepareGpu)
  const gpuPreparedRef = useRef(new WeakMap<THREE.Object3D, Promise<void>>());
  /** each root's warm-up itself, which can outlast prepareGpu's wait (a part change frees the root after it) */
  const gpuWarmingRef = useRef(new WeakMap<THREE.Object3D, Promise<void>>());
  // syncCharacter calls per character, so a load that a newer sync overtook doesn't put its costume on stage
  const charSyncGenRef = useRef(new Map<string, number>());
  // Invalidate pending character/motion loads as soon as this line leaves, even before the next sync starts.
  const navigationGenRef = useRef(0);

  const charactersRef = useRef<Map<string, LoadedCharacter>>(new Map());
  // Each character's last synced state as the script has it (before the cast's outfit), to re-dress her on a re-cast
  const lastCharStateRef = useRef(new Map<string, { state: CharacterState; turnIndex: number }>());
  // Characters whose costume is loading (out of charactersRef until it's on stage), so a re-cast meanwhile reaches them
  const loadingCharsRef = useRef(new Set<string>());
  // Index of the turn shown before this one, to tell reading in order from a jump.
  const prevTurnIndexRef = useRef<number | null>(null);
  // The line playing and the stage clock when it started (its timeline runs on that clock, held with the line), and
  // whether any of its timed events were still waiting when it went, so Next can tell a line cut short (the game's
  // skip) from one played out
  const lineClockRef = useRef<{ index: number; startedAt: number; eventsPending?: boolean } | null>(null);
  // キャラ移動 with a duration: characters walking to a new spot (Three.js coordinates)
  const charMovesRef = useRef(
    new Map<string, { from: THREE.Vector3; to: THREE.Vector3; start: number; dur: number }>()
  );
  const propsRef = useRef<Map<string, LoadedProp>>(new Map());
  // [SE環境設定]: the cue a motion's sound event plays instead (StorySoundManager.SeEnvironmentDictionary)
  const seEnvRef = useRef<Record<string, string>>({});
  // each character's MotionEventDispatcher: her motions' claps and footsteps (motionSe.ts), on the SE bus
  const makeMotionSe = () =>
    new MotionSeDispatcher({
      mapCue: (cue) => seEnvRef.current[cue] ?? cue,
      play: (cue) => {
        const p = pickCuePlay(cue);
        if (p) audioMixer.playOneShotSe(cue, p.url, 1, 0, { rate: p.rate, buffered: true });
      },
      stop: (cue, fadeSec) => audioMixer.stopOneShotSe(cue, fadeSec),
    });
  const gltfLoaderRef = useRef(new GLTFLoader());
  const texLoaderRef = useRef(new THREE.TextureLoader());

  // Smooth camera & background interpolation state
  const camFromPosRef = useRef(new THREE.Vector3(0, 0, 10));
  const camToPosRef = useRef(new THREE.Vector3(0, 0, 10));
  const camFromQuatRef = useRef(new THREE.Quaternion());
  const camToQuatRef = useRef(new THREE.Quaternion());
  // position and rotation are separate tweens, as the game's カメラ移動 and カメラ回転 (DOMove / DORotate)
  // (`move`: the moveId of the カメラ移動 / カメラ回転 the tween plays, "" for a cut or a snapshot)
  const camPosTweenRef = useRef({ start: 0, dur: 0, ease: 0, move: "" });
  const camRotTweenRef = useRef({ start: 0, dur: 0, ease: 0, move: "" });
  // Where the story camera is now. It runs under the orbit view too (#183): the user's view stays theirs across
  // lines, jumps and parts, and leaving orbit view goes back to the shot the script has reached.
  const storyCamPosRef = useRef(new THREE.Vector3(0, 0.1, 7.2));
  const storyCamQuatRef = useRef(new THREE.Quaternion());
  const storyCamFovRef = useRef(STORY_CAMERA_FOV);
  const storyDofRef = useRef<StoryDof | null>(null);
  const storyPostRef = useRef<StoryPost | null>(null);
  const cameraEffectRef = useRef<StoryCameraEffect | null>(null);
  const storyStillRef = useRef<StoryStill | null>(null);
  // [動画表示] movies: a <video> between the canvas and the fade overlay
  const movieElRef = useRef<HTMLVideoElement | null>(null);
  const storyMovieRef = useRef<StoryMovie | null>(null);
  // [カメラズーム] field-of-view tween (CameraZoomCommand.DoZoom -> Camera.DOFieldOfView)
  const camFovRef = useRef({ from: STORY_CAMERA_FOV, to: STORY_CAMERA_FOV, start: 0, dur: 0, linear: false });

  const bgFromPosRef = useRef(new THREE.Vector3(0, 0, -50));
  const bgToPosRef = useRef(new THREE.Vector3(0, 0, -50));
  const bgAnimStartRef = useRef(0);
  const bgAnimDurRef = useRef(0);
  const bgEaseRef = useRef(0);
  const bgMoveRef = useRef(""); // the moveId of the 背景移動 the background's tween plays

  const activeSpeakerJpRef = useRef<string>("");
  const cameraModeRef = useRef<"adv" | "orbit">(cameraMode);
  // where the pointer went down on the stage, to tell a tap from an orbit view's drag
  const tapStartRef = useRef<{ x: number; y: number } | null>(null);
  cameraModeRef.current = cameraMode;
  activeSpeakerJpRef.current = turn.speakerJp;

  // Initialize Three.js WebGL scene
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b0e14);
    sceneRef.current = scene;
    currentBgUrlRef.current = null;
    for (const c of charactersRef.current.values()) c.swap?.detach();
    charactersRef.current.clear();
    propsRef.current.clear();

    // Field of view and clip planes from the game's StoryCamera prefab (resources.assets): fov 10,
    // near 0.3, far 1000 ([カメラズーム] tweens the fov, applyCameraFov). The
    // near plane matters: some shots put the camera inside a character's head (104-ep7-part1
    // line 34 sits in Kosuzu's), which the game clips away.
    const camera = new THREE.PerspectiveCamera(
      STORY_CAMERA_FOV,
      container.clientWidth / Math.max(1, container.clientHeight),
      0.3,
      1000
    );
    camera.position.set(0, 0.1, 7.2);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      // the toon materials use stencil like the game (brows and eyes show through the fringe)
      stencil: true,
      powerPreference: "high-performance",
    });
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    rendererRef.current = renderer;
    storyPostRef.current = new StoryPost(renderer);
    storyPostRef.current.compile();
    storyDofRef.current = new StoryDof(renderer, storyPostRef.current.supported);
    cameraEffectRef.current = new StoryCameraEffect(renderer, storyPostRef.current.supported);
    gpuPreparedRef.current = new WeakMap();
    // a restored context has none of the programs and textures: warm models up again
    const onContextRestored = () => {
      gpuPreparedRef.current = new WeakMap();
      storyPostRef.current?.forgetMask();
    };
    renderer.domElement.addEventListener("webglcontextrestored", onContextRestored);
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.target.set(0, 0.1, -2);
    controls.enabled = cameraModeRef.current === "orbit";
    controlsRef.current = controls;

    // Lighting for the game's toon shader (the costumes from scripts/export_costume.py)
    setToonLighting(STORY_LIGHTING);
    // Lighting for the older costume GLBs and the props
    const ambient = new THREE.AmbientLight(0xffffff, 1.15);
    scene.add(ambient);
    const dirLight = new THREE.DirectionalLight(0xfffaf0, 1.1);
    dirLight.position.set(2, 5, 4);
    scene.add(dirLight);
    dirLightRef.current = dirLight;

    // 2D-in-3D background: the game's SpriteRenderer (StoryModelSpace.SetBackgroundSprite), a unit
    // quad scaled to the sprite's size (pixels / pixels-per-unit) times the command's scale
    const bgGeo = new THREE.PlaneGeometry(1, 1);
    const bgMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      side: THREE.DoubleSide,
      transparent: true,
      alphaTest: 0.02,
      depthWrite: true,
      depthTest: true,
    });
    const bgMesh = new THREE.Mesh(bgGeo, bgMat);
    bgMesh.position.set(0, 0, -50);
    bgMesh.visible = false; // no background until one is shown (a bare quad drew a white screen: 105-ep5-part7 opened at line 7)
    bgMesh.renderOrder = 0;
    scene.add(bgMesh);
    bgMeshRef.current = bgMesh;
    bgMatRef.current = bgMat;
    // the still pictures ([一枚絵口パク開始]): UI over the 3D view
    storyStillRef.current = new StoryStill((url) => loadTextureCached(texLoaderRef.current, url, true));

    const clock = new THREE.Clock();
    let frameId = 0;
    let resetDeltaOnNextFrame = false;

    /** Steps the stage and draws it, unless covered or frozen by novel mode (`force`: draw anyway, a capture). */
    // the cast's model roots (the paraffin's character mask; read only while a preset has it)
    function* castRoots() {
      for (const c of charactersRef.current.values()) yield c.rootGroup;
    }

    const renderFrame = (dt: number, force = false): boolean => {
      if (lineHoldRef.current) dt = 0;
      stageNowSecRef.current += dt;
      // the preview has the renderer: nothing here is seen (the characters carry on from where they were when it's back)
      if (lentRef.current) return false;
      const frozen = novelFrozenRef.current && cameraModeRef.current === "adv";
      const now = stageNowSecRef.current;
      setToonTime(now);

      // [カメラズーム] field-of-view tween
      const fovTween = camFovRef.current;
      if (storyCamFovRef.current !== fovTween.to) {
        const k = fovTween.dur <= 0.001 ? 1 : Math.min(1, (now - fovTween.start) / fovTween.dur);
        const eased = fovTween.linear ? k : 1 - (1 - k) * (1 - k); // DOTween OutQuad
        storyCamFovRef.current = k >= 1 ? fovTween.to : fovTween.from + (fovTween.to - fovTween.from) * eased;
      }

      // The story camera's moves, always; the picture is drawn from it in ADV mode, from the user's camera in orbit view
      const progress = (tw: { start: number; dur: number; ease: number }) =>
        tw.dur <= 0.001 ? 1 : storyEase(Math.min(1, (now - tw.start) / tw.dur), tw.ease);
      storyCamPosRef.current.lerpVectors(camFromPosRef.current, camToPosRef.current, progress(camPosTweenRef.current));
      storyCamQuatRef.current.slerpQuaternions(camFromQuatRef.current, camToQuatRef.current, progress(camRotTweenRef.current));
      if (cameraModeRef.current === "adv") {
        camera.position.copy(storyCamPosRef.current);
        camera.quaternion.copy(storyCamQuatRef.current);
        if (camera.fov !== storyCamFovRef.current) {
          camera.fov = storyCamFovRef.current;
          camera.updateProjectionMatrix();
        }
      } else if (controlsRef.current) {
        controlsRef.current.update();
      }

      // Update background plane position interpolation
      if (bgMeshRef.current) {
        const bDur = bgAnimDurRef.current;
        if (bDur <= 0.001) {
          bgMeshRef.current.position.copy(bgToPosRef.current);
        } else {
          const t = Math.min(1, (now - bgAnimStartRef.current) / bDur);
          const eased = storyEase(t, bgEaseRef.current);
          bgMeshRef.current.position.lerpVectors(bgFromPosRef.current, bgToPosRef.current, eased);
        }
      }

      // Characters walking (キャラ移動 with a duration)
      for (const [name, move] of charMovesRef.current) {
        const c = charactersRef.current.get(name);
        if (!c) continue;
        const t = Math.min(1, (now - move.start) / move.dur);
        c.rootGroup.position.lerpVectors(move.from, move.to, t * t * (3 - 2 * t));
        if (t >= 1) charMovesRef.current.delete(name);
      }

      // Update character skeletal animations, humanoid look-at, facial morphs, and voice lip-sync
      const lip = audioMixer.getLipSync();
      const speaker = activeSpeakerJpRef.current;
      for (const char of charactersRef.current.values()) {
        const charDt = (charHoldUntilRef.current.get(char.name) ?? -Infinity) > now ? 0 : dt;
        char.lookAt.restore();
        updateStoryMotion(char, charDt);
        char.lookAt.apply(charDt);
        char.subBones?.();
        char.copyFaceBones?.();
        // hair, ribbons and skirt follow the final pose (the live viewer's order); nothing to simulate while
        // she's hidden, a stand-in is drawn in her place, or another character holds the shared costume scene
        const cloth: CostumeCloth | null = char.modelScene.userData.__cloth ?? null;
        if (cloth !== char.cloth) {
          char.cloth = cloth; // built after she loaded (its file came late)
          char.clothReset = true;
        }
        if (char.cloth) {
          // (nor while a novel picture is frozen: it restarts hanging still at the next capture)
          if (!char.rootGroup.visible || char.swap || char.modelScene.parent !== char.rootGroup || (frozen && !force))
            char.clothReset = true;
          else {
            if (char.clothReset) {
              char.cloth.reset();
              char.clothReset = false;
            }
            char.cloth.update(dt);
          }
        }
        // The game's lip-sync callback fires PlayABLip while the voice analysis hears anything
        if (char.name === speaker && lip.level > VOICE_AUDIBLE_LEVEL) char.emotion.voiceActive();
        char.emotion.update(charDt);
        char.flush.update(charDt);
        if (char.tears) {
          // left off a Project SEKAI stand-in: the prefab is fitted to the Hasu face (its joints sit on her cheeks)
          const shown = char.rootGroup.visible && !char.swap && char.modelScene.parent === char.rootGroup;
          const tearsScene = char.tears.root.parent ?? char.tears.root;
          tearsScene.visible = shown;
          char.tears.update(charDt, shown);
        }
        char.swap?.pose();
      }
      // stand-ins' hands back on what the cast's hands touch (theirs, each other's, the Hasu cast's), then the rest
      let anySwap = false;
      for (const char of charactersRef.current.values()) anySwap ||= Boolean(char.swap);
      if (anySwap) {
        const onStage = [...charactersRef.current.values()].filter((c) => c.rootGroup.visible && c.modelScene.parent === c.rootGroup);
        solveContactIk(onStage.map((c) => ({ source: c.modelScene, swap: c.swap })));
        for (const char of charactersRef.current.values()) char.swap?.finish(dt);
      }

      if (force && skipRenderRef.current) novelCapturePendingRef.current = true;
      const draw = !skipRenderRef.current && (force || !frozen || novelCapturePendingRef.current);
      if (draw) {
        novelCapturePendingRef.current = false;
        novelStaleRef.current = false;
        // the game's post-processing (soft focus, the presets' grading and colour filter: storyPost.ts) and the story's
        // depth of field, on the story camera only (a free orbit view isn't the shot it was set for)
        const dof = cameraModeRef.current === "adv" ? storyDofRef.current : null;
        // sepia / monochrome on the story camera's picture (the story view's material: after its post-processing),
        // under the stills
        const effect = cameraEffectRef.current?.begin(now) ? cameraEffectRef.current : null;
        camera.updateMatrixWorld();
        for (const char of charactersRef.current.values()) char.tears?.draw(camera);
        // (a frozen novel picture is this one frame: its paraffin mask can't wait for an async compile)
        if (!storyPostRef.current?.render(renderer, scene, camera, now, dof, castRoots(), frozen)) renderer.render(scene, camera);
        effect?.finish();
        storyStillRef.current?.render(renderer, camera.aspect, now);
        capturePoseUndoRef.current?.();
        capturePoseUndoRef.current = null;
      }
      return draw;
    };

    // frame timings for the diagnostics panel: a frame's work is renderFrame on the main thread
    const frameStats = new FrameStats();
    let drawn = 0;
    const animate = () => {
      if (stagePausedRef.current) {
        frameId = 0;
        resetDeltaOnNextFrame = true;
        return;
      }
      frameId = requestAnimationFrame(animate);
      const rawDelta = clock.getDelta();
      const dt = resetDeltaOnNextFrame ? 0 : Math.min(rawDelta, 0.1);
      resetDeltaOnNextFrame = false;
      const t0 = performance.now();
      const drewFrame = renderFrame(dt);
      const t1 = performance.now();
      if (!drewFrame) {
        frameStats.gap(); // nothing drawn (covered, scrolled away, or a still novel picture)
      } else {
        drawn++;
        if (dt === 0) frameStats.gap(); // the first frame after a pause starts a new interval
        else frameStats.record(t1, t1 - t0);
      }
    };

    let device: DeviceInfo | null = null;
    if (diagnosticsRef) {
      diagnosticsRef.current = () => {
        device ??= deviceInfo(renderer);
        // one pass over every material: each character's (whether it has ASTC textures), then the rest
        const textures = new Set<THREE.Texture>();
        const seen = new Set<THREE.Object3D>();
        let astcCharacters = 0;
        for (const c of charactersRef.current.values()) {
          let astc = false;
          c.modelScene.traverse((o) => {
            seen.add(o);
            for (const m of objectMaterials(o)) {
              for (const t of materialTextures(m)) {
                textures.add(t);
                if ((t as THREE.CompressedTexture).isCompressedTexture) astc = true;
              }
            }
          });
          if (astc) astcCharacters++;
        }
        scene.traverse((o) => {
          if (!seen.has(o)) for (const m of objectMaterials(o)) for (const t of materialTextures(m)) textures.add(t);
        });
        const canvas = renderer.domElement;
        return {
          device,
          frames: frameStats.summary(),
          drawn,
          characters: charactersRef.current.size,
          astcCharacters,
          props: propsRef.current.size,
          textureMB: texturesBytes(textures) / 1e6,
          geometries: renderer.info.memory.geometries,
          textures: renderer.info.memory.textures,
          drawCalls: renderer.info.render.calls,
          canvas: { width: canvas.width, height: canvas.height, pixelRatio: renderer.getPixelRatio() },
          downloads: gltfInflight,
        };
      };
    }

    wakeLoopRef.current = () => {
      if (!stagePausedRef.current && frameId === 0) {
        resetDeltaOnNextFrame = true;
        clock.getDelta();
        frameId = requestAnimationFrame(animate);
      }
    };
    renderOnceRef.current = () => renderFrame(0, true);
    redrawRef.current = () => {
      if (!(novelFrozenRef.current && novelStaleRef.current)) renderFrame(0, true);
    };

    animate();

    const handleResize = () => {
      if (!container || !cameraRef.current || lentRef.current) return; // (the preview has the canvas: sized on release)
      const w = container.clientWidth;
      const h = Math.max(1, container.clientHeight);
      cameraRef.current.aspect = w / h;
      cameraRef.current.updateProjectionMatrix();
      renderer.setSize(w, h);
      // resizing clears the canvas: a frozen novel picture is drawn again (the stage behind it is the line's snapshot)
      if (novelFrozenRef.current) redrawRef.current?.();
    };

    const resizeObs = new ResizeObserver(handleResize);
    resizeObs.observe(container);

    // the costume picker's 3D preview (costumePreview.ts) on this renderer, with costumes built as the stage builds them
    const previewSource: PreviewSource = {
      lowMemory: isTouch(),
      lendRenderer: (target) => {
        lentRef.current = true;
        controls.enabled = false;
        const ratio = renderer.getPixelRatio();
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2)); // full resolution for one small figure
        setToonLighting(STORY_LIGHTING);
        const putBack = borrowCanvas(renderer.domElement, target, container);
        let lent = true;
        return {
          renderer,
          release: () => {
            if (!lent) return;
            lent = false;
            lentRef.current = false;
            if (rendererRef.current !== renderer) return; // unmounted meanwhile
            controls.enabled = cameraModeRef.current === "orbit";
            setToonLighting(storyLightRef.current);
            renderer.setPixelRatio(ratio);
            putBack();
            renderer.setScissorTest(false);
            renderer.autoClear = true;
            handleResize();
            redrawRef.current?.();
          },
        };
      },
      previewModel: buildPreviewModel,
    };
    setStoryPreviewSource(previewSource);

    const io = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) {
          setInView(entry.isIntersecting && entry.intersectionRatio >= 0.05);
        }
      },
      { threshold: [0, 0.05, 0.25] }
    );
    io.observe(container);

    return () => {
      setStoryPreviewSource(null);
      if (frameId !== 0) cancelAnimationFrame(frameId);
      wakeLoopRef.current = null;
      renderOnceRef.current = null;
      redrawRef.current = null;
      if (diagnosticsRef) diagnosticsRef.current = null;
      io.disconnect();
      resizeObs.disconnect();
      renderer.domElement.removeEventListener("webglcontextrestored", onContextRestored);
      storyDofRef.current?.dispose();
      storyDofRef.current = null;
      storyPostRef.current?.dispose();
      storyPostRef.current = null;
      cameraEffectRef.current?.dispose();
      cameraEffectRef.current = null;
      storyStillRef.current?.dispose();
      storyStillRef.current = null;
      renderer.dispose();
      rendererRef.current = null;
    };
  }, [audioMixer]);

  /** Put the line's timers on hold for `reason`, or release that hold: they run only while nothing holds them. */
  const setTimerHold = (reason: string, on: boolean) => {
    const holds = timerHoldsRef.current;
    const wasHeld = holds.size > 0;
    if (on) holds.add(reason);
    else holds.delete(reason);
    if (holds.size > 0 === wasHeld) return;
    const now = performance.now();
    for (const task of intraTimersRef.current) {
      if (task.done) continue;
      if (holds.size > 0 && task.id !== null) {
        window.clearTimeout(task.id);
        task.id = null;
        if (task.armedAt !== null) {
          task.remainingMs = Math.max(0, task.remainingMs - (now - task.armedAt));
        }
        task.armedAt = null;
      } else if (holds.size === 0 && task.id === null) {
        task.armedAt = now;
        task.id = window.setTimeout(() => {
          task.done = true;
          task.id = null;
          task.fn();
        }, task.remainingMs);
      }
    }
  };

  /** Hold the stage clock and the line's timers until the line starts (lineHoldRef), or let them go */
  const setLineHeld = (on: boolean) => {
    lineHoldRef.current = on;
    setTimerHold("line", on);
  };

  // The movie player ([動画表示]): its buffering holds the line's timers, as the game's command holds the timeline
  useEffect(() => {
    const el = movieElRef.current;
    if (!el) return;
    const movie = new StoryMovie(el, {
      onShow: (shown) => onMovieChangeRef.current?.(shown),
      onHold: (held) => setTimerHold("movie", held),
      // the master level: CriManaMovieHelper plays it on the bus MOV_Design_Common_A, which no sound setting sets
      // (SoundSettingView.Initialize, RVA 0x40BE640, makes a slider per BusType, whose movie bus is _B)
      volume: () => (audioMixer.muted ? 0 : audioMixer.masterVolume),
    });
    storyMovieRef.current = movie;
    const unsubscribe = audioMixer.onVolumesChanged(() => movie.syncVolume());
    return () => {
      unsubscribe();
      movie.dispose();
      storyMovieRef.current = null;
      setTimerHold("movie", false);
    };
  }, [audioMixer]);

  // SE cues' own volumes (CRI's, motionSe.ts) on every SE track, [SE再生]'s beds and one-shots and the motions'; again
  // once the cue table is in, for the beds already playing
  useEffect(() => onCueTable(() => audioMixer.setCueVolume(cueVolume)), [audioMixer]);

  // Pause / resume virtual stage clock, active mid-line timers, and fade animations
  // when the tab is hidden (the audio pauses with them).
  useEffect(() => {
    setTimerHold("stage", stagePaused);
    storyMovieRef.current?.setPaused(stagePaused);
    if (stagePaused) {
      fadeRef.current?.getAnimations?.().forEach((anim) => anim.pause());
    } else {
      fadeRef.current?.getAnimations?.().forEach((anim) => anim.play());
      wakeLoopRef.current?.();
    }
  }, [stagePaused]);

  // Apply 3D resolution pixel ratio changes
  useEffect(() => {
    const renderer = rendererRef.current;
    const container = mountRef.current;
    if (!renderer || !container) return;
    const dpr = window.devicePixelRatio || 1;
    const ratioMap: Record<StageResolution, number> = {
      auto: Math.min(dpr, 2),
      low: 0.75,
      medium: 1.0,
      high: 1.5,
      ultra: Math.min(dpr * 1.5, 2.5),
    };
    renderer.setPixelRatio(ratioMap[resolution] ?? Math.min(dpr, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    if (novelFrozenRef.current) redrawRef.current?.();
  }, [resolution]);

  // Re-cast the characters on stage when the user changes the cast: a new outfit reloads her (where she stands and
  // turns now, which a move in the line can have changed since its state), a PJSK stand-in is attached or dropped
  const castState = useCastState();
  useEffect(() => {
    const names = new Set([...charactersRef.current.keys(), ...loadingCharsRef.current]);
    Promise.all(
      [...names].map(async (name) => {
        const c = charactersRef.current.get(name);
        const last = lastCharStateRef.current.get(name);
        if (!last) return c && syncCastSwap(c);
        // still loading: a newer sync supersedes that load (charSyncGenRef), in the costume worn now
        if (!c) return syncCharacter(last.state, last.turnIndex, false);
        if (dressed(last.state).state.costumeId === c.costumeId) return syncCastSwap(c);
        const { position, quaternion, visible } = c.rootGroup;
        const [pos, rot] = [position.clone(), quaternion.clone()];
        await syncCharacter(last.state, last.turnIndex, false);
        const now = charactersRef.current.get(name);
        if (now && now !== c) {
          now.rootGroup.position.copy(pos);
          now.rootGroup.quaternion.copy(rot);
          now.rootGroup.visible = visible;
        }
      })
    ).then(() => redrawRef.current?.());
  }, [castState]);

  /**
   * Start the orbit view at the story camera's shot, turning about what it looks at: a point on its line of sight as far
   * away as the member in the frame nearest its centre (her chest), or ORBIT_PIVOT_FALLBACK_M with no one in it. (Level:
   * OrbitControls keeps the camera's up, so a tilted shot's roll goes.)
   */
  const seatOrbit = () => {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls) return;
    // a drag's momentum still to come (damping) would carry the view off the shot
    controls.enableDamping = false;
    controls.update();
    controls.enableDamping = true;
    camera.position.copy(storyCamPosRef.current);
    camera.quaternion.copy(storyCamQuatRef.current);
    camera.fov = storyCamFovRef.current;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    const chest = new THREE.Vector3();
    let depth = ORBIT_PIVOT_FALLBACK_M;
    let nearest = Infinity;
    for (const c of charactersRef.current.values()) {
      if (!c.rootGroup.visible) continue;
      c.rootGroup.getWorldPosition(chest);
      chest.y += ORBIT_PIVOT_HEIGHT_M;
      const d = chest.clone().sub(camera.position).dot(forward);
      const ndc = chest.project(camera);
      if (d <= camera.near || Math.abs(ndc.x) > 1 || Math.abs(ndc.y) > 1) continue;
      const offCentre = ndc.x * ndc.x + ndc.y * ndc.y;
      if (offCentre < nearest) {
        nearest = offCentre;
        depth = d;
      }
    }
    controls.target.copy(camera.position).addScaledVector(forward, depth);
    controls.update();
  };

  // Toggle OrbitControls when cameraMode changes
  useEffect(() => {
    if (!controlsRef.current || !cameraRef.current) return;
    controlsRef.current.enabled = cameraMode === "orbit";
    if (cameraMode === "orbit") {
      seatOrbit();
    } else if (novelFrozenRef.current) {
      redrawRef.current?.(); // back on the scripted camera: the novel picture from it, not the orbit view's
    }
  }, [cameraMode]);

  // How a motion starts, from its command (snapshot or event): `startsNow` = the command runs on
  // screen now; otherwise the motion was already running (a jump) and resumes in its loop.
  const motionStartFor = (src: MotionStartSource, startsNow: boolean, restoring = false): StoryMotionStart => {
    const breathing = src.motionBreathing ?? DEFAULT_BREATHING_WEIGHT;
    if (!startsNow) return { state: "loop", blend: true, breathing, jump: restoring };
    const immediate = Boolean(src.motionImmediate ?? src.immediate);
    return {
      state: playTypeToState(src.motionPlayType ?? 2),
      blend: !immediate,
      normalizedTime: immediate ? src.motionNormalizedTime ?? undefined : undefined,
      breathing,
      elapsedSec: src.motionElapsedSec,
      jump: restoring,
    };
  };

  // Apply a motion to a loaded character. `startKey` names the script command that started it
  // (`motionCmd`), so the same motion started again is told apart from one still running. `poseNow`: put its first
  // frame on the bones at once, for a motion that starts blending in before the next frame (a skip's seek).
  // Resolves false when a newer motion was requested while this one loaded.
  const applyCharacterMotion = async (
    char: LoadedCharacter,
    motionId: string,
    motionUrl: string | null,
    startKey: string,
    start: StoryMotionStart,
    poseNow = false
  ): Promise<boolean> => {
    if (!motionUrl) return true;
    if (!start.jump && char.requestedMotion === startKey && char.appliedMotion === startKey) return true;
    const seq = ++char.motionRequestSeq;
    const navigation = navigationGenRef.current;
    const current = () => seq === char.motionRequestSeq && navigation === navigationGenRef.current &&
      charactersRef.current.get(char.name) === char;
    char.requestedMotion = startKey;
    try {
      let clipsPromise = char.motionClips.get(motionId);
      if (!clipsPromise) {
        clipsPromise = loadGltfCached(gltfLoaderRef.current, motionUrl).then((gltf) =>
          retargetMotionClips(gltf.scene, storyMotionClipList(gltf.animations || [], motionId), char.modelScene)
        );
        char.motionClips.set(motionId, clipsPromise);
      }
      const clips = await clipsPromise;
      if (!current()) return false; // a newer request or navigation superseded this load
      // its sound events' waves decoded before they're due (the first comes 0.07 s in at the earliest)
      for (const url of motionSeUrlsFor(motionUrl, (cue) => seEnvRef.current[cue] ?? cue)) void audioMixer.prefetchClip(url, true);
      // The bones still carry last frame's look-at; freeze the animated pose, not that.
      char.lookAt.restore();
      playStoryMotion(char, clips, motionId, start);
      if (poseNow || start.jump) {
        updateStoryMotion(char, 0);
        char.lookAt.savePose(); // (the next switch's restore() would put last frame's pose back)
      }
      // the first motion snaps her out of the rest pose (nothing to blend from): the cloth starts there
      if (char.appliedMotion === null || start.jump) char.clothReset = true;
      char.appliedMotion = startKey;
    } catch (e) {
      if (!current()) return false;
      // Fall back to what's actually playing, so a later request retries this motion.
      char.motionClips.delete(motionId);
      char.requestedMotion = char.appliedMotion;
      console.warn(`[StageCanvas] Motion load failed for ${motionId}:`, e);
    }
    return true;
  };

  // [キャラ表情変更]: `transitionSec` from the command (-1 = the data's TransitionTime); a
  // snapshot (jumping to a line) applies at once, like the game skipping a line
  const applyCharacterEmotion = (char: LoadedCharacter, emotionId: string, useTransition: boolean, transitionSec = -1) => {
    if (char.currentEmotion === emotionId) return;
    char.currentEmotion = emotionId;
    char.emotion.play(emotionId, useTransition, transitionSec);
  };

  // Unity camera position / euler angles -> three.js (x, y, -z; yaw and pitch mirrored, applied YXZ)
  const unityCamPos = (pos: [number, number, number], out: THREE.Vector3) => out.set(pos[0], pos[1], -pos[2]);
  const unityCamQuat = (rot: [number, number, number], out: THREE.Quaternion) =>
    out.setFromEuler(
      new THREE.Euler(THREE.MathUtils.degToRad(-rot[0]), THREE.MathUtils.degToRad(-rot[1]), THREE.MathUtils.degToRad(rot[2]), "YXZ")
    );

  /**
   * Tween the story camera to `pos` / `rot` (both: a cut or a snapshot; `only` one of them: カメラ移動 / カメラ回転, each
   * its own tween). A line resumes the moves still running at its message: `elapsedSec` into the tween, from where
   * the game's started (`from`), as CameraMoveCommand.ReStart seeks (build_scenarios.py resumed_moves).
   */
  const setCameraTarget = (
    pos: [number, number, number],
    rot: [number, number, number],
    durationSec: number,
    opts: { only?: "position" | "rotation"; elapsedSec?: number; easing?: number; from?: [number, number, number]; move?: string } = {}
  ) => {
    // (the story camera's pose: renderFrame draws from it in ADV view; in orbit view the user's camera stays theirs)
    const tween = { start: stageNowSecRef.current - (opts.elapsedSec ?? 0), dur: durationSec, ease: opts.easing ?? 0, move: opts.move ?? "" };
    if (opts.only !== "rotation") {
      if (opts.from && opts.only === "position") unityCamPos(opts.from, camFromPosRef.current);
      else camFromPosRef.current.copy(storyCamPosRef.current);
      unityCamPos(pos, camToPosRef.current);
      camPosTweenRef.current = tween;
      if (durationSec <= 0.001) storyCamPosRef.current.copy(camToPosRef.current);
    }
    if (opts.only !== "position") {
      if (opts.from && opts.only === "rotation") unityCamQuat(opts.from, camFromQuatRef.current);
      else camFromQuatRef.current.copy(storyCamQuatRef.current);
      unityCamQuat(rot, camToQuatRef.current);
      camRotTweenRef.current = { ...tween };
      if (durationSec <= 0.001) storyCamQuatRef.current.copy(camToQuatRef.current);
    }
  };

  // Set the story camera's field of view, at once or over `durationSec` ([カメラズーム]: OutQuad
  // unless the command asks for linear)
  const applyCameraFov = (fov: number, durationSec: number, ease?: string) => {
    const t = camFovRef.current;
    // a line's snapshot already holds the zoom's target: let a zoom still running finish
    if (durationSec <= 0.001 && t.to === fov && stageNowSecRef.current < t.start + t.dur) return;
    camFovRef.current = { from: storyCamFovRef.current, to: fov, start: stageNowSecRef.current, dur: durationSec, linear: ease === "linear" };
    // (renderFrame puts it on the camera in ADV view; the orbit view keeps the field of view it was entered with)
    if (durationSec <= 0.001) storyCamFovRef.current = fov;
  };

  // Show or clear the fade overlay (暗転 = black, ブラックアウト, 円 wipes drawn as plain fades).
  const applyFade = (fade: StageSnapshot["fade"] | undefined, durationSec: number) => {
    const el = fadeRef.current;
    if (!el || !fade) return;
    el.style.transition = durationSec > 0 ? `opacity ${durationSec}s linear` : "none";
    el.style.backgroundColor = fade.color || "#000000";
    el.style.opacity = fade.active ? "1" : "0";
  };

  // Apply [ライト回転] and [ライト光源色変更] (LightRotateCommand / LightColorCommand -> StoryScene.directionalLight)
  const applyLighting = (lighting: StageSnapshot["lighting"] | undefined) => {
    const rot = lighting?.rotation ?? STORY_LIGHTING.lightEulerUnity;
    const col = lighting?.color ?? STORY_LIGHTING.color;
    storyLightRef.current = { lightEulerUnity: rot, color: col, ambientSH: STORY_LIGHTING.ambientSH };
    if (!lentRef.current) setToonLighting(storyLightRef.current); // (the preview's, while it has the renderer)
    if (dirLightRef.current) {
      dirLightRef.current.color.setRGB(col[0], col[1], col[2]);
    }
  };

  const resolveCharEye = (charName: string): THREE.Object3D | null => {
    return charactersRef.current.get(charName)?.lookAt.getEyeBoneTransform() ?? null;
  };

  // Helper to update background quad state
  const applyBackgroundState = (
    bgUrl: string | null,
    pos: [number, number, number],
    scale: [number, number],
    rot: [number, number, number],
    durationSec = 0,
    size: [number, number] = LEGACY_BG_SIZE,
    elapsedSec = 0,
    easing = 0,
    from?: [number, number, number]
  ) => {
    if (!bgMeshRef.current || !bgMatRef.current) return;
    if (bgUrl !== currentBgUrlRef.current || (bgUrl && !bgMatRef.current.map)) {
      currentBgUrlRef.current = bgUrl;
      if (bgUrl) {
        const tex = loadTextureCached(texLoaderRef.current, bgUrl, true);
        bgMatRef.current.map = tex;
        // an ASTC background replaces its stand-in once it's in (loadTextureCached; the line's gate has usually waited for it)
        void texturePromiseCache.get(`${bgUrl}::true`)?.then((loaded) => {
          const mat = bgMatRef.current;
          if (loaded === tex || !mat || mat.map !== tex || currentBgUrlRef.current !== bgUrl) return;
          mat.map = loaded;
          mat.needsUpdate = true;
        });
        bgMatRef.current.color.setHex(0xffffff);
        bgMatRef.current.needsUpdate = true;
        bgMeshRef.current.visible = true;
      } else {
        bgMatRef.current.map = null;
        bgMeshRef.current.visible = false;
      }
    }
    const now = stageNowSecRef.current;
    if (from) bgFromPosRef.current.set(from[0], from[1], -from[2]);
    else bgFromPosRef.current.copy(bgMeshRef.current.position);
    bgToPosRef.current.set(pos[0], pos[1], -pos[2]);
    bgAnimStartRef.current = now - elapsedSec;
    bgAnimDurRef.current = durationSec;
    bgMoveRef.current = ""; // (the 背景移動 event names its move after this)
    bgEaseRef.current = easing;
    if (durationSec <= 0.001) {
      bgMeshRef.current.position.copy(bgToPosRef.current);
    }
    bgMeshRef.current.scale.set(size[0] * (scale[0] || 1), size[1] * (scale[1] || 1), 1);
    bgMeshRef.current.rotation.set(
      THREE.MathUtils.degToRad(rot[0]),
      THREE.MathUtils.degToRad(-rot[1]),
      THREE.MathUtils.degToRad(rot[2])
    );
  };

  /**
   * A costume for the picker's preview: its own copy, prepared as the stage prepares a character's (prepareCostumeScene),
   * with the head it grafts on (`outfit+head`, graftHeadOnce), smiling and blinking with her face's EmotionData. `free`
   * disposes the copy.
   */
  const buildPreviewModel = async (key: string): Promise<PreviewModel | null> => {
    const id = outfitOf(key);
    const head = headOf(key);
    const glbUrl = costumeGlb(id);
    // her face's (the head's, unless it can't be grafted), asked for meanwhile
    const emotionOf = (costume: string) => {
      const url = emotionDataUrl(characterOf(costume));
      return url ? loadEmotionDataCached(url) : Promise.resolve(null);
    };
    void emotionOf(head ?? id);
    const [gltf, toonParams] = await Promise.all([loadCostumeGltfOnce(glbUrl), loadToonParamsCached(glbUrl)]);
    // the exported materials, for the silhouette's cut-outs (texture alpha), before the game's replace them
    const exported = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
    gltf.scene.traverse((o: THREE.Object3D) => {
      if ((o as THREE.Mesh).isMesh) exported.set(o as THREE.Mesh, (o as THREE.Mesh).material);
    });
    const model = await prepareCostumeScene(gltf, null, toonParams, texLoaderRef.current);
    const grafted = head ? await graftHeadOnce(gltf, key, texLoaderRef.current, exported) : false;
    delete model.userData.__graftCloth; // (the preview has no cloth)
    const cutouts: PreviewModel["cutouts"] = [];
    model.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || !mesh.visible) return;
      const src = exported.get(mesh); // none for the outline twins: drawn solid
      cutouts.push({ mesh, src: src ? (Array.isArray(src) ? src : [src]) : [], array: Array.isArray(src) });
    });
    // programs compiled and textures uploaded now, not in the first preview frame that draws her (a freeze on phones)
    const [emotionData] = await Promise.all([emotionOf(grafted ? head! : id), prepareGpu(model)]);
    const emotion = new StoryEmotion(model, emotionData ?? NO_EMOTION_DATA);
    emotion.play(PREVIEW_EMOTION, false);
    return {
      model,
      face: null,
      faceCostume: grafted ? head! : id,
      copyFaceBones: createFaceBonesCopier(model),
      subBones: createSubBoneController(model),
      cutouts,
      animateFace: (dt) => emotion.update(dt),
      free: () => void disposeGltf(gltf),
    };
  };

  // PJSK cast swap: attach, swap or remove the stand-in model the user cast for this character
  const syncCastSwap = async (loaded: LoadedCharacter) => {
    const { cast } = getCastState();
    const want = cast[String(loaded.characterId)] ?? null;
    if (want === loaded.swapWanted) return;
    loaded.swapWanted = want;
    loaded.swap?.detach();
    loaded.swap = null;
    if (!want) return;
    const entry = (await loadPjskCatalog()).find((e) => e.id === want);
    if (!entry) {
      loaded.swapWanted = null; // the catalog failed or lacks it: try again on the next sync
      return;
    }
    try {
      const swap = await attachCastSwap({
        rootGroup: loaded.rootGroup,
        source: loaded.modelScene,
        entry,
        loadGltf: (url) => loadGltfCached(gltfLoaderRef.current, url),
        prepare: (root) => prepareGpu(root, true), // (a stand-in is in the paraffin's mask too)
      });
      // superseded while loading (cast changed again, or the character was reloaded)
      if (loaded.swapWanted !== want || charactersRef.current.get(loaded.name) !== loaded) swap?.detach();
      else loaded.swap = swap;
    } catch (err) {
      console.warn(`[StageCanvas] PJSK model ${want} failed for ${loaded.name}:`, err);
      if (loaded.swapWanted === want) loaded.swapWanted = null; // try again on the next sync
    }
  };

  // Compile a model's shader programs and upload its textures while it loads, inside the stage
  // gate. three does both on the first frame that draws it, synchronously: a costume loaded hidden
  // (103-ep1-part1 loads the cast on line 1) and revealed by a cut on line 4 froze the page there,
  // with the previous line still on screen and no loading pill. compileAsync waits on
  // KHR_parallel_shader_compile without blocking, and the textures upload one per task.
  const prepareGpu = (root: THREE.Object3D, cast = false): Promise<void> => {
    const renderer = rendererRef.current;
    const scene = sceneRef.current;
    const camera = cameraRef.current;
    if (!renderer || !scene || !camera) return Promise.resolve();
    const prepared = gpuPreparedRef.current;
    let p = prepared.get(root);
    if (!p) {
      const warm = (async () => {
        // and a member's paraffin mask (storyPost.ts prepareMask: her first frame under a preset with paraffin has it),
        // side by side
        await Promise.all([renderer.compileAsync(root, camera, scene), cast ? storyPostRef.current?.prepareMask(root, scene, camera) : null]);
        // uploads in slices of ~8 ms (one already on the GPU only binds)
        let slice = performance.now();
        for (const tex of texturesOf(root)) {
          if (rendererRef.current !== renderer) return;
          renderer.initTexture(tex);
          if (performance.now() - slice > 8) {
            await yieldTask();
            slice = performance.now();
          }
        }
      })().catch((err) => console.warn("[StageCanvas] GPU warm-up failed:", err));
      p = Promise.race([warm, new Promise<void>((r) => window.setTimeout(r, GPU_WARM_TIMEOUT_MS))]);
      prepared.set(root, p);
      gpuWarmingRef.current.set(root, warm);
    }
    return p;
  };

  // Ensure a character costume is loaded and updated
  const syncCharacter = async (
    scripted: CharacterState,
    turnIndex: number,
    arrivedInOrder: boolean,
    keepRunningMove = false,
    seekMotion = false,
    skipTo?: SkipSeek
  ) => {
    if (!sceneRef.current) return;
    lastCharStateRef.current.set(scripted.name, { state: scripted, turnIndex });
    // in the outfit the cast editor gave her (storyWardrobe.ts); `costumeId` is then the worn rig key
    const worn = dressed(scripted);
    const instance = worn.instance;
    let cState = headless.has(worn.state.costumeId) ? outfitFace(scripted, worn.state) : worn.state;
    const gen = (charSyncGenRef.current.get(cState.name) ?? 0) + 1;
    charSyncGenRef.current.set(cState.name, gen);
    const navigation = navigationGenRef.current;
    const currentSync = () => navigation === navigationGenRef.current && charSyncGenRef.current.get(cState.name) === gen;
    let loaded = charactersRef.current.get(cState.name);

    if (!loaded || loaded.costumeId !== cState.costumeId) {
      if (loaded) {
        // its stand-in shows the (cached, shared) costume scene's meshes again
        loaded.swap?.detach();
        dropTears(loaded);
        sceneRef.current.remove(loaded.rootGroup);
        charactersRef.current.delete(cState.name);
      }
      loadingCharsRef.current.add(cState.name);
      // her motion downloads with the model, not after it (applyCharacterMotion takes it from the cache)
      if (cState.motionUrl) loadGltfCached(gltfLoaderRef.current, cState.motionUrl).catch(() => {});
      // a grafted head (`outfit+head`): its costume loads beside her outfit, unless her copy has it grafted already
      const head = headOf(cState.costumeId);
      const copy = `${cState.glbUrl}#${instance}`;
      let donor = head && !graftedCopies.has(copy) ? loadCostumeGltfOnce(costumeGlb(head)) : undefined;
      try {
        const outfit = outfitOf(cState.costumeId);
        // small: usually there before the model (the head's hair brings its own)
        const clothJson = Promise.all([loadClothJsonCached(outfit), head ? loadClothJsonCached(head) : null]);
        const [gltf, emotionData, toonParams] = await Promise.all([
          loadAstcGltfCached(gltfLoaderRef.current, cState.glbUrl, instance),
          loadEmotionDataCached(cState.emotionDataUrl),
          loadToonParamsCached(cState.glbUrl),
        ]);

        const modelScene = await prepareCostumeScene(gltf, cState.eyeHighlightUrl, toonParams, texLoaderRef.current);
        // (her own copy: costumeInstance)
        let face = emotionData;
        if (head) {
          const grafted = await graftHeadOnce(gltf, cState.costumeId, texLoaderRef.current, undefined, donor);
          donor = undefined; // (graftHeadOnce's now)
          if (grafted) graftedCopies.add(copy);
          // without it, her outfit's own face with its own data (headless); a copy grafted since, the head's again
          if (grafted ? headless.delete(cState.costumeId) : !headless.has(cState.costumeId)) {
            if (!grafted) headless.add(cState.costumeId);
            cState = grafted ? worn.state : outfitFace(scripted, cState);
            face = await loadEmotionDataCached(cState.emotionDataUrl);
          }
        }

        // The cloth, built once on the shared scene (after prepareGameCostume's outline twins, which then share
        // the skirt's deformed geometry) and always from the rest pose. The frame loop reads it from the scene,
        // so a file that arrives after the wait reaches every character on this costume; one that failed is
        // fetched again by the costume's next load. A grafted head's (graftHeadOnce) is the graft's: the outfit's
        // without its own hair, and the head's hair.
        const needsCloth = () => Boolean(modelScene.userData.__toonReady) && modelScene.userData.__cloth === undefined;
        const buildCloth = ([json, headJson]: (CostumeClothJson | null)[]) => {
          const graftCloth = modelScene.userData.__graftCloth as HeadGraft["cloth"] | undefined;
          // (a file that failed to load isn't in the cache: not built until the next load has it)
          if (!clothJsonCache.has(outfit) || (graftCloth && !clothJsonCache.has(head!))) return;
          try {
            tagGltfOrigNames(gltf);
            if (json || (graftCloth && headJson)) {
              modelScene.userData.__cloth = buildClothAtRest(modelScene, modelScene.userData.__restPose, () =>
                graftCloth ? graftCloth(json, headJson) : createCostumeCloth(modelScene, json!)
              );
            }
          } catch (e) {
            console.warn(`[StageCanvas] Cloth setup failed for ${cState.costumeId}:`, e);
            modelScene.userData.__cloth = null;
          }
          delete modelScene.userData.__graftCloth; // (and its hold on the donor's nodes)
        };
        if (needsCloth()) {
          const json = await Promise.race([
            clothJson,
            new Promise<null>((resolve) => setTimeout(() => resolve(null), CLOTH_WAIT_MS)),
          ]);
          if (json && needsCloth()) buildCloth(json);
          else if (needsCloth() && !modelScene.userData.__clothLate) {
            // late: put it on when it arrives (one wait per scene, whatever happens to this sync)
            modelScene.userData.__clothLate = clothJson.then((late) => {
              modelScene.userData.__clothLate = undefined;
              if (needsCloth()) buildCloth(late);
            });
          }
        }

        // The model is cached and reused: drop hand props a previous use of it left on its bones
        const staleItems: THREE.Object3D[] = [];
        modelScene.traverse((n) => {
          if (n.userData.charItem) staleItems.push(n);
        });
        for (const n of staleItems) n.removeFromParent();

        if (!currentSync()) return; // (superseded: a newer sync, navigation or part)
        await prepareGpu(modelScene, true);
        if (!sceneRef.current || !currentSync()) return;
        const rootGroup = new THREE.Group();
        rootGroup.name = `char_${cState.name}`;
        rootGroup.add(modelScene);
        sceneRef.current.add(rootGroup);

        loaded = {
          name: cState.name,
          costumeId: cState.costumeId,
          rootGroup,
          modelScene,
          mixer: new THREE.AnimationMixer(modelScene),
          emotion: new StoryEmotion(modelScene, face ?? NO_EMOTION_DATA),
          flush: new FaceFlush(modelScene),
          lookAt: new StoryLookAt(rootGroup, modelScene),
          currentBlush: null,
          requestedMotion: null,
          appliedMotion: null,
          motionRequestSeq: 0,
          currentEmotion: null,
          motionClips: new Map(),
          motionSe: makeMotionSe(),
          copyFaceBones: createFaceBonesCopier(modelScene),
          subBones: createSubBoneController(modelScene),
          cloth: null,
          clothReset: true,
          items: new Map(),
          tears: null,
          tearsWanted: null,
          tearsLatest: null,
          characterId: cState.characterId,
          swap: null,
          swapWanted: null,
          syncSeq: 0,
        };
        charactersRef.current.set(cState.name, loaded);
        // a member who arrives once the line's stage is in (a hidden load, a late walk-on) gets her top mip level now
        if (topMipsOpenRef.current) void modelScene.userData.__upgradeMip0?.().catch(() => {});
      } catch (err) {
        console.warn(`[StageCanvas] Character load failed for ${cState.name}:`, err);
        void donor?.then((g) => disposeGltf(g), () => {}); // (never grafted)
        return;
      } finally {
        // (a newer sync's load is still going)
        if (charSyncGenRef.current.get(cState.name) === gen) loadingCharsRef.current.delete(cState.name);
      }
    }

    // a stand-in's first download can outlast this line: a later line's sync then applies its own state,
    // and this one stops here rather than overwrite it with an older line's
    const seq = ++loaded.syncSeq;
    await syncCastSwap(loaded);
    if (!currentSync() || seq !== loaded.syncSeq || charactersRef.current.get(cState.name) !== loaded) return;
    loaded.rootGroup.visible = enable3D && cState.visible;
    if (!arrivedInOrder) loaded.clothReset = true; // a jump: the cloth starts from the line's pose
    // a move the opening left running into line 1 goes on (the snapshot holds its end)
    const move = charMovesRef.current.get(cState.name);
    const running = move && stageNowSecRef.current < move.start + move.dur;
    // (unless line 1 places her elsewhere: the snapshot then holds that, not the move's end)
    const toSnapshot =
      move && move.to.x === cState.position[0] && move.to.y === cState.position[1] && move.to.z === -cState.position[2];
    if (!(keepRunningMove && running && toSnapshot)) {
      charMovesRef.current.delete(cState.name);
      // Convert Unity (x, y, z) -> Three.js (x, y, -z)
      loaded.rootGroup.position.set(cState.position[0], cState.position[1], -cState.position[2]);
    }
    // Unity Y=180 faces camera at -Z; in Three.js camera is at +Z so 180 - ry faces camera
    setUnityEuler(loaded.rootGroup, cState.rotation);

    // A change in the line's snapshot came from a command at the line's start: reading in order it
    // plays like the game (expression blend, blush fade, look-at transition); jumping applies it at once.
    applyCharacterEmotion(loaded, cState.emotion, arrivedInOrder, cState.emotionTransitionSec ?? -1);
    loaded.lookAt.applyCommand(cState.lookAt, arrivedInOrder, resolveCharEye);
    if (loaded.currentBlush !== (cState.blush ?? 0)) {
      loaded.currentBlush = cState.blush ?? 0;
      if (arrivedInOrder) loaded.flush.play(loaded.currentBlush, cState.blushFadeSec ?? 0);
      else loaded.flush.set(loaded.currentBlush);
    }
    // The motion starts on screen if its command belongs to this line (including the commands
    // after the previous line's last wait, which the build assigns to this line), or to the
    // previous line when reading in order (a mid-line command the reader clicked past before it
    // ran; the game runs the rest of a line's commands at the click). Otherwise it was already
    // running.
    const startTurn = cState.motionStartTurn;
    const startsHere =
      startTurn !== undefined && (startTurn === turnIndex || (arrivedInOrder && startTurn === turnIndex - 1));
    // `seekMotion` (a jump to line 1, or its opening cut short): the motion the opening started goes to where the game's
    // skip seeks it (motionElapsedSec at the message), even while it's still running from the opening or a later line
    if (seekMotion && startsHere && cState.motionElapsedSec) loaded.requestedMotion = null;
    // `skipTo` (Next before the line before played out: the game's skip): first where the line before, played through,
    // leaves her motion at this message, even the same command still running (skipSeeks); the line's own motion, if it
    // starts one, then blends from that pose, not from where the cut-short line had got to. The game's
    // ModelHandler.SetMotionImmediately resets her cloth (MagicaClothController.ResetClothes).
    const others = Promise.all([syncCharacterItems(loaded, cState.items ?? {}), syncTears(loaded, cState, arrivedInOrder)]);
    if (skipTo) {
      if (cState.motionUrl) loadGltfCached(gltfLoaderRef.current, cState.motionUrl).catch(() => {}); // (meanwhile)
      loaded.requestedMotion = null;
      const current = await applyCharacterMotion(
        loaded, skipTo.motionId, skipTo.motionUrl, skipTo.startKey, motionStartFor(skipTo.start, true), true
      );
      if (!currentSync() || seq !== loaded.syncSeq || charactersRef.current.get(cState.name) !== loaded) return;
      loaded.clothReset = true;
      // (the line's timeline, started by a gate timeout, asked for a later motion meanwhile: that one stands)
      if (!current) return void (await others);
    }
    await Promise.all([
      applyCharacterMotion(
        loaded,
        cState.motionId,
        cState.motionUrl,
        cState.motionCmd ?? cState.motionId,
        motionStartFor(cState, startsHere, !arrivedInOrder)
      ),
      others,
    ]);
  };

  const dropTears = (char: LoadedCharacter) => {
    if (char.tears) {
      char.tears.detach();
      sceneRef.current?.remove(char.tears.fx);
      char.emotion.tears = null;
    }
    char.tears = null;
    char.tearsWanted = null;
    char.tearsLatest = null;
  };

  // The costume's tears ([涙生成] at load time) at the line's cry level. Reading in order it carries on (a command at
  // the line's start sets its level as it would); a jump to other levels restarts the Animator at the line's levels and
  // expressions (a re-show or a jump that keeps them leaves it running, as the game's model keeps its Animator).
  const syncTears = async (char: LoadedCharacter, cState: CharacterState, arrivedInOrder: boolean) => {
    const t = cState.tears || null;
    if (!t) {
      dropTears(char);
      return;
    }
    char.tearsLatest = { ...t };
    if (char.tearsWanted !== t.id) {
      dropTears(char);
      char.tearsWanted = t.id;
      char.tearsLatest = { ...t };
      const tears = await loadTearsCached(t.id);
      if (!tears || char.tearsWanted !== t.id || charactersRef.current.get(char.name) !== char) return;
      tears.attach(char.rootGroup, char.modelScene);
      sceneRef.current?.add(tears.fx);
      char.tears = tears;
      char.emotion.tears = tears;
      // the newest line's levels and the commands since (a sync or char_tears while it loaded)
      const latest = char.tearsLatest ?? t;
      tears.restart(latest, latest.emotions ?? []);
      return;
    }
    if (!char.tears) return; // still loading: tearsLatest holds this line's state for when it's in
    if (arrivedInOrder) char.tears.setLevels(t);
    else if (!char.tears.hasLevels(t)) char.tears.restart(t, t.emotions ?? []);
    else char.tears.jumped();
  };

  // Hand props ([キャラ小物直接表示] / [キャラ小物表示] / [キャラ小物非表示]): parented to the
  // character's bones, so they follow its motion and visibility (a PJSK stand-in's matching bone, when she has one)
  const syncCharacterItems = async (loaded: LoadedCharacter, items: Record<string, CharacterItemState>) => {
    const loads: Promise<void>[] = [];
    const itemParent = (item: CharacterItemState) => {
      const bone = findItemParent(loaded.modelScene, item);
      return bone && (loaded.swap?.socket(bone) ?? bone);
    };
    // its transform under the bone; on a body scaled to a grafted head's height (scaleGraftedBody), at its own size
    const place = (group: THREE.Object3D, parent: THREE.Object3D, item: CharacterItemState) => {
      setUnityLocalTransform(group, item.position, item.rotation, item.scale);
      const k = bodyScaleAt(parent, loaded.modelScene);
      if (Math.abs(k - 1) > 1e-3) {
        group.position.divideScalar(k);
        group.scale.divideScalar(k);
      }
    };
    for (const [key, held] of loaded.items) {
      if (items[key]?.id !== held.id) {
        held.group.removeFromParent();
        loaded.items.delete(key);
      }
    }
    for (const [key, item] of Object.entries(items)) {
      const held = loaded.items.get(key);
      if (held) {
        // same prop under the same key: a later command can still move it
        const parent = itemParent(item);
        if (parent && held.group.parent !== parent) parent.add(held.group);
        place(held.group, held.group.parent ?? loaded.modelScene, item);
        continue;
      }
      const parent = itemParent(item);
      if (!parent) {
        // the game logs and skips it too (Transform.Find / GetHumanBone found nothing)
        console.warn(`[StageCanvas] ${loaded.name}: no bone ${item.socketPath ?? item.bone} for ${item.id}`);
        continue;
      }
      const group = new THREE.Group();
      group.name = `item_${key}`;
      group.userData.charItem = true;
      place(group, parent, item);
      parent.add(group);
      loaded.items.set(key, { id: item.id, group });
      loads.push(
        loadPropModel(item, key).then(
          (model) => void group.add(model),
          (e) => console.warn(`[StageCanvas] Hand prop load failed for ${item.id}:`, e)
        )
      );
    }
    await Promise.all(loads);
  };

  // A prop's model (its GLB plus any extra GLBs), ready to place: a set prop or a hand prop
  const loadPropModel = async (pState: PropModel, name: string): Promise<THREE.Group> => {
    const urls = [pState.glbUrl, ...(pState.extraGlbUrls || [])];
    const gltfs = await Promise.all(
      urls.map((u) => loadAstcGltfCached(gltfLoaderRef.current, u).catch(() => null))
    );
    const group = new THREE.Group();
    group.name = `prop_${name}`;
    const textureLoads: Promise<unknown>[] = [];
    const upgrades: (() => Promise<void>)[] = [];
    for (const g of gltfs) {
      if (!g?.scene) continue;
      // an ASTC version keeps Unity's bottom-up texture rows (export_astc.py)
      const unityRows = g.scene.userData.textureRows === "unity";
      // SkeletonUtils.clone rebinds skinned meshes to the clone's own bones (a plain clone
      // keeps the cached original's, so skinned props would ignore their transform)
      const clone = SkeletonUtils.clone(g.scene);
      // Props exported from the raw data (scripts/export_costume.py) are the prefab as the
      // game spawns it (StoryModelSpace.ItemShow, RVA 0x4154308, and for hand props
      // ModelAttachItemHandler.Attach): the root is activated (SetActive(true)) and its local
      // position / scale / angles are replaced by the command's, so the root's own offset in the
      // prefab is dropped (ppadv252_rurinoroom's root sits 0.88 m up; kept, the characters end up
      // below its floor). Below the root the prefab keeps its layout (set pieces sit far from
      // their parent) and hides what it has inactive or disabled. The "(Clone)" repositioning is
      // for hamproductions' files.
      const fromRawData = isGameCostume(clone);
      // every story prop is a raw-data export since 2026-12-15: anything else gets guessed, double-sided materials
      if (!fromRawData) console.warn(`[StageCanvas] prop ${name}: not a raw-data export, drawn with guessed materials`);
      const roots = new Set<THREE.Object3D>(fromRawData ? clone.children : []);
      for (const root of roots) {
        root.position.set(0, 0, 0);
        root.quaternion.identity();
        root.scale.set(1, 1, 1);
      }
      const rawMeshes: THREE.Mesh[] = [];
      clone.traverse((node: any) => {
        if (fromRawData) {
          const inactive = node.userData.active === false && !roots.has(node);
          if (inactive || node.userData.rendererEnabled === false) node.visible = false;
          if (node instanceof THREE.Mesh) rawMeshes.push(node);
          return;
        }
        if (
          node.name &&
          (node.name.endsWith("(Clone)") ||
            node.name.endsWith("Clone") ||
            node.position.length() > 10)
        ) {
          node.position.set(0, 0, 0);
          if (
            Math.round(node.scale.x) === 200 &&
            Math.round(node.scale.y) === 100 &&
            Math.round(node.scale.z) === 100
          ) {
            node.scale.set(100, 100, 100);
          }
        }
        if (!(node instanceof THREE.Mesh)) return;
        // Apply external textureMap if available
        const mat = Array.isArray(node.material) ? node.material[0] : node.material;
        const matName = mat?.name || "";
        const tmapEntry =
          pState.textureMap?.[matName] ||
          pState.textureMap?.[node.name] ||
          Object.values(pState.textureMap || {})[0];
        if (tmapEntry) {
          const texFile =
            tmapEntry._BaseMap || tmapEntry._MainTex || Object.values(tmapEntry)[0];
          if (texFile) {
            const texUrl = `${pState.textureDir}${texFile}`;
            const tex = loadTextureCached(texLoaderRef.current, texUrl, false);
            // decoded before prepareGpu uploads it
            textureLoads.push(prewarmTextureAsync(texUrl, false).catch(() => {}));
            node.material = new THREE.MeshBasicMaterial({
              map: tex,
              transparent: true,
              alphaTest: 0.05,
              side: THREE.DoubleSide,
            });
          }
        } else if (mat?.map) {
          node.material = new THREE.MeshBasicMaterial({
            map: mat.map,
            side: THREE.DoubleSide,
          });
        }
      });
      await Promise.all(
        rawMeshes.map(async (mesh) => {
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          // the sets' background shader (base × the material's own lightmap, alpha-clipped) or an unlit port. Drawn
          // with the unlit one until 2026-12-16: 101 sets (the beach, the park, rooms) lost their lightmaps and the
          // trees' clipped leaf cards showed their white fringe (105-ep5-part2)
          // the venues' lightbake shaders on 4 sets (105-ep4-part9's hall): white with the unlit port until 2026-12-16.
          // Their port (stageLighting.ts) loads with the first such set rather than with the reader (a chunk that
          // fails to load leaves the set on the unlit port)
          // (an ASTC version has none: export_astc.py leaves out props with these shaders)
          const lightbake = async (m: THREE.Material) => LIGHTBAKE_SHADER.test(m.userData?.unity?.shader ?? "")
            ? import("../live/stageLighting").then((l) => l.propLightbakeMaterial(m, g.parser, loadStoryPropLighting), () => null) : null;
          const out = await Promise.all(mats.map(async (m) => (await propRoomBgMaterial(m, g.parser, unityRows)) ??
            (await lightbake(m)) ?? gamePropMaterial(m, g.parser, unityRows)));
          mesh.material = Array.isArray(mesh.material) ? out : out[0];
        })
      );
      // its textures are loaded: a later copy of the prop takes them from the parser's cache
      releaseGlbBinary(g);
      group.add(clone);
      const upgrade = g.scene.userData.__upgradeMip0 as (() => Promise<void>) | undefined;
      if (upgrade) {
        // a lo GLB (loadAstcGltfCached): its textures' top levels after the line's stage is in, then into the copies this
        // clone's materials made of them (once per GLB, so a later copy of the prop catches up from the first's)
        upgrades.push(() => upgrade().then(() => catchUpDeferredMip0(g, clone, () => !g.userData.__disposed)));
      }
    }
    await Promise.all(textureLoads);
    await prepareGpu(group);
    if (upgrades.length) {
      group.userData.__upgradeMip0 = () => Promise.all(upgrades.map((u) => u())).then(() => {});
      if (topMipsOpenRef.current) void group.userData.__upgradeMip0().catch(() => {});
    }
    return group;
  };

  // Ensure 3D story props (bus window, desk, chair, etc.) are loaded and positioned
  const syncProps = async (propsRecord: Record<string, PropState>) => {
    if (!sceneRef.current) return;
    const activeAliases = new Set(Object.keys(propsRecord));
    for (const [alias, loadedProp] of propsRef.current.entries()) {
      if (!activeAliases.has(alias)) {
        sceneRef.current.remove(loadedProp.group);
        propsRef.current.delete(alias);
      }
    }

    for (const [alias, pState] of Object.entries(propsRecord)) {
      let loadedProp = propsRef.current.get(alias);
      if (!loadedProp || loadedProp.id !== pState.id) {
        if (loadedProp) {
          sceneRef.current.remove(loadedProp.group);
          propsRef.current.delete(alias);
        }
        const partGen = partGenRef.current;
        try {
          const group = await loadPropModel(pState, alias);
          if (partGenRef.current !== partGen) {
            // a new part came meanwhile: its own materials go (the cached GLB is the eviction's)
            group.traverse((o) => objectMaterials(o).forEach((m) => m.dispose()));
            return;
          }
          if (!sceneRef.current) return;
          // a concurrent sync (the line's snapshot and a prop_show event) may have placed it
          // while this one loaded: keep a single copy on stage
          const placed = propsRef.current.get(alias);
          if (placed?.id === pState.id) {
            loadedProp = placed;
          } else {
            if (placed) sceneRef.current.remove(placed.group);
            sceneRef.current.add(group);
            loadedProp = { alias, id: pState.id, group };
            propsRef.current.set(alias, loadedProp);
          }
        } catch (e) {
          console.warn(`[StageCanvas] Prop load failed for ${alias}:`, e);
          continue;
        }
      }

      loadedProp.group.visible = enable3D && pState.visible;
      loadedProp.group.position.set(
        pState.position[0],
        pState.position[1],
        -pState.position[2]
      );
      loadedProp.group.scale.set(pState.scale[0], pState.scale[1], pState.scale[2]);
      setUnityEuler(loadedProp.group, pState.rotation);
    }
  };

  // A new part: the members, props, models and pictures the last one loaded and this one doesn't use leave the stage
  // and memory (before its first line is applied, below). Nothing was ever freed until #211: four parts read in one page
  // held 2.6 GB (scripts/story_memory.mjs) and iPhone Safari killed the tab and reloaded it.
  const partRef = useRef<ScenarioData | null>(null);
  const partGenRef = useRef(0);
  // an orbit view entered before the part's stage was in (the first part's) or of the last part's set: started again at
  // the part's first shot once its stage is in
  const reseatOrbitRef = useRef(true);
  useEffect(() => {
    if (!part || partRef.current === part) return;
    const previous = partRef.current;
    partRef.current = part;
    if (!previous) return;
    partGenRef.current++; // (a prop of the last part still loading stays off: syncProps)
    reseatOrbitRef.current = true;
    // (a move of the last part isn't one this part's lines carry on: moveId is per part)
    camPosTweenRef.current.move = camRotTweenRef.current.move = bgMoveRef.current = "";
    const scene = sceneRef.current;
    const keep = partAssetUrls(part);
    const wardrobe = getCastState().wardrobe;
    const members = part.assetManifest?.characters ?? [];
    const cast = new Set(members.map((c) => `${c.name}\n${wornAsset(c, wardrobe).costumeId}`));
    // a warm-up can outlast prepareGpu's wait (a slow phone); freed after it (a lost context never finishes one)
    const settled = (root: THREE.Object3D) =>
      Promise.race([gpuWarmingRef.current.get(root), new Promise<void>((r) => window.setTimeout(r, 6 * GPU_WARM_TIMEOUT_MS))]);
    const disposeMaterials = (root: THREE.Object3D) =>
      void settled(root).then(() => root.traverse((o) => objectMaterials(o).forEach((m) => m.dispose())));
    for (const [name, c] of charactersRef.current) {
      if (cast.has(`${name}\n${c.costumeId}`)) {
        // staying: the motions she played in the last part go (the one playing stays with the mixer)
        const clips = [...c.motionClips.values()];
        c.motionClips.clear();
        for (const p of clips) {
          p.then((cs) => cs.forEach((clip) => !c.mixer.existingAction(clip)?.isRunning() && c.mixer.uncacheClip(clip)), () => {});
        }
        continue;
      }
      c.swap?.detach();
      dropTears(c);
      // her hand props: copies with materials of their own (the cached scene is reused: syncCharacter strips them)
      for (const held of c.items.values()) {
        held.group.removeFromParent();
        disposeMaterials(held.group);
      }
      c.items.clear();
      c.mixer.stopAllAction();
      c.mixer.uncacheRoot(c.modelScene);
      scene?.remove(c.rootGroup);
      c.rootGroup.remove(c.modelScene); // (the cached scene, freed below unless the new part wears it)
      charactersRef.current.delete(name);
    }
    for (const name of [...lastCharStateRef.current.keys()]) {
      if (charactersRef.current.has(name)) continue;
      // a load of hers still going doesn't put her on stage (syncCharacter's gen)
      charSyncGenRef.current.set(name, (charSyncGenRef.current.get(name) ?? 0) + 1);
      loadingCharsRef.current.delete(name);
      lastCharStateRef.current.delete(name);
      charMovesRef.current.delete(name);
    }
    for (const [alias, p] of propsRef.current) {
      scene?.remove(p.group);
      disposeMaterials(p.group); // its own (loadPropModel); the geometry and textures are the cached GLB's
      propsRef.current.delete(alias);
    }
    const inUse = new Set<unknown>();
    scene?.traverse((o) => {
      inUse.add(o);
      if ((o as THREE.Mesh).isMesh) inUse.add((o as THREE.Mesh).geometry);
      for (const m of objectMaterials(o)) {
        inUse.add(m);
        for (const t of materialTextures(m)) inUse.add(t);
      }
    });
    evictUnusedAssets(keep, new Set(members.map((c) => costumeInstance(c, wornAsset(c, wardrobe)))), inUse, settled);
  }, [part]);

  // Apply turn snapshot and schedule intra-turn choreography events
  useEffect(() => {
    const snap: StageSnapshot = turn.stateBefore;
    let cancelled = false;
    setLineHeld(true);

    // Clear any leftover timers from the previous turn
    for (const task of intraTimersRef.current) {
      if (task.id !== null) window.clearTimeout(task.id);
    }
    intraTimersRef.current = [];

    const scheduleIntraTimer = (fn: () => void, delayMs: number) => {
      const task: PausableTimer = {
        remainingMs: Math.max(0, delayMs),
        armedAt: null,
        id: null,
        fn,
        done: false,
      };
      intraTimersRef.current.push(task);
      if (timerHoldsRef.current.size === 0) {
        task.armedAt = performance.now();
        task.id = window.setTimeout(() => {
          task.done = true;
          task.id = null;
          if (!cancelled) task.fn();
        }, task.remainingMs);
      }
    };

    // 2. Camera & Fade
    const arrivedInOrder = prevTurnIndexRef.current === turn.index - 1 && navigationKindRef?.current !== "seek";
    // a jump: the motions' sounds start clean (a blend under way at the old line fires no more of its old motion's)
    if (!arrivedInOrder) for (const c of charactersRef.current.values()) resetMotionSe(c);
    // a new line (not the same one again: the 3D view back on): line 1's opening motions seek to its message
    let seekMotions = prevTurnIndexRef.current !== turn.index;
    prevTurnIndexRef.current = turn.index;
    // Read in order, the stage's own camera and background go on where the reader's time on the line before took them:
    // that time isn't the build's clock (a line read longer than the script waits, or tapped through early), and the
    // game's tweens run on across a message. So a move the line resumes (build_scenarios.py resumed_moves) that the stage
    // played, still running or finished, is carried on rather than cut to the line's snapshot and re-sought (which would
    // wind a pan back or jump it ahead); and a move the line opens with starts from where the stage is (DOMove from the
    // current value), not from the build's value for it. A jump still seeks, as ReStart does.
    const carriedEvent = (ev: IntraEvent) => {
      if (!arrivedInOrder || ev.elapsedSec == null) return false;
      const id = moveId(ev);
      if (ev.type === "bg_move") return bgMoveRef.current === id;
      return (ev.type === "camera_move" ? camPosTweenRef.current : camRotTweenRef.current).move === id;
    };
    const carriedMove = (type: string) =>
      arrivedInOrder &&
      turn.intraEvents.some((ev) => ev.type === type && (carriedEvent(ev) ||
        (ev.elapsedSec == null && Number(ev.turnOffsetSec || 0) === 0 && Number(ev.duration || 0) > 0)));
    const initialFadeDur = arrivedInOrder ? Number(snap.fade?.duration ?? 0) : 0;

    // A part started from its beginning plays its opening before line 1 (build_scenarios.py keeps it as turn 0's
    // preEvents; 11 s of fades and shots in 105-ep4-part3, up to 48 s): the line's snapshot loads under a black cover,
    // then the stage goes back to where the part starts (black, empty) and the opening plays as a timeline.
    const openingSec = playOpeningRef.current ? openingSeconds(turn) : 0;
    const opening = openingSec > 0 ? turn.preEvents : [];
    const lastOpeningFade = [...opening].reverse().find((ev) => ev.type === "fade");
    // where the opening's last commands leave the camera, background and depth of field (each event carries its part)
    const openingLeft = {
      camera: [...opening].reverse().find((ev) => ev.camera)?.camera as StageSnapshot["camera"] | undefined,
      background: [...opening].reverse().find((ev) => ev.background)?.background,
      lighting: [...opening].reverse().find((ev) => ev.type === "light_dof")?.lighting?.dof,
      effect: [...opening].reverse().find((ev) => ev.lighting)?.lighting as StageSnapshot["lighting"] | undefined,
    };
    const playsOpening = enable3D && openingSec > 0;
    // the line's movie starts downloading with the line (it isn't in the part's preload: 26 MB for one line), so
    // its first seconds are in by the time it plays; a line without one drops it
    const movieEvent = [...opening, ...turn.intraEvents].find((ev) => ev.type === "video_show" && ev.video);
    storyMovieRef.current?.preload(snap.video?.url ?? movieEvent?.video.url ?? null);
    // A later line's preEvents are its lead-in after a novel text's tap (build_scenarios.py): played the same way, but
    // from the stage on screen, and with the stage commands left to the line's snapshot, which is loaded behind the
    // frozen picture and shown when the lead-in captures it ([ノベル背景更新]); fades, sound and the page play out.
    const leadIn = playsOpening && turn.index > 0;
    // Next before the line before has played out is the game's tap, a skip to this line's message (its story runs as
    // one timeline, so only a tap gets there early): the characters' motions go to where the line before, played
    // through, leaves them (skipSeeks). Read to its end, the stage is there already. (Not into a lead-in, which plays
    // the commands up to the message itself.)
    // Auto mode plays it out (it waits the line's durationSec, on a clock of its own).
    const prevTurn = arrivedInOrder && !leadIn && !autoAdvanceRef?.current ? part?.turns[turn.index - 1] : undefined;
    // (this visit's clock only: a line left before it started counts as not played at all)
    const prevClock = lineClockRef.current?.index === turn.index - 1 ? lineClockRef.current : null;
    lineClockRef.current = null;
    const cutShort = (prev: DialogueTurn) =>
      !prevClock ||
      Boolean(prevClock.eventsPending) ||
      Number(prev.durationSec) - (stageNowSecRef.current - prevClock.startedAt) > SKIP_SEEK_MIN_SEC;
    const skipTo = prevTurn && cutShort(prevTurn) ? skipSeeks(prevTurn, turn) : new Map<string, SkipSeek>();
    // when each character's motion, expression or gaze last changes in the lead-in (charHoldUntilRef): a motion started
    // after an expression change still starts on time, the expression's transition then running late, frozen anyway
    const leadInCharStart = new Map<string, number>();
    if (leadIn) {
      for (const { atSec, events } of groupMoments(opening)) {
        for (const ev of events) {
          if (!ev.character || !LEAD_IN_CHAR_START.has(ev.type)) continue;
          if (ev.type === "char_lookat" && ANGLE_GAZE.has(ev.mode)) continue;
          leadInCharStart.set(ev.character, atSec);
        }
      }
    }
    charHoldUntilRef.current = new Map([...leadInCharStart.keys()].map((name) => [name, Infinity]));
    // Novel mode's frozen picture: a jump draws this line's; read in order, it's the one on screen until a capture
    if (leadIn) {
      setNovelView((v) => (v.cleared ? { ...v, cleared: false } : v));
      // (only when the lead-in captures a new picture: else the snapshot is the picture on screen)
      if (novelFrozenRef.current && opening.some((ev) => ev.type === "novel_bg")) novelStaleRef.current = true;
    } else {
      novelFrozenRef.current = Boolean(snap.novelMode);
      setNovelView({ shown: Boolean(snap.novelMode), fadeSec: 0, cleared: false });
    }
    let needsCapture = !arrivedInOrder;
    // (UpdateBackground renders on the next frame, NovelBackgroundCommand waiting UniTask.NextFrame; drawn at once here,
    // so a hidden tab, which runs no animation frames, doesn't put it off until a later line's stage)
    const captureNovelFrame = () => renderOnceRef.current?.();
    // A lead-in that captures twice (build_scenarios.py, a novel_bg's `frame`): its earlier picture's place, turn and gaze
    // for each character that differs from the line's snapshot, which the stage holds; returns what puts them back.
    const poseForCapture = (poses: Record<string, Partial<Pick<CharacterState, "position" | "rotation" | "lookAt">>>) => {
      const undo: Array<() => void> = [];
      for (const [name, pose] of Object.entries(poses)) {
        const c = charactersRef.current.get(name);
        const own = snap.characters[name];
        if (!c || !own) continue;
        const { position, quaternion } = c.rootGroup;
        const [p, q] = [position.clone(), quaternion.clone()];
        if (pose.position) position.set(pose.position[0], pose.position[1], -pose.position[2]);
        if (pose.rotation) setUnityEuler(c.rootGroup, pose.rotation);
        // (an angle's gaze turns at once, OnIKPass aiming straight at its point)
        const look = pose.lookAt && own.lookAt;
        if (look) c.lookAt.applyCommand(pose.lookAt, false, resolveCharEye);
        undo.push(() => {
          position.copy(p);
          quaternion.copy(q);
          if (look) c.lookAt.applyCommand(own.lookAt, false, resolveCharEye);
        });
      }
      return () => undo.forEach((f) => f());
    };

    // 3. Characters & Props. Collect everything the line's first frame needs so the reader
    // holds the line (voice, typewriter, timeline, Next) until the stage is ready.
    const trackedTasks: Array<{ name: string; promise: Promise<unknown> }> = [];
    topMipsOpenRef.current = false; // (until this line's stage is in: its loads come first)
    const addLoad = (name: string, promise: Promise<unknown>) => {
      trackedTasks.push({ name, promise });
    };
    // the reverb of a bus snapshot the line has or switches to (its impulse responses load with the part)
    const reverbs = [snap.audio.busSnapshot, ...turn.intraEvents.map((ev) => (ev.type === "bus_snapshot" ? ev.snapshot : null))]
      .filter((n): n is string => Boolean(n));
    if (reverbs.length) addLoad("reverb", audioMixer.busSnapshotsReady(reverbs));
    // the motions' sound events (one small file for every part, fetched once)
    addLoad("motion sounds", loadMotionSe());
    // the line's music, decoded (it plays from a whole file): on a slow network it came in tens of seconds into the
    // scene (40 s at 1.6 Mbps, sharing the link with the cast's GLBs, #193)
    const bgmUrls = new Set(
      [snap.audio.bgmUrl, ...[...opening, ...turn.intraEvents].map((ev) => (ev.type === "bgm_play" ? ev.audio?.bgmUrl : null))]
        .filter((u): u is string => Boolean(u))
    );
    for (const url of bgmUrls) addLoad("music", audioMixer.prefetchBgm(url));
    // and on a slow link its file comes before the stage's GLBs (holdGlbs)
    const bgmDownloads = [...bgmUrls].map((url) => audioMixer.bgmDownload(url)).filter((p): p is Promise<void> => p !== null);
    const releaseGlbs = enable3D && bgmDownloads.length && slowLink() ? holdGlbs(Promise.all(bgmDownloads)) : null;

    // The line's state at once (its first frame; again when an opening is cut short). `afterOpening`: the opening has
    // played up to line 1's message, so this brings in what runs with it (in order: expression blends, look-at
    // turns, the motions started there) and leaves the fade and character moves the opening left running.
    // `deferHidden`: a character the line doesn't show and whose model isn't on stage loads after the gate (hiddenLoads)
    const applySnapshot = (
      track: (name: string, promise: Promise<unknown>) => void,
      afterOpening = false,
      deferHidden = false
    ) => {
      const inOrder = arrivedInOrder || afterOpening;
      seEnvRef.current = snap.audio.seEnv ?? {};
      // After the opening, only what line 1's own moment changed from where the opening's commands left the camera,
      // background and depth of field: a zoom, DOF change or pan the opening left running goes on (a camera or
      // background move still running at the message is re-sought by the line's events, resumed_moves)
      const changed = (key: "camera" | "background" | "lighting", value: unknown) =>
        !afterOpening || JSON.stringify(value) !== JSON.stringify(openingLeft[key]);
      // 1. Background & Lighting
      applyLighting(snap.lighting);
      if (changed("lighting", snap.lighting?.dof)) storyDofRef.current?.set(snap.lighting?.dof, 0, stageNowSecRef.current);
      storyPostRef.current?.setPreset(snap.lighting?.postEffect);
      {
        // sepia / monochrome: a fade the opening left running goes on
        const fx = (l?: { sepia?: boolean; monochrome?: boolean }) => `${Boolean(l?.sepia)}${Boolean(l?.monochrome)}`;
        if (!afterOpening || fx(snap.lighting) !== fx(openingLeft.effect)) {
          cameraEffectRef.current?.set(snap.lighting, 0, stageNowSecRef.current);
        }
      }
      if (changed("background", snap.background) && !(carriedMove("bg_move") && snap.background.url === currentBgUrlRef.current)) {
        applyBackgroundState(
          snap.background.url,
          snap.background.position,
          snap.background.scale,
          snap.background.rotation,
          0,
          snap.background.size
        );
      }
      if (!afterOpening || snap.camera.fov !== openingLeft.camera?.fov) {
        applyCameraFov(snap.background.size ? snap.camera.fov : LEGACY_CAMERA_FOV, 0);
      }

      // The line's camera at once (its timed moves are among its events, armed once the stage gate settles, so loading
      // never eats into them); a line opens with the camera where the moves still running at its message have got to,
      // and those continue `elapsedSec` in (build_scenarios.py resumed_moves). A timed fade waits for the gate.
      const cam = { position: snap.camera.position, rotation: snap.camera.rotation };
      const left = openingLeft.camera && { position: openingLeft.camera.position, rotation: openingLeft.camera.rotation };
      if (!afterOpening || JSON.stringify(cam) !== JSON.stringify(left)) {
        // (read in order, a move the line carries on or opens with starts from where the stage is: carriedMove)
        const keepPos = carriedMove("camera_move"), keepRot = carriedMove("camera_rotate");
        if (!keepPos || !keepRot) {
          setCameraTarget(snap.camera.position, snap.camera.rotation, 0,
            keepPos ? { only: "rotation" } : keepRot ? { only: "position" } : {});
        }
      }
      // (a lead-in's own fades bring the cover to the line's; an opening's end leaves its fade running)
      if (initialFadeDur <= 0.001 && !leadIn && !afterOpening) {
        applyFade(snap.fade, 0);
      }

      storyStillRef.current?.set(snap.still ?? null, inOrder);
      storyMovieRef.current?.set(snap.video);
      if (snap.still?.url && !afterOpening) {
        track(
          assetBasename(snap.still.url, "still"),
          prewarmTextureAsync(snap.still.url, true).then((tex) => rendererRef.current?.initTexture(tex))
        );
      }
      if (snap.background.url && !afterOpening) {
        // uploaded here too, not by the first frame that draws it (prepareGpu)
        track(
          assetBasename(snap.background.url, "background"),
          prewarmTextureAsync(snap.background.url, true).then((tex) => rendererRef.current?.initTexture(tex))
        );
      }
      for (const cState of Object.values(snap.characters)) {
        const worn = dressed(cState).state;
        const onStage = charactersRef.current.get(cState.name);
        if (!shown.has(cState.name) && onStage?.costumeId !== worn.costumeId) {
          if (!deferHidden) {
            if (hiddenNames.has(cState.name)) continue; // (queued: the queue applies her state)
          } else {
            if (onStage) onStage.rootGroup.visible = false; // (her previous costume, until the new one is in)
            // an earlier line's load of her, still going, mustn't put her on stage in its state (syncCharacter's gen),
            // nor a re-cast (which re-syncs the members loading) before the queue gets to her
            charSyncGenRef.current.set(cState.name, (charSyncGenRef.current.get(cState.name) ?? 0) + 1);
            loadingCharsRef.current.delete(cState.name);
            lastCharStateRef.current.set(cState.name, { state: cState, turnIndex: turn.index });
            hiddenLoads.push(cState);
            hiddenNames.add(cState.name);
            continue;
          }
        }
        const label = assetBasename(worn.glbUrl, worn.costumeId || worn.name);
        track(
          label,
          syncCharacter(cState, turn.index, inOrder, afterOpening, seekMotions && !afterOpening, afterOpening ? undefined : skipTo.get(cState.name))
        );
      }
      // Hide characters not present in snapshot
      for (const [name, loaded] of charactersRef.current.entries()) {
        if (!snap.characters[name]) {
          loaded.rootGroup.visible = false;
        }
      }
      const propKeys = Object.keys(snap.props);
      if (propKeys.length > 0) {
        const firstProp = snap.props[propKeys[0]];
        track(
          assetBasename(firstProp?.glbUrl, "props"),
          syncProps(snap.props)
        );
      } else {
        void syncProps(snap.props);
      }
    };
    // who the line shows (a lead-in's character commands are left to the snapshot), and the rest of its cast, loaded
    // once the gate settles: on cellular a hidden cast held line 1 for up to the gate's 15 s and the opening was cut
    const shown = charactersShown(snap, leadIn ? [] : opening, turn.intraEvents);
    const hiddenLoads: CharacterState[] = [];
    const hiddenNames = new Set<string>(); // (and the hidden spawns queued with them)
    applySnapshot(addLoad, false, true);

    if (playsOpening && !leadIn) {
      applyFade({ active: true, color: "#000000", duration: 0 }, 0);
      // what the opening shows that line 1 doesn't (backgrounds and props it shows on the way), loaded with the line
      for (const ev of opening) {
        if (ev.type === "bg_show" && ev.background?.url) {
          addLoad(
            assetBasename(ev.background.url, "background"),
            prewarmTextureAsync(ev.background.url, true).then((tex) => rendererRef.current?.initTexture(tex))
          );
        } else if (ev.type === "char_spawn" && ev.characterState?.glbUrl) {
          const scripted = ev.characterState as CharacterState;
          if (shown.has(scripted.name) && snap.characters[scripted.name]?.costumeId !== scripted.costumeId) {
            const { state: c, instance } = dressed(scripted); // the costume she'll be wearing
            addLoad(assetBasename(c.glbUrl, c.costumeId || c.name), loadAstcGltfCached(gltfLoaderRef.current, c.glbUrl, instance).catch(() => null));
          }
        } else if (ev.type === "prop_show") {
          for (const p of Object.values((ev.props ?? {}) as Record<string, PropState>)) {
            for (const url of [p.glbUrl, ...(p.extraGlbUrls ?? [])]) {
              if (url) addLoad(assetBasename(url, "props"), loadAstcGltfCached(gltfLoaderRef.current, url).catch(() => null)); // (as loadPropModel)
            }
          }
        }
      }
    }

    // Report per-asset loading progress for Cleista's top-center status pill
    const totalLoads = trackedTasks.length;
    let doneLoads = 0;
    const pendingNames = new Set(trackedTasks.map((t) => t.name));
    if (totalLoads > 0) {
      onLoadProgressRef.current?.({
        done: 0,
        total: totalLoads,
        assetName: trackedTasks[0].name,
      });
    }
    for (const task of trackedTasks) {
      void task.promise.finally(() => {
        if (cancelled || gateSettled) return;
        doneLoads++;
        pendingNames.delete(task.name);
        const nextName = pendingNames.values().next().value ?? task.name;
        if (doneLoads < totalLoads) {
          onLoadProgressRef.current?.({
            done: doneLoads,
            total: totalLoads,
            assetName: nextName,
          });
        }
      });
    }

    // 4. Play the line's timeline once the stage gate settles (or times out: 15s on first load,
    // 5s on subsequent turns, matching Cleista's FIRST_PAINT_WARM_TIMEOUT_MS / WARM_GATE_TIMEOUT_MS).
    const pendingSpawns = new Map<string, Promise<void>>();
    // the cast the line doesn't show, loaded one at a time once the gate settles (the preloader warms them in the order
    // they appear); a command for one waits for her model, as for a spawn
    let hiddenQueue = Promise.resolve();
    const loadHidden = (c: CharacterState, inOrder: boolean) => {
      hiddenQueue = hiddenQueue
        .then(() => (cancelled ? undefined : syncCharacter(c, turn.index, inOrder, false, false, inOrder ? skipTo.get(c.name) : undefined)))
        .catch((err) => console.warn(`[StageCanvas] Character load failed for ${c.name}:`, err));
      pendingSpawns.set(c.name, hiddenQueue);
    };
    const applyEvent = (ev: IntraEvent, alive: () => boolean = () => true) => {
      const spawning =
        ev.character && ev.type !== "char_spawn" ? pendingSpawns.get(ev.character) : undefined;
      if (spawning) {
        void spawning.then(() => {
          if (!cancelled && alive()) applyEventNow(ev);
        });
        return;
      }
      applyEventNow(ev);
    };
    const applyEventNow = (ev: IntraEvent) => {
      const c = ev.character ? charactersRef.current.get(ev.character) : undefined;
      switch (ev.type) {
        case "char_motion":
          if (c && ev.motionUrl) {
            void applyCharacterMotion(
              c,
              ev.motionId,
              ev.motionUrl,
              ev.motionCmd ?? ev.motionId,
              motionStartFor(
                {
                  motionPlayType: ev.motionPlayType,
                  immediate: ev.immediate,
                  motionNormalizedTime: ev.motionNormalizedTime,
                  motionBreathing: ev.motionBreathing,
                },
                true
              )
            );
          }
          break;
        case "char_blush":
          // FaceFlushingCommand: FaceFlushPlay(level, fade) when fading, else (level, 0)
          if (c) {
            c.currentBlush = ev.blush ?? 0;
            c.flush.play(ev.blush ?? 0, (ev.fadeSec ?? 0) > 0 ? ev.fadeSec : 0);
          }
          break;
        case "char_tears":
          // TearsPlayCommand / TearsStopCommand / TearsStopFlowOnlyCommand: TearsHandler's levels on every model
          if (c?.tears) c.tears.command({ store: ev.store ?? 0, flow: ev.flow ?? 0, flowInterval: ev.flowInterval });
          else if (c?.tearsLatest) Object.assign(c.tearsLatest, { store: ev.store ?? 0, flow: ev.flow ?? 0, flowInterval: ev.flowInterval });
          break;
        case "char_lip":
          // CharaLipCommand: PlayABLip(sec, interval or its DEFAULT_LIP_INTERVAL 0.125)
          if (c) c.emotion.playABLip(ev.durationSec ?? 0, ev.intervalSec ?? 0.125);
          break;
        case "char_emotion":
          if (c) applyCharacterEmotion(c, ev.emotion, true, ev.transitionSec ?? -1);
          break;
        case "char_visibility":
          if (c) c.rootGroup.visible = enable3D && Boolean(ev.visible);
          break;
        case "char_hide":
          if (c) c.rootGroup.visible = false;
          break;
        case "char_rotate":
          if (c && Array.isArray(ev.rotation)) {
            setUnityEuler(c.rootGroup, ev.rotation);
          }
          break;
        case "char_spawn":
          if (ev.characterState) {
            const scripted = ev.characterState as CharacterState;
            // spawned hidden (as its moment leaves her: settleSpawns) for the whole line, before her model is in: she waits
            // her turn in the hidden queue, which may hold her already with the line's state (a cast spawned in its opening)
            if (!scripted.visible && !shown.has(ev.character) && c?.costumeId !== dressed(scripted).state.costumeId) {
              if (c) c.rootGroup.visible = false; // (her previous costume)
              if (!hiddenNames.has(ev.character)) {
                hiddenNames.add(ev.character);
                loadHidden(scripted, false);
              }
              break;
            }
            // events for this character in the same (or a later) moment wait for its model
            pendingSpawns.set(ev.character, syncCharacter(scripted, turn.index, false));
          }
          break;
        case "char_move":
          if (c && Array.isArray(ev.position)) {
            const to = new THREE.Vector3(ev.position[0], ev.position[1], -ev.position[2]);
            const dur = Number(ev.duration || 0);
            if (dur > 0) {
              charMovesRef.current.set(ev.character, {
                from: c.rootGroup.position.clone(),
                to,
                start: stageNowSecRef.current,
                dur,
              });
            } else {
              charMovesRef.current.delete(ev.character);
              c.rootGroup.position.copy(to);
            }
          }
          break;
        case "camera_zoom":
          applyCameraFov(Number(ev.fov) || STORY_CAMERA_FOV, Number(ev.duration || 0), ev.ease);
          break;
        case "camera_move":
        case "camera_rotate":
          if (carriedEvent(ev)) break;
          if (ev.camera)
            setCameraTarget(ev.camera.position, ev.camera.rotation, Number(ev.duration || 0), {
              only: ev.type === "camera_move" ? "position" : "rotation",
              elapsedSec: Number(ev.elapsedSec || 0),
              easing: Number(ev.easing || 0),
              from: ev.from,
              move: Number(ev.duration || 0) > 0 ? moveId(ev) : "",
            });
          break;
        case "still_show":
          storyStillRef.current?.set(ev.still ?? null);
          break;
        case "still_hide":
          storyStillRef.current?.set(null);
          break;
        case "video_show": {
          // ShowVideo: every story sound stops (StopAll over the command's fade; the BGM is cut, syncBgm has no fade,
          // and the one use fades over 0 s), the transition image goes off and the movie plays from the start. A movie
          // not in the store shows nothing: the sound still stops, the fade stays as it was.
          const soundFade = Number(ev.soundFadeSec || 0);
          audioMixer.syncBgm(null);
          audioMixer.syncAmbience([], soundFade);
          audioMixer.stopOneShotSes(soundFade);
          audioMixer.stopVoice();
          audioMixer.stopScriptVoice();
          if (ev.video) {
            if (ev.fade) applyFade(ev.fade, 0);
            storyMovieRef.current?.play(ev.video);
          }
          break;
        }
        case "video_hide":
          storyMovieRef.current?.hide();
          break;
        case "still_move":
        case "still_zoom":
          if (Array.isArray(ev.position) || Array.isArray(ev.scale)) {
            storyStillRef.current?.tween(
              ev.type === "still_move" ? "position" : "scale",
              ev.type === "still_move" ? ev.position : ev.scale,
              Number(ev.duration || 0),
              Number(ev.easing || 0),
              stageNowSecRef.current
            );
          }
          break;
        case "bg_rotate":
          // (the rotation only: 背景回転 doesn't touch a move running on the position)
          if (bgMeshRef.current && Array.isArray(ev.rotation)) {
            const r = ev.rotation as number[];
            bgMeshRef.current.rotation.set(THREE.MathUtils.degToRad(r[0]), THREE.MathUtils.degToRad(-r[1]), THREE.MathUtils.degToRad(r[2]));
          }
          break;
        case "bg_show":
        case "bg_move":
          if (carriedEvent(ev)) break;
          if (ev.background) {
            const bg = ev.background;
            // a show that kills a move still running (DOKill) keeps the background where the stage's tween has got to
            const here = bgMeshRef.current?.position;
            applyBackgroundState(
              bg.url,
              ev.killsMove && here ? [here.x, here.y, -here.z] : bg.position,
              bg.scale,
              bg.rotation,
              Number(ev.duration || 0),
              bg.size,
              Number(ev.elapsedSec || 0),
              Number(ev.easing || 0),
              ev.type === "bg_move" ? ev.from : undefined
            );
            if (ev.type === "bg_move" && Number(ev.duration || 0) > 0) bgMoveRef.current = moveId(ev);
          }
          break;
        case "prop_show":
        case "prop_hide":
          if (ev.props) void syncProps(ev.props);
          break;
        case "char_item":
          if (c && ev.characterState) void syncCharacterItems(c, ev.characterState.items ?? {});
          break;
        case "fade":
          applyFade(ev.fade ?? ev, Number(ev.duration || 0));
          break;
        case "novel_begin":
          // NovelView.ShowAsync: the camera renders once and stops, the view fades in
          novelFrozenRef.current = true;
          setNovelView((v) => ({ shown: true, fadeSec: Number(ev.fadeSec ?? 0), cleared: v.cleared }));
          captureNovelFrame();
          break;
        case "novel_end":
          // HideAsync: the camera runs again, the text is emptied, the view fades out
          novelFrozenRef.current = false;
          setNovelView({ shown: false, fadeSec: Number(ev.fadeSec ?? 0), cleared: true });
          break;
        case "novel_bg":
          if (novelFrozenRef.current) {
            // a lead-in's earlier capture: the characters as they stood then, put back to the line's snapshot once it's
            // drawn (at once, or when a covered stage shows again)
            capturePoseUndoRef.current?.();
            capturePoseUndoRef.current = ev.frame ? poseForCapture(ev.frame.characters) : null;
            if (captureNovelFrame()) {
              capturePoseUndoRef.current?.();
              capturePoseUndoRef.current = null;
            }
          }
          break;
        case "novel_clear":
          setNovelView((v) => (v.cleared ? v : { ...v, cleared: true }));
          break;
        case "bgm_stop":
          audioMixer.stopBgm(Number(ev.fadeSec || 0));
          break;
        case "bgm_play":
          if (ev.audio)
            audioMixer.syncBgm(
              ev.audio.bgmUrl,
              ev.audio.bgmVolume,
              ev.audio.bgmLoop ?? null,
              ev.audio.bgmFallbackUrl ?? null
            );
          break;
        case "se_play":
          if (!ev.seUrl) break;
          if (ev.loop) {
            audioMixer.startAmbience(
              { id: ev.seId, url: ev.seUrl, volume: ev.volume ?? 1.0 },
              ev.fadeSec ?? 0
            );
          } else {
            // the cue's wave and pitch the way CRI plays it, where it isn't one wave as it is (#331; its volume: setCueVolume)
            const cue = cueVaries(ev.seId) ? pickCuePlay(ev.seId) : null;
            audioMixer.playOneShotSe(ev.seId, cue?.url ?? ev.seUrl, ev.volume ?? 1.0, ev.fadeSec ?? 0, cue ? { rate: cue.rate, buffered: true } : {});
          }
          break;
        case "se_stop":
          audioMixer.stopAmbience(ev.seId, ev.fadeSec ?? 0);
          break;
        case "se_volume":
          audioMixer.fadeSeVolume(ev.seId, ev.volume ?? 1, Number(ev.duration || 0));
          break;
        case "bgm_volume":
          audioMixer.fadeBgmVolume(ev.volume ?? 1, Number(ev.duration || 0));
          break;
        case "voice_play":
          // [ボイス再生]: no lip-sync (isLipSync false), so it stays out of the speaker's mouth flap
          if (ev.voiceUrl) audioMixer.playScriptVoice(ev.voiceId, ev.voiceUrl, ev.volume ?? 1, ev.fadeSec ?? 0);
          break;
        case "bus_snapshot":
          audioMixer.setBusSnapshot(ev.snapshot ?? null);
          break;
        case "se_env":
          seEnvRef.current = ev.seEnv ?? {};
          break;
        case "char_lookat":
          if (c) {
            c.lookAt.applyCommand(
              ev.characterState?.lookAt ?? {
                mode: ev.mode ?? "angle",
                value: ev.value ?? 0,
                duration: ev.duration ?? 0,
              },
              true,
              resolveCharEye
            );
          }
          break;
        case "light_dof":
          // 被写界深度開始 / 終了 at once, 被写界深度変更 over its time
          storyDofRef.current?.set(ev.lighting?.dof, Number(ev.duration || 0), stageNowSecRef.current);
          break;
        case "post_effect":
          // プリセットポストエフェクト開始 / 終了, at once
          storyPostRef.current?.setPreset(ev.lighting?.postEffect);
          break;
        case "light_effect":
          // セピア / モノクロ 開始 / 終了 over their fade
          cameraEffectRef.current?.set(ev.lighting, Number(ev.duration || 0), stageNowSecRef.current);
          break;
        case "light_rotate":
        case "light_color":
          applyLighting(
            ev.lighting ?? {
              ...snap.lighting,
              rotation: ev.rotation ?? snap.lighting.rotation,
              color: ev.color ?? snap.lighting.color,
            }
          );
          break;
      }
    };

    const moments = groupMoments(turn.intraEvents);

    // The part's closing, after its last novel text's tap: on the stage clock from the tap, as a lead-in plays
    let closingPlayed = false;
    const playClosing = () => {
      if (cancelled || closingPlayed) return;
      closingPlayed = true;
      if (closingRef) closingRef.current = null;
      onClosingChangeRef.current?.(true);
      // (the page on screen is this line's, whatever a skipped lead-in left: its [ノベルテキスト削除] empties it)
      setNovelView((v) => (v.cleared ? { ...v, cleared: false } : v));
      for (const { atSec, events } of groupMoments(turn.postEvents ?? [])) {
        scheduleIntraTimer(() => events.forEach((ev) => applyEvent(ev)), atSec * 1000);
      }
    };

    // The line's beat: its voice and text (App, on onStageReady) and its timed events, which with the stage and a
    // line-start fade wait until the voice plays (lineStartSignal): they started at the gate, ahead of the voice by the
    // time its file takes to open (0.06–0.09 s on a laptop, 0.7 s with the CPU slowed 6×, 2026-12-16) and, on a cold
    // load, by the gate's own wait (3.9 s for 103-ep15-part3 line 28 opened directly)
    let lineStarted = false;
    const beginLine = () => {
      if (cancelled || lineStarted) return;
      lineStarted = true;
      lineClockRef.current = { index: turn.index, startedAt: stageNowSecRef.current };
      if (lineStartSignal?.current.onStart === beginLine) lineStartSignal.current.onStart = null;
      if (initialFadeDur > 0.001) {
        applyFade(snap.fade, initialFadeDur);
      }
      setLineHeld(false);
    };
    const startLine = () => {
      setLineHeld(true);
      // Draw one frame immediately so the loaded stage is painted before lifting any cover (a frozen novel picture
      // only on a jump: read in order it changes when the script captures it)
      if (!novelFrozenRef.current || needsCapture) renderOnceRef.current?.();
      onStageReadyRef.current?.(turn);

      // Arm the line's timed intraEvents (held until the line starts)
      for (const { atSec, events } of moments) {
        const settled = settleSpawns(events);
        scheduleIntraTimer(() => settled.forEach((ev) => applyEvent(ev)), Math.max(0, atSec * 1000));
      }
      // (already started when App's line didn't wait for ours: the 3D stage off, or switched back on)
      if (!lineStartSignal || lineStartSignal.current.turn === turn) beginLine();
      else lineStartSignal.current.onStart = beginLine;
      if (closingRef && turn.postEvents?.length) closingRef.current = playClosing;
    };

    // The part's opening: from where the part starts (the builder's initial stage: nothing shown, the camera at
    // (0, 0, -10); black, as the game comes in from its loading screen) its commands run on the stage clock, then
    // line 1 starts. A tap ends it early at line 1's state (the game's tap also skips to the message).
    let openingStarted = false;
    let openingDone = false;
    const endOpening = (skipped: boolean) => {
      if (cancelled || openingDone) return;
      openingDone = true;
      if (openingSkipRef) openingSkipRef.current = null;
      charHoldUntilRef.current.clear();
      if (skipped) {
        for (const task of intraTimersRef.current) {
          if (task.id !== null) window.clearTimeout(task.id);
        }
        intraTimersRef.current = [];
        seekMotions = true; // (the opening's motions seek to the message, not on from where they had got to)
        applySnapshot(() => {});
        if (leadIn) applyFade(snap.fade, 0);
        novelFrozenRef.current = Boolean(snap.novelMode);
        setNovelView({ shown: Boolean(snap.novelMode), fadeSec: 0, cleared: true });
        needsCapture = true;
      } else {
        // The opening's events end at line 1's message; the commands that run with it are only in the line's snapshot
        // (the build folds a line's opening moment into it): in 111 of the 398 parts a motion (103-ep4-part2's wave,
        // started after the message, never played), in 75 an expression change, a few look-ats, turns, camera cuts.
        // (A lead-in's line loaded its snapshot behind the frozen picture already.)
        if (!leadIn) applySnapshot(() => {}, true);
        // only where the opening's own fades end elsewhere than line 1's state (a transition the build skips); a fade
        // still running into line 1 is left to finish
        if (Boolean(lastOpeningFade?.active) !== Boolean(snap.fade?.active)) applyFade(snap.fade, 0);
      }
      onOpeningChangeRef.current?.(false, skipped);
      startLine();
    };
    const startOpening = () => {
      openingStarted = true;
      needsCapture = false;
      if (!leadIn) {
        // covered (in its colour) where the opening's first fade reveals the stage (most open with 暗転_アウト, a few from
        // white); clear where it has none, or first fades to black: 12 openings that play have no fade and open on their
        // first shot (104-ep1-part15 was black under line 1 until 2026-12-16)
        const firstFade = opening.find((ev) => ev.type === "fade");
        const covered = Boolean(firstFade && !firstFade.active);
        applyFade({ active: covered, color: covered ? firstFade!.color ?? "#000000" : "#000000", duration: 0 }, 0);
        applyLighting({ ...snap.lighting, rotation: [0, 0, 0], color: [1, 1, 1] });
        storyDofRef.current?.set({ ...snap.lighting.dof, enabled: false }, 0, stageNowSecRef.current);
        storyPostRef.current?.setPreset(null);
        cameraEffectRef.current?.set(undefined, 0, stageNowSecRef.current);
        applyBackgroundState(null, [0, 0, 50], [1, 1], [0, 0, 0], 0, snap.background.size);
        applyCameraFov(STORY_CAMERA_FOV, 0);
        setCameraTarget([0, 0, -10], [0, 0, 0], 0);
        seEnvRef.current = {}; // (the opening's own [SE環境設定] sets it)
        for (const loaded of charactersRef.current.values()) {
          loaded.rootGroup.visible = false;
          resetMotionSe(loaded, true); // (not on stage yet: silent until the opening starts her motion)
          // the snapshot's motions (started under the cover) start again where the game starts them: in the opening,
          // or with line 1 at its end (a motion requested again with the same key would otherwise run on from now)
          loaded.requestedMotion = null;
        }
        for (const prop of propsRef.current.values()) prop.group.visible = false;
        storyStillRef.current?.set(null);
        storyMovieRef.current?.set(null);
        novelFrozenRef.current = false;
        setNovelView({ shown: false, fadeSec: 0, cleared: false });
        renderOnceRef.current?.();
      }
      for (const [name, atSec] of leadInCharStart) charHoldUntilRef.current.set(name, stageNowSecRef.current + atSec);
      if (openingSkipRef) openingSkipRef.current = () => endOpening(true);
      onOpeningChangeRef.current?.(true, false);
      // (an event waiting on a character still loading is dropped if the opening has ended by then)
      const alive = () => !openingDone;
      for (const { atSec, events } of groupMoments(opening)) {
        const run = leadIn ? events.filter((ev) => !STAGE_EVENT.test(ev.type)) : settleSpawns(events);
        if (run.length) scheduleIntraTimer(() => run.forEach((ev) => applyEvent(ev, alive)), atSec * 1000);
      }
      scheduleIntraTimer(() => endOpening(false), openingSec * 1000);
    };

    let gateSettled = false;
    const onGateReady = (timedOut: boolean) => {
      if (cancelled || gateSettled) return;
      gateSettled = true;
      firstGateDoneRef.current = true;
      releaseGlbs?.(); // (the hold is for the gate: in by now, or it gave up)
      // (before its opening: the part's set from line 1's shot, which the opening's walk-ons come into)
      if (reseatOrbitRef.current) {
        reseatOrbitRef.current = false;
        if (cameraModeRef.current === "orbit") seatOrbit();
      }
      for (const c of hiddenLoads) loadHidden(c, arrivedInOrder);
      // the line's members' textures get their top mip level now (a lo GLB's: deferredMip0.ts); members whose model is
      // still coming (a timed-out gate, the hidden loads) get theirs as they arrive (syncCharacter, topMipsOpenRef)
      topMipsOpenRef.current = true;
      for (const name of Object.keys(snap.characters)) {
        void charactersRef.current.get(name)?.modelScene.userData.__upgradeMip0?.().catch(() => {});
      }
      // and the props on stage, set pieces and held ones (loadPropModel; a prop loaded later gets its own as it comes)
      const propGroups = [...propsRef.current.values()].map((p) => p.group);
      for (const c of charactersRef.current.values()) for (const held of c.items.values()) propGroups.push(held.group);
      for (const group of propGroups) group.traverse((o) => void o.userData.__upgradeMip0?.().catch(() => {}));
      onLoadProgressRef.current?.(null);
      if (playsOpening && !timedOut) {
        setLineHeld(false);
        startOpening();
      } else {
        // an opening over a stage still loading would show nothing: line 1 opens at its message instead (App puts
        // back the line's sound, which it held for the opening)
        charHoldUntilRef.current.clear();
        if (playsOpening) {
          applyFade(snap.fade, 0);
          onOpeningChangeRef.current?.(false, true);
          needsCapture = true;
        }
        startLine();
      }
    };

    const gateTimeoutMs = firstGateDoneRef.current ? 5000 : 15000;
    const gateSafetyTimer = window.setTimeout(() => onGateReady(true), gateTimeoutMs);
    void Promise.allSettled(trackedTasks.map((t) => t.promise)).then(() => {
      window.clearTimeout(gateSafetyTimer);
      onGateReady(false);
    });

    return () => {
      cancelled = true;
      navigationGenRef.current++;
      releaseGlbs?.(); // (another line's stage doesn't wait for this one's music)
      if (lineStartSignal?.current.onStart === beginLine) lineStartSignal.current.onStart = null;
      if (closingRef?.current === playClosing) closingRef.current = null;
      if (closingPlayed) onClosingChangeRef.current?.(false);
      capturePoseUndoRef.current?.();
      capturePoseUndoRef.current = null;
      charHoldUntilRef.current.clear();
      // a turn change or 3D toggle mid-opening: App learns it ended (its turn effect syncs the next turn's sound)
      if (openingStarted && !openingDone) {
        openingDone = true;
        if (openingSkipRef) openingSkipRef.current = null;
        onOpeningChangeRef.current?.(false, false);
      }
      window.clearTimeout(gateSafetyTimer);
      // (a timer hold, a movie buffering, stops the events but not the stage clock)
      if (lineClockRef.current?.index === turn.index) {
        lineClockRef.current.eventsPending = intraTimersRef.current.some((task) => !task.done);
      }
      for (const task of intraTimersRef.current) {
        if (task.id !== null) window.clearTimeout(task.id);
      }
      intraTimersRef.current = [];
      setLineHeld(false);
    };
  }, [turn, enable3D]);

  return (
    <div
      className="relative w-full h-full select-none cursor-pointer overflow-hidden"
      onPointerDown={(e) => {
        // (a second finger: a pinch, not a tap)
        tapStartRef.current = e.isPrimary ? { x: e.clientX, y: e.clientY } : null;
      }}
      onClick={(e) => {
        // in orbit view a drag turns the camera: only a tap advances
        const start = tapStartRef.current;
        if (cameraMode === "orbit" && (!start || Math.hypot(e.clientX - start.x, e.clientY - start.y) > TAP_SLOP_PX)) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const id = Date.now() + Math.random();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        setRipples((prev) => [...prev.slice(-4), { id, x, y }]);
        window.setTimeout(() => {
          setRipples((prev) => prev.filter((r) => r.id !== id));
        }, 550);
        onAdvance();
      }}
    >
      <div ref={mountRef} className="w-full h-full" />
      {/* [動画表示]: full screen over the 3D view, under the fade (the game's Video Player under its TransitionLayer) */}
      <video
        ref={movieElRef}
        aria-hidden="true"
        playsInline
        className="pointer-events-none absolute inset-0 w-full h-full bg-black object-contain"
        style={{ display: "none" }}
      />
      {/* the novel view (NovelView): a black Image at alpha 0.502 with the page on it, over the picture and under the
          fades (StoryTransitionWindow draws TransitionLayer after Novel); ShowAsync / HideAsync fade it */}
      {renderNovelPage && (
        <div
          aria-hidden={!novelView.shown}
          className="novel-view pointer-events-none absolute inset-0"
          style={{ opacity: novelView.shown ? 1 : 0, transition: `opacity ${novelView.fadeSec}s linear` }}
        >
          {renderNovelPage({ cleared: novelView.cleared })}
        </div>
      )}
      {ripples.map((r) => (
        <span
          key={r.id}
          aria-hidden="true"
          className="cleista-tap-ripple pointer-events-none"
          style={{ left: r.x, top: r.y }}
        />
      ))}
    </div>
  );
};
