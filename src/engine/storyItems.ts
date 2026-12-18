import * as THREE from "three";
import { LIGHTBAKE_SHADER, gamePropMaterial } from "./gamePropMaterial";
import { propRoomBgMaterial } from "./roomBgMaterial";

/**
 * Story props as the game places them: the bone or socket a hand prop hangs off, Unity's local transform in glTF's
 * frame, and a raw-data prop export made ready to draw. The story reader (StageCanvas) and the character viewer
 * (props a story motion holds) share them.
 */

/** Where a hand prop hangs: a HumanBodyBones name ([キャラ小物直接表示]) or a ModelSocketData path ([キャラ小物表示]). */
export interface ItemPlace {
  bone: string | null;
  socketPath: string | null;
}

/**
 * Unity's HumanBodyBones -> the bone's name after the rig's prefix (`KahDeA_` + `LHand`). The same
 * for every story body Avatar (dumped from Kaho's, Kozue's, Rurino's and Hime's SCSch0NN<Chr>DeA
 * Avatars); `ModelHandler.GetHumanBone` (RVA 0x4981C84) resolves the name through the Avatar.
 */
export const HUMAN_BONE_SUFFIX: Record<string, string> = {
  Hips: "Hips", Spine: "Spine_01", Chest: "Spine_02", UpperChest: "Spine_03", Neck: "Neck", Head: "Head",
  LeftUpperLeg: "LUpLeg", LeftLowerLeg: "LLeg", LeftFoot: "LFoot", LeftToes: "LToeBase",
  RightUpperLeg: "RUpLeg", RightLowerLeg: "RLeg", RightFoot: "RFoot", RightToes: "RToeBase",
  LeftShoulder: "LShoulder", LeftUpperArm: "LArm", LeftLowerArm: "LForeArm", LeftHand: "LHand",
  RightShoulder: "RShoulder", RightUpperArm: "RArm", RightLowerArm: "RForeArm", RightHand: "RHand",
  LeftEye: "LEye", RightEye: "REye",
  ...Object.fromEntries(
    (["Left", "Right"] as const).flatMap((side) =>
      (
        [["Thumb", "Thumb"], ["Index", "Index"], ["Middle", "Middle"], ["Ring", "Ring"], ["Little", "Pinky"]] as const
      ).flatMap(([finger, rigFinger]) =>
        (["Proximal", "Intermediate", "Distal"] as const).map((phalanx, i) => [
          `${side}${finger}${phalanx}`,
          `${side[0]}Hand${rigFinger}_0${i + 1}`,
        ])
      )
    )
  ),
};

/** The body bone a hand prop hangs off: a HumanBodyBones name, or a ModelSocketData path from
 * the costume root (`Transform.Find`, so another costume's path finds nothing). */
export function findItemParent(modelScene: THREE.Object3D, item: ItemPlace): THREE.Object3D | null {
  if (item.socketPath) {
    let node: THREE.Object3D | undefined = modelScene.children.find((c) => c.name.startsWith("3d_costume_"));
    for (const name of item.socketPath.split("/")) {
      node = node?.children.find((c) => c.name === name);
    }
    return node ?? null;
  }
  const suffix = item.bone ? HUMAN_BONE_SUFFIX[item.bone] : undefined;
  if (!suffix) return null;
  // the body rig's `<Chr><Var>_Reference` (the face rig's bones have no variant prefix)
  let reference: THREE.Object3D | null = null;
  modelScene.traverse((n) => {
    if (!reference && n.name.endsWith("_Reference")) reference = n;
  });
  if (!reference) return null;
  const prefix = (reference as THREE.Object3D).name.slice(0, -"Reference".length);
  return (reference as THREE.Object3D).getObjectByName(`${prefix}${suffix}`) ?? null;
}


/** SetParent(bone, false) + localPosition / localEulerAngles / localScale, in glTF's mirrored
 * frame like the costume GLBs: position (-x, y, z), rotation (x, -y, -z, w). Quaternion.Euler
 * applies z, then x, then y: three's "YXZ" order. */
export function setUnityLocalTransform(
  obj: THREE.Object3D,
  position: [number, number, number],
  euler: [number, number, number],
  scale: [number, number, number]
): void {
  const d = THREE.MathUtils.degToRad;
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(d(euler[0]), d(euler[1]), d(euler[2]), "YXZ"));
  obj.position.set(-position[0], position[1], position[2]);
  obj.quaternion.set(q.x, -q.y, -q.z, q.w);
  obj.scale.set(scale[0], scale[1], scale[2]);
}

