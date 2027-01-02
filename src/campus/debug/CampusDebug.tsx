/**
 * The campus walk's debug mode and diagnostics (docs/campus.md, "Debug mode"), as the choreo viewer's (`?debug=1`, G):
 *
 * - The diagnostics panel (G, or ` then the overlay's Performance): why frames are slow (perfInfo.ts: the GPU, frame
 *   timings against the page's own work, hints), each frame's work by phase (framePhases.ts), two minutes of graphs, the
 *   stage's counters, the walk's log (campusLog.ts), the crash reports kept on this device, and Copy report.
 * - The debug mode (` or F3, or `?debug=1`): the overlay of numbers games show (frame time, where she is, the day, who's
 *   met), and its tools: a free camera (V; X puts her where it looks), the collision and paths views (H, N), the school
 *   day's clock sped up ([ and ]), the HUD hidden (U). Touch screens get the tools as buttons.
 *
 * Always on, from the page's start: the log, the frame phases, a sample every 500 ms (the panel's graphs; the scene's
 * texture memory only while the panel is open) and the crash guard (live/diagnostics.ts, its own "campus" reports). `window.__campusReport()` and `window.__campusLog()` give the
 * report and the log to devtools and test drivers.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import type { CampusDiagnostics, CampusStage } from "../campusStage";
import type { KeyLike } from "../walkState";
import { CrashGuard, clearCrashReports, crashReportsOf, type CrashReport } from "../../live/diagnostics";
import { deviceInfo, deviceLine, perfHints, type DeviceInfo, type PerfAdvice, type PerfSnapshot } from "../../engine/perfInfo";
import { Spark } from "../../components/Spark";
import { copyText } from "../../components/copyText";
import { KeyCap } from "../hud/KeyCap";
import { infoOf } from "../season";
import { campusLog, logLines, logText, onLogLine, tapConsole, type LogLine } from "./campusLog";
import { DebugViews } from "./debugViews";
import { phaseWords, type PhaseSummary } from "./framePhases";

const NS = "campus";
const SAMPLE_MS = 500;
const HISTORY = 240; // two minutes
/** The scene's texture memory is counted this often (a walk through the scene). */
const TEXTURES_EVERY_MS = 2000;
/** The clock's speeds in the debug mode ([ and ]). */
const RATES = [1, 10, 60, 240];

/** What to try in the walk when frames are slow (perfInfo.perfHints). */
const CAMPUS_ADVICE: PerfAdvice = {
  gpu: "A smaller window helps most.",
  work: "fewer members nearby helps most (the crowd off, a room instead of the campus).",
};

interface Sample {
  /** performance.now() */
  at: number;
  fps: number;
  /** The median frame interval and the page's own work in it (ms), 0 until measured. */
  frameMs: number;
  workMs: number;
  textureMB: number;
  heapMB: number | null;
  drawCalls: number;
  triangles: number;
  members: number;
}

type Heap = { usedJSHeapSize: number; jsHeapSizeLimit: number };
const heap = () => (performance as Performance & { memory?: Heap }).memory ?? null;

declare global {
  interface Window {
    __campusReport?: () => object;
    __campusLog?: () => string;
  }
}

export interface CampusDebug {
  /** The debug mode (the overlay and its tools). */
  on: boolean;
  setOn: (on: boolean) => void;
  panel: boolean;
  setPanel: (open: boolean) => void;
  /** The HUD hidden (U): only the 3D view, and the way back. */
  hideHud: boolean;
  setHideHud: (hide: boolean) => void;
  /** The panel and the overlay, drawn over the walk (null while neither shows). */
  layer: ReactNode;
}

/**
 * The debug mode and diagnostics for the walk on `stage` (null until it's made). The keys go first, before the walk's
 * (CampusStage.debugKeys): ` and F3 always, G always (as the choreo viewer's), the tools' only in the debug mode.
 */
