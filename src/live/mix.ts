/**
 * Fes×LIVE calls: the audience MIX, 口上 and calls fan guides place in a song (mixData.ts), timed against the live's
 * karaoke.json (karaoke.ts). The guides are for real lives, not these broadcasts: a practice overlay, not a record of
 * what this audience did (docs/live-viewer.md, "Calls").
 *
 * The guides place a chant by section and lyric ("after ビーム", "the 2nd interlude"), never by time, so each placement
 * names a lyric cue and is resolved per performance: gaps come from the sung morae (a line's `s`/`e` window often runs
 * into the next line), and a chant's rows wipe evenly across its window (no beat grid: the game's rhythm charts, which
 * have the BPM, don't decode yet).
 */
import type { KaraokeFile, KaraokeLine, KaraokeMode, KaraokeSong } from "./karaoke";

export type MixTier = "mainstream" | "established" | "hardcore";
export type MixLayer = "mix" | "call";

/** One shouted row: kana and romaji with the same number of space-separated tokens (each token wipes in turn). */
export interface MixRow {
  ja: string;
  romaji: string;
  /** Beats per token, or a list for a token said in parts: each positive part fills an equal share of the token's width
   *  over its beats (ジャー|ジャー held: [1, 2]; こん|ごう|さん: [1, 1, 1]), a negative one is a rest with the token said
   *  ([1, -1]: a beat, then a beat's rest). A chant whose rows (and lead-in) all have them is counted in beats in a song
   *  with a `bpm`: in a gap it ends on the next sung line, its lead-in just before it; over sung lines it ends at its
   *  window's end. */
  beats?: (number | number[])[];
  /** Beats of rest before the row's first token (counted rows): the MIX's words fall on beats 2 and 4. */
  rest?: number;
}

/** A chant fans use in many songs (MIXDEX's codex is the model: paired kana/romaji rows). */
export interface MixDef {
  nameJa: string;
  nameEn: string;
  /** Shouted in the moments before the chant proper (うりゃおい×4 👏 しゃー行くぞ). */
  leadIn?: MixRow;
  rows: MixRow[];
}

/** A moment in a song: the `nth` sung line containing `line` (1-based), or a word in it. */
export interface MixPoint {
  line: string;
  nth?: number;
  /** A word in that line: the edge is the word's, not the line's. */
  word?: string;
  /** start / end of the line (or word), `last` = its last syllable's start, `next` = the next sung line's start. */
  edge?: "start" | "end" | "last" | "next";
}

export type MixAnchor =
  /** From the song's start to the first sung line. */
  | { intro: true }
  /** From the last sung line to the song's end; with `after`, only in a performance that sings a line containing it (one
   *  cut short, as fes-20251031's first Dream Believers, gets no outro). */
  | { outro: true; after?: string }
  /** The instrumental gap after the nth sung line containing the cue. `barLine`: where a counted chant ends instead of
   *  the next line's first syllable, as a word of that line and beats from it (Dream Believers: 4 beats before 舞, since
   *  the alignment of the syllables before 舞 wanders by up to a bar). */
  | { gapAfter: string; nth?: number; barLine?: { word: string; beats: number } }
  | { from: MixPoint; to: MixPoint }
  /** A moment (give the placement a `dur`): a call between two words. */
  | { at: MixPoint }
  /** Every sung occurrence of a word (or the nth): a call shouted on it, as ズッキュン. */
  | { word: string; nth?: number };

export interface MixPlacement {
  /** The guides' section label (1in, 2A, 落ちサビ…). */
  section: string;
  anchor: MixAnchor;
  /** A MixDef slug (mixData.ts's MIX_DEFS), or `rows` for a song's own chant. */
  mix?: string;
  rows?: MixRow[];
  nameJa?: string;
  nameEn?: string;
  /** Replaces the MixDef's lead-in; null for none. */
  leadIn?: MixRow | null;
  layer: MixLayer;
  tier: MixTier;
  /** Placements sharing a slot are alternatives: the highest tier allowed wins (then the first listed). */
  slot?: string;
  /** Only in performances whose title contains this (104期NEW…). */
  version?: string;
  /** Seconds from the window's start (a short call in a longer gap, or after an `at`). */
  dur?: number;
  sources: string[];
}

