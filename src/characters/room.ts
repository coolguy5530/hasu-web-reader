import * as THREE from "three";
import type { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { createRoomBgMaterial, isRoomBg } from "../engine/roomBgMaterial";
import { BUILTIN_UNLIT_TEXTURE } from "../engine/gamePropMaterial";
import { assetUrl } from "../remoteAssets";
import { prepareRawProp, releaseGlbBinary } from "../engine/storyItems";
import { STORY_SETS, type StorySet } from "./storySets";
import { loadStoryPropLighting } from "../engine/storyPropLighting";

/**
 * The With×MEETS rooms a member can stand in: the masterdata's livelocations (name as the game has it) whose scene is
 * exported (live/stage/3d_stage_NN.glb, export_live_stage.py), in its order. 40 and 41 (さやか's room without the small
 * things' shadows, 花帆's without furniture) are the same rooms' variants and have no export of their own. 31
 * (八重咲ステージ_with用, the concert stage's With×MEETS version) is left out: its surfaces are the concerts' lightbake
 * shader, which needs the live viewer's stage lighting (LiveStage, stageLighting.ts), and with only the room shader it
 * draws nothing (checked 2026-12-18).
 */
export const ROOMS: { id: string; name: string }[] = [
  { id: "03", name: "部室" },
  { id: "06", name: "花帆自室" },
  { id: "07", name: "レッスンルーム" },
  { id: "09", name: "さやか自室" },
  { id: "10", name: "綴理自室" },
  { id: "11", name: "梢自室" },
  { id: "12", name: "慈自室" },
  { id: "15", name: "瑠璃乃自室" },
  { id: "24", name: "撮影スタジオ" },
  { id: "27", name: "吟子自室" },
  { id: "28", name: "姫芽自室" },
  { id: "29", name: "小鈴自室" },
  { id: "32", name: "泉自室" },
  { id: "34", name: "セラス自室" },
];

export const roomName = (id: string) => ROOMS.find((r) => r.id === id)?.name ?? storySet(id)?.name ?? id;

/**
 * A story set by its link id: its prop id without "ppadv" (139_courtyard for ppadv139_courtyard; storySets.ts, from
 * scripts/make_story_sets.py), where a With×MEETS room's is its scene's two digits.
 */
export const storySet = (id: string): StorySet | undefined => STORY_SETS.find((x) => x.id === `ppadv${id}`);
export const storySetLinkId = (x: StorySet) => x.id.slice("ppadv".length);

/**
 * A story set as the story shows it (StoryModelSpace.ItemShow: prepareRawProp, the story reader's prop code, its
 * venues' lightbake materials too, with its root put where its most common prop_show puts it), about the member as the
 * story's characters there: she stands where they do while it's shown (`stand`, their median position) facing 180 as
 * they mostly do, so the set's transform is taken out of hers (position and the whole rotation, in Unity's frame).
 */
export async function loadStorySet(loader: GLTFLoader, set: StorySet): Promise<THREE.Group> {
  const gltf = await loader.loadAsync(assetUrl(`/assets/3d/ppadv/${set.id}/${set.id}.glb`));
  const lightbake = (m: THREE.Material) => import("../live/stageLighting")
    .then((l) => l.propLightbakeMaterial(m, gltf.parser, loadStoryPropLighting), () => null);
  await prepareRawProp(gltf.scene, gltf.parser, lightbake);
  releaseGlbBinary(gltf);
  // in her frame: the story's character at `stand` turned 180 about y (Unity's frame), the set's own transform then
  // taken out of hers (the whole rotation: some sets are tipped over, Tsuzuri's house 90° about x)
  const d = THREE.MathUtils.degToRad;
  const unityQuat = (e: number[]) => new THREE.Quaternion().setFromEuler(new THREE.Euler(d(e[0]), d(e[1]), d(e[2]), "YXZ"));
  const her = unityQuat([0, 180, 0]).invert();
  const at = new THREE.Vector3(...set.at).sub(new THREE.Vector3(...set.stand)).applyQuaternion(her);
  const turn = her.multiply(unityQuat(set.turn));
  for (const root of gltf.scene.children) {
    // glTF's mirrored frame, as setUnityLocalTransform does
    root.position.set(-at.x, at.y, at.z);
    root.quaternion.set(turn.x, -turn.y, -turn.z, turn.w);
    root.scale.set(set.scale[0], set.scale[1], set.scale[2]);
  }
  // her feet on the set's floor: the story's characters stand at heights that vary from set to set (the club rooms'
  // 0 to 25 cm under their floor, the dorm corridors' up to 30 cm over it), so the set goes up or down to the floor
  // under her spot (2026-12-20)
  const floor = floorUnder(gltf.scene);
  if (floor) for (const root of gltf.scene.children) root.position.y -= floor;
  gltf.scene.name = `set_${set.id}`;
  return gltf.scene;
}

/** How far a story set's floor may be from her feet to be taken for hers (m): beyond it, it's a chair or a bed. */
const FLOOR_SNAP = 0.31;

/**
 * The height of the set's floor at her spot (the origin): of the surfaces facing up straight below or above it, the
 * one nearest her feet, within FLOOR_SNAP; 0 where none is.
 */
function floorUnder(scene: THREE.Object3D): number {
  scene.updateMatrixWorld(true);
  const caster = new THREE.Raycaster(new THREE.Vector3(0, FLOOR_SNAP + 0.01, 0), new THREE.Vector3(0, -1, 0), 0, 2 * FLOOR_SNAP + 0.02);
  const shown = (o: THREE.Object3D | null): boolean => !o || (o.visible && shown(o.parent));
  const draws = (o: THREE.Object3D) => {
    const m = (o as THREE.Mesh).material;
    const first = Array.isArray(m) ? m[0] : m;
    return !!first && first.visible && first.opacity > 0 && first.colorWrite;
  };
  const up = new THREE.Vector3();
  let best = 0, bestD = Infinity;
  for (const hit of caster.intersectObject(scene, true)) {
    if (!hit.face || !shown(hit.object) || !draws(hit.object)) continue;
    up.copy(hit.face.normal).transformDirection(hit.object.matrixWorld);
    if (Math.abs(up.y) < 0.7) continue; // a wall; a floor drawn from both sides may face either way
    if (Math.abs(hit.point.y) < bestD) {
      best = hit.point.y;
      bestD = Math.abs(hit.point.y);
    }
  }
  return best;
}

/**
 * A room's scene, its materials as the live viewer draws a room (LiveStage.prepareVenue): the rooms' own background
 * shader (unlit base × lightmap, roomBgMaterial.ts), URP Unlit and Unity's built-in Unlit/Texture as three's basic
 * material; additive ones (lights a show's cues drive), the moving lights' bodies and shaders not ported are left out. It's exported in the game's
 * space, where members stand at the origin. Rooms have no lighting tracks, probes or bloom to bring along.
 */
export async function loadRoom(loader: GLTFLoader, id: string): Promise<THREE.Group> {
  const gltf = await loader.loadAsync(assetUrl(`/assets/live/stage/3d_stage_${id}.glb`));
  const texture = (i: number) => gltf.parser.getDependency("texture", i) as Promise<THREE.Texture>;
  const off = new THREE.MeshBasicMaterial({ visible: false });
  const converted = new Map<THREE.Material, Promise<THREE.Material>>();
  const convert = async (src: THREE.MeshStandardMaterial): Promise<THREE.Material> => {
    const shader: string = src.userData.unityShader ?? "";
    // additive ones are lights a show's cues drive; "Fixture" is the moving lights' bodies, which the live viewer's
    // DMX renderer takes over and places (the 八重咲 stage's): on their own they hang in front of the members
    if (src.userData.additive || src.name === "Fixture") return off;
    if (isRoomBg(src)) return createRoomBgMaterial(src.name, src.userData.unity, texture);
    const builtin = BUILTIN_UNLIT_TEXTURE.test(shader);
    const unlitColor = shader === "Unlit/Color";
    if (shader === "Universal Render Pipeline/Unlit" || builtin || unlitColor) {
      const c = unlitColor ? (src.userData.unity?.colors?._Color ?? [1, 1, 1, 1]) : builtin ? [1, 1, 1] : src.color.toArray();
      const m = new THREE.MeshBasicMaterial({
        name: src.name, map: unlitColor ? null : src.map, color: new THREE.Color().setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace),
        transparent: builtin ? false : src.transparent, opacity: builtin ? 1 : src.opacity,
        alphaTest: builtin ? 0 : src.alphaTest, side: builtin ? THREE.FrontSide : src.side, depthWrite: builtin ? true : src.depthWrite,
      });
      if (src.alphaTest > 0) m.opacity = 1; // Unity alpha-tests the texture alone
      return m;
    }
    return off;
  };
  const meshes: THREE.Mesh[] = [];
  gltf.scene.traverse((o) => (o as THREE.Mesh).isMesh && meshes.push(o as THREE.Mesh));
  await Promise.all(meshes.map(async (mesh) => {
    const srcs = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const mats = await Promise.all(srcs.map((s) => {
      if (!converted.has(s)) converted.set(s, convert(s as THREE.MeshStandardMaterial));
      return converted.get(s)!;
    }));
    mesh.material = Array.isArray(mesh.material) ? mats : mats[0];
    if (mats.every((m) => m === off)) mesh.visible = false;
  }));
  for (const s of converted.keys()) s.dispose();
  gltf.scene.name = `room_${id}`;
  return gltf.scene;
}

/** Free a room's GPU memory: its geometry, materials and textures. */
export function disposeRoom(room: THREE.Object3D) {
  room.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      for (const v of Object.values((m as THREE.ShaderMaterial).uniforms ?? {})) (v.value as THREE.Texture | null)?.isTexture && (v.value as THREE.Texture).dispose();
      (m as THREE.MeshBasicMaterial).map?.dispose();
      m.dispose();
    }
  });
}