export function useCampusDebug(stage: CampusStage | null, touch: boolean): CampusDebug {
  const [on, setOn] = useState(() => new URLSearchParams(location.search).get("debug") === "1");
  // (a phone's screen fits the overlay or the panel's sheet, not both: the overlay's Performance opens it)
  const [panel, setPanel] = useState(on && !touch);
  const [hideHud, setHideHud] = useState(false);
  const [, redraw] = useState(0);
  const views = useRef<DebugViews | null>(null);
  const history = useRef<Sample[]>([]);
  const device = useRef<DeviceInfo | null>(null);
  const latest = useRef<{ diag: CampusDiagnostics; perf: PerfSnapshot; phases: PhaseSummary[] } | null>(null);
  const guard = useRef<CrashGuard<CampusDiagnostics> | null>(null);
  const panelRef = useRef(panel);
  panelRef.current = panel;

  // the log keeps the console's [campus] lines from the start
  useEffect(tapConsole, []);

  // the debug views, the sampling and the crash guard, for this stage
  useEffect(() => {
    if (!stage) return;
    device.current = deviceInfo(stage.renderer);
    campusLog(`device: ${deviceLine(device.current)}`);
    const v = new DebugViews(stage.debugLayer, () => stage.walkableGround, () => stage.npcs);
    views.current = v;
    stage.debugFrame = (dt) => v.frame(dt);
    const g = new CrashGuard<CampusDiagnostics>("campus", "-", (r) => {
      campusLog(`the last visit closed while on screen (up ${r.uptime} s, at ${r.stats?.place ?? "?"}; the panel has its report)`, "warn");
    }, NS);
    guard.current = g;
    // (the walk's events, the crash report's "last few actions")
    // (the console's warnings, a library's included, would push her actions out of its last few)
    const stopNotes = onLogLine((l) => {
      if (l.own || l.level === "error") g.note(l.level === "info" ? l.text : `${l.level}: ${l.text}`);
    });
    let lastDrawn = stage.perf.drawn, lastAt = performance.now(), lastTextures = 0, textureMB = 0;
    const sample = () => {
      const now = performance.now();
      // (a walk through the whole scene: only while the panel shows it)
      const countTextures = panelRef.current && now - lastTextures > TEXTURES_EVERY_MS;
      const diag = stage.diagnostics(countTextures);
      if (countTextures) {
        lastTextures = now;
        textureMB = diag.textureMB ?? 0;
      } else diag.textureMB = textureMB;
      const frames = stage.perf.summary();
      const d = device.current && { ...device.current, screen: `${innerWidth}×${innerHeight}`, devicePixelRatio: Math.round(devicePixelRatio * 1000) / 1000 };
      const perf: PerfSnapshot = {
        device: d,
        frames,
        // (no ASTC count for the walk's members: their textures' format isn't the hint here)
        hints: d ? perfHints(d, frames, diag.canvas, { textureMB, rigs: diag.members.drawn, astcRigs: diag.members.drawn }, 0, CAMPUS_ADVICE) : [],
      };
      latest.current = { diag, perf, phases: stage.perf.phases() };
      g.beat(diag, "-", perf);
      const drawn = stage.perf.drawn;
      const h = heap();
      history.current.push({
        at: now,
        fps: ((drawn - lastDrawn) * 1000) / Math.max(1, now - lastAt),
        frameMs: frames?.intervalP50 ?? 0,
        workMs: frames?.workP50 ?? 0,
        textureMB,
        heapMB: h ? h.usedJSHeapSize / 1e6 : null,
        drawCalls: diag.drawCalls,
        triangles: diag.triangles / 1e6,
        members: diag.members.drawn,
      });
      if (history.current.length > HISTORY) history.current.shift();
      lastDrawn = drawn;
      lastAt = now;
    };
    const id = window.setInterval(sample, SAMPLE_MS);
    return () => {
      window.clearInterval(id);
      stopNotes();
      g.stop();
      guard.current = null;
      stage.debugFrame = undefined;
      v.dispose();
      views.current = null;
    };
  }, [stage]);

  /** Everything about this visit, for Copy report and window.__campusReport(). */
  const report = useCallback(() => {
    const h = heap(); // (MemoryInfo's fields are getters: copied one by one)
    return {
      at: new Date().toISOString(),
      url: location.href,
      ...(latest.current?.perf ?? { device: device.current, frames: null, hints: [] }),
      phases: latest.current?.phases ?? null,
      stats: stage?.diagnostics(true) ?? null,
      heap: h && { used: h.usedJSHeapSize, limit: h.jsHeapSizeLimit },
      log: logLines().slice(-200),
      crashes: crashReportsOf<CampusDiagnostics>(NS),
    };
  }, [stage]);
  useEffect(() => {
    window.__campusReport = report;
    window.__campusLog = () => logText();
    return () => {
      delete window.__campusReport;
      delete window.__campusLog;
    };
  }, [report]);

  // the tools' state lives in the stage and the views: the overlay draws it again as they change
  const tool = useCallback((what: "free" | "teleport" | "collision" | "paths" | "slower" | "faster") => {
    const v = views.current;
    if (!stage || !v) return;
    if (what === "free") {
      if (!stage.setFreeCam(!stage.freeCamOn)) campusLog("no free camera here (a minigame or a show has the view)");
    } else if (what === "teleport") {
      if (!stage.teleportToView()) campusLog("nowhere to put her there (free camera only; aim at a floor)");
    } else if (what === "collision") v.collisionOn = !v.collisionOn;
    else if (what === "paths") v.pathsOn = !v.pathsOn;
    else {
      const i = RATES.indexOf(stage.schedule.rate);
      const next = RATES[Math.max(0, Math.min(RATES.length - 1, (i < 0 ? 0 : i) + (what === "faster" ? 1 : -1)))];
      stage.schedule.rate = next;
      campusLog(`the clock at ×${next}`);
    }
    redraw((n) => n + 1);
  }, [stage]);

  // leaving the debug mode puts the walk back as it was
  useEffect(() => {
    if (on || !stage) return;
    stage.setFreeCam(false);
    stage.schedule.rate = 1;
    if (views.current) views.current.collisionOn = views.current.pathsOn = false;
    setHideHud(false);
  }, [on, stage]);

  const onRef = useRef(on);
  onRef.current = on;
  useEffect(() => {
    if (!stage) return;
    stage.debugKeys = (e) => {
      const k = e as KeyLike & Partial<Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "isComposing">>;
      // (Ctrl+G and the like are the browser's; a JIS keyboard's 半角/全角 is "Backquote" too, but its key isn't `)
      if (e.repeat || k.ctrlKey || k.metaKey || k.altKey || k.isComposing) return false;
      if ((e.code === "Backquote" && (k.key === "`" || k.key === "~")) || e.code === "F3") {
        const next = !onRef.current;
        campusLog(next ? "debug mode on" : "debug mode off");
        setOn(next);
        return true;
      }
      // (only while the walk has the keys: a show's G, N, V and R, a talk's and the lists' are theirs)
      if (stage.walk.top !== "walk" || stage.walk.isHeld("performing")) return false;
      if (e.code === "KeyG") {
        setPanel((p) => !p);
        return true;
      }
      if (!onRef.current) return false;
      const act = ({ KeyV: "free", KeyH: "collision", KeyN: "paths", BracketLeft: "slower", BracketRight: "faster" } as const)[e.code as string];
      if (act) {
        tool(act);
        return true;
      }
      if (e.code === "KeyX" && stage.freeCamOn) {
        tool("teleport");
        return true;
      }
      if (e.code === "KeyU") {
        setHideHud((h) => !h);
        return true;
      }
      return false;
    };
    return () => {
      stage.debugKeys = null;
    };
  }, [stage, tool]);

  const layer = stage && (on || panel) ? (
    <>
      {on && !hideHud && <DebugOverlay stage={stage} views={views.current} touch={touch} tool={tool} openPanel={() => setPanel(true)} hideHud={() => setHideHud(true)} />}
      {panel && !hideHud && (
        <DiagnosticsPanel latest={latest} history={history} report={report} touch={touch} onClose={() => setPanel(false)} />
      )}
      {hideHud && touch && (
        <button className="absolute left-2 top-2 z-40 rounded-full bg-black/50 px-3 py-1.5 text-xs text-white" onClick={() => setHideHud(false)}>
          Show HUD
        </button>
      )}
    </>
  ) : null;
  return { on, setOn, panel, setPanel, hideHud, setHideHud, layer };
}