export interface SongMix {
  titleJa: string;
  /** placements; no-call / ura-only (offbeat claps only): a note at the start; unknown: no guide found, nothing shown. */
  state: "placements" | "no-call" | "ura-only" | "unknown";
  /** Placements apply only to performances whose title contains this. */
  version?: string;
  /** Tempo from the game's rhythm-game chart (`rhythmgame_chart_<musicId>`'s `Bpms`), for chants counted in beats. Only
   *  the tempo: the beats are counted from the sung line a chant leads into, since the karaoke's song start isn't on the
   *  music's grid (Dream Believers' 1in verse falls on every beat of the bar across its performances, and half a beat off
   *  in fes-20240429). */
  bpm?: number;
  placements?: MixPlacement[];
}

export interface MixData {
  defs: Record<string, MixDef>;
  songs: Record<number, SongMix>;
}

/** calls: what's shouted during the singing (layer "call"); mix: those and the chants in the gaps (layer "mix"). */
export type MixMode = "off" | "calls" | "mix";

export const MIX_MODES: { value: MixMode; label: string }[] = [
  { value: "off", label: "Off" },
  { value: "calls", label: "Calls" },
  { value: "mix", label: "Calls + MIX" },
];

/** A stored mode; "on" / "all" (the first beta's Calls / All calls, both with MIX) read as "mix". */
export function parseMixMode(saved: string | null): MixMode {
  return saved === "calls" ? "calls" : saved === "mix" || saved === "on" || saved === "all" ? "mix" : "off";
}

/** Which placements a view gets: the MIX layer or not, and the hardcore tier (no view offers it since 2026-12-19). */
export interface MixFilter {
  mix: boolean;
  hardcore?: boolean;
}

export const MIX_MODE_STORAGE_KEY = "live-viewer:mix-mode";

/** How far a row's wipe has got: [time, position] points, the position in tokens (2.5 = halfway through the third). */
export type WipePath = [number, number][];

export interface TimedRow {
  row: MixRow;
  start: number;
  end: number;
  path: WipePath;
}

export interface ResolvedMix {
  placement: MixPlacement;
  nameJa: string;
  nameEn: string;
  start: number;
  end: number;
  rows: TimedRow[];
  leadIn?: TimedRow;
}

/** A lead vocal line's sung span (first syllable's start to last syllable's end) and text. */
interface Sung {
  line: KaraokeLine;
  text: string;
  start: number;
  end: number;
}

const GAP_MARGIN_S = 0.15;
const MIN_WINDOW_S = 0.9;
/** A call stretched to MIN_WINDOW_S, or given a `dur`, stops where the next placement starts if that leaves this much. */
const MIN_TRIMMED_S = 0.6;
/** A chant with no room for its lead-in before it says it inside its window when that's at least this long. */
const MIN_INLINE_LEAD_IN_WINDOW_S = 3;
const LEAD_IN_S = 3.2;
const MIN_LEAD_IN_S = 1.2;
const NEXT_AHEAD_S = 7;
const NOTE_S = 6;
const FADE_S = 0.2;
const TIER_RANK: Record<MixTier, number> = { mainstream: 0, established: 1, hardcore: 2 };

const compact = (s: string) => s.replace(/\s+/g, "");

export function tokenCount(row: MixRow): number {
  return row.ja.trim().split(/\s+/).length;
}

function sungLines(song: KaraokeSong): Sung[] {
  const out: Sung[] = [];
  for (const line of song.lines) {
    if (line.role === 1 || line.role === 2) continue;
    let start = Infinity;
    let end = -Infinity;
    for (const r of line.runs) {
      for (const m of r.m ?? []) {
        start = Math.min(start, m.t);
        end = Math.max(end, m.t + m.d);
      }
    }
    if (start === Infinity) continue;
    out.push({ line, text: compact(line.runs.map((r) => r.k).join("")), start, end });
  }
  return out;
}

