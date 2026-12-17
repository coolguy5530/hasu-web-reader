/**
 * Fes×LIVE karaoke lyrics: live/<id>/karaoke.json (scripts/karaoke_align.py).
 *
 * Times are archive-video seconds on the audio.m4a clock, matching subs.json and index.json.
 * Separates inert leading/trailing punctuation (`pre`/`post`) from timed surface runs (`k`) and
 * mora-level phonetic atoms (`m: [{t, d, y?, r}]`), so Kana (Kanji + Furigana) and Romaji modes
 * render from a single timing source of truth.
 */

export interface KaraokeMora {
  /** Start time (seconds on audio.m4a clock). */
  t: number;
  /** Duration (seconds). */
  d: number;
  /** Kana furigana for this mora (present when run `k` contains kanji). */
  y?: string;
  /** Hepburn romaji for this mora. */
  r: string;
}

export interface KaraokeRun {
  /** Timed surface text (kanji, kana, or English lyric word). */
  k: string;
  /** Inert leading punctuation / quotes (never distorts syllable wipe timing). */
  pre?: string;
  /** Inert trailing punctuation / spaces. */
  post?: string;
  /** True when Romaji mode should insert a word-boundary space after this run. */
  rSpace?: boolean;
  /** Optional singer override for mid-line handoffs. */
  c?: number[];
  /** Timed morae / syllables inside this run. */
  m?: KaraokeMora[];
}

export interface KaraokeLine {
  /** Display window start (seconds, includes ~0.40 s lead-in). */
  s: number;
  /** Display window end (seconds, includes ~0.35 s lead-out). */
  e: number;
  /** Default singer character IDs for this line; [] = full group / unison. */
  c: number[];
  /** Visual role: 0 (default) = lead vocal, 1 = overlapping harmony / ad-lib, 2 = call & response. */
  role?: 0 | 1 | 2;
  /** Ordered runs making up this line. */
  runs: KaraokeRun[];
}

export interface KaraokeSong {
  songId?: number;
  titleJa: string;
  titleEn: string;
  start: number;
  end: number;
  /** Optional fine-tuning offset in seconds (default 0). */
  offset?: number;
  lines: KaraokeLine[];
}

export interface KaraokeFile {
  version: number;
  source: { aligner?: string; verified?: boolean };
  songs: KaraokeSong[];
}

export type KaraokeMode = "off" | "kana" | "romaji";

export const KARAOKE_MODES: { value: KaraokeMode; label: string }[] = [
  { value: "kana", label: "Kana (Kanji + Furigana)" },
  { value: "romaji", label: "Romaji" },
  { value: "off", label: "Off" },
];

export const KARAOKE_MODE_STORAGE_KEY = "live-viewer:karaoke-mode";
export const KARAOKE_LAST_STORAGE_KEY = "live-viewer:karaoke-last";

export function lastKaraokeMode(): Exclude<KaraokeMode, "off"> {
  const saved = typeof localStorage !== "undefined" ? localStorage.getItem(KARAOKE_LAST_STORAGE_KEY) : null;
  return saved === "romaji" ? "romaji" : "kana";
}

export async function loadKaraoke(url: string): Promise<KaraokeFile> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`karaoke.json: HTTP ${r.status}`);
  const data = (await r.json()) as KaraokeFile;
  data.songs.sort((a, b) => a.start - b.start);
  for (const song of data.songs) {
    song.lines.sort((a, b) => a.s - b.s);
  }
  return data;
}

/** Smooth 0..1 wipe progress for a single timed mora at time `t`. */
export function moraProgress(t: number, start: number, dur: number): number {
  if (t <= start) return 0;
  if (dur <= 0 || t >= start + dur) return 1;
  return (t - start) / dur;
}

/**
 * Smooth 0..1 wipe progress across a whole surface run (e.g. a multi-mora kanji like `夢` -> `ゆ`+`め`),
 * weighted evenly per mora so the kanji fill stays synchronized with its furigana morae above.
 */
export function runProgress(t: number, run: KaraokeRun): number {
  const ms = run.m;
  if (!ms || ms.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < ms.length; i++) {
    sum += moraProgress(t, ms[i].t, ms[i].d);
  }
  return sum / ms.length;
}

