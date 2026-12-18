/** A live's setlist: its songs, or a With×MEETS's chapters (the choreo viewer's and the character viewer's). */
import type { LiveIndex } from "./motion";

/** English for the archive's chapter names (the Japanese stays as the subtitle). */
export function chapterLabel(name: string): string {
  if (name === "本編開始") return "Main stream";
  const after = /^(?:With×MEETS|Fes×LIVE) AFTER\s*(開場|開演)?$/.exec(name);
  if (after) return after[1] === "開場" ? "AFTER: doors open" : "AFTER";
  return name;
}

export interface LiveSong {
  label: string;
  /** the Japanese title, when it differs */
  sub: string;
  /** video seconds */
  start: number;
  end: number;
}

/** A live's songs (its song timelines), or for a With×MEETS, which has none, the archive's chapters. */
export function liveSongs(index: LiveIndex): LiveSong[] {
  const tl = index.timelines as (LiveIndex["timelines"][number] & {
    label?: string; kind?: string; titleEn?: string; titleJa?: string;
  })[];
  const pretty = (s: string) => s.replace(/_\d{4}$/, "").replace(/^\w/, (c) => c.toUpperCase());
  const list = tl
    .map((t, i) => ({ ...t, end: tl[i + 1]?.start ?? index.duration }))
    .filter((t) => t.kind === "song")
    .map((t) => ({
      label: t.titleEn ?? pretty(t.label ?? t.timeline),
      sub: t.titleJa && t.titleJa !== t.titleEn ? t.titleJa : "",
      start: Math.max(0, t.start),
      end: t.end,
    }));
  if (list.length || !index.chapters?.length) return list;
  // no songs (a With×MEETS): the archive's chapters instead
  const ch = index.chapters;
  return ch.map((c, i) => ({ label: chapterLabel(c.name), sub: c.name, start: c.start, end: ch[i + 1]?.start ?? index.duration }));
}

/** The live's list is its chapters (a With×MEETS) rather than songs. */
export function liveByChapter(index: LiveIndex): boolean {
  return !!index.chapters?.length && !(index.timelines as { kind?: string }[]).some((t) => t.kind === "song");
}
