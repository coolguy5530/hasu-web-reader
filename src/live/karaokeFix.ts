/**
 * Viewers' fixes to the Fes×LIVE karaoke (#113; docs/live-viewer.md, "Fixes from viewers"): a line that lights up
 * early or late, or the wrong singer on it.
 *
 * A fix names its line by its start `s` and its text (lines are unique by the pair in every karaoke.json; the viewer
 * re-sorts them on load, so an index wouldn't do), and says what the line should be, not how far off it was: `to`
 * is when its first mora should start, `c` who sings it ([] = the group). So applying one twice changes nothing,
 * and it still means the same after karaoke_align.py re-times a song. scripts/karaoke_fixes.py applies them the same
 * way (both are checked against scripts/karaoke_fixes_cases.json).
 *
 * Used for the fix sheet's preview (KaraokeFixSheet.tsx) and `live.html?…&kfix=` links, which play a moment with
 * fixes applied (the admin site's review links): `kfix=<s>:t<to>` or `<s>:c<id>.<id>` (`<s>:c` for the group),
 * several joined by commas.
 */
import { karaokeLineText, type KaraokeFile, type KaraokeLine } from "./karaoke.ts";

export type KaraokeFixChange = { kind: "time"; to: number } | { kind: "singers"; c: number[] };
export type KaraokeFix = { s: number; text?: string } & KaraokeFixChange;

/** How far a timing fix may move a line (s): more than this is a different line, not a late one. */
export const MAX_SHIFT_S = 3;
/** The nudge's step (s). */
export const SHIFT_STEP_S = 0.1;

const r2 = (v: number) => Math.round(v * 100) / 100;

/** The line's text as karaoke.json writes it (kana and kanji, its punctuation): half of a line's key. */
export function fixLineText(line: KaraokeLine): string {
  return karaokeLineText(line, "kana");
}

/** When the line's first mora starts (its sung start, inside the lead-in), or its window's start if it has none. */
export function firstMoraTime(line: KaraokeLine): number {
  for (const run of line.runs) if (run.m?.length) return run.m[0].t;
  return line.s;
}

/** A copy of the line with its window and every mora moved by `delta` seconds. */
export function shiftLine(line: KaraokeLine, delta: number): KaraokeLine {
  return {
    ...line,
    s: r2(line.s + delta),
    e: r2(line.e + delta),
    runs: line.runs.map((run) => (run.m ? { ...run, m: run.m.map((m) => ({ ...m, t: r2(m.t + delta) })) } : run)),
  };
}

/** The line with one fix applied. */
export function applyToLine(line: KaraokeLine, fix: KaraokeFixChange): KaraokeLine {
  if (fix.kind === "time") return shiftLine(line, r2(fix.to - firstMoraTime(line)));
  // the whole line's singers: a mid-line hand-off (a run's own `c`) goes with them
  return { ...line, c: [...fix.c].sort((a, b) => a - b), runs: line.runs.map(({ c: _c, ...run }) => run) };
}

/**
 * The file with the fixes applied (a copy: songs and lines it doesn't touch are shared). A fix whose line isn't there
 * (another live's, an older file's) is skipped.
 */
export function applyKaraokeFixes(file: KaraokeFile, fixes: KaraokeFix[]): KaraokeFile {
  if (!fixes.length) return file;
  const songs = file.songs.map((song) => {
    let lines: KaraokeLine[] | null = null;
    for (const fix of fixes) {
      const src = lines ?? song.lines;
      const i = src.findIndex((l) => Math.abs(l.s - fix.s) < 0.006 && (fix.text === undefined || fixLineText(l) === fix.text));
      if (i === -1) continue;
      lines ??= [...song.lines];
      lines[i] = applyToLine(src[i], fix);
    }
    // a moved line can pass a neighbour: the display wants them in order (loadKaraoke sorts them too)
    return lines ? { ...song, lines: lines.sort((a, b) => a.s - b.s) } : song;
  });
  return { ...file, songs };
}

/** `kfix` as fixes; anything malformed is left out. */
export function parseKfix(raw: string | null): KaraokeFix[] {
  if (!raw) return [];
  return raw.split(",").flatMap((part): KaraokeFix[] => {
    const m = /^(\d+(?:\.\d+)?):(?:t(\d+(?:\.\d+)?)|c((?:\d+(?:\.\d+)*)?))$/.exec(part.trim());
    if (!m) return [];
    const s = Number(m[1]);
    if (m[2] !== undefined) return [{ s, kind: "time", to: Number(m[2]) }];
    return [{ s, kind: "singers", c: m[3] ? m[3].split(".").map(Number) : [] }];
  });
}

export function formatKfix(fixes: KaraokeFix[]): string {
  return fixes.map((f) => `${r2(f.s)}:${f.kind === "time" ? `t${r2(f.to)}` : `c${f.c.join(".")}`}`).join(",");
}
