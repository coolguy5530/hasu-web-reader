import * as THREE from "three";
import type { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { createRoomBgMaterial, isRoomBg } from "../engine/roomBgMaterial";
import { BUILTIN_UNLIT_TEXTURE } from "../engine/gamePropMaterial";
import { assetUrl } from "../remoteAssets";
import { prepareRawProp, releaseGlbBinary } from "../engine/storyItems";
import { STORY_SETS, type StorySet } from "./storySets";
import { loadStoryPropLighting } from "../engine/storyPropLighting";
import { acceleratedRaycast, computeBoundsTree, disposeBoundsTree } from "three-mesh-bvh";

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
  // under her spot; where there's none (she'd stand outside the room's open side, over a bed or a table, in mid-air),
  // or the front camera wouldn't see her whole (behind a table, a counter, a railing, a curtain), it moves her to the
  // nearest open floor where it does (2026-12-20). A set with a starting view of its own was picked by eye: its spot
  // stays wherever it has a floor.
  const spot = floorSpot(gltf.scene, !set.view);
  if (!spot) throw new Error(`no floor to stand on in ${set.id}`);
  for (const root of gltf.scene.children) root.position.sub(spot);
  // a clearer starting view (`view`): the set turned about her, as the camera walking round her
  if (set.view) gltf.scene.rotation.y = THREE.MathUtils.degToRad(set.view);
  gltf.scene.name = `set_${set.id}`;
  return gltf.scene;
}

/** How far a story set's floor may be from her feet to be taken for hers (m): beyond it, it's a chair or a bed. */
const FLOOR_SNAP = 0.31;
/**
 * The search for open floor where there's none at her spot (m): how far from it, the grid's step, the room over a
 * floor spot that has to be clear (about her height) and how much floor a set needs for one (m²).
 */
const FLOOR_SEARCH = { radius: 4, step: 0.25, headroom: 1.7, area: 1 };
/**
 * How the front camera's view of her is judged: from where a full shot puts it (`eyes`: m in front and up; about 4.5 m
 * on a desktop window, 10 m on a phone's tall screen), rays to a grid of points over the middle of her body (cols x
 * rows over width x height, m); she's seen when from each at least `shows` of them meet nothing on the way (walls seen
 * from behind, which aren't drawn, aren't met either). They run to 2 cm short of her middle: a cabinet whose front is
 * 12 cm before it (she stood inside its footprint in Rurino's room, 251) hides her.
 */
const VIEW = { eyes: [[4.5, 1.2], [10, 1.5]], cols: 7, rows: 32, width: 0.5, height: 1.6, shows: 0.95 };

const DOWN = new THREE.Vector3(0, -1, 0);
const UP = new THREE.Vector3(0, 1, 0);

/**
 * Where she stands in a set (its offset from her spot, the origin): the floor straight under or over her feet within
 * FLOOR_SNAP, the nearest to them; else the nearest open floor within FLOOR_SEARCH.radius (openFloor). null where
 * the set has no floor (a few wall pieces).
 */
function floorSpot(scene: THREE.Object3D, checkView: boolean): THREE.Vector3 | null {
  scene.updateMatrixWorld(true);
  const shown = (o: THREE.Object3D | null): boolean => !o || (o.visible && shown(o.parent));
  const meshes: THREE.Object3D[] = [];
  scene.traverse((o) => {
    const m = (o as THREE.Mesh).isMesh ? (o as THREE.Mesh).material : null;
    const first = Array.isArray(m) ? m[0] : m;
    if (first && first.visible && first.opacity > 0 && first.colorWrite && shown(o)) meshes.push(o);
  });
  // a bounding volume tree per mesh for the rays (three-mesh-bvh), freed once she's placed
  const trees = new Set<THREE.BufferGeometry>();
  for (const o of meshes) {
    const m = o as THREE.Mesh;
    if (!m.geometry.boundsTree) {
      computeBoundsTree.call(m.geometry);
      trees.add(m.geometry);
    }
    m.raycast = acceleratedRaycast;
  }
  try {
    return placeOn(meshes, checkView);
  } finally {
    for (const o of meshes) delete (o as { raycast?: unknown }).raycast; // back to Mesh.prototype's
    for (const g of trees) disposeBoundsTree.call(g);
  }
}