const compass = (yaw: number) => {
  // (yaw 0 faces +z, the gate's way: called south, as the campus map has the school north of the gate)
  const deg = ((((-yaw * 180) / Math.PI + 180) % 360) + 360) % 360;
  return `${Math.round(deg)}° ${["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(deg / 45) % 8]}`;
};

/**
 * The debug mode's overlay: the numbers a game's debug screen shows, four times a second, and its tools (key caps on a
 * computer, buttons on a touch screen).
 */
function DebugOverlay({ stage, views, touch, tool, openPanel, hideHud }: {
  stage: CampusStage;
  views: DebugViews | null;
  touch: boolean;
  tool: (what: "free" | "teleport" | "collision" | "paths" | "slower" | "faster") => void;
  openPanel: () => void;
  hideHud: () => void;
}) {
  const [, tick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => tick((n) => n + 1), 250);
    return () => window.clearInterval(id);
  }, []);
  const d = stage.diagnostics();
  const f = stage.perf.summary();
  const at = stage.playerPosition;
  const v = stage.view;
  // (the nearest member built, whether or not she's near enough to talk to)
  const near = at ? stage.npcs.reduce<{ name: string; m: number; state: string } | null>((best, n) => {
    const m = n.member ? n.member.position.distanceTo(at) : Infinity;
    return m < (best?.m ?? Infinity) ? { name: n.data.name, m, state: n.agent.state } : best;
  }, null) : null;
  const lods = stage.memberLods();
  const lodCount = [0, 1, 2].map((l) => lods.filter((m) => m.lod === l).length);
  const floor = at ? stage.walkableGround?.floorAt(at.x, at.z, at.y) : null;
  const all = [
    f ? `${f.fps} fps · ${f.intervalP50} ms (95%: ${f.intervalP95}) · page ${f.workP50} ms` : "measuring frames…",
    `  ${phaseWords(stage.perf.last)} ms`,
    `draws ${d.drawCalls} · tris ${(d.triangles / 1e6).toFixed(2)} M · tex ${d.textures} · geo ${d.geometries} · progs ${d.programs}`,
    `canvas ${d.canvas.width}×${d.canvas.height} @${d.canvas.pixelRatio}`,
    `place ${d.place}${d.scene ? ` (${d.scene})` : ""} · ${d.status} · keys: ${d.top}${d.busy ? " (busy)" : ""}`,
    at ? `xyz ${at.x.toFixed(2)} / ${at.y.toFixed(2)} / ${at.z.toFixed(2)} · floor ${floor?.toFixed(2) ?? "none"}` : "xyz –",
    `facing ${compass(v.yaw)} · camera ${compass(v.camYaw)}, pitch ${Math.round((v.camPitch * 180) / Math.PI)}°, ${v.camDistance.toFixed(1)} m`,
    `day ${d.day.slot} ${d.day.time} · clock ×${d.day.rate}${d.day.pinned ? " · pinned" : ""}${d.day.paused ? " · paused" : ""} · ${infoOf(stage.calendar.season).shortLabel}`,
    `members ${d.members.built}/${d.members.met} built${d.members.building ? ` (${d.members.building} loading)` : ""}${d.members.failed ? ` · ${d.members.failed} failed` : ""} · LOD ${lodCount.join("/")}`,
    near ? `nearest ${near.name}, ${near.m.toFixed(1)} m (${near.state})` : "nearest –",
    `ground ${(d.groundTriangles / 1e6).toFixed(2)} M tris · paths ${d.pathsReady ? "ready" : "not ready"}`,
  ];
  // (a phone's: the frame, the draws, where she is, who's met; the rest is in the panel)
  const lines = touch ? [all[0], all[2], all[4], all[5], all[8]] : all;
  const tools: { k: string; label: string; on?: boolean; act: () => void; shown?: boolean }[] = [
    { k: "V", label: "Free camera", on: stage.freeCamOn, act: () => tool("free") },
    { k: "X", label: "Put her here", act: () => tool("teleport"), shown: stage.freeCamOn },
    { k: "H", label: "Collision", on: views?.collisionOn, act: () => tool("collision") },
    { k: "N", label: "Paths", on: views?.pathsOn, act: () => tool("paths") },
    { k: "[", label: "Clock slower", act: () => tool("slower") },
    { k: "]", label: "Clock faster", act: () => tool("faster") },
    { k: "U", label: "Hide HUD", act: hideHud },
    { k: "G", label: "Performance", act: openPanel },
  ];
  // (taps on the overlay aren't drags of the camera)
  const stop = (e: React.PointerEvent) => e.stopPropagation();
  return (
    <div
      className="pointer-events-none absolute left-[max(0.5rem,env(safe-area-inset-left))] top-[calc(max(0.75rem,env(safe-area-inset-top))+196px)] z-20 max-w-[min(26rem,calc(100%-1rem))] font-mono text-[11px] leading-snug text-white [text-shadow:0_1px_2px_#000]"
    >
      <div className="rounded bg-black/45 px-2 py-1">
        {lines.map((l, i) => (
          <div key={i} className="whitespace-pre-wrap break-words">{l}</div>
        ))}
        {stage.freeCamOn && (
          <div className="mt-0.5 text-amber-200">{touch ? "free camera: the stick flies, a drag turns, a pinch moves" : "free camera: WASD fly, E/Space up, Q down, Shift slow, X puts her here"}</div>
        )}
      </div>
      <div className="pointer-events-auto mt-1 flex flex-wrap gap-1 font-sans" onPointerDown={stop}>
        {tools.filter((t) => t.shown !== false).map((t) => (
          <button
            key={t.k}
            onClick={t.act}
            aria-pressed={t.on}
            className={`flex min-h-8 items-center gap-1 rounded-full px-2 text-[11px] ${t.on ? "bg-game-grad text-white" : "bg-black/60 text-white/90"}`}
          >
            {!touch && <KeyCap k={t.k} height={16} />}
            {t.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** The diagnostics panel (G): as the choreo viewer's and the story reader's, with the frame's phases and the walk's log. */
function DiagnosticsPanel({ latest, history, report, touch, onClose }: {
  latest: React.MutableRefObject<{ diag: CampusDiagnostics; perf: PerfSnapshot; phases: PhaseSummary[] } | null>;
  history: React.MutableRefObject<Sample[]>;
  report: () => object;
  touch: boolean;
  onClose: () => void;
}) {
  const [, tick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => tick((n) => n + 1), SAMPLE_MS);
    return () => window.clearInterval(id);
  }, []);
  const [reports, setReports] = useState(() => crashReportsOf<CampusDiagnostics>(NS));
  const [copied, setCopied] = useState<"report" | "log" | null>(null);
  /** The text, shown for manual copying when the browser won't copy (plain http, no permission). */
  const [shown, setShown] = useState<string | null>(null);
  const [warningsOnly, setWarningsOnly] = useState(false);
  const copy = async (what: "report" | "log") => {
    const text = what === "report" ? JSON.stringify(report(), null, 1) : logText();
    if (await copyText(text)) {
      setCopied(what);
      setTimeout(() => setCopied(null), 2000);
    } else setShown(text);
  };
  const l = latest.current;
  const d = l?.diag;
  const f = l?.perf.frames;
  const h = history.current;
  const hasHeap = h.some((s) => s.heapMB !== null);
  const mem = heap();
  const mb = (b: number) => `${(b / 1e6).toFixed(1)} MB`;
  const log: LogLine[] = logLines().filter((x) => !warningsOnly || x.level !== "info").slice(-60);
  const total = l ? l.phases.reduce((a, p) => a + p.p50, 0) : 0;
  const panel = (
    <div
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      className={
        touch
          ? "fixed inset-x-2 bottom-2 z-[60] max-h-[55dvh] overflow-y-auto rounded-lg bg-black/90 p-2.5 font-mono text-[11px] leading-snug text-slate-200 ring-1 ring-slate-700"
          : "absolute bottom-2 right-2 z-[60] max-h-[calc(100%-5rem)] w-[min(24rem,calc(100%-1rem))] overflow-y-auto rounded-lg bg-black/85 p-2.5 font-mono text-[11px] leading-snug text-slate-200 ring-1 ring-slate-700"
      }
    >
      <div className="mb-1 flex items-center justify-between font-sans text-xs font-medium text-slate-300">
        Diagnostics
        <button onClick={onClose} className="p-1 text-slate-500 hover:text-slate-200" aria-label="Close diagnostics">
          <X size={13} />
        </button>
      </div>
      {l?.perf.hints.length ? (
        <div className="mb-1.5 space-y-1 rounded bg-amber-500/10 p-1.5 font-sans text-amber-200">
          {/* performance hints are warnings: amber, not the accent */}
          {l.perf.hints.map((t) => (
            <div key={t}>{t}</div>
          ))}
        </div>
      ) : null}
      {l?.perf.device && <div className="mb-1 break-words text-slate-300">device: {deviceLine(l.perf.device)}</div>}
      <div className="mb-1.5 text-slate-300">
        frames:{" "}
        {f
          ? `${f.fps} fps · frame ${f.intervalP50} ms (95%: ${f.intervalP95}, worst ${f.intervalMax}) · walk JS ${f.workP50} ms (95%: ${f.workP95}) · ${f.long} over 50 ms`
          : "walk for a few seconds to measure"}
      </div>
      {l && total > 0 && (
        <div className="mb-1.5">
          <div className="mb-0.5 font-sans text-[10px] text-slate-400">The page's work per frame (median)</div>
          <div className="flex h-2 gap-[2px] overflow-hidden rounded" aria-hidden>
            {l.phases.map((p, i) => (
              <div key={p.phase} style={{ width: `${(p.p50 / total) * 100}%`, background: PHASE_COLORS[i] }} />
            ))}
          </div>
          <div className="mt-0.5 grid grid-cols-2 gap-x-2">
            {l.phases.map((p, i) => (
              <div key={p.phase}>
                <span style={{ color: PHASE_COLORS[i] }}>■</span> {p.phase} {p.p50} ms (95%: {p.p95})
              </div>
            ))}
          </div>
        </div>
      )}
      <div className="mb-1.5 grid gap-y-1.5 font-sans">
        <Spark label="Frames drawn / s" history={h} pick={(s) => s.fps} format={(v) => v.toFixed(0)} />
        <Spark label="Frame time (median)" history={h} pick={(s) => s.frameMs} format={(v) => `${v.toFixed(1)} ms`} />
        <Spark label="Walk JS per frame (median)" history={h} pick={(s) => s.workMs} format={(v) => `${v.toFixed(1)} ms`} />
        <Spark label="Texture memory (est.)" history={h} pick={(s) => s.textureMB} format={(v) => `${v.toFixed(0)} MB`} />
        {hasHeap && <Spark label="JS heap" history={h} pick={(s) => s.heapMB ?? 0} format={(v) => `${v.toFixed(0)} MB`} />}
        <Spark label="Draw calls" history={h} pick={(s) => s.drawCalls} format={(v) => v.toFixed(0)} />
        <Spark label="Triangles" history={h} pick={(s) => s.triangles} format={(v) => `${v.toFixed(2)} M`} />
        <Spark label="Members drawn" history={h} pick={(s) => s.members} format={(v) => v.toFixed(0)} />
      </div>
      {d ? (
        <>
          <div>
            place {d.place}
            {d.scene ? ` (${d.scene})` : ""} · {d.status} · members {d.members.drawn} drawn, {d.members.built}/{d.members.met} met built
            {d.members.building ? `, ${d.members.building} loading` : ""}
            {d.members.failed ? `, ${d.members.failed} failed` : ""}
            {d.lowMemory ? " (phone limits)" : ""}
          </div>
          <div>
            GPU: {d.geometries} geometries, {d.textures} textures ({d.textureMB?.toFixed(0) ?? "?"} MB est.), {d.programs} programs, {d.drawCalls} draws,{" "}
            {(d.triangles / 1e6).toFixed(2)} M triangles, canvas {d.canvas.width}×{d.canvas.height} (pixel ratio {d.canvas.pixelRatio})
            {d.venueBatched?.batches ? ` · venue: ${d.venueBatched.batched} renderers in ${d.venueBatched.batches} batches` : ""}
          </div>
          {d.venueHidden && Object.keys(d.venueHidden).length ? (
            <div>
              venue parts not drawn (shader not ported):{" "}
              {Object.entries(d.venueHidden).map(([shader, n]) => `${shader.replace(/^Shader Graphs\//, "")} ×${n}`).join(", ")}
            </div>
          ) : null}
          <div>JS heap: {mem ? `${mb(mem.usedJSHeapSize)} of ${mb(mem.jsHeapSizeLimit)}` : "not exposed by this browser"}</div>
        </>
      ) : (
        <div className="text-slate-500">Waiting for the walk…</div>
      )}
      <div className="mt-2 flex items-center justify-between font-sans text-xs font-medium text-slate-300">
        Log
        <label className="flex items-center gap-1 text-[10px] font-normal text-slate-400">
          <input type="checkbox" checked={warningsOnly} onChange={(e) => setWarningsOnly(e.target.checked)} />
          Problems only
        </label>
      </div>
      <div className="mt-0.5 max-h-40 overflow-y-auto rounded bg-slate-950/70 p-1 text-[10px]">
        {log.length === 0 && <div className="text-slate-500">Nothing yet.</div>}
        {log.map((x, i) => (
          <div key={i} className={x.level === "error" ? "text-red-300" : x.level === "warn" ? "text-amber-200" : "text-slate-300"}>
            <span className="text-slate-500">{x.t.toFixed(1)}</span> {x.text}
          </div>
        ))}
      </div>
      <div className="mt-2 font-sans text-xs font-medium text-slate-300">Crashes on this device ({reports.length})</div>
      {reports.length === 0 && <div className="text-slate-500">None recorded.</div>}
      {[...reports].reverse().map((r: CrashReport<CampusDiagnostics>) => (
        <div key={r.at} className="mt-1 border-t border-slate-800 pt-1">
          <div>
            {new Date(r.at).toLocaleString()} · {r.stats?.place ?? "?"} · up {r.uptime} s
          </div>
          {r.stats && (
            <div className="text-slate-400">
              members {r.stats.members.drawn} drawn, textures {r.stats.textureMB?.toFixed(0) ?? "?"} MB, {r.stats.drawCalls} draws
            </div>
          )}
          {r.perf?.device && (
            <div className="break-words text-slate-400">
              {deviceLine(r.perf.device)}
              {r.perf.frames ? ` · ${r.perf.frames.fps} fps` : ""}
            </div>
          )}
          {r.actions.length > 0 && <div className="text-slate-400">last: {r.actions.slice(-4).join(", ")}</div>}
        </div>
      ))}
      <div className="mt-1.5 flex flex-wrap gap-1.5 font-sans">
        {/* the report stays on this device until the user pastes it somewhere */}
        <button onClick={() => void copy("report")} className="rounded bg-slate-800 px-2 py-0.5 text-slate-300 hover:bg-slate-700">
          {copied === "report" ? "Copied" : "Copy report"}
        </button>
        <button onClick={() => void copy("log")} className="rounded bg-slate-800 px-2 py-0.5 text-slate-300 hover:bg-slate-700">
          {copied === "log" ? "Copied" : "Copy log"}
        </button>
        {reports.length > 0 && (
          <button
            onClick={() => {
              clearCrashReports(NS);
              setReports([]);
            }}
            className="rounded bg-slate-800 px-2 py-0.5 text-slate-300 hover:bg-slate-700"
          >
            Clear crashes
          </button>
        )}
      </div>
      {shown && (
        <textarea
          readOnly
          value={shown}
          onFocus={(e) => e.currentTarget.select()}
          className="mt-1.5 h-32 w-full rounded bg-slate-900 p-1 text-[10px] text-slate-300"
          aria-label="Report (select and copy)"
        />
      )}
    </div>
  );
  return touch ? createPortal(panel, document.body) : panel;
}

/** The phases' colours in the panel's bar, in PHASES' order: the reference palette's first four, dark mode (Spark's is the first). */
const PHASE_COLORS = ["#3987e5", "#d95926", "#199e70", "#c98500"];
