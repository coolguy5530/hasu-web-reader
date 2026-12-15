import * as THREE from "three";
import { type AvatarJson, HumanoidSolver, type Pose, type Quat, type Vec3, toGltfQ } from "./humanoid.ts";
import { handGoals, solveHandIk } from "./handIk.ts";

/**
 * A PJSK stand-in posed from the stream itself, on its own humanoid Avatar (pjsk/3d/model/<id>/<id>_avatar.json,
 * Unity-built: scripts/export_pjsk_avatars.py), as the game's HumanPoseHandler would pose any Avatar, then with Unity's
 * hand IK onto the goals the performer's own pose gives (handIk.ts). It replaces the cast swap's bone-by-bone copy
 * from the hidden Hasu rig (CastSwap.bodyPose): with the copy, a narrower PJSK body brought clasped hands together.
 * Only rotations: the stand-in's placement stays the cast swap's (`posedInWorld`).
 */
export class PjskHumanoid {
  private solver: HumanoidSolver;
  private nodes: (THREE.Object3D | null)[];

  constructor(av: AvatarJson, model: THREE.Object3D, distributeTwist: boolean) {
    this.solver = new HumanoidSolver(av, distributeTwist);
    const byName = new Map<string, THREE.Object3D>();
    model.traverse((n) => {
      if (!byName.has(n.name)) byName.set(n.name, n);
    });
    this.nodes = av.nodes.map((n) => byName.get(n.name) ?? null);
  }

  /**
   * Pose the stand-in for one frame. muscles: the stream's 95 (HumanTrait order); bodyPos: HumanPose.bodyPosition (per
   * unit of humanScale); rootQ: the body rotation on stage (Unity space); performer: the hidden rig's solver and the
   * pose it solved at rootT for the same frame (the hand goals' source), or null for no IK.
   */
  apply(muscles: ArrayLike<number>, bodyPos: Vec3, rootQ: Quat, performer: { solver: HumanoidSolver; pose: Pose; rootT: Vec3 } | null) {
    const s = this.solver.av.scale;
    const rootS: Vec3 = [bodyPos[0] * s, bodyPos[1] * s, bodyPos[2] * s];
    const pose = this.solver.solve(muscles, rootS, rootQ);
    if (performer) solveHandIk(this.solver, pose, rootS, rootQ, handGoals(performer.solver, performer.pose, performer.rootT, rootQ));
    pose.localR.forEach((q, i) => {
      const n = this.nodes[i];
      if (!n || this.solver.hipsAncestors.has(i)) return;
      const g = toGltfQ(q);
      n.quaternion.set(g[0], g[1], g[2], g[3]);
    });
  }
}

/** The stand-in's Avatar file beside its GLB (keeping the URL's version query), or null if it has none yet. */
export async function loadPjskAvatar(glbUrl: string): Promise<AvatarJson | null> {
  const url = glbUrl.replace(/\.glb(?=$|\?)/, "_avatar.json");
  try {
    const r = await fetch(url);
    return r.ok ? ((await r.json()) as AvatarJson) : null;
  } catch {
    return null;
  }
}