function placeOn(meshes: THREE.Object3D[], checkView: boolean): THREE.Vector3 | null {
  const caster = new THREE.Raycaster();
  const normal = new THREE.Vector3();
  /** The heights of the level surfaces a ray meets, in order (a floor drawn from both sides may face either way). */
  const levels = (from: THREE.Vector3, dir: THREE.Vector3, far: number) => {
    caster.set(from, dir);
    caster.far = far;
    return caster.intersectObjects(meshes, false)
      .filter((h) => h.face && Math.abs(normal.copy(h.face.normal).transformDirection(h.object.matrixWorld).y) >= 0.7)
      .map((h) => h.point.y);
  };
  let near: number | null = null;
  for (const y of levels(new THREE.Vector3(0, FLOOR_SNAP + 0.01, 0), DOWN, 2 * FLOOR_SNAP + 0.02)) {
    if (near === null || Math.abs(y) < Math.abs(near)) near = y;
  }
  /** Whether the front camera sees her whole, standing at `p` (VIEW). */
  const seen = (p: THREE.Vector3) => VIEW.eyes.every(([distance, up]) => {
    const eye = new THREE.Vector3(p.x, p.y + up, p.z + distance);
    const dir = new THREE.Vector3();
    let clear = 0;
    for (let i = 0; i < VIEW.cols; i++) {
      for (let j = 0; j < VIEW.rows; j++) {
        const q = new THREE.Vector3(p.x + (i / (VIEW.cols - 1) - 0.5) * VIEW.width, p.y + 0.05 + (j / (VIEW.rows - 1)) * (VIEW.height - 0.05), p.z);
        const far = dir.subVectors(q, eye).length();
        caster.set(eye, dir.normalize());
        caster.far = far - 0.02;
        caster.firstHitOnly = true;
        if (!caster.intersectObjects(meshes, false).length) clear++;
        caster.firstHitOnly = false;
      }
    }
    return clear >= VIEW.shows * VIEW.cols * VIEW.rows;
  });
  const here = near !== null ? new THREE.Vector3(0, near, 0) : null;
  if (here && (!checkView || seen(here))) return here;
  // the nearest open floor she's seen whole at, else the nearest (the bath's deck, seen over its rail)
  const open = openFloor(meshes, levels);
  return (checkView ? open.find(seen) : undefined) ?? open[0] ?? here;
}

/**
 * The open floor round her spot, nearest first: on a grid within FLOOR_SEARCH.radius, each column's floor is the
 * lowest level surface with nothing over it for FLOOR_SEARCH.headroom (not a table top under a shelf, nor under the
 * table); the room's floor is the height most columns have, and the open spots are the columns at it whose
 * neighbours are too. None where the set has too little floor.
 */
function openFloor(meshes: THREE.Object3D[], levels: (from: THREE.Vector3, dir: THREE.Vector3, far: number) => number[]): THREE.Vector3[] {
  const box = new THREE.Box3();
  for (const m of meshes) box.expandByObject(m);
  if (box.isEmpty()) return [];
  const { radius, step, headroom, area } = FLOOR_SEARCH;
  const n = Math.ceil(radius / step);
  const top = box.max.y + 0.1, depth = top - box.min.y + 0.1;
  const floorAt = new Map<string, number>();
  const count = new Map<number, number>();
  for (let i = -n; i <= n; i++) {
    for (let j = -n; j <= n; j++) {
      const x = i * step, z = j * step;
      if (Math.hypot(x, z) > radius || x < box.min.x || x > box.max.x || z < box.min.z || z > box.max.z) continue;
      const clear = levels(new THREE.Vector3(x, top, z), DOWN, depth)
        .filter((y) => levels(new THREE.Vector3(x, y + 0.02, z), UP, headroom).length === 0);
      if (!clear.length) continue;
      const y = Math.min(...clear);
      floorAt.set(`${i},${j}`, y);
      const bin = Math.round(y / 0.02);
      count.set(bin, (count.get(bin) ?? 0) + 1);
    }
  }
  let bin = 0, most = 0;
  for (const [b, c] of count) if (c > most) [bin, most] = [b, c];
  if (most * step * step < area) return [];
  const isFloor = (i: number, j: number) => {
    const y = floorAt.get(`${i},${j}`);
    return y !== undefined && Math.abs(y - bin * 0.02) <= 0.02;
  };
  const open: THREE.Vector3[] = [];
  for (const [key, y] of floorAt) {
    const [i, j] = key.split(",").map(Number);
    if (!isFloor(i, j)) continue;
    if (![-1, 0, 1].every((di) => [-1, 0, 1].every((dj) => isFloor(i + di, j + dj)))) continue;
    open.push(new THREE.Vector3(i * step, y, j * step));
  }
  return open.sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z));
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
