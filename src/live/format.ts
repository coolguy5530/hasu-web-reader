/** "m:ss.s" for a time in seconds ("--:--.-" for null). Rounds to tenths first, so 59.96 s is "1:00.0". */
export function fmt(t: number | null): string {
  if (t === null || !Number.isFinite(t)) return "--:--.-";
  const tenths = Math.round(Math.max(0, t) * 10);
  const m = Math.floor(tenths / 600);
  return `${m}:${((tenths - m * 600) / 10).toFixed(1).padStart(4, "0")}`;
}

/** The 3D viewer at a live, from second `t` when given (the front page, the story's timeline). */
export const liveLink = (id: string, t?: number) =>
  `${import.meta.env.BASE_URL}live.html?live=${encodeURIComponent(id)}${t ? `&t=${Math.floor(t)}` : ""}`;

/** "2026.03.30": a live's date in Japan, where it was streamed (the archive list, the front page). */
export function jstDate(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(new Date(iso).getTime() + 9 * 3600 * 1000);
  return `${d.getUTCFullYear()}.${String(d.getUTCMonth() + 1).padStart(2, "0")}.${String(d.getUTCDate()).padStart(2, "0")}`;
}

/** Seconds from "75.5", "1:15.5" or "0:01:15.5" (what a time field takes); NaN if it's none of them or empty. */
export function parseTimeInput(text: string): number {
  if (!text.trim()) return NaN;
  const parts = text.trim().split(":").map(Number);
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return NaN;
  if (parts.length === 1) return parts[0];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return NaN;
}

/** "m:ss" for whole seconds (rounded, so it agrees with `fmt`); minutes keep counting past an hour like the transport's. */
export function fmtSec(t: number): string {
  const s = Math.round(Math.max(0, t));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * A video player's clock, as YouTube's mobile player shows it: whole seconds counted down (the second you're in),
 * "h:mm:ss" when the whole runs an hour or more (so the time and the total line up), else "m:ss".
 */
export function fmtClock(t: number, total: number): string {
  const s = Math.floor(Math.max(0, t));
  const ss = String(s % 60).padStart(2, "0");
  if (total < 3600) return `${Math.floor(s / 60)}:${ss}`;
  return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}:${ss}`;
}
