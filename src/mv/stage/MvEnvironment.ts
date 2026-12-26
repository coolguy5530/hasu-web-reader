/**
 * The MV's stage (`pjsk-3d-stage/1`: stage.json + stage.glb + textures, from the game's live_pv/model/stage,
 * stage_decoration and timeline bundles): the venue, its decorations and their animation (lasers, light
 * rigs, screens: 1–2 thousand tracks per song), and the character light the song's timeline drives.
 *
 * Materials: the stage shaders (Sekai/Live/Stage/LightMap, Brightness/ColorMap[-Add], Brightness/Monitor) as
 * three's basic material doing the game's gamma-space product: textures are read raw, the lightmap
 * multiplies in as is (three divides it by π: lightMapIntensity = π undoes that), and the output isn't
 * colour-converted. The Brightness shaders' `_Intensity` feeds only the bloom's brightness target (brightnessScale),
 * as their recovered GLSL has it (pjsk.cleista.cc's stage-shader-programs.js). Monitors show their texture (the game feeds them the sub
 * camera). The game's own stage programs replace these in phase 4 (CLAUDE.md).
 *
 * Tracks: transforms, GameObject active, renderer enabled, and material properties (`material._MainTex_ST.x`,
 * `_LightMapTex_ST`, `_Color.r`, `_Intensity` …, on a copy of the material per renderer, as Unity's animated
 * renderer properties are) (tracks.ts). The light tracks' DirectionalLight rotation sets the members' toon light
 * direction (PJSK's light transform points at the light).
 *
 * Camera decoration (the `CameraDecoration` root: things on the camera, e.g. a frame or leaves in front of the
 * lens): as Sekai.CameraDecoration does, on the MV camera 0.15 m ahead (Setup), scaled by 0.15 · tan(vfov / 2)
 * (LateUpdate); nodes with a CopyTransform of `mainCam` take the camera's pose.
 */
import * as THREE from "three";
import { GLTFLoader, type GLTFParser } from "three/examples/jsm/loaders/GLTFLoader.js";
import { toonGlobals } from "../../engine/gameToonMaterial";
import { astcSupported, costumeKtx2Loader } from "../../engine/astcSupport";
import { createStageControllers, type ControlGroupTrack, type ControllerDef } from "./controllers";
import { createHeightFog, type HeightFog, type HeightFogJson } from "./heightFog";
import { loadLensFlares, type LensFlares, type LensFlaresJson } from "./lensFlares";
import { animatedBool, blend, clipWeight, groupTracks, holdHandedOverTracks, sampleGroup, type Track, type Value } from "./tracks";
import { casterKind, PlanarReflection, type CasterSet, type PlanarReflectionJson, type ReflectionColorBlendJson } from "./planarReflection";

interface TextureSpec {
  uri?: string;
  /** the game's own ASTC 6x6 blocks as KTX2 (rows bottom-up, as Unity stores them), for GPUs with ASTC */
  ktx2?: string;
  scale?: number[];
  offset?: number[];
  /** the texture's wrap modes where they aren't Repeat, its filter mode where it's Point (export_pjsk_mv_stage.py's
   * texture_sampling; stages exported before 2026-12-22 lack it, before 2026-12-24 the filter) */
  sampler?: UnitySampler;
  /** 1: the texture has no mip levels in the game (exports before 2026-12-24 lack it) */
  mipCount?: number;
}

export type UnitySampler = { m_WrapU?: number; m_WrapV?: number; m_FilterMode?: number };

/** UnityEngine.TextureWrapMode (Repeat, Clamp, Mirror, MirrorOnce: WebGL has no mirror-once, mirrored) as three's */
export function unityWrap(mode: number | undefined): THREE.Wrapping {
  return [THREE.RepeatWrapping, THREE.ClampToEdgeWrapping, THREE.MirroredRepeatWrapping, THREE.MirroredRepeatWrapping][mode ?? 0] ?? THREE.RepeatWrapping;
}

/**
 * A loaded texture filtered as the game's: Point (FilterMode 0) nearest, and one without mip levels in the game sampled
 * as stored (no generated mips, which drew distant WebP textures softer than the game's; the KTX2 path carries the
 * game's own levels). Before it's first uploaded.
 */
export function unityFiltering(tex: THREE.Texture, spec: { sampler?: UnitySampler; mipCount?: number }) {
  if (spec.mipCount === 1) {
    tex.generateMipmaps = false;
    tex.minFilter = THREE.LinearFilter;
  }
  if (spec.sampler?.m_FilterMode === 0) {
    // (nearest within the nearest mip level where it has mips, as Unity's Point)
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = spec.mipCount === 1 ? THREE.NearestFilter : THREE.NearestMipmapNearestFilter;
  }
}

interface MaterialDef {
  name: string;
  shader: string;
  color?: number[];
  emissive?: number[];
  transparent?: boolean;
  additive?: boolean;
  alphaTest?: number;
  depthWrite?: boolean;
  depthTest?: boolean;
  side?: string;
  renderQueue?: number;
  blend?: { src?: number; dst?: number; srcAlpha?: number; dstAlpha?: number };
  /** the shader keywords (m_ValidKeywords; stages exported before 2026-12-22 lack them) */
  keywords?: string[];
  textures?: Record<string, TextureSpec>;
  floats?: Record<string, number>;
  colors?: Record<string, number[]>;
}

interface StageJson {
  format: "pjsk-3d-stage/1";
  /** MusicVideoData.stageInfo (enablePlanarReflection: the planar floor reflection instead of the dancers' mirrored pass) */
  stageInfo?: { enablePlanarReflection?: number | boolean; enableEffectDistortion?: number | boolean; penlightInfo?: { id?: number } };
  /** the props' export (export_pjsk_mv_items.py): which prop each root is (MusicItems.ts's ItemInfo) */
  items?: unknown[];
  /** the camera rigs' CameraAdjustment tracks (targets MainCameraAdjustment / SubCameraAdjustment; mvCamera.ts) */
  cameraAdjustment?: Track[];
  materials: Record<string, MaterialDef>;
  nodes: { id: string; active?: boolean | number; rendererEnabled?: boolean | number }[];
  tracks?: Track[];
  lightTracks?: Track[];
  monitors?: MonitorDef[];
  heightFog?: HeightFogJson;
  lensFlares?: LensFlaresJson;
  waterCaustics?: { enabled?: boolean; texture?: { uri: string }; defaults?: Record<string, number>; curves?: Track[] };
  /** StageObjDrawCameraSelect tracks: which cameras draw a node (and everything under it) when */
  cameraVisibility?: {
    target: { kind: string; node?: string };
    defaultMode?: number;
    selectionPolicy?: string;
    schedules?: { start: number; duration: number; muted?: boolean; nativeLayerKind: number; easeIn?: number; easeOut?: number; blendIn?: number; blendOut?: number }[];
  }[];
  controllers?: ControllerDef[];
  controlGroupTracks?: ControlGroupTrack[];
  roots?: Record<string, Record<string, string>>;
  /** the CopyTransforms (export_pjsk_mv_stage.py's components; stages exported before 2026-12-22 lack them) */
  components?: { node: string; class: string; enabled?: boolean; parameters?: { parentNodeName?: string } }[];
  /** the PlanarReflection components (planarReflection.ts; stages exported before 2026-12-22 lack them) */
  planarReflection?: PlanarReflectionJson[];
  /**
   * the effect timeline's WaterSurfaceTrack on its WaterSurfaceController's renderer: per frame (fps) each material
   * property it sets, null before its first clip (export_pjsk_mv_stage.py's effect_reflection_tracks)
   */
  waterSurface?: { node: string; fps: number; frames: number; values: Record<string, (number | number[] | null)[]> };
  /** the effect timeline's CharacterReflectionColorBlendTrack clips (planarReflection.ts) */
  reflectionColorBlend?: ReflectionColorBlendJson[];
}

/** The animatable state of one renderer's material: its colours, floats and texture transforms. */
/** Sekai.CameraDecoration.Distance (m) */
const CAMERA_DECORATION_DISTANCE = 0.15;

interface MaterialState {
  colors: Record<string, number[]>;
  floats: Record<string, number>;
  st: Record<string, { scale: number[]; offset: number[] }>;
  /** the properties a clip sets this frame (`_Brightness`, `_SubTex_ST`, …): over what a component writes into the material */
  animated: Set<string>;
}

const baseState = (def: MaterialDef): MaterialState => ({
  colors: Object.fromEntries(Object.entries(def.colors ?? {}).map(([k, v]) => [k, [...v]])),
  floats: { ...(def.floats ?? {}) },
  st: Object.fromEntries(
    Object.entries(def.textures ?? {}).map(([k, v]) => [k, { scale: [...(v.scale ?? [1, 1])], offset: [...(v.offset ?? [0, 0])] }]),
  ),
  animated: new Set(),
});

/**
 * The colour a stage material draws with: _Color (or the base colour). (The Brightness shaders' _Intensity scales
 * only their second render target, the bloom source; the visible colour doesn't see it.)
 */
function drawnColor(def: MaterialDef, state: MaterialState): number[] {
  if (!USES_COLOR.has(def.shader)) return [1, 1, 1, 1];
  const c = state.colors._Color ?? state.colors._BaseColor ?? def.color ?? [1, 1, 1, 1];
  return [c[0], c[1], c[2], c[3] ?? 1];
}

/** The stage shaders whose programs read _Color (the rest ignore it: all Stage/LightMap*, the ColorMaps, Add…). */
const USES_COLOR = new Set(
  [
    "Brightness/Billboard-Add", "Brightness/Billboard-Transparent", "Brightness/RimDark-Transparent", "Brightness/Transparent",
    "CameraProp/DefaultTransparentAdd", "CameraProp/Transparent", "CameraProp/TransparentPure", "Default/Soft-Transparent",
    "Default/Transparent", "Particle/ColorMap-Transparent", "Particle/Uber-Transparent", "Specular/Transparent",
  ].map((s) => `Sekai/Live/${s}`).concat(["Universal Render Pipeline/Lit"]), // (URP Lit's _BaseColor: its albedo; no URP light here)
);
/**
 * The stage shaders that ignore the mesh's vertex colour; and the character shaders (a prop's, Character/Toon:
 * export_pjsk_mv_items.py), whose vertex colours are masks, not a tint (a guitar's blue channel 0 turned it green).
 */
const NO_VERTEX_COLOR = /\/Character\/|\/(Brightness\/(Billboard-Add|ColorMap|ColorMap-Add|LightMap|Monitor|RimDark-Add|SphereMap)|CameraProp\/|Default\/(Add|ColorMap-Add|Texture)|Flare\/|Particle\/Mesh\/Texture|Particle\/Uber-Opaque|Stage\/(ColorMap|Texture|LightMap-Reflection))$/;

/**
 * The stage shaders' global light (Sekai/Live/Stage/*, Brightness/*, from shader/live's GLES programs): the
 * AmbientLight track's colour, intensity and glow intensity, and GlobalSettings' intensity. Shared by every stage
 * material.
 */
export const stageLight = {
  sekaiAmbient: { value: new THREE.Vector3(0.5, 0.5, 0.5) },
  sekaiLight: { value: 1 },
  sekaiGlow: { value: 1 },
  sekaiAll: { value: 1 },
  /**
   * 1 while drawing the brightness target (the bloom's source, the programs' third output): the Brightness
   * shaders write their colour × brightnessScale there, the others black
   */
  sekaiBright: { value: 0 },
  /**
   * SekaiGlobalSettings' fog (its Update, each frame): the colour (alpha: how much of it at full fog, up to 1.2) and
   * (end / (end − start), 1 / (end − start)) from fogStart / fogEnd, or (1, 0) (none) unless start < end
   */
  sekaiFogColor: { value: new THREE.Vector4(0, 0, 0, 0) },
  sekaiFogFactor: { value: new THREE.Vector2(1, 0) },
};

/**
 * The light components' own values, which a field holds wherever no clip of its track plays (and in MVs without the
 * track). The game doesn't make them in the MV: SetupLightUtility loads each from a prefab in the app's Resources
 * (GraphicsUtility.LoadObject, Resources.Load of core/common/light/sekai*light and core/common/sekaiglobalsettings in
 * the 7.2.0 APK's asset pack), and ResetFog runs only for virtual lives (StageManager.Reset). Read from those prefabs
 * (2026-12-25, docs/pjsk-mv.md "The light components' own values").
 */
export const LIGHT_PREFABS = {
  ambient: { color: [0.503, 0.503, 0.503], intensity: 1, glowIntensity: 1 },
  globalSettings: { fogColor: [1, 1, 1, 1], fogStart: 1, fogEnd: 300, intensity: 1 },
  characterAmbient: { color: [0.5, 0.5, 0.5], intensity: 1, outlineColor: [0, 0, 0, 1], outlineBlending: 0.5 },
  rim: {
    rimColor: [1, 1, 1, 1], range: 1, edgeSmoothness: 0.001, emission: 0, directionMode: 0, rimDirectionVector: [-1, 0, 0],
    lightInfluence: 1, isUseShadowColor: 0, shadowRimColor: [0, 0, 0, 1], shadowSharpness: 0.5,
  },
} as const;

/** fogStart / fogEnd as sampled, into sekaiFogFactor (SekaiGlobalSettings.Update) */
const fogRange = { start: 0, end: 0 };
function setFogFactor() {
  const { start, end } = fogRange;
  if (start < end) stageLight.sekaiFogFactor.value.set(end / (end - start), 1 / (end - start));
  else stageLight.sekaiFogFactor.value.set(1, 0);
}

/**
 * Which of the game's shaders fog (SekaiGlobalSettings) and toward what, from their GLES3 programs (2026-12-22): the
 * lit stage, ColorMap, smoke, monitor and penlight shaders and the characters' and props' toon passes toward the fog
 * colour ("plain"); the other effect and stage shaders toward fog colour × alpha × max(r, g, b) ("scaled": a glow fades
 * out instead of turning grey); Particle/Uber-Transparent, -Brightness and Particle/Mesh/* only with APPLY_FOG; the
 * camera props, URP, Sandbox and Unlit ones not at all.
 */
export function fogKind(shader: string, keywords: readonly string[] = []): "plain" | "scaled" | null {
  if (/\/Particle\/(Uber-(Transparent|Brightness)$|Mesh\/)/.test(shader)) return keywords.includes("APPLY_FOG") ? "scaled" : null;
  if (/\/Stage\/(LightMap|ColorMap)|\/Brightness\/(Penlight|LightMap|ColorMap|Psylium|Monitor|FixedPenlight)$|\/Default\/ColorMap(-Add)?-Smoke$|\/(Character|Accessory|MusicItem)\/Toon/.test(shader)) return "plain";
  if (/^Sekai\/Live\/(Brightness|Default|Flare|Stage|Specular|Particle)\/|\/CameraProp\/DefaultTransparentAdd$/.test(shader)) return "scaled";
  return null;
}

/**
 * The fog's GLSL: per vertex the programs' saturate(x − y · depth), with the view depth (gl_Position.w) for their
 * (clip z + near) / (near + far) · far, which is (depth − near) · far / (far − near): the same less the near plane;
 * per fragment the colour mixed toward the fog by (1 − that) × the fog colour's alpha, after the light (and before the
 * brightness target, which takes the fogged colour).
 */
export const FOG_GLSL = {
  vertexDecl: "uniform vec2 sekaiFogFactor;\nvarying float vSekaiFog;\n",
  vertex: "vSekaiFog = clamp(sekaiFogFactor.x - sekaiFogFactor.y * gl_Position.w, 0.0, 1.0);",
  fragmentDecl: "uniform vec4 sekaiFogColor;\nvarying float vSekaiFog;\n",
  /** (`gate`: a float uniform that turns it off, the dancers' sekaiFogOn) */
  fragment(kind: "plain" | "scaled", rgb: string, alpha: string, gate = ""): string {
    const to = kind === "plain" ? "sekaiFogColor.rgb" : `sekaiFogColor.rgb * (${alpha} * max(${rgb}.r, max(${rgb}.g, ${rgb}.b)))`;
    return `${rgb} = mix(${rgb}, ${to}, (1.0 - vSekaiFog) * sekaiFogColor.a${gate ? ` * ${gate}` : ""});`;
  },
};