/** Sung spans of `word` inside a line: [start, end, lastSyllableStart] per occurrence. */
function wordSpans(s: Sung, word: string): [number, number, number][] {
  const w = compact(word);
  const out: [number, number, number][] = [];
  // character offsets of each run in the compacted line text
  const offs: number[] = [];
  let acc = 0;
  for (const r of s.line.runs) {
    offs.push(acc);
    acc += compact(r.k).length;
  }
  for (let at = s.text.indexOf(w); at !== -1; at = s.text.indexOf(w, at + w.length)) {
    let start = Infinity;
    let end = -Infinity;
    let last = -Infinity;
    s.line.runs.forEach((r, i) => {
      const a = offs[i];
      const b = a + compact(r.k).length;
      if (b <= at || a >= at + w.length) return;
      for (const m of r.m ?? []) {
        start = Math.min(start, m.t);
        end = Math.max(end, m.t + m.d);
        last = Math.max(last, m.t);
      }
    });
    if (start !== Infinity) out.push([start, end, last]);
  }
  return out;
}

function findLine(lines: Sung[], cue: string, nth = 1): number {
  const c = compact(cue);
  let n = 0;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].text.includes(c) && ++n === nth) return i;
  }
  return -1;
}

/** A song's start and end on its morae's clock (karaoke.json's times less the song's `offset`). */
interface Bounds {
  start: number;
  end: number;
}

function pointTime(song: Bounds, lines: Sung[], p: MixPoint): number | null {
  const i = findLine(lines, p.line, p.nth);
  if (i === -1) return null;
  const edge = p.edge ?? "start";
  if (edge === "next") return lines[i + 1]?.start ?? song.end;
  let span: [number, number, number];
  if (p.word) {
    const w = wordSpans(lines[i], p.word)[0];
    if (!w) return null;
    span = w;
  } else {
    let last = lines[i].start;
    for (const r of lines[i].line.runs) for (const m of r.m ?? []) last = Math.max(last, m.t);
    span = [lines[i].start, lines[i].end, last];
  }
  return edge === "start" ? span[0] : edge === "end" ? span[1] : span[2];
}

/** [start, end, isGap] windows for an anchor (a word anchor without nth gives one per occurrence). */
function anchorWindows(song: Bounds, lines: Sung[], a: MixAnchor): [number, number, boolean][] {
  if (!lines.length) return [];
  if ("intro" in a) return [[song.start, lines[0].start, true]];
  if ("outro" in a) {
    if (a.after && findLine(lines, a.after) === -1) return [];
    return [[lines[lines.length - 1].end, song.end, true]];
  }
  if ("gapAfter" in a) {
    const i = findLine(lines, a.gapAfter, a.nth);
    return i === -1 ? [] : [[lines[i].end, lines[i + 1]?.start ?? song.end, true]];
  }
  if ("at" in a) {
    const s = pointTime(song, lines, a.at);
    return s === null ? [] : [[s, s, false]];
  }
  if ("from" in a) {
    const s = pointTime(song, lines, a.from);
    const e = pointTime(song, lines, a.to);
    return s === null || e === null ? [] : [[s, e, false]];
  }
  const all: [number, number, boolean][] = [];
  for (const s of lines) for (const [ws, we] of wordSpans(s, a.word)) all.push([ws, we, false]);
  if (a.nth) return all[a.nth - 1] ? [all[a.nth - 1]] : [];
  return all;
}

function placementRows(
  data: MixData,
  p: MixPlacement,
): { rows: MixRow[]; leadIn?: MixRow; nameJa: string; nameEn: string } | null {
  const def = p.mix ? data.defs[p.mix] : undefined;
  if (p.mix && !def) return null;
  const rows = p.rows ?? def?.rows ?? [];
  if (!rows.length) return null;
  const leadIn = p.leadIn === null ? undefined : (p.leadIn ?? def?.leadIn);
  return { rows, leadIn, nameJa: p.nameJa ?? def?.nameJa ?? "", nameEn: p.nameEn ?? def?.nameEn ?? "" };
}

