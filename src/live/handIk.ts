/**
 * Unity's humanoid hand IK for a PJSK stand-in in the live viewer (CLAUDE.md exception, user-approved 2026-12-15;
 * checked against Unity: scripts/check_hand_ik.mjs).
 *
 * The stream's muscles posed on a narrower PJSK body put the hands closer together than on the performer (Airi's
 * shoulders are 17.6 cm apart, Megumi's 23.6), so clasped poses merge. The cast swap's offline bake fixes that with
 * Unity's IK on hand goals (tools/unity-retarget LiveBake checks it against Unity); this is the same
 * computation per frame:
 * - Goals: the performer's own pose gives them (Unity's AnimationHumanStream.GetGoalPositionFromPose /
 *   GetGoalRotationFromPose, which equal what a story clip records): the hand's position relative to the body
 *   position (centre of mass) in the body frame per unit of her humanScale, and the hand's normalized rotation
 *   (bone rotation × its Avatar postQ) in the body frame. On the stand-in they're scaled by its humanScale.
 * - Solve: Unity's IK moves only the upper arm, the lower arm and the hand (measured on LiveBake's output). The elbow
 *   bends in the arm's own plane to the goal's distance, the upper arm swings the hand onto the goal, and the hand
 *   takes the goal's rotation. Near full extension Unity doesn't straighten the arm or stretch the bones (their
 *   lengths stay put): the hand stops short of the goal. With x = goal distance / arm length and s = the Avatar's
 *   armStretch (0.05), the hand reaches x - (x - (1 - s))^2 / (4 s) arm lengths for 1 - s < x < 1 + s, and the whole
 *   arm beyond (read off Unity's output: 0.9849 at x = 0.995 against Unity's 0.9848, 0.9939 at 1.015 against 0.9937).
 *
 * Unity space throughout (quaternions [x, y, z, w]), on poses from HumanoidSolver.
 */

import { type HumanoidSolver, type Pose, type Quat, type Vec3, add, cross, qconj, qmul, qnorm, qrot, scale, sub } from "./humanoid.ts";

export interface HandGoal {
  /** hand position minus the body position, in the body frame, per unit of humanScale */
  rel: Vec3;
  /** the hand's normalized rotation in the body frame */
  rot: Quat;
}

const SIDES = ["Left", "Right"] as const;

const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const axisAngle = (axis: Vec3, angle: number): Quat => {
  const s = Math.sin(angle / 2);
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)];
};

/** The shortest rotation taking direction a onto direction b. */
function fromTo(a: Vec3, b: Vec3): Quat {
  const la = len(a), lb = len(b);
  if (la < 1e-9 || lb < 1e-9) return [0, 0, 0, 1];
  const c = cross(a, b);
  const w = la * lb + dot(a, b);
  if (w < 1e-9 * la * lb) {
    // opposite: any axis perpendicular to a
    const p: Vec3 = Math.abs(a[0]) < 0.9 ? cross(a, [1, 0, 0]) : cross(a, [0, 1, 0]);
    const n = len(p);
    return [p[0] / n, p[1] / n, p[2] / n, 0];
  }
  return qnorm([c[0], c[1], c[2], w]);
}

/** A human node's postQ (its normalized frame = bone rotation × postQ), identity for nodes without axes. */
function post(solver: HumanoidSolver, node: number): Quat {
  const ax = solver.av.nodes[node].axes;
  return ax >= 0 ? solver.av.axes[ax].post : [0, 0, 0, 1];
}

function chain(solver: HumanoidSolver, side: (typeof SIDES)[number]) {
  const b = solver.av.bones;
  const upper = b[`${side}UpperArm`], lower = b[`${side}LowerArm`], hand = b[`${side}Hand`];
  return upper === undefined || lower === undefined || hand === undefined ? null : { upper, lower, hand };
}

