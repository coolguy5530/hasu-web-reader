/**
 * Room props in the With×MEETS recordings (the whiteboard, furniture, a member's gaming chair...).
 *
 * The stream spawns one `ScenePropManipulator` per prop (scripts/alst_export.py writes them to
 * <live>/props.json); the props are the game's `3d_prop_<id:03>` prefabs (masterdata liveprops,
 * exported with export_costume.py to live/prop/). `CreatePropFromMasterId` instantiates the prefab at
 * its own world pose, so most props stay where the prefab root puts them; the few the stream moves
 * get world WorldPosition / WorldRotation values, which replace the root's transform.
 */
import * as THREE from "three";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { gamePropMaterial } from "../engine/gamePropMaterial";
import { toGltfQ, toGltfT, type Quat, type Vec3 } from "./humanoid";
import { propRoomBgMaterial } from "../engine/roomBgMaterial";

/** One spawned prop, with its state changes (video seconds; Unity world space). */
export interface PropEntry {
  prop: number;
  from: number;
  until: number | null;
  visible: [number, number][];
  position: [number, Vec3][];
  rotation: [number, Quat][];
  trigger: [number, string][];
  /** The pictures on its screens (AlstTvScreenReceiver.JoinedImageFileName: comma-separated, one per screen). */
  images?: [number, string][];
  /** Only these subtrees of the prefab are drawn, by node name: an old club-room id that was part of its final prefab
   * (mrs_export.py OLD_CLUB_ROOM_PARTS). */
  parts?: string[];
  /** The recorded Move placed the part itself (the old prefab was the part alone): its origin goes to the prop's root. */
  partAtMove?: boolean;
}

export interface PropsJson {
  format: string;
  props: PropEntry[];
}

export { BUILTIN_UNLIT_TEXTURE } from "../engine/gamePropMaterial";

export const propAssetId = (prop: number) => `3d_prop_${String(prop).padStart(3, "0")}`;

/**
 * The props each venue can hold: masterdata livelocations column 3 (`LiveLocationsMasterExtension.PropsIdsArray`),
 * by venue (3d_stage_NN). `CreatePropFromMasterId` (5.1.0 RVA 0x502382C) returns without a prop when the current
 * venue's list doesn't contain the id (`Enumerable.Contains<int>`). The 2023 club-room streams (wm-20231102 to
 * wm-20240330) have no venue in their details (stage 03 is matched by eye) and spawn ids from an older numbering;
 * mrs_export.py maps the ones it can onto final ids (OLD_CLUB_ROOM_PROPS), and the rest (129, 27) fail this check
 * (docs/live-viewer.md, Room props).
 */
const VENUE_PROPS: Record<string, readonly number[]> = {
  "3d_stage_03": [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 52, 62, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76,
    77, 78, 79, 80, 81, 84, 85, 86, 88, 93, 98, 99, 101, 102, 103, 104, 105, 106], // 部室
  "3d_stage_06": [21, 22, 29, 35, 36], // 花帆自室
  "3d_stage_07": [3, 18, 19, 20], // レッスンルーム
  "3d_stage_09": [21, 37, 38, 39, 40, 41, 42, 82, 83, 84, 85, 86, 100], // さやか自室
  "3d_stage_10": [21, 22, 25, 26, 27, 28], // 綴理自室
  "3d_stage_11": [21, 22, 23, 24], // 梢自室
  "3d_stage_12": [21, 22, 29, 30, 31, 32, 33, 34], // 慈自室
  "3d_stage_15": [21, 43, 44, 45, 46, 47, 48], // 瑠璃乃自室
  "3d_stage_24": [54, 55, 56], // 撮影スタジオ
  "3d_stage_27": [21, 49, 50, 51, 52, 53], // 吟子自室
  "3d_stage_28": [21, 22, 57, 58], // 姫芽自室
  "3d_stage_29": [21, 29, 59, 60, 61, 62, 63, 64, 65, 66], // 小鈴自室
  "3d_stage_31": [3, 7, 10], // 八重咲ステージ_with用
  "3d_stage_32": [21, 89, 90, 91, 92], // 泉自室
  "3d_stage_34": [21, 22, 29, 94, 95, 96, 97], // セラス自室
  "3d_stage_40": [21, 37, 38, 39, 40, 41, 42, 82, 83, 84, 85, 86, 100], // さやか自室(小物影無し)
  "3d_stage_41": [21, 22, 29, 35, 36], // 花帆自室(家具無し)
  // the concert stages list only 1, バミリ (the floor marks)
  ...Object.fromEntries([1, 2, 4, 13, 14, 16, 18, 19, 21, 22, 23, 25, 26, 30, 33, 35, 36, 37, 38, 39]
    .map((n) => [`3d_stage_${String(n).padStart(2, "0")}`, [1]])),
};

/** Whether the game creates this prop in this venue (CreatePropFromMasterId's venue check). */
export const venueHasProp = (stage: string | undefined, prop: number) => VENUE_PROPS[stage ?? ""]?.includes(prop) ?? false;

/** The last value set at or before t (changes are in time order), or null before the first. */
function valueAt<T>(changes: [number, T][], t: number): T | null {
  let v: T | null = null;
  for (const [at, x] of changes) {
    if (at > t) break;
    v = x;
  }
  return v;
}