/** A row's tokens as parts (see MixRow.beats): its beats, else one a token. */
function tokenParts(row: MixRow): number[][] {
  const n = tokenCount(row);
  return row.beats?.length === n ? row.beats.map((b) => (typeof b === "number" ? [b] : b)) : Array.from({ length: n }, () => [1]);
}

/** A row's length in weight units (beats when counted): its rest and every part, rests included. */
function rowWeight(row: MixRow): number {
  return (row.beats ? (row.rest ?? 0) : 0) + tokenParts(row).reduce((n, ps) => n + ps.reduce((a, w) => a + Math.abs(w), 0), 0);
}

/** The wipe path of a row whose parts take `per` seconds a weight unit, from `t` (after its rest). */
function rowPath(row: MixRow, t: number, per: number): WipePath {
  if (row.beats) t += (row.rest ?? 0) * per;
  const path: WipePath = [[t, 0]];
  tokenParts(row).forEach((ps, i) => {
    const said = ps.filter((w) => w > 0).length;
    let k = 0;
    for (const w of ps) {
      if (w > 0) k++;
      path.push([(t += Math.abs(w) * per), i + k / said]);
    }
  });
  return path;
}

const isBeatTimed = (rows: MixRow[]) => rows.every((r) => r.beats?.length === tokenCount(r));

/** Rows across [start, end], each one's share by its weight (beats, or one a token); a row shows through its rest. */
function timeRows(rows: MixRow[], start: number, end: number): TimedRow[] {
  const total = rows.reduce((n, r) => n + rowWeight(r), 0);
  const per = (end - start) / total;
  const out: TimedRow[] = [];
  let t = start;
  for (const row of rows) {
    const path = rowPath(row, t, per);
    const e = t + rowWeight(row) * per;
    out.push({ row, start: t, end: e, path });
    t = e;
  }
  return out;
}

/** A beat-counted row ending at `end` (a lead-in): tokens `beats` long, any before `from` cut to start there. */
function timeRowBack(row: MixRow, end: number, beat: number, from: number): TimedRow {
  const path = rowPath(row, end - rowWeight(row) * beat, beat).map(([t, x]): [number, number] => [Math.max(t, from), x]);
  return { row, start: path[0][0], end, path };
}

/** The placements a song's performance gets, with their windows on its morae's clock (playback time less the song's
 *  `offset`, as karaoke.ts evaluates them); `misses` collects placements that didn't resolve. */
