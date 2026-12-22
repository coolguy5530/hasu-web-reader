import * as THREE from "three";
import { unityCullSide } from "./gameToonMaterial";

/**
 * The game's background shader for 3D sets: the With×MEETS rooms and 101 story props (2,441 renderers, 5.1.0 iOS
 * bundles, 2026-12-16), among them the beach, the park and the rooms the story stages its scenes in.
 */
export const ROOM_BG_SHADER = "Ip0013/BG/unlit_lightmap_uv2_cull";

/** Is this exported venue material the room background shader (export_live_stage.py keeps it in userData.unityShader)? */
export function isRoomBg(src: THREE.Material): boolean {
  return (src.userData.unityShader ?? "") === ROOM_BG_SHADER;
}

/** A Unity material as the exports keep it: texture slots as glTF texture indices. */
export interface RoomBgUnityMaterial {
  floats: Record<string, number>;
  colors: Record<string, number[]>;
  textures: Record<string, number>;
}

const white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
white.needsUpdate = true;

const VERT = /* glsl */ `
attribute vec2 uv1;
varying vec2 vUv0;
varying vec2 vUv1;
#include <batching_pars_vertex>
void main() {
  vUv0 = uv;
  vUv1 = uv1;
  mat4 model = modelMatrix;
#ifdef USE_BATCHING
  #include <batching_vertex>
  model = modelMatrix * batchingMatrix; // a venue batch (venueBatch.ts): the renderer's own matrix
#endif
  gl_Position = projectionMatrix * viewMatrix * model * vec4(position, 1.0);
}`;

/**
 * The shader's forward fragment, from its Metal program. Every material enables _IGNOREDIRECTIONALLIGHT_ON, whose
 * program is
 *   c = base(uv0 × _BaseMap_ST) × _TintBaseColor × clamp(_LightMap(uv1) × _TintLightMapColor + 1 - _LightMapBlend)
 * then an RGB → HSV → RGB round trip that only multiplies V by _EmissiveIntensity (= c × it),
 * discarding where base.a < _AlphaClipThreshold. The lightmap is the material's own texture on the
 * mesh's second UV set, not Unity's baked lightmaps (the room scenes have none). Gamma space, like
 * the lightbake material and the story's toon materials.
 */
const FRAG = /* glsl */ `
uniform sampler2D uBase;
uniform sampler2D uLightMap;
uniform vec4 uBaseST;
uniform vec3 uTintBase;
uniform vec3 uTintLightMap;
uniform float uLightMapBlend;
uniform float uEmissive;
uniform float uAlphaClip;
varying vec2 vUv0;
varying vec2 vUv1;
void main() {
  // _BaseMap_ST applies in Unity's v-up UVs; the export flips v (v' = 1 - v)
  vec2 uv = vec2(vUv0.x, 1.0 - vUv0.y) * uBaseST.xy + uBaseST.zw;
#ifdef UNITY_TEXTURE_ROWS
  // the textures keep Unity's bottom-up rows (an ASTC export): fetched at the Unity UV
  vec4 base = texture2D(uBase, uv);
  vec3 lmTex = texture2D(uLightMap, vec2(vUv1.x, 1.0 - vUv1.y)).rgb;
#else
  vec4 base = texture2D(uBase, vec2(uv.x, 1.0 - uv.y));
  vec3 lmTex = texture2D(uLightMap, vUv1).rgb;
#endif
  if (base.a - uAlphaClip < 0.0) discard;
  vec3 lm = clamp(lmTex * uTintLightMap + (1.0 - uLightMapBlend), 0.0, 1.0);
  gl_FragColor = vec4(base.rgb * uTintBase * lm * uEmissive, base.a);
}`;

const vec3Of = (c: number[] | undefined, d: number): THREE.Vector3 =>
  c ? new THREE.Vector3(c[0], c[1], c[2]) : new THREE.Vector3(d, d, d);

/**
 * A room background material. u: the Unity material (texture slots as glTF texture indices); st:
 * _BaseMap's scale and offset (export_costume.py keeps them per slot, export_live_stage.py doesn't:
 * every room scene material has (1, 1, 0, 0)). Unity's _Cull (default 0 = Off) picks the side. unityRows: the textures
 * keep Unity's bottom-up rows (an ASTC export, export_astc.py).
 */
export async function createRoomBgMaterial(
  name: string,
  u: RoomBgUnityMaterial,
  texture: (index: number) => Promise<THREE.Texture>,
  st: [number, number, number, number] = [1, 1, 0, 0],
  unityRows = false,
): Promise<THREE.ShaderMaterial> {
  const raw = async (slot: string) => {
    const i = u.textures[slot];
    if (i === undefined) return white; // the shader's default for both maps
    const loaded = await texture(i).catch(() => null);
    if (!loaded) return white; // drawn untextured rather than losing the whole set (gamePropMaterial does the same)
    const t = loaded.clone(); // the loader caches textures; another material may use it differently
    t.colorSpace = THREE.NoColorSpace; // gamma-space project: sample as stored
    t.needsUpdate = true;
    return t;
  };
  const f = u.floats, c = u.colors;
  const m = new THREE.ShaderMaterial({
    name,
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {
      uBase: { value: await raw("_BaseMap") },
      uLightMap: { value: await raw("_LightMap") },
      uBaseST: { value: new THREE.Vector4(...st) },
      uTintBase: { value: vec3Of(c._TintBaseColor, 1) },
      uTintLightMap: { value: vec3Of(c._TintLightMapColor, 1) },
      uLightMapBlend: { value: f._LightMapBlend ?? 0 },
      uEmissive: { value: f._EmissiveIntensity ?? 1 },
      uAlphaClip: { value: f._AlphaClipThreshold ?? 0 },
    },
    // Cull Off / Front / Back (default Off); the exports keep Unity's winding facing front
    side: unityCullSide(f._Cull ?? 0, THREE.DoubleSide),
    defines: unityRows ? { UNITY_TEXTURE_ROWS: "" } : {},
  });
  // not `lightbake`: the timeline tracks and DMX decals bind lightbake uniforms (rooms have neither)
  m.userData = { roomBg: true };
  return m;
}

/**
 * The room background material for a prop exported by export_costume.py (`material.extras.unity`, each texture slot
 * {index, scale, offset}), or null when the material uses another shader. unityRows: as createRoomBgMaterial.
 */
export async function propRoomBgMaterial(
  src: THREE.Material,
  parser: { getDependency: (type: string, index: number) => Promise<unknown> },
  unityRows = false,
): Promise<THREE.ShaderMaterial | null> {
  const unity = src.userData?.unity;
  if (unity?.shader !== ROOM_BG_SHADER) return null;
  const tex: Record<string, { index: number; scale: [number, number]; offset: [number, number] }> = unity.textures ?? {};
  const base = tex._BaseMap;
  return createRoomBgMaterial(
    src.name,
    { floats: unity.floats ?? {}, colors: unity.colors ?? {}, textures: Object.fromEntries(Object.entries(tex).map(([k, v]) => [k, v.index])) },
    (i) => parser.getDependency("texture", i) as Promise<THREE.Texture>,
    base ? [base.scale[0], base.scale[1], base.offset[0], base.offset[1]] : [1, 1, 0, 0],
    unityRows,
  );
}