/** Convert full-width Japanese punctuation into clean English/ASCII punctuation for Romaji mode. */
export function formatRomajiPunct(s: string | undefined, hasNextRun = false): string {
  if (!s) return "";
  let out = s
    .replace(/\u3000/g, " ")
    .replace(/。/g, ".")
    .replace(/、/g, ",")
    .replace(/！/g, "!")
    .replace(/？/g, "?")
    .replace(/…|‥/g, "...")
    .replace(/[「『“”」』]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/（/g, "(")
    .replace(/）/g, ")")
    .replace(/[【［〈《]/g, "[")
    .replace(/[】］〉》]/g, "]")
    .replace(/[～〜]/g, "~")
    .replace(/[―—]/g, "-")
    .replace(/・/g, " ")
    .replace(/：/g, ":")
    .replace(/；/g, ";")
    // Any remaining full-width ASCII variants (FF01..FF5E) -> half-width ASCII
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
  // Ensure clean space after sentence/clause punctuation when another run follows
  if (hasNextRun && /[.,!?;:]$/.test(out)) {
    out += " ";
  }
  return out;
}

/** Plain text summary of a karaoke line (for accessibility / sr-only mirror). */
export function karaokeLineText(line: KaraokeLine, mode: Exclude<KaraokeMode, "off">): string {
  if (mode === "romaji") {
    return line.runs
      .map((r, i) => {
        const hasNext = i + 1 < line.runs.length;
        const pre = formatRomajiPunct(r.pre);
        const post = formatRomajiPunct(r.post, hasNext);
        const core = r.m ? r.m.map((m) => m.r).join("") : formatRomajiPunct(r.k, hasNext);
        const needSpace = r.rSpace && hasNext && !post.endsWith(" ");
        return `${pre}${core}${post}${needSpace ? " " : ""}`;
      })
      .join("")
      .replace(/ {2,}/g, " ")
      .trim();
  }
  return line.runs.map((r) => `${r.pre ?? ""}${r.k}${r.post ?? ""}`).join("");
}

export interface KaraokeSlot {
  line: KaraokeLine;
  /** Song-relative time `t - (song.offset ?? 0)` to evaluate mora wipes against. */
  evalTime: number;
  kind: "active" | "preview" | "harmony";
  /** 0..1 fade multiplier (handles smooth 160 ms fade-in / fade-out and dimmed preview). */
  opacity: number;
}

export interface KaraokeDisplayState {
  /** Upper row (Slot 0) in the subtle 2-line alternating layout. */
  top: KaraokeSlot | null;
  /** Lower row (Slot 1) in the subtle 2-line alternating layout. */
  bottom: KaraokeSlot | null;
  /** Stable key identifying which lines occupy the slots (for sr-only updates). */
  activeText: string;
}

const FADE_S = 0.16;
/** Maximum gap (seconds) after the active line before hiding the upcoming preview line. */
const PREVIEW_MAX_GAP_S = 3.5;
/** Gentle anticipation window (seconds) before a phrase begins after silence/instrumental. */
const PREVIEW_BEFORE_FIRST_S = 1.2;
const PREVIEW_OPACITY = 0.46;

function lineFade(t: number, s: number, e: number): number {
  const fin = Math.min(1, Math.max(0, (t - s) / FADE_S));
  const fout = Math.min(1, Math.max(0, (e - t) / FADE_S));
  return Math.min(fin, fout);
}

function findSong(songs: KaraokeSong[], t: number): KaraokeSong | null {
  let lo = 0;
  let hi = songs.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const s = songs[mid];
    if (t < s.start - 5) hi = mid - 1;
    else if (t > s.end + 5) lo = mid + 1;
    else return s;
  }
  return null;
}

const roleCache = new WeakMap<KaraokeSong, { leads: KaraokeLine[]; harmonies: KaraokeLine[] }>();

/** A song's lead lines and its harmony / call-and-response lines, split once per song. */
function splitRoles(song: KaraokeSong): { leads: KaraokeLine[]; harmonies: KaraokeLine[] } {
  let r = roleCache.get(song);
  if (!r) {
    r = { leads: [], harmonies: [] };
    for (const line of song.lines) (line.role === 1 || line.role === 2 ? r.harmonies : r.leads).push(line);
    roleCache.set(song, r);
  }
  return r;
}

