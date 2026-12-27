import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, Share2, X } from "lucide-react";
import { fmtSec } from "./format";
import { TAP_MIN_44 } from "../components/tapArea";

/**
 * YouTube-style link sharing for the choreo viewer: copies a link to this live, optionally
 * starting at the time on screen when the popover opened ("Start at m:ss", on by default).
 * Keeps the page's other parameters (`cast`, `hide`, `stage`, `view`), plus `extra` ("" removes one: My camera's
 * `mycam`, which the address bar doesn't carry). The Project SEKAI MV player shares its `?mv=` the same way (`param`).
 */

function shareUrl(param: string, liveId: string, t: number | null, extra: Record<string, string>): string {
  const url = new URL(window.location.href);
  url.hash = "";
  url.searchParams.delete("devKey");
  url.searchParams.delete("clip");
  for (const [k, v] of Object.entries(extra)) {
    if (v) url.searchParams.set(k, v);
    else url.searchParams.delete(k);
  }
  url.searchParams.set(param, liveId);
  if (t !== null) url.searchParams.set("t", String(Math.round(Math.max(0, t))));
  else url.searchParams.delete("t");
  return url.toString();
}

export default function ShareButton({
  liveId,
  title,
  getTime,
  extraParams,
  note,
  param = "live",
  what = "live",
}: {
  liveId: string;
  title?: string;
  getTime: () => number;
  extraParams?: Record<string, string>;
  /** A line under the link (what it leaves out). */
  note?: string | null;
  /** the URL parameter that names it */
  param?: string;
  /** what it is, in the button's tooltip */
  what?: string;
}) {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const [withTime, setWithTime] = useState(true);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const extraKey = JSON.stringify(extraParams ?? {});
  const url = useMemo(
    () => (open ? shareUrl(param, liveId, withTime ? at : null, JSON.parse(extraKey)) : ""),
    [open, param, liveId, withTime, at, extraKey],
  );
  const canNativeShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(id);
  }, [copied]);

  const toggle = () => {
    if (!open) {
      setAt(getTime());
      setCopied(false);
      setCopyFailed(false);
    }
    setOpen((v) => !v);
  };

  const copy = async () => {
    setCopyFailed(false);
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      return;
    } catch {}
    const input = inputRef.current;
    if (input) {
      input.focus();
      input.select();
      try {
        if (document.execCommand("copy")) {
          setCopied(true);
          return;
        }
      } catch {}
    }
    setCopyFailed(true);
  };

  const nativeShare = () => {
    navigator.share?.({ title: title ?? liveId, url }).catch(() => {});
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={toggle}
        className={`relative flex shrink-0 items-center gap-1 rounded px-2 py-0.5 text-xs touch:px-3 touch:py-2 ${TAP_MIN_44} ${
          open ? "bg-action-gradient text-white" : "bg-slate-800 text-slate-200 hover:bg-slate-700"
        }`}
        title={`Copy a link to this ${what} and timestamp`}
        aria-expanded={open}
        aria-haspopup="dialog"
      >
        <Share2 size={12} />
        <span className="hidden sm:inline">Share</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Share link"
          className="absolute right-0 top-full z-40 mt-2 w-[min(22rem,calc(100vw-1.5rem))] rounded-lg border border-slate-700 bg-slate-900/95 p-3 text-xs text-slate-200 shadow-2xl backdrop-blur"
        >
          <div className="mb-2 flex items-center justify-between">
            <span className="font-medium text-slate-100">Share link</span>
            <button type="button" onClick={() => setOpen(false)} className="text-slate-400 hover:text-white" aria-label="Close">
              <X size={13} />
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            <input
              ref={inputRef}
              type="text"
              readOnly
              value={url}
              onFocus={(e) => e.currentTarget.select()}
              className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-[11px] text-slate-300"
            />
            <button
              type="button"
              onClick={() => void copy()}
              className="flex shrink-0 items-center gap-1 rounded bg-action-gradient px-2.5 py-1.5 font-medium text-white hover:brightness-110"
            >
              {copied ? <Check size={12} /> : <Copy size={12} />}
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
          <label className="mt-2 flex cursor-pointer items-center gap-1.5 text-slate-300">
            <input
              type="checkbox"
              checked={withTime}
              onChange={(e) => setWithTime(e.target.checked)}
              className="game-check"
            />
            Start at <span className="font-mono text-action">{fmtSec(at)}</span>
          </label>
          {note && <p className="mt-2 text-slate-400">{note}</p>}
          {copyFailed && <div className="mt-1 text-amber-300">Couldn't copy: the link is selected, press Ctrl/⌘+C.</div>}
          {canNativeShare && (
            <button
              type="button"
              onClick={nativeShare}
              className="mt-2 flex w-full items-center justify-center gap-1.5 rounded border border-slate-600 py-1.5 text-slate-200 hover:bg-slate-800"
            >
              <Share2 size={12} /> Share via…
            </button>
          )}
        </div>
      )}
    </div>
  );
}
