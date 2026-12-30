import * as THREE from "three";
import type { Ground } from "./ground";
import { COURTYARD_CENTER, type V3 } from "./schedule";
/** How far out from the cafeteria's walls its front is (m), and how far a candidate may be moved to open floor (m). */
const OUT = 3.5;
const REACH = 8;
/** The room open floor needs round it (m): the Unity walk's NavMesh agent radius (CampusNavMesh.AgentRadius). */
const ROOM = 0.3;

/**
 * Lunch's anchor (CampusBootstrap.FindCafeteriaFront): open floor just outside stage 38's cafeteria (05_syokudo, the
 * story's 学食), on the side nearest the courtyard: 3.5 m out from the middle of each side of its bounds, each moved to
 * the nearest open floor within 8 m and kept if that isn't inside the building, the nearest to the courtyard's middle.
 * Else, out from the building's middle towards the courtyard. null where the node isn't found (the schedule's fallback).
 */
export function cafeteriaFront(scene: THREE.Object3D, ground: Ground): V3 | null {
  const node = scene.getObjectByName("05_syokudo");
  if (!node) return null;
  const b = new THREE.Box3().setFromObject(node);
  if (b.isEmpty()) return openSpot(ground, node.getWorldPosition(new THREE.Vector3()));
  const c = b.getCenter(new THREE.Vector3());
  const [cx, , cz] = COURTYARD_CENTER;
  const candidates: [number, number][] = [[c.x, b.max.z + OUT], [c.x, b.min.z - OUT], [b.max.x + OUT, c.z], [b.min.x - OUT, c.z]];
  let best: V3 | null = null, bestD = Infinity;
  for (const [x, z] of candidates) {
    const hit = sampleFloor(ground, x, b.min.y, z);
    if (!hit) continue;
    if (hit.x > b.min.x + 0.2 && hit.x < b.max.x - 0.2 && hit.z > b.min.z + 0.2 && hit.z < b.max.z - 0.2) continue;
    const d = Math.hypot(hit.x - cx, hit.y - COURTYARD_CENTER[1], hit.z - cz);
    if (d < bestD) [best, bestD] = [[hit.x, hit.y, hit.z], d];
  }
  if (best) return best;
  let dx = cx - c.x, dz = cz - c.z;
  const l = Math.hypot(dx, dz);
  [dx, dz] = l > 1e-2 ? [dx / l, dz / l] : [0, 1];
  const half = b.getSize(new THREE.Vector3()).multiplyScalar(0.5);
  const reach = Math.abs(dx) * half.x + Math.abs(dz) * half.z + OUT;
  const x = c.x + dx * reach, z = c.z + dz * reach;
  return openSpot(ground, new THREE.Vector3(x, b.min.y, z));
}

/** Open floor near p (CampusBootstrap.OpenSpot), else the floor under it, else p as it is. */
function openSpot(ground: Ground, p: THREE.Vector3): V3 {
  const spot = sampleFloor(ground, p.x, p.y, p.z);
  if (spot) return [spot.x, spot.y, spot.z];
  const floor = ground.floorsUnder(p.x, p.z, p.y + REACH, p.y - REACH).sort((a, b) => Math.abs(a - p.y) - Math.abs(b - p.y))[0];
  return [p.x, floor ?? p.y, p.z];
}

/**
 * The open floor nearest a point within REACH (NavMesh.SampleFloor's stand-in): the floors under it within REACH up or
 * down, the nearest height first, each searched round for open floor.
 */
function sampleFloor(ground: Ground, x: number, y: number, z: number): THREE.Vector3 | null {
  const heights = ground.floorsUnder(x, z, y + REACH, y - REACH).sort((a, b) => Math.abs(a - y) - Math.abs(b - y));
  for (const h of heights) {
    const spot = ground.openSpotNear(x, z, h, REACH - Math.abs(h - y), ROOM);
    if (spot) return spot;
  }
  return null;
}