/**
 * How a stage shader lights its texel product (tex × _Color × vertex colour × lightmap), as the game's programs do
 * (their GLES3 programs, 2026-12-22):
 * - "lit" (Stage/LightMap, -Cutout, -Reflection, -Transparent, -Emission): y = 2 × product, overlay-blended with the
 *   ambient colour (y < .5 ? 2yA : 1 − 2(1 − y)(1 − A); A = .5 leaves it as is), × light × all-light intensity
 * - "glow" (Brightness/*, Default/*, Particle/*, Specular/*, Flare/*, CameraProp/DefaultTransparentAdd): rgba × glow ×
 *   all-light intensity
 * - "all" (Stage/Texture, Stage/ColorMap): rgb × all-light intensity
 * - "plain" (the other CameraProp shaders, URP, Sandbox, Unlit): as is
 */
/**
 * What a glowing shader writes to the brightness target (the bloom's source; SV_Target2 in the recovered programs):
 * Brightness/* colour × _Intensity × .5 (Penlight and Psylium too), Monitor and FixedPenlight × _Intensity alone,
 * the brightness particles (Particle/Uber-Brightness, Particle/Mesh/Brightness/Add) × .5 alone. The native bloom's
 * gains carry the matching 2×.
 */
export function brightnessScale(shader: string): { intensity: boolean; half: boolean } {
  if (/\/Brightness\/(Monitor|FixedPenlight)$/.test(shader)) return { intensity: true, half: false };
  if (/\/Particle\//.test(shader)) return { intensity: false, half: true };
  return { intensity: true, half: true };
}

export function lightKind(shader: string): "lit" | "glow" | "all" | "plain" {
  if (/\/Stage\/LightMap/.test(shader)) return "lit";
  if (/^Sekai\/Live\/(Brightness|Default|Particle|Specular|Flare)\/|\/CameraProp\/DefaultTransparentAdd$/.test(shader)) return "glow";
  if (/\/Stage\/(Texture|ColorMap)$/.test(shader)) return "all";
  return "plain";
}

const LIGHT_GLSL = {
  lit: `outgoingLight *= 2.0;
    outgoingLight = mix(2.0 * outgoingLight * sekaiAmbient, 1.0 - 2.0 * (1.0 - outgoingLight) * (1.0 - sekaiAmbient), step(vec3(0.5), outgoingLight));
    outgoingLight *= sekaiLight * sekaiAll;`,
  glow: "outgoingLight *= sekaiGlow * sekaiAll;\n    diffuseColor.a *= sekaiGlow * sekaiAll;",
  all: "outgoingLight *= sekaiAll;",
  plain: "",
};

/** A material property channel (`material._MainTex_ST.z`, `material._Color.a`, `material._Intensity`) into a state. */
function applyChannel(state: MaterialState, property: string, value: number) {
  const m = /^material\.([^.]+)(?:\.([xyzwrgba]))?$/.exec(property);
  if (!m) return;
  const [, key, channel] = m;
  state.animated.add(key);
  if (!channel) {
    state.floats[key] = value;
    return;
  }
  const i = (key.endsWith("Color") ? "rgba" : "xyzw").indexOf(channel);
  if (i < 0) return;
  if (key.endsWith("_ST")) {
    const st = state.st[key.slice(0, -3)];
    if (st) (i < 2 ? st.scale : st.offset)[i % 2] = value;
  } else (state.colors[key] ??= [0, 0, 0, 0])[i] = value;
}

/** UnityEngine.Rendering.BlendMode -> three blend factor */
const BLEND: (THREE.BlendingDstFactor | THREE.BlendingSrcFactor | null)[] = [
  THREE.ZeroFactor, THREE.OneFactor, THREE.DstColorFactor, THREE.SrcColorFactor, THREE.OneMinusDstColorFactor,
  THREE.SrcAlphaFactor, THREE.OneMinusSrcColorFactor, THREE.DstAlphaFactor, THREE.OneMinusDstAlphaFactor,
  THREE.SrcAlphaSaturateFactor, THREE.OneMinusSrcAlphaFactor,
];

/**
 * The Brightness/Billboard shaders' vertex stage (shader/live's GLES programs): the quad rebuilt around the object's
 * origin in view space, so it faces the camera. f = how squarely the object's normal faces the camera (max(n·c, 0)).
 * - Billboard-Transparent: offset (x, _Axis ? y : z) × the object's x / y scale, × f with _Scale on; colour × f with
 *   _Alpha on; drawn _FloatMeshDist nearer in depth; collapsed while its additive colour (or alpha-blended alpha) is
 *   below .01
 * - Billboard-Add: offset (x, y) × f × _Scale, colour × f × _Scale; collapsed while its colour is below .01
 * Unity's object x is glTF's −x.
 */
/**
 * The billboard / RimDark programs' gate: collapsed (gl_Position 0) while additive with colour below .01, or
 * alpha-blended with alpha below .01 (`_BlendSrc` / `_BlendDst` 1|5 / 1, 5 / 10)
 */
const COLLAPSED = "!(BB_ADDITIVE ? max(diffuse.r, max(diffuse.g, diffuse.b)) >= 0.01 : BB_ALPHA_BLEND ? opacity >= 0.01 : true)";

const BILLBOARD_VERTEX = `
  vec3 bbCam = normalize((inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz);
  float bbFacing = dot(normal, normal) > 0.0 ? max(dot(bbCam, normal), 0.0) : 1.0; // (no normals: facing)
  vec4 bbCenter = viewMatrix * vec4(modelMatrix[3].xyz, 1.0);
#ifdef BB_ADD
  vec2 bbOffset = vec2(-position.x, position.y) * bbFacing * bbScale;
  vBbFade = vec4(vec3(bbScale * bbFacing), 1.0);
  bool bbShown = max(diffuse.r, max(diffuse.g, diffuse.b)) >= 0.01;
#else
  // (the y scale for both axes, as the program reads ObjectToWorld's first two columns)
  vec2 bbOffset = vec2(-position.x, mix(position.z, position.y, bbAxis)) * vec2(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz))
    * mix(1.0, bbFacing, bbScale);
  vBbFade = vec4(mix(1.0, bbFacing, bbAlpha));
  bool bbShown = !(${COLLAPSED});
#endif
  vec4 mvPosition = vec4(bbCenter.xyz + vec3(bbOffset, 0.0), 1.0);
  gl_Position = projectionMatrix * mvPosition;
#ifndef BB_ADD
  // _FloatMeshDist: nearer in clip depth by dist / (far − near)
  float bbNear = projectionMatrix[3][2] / (projectionMatrix[2][2] - 1.0), bbFar = projectionMatrix[3][2] / (projectionMatrix[2][2] + 1.0);
  gl_Position.z -= bbDist / (bbFar - bbNear);
#endif
  if (!bbShown) gl_Position = vec4(0.0);`;

/**
 * The Brightness/RimDark shaders (shader/live's GLES programs): colour × (n·v)³, v the direction to the camera in
 * object space (signed: back faces go negative); RimDark-Transparent also × `_ColorTex` (second UV set) and collapses
 * like the billboards at ~0 colour; RimDark-Add premultiplies its texture's alpha.
 */
const RIM_VERTEX = `
  vec3 rimView = normalize((inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz - transformed);
  float rimDot = dot(normal, rimView);
  vRim = dot(normal, normal) > 0.0 ? rimDot * rimDot * rimDot : 1.0; // (no normals: no falloff)
#ifdef RIM_TRANSPARENT
  if (${COLLAPSED}) gl_Position = vec4(0.0);
#endif`;

function billboardUniforms(def: MaterialDef, f: Record<string, number>) {
  return {
    bbScale: { value: f._Scale ?? (/Billboard-Add$/.test(def.shader) ? 1 : 0) }, bbAxis: { value: f._Axis ?? 0 },
    bbAlpha: { value: f._Alpha ?? 0 }, bbDist: { value: f._FloatMeshDist ?? 0 },
  };
}

/**
 * The water caustics overlay (the stage programs' _USE_OVERLAY_FLIPBOOK variant, on Stage/LightMap, -Reflection,
 * Brightness/LightMap and Brightness/ColorMap; pjsk.cleista.cc's mv-water-caustics.js plays its WaterCausticsProjector
 * curves): a flipbook frame tiled over the world's XZ plane (Unity axes), scrolled, premultiplied, × a mask from the
 * world normal's y (upper / lower opacity, threshold, falloff), × colour × opacity, faded out past fadeRadius from
 * the centre, added to the lit colour. One set of uniforms for the stage.
 */
const CAUSTIC_SHADERS = /\/(Stage\/LightMap|Stage\/LightMap-Reflection|Brightness\/LightMap|Brightness\/ColorMap)$/;
export const causticsUniforms = {
  causticTex: { value: null as THREE.Texture | null }, causticTime: { value: 0 }, causticFrames: { value: new THREE.Vector2(1, 1) },
  causticFps: { value: 0 }, causticColor: { value: new THREE.Vector4() }, causticOpacity: { value: 0 }, causticFadeRadius: { value: 0 },
  causticFadeFallOff: { value: 1 }, causticScale: { value: 0 }, causticScroll: { value: new THREE.Vector2() },
  causticMaskThreshold: { value: 0 }, causticMaskFallOff: { value: 0 }, causticUpper: { value: 0 }, causticLower: { value: 0 },
};
const CAUSTIC_VERTEX = `
  vCausticPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
  vCausticPos.x = -vCausticPos.x;
  // (a stage node's scale is uniform: the model matrix turns its normal; none: facing up)
  float causticNy = dot(normal, normal) > 0.0 ? normalize(mat3(modelMatrix) * normal).y : 1.0;
  float causticMask = clamp(abs(causticNy) * clamp((causticNy >= 0.0 ? causticUpper : 0.0) + (causticNy <= 0.0 ? causticLower : 0.0), 0.0, 1.0) - causticMaskThreshold, 0.0, 1.0);
  causticMask = clamp(causticMask / clamp(causticMaskFallOff + 0.001, 0.0, 1.0), 0.0, 1.0);
  vCausticMask = causticMask * causticMask * (3.0 - 2.0 * causticMask);`;
const CAUSTIC_FRAGMENT = `if (sekaiBright < 0.5) {
  vec2 d = vCausticPos.xz;
  vec2 uv = fract(d * causticScale - causticTime * causticScroll);
  float count = causticFrames.x * causticFrames.y;
  float p = (causticTime * causticFps + 1e-5) / count;
  float frame = floor(count * (p >= -p ? fract(abs(p)) : -fract(abs(p))));
  float row = floor(frame / causticFrames.x);
  uv = (uv + vec2(frame - causticFrames.x * row, causticFrames.y - row - 1.0)) / causticFrames;
  vec4 c = texture2D(causticTex, uv);
  vec3 add = c.rgb * c.a * vCausticMask * causticColor.rgb * causticColor.a * causticOpacity;
  float fade = clamp((length(d) - causticFadeRadius - causticFadeFallOff) / -causticFadeFallOff, 0.0, 1.0);
  outgoingLight += add * fade * fade * (3.0 - 2.0 * fade);
}`;

/**
 * The UV rotation of the LightMap and Default/Transparent programs: the main texture's uv (after _ST) turned by
 * _RotateTheta degrees about (_RotateOffset, _RotateOffset), in Unity's uv (v up; a WebP's map uv runs v down).
 */
const ROTATE_GLSL = `uniform vec2 sekaiRotate;
vec2 sekaiRotated(vec2 uv) {
#ifndef SEKAI_ROWS_UP
  uv.y = 1.0 - uv.y;
#endif
  float c = cos(sekaiRotate.x), s = sin(sekaiRotate.x);
  vec2 d = uv - sekaiRotate.y;
  uv = vec2(dot(d, vec2(c, s)), dot(d, vec2(-s, c))) + sekaiRotate.y;
#ifndef SEKAI_ROWS_UP
  uv.y = 1.0 - uv.y;
#endif
  return uv;
}
`;

/**
 * A Stage/LightMap-Reflection floor's `_USE_PLANAR_REFLECTION` program (shader/live's GLES3 program, 2026-12-22): its
 * material's water properties (WaterSurfaceController writes them on one renderer's copy, the water track), per
 * material copy (THREE.Material.clone copies userData as JSON: kept here instead).
 */
type PlanarFloor = Record<string, THREE.IUniform>;
const planarFloors = new WeakMap<THREE.Material, PlanarFloor>();

/**
 * The water track's properties (export_pjsk_mv_stage.py's WATER_FIELDS) -> a planar floor's uniform, and its part
 * (`x` / `y` of a vector) or `step` (the switches, which aren't eased between frames)
 */
const WATER_UNIFORMS: Record<string, [string, "x" | "y" | "step" | ""]> = {
  _WaterSurfaceTime: ["planarTime", ""], _Smoothness: ["planarSmoothness", ""], _DistortionPower: ["planarDistortionPower", ""],
  _DistortionDistance: ["planarDistortionDistance", ""], _MoveSpeedX: ["planarMoveSpeed", "x"], _MoveSpeedY: ["planarMoveSpeed", "y"],
  _NoiseTex_ST: ["planarNoiseST", ""], _NormalNoiseSize: ["planarNormalNoiseSize", ""], _NormalPower: ["planarNormalPower", ""],
  _Brightness: ["planarBrightness", ""], _LightDir: ["planarLightDir", ""], _UseSecondaryNormal: ["planarUseSecondary", "step"],
  _UsePolarUV: ["planarUsePolar", "step"], _CenterPos: ["planarCenterPos", ""], _RadialScale: ["planarRadialScale", ""],
  _RadialSpreadSpeed: ["planarRadialSpreadSpeed", ""], _RotationSpeed: ["planarRotationSpeed", ""],
  _PolarCenterMaskSize: ["planarMaskSize", ""], _PolarCenterMaskFade: ["planarMaskFade", ""],
};

function planarFloorUniforms(def: MaterialDef, reflection: THREE.IUniform): PlanarFloor {
  const f = def.floats ?? {}, c = def.colors ?? {}, tx = def.textures ?? {};
  const st = (k: string) => new THREE.Vector4(...(tx[k]?.scale ?? [1, 1]), ...(tx[k]?.offset ?? [0, 0]));
  const v2 = (k: string, d: number[]) => new THREE.Vector2(c[k]?.[0] ?? d[0], c[k]?.[1] ?? d[1]);
  return {
    planarReflectionTex: reflection, planarMainST: { value: st("_MainTex") },
    planarNoiseTex: { value: null }, planarNoiseST: { value: st("_NoiseTex") }, planarNoiseRowsUp: { value: 0 },
    planarSecondaryTex: { value: null }, planarSecondaryST: { value: st("_SecondaryNormalTex") }, planarSecondaryRowsUp: { value: 0 },
    planarReflectionMode: { value: f._ReflectionMode ?? 0 }, planarSmoothness: { value: f._Smoothness ?? 0 },
    planarDistortionPower: { value: f._DistortionPower ?? 0 }, planarDistortionDistance: { value: f._DistortionDistance ?? 1 },
    planarMoveSpeed: { value: new THREE.Vector2(f._MoveSpeedX ?? 0, f._MoveSpeedY ?? 0) },
    planarNormalNoiseSize: { value: v2("_NormalNoiseSize", [1, 1]) }, planarNormalPower: { value: f._NormalPower ?? 0 },
    planarBrightness: { value: f._Brightness ?? 0 },
    planarLightDir: { value: new THREE.Vector3(c._LightDir?.[0] ?? 0, c._LightDir?.[1] ?? 0, c._LightDir?.[2] ?? 0) },
    planarUseSecondary: { value: f._UseSecondaryNormal ?? 0 }, planarUsePolar: { value: f._UsePolarUV ?? 0 },
    planarCenterPos: { value: v2("_CenterPos", [0, 0]) }, planarRadialScale: { value: f._RadialScale ?? 0 },
    planarRadialSpreadSpeed: { value: f._RadialSpreadSpeed ?? 0 }, planarRotationSpeed: { value: f._RotationSpeed ?? 0 },
    planarMaskSize: { value: f._PolarCenterMaskSize ?? 0 }, planarMaskFade: { value: f._PolarCenterMaskFade ?? 1 },
    planarTime: { value: f._WaterSurfaceTime ?? 0 },
  };
}

/** a material copy's own uniforms (the reflection texture shared) */
function clonePlanarFloor(u: PlanarFloor): PlanarFloor {
  return Object.fromEntries(Object.entries(u).map(([k, x]) => [k, k === "planarReflectionTex" ? x : { value: x.value?.clone && !(x.value instanceof THREE.Texture) ? x.value.clone() : x.value }]));
}

const PLANAR_VERTEX_DECL = `attribute vec4 planarTangent;
uniform vec4 planarMainST;
varying vec4 vPlanarClip;
varying vec3 vPlanarWorld, vPlanarN, vPlanarT, vPlanarB;
varying vec2 vPlanarUv, vPlanarW2o;
`;
/**
 * vs_TEXCOORD0 the clip position; 4 the world position; 1 uv0 × _MainTex_ST (Unity's v); 9 / 10 / 11 the world normal,
 * tangent and bitangent (cross(n, t) × t.w); WorldToObject[3] for the polar centre. In three's axes: Unity's are x
 * negated (dot products and lengths keep), glTF's v is 1 − v, and Unity's bitangent (+v) is three's −(+v) direction.
 */
const PLANAR_VERTEX = `
  vPlanarClip = gl_Position;
  vPlanarWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
  vPlanarUv = vec2(uv.x, 1.0 - uv.y) * planarMainST.xy + planarMainST.zw;
  vPlanarW2o = inverse(modelMatrix)[3].xz;
  vPlanarN = normalize(transpose(inverse(mat3(modelMatrix))) * normal);
  vec3 planarT = mat3(modelMatrix) * planarTangent.xyz;
  vPlanarT = dot(planarT, planarT) > 0.0 ? normalize(planarT) : vec3(0.0); // (no tangents: none, as Unity's normalize of 0)
  vPlanarB = -cross(vPlanarN, vPlanarT) * planarTangent.w * (determinant(mat3(modelMatrix)) < 0.0 ? -1.0 : 1.0);`;
const PLANAR_FRAGMENT_DECL = `uniform sampler2D planarReflectionTex, planarNoiseTex, planarSecondaryTex;
uniform vec4 planarNoiseST, planarSecondaryST;
uniform float planarNoiseRowsUp, planarSecondaryRowsUp, planarReflectionMode, planarSmoothness, planarDistortionPower, planarDistortionDistance,
  planarNormalPower, planarBrightness, planarUseSecondary, planarUsePolar, planarRadialScale, planarRadialSpreadSpeed, planarRotationSpeed,
  planarMaskSize, planarMaskFade, planarTime;
uniform vec2 planarMoveSpeed, planarNormalNoiseSize, planarCenterPos;
uniform vec3 planarLightDir;
varying vec4 vPlanarClip;
varying vec3 vPlanarWorld, vPlanarN, vPlanarT, vPlanarB;
varying vec2 vPlanarUv, vPlanarW2o;
float planarNoise(vec2 uv) { return texture2D(planarNoiseTex, vec2(uv.x, planarNoiseRowsUp > 0.5 ? uv.y : 1.0 - uv.y)).x; }
`;
/**
 * After the light and fog: the water noise (the screen position × _NoiseTex_ST, scrolled by _MoveSpeed × time), its
 * normal from two more taps (_NormalNoiseSize) or _SecondaryNormalTex on the main uv, or both from polar coordinates
 * round the object's origin + _CenterPos (_UsePolarUV: radius × _RadialScale × .2, angle / 6.28, spread and turned by
 * time, faded in from _PolarCenterMaskSize over _PolarCenterMaskFade); its strength falls off with the pixels per metre
 * of camera distance up the screen (1 / dFdy, over _DistortionDistance). The reflection at the screen position pushed
 * by (noise × 2 − 1) × _DistortionPower × _ReflectionMode × .1 (across, and up with the polar uv; .01 down far off) is
 * mixed in by _Smoothness, then × saturate(n·_LightDir × .5 + _Brightness + .5) where _ReflectionMode is on.
 * The program reads y = 1.5 − ½·y_ndc·_ProjectionParams.x: with x = 1 that lies wholly past the clamped target's top edge
 * (its top row everywhere), so the program only works with Unity's flipped projection, x = −1 (the game's camera target
 * on Metal and Vulkan): 1.5 + ½·y_ndc, the floor's own screen position one texture up (read here at y − 1; and at
 * 1 − x: the mirrored camera's picture is turned, planarReflection.ts). Its .01 then goes down the
 * screen, into the floor: read up instead (as with x = 1), the floor's far edge took the empty target past the mirror's
 * stencil, a dark line at Henceforth's [0484] horizon that its official video doesn't have (2026-12-22).
 */
const PLANAR_FRAGMENT = `{
  vec2 ndc = vPlanarClip.xy / vPlanarClip.w;
  vec2 suv = vec2(ndc.x * 0.5 + 0.5, 1.5 + ndc.y * 0.5);
  vec2 wo = vec2(vPlanarWorld.x + vPlanarW2o.x, -(vPlanarWorld.z + vPlanarW2o.y)); // (−world − WorldToObject[3]).xz
  float pxPerM = 1.0 / dFdy(length(vPlanarWorld.xz - cameraPosition.xz));
  float fall = clamp(pxPerM / planarDistortionDistance, 0.0, 1.0);
  float far = clamp(1.0 - 2.0 * pxPerM, 0.0, 1.0);
  vec2 scroll = planarTime * planarMoveSpeed;
  float wave = planarNoise(suv * planarNoiseST.xy + planarNoiseST.zw + scroll);
  vec2 nuv = suv * planarNormalNoiseSize + scroll;
  vec3 n = vec3(planarNoise(nuv), planarNoise(nuv + 0.1), 1.0);
  vec2 suv2 = (scroll + vPlanarUv) * planarSecondaryST.xy + planarSecondaryST.zw;
  n = mix(n, texture2D(planarSecondaryTex, vec2(suv2.x, planarSecondaryRowsUp > 0.5 ? suv2.y : 1.0 - suv2.y)).xyz, planarUseSecondary);
  vec2 p = wo + planarCenterPos;
  float r = length(p);
  vec2 puv = vec2(2.0 * r * (planarRadialScale * 0.1), atan(p.x, p.y) * 0.159235656) + planarTime * vec2(planarRadialSpreadSpeed, planarRotationSpeed);
  float pw = planarNoise(puv);
  wave = mix(wave, pw, planarUsePolar);
  n = mix(n, vec3(pw, planarNoise(puv + 0.1), 1.0), planarUsePolar);
  float m = clamp((r - planarMaskSize) / planarMaskFade, 0.0, 1.0);
  float mask = planarUsePolar * (m * m * (3.0 - 2.0 * m) - 1.0) + 1.0;
  vec3 tn = n * 2.0 - 1.0;
  tn.xy *= fall * planarNormalPower * mask;
  vec3 wn = normalize(tn.x * vPlanarT + tn.y * vPlanarB + tn.z * vPlanarN);
  float d = fall * mask * (wave * 2.0 - 1.0) * planarReflectionMode * planarDistortionPower * 0.1;
  vec2 ruv = vec2(suv.x + d, planarUsePolar * d + suv.y - far * 0.01);
  outgoingLight = mix(outgoingLight, texture2D(planarReflectionTex, vec2(1.0 - ruv.x, ruv.y - 1.0)).rgb, planarSmoothness);
  float lit = clamp(dot(wn, vec3(-planarLightDir.x, planarLightDir.yz)) * 0.5 + planarBrightness + 0.5, 0.0, 1.0);
  outgoingLight *= planarReflectionMode * (lit - 1.0) + 1.0;
}`;

function stageMaterial(def: MaterialDef, caustics = false, planar: THREE.IUniform | "opaque" | null = null, rotating = false): THREE.MeshBasicMaterial {
  const color = drawnColor(def, baseState(def));
  const src = def.blend?.src !== undefined ? BLEND[def.blend.src] : null;
  const dst = def.blend?.dst !== undefined ? BLEND[def.blend.dst] : null;
  const custom = src !== null && dst !== null && !(src === THREE.OneFactor && dst === THREE.ZeroFactor);
  const additive = def.additive === true;
  const opacity = Math.min(1, Math.max(0, color[3] ?? 1));
  const transparent = def.transparent === true || additive || opacity < 1 || custom;
  const m = new THREE.MeshBasicMaterial({
    color: new THREE.Color().setRGB(color[0], color[1], color[2], THREE.LinearSRGBColorSpace),
    opacity,
    transparent,
    alphaTest: def.alphaTest ?? 0,
    side: def.side === "double" ? THREE.DoubleSide : def.side === "back" ? THREE.BackSide : THREE.FrontSide,
    depthWrite: def.depthWrite ?? !transparent,
    depthTest: def.depthTest !== false,
    lightMapIntensity: Math.PI,
  });
  if (custom) {
    m.blending = THREE.CustomBlending;
    m.blendSrc = src as THREE.BlendingSrcFactor;
    m.blendDst = dst as THREE.BlendingDstFactor;
    const sa = def.blend?.srcAlpha !== undefined ? BLEND[def.blend.srcAlpha] : null;
    const da = def.blend?.dstAlpha !== undefined ? BLEND[def.blend.dstAlpha] : null;
    if (sa) m.blendSrcAlpha = sa as THREE.BlendingSrcFactor;
    if (da) m.blendDstAlpha = da as THREE.BlendingDstFactor;
  } else if (additive) m.blending = THREE.AdditiveBlending;
  m.toneMapped = false;
  m.name = def.name;
  m.userData.def = def;
  // (built-in Standard and the game's copy Sandbox/Standard: their passes are ForwardBase / ForwardAdd / Deferred, which
  // URP never draws (its error shader only in development builds): the Maya default lambert1 on 0001's, 0076's and
  // 0077's stages shows nothing in the game)
  if (/^(Sandbox\/)?Standard$/.test(def.shader)) m.visible = false;
  // gamma space, like the game: no linear -> sRGB conversion of the (raw) product; then the shader's own light
  const kind = lightKind(def.shader);
  m.userData.intensity = { value: def.floats?._Intensity ?? 1 };
  // the brightness target (brightnessScale), everything else black
  const bs = brightnessScale(def.shader);
  const brightFactor = `${bs.intensity ? "sekaiIntensity" : "1.0"} * ${bs.half ? "0.5" : "1.0"}`;
  // (the Brightness shaders, and Particle/Uber-Transparent with BRIGHTNESS; the other glow-lit ones write black there)
  const blooms = /\/Brightness\/|Uber-Brightness$/.test(def.shader) || (/Uber-Transparent$/.test(def.shader) && !!def.keywords?.includes("BRIGHTNESS"));
  const bright = blooms ? `outgoingLight *= ${brightFactor}; diffuseColor.a *= ${brightFactor};` : "outgoingLight = vec3(0.0);";
  const billboard = /\/Brightness\/Billboard-(Add|Transparent)$/.exec(def.shader)?.[1];
  const rim = /\/Brightness\/RimDark-(Add|Transparent)$/.exec(def.shader)?.[1];
  const f = def.floats ?? {};
  if (billboard) {
    // per material copy (userData is copied by clone), written from the animated floats (writeMaterial)
    m.userData.billboard = billboardUniforms(def, f);
    m.side = THREE.DoubleSide; // the rebuilt quad's winding isn't the authored mesh's
  }
  const blendSrc = def.blend?.src ?? f._BlendSrc, blendDst = def.blend?.dst ?? f._BlendDst;
  const bbDefines =
    billboard === "Add"
      ? "#define BB_ADD\n"
      : `#define BB_ADDITIVE ${(blendSrc === 1 || blendSrc === 5) && blendDst === 1}\n#define BB_ALPHA_BLEND ${blendSrc === 5 && blendDst === 10}\n`;
  const rimDefines = rim === "Transparent" ? `#define RIM_TRANSPARENT\n${bbDefines}uniform vec3 diffuse;\nuniform float opacity;\n` : "";
  if (rim === "Add" && !custom) {
    // the program premultiplies its texture's alpha for One / One
    m.blending = THREE.CustomBlending;
    m.blendSrc = THREE.OneFactor;
    m.blendDst = THREE.OneFactor;
  }
  const caustic = caustics && CAUSTIC_SHADERS.test(def.shader);
  // a reflective floor (Stage/LightMap-Reflection): its alpha is _SubTex's (the alphaMap, third UV set), which lets the
  // dancers' mirrored draws show through; the planar variant's (enablePlanarReflection: StageNode.OnLoad turns the
  // global keyword on) is opaque, the mirrored camera's picture mixed in (PLANAR_FRAGMENT); a stage exported before
  // 2026-12-22 (no `planarReflection` data) keeps it opaque and plain ("opaque")
  const reflective = /\/Stage\/LightMap-Reflection$/.test(def.shader) ? (planar === "opaque" ? "opaque" : planar ? "planar" : "alpha") : null;
  if (reflective === "planar") planarFloors.set(m, planarFloorUniforms(def, planar as THREE.IUniform));
  const fog = fogKind(def.shader, def.keywords);
  // (the UV rotation where the material turns, or a clip turns one in this stage)
  const rotate = "_RotateTheta" in (def.floats ?? {}) && (rotating || !!def.floats?._RotateTheta);
  if (rotate) m.userData.rotate = { value: new THREE.Vector2(((def.floats?._RotateTheta ?? 0) * Math.PI) / 180, def.floats?._RotateOffset ?? 0) };
  // Brightness/Add's program premultiplies its texture's alpha (as the effects' copy of it, MvEffects): a light shaft's
  // texture is its colour everywhere and the shaft in its alpha (0344's tex_BG_A_stage_03), a solid panel without it
  const premultiply = /\/Brightness\/Add$/.test(def.shader);
  // CameraProp/Transparent: rgba × its alpha (texture × _Color, then × .w)
  const alphaSquared = /\/CameraProp\/Transparent$/.test(def.shader);
  // Stage/LightMap-Emission: + (1 − saturate((light × all-light − _LightIntensityMin) / (max − min))) × _EmissionTex on the
  // main uv, after the light: windows and signs that glow as the lights go down (17 materials, 6 MVs)
  const emissive = /\/Stage\/LightMap-Emission$/.test(def.shader) && !!def.textures?._EmissionTex;
  if (emissive) {
    m.userData.emission = {
      emissionMap: { value: null as THREE.Texture | null },
      emissionRange: { value: new THREE.Vector2(def.floats?._LightIntensityMin ?? 0, def.floats?._LightIntensityMax ?? 1) },
    };
  }
  if (premultiply && !custom) {
    // the premultiplied colour adds One / One (three's AdditiveBlending would weigh it by alpha again)
    m.blending = THREE.CustomBlending;
    m.blendSrc = THREE.OneFactor;
    m.blendDst = THREE.OneFactor;
  }
  m.onBeforeCompile = function (this: THREE.Material, shader) {
    Object.assign(shader.uniforms, stageLight, { sekaiIntensity: this.userData.intensity });
    if (caustic) {
      Object.assign(shader.uniforms, causticsUniforms);
      const decl = "uniform float causticMaskThreshold, causticMaskFallOff, causticUpper, causticLower;\nvarying vec3 vCausticPos;\nvarying float vCausticMask;\n";
      shader.vertexShader = shader.vertexShader
        .replace("void main() {", `${decl}void main() {`)
        .replace("#include <project_vertex>", `#include <project_vertex>\n${CAUSTIC_VERTEX}`);
      shader.fragmentShader = shader.fragmentShader
        .replace("void main() {", "uniform sampler2D causticTex;\nuniform float causticTime, causticFps, causticOpacity, causticFadeRadius, causticFadeFallOff, causticScale;\nuniform vec2 causticFrames, causticScroll;\nuniform vec4 causticColor;\nvarying vec3 vCausticPos;\nvarying float vCausticMask;\nvoid main() {");
    }
    shader.fragmentShader = shader.fragmentShader
      .replace("void main() {", "uniform vec3 sekaiAmbient;\nuniform float sekaiLight, sekaiGlow, sekaiAll, sekaiBright, sekaiIntensity;\nvoid main() {")
      .replace("#include <opaque_fragment>", `${LIGHT_GLSL[kind]}\n${fog ? FOG_GLSL.fragment(fog, "outgoingLight", "diffuseColor.a") : ""}\n${reflective === "planar" ? PLANAR_FRAGMENT : ""}\nif (sekaiBright > 0.5) { ${bright} }\n#include <opaque_fragment>`)
      .replace("#include <colorspace_fragment>", "");
    if (fog) {
      shader.vertexShader = shader.vertexShader
        .replace("void main() {", `${FOG_GLSL.vertexDecl}void main() {`)
        .replace("#include <fog_vertex>", `#include <fog_vertex>\n${FOG_GLSL.vertex}`);
      shader.fragmentShader = shader.fragmentShader.replace("void main() {", `${FOG_GLSL.fragmentDecl}void main() {`);
    }
    // the caustics onto the lit colour (the program adds them after its light and fog; not into the bloom target)
    if (caustic) shader.fragmentShader = shader.fragmentShader.replace("if (sekaiBright > 0.5)", `${CAUSTIC_FRAGMENT}\nif (sekaiBright > 0.5)`);
    if (premultiply) shader.fragmentShader = shader.fragmentShader.replace("#include <map_fragment>", "#include <map_fragment>\ndiffuseColor.rgb *= diffuseColor.a;");
    if (alphaSquared) shader.fragmentShader = shader.fragmentShader.replace("#include <map_fragment>", "#include <map_fragment>\ndiffuseColor *= diffuseColor.a;");
    if (emissive) {
      Object.assign(shader.uniforms, this.userData.emission);
      shader.fragmentShader = shader.fragmentShader
        .replace("void main() {", "uniform sampler2D emissionMap;\nuniform vec2 emissionRange;\nvoid main() {")
        .replace(
          "if (sekaiBright > 0.5)",
          `{
            float dim = 1.0 - clamp((sekaiLight * sekaiAll - emissionRange.x) / (emissionRange.y - emissionRange.x), 0.0, 1.0);
            #ifdef USE_MAP
            vec4 emission = texture2D(emissionMap, vMapUv);
            #else
            vec4 emission = vec4(0.0);
            #endif
            outgoingLight += dim * emission.rgb;
            diffuseColor.a += dim * emission.a;
          }
          if (sekaiBright > 0.5)`,
        );
    }
    if (rotate) {
      shader.uniforms.sekaiRotate = this.userData.rotate;
      shader.fragmentShader = shader.fragmentShader
        .replace("void main() {", `${(this as THREE.MeshBasicMaterial).map?.userData.unityRows ? "#define SEKAI_ROWS_UP\n" : ""}${ROTATE_GLSL}void main() {`)
        .replace("#include <map_fragment>", "#ifdef USE_MAP\nvec2 sekaiRotUv = sekaiRotated(vMapUv);\n#define vMapUv sekaiRotUv\n#endif\n#include <map_fragment>\n#undef vMapUv");
    }
    if (reflective) {
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <alphamap_fragment>",
        reflective === "alpha" ? "#ifdef USE_ALPHAMAP\ndiffuseColor.a = texture2D(alphaMap, vAlphaMapUv).a;\n#endif" : "diffuseColor.a = 1.0;",
      );
    }
    if (reflective === "planar") {
      Object.assign(shader.uniforms, planarFloors.get(this));
      shader.vertexShader = shader.vertexShader
        .replace("void main() {", `${PLANAR_VERTEX_DECL}void main() {`)
        .replace("#include <project_vertex>", `#include <project_vertex>\n${PLANAR_VERTEX}`);
      // (saturated after the caustics, which the program adds after the reflection)
      shader.fragmentShader = shader.fragmentShader
        .replace("void main() {", `${PLANAR_FRAGMENT_DECL}void main() {`)
        .replace("if (sekaiBright > 0.5)", "outgoingLight = clamp(outgoingLight, 0.0, 1.0);\nif (sekaiBright > 0.5)");
    }
    if (billboard) {
      Object.assign(shader.uniforms, this.userData.billboard);
      shader.vertexShader = shader.vertexShader
        .replace("void main() {", `${bbDefines}uniform vec3 diffuse;\nuniform float opacity, bbScale, bbAxis, bbAlpha, bbDist;\nvarying vec4 vBbFade;\nvoid main() {`)
        .replace("#include <project_vertex>", BILLBOARD_VERTEX);
      shader.fragmentShader = shader.fragmentShader
        .replace("void main() {", "varying vec4 vBbFade;\nvoid main() {")
        .replace("#include <map_fragment>", "#include <map_fragment>\ndiffuseColor *= vBbFade;");
    }
    if (rim) {
      shader.vertexShader = shader.vertexShader
        .replace("void main() {", `${rimDefines}varying float vRim;\nvoid main() {`)
        .replace("#include <project_vertex>", `#include <project_vertex>\n${RIM_VERTEX}`);
      shader.fragmentShader = shader.fragmentShader
        .replace("void main() {", "varying float vRim;\nvoid main() {")
        .replace(
          "#include <map_fragment>",
          `#include <map_fragment>\n${rim === "Add" ? "diffuseColor.rgb *= diffuseColor.a;\n" : "#ifdef USE_LIGHTMAP\ndiffuseColor.a *= texture2D(lightMap, vLightMapUv).a; // _ColorTex's alpha too\n#endif\n"}diffuseColor *= vRim;`,
        );
    }
  };
  m.customProgramCacheKey = () => `pjsk-stage-gamma-${kind}-fog${fog}-bright${+bs.intensity}${+bs.half}${billboard ? `-bb-${billboard}-${bbDefines}` : ""}${rim ? `-rim-${rim}-${rimDefines}` : ""}${caustic ? "-caustics" : ""}${premultiply ? "-premultiply" : ""}${reflective ? `-floor-${reflective}` : ""}${rotate ? `-rotate${m.map?.userData.unityRows ? "-up" : ""}` : ""}${alphaSquared ? "-alpha2" : ""}${emissive ? "-emission" : ""}`;
  return m;
}

