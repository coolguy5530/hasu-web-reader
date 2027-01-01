import * as THREE from "three";
import { unityCullSide } from "./gameToonMaterial";

/**
 * Each prop shader's culling, as its passes store it (m_State.culling in the shaders the game ships with the props:
 * scripts/shader_cull.py, 5.1.0 iOS bundles, 2026-12-15): the material property it reads, or a constant (0 off,
 * 1 front, 2 back). A material keeps properties of shaders it no longer uses, so `_Cull` counts only where the
 * shader reads it: RS_LightBake_Add_Both is Cull Off with `_Cull` 2 stored. Drawn from both sides, the lesson room's
 * back-culled walls (`_Cull` 2) hid the cast from 105-ep4-part3 line 1's camera outside them. Shaders not listed stay
 * double-sided.
 */
const PROP_SHADER_CULL: Record<string, string | number> = {
  "Universal Render Pipeline/Lit": "_Cull",
  "Universal Render Pipeline/Unlit": "_Cull",
  "Universal Render Pipeline/Particles/Unlit": "_Cull",
  "Shader Graphs/RS_Ocean": "_Cull",
  "MELPOT/Toon/UberToonShader": "_CullMode",
  "ADV/SimpleHorizontalLiquid": 0,
  "Legacy Shaders/Particles/Alpha Blended": 0,
  "Legacy Shaders/Particles/Alpha Blended Premultiply": 0,
  "Mobile/Particles/Additive": 0,
  "Mobile/Particles/Alpha Blended": 0,
  "Mobile/Particles/Multiply": 0,
  RS_LightBake_Add_Both: 0,
  "Shader Graphs/RS_LightBake_Add_Both.Alpha": 0,
  "Shader Graphs/RS_LightBake_Add_BothCutout": 0,
  "Character/Highlight_Distortion": 2,
  "Effect/RS_Glow": 2,
  RS_LightBake_Add: 2,
  "Shader Graphs/RS_LightBake_Add": 2,
  "Shader Graphs/RS_LightBake_Add_Movie": 2,
  "Shader Graphs/RS_LightBake_Ref": 2,
  "Shader Graphs/RS_LightBake_Ref_NmlUV1": 2,
  "Shader Graphs/RS_Shadow_Alpha": 2,
  "Shader Graphs/RS_SkyDomeRepeat_MultiTex": 2,
  "Universal Render Pipeline/Autodesk Interactive/AutodeskInteractive": 2,
  "Unlit/Color": 2,
  "Unlit/Transparent": 2,
  "Unlit/Transparent Cutout": 2,
};

/**
 * Unity's built-in Unlit/Texture, which the exports reference by id (unity_builtin_extra, fileID 10752; confirmed in
 * Unity 2022.3.62f2's editor, 2026-12-16): its texture alone, opaque, back faces culled like the built-in Unlit copies
 * above, whatever colour, surface or cull values its materials kept from other shaders. 530 materials in 199 story
 * props: drawn double-sided until 2026-12-16, Ginko's and Hime's room walls hid the cast; a stale black _Color left
 * ppadv767_noise black and a stale _Surface made the drinks transparent.
 */
/**
 * The venues' lightbake shaders: the RS_LightBake_* family, RS_LightMap_Unlit(CutOut) and RS_FlowerSeal
 * (src/live/stageLighting.ts; 4 story sets use them, which StageCanvas draws with that port).
 */
export const LIGHTBAKE_SHADER = /(^|\/)(RS_LightBake_|RS_LightMap_Unlit|RS_FlowerSeal)/;

export const BUILTIN_UNLIT_TEXTURE = /^unity_builtin_extra:10752$/;

export function propSide(shader: string, floats: Record<string, number>): THREE.Side {
  const cull = BUILTIN_UNLIT_TEXTURE.test(shader) ? 2 : PROP_SHADER_CULL[shader];
  return unityCullSide(typeof cull === "string" ? floats[cull] : cull, THREE.DoubleSide);
}

/** An unlit material for a prop exported from the raw data (`material.extras.unity`): its main
 * texture (with the slot's tiling/offset) times its colour, transparent or alpha-clipped like the
 * material, as Universal Render Pipeline/Unlit draws it (most hand props). unityRows: the texture keeps Unity's
 * bottom-up rows (an ASTC export, export_astc.py). */
export async function gamePropMaterial(mat: THREE.Material, parser: any, unityRows = false): Promise<THREE.Material> {
  const unity = mat.userData?.unity;
  let map = (mat as THREE.MeshBasicMaterial).map ?? null;
  const base = unity?.textures?._BaseMap ?? unity?.textures?._MainTex;
  if (!map && base) {
    map = await parser.getDependency("texture", base.index).catch(() => null);
    if (map) map.colorSpace = THREE.SRGBColorSpace;
  }
  const [sx, sy] = base?.scale ?? [1, 1];
  const [ox, oy] = base?.offset ?? [0, 0];
  if (map && (sx !== 1 || sy !== 1 || ox !== 0 || oy !== 0)) {
    // Unity samples uv * scale + offset with v up; the export flips v (v' = 1 - v), so in three's
    // terms that is repeat (sx, sy) and offset (ox, 1 - sy - oy)
    map = map.clone();
    map.repeat.set(sx, sy);
    map.offset.set(ox, 1 - sy - oy);
    map.needsUpdate = true;
  }
  const floats = unity?.floats ?? {};
  const shader: string = unity?.shader ?? "";
  const color = unity?.colors?._BaseColor ?? unity?.colors?._Color;
  // (its name kept, as the lightbake and room ports keep it: the campus walk tells a story set's trunks from its leaves by
  // it, storyGroundLook.ts unwalked; #1038)
  const out = new THREE.MeshBasicMaterial({ name: mat.name, map, side: propSide(shader, floats) });
  if (unityRows && map) {
    // the map's transform above is for a top-down image; bottom-up rows are fetched at v flipped after it
    out.onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader.replace("#include <uv_vertex>", "#include <uv_vertex>\n#ifdef USE_MAP\n  vMapUv.y = 1.0 - vMapUv.y;\n#endif");
    };
    out.customProgramCacheKey = () => "unityRows";
  }
  if (BUILTIN_UNLIT_TEXTURE.test(shader)) return out; // tex2D(_MainTex) alone, opaque
  if (color) out.color.setRGB(color[0], color[1], color[2], THREE.SRGBColorSpace);
  if (floats._Surface === 1 || /Transparent(?! Cutout)|Particles/.test(shader)) {
    out.transparent = true;
    out.depthWrite = false;
    out.opacity = color?.[3] ?? 1;
    // SrcAlpha, One, the alpha too (three's AdditiveBlending until r178; since then it adds the source alpha whole)
    if (shader.includes("Additive")) Object.assign(out, { blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneFactor });
  }
  if (floats._AlphaClip === 1 || shader.includes("Cutout")) out.alphaTest = floats._Cutoff ?? 0.5;
  return out;
}
