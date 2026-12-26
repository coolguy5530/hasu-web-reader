import { useEffect, useRef, useState } from "react";
import { Camera, Copy, Crop, Download, Sparkles, X } from "lucide-react";
import type { ShotStage } from "./captureStage";
import { TAP_MIN_44 } from "../components/tapArea";
import { canCopyPng, captureStagePng, planShot, prefersShareSheet, type ShotRegion } from "./screenshot";

const SCALE_KEY = "hasu.shot.scale";
const SS_KEY = "hasu.shot.ss";

function readPref(key: string, valid: number[], fallback: number): number {
  try {
    const v = Number(localStorage.getItem(key));
    if (valid.includes(v)) return v;
  } catch {}
  return fallback;
}

export default function ScreenshotPopover({
  stage,
  fileName,
  onOpenPhotoStudio,
  onStatus,
}: {
  stage: ShotStage | null;
  fileName: () => string;
  /** none: no Photo Studio button (the MV player has none yet) */
  onOpenPhotoStudio?: (scale: number, ss: number) => void;
  onStatus: (msg: string, isError?: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [scale, setScale] = useState(() => readPref(SCALE_KEY, [1, 2, 4], 1));
  const [ss, setSs] = useState(() => readPref(SS_KEY, [1, 2, 4], 2));
  const [busy, setBusy] = useState(false);
  const [selecting, setSelecting] = useState<{ copy: boolean } | null>(null);
  const [drag, setDrag] = useState<{ startX: number; startY: number; area: ShotRegion | null } | null>(null);
  const [sizeText, setSizeText] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const copySupported = canCopyPng();
  const touchShare = prefersShareSheet();

  const updateScale = (v: number) => {
    setScale(v);
    try { localStorage.setItem(SCALE_KEY, String(v)); } catch {}
  };
  const updateSs = (v: number) => {
    setSs(v);
    try { localStorage.setItem(SS_KEY, String(v)); } catch {}
  };

  // Recompute readout whenever open or scale changes
  useEffect(() => {
    if (!open || !stage) return;
    const p = planShot(stage.renderer.domElement, null, scale, ss);
    setSizeText(`Whole view: ${p.width} × ${p.height} px`);
  }, [open, stage, scale, ss]);

  // Close popover on outside pointerdown or Escape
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

  // Cancel area select on Escape
  useEffect(() => {
    if (!selecting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        setSelecting(null);
        setDrag(null);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [selecting]);

  const runCapture = async (region: ShotRegion | null, copy = false) => {
    if (!stage || busy) return;
    setOpen(false);
    setBusy(true);
    try {
      await captureStagePng(stage, { region, scale, ss, copy, fileName: fileName(), onStatus });
    } finally {
      setBusy(false);
    }
  };

  const startSelect = (copy: boolean) => {
    setOpen(false);
    setSelecting({ copy });
    setDrag(null);
  };

  const canvasRect = selecting && stage ? stage.renderer.domElement.getBoundingClientRect() : null;
  const dragPlan = drag?.area && stage ? planShot(stage.renderer.domElement, drag.area, scale, ss) : null;

  return (
    <>
      <div ref={rootRef} className="relative">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          disabled={!stage || busy}
          className={`relative flex shrink-0 items-center gap-1 rounded px-2 py-0.5 text-xs touch:px-3 touch:py-2 disabled:opacity-40 ${TAP_MIN_44} ${
            open ? "bg-action-gradient text-white" : "bg-slate-800 text-slate-200 hover:bg-slate-700"
          }`}
          title="Save PNG screenshot or open Photo Studio"
          aria-expanded={open}
          aria-haspopup="dialog"
        >
          <Camera size={12} />
          <span className="hidden sm:inline">Screenshot</span>
        </button>

        {open && (
          <div
            role="dialog"
            aria-label="Save PNG"
            className="absolute right-0 top-full z-40 mt-2 w-72 max-w-[calc(100vw-1.5rem)] rounded-lg border border-slate-700 bg-slate-950/95 p-3 text-xs text-slate-200 shadow-2xl backdrop-blur-md"
          >
            <div className="mb-2 flex items-center justify-between">
              <span className="font-medium text-slate-100">Screenshot</span>
              <button type="button" onClick={() => setOpen(false)} className="rounded p-1 text-slate-400 hover:text-white" aria-label="Close">
                <X size={13} />
              </button>
            </div>

            {onOpenPhotoStudio && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onOpenPhotoStudio(scale, ss);
                }}
                className="mb-2.5 flex w-full items-center justify-center gap-1.5 rounded bg-action/15 px-2.5 py-2 font-medium text-action ring-1 ring-action/40 hover:bg-action/25 sm:py-1.5"
              >
                <Sparkles size={13} /> Photo Studio
              </button>
            )}

            <div className="space-y-2">
              <label className="flex items-center justify-between gap-2">
                <span className="shrink-0 text-slate-300">Size</span>
                <select
                  value={scale}
                  onChange={(e) => updateScale(Number(e.target.value))}
                  className="min-w-0 max-w-[168px] whitespace-nowrap rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-slate-200 sm:py-1"
                >
                  <option value={1}>Screen size</option>
                  <option value={2}>2× screen</option>
                  <option value={4}>4× screen</option>
                </select>
              </label>

              <label className="flex items-center justify-between gap-2">
                <span className="shrink-0 text-slate-300">Supersampling</span>
                <select
                  value={ss}
                  onChange={(e) => updateSs(Number(e.target.value))}
                  className="min-w-0 max-w-[168px] whitespace-nowrap rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-slate-200 sm:py-1"
                >
                  <option value={1}>Off</option>
                  <option value={2}>2× · smooth edges</option>
                  <option value={4}>4× · smoothest</option>
                </select>
              </label>

              <p className="text-[11px] tabular-nums text-slate-400">{sizeText}</p>
              {touchShare && (
                <p className="text-[11px] text-slate-400">Save opens the share sheet: pick Save Image to put it in Photos.</p>
              )}

              <div className="grid grid-cols-2 gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => void runCapture(null, false)}
                  className="flex items-center justify-center gap-1 rounded bg-action-gradient px-2 py-2 font-medium text-white hover:brightness-110 sm:py-1.5"
                >
                  <Download size={12} /> Whole view
                </button>
                <button
                  type="button"
                  onClick={() => startSelect(false)}
                  className="flex items-center justify-center gap-1 rounded border border-slate-600 px-2 py-2 text-slate-200 hover:bg-slate-800 sm:py-1.5"
                >
                  <Crop size={12} /> Select area
                </button>
              </div>

              {copySupported && (
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => void runCapture(null, true)}
                    className="flex items-center justify-center gap-1 rounded border border-slate-700 bg-slate-900/70 px-2 py-2 text-slate-300 hover:bg-slate-800 hover:text-white sm:py-1.5"
                  >
                    <Copy size={12} /> Copy view
                  </button>
                  <button
                    type="button"
                    onClick={() => startSelect(true)}
                    className="flex items-center justify-center gap-1 rounded border border-slate-700 bg-slate-900/70 px-2 py-2 text-slate-300 hover:bg-slate-800 hover:text-white sm:py-1.5"
                  >
                    <Crop size={12} /> Copy area
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {selecting && canvasRect && (
        <div
          className="fixed z-50 cursor-crosshair select-none touch-none bg-black/25"
          style={{ left: canvasRect.left, top: canvasRect.top, width: canvasRect.width, height: canvasRect.height }}
          onPointerDown={(e) => {
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            const x = Math.min(canvasRect.width, Math.max(0, e.clientX - canvasRect.left));
            const y = Math.min(canvasRect.height, Math.max(0, e.clientY - canvasRect.top));
            setDrag({ startX: x, startY: y, area: null });
          }}
          onPointerMove={(e) => {
            if (!drag) return;
            const qx = Math.min(canvasRect.width, Math.max(0, e.clientX - canvasRect.left));
            const qy = Math.min(canvasRect.height, Math.max(0, e.clientY - canvasRect.top));
            setDrag({
              ...drag,
              area: {
                x: Math.min(drag.startX, qx),
                y: Math.min(drag.startY, qy),
                w: Math.abs(qx - drag.startX),
                h: Math.abs(qy - drag.startY),
              },
            });
          }}
          onPointerUp={() => {
            const chosen = drag?.area && drag.area.w >= 8 && drag.area.h >= 8 ? drag.area : null;
            const copy = selecting.copy;
            setSelecting(null);
            setDrag(null);
            if (chosen) void runCapture(chosen, copy);
            else onStatus("No area selected.");
          }}
        >
          {!drag?.area && (
            <div className="pointer-events-none absolute left-1/2 top-4 -translate-x-1/2 rounded-full bg-slate-950/90 px-3 py-1 text-xs text-slate-200 shadow-lg ring-1 ring-slate-700">
              Drag to select an area · Esc cancels
            </div>
          )}
          {drag?.area && (
            <div
              className="pointer-events-none absolute border-2 border-action bg-transparent shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]"
              style={{ left: drag.area.x, top: drag.area.y, width: drag.area.w, height: drag.area.h }}
            >
              {dragPlan && (
                <span className="absolute -top-6 left-0 whitespace-nowrap rounded bg-slate-950/90 px-1.5 py-0.5 font-mono text-[11px] text-action">
                  {dragPlan.width} × {dragPlan.height}
                </span>
              )}
            </div>
          )}
        </div>
      )}
    </>
  );
}
