import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { ChevronLeft, ChevronRight, Flag, Play, X } from "lucide-react";
import { MemberBadge } from "../components/MemberBadge";
import { deviceClass } from "../loadReport";
import type { KaraokeFile, KaraokeLine, KaraokeMode } from "./karaoke";
import { karaokeLineText } from "./karaoke";
import { applyToLine, firstMoraTime, fixLineText, MAX_SHIFT_S, SHIFT_STEP_S, type KaraokeFix } from "./karaokeFix";

/**
 * Viewers' fixes to the karaoke (#113; docs/live-viewer.md, "Fixes from viewers"): the ⚑ by the lyrics button opens
 * this sheet, paused, on the line just sung. Pick the line, nudge it earlier or later (Play hears it with the nudge)
 * or pick who sings it, add a note if you like, Send. It goes to the signer's POST /karaoke-fix for review, and the
 * line only changes for everyone once a reviewed fix is applied to karaoke.json (scripts/karaoke_fixes.py).
 *
 * For everyone since 2026-12-20 (the user's go, after the beta); off without a signer to send to.
 */
const BASE = String(import.meta.env.VITE_ASSET_BASE_URL ?? "").replace(/\/+$/, "");
const FIX_URL = String(import.meta.env.VITE_KARAOKE_FIX_URL ?? "") || (BASE ? `${BASE}/karaoke-fix` : "");
export const KARAOKE_FIXES_ON = Boolean(FIX_URL);
const NOTE_MAX = 200;
const REPO = "coolguy5530/hasu-web-reader";
const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action";
const CHIP = `flex min-h-11 items-center gap-1.5 rounded-md px-2.5 text-xs ${FOCUS}`;

type Member = { characterId: number; name: string };

/** The song's lines around `t`, newest first (at most 3), and the one sung at `t` (or just before). */
function linesAround(file: KaraokeFile, t: number): { lines: KaraokeLine[]; current: KaraokeLine | null } {
  const song = file.songs.find((s) => t >= s.start - 5 && t <= s.end + 5);
  if (!song) return { lines: [], current: null };
  const started = song.lines.filter((l) => l.s <= t + 0.2);
  const current = started.at(-1) ?? song.lines[0] ?? null;
  const i = current ? song.lines.indexOf(current) : -1;
  // the line on screen, the two before it, and the next one when it's already up as the preview
  const next = song.lines[i + 1];
  const pick = [...(next && next.s - t < 1.5 ? [next] : []), ...song.lines.slice(Math.max(0, i - 2), i + 1).reverse()];
  return { lines: pick, current };
}