/**
 * The arm part of the solve, on world positions A (upper arm), B (lower arm), C (hand) and world rotations: the elbow
 * bends in the arm's plane (about `hinge` when the arm is straight) to the goal's distance with Unity's soft reach,
 * then the upper arm swings the hand onto the goal. Returns the upper and lower arm's new world rotations. Also used
 * by the story reader's cast swap (src/engine/castSwap/contactIk.ts), in glTF space: it's plain vector algebra.
 */
export function solveArm(
  A: Vec3, B: Vec3, C: Vec3, upperR: Quat, lowerR: Quat, hinge: Vec3, target: Vec3, stretch: number
): { upper: Quat; lower: Quat } {
  const l1 = len(sub(B, A)), l2 = len(sub(C, B));
  const L = l1 + l2;
  const x = len(sub(target, A)) / L;
  const reach = x <= 1 - stretch ? x : x >= 1 + stretch ? 1 : x - (x - (1 - stretch)) ** 2 / (4 * stretch);
  const d = Math.min(Math.max(reach * L, Math.abs(l1 - l2) + 1e-6), L - 1e-6);
  // the elbow's bend, in the plane the arm is bent in
  const ba = sub(A, B), bc = sub(C, B);
  let n = cross(ba, bc);
  if (len(n) < 1e-9) n = hinge;
  n = scale(n, 1 / len(n));
  const cur = Math.acos(Math.min(1, Math.max(-1, dot(ba, bc) / (len(ba) * len(bc) || 1))));
  const want = Math.acos(Math.min(1, Math.max(-1, (l1 * l1 + l2 * l2 - d * d) / (2 * l1 * l2))));
  const bend = axisAngle(n, want - cur);
  const C1 = add(B, qrot(bend, bc));
  // the upper arm swings the hand onto the goal
  const swing = fromTo(sub(C1, A), sub(target, A));
  return { upper: qmul(swing, upperR), lower: qmul(swing, qmul(bend, lowerR)) };
}

/** The performer's hand goals for a pose solved at body position rootT, body rotation rootQ. */
export function handGoals(solver: HumanoidSolver, pose: Pose, rootT: Vec3, rootQ: Quat): (HandGoal | null)[] {
  const { gt, gr } = solver.globalTransforms(pose);
  const inv = qconj(rootQ);
  const s = solver.av.scale;
  return SIDES.map((side) => {
    const c = chain(solver, side);
    if (!c) return null;
    return { rel: scale(qrot(inv, sub(gt[c.hand], rootT)), 1 / s), rot: qnorm(qmul(inv, qmul(gr[c.hand], post(solver, c.hand)))) };
  });
}

/** Move the stand-in's arms (pose solved at rootT, rootQ) so its hands reach the goals; edits pose.localR. */
export function solveHandIk(solver: HumanoidSolver, pose: Pose, rootT: Vec3, rootQ: Quat, goals: (HandGoal | null)[]): void {
  const { gt, gr } = solver.globalTransforms(pose);
  const av = solver.av;
  SIDES.forEach((side, k) => {
    const goal = goals[k];
    const c = chain(solver, side);
    if (!goal || !c) return;
    const target = add(rootT, qrot(rootQ, scale(goal.rel, av.scale)));
    // straight arm: bend about the lower arm's own hinge (its normalized z axis)
    const hinge = qrot(qmul(gr[c.lower], post(solver, c.lower)), [0, 0, 1]);
    const { upper: upperR, lower: lowerR2 } = solveArm(
      gt[c.upper], gt[c.lower], gt[c.hand], gr[c.upper], gr[c.lower], hinge, target, av.armStretch ?? 0.05
    );
    // the hand takes the goal's rotation (normalized frame -> bone: × conj(postQ))
    const handR = qmul(qmul(rootQ, goal.rot), qconj(post(solver, c.hand)));
    const parentR = gr[av.nodes[c.upper].parent];
    pose.localR[c.upper] = qnorm(qmul(qconj(parentR), upperR));
    pose.localR[c.lower] = qnorm(qmul(qconj(upperR), lowerR2));
    pose.localR[c.hand] = qnorm(qmul(qconj(lowerR2), handR));
  });
}
