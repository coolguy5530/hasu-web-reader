import { assetUrl } from "../remoteAssets";

/**
 * The members met on the campus and what they say (public/data/campus/npcs.json and npcs-<cid>.json,
 * made by coolguy5530/hasu-campus's tools/make_campus_npcs.py and copied here): The Buds' eight performers, each in the part of the campus the story has her speak in
 * most. When you play one of the eight, npcs-<cid>.json gives real exchanges between you and her from the story;
 * anyone else falls back to npcs.json (her own lines from her zone).
 */
/**
 * A member's timed command during a line, at t s from its start: a motion [t, "m", motion, playType, immediate (0/1),
 * normalizedTime, breathing or null], an expression [t, "e", expression, transition s or -1], the mouth flapping
 * without a voice [t, "l", s, interval s] ([キャラ口パク開始]), a blush [t, "bl", level, fade s] ([顔紅潮操作]) or tears
 * [t, "tr", store, flow] ([涙再生], [全涙停止], [流涙停止]: TearsHandler's levels).
 */
export type CampusEvent =
  | [number, "m", string, number, number, number | null, number | null]
  | [number, "e", string, number]
  | [number, "l", number, number]
  | [number, "bl", number, number]
  | [number, "tr", number, number];
/**
 * What the story has a member doing on a line (hasu-campus's make_campus_npcs.py line_cues), from its snapshot as the
 * message appears: her motion `m` (playType `p` where it isn't 2; `s` 1 where it starts on this line, `n` its normalized
 * time where that was 即時再生, else `t` how long it has run, where known; `b` the breathing weight where given), her
 * expression `e` (transition `et` where given; `ec` an EmotionData that isn't her usual, which no line has), her blush
 * `bl` [level, fade s] and tears `tr` [store, flow, her latest expressions] where she has them (#128), and `ev` her
 * commands during the line. Only for members shown at the line's start (a hidden one's cue has only `ev`).
 */
export interface CampusCue {
  m?: string;
  p?: number;
  s?: 1;
  n?: number;
  t?: number;
  b?: number;
  e?: string;
  et?: number;
  ec?: string;
  bl?: [number, number];
  tr?: [number, number, string[]];
  ev?: CampusEvent[];
}
type Vec3 = [number, number, number];
/** A depth of field: [focus m, focal length mm, aperture], or 0 where it's off. */
type CampusDof = Vec3 | 0;
/**
 * A shot's command during a line, at t s from its start: a camera move [t, "m", position, s, easing] or turn
 * [t, "r", Euler degrees, s, easing] (easing 1 Linear, else OutQuad), each followed by [from or null, elapsed s] where
 * the game seeks into it; a zoom [t, "z", fov, s, linear 0/1]; a depth-of-field change [t, "d", dof, s]; a walk
 * character turning [t, "t", cid, yaw degrees] (キャラ向き変更).
 */
export type CampusShotEvent =
  | [number, "m" | "r", Vec3, number, number]
  | [number, "m" | "r", Vec3, number, number, Vec3 | null, number]
  | [number, "z", number, number, number]
  | [number, "d", CampusDof, number]
  | [number, "t", number, number];
/**
 * A line's story camera (make_campus_npcs.py line_shot), in the story's own space (Unity's, as the scripts give it, not
 * the stage's): `c` the camera as the message appears [x, y, z, Euler x, y, z (degrees), vertical fov], `p` where each
 * walk character shown stands and faces by cid [x, y, z, yaw degrees], `d` the depth of field, `ev` its commands during
 * the line.
 */
export interface CampusShot {
  c: [number, number, number, number, number, number, number];
  p?: Record<string, [number, number, number, number]>;
  d: CampusDof;
  ev?: CampusShotEvent[];
}
/**
 * A line: Japanese, English (the reader's, or null), the story motion on it (or null), the speaker's cid (absent in
 * older files), each member's staging on it by cid, its voice (the clip's id, or [id, start, end] in seconds for the
 * part of a shared recording, end null: to the clip's end; null where a shot follows and it has none) and its shot.
 * talkStaging.ts plays the cues and the voice.
 */
