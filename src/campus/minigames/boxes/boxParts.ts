/**
 * The boxes' place, its pieces that need nothing of the page (boxes.test.mjs checks them): where she stands, the two
 * stacks and the next box (the Unity walk's BoxParty, composed there: docs/data-not-from-the-dump.md), and the game's
 * camera. All in the story's (Unity's) frame, metres: x across her room, y up (its floor at -1.25), z from her desk
 * (-1.45 to -0.95) towards her bed (from 0.62).
 */

export type Vec3 = [number, number, number];

/**
 * Ours (composed, the Unity walk's): where she stands and faces, the two stacks' feet (singles on her left, doubles on
 * her right), the next box. Left of her desk and in front of it, between the left wall (x -1.6, its door from z -0.7
 * to 0.3) and her chair (x from -0.36, z -0.83 to -0.16), short of the bed (z from 0.62) and the scene's boxes (x from
 * 0.23); the next box waits in the corner between the desk and that wall.
 */
export const STAND_AT: Vec3 = [-1, -1.25, -0.55];
export const STAND_YAW = 0;
export const STACK_AT: readonly Vec3[] = [[-1.35, -1.25, 0.1], [-0.65, -1.25, 0.1]];
export const NEXT_AT: Vec3 = [-1.27, -1.25, -1.15];
/** How high a stack may go in her room before it's carried further in (m: its ceiling is 2.6 m up). */
export const MAX_STACK = 2.25;
/**
 * Where a full stack slides as it's carried in (m), each stack's own way into the room (the singles' towards the bed's
 * foot, the doubles' to the room's middle, clear of the bed), and how long it takes (s).
 */
export const CARRY_BY: readonly Vec3[] = [[0, 0, 0.6], [0.5, 0, 0]];
export const CARRY_TIME = 1.2;

/** The bearing (°, Unity's Mathf.Atan2(dx, dz)) from one point to another on the floor. */
export const bearingDeg = (from: readonly number[], to: readonly number[]) => (Math.atan2(to[0] - from[0], to[2] - from[2]) * 180) / Math.PI;

/** How many boxes of a height stand on a stack before it's full (at least one). */
export const fits = (height: number) => Math.max(1, Math.floor(MAX_STACK / height));

/** The camera's vertical field of view (°), and the narrowest picture it's framed for (width over height: a phone held upright). */
export const VIEW_FOV = 24;
export const VIEW_ASPECT = 3 / 4;
const FLOOR = STAND_AT[1];
/**
 * The camera (ours): 7 m from what it looks at, 40° down, from the bed's side of the room turned 25° towards its door
 * (the room's walls and ceiling aren't drawn from outside, as the story's own cameras look in through its back wall).
 * Further round, the door's leaf stands in front of the singles' stack; less, the bird cage on the box at the bed's foot
 * hides the doubles'. Low and close (the walk's 3.4 m and 45°), the props at the room's front filled the picture.
 */
const VIEW = { distance: 7, pitch: 40, yaw: -25, follow: 0.5 };

/**
 * The game's camera (ours: hasu-campus #205): where it looks from and at, for the stack she's picked and the taller
 * stacks' tops (m over the floor: where the marker sweeps, on the stack she's picked). The Unity walk's was its follow
 * camera behind her (28° down, 1.7 m from her head), where each stack was only 9° off her and her body covered about 8°
 * either side: the marker, sweeping 0.75 of a box's width either side of a stack's middle, passed behind her on every
 * box. From in front of her the stacks stand between the camera and her, so nothing of hers is ever in front of the
 * marker; it looks between the two stacks (half-way towards the one she's picked), up between the marker and the taller
 * stack's top.
 */
export function boxView(stack: number, tops: readonly [number, number]): { eye: Vec3; at: Vec3 } {
  const midX = (STACK_AT[0][0] + STACK_AT[1][0]) / 2;
  const x = midX + (STACK_AT[stack][0] - midX) * VIEW.follow;
  const high = (tops[stack] + Math.max(tops[0], tops[1])) / 2;
  const at: Vec3 = [x, FLOOR + Math.min(2, Math.max(0.9, high * 0.6 + 0.6)), STACK_AT[0][2] - 0.2];
  const p = (VIEW.pitch * Math.PI) / 180, y = (VIEW.yaw * Math.PI) / 180;
  const d = VIEW.distance;
  const eye: Vec3 = [at[0] + d * Math.cos(p) * Math.sin(y), at[1] + d * Math.sin(p), at[2] + d * Math.cos(p) * Math.cos(y)];
  return { eye, at };
}
