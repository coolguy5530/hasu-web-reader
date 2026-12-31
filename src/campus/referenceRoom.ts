import * as THREE from "three";
import type { GLTFLoader, GLTFParser } from "three/examples/jsm/loaders/GLTFLoader.js";
import { assetUrl } from "../remoteAssets";
import type { InteriorManifest } from "./suiteLayout";
import type { FloorPlans } from "./places/floors";


/**
 * The reference's rooms (port plan item 20, docs/campus.md "Places"): hoo-knows' campus archive's room GLBs and their
 * manifest, served from `live/campus-mirror/interiors/` (D2). Loaded with three's GLTFLoader, then drawn as the
 * reference's `glb-loader.js` draws them: baked light (each material's `extras.lightmap`), unlit where baked or marked
 * unlit, Lambert elsewhere; additive glows; see-through glass in the file's order. Each room is lit as its manifest's
 * `lighting` says (`main.js` LIGHTING: a background, a hemisphere and an ambient light, which only reach the few
 * materials that aren't baked).
 */

export const MIRROR = "/assets/live/campus-mirror";

/** A room as the reference's manifest has it (in the room's own space; `pos` is the eye, yaws are camera yaws). */
export interface RoomMeta {
  id: string;
  name: string;
  file: string;
  bytes: number;
  lighting: "day" | "evening" | "night";
  floorY: number;
  /** Its extent in its own space (Places draws a room's node at its middle). */
  bounds?: { min: [number, number, number]; max: [number, number, number] };
  spawn: { pos: [number, number, number]; yaw: number; pitch: number };
  portals: { id: string; label: string; pos: [number, number, number]; radius: number; target?: string; arrive?: { pos: [number, number, number]; yaw: number; pitch: number } }[];
}

export interface RoomManifest extends InteriorManifest {
  scenes: RoomMeta[];
  /** The campus's doors: where each stands and how near she must be (doors.ts campusDoors). */
  entrances: { id: string; label: string; pos: [number, number, number]; radius: number }[];
}

let manifest: Promise<RoomManifest> | null = null;

/** The rooms' manifest, fetched once (a failure is tried again on the next call). */
export function roomManifest(): Promise<RoomManifest> {
  manifest ??= fetch(assetUrl(`${MIRROR}/interiors/manifest.json`)).then((r) => {
    if (!r.ok) throw new Error(`campus-mirror manifest: ${r.status}`);
    return r.json() as Promise<RoomManifest>;
  });
  manifest.catch(() => (manifest = null));
  return manifest;
}

let plans: Promise<FloorPlans> | null = null;

/** The buildings' floor plans for Places (`plans/plans.json`, scripts/make_campus_plans.py), fetched once (retried on failure). */
export function floorPlans(): Promise<FloorPlans> {
  plans ??= fetch(assetUrl(`${MIRROR}/plans/plans.json`)).then((r) => {
    if (!r.ok) throw new Error(`campus-mirror plans: ${r.status}`);
    return r.json() as Promise<FloorPlans>;
  });
  plans.catch(() => (plans = null));
  return plans;
}

/** A floor plan's picture by its file name. */
export const floorPlanUrl = (file: string) => assetUrl(`${MIRROR}/plans/${file}`);

/** main.js LIGHTING: background, the hemisphere's sky and ground, its strength, the ambient's strength. */
const LIGHTING: Record<RoomMeta["lighting"], [string, string, string, number, number]> = {
  day: ["#cfe3ea", "#fffaf0", "#b9a88f", 1.8, 1.4],
  evening: ["#f0b88c", "#ffd2a6", "#8d6a5c", 1.7, 1.1],
  night: ["#0d1730", "#8fa6dc", "#2b3048", 1.2, 0.9],
};


export interface LoadedRoom {
  group: THREE.Group;
  meta: RoomMeta;
  /** Its light (main.js LIGHTING): the background and the two lamps, added to the place's group. */
  background: THREE.Color;
}

/** Load a room by its scene id (a light version is a scene of its own). Its group is the room in its own space. */
export async function loadReferenceRoom(loader: GLTFLoader, scene: string): Promise<LoadedRoom> {
  const m = await roomManifest();
  const meta = m.scenes.find((s) => s.id === scene);
  if (!meta) throw new Error(`campus-mirror has no room ${scene}`);
  const gltf = await loader.loadAsync(assetUrl(`${MIRROR}/interiors/${meta.file}`));
  await bakeMaterials(gltf.scene, gltf.parser);
  const group = new THREE.Group();
  group.name = `room_${scene}`;
  group.add(gltf.scene);
  const [bg, sky, floor, h, a] = LIGHTING[meta.lighting] ?? LIGHTING.day;
  group.add(new THREE.HemisphereLight(sky, floor, h), new THREE.AmbientLight(sky, a));
  group.updateMatrixWorld(true);
  return { group, meta, background: new THREE.Color(bg) };
}

