/**
 * Eyes turned to a point: the game's Inspix.CharacterAttention.CharacterEyeController, which its live
 * timelines drive through a CharacterAttentionTrack (the Photo Studio's "Look at camera" aims it at the
 * free camera). Like lightLookAt.ts it works in Unity space and doesn't use three.
 *
 * How the game does it (RVAs in the 5.1.0 libil2cpp.so):
 * - Start (0x4FDA43C) / SetupAimConstraint (0x4FDA7A8): a dummy GameObject per eye under the eye's parent
 *   (`<Chr>XxA_LEyeEmo` / `REyeEmo`, at the eye's centre) at its origin with no rotation, and a "dummyHead"
 *   under the Head at the midpoint of the two eye parents.
 * - CreateAimConstraint (0x4FDAE28): a Unity AimConstraint on each dummy, aimVector (0, 1, 0), upVector
 *   (−1, 0, 0), worldUpType ObjectRotationUp with the eye's parent and worldUpVector (−1, 0, 0), rotationAxis
 *   X | Z, weight 1. On the game's rigs (every bone from the hips to the eyes at rest rotation identity) +Y is
 *   the way the face looks, −X up and +Z her left.
 * - LateUpdate (0x4FDA99C) → SyncEyeRotation (0x4FDAB04): the dummy's localRotation, clamped
 *   (CalculateEyeRotationOnLimit 0x4FDB1D8: eulerAngles, each wrapped to [−180, 180), x into the horizontal
 *   limit and z into the vertical one), rebuilt from (x, 0, z), becomes the eye's localRotation (the eyes rest
 *   at identity under their parents). DefaultRotation (0x4FDB540) eases to it by the clip's damping each frame;
 *   a still frame shows where that settles.
 * - SetEyeAngleLimit(inner, outer, upper, lower) (0x4FDAFE4): right eye x in [−outer, inner], left eye x in
 *   [−inner, outer], both z in [−lower, upper] (degrees; +x turns the gaze to her left, +z up).
 *   CharacterAttentionTrack.CreateTrackMixer (0x500F0CC) passes its eyeLimit fields, the same per character
 *   in all 15 timelines that have the track (EYE_LIMITS).
 * - CheckObjectForward (0x4FDB794) / IsTargetInFrontOfFace (0x4FDB9BC): with the target not in front of the
 *   face (the direction from the dummyHead · the Head's +Y < ForwardThreshold 0.04361) the eyes ease back to
 *   rest instead.
 */
import { cross, type Quat, type Vec3 } from "./humanoid";

/** CharacterAttentionTrack eyeLimitInner, Outer, Upper, Lower (degrees) per character id. */
export const EYE_LIMITS: Record<number, [number, number, number, number]> = {
  1021: [6, 6, 5, 4], 1022: [6, 7, 5, 5], 1023: [6, 8, 7, 3],
  1031: [6, 6, 9, 2], 1032: [7, 8, 8, 4], 1033: [7, 7, 8, 3],
  1041: [11, 12, 11, 8], 1042: [14, 15, 11, 6], 1043: [10, 10, 4, 8],
  1051: [13, 15, 6, 10], 1052: [14, 15, 12, 8],
};

/** CharacterEyeController.ForwardThreshold. */
const FORWARD_THRESHOLD = 0.04361;

const DEG = Math.PI / 180;
const norm = (v: Vec3): Vec3 => {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 1e-5 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 0, 0];
};
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** IsTargetInFrontOfFace: `toTarget` from the dummyHead, `faceForward` the Head's +Y, in one frame. */
export function inFrontOfFace(toTarget: Vec3, faceForward: Vec3): boolean {
  const d = norm(toTarget);
  return d[0] * faceForward[0] + d[1] * faceForward[1] + d[2] * faceForward[2] >= FORWARD_THRESHOLD;
}

/**
 * An eye's localRotation looking at a point `toTarget` away in its parent's frame, clamped to the
 * character's `limits` (EYE_LIMITS) for the left or right eye. Without limits the game's AngleLimit stays at
 * zero: the eye keeps its rest.
 */
export function eyeLookRotation(toTarget: Vec3, limits: readonly number[] | undefined, left: boolean): Quat {
  if (!limits) return [0, 0, 0, 1];
  // the AimConstraint: local +Y on the target, local −X as near the parent's −X as it can be
  const y = norm(toTarget);
  if (y[0] === 0 && y[1] === 0 && y[2] === 0) return [0, 0, 0, 1];
  const up: Vec3 = [-1, 0, 0];
  const k = up[0] * y[0] + up[1] * y[1] + up[2] * y[2];
  const upPerp = norm([up[0] - k * y[0], up[1] - k * y[1], up[2] - k * y[2]]);
  const x: Vec3 = [-upPerp[0], -upPerp[1], -upPerp[2]];
  const z = cross(x, y);
  // Unity's eulerAngles (ZXY: q = Ry·Rx·Rz) of the matrix with columns x, y, z; y (the roll) is dropped
  const ex = Math.asin(clamp(-z[1], -1, 1)) / DEG;
  const ez = Math.atan2(x[1], y[1]) / DEG;
  const [inner, outer, upper, lower] = limits;
  const cx = (left ? clamp(ex, -inner, outer) : clamp(ex, -outer, inner)) * DEG;
  const cz = clamp(ez, -lower, upper) * DEG;
  // Quaternion.Euler(x, 0, z) = Rx · Rz
  const sx = Math.sin(cx / 2), wx = Math.cos(cx / 2), sz = Math.sin(cz / 2), wz = Math.cos(cz / 2);
  return [sx * wz, -sx * sz, wx * sz, wx * wz];
}