/**
 * Unity _ST (scale, offset) -> three's texture transform for a glTF (v-flipped) UV: t = 1 − (v_unity·s + o) for a
 * top-down image (WebP), t = v_unity·s + o for Unity's bottom-up rows (the KTX2, userData.unityRows).
 */
function applyTransform(tex: THREE.Texture, spec: TextureSpec) {
  const s = spec.scale ?? [1, 1];
  const o = spec.offset ?? [0, 0];
  if (tex.userData.unityRows) {
    tex.repeat.set(s[0], -s[1]);
    tex.offset.set(o[0], s[1] + o[1]);
  } else {
    tex.repeat.set(s[0], s[1]);
    tex.offset.set(o[0], 1 - s[1] - o[1]);
  }
}

interface NodeState {
  node: THREE.Object3D;
  /** its own meshes (renderer enabled applies to them, active to the node and everything under it) */
  meshes: THREE.Mesh[];
  rest: { p: THREE.Vector3; q: THREE.Quaternion; s: THREE.Vector3 };
  active: boolean;
  renderer: boolean;
  activeNow: boolean;
  rendererNow: boolean;
}

export interface MvEnvironment {
  root: THREE.Object3D;
  /**
   * Pose the stage for song time t (and the camera decoration for `camera`, shown with the MV camera only);
   * returns the members' light direction (to the light) if the MV sets one.
   */
  update(t: number, camera?: THREE.PerspectiveCamera, mvCamera?: boolean): THREE.Vector3 | null;
  /**
   * Character n's light at t (Character<n>AmbientLight: its ambient colour, and intensity × the all-light
   * intensity), after update(t); neutral (.5 grey, 1) where the MV has none. With its outline tracks, the outline
   * colour and blending; with Character<n>RimLight tracks, the rim light (direction in three world space).
   */
  characterLight(n: number, t: number, insert?: boolean): CharacterLight;
  /** whether a monitor ever shows the sub camera (Sekai monitor imageType 1), the stage's or an adopted effect's */
  readonly hasSubMonitors: boolean;
  /**
   * An effect prefab's LiveMonitors (MvEffects' `monitors`): their meshes drawn with the stage's Monitor material and fed
   * like the stage's own (the camera pictures by imageType); `from` the effects folder their textures are in.
   */
  adoptMonitors(list: AdoptedMonitor[], from: string): Promise<void>;
  /**
   * Whether a monitor on screen shows the main camera now (imageType 0; ask after drawing the frame): the finished
   * frame is then copied for it (setMainFeed)
   */
  wantsMainFeed: boolean;
  /**
   * The camera decoration (on the MV camera), drawn after the post effects by default (post.json
   * `cameraDecorationBoundary`: the game's layer-29 pass after post unless EnablePostEffectToCameraDecoration says
   * before)
   */
  decoration: THREE.Object3D | null;
  /** The nodes that copy the sub camera's pose (CopyTransform of subCam), once it's posed for the frame (after update). */
  followSubCamera(camera: THREE.Camera): void;
  /**
   * A node's world matrix at song time t from the stage's transform tracks alone (no scene change): where an effect on it
   * was at a past time (MvEffects' world-space particles). CopyTransform and LookAt aren't in it.
   */
  nodeWorldAt(node: THREE.Object3D, t: number, out: THREE.Matrix4): THREE.Matrix4;
  /** whether a stage transform track moves the node or one above it (nodeWorldAt then differs from now's) */
  nodeMoves(node: THREE.Object3D): boolean;
  /** Put the sub camera's frame (a render target's texture, `aspect` its width / height) on those monitors. */
  setSubFeed(texture: THREE.Texture | null, aspect?: number): void;
  /** whether a monitor shows the sub camera now and is on screen (ask after update): only then is the feed drawn */
  wantsSubFeed: boolean;
  /**
   * the stage's planar reflection (stageInfo.enablePlanarReflection, 10 MVs): the game draws no mirrored dancers then
   * (SekaiOpaqueReflectionRendererFeature skips them) but a mirrored camera's picture on the floor (renderPlanarReflection)
   */
  planarReflection: boolean;
  /** stageInfo.enableEffectDistortion: the effects' distortion passes move the frame (EffectDistortionManager) */
  effectDistortion: boolean;
  /** stageInfo.penlightInfo.id: the crowd's penlights (penlights.ts), 1000 for none */
  penlightId: number;
  /** this stage's meshes the planar reflection draws (planarReflection.ts's casterKind: stage LightMap and monitors, props) */
  casters: CasterSet[];
  /**
   * Draw the planar reflection for `camera` before the frame (with planarReflection; after update and cameraPass): this
   * stage's casters and `more` (the dancers, the props), `t` the song time (the colour blend)
   */
  renderPlanarReflection(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, more: CasterSet[], t: number): void;
  /** whether the stage has a reflective floor (Stage/LightMap-Reflection, not planar): only then are the dancers' mirrored
   * draws worth drawing (under an opaque floor the game's are hidden too) */
  reflectiveFloor: boolean;
  /**
   * Draw for the main camera (false), the sub camera (true), or restore (null): StageObjDrawCameraSelect's nodes
   * hidden from the cameras that don't draw them now (after update)
   */
  cameraPass(sub: boolean | null, camera?: THREE.Camera): void;
  /** the height fog volume (heightFog.ts), drawn by the post effects over the scene */
  heightFog: HeightFog | null;
  /** the lens flares (lensFlares.ts), drawn by the post effects over the scene */
  lensFlares: LensFlares | null;
  /** Put the main camera's last finished frame (a copy of the canvas) on the imageType 0 monitors. */
  setMainFeed(texture: THREE.Texture | null): void;
  /** the props' export's list of props (an items/ export only) */
  items: unknown[] | null;
  /** the camera rigs' CameraAdjustment tracks (empty in stages exported before 2026-12-21) */
  cameraAdjustment: Track[];
  dispose(): void;
}

