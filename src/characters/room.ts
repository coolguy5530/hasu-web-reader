import * as THREE from "three";
import type { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { createRoomBgMaterial, isRoomBg } from "../engine/roomBgMaterial";
import { BUILTIN_UNLIT_TEXTURE } from "../engine/gamePropMaterial";
import { assetUrl } from "../remoteAssets";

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

export const roomName = (id: string) => ROOMS.find((r) => r.id === id)?.name ?? id;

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