export function resolveSongMix(
  data: MixData,
  song: KaraokeSong,
  filter: MixFilter,
  misses?: MixPlacement[],
): ResolvedMix[] {
  const sm = song.songId !== undefined ? data.songs[song.songId] : undefined;
  if (!sm || sm.state !== "placements" || !sm.placements) return [];
  if (sm.version && !song.titleJa.includes(sm.version)) return [];
  const lines = sungLines(song);
  const off = song.offset ?? 0;
  const bounds: Bounds = { start: song.start - off, end: song.end - off };

  // layers, tiers and versions, then one placement per slot (the highest tier allowed, then the first listed)
  const allowed = sm.placements.filter(
    (p) =>
      (filter.mix || p.layer === "call") &&
      (filter.hardcore || p.tier !== "hardcore") &&
      (!p.version || song.titleJa.includes(p.version)),
  );
  const bySlot = new Map<string, MixPlacement>();
  for (const p of allowed) {
    if (!p.slot) continue;
    const cur = bySlot.get(p.slot);
    if (!cur || TIER_RANK[p.tier] > TIER_RANK[cur.tier]) bySlot.set(p.slot, p);
  }
  const chosen = allowed.filter((p) => !p.slot || bySlot.get(p.slot) === p);

  interface Item {
    p: MixPlacement;
    r: NonNullable<ReturnType<typeof placementRows>>;
    start: number;
    end: number;
    gap: boolean;
    inline: boolean;
    /** Stretched to MIN_WINDOW_S or given a `dur`: may stop early for the next placement. */
    short?: boolean;
    /** Counted in beats back from the gap's end (its lead-in before it). */
    beat?: boolean;
    /** Where a counted chant in this gap ends, when gapAfter names its `barLine`. */
    barLine?: number;
  }
  const items: Item[] = [];
  for (const p of chosen) {
    const r = placementRows(data, p);
    const wins = r ? anchorWindows(bounds, lines, p.anchor) : [];
    if (!r || !wins.length) {
      misses?.push(p);
      continue;
    }
    let barLine: number | undefined;
    if ("gapAfter" in p.anchor && p.anchor.barLine && sm.bpm) {
      const i = findLine(lines, p.anchor.gapAfter, p.anchor.nth);
      const w = lines[i + 1] ? wordSpans(lines[i + 1], p.anchor.barLine.word)[0] : undefined;
      if (w) barLine = w[0] + (p.anchor.barLine.beats * 60) / sm.bpm;
    }
    for (const [s, e, gap] of wins) items.push({ p, r, start: s, end: e, gap, inline: false, barLine });
  }

  // a chant counted in beats (with the song's bpm) ends as the next line starts (its first syllable on the bar line), its
  // lead-in the beats before it, and the other placements in its gap fit before that lead-in; after the last line (an
  // outro) it's counted forward instead: lead-in from the line's end, then the chant
  const beat = sm.bpm ? 60 / sm.bpm : 0;
  const leadBeats = (r: Item["r"]) => (r.leadIn ? rowWeight(r.leadIn) : 0);
  const mainBeats = (r: Item["r"]) => r.rows.reduce((n, row) => n + rowWeight(row), 0);
  const counts = (it: Item) => !!beat && isBeatTimed(it.r.rows) && (!it.r.leadIn || isBeatTimed([it.r.leadIn]));
  const groups = new Map<string, Item[]>();
  for (const it of items) {
    if (!it.gap) continue;
    const k = `${it.start}|${it.end}`;
    groups.set(k, [...(groups.get(k) ?? []), it]);
  }
  for (const g of groups.values()) {
    const s0 = g[0].start + GAP_MARGIN_S;
    let e0 = g[0].end - GAP_MARGIN_S;
    const counted = g.filter(counts);
    const last = counted[counted.length - 1];
    if (last) {
      if ("outro" in last.p.anchor) {
        last.start = g[0].start + leadBeats(last.r) * beat;
        last.end = last.start + mainBeats(last.r) * beat;
      } else {
        last.end = last.barLine ?? g[0].end;
        last.start = last.end - mainBeats(last.r) * beat;
        e0 = Math.min(e0, last.start - leadBeats(last.r) * beat);
      }
      last.beat = true;
      g.splice(g.indexOf(last), 1);
      if (!g.length) continue;
    }
    if (e0 <= s0) {
      // no room left before the counted chant's lead-in
      for (const it of g) it.end = it.start = e0;
      continue;
    }
    if (g.length === 1) {
      g[0].start = s0;
      g[0].end = g[0].p.dur ? Math.min(e0, s0 + g[0].p.dur) : e0;
      continue;
    }
    const fixed = g.reduce((n, it) => n + (it.p.dur ?? 0), 0);
    const weight = (it: Item, i: number) =>
      it.r.rows.reduce((n, r) => n + tokenCount(r), 0) + (i > 0 && it.r.leadIn ? tokenCount(it.r.leadIn) : 0);
    const flexW = g.reduce((n, it, i) => n + (it.p.dur ? 0 : weight(it, i)), 0);
    const flexS = Math.max(0, e0 - s0 - fixed);
    let t = s0;
    g.forEach((it, i) => {
      const d = it.p.dur ?? (flexW > 0 ? (flexS * weight(it, i)) / flexW : 0);
      // never past the gap, even when the fixed seconds add up to more than it
      it.start = Math.min(t, e0);
      it.end = Math.min(t + d, e0);
      it.inline = i > 0;
      t += d;
    });
  }

  // a counted chant over sung lines (混沌MIX over the 落ちサビ) ends at its window's end (the next line's start)
  for (const it of items) {
    if (it.gap || it.p.dur || !counts(it)) continue;
    it.start = it.end - mainBeats(it.r) * beat;
    it.beat = true;
  }

  for (const it of items) {
    if (it.beat) continue;
    if (!it.gap && it.p.dur) it.end = it.start + it.p.dur;
    it.short = !!it.p.dur;
    if (it.end - it.start < MIN_WINDOW_S) {
      it.end = it.start + MIN_WINDOW_S;
      it.short = true;
    }
    it.end = Math.min(it.end, bounds.end);
  }
  const kept = items.filter((it) => it.start < bounds.end && it.end > it.start).sort((a, b) => a.start - b.start);

  // a short call stops where the next placement starts (イエッタイガー off 投げKiss, then ズッキュン)
  for (let i = 0; i + 1 < kept.length; i++) {
    const it = kept[i];
    const next = kept[i + 1].start;
    if (it.short && it.end > next && next - it.start >= MIN_TRIMMED_S) it.end = next;
  }

  const out: ResolvedMix[] = [];
  let prevEnd = bounds.start;
  for (const it of kept) {
    // a lead-in goes in the seconds before its chant, never over the previous placement; with no room there, inside
    // the chant's window if it's long enough, as a later chant in a shared gap says it
    let leadIn: TimedRow | undefined;
    let inline = it.inline;
    if (it.beat && it.r.leadIn) {
      // counted: its beats before the chant, over the end of the line before if need be, never over a placement
      leadIn = timeRowBack(it.r.leadIn, it.start, beat, Math.max(prevEnd, bounds.start));
    } else if (!inline && it.r.leadIn) {
      const s = Math.max(it.start - LEAD_IN_S, prevEnd);
      if (it.start - s >= MIN_LEAD_IN_S) leadIn = timeRows([it.r.leadIn], s, it.start)[0];
      else inline = it.end - it.start >= MIN_INLINE_LEAD_IN_WINDOW_S;
    }
    const rows = inline && it.r.leadIn ? [it.r.leadIn, ...it.r.rows] : it.r.rows;
    out.push({ placement: it.p, nameJa: it.r.nameJa, nameEn: it.r.nameEn, start: it.start, end: it.end, rows: timeRows(rows, it.start, it.end), leadIn });
    prevEnd = Math.max(prevEnd, it.end);
  }
  return out;
}