export type CampusLine = [
  string,
  string | null,
  string | null,
  number?,
  Record<string, CampusCue>?,
  (string | [string, number, number | null] | null)?,
  CampusShot?,
];
export interface CampusTalk {
  /** The part (an index into parts) and its line number, for the reader's `?line=`. */
  p: number;
  l: number;
  lines: CampusLine[];
  /** The outdoor campus place its lines are at in the story (gate, front, courtyard, hall2, gym, cafeteria), if one. */
  at?: CampusPlace;
}
/** The outdoor campus places a talk can be at in the story (make_campus_npcs.py PLACES). */
export type CampusPlace = "gate" | "front" | "courtyard" | "hall2" | "gym" | "cafeteria";
/** What a minigame's host offers on her talk's last line (CampusHud.Offer, M10e): the Start pill's words and what it does. */
export interface TalkOffer {
  label: string;
  accept: () => void;
}
export interface CampusNpc {
  cid: number;
  /** Her name in English (The Buds' index) and as the story's message window writes it (花帆). */
  name: string;
  ja: string;
  zone: string;
  /**
   * Where she stands (x, the floor's height y, z in the stage's space, glTF's; the nearest open spot to it is found at
   * load). The Unity walk's space is this with x negated (and yaw negated): its CampusSchedule's constants are in it.
   */
  at: [number, number, number];
  /** Facing, degrees about y (0 = +z). */
  yaw: number;
  /** The story motion she stands in. */
  idle: string;
  talks: CampusTalk[];
  /**
   * In npcs-<cid>.json: her exchanges with that file's player character, either one speaking first, up to two at each
   * campus place (`at` always set), for when the two of them meet there (the Unity walk's CampusTalks.LoadPairExchange,
   * with her talks marked `at` that place after them). Their `p` index into the same file's parts. Empty where the pair
   * has none at a campus place; absent in npcs.json and on the file's own player character.
   */
  meet?: CampusTalk[];
}
export interface CampusData {
  live: string;
  /** Which player character these talks are for (in npcs-<cid>.json; absent in the default npcs.json). */
  as?: number;
  /** That player character's name as the story's window writes it (花帆), for her own lines. */
  asJa?: string;
  zones: { id: string; ja: string; en: string }[];
  /** [slug, label] per part the talks come from. */
  parts: [string, string][];
  npcs: CampusNpc[];
}

/** The characters with a per-player file (npcs-<cid>.json): The Buds' eight performers. Anyone else goes straight to npcs.json. */
const PER_PLAYER = new Set([1031, 1032, 1033, 1041, 1042, 1043, 1051, 1052]);

export async function loadCampusData(cid?: number): Promise<CampusData> {
  const base = `${import.meta.env.BASE_URL}data/campus`;
  if (cid && PER_PLAYER.has(cid)) {
    try {
      const res = await fetch(`${base}/npcs-${cid}.json`);
      if (res.ok) {
        const d = (await res.json()) as CampusData;
        if (Array.isArray(d?.npcs)) return d;
      }
    } catch {
      // (a failed request on a patchy link, an HTML fallback or a corrupt file: npcs.json instead)
    }
  }
  const res = await fetch(`${base}/npcs.json`);
  if (!res.ok) throw new Error(`campus/npcs.json: ${res.status}`);
  return (await res.json()) as CampusData;
}

/** The costume a member wears on the campus: her winter uniform with loafers (制服(冬)_ローファー, series 1006). */
export function campusCostume(cid: number): string {
  // Kozue's and Sayaka's are hairstyle 02 (their 01 has no loafer version); everyone else's 01
  const hair = cid === 1021 || cid === 1032 ? "02" : "01";
  return `3d_costume_1006${cid}${hair}`;
}

/** The story's little face icon of a member (charamini_icon_face_sd), for the minimap. */
export const faceIconUrl = (cid: number) => assetUrl(`/assets/assets/charaicon/charamini_icon_face_sd_${cid}_01.webp`);

/** The reader at a talk's first line. */
export function readerLink(data: CampusData, talk: CampusTalk): string {
  const slug = data.parts[talk.p]?.[0];
  return `${import.meta.env.BASE_URL}?story=${encodeURIComponent(slug)}&line=${talk.l}`;
}

/** Which of her talks comes next (kept per browser and player character, so coming back goes on where you left off). */
export function nextTalk(npc: CampusNpc, as?: number): CampusTalk | null {
  if (!npc.talks.length) return null;
  const key = as ? `campus.talk.${as}.${npc.cid}` : `campus.talk.${npc.cid}`;
  let i = 0;
  try {
    i = Number(localStorage.getItem(key) ?? 0) || 0;
    localStorage.setItem(key, String((i + 1) % npc.talks.length));
  } catch {
    // (no storage: always the first)
  }
  return npc.talks[i % npc.talks.length];
}
