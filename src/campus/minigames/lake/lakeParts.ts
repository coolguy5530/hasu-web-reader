import { REF_TO_WALK, toWalk } from "../../referenceSpace.ts";

/**
 * 蓮ノ湖's place, its pieces that need nothing of the page (lake.test.mjs checks them): which of the reference's outdoor
 * pieces make it, and the Unity walk's points on it in the walk's space.
 *
 * The Unity walk's lake (LakePlace, from tools/make_lake.py) was the 蓮を散歩 mirror's outdoor scene with x mirrored: a
 * point (x, y, z) there is the reference's (−x, y, z), which comes into the walk's space by referenceSpace.ts's shift.
 */

type Vec3 = [number, number, number];

/** The lake's region in the reference's space (x, z: make_lake.py REGION): its water x −298 to −106, z −252 to −80, its shores, the pier. */
export const LAKE_REGION = { minX: -310, maxX: -95, minZ: -265, maxZ: -40 };

/**
 * The reference's pieces that make the lake: every one standing in its region (by its sphere), its copies of stage 38's
 * ground there (`campus_*`) too: the Unity walk left them out, its lake standing in the campus's scene, but a minigame's
 * scene here is its own. Not its sky (no sphere: everywhere),
 * whose program wants the viewer's cloud and streak pictures, which referenceOutdoor.ts doesn't give it: behind the lake
 * is the Unity walk's horizon colour, as there.
 */
export function inLake(m: { name: string; where?: [number, number, number, number] }): boolean {
  if (!m.where) return false;
  const [x, , z, r] = m.where;
  const R = LAKE_REGION;
  return x + r > R.minX && x - r < R.maxX && z + r > R.minZ && z - r < R.maxZ;
}

/** A point of the Unity walk's lake in the walk's space. */
export function fromUnityLake(p: Vec3): Vec3 {
  const w = toWalk(-p[0], p[1], p[2]);
  return [w.x, w.y, w.z];
}

/** A facing of the Unity walk's (°, Mathf's: 0 along +z, clockwise from above) as the walk's (rad, 0 along +z): x mirrored. */
export const yawFromUnityLake = (deg: number) => (-deg * Math.PI) / 180;

/** The lake's surface (its water mesh, flat at this height in the Unity walk's and the reference's space). */
export const WATER_Y = -19.4;

/** The Unity walk's: how far below the water her feet are while she floats (m), her chest at the waterline (RaftParty). */
export const CHEST_DEPTH = 1.15;

/**
 * Whether the lake is deeper than she wades at (x, z) with its bed at y (the walk's space): past her chest (CHEST_DEPTH),
 * where the walk stops her as at a wall (#1058, the user's pick 2027-01-01: the reference walks its camera on the bed
 * under the water, 3 m down, and the Unity walk never lets her loose by its lake). Only in the lake's region.
 */
export function tooDeep(x: number, y: number, z: number): boolean {
  const R = LAKE_REGION, rx = x - REF_TO_WALK.x, rz = z - REF_TO_WALK.z; // (its region is in the reference's space)
  return rx > R.minX && rx < R.maxX && rz > R.minZ && rz < R.maxZ && WATER_Y + REF_TO_WALK.y - y > CHEST_DEPTH;
}

/**
 * The lake's daylight for the members' toon shading, as the Unity walk lit them there (LakePlace.Light: the site's day
 * mood, its sun from its `dir` and its sky as the ambient): the sun's Euler angles in Unity's frame (from LookRotation
 * of −SunDir), its colour, the sky.
 */
export const LAKE_SUN = { euler: [46.47, -125.36, 0] as Vec3, colour: [0.86, 0.8, 0.66] as Vec3, sky: [0.325, 0.426, 0.57] as Vec3 };
/** The Unity walk's sun direction there (towards the sun, its space). */
export const SUN_DIR: Vec3 = [0.5618, 0.7249, 0.3987];
/** The background where nothing's drawn (LakePlace.Horizon). */
export const HORIZON: Vec3 = [0.694, 0.855, 0.956];
