/**
 * live.html?mv=<id>: Hasu members dancing a Project Sekai 3D MV (docs/pjsk-mv.md, phase 3; not linked anywhere yet).
 * The page's audio element is the clock. After the song ends the MV's timeline can run on a few seconds (its camera
 * does), and some browsers can't play the vocal at all (the VS Code browser has no AAC), so then the clock runs on wall
 * time instead, to the timeline's end.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Pause, Play, Video, Move3d, Users } from "lucide-react";
import { HomeLink } from "../components/HomeLink";
import { loadCostumeCatalog, type CostumeCatalog } from "../live/wardrobe";
import { DancersPanel } from "./DancersPanel";
import { MvSource } from "./source";
import { MvStage } from "./MvStage";
import { castToken, defaultCast, parseCast } from "./cast";
import type { MvJson } from "./format";

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

function setQuery(patch: Record<string, string | null>) {
  const q = new URLSearchParams(window.location.search);
  for (const [k, v] of Object.entries(patch)) (v === null ? q.delete(k) : q.set(k, v));
  history.replaceState(null, "", `${window.location.pathname}?${q}`);
}

export default function MvViewer({ mvId }: { mvId: string }) {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const holder = useRef<HTMLDivElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const stageRef = useRef<MvStage | null>(null);
  const source = useMemo(() => new MvSource(mvId.padStart(4, "0")), [mvId]);
  const [meta, setMeta] = useState<MvJson | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [vocal, setVocal] = useState<string | null>(params.get("vocal"));
  const [playing, setPlaying] = useState(false);
  const [mode, setMode] = useState<"mv" | "free">("mv");
  const [loading, setLoading] = useState(true);
  const [cast, setCast] = useState<(string | null)[]>([]);
  const [defaults, setDefaults] = useState<(string | null)[]>([]);
  const [catalog, setCatalog] = useState<CostumeCatalog | null>(null);
  const [dancersOpen, setDancersOpen] = useState(false);
  // playing on wall time: past the end of the audio, or with no audio that plays
  const wall = useRef<{ from: number; at: number } | null>(null);
  // the time while paused on wall time, or asked for before the audio could seek (the URL's t=, a seek while it loads)
  const pending = useRef<number | null>(Number(params.get("t") ?? 0) || null);
  // the vocal can't be played here (an unsupported codec or a failed load)
  const noAudio = useRef(false);
  // the clock's time and play state for the frame loop (React state would re-render the page every frame), the play
  // bar's slider and label it updates, and whether to resume once a new vocal has loaded
  const timeRef = useRef(Number(params.get("t") ?? 0) || 0);
  const playingRef = useRef(false);
  const slider = useRef<HTMLInputElement>(null);
  /** the seek thumb is held: the frame loop leaves it alone */
  const dragging = useRef(false);
  const label = useRef<HTMLSpanElement>(null);
  const resumeAfterLoad = useRef(false);
  const setPlay = (on: boolean) => {
    playingRef.current = on;
    setPlaying(on);
  };

  useEffect(() => {
    const stage = new MvStage(holder.current!, source);
    stageRef.current = stage;
    let cancelled = false;
    (async () => {
      try {
        const [m, catalog] = await Promise.all([source.meta(), loadCostumeCatalog()]);
        if (cancelled) return;
        const v = m.vocals.find((x) => x.assetbundleName === params.get("vocal")) ?? m.vocals.find((x) => x.type === "sekai") ?? m.vocals[0] ?? null;
        setVocal(v?.assetbundleName ?? null);
        const defaults = defaultCast(m, v, catalog);
        const cast = parseCast(params.get("cast"), m.positions.length) ?? defaults;
        setQuery({ cast: castToken(cast) });
        setCatalog(catalog);
        setDefaults(defaults);
        setCast(cast);
        setMeta(m);
        document.title = `${m.title ?? m.name} — Project Sekai MV — Hasunosora Archive`;
        await stage.load(cast);
        if (!cancelled) setLoading(false);
      } catch (e) {
        if (!cancelled) setError(String(e));
      }
    })();
    let raf = 0;
    const tick = () => {
      const a = audio.current;
      let t = a ? a.currentTime : 0;
      if (pending.current !== null) t = pending.current;
      const w = wall.current;
      if (w) t = w.from + (performance.now() - w.at) / 1000;
      const end = stageMeta.current?.duration ?? 0;
      if (w && t >= end) {
        wall.current = null;
        pending.current = end;
        playingRef.current = false;
        setPlaying(false);
        t = end;
      }
      stage.update(t);
      stage.render();
      timeRef.current = t;
      // (not while the user holds the thumb: a range input keeps focus after a click, so focus can't tell)
      if (slider.current && !dragging.current) slider.current.value = String(t);
      if (label.current) label.current.textContent = `${fmt(t)} / ${fmt(end)}`;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      stage.dispose();
    };
  }, [source, params]);

  const stageMeta = useRef<MvJson | null>(null);
  stageMeta.current = meta;

  useEffect(() => {
    if (vocal) setQuery({ vocal });
  }, [vocal]);

  const duration = meta?.duration ?? 0;
  const audioCovers = (t: number) => {
    const a = audio.current;
    return !!a && !noAudio.current && !(Number.isFinite(a.duration) && t >= a.duration);
  };
  const startWall = (t: number) => {
    pending.current = null;
    wall.current = { from: t, at: performance.now() };
    setPlay(true);
  };
  const play = (t: number) => {
    const a = audio.current;
    if (!a || !audioCovers(t)) return startWall(t);
    wall.current = null;
    void a.play().then(() => setPlay(true)).catch(() => {
      noAudio.current = true; // play silently rather than not at all
      startWall(t);
    });
  };
  const toggle = () => {
    const a = audio.current;
    const t = timeRef.current;
    if (playingRef.current) {
      a?.pause();
      if (wall.current) pending.current = t;
      wall.current = null;
      setPlay(false);
    } else if (t >= duration - 0.05) {
      seek(0);
      play(0);
    } else play(t);
  };
  const seek = (t: number) => {
    const a = audio.current;
    timeRef.current = t;
    if (audioCovers(t)) {
      // back into the song (from the tail on wall time too): the audio is the clock again
      const resume = playingRef.current && !!wall.current;
      wall.current = null;
      if (a && a.readyState >= 1) {
        a.currentTime = t;
        pending.current = null;
      } else pending.current = t;
      if (resume) play(t);
    } else {
      a?.pause();
      if (playingRef.current) wall.current = { from: t, at: performance.now() };
      else pending.current = t;
    }
    setQuery({ t: t > 0 ? t.toFixed(1) : null });
  };
  const changeVocal = (v: string) => {
    // the new vocal picks up where this one is, playing if it was
    resumeAfterLoad.current = playingRef.current;
    pending.current = timeRef.current;
    wall.current = null;
    noAudio.current = false;
    audio.current?.pause();
    setPlay(false);
    setVocal(v);
  };

  return (
    <div className="flex h-[100dvh] flex-col bg-ink text-fg">
      <header className="flex items-center gap-3 border-b border-line px-3 py-2">
        <HomeLink className="h-8 w-8 rounded-md text-muted hover:text-fg" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold">{meta ? meta.title ?? meta.name : "Project Sekai MV"}</div>
          {meta?.title && <div className="truncate text-xs text-muted">{meta.name}</div>}
        </div>
        {meta && !loading && (
          <button
            aria-label="Dancers"
            title="Dancers"
            onClick={() => setDancersOpen((o) => !o)}
            className={`rounded-md p-1.5 ${dancersOpen ? "text-action" : "text-muted hover:text-fg"}`}
          >
            <Users size={18} />
          </button>
        )}
        {meta && meta.vocals.length > 1 && (
          <select
            aria-label="Vocal"
            className="max-w-[45%] rounded-md border border-line bg-surface px-2 py-1 text-xs"
            value={vocal ?? ""}
            onChange={(e) => changeVocal(e.target.value)}
          >
            {meta.vocals.map((v) => (
              <option key={v.assetbundleName} value={v.assetbundleName}>{v.type.replace(/_/g, " ")} · {v.assetbundleName}</option>
            ))}
          </select>
        )}
      </header>
      <div className="relative min-h-0 flex-1">
        <div ref={holder} className="absolute inset-0" />
        {dancersOpen && (
          <DancersPanel
            cast={cast}
            defaults={defaults}
            catalog={catalog}
            stage={stageRef.current}
            onChange={(position, costume) => {
              const next = cast.map((c, i) => (i === position ? costume : c));
              setCast(next);
              setQuery({ cast: castToken(next) });
              void stageRef.current?.setCostume(position, costume);
            }}
            onClose={() => setDancersOpen(false)}
          />
        )}
        {(loading || error) && (
          <div className="absolute inset-0 flex items-center justify-center text-sm text-muted">
            {error ? `Couldn't load this MV: ${error}` : "Loading…"}
          </div>
        )}
      </div>
      <div className="flex items-center gap-3 border-t border-line px-3 py-2">
        <button aria-label={playing ? "Pause" : "Play"} onClick={toggle} disabled={loading} className="rounded-md p-1 text-fg disabled:opacity-40">
          {playing ? <Pause size={20} /> : <Play size={20} />}
        </button>
        <input
          ref={slider}
          aria-label="Seek"
          type="range" min={0} max={duration || 1} step={0.01} defaultValue={timeRef.current}
          onInput={(e) => seek(Number((e.target as HTMLInputElement).value))}
          onPointerDown={() => (dragging.current = true)}
          onPointerUp={() => (dragging.current = false)}
          onPointerCancel={() => (dragging.current = false)}
          onLostPointerCapture={() => (dragging.current = false)}
          className="flex-1 accent-action"
        />
        <span ref={label} className="w-24 text-right font-mono text-xs text-muted">{fmt(timeRef.current)} / {fmt(duration)}</span>
        <button
          aria-label={mode === "mv" ? "Free camera" : "MV camera"}
          title={mode === "mv" ? "Free camera" : "MV camera"}
          onClick={() => {
            const next = mode === "mv" ? "free" : "mv";
            setMode(next);
            stageRef.current?.setCameraMode(next);
          }}
          className="rounded-md p-1 text-muted hover:text-fg"
        >
          {mode === "mv" ? <Move3d size={18} /> : <Video size={18} />}
        </button>
      </div>
      <audio
        ref={audio}
        src={vocal ? source.vocalUrl(vocal) : undefined}
        preload="auto"
        onEnded={() => {
          const a = audio.current;
          if (a && a.duration < duration) startWall(a.duration);
          else setPlay(false);
        }}
        onError={() => {
          noAudio.current = true;
          // mid-song: carry on silently on wall time rather than freeze; a resume waiting on this vocal starts there
          if ((playingRef.current && !wall.current) || resumeAfterLoad.current) startWall(timeRef.current);
          resumeAfterLoad.current = false;
        }}
        onLoadedMetadata={() => {
          const a = audio.current;
          const t = pending.current;
          pending.current = null;
          if (a && t !== null && t < a.duration) a.currentTime = t;
          else if (t !== null) pending.current = t; // past the song: stays on wall time
          if (resumeAfterLoad.current) {
            resumeAfterLoad.current = false;
            play(t ?? timeRef.current);
          }
        }}
      />
    </div>
  );
}