const TEXEL = "vec4 lightMapTexel = texture2D( lightMap, vLightMapUv );";
/** Lifts a lightmap towards plain white using the game's offset clamp: 0 leaves the base colour alone, 1 is the full lightmap. */
function blendLightMap(this: THREE.Material, shader: THREE.WebGLProgramParametersWithUniforms) {
  shader.uniforms.lightMapBlend = { value: this.userData.lightMapBlend };
  shader.fragmentShader = `uniform float lightMapBlend;\n${shader.fragmentShader
    .replace("#include <lights_fragment_maps>", THREE.ShaderChunk.lights_fragment_maps)
    .replace(TEXEL, `${TEXEL} lightMapTexel.rgb = min( vec3( 1.0 ), lightMapTexel.rgb + ( 1.0 - lightMapBlend ) );`)}`;
}

interface LightmapExtras {
  index?: number;
  texCoord?: number;
  blend?: number;
  st?: [number, number, number, number];
}

/**
 * Each material as glb-loader.js makes it (`describe`, `material`): unlit (MeshBasicMaterial) where the file marks it so
 * or it's baked without an emissive colour, Lambert elsewhere; the lightmap on its own UV set with its tiling and
 * offset, at full strength (three.js divides lightmaps by π) or blended towards white; additive glows; the file's order
 * for see-through glass that carries a render queue.
 */
async function bakeMaterials(root: THREE.Object3D, parser: GLTFParser) {
  const made = new Map<string, Promise<THREE.Material>>();
  const sources = new Set<THREE.Material>();
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
  });
  let order = 0;
  for (const mesh of meshes) {
    order++;
    const from = mesh.material as THREE.MeshStandardMaterial | THREE.MeshBasicMaterial;
    // (one per material and the attributes it's made for: the lightmap's UV set, normals)
    const g = mesh.geometry;
    const key = [from.uuid, ...["uv", "uv1", "uv2", "normal"].map((a) => !!g.getAttribute(a))].join("|");
    if (!made.has(key)) made.set(key, remake(from, g, parser));
    sources.add(from);
    const mat = await made.get(key)!;
    mesh.material = mat;
    if (mat.transparent && from.userData.renderQueue !== undefined) mesh.renderOrder = order;
  }
  for (const m of sources) m.dispose();
}

async function remake(from: THREE.MeshStandardMaterial | THREE.MeshBasicMaterial, geometry: THREE.BufferGeometry, parser: GLTFParser): Promise<THREE.Material> {
  const extras = from.userData as { lightmap?: LightmapExtras; additive?: boolean };
  const lm = extras.lightmap;
  const set = lm?.texCoord ?? 1;
  const light = lm && lm.index != null && geometry.getAttribute(set ? `uv${set}` : "uv") ? lm : null;
  const standard = from as THREE.MeshStandardMaterial;
  const emissive = !!standard.isMeshStandardMaterial && standard.emissive.getHex() !== 0;
  const basic = !!(from as THREE.MeshBasicMaterial).isMeshBasicMaterial || (light && !emissive);
  const mat = basic ? new THREE.MeshBasicMaterial() : new THREE.MeshLambertMaterial({ flatShading: !geometry.getAttribute("normal") });
  mat.name = from.name;
  mat.color.copy(from.color);
  mat.map = from.map;
  mat.vertexColors = from.vertexColors;
  mat.side = from.side;
  mat.transparent = from.transparent;
  mat.opacity = from.opacity;
  mat.depthWrite = from.depthWrite;
  mat.alphaTest = from.alphaTest;
  mat.userData = { ...from.userData };
  if (extras.additive) {
    mat.transparent = true;
    mat.blending = THREE.AdditiveBlending;
    mat.depthWrite = false;
  }
  mat.forceSinglePass = true; // (else three.js looks the shader up again every frame for two-sided glass)
  // (a lightmap that doesn't load leaves the material unlit, as GLTFLoader leaves a missing texture out)
  const baked = light && ((await parser.getDependency("texture", light.index!)) as THREE.Texture | null);
  if (light && baked) {
    const tex = baked.clone();
    tex.channel = set;
    tex.colorSpace = THREE.SRGBColorSpace;
    if (light.st) {
      tex.repeat.set(light.st[0], light.st[1]);
      tex.offset.set(light.st[2], light.st[3]);
    }
    tex.needsUpdate = true;
    mat.lightMap = tex;
    mat.lightMapIntensity = Math.PI;
    const blend = typeof light.blend === "number" ? Math.min(1, Math.max(0, light.blend)) : 1;
    if (blend < 1) {
      mat.userData.lightMapBlend = blend;
      mat.onBeforeCompile = blendLightMap;
    }
  }
  if (!basic && emissive) {
    const lambert = mat as THREE.MeshLambertMaterial;
    lambert.emissive.copy(standard.emissive);
    lambert.emissiveIntensity = standard.emissiveIntensity;
    lambert.emissiveMap = standard.emissiveMap;
  }
  return mat;
}