export interface CharacterRim {
  color: number[];
  shadowColor: number[];
  useShadowColor: boolean;
  /** the rim light's forward (three world space) */
  dir: THREE.Vector3;
  range: number;
  lightInfluence: number;
  edgeSmoothness: number;
  shadowSharpness: number;
  /**
   * how much of the rim goes into the bloom's source: SekaiCharacterRimLight.emission, which Update (RVA 0x5616A60)
   * packs as _SekaiRimLightFactor.y, the toon program's SV_Target2 = lit colour × _ValueTex.g + rim × that
   */
  emission: number;
}
export interface CharacterLight {
  ambient: [number, number, number];
  intensity: number;
  outline: { color: number[]; blending: number } | null;
  rim: CharacterRim | null;
}

/** stage.json `monitors`: the stage's Sekai monitor components, the parts read here */
interface MonitorDef {
  node: string;
  enabled?: boolean;
  imageType: number;
  materialSlots?: { slot: number; material: string }[];
  controlTracks?: number[];
  controls?: MonitorControls;
}
type Rgba = { r: number; g: number; b: number; a: number };
interface MonitorControls {
  time?: number;
  imageType?: number;
  tileX?: number;
  tileY?: number;
  fps?: number;
  brightness?: number;
  fade?: number;
  fadeColor?: Rgba;
  baseColor?: Rgba;
  overrideIntensity?: number;
  intensity?: number;
}


/**
 * A monitor's own additions to the stage shader (pjsk.cleista.cc's installDetailShader for Brightness/Monitor): the
 * `_SubTex` dot screen (second UV set, its _ST) multiplied in, fading towards none with the distance (×.05, at most
 * .75); (picture − base) × brightness + base; after the glow, a fade to the fade colour.
 */
