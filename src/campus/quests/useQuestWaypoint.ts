import { useEffect, useState } from "react";
import type { CampusStage } from "../campusStage";
import type { DoorManifest } from "../doors";
import { roomManifest } from "../referenceRoom";
import { questTarget, waypointFor, type Waypoint } from "./route";
import type { QuestStep } from "./model";
import { WaypointMarker } from "./waypointMarker";

/** How often the way on is looked at again (ms): she walks under 1 m in it. */
const EVERY_MS = 250;

/** The way on as the HUD shows it: the waypoint, and for a door the place it leads to. */
export type QuestWay = Waypoint | null;

const same = (a: QuestWay, b: QuestWay) =>
  a === b ||
  (!!a && !!b && a.kind === b.kind &&
    (a.kind !== "door" || (b.kind === "door" && a.door.id === b.door.id && a.more === b.more)) &&
    (a.kind !== "spot" || (b.kind === "spot" && a.at.x === b.at.x && a.at.z === b.at.z)));

/**
 * The story quest's way to the current step's place (M8 PR 3): looked at four times a second while `shown` (the walk
 * ready and free, on a 3D step), the marker stood at the next door or the campus spot, hidden otherwise. The reference's
 * manifest (the doors of the places on the way) comes once, shared with the doors' own.
 */
export function useQuestWaypoint(stage: CampusStage | null, step: QuestStep | null, shown: boolean): QuestWay {
  const [way, setWay] = useState<QuestWay>(null);
  const [manifest, setManifest] = useState<DoorManifest | null>(null);

  useEffect(() => {
    let live = true;
    roomManifest().then((m) => live && setManifest(m), (e) => console.warn("[campus] quest doors", e));
    return () => void (live = false);
  }, []);

  useEffect(() => {
    if (!stage) return;
    const marker = new WaypointMarker();
    stage.questLayer.add(marker.object);
    const target = shown ? questTarget(step) : null;
    const look = () => {
      const p = stage.playerPosition;
      // (moving between places: the doors are the last place's till the next one's are in)
      if (!target || !p || stage.walk.busy) {
        marker.set(null);
        setWay((was) => (was === null ? was : null));
        return;
      }
      const w = waypointFor(target, { place: stage.place, doors: stage.doorsHere, x: p.x, y: p.y, z: p.z }, manifest);
      marker.set(w.kind === "door" || w.kind === "spot" ? w.at : null);
      setWay((was) => (same(was, w) ? was : w));
    };
    look();
    const t = setInterval(look, EVERY_MS);
    return () => {
      clearInterval(t);
      marker.dispose();
    };
  }, [stage, step, shown, manifest]);

  return way;
}
