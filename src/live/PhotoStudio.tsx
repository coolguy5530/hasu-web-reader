import { useCallback, useEffect, useRef, useState } from "react";
import { BookmarkPlus, ChevronDown, ChevronUp, Download, Grid, RotateCcw, Trash2, X } from "lucide-react";
import { GameRange } from "../components/GameRange";
import type { LiveStage } from "./LiveStage";
import {
  buildContactSheet,
  captureStagePng,
  frameCrop,
  pickSixExpressions,
  renderExpressionTiles,
  savePicture,
  type ExpressionTile,
  type ShotRegion,
} from "./screenshot";

const BOOKMARKS_KEY = "hasu.camera.bookmarks.v1";

interface LightPreset {
  label: string;
  dir: [number, number, number];
  color: [number, number, number];
}

const LIGHT_PRESETS: Record<string, LightPreset> = {
  "Golden hour": { label: "Golden hour", dir: [-0.9, 0.35, 0.55], color: [1.16, 0.91, 0.72] },
  Moonlight: { label: "Moonlight", dir: [0.8, 0.6, -0.2], color: [0.67, 0.79, 1.09] },
  Concert: { label: "Concert", dir: [-1, 0.1, -0.5], color: [1.12, 0.72, 1.16] },
  Portrait: { label: "Portrait", dir: [0.3, 0.65, 1], color: [1.06, 1.02, 1.0] },
};

const RATIOS = [
  { value: 0, label: "Full view" },
  { value: 1, label: "1:1 · Avatar" },
  { value: 0.8, label: "4:5 · Post" },
  { value: 9 / 16, label: "9:16 · Phone" },
  { value: 16 / 9, label: "16:9 · Desktop" },
];

type GuideMode = "thirds" | "center" | "none";
type GazeMode = "recorded" | "camera" | "front";

interface CameraBookmark {
  position: [number, number, number];
  target: [number, number, number];
  fov: number;
  ratio: number;
}

interface StudioSnapshot extends CameraBookmark {
  guides: GuideMode;
  light: string;
  gaze: GazeMode;
  targetCid: number | null;
}

