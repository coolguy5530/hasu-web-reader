/**
 * The venue's baked lighting and the per-segment material changes the live's timelines make
 * (renderers.json, scripts/export_live_lighting.py).
 *
 * Lightbake shading, from the game's RS_LightBake_* programs (all variants share it):
 *   layers = Σ_c A_Lightmap(uv2).c × _A_Lightmap_c_Intensity × _A_Lightmap_c     (c = R, G, B, A)
 *   colour = base(uv0) × _BaseColor × _BaseColor_intensity [× _BaseColorSuppress]
 *            × clamp(vertexColour + _VertexColor) [× _DefaultLightMap_Color] × _Default_LightMap(uv1)
 *            + layers
 * RS_LightMap_Unlit / _UnlitCutOut (3d_stage_02's plaza floor, props, fountain and roof lattice) take the
 * same material and differ only in the middle factor: vertex colour (Unlit) or Overlay(_VertexColor,
 * vertex colour) (CutOut), and sRGB(_DefaultLightMap_Color), with no layers or intensity.
 * In RS_LightBake_Add* that is the output. RS_LightBake_Ref (stage floor) and RS_FlowerSeal (the
 * flower seal) feed it to URP's Lit lighting as the albedo instead: diffuse = albedo × 0.96(1 - m)
 * × (ambient + main light + additional lights) + the reflection probe × specular. The scene's only
 * light is ChLight (the floor's light pools are the DMX fixtures' BeamDecal meshes drawn over it,
 * dmxRender.ts), and URP lights a renderer with it only where its culling mask has the renderer's
 * layer (unity_LightData.z): the concert halls' mask is layer 21 (the members), so there these
 * surfaces show only their probe reflection, while most outdoor stages' (36, the beach) light every
 * layer. From the Metal program (RS_LightBake_Ref forward pass, variant _MAIN_LIGHT_SHADOWS; ChLight
 * casts no shadows): env(reflect, mip = pr(1.7 - 0.7pr)·6) × intensity × 1/(r² + 1) ×
 * lerp(F0, grazing, (1 - N·V)⁴) + (albedo × 0.96(1 - m) + F0 × spec) × N·L × light, F0 = lerp(0.04,
 * albedo, m), grazing = saturate(smoothness + 1 - 0.96(1 - m)), pr = 1 - smoothness, r = max(pr²,
 * 1/128), spec = clamp(r² / (d² × max(L·H², 0.1) × (4r + 2)) - 6.1e-5, 0, 1000), d = N·H²(r² - 1) +
 * 1.00001. Left out in the venues: the ambient term (vertex SH × diffuse: zero, as the scenes save Skybox
 * ambient at intensity 0, which Unity applies at run time; memberToon.ts LIVE_LIGHTING); the story's sets
 * have it (AMBIENT_SH, propLightbakeMaterial). Left out everywhere but 竜胆祭's folding screens (BYOUBU_SHADER): _NormalMap.
 * The project renders in gamma space, so textures are sampled raw and the result is written as is.
 *
 * Timeline mixing, as RendererMixerBehaviour / IntegratedRendererClip.FindActiveClips: one clip
 * covering t -> its values; two (a, then b) -> w = mixOut((t - b.start) / (a.end - b.start)),
 * mixOut = EaseInOut(0, 1, 1, 0), value = a·w + b·(1 - w) (w > 0.99 -> a, w < 0.01 -> b; textures
 * aren't blended); none -> the track is blank and the material keeps its own value. Avatar tracks
 * (CharacterLighting) mix the same way, and their values go to the members' toon materials
 * (memberToon.ts), vectors included (_MainLightOffset, set with Material.SetVector).
 */
import type { ActivationJson } from "./venueActivations";
import * as THREE from "three";
import { LIGHTBAKE_SHADER, propSide } from "../engine/gamePropMaterial";
import { resolveSegments, type Segment } from "./segments";

export interface RendererTrack {
  name: string;
  kind: "renderer" | "avatar";
  targets?: string[];
  /** RendererTrack.useOriginalMaterial: the track writes to the renderers' shared material itself, so every renderer
   *  using that material follows (RendererTrackCore.RegisterBoundMaterialIndex, 5.1.0 0x4FF636C); otherwise each target
   *  gets its own copy. BGP's Flower track names one of the 29 flowerbed renderers and lights them all. */
  shared?: boolean;
  characters?: number[];
  /** Avatar tracks: CharacterMeshCategory indexes (every slot of those renderers)... */
  parts?: number[];
  /** ...or named renderers and their slots (AvatarRendererTrack.materialRefDataArray). */
  meshes?: { name: string; materialIndexes: number[] }[];
  materialIndex: number;
  colors: string[];
  floats: string[];
  textures: string[];
  /** Vector properties (the track's textureStPropertyNames, set with Material.SetVector). */
  vectors?: string[];
  /** [start, end, colours rgba[], floats[], texture names (or null)[], vectors xyzw[] (with vectors)], sorted by start. */
  clips: [number, number, number[][], number[], (string | null)[], number[][]?][];
}

/**
 * A timeline AnimationTrack on a reflection probe's m_IntensityMultiplier (export_live_lighting.py "probes").
 * Clips: [start, end, value (or samples every 1/30 s from start), mixIn, mixOut, holdFrom, holdTo], seconds.
 */
export interface ProbeTrack {
  path: string;
  clips: [number, number, number | number[], number, number, number, number][];
}

/**
 * A timeline AnimationTrack on a venue ParticleSystem's module values (export_live_lighting.py "particles"; The Buds'
 * `pt_Snow/Particle Snow`). Clips: [start, end, mixIn, mixOut, holdFrom, holdTo, {property path: value or samples
 * every 1/30 s from start}], seconds.
 */
export interface ParticleTrack {
  path: string;
  clips: [number, number, number, number, number, number, Record<string, number | number[]>][];
}

export interface RenderersJson {
  format: string;
  textures: Record<string, string>;
  timelines: Record<string, {
    tracks: RendererTrack[]; probes?: ProbeTrack[]; activations?: ActivationJson[]; particles?: ParticleTrack[]; standIn?: string;
  }>;
  /** The timeline whose venue lighting segments without their own use (export_live_lighting.py --fallback). */
  fallback?: string;
}

const VERT = /* glsl */ `
attribute vec2 uv1;
attribute vec2 uv2;
attribute vec4 color;
varying vec2 vUv0;
varying vec2 vUv1;
varying vec2 vUv2;
varying vec3 vColor;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
#ifdef BYOUBU
varying vec4 vWorldTangent;
#endif
#ifdef AMBIENT_SH
uniform vec4 uSH[7]; // unity_SHAr, SHAg, SHAb, SHBr, SHBg, SHBb, SHC
varying vec3 vAmbient;
#endif
#include <batching_pars_vertex>
void main() {
  vUv0 = uv;
  vUv1 = uv1;
  vUv2 = uv2;
  vColor = color.rgb;
  mat4 model = modelMatrix;
#ifdef USE_BATCHING
  #include <batching_vertex>
  model = modelMatrix * batchingMatrix; // a venue batch (venueBatch.ts): the renderer's own matrix
#endif
  vec4 wp = model * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(model) * normal);
#ifdef BYOUBU
  // the folding screens' meshes have no TANGENT: Unity's default, (1, 0, 0, 1) in object space, x and w flipped in the
  // export's axes (as OCEAN_VERT's); w × unity_WorldTransformParams.w (-1 under an odd negative scale)
  vWorldTangent = vec4(normalize(mat3(model) * vec3(-1.0, 0.0, 0.0)), determinant(mat3(model)) < 0.0 ? 1.0 : -1.0);
#endif
#ifdef AMBIENT_SH
  // URP's vertex SH (L0L1 + L2, then LinearToSRGB: a gamma-space project), on the normal in Unity's axes
  vec4 n = vec4(vWorldNormal.x, vWorldNormal.y, -vWorldNormal.z, 1.0); // the story's world mirrors z
  vec4 q = n.xyzz * n.yzzx;
  vec3 sh = vec3(dot(uSH[0], n), dot(uSH[1], n), dot(uSH[2], n))
    + vec3(dot(uSH[3], q), dot(uSH[4], q), dot(uSH[5], q)) + uSH[6].xyz * (n.x * n.x - n.y * n.y);
  vAmbient = max(mix(1.055 * pow(abs(sh), vec3(0.4166667)) - 0.055, sh * 12.92321, step(sh, vec3(0.0031308))), 0.0);
#endif
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

/**
 * A reflection probe's cube along a world-space direction. uEnvFlip: -1 for the export's faces (Unity's
 * axes: x flips), 1 for a cube the viewer renders itself (a realtime probe, three's axes). MIRROR_Z: the
 * story's world, which mirrors Unity's z instead (gameToonMaterial.setUnityWorldMirror), with an exported cube
 * (uEnvFlip unused).
 */
const PROBE_GLSL = /* glsl */ `
uniform float uEnvFlip;
vec3 sampleProbe(samplerCube env, vec3 dir, float lod) {
#ifdef MIRROR_Z
  return textureLod(env, vec3(dir.x, dir.y, -dir.z), lod).rgb;
#else
  return textureLod(env, vec3(uEnvFlip * dir.x, dir.y, dir.z), lod).rgb;
#endif
}`;

const FRAG = /* glsl */ `
uniform sampler2D uBase;
uniform sampler2D uDlm;
uniform sampler2D uALm;
uniform vec4 uBaseColor;
uniform float uBaseIntensity;
uniform float uSuppress;
uniform vec3 uVertexColor;
uniform int uVcMode;
uniform vec3 uDlmColor;
uniform vec4 uRepeat;
uniform vec3 uAColor[4];
uniform float uAIntensity[4];
uniform float uAlphaTest;
uniform float uBlend;
uniform samplerCube uEnv;
uniform float uEnvIntensity;
uniform sampler2D uMetalMap;
uniform float uMetalUv2;
uniform float uMetallic;
uniform float uSmoothness;
uniform vec3 uLightDir;
uniform vec3 uLightColor;
varying vec2 vUv0;
varying vec2 vUv1;
varying vec2 vUv2;
varying vec3 vColor;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
#ifdef BYOUBU
uniform sampler2D uNormalMap;
uniform float uNormalScale;
varying vec4 vWorldTangent;
#endif
#ifdef AMBIENT_SH
varying vec3 vAmbient;
#endif
${PROBE_GLSL}
void main() {
  vec4 base = texture2D(uBase, vUv0 * uRepeat.xy + uRepeat.zw);
  if (uAlphaTest > 0.0 && base.a < uAlphaTest) discard;
  vec3 c = base.rgb * uBaseColor.rgb * uBaseIntensity * uSuppress;
  vec3 vc;
  if (uVcMode == 1) vc = vColor; // RS_LightMap_Unlit
  else if (uVcMode == 2) // RS_LightMap_UnlitCutOut: Shader Graph Overlay(base = _VertexColor, blend = vertex colour)
    vc = mix(1.0 - 2.0 * (1.0 - uVertexColor) * (1.0 - vColor), 2.0 * uVertexColor * vColor, step(uVertexColor, vec3(0.5)));
  else vc = clamp(vColor + uVertexColor, 0.0, 1.0);
  vc *= uDlmColor;
  vec3 dlm = texture2D(uDlm, vUv1).rgb;
  vec4 a = texture2D(uALm, vUv2) * vec4(uAIntensity[0], uAIntensity[1], uAIntensity[2], uAIntensity[3]);
  vec3 layers = a.r * uAColor[0] + a.g * uAColor[1] + a.b * uAColor[2] + a.a * uAColor[3];
#ifdef BYOUBU
  // RS_Kirakira_Byoubu_2510: Shader Graph Overlay(base = the layers, blend = base × colour × intensity × DLM), no
  // vertex colour
  vec3 bl = base.rgb * uBaseColor.rgb * uBaseIntensity * dlm;
  vec3 core = mix(1.0 - 2.0 * (1.0 - layers) * (1.0 - bl), 2.0 * layers * bl, step(layers, vec3(0.5)));
#else
  vec3 core = c * vc * dlm + layers;
#endif
#ifdef PBR
  // URP Lit with core as the albedo: the main light where it reaches, the ambient probe in the story (see the
  // header), the probe's reflection
#ifdef BYOUBU
  // metallic and smoothness: _Mask(uv0) + 0.8 / + 0.6, × sRGB(saturate((v - 0.245) × 992.955)) (0 below the screens'
  // gold leaf, v in Unity's up), × _Metallic / _Smoothness
  float k = texture2D(uMetalMap, vUv0).r;
  float band = clamp((1.0 - vUv0.y - 0.244998902) * 992.955017, 0.0, 1.0);
  band = band <= 0.0031308 ? band * 12.92321 : 1.055 * pow(band, 0.4166667) - 0.055;
  float metallic = clamp(band * (k + 0.8) * uMetallic, 0.0, 1.0);
  float smoothness = clamp(band * (k + 0.6) * uSmoothness, 0.0, 1.0);
  // the normal map sampled as stored (the graph doesn't unpack it): (xy × _NormalScale, 1 + saturate(_NormalScale)(z - 1))
  vec3 nt = texture2D(uNormalMap, vUv0).xyz;
  vec3 ts = vec3(nt.xy * uNormalScale, 1.0 + clamp(uNormalScale, 0.0, 1.0) * (nt.z - 1.0));
  vec3 bt = cross(vWorldNormal, vWorldTangent.xyz) * (vWorldTangent.w > 0.0 ? 1.0 : -1.0);
  vec3 n = ts.x * vWorldTangent.xyz + ts.y * bt + ts.z * vWorldNormal;
  n = n * inversesqrt(max(dot(n, n), 1.17549435e-38));
#else
  float k = texture2D(uMetalMap, uMetalUv2 > 0.5 ? vUv2 : vUv1).r;
  float metallic = clamp(k * uMetallic, 0.0, 1.0);
  float smoothness = clamp(k * uSmoothness, 0.0, 1.0);
  vec3 n = normalize(vWorldNormal);
  if (!gl_FrontFacing) n = -n;
#endif
  float oneMinusReflectivity = 0.96 - 0.96 * metallic;
  vec3 f0 = mix(vec3(0.04), core, metallic);
  float pr = 1.0 - smoothness;
  float r = max(pr * pr, 0.0078125);
  vec3 v = normalize(cameraPosition - vWorldPos);
  vec3 refl = reflect(-v, n);
  vec3 env = sampleProbe(uEnv, refl, pr * (1.7 - 0.7 * pr) * 6.0) * uEnvIntensity;
  float fresnel = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 4.0);
  float grazing = clamp(smoothness + 1.0 - oneMinusReflectivity, 0.0, 1.0);
  vec3 lit = vec3(0.0);
  if (dot(uLightColor, uLightColor) > 0.0) { // the main light, where its culling mask has this renderer
    vec3 h = normalize(uLightDir + v);
    float nh = clamp(dot(n, h), 0.0, 1.0);
    float lh = clamp(dot(uLightDir, h), 0.0, 1.0);
    float d = nh * nh * (r * r - 1.0) + 1.00001;
    float spec = clamp(r * r / (d * d * max(lh * lh, 0.1) * (4.0 * r + 2.0)) - 6.103515625e-5, 0.0, 1000.0);
    lit = (core * oneMinusReflectivity + f0 * spec) * clamp(dot(n, uLightDir), 0.0, 1.0) * uLightColor;
  }
