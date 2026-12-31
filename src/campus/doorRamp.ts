import { REF_TO_WALK } from "./referenceSpace.ts";
import { makeOutdoorRoomTransform, type Frame, type OutdoorPortal } from "./suiteLayout.ts";

/**
 * The campus doors' geometry (outdoorDoors.ts), without three.js, so it's tested on its own (doorRamp.test.mjs): where the
 * room behind a door stands on the campus, and the floor laid through its doorway.
 */

/**
 * Where a door's room stands in the walk's space: the room's own space turned and moved as `makeOutdoorRoomTransform`
 * takes it out onto the campus (the reference's: the same for every door of a room), moved by REF_TO_WALK. A frame as the
 * suites' (localToSuite).
 */
export function roomFrame(p: OutdoorPortal): Frame {
  const t = makeOutdoorRoomTransform(p), o = t.toOut(0, 0, 0), ax = t.toOut(1, 0, 0);
  return { x: o[0] + REF_TO_WALK.x, y: o[1] + REF_TO_WALK.y, z: o[2] + REF_TO_WALK.z, yaw: Math.atan2(-(ax[2] - o[2]), ax[0] - o[0]) };
}

/** How far past its sill a door's floor must go on at its height for it to stand on the ground (m). */
const ON_GROUND = 0.5;

/** A door's ramp no steeper than this (rise over run): 35°. */
export const RAMP_SLOPE = Math.tan((35 * Math.PI) / 180);

/**
 * The floor out from a door (the user's choice, 2026-12-31: an undrawn ramp): `h`, the highest floor at each `step` out
 * along its middle (null: none within reach), `y` its floor's height, `sill` the least it reaches out. Flat at the door's
 * height as far as the campus has floor at that height (its porch, its steps' top tread), at least `sill`; where the
 * ground lies lower, a ramp from there down to it past the last tread over it, never steeper than RAMP_SLOPE.
 * Returns how far out the flat part goes (`flat`), the ramp's foot (`end`, = flat for none) and how far down (`drop`).
 */
export function rampProfile(h: readonly (number | null)[], y: number, step: number, sill: number): { flat: number; end: number; drop: number } {
  // (floor at its height just past its sill: the door stands on the ground, its sill's enough. Not at the door itself:
  // the school's doors have a narrow threshold at their height, and nothing past it but their steps' top tread)
  const at = (f: number | null) => f !== null && f > y - 0.1, from = Math.ceil(sill / step - 1e-9);
  if (h.slice(from, from + Math.round(ON_GROUND / step) + 1).every(at)) return { flat: sill, end: sill, drop: 0 };
  let top = -1, ground = Infinity;
  for (let i = 0; i < h.length; i++) {
    const f = h[i];
    if (f === null) continue;
    if (f > y - 0.1) top = i;
    ground = Math.min(ground, f);
  }
  const flat = Math.max(sill, top >= 0 ? (top + 1) * step : 0), drop = ground === Infinity ? 0 : y - ground;
  if (drop <= 0.1) return { flat, end: flat, drop: 0 };
  let end = flat;
  for (let i = h.length - 1; i >= 0; i--) if (i * step > flat && h[i] !== null && h[i]! > ground + 0.05) { end = (i + 1) * step; break; }
  return { flat, end: Math.max(end, flat + drop / RAMP_SLOPE), drop };
}
