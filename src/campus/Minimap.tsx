import { useEffect, useRef, useState } from "react";
import { npcWhere, unbuildable, type CampusStage } from "./campusStage";
import { faceIconUrl } from "./npcs";
import { MEMBER_COLORS } from "../live/memberColors";

/** The minimap's size (CSS px) and how much of the campus it shows across (m); the full map's. */
const SIZE = 132;
const SPAN = 90;

/**
 * The campus from above in the top-left corner: the part round her (her arrow in the middle, the gate at the bottom),
 * and the members you can meet as the story's little face icons in their colour. A tap opens the whole map.
 */
export function Minimap({ stage, map }: { stage: CampusStage; map: { url: string; toMap: (x: number, z: number) => [number, number] } }) {
  const [, setFrame] = useState(0);
  const [full, setFull] = useState(false);
  const raf = useRef(0);
  useEffect(() => {
    // redrawn ten times a second: enough for an arrow and a few pins
    let last = 0;
    const loop = (t: number) => {
      raf.current = requestAnimationFrame(loop);
      if (t - last > 100) {
        last = t;
        setFrame((n) => n + 1);
      }
    };
    raf.current = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf.current);
  }, []);
  const me = stage.playerPlace;
  if (!me) return null;
  const [mx, my] = map.toMap(me.x, me.z);
  // the map square's metres per unit: from two points 100 m apart
  const [ax] = map.toMap(0, 0), [bx] = map.toMap(100, 0);
  const unitPerM = Math.abs(bx - ax) / 100;
  const size = full ? Math.min(window.innerWidth, window.innerHeight) * 0.86 : SIZE;
  const scale = full ? size : size / (SPAN * unitPerM); // px per map unit
  const ox = full ? 0 : size / 2 - mx * scale, oy = full ? 0 : size / 2 - my * scale;
  // (where each one is now; none for someone whose costume didn't load)
  const pins = stage.npcs.flatMap((n) => {
    const at = npcWhere(n);
    return at && !unbuildable(n) ? [{ n, at }] : [];
  });
  // her arrow: her facing on the map (the gate, +z, is down; +x is to the right)
  const arrow = Math.atan2(Math.sin(me.yaw), Math.cos(me.yaw)); // 0 = +z = down
  return (
    <button
      aria-label={full ? "Close the map" : "Open the map"}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={() => setFull(!full)}
      className={full
        ? "absolute inset-0 z-20 flex items-center justify-center bg-black/60"
        : "absolute left-[max(0.75rem,env(safe-area-inset-left))] top-[max(0.75rem,env(safe-area-inset-top))] z-10"}
    >
      <div
        className="relative overflow-hidden rounded-2xl border-2 border-white/80 shadow-lg"
        style={{ width: size, height: size, background: "#0d1424" }}
      >
        <img
          src={map.url}
          alt=""
          draggable={false}
          className="absolute max-w-none"
          style={{ left: ox, top: oy, width: scale, height: scale, filter: "brightness(1.25) saturate(0.85)" }}
        />
        {pins.map(({ n, at }) => {
          const [u, v] = map.toMap(at.x, at.z);
          const x = ox + u * scale, y = oy + v * scale;
          if (x < -12 || y < -12 || x > size + 12 || y > size + 12) return null;
          return (
            <img
              key={n.data.cid}
              src={faceIconUrl(n.data.cid)}
              alt={n.data.name}
              className="absolute h-6 w-6 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 bg-white"
              style={{ left: x, top: y, borderColor: MEMBER_COLORS[n.data.cid] ?? "#fff" }}
            />
          );
        })}
        <svg
          viewBox="-10 -10 20 20"
          className="absolute h-5 w-5 -translate-x-1/2 -translate-y-1/2"
          style={{ left: ox + mx * scale, top: oy + my * scale, transform: `translate(-50%,-50%) rotate(${-arrow}rad)` }}
        >
          <path d="M0 8 L6 -6 L0 -3 L-6 -6 Z" fill="#ea6a9e" stroke="#fff" strokeWidth="1.6" strokeLinejoin="round" />
        </svg>
      </div>
    </button>
  );
}