#ifdef AMBIENT_SH
  lit += vAmbient * core * oneMinusReflectivity; // the ambient probe × the diffuse (zero in the venues)
#endif
  core = env * (1.0 / (r * r + 1.0)) * mix(f0, vec3(grazing), fresnel) + lit;
#endif
#ifdef ALPHA_BASE_ONLY
  gl_FragColor = vec4(core, base.a);
#else
  gl_FragColor = vec4(core, uBlend > 0.5 ? base.a * uBaseColor.a : 1.0);
#endif
}`;

const CHANNELS = ["R", "G", "B", "A"] as const;

function solid(r: number, g: number, b: number, a: number): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array([r, g, b, a]), 1, 1, THREE.RGBAFormat);
  t.needsUpdate = true;
  return t;
}
const WHITE = solid(255, 255, 255, 255);
const BLACK = solid(0, 0, 0, 0);

export interface UnityMaterial {
  floats: Record<string, number>;
  colors: Record<string, number[]>;
  textures: Record<string, number>;
  /** a texture slot's tiling and offset (m_Scale, m_Offset), where the export carries it */
  textureST?: Record<string, number[]>;
}

/** Unity's LinearToSRGB (Shader Graph's Colorspace Conversion), as the programs inline it: pow(c, 1/2.4) form, unclamped above 1. */
const linearToSrgb = (v: number): number => (v <= 0.0031308 ? v * 12.92321 : 1.055 * Math.pow(Math.abs(v), 1 / 2.4) - 0.055);

const vec3Of = (c: number[] | undefined, d: number): THREE.Vector3 =>
  c ? new THREE.Vector3(c[0], c[1], c[2]) : new THREE.Vector3(d, d, d);

/**
 * Is this exported venue material one of the lightbake shaders? By name: a few leave _Default_LightMap
 * (or _A_Lightmap) unassigned, and every one of these shaders defaults both to white.
 */
export function isLightbake(src: THREE.Material): boolean {
  const u = src.userData.unity as UnityMaterial | undefined;
  const shader: string = src.userData.unityShader ?? "";
  return !!u?.floats && (LIGHTBAKE_SHADER.test(shader) || shader === BYOUBU_SHADER || (shader === URP_LIT_SHADER && urpLitPorted(u)));
}

/**
 * The URP Lit materials the port covers: the metallic workflow (_WorkflowMode 1), no emission colour, and _BaseMap's
 * tiling untouched. Izumi's floor is specular (0) and has an emission colour, whose _EMISSION keyword the export
 * doesn't carry; it never shows in a broadcast to check a guess against, so it stays out.
 */
function urpLitPorted(u: UnityMaterial): boolean {
  const st = u.textureST?._BaseMap;
  return (u.floats._WorkflowMode ?? 1) === 1 && !(u.colors?._EmissionColor ?? [0, 0, 0]).slice(0, 3).some((x) => x > 0)
    && (!st || (st[0] === 1 && st[1] === 1 && st[2] === 0 && st[3] === 0));
}

/**
 * URP's own Lit shader, on a few small venue objects (2026-12-24): Izumi's clothes-rack cords (`net`, cloth_line3,
 * 3d_stage_32), a shadow in the lesson room (07), 01/18's front tables, 23's mirror-ball wire and 31's fire stand.
 * (The halls' `powa_Floor` / `*_PowaFloor` use it too, but start with their renderers disabled; 金沢's background
 * people's hair and the halls' penlight holders hang off characters the export leaves out, LiveVenue's onRig; Izumi's
 * floor is a variant the port doesn't cover, urpLitPorted.) It is the lighting the URP Lit variants above feed their
 * albedo to (FRAG's PBR), here with _BaseMap × _BaseColor as the albedo and _Metallic / _Smoothness as they are, and
 * none of the lightbake inputs (layers, _Default_LightMap, _MetallicMap, vertex colour), which a material can keep
 * from an earlier shader. None of these has a _MetallicGlossMap, _BumpMap, _OcclusionMap, _Blend other than alpha or
 * _AlphaClip (2026-12-25); _Surface 1 is alpha-blended without depth writes (_ZWrite), whatever alpha mode the export
 * gave it. Until then the viewer left them out (the cords missing in wm-20250417 and -0519, #444; #354).
 */
export const URP_LIT_SHADER = "Universal Render Pipeline/Lit";

/**
 * 竜胆祭's gold folding screens (3d_stage_37 `Byoubu_L1/L2/R1/R2`), from the forward program (5.1.0 iOS bundle, variant
 * _MAIN_LIGHT_SHADOWS with additional lights; 2026-12-20): the lightbake layers and colour combined by Overlay instead
 * of added, fed to URP Lit (metallic setup) with a normal map and a metallic/smoothness mask (FRAG's BYOUBU). Despite
 * the name nothing sparkles: the material's _CellDensity / _AngleOffset aren't in the program.
 */
export const BYOUBU_SHADER = "Shader Graphs/RS_Kirakira_Byoubu_2510";

/** The scene's main light (export_live_stage.py scenes[0].extras.mainLight): ChLight. */
export interface MainLight {
  color: number[];
  intensity: number;
  /** Towards the light, glTF space (the page's world). */
  direction: number[];
  cullingMask: number;
}

/** Does the main light reach a renderer on this layer (URP's unity_LightData.z)? */
export const lightReaches = (light: MainLight | undefined, layer: number): boolean =>
  !!light && ((light.cullingMask >>> layer) & 1) === 1;

/** A reflection probe (export_live_stage.py scenes[0].extras.reflectionProbes), or the skybox reflection. */
export interface ReflectionProbe {
  name: string;
  intensity: number;
  /** The exported cubemap, or a realtime probe's current render (RealtimeProbe swaps it); null: black. */
  cube: THREE.Texture | null;
  /** -1: the export's faces (Unity's axes); 1: rendered by the viewer (three's axes). */
  flip: number;
  /** The probe's box (glTF space): centre and size. None for the skybox reflection. */
  position?: number[];
  boxSize?: number[];
  importance?: number;
  /** The materials sampling it, so a realtime probe can hand them each new render. */
  users: Set<THREE.ShaderMaterial>;
}

/**
 * The probe Unity gives a renderer with these world bounds: of the probes whose boxes its bounds touch,
 * the most important, then the one with the most overlap (ties by order). URP's forward programs
 * sample one cube (unity_SpecCube0, the first of GetClosestReflectionProbes; no
 * _REFLECTION_PROBE_BLENDING variant). Right for every renderer in one probe; UNITY_PROBES has the
 * 5 that sit in two. Where no probe touches, the scene's skybox reflection (skyboxReflection);
 * exports from before it (2026-12-10) have none, and there the nearest probe stands in.
 */
export function probeFor(probes: ReflectionProbe[], bounds: THREE.Box3, sky?: ReflectionProbe): ReflectionProbe | undefined {
  const box = (r: ReflectionProbe) =>
    new THREE.Box3().setFromCenterAndSize(new THREE.Vector3().fromArray(r.position ?? [0, 0, 0]), new THREE.Vector3().fromArray(r.boxSize ?? [0, 0, 0]));
  let best: ReflectionProbe | undefined, bestVolume = 0;
  for (const r of probes) {
    const overlap = box(r).intersect(bounds);
    if (overlap.isEmpty()) continue;
    const s = overlap.getSize(new THREE.Vector3());
    const volume = s.x * s.y * s.z;
    const imp = r.importance ?? 1, bestImp = best?.importance ?? 1;
    if (!best || imp > bestImp || (imp === bestImp && volume > bestVolume)) [best, bestVolume] = [r, volume];
  }
  if (best) return best;
  if (sky) return sky;
  const centre = bounds.getCenter(new THREE.Vector3());
  return probes.reduce<ReflectionProbe | undefined>((a, r) =>
    !a || box(r).distanceToPoint(centre) < box(a).distanceToPoint(centre) ? r : a, undefined);
}

/**
 * The probe Unity gives the venue renderers that sit in more than one probe's box, by stage and scene
 * path: the first of Renderer.GetClosestReflectionProbes (Unity 2022.3.62f2, every 3d_stage scene as the
 * game opens it, 2026-12-15), which is the one a renderer reflects without blending (rendered: the
 * seal, its probes made white or black in turn, shows _Seal alone). Only these 5 renderers in the 37
 * stages sit in two probes, and no rule fits Unity's order for all of them: the most overlap
 * (probeFor) for 38's three and 18's floor, but 39's flower seal gets _Seal (0.1 × 0.005 × 0.1 m,
 * overlapping it by 0.2 mm) before _LIVE. 18's floor is left to probeFor, which agrees, as its two
 * probes share a name.
 */
export const UNITY_PROBES: Record<string, Record<string, string>> = {
  "3d_stage_38": {
    "Sc_bg038_Gakuen_all_00/Sc_bg038_Gakuen_all_00/kousya/kousya_base_1F": "Reflection Probe_Glass",
    "Sc_bg038_Gakuen_all_00/Sc_bg038_Gakuen_all_00/kousya/kousya_base_1F_Pillar": "Reflection Probe_Glass",
    "Sc_bg038_Gakuen_all_00/Sc_bg038_Gakuen_all_00/kousya/kousya_base_1F_under": "Reflection Probe_Glass",
  },
  "3d_stage_39": { "Sc_bg039_props/Sc_bg039_Props_Seal": "Reflection Probe_Seal" },
};

/**
 * Does this exported venue material reflect a probe? The URP Lit variants: RS_LightBake_Ref (and
 * _NmlUV1), RS_FlowerSeal, RS_Glass, RS_Ocean. Only they are converted per probe.
 */
export function readsProbe(src: THREE.Material): boolean {
  const shader: string = src.userData.unityShader ?? "";
  return /RS_LightBake_Ref|RS_FlowerSeal|RS_Kirakira_Byoubu/.test(shader) || shader === URP_LIT_SHADER ? isLightbake(src) : isGlass(src) || isOcean(src);
}

/** Point a material's probe uniforms (uEnv, uEnvIntensity, uEnvFlip) at a probe, and register it. */
export function bindProbe(m: THREE.ShaderMaterial, probe: ReflectionProbe | undefined) {
  if (!m.uniforms.uEnv) return;
  m.uniforms.uEnv.value = probe?.cube ?? null;
  m.uniforms.uEnvIntensity.value = probe?.intensity ?? 0;
  m.uniforms.uEnvFlip = { value: probe?.flip ?? -1 };
  probe?.users.add(m);
}

const DECODE_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const DECODE_FRAG = /* glsl */ `
uniform samplerCube uSrc;
uniform vec2 uDecode;
varying vec3 vDir;
void main() {
  vec4 e = textureLod(uSrc, vec3(-vDir.x, vDir.y, vDir.z), 0.0); // the export's faces: Unity's axes
  gl_FragColor = vec4(e.rgb * (uDecode.x * mix(1.0, e.a, uDecode.y)), 1.0);
}`;

/**
 * An exported probe cubemap decoded as URP reads it, DecodeHDREnvironment with unity_SpecCube0_HDR's x and w
 * (rgb × x × lerp(1, a, w); export_live_stage.py cube_decode: the baked probes are RGBM, (5, 1), their alpha
 * holding the scale; the generated skybox reflections double-LDR, (2, 0)), into a half-float cube with mips
 * filtered from the decoded values. In three's axes: sample it with flip 1, like a realtime probe's. Without
 * half-float targets the values clamp at 1. The caller disposes the target.
 */
export function decodeProbeCube(
  renderer: THREE.WebGLRenderer, src: THREE.CubeTexture, decode: [number, number], halfFloat: boolean,
  /** decode into this target again (a restored context) instead of a new one */ into?: THREE.WebGLCubeRenderTarget,
): THREE.WebGLCubeRenderTarget {
  const size = (src.image[0] as { width: number }).width;
  const target = into ?? new THREE.WebGLCubeRenderTarget(size, {
    type: halfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
  });
  const mat = new THREE.ShaderMaterial({
    vertexShader: DECODE_VERT, fragmentShader: DECODE_FRAG, side: THREE.BackSide, depthTest: false, depthWrite: false,
    uniforms: { uSrc: { value: src }, uDecode: { value: new THREE.Vector2(decode[0], decode[1]) } },
  });
  const box = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), mat);
  const scene = new THREE.Scene();
  scene.add(box);
  const camera = new THREE.CubeCamera(0.1, 10, target);
  camera.update(renderer, scene);
  box.geometry.dispose();
  mat.dispose();
  return target;
}

/** Capture settings of a realtime reflection probe (export_live_stage.py). */
export interface RealtimeProbeJson {
  resolution: number;
  near: number;
  far: number;
  clearFlags: number;
  background: number[];
  cullingMask: number;
  hdr: boolean;
  refreshMode: number;
  renderDynamicObjects: boolean;
  origin: number[];
}

/**
 * A realtime reflection probe (Unity ReflectionProbe m_Mode 1; stages 01 and 18: 16 px, every frame):
 * the engine renders the scene into a cube from the probe's transform each frame, and its users sample
 * that. Here a CubeCamera does the same into one of two targets in turn, so no material samples the
 * cube being drawn (Unity's users likewise see the previous render). What it sees: the venue only. With
 * m_RenderDynamicObjects off the engine draws objects flagged Reflection Probe Static, a flag player
 * builds strip, so which venue renderers have it isn't in the data: every venue renderer is drawn
 * (environment art; the members, spawned at run time, can't be static). Clear flags 2 (SolidColor, the
 * only one used) clear to m_BackGroundColor.
 */
export class RealtimeProbe {
  readonly probe: ReflectionProbe;
  private targets: THREE.WebGLCubeRenderTarget[];
  private camera: THREE.CubeCamera;
  private front = 0;
  private background: THREE.Color;

  constructor(name: string, json: RealtimeProbeJson, intensity: number, position: number[] | undefined, boxSize: number[] | undefined,
    importance: number | undefined, halfFloat: boolean) {
    this.targets = [0, 1].map(() => {
      const t = new THREE.WebGLCubeRenderTarget(json.resolution, {
        type: halfFloat && json.hdr ? THREE.HalfFloatType : THREE.UnsignedByteType,
        generateMipmaps: true,
        minFilter: THREE.LinearMipmapLinearFilter,
        colorSpace: THREE.SRGBColorSpace,
      });
      // as bloom.ts's target: built-in materials write the canvas's sRGB-encoded (gamma) values into it
      (t as unknown as { isXRRenderTarget: boolean }).isXRRenderTarget = true;
      return t;
    });
    this.camera = new THREE.CubeCamera(json.near, json.far, this.targets[0]);
    this.camera.position.fromArray(json.origin);
    this.camera.updateMatrixWorld(true);
    this.background = new THREE.Color().setRGB(json.background[0], json.background[1], json.background[2], THREE.SRGBColorSpace);
    this.probe = { name, intensity, cube: this.targets[0].texture, flip: 1, position, boxSize, importance, users: new Set() };
  }
  /** The venue moved by `d` after it was set up (the character viewer's concert room, round her spot): the probe's eye with it. */
  shift(d: THREE.Vector3) {
    this.camera.position.add(d);
    this.camera.updateMatrixWorld(true);
  }


  /** Render the venue into the back target and hand it to the users. `venue` alone is drawn. */
  capture(renderer: THREE.WebGLRenderer, scene: THREE.Scene, venue: THREE.Object3D) {
    const back = this.targets[this.front ^ 1];
    const hidden: THREE.Object3D[] = [];
    for (const c of scene.children) if (c !== venue && c.visible) (c.visible = false, hidden.push(c));
    const background = scene.background;
    scene.background = this.background;
    this.camera.renderTarget = back;
    this.camera.update(renderer, scene);
    scene.background = background;
    for (const c of hidden) c.visible = true;
    this.front ^= 1;
    this.probe.cube = back.texture;
    for (const m of this.probe.users) m.uniforms.uEnv.value = back.texture;
  }

  dispose() {
    for (const t of this.targets) t.dispose();
  }
}

export const GLASS_SHADER = "Shader Graphs/RS_Glass";
/** Is this exported venue material RS_Glass (3d_stage_02's dome), with its Unity values? */
export function isGlass(src: THREE.Material): boolean {
  return (src.userData.unityShader ?? "") === GLASS_SHADER && !!(src.userData.unity as UnityMaterial | undefined)?.floats;
}

const GLASS_FRAG = /* glsl */ `
uniform samplerCube uEnv;
uniform float uEnvIntensity;
uniform float uReflection;
uniform float uAlpha;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
${PROBE_GLSL}
void main() {
  vec3 n = normalize(vWorldNormal);
  if (!gl_FrontFacing) n = -n;
  vec3 v = normalize(cameraPosition - vWorldPos);
  gl_FragColor = vec4(sampleProbe(uEnv, reflect(-v, n), 0.0) * uEnvIntensity * uReflection, uAlpha);
}`;

/**
 * RS_Glass, from its forward programs: a URP Lit-style surface (albedo = Overlay(sRGB(_BaseColor) ×
 * vertex colour, texture × sRGB(_GlassColor)), _Metalic, _Smoothness) lit by the main and additional
 * lights and ambient, plus its reflection probe sampled at mip 0 × _ReflectionStrength, with alpha
 * _GlassColor.a (Blend SrcAlpha OneMinusSrcAlpha, ZWrite off). In the venue none of the lights reach it
 * (see the header: ambient 0, ChLight only on the members), so what's left is the probe reflection
 * at about 35% opacity: the dome is a faint mirror you see the station and the Shinkansen through.
 */
export function createGlassMaterial(src: THREE.Material): THREE.ShaderMaterial {
  const u = src.userData.unity as UnityMaterial;
  const m = new THREE.ShaderMaterial({
    name: src.name,
    vertexShader: VERT,
    fragmentShader: GLASS_FRAG,
    uniforms: {
      uEnv: { value: null },
      uEnvIntensity: { value: 0 },
      uReflection: { value: u.floats._ReflectionStrength ?? 1 },
      uAlpha: { value: Math.min(1, Math.max(0, u.colors?._GlassColor?.[3] ?? 1)) },
    },
    transparent: true,
    depthWrite: false,
    side: src.side,
  });
  m.userData = { ...src.userData, glass: true };
  return m;
}

/** One renderer's glass, with its reflection probe (Unity picks probes per renderer); shares the probe's cube. */
export function copyGlassMaterial(m: THREE.ShaderMaterial, probe: ReflectionProbe | undefined): THREE.ShaderMaterial {
  const c = new THREE.ShaderMaterial({
    name: m.name, vertexShader: m.vertexShader, fragmentShader: m.fragmentShader,
    transparent: true, depthWrite: false, side: m.side,
    uniforms: {
      uEnv: { value: null },
      uEnvIntensity: { value: 0 },
      uReflection: { value: m.uniforms.uReflection.value },
      uAlpha: { value: m.uniforms.uAlpha.value },
    },
  });
  c.userData = m.userData;
  bindProbe(c, probe);
  return c;
}

export const FIXTURE_HOUSING_SHADER = "Shader Graphs/RS_Fixture2504";
/** Is this exported venue material RS_Fixture2504 (the light fixtures' bodies on stages 33 and 35–39)? */
export function isFixtureHousing(src: THREE.Material): boolean {
  return (src.userData.unityShader ?? "") === FIXTURE_HOUSING_SHADER && hasSlots(src, ["_Texture2D"]);
}

const FIXTURE_HOUSING_FRAG = /* glsl */ `
uniform sampler2D uTex;
uniform vec4 uBaseColor;
uniform vec3 uRimColor;
uniform float uFresnelPower;
varying vec2 vUv0;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
void main() {
  // V towards the camera (its forward axis for an orthographic one, as the program's unity_OrthoParams test)
  vec3 v = isOrthographic ? normalize(vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2])) : normalize(cameraPosition - vWorldPos);
  float rim = exp2(log2(max(1.0 - clamp(dot(normalize(vWorldNormal), v), 0.0, 1.0), 1e-6)) * uFresnelPower); // log2(0) is undefined in GLSL ES
  gl_FragColor = vec4(uBaseColor.rgb * texture2D(uTex, vUv0).rgb + uRimColor * rim, 1.0);
}`;

/**
 * RS_Fixture2504, from its forward program (5.1.0 iOS bundle, 2026-12-20): the moving heads' and blinders' bodies
 * (`Base`, `BlinderX8_Tilt`, the Densyoku spheres' shells), unlit, opaque (One Zero, ZWrite On, Cull Back):
 * _BaseColor × _Texture2D(uv0) + sRGB(_RimColor) × (1 - saturate(N·V))^_FresnelPower. export_live_stage.py listed it
 * with the additive show lights until 2026-12-20, so venue exports from before then flag it additive and blended;
 * the program says otherwise. The Buds' timelines set one blinder's _BaseColor (Mole_SUS_5_305).
 */
export async function createFixtureHousingMaterial(
  src: THREE.Material,
  texture: (index: number) => Promise<THREE.Texture>,
): Promise<THREE.ShaderMaterial> {
  const u = src.userData.unity as UnityMaterial;
  const i = (u.textures ?? {})._Texture2D;
  let tex: THREE.Texture = WHITE;
  if (i !== undefined) {
    tex = (await texture(i)).clone();
    tex.colorSpace = THREE.NoColorSpace; // gamma-space project: sample as stored
    tex.needsUpdate = true;
  }
  const rim = vec3Of(u.colors?._RimColor, 0);
  const m = new THREE.ShaderMaterial({
    name: src.name,
    vertexShader: VERT,
    fragmentShader: FIXTURE_HOUSING_FRAG,
    uniforms: {
      uTex: { value: tex },
      uBaseColor: { value: new THREE.Vector4(...((u.colors?._BaseColor ?? [1, 1, 1, 1]) as [number, number, number, number])) },
      uRimColor: { value: new THREE.Vector3(linearToSrgb(rim.x), linearToSrgb(rim.y), linearToSrgb(rim.z)) },
      uFresnelPower: { value: u.floats._FresnelPower ?? 1 },
    },
    side: THREE.FrontSide,
  });
  m.userData = { ...src.userData, additive: false, fixtureHousing: true, ownUniforms: true };
  return m;
}

export const OCEAN_SHADER = "Shader Graphs/RS_Ocean";
/** Is this exported venue material RS_Ocean (the beach's sea, 3d_stage_36)? */
export function isOcean(src: THREE.Material): boolean {
  return (src.userData.unityShader ?? "") === OCEAN_SHADER && !!(src.userData.unity as UnityMaterial | undefined)?.floats;
}

const OCEAN_VERT = /* glsl */ `
attribute vec2 uv1;
#ifdef HAS_TANGENT
attribute vec4 tangent;
#endif
varying vec2 vUv0;
varying vec2 vUv1;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec4 vWorldTangent;
void main() {
  vUv0 = uv;
  vUv1 = uv1;
#ifdef HAS_TANGENT
  vec4 t = tangent;
#else
  // a mesh without tangents (Kaigan_Sea) gets Unity's default TANGENT, (1, 0, 0, 1) in object space
  // (measured with a probe shader on Metal in Unity 2022.3.62f2, the game's version; see CLAUDE.md); in the export's axes x and w flip, like export_costume.py's
  vec4 t = vec4(-1.0, 0.0, 0.0, -1.0);
#endif
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  mat3 m = mat3(modelMatrix);
  vWorldNormal = normalize(m * normal);
  // unity_WorldTransformParams.w: -1 under an odd negative scale
  float worldSign = determinant(m) < 0.0 ? -1.0 : 1.0;
  vWorldTangent = vec4(normalize(m * t.xyz), (t.w > 0.0 ? 1.0 : -1.0) * worldSign);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

/**
 * RS_Ocean, from its forward program (variant _MAIN_LIGHT_SHADOWS _RECEIVE_SHADOWS_OFF _SPECULAR_SETUP,
 * the material's keywords): URP Lit, specular setup.
 *   env = _EnvironmentTexture(uv1); ripple = Voronoi(uv0 × _RippleColorRepeat, angle offset (uv0.x ×
 *   _RippleTiling.x + time) × _RippleScale.x) ^ _RipplePower
 *   albedo = (ripple × sRGB(_RippleColor) + env.r) × _NearColor × lerp(_FarColor, 1, env.g)
 *   normal = n.x T + n.y B, n = (_Nornal + _Sub_Normal).xy ^ _NormalScale (the maps scroll with time;
 *   the graph drops tangent-space z, so the normal lies in the tangent plane)
 *   specular = sRGB(_SpecularColor), smoothness _smootheness, emission env.b × sRGB(_BrightColor)
 * plus URP's specular GI from the reflection probe and the main light (ChLight; the sea is on a layer its
 * mask has on the beach). Left out like the lightbake floor's: the ambient SH × diffuse term.
 */
const OCEAN_FRAG = /* glsl */ `
uniform sampler2D uEnvTex;
uniform sampler2D uNormal;
uniform sampler2D uSubNormal;
uniform float uTime;
uniform vec3 uNearColor;
uniform vec3 uFarColor;
uniform vec3 uRippleColor;
uniform vec3 uBrightColor;
uniform vec3 uSpecColor;
uniform vec2 uScale;
uniform vec2 uNormalScale;
uniform float uNormalSpeed;
uniform float uSubNormalSpeed;
uniform float uSmoothness;
uniform float uRipplePower;
uniform float uRippleRepeat;
uniform float uRippleScale;
uniform float uRippleTiling;
uniform samplerCube uEnv;
uniform float uEnvIntensity;
uniform vec3 uLightDir;
uniform vec3 uLightColor;
varying vec2 vUv0;
varying vec2 vUv1;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec4 vWorldTangent;
${PROBE_GLSL}
// a texture at a Unity (v-up) UV: the export flips v and the images with it
vec4 sampleUnity(sampler2D t, vec2 uv) { return texture2D(t, vec2(uv.x, 1.0 - uv.y)); }
// Unity's LinearToSRGB, as the graph inlines it
vec3 toSrgb(vec3 c) {
  vec3 hi = 1.055 * pow(abs(c), vec3(1.0 / 2.4)) - 0.055;
  return mix(hi, c * 12.92321, vec3(lessThanEqual(c, vec3(0.0031308))));
}
void main() {
  vec2 uv0 = vec2(vUv0.x, 1.0 - vUv0.y); // Unity's
  vec2 uv1 = vec2(vUv1.x, 1.0 - vUv1.y);
  vec3 env = sampleUnity(uEnvTex, uv1).rgb;
  // Shader Graph's Voronoi (Unity_Voronoi_RandomVector): the distance to the nearest moving cell point
  float angle = (uv0.x * uRippleTiling + uTime) * uRippleScale;
  vec2 cell = uv0 * uRippleRepeat;
  vec2 g = floor(cell), f = fract(cell);
  float dist = 8.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 lattice = vec2(float(x), float(y));
      vec2 q = g + lattice;
      vec2 r = fract(sin(vec2(dot(q, vec2(15.27, 99.41)), dot(q, vec2(47.63, 89.98)))));
      vec2 o = vec2(sin(r.y * angle), cos(r.x * angle)) * 0.5 + 0.5;
      dist = min(dist, length(lattice + o - f));
    }
  }
  float ripple = exp2(log2(dist) * uRipplePower);
  vec3 albedo = (ripple * toSrgb(uRippleColor) + env.r) * uNearColor * (env.g * (1.0 - uFarColor) + uFarColor);
  vec2 n1 = sampleUnity(uNormal, uv0 * uScale + uTime * uNormalSpeed).xy;
  vec2 n2 = sampleUnity(uSubNormal, uv0 * uScale + (1.0 - uTime * uSubNormalSpeed)).xy;
  vec2 nt = exp2(log2(n1 + n2) * uNormalScale);
  vec3 t = normalize(vWorldTangent.xyz);
  vec3 b = cross(normalize(vWorldNormal), t) * vWorldTangent.w;
  vec3 n = nt.x * t + nt.y * b;
  n = n * inversesqrt(max(dot(n, n), 1.17549435e-38));
  vec3 spec = toSrgb(uSpecColor);
  float smoothness = clamp(uSmoothness, 0.0, 1.0);
  float reflectivity = max(max(spec.r, spec.g), spec.b);
  vec3 diffuse = albedo * (1.0 - reflectivity);
  float pr = 1.0 - smoothness;
  float r = max(pr * pr, 0.0078125);
  float grazing = clamp(smoothness + reflectivity, 0.0, 1.0);
  vec3 v = normalize(cameraPosition - vWorldPos);
  float fresnel = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 4.0);
  vec3 envRefl = sampleProbe(uEnv, reflect(-v, n), pr * (1.7 - 0.7 * pr) * 6.0) * uEnvIntensity;
  vec3 color = envRefl * (1.0 / (r * r + 1.0)) * mix(spec, vec3(grazing), fresnel);
  if (dot(uLightColor, uLightColor) > 0.0) {
    vec3 h = normalize(uLightDir + v);
    float nh = clamp(dot(n, h), 0.0, 1.0);
    float lh = clamp(dot(uLightDir, h), 0.0, 1.0);
    float d = nh * nh * (r * r - 1.0) + 1.00001;
    float specTerm = clamp(r * r / (d * d * max(lh * lh, 0.1) * (4.0 * r + 2.0)) - 6.103515625e-5, 0.0, 1000.0);
    color += (spec * specTerm + diffuse) * clamp(dot(n, uLightDir), 0.0, 1.0) * uLightColor;
  }
  gl_FragColor = vec4(color + env.b * toSrgb(uBrightColor), 1.0);
}`;

/**
 * An RS_Ocean material. time: the venue clock (a shared uniform the stage advances); light: ChLight where
 * its mask has the renderer's layer. The probe and tangent attribute are per renderer (copyOceanMaterial).
 */
export async function createOceanMaterial(
  src: THREE.Material,
  texture: (index: number) => Promise<THREE.Texture>,
  time: THREE.IUniform<number>,
  light?: MainLight,
): Promise<THREE.ShaderMaterial> {
  const u = src.userData.unity as UnityMaterial;
  const textures = u.textures ?? {};
  const raw = async (slot: string) => {
    const i = textures[slot];
    if (i === undefined) return WHITE; // the shader's default for all three
    const t = (await texture(i)).clone();
    t.colorSpace = THREE.NoColorSpace; // gamma-space project: sample as stored
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.needsUpdate = true;
    return t;
  };
  const f = u.floats, c = u.colors ?? {};
  const v2 = (v: number[] | undefined, d: number) => new THREE.Vector2(v?.[0] ?? d, v?.[1] ?? d);
  const m = new THREE.ShaderMaterial({
    name: src.name,
    vertexShader: OCEAN_VERT,
    fragmentShader: OCEAN_FRAG,
    uniforms: {
      uEnvTex: { value: await raw("_EnvironmentTexture") },
      uNormal: { value: await raw("_Nornal") },
      uSubNormal: { value: await raw("_Sub_Normal") },
      uTime: time,
      uNearColor: { value: vec3Of(c._NearColor, 0) },
      uFarColor: { value: vec3Of(c._FarColor, 1) },
      uRippleColor: { value: vec3Of(c._RippleColor, 1) },
      uBrightColor: { value: vec3Of(c._BrightColor, 0) },
      uSpecColor: { value: vec3Of(c._SpecularColor, 0.2) },
      uScale: { value: v2(c._scale, 9) },
      uNormalScale: { value: v2(c._NormalScale, 1) },
      uNormalSpeed: { value: f._Normal_Speed ?? 1 },
      uSubNormalSpeed: { value: f._Sub_Normal_Speed ?? 1 },
      uSmoothness: { value: f._smootheness ?? 0.73 },
      uRipplePower: { value: f._RipplePower ?? 8 },
      uRippleRepeat: { value: f._RippleColorRepeat ?? 2048 },
      uRippleScale: { value: c._RippleScale?.[0] ?? 2 },
      uRippleTiling: { value: c._RippleTiling?.[0] ?? -2030 },
      uEnv: { value: null },
      uEnvIntensity: { value: 0 },
      uLightDir: { value: new THREE.Vector3(...((light?.direction ?? [0, 1, 0]) as [number, number, number])).normalize() },
      uLightColor: {
        value: light ? new THREE.Vector3(light.color[0], light.color[1], light.color[2]).multiplyScalar(light.intensity) : new THREE.Vector3(),
      },
    },
    side: src.side,
  });
  m.userData = { ...src.userData, ocean: true };
  return m;
}

/** One renderer's sea: its reflection probe and whether its mesh has tangents (else Unity's default). */
export function copyOceanMaterial(m: THREE.ShaderMaterial, probe: ReflectionProbe | undefined, hasTangent: boolean): THREE.ShaderMaterial {
  const uniforms: Record<string, THREE.IUniform> = { ...m.uniforms }; // shares textures, colours and the clock
  uniforms.uEnv = { value: null };
  uniforms.uEnvIntensity = { value: 0 };
  const c = new THREE.ShaderMaterial({
    name: m.name, vertexShader: m.vertexShader, fragmentShader: m.fragmentShader, uniforms,
    defines: hasTangent ? { HAS_TANGENT: "" } : {}, side: m.side,
  });
  c.userData = m.userData;
  bindProbe(c, probe);
  return c;
}

export const GLOW_SHADER = "Effect/RS_Glow";
export const VERTEX_WIND_ALPHA_SHADER = "Shader Graphs/RS_VertexWind_Alpha";
/** Is this exported venue material RS_Glow (the moons) or RS_VertexWind_Alpha (the beach's sea reflection)? */
export function isGlow(src: THREE.Material): boolean {
  return (src.userData.unityShader ?? "") === GLOW_SHADER && hasSlots(src, ["_MainTexture", "_EmitionMap"]);
}
export function isVertexWindAlpha(src: THREE.Material): boolean {
  return (src.userData.unityShader ?? "") === VERTEX_WIND_ALPHA_SHADER && hasSlots(src, ["_MainTexture"]);
}
/**
 * Does the export carry these texture slots wherever the material assigns them? Exports before
 * 2026-12-10 left _MainTexture and _EmitionMap out (textureNames still lists them), and the white
 * default would draw those moons as white squares: they stay hidden until re-exported.
 */
function hasSlots(src: THREE.Material, slots: string[]): boolean {
  const u = src.userData.unity as (UnityMaterial & { textureNames?: Record<string, string> }) | undefined;
  if (!u?.floats) return false;
  return slots.every((s) => !u.textureNames?.[s] || u.textures?.[s] !== undefined);
}

/**
 * The vertex program of both unlit Shader Graphs below. RS_VertexWind_Alpha sways each vertex along
 * Unity's world x by Shader Graph's gradient noise (Unity_GradientNoise without its + 0.5) of
 * (world xy + time × _Wind_Movement) × _Wind_Density, × _Wind_Strength × uv2.y; RS_Glow (uWind 0) doesn't.
 * The export's world is Unity's with x negated, and its UVs have v flipped.
 */
const UNLIT_GRAPH_VERT = /* glsl */ `
attribute vec2 uv2;
uniform float uWind;
uniform float uTime;
uniform vec2 uWindMovement;
uniform float uWindDensity;
uniform float uWindStrength;
varying vec2 vUv0;
// HLSL fmod(x, 289) as the program computes it
float fmod289(float x) { float s = x >= 0.0 ? 289.0 : -289.0; return fract(x / s) * s; }
vec2 gradientDir(vec2 p) {
  p = vec2(fmod289(p.x), fmod289(p.y));
  float x = fmod289((34.0 * p.x + 1.0) * p.x) + p.y;
  x = fmod289((34.0 * x + 1.0) * x);
  x = fract(x / 41.0) * 2.0 - 1.0;
  return normalize(vec2(x - floor(x + 0.5), abs(x) - 0.5));
}
float gradientNoise(vec2 p) {
  vec2 ip = floor(p), fp = fract(p);
  float d00 = dot(gradientDir(ip), fp);
  float d01 = dot(gradientDir(ip + vec2(0.0, 1.0)), fp - vec2(0.0, 1.0));
  float d10 = dot(gradientDir(ip + vec2(1.0, 0.0)), fp - vec2(1.0, 0.0));
  float d11 = dot(gradientDir(ip + vec2(1.0, 1.0)), fp - vec2(1.0, 1.0));
  fp = fp * fp * fp * (fp * (fp * 6.0 - 15.0) + 10.0);
  return mix(mix(d00, d01, fp.y), mix(d10, d11, fp.y), fp.x);
}
void main() {
  vUv0 = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  if (uWind > 0.5) {
    vec2 unityXy = vec2(-wp.x, wp.y);
    float sway = gradientNoise((unityXy + uTime * uWindMovement) * uWindDensity) * uWindStrength * (1.0 - uv2.y);
    wp.x -= sway; // + along Unity's x
  }
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

/**
 * Both programs' colour: _MainTexture × _BaseColor (+ RS_Glow's sRGB(_EmitColor) × _EmitionMap ×
 * _EmissionPower), alpha = the texture's. Their alpha-to-mask branch is off: URP sets
 * _AlphaToMaskAvailable only in the opaque pass (DrawObjectsPass, URP 14), and both materials sit in the
 * transparent queue (3000 and 2952), blended SrcAlpha OneMinusSrcAlpha with ZWrite off.
 */
const UNLIT_GRAPH_FRAG = /* glsl */ `
uniform sampler2D uMain;
uniform sampler2D uEmit;
uniform vec3 uBaseColor;
uniform vec3 uEmitColor;
uniform float uEmitPower;
varying vec2 vUv0;
vec3 toSrgb(vec3 c) {
  vec3 hi = 1.055 * pow(abs(c), vec3(1.0 / 2.4)) - 0.055;
  return mix(hi, c * 12.92321, vec3(lessThanEqual(c, vec3(0.0031308))));
}
void main() {
  vec4 base = texture2D(uMain, vUv0);
  vec3 emit = toSrgb(uEmitColor) * texture2D(uEmit, vUv0).rgb * uEmitPower;
  gl_FragColor = vec4(base.rgb * uBaseColor + emit, base.a);
}`;

/** An RS_Glow or RS_VertexWind_Alpha material (time: the venue clock, for the sway). */
export async function createUnlitGraphMaterial(
  src: THREE.Material,
  texture: (index: number) => Promise<THREE.Texture>,
  time: THREE.IUniform<number>,
): Promise<THREE.ShaderMaterial> {
  const u = src.userData.unity as UnityMaterial;
  const textures = u.textures ?? {};
  const raw = async (slot: string, fallback: THREE.Texture) => {
    const i = textures[slot];
    if (i === undefined) return fallback;
    const t = (await texture(i)).clone();
    t.colorSpace = THREE.NoColorSpace; // gamma-space project: sample as stored
    t.needsUpdate = true;
    return t;
  };
  const f = u.floats, c = u.colors ?? {};
  const wind = isVertexWindAlpha(src);
  const m = new THREE.ShaderMaterial({
    name: src.name,
    vertexShader: UNLIT_GRAPH_VERT,
    fragmentShader: UNLIT_GRAPH_FRAG,
    uniforms: {
      uMain: { value: await raw("_MainTexture", WHITE) }, // both default to white
      uEmit: { value: wind ? BLACK : await raw("_EmitionMap", WHITE) },
      uBaseColor: { value: vec3Of(c._BaseColor, 1) },
      uEmitColor: { value: vec3Of(c._EmitColor, 0) },
      uEmitPower: { value: wind ? 0 : (f._EmissionPower ?? 0) },
      uWind: { value: wind ? 1 : 0 },
      uTime: time,
      uWindMovement: { value: new THREE.Vector2(c._Wind_Movement?.[0] ?? 0, c._Wind_Movement?.[1] ?? 0) },
      uWindDensity: { value: f._Wind_Density ?? 1 },
      uWindStrength: { value: f._Wind_Strength ?? 0 },
    },
    transparent: true,
    depthWrite: false,
    side: src.side,
  });
  m.userData = { ...src.userData, unlitGraph: true };
  return m;
}

export const SHADOW_ALPHA_SHADER = "Shader Graphs/RS_Shadow_Alpha";
/** Is this exported venue material RS_Shadow_Alpha (the painted shadows of stages 38 and 39)? */
export function isShadowAlpha(src: THREE.Material): boolean {
  return (src.userData.unityShader ?? "") === SHADOW_ALPHA_SHADER && hasSlots(src, ["_BaseMap"]);
}

/**
 * RS_Shadow_Alpha, from its forward program (5.1.0 iOS bundle, 2026-12-20): unlit, _BaseMap(uv0) × _BaseColor with the
 * colour × _Multiply, Blend SrcAlpha OneMinusSrcAlpha, ZWrite Off, Cull Back (its m_State, whatever the materials'
 * leftover _SrcBlend / _ZWrite say), render queue 2999 or 3000 (URP's transparent range, so after the DMX pools, which
 * the game draws before the transparents). The Buds' curtain, pillar and school-building shadows and BGP's curtain
 * shadows; the timelines' renderer tracks set _BaseColor (and _BaseColor_intensity, which the program doesn't read).
 * Exports without the _BaseMap texture leave them out (hasSlots).
 */
const SHADOW_ALPHA_FRAG = /* glsl */ `
uniform sampler2D uBase;
uniform vec4 uBaseColor;
uniform float uMultiply;
varying vec2 vUv0;
void main() {
  vec4 c = texture2D(uBase, vUv0) * uBaseColor;
  gl_FragColor = vec4(c.rgb * uMultiply, c.a);
}`;

export async function createShadowAlphaMaterial(
  src: THREE.Material,
  texture: (index: number) => Promise<THREE.Texture>,
): Promise<THREE.ShaderMaterial> {
  const u = src.userData.unity as UnityMaterial;
  const i = (u.textures ?? {})._BaseMap;
  let base: THREE.Texture = WHITE;
  if (i !== undefined) {
    base = (await texture(i)).clone();
    base.colorSpace = THREE.NoColorSpace; // gamma-space project: sample as stored
    base.needsUpdate = true;
  }
  const m = new THREE.ShaderMaterial({
    name: src.name,
    vertexShader: VERT,
    fragmentShader: SHADOW_ALPHA_FRAG,
    uniforms: {
      uBase: { value: base },
      uBaseColor: { value: new THREE.Vector4(...((u.colors?._BaseColor ?? [1, 1, 1, 1]) as [number, number, number, number])) },
      uMultiply: { value: u.floats._Multiply ?? 1 },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
  });
  m.userData = { ...src.userData, shadowAlpha: true, ownUniforms: true };
  return m;
}

export const CUTOUT_SHADERS = ["Effect/RS_Cutout", "Effect/RS_Cutout_AddMap"];
export const PARTICLES_UNLIT_SHADER = "Universal Render Pipeline/Particles/Unlit";
export const VERTEX_WIND_SHADER = "Shader Graphs/RS_VertexWind";

/**
 * Venue materials drawn by plain unlit programs (5.1.0 iOS bundle, 2026-12-20):
 * - `Effect/RS_Cutout` (104期OPENING's far cherry trees): _MainTexture(uv0) × _BaseColor × vertex colour, discarded below
 *   alpha 0.5 (its AlphaToMask pass without MSAA), opaque. `RS_Cutout_AddMap` adds sRGB(_LightColor) × _LightTexture(uv1),
 *   which the one material leaves black (and the export doesn't carry that texture: any other colour leaves it out).
 * - URP `Particles/Unlit` on plain meshes (金沢's shadow walls, the With×MEETS rooms' glass, 12's trophy, the beach's
 *   star patches): _BaseMap(uv0, its _ST unused) × _BaseColor × vertex colour, alpha only with _Surface 1 (alpha
 *   blending; its premultiply / multiply modes are left out), depth writes and culling from the material's _ZWrite / _Cull,
 *   clipped at _Cutoff with _AlphaClip.
 * - `Shader Graphs/RS_VertexWind` (金沢's tanzaku): see VENUE_UNLIT_FRAG; its vertex stage sways vertices by gradient
 *   noise × _Wind_Strength × uv2.y (as RS_VertexWind_Alpha's), and the tanzaku meshes have no TEXCOORD2, which Unity feeds
 *   as 0 (the oracle draws them still), so they don't sway.
 * None of their meshes has a COLOR channel, and Unity feeds a missing one as white (the Unity oracle, 2026-12-20), so
 * the vertex colour drops out.
 */
const VENUE_UNLIT_FRAG = /* glsl */ `
uniform sampler2D uBase;
uniform vec4 uBaseColor;
uniform float uCutoff;
uniform float uClipAll;
uniform float uAlpha;
varying vec2 vUv0;
#ifdef VERTEX_WIND
uniform sampler2D uEmit;
uniform float uEmitPower;
vec3 toSrgb(vec3 c) {
  vec3 hi = 1.055 * pow(abs(c), vec3(1.0 / 2.4)) - 0.055;
  return mix(hi, c * 12.92321, vec3(lessThanEqual(c, vec3(0.0031308))));
}
#endif
void main() {
  vec4 t = texture2D(uBase, vUv0);
#ifdef VERTEX_WIND
  // RS_VertexWind: sRGB(_BaseColor) × _MainTexture × (_EmitionMap × _EmissionPower × (_BaseColor.a + k)² × vertex colour),
  // k = (0.725, 0.739, 0.8), opaque
  vec3 k = uBaseColor.a + vec3(0.725490212, 0.739150286, 0.8);
  gl_FragColor = vec4(toSrgb(uBaseColor.rgb) * t.rgb * texture2D(uEmit, vUv0).rgb * uEmitPower * k * k, 1.0);
#else
  vec4 c = t * uBaseColor;
  if (uCutoff > 0.0 && (uClipAll > 0.5 ? c.a : t.a) < uCutoff) discard;
  gl_FragColor = vec4(c.rgb, uAlpha > 0.5 ? c.a : 1.0);
#endif
}`;

function isVenueUnlit(src: THREE.Material): "cutout" | "particles" | "vertexWind" | null {
  const shader: string = src.userData.unityShader ?? "";
  const u = src.userData.unity as UnityMaterial | undefined;
  if (!u?.floats) return null;
  if (CUTOUT_SHADERS.includes(shader) && hasSlots(src, ["_MainTexture"])) {
    const light = u.colors?._LightColor;
    if (shader.endsWith("_AddMap") && light && (light[0] || light[1] || light[2])) return null;
    return "cutout";
  }
  // Particles/Unlit: alpha (_Blend 0) when transparent; its premultiply / multiply modes aren't ported
  if (shader === PARTICLES_UNLIT_SHADER && !src.userData.additive && hasSlots(src, ["_BaseMap"])
      && ((u.floats._Surface ?? 0) !== 1 || (u.floats._Blend ?? 0) === 0)) return "particles";
  if (shader === VERTEX_WIND_SHADER && hasSlots(src, ["_MainTexture", "_EmitionMap"])) return "vertexWind";
  return null;
}

async function createVenueUnlitMaterial(
  src: THREE.Material,
  kind: "cutout" | "particles" | "vertexWind",
  texture: (index: number) => Promise<THREE.Texture>,
) {
  const u = src.userData.unity as UnityMaterial;
  const raw = async (slot: string) => {
    const i = (u.textures ?? {})[slot];
    if (i === undefined) return WHITE;
    const t = (await texture(i)).clone();
    t.colorSpace = THREE.NoColorSpace; // gamma-space project: sample as stored
    t.needsUpdate = true;
    return t;
  };
  const base = await raw(kind === "particles" ? "_BaseMap" : "_MainTexture");
  const blend = kind === "particles" && (u.floats._Surface ?? 0) === 1;
  // URP's culling (_Cull: 0 off, 1 front, 2 back) and depth writes, as the particle pass binds them
  const cull = u.floats._Cull ?? 2;
  const side = kind === "particles" ? (cull === 0 ? THREE.DoubleSide : cull === 1 ? THREE.BackSide : THREE.FrontSide) : src.side;
  // the cutout's threshold (the export's alphaCutoff), and Particles/Unlit's _AlphaClip
  const cutoff = kind === "cutout" ? (src.alphaTest || 0.5) : kind === "particles" && u.floats._AlphaClip ? (u.floats._Cutoff ?? 0.5) : 0;
  const m = new THREE.ShaderMaterial({
    name: src.name,
    vertexShader: VERT,
    fragmentShader: VENUE_UNLIT_FRAG,
    uniforms: {
      uBase: { value: base },
      uBaseColor: { value: new THREE.Vector4(...((u.colors?._BaseColor ?? [1, 1, 1, 1]) as [number, number, number, number])) },
      uCutoff: { value: cutoff },
      uClipAll: { value: kind === "particles" ? 1 : 0 }, // Particles/Unlit clips the coloured alpha, the cutout the texture's
      uAlpha: { value: blend ? 1 : 0 },
      ...(kind === "vertexWind" ? { uEmit: { value: await raw("_EmitionMap") }, uEmitPower: { value: u.floats._EmissionPower ?? 0 } } : {}),
    },
    defines: kind === "vertexWind" ? { VERTEX_WIND: "" } : {},
    transparent: blend,
    depthWrite: kind === "particles" ? (u.floats._ZWrite ?? (blend ? 0 : 1)) > 0.5 : true,
    side,
  });
  m.userData = { ...src.userData, venueUnlit: kind, ownUniforms: true };
  return m;
}

/**
 * A venue material for the shaders ported here that need nothing but the material and its textures, or null for any
 * other (LiveStage.prepareVenue tries this first). Their materials carry userData.ownUniforms: prepareVenue gives each
 * renderer a copy with its own uniforms (copyLightbakeMaterial), as the renderer tracks set them per renderer.
 */
export function createVenueShaderMaterial(
  src: THREE.Material,
  texture: (index: number) => Promise<THREE.Texture>,
): Promise<THREE.ShaderMaterial> | null {
  if (isShadowAlpha(src)) return createShadowAlphaMaterial(src, texture);
  const unlit = isVenueUnlit(src);
  if (unlit) return createVenueUnlitMaterial(src, unlit, texture);
  if (isFixtureHousing(src)) return createFixtureHousingMaterial(src, texture);
  return null;
}

export const SKY_DOME_SHADER = "Shader Graphs/RS_SkyDomeRepeat_MultiTex";
/** Is this exported venue material RS_SkyDomeRepeat_MultiTex (the beach's and stage 38's sky)? */
export function isSkyDome(src: THREE.Material): boolean {
  return (src.userData.unityShader ?? "") === SKY_DOME_SHADER && !!(src.userData.unity as UnityMaterial | undefined)?.floats;
}

/**
 * RS_SkyDomeRepeat_MultiTex, from its forward program: unlit, min(_Base_color(uv0 × _RepeatTex1.xy +
 * _RepeatTex1.zw) × _BaseColor, _SubTex(uv1 × _RepeatTex2.xy + _RepeatTex2.zw) × _SubBaseColor), opaque.
 * Both textures default to white.
 */
const SKY_FRAG = /* glsl */ `
uniform sampler2D uBase;
uniform sampler2D uSub;
uniform vec3 uBaseColor;
uniform vec3 uSubColor;
uniform vec4 uRepeat1;
uniform vec4 uRepeat2;
varying vec2 vUv0;
varying vec2 vUv1;
// a Unity v-up UV transform on the export's flipped v (v' = 1 - v)
vec2 unityUv(vec2 uv, vec4 st) {
  vec2 t = vec2(uv.x, 1.0 - uv.y) * st.xy + st.zw;
  return vec2(t.x, 1.0 - t.y);
}
void main() {
  vec3 a = texture2D(uBase, unityUv(vUv0, uRepeat1)).rgb * uBaseColor;
  vec3 b = texture2D(uSub, unityUv(vUv1, uRepeat2)).rgb * uSubColor;
  gl_FragColor = vec4(min(a, b), 1.0);
}`;

export async function createSkyDomeMaterial(
  src: THREE.Material,
  texture: (index: number) => Promise<THREE.Texture>,
): Promise<THREE.ShaderMaterial> {
  const u = src.userData.unity as UnityMaterial;
  const textures = u.textures ?? {};
  const raw = async (slot: string) => {
    const i = textures[slot];
    if (i === undefined) return WHITE;
    const t = (await texture(i)).clone();
    t.colorSpace = THREE.NoColorSpace; // gamma-space project: sample as stored
    t.needsUpdate = true;
    return t;
  };
  const c = u.colors ?? {};
  const st = (v: number[] | undefined) => new THREE.Vector4(...((v ?? [1, 1, 0, 0]) as [number, number, number, number]));
  const m = new THREE.ShaderMaterial({
    name: src.name,
    vertexShader: VERT,
    fragmentShader: SKY_FRAG,
    uniforms: {
      uBase: { value: await raw("_Base_color") },
      uSub: { value: await raw("_SubTex") },
      uBaseColor: { value: vec3Of(c._BaseColor, 1) },
      uSubColor: { value: vec3Of(c._SubBaseColor, 1) },
      uRepeat1: { value: st(c._RepeatTex1) },
      uRepeat2: { value: st(c._RepeatTex2) },
    },
    side: src.side, // from _Cull (export_live_stage.py)
  });
  m.userData = { ...src.userData, skyDome: true };
  return m;
}

/**
 * probe: the reflection URP gives this renderer (probeFor); light: the main light where it reaches it
 * (lightReaches), else undefined. Only the URP Lit variants (RS_LightBake_Ref, RS_FlowerSeal) read them.
 * unlit: draw a URP Lit variant as the plain lightbake output instead, without its light layers (a stream's approved
 * exception, venueDressing.ts PLAIN_BY_ARCHIVE).
 */
export async function createLightbakeMaterial(
  src: THREE.MeshStandardMaterial,
  texture: (index: number) => Promise<THREE.Texture>,
  probe: ReflectionProbe | undefined,
  light?: MainLight,
  unlit = false,
): Promise<THREE.ShaderMaterial> {
  const u = src.userData.unity as UnityMaterial;
  const textures = u.textures ?? {}; // pygltflib drops an empty dict
  const shader: string = src.userData.unityShader ?? "";
  const raw = async (slot: string, fallback: THREE.Texture) => {
    const i = textures[slot];
    if (i === undefined) return fallback;
    const t = (await texture(i)).clone(); // the loader caches textures; another material may use it differently
    t.colorSpace = THREE.NoColorSpace; // gamma-space project: sample as stored
    t.needsUpdate = true;
    return t;
  };
  const baseSlot = ["_Base_color", "_BaseMap", "_MainTex", "_Base"].find((s) => textures[s] !== undefined);
  const f = u.floats, c = u.colors;
  // RS_LightMap_Unlit(CutOut): base(uv0 × (_RepeatX, _RepeatY)) × _BaseColor × _Default_LightMap(uv1) ×
  // vertex colour (Unlit) or Overlay(_VertexColor, vertex colour) (CutOut) × _DefaultLightMap_Color, which
  // Shader Graph converts linear -> sRGB first (an HDR colour in a gamma-space project)
  const lmUnlit = shader.includes("RS_LightMap_Unlit");
  const cutOut = shader.includes("RS_LightMap_UnlitCutOut");
  const ry = f._RepeatY ?? 1;
  const repeat = shader.includes("RS_LightBake_Ref") && c._Repeat ? c._Repeat
    : lmUnlit ? [f._RepeatX ?? 1, ry, 0, 1 - ry] // in Unity's v-up UVs; the export flips v
    : [1, 1, 0, 0];
  const dlmColor = vec3Of(c._DefaultLightMap_Color, 1);
  if (lmUnlit) dlmColor.set(linearToSrgb(dlmColor.x), linearToSrgb(dlmColor.y), linearToSrgb(dlmColor.z));
  // URP Lit variants: metallic/smoothness from _MetallicMap (uv2, × _Metallic/_Glossiness) on the
  // floor, from _Mask (uv1, × _Metallic/_Smoothness) on the seal, from _Mask (uv0) on 竜胆祭's folding screens (FRAG's
  // BYOUBU); the seal and the screens reflect their own probes
  const seal = shader.includes("RS_FlowerSeal");
  const byoubu = shader === BYOUBU_SHADER;
  const urpLit = shader === URP_LIT_SHADER;
  const pbr = !unlit && (seal || byoubu || urpLit || shader.includes("RS_LightBake_Ref"));
  // RS_LightMap_Unlit(CutOut) and RS_LightBake_Add_Both_Simple have no light layers (no _A_Lightmap
  // property; their materials can keep stale layer colours from another shader). Every other one
  // defaults an unassigned _A_Lightmap to white (the hall's stage floor and flower seal have none: drawn unlit, the
  // floor's white _A_Lightmap_R would wash it out, so unlit leaves the layers out too).
  const layers = !unlit && !lmUnlit && !urpLit && !shader.includes("Both_Simple");
  const transparent = urpLit ? f._Surface === 1 : src.transparent;
  const plainAdd = PLAIN_ADD_SHADER.test(shader);
  // the clip reads _Base_color alone (unassigned: the shader's white, never discarded), not a stale baseSlot fallback
  const plainClip = plainAdd && textures._Base_color !== undefined;
  const lightColor = light && pbr
    ? new THREE.Vector3(light.color[0], light.color[1], light.color[2]).multiplyScalar(light.intensity)
    : new THREE.Vector3();
  const m = new THREE.ShaderMaterial({
    name: src.name,
    vertexShader: VERT,
    fragmentShader: FRAG,
    // RS_FlowerSeal_2603's alpha is the base map's alone (its forward program), and every BGP timeline
    // sets its _BaseColor alpha to 0: through base.a × _BaseColor.a the seal disappeared
    // URP Lit is lit with or without a probe (none: its reflection is black)
    defines: { ...(pbr && (probe || urpLit) ? { PBR: "" } : {}), ...(seal ? { ALPHA_BASE_ONLY: "" } : {}), ...(byoubu ? { BYOUBU: "" } : {}) },
    uniforms: {
      uEnv: { value: probe?.cube ?? null },
      uEnvIntensity: { value: probe?.intensity ?? 0 },
      uEnvFlip: { value: probe?.flip ?? -1 },
      uMetalMap: { value: urpLit ? WHITE : await raw(seal || byoubu ? "_Mask" : "_MetallicMap", WHITE) },
      uMetalUv2: { value: seal ? 0 : 1 }, // BYOUBU samples _Mask on uv0 itself
      uMetallic: { value: f._Metallic ?? (byoubu ? 1 : 0) },
      uSmoothness: { value: (seal || byoubu || urpLit ? f._Smoothness : f._Glossiness) ?? (byoubu ? 1 : 0.5) },
      // the screens' normal map (its shader default: white), the only lightbake shader with one
      ...(byoubu ? { uNormalMap: { value: await raw("_NormalMap", WHITE) }, uNormalScale: { value: f._NormalScale ?? 1 } } : {}),
      uBase: { value: baseSlot ? await raw(baseSlot, WHITE) : WHITE },
      uDlm: { value: urpLit ? WHITE : await raw("_Default_LightMap", WHITE) },
      uALm: { value: layers ? await raw("_A_Lightmap", WHITE) : BLACK },
      uLightDir: { value: new THREE.Vector3(...((light?.direction ?? [0, 1, 0]) as [number, number, number])).normalize() },
      uLightColor: { value: lightColor },
      uBaseColor: { value: new THREE.Vector4(...((c._BaseColor ?? [1, 1, 1, 1]) as [number, number, number, number])) },
      uBaseIntensity: { value: urpLit ? 1 : (f._BaseColor_intensity ?? 1) },
      uSuppress: { value: shader.includes("Both_Flower") ? (f._BaseColorSuppress ?? 1) : 1 },
      uVertexColor: { value: urpLit ? new THREE.Vector3(1, 1, 1) : vec3Of(c._VertexColor, 1) },
      uVcMode: { value: cutOut ? 2 : lmUnlit ? 1 : 0 },
      uDlmColor: { value: urpLit ? new THREE.Vector3(1, 1, 1) : dlmColor },
      uRepeat: { value: new THREE.Vector4(...(repeat as [number, number, number, number])) },
      uAColor: { value: CHANNELS.map((ch) => vec3Of(c[`_A_Lightmap_${ch}`], 0)) },
      uAIntensity: { value: CHANNELS.map((ch) => f[`_A_Lightmap_${ch}_Intensity`] ?? 1) },
      // the export's alphaCutoff (export_live_stage.py picks the shader's threshold), or PLAIN_ADD_SHADER's own clip
      uAlphaTest: { value: plainAdd ? (plainClip ? (f._Threshold ?? 0.5) : 0) : src.alphaTest },
      uBlend: { value: transparent ? 1 : 0 },
    },
    transparent,
    side: plainAdd ? propSide(shader, f) : src.side,
    depthWrite: urpLit ? (f._ZWrite ?? (transparent ? 0 : 1)) > 0.5 : src.depthWrite,
  });
  // unlit: no light layers, so the renderer tracks leave them alone too (bindProperty)
  m.userData = { ...src.userData, lightbake: true, ...(unlit ? { lightbakeUnlit: true } : {}) };
  return m;
}

/**
 * RS_LightBake_Add and RS_LightBake_Add_Both without the "Shader Graphs/" prefix (Shader Graphs saved as shader files;
 * the 65 programs on stages 23, 26, 30, 31, 33 and 35-39 and those of story sets 142, 167 and 168, read 2026-12-25 from
 * the 5.1.0 iOS bundles) fix their render state in the program, whatever the material keeps from other shaders: every
 * forward program discards at _Base_color.a < _Threshold (Shader Graph's alpha clip, with AlphaToMask Off; with MSAA
 * _AlphaToMaskAvailable moves the edge by half the alpha's screen gradient, left out as for the other clipping graphs),
 * and the pass culls Back (_Add) or nothing (_Add_Both), constants. The venue exports took both from _AlphaClip and
 * _Cull, and the story's sets drew them opaque, so the school gate's hedge and snow (38, story set 167), 30's fence
 * and chairs, 33's sakura and 37's flowers drew as solid cards (#422).
 */
const PLAIN_ADD_SHADER = /^RS_LightBake_Add(_Both)?$/;

/**
 * The lightbake shaders' render state on the story's sets, from their forward passes (m_State and programs, 5.1.0
 * iOS bundles, 2026-12-16), read as export_live_stage.py reads the venues': Blend SrcAlpha OneMinusSrcAlpha with no
 * depth writes, or AlphaToMask with programs that discard at _Base_color.a < _Threshold. The others are opaque but
 * for PLAIN_ADD_SHADER's clip, which createLightbakeMaterial adds; the culling is gamePropMaterial's (propSide).
 */
const PROP_LIGHTBAKE_STATE: Record<string, "blend" | "clip"> = {
  "Shader Graphs/RS_LightBake_Add_Both.Alpha": "blend",
  "Shader Graphs/RS_LightBake_Add_BothCutout": "clip",
  "Shader Graphs/RS_LightBake_Add_Movie": "clip",
};

/** The story scene's lighting (level9's RenderSettings and light, StageCanvas), read by the URP Lit variants. */
export interface StoryPropLighting {
  /** The generated skybox reflection, which URP gives renderers no probe covers (the story has no probes). */
  reflection: ReflectionProbe;
  /** The main light: towards it in the page's world, and its colour (uniforms that follow the story's light). */
  lightDir: THREE.IUniform;
  lightColor: THREE.IUniform;
  /** The ambient probe: a SphericalHarmonicsL2's 27 coefficients, 9 per channel. */
  ambientProbe: number[];
}

/**
 * A SphericalHarmonicsL2 as the shader constants Unity sets from it, unity_SHAr, SHAg, SHAb, SHBr, SHBg, SHBb,
 * SHC: SHA = (L1 x, y, z, L0 - L2₀), SHB = (L2 xy, yz, 3 L2₀, xz), SHC = L2 x²-y² per channel.
 */
function unitySH(sh: number[]): THREE.Vector4[] {
  const c = (ch: number, i: number) => sh[ch * 9 + i];
  return [
    ...[0, 1, 2].map((ch) => new THREE.Vector4(c(ch, 3), c(ch, 1), c(ch, 2), c(ch, 0) - c(ch, 6))),
    ...[0, 1, 2].map((ch) => new THREE.Vector4(c(ch, 4), c(ch, 5), 3 * c(ch, 6), c(ch, 7))),
    new THREE.Vector4(c(0, 8), c(1, 8), c(2, 8), 1),
  ];
}

/**
 * The lightbake material for a story set exported by export_costume.py (`material.extras.unity`, each texture slot
 * {index, scale, offset}; 4 sets, among them 105 Episode 4's hall), or null when the material uses another shader.
 * The URP Lit variants are lit by the story scene (lighting, asked for only when a set has these shaders) rather
 * than a venue's probes and ChLight.
 */
export async function propLightbakeMaterial(
  src: THREE.Material,
  parser: { getDependency: (type: string, index: number) => Promise<unknown> },
  storyLighting: () => Promise<StoryPropLighting>,
): Promise<THREE.ShaderMaterial | null> {
  const unity = src.userData?.unity;
  const shader: string = unity?.shader ?? "";
  if (!LIGHTBAKE_SHADER.test(shader)) return null;
  const floats: Record<string, number> = unity.floats ?? {};
  const tex: Record<string, { index: number }> = unity.textures ?? {};
  const state = PROP_LIGHTBAKE_STATE[shader];
  const desc = new THREE.MeshStandardMaterial({
    name: src.name, side: propSide(shader, floats), transparent: state === "blend", depthWrite: state !== "blend",
    alphaTest: state === "clip" ? (floats._Threshold ?? 0.5) : 0,
  });
  desc.userData = {
    unityShader: shader,
    unity: { floats, colors: unity.colors ?? {}, textures: Object.fromEntries(Object.entries(tex).map(([k, v]) => [k, v.index])) },
  };
  // a texture that fails to load draws white rather than losing the whole set (as gamePropMaterial)
  const texture = (i: number) => (parser.getDependency("texture", i) as Promise<THREE.Texture>).catch(() => WHITE);
  // only the URP Lit variants read the scene's lighting (their reflection's faces download with the first)
  const lighting = /RS_LightBake_Ref|RS_FlowerSeal/.test(shader) ? await storyLighting() : undefined;
  const m = await createLightbakeMaterial(desc, texture, lighting?.reflection);
  desc.dispose();
  if (lighting && m.defines.PBR !== undefined) {
    m.defines.AMBIENT_SH = "";
    m.defines.MIRROR_Z = "";
    m.uniforms.uSH = { value: unitySH(lighting.ambientProbe) };
    m.uniforms.uLightDir = lighting.lightDir;
    m.uniforms.uLightColor = lighting.lightColor;
  }
  return m;
}

// The rooms' background shader (also on story props): src/engine/roomBgMaterial.ts
export { ROOM_BG_SHADER, createRoomBgMaterial, isRoomBg } from "../engine/roomBgMaterial";

/**
 * A per-renderer copy of a lightbake material. ShaderMaterial.clone() would also clone every
 * uniform texture; the copies share them and only get their own colours and numbers.
 */
export function copyLightbakeMaterial(m: THREE.ShaderMaterial): THREE.ShaderMaterial {
  const uniforms: Record<string, THREE.IUniform> = {};
  for (const [k, u] of Object.entries(m.uniforms)) {
    const v = u.value;
    uniforms[k] = {
      value: Array.isArray(v) ? v.map((x) => (typeof x === "number" ? x : x.clone())) : v === null || v.isTexture || typeof v !== "object" ? v : v.clone(),
    };
  }
  const c = new THREE.ShaderMaterial({
    name: m.name, vertexShader: m.vertexShader, fragmentShader: m.fragmentShader, uniforms,
    defines: { ...m.defines }, transparent: m.transparent, side: m.side, depthWrite: m.depthWrite,
  });
  c.userData = m.userData;
  return c;
}

/** One material property a track can set, with how to read the material's own value and write one. */
interface Slot {
  reset(): void;
  color(v: number[]): void;
  float(v: number): void;
  texture(t: THREE.Texture | null): void;
}

/** Bind a Unity property name on a converted venue material (lightbake shader or basic material). */
function bindProperty(m: THREE.Material, prop: string): Slot | null {
  const sm = m as THREE.ShaderMaterial;
  if (sm.isShaderMaterial && (m.userData.lightbake || m.userData.shadowAlpha || m.userData.fixtureHousing || m.userData.venueUnlit) && prop === "_BaseColor") {
    const un = sm.uniforms;
    const d = (un.uBaseColor.value as THREE.Vector4).clone();
    return { reset: () => un.uBaseColor.value.copy(d), color: (v) => un.uBaseColor.value.set(v[0], v[1], v[2], v[3]), float: () => {}, texture: () => {} };
  }
  if (sm.isShaderMaterial && m.userData.lightbake) {
    const un = sm.uniforms;
    const ch = /^_A_Lightmap_([RGBA])(_Intensity)?$/.exec(prop);
    // drawn without its light layers (createLightbakeMaterial unlit): a layer track would add its white _A_Lightmap_R back
    if (m.userData.lightbakeUnlit && (ch || prop === "_A_Lightmap")) return null;
    if (prop === "_BaseColor_intensity") {
      const d = un.uBaseIntensity.value as number;
      return { reset: () => (un.uBaseIntensity.value = d), color: () => {}, float: (v) => (un.uBaseIntensity.value = v), texture: () => {} };
    }
    if (prop === "_VertexColor" || prop === "_DefaultLightMap_Color") {
      const u = prop === "_VertexColor" ? un.uVertexColor : un.uDlmColor;
      const d = (u.value as THREE.Vector3).clone();
      // RS_LightMap_Unlit* convert _DefaultLightMap_Color to sRGB in the shader (createLightbakeMaterial)
      const conv = prop === "_DefaultLightMap_Color" && un.uVcMode.value !== 0 ? linearToSrgb : (x: number) => x;
      return { reset: () => u.value.copy(d), color: (v) => u.value.set(conv(v[0]), conv(v[1]), conv(v[2])), float: () => {}, texture: () => {} };
    }
    if (ch) {
      const i = CHANNELS.indexOf(ch[1] as (typeof CHANNELS)[number]);
      if (ch[2]) {
        const arr = un.uAIntensity.value as number[];
        const d = arr[i];
        return { reset: () => (arr[i] = d), color: () => {}, float: (v) => (arr[i] = v), texture: () => {} };
      }
      const arr = un.uAColor.value as THREE.Vector3[];
      const d = arr[i].clone();
      return { reset: () => arr[i].copy(d), color: (v) => arr[i].set(v[0], v[1], v[2]), float: () => {}, texture: () => {} };
    }
    if (prop === "_A_Lightmap") {
      const d = un.uALm.value as THREE.Texture;
      return { reset: () => (un.uALm.value = d), color: () => {}, float: () => {}, texture: (t) => (un.uALm.value = t ?? d) };
    }
    if (prop === "_Mask" && m.userData.unityShader?.includes("RS_FlowerSeal")) {
      // the seal's metallic/smoothness mask (uMetalMap): BGP's songs swap it for spots of light
      const d = un.uMetalMap.value as THREE.Texture;
      return { reset: () => (un.uMetalMap.value = d), color: () => {}, float: () => {}, texture: (t) => (un.uMetalMap.value = t ?? d) };
    }
    return null;
  }
  const b = m as THREE.MeshBasicMaterial;
  if (b.isMeshBasicMaterial && prop === "_BaseColor") {
    const d = b.color.clone();
    const dOpacity = b.opacity;
    return {
      reset: () => {
        b.color.copy(d);
        b.opacity = dOpacity;
      },
      color: (v) => {
        b.color.setRGB(v[0], v[1], v[2], THREE.SRGBColorSpace);
        if (b.transparent) b.opacity = v[3];
      },
      float: () => {},
      texture: () => {},
    };
  }
  return null;
}

interface BoundTrack {
  track: RendererTrack;
  /** maxEnd[i] = latest end among clips 0..i (non-decreasing), to find the first clip covering t. */
  maxEnd: number[];
  colors: Slot[][]; // per property, every target material's slot
  floats: Slot[][];
  textures: Slot[][];
  /** Every target is the timeline prefab's own (Root/...): timeline props. */
  prefab: boolean;
}

/** Ease-in-out from 1 to 0 over [0, 1] (Unity AnimationCurve.EaseInOut with flat tangents). */
const mixOut = (t: number) => 1 - t * t * (3 - 2 * t);

/** An avatar track's mixed values at the current time (null = not set by the active clip). */
export interface AvatarValues {
  colors: (number[] | null)[];
  floats: (number | null)[];
  vectors: (number[] | null)[];
}

/** The venue's reflection probes, by name, for the timelines' probe tracks. */
export interface ProbeTarget {
  /** The probe's own intensity (the scene's m_IntensityMultiplier), or undefined if the venue lacks it. */
  own(name: string): number | undefined;
  /** Set its intensity; null = back to its own. */
  set(name: string, intensity: number | null): void;
}

/**
 * Applies the active segment's renderer tracks to the venue's materials, and hands its avatar
 * tracks' values (the members' CharacterLighting) to `applyAvatar`, in track order.
 */
export class StageLighting {
  private bound = new Map<string, BoundTrack[]>();
  private avatarTracks = new Map<string, { track: RendererTrack; maxEnd: number[] }[]>();
  private textures = new Map<string, THREE.Texture>();
  private current: string | null = null;
  private segments: Segment[];
  /** Probes a probe track has set (reset to their own intensity when the segment changes). */
  private probesSet = new Set<string>();
  /** Set after construction (LiveStage): where probe tracks write. */
  probeTarget: ProbeTarget | null = null;
  /** Set after construction (LiveStage): every venue material made from the same Unity material as this one. */
  sharedWith: ((m: THREE.Material) => THREE.Material[]) | null = null;

  /**
   * @param materialsAt materials of the renderer at a scene path in a timeline's segment (one per submesh), or [] if the
   *   venue export doesn't have it (timeline-owned effects, inactive objects).
   * @param applyAvatar receives each active avatar track's values; the caller resets what it wrote
   *   before every update (a blank track leaves the members' own values).
   */
  constructor(
    private data: RenderersJson,
    segments: { start: number; timeline: string }[],
    private materialsAt: (path: string, timeline: string) => THREE.Material[],
    textureBase: string,
    private applyAvatar?: (track: RendererTrack, values: AvatarValues) => void,
    onLoad?: () => void, // each texture finishing, so a paused viewer redraws with it
  ) {
    this.segments = resolveSegments(segments, (tl) => tl in data.timelines, data.fallback);
    const loader = new THREE.TextureLoader();
    for (const [name, file] of Object.entries(data.textures)) {
      const t = loader.load(`${textureBase}/${file}`, () => onLoad?.());
      t.flipY = false; // the venue GLB's UVs follow glTF (v flipped at export)
      t.colorSpace = THREE.NoColorSpace;
      this.textures.set(name, t);
    }
  }

  /** Free the textures the tracks swap in (a venue let go of while its stage stays: the character viewer's). */
  dispose() {
    for (const t of this.textures.values()) t.dispose();
    this.textures.clear();
  }

  /** Every material some timeline's renderer track drives (venueBatch.ts leaves them unbatched). */
  drivenMaterials(): Set<THREE.Material> {
    const out = new Set<THREE.Material>();
    for (const [tl, { tracks }] of Object.entries(this.data.timelines)) {
      for (const track of tracks) for (const m of this.targetMaterials(track, tl)) out.add(m);
    }
    return out;
  }

  /** The materials a renderer track writes to: its targets' slot, or with `shared` every renderer's sharing it. */
  private targetMaterials(track: RendererTrack, timeline: string): THREE.Material[] {
    if (track.kind !== "renderer" || !track.targets) return [];
    const mats = track.targets.map((p) => this.materialsAt(p, timeline)[track.materialIndex]).filter((m): m is THREE.Material => !!m);
    return track.shared && this.sharedWith ? [...new Set(mats.flatMap((m) => this.sharedWith!(m)))] : mats;
  }

  private bind(timeline: string): BoundTrack[] {
    let b = this.bound.get(timeline);
    if (b) return b;
    b = [];
    for (const track of this.data.timelines[timeline]?.tracks ?? []) {
      if (track.kind !== "renderer" || !track.targets) continue;
      const mats = this.targetMaterials(track, timeline);
      if (!mats.length) continue;
      const slots = (names: string[]) => names.map((p) => mats.map((m) => bindProperty(m, p)).filter((s): s is Slot => !!s));
      b.push({
        track, maxEnd: maxEnds(track), colors: slots(track.colors), floats: slots(track.floats), textures: slots(track.textures),
        prefab: track.targets.every((p) => p.startsWith("Root/")),
      });
    }
    this.bound.set(timeline, b);
    return b;
  }

  /** The lighting at video time t: the active segment's timeline and the time into it (segments.ts). */
  private source(t: number): { timeline: string; local: number; venueOnly: boolean } | null {
    let seg: Segment | null = null;
    for (const s of this.segments) if (s.start <= t) seg = s;
    return seg ? { timeline: seg.timeline, local: t - seg.start, venueOnly: !!seg.fallback } : null;
  }

  /** Bind the tracks again (materials have come in that `materialsAt` didn't have before), from scratch. */
  rebind() {
    if (this.current) for (const b of this.bind(this.current)) this.reset(b);
    this.bound.clear();
    this.current = null;
  }

  /**
   * Every material and probe the tracks set back to its own value, the tracks bound again on the next update (the campus
   * walk by day, LiveVenue.lightingPaused: it sets the materials itself meanwhile).
   */
  clear() {
    this.rebind();
    for (const name of this.probesSet) this.probeTarget?.set(name, null);
    this.probesSet.clear();
  }

  /** Set the materials for video time t. */
  update(t: number) {
    const src = this.source(t);
    const tl = src?.timeline ?? null;
    if (tl !== this.current) {
      if (this.current) for (const b of this.bind(this.current)) this.reset(b);
      for (const name of this.probesSet) this.probeTarget?.set(name, null);
      this.probesSet.clear();
      this.current = tl;
    }
    if (!tl || !src) return;
    const local = src.local;
    const tracks = this.bind(tl);
    for (const b of tracks) this.reset(b);
    // a fallback's tracks on its own prefab's objects (timeline props) aren't this segment's
    for (const b of tracks) if (!(src.venueOnly && b.prefab)) this.apply(b, local);
    this.applyProbes(tl, local);
    // a fallback's member lighting (who is spotlit in that talk) says nothing about this segment
    if (this.applyAvatar && !src.venueOnly) for (const a of this.avatars(tl)) this.applyAvatarTrack(a.track, a.maxEnd, local);
  }

  private byPath = new Map<string, { track: RendererTrack; maxEnd: number[] }[]>();

  /** A timeline's renderer tracks on the object at `path`, in track order. */
  private tracksOn(timeline: string, path: string): { track: RendererTrack; maxEnd: number[] }[] {
    const key = `${timeline}|${path}`;
    let tracks = this.byPath.get(key);
    if (!tracks) {
      tracks = (this.data.timelines[timeline]?.tracks ?? [])
        .filter((tr) => tr.kind === "renderer" && tr.targets?.includes(path))
        .map((track) => ({ track, maxEnd: maxEnds(track) }));
      this.byPath.set(key, tracks);
    }
    return tracks;
  }

  /**
   * A colour or float property the active segment's renderer tracks set on the object at `path` at video time t
   * (the last track in force, as apply() leaves it), or null where no track sets it. For objects the venue
   * export doesn't have: the timeline's own effects (avatarGobos.ts' projectors).
   */
  rendererValue(path: string, property: string, t: number): number[] | number | null {
    const src = this.source(t);
    if (!src || src.venueOnly) return null;
    let out: number[] | number | null = null;
    for (const { track, maxEnd } of this.tracksOn(src.timeline, path)) {
      const ci = track.colors.indexOf(property), fi = track.floats.indexOf(property);
      if (ci < 0 && fi < 0) continue;
      const act = activeClips(track.clips, maxEnd, src.local);
      if (!act) continue;
      out = (ci >= 0 ? mixVector(act.a[2][ci], act.c?.[2][ci], act.w) : mixFloat(act.a[3][fi], act.c?.[3][fi], act.w)) ?? out;
    }
    return out;
  }

  private particleTracks = new Map<string, { path: string; props: Map<string, ProbeTrack> }[]>();

  /** The venue particle systems some timeline's tracks animate, below the scene's root object (see particleValues). */
  particlePaths(): Set<string> {
    const out = new Set<string>();
    for (const { particles } of Object.values(this.data.timelines)) {
      for (const tr of particles ?? []) out.add(tr.path.slice(tr.path.indexOf("/") + 1));
    }
    return out;
  }

  /**
   * The module values the active segment's tracks set on a venue particle system at video time t, by Unity's property
   * path ("EmissionModule.rateOverTime.scalar", ...): [value, weight] (what the weight leaves is the system's own
   * value), or null where none does. `path` is below the scene's root object, as the venue particles name their
   * systems (export_live_effects.py --venue); a fallback segment's tracks apply, being the venue's.
   */
  particleValues(path: string, t: number): Map<string, [number, number]> | null {
    const src = this.source(t);
    if (!src) return null;
    let tracks = this.particleTracks.get(src.timeline);
    if (!tracks) {
      tracks = (this.data.timelines[src.timeline]?.particles ?? []).map((tr) => {
        const props = new Map<string, ProbeTrack>();
        for (const c of tr.clips) {
          for (const [k, v] of Object.entries(c[6])) {
            if (!props.has(k)) props.set(k, { path: tr.path, clips: [] });
            props.get(k)!.clips.push([c[0], c[1], v, c[2], c[3], c[4], c[5]]);
          }
        }
        return { path: tr.path.slice(tr.path.indexOf("/") + 1), props };
      });
      this.particleTracks.set(src.timeline, tracks);
    }
    let out: Map<string, [number, number]> | null = null;
    for (const tr of tracks) {
      if (tr.path !== path) continue;
      for (const [k, track] of tr.props) {
        const m = clipMix(track, src.local);
        if (m) (out ??= new Map()).set(k, m);
      }
    }
    return out;
  }

  /**
   * The file (under the live folder) of the texture the active segment's renderer tracks put in `property` on the
   * object at `path` at video time t, or null where none does (venueScreens.ts' stop-movie image).
   */
  rendererTexture(path: string, property: string, t: number): string | null {
    const src = this.source(t);
    if (!src || src.venueOnly) return null;
    let out: string | null = null;
    for (const { track, maxEnd } of this.tracksOn(src.timeline, path)) {
      const xi = track.textures.indexOf(property);
      if (xi < 0) continue;
      const act = activeClips(track.clips, maxEnd, src.local);
      const name = act?.a[4][xi];
      if (name) out = this.data.textures[name] ?? out;
    }
    return out;
  }

  private avatars(timeline: string) {
    let out = this.avatarTracks.get(timeline);
    if (!out) {
      out = (this.data.timelines[timeline]?.tracks ?? []).filter((t) => t.kind === "avatar").map((track) => ({ track, maxEnd: maxEnds(track) }));
      this.avatarTracks.set(timeline, out);
    }
    return out;
  }

  private reset(b: BoundTrack) {
    for (const group of [b.colors, b.floats, b.textures]) for (const slots of group) for (const s of slots) s.reset();
  }

  private apply(b: BoundTrack, t: number) {
    const act = activeClips(b.track.clips, b.maxEnd, t);
    if (!act) return; // blank: the material keeps its own value
    const { a, c, w } = act;
    b.colors.forEach((slots, i) => {
      const v = mixVector(a[2][i], c?.[2][i], w);
      if (v) for (const s of slots) s.color(v);
    });
    b.floats.forEach((slots, i) => {
      const v = mixFloat(a[3][i], c?.[3][i], w);
      if (v !== null) for (const s of slots) s.float(v);
    });
    b.textures.forEach((slots, i) => {
      const name = a[4][i];
      const tex = name ? (this.textures.get(name) ?? null) : null;
      for (const s of slots) s.texture(tex);
    });
  }

  /** The probe tracks at segment time t (venue tracks: fallback segments get them too). Bound by name, like the
   *  game's tracks on scene objects: a probe the venue lacks (a stand-in's) is left alone. */
  private applyProbes(timeline: string, t: number) {
    const target = this.probeTarget;
    if (!target) return;
    // per probe: a track in force wins over one that isn't (two sub-timelines can each have a track on it)
    const values = new Map<string, number | null>();
    for (const track of this.data.timelines[timeline]?.probes ?? []) {
      const name = track.path.slice(track.path.lastIndexOf("/") + 1);
      const own = target.own(name);
      if (own === undefined) continue;
      const v = probeIntensity(track, t, own);
      if (v !== null || !values.has(name)) values.set(name, v);
    }
    for (const [name, v] of values) {
      target.set(name, v);
      if (v === null) this.probesSet.delete(name);
      else this.probesSet.add(name);
    }
  }

  private applyAvatarTrack(track: RendererTrack, maxEnd: number[], t: number) {
    const act = activeClips(track.clips, maxEnd, t);
    if (!act) return;
    const { a, c, w } = act;
    this.applyAvatar!(track, {
      colors: track.colors.map((_, i) => mixVector(a[2][i], c?.[2][i], w)),
      floats: track.floats.map((_, i) => mixFloat(a[3][i], c?.[3][i], w)),
      // RendererMixerBehaviour blends the textureSt vectors like the colours
      vectors: (track.vectors ?? []).map((_, i) => mixVector(a[5]?.[i], c?.[5]?.[i], w)),
    });
  }
}

type Clip = RendererTrack["clips"][number];

/** maxEnd[i] = latest end among clips 0..i. */
function maxEnds(track: RendererTrack): number[] {
  const out: number[] = [];
  for (const c of track.clips) out.push(Math.max(c[1], out[out.length - 1] ?? -Infinity));
  return out;
}

/**
 * The game's choice of clips at t: the first two (in start order) that contain t, and the weight
 * of the first. Clips are sorted by start: they lie before `end` (first start > t) and from
 * `first` (first maxEnd >= t) on. null = no clip (the track is blank).
 */
function activeClips(clips: Clip[], maxEnd: number[], t: number): { a: Clip; c: Clip | null; w: number } | null {
  const search = (pred: (i: number) => boolean) => {
    let lo = 0, hi = clips.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pred(mid)) hi = mid;
      else lo = mid + 1;
    }
    return lo;
  };
  const end = search((i) => clips[i][0] > t);
  let a: Clip | null = null, c: Clip | null = null;
  for (let i = search((i) => maxEnd[i] >= t); i < end; i++) {
    if (clips[i][1] < t) continue;
    if (!a) a = clips[i];
    else {
      c = clips[i];
      break;
    }
  }
  if (!a) return null;
  let w = 1;
  if (c) {
    const span = a[1] - c[0];
    w = span > 0 ? mixOut(Math.min(1, Math.max(0, (t - c[0]) / span))) : 0;
    if (w > 0.99) c = null;
    else if (w < 0.01) {
      a = c;
      c = null;
      w = 1;
    }
  }
  return { a, c, w };
}

function mixVector(va: number[] | undefined, vb: number[] | undefined, w: number): number[] | null {
  if (!va) return null;
  return vb ? va.map((x, k) => x * w + vb[k] * (1 - w)) : va;
}

function mixFloat(va: number | undefined, vb: number | undefined, w: number): number | null {
  if (va === undefined) return null;
  return vb !== undefined ? va * w + vb * (1 - w) : va;
}

/**
 * A probe track's intensity at segment time t, as Timeline 1.7.7 (Unity 2022.3's) plays an AnimationTrack:
 * each clip weighs mixIn × mixOut inside itself (RuntimeClip.EvaluateAt, TimelineClip.EvaluateMixIn/Out with
 * the default EaseInOut curves), EvaluateMixIn(start) / EvaluateMixOut(end) while it holds before / after
 * itself (0 with a mix span, else 1); AnimationOutputWeightProcessor normalizes the weights
 * (WeightUtility.NormalizeMixer) and plays the output at their clamped total, so what's left goes to the
 * probe's own value. null = no clip in force.
 */
export function probeIntensity(track: ProbeTrack, t: number, own: number): number | null {
  const m = clipMix(track, t);
  return m && m[0] * m[1] + own * (1 - m[1]);
}

/**
 * An AnimationTrack's value at segment time t mixed from its clips in force, with how much of it the clips give (the
 * rest stays the object's own value), or null where no clip is in force (see probeIntensity).
 */
function clipMix(track: ProbeTrack, t: number): [number, number] | null {
  let wSum = 0, vSum = 0;
  for (const [s, e, value, inSpan, outSpan, holdFrom, holdTo] of track.clips) {
    if (t < holdFrom || t >= holdTo) continue; // IntervalTree: start <= t < end
    let w: number, local: number;
    if (t < s) [w, local] = [inSpan > 0 ? 0 : 1, 0];
    else if (t >= e) [w, local] = [outSpan > 0 ? 0 : 1, e - s];
    else {
      w = 1;
      if (inSpan > 0) w *= easeIn(Math.min(1, (t - s) / inSpan));
      if (outSpan > 0) w *= mixOut(Math.min(1, Math.max(0, (t - (e - outSpan)) / outSpan)));
      local = t - s;
    }
    if (w <= 0) continue;
    const v = typeof value === "number" ? value : sampleAt(value, local * PROBE_RATE);
    wSum += w;
    vSum += w * v;
  }
  if (wSum <= 1e-5) return null;
  // NormalizeMixer leaves a total above 1 as it is; in these lives that's only abutting clips a few
  // microseconds apart (float noise in the clip times), where the weighted mean is the sensible value
  return [vSum / wSum, Math.min(1, wSum)];
}

const PROBE_RATE = 30; // export_live_lighting.py PROBE_RATE
const easeIn = (k: number) => k * k * (3 - 2 * k);

/** Linear sample of a curve sampled every frame at fractional frame f (clamped to its ends). */
function sampleAt(samples: number[], f: number): number {
  if (f <= 0) return samples[0];
  const i = Math.floor(f);
  if (i >= samples.length - 1) return samples[samples.length - 1];
  return samples[i] + (samples[i + 1] - samples[i]) * (f - i);
}