export interface MixDisplay {
  row: MixRow;
  /** Seconds the row wipes across (its tokens in turn); a preview doesn't wipe. */
  start: number;
  end: number;
  /** The wipe's [time, token position] points (playback time); a note and a preview have none. */
  path?: WipePath;
  kind: "chant" | "leadIn" | "preview" | "note";
  nameJa: string;
  nameEn: string;
  tier?: MixTier;
  opacity: number;
}

const NOTES: Record<"no-call" | "ura-only", MixRow & { nameJa: string; nameEn: string }> = {
  "no-call": { ja: "コールなし", romaji: "No calls", nameJa: "聴く曲", nameEn: "Just listen" },
  "ura-only": { ja: "裏打ち 👏", romaji: "Offbeat 👏", nameJa: "クラップだけ", nameEn: "Claps only" },
};

const resolvedCache = new WeakMap<MixData, WeakMap<KaraokeSong, Map<string, ResolvedMix[]>>>();
const warned = new WeakSet<MixPlacement>();

function cachedMix(data: MixData, song: KaraokeSong, filter: MixFilter): ResolvedMix[] {
  let bySong = resolvedCache.get(data);
  if (!bySong) resolvedCache.set(data, (bySong = new WeakMap()));
  let byTier = bySong.get(song);
  if (!byTier) bySong.set(song, (byTier = new Map()));
  const key = `${filter.mix}|${!!filter.hardcore}`;
  let r = byTier.get(key);
  if (!r) {
    const misses: MixPlacement[] = [];
    r = resolveSongMix(data, song, filter, misses);
    for (const p of misses) {
      if (warned.has(p)) continue;
      warned.add(p);
      console.warn(`calls: ${song.titleJa} ${p.section} didn't find its lyric`);
    }
    byTier.set(key, r);
  }
  return r;
}

function fade(t: number, s: number, e: number): number {
  return Math.max(0, Math.min(1, (t - s) / FADE_S, (e - t) / FADE_S));
}

