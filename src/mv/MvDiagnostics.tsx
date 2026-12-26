/**
 * The MV player's diagnostics panel (G, the side panel's Performance & diagnostics button, ?debug=1), as the Fes×LIVE
 * viewer's (LiveViewer's DiagnosticsPanel): why playback is slow (perfInfo.ts's device line and hints), the frame
 * timings, the memory and load graphs (refreshed twice a second while open), what the MV has loaded, the crash reports
 * kept on this device (diagnostics.ts), and a report to copy.
 */
import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { Spark } from "../components/Spark";
import { copyText } from "../components/copyText";
import { clearCrashReports, crashReports } from "../live/diagnostics";
import { FrameStats, deviceInfo, deviceLine, perfHints, type DeviceInfo, type PerfAdvice } from "../engine/perfInfo";
import type { MvStage } from "./MvStage";

const MV_ADVICE: PerfAdvice = {
  gpu: "A lower resolution, or the MV's effects or post effects off (View), helps most.",
  work: "fewer dancers, or skirt & hair motion off (View), helps most.",
};

type StageNumbers = ReturnType<MvStage["diagnostics"]>;

interface Sample {
  at: number;
  heapMB: number | null;
  textureMB: number;
  textures: number;
  fps: number;
  dancers: number;
}

const HISTORY = 240; // 2 minutes at 2 a second