/**
 * A prop exported from the raw data (scripts/export_costume.py), cloned from its GLB, made ready as the game spawns it
 * (StoryModelSpace.ItemShow, RVA 0x4154308, and for hand props ModelAttachItemHandler.Attach): the root is activated
 * and its local position / scale / angles are replaced by the command's, so the root's own offset in the prefab is
 * dropped (ppadv252_rurinoroom's root sits 0.88 m up; kept, the characters end up below its floor). Below the root
 * the prefab keeps its layout and hides what it has inactive or disabled. Materials: the sets' background shader, the
 * venues' lightbake ones through `lightbake` (when given; the story reader's port loads with the first such set), else
 * the game's prop shader.
 */
export async function prepareRawProp(
  clone: THREE.Object3D,
  parser: { getDependency: (type: string, index: number) => Promise<unknown> },
  lightbake?: (m: THREE.Material) => Promise<THREE.Material | null>,
): Promise<void> {
  const roots = new Set<THREE.Object3D>(clone.children);
  for (const root of roots) {
    root.position.set(0, 0, 0);
    root.quaternion.identity();
    root.scale.set(1, 1, 1);
  }
  const meshes: THREE.Mesh[] = [];
  clone.traverse((node) => {
    const inactive = node.userData.active === false && !roots.has(node);
    if (inactive || node.userData.rendererEnabled === false) node.visible = false;
    if ((node as THREE.Mesh).isMesh) meshes.push(node as THREE.Mesh);
  });
  await Promise.all(
    meshes.map(async (mesh) => {
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      // the sets' background shader (base × the material's own lightmap, alpha-clipped) or an unlit port. Drawn
      // with the unlit one until 2026-12-16: 101 sets (the beach, the park, rooms) lost their lightmaps and the
      // trees' clipped leaf cards showed their white fringe (105-ep5-part2)
      const baked = async (m: THREE.Material) => (lightbake && LIGHTBAKE_SHADER.test(m.userData?.unity?.shader ?? "") ? lightbake(m) : null);
      const out = await Promise.all(mats.map(async (m) => (await propRoomBgMaterial(m, parser)) ?? (await baked(m)) ?? gamePropMaterial(m, parser)));
      mesh.material = Array.isArray(mesh.material) ? out : out[0];
    }),
  );
}

/**
 * A socket path written for one costume's rig (`SCSch011KahDeA/Model/KahDeA_Reference/…/KahDeA_RHand`), followed on
 * another costume's: the same bone under this rig's prefix (`KahLaA_RHand`). Every costume names its bones
 * `<rig>_<bone>`; the game finds nothing on another rig (Transform.Find), which only the character viewer, putting a
 * motion's props on any costume, runs into.
 */
export function sameBoneOn(modelScene: THREE.Object3D, socketPath: string): THREE.Object3D | null {
  const last = socketPath.split("/").pop() ?? "";
  const bone = /^[A-Za-z0-9]+_(.+)$/.exec(last)?.[1];
  if (!bone) return null;
  let reference: THREE.Object3D | null = null;
  modelScene.traverse((n) => {
    if (!reference && n.name.endsWith("_Reference")) reference = n;
  });
  const ref = reference as THREE.Object3D | null;
  return ref?.getObjectByName(`${ref.name.slice(0, -"Reference".length)}${bone}`) ?? null;
}

/**
 * Let go of a loaded GLB's binary chunk and the buffer views GLTFParser copied out of it, which it keeps for later
 * loads: the geometry keeps views of its own and the textures their decoded data, so once nothing more is asked of the
 * parser they're a second (and for textures a third) copy of the file. Call it when every texture the scene uses has
 * been loaded (a texture asked for afterwards fails to load). #211: costumes, props and motions held twice what
 * they draw, and Safari killed the tab.
 */
export function releaseGlbBinary(gltf: { parser?: unknown }) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const parser = gltf.parser as any;
  if (typeof parser?.cache?.remove !== "function") return; // (GLTFParser's internals: a three upgrade may change them)
  const bin = parser.extensions?.KHR_binary_glTF;
  if (bin) bin.body = null;
  parser.json.buffers?.forEach((_: unknown, i: number) => parser.cache.remove(`buffer:${i}`));
  parser.json.bufferViews?.forEach((_: unknown, i: number) => parser.cache.remove(`bufferView:${i}`));
}
