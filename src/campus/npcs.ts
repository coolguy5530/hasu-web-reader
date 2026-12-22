import { assetUrl } from "../remoteAssets";

/**
 * The members met on the campus and what they say (public/data/campus/npcs.json, scripts/make_campus_npcs.py): The
 * Buds' eight performers, each in the part of the campus the story has her speak in most, saying her own story lines
 * from there.
 */
/** A line: Japanese, English (the reader's, or null), and the story motion she makes on it (or null). */
export type CampusLine = [string, string | null, string | null];
export interface CampusTalk {
  /** The part (an index into parts) and its line number, for the reader's `?line=`. */
  p: number;
  l: number;
  lines: CampusLine[];
}
export interface CampusNpc {
  cid: number;
  /** Her name in English (The Buds' index) and as the story's message window writes it (花帆). */
  name: string;
  ja: string;
  zone: string;
  /** Where she stands (x, the floor's height y, z in the stage's space; the nearest open spot to it is found at load). */
  at: [number, number, number];
  /** Facing, degrees about y (0 = +z). */
  yaw: number;
  /** The story motion she stands in. */
  idle: string;
  talks: CampusTalk[];
}
export interface CampusData {
  live: string;
  zones: { id: string; ja: string; en: string }[];
  /** [slug, label] per part the talks come from. */
  parts: [string, string][];
  npcs: CampusNpc[];
}

export async function loadCampusData(): Promise<CampusData> {
  const res = await fetch(`${import.meta.env.BASE_URL}data/campus/npcs.json`);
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

/** Which of her talks comes next (kept per browser, so coming back to her goes on where you left off). */
export function nextTalk(npc: CampusNpc): CampusTalk | null {
  if (!npc.talks.length) return null;
  const key = `campus.talk.${npc.cid}`;
  let i = 0;
  try {
    i = Number(localStorage.getItem(key) ?? 0) || 0;
    localStorage.setItem(key, String((i + 1) % npc.talks.length));
  } catch {
    // (no storage: always the first)
  }
  return npc.talks[i % npc.talks.length];
}
