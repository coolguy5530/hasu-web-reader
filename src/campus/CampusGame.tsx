import { useEffect, useRef, useState } from "react";
import { CampusStage, type CampusStatus } from "./campusStage";
import { Joystick } from "./Joystick";
import { isTouch } from "../live/touch";

/** Who you walk as when the link doesn't say: Kaho in her winter uniform with loafers (制服(冬)_ローファー). */
const DEFAULT_PLAYER = "3d_costume_1006103101";
/** Where you start: on the road in from the main gate, facing the school building (−z). */
const START = { x: 0, z: 30, yaw: Math.PI };

/**
 * The campus walk (docs/campus.md): the game's campus to walk round as a member, from behind. A joystick on touch
 * screens (WASD or the arrow keys elsewhere, Shift to walk), a drag turns the view, a pinch or the wheel zooms.
 */
export default function CampusGame() {
  const host = useRef<HTMLDivElement>(null);
  const stage = useRef<CampusStage | null>(null);
  const [status, setStatus] = useState<CampusStatus>("loading");
  const touch = isTouch();

  useEffect(() => {
    const s = new CampusStage(host.current!);
    stage.current = s;
    s.onStatus = setStatus;
    const params = new URLSearchParams(location.search);
    void s.start(params.get("as") ?? DEFAULT_PLAYER, START);
    return () => {
      s.dispose();
      stage.current = null;
    };
  }, []);

  return (
    <div className="fixed inset-0 select-none overflow-hidden bg-ink text-fg">
      <div ref={host} className="absolute inset-0" />
      {status !== "ready" && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <p className="rounded-full bg-black/50 px-4 py-2 text-sm">{status === "failed" ? "Couldn't load the campus." : "Loading…"}</p>
        </div>
      )}
      <a href="./" aria-label="Home" className="absolute right-[max(1rem,env(safe-area-inset-right))] top-[max(1rem,env(safe-area-inset-top))] rounded-full bg-white px-3 py-2 text-sm text-ink shadow">
        Home
      </a>
      {touch && status === "ready" && (
        <Joystick onChange={(x, y) => {
          if (stage.current) stage.current.stick = { x, y };
        }} />
      )}
    </div>
  );
}
