/**
 * The site's Project Sekai MV format, "pjsk-mv/1" (scripts/pjsk_mv_package.py, docs/pjsk-mv.md): exported from the
 * game's own bundles, under pjsk/mv/<id>/ in the bucket. Unity axes throughout the binary files.
 */

/** A Unity TimelineClip: clip time = (t − start) · timeScale + clipIn; pre/post: Unity's extrapolation (1 = hold). */
export interface TimelineClip {
  clip: string;
  start: number;
  clipIn: number;
  timeScale: number;
  duration: number;
  pre: number;
  post: number;
}

export interface MvTrack {
  /** Character<n>'s n: the position (MusicVideoData.characterInfos[n]) */
  position: number;
  /** Character<n>_Female / _Male: played for a dancer of that gender; null: for anyone */
  variant: "female" | "male" | null;
  kind: "motion" | "face" | "mixed";
  clips: TimelineClip[];
}

export interface MvPosition {
  id: number;
  /** Sekai.Core.ModelPrefabType: 0 standing, 1 sitting, 2 guitar */
  prefabType: number;
  isHeelOffset: number;
  defaultHeelOffset: number;
  /** Sekai.Core.MotionType: 0 single, 1 by gender, 2 per character, 3 both */
  motionType: number;
  uniqueCharacterIds: number[];
}

export interface MvVocal {
  id: number;
  type: string;
  assetbundleName: string;
  /** the singers that are game characters (ids; outside characters such as GUMI aren't here) */
  characters: number[];
  /** every singer's English name, outside characters too (pjsk_mv_package.py; files packaged before 2026-12-20 lack it) */
  singers?: string[];
  /** the game's label, e.g. "VIRTUAL SINGER ver." */
  caption?: string | null;
}

/** A camera clip's length; `off`: [first, last] frame of each run where the camera doesn't draw (KILLER's sub camera's
 * Camera disabled or its GameObject inactive) */
export interface CameraClipInfo {
  frames: number;
  fps: number;
  off?: [number, number][];
}

export interface MvJson {
  format: "pjsk-mv/1";
  id: number;
  name: string;
  title: string | null;
  fillerSec: number | null;
  duration: number;
  positions: MvPosition[];
  tracks: MvTrack[];
  /** per position (key: its index), the [start, end] spans its dancer isn't drawn (the CharacterMeshOffTracks; files
   * packaged before 2026-12-21 lack it) */
  meshOff?: Record<string, [number, number][]>;
  /**
   * track: the MainCamera's clips; subTrack: the SubCamera's (what the stage's monitors show; the picture itself in MVs
   * whose main camera is one parked frame, 0212 and 0325). Both clips' files have the same layout.
   */
  camera: {
    track: TimelineClip[]; subTrack?: TimelineClip[]; clips: Record<string, CameraClipInfo>;
    /** the sub camera's render target [width, height] (cameraInfo's custom size, else the game's 256 x 128) */
    subTarget?: [number, number];
  };
  /** still: a layer (no joint moves 5 cm, e.g. a bone-scale clip on a second Character track), not a dance */
  motions: Record<string, { frames: number; fps: number; still: boolean }>;
  faces: Record<string, { frames: number; fps: number; shapes: string[] }>;
  vocals: MvVocal[];
  cutin: { parent: number | null; children: number[] };
}

/** A dance: per frame 21 floats (bodyPosition per humanScale, bodyRotation, Position pos+rot, PositionOffset pos+rot) and 95 muscles. */
export interface MotionClip {
  frames: number;
  fps: number;
  body: Float32Array;
  muscles: Float32Array;
}

/** Face weights 0–1 per listed shape and frame. */
export interface FaceClip {
  frames: number;
  fps: number;
  shapes: string[];
  data: Uint8Array;
}

/**
 * Per frame: the camera's position xyz, rotation xyzw, vertical FOV in degrees (at 16:9 from a parameter node, or a
 * Camera's own field of view), focus distance (NaN where the clip has none).
 */
export interface CameraClip {
  frames: number;
  fps: number;
  data: Float32Array;
}