/** Each texture source's full-size picture, kept while its room lives, to size it again (sizeRoomTextures). */
const originals = new WeakMap<object, TexImageSource & { width: number; height: number }>();

/** The width each texture source was last asked for (sizeRoomTextures): a picture made for an earlier ask is dropped. */
const asked = new WeakMap<object, number>();

/**
 * A room's textures at most `maxTex` pixels along their longer side (seamless doors, suiteStream.ts: the rooms next
 * door small, as the reference's glb-loader resizes them, the room she's in as large as the budget gives): each picture
 * drawn down from its full size, kept (as three.js keeps every texture's picture after it's uploaded), so a room grows
 * back without loading again. Its lightmaps share their pictures with their textures (clones), so they follow. The
 * pictures are made off the frame (createImageBitmap; a canvas where it can't resize) and swapped in when `done`
 * resolves. `texels`: what it has then (a texture's mipmaps on top: the reference's estimate counts 4/3).
 */
export function sizeRoomTextures(group: THREE.Object3D, maxTex: number): { texels: number; done: Promise<void> } {
  const sources = new Set<{ data: unknown; needsUpdate: boolean }>();
  group.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      const mat = m as THREE.MeshLambertMaterial;
      for (const t of [mat.map, mat.lightMap, mat.emissiveMap]) if (t?.source) sources.add(t.source as unknown as { data: unknown; needsUpdate: boolean });
    }
  });
  let texels = 0;
  const jobs: Promise<void>[] = [];
  for (const src of sources) {
    const full = originals.get(src) ?? (src.data as (TexImageSource & { width: number; height: number }) | null);
    if (!full?.width || !full.height) continue;
    originals.set(src, full);
    const k = Math.min(1, maxTex / Math.max(full.width, full.height));
    const w = Math.max(1, Math.round(full.width * k)), h = Math.max(1, Math.round(full.height * k));
    texels += w * h;
    asked.set(src, w);
    const now = src.data as { width?: number; height?: number };
    if (now?.width === w && now.height === h) continue;
    const swap = (data: TexImageSource & { width: number; height: number }) => {
      if (asked.get(src) !== w) {
        if (data !== full && data instanceof ImageBitmap) data.close();
        return;
      }
      const old = src.data;
      src.data = data;
      src.needsUpdate = true;
      if (old !== full && old instanceof ImageBitmap) old.close(); // (its own smaller picture, made here)
    };
    if (k === 1) { swap(full); continue; }
    const drawn = () => {
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      canvas.getContext("2d")!.drawImage(full as CanvasImageSource, 0, 0, w, h);
      return canvas;
    };
    jobs.push(createImageBitmap(full as ImageBitmapSource, { resizeWidth: w, resizeHeight: h, resizeQuality: "high", premultiplyAlpha: "none", colorSpaceConversion: "none" })
      .then((b) => {
        if (b.width === w && b.height === h) return b;
        b.close(); // (a browser that doesn't resize)
        return drawn();
      }, drawn)
      .then(swap));
  }
  return { texels, done: Promise.all(jobs).then(() => undefined) };
}

/** Free a room's GPU memory: its geometries, materials and every texture on them (its lightmaps too). */
export function disposeReferenceRoom(group: THREE.Object3D) {
  group.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      const mat = m as THREE.MeshLambertMaterial;
      for (const t of [mat.map, mat.lightMap, mat.emissiveMap]) t?.dispose();
      m.dispose();
    }
  });
}
