import * as THREE from "three";
import { type HumanoidSolver, type Pose, toGltfQ, toGltfT } from "./humanoid.ts";

/** What applyHumanoidPose needs of a costume: its solver, the Avatar's nodes in the model, and the model. */
export interface PosedRig {
  solver: HumanoidSolver;
  nodes: (THREE.Object3D | null)[];
  model: THREE.Object3D | null;
  /** The inverse of the hips' parents' rest transform, null when it's the identity; undefined until measured. */
  hipsParentInv?: THREE.Matrix4 | null;
}

const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _one = new THREE.Vector3(1, 1, 1);
const _mat = new THREE.Matrix4();

/**
 * Write a solved pose into the rig's bones (local transforms). It leaves the model's world matrices for the render to
 * work out (once per frame), so code that reads a bone's matrixWorld before then updates that bone's chain itself. Used
 * by the live viewer (LiveStage.applyPose) and the Project Sekai MV player (src/mv/).
 */
export function applyHumanoidPose(rig: PosedRig, pose: Pose) {
  const { solver, nodes } = rig;
  const hips = solver.av.hips;
  pose.localR.forEach((q, i) => {
    const n = nodes[i];
    if (!n || solver.hipsAncestors.has(i) || i === hips) return;
    const g = toGltfQ(q);
    n.quaternion.set(g[0], g[1], g[2], g[3]);
  });
  const hn = nodes[hips];
  if (!hn) return;
  // The solved hips are in the costume root's space (the Animator's). Unity places them there whatever the nodes
  // above them hold, and leaves those nodes as they are: undo their rest transforms instead of zeroing them
  // (Tsuzuri's 3d_costume_3018102201 has Reference at (0, -0.849, 0.056) under Model at (0, 0.849, -0.056);
  // zeroing Reference alone lifted her 0.85 m).
  const t = toGltfT(pose.hipsT);
  const g = toGltfQ(pose.localR[hips]);
  if (rig.hipsParentInv === undefined) rig.hipsParentInv = hipsParentInverse(hn, rig.model);
  if (rig.hipsParentInv) {
    _mat.compose(_pos.set(t[0], t[1], t[2]), _quat.set(g[0], g[1], g[2], g[3]), _one)
      .premultiply(rig.hipsParentInv)
      .decompose(hn.position, hn.quaternion, _scale);
  } else {
    hn.position.set(t[0], t[1], t[2]);
    hn.quaternion.set(g[0], g[1], g[2], g[3]);
  }
}

/**
 * The inverse of the hips' parents' rest transform in the costume root's space, or null when it's the identity. Measured
 * once per rig: nothing moves those nodes. Every live costume's are translations (2026-12-15: only 3d_costume_3018102201
 * isn't the identity), so the hips' local transform decomposes exactly; a parent with rotation and non-uniform scale
 * would shear it.
 */
export function hipsParentInverse(hips: THREE.Object3D, root: THREE.Object3D | null): THREE.Matrix4 | null {
  const m = new THREE.Matrix4();
  for (let n = hips.parent; n && n !== root; n = n.parent) {
    n.updateMatrix();
    m.premultiply(n.matrix);
  }
  const identity = m.elements.every((v, i) => Math.abs(v - (i % 5 === 0 ? 1 : 0)) < 1e-6);
  return identity ? null : m.invert();
}