function monitorShader(mat: THREE.MeshBasicMaterial, uniforms: Record<string, THREE.IUniform>, dots: boolean, bg = false) {
  const stage = mat.onBeforeCompile;
  mat.onBeforeCompile = function (this: THREE.Material, shader, renderer) {
    stage.call(this, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("void main() {", `${dots ? "attribute vec2 monitorUv;\nuniform mat3 monitorDotMatrix;\nvarying vec2 vMonitorDotUv;\n" : ""}${bg ? "attribute vec2 monitorBgUv;\nuniform mat3 monitorBgMatrix;\nvarying vec2 vMonitorBgUv;\n" : ""}varying float vMonitorDepth;\nvoid main() {`)
      .replace("#include <project_vertex>", `#include <project_vertex>\nvMonitorDepth = gl_Position.z;${dots ? "\nvMonitorDotUv = (monitorDotMatrix * vec3(monitorUv, 1.0)).xy;" : ""}${bg ? "\nvMonitorBgUv = (monitorBgMatrix * vec3(monitorBgUv, 1.0)).xy;" : ""}`);
    shader.fragmentShader = shader.fragmentShader
      .replace("void main() {", `${dots ? "uniform sampler2D monitorDots;\nvarying vec2 vMonitorDotUv;\n" : ""}${bg ? "uniform sampler2D monitorBg;\nvarying vec2 vMonitorBgUv;\n" : ""}uniform vec3 monitorBase, monitorFadeColor;\nuniform float monitorBrightness, monitorFade;\nvarying float vMonitorDepth;\nvoid main() {`)
      .replace("#include <map_fragment>", `#include <map_fragment>
        ${bg ? "#ifdef USE_MAP\ndiffuseColor.rgb = mix(texture2D(monitorBg, vMonitorBgUv).rgb, diffuseColor.rgb, sampledDiffuseColor.a);\n#endif" : ""}
        ${dots ? "diffuseColor.rgb *= mix(texture2D(monitorDots, vMonitorDotUv).rgb, vec3(1.0), min(max((vMonitorDepth + .01) / 1000.01 * 1000.0, 0.0) * .05, .75));" : ""}
        diffuseColor.rgb = mix(monitorBase, diffuseColor.rgb, monitorBrightness);`)
      .replace("if (sekaiBright > 0.5)", "outgoingLight = mix(outgoingLight, monitorFadeColor, clamp(monitorFade, 0.0, 1.0));\nif (sekaiBright > 0.5)");
  };
  const key = mat.customProgramCacheKey();
  mat.customProgramCacheKey = () => `${key}-monitor${dots ? "-dots" : ""}${bg ? "-bg" : ""}`;
  mat.needsUpdate = true;
}

/** The numbers an imageType track can take (its values or channel values). */
function trackNumbers(tr: Track): number[] {
  const out: number[] = [];
  for (const v of tr.values ?? []) if (typeof v === "number") out.push(v);
  for (const c of tr.channels ?? []) out.push(...c.values);
  return out;
}

/** An effect prefab's LiveMonitor renderer (MvEffects): its mesh, the material slot (null: its only one), the material. */
export interface AdoptedMonitor {
  mesh: THREE.Mesh;
  slot: number | null;
  def: MaterialDef;
  imageType: number;
  controls: MonitorControls;
  /** the imageTypes its effect clips switch it to (the feeds it may need) */
  modes?: number[];
}

export async function loadMvEnvironment(base: string, signal?: AbortSignal): Promise<MvEnvironment | null> {
  const r = await fetch(`${base}/stage.json`, { signal });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`stage.json: HTTP ${r.status}`);
  const data = (await r.json()) as StageJson;
  if (data.format !== "pjsk-3d-stage/1") throw new Error(`stage.json: unknown format ${data.format}`);
  holdHandedOverTracks(data.tracks);
  // the character light components' authored defaults (Cleista's render-controls.json, beside stage/)
  const renderControls = (await fetch(`${base}/../render-controls.json`, { signal })
    .then((x) => (x.ok ? x.json() : null))
    .catch(() => null)) as { lightControllers?: { target: string; class: string; defaults?: Record<string, unknown> }[] } | null;
  const componentDefaults = new Map((renderControls?.lightControllers ?? []).map((c) => [c.target, c.defaults ?? {}]));

  const loader = new GLTFLoader().setResourcePath(`${base}/`);
  // the GLB's own images for materials stage.json replaces aren't needed
  loader.register((parser: GLTFParser) => {
    const json = parser.json as { materials?: { name?: string }[] };
    const skip = new Set<number>();
    const keep = new Set<number>();
    const collect = (v: unknown, out: Set<number>) => {
      if (!v || typeof v !== "object") return;
      for (const [k, c] of Object.entries(v as Record<string, unknown>)) {
        if (/texture$/i.test(k) && c && typeof c === "object" && Number.isInteger((c as { index?: number }).index)) out.add((c as { index: number }).index);
        collect(c, out);
      }
    };
    for (const m of json.materials ?? []) collect(m, data.materials[m.name ?? ""] ? skip : keep);
    for (const i of keep) skip.delete(i);
    const load = parser.loadTextureImage.bind(parser);
    parser.loadTextureImage = (ti: number, si: number, l: THREE.Loader) => (skip.has(ti) ? Promise.resolve(null as unknown as THREE.Texture) : load(ti, si, l));
    return { name: "pjsk_skip_replaced_textures" };
  });
  const gltf = await loader.loadAsync(`${base}/stage.glb`);
  const root = gltf.scene;
  root.name = "mv-stage";

  const textures = new Set<THREE.Texture>();
  const texLoader = new THREE.TextureLoader();
  // the water caustics (its flipbook: Unity rows, as TextureLoader's flipY gives)
  const wc = data.waterCaustics;
  const planarReflection = !!data.stageInfo?.enablePlanarReflection;
  // a clip turns a texture somewhere in this stage (おどりゃんせ's LightMap, −2.5° to 500°)
  const rotatingStage = (data.tracks ?? []).some((tr) => tr.property.startsWith("material._RotateTheta"));
  const causticsLoad = wc?.enabled && wc.texture?.uri && wc.defaults
    ? texLoader.loadAsync(`${base}/${wc.texture.uri}`).then((tex) => {
        tex.colorSpace = THREE.NoColorSpace;
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        tex.magFilter = tex.minFilter = THREE.LinearFilter;
        tex.generateMipmaps = false;
        textures.add(tex);
        return { tex, defaults: wc.defaults!, curves: groupTracks(wc.curves ?? []) };
      }).catch(() => null)
    : null;
  /** A stage texture as the game samples it: raw texels, its wrap modes, its _ST, glTF's v (no flip). */
  const loadStageTexture = async (spec: TextureSpec & { uri: string }, channel = 0, from = base) => {
    // the game's ASTC blocks where the GPU takes them (a tenth of an RGBA texture's memory), else the WebP
    const tex = spec.ktx2 && astcSupported()
      ? await costumeKtx2Loader().loadAsync(`${from}/${spec.ktx2}`).then((t) => {
        t.userData.unityRows = true;
        if (t.mipmaps && t.mipmaps.length <= 1) t.minFilter = THREE.LinearFilter;
        return t as THREE.Texture;
      }).catch(() => texLoader.loadAsync(`${from}/${spec.uri}`))
      : await texLoader.loadAsync(`${from}/${spec.uri}`);
    tex.flipY = false;
    tex.colorSpace = THREE.NoColorSpace; // raw: the game multiplies texels as stored
    tex.wrapS = unityWrap(spec.sampler?.m_WrapU);
    tex.wrapT = unityWrap(spec.sampler?.m_WrapV);
    unityFiltering(tex, spec);
    tex.channel = channel;
    applyTransform(tex, spec);
    textures.add(tex);
    return tex;
  };
  const materials = new Map<string, THREE.MeshBasicMaterial>();
  // the floors' _ReflectionTex (the planar pass's target, set before each frame: PlanarReflection.texture)
  const reflectionTex: { value: THREE.Texture | null } = { value: null };
  await Promise.all(
    Object.entries(data.materials).map(async ([key, def]) => {
      const m = stageMaterial(def, !!causticsLoad, planarReflection ? (data.planarReflection ? reflectionTex : "opaque") : null, rotatingStage);
      materials.set(key, m);
      const slots: [string, "map" | "lightMap" | "alphaMap", number][] = [[def.textures?._MainTex || !def.textures?._BaseMap ? "_MainTex" : "_BaseMap", "map", 0], ["_LightMapTex", "lightMap", 1]];
      // a reflective floor's see-through mask (Stage/LightMap-Reflection: _SubTex.a on the third UV set, its own _ST)
      if (/\/Stage\/LightMap-Reflection$/.test(def.shader) && !planarReflection) slots.push(["_SubTex", "alphaMap", 2]);
      // the ColorMap shaders multiply in _ColorTex (second UV set, its own _ST): a colour strip whose scroll picks
      // the light's colour (black: off). Three's lightmap slot is that product
      // (RimDark-Transparent multiplies it in the same way)
      if (/ColorMap|RimDark-Transparent$/.test(def.shader) && !def.textures?._LightMapTex && def.textures?._ColorTex) slots.push(["_ColorTex", "lightMap", 1]);
      await Promise.all(
        slots.map(async ([prop, field, channel]) => {
          const spec = def.textures?.[prop];
          if (!spec?.uri) return;
          // (one texture that won't load leaves its slot empty, not the whole stage: In Case You're Gonna Jump's
          // tex_SpotLight was missing from the bucket, 2026-12-22, and the MV played on the empty floor)
          const tex = await loadStageTexture({ ...spec, uri: spec.uri }, channel).catch((e) => {
            console.warn(`[mv] stage texture ${spec.uri}:`, e);
            return null;
          });
          if (!tex) return;
          m[field] = tex;
          m.needsUpdate = true;
        }),
      );
      if (m.userData.emission && def.textures?._EmissionTex?.uri) {
        // (on the main uv: the program samples it with _MainTex's coordinates)
        const spec = { ...def.textures._EmissionTex, uri: def.textures._EmissionTex.uri, scale: def.textures._MainTex?.scale, offset: def.textures._MainTex?.offset };
        m.userData.emission.emissionMap.value = await loadStageTexture(spec, 0).catch(() => null);
      }
      // a planar floor's water noise and secondary normal (sampled at their own coordinates, the _ST in the program)
      const floor = planarFloors.get(m);
      if (floor) {
        await Promise.all((["_NoiseTex", "_SecondaryNormalTex"] as const).map(async (prop) => {
          const spec = def.textures?.[prop];
          if (!spec?.uri) return;
          const tex = await loadStageTexture({ ...spec, uri: spec.uri, scale: [1, 1], offset: [0, 0] }).catch(() => null);
          const name = prop === "_NoiseTex" ? "planarNoise" : "planarSecondary";
          floor[`${name}Tex`].value = tex;
          floor[`${name}RowsUp`].value = tex?.userData.unityRows ? 1 : 0;
        }));
      }
      if (def.renderQueue !== undefined) m.userData.renderQueue = def.renderQueue;
    }),
  );

  const caustics = await causticsLoad;
  const replaced = new Set<THREE.Material>();
  const colored = new Map<string, THREE.MeshBasicMaterial>();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.frustumCulled = !(mesh as THREE.SkinnedMesh).isSkinnedMesh;
    const swap = (src: THREE.Material) => {
      let m = materials.get(src.name);
      if (!m) return src;
      replaced.add(src);
      if (mesh.geometry.getAttribute("color") && !NO_VERTEX_COLOR.test(m.userData.def?.shader ?? "")) {
        let c = colored.get(src.name);
        if (!c) {
          c = m.clone();
          c.vertexColors = true;
          c.onBeforeCompile = m.onBeforeCompile;
          c.customProgramCacheKey = m.customProgramCacheKey;
          colored.set(src.name, c);
        }
        m = c;
      }
      if (m.userData.renderQueue !== undefined) mesh.renderOrder = m.userData.renderQueue;
      if (m.userData.billboard) mesh.frustumCulled = false; // the drawn quad isn't the authored bounds
      return m;
    };
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(swap) : swap(mesh.material);
    // a planar floor's tangents (the program's TANGENT: the game's meshes carry them, the export doesn't), from uv0 as
    // Unity's import makes them
    const g = mesh.geometry;
    if ((Array.isArray(mesh.material) ? mesh.material : [mesh.material]).some((x) => planarFloors.has(x)) && !g.getAttribute("planarTangent")) {
      if (g.index && g.getAttribute("normal") && g.getAttribute("uv")) {
        g.computeTangents();
        g.setAttribute("planarTangent", g.getAttribute("tangent"));
        g.deleteAttribute("tangent");
      }
    }
  });
  for (const m of replaced) m.dispose();

  // each drawn node gets a transform group of its own, so the tracks move the node and its children
  // while renderer-enabled tracks hide only its mesh
  const drawn: THREE.Mesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh && o.userData.stageId !== undefined) drawn.push(o as THREE.Mesh);
  });
  for (const mesh of drawn) {
    const group = new THREE.Group();
    group.name = mesh.name;
    group.userData = { ...mesh.userData };
    group.position.copy(mesh.position);
    group.quaternion.copy(mesh.quaternion);
    group.scale.copy(mesh.scale);
    mesh.parent!.add(group);
    for (const c of [...mesh.children]) group.add(c);
    group.add(mesh);
    mesh.position.set(0, 0, 0);
    mesh.quaternion.identity();
    mesh.scale.set(1, 1, 1);
    mesh.userData = { ...mesh.userData };
    delete mesh.userData.stageId;
  }

  const defs = new Map(data.nodes.map((n) => [String(n.id), n]));
  const states = new Map<string, NodeState>();
  root.traverse((o) => {
    if (o.userData.stageId === undefined) return;
    const id = String(o.userData.stageId);
    const def = defs.get(id);
    const active = def?.active !== false && def?.active !== 0;
    const renderer = def?.rendererEnabled !== false && def?.rendererEnabled !== 0;
    states.set(id, {
      node: o,
      meshes: (o as THREE.Mesh).isMesh ? [o as THREE.Mesh] : (o.children.filter((c) => (c as THREE.Mesh).isMesh && c.userData.stageId === undefined) as THREE.Mesh[]),
      rest: { p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone() },
      active, renderer, activeNow: active, rendererNow: renderer,
    });
  });

  // material tracks: each targeted renderer gets its own copy of its materials (and their textures' transforms)
  const matPlans = groupTracks(data.tracks).filter((g) => g[0].property.startsWith("material.") && states.has(String(g[0].target)));
  const animated = new Map<string, { mat: THREE.MeshBasicMaterial; def: MaterialDef; state: MaterialState }[]>();
  const ownMaterials = (id: string) => {
    if (animated.has(id)) return animated.get(id)!;
    const list: { mat: THREE.MeshBasicMaterial; def: MaterialDef; state: MaterialState }[] = [];
    for (const mesh of states.get(id)!.meshes) {
      const own = (src: THREE.Material) => {
        const def = src.userData.def as MaterialDef | undefined;
        if (!def) return src;
        const mat = (src as THREE.MeshBasicMaterial).clone();
        mat.onBeforeCompile = src.onBeforeCompile;
        mat.customProgramCacheKey = src.customProgramCacheKey;
        // (Material.copy copies userData through JSON: its uniforms rebuilt as objects of their own)
        const ud = src.userData;
        if (ud.rotate) mat.userData.rotate = { value: (ud.rotate.value as THREE.Vector2).clone() };
        if (ud.emission) {
          mat.userData.emission = {
            emissionMap: { value: ud.emission.emissionMap.value },
            emissionRange: { value: (ud.emission.emissionRange.value as THREE.Vector2).clone() },
          };
        }
        const floor = planarFloors.get(src);
        if (floor) planarFloors.set(mat, clonePlanarFloor(floor));
        for (const f of ["map", "lightMap", "alphaMap"] as const) {
          if (mat[f]) {
            mat[f] = mat[f]!.clone();
            textures.add(mat[f]!);
          }
        }
        materials.set(`${id}:${mesh.uuid}:${list.length}`, mat);
        list.push({ mat, def, state: baseState(def) });
        return mat;
      };
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(own) : own(mesh.material);
    }
    animated.set(id, list);
    return list;
  };
  for (const g of matPlans) ownMaterials(String(g[0].target));
  // the light controllers: a ShaderProperty's renderer takes its colour as `_Color` (its own material copy)
  const controllers = createStageControllers(data.controllers ?? [], data.tracks, (id) => states.get(id)?.node, data.controlGroupTracks);
  for (const id of controllers.propertyIds) {
    const st = states.get(id);
    const readsColor = st?.meshes.some((m) =>
      (Array.isArray(m.material) ? m.material : [m.material]).some((x) => USES_COLOR.has((x.userData.def as MaterialDef | undefined)?.shader ?? "")));
    if (readsColor) ownMaterials(id);
  }
  // the water surface: WaterSurfaceController.OnEnable (0x519384C) gives its renderer a material instance of its own, whose
  // properties the WaterSurfaceTrack sets (export_pjsk_mv_stage.py's effect_reflection_tracks); before the track's first
  // clip, the material's own
  const waterJson = data.waterSurface && states.has(String(data.waterSurface.node)) ? data.waterSurface : null;
  const waterFloors = waterJson
    ? ownMaterials(String(waterJson.node)).flatMap((a) => {
        const u = planarFloors.get(a.mat);
        return u ? [{ u, base: clonePlanarFloor(u) }] : [];
      })
    : [];
  const applyWater = (t: number) => {
    if (!waterJson || !waterFloors.length) return;
    const f = Math.max(0, t * waterJson.fps);
    const i = Math.min(Math.floor(f), waterJson.frames - 1), j = Math.min(i + 1, waterJson.frames - 1);
    const a = i === j ? 0 : f - i;
    for (const [name, list] of Object.entries(waterJson.values)) {
      const target = WATER_UNIFORMS[name];
      if (!target) continue;
      const v0 = list[i], v1 = list[j];
      for (const { u, base } of waterFloors) {
        const uni = u[target[0]], def = base[target[0]];
        if (v0 === null || v0 === undefined) {
          uni.value = typeof def.value === "number" ? def.value : uni.value.copy(def.value);
          continue;
        }
        // (the switches step; the rest are eased between the sampled frames)
        const mix = (x: number, k: number) => {
          const y = Array.isArray(v1) ? v1[k] : v1;
          return target[1] === "step" || typeof y !== "number" ? x : x + (y - x) * a;
        };
        if (typeof v0 === "number") {
          const v = mix(v0, 0);
          if (target[1] === "x" || target[1] === "y") uni.value[target[1]] = v;
          else uni.value = v;
        } else uni.value.fromArray(v0.map((x, k) => mix(x, k)));
      }
    }
  };
  const TEX_SLOT: Record<string, "map" | "lightMap" | "alphaMap"> = { _MainTex: "map", _LightMapTex: "lightMap", _ColorTex: "lightMap", _SubTex: "alphaMap" };
  const writeMaterial = ({ mat, def, state }: { mat: THREE.MeshBasicMaterial; def: MaterialDef; state: MaterialState }) => {
    const c = drawnColor(def, state);
    mat.color.setRGB(c[0], c[1], c[2], THREE.LinearSRGBColorSpace);
    mat.opacity = Math.min(1, Math.max(0, c[3]));
    if (mat.userData.intensity) mat.userData.intensity.value = state.floats._Intensity ?? 1;
    if (mat.userData.billboard) {
      const b = billboardUniforms(def, state.floats);
      for (const k of Object.keys(b) as (keyof typeof b)[]) mat.userData.billboard[k].value = b[k].value;
    }
    for (const [key, slot] of Object.entries(TEX_SLOT)) {
      const tex = mat[slot];
      const st = state.st[key];
      if (tex && st) applyTransform(tex, st);
    }
    if (mat.userData.emission) {
      mat.userData.emission.emissionRange.value.set(state.floats._LightIntensityMin ?? 0, state.floats._LightIntensityMax ?? 1);
    }
    if (mat.userData.rotate) {
      mat.userData.rotate.value.set(((state.floats._RotateTheta ?? 0) * Math.PI) / 180, state.floats._RotateOffset ?? 0);
    }
  };

  // the camera decoration, on a plane in front of the camera; nodes copying the main camera's pose
  const decorationId = data.roots?.CameraDecoration?.[""];
  const decoration = decorationId !== undefined ? states.get(String(decorationId))?.node ?? null : null;
  const plane = decoration ? new THREE.Group() : null;
  const decorationOffset = new THREE.Vector3();
  if (plane && decoration) {
    plane.name = "mv-camera-decoration";
    root.add(plane);
    plane.add(decoration);
    // CameraDecoration.Setup: parented to the camera at localPosition forward × Distance (0.15 m), its prefab
    // position overwritten (a track on it still moves it)
    decoration.position.set(0, 0, CAMERA_DECORATION_DISTANCE);
    // CameraDecoration.LateUpdate (RVA 0x64D9E44) sets the root's localScale every frame (the plane's scale here),
    // replacing the prefab's own (0015's letterbox: 0.01)
    decoration.scale.set(1, 1, 1);
    states.get(String(decorationId))!.rest.p.copy(decoration.position);
    states.get(String(decorationId))!.rest.s.copy(decoration.scale);
  }
  // CopyTransform (its LateUpdate: the node at the world position and rotation of the GameObject named parentNodeName,
  // GameObject.Find): the rigs' mainCam / subCam, or a stage node (ChessBG); off while its enabled track says so
  const copyEnabled = new Map(groupTracks(data.tracks).filter((g) => g[0].property === "CopyTransform.enabled").map((g) => [String(g[0].target), g]));
  const copies = (data.components ?? [])
    .filter((c) => c.class === "CopyTransform" && c.parameters?.parentNodeName)
    .map((c) => ({ node: states.get(String(c.node))?.node, target: c.parameters!.parentNodeName!, on: c.enabled !== false, track: copyEnabled.get(String(c.node)), last: null as THREE.Matrix4 | null }))
    .filter((c): c is { node: THREE.Object3D; target: string; on: boolean; track: Track[] | undefined; last: THREE.Matrix4 | null } => !!c.node);
  const copyOn = (c: (typeof copies)[number], t: number) => {
    const r = c.track && sampleGroup(c.track, t);
    return r && typeof r.value === "number" ? animatedBool(blend(+c.on, r.value, r.weight) as number) : c.on;
  };
  let copiesNow: typeof copies = [];
  /** a copy's node at the world pose `world` (its scale kept), remembered: a copy switched off, or a sub camera not drawn
   * this frame, leaves it where it was last put */
  const putAt = (c: (typeof copies)[number], world: THREE.Matrix4) => {
    const n = c.node;
    if (world !== c.last) (c.last ??= new THREE.Matrix4()).copy(world);
    keepScale.copy(n.scale);
    m4.copy(n.parent!.matrixWorld).invert().multiply(world).decompose(n.position, n.quaternion, n.scale);
    n.scale.copy(keepScale);
  };
  /** a camera's world pose as Unity's camera node (three's looks down −z, Unity's down +z) */
  const cameraWorld = (camera: THREE.Camera, out: THREE.Matrix4) => {
    camera.getWorldQuaternion(camQ).multiply(Y180);
    camera.getWorldPosition(camP);
    return out.compose(camP, camQ, one);
  };
  const Y180 = new THREE.Quaternion(0, 1, 0, 0);
  const copyWorld = new THREE.Matrix4();
  const camWorld = new THREE.Matrix4();
  const camQ = new THREE.Quaternion();
  const camP = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);
  const m4 = new THREE.Matrix4();
  const offsetM = new THREE.Matrix4();
  const keepScale = new THREE.Vector3();

  const KIND: Record<string, "position" | "quaternion" | "scale" | "active" | "renderer"> = {
    position: "position", quaternion: "quaternion", scale: "scale", visible: "active", active: "active", rendererEnabled: "renderer",
  };
  const plans = groupTracks(data.tracks)
    .map((g) => ({ g, state: states.get(String(g[0].target)), kind: KIND[g[0].property] }))
    .filter((p): p is { g: Track[]; state: NodeState; kind: (typeof KIND)[string] } => !!p.state && !!p.kind);
  // (nodeWorldAt: each node's state and its transform plans)
  const stateOf = new Map([...states.values()].map((st) => [st.node, st]));
  const plansOf = new Map<NodeState, typeof plans>();
  for (const pl of plans) if (pl.kind === "position" || pl.kind === "quaternion" || pl.kind === "scale") plansOf.set(pl.state, [...(plansOf.get(pl.state) ?? []), pl]);
  const atP = [0, 0, 0], atQ = [0, 0, 0, 1], atS = [1, 1, 1];
  const atM = new THREE.Matrix4(), atV = new THREE.Vector3(), atV2 = new THREE.Vector3(), atQt = new THREE.Quaternion();
  const lightPlans = groupTracks(data.lightTracks).filter((g) => g[0].target === "DirectionalLight" && g[0].property === "quaternion");
  // the stage shaders' global light (Sekai.SekaiAmbientLight on AmbientLight; GlobalSettings' all-light intensity)
  const AMBIENT: Record<string, (v: number) => void> = {
    "AmbientLight.ambientColor.r": (v) => (stageLight.sekaiAmbient.value.x = v),
    "AmbientLight.ambientColor.g": (v) => (stageLight.sekaiAmbient.value.y = v),
    "AmbientLight.ambientColor.b": (v) => (stageLight.sekaiAmbient.value.z = v),
    "AmbientLight.intensity": (v) => (stageLight.sekaiLight.value = v),
    "AmbientLight.glowIntensity": (v) => (stageLight.sekaiGlow.value = v),
    "GlobalSettings.intensity": (v) => (stageLight.sekaiAll.value = v),
    "GlobalSettings.fogColor.r": (v) => (stageLight.sekaiFogColor.value.x = v),
    "GlobalSettings.fogColor.g": (v) => (stageLight.sekaiFogColor.value.y = v),
    "GlobalSettings.fogColor.b": (v) => (stageLight.sekaiFogColor.value.z = v),
    "GlobalSettings.fogColor.a": (v) => (stageLight.sekaiFogColor.value.w = v),
    "GlobalSettings.fogStart": (v) => (fogRange.start = v),
    "GlobalSettings.fogEnd": (v) => (fogRange.end = v),
  };
  const ambientPlans = groupTracks(data.lightTracks)
    .map((g) => ({ g, set: AMBIENT[`${g[0].target}.${g[0].property}`] }))
    .filter((p) => !!p.set);
  const ambientColorPlans = groupTracks(data.lightTracks).filter((g) => g[0].target === "AmbientLight" && g[0].property === "ambientColor");
  // each character's own ambient light (SekaiCharacterAmbientLight on Character<n>AmbientLight)
  // (an insert's own: Character<n>AmbientLight_insert)
  // (its outline colour and blending too: SekaiCharacterAmbientLight's outline, after pjsk.cleista.cc's
  // outlineLightColor; and Character<n>RimLight's SekaiCharacterRimLight)
  const characterPlans = new Map<string, { g: Track[]; channel: number }[]>();
  const outlinePlans = new Map<string, { g: Track[]; channel: number }[]>();
  const rimPlans = new Map<string, Map<string, Track[]>>();
  for (const g of groupTracks(data.lightTracks)) {
    const target = String(g[0].target), property = g[0].property;
    const r = /^Character(\d+)RimLight(_insert)?$/.exec(target);
    if (r) {
      const key = `${r[1]}${r[2] ?? ""}`;
      if (!rimPlans.has(key)) rimPlans.set(key, new Map());
      rimPlans.get(key)!.set(property, g);
      continue;
    }
    const m = /^Character(\d+)AmbientLight(_insert)?$/.exec(target);
    if (!m) continue;
    const key = `${m[1]}${m[2] ?? ""}`;
    const channel = { "ambientColor.r": 0, "ambientColor.g": 1, "ambientColor.b": 2, intensity: 3 }[property];
    const outline = { "outlineColor.r": 0, "outlineColor.g": 1, "outlineColor.b": 2, "outlineColor.a": 3, outlineBlending: 4 }[property];
    const [plans, c] = channel !== undefined ? [characterPlans, channel] : outline !== undefined ? [outlinePlans, outline] : [null, 0];
    if (!plans) continue;
    if (!plans.has(key)) plans.set(key, []);
    plans.get(key)!.push({ g, channel: c });
  }
  const sampleNumber = (g: Track[] | undefined, t: number, d: number) => {
    const r = g ? sampleGroup(g, t) : undefined;
    const v = r?.value as unknown;
    return typeof v === "number" ? v : typeof v === "boolean" ? (v ? 1 : 0) : d;
  };
  const rimQ = new THREE.Quaternion();
  const lightOut = new THREE.Vector3();
  /** The main light's direction at t (DirectionalLight's forward; the toon light points at the light along it). */
  const lightAt = (t: number, out: THREE.Vector3) => {
    for (const g of lightPlans) {
      const r = sampleGroup(g, t);
      if (!r || !Array.isArray(r.value)) continue;
      return out.set(0, 0, 1).applyQuaternion(rimQ.fromArray(r.value)).normalize();
    }
    return null;
  };
  /** a component's default (render-controls.json) or the fallback */
  const authored = (target: string, key: string) => componentDefaults.get(target)?.[key];
  const num = (v: unknown, d: number) => (typeof v === "number" ? v : typeof v === "boolean" ? (v ? 1 : 0) : d);
  const vec4 = (v: unknown, d: number[]) => (Array.isArray(v) ? d.map((x, i) => num(v[i], x)) : d);
  const rimDirs = new Map<string, THREE.Vector3>();
  // the monitors (Sekai monitor components, pjsk.cleista.cc's mv-monitor-feeds.js): each renderer's own material
  // copies, played by its control tracks over its controls. The picture by imageType: 0 the main camera's finished
  // frame, 1 the sub camera's, 2 its own texture as a sprite sheet (tileX × tileY frames at fps, from `time`)
  const monitors: {
    controls: MonitorControls;
    tracks: Track[][];
    modes: Set<number>;
    node: THREE.Object3D;
    meshes: THREE.Mesh[];
    mats: { a: { mat: THREE.MeshBasicMaterial; def: MaterialDef; state: MaterialState }; sheet: THREE.Texture | null; u: Record<string, THREE.IUniform> }[];
    imageType: number;
  }[] = [];
  // the dot screens, one texture per material (shared by its copies)
  const dotTextures = new Map<MaterialDef, Promise<THREE.Texture | null>>();
  const dotsOf = (def: MaterialDef, from = base) => {
    const spec = def.textures?._SubTex;
    if (!spec?.uri) return Promise.resolve(null);
    if (!dotTextures.has(def)) dotTextures.set(def, loadStageTexture({ ...spec, uri: spec.uri }, 0, from).catch(() => null));
    return dotTextures.get(def)!;
  };
  type OwnMaterial = { mat: THREE.MeshBasicMaterial; def: MaterialDef; state: MaterialState };
  /** a monitor's materials made Monitor-shaded (dots, background), and the monitor played from then on */
  const addMonitor = async (list: OwnMaterial[], node: THREE.Object3D, meshes: THREE.Mesh[], imageType: number, controls: MonitorControls, tracks: Track[][], from = base, extraModes: number[] = []) => {
    const modes = new Set([imageType, controls.imageType ?? imageType, ...extraModes]);
    for (const g of tracks) if (g[0].property === "imageType") for (const tr of g) for (const v of trackNumbers(tr)) modes.add(v);
    const mats = await Promise.all(
      list.map(async (a) => {
        const dots = await dotsOf(a.def, from);
        // _MANY_CHARACTER: the picture over _BgTex by its alpha (third uv set, _BgTex_ST; 1000年生きている's monitors)
        const bgSpec = a.def.keywords?.includes("_MANY_CHARACTER") ? a.def.textures?._BgTex : undefined;
        const bg = bgSpec?.uri ? await loadStageTexture({ ...bgSpec, uri: bgSpec.uri }, 0, from).catch(() => null) : null;
        const u: Record<string, THREE.IUniform> = {
          monitorBg: { value: bg }, monitorBgMatrix: { value: new THREE.Matrix3() },
          monitorDots: { value: dots }, monitorDotMatrix: { value: new THREE.Matrix3() }, monitorBase: { value: new THREE.Vector3() },
          monitorBrightness: { value: 1 }, monitorFade: { value: 0 }, monitorFadeColor: { value: new THREE.Vector3(1, 1, 1) },
        };
        if (dots) {
          dots.updateMatrix();
          u.monitorDotMatrix.value.copy(dots.matrix);
          for (const mesh of meshes) {
            const g = mesh.geometry;
            if (!g.getAttribute("monitorUv")) g.setAttribute("monitorUv", g.getAttribute("uv1") ?? g.getAttribute("uv"));
          }
        }
        if (bg) {
          bg.updateMatrix();
          u.monitorBgMatrix.value.copy(bg.matrix);
          for (const mesh of meshes) {
            const g = mesh.geometry;
            if (!g.getAttribute("monitorBgUv")) g.setAttribute("monitorBgUv", g.getAttribute("uv2") ?? g.getAttribute("uv"));
          }
        }
        monitorShader(a.mat, u, !!dots, !!bg);
        return { a, sheet: a.mat.map, u };
      }),
    );
    monitors.push({ controls, tracks, modes, node, meshes, mats, imageType });
  };
  const shaded = new Set<THREE.Material>();
  const adopted: THREE.MeshBasicMaterial[] = [];
  let disposed = false;
  await Promise.all(
    (data.monitors ?? []).map(async (mon) => {
      const state = states.get(String(mon.node));
      if (mon.enabled === false || !state) return;
      const slotDefs = new Set((mon.materialSlots ?? []).map((x) => data.materials[x.material]).filter(Boolean));
      // (a renderer two monitor entries name is played by the first)
      const list = ownMaterials(String(mon.node)).filter((a) => slotDefs.has(a.def) && !shaded.has(a.mat));
      if (!list.length) return;
      for (const a of list) shaded.add(a.mat);
      const tracks = groupTracks((mon.controlTracks ?? []).map((i) => data.tracks?.[i]).filter((x): x is Track => !!x));
      await addMonitor(list, state.node, state.meshes, mon.imageType, mon.controls ?? {}, tracks);
    }),
  );
  // StageObjDrawCameraSelect (pjsk.cleista.cc's mv-camera-visibility.js): a node's draw camera by its strongest
  // clip, mode 0 the main camera only (layer 21), 1 the sub camera only (22), 2 both (24); the main camera draws all
  // but 22, the sub camera 22 and 24
  // (the nodes' own layers too: the sub camera draws only 22 and 24, the main camera all but 22; 0 counts as 24)
  const layered: { mesh: THREE.Object3D; layer: number }[] = [];
  for (const [id, st] of states) {
    const n = defs.get(id) as { cameraLayer?: number; nativeLayer?: number } | undefined;
    const layer = n?.cameraLayer ?? n?.nativeLayer ?? 24;
    if (layer !== 24 && layer !== 0) for (const mesh of st.meshes) layered.push({ mesh, layer });
  }
  const selections = (data.cameraVisibility ?? []).flatMap((cv) => {
    const root = cv.target.kind === "node" ? states.get(String(cv.target.node))?.node : undefined;
    if (!root) return [];
    const meshes: THREE.Object3D[] = [];
    root.traverse((o) => (o as THREE.Mesh).isMesh && meshes.push(o));
    return [{ cv, meshes, mode: cv.defaultMode ?? 2 }];
  });
  const hiddenForPass: THREE.Object3D[] = [];
  const heightFog = createHeightFog(data.heightFog);
  // (a flare on one of several same-named siblings, which share a stage id: the n-th node of that id)
  const sameId = new Map<string, THREE.Object3D[]>();
  root.traverse((o) => {
    if (o.userData.stageId === undefined) return;
    const id = String(o.userData.stageId);
    if (!sameId.has(id)) sameId.set(id, []);
    sameId.get(id)!.push(o);
  });
  const flareNode = (id: string, index?: number) => (index === undefined ? states.get(id)?.node : sameId.get(id)?.[index]);
  const lensFlares = await loadLensFlares(data.lensFlares, base, flareNode, (id) => controllers.valuesOf(id), data.tracks).catch((e) => {
    console.warn("[mv] lens flares:", e);
    return null;
  });
  const shadowPlans = ["r", "g", "b"].map((c) => groupTracks(data.lightTracks).find((g) => g[0].target === "DirectionalLight" && g[0].property === `shadowColor.${c}`));
  const shadowColor = [1, 1, 1];
  const feeds: { main: THREE.Texture | null; sub: THREE.Texture | null } = { main: null, sub: null };
  // until the first frame is copied, a main-camera monitor shows black (Cleista's cleared feed)
  const blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  blank.needsUpdate = true;
  textures.add(blank);
  const sheetSpec = { scale: [1, 1], offset: [0, 0] };
  const NO_ST = { scale: [1, 1], offset: [0, 0] };
  const rgb = (c: Rgba | undefined, d: number) => [c?.r ?? d, c?.g ?? d, c?.b ?? d];
  const visibleNode = (n: THREE.Object3D) => {
    for (let p: THREE.Object3D | null = n; p; p = p.parent) if (!p.visible) return false;
    return true;
  };
  /** the monitors showing the main camera this frame, and the camera (for wantsMainFeed, asked after drawing) */
  const mainMonitors: (typeof monitors)[number][] = [];
  const subMonitors: (typeof monitors)[number][] = [];
  /** the sub camera target's width / height (setSubFeed), for the 16:9 centre crop */
  let subAspect = 1280 / 768;
  let viewer: THREE.Camera | null = null;
  const DISCRETE = new Set(["imageType", "tileX", "tileY", "fps", "overrideIntensity"]);
  const strongest = (g: Track[], t: number): number | undefined => {
    const live = g.filter((tr) => t >= (tr.start ?? 0) && t <= (tr.start ?? 0) + (tr.duration ?? 0));
    if (live.length <= 1) {
      const r = sampleGroup(g, t);
      return r && typeof r.value === "number" ? r.value : undefined;
    }
    let best: { value: number; weight: number } | undefined;
    for (const tr of live) {
      const r = sampleGroup([tr], t);
      if (r && typeof r.value === "number" && (!best || r.weight > best.weight)) best = { value: r.value, weight: r.weight };
    }
    return best?.value;
  };
  const frustum = new THREE.Frustum();
  const viewProjection = new THREE.Matrix4();
  /** A monitor's controls at t: its tracks over its defaults. */
  const monitorAt = (m: (typeof monitors)[number], t: number) => {
    const c = m.controls;
    const v = {
      imageType: c.imageType ?? m.imageType, tileX: c.tileX ?? 0, tileY: c.tileY ?? 0, fps: c.fps ?? 0, brightness: c.brightness ?? 1,
      fade: c.fade ?? 0, fadeColor: rgb(c.fadeColor, 1), baseColor: rgb(c.baseColor, 0), overrideIntensity: c.overrideIntensity ?? 0,
      intensity: c.intensity ?? 1, time: t + (c.time ?? 0),
    };
    for (const g of m.tracks) {
      const [field, channel] = g[0].property.split(".");
      if (DISCRETE.has(field)) {
        // a switch: the strongest live clip's value, never an average
        const r = strongest(g, t);
        if (r !== undefined) (v as unknown as Record<string, number>)[field] = r;
        continue;
      }
      const r = sampleGroup(g, t);
      if (!r || typeof r.value !== "number") continue;
      if (channel) {
        const i = "rgb".indexOf(channel);
        if (i >= 0 && (field === "fadeColor" || field === "baseColor")) v[field][i] = blend(v[field][i], r.value, r.weight) as number;
      } else if (field === "time") v.time = r.value;
      else if (field in v) {
        const o = v as unknown as Record<string, number>;
        o[field] = blend(o[field], r.value, r.weight) as number; // eased in from the default, as Cleista blends
      }
    }
    return v;
  };
  const lightDir = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const tmp: number[] = [];

  // the planar reflection (planarReflection.ts): the first enabled PlanarReflection's node and meshes (its Update hands
  // them to the pass every frame; one per MV, 2026-12-22), the colour blend clips (none drawn for a stage exported before)
  const mirror = (data.planarReflection ?? []).find((p) => p.enabled !== false && states.has(String(p.node)));
  const planar = planarReflection && data.planarReflection
    ? new PlanarReflection(
        mirror ? states.get(String(mirror.node))!.node : null,
        (mirror?.meshes ?? []).flatMap((id) => states.get(String(id))?.meshes ?? []),
        data.reflectionColorBlend,
      )
    : null;
  // this stage's casters: the meshes with a ReflectionCaster shader (the props' colour-blended)
  const casterSets = (["stage", "item"] as const).map((kind): CasterSet => {
    const meshes: THREE.Mesh[] = [];
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).some((x) => casterKind(x.userData.def?.shader) === kind)) meshes.push(mesh);
    });
    return { meshes, drawn: (m) => casterKind(m.userData.def?.shader) === kind, blend: kind === "item" };
  }).filter((s) => s.meshes.length);

  return {
    casters: casterSets,
    renderPlanarReflection(renderer, scene, camera, more, t) {
      if (!planar) return;
      planar.render(renderer, scene, camera, [...casterSets, ...more], t);
      reflectionTex.value = planar.texture.value;
    },
    items: data.items ?? null,
    cameraAdjustment: data.cameraAdjustment ?? [],
    root,
    nodeMoves(node) {
      for (let n: THREE.Object3D | null = node; n; n = n.parent) {
        const st = stateOf.get(n);
        if (st && plansOf.has(st)) return true;
      }
      return false;
    },
    nodeWorldAt(node, t, out) {
      const chain: THREE.Object3D[] = [];
      for (let n: THREE.Object3D | null = node; n; n = n.parent) chain.unshift(n);
      out.identity();
      for (const n of chain) {
        const st = stateOf.get(n);
        if (!st) {
          n.updateMatrix();
          out.multiply(n.matrix);
          continue;
        }
        st.rest.p.toArray(atP);
        st.rest.q.toArray(atQ);
        st.rest.s.toArray(atS);
        for (const { g, kind } of plansOf.get(st) ?? []) {
          const r = sampleGroup(g, t);
          if (!r) continue;
          const v = kind === "position" ? atP : kind === "quaternion" ? atQ : atS;
          const b = blend(v.slice() as Value, r.value, r.weight, kind === "quaternion") as number[];
          for (let k = 0; k < v.length; k++) v[k] = b[k];
        }
        out.multiply(atM.compose(atV.fromArray(atP), atQt.fromArray(atQ), atV2.fromArray(atS)));
      }
      return out;
    },
    followSubCamera(camera: THREE.Camera) {
      const subs = copiesNow.filter((c) => c.target === "subCam");
      if (!subs.length) return;
      cameraWorld(camera, copyWorld);
      for (const c of subs) putAt(c, copyWorld);
      root.updateMatrixWorld(true);
    },
    planarReflection,
    effectDistortion: !!data.stageInfo?.enableEffectDistortion,
    penlightId: data.stageInfo?.penlightInfo?.id ?? 1000,
    reflectiveFloor: !planarReflection && Object.values(data.materials).some((m) => /\/Stage\/LightMap-Reflection$/.test(m.shader)),
    get hasSubMonitors() {
      return monitors.some((m) => m.modes.has(1));
    },
    async adoptMonitors(list, from) {
      // (one texture per file for every instance's copy; the mesh keeps the effect's draw order: slot queue + sorting order)
      const sheets = new Map<string, Promise<THREE.Texture | null>>();
      await Promise.all(
        list.map(async (x) => {
          const spec = x.def.textures?._MainTex;
          if (spec?.uri && !sheets.has(spec.uri)) sheets.set(spec.uri, loadStageTexture({ ...spec, uri: spec.uri }, 0, from).catch(() => null));
          const map = spec?.uri ? await sheets.get(spec.uri)! : null;
          if (disposed) return;
          const m = stageMaterial(x.def, false, null, false);
          adopted.push(m);
          m.map = map;
          const was = Array.isArray(x.mesh.material) && x.slot !== null ? x.mesh.material[x.slot] : (x.mesh.material as THREE.Material);
          m.visible = was.visible;
          if (Array.isArray(x.mesh.material) && x.slot !== null) x.mesh.material[x.slot] = m;
          else x.mesh.material = m;
          await addMonitor([{ mat: m, def: x.def, state: baseState(x.def) }], x.mesh, [x.mesh], x.imageType, x.controls, [], from, x.modes);
        }),
      );
    },
    get wantsMainFeed() {
      // copied only for a monitor on screen: a drawn mesh in the camera's view (matrices current after drawing)
      if (!mainMonitors.length || !viewer) return false;
      viewProjection.multiplyMatrices(viewer.projectionMatrix, viewer.matrixWorldInverse);
      frustum.setFromProjectionMatrix(viewProjection);
      return mainMonitors.some((m) => m.meshes.some((mesh) => visibleNode(mesh) && frustum.intersectsObject(mesh)));
    },
    decoration: plane,
    heightFog,
    lensFlares,
    cameraPass(sub, camera) {
      for (const o of hiddenForPass) o.visible = true;
      hiddenForPass.length = 0;
      if (sub === null) return;
      // (LookAtAxis.UpdateCamera runs for each camera's render: beams face the camera drawing them)
      if (camera && controllers.hasLook) controllers.aim(camera);
      for (const { mesh, layer } of layered) {
        const drawn = sub ? layer === 22 : layer !== 22;
        if (!drawn && mesh.visible) (mesh.visible = false), hiddenForPass.push(mesh);
      }
      for (const x of selections) {
        const drawn = sub ? x.mode !== 0 : x.mode !== 1;
        if (drawn) continue;
        for (const o of x.meshes) if (o.visible) (o.visible = false), hiddenForPass.push(o);
      }
    },
    setSubFeed(texture, aspect) {
      feeds.sub = texture;
      if (aspect) subAspect = aspect;
    },
    get wantsSubFeed() {
      if (!subMonitors.length || !viewer) return false;
      viewer.updateMatrixWorld();
      viewProjection.multiplyMatrices(viewer.projectionMatrix, viewer.matrixWorldInverse);
      frustum.setFromProjectionMatrix(viewProjection);
      return subMonitors.some((m) => m.meshes.some((mesh) => visibleNode(mesh) && frustum.intersectsObject(mesh)));
    },
    setMainFeed(texture) {
      feeds.main = texture;
    },
    update(t, camera, mvCamera = true) {
      for (const s of states.values()) {
        s.node.position.copy(s.rest.p);
        s.node.quaternion.copy(s.rest.q);
        s.node.scale.copy(s.rest.s);
        s.activeNow = s.active;
        s.rendererNow = s.renderer;
      }
      for (const { g, state, kind } of plans) {
        const r = sampleGroup(g, t);
        if (!r) continue;
        if (kind === "active") state.activeNow = animatedBool(blend(+state.activeNow, r.value, r.weight) as number);
        else if (kind === "renderer") state.rendererNow = animatedBool(blend(+state.rendererNow, r.value, r.weight) as number);
        else {
          const target = state.node[kind];
          const base = target.toArray(tmp) as Value;
          target.fromArray(blend(base, r.value, r.weight, kind === "quaternion") as number[]);
        }
      }
      controllers.update(t);
      for (const [id, s] of states) {
        s.node.visible = s.activeNow;
        const shown = s.rendererNow && !controllers.hidden(id);
        for (const m of s.meshes) m.visible = shown && (m !== s.node || s.activeNow);
      }
      // material properties, from each renderer's own values
      for (const list of animated.values()) for (const a of list) a.state = baseState(a.def);
      // the nodes whose own clips set _Color now: Unity writes an animated material property through the renderer's
      // property block, over the material's value that a ShaderProperty sets (Material.SetColor in its OnUpdate,
      // 0x56194AC), so the clip wins (0091's spotlights: white controller, coloured clip)
      const clipColor = new Set<string>();
      for (const g of matPlans) {
        const r = sampleGroup(g, t);
        if (!r || Array.isArray(r.value)) continue;
        if (g[0].property.startsWith("material._Color.")) clipColor.add(String(g[0].target));
        for (const a of animated.get(String(g[0].target)) ?? []) {
          const before = { ...a.state.floats };
          applyChannel(a.state, g[0].property, r.value);
          if (r.weight < 1 && g[0].property.split(".").length === 2) {
            const key = g[0].property.slice("material.".length);
            a.state.floats[key] = (before[key] ?? 0) + (a.state.floats[key] - (before[key] ?? 0)) * r.weight;
          }
        }
      }
      for (const id of controllers.propertyIds) {
        const c = controllers.colorOf(id);
        if (c && !clipColor.has(id)) for (const a of animated.get(id) ?? []) a.state.colors._Color = [...c];
      }
      for (const list of animated.values()) for (const a of list) writeMaterial(a);
      // which cameras draw the StageObjDrawCameraSelect nodes now
      for (const x of selections) {
        let mode = x.cv.defaultMode ?? 2, weight = 0;
        for (const e of x.cv.schedules ?? []) {
          if (e.muted || t < e.start || t >= e.start + e.duration) continue;
          if (x.cv.selectionPolicy === "last-evaluated") {
            mode = e.nativeLayerKind;
            continue;
          }
          const w = clipWeight(e, t);
          if (w > 0 && (x.cv.selectionPolicy === "last-positive" || w > weight)) [weight, mode] = [w, e.nativeLayerKind];
        }
        x.mode = mode;
      }
      // the monitors (after the material tracks, whose texture transforms they replace)
      mainMonitors.length = 0;
      subMonitors.length = 0;
      viewer = camera ?? null;
      for (const m of monitors) {
        const v = monitorAt(m, t);
        // a sub-camera monitor in an MV without a sub camera clip shows the main camera's picture, ours, not black
        const asked = Math.round(v.imageType);
        const type = asked === 1 && !feeds.sub ? 0 : asked;
        if (type === 0) mainMonitors.push(m);
        else if (type === 1) subMonitors.push(m);
        for (const { a, sheet, u } of m.mats) {
          // a feed's rows run bottom-up, as Unity samples it: v = crop.y × v_unity + crop.offset (the sub camera's
          // frame center-cropped to 16:9)
          const feed = type === 0 ? feeds.main ?? blank : type === 1 ? feeds.sub : null;
          const map = feed ?? sheet;
          if (a.mat.map !== map) {
            a.mat.map = map;
            a.mat.needsUpdate = true;
          }
          if (feed && feed !== blank) {
            // the sub camera's frame center-cropped to 16:9: rows for a taller target, columns for a wider one (most
            // MVs' 1536 x 768, the default 256 x 128)
            const sy = type === 1 ? Math.min(subAspect / (16 / 9), 1) : 1;
            const sx = type === 1 ? Math.min(16 / 9 / subAspect, 1) : 1;
            feed.repeat.set(sx, -sy);
            feed.offset.set((1 - sx) / 2, sy + (1 - sy) / 2);
          } else if (sheet && type === 2) {
            // the sheet's frame (Brightness/Monitor's vertex program: uv × (1 / tileX, 1 / tileY) + the frame's corner, then
            // × _MainTex_ST), on a _MainTex_ST of (1, 1, 0, 0): LiveMonitor.UpdateTilingOffset (0x5629874) sets that for
            // the sheet and main-camera types every update (GetTextureTilingOffset, 0x5629E9C), over the material's own
            // tiling (Wah Wah World's big screen is tiled 7 × 3.5: 1.4 × 0.7 of the sheet showed, a mosaic of frames).
            // On a sheet, a clip that animates _MainTex_ST writes the renderer's property block, which wins (every such
            // monitor clip animates all four channels, 2026-12-25; the feeds' own crop is set above)
            const nx = Math.max(1, Math.floor(v.tileX || 1)), ny = Math.max(1, Math.floor(v.tileY || 1));
            const frame = ((Math.floor(Math.max(0, v.time) * Math.max(1, v.fps || 0)) % (nx * ny)) + nx * ny) % (nx * ny);
            const st = a.state.animated.has("_MainTex_ST") ? a.state.st._MainTex ?? NO_ST : NO_ST;
            sheetSpec.scale = [st.scale[0] / nx, st.scale[1] / ny];
            sheetSpec.offset = [st.offset[0] + ((frame % nx) * st.scale[0]) / nx, st.offset[1] - (Math.floor(frame / nx) * st.scale[1]) / ny];
            applyTransform(sheet, sheetSpec);
          }
          // (a clip that animates the material's own property wins: Unity writes it through the renderer's property block,
          // over the value LiveMonitor sets on its material instance)
          const own = a.state;
          u.monitorBrightness.value = own.animated.has("_Brightness") ? own.floats._Brightness ?? v.brightness : v.brightness;
          u.monitorFade.value = own.animated.has("_Fade") ? own.floats._Fade ?? v.fade : v.fade;
          u.monitorBase.value.fromArray(own.animated.has("_BaseColor") ? own.colors._BaseColor ?? v.baseColor : v.baseColor);
          u.monitorFadeColor.value.fromArray(own.animated.has("_FadeColor") ? own.colors._FadeColor ?? v.fadeColor : v.fadeColor);
          // (each frame, so a transform a clip moved goes back to the material's own when the clip ends)
          if (u.monitorBg.value && own.st._BgTex) {
            const bgTex = u.monitorBg.value as THREE.Texture;
            applyTransform(bgTex, own.st._BgTex);
            bgTex.updateMatrix();
            u.monitorBgMatrix.value.copy(bgTex.matrix);
          }
          if (u.monitorDots.value && own.st._SubTex && (own.animated.has("_SubTex_ST") || u.monitorDots.value.userData.moved)) {
            u.monitorDots.value.userData.moved = own.animated.has("_SubTex_ST");
            const dots = u.monitorDots.value as THREE.Texture;
            applyTransform(dots, own.st._SubTex);
            dots.updateMatrix();
            u.monitorDotMatrix.value.copy(dots.matrix);
          }
          if (v.overrideIntensity && a.mat.userData.intensity) a.mat.userData.intensity.value = v.intensity;
        }
      }
      copiesNow = copies.filter((c) => copyOn(c, t));
      const toMainCam = copiesNow.filter((c) => c.target === "mainCam");
      const toNodes = copiesNow.filter((c) => c.target !== "mainCam" && c.target !== "subCam");
      const held = copies.filter((c) => c.last && (c.target === "subCam" || !copiesNow.includes(c)));
      if ((camera && (plane || toMainCam.length || controllers.hasLook)) || toNodes.length || held.length) root.updateMatrixWorld(true);
      for (const c of held) putAt(c, c.last!);
      // (the copies of a stage node: its pose as the timeline left it this frame)
      for (const c of toNodes) {
        const src = root.getObjectByName(c.target);
        if (src) putAt(c, copyWorld.copy(src.matrixWorld));
      }
      if (camera && (plane || toMainCam.length)) {
        cameraWorld(camera, camWorld);
        for (const c of toMainCam) putAt(c, camWorld);
        if (plane && decoration) {
          // its tracks move it relative to the camera: that offset goes onto the plane
          decorationOffset.copy(decoration.position);
          decoration.position.set(0, 0, 0);
          plane.visible = mvCamera;
          // Distance × tan(fov / 2) of the FOV at 16:9 (SekaiCameraAspect.CalculateInvertVerticalFov undoes the widening
          // on a narrower screen), so the decoration keeps its width
          const v = (camera.fov * Math.PI) / 180;
          const fov16x9 = camera.aspect >= 16 / 9 ? v : 2 * Math.atan((Math.tan(v / 2) * camera.aspect) / (16 / 9));
          const k = CAMERA_DECORATION_DISTANCE * Math.tan(fov16x9 / 2);
          offsetM.makeTranslation(decorationOffset.x, decorationOffset.y, decorationOffset.z);
          m4.copy(root.matrixWorld).invert().multiply(camWorld).multiply(offsetM).decompose(plane.position, plane.quaternion, plane.scale);
          plane.scale.multiplyScalar(k);
        }
      }
      // beams facing the camera, after the camera-attached nodes are posed (their children aim from there)
      if (camera && controllers.hasLook) {
        if (plane || copiesNow.length || held.length) root.updateMatrixWorld(true);
        controllers.aim(camera);
      }
      // the components' own values under their tracks (the prefabs': a white fog from 1 to 300 m where no clip sets it)
      const { ambient, globalSettings: gs } = LIGHT_PREFABS;
      stageLight.sekaiAmbient.value.fromArray(ambient.color);
      stageLight.sekaiLight.value = ambient.intensity;
      stageLight.sekaiGlow.value = ambient.glowIntensity;
      stageLight.sekaiAll.value = gs.intensity;
      stageLight.sekaiFogColor.value.fromArray(gs.fogColor);
      fogRange.start = gs.fogStart;
      fogRange.end = gs.fogEnd;
      for (const { g, set } of ambientPlans) {
        const r = sampleGroup(g, t);
        if (r && typeof r.value === "number") set(r.value);
      }
      setFogFactor();
      applyWater(t);
      for (const g of ambientColorPlans) {
        const r = sampleGroup(g, t);
        if (r && Array.isArray(r.value)) stageLight.sekaiAmbient.value.fromArray(r.value);
      }
      lensFlares?.update(t);
      if (caustics) {
        // the WaterCausticsProjector curves over the defaults (eased by their clip weight)
        const v = { ...caustics.defaults };
        for (const g of caustics.curves) {
          const r = sampleGroup(g, t);
          if (r && typeof r.value === "number") v[g[0].property] = blend(caustics.defaults[g[0].property] ?? 0, r.value, r.weight) as number;
        }
        const u = causticsUniforms;
        u.causticTex.value = caustics.tex;
        u.causticTime.value = Math.max(0, t);
        u.causticFrames.value.set(v.frameCountX ?? 1, v.frameCountY ?? 1);
        u.causticFps.value = v.fps ?? 0;
        u.causticColor.value.set(v["flipBookColor_Stage.r"] ?? 1, v["flipBookColor_Stage.g"] ?? 1, v["flipBookColor_Stage.b"] ?? 1, v["flipBookColor_Stage.a"] ?? 1);
        u.causticOpacity.value = v.opacity ?? 0;
        u.causticFadeRadius.value = v.fadeRadius ?? 0;
        const falloff = v.fadeFallOff ?? 1;
        u.causticFadeFallOff.value = Math.abs(falloff) < 1e-4 ? 1e-4 : falloff;
        u.causticScale.value = v.uvScale_Stage ?? 0;
        u.causticScroll.value.set((v["uvScroll.x"] ?? 0) * (v.scrollSpeed_Stage ?? 0), (v["uvScroll.y"] ?? 0) * (v.scrollSpeed_Stage ?? 0));
        u.causticMaskThreshold.value = v.dotMaskThreshold_Stage ?? 0;
        u.causticMaskFallOff.value = v.dotMaskFallOff_Stage ?? 0;
        u.causticUpper.value = v.flipBookUpperDotMaskOpacity_Stage ?? 0;
        u.causticLower.value = v.flipBookLowerDotMaskOpacity_Stage ?? 0;
      }
      const toLight = lightAt(t, lightOut);
      if (heightFog) {
        // the characters' shadow colour (DirectionalLight's shadowColor; Cleista's default white)
        for (let c = 0; c < 3; c++) shadowColor[c] = sampleNumber(shadowPlans[c], t, 1);
        heightFog.setLight(toLight, shadowColor);
        heightFog.update(t);
      }
      return toLight && toLight.clone();
    },
    characterLight(n, t, insert = false) {
      const own = <T,>(m: Map<string, T>) => (insert && m.get(`${n}_insert`)) || m.get(`${n}`);
      const ca = LIGHT_PREFABS.characterAmbient, rl = LIGHT_PREFABS.rim;
      const v: number[] = [...ca.color, ca.intensity];
      for (const { g, channel } of own(characterPlans) ?? []) v[channel] = sampleNumber(g, t, v[channel]);
      // the components' targets (an insert's own where it has one)
      const named = (base: string, plans: Map<string, unknown>) =>
        insert && (componentDefaults.has(`${base}_insert`) || plans.has(`${n}_insert`)) ? `${base}_insert` : base;
      const ambientTarget = named(`Character${n}AmbientLight`, outlinePlans), rimTarget = named(`Character${n}RimLight`, rimPlans);
      // the outline: its tracks over the component's outline colour and blending (every dancer has the component:
      // SetupLightUtility loads one per character)
      const op = own(outlinePlans);
      const o = [...vec4(authored(ambientTarget, "outlineColor"), [...ca.outlineColor]), num(authored(ambientTarget, "outlineBlending"), ca.outlineBlending)];
      for (const { g, channel } of op ?? []) o[channel] = sampleNumber(g, t, o[channel]);
      const outline: CharacterLight["outline"] = { color: o.slice(0, 4), blending: o[4] };
      // the rim light (every dancer has one too): its tracks over the component's values
      const rp = own(rimPlans) ?? new Map<string, Track[]>();
      type RimNumber = { [K in keyof typeof rl]: (typeof rl)[K] extends number ? K : never }[keyof typeof rl];
      const value = (key: RimNumber) => sampleNumber(rp.get(key), t, num(authored(rimTarget, key), rl[key]));
      const rgba = (name: string, d: number[], alias?: string) => {
        const base = vec4(authored(rimTarget, name), d);
        return ["r", "g", "b", "a"].map((c, i) => sampleNumber(rp.get(`${name}.${c}`) ?? (alias ? rp.get(`${alias}.${c}`) : undefined), t, base[i]));
      };
      const key = `${n}${insert ? "_insert" : ""}`;
      const dir = rimDirs.get(key) ?? rimDirs.set(key, new THREE.Vector3()).get(key)!;
      const qr = rp.get("quaternion") ? sampleGroup(rp.get("quaternion")!, t) : undefined;
      if (value("directionMode") === 1 && viewer) {
        // a direction on screen: the camera's axes (Cleista's syncCamera, x negated as Unity's)
        const v = vec4(authored(rimTarget, "rimDirectionVector"), [...rl.rimDirectionVector]);
        const sv = [0, 1, 2].map((i) => sampleNumber(rp.get(`rimDirectionVector.${"xyz"[i]}`), t, v[i]));
        const e = viewer.matrixWorld.elements;
        dir.set(-e[0] * sv[0] - e[4] * sv[1] + e[8] * sv[2], -e[1] * sv[0] - e[5] * sv[1] + e[9] * sv[2], -e[2] * sv[0] - e[6] * sv[1] + e[10] * sv[2]);
        if (dir.lengthSq() > 1e-10) dir.normalize();
      } else if (qr && Array.isArray(qr.value)) dir.set(0, 0, 1).applyQuaternion(rimQ.fromArray(qr.value)).normalize();
      else dir.set(0, 0, 1); // none: the prefab's own rotation, the identity
      const rim: CharacterRim = {
        color: rgba("rimColor", [...rl.rimColor], "color"), shadowColor: rgba("shadowRimColor", [...rl.shadowRimColor]),
        useShadowColor: value("isUseShadowColor") >= 0.5, dir, range: value("range"),
        lightInfluence: value("lightInfluence"), edgeSmoothness: value("edgeSmoothness"),
        shadowSharpness: value("shadowSharpness"),
        emission: value("emission"),
      };
      return { ambient: [v[0], v[1], v[2]], intensity: v[3] * stageLight.sekaiAll.value, outline, rim };
    },
    dispose() {
      disposed = true;
      root.removeFromParent();
      root.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
      for (const m of [...materials.values(), ...colored.values(), ...adopted]) m.dispose();
      heightFog?.dispose();
      lensFlares?.dispose();
      planar?.dispose();
      for (const tex of textures) tex.dispose();
    },
  };
}

/** Point the members' toon light at `toLight` (three world space), keeping its colour. */
export function setToonLightDirection(toLight: THREE.Vector3) {
  (toonGlobals._MainLightPosition.value as THREE.Vector4).set(toLight.x, toLight.y, toLight.z, 0);
}
