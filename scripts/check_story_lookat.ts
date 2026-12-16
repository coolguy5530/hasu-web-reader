// Check src/engine/storyLookAt.ts against Unity's own humanoid look-at: LookAtOracleProbe's lookat_oracle.json (Unity
// space; .inspect-tmp/unity-bundles, see docs/story-reader.md "Look-at"). Builds the probe's bone chain from its rest and
// look-at-off poses, runs StoryLookAt on each sample's target and prints the left eye's gaze error against Unity's.
//   npx esbuild scripts/check_story_lookat.ts --bundle --platform=node --format=esm --outfile=/tmp/check_story_lookat.mjs \
//     && node /tmp/check_story_lookat.mjs <lookat_oracle.json> [mode]
// mode: a probe mode sampled with the game's target-mode weights ("target", the default, or "game").
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { StoryLookAt } from "../src/engine/storyLookAt";

const [file, mode = "target"] = process.argv.slice(2);
// angle mode's targets are positions the game derives from an angle; the probe's are points
if (mode === "angle") throw new Error("angle mode isn't replayable here: use a target-mode sample set (target, game)");
const d = JSON.parse(readFileSync(file, "utf8"));
const names: string[] = d.bones;
const idx = new Map(names.map((n, i) => [n, i]));
const SUFFIX: Record<string, string> = {
  Hips: "Hips", Spine: "Spine_01", Chest: "Spine_02", UpperChest: "Spine_03", Neck: "Neck", Head: "Head", LeftEye: "LEye", RightEye: "REye",
};
const PARENT: Record<string, string | null> = {
  Hips: null, Spine: "Hips", Chest: "Spine", UpperChest: "Chest", Neck: "UpperChest", Head: "Neck", LeftEye: "Head", RightEye: "Head",
};
const q = (a: number[]) => new THREE.Quaternion(a[0], a[1], a[2], a[3]);
const v = (a: number[]) => new THREE.Vector3(a[0], a[1], a[2]);

const off = d.samples[0];
const yaw = THREE.MathUtils.degToRad(d.yaw);
const restRot = (n: string) => q(d.rest[idx.get(n)!]);
const restPos = (n: string) => v(d.restPos[idx.get(n)!]);
const offRot = (n: string) => q(off.rot[idx.get(n)!]);
const offPos = (n: string) => v(off.pos[idx.get(n)!]);

/** A model: rootGroup > modelScene (turned by the probe's yaw, at the origin) > the bone chain, posed from world transforms. */
function build(world: (n: string) => [THREE.Vector3, THREE.Quaternion]) {
  const rootGroup = new THREE.Group();
  const modelScene = new THREE.Group();
  modelScene.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
  rootGroup.add(modelScene);
  const bones = new Map<string, THREE.Bone>();
  for (const n of Object.keys(SUFFIX)) {
    const b = new THREE.Bone();
    b.name = `KahDeA_${SUFFIX[n]}`;
    bones.set(n, b);
    (PARENT[n] ? bones.get(PARENT[n]!)! : modelScene).add(b);
  }
  pose(bones, modelScene, world);
  return { rootGroup, modelScene, bones };
}
function pose(bones: Map<string, THREE.Bone>, modelScene: THREE.Object3D, world: (n: string) => [THREE.Vector3, THREE.Quaternion]) {
  for (const n of Object.keys(SUFFIX)) {
    const b = bones.get(n)!;
    const parent = b.parent!;
    parent.updateMatrixWorld(true);
    const [p, r] = world(n);
    const inv = parent.matrixWorld.clone().invert();
    b.position.copy(p.clone().applyMatrix4(inv));
    b.quaternion.copy(parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(r));
    b.updateMatrixWorld(true);
  }
  modelScene.updateMatrixWorld(true);
}

const { rootGroup, modelScene, bones } = build((n) => [restPos(n), restRot(n)]);
const look = new StoryLookAt(rootGroup, modelScene);
const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
const eye = bones.get("LeftEye")!;
const eyeLocalFwd = fwd.clone().applyQuaternion(restRot("LeftEye").invert());
const gaze = (r: THREE.Quaternion) => eyeLocalFwd.clone().applyQuaternion(r).normalize();

const errs: number[] = [];
for (const s of d.samples.slice(1)) {
  const [m, label] = s.label.split(":");
  if (m !== mode) continue;
  pose(bones, modelScene, (n) => [offPos(n), offRot(n)]);
  look.setLookAtTarget({ kind: "point", point: v(s.target) }, false, 0);
  look.apply(0);
  const got = gaze(eye.getWorldQuaternion(new THREE.Quaternion()));
  const want = gaze(q(s.rot[idx.get("LeftEye")!]));
  const err = THREE.MathUtils.radToDeg(got.angleTo(want));
  errs.push(err);
  if (label === "extra" || err > 2) console.log(`${label.padEnd(16)} gaze error ${err.toFixed(2)}°`);
}
if (!errs.length) throw new Error(`no "${mode}" samples in ${file}`);
errs.sort((a, b) => a - b);
console.log(`${mode}: n=${errs.length} mean ${(errs.reduce((a, b) => a + b, 0) / errs.length).toFixed(2)}° median ${errs[errs.length >> 1].toFixed(2)}° max ${errs[errs.length - 1].toFixed(2)}°`);
