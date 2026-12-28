/**
 * Where the player stands in a venue: the front row, centre, just past the stage's front edge (the site
 * puts its player right behind the barricade, 5 m from the stage lip; our halls have no barricade, and
 * the first row of chairs starts ~1.4 m past the edge). Found by casting rays down the venue's centre
 * line, since the floor sits at different heights per venue (hall ~-1.0, school -1.1, plaza -1.3).
 *
 * Three space (the venue GLB as loaded): the stage floor is y = 0 and the audience is +z.
 */
import * as THREE from "three";

export interface PlayerSpot {
  x: number;
  /** Floor height under the player. */
  floor: number;
  z: number;
  /** The stage's front edge (z) and floor height (y) on the centre line. */
  edgeZ: number;
  stageY: number;
  /** Ceiling height above the floor, or null in the open air (nothing within CEILING_SEARCH). */
  ceiling: number | null;
}

/** The plain floor (no venue): the members dance around z 0..3; stand where the game's arena camera is. */
export const PLAIN_SPOT: PlayerSpot = { x: 0, floor: 0, z: 6, edgeZ: 4, stageY: 0, ceiling: null };

/**
 * Where to stand instead of PAST_EDGE in front of the edge, by venue (index.stage), checked by eye: the beach
 * (A Day in Summer Light) has a rope barrier across the front at z 5.2 (part of `tent_L`), so stand behind it,
 * where the site stands its player (behind the barricade), not in the pit with the flame machines.
 */
const OVERRIDES: Record<string, { z: number }> = { "3d_stage_36": { z: 5.9 } };

/** How far past the edge to stand: clear of the stage lip, in front of the first row. */
const PAST_EDGE = 0.8;
/** A drop of more than this below the stage floor is the edge. */
const EDGE_DROP = 0.4;
const SCAN_FROM = -2;
const SCAN_TO = 20;
const SCAN_STEP = 0.1;
const CEILING_SEARCH = 30;

const ray = new THREE.Raycaster();
const DOWN = new THREE.Vector3(0, -1, 0);
const UP = new THREE.Vector3(0, 1, 0);

/**
 * Meshes that stop a ray: drawn and opaque, not skinned (the audience mobs' penlights). That leaves out the
 * light effects, above all the moving lights' beam cones (BeamCylinder, OneMinusDstColor blending), which
 * hang all over the front of the stage and move with the cues.
 */
function solid(m: THREE.Mesh): boolean {
  if ((m as THREE.SkinnedMesh).isSkinnedMesh || (m as unknown as THREE.BatchedMesh).isBatchedMesh) return false;
  if (/^Beam(Cylinder|Decal)/.test(m.name) || /^Beam(Cylinder|Decal)/.test(m.parent?.name ?? "")) return false;
  for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
    if (mat.visible === false || mat.transparent || mat.blending !== THREE.NormalBlending) return false;
  }
  for (let o: THREE.Object3D | null = m; o; o = o.parent) if (!o.visible) return false;
  return true;
}

/** The first hit along a ray (mesh.raycast directly: batched venue renderers have their layers cleared). */
function cast(meshes: THREE.Mesh[], origin: THREE.Vector3, dir: THREE.Vector3, far: number): THREE.Intersection | null {
  ray.set(origin, dir);
  ray.far = far;
  const hits: THREE.Intersection[] = [];
  for (const m of meshes) m.raycast(ray, hits);
  let best: THREE.Intersection | null = null;
  for (const h of hits) if (!best || h.distance < best.distance) best = h;
  return best;
}

export function findSpot(venue: THREE.Object3D, meshes: THREE.Mesh[], stage: string | undefined): PlayerSpot {
  venue.updateMatrixWorld(true);
  const list = meshes.filter(solid);
  const o = new THREE.Vector3();
  // from just above the stage floor: under the trusses and lights, and a set piece the origin is inside
  // shows only its back faces, which the rays skip
  const top = (z: number): number | null => {
    o.set(0, 0.5, z);
    return cast(list, o, DOWN, 10)?.point.y ?? null;
  };
  let stageY = 0;
  let edgeZ = PLAIN_SPOT.edgeZ;
  let found = false;
  for (let z = SCAN_FROM; z <= SCAN_TO; z += SCAN_STEP) {
    const y = top(z);
    if (y === null) continue;
    if (z <= 0.5) stageY = Math.max(stageY, y); // the stage floor around its middle
    else if (y < stageY - EDGE_DROP) {
      edgeZ = z;
      found = true;
      break;
    }
  }
  const z = (stage && OVERRIDES[stage]?.z) || (found ? edgeZ + PAST_EDGE : PLAIN_SPOT.z);
  const floor = top(z) ?? (found ? stageY - 1 : 0);
  o.set(0, floor + 1.7, z);
  const up = cast(list, o, UP, CEILING_SEARCH);
  return { x: 0, floor, z, edgeZ, stageY, ceiling: up ? up.point.y - floor : null };
}