function loadBookmarks(): CameraBookmark[] {
  try {
    const raw = JSON.parse(localStorage.getItem(BOOKMARKS_KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw
      .filter(
        (s: unknown): s is CameraBookmark =>
          typeof s === "object" &&
          s !== null &&
          Array.isArray((s as CameraBookmark).position) &&
          (s as CameraBookmark).position.length === 3 &&
          Array.isArray((s as CameraBookmark).target) &&
          (s as CameraBookmark).target.length === 3 &&
          Number.isFinite((s as CameraBookmark).fov) &&
          Number.isFinite((s as CameraBookmark).ratio),
      )
      .slice(0, 12);
  } catch {
    return [];
  }
}

/** Approximate 35 mm equivalent focal length from vertical FOV (24 mm sensor height). */
const fovToMm = (fovDeg: number) => 12 / Math.tan(((fovDeg * Math.PI) / 180) / 2);
const mmToFov = (mm: number) => (2 * Math.atan(12 / mm) * 180) / Math.PI;
/** One decimal below 10 mm, where a slider step is under 0.1 mm; whole mm above. */
const formatMm = (mm: number) => (mm < 9.95 ? mm.toFixed(1) : String(Math.round(mm)));

/** Lens slider: log scale, so each doubling of focal length gets the same width of track. */
const LENS_MM_MIN = 8;
const LENS_MM_MAX = 400;
const LENS_STEPS = 500;
const LENS_LOG_RANGE = Math.log(LENS_MM_MAX / LENS_MM_MIN);
const mmToLensStep = (mm: number) => {
  const clamped = Math.min(LENS_MM_MAX, Math.max(LENS_MM_MIN, mm));
  return Math.round((Math.log(clamped / LENS_MM_MIN) / LENS_LOG_RANGE) * LENS_STEPS);
};
const lensStepToMm = (step: number) => LENS_MM_MIN * Math.exp((step / LENS_STEPS) * LENS_LOG_RANGE);

export default function PhotoStudio({
  stage,
  scale,
  ss,
  fileName,
  onClose,
  onStatus,
  onCameraTaken,
}: {
  stage: LiveStage;
  scale: number;
  ss: number;
  fileName: () => string;
  onClose: () => void;
  onStatus: (msg: string, isError?: boolean) => void;
  /** Photo Studio moved the camera itself (setCameraSnapshot): the viewer's free orbit now, not on air, a fixed view,
   * the fan cam or following a member. */
  onCameraTaken: () => void;
}) {
  // who's on stage changes as the live plays: read again whenever the Subject menu is opened
  const [visibleMembers, setVisibleMembers] = useState(() => stage.getVisibleMembers());
  const refreshMembers = () => setVisibleMembers(stage.getVisibleMembers());
  const [ratio, setRatio] = useState(0);
  const [guides, setGuides] = useState<GuideMode>("thirds");
  const [light, setLight] = useState("");
  const [gaze, setGaze] = useState<GazeMode>("recorded");
  const [targetCid, setTargetCid] = useState<number | null>(() => visibleMembers[0]?.cid ?? null);
  const [fov, setFov] = useState(() => stage.camera.fov);
  const [folded, setFolded] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [bookmarks, setBookmarks] = useState<CameraBookmark[]>(loadBookmarks);
  const [selectedBookmark, setSelectedBookmark] = useState<string>("");
  const [tiles, setTiles] = useState<ExpressionTile[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [cropRect, setCropRect] = useState<ShotRegion>({ x: 0, y: 0, w: 0, h: 0 });
  const [canvasOffset, setCanvasOffset] = useState({ left: 0, top: 0 });

  // the view as Photo Studio opened (Reset, Before), taken on the first render
  const originalRef = useRef<StudioSnapshot | null>(null);
  originalRef.current ??= {
    ...stage.getCameraSnapshot(),
    ratio: 0,
    guides: "thirds",
    light: "",
    gaze: "recorded",
    targetCid,
  };
  const afterRef = useRef<StudioSnapshot | null>(null);

  // Clean up overrides on unmount
  useEffect(() => {
    return () => {
      stage.setPhotoLighting(null);
      stage.setPhotoGaze("recorded", null);
    };
  }, [stage]);

  // Track canvas size & position for the framing guide overlay
  const updateCrop = useCallback(() => {
    const el = stage.renderer.domElement;
    const rect = el.getBoundingClientRect();
    setCanvasOffset({ left: rect.left, top: rect.top });
    setCropRect(frameCrop(rect.width, rect.height, ratio));
  }, [stage, ratio]);

  useEffect(() => {
    updateCrop();
    const ro = new ResizeObserver(updateCrop);
    ro.observe(stage.renderer.domElement);
    window.addEventListener("resize", updateCrop);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", updateCrop);
    };
  }, [stage, updateCrop]);

  // Apply lighting override
  useEffect(() => {
    const preset = LIGHT_PRESETS[light] ?? null;
    stage.setPhotoLighting(preset ? { dir: preset.dir, color: preset.color } : null);
  }, [stage, light]);

  // Apply gaze override
  useEffect(() => {
    stage.setPhotoGaze(gaze, targetCid);
  }, [stage, gaze, targetCid]);

  /** The subject is who the gaze and the expression sheet act on, and the camera turns to frame her (or everyone). */
  const chooseSubject = (cid: number | null) => {
    setTargetCid(cid);
    const el = stage.renderer.domElement;
    const measured = ratio > 0 && cropRect.w > 0 && cropRect.h > 0 && el.clientWidth > 0 && el.clientHeight > 0;
    const crop = measured ? { w: cropRect.w / el.clientWidth, h: cropRect.h / el.clientHeight } : undefined;
    if (stage.frameMembers(cid === null ? [] : [cid], crop)) onCameraTaken();
    else onStatus(cid === null ? "Nobody is on stage right now." : "She isn't on stage right now.");
  };

  // Esc closes expression sheet first, then Photo Studio
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (tiles) setTiles(null);
        else onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, tiles]);

  const lensMm = fovToMm(fov);

  const applyFov = (nextFov: number) => {
    setFov(nextFov);
    stage.camera.fov = nextFov;
    stage.camera.updateProjectionMatrix();
    stage.invalidate();
  };

  const applySnapshot = (snap: StudioSnapshot) => {
    stage.setCameraSnapshot({ position: snap.position, target: snap.target, fov: snap.fov });
    onCameraTaken();
    setFov(snap.fov);
    setRatio(snap.ratio);
    setGuides(snap.guides);
    setLight(snap.light);
    setGaze(snap.gaze);
    setTargetCid(snap.targetCid);
  };

  const toggleCompare = () => {
    if (!comparing) {
      const cam = stage.getCameraSnapshot();
      afterRef.current = { ...cam, ratio, guides, light, gaze, targetCid };
      if (originalRef.current) applySnapshot(originalRef.current);
      setComparing(true);
    } else {
      if (afterRef.current) applySnapshot(afterRef.current);
      afterRef.current = null;
      setComparing(false);
    }
  };

  const resetAll = () => {
    if (originalRef.current) applySnapshot(originalRef.current);
    setComparing(false);
  };

  const persistBookmarks = (next: CameraBookmark[]) => {
    setBookmarks(next);
    try { localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(next)); } catch {}
  };

  const addBookmark = () => {
    if (bookmarks.length >= 12) return;
    const snap = stage.getCameraSnapshot();
    const next = [...bookmarks, { ...snap, ratio }];
    persistBookmarks(next);
    setSelectedBookmark(String(next.length - 1));
  };

  const dropBookmark = () => {
    const i = Number(selectedBookmark);
    if (!Number.isInteger(i) || i < 0 || i >= bookmarks.length) return;
    const next = bookmarks.filter((_, idx) => idx !== i);
    persistBookmarks(next);
    setSelectedBookmark("");
  };

  const recallBookmark = (val: string) => {
    setSelectedBookmark(val);
    const i = Number(val);
    if (!val || !Number.isInteger(i) || !bookmarks[i]) return;
    const b = bookmarks[i];
    stage.setCameraSnapshot({ position: b.position, target: b.target, fov: b.fov });
    onCameraTaken();
    setFov(b.fov);
    setRatio(b.ratio);
  };

  const targetMember = visibleMembers.find((m) => m.cid === targetCid) ?? visibleMembers[0] ?? null;

  const generateExpressionSheet = () => {
    if (!targetMember?.hasFace) {
      onStatus("No member with facial expressions is visible on stage.", true);
      return;
    }
    const choices = pickSixExpressions(targetMember.expressionKeys);
    if (choices.length === 0) {
      onStatus("No expression clips found for this member.", true);
      return;
    }
    try {
      const rendered = renderExpressionTiles(stage, targetMember.cid, cropRect, choices);
      setTiles(rendered);
    } catch (e) {
      onStatus(`Could not render expressions: ${e instanceof Error ? e.message : String(e)}`, true);
    }
  };

  const saveCanvas = async (canvas: HTMLCanvasElement, suffix: string) => {
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
    if (!blob) {
      onStatus("Could not encode PNG.", true);
      return;
    }
    const res = await savePicture(blob, `${fileName()}-${suffix}.png`);
    if (res !== "cancelled") onStatus(`Saved ${suffix}.png (${canvas.width} × ${canvas.height} px).`);
  };

  const saveFramedPng = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await captureStagePng(stage, {
        region: ratio > 0 ? cropRect : null,
        scale,
        ss,
        fileName: fileName(),
        onStatus,
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {/* Framing crop overlay & composition guides */}
      {cropRect.w > 0 && cropRect.h > 0 && (
        <div
          className="pointer-events-none fixed z-30 border border-action/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.55)]"
          style={{
            left: canvasOffset.left + cropRect.x,
            top: canvasOffset.top + cropRect.y,
            width: cropRect.w,
            height: cropRect.h,
          }}
        >
          {guides === "thirds" && (
            <>
              <div className="absolute inset-y-0 left-1/3 w-px bg-white/30" />
              <div className="absolute inset-y-0 left-2/3 w-px bg-white/30" />
              <div className="absolute inset-x-0 top-1/3 h-px bg-white/30" />
              <div className="absolute inset-x-0 top-2/3 h-px bg-white/30" />
            </>
          )}
          {guides === "center" && (
            <>
              <div className="absolute inset-y-0 left-1/2 w-px bg-white/35" />
              <div className="absolute inset-x-0 top-1/2 h-px bg-white/35" />
            </>
          )}
        </div>
      )}

      {/* Floating Photo Studio panel */}
      <section
        aria-label="Photo Studio"
        className="fixed right-3 top-3 z-40 w-72 max-w-[calc(100vw-1.5rem)] rounded-lg border border-slate-700 bg-slate-950/90 p-3 text-xs text-slate-200 shadow-2xl backdrop-blur-md"
      >
        <div className="flex items-center gap-1.5">
          <strong className="mr-auto text-sm text-action">Photo Studio</strong>
          {!tiles && (
            <button
              type="button"
              onClick={toggleCompare}
              aria-pressed={comparing}
              className={`rounded px-2.5 py-1.5 text-[11px] sm:px-2 sm:py-1 ${comparing ? "bg-action-gradient text-white font-semibold" : "bg-slate-800 hover:bg-slate-700"}`}
            >
              {comparing ? "Back to edit" : "Before"}
            </button>
          )}
          <button
            type="button"
            onClick={() => setFolded((v) => !v)}
            className="rounded bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700 sm:p-1"
            title={folded ? "Expand" : "Fold"}
            aria-label={folded ? "Expand" : "Fold"}
          >
            {folded ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded bg-slate-700 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-slate-600 sm:px-2 sm:py-1"
          >
            Done
          </button>
        </div>

        {!folded && !tiles && (
          <fieldset disabled={comparing} className="mt-3 space-y-2 disabled:opacity-50">
            <label className="flex items-center justify-between gap-2">
              <span className="text-slate-400">Frame</span>
              <select
                value={ratio}
                onChange={(e) => setRatio(Number(e.target.value))}
                className="w-40 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-200"
              >
                {RATIOS.map((r) => (
                  <option key={r.label} value={r.value}>{r.label}</option>
                ))}
              </select>
            </label>

            <label className="flex items-center justify-between gap-2">
              <span className="text-slate-400">Guides</span>
              <select
                value={guides}
                onChange={(e) => setGuides(e.target.value as GuideMode)}
                className="w-40 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-200"
              >
                <option value="thirds">Rule of thirds</option>
                <option value="center">Symmetry</option>
                <option value="none">Off</option>
              </select>
            </label>

            <label className="flex items-center justify-between gap-2">
              <span className="text-slate-400">Light</span>
              <select
                value={light}
                onChange={(e) => setLight(e.target.value)}
                className="w-40 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-200"
              >
                <option value="">Scene light</option>
                {Object.values(LIGHT_PRESETS).map((p) => (
                  <option key={p.label} value={p.label}>{p.label}</option>
                ))}
              </select>
            </label>

            <label className="flex items-center justify-between gap-2">
              <span className="text-slate-300">Lens ({formatMm(lensMm)} mm)</span>
              <GameRange
                min={0}
                max={LENS_STEPS}
                step={1}
                value={mmToLensStep(lensMm)}
                aria-valuetext={`${formatMm(lensMm)} mm`}
                onChange={(e) => applyFov(mmToFov(lensStepToMm(Number(e.target.value))))}
                className="w-40"
              />
            </label>

            {visibleMembers.length > 0 && (
              <label className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Subject</span>
                <select
                  value={targetCid ?? ""}
                  onPointerDown={refreshMembers}
                  onFocus={refreshMembers}
                  onChange={(e) => chooseSubject(e.target.value ? Number(e.target.value) : null)}
                  className="w-40 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-200"
                >
                  <option value="">All visible</option>
                  {visibleMembers.map((m) => (
                    <option key={m.cid} value={m.cid}>{m.name}</option>
                  ))}
                </select>
              </label>
            )}

            <label className="flex items-center justify-between gap-2">
              <span className="text-slate-400">Gaze</span>
              <select
                value={gaze}
                onChange={(e) => setGaze(e.target.value as GazeMode)}
                className="w-40 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-200"
              >
                <option value="recorded">Recorded</option>
                <option value="camera">Look at camera</option>
                <option value="front">Look forward</option>
              </select>
            </label>

            <div className="flex items-center gap-1 pt-0.5">
              <select
                aria-label="Camera bookmarks"
                value={selectedBookmark}
                onChange={(e) => recallBookmark(e.target.value)}
                className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-200"
              >
                <option value="">Camera bookmarks ({bookmarks.length})</option>
                {bookmarks.map((b, i) => (
                  <option key={i} value={String(i)}>
                    Shot {i + 1} · {formatMm(fovToMm(b.fov))} mm
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={addBookmark}
                disabled={bookmarks.length >= 12}
                title="Save camera bookmark"
                className="rounded bg-slate-800 p-1.5 hover:bg-slate-700 disabled:opacity-40"
              >
                <BookmarkPlus size={13} />
              </button>
              <button
                type="button"
                onClick={dropBookmark}
                disabled={!selectedBookmark}
                title="Remove selected bookmark"
                className="rounded bg-slate-800 p-1.5 hover:bg-slate-700 disabled:opacity-40"
              >
                <Trash2 size={13} />
              </button>
            </div>

            <button
              type="button"
              onClick={generateExpressionSheet}
              disabled={!targetMember?.hasFace}
              className="flex w-full items-center justify-center gap-1.5 rounded border border-slate-600 py-2 text-slate-200 hover:bg-slate-800 disabled:opacity-40 sm:py-1.5"
            >
              <Grid size={12} /> Compare 6 expressions
            </button>

            <div className="flex items-center gap-1.5 pt-1">
              <button
                type="button"
                onClick={resetAll}
                className="flex items-center justify-center gap-1 rounded border border-slate-700 px-2.5 py-2 text-slate-300 hover:bg-slate-800 sm:py-1.5"
              >
                <RotateCcw size={12} /> Reset
              </button>
              <button
                type="button"
                onClick={() => void saveFramedPng()}
                disabled={busy}
                className="flex flex-1 items-center justify-center gap-1.5 rounded bg-action-gradient py-2 font-semibold text-white enabled:hover:brightness-110 disabled:opacity-50 sm:py-1.5"
              >
                <Download size={12} /> {busy ? "Rendering…" : "Save PNG"}
              </button>
            </div>
          </fieldset>
        )}
      </section>

      {/* Centered lightbox modal for 6-expression contact sheet */}
      {tiles && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Compare 6 expressions"
          onClick={(e) => {
            if (e.target === e.currentTarget) setTiles(null);
          }}
        >
          <div className="flex max-h-[90vh] w-full max-w-3xl flex-col rounded-xl border border-slate-700 bg-slate-950/95 p-4 text-xs text-slate-200 shadow-2xl">
            <div className="mb-2 flex items-center gap-2">
              <strong className="mr-auto text-sm text-action">
                {targetMember ? `${targetMember.name} · 6 expressions` : "6 expressions"}
              </strong>
              <button
                type="button"
                onClick={() => setTiles(null)}
                className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                aria-label="Close"
              >
                <X size={15} />
              </button>
            </div>
            <p className="mb-3 text-[11px] text-slate-400">Click any expression to save it as a PNG, or save the full 3×2 contact sheet.</p>
            <div className="grid min-h-0 flex-1 grid-cols-2 gap-2.5 overflow-y-auto sm:grid-cols-3">
              {tiles.map((tile) => (
                <button
                  key={tile.key}
                  type="button"
                  onClick={() => void saveCanvas(tile.canvas, tile.key)}
                  className="group overflow-hidden rounded-lg border border-slate-700 bg-slate-900 text-center hover:border-action"
                >
                  <img src={tile.dataUrl} alt={tile.label} className="aspect-[4/3] w-full object-cover" />
                  <span className="block truncate px-2 py-1.5 text-xs font-medium text-slate-200 group-hover:text-action">
                    {tile.label}
                  </span>
                </button>
              ))}
            </div>
            <div className="mt-3 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setTiles(null)}
                className="rounded border border-slate-700 px-3 py-2 text-slate-300 hover:bg-slate-800 sm:py-1.5"
              >
                Back
              </button>
              <button
                type="button"
                onClick={() => void saveCanvas(buildContactSheet(tiles), "expressions")}
                className="flex items-center justify-center gap-1.5 rounded bg-action-gradient px-3.5 py-2 font-semibold text-white hover:brightness-110 sm:py-1.5"
              >
                <Download size={13} /> Save sheet
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