/**
 * Compute the 2-slot alternating karaoke display state at time `t`.
 *
 * Lead lines alternate cleanly between `top` (even index) and `bottom` (odd index) so text never
 * jumps vertically. While the active slot sweeps at full brightness, the opposite slot softly
 * previews the upcoming line at dimmed opacity when it begins within `PREVIEW_MAX_GAP_S` (leaving
 * the preview empty before instrumental breaks). An overlapping harmony line (`role === 1`)
 * temporarily takes the opposite slot at higher opacity.
 */
export function activeKaraokeState(
  file: KaraokeFile,
  t: number,
  mode: KaraokeMode,
  allowPreview = true,
): KaraokeDisplayState {
  if (mode === "off" || !file.songs.length) {
    return { top: null, bottom: null, activeText: "" };
  }
  const song = findSong(file.songs, t);
  if (!song || !song.lines.length) {
    return { top: null, bottom: null, activeText: "" };
  }

  const et = t - (song.offset ?? 0);
  const { leads, harmonies } = splitRoles(song);

  // The active lead line (the earliest that has started and not ended) and the next one to start; lines
  // alternate slots by index, so a following line whose lead-in overlaps this one's lead-out wipes in the
  // other slot at the same time
  let leadIdx = -1;
  let nextIdx = -1;
  for (let i = 0; i < leads.length; i++) {
    const l = leads[i];
    if (l.s > et) {
      nextIdx = i;
      break;
    }
    if (l.e > et && leadIdx === -1) leadIdx = i;
  }
  const following = leadIdx !== -1 ? leads[leadIdx + 1] : undefined;
  const overlap = following && following.s <= et && following.e > et ? following : null;

  let harmony: KaraokeLine | null = null;
  for (let i = 0; i < harmonies.length; i++) {
    const h = harmonies[i];
    if (h.s <= et && h.e > et) {
      harmony = h;
      break;
    }
  }

  let top: KaraokeSlot | null = null;
  let bottom: KaraokeSlot | null = null;
  let activeText = "";

  if (leadIdx !== -1) {
    const activeLine = leads[leadIdx];
    const activeSlot: KaraokeSlot = {
      line: activeLine,
      evalTime: et,
      kind: "active",
      opacity: lineFade(et, activeLine.s, activeLine.e),
    };
    const isTop = leadIdx % 2 === 0;
    if (isTop) top = activeSlot;
    else bottom = activeSlot;
    activeText = karaokeLineText(activeLine, mode);

    if (overlap) {
      const oSlot: KaraokeSlot = { line: overlap, evalTime: et, kind: "active", opacity: lineFade(et, overlap.s, overlap.e) };
      if (isTop) bottom = oSlot;
      else top = oSlot;
    } else if (harmony) {
      const hSlot: KaraokeSlot = {
        line: harmony,
        evalTime: et,
        kind: "harmony",
        opacity: 0.9 * lineFade(et, harmony.s, harmony.e),
      };
      if (isTop) bottom = hSlot;
      else top = hSlot;
    } else if (allowPreview && leadIdx + 1 < leads.length) {
      const nxt = leads[leadIdx + 1];
      const gap = nxt.s - activeLine.e;
      if (gap <= PREVIEW_MAX_GAP_S) {
        // Gentle cross-fade in once the current line is underway
        const pFade = Math.min(1, Math.max(0, (et - activeLine.s) / 0.25));
        const pSlot: KaraokeSlot = {
          line: nxt,
          evalTime: et,
          kind: "preview",
          opacity: PREVIEW_OPACITY * pFade,
        };
        if (isTop) bottom = pSlot;
        else top = pSlot;
      }
    }
  } else if (harmony) {
    top = {
      line: harmony,
      evalTime: et,
      kind: "harmony",
      opacity: 0.9 * lineFade(et, harmony.s, harmony.e),
    };
    activeText = karaokeLineText(harmony, mode);
  } else if (allowPreview && nextIdx !== -1) {
    // Gentle anticipation right before a verse starts after silence/instrumental
    const nxt = leads[nextIdx];
    const dt = nxt.s - et;
    if (dt > 0 && dt <= PREVIEW_BEFORE_FIRST_S) {
      const pFade = Math.min(1, (PREVIEW_BEFORE_FIRST_S - dt) / 0.25);
      const pSlot: KaraokeSlot = {
        line: nxt,
        evalTime: et,
        kind: "preview",
        opacity: PREVIEW_OPACITY * pFade,
      };
      if (nextIdx % 2 === 0) top = pSlot;
      else bottom = pSlot;
    }
  }

  return { top, bottom, activeText };
}
