import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { CampusStage, type Npc } from "./campusStage";
import { startPlaceOf } from "./walkState";
import { Joystick } from "./Joystick";
import { Dialogue } from "./Dialogue";
import { Minimap } from "./Minimap";
import { loadCampusData, nextTalk, type CampusData, type CampusTalk } from "./npcs";
import { isTouch } from "../live/touch";
import { playsFullCampus } from "./device";
import { characterOf } from "../live/wardrobe";

/** Who you walk as when the link doesn't say: Kaho in her winter uniform with loafers (制服(冬)_ローファー). */
const DEFAULT_PLAYER = "3d_costume_1006103101";
/** Where you start: on the road in from the main gate, beside its hedge (its floor at y −1.22), facing the school (−z). */
const START = { x: 4, y: -1.22, z: 30, yaw: Math.PI };

/**
 * The campus walk (docs/campus.md): the game's campus on the night of The Buds, to walk round as a member, from behind,
 * meeting the members who performed it and hearing what the story has them say there, as the story plays it. A joystick on touch
 * screens (WASD or the arrow keys elsewhere, Shift to walk), a drag turns the view, a pinch or the wheel zooms; the
 * prompt's button (or E) does what can be done where she is (walkState.ts: talk when someone's near). `?place=<id>`
 * starts at a place.
 */
export default function CampusGame() {
  const host = useRef<HTMLDivElement>(null);
  const stage = useRef<CampusStage | null>(null);
  // (the walk's state lives in the stage, walkState.ts: drawn again when it changes)
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [data, setData] = useState<CampusData | null>(null);
  const [map, setMap] = useState<ReturnType<CampusStage["renderMap"]>>(null);
  const [prompt, setPrompt] = useState<string | null>(null);
  const [talk, setTalk] = useState<{ npc: Npc; talk: CampusTalk } | null>(null);
  const touch = isTouch();
  const full = playsFullCampus();
  const walk = stage.current?.walk;
  const status = walk?.status ?? "loading";
  const loading = walk?.loading ?? true;
  // the phones' and touch screens' campus (src/campus/device.ts): say once what they're missing, for a few seconds past
  // the load (it's quick, so the note would otherwise flash by)
  const [fallbackNote, setFallbackNote] = useState(!full);
  useEffect(() => {
    if (status !== "ready" || !fallbackNote) return;
    const t = setTimeout(() => setFallbackNote(false), 6000);
    return () => clearTimeout(t);
  }, [status, fallbackNote]);

  useEffect(() => {
    const s = new CampusStage(host.current!);
    stage.current = s;
    let mapped = false;
    s.walk.onChange = () => {
      if (s.walk.status === "ready" && !mapped) {
        mapped = true;
        setMap(s.renderMap());
      }
      redraw();
    };
    redraw();
    let last = 0;
    s.onTick = () => {
      const now = performance.now();
      if (now - last < 150) return;
      last = now;
      setPrompt(s.walk.here()?.prompt ?? null);
    };
    const params = new URLSearchParams(location.search);
    const playerKey = params.get("as") ?? DEFAULT_PLAYER;
    void loadCampusData(characterOf(playerKey)).then((d) => {
      setData(d);
      return s.start(playerKey, START, d, startPlaceOf(location.search));
    }, (e) => {
      console.warn("[campus]", e);
      s.walk.setStatus("failed");
    });
    return () => {
      s.dispose();
      stage.current = null;
    };
  }, []);

  const startTalk = useCallback((n: Npc): boolean => {
    const t = nextTalk(n.data, data?.as);
    if (!t || !stage.current) return false;
    stage.current.setTalking(n, t);
    setTalk({ npc: n, talk: t });
    setPrompt(null);
    return true;
  }, [data?.as]);
  const endTalk = useCallback(() => {
    stage.current?.setTalking(null);
    setTalk(null);
  }, []);

  // E's first act: talking to the member near her (walkState.ts ACTS)
  useEffect(() => {
    const s = stage.current;
    if (!s) return;
    s.walk.setAct("talk", {
      prompt: () => {
        // (only someone with something to say: otherwise E goes on to the next act here)
        const n = s.nearestNpc();
        return n?.data.talks.length ? `Talk to ${n.data.name}` : null;
      },
      run: () => {
        const n = s.nearestNpc();
        return n ? startTalk(n) : false;
      },
    });
    return () => s.walk.setAct("talk", null);
  }, [startTalk]);

  return (
    <div className="fixed inset-0 select-none overflow-hidden bg-ink text-fg">
      <div ref={host} className="absolute inset-0" />
      {(loading || status === "failed" || fallbackNote) && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center">
          {(loading || status === "failed") && (
            <p className="rounded-full bg-black/50 px-4 py-2 text-sm">
              {status === "failed" ? "Couldn't load the campus. Reload the page to try again." : "Loading…"}
            </p>
          )}
          {fallbackNote && (
            <p className="max-w-xs rounded-2xl bg-black/60 px-4 py-2 text-xs text-fg/90">The full campus needs a computer. This is a lighter walk round it.</p>
          )}
        </div>
      )}
      {status === "ready" && map && stage.current && <Minimap stage={stage.current} map={map} />}
      <div className="absolute right-[max(0.75rem,env(safe-area-inset-right))] top-[max(0.75rem,env(safe-area-inset-top))] flex gap-2">
        {/* the Unity version (docs/campus.md, "The full campus"): on a computer kept here with ?walk=three */}
        {full && (
          <a href="./campus-full.html" className="rounded-full bg-black/60 px-3 py-2 text-sm text-white shadow">
            Open the full campus (desktop, about 300 MB)
          </a>
        )}
        <a href="./" aria-label="Home" className="rounded-full bg-white px-3 py-2 text-sm text-ink shadow">
          Home
        </a>
      </div>
      {touch && status === "ready" && walk?.top === "walk" && (
        <Joystick onChange={(x, y) => {
          if (stage.current) stage.current.stick = { x, y };
        }} />
      )}
      {prompt && !talk && (
        <button
          className="absolute bottom-[max(2rem,env(safe-area-inset-bottom))] right-[max(1.5rem,env(safe-area-inset-right))] rounded-full bg-game-grad px-6 py-3 text-base font-semibold text-white shadow-lg"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => stage.current?.walk.interact()}
        >
          {prompt}
        </button>
      )}
      {talk && data && (
        <Dialogue data={data} npc={talk.npc.data} talk={talk.talk} onLine={(i) => stage.current?.talkLine(i)} onClose={endTalk} />
      )}
    </div>
  );
}