/** The song playing at `t` (karaoke songs sorted by start). */
function songAt(songs: KaraokeSong[], t: number): KaraokeSong | null {
  for (const s of songs) {
    if (t < s.start) return null;
    if (t <= s.end) return s;
  }
  return null;
}

/** What the calls row shows at `t`: the chant being shouted, its lead-in, a preview of the next one, or a note. */
export function activeMix(data: MixData, file: KaraokeFile, playT: number, mode: MixMode): MixDisplay | null {
  if (mode === "off") return null;
  const song = songAt(file.songs, playT);
  if (!song || song.songId === undefined) return null;
  const sm = data.songs[song.songId];
  if (!sm) return null;
  if (sm.state === "no-call" || sm.state === "ura-only") {
    const t = playT;
    const n = NOTES[sm.state];
    const e = song.start + NOTE_S;
    if (t > e) return null;
    return { row: n, start: song.start, end: e, kind: "note", nameJa: n.nameJa, nameEn: n.nameEn, tier: "mainstream", opacity: fade(t, song.start, e) };
  }
  // placements are on the morae's clock; the display's times go back to playback time (what drawMix gets)
  const off = song.offset ?? 0;
  const t = playT - off;
  const songStart = song.start - off;
  const mixes = cachedMix(data, song, { mix: mode === "mix" });
  let cur: ResolvedMix | null = null;
  for (const m of mixes) {
    if (m.start <= t && t < m.end && (!cur || m.start >= cur.start)) cur = m;
  }
  if (cur) {
    const r = cur.rows.find((x) => t < x.end) ?? cur.rows[cur.rows.length - 1];
    const base = { nameJa: cur.nameJa, nameEn: cur.nameEn, tier: cur.placement.tier };
    return { ...base, row: r.row, start: r.start + off, end: r.end + off, path: r.path.map(([x, p]): [number, number] => [x + off, p]), kind: "chant", opacity: fade(t, cur.start, cur.end) };
  }
  // the next MIX: its lead-in being shouted, or a dim look at its first row while it's coming up
  for (const m of mixes) {
    if (m.start <= t || m.placement.layer !== "mix") continue;
    if (m.start - t > NEXT_AHEAD_S) break;
    const base = { nameJa: m.nameJa, nameEn: m.nameEn, tier: m.placement.tier };
    if (m.leadIn && t >= m.leadIn.start) {
      return { ...base, row: m.leadIn.row, start: m.leadIn.start + off, end: m.leadIn.end + off, path: m.leadIn.path.map(([x, p]): [number, number] => [x + off, p]), kind: "leadIn", opacity: 1 };
    }
    const until = m.leadIn ? m.leadIn.start : m.start;
    const prevEnd = Math.max(songStart, ...mixes.filter((o) => o.end <= t).map((o) => o.end));
    return { ...base, row: m.rows[0].row, start: m.start + off, end: m.start + off, kind: "preview", opacity: 0.55 * fade(t, Math.max(prevEnd, m.start - NEXT_AHEAD_S), until) };
  }
  return null;
}

/** Every kana and Latin character the calls can draw (the MP4 export loads their font slices before burning frames). */
export function allMixText(data: MixData): string {
  const rows: string[] = [...Object.values(NOTES).flatMap((n) => [n.ja, n.romaji, n.nameJa, n.nameEn])];
  const add = (r?: MixRow | null) => r && rows.push(r.ja, r.romaji);
  for (const d of Object.values(data.defs)) {
    rows.push(d.nameJa, d.nameEn);
    add(d.leadIn);
    d.rows.forEach(add);
  }
  for (const sm of Object.values(data.songs)) {
    for (const p of sm.placements ?? []) {
      rows.push(p.nameJa ?? "", p.nameEn ?? "");
      add(p.leadIn);
      p.rows?.forEach(add);
    }
  }
  return [...new Set(rows.join(""))].join("");
}

/** Plain text of what's shown (the sr-only mirror). */
export function mixText(d: MixDisplay | null, mode: Exclude<KaraokeMode, "off">): string {
  if (!d || d.kind === "preview") return "";
  return `${mode === "romaji" ? d.nameEn : d.nameJa}: ${mode === "romaji" ? d.row.romaji : d.row.ja}`;
}