/** Whether the prop is up at t, and its world pose there (null = the prefab's own). */
export function propStateAt(e: PropEntry, t: number): { visible: boolean; position: Vec3 | null; rotation: Quat | null } {
  const alive = t >= e.from && (e.until === null || t < e.until);
  return {
    visible: alive && (valueAt(e.visible, t) ?? 1) !== 0,
    position: valueAt(e.position, t),
    rotation: valueAt(e.rotation, t),
  };
}

/**
 * A prop's picture screens (the TvScreenObjects' image renderers: the meshes named `*screen*`), in
 * TvScreenObject.Sort order (left to right as seen from the front: glTF x falls as Unity x rises). The game
 * downloads each picture from the asset server's wiht_fes_images/, which is gone; the ones recovered from the
 * archive videos (scripts/withmeets_tv_images.py) are live/tv/<name>.webp. A screen without a picture keeps
 * its own material.
 */
export class TvScreens {
  private readonly screens: { mesh: THREE.Mesh; own: THREE.Material; name: string }[] = [];
  private shown = "";
  /** One material per picture, shared by every screen showing it (textures load once). */
  private static cache = new Map<string, Promise<THREE.MeshBasicMaterial | null>>();

  constructor(root: THREE.Object3D, private readonly assetBase: string, private readonly invalidate: () => void) {
    const found: { mesh: THREE.Mesh; x: number }[] = [];
    root.updateMatrixWorld(true); // just loaded: node transforms aren't in the world matrices yet
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && /screen/i.test(m.name)) {
        m.geometry.computeBoundingBox();
        const c = m.geometry.boundingBox!.getCenter(new THREE.Vector3());
        found.push({ mesh: m, x: m.localToWorld(c).x });
      }
    });
    found.sort((a, b) => b.x - a.x);
    for (const f of found) this.screens.push({ mesh: f.mesh, own: f.mesh.material as THREE.Material, name: "" });
  }

  get count() {
    return this.screens.length;
  }

  /** Show the pictures named at t ("" = none); screens whose picture didn't change are left alone. */
  show(joined: string) {
    if (joined === this.shown) return;
    this.shown = joined;
    const names = joined ? joined.split(",") : [];
    this.screens.forEach((s, i) => {
      const name = names[i] ?? "";
      if (name === s.name) return;
      s.name = name;
      if (!name) {
        s.mesh.material = s.own;
        return;
      }
      const stem = name.replace(/\.[^.]+$/, "");
      const side = (s.own as THREE.MeshBasicMaterial).side;
      const key = `${stem}|${side}`;
      let mat = TvScreens.cache.get(key);
      if (!mat) {
        mat = new THREE.TextureLoader().loadAsync(`${this.assetBase}/tv/${stem}.webp`).then((t) => {
          t.colorSpace = THREE.SRGBColorSpace;
          t.flipY = false; // the export flips v (v' = 1 - v): the picture's top row is v' = 0
          return new THREE.MeshBasicMaterial({ map: t, side });
        }).catch(() => null);
        TvScreens.cache.set(key, mat);
      }
      mat.then((m) => {
        if (s.name !== name) return; // changed again meanwhile
        s.mesh.material = m ?? s.own; // a picture that wasn't recovered: the screen's own material
        this.invalidate();
      });
    });
  }
}

/** The pictures a prop's screens show at t. */
export function imagesAt(e: PropEntry, t: number): string {
  return valueAt(e.images ?? [], t) ?? "";
}

/** Place a prop's root (the prefab root under the GLB scene) at its pose at t. */
export function placeProp(root: THREE.Object3D, rest: { position: THREE.Vector3; quaternion: THREE.Quaternion }, e: PropEntry, t: number): boolean {
  const s = propStateAt(e, t);
  if (s.position) root.position.fromArray(toGltfT(s.position));
  else root.position.copy(rest.position);
  if (s.rotation) root.quaternion.fromArray(toGltfQ(s.rotation));
  else root.quaternion.copy(rest.quaternion);
  return s.visible;
}

/**
 * A prop's model with the game's shading: the rooms' background shader (base × its own lightmap,
 * engine/roomBgMaterial.ts) where the material uses it, else an unlit port (URP Unlit and Unity's built-in
 * Unlit/Texture, unity_builtin_extra 10752, both texture × colour).
 */
export async function prepareProp(gltf: GLTF): Promise<THREE.Object3D> {
  const meshes: THREE.Mesh[] = [];
  gltf.scene.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
  });
  await Promise.all(
    meshes.map(async (mesh) => {
      const src = mesh.material as THREE.Material;
      // (Unity's built-in Unlit/Texture in gamePropMaterial: its texture alone)
      mesh.material = (await propRoomBgMaterial(src, gltf.parser)) ?? (await gamePropMaterial(src, gltf.parser));
      if (mesh.userData.rendererEnabled === false) mesh.visible = false;
    }),
  );
  // the prefab's inactive GameObjects, meshes or not (their children go with them)
  gltf.scene.traverse((o) => {
    if (o.userData.active === false) o.visible = false;
  });
  return gltf.scene;
}