export function MvDiagnostics({ stage, frames, fpsCap, extra, onClose }: {
  stage: MvStage | null;
  frames: FrameStats;
  /** the frame-rate setting (0 = none): a frame rate at the cap isn't slow */
  fpsCap: number;
  /** what the player knows that the stage doesn't (the MV, the time, the settings), for the report */
  extra: () => Record<string, unknown>;
  onClose: () => void;
}) {
  const device = useRef<DeviceInfo | null>(null);
  if (!device.current && stage) device.current = deviceInfo(stage.renderer);
  const [history, setHistory] = useState<Sample[]>([]);
  /** the stage's numbers, read once per sample (they walk the whole scene) */
  const [d, setD] = useState<StageNumbers | null>(() => stage?.diagnostics() ?? null);
  const [reports, setReports] = useState(crashReports);
  const [copied, setCopied] = useState(false);
  const [shown, setShown] = useState<string | null>(null);
  useEffect(() => {
    const id = window.setInterval(() => {
      if (!stage) return;
      const d = stage.diagnostics();
      setD(d);
      const heap = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
      const f = frames.summary();
      setHistory((h) => [
        ...h.slice(-(HISTORY - 1)),
        { at: performance.now(), heapMB: heap ? heap.usedJSHeapSize / 1e6 : null, textureMB: d.textureMB, textures: d.textures, fps: f?.fps ?? 0, dancers: d.dancers.ready },
      ]);
    }, 500);
    return () => window.clearInterval(id);
  }, [stage, frames]);

  const f = frames.summary();
  const canvas = stage?.renderer.domElement;
  const hints =
    device.current && d && canvas
      ? perfHints(device.current, f, { width: canvas.width, height: canvas.height, pixelRatio: d.pixelRatio }, { textureMB: d.textureMB, rigs: d.dancers.ready, astcRigs: d.dancers.ready }, fpsCap, MV_ADVICE)
      : [];
  const heap = (performance as Performance & { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } }).memory;
  const mb = (b: number) => `${(b / 1e6).toFixed(1)} MB`;
  const report = () => ({
    at: new Date().toISOString(),
    userAgent: navigator.userAgent,
    device: device.current,
    frames: f,
    hints,
    stage: d,
    canvas: canvas ? `${canvas.width}×${canvas.height}` : null,
    heapMB: heap ? Math.round(heap.usedJSHeapSize / 1e6) : null,
    ...extra(),
    crashes: reports,
  });
  const copy = async () => {
    const text = JSON.stringify(report(), null, 1);
    if (await copyText(text)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } else setShown(text);
  };
  const hasHeap = history.some((s) => s.heapMB !== null);

  return (
    <div className="absolute bottom-2 left-2 z-20 max-h-[70%] w-[min(22rem,calc(100%-1rem))] overflow-y-auto rounded-lg bg-black/85 p-2.5 font-mono text-[11px] leading-snug text-slate-200 ring-1 ring-slate-700">
      <div className="mb-1 flex items-center justify-between font-sans text-xs font-medium text-slate-300">
        Diagnostics
        <button onClick={onClose} className="p-1 text-slate-500 hover:text-slate-200" aria-label="Close diagnostics">
          <X size={13} />
        </button>
      </div>
      {hints.length ? (
        <div className="mb-1.5 space-y-1 rounded bg-amber-500/10 p-1.5 font-sans text-amber-200">
          {hints.map((h) => (
            <div key={h}>{h}</div>
          ))}
        </div>
      ) : null}
      {device.current && <div className="mb-1 break-words text-slate-300">device: {deviceLine(device.current)}</div>}
      <div className="mb-1.5 text-slate-300">
        frames:{" "}
        {f
          ? `${f.fps} fps · frame ${f.intervalP50} ms (95%: ${f.intervalP95}, worst ${f.intervalMax}) · viewer JS ${f.workP50} ms (95%: ${f.workP95}) · ${f.long} over 50 ms`
          : "play for a few seconds to measure"}
      </div>
      <div className="mb-1.5 grid gap-y-1.5 font-sans">
        <Spark label="Texture memory (est.)" history={history} pick={(s) => s.textureMB} format={(v) => `${v.toFixed(0)} MB`} />
        {hasHeap && <Spark label="JS heap" history={history} pick={(s) => s.heapMB ?? 0} format={(v) => `${v.toFixed(0)} MB`} />}
        <Spark label="Dancers loaded" history={history} pick={(s) => s.dancers} format={(v) => v.toFixed(0)} />
        <Spark label="GPU textures" history={history} pick={(s) => s.textures} format={(v) => v.toFixed(0)} />
        <Spark label="Frames drawn / s" history={history} pick={(s) => s.fps} format={(v) => v.toFixed(0)} />
      </div>
      {d ? (
        <>
          <div>
            dancers: {d.dancers.ready} of {d.dancers.total} loaded ({d.textureMB.toFixed(0)} MB of textures in the scene, est.)
          </div>
          <div>
            MV: stage {d.stage ? "loaded" : "none"} · effects {d.effects ? "loaded" : "none"} · post effects {d.post ? "loaded" : "none"}
          </div>
          <div>
            GPU: {d.geometries} geometries, {d.textures} textures, {d.calls} draws, {Math.round(d.triangles / 1000)}k triangles, canvas{" "}
            {canvas ? `${canvas.width}×${canvas.height}` : "?"} (pixel ratio {d.pixelRatio.toFixed(2)})
          </div>
          <div>JS heap: {heap ? `${mb(heap.usedJSHeapSize)} of ${mb(heap.jsHeapSizeLimit)}` : "not exposed by this browser"}</div>
        </>
      ) : (
        <div className="text-slate-500">Waiting for the stage…</div>
      )}
      <div className="mt-2 font-sans text-xs font-medium text-slate-300">Crashes on this device ({reports.length})</div>
      {reports.length === 0 && <div className="text-slate-500">None recorded.</div>}
      {[...reports].reverse().map((r) => (
        <div key={r.at} className="mt-1 border-t border-slate-800 pt-1">
          <div>
            {new Date(r.at).toLocaleString()} · {r.live} · up {r.uptime} s · {r.quality}
          </div>
          {r.perf?.device && (
            <div className="break-words text-slate-400">
              {deviceLine(r.perf.device)}
              {r.perf.frames ? ` · ${r.perf.frames.fps} fps` : ""}
            </div>
          )}
          {r.actions.length > 0 && <div className="text-slate-500">{r.actions.join(" → ")}</div>}
        </div>
      ))}
      <div className="mt-2 flex flex-wrap gap-1.5 font-sans">
        <button onClick={copy} className="rounded bg-slate-800 px-2 py-1 text-slate-200 hover:bg-slate-700">
          {copied ? "Copied" : "Copy report"}
        </button>
        {reports.length > 0 && (
          <button
            onClick={() => {
              clearCrashReports();
              setReports([]);
            }}
            className="rounded bg-slate-800 px-2 py-1 text-slate-200 hover:bg-slate-700"
          >
            Clear crash reports
          </button>
        )}
      </div>
      {shown && (
        <textarea
          readOnly
          value={shown}
          aria-label="Report (select and copy)"
          className="mt-2 h-32 w-full rounded bg-slate-950 p-1 text-[10px] text-slate-300"
          onFocus={(e) => e.currentTarget.select()}
        />
      )}
    </div>
  );
}