const sameSet = (a: number[], b: number[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join();

/** Where the sheet sits: beside the picture (wide screens), under it (phones upright), or over its top right. */
type Placement = { style: CSSProperties; corners: string; compact: boolean };
function useSheetPlacement(stage: HTMLElement | null): Placement {
  const [place, setPlace] = useState<Placement>({ style: { right: 8, bottom: 8 }, corners: "rounded-xl", compact: false });
  useLayoutEffect(() => {
    const place = () => {
      const r = stage?.getBoundingClientRect();
      if (!r) return;
      if (innerWidth - r.right >= 240) {
        setPlace({ style: { left: r.right, right: 0, top: Math.max(0, r.top), maxHeight: Math.min(innerHeight, r.bottom) - Math.max(0, r.top) }, corners: "", compact: false });
      } else if (innerHeight - r.bottom >= 260) {
        setPlace({ style: { left: 0, right: 0, bottom: 0, maxHeight: innerHeight - Math.max(0, r.bottom) }, corners: "rounded-t-xl", compact: false });
      } else {
        // over the picture's top right, its upper half: the lyrics (the line being previewed) sit under the middle
        // (a landscape phone, 2026-12-20: taller, it covered the line's right end), so two columns, lines | the rest
        setPlace({ style: { right: 8, top: Math.max(8, r.top + 8), width: "min(40rem, 80vw)", maxHeight: Math.round(r.height * 0.5) }, corners: "rounded-xl", compact: true });
      }
    };
    place();
    addEventListener("resize", place);
    document.addEventListener("fullscreenchange", place);
    return () => {
      removeEventListener("resize", place);
      document.removeEventListener("fullscreenchange", place);
    };
  }, [stage]);
  return place;
}

/** A prefilled GitHub issue, for when the fix can't be sent (no GitHub account needed otherwise). */
function issueUrl(liveId: string, line: KaraokeLine, change: string, note: string): string {
  const link = new URL(location.href);
  link.search = new URLSearchParams({ live: liveId, t: String(Math.max(0, Math.floor(line.s - 3))) }).toString();
  const body = [`**Line:** ${fixLineText(line)} (${line.s.toFixed(2)} s)`, `**Fix:** ${change}`, ...(note ? [`**Note:** ${note}`] : []), "", link.href].join("\n");
  return `https://github.com/${REPO}/issues/new?${new URLSearchParams({ title: `Karaoke: ${fixLineText(line).slice(0, 50)}`, body, labels: "karaoke-fix" })}`;
}

export function KaraokeFixSheet({
  karaoke, mode, liveId, members, time, stage, onPreview, onPlaySpan, onClose,
}: {
  karaoke: KaraokeFile;
  mode: KaraokeMode;
  liveId: string;
  members: Member[];
  /** playback time when the sheet opened */
  time: number;
  /** the picture's box, to sit beside or under it */
  stage: HTMLElement | null;
  /** the fix being drafted, drawn by the karaoke while the sheet is open (null: as it is) */
  onPreview: (fix: KaraokeFix | null) => void;
  /** play from `from` and pause at `until` */
  onPlaySpan: (from: number, until: number) => void;
  onClose: () => void;
}) {
  const { lines, current } = useMemo(() => linesAround(karaoke, time), [karaoke, time]);
  const [line, setLine] = useState<KaraokeLine | null>(current);
  const [tab, setTab] = useState<"time" | "singers">("time");
  const [steps, setSteps] = useState(0);
  const [singers, setSingers] = useState<number[]>(current?.c ?? []);
  const [note, setNote] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [error, setError] = useState("");
  const [fallback, setFallback] = useState(false);
  const { style, corners, compact } = useSheetPlacement(stage);
  const closeRef = useRef<HTMLButtonElement>(null);
  const closeTimer = useRef(0);
  const textMode = mode === "romaji" ? "romaji" : "kana";

  const pick = (l: KaraokeLine) => {
    setLine(l);
    setSteps(0);
    setSingers(l.c ?? []);
    setState("idle");
  };

  const shift = Math.round(steps * SHIFT_STEP_S * 100) / 100;
  const fix: KaraokeFix | null = !line
    ? null
    : tab === "time"
      ? shift ? { s: line.s, text: fixLineText(line), kind: "time", to: Math.round((firstMoraTime(line) + shift) * 100) / 100 } : null
      // a line with a mid-line hand-off (runs with their own singers) changes even to its line's own `c`
      : sameSet(singers, line.c ?? []) && !line.runs.some((r) => r.c) ? null : { s: line.s, text: fixLineText(line), kind: "singers", c: singers };

  const fixKey = fix ? JSON.stringify(fix) : "";
  useEffect(() => onPreview(fix), [fixKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onPreview(null), []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => clearTimeout(closeTimer.current), []);
  useEffect(() => {
    closeRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onClose]);

  const play = () => {
    if (!line) return;
    const shown = fix ? applyToLine(line, fix) : line;
    onPlaySpan(Math.max(0, Math.min(line.s, shown.s) - 1), Math.max(line.e, shown.e) + 0.3);
  };

  const toggle = (id: number) => setSingers((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id].sort((a, b) => a - b)));
  const changeText = !fix ? "" : fix.kind === "time"
    ? `${Math.abs(shift).toFixed(1)} s ${shift < 0 ? "earlier" : "later"}`
    : `sung by ${fix.c.length ? fix.c.map((id) => members.find((m) => m.characterId === id)?.name ?? id).join(", ") : "everyone"}`;

  async function send() {
    if (!fix || !line) return;
    setState("sending");
    setFallback(false);
    const { device, os } = deviceClass();
    try {
      const res = await fetch(FIX_URL, {
        method: "POST",
        // a string body is text/plain: no CORS preflight
        body: JSON.stringify({ v: 1, live: liveId, ...fix, t: Math.round(time * 100) / 100, note: note.trim(), device, os, build: __BETA_SHA__ || undefined }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFallback(res.status >= 500);
        throw new Error(res.status === 429 ? "Too many for now. Try again later." : data.error ? `${data.error[0].toUpperCase()}${data.error.slice(1)}.` : `Didn't send (${res.status}).`);
      }
      setState("sent");
      closeTimer.current = window.setTimeout(onClose, 1400);
    } catch (e) {
      setState("error");
      setError(e instanceof TypeError ? "Couldn't reach the server." : (e as Error).message);
      if (e instanceof TypeError) setFallback(true);
    }
  }

  const lineList = (
    <div role="radiogroup" aria-label="Line" className={compact ? "space-y-1" : "mt-1 space-y-1"}>
      {lines.map((l) => (
        <button
          key={l.s}
          role="radio"
          aria-checked={l === line}
          onClick={() => pick(l)}
          className={`flex min-h-11 w-full items-center gap-2 rounded-md px-2 text-left ${l === line ? "bg-slate-800 ring-1 ring-action" : "hover:bg-slate-800/60"} ${FOCUS}`}
        >
          <span className="flex shrink-0 -space-x-1">
            {(l.c?.length ? l.c : [0]).slice(0, 3).map((id) =>
              id ? <MemberBadge key={id} characterId={id} size={18} decorative /> : <span key={0} className="h-[18px] w-[18px] rounded-full bg-amber-400/80" aria-hidden />,
            )}
          </span>
          <span className={`min-w-0 flex-1 truncate ${textMode === "kana" ? "font-jp" : ""}`}>{karaokeLineText(l, textMode)}</span>
        </button>
      ))}
    </div>
  );

  const tabs = (
    <div role="tablist" className={`${compact ? "" : "mt-3"} grid grid-cols-2 gap-1 rounded-md bg-slate-800 p-1 text-xs`}>
      {(["time", "singers"] as const).map((k) => (
        <button
          key={k}
          role="tab"
          aria-selected={tab === k}
          onClick={() => setTab(k)}
          className={`min-h-9 rounded ${tab === k ? "bg-action-gradient font-medium text-white" : "text-slate-300 hover:text-white"} ${FOCUS}`}
        >
          {k === "time" ? "Timing" : "Singer"}
        </button>
      ))}
    </div>
  );

  const controls =
    tab === "time" ? (
      <div className={`${compact ? "mt-1.5" : "mt-2"} flex items-center gap-1`}>
        <button onClick={() => setSteps((n) => Math.max(n - 1, -MAX_SHIFT_S / SHIFT_STEP_S))} className={`${CHIP} bg-slate-800 hover:bg-slate-700`} aria-label="Earlier">
          <ChevronLeft size={14} />
          Earlier
        </button>
        <span className="min-w-[5.5rem] flex-1 text-center text-xs tabular-nums text-slate-300" aria-live="polite">
          {shift ? `${Math.abs(shift).toFixed(1)} s ${shift < 0 ? "earlier" : "later"}` : "As it is"}
        </span>
        <button onClick={() => setSteps((n) => Math.min(n + 1, MAX_SHIFT_S / SHIFT_STEP_S))} className={`${CHIP} bg-slate-800 hover:bg-slate-700`} aria-label="Later">
          Later
          <ChevronRight size={14} />
        </button>
        <button onClick={play} className={`${CHIP} ml-1 bg-slate-800 hover:bg-slate-700`} aria-label="Play the line">
          <Play size={13} fill="currentColor" />
        </button>
      </div>
    ) : (
      <div className={`${compact ? "mt-1.5" : "mt-2"} flex flex-wrap gap-1`}>
        {members.map((m) => {
          const on = singers.includes(m.characterId);
          return (
            <button
              key={m.characterId}
              onClick={() => toggle(m.characterId)}
              aria-pressed={on}
              className={`${CHIP} ${on ? "bg-slate-700 text-white ring-1 ring-action" : "bg-slate-800 text-slate-300 hover:bg-slate-700"}`}
            >
              <MemberBadge characterId={m.characterId} size={16} decorative />
              {m.name}
            </button>
          );
        })}
        <button
          onClick={() => setSingers([])}
          aria-pressed={singers.length === 0}
          className={`${CHIP} ${singers.length === 0 ? "bg-slate-700 text-white ring-1 ring-action" : "bg-slate-800 text-slate-300 hover:bg-slate-700"}`}
        >
          <span className="h-4 w-4 rounded-full bg-amber-400/80" aria-hidden />
          Everyone
        </button>
      </div>
    );

  const noteInput = (
    <input
      value={note}
      onChange={(e) => setNote(e.target.value)}
      maxLength={NOTE_MAX}
      placeholder="Note (optional)"
      aria-label="Note (optional)"
      className={`${compact ? "min-w-0 flex-1" : "mt-3 w-full"} min-h-11 rounded-md border border-slate-700 bg-slate-950 px-2.5 text-base text-white placeholder:text-slate-500 sm:text-sm ${FOCUS}`}
    />
  );
  const errorLine = state === "error" && (
    <p className="mt-2 text-xs text-amber-300">
      {error}
      {fallback && line && fix && (
        <>
          {" "}
          <a href={issueUrl(liveId, line, changeText, note.trim())} target="_blank" rel="noopener" className="underline">
            Send on GitHub
          </a>
        </>
      )}
    </p>
  );
  const sendButton = (
    <button
      onClick={send}
      disabled={!fix || state === "sending" || state === "sent"}
      title={compact ? "Checked by a person first" : undefined}
      className={`${compact ? "" : "ml-auto"} min-h-11 shrink-0 rounded-md bg-action-gradient px-5 font-medium text-white disabled:opacity-40 ${FOCUS}`}
    >
      {state === "sending" ? "Sending…" : state === "sent" ? "Thanks!" : "Send"}
    </button>
  );
  const closeButton = (
    <button ref={closeRef} onClick={onClose} aria-label="Close" className={`rounded-md p-2.5 text-slate-400 hover:text-white ${FOCUS} ${compact ? "shrink-0 self-start" : "-mr-1 ml-auto"}`}>
      <X size={16} />
    </button>
  );

  return (
    <div
      role="dialog"
      aria-label="Fix a lyric line"
      style={style}
      className={`fixed z-40 flex flex-col overflow-y-auto ${corners} bg-slate-900/95 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-sm text-slate-200 shadow-2xl ring-1 ring-slate-700 backdrop-blur-sm`}
    >
      {compact ? (
        // two columns over a landscape phone's picture, the title left out for room (the ⚑ that opened it says what it is)
        !lines.length ? (
          <div className="flex items-center gap-2">
            <p className="flex-1 text-xs text-slate-400">No lyrics here. Open this during a song.</p>
            {closeButton}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            {lineList}
            <div className="min-w-0">
              <div className="flex items-start gap-1">
                <div className="min-w-0 flex-1">{tabs}</div>
                {closeButton}
              </div>
              {controls}
              <div className="mt-1.5 flex items-center gap-1.5">
                {noteInput}
                {sendButton}
              </div>
              {errorLine}
            </div>
          </div>
        )
      ) : (
        <>
          <div className="flex items-center gap-2">
            <Flag size={15} className="text-action" />
            <h2 className="font-medium text-white">Fix a line</h2>
            {closeButton}
          </div>
          {!lines.length ? (
            <p className="py-3 text-xs text-slate-400">No lyrics here. Open this during a song.</p>
          ) : (
            <>
              {lineList}
              {tabs}
              {controls}
              {noteInput}
              {errorLine}
              <div className="mt-3 flex items-center gap-2">
                <span className="text-[11px] text-slate-400">Checked by a person first</span>
                {sendButton}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
