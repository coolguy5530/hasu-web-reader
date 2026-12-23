import * as THREE from "three";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";
import type { StoryDof } from "./storyDof";
import { isSyntheticTwin } from "./cloth";
import { FINITE_COLOR } from "./shaders/finiteColor";

/**
 * The story camera's post-processing, as the game draws it (5.1.0, 2026-12-16): the forward renderer the story uses
 * (`UniversalRP-HighQuality` → `ForwardRenderer`, HDR on, LDR colour grading, in the APK's data.unity3d) carries the
 * `Guru2.SRP.PostProcess.ScPostProcessRenderFeature`, and every frame runs, in order:
 *
 * 1. `ScCharacterMaskPass` (event 250, Execute 0x7D6A600), only while a preset's `ScParaffinVolume` is on: the
 *    characters' renderers into a quarter-size R8 target cleared to 1, with its own depth, `Guru2/SRP/Mask/
 *    CharacterMask` writing 0.4. The story characters' `SchoolCharacterBearer` gives every renderer under them that
 *    pass: `ScCharacterBearer.Start` (0x7D73D48) passes null for an empty `CharacterMaskTargetShaderNames` (the
 *    asset's is empty) and `ScMaterialProxy.Factory` (0x7D699E0) then takes every renderer. Without paraffin the mask
 *    is the white texture.
 * 2. `ScGaussFilterPass` (event 549, RVAs Configure 0x7D6B618 / Execute 0x7D6B9F8): Soft Focus, always (the global
 *    `ScPostProcessData`: UsedSoftFocus on, SoftFocusIntensity 0.321, SoftFocusScatter 1.4), and the `ScBloomVolume`
 *    when a preset turns it on. Half-size targets: `Gauss Sampling` (bloom: URP's soft-knee threshold, on the
 *    gamma values) or `Gauss Blit` (a copy), the character mask (>= 0.5) in alpha, two diagonal Gauss passes (9 taps
 *    paired into 5, σ = min(scatter, 9), `_GaussSigmaMul` 0x7D6B5F4), then `Bloom & Soft Focus Composite` back into
 *    the camera's image: lerp(image, soft focus, 0.321) + bloom × tint × intensity. With bloom off the code blurs soft
 *    focus with pass 3 (GaussY) twice, not X then Y; that is what the game draws, so it's kept.
 * 3. URP's post-processing: the Bokeh depth of field (storyDof.ts), then UberPost's colour grading: the presets'
 *    `ColorAdjustments` override only saturation (+20, or 0 in the evening ones), LDR grading on the linear image
 *    clamped to [0, 1] (LutBuilderLdr: luma + (1 + sat / 100) × (c − luma), Rec. 709 luma).
 * 4. `ScUberPostPass` (event 600, Execute 0x7D71C3C) when a preset's `ScColorFilterVolume` is on: per volume (colour
 *    filter, paraffin) four screen-space gradations (`ScLUT` pass 0, `ScLUTPass.Execute` 0x7D6E93C), multiply /
 *    screen / additive / overlay, each lerp(colour2, colour1, t) with t = clamp(g + threshold) (1 with its gradation
 *    off), contrast t + c·t(1 − t), g = 0.5 + 0.5·√(W² + H²)/W · ((u, v) − 0.5)·(sin 2πr, cos 2πr) (v up). Overlay
 *    blends in gamma space, the rest in linear: lerp(c, overlay(c), I) × lerp(1, multiply, I) + additive·I, then a
 *    screen with I·screen. The paraffin result is multiplied by lerp(1, soft focus image, characterSampling) and
 *    shows where the character mask is under 0.5, the colour filter elsewhere, the boundary softened by the blurred
 *    mask. The game draws the gradations into 1/8-size targets and samples them back; here they're per pixel.
 *
 * `ScGTToneMappingVolume` is inactive in every preset. The presets (`Story/PresetPostProcess/PostProcessPresetMap`)
 * are below.
 */

type RGB = [number, number, number];

interface Gradation {
  /** colour1, colour2 (gamma, as the volume stores them), contrast, threshold, rotate (turns) */
  c1: RGB;
  c2: RGB;
  contrast: number;
  threshold: number;
  rotate: number;
}

/** A colour filter or paraffin volume; a gradation left out keeps the volume's defaults (its gradation off) */
interface Filter {
  intensity: number;
  multiply?: Gradation;
  additive?: Gradation;
  overlay?: Gradation;
}

interface Preset {
  saturation: number;
  colorFilter: Filter;
  paraffin?: Filter & { characterSampling: number };
}

const g = (c1: RGB, c2: RGB, contrast: number, threshold: number): Gradation => ({ c1, c2, contrast, threshold, rotate: 0 });
const BLUE_SKY = g([0.25, 0.5, 1], [0, 0, 0], 0, -0.62);
const OVERLAY_DAY = g([0.5, 0.5, 0.5], [0, 0, 0], 0, 0.5);
const day = (additive: Gradation): Filter => ({ intensity: 1, additive, overlay: OVERLAY_DAY });
const WARM = (c: RGB) => g(c, [0, 0, 0], -1, -0.55);
const EVENING_SHADE = g([1, 1, 1], [0.15, 0.09, 0.04], 0, 0.5);
/**
 * The nine profiles (`Story<Indoor|Outdoor><Time>VolumeProfile`, 2026-12-16), overridden values only: every one also
 * has ScBloomVolume (threshold 1.15, scatter 5.1, white, intensity 0.8); the volumes' defaults (their constructors):
 * multiply white, screen and additive black, overlay 0.5 grey, every gradation off.
 */
const PRESETS: Record<string, Preset> = {
  屋外朝: { saturation: 20, colorFilter: day(BLUE_SKY) },
  屋外昼: { saturation: 20, colorFilter: day(BLUE_SKY) },
  屋外夕方: {
    saturation: 0,
    colorFilter: { intensity: 1, additive: g([1, 0.56, 0], [0, 0, 0], 0, -0.62), overlay: g([0.5, 0.5, 0.5], [0.15, 0.05, 0], -0.5, 0.15) },
    paraffin: { intensity: 1, characterSampling: 0.5, multiply: EVENING_SHADE, additive: g([0.82, 0.54, 0], [0, 0, 0], -1.5, 0) },
  },
  屋外夜: {
    saturation: 20,
    colorFilter: { intensity: 1, additive: g([0, 0.25, 0.75], [0, 0, 0], 0, -0.6), overlay: g([0.5, 0.5, 0.5], [0, 0, 0], -0.5, 0.15) },
    paraffin: {
      intensity: 1,
      characterSampling: 0.5,
      multiply: g([0.9067703, 0.9009434, 1], [0.78, 0.77, 1], 0, 0),
      additive: g([0.56, 0.53, 1], [0, 0, 0], 0, -0.6),
    },
  },
  屋内朝: { saturation: 20, colorFilter: day(WARM([1, 0.9215686, 0.8039216])) },
  屋内昼: { saturation: 20, colorFilter: day(WARM([1, 0.9, 0.8])) },
  屋内夕方: {
    saturation: 0,
    colorFilter: { intensity: 1, additive: WARM([1, 0.67, 0.3]), overlay: g([0.5, 0.5, 0.5], [0.15, 0.05, 0], -0.35, 0.3) },
    paraffin: { intensity: 1, characterSampling: 0.5, multiply: EVENING_SHADE, additive: g([0.8207547, 0.5386203, 0], [0, 0, 0], -1.5, 0) },
  },
  屋内夜: { saturation: 20, colorFilter: day(WARM([1, 0.9215686, 0.8039216])) },
  屋内部室カーテン締め切り: { saturation: 20, colorFilter: day(WARM([1, 0.9215686, 0.8039216])) },
};

/** ScPostProcessData: Soft Focus (Anti-Alias) */
const SOFT_FOCUS = { intensity: 0.321, scatter: 1.4 };
/** every preset's ScBloomVolume */
const BLOOM = { threshold: 1.15, scatter: 5.1, intensity: 0.8 };
/** ScBloomVolume.cBloomScatterMax (the scatter parameter's max), which ScUberPostPass divides the mask blend by */
const BLOOM_SCATTER_MAX = 20;
/** ScCharacterMaskPass: ScPostProcessData.CharactrerMaskDownSampling (Quad), the CharacterMask shader's Default value */
const MASK_DOWNSAMPLE = 4;
const MASK_CHARACTER = 0.4;
/** the layer the character mask draws (character meshes get it besides their own) */
export const CHARACTER_MASK_LAYER = 7;
/** ScGaussFilterPass.cGaussKernel */
const GAUSS_KERNEL = 9;

/** Mathf.GammaToLinearSpace (the exact sRGB curve) */
const gammaToLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const COMMON = /* glsl */ `
varying vec2 vUv;
// Color.hlsl SRGBToLinear / LinearToSRGB, as the Sc shaders inline them (min(c, 100) first, like their programs)
vec3 srgbToLinear(vec3 c) { c = min(c, 100.0); return mix(c * 0.0773993805, pow((c + 0.055) * 0.947867334, vec3(2.4)), step(vec3(0.04045), c)); }
vec3 linearToSrgb(vec3 c) { return mix(c * 12.9232101, 1.055 * pow(abs(c), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c)); }
${FINITE_COLOR}`;

/** ScGaussSampling pass 0 (Gauss Sampling, bloom) or 1 (Gauss Blit), into a half-size target */
const SAMPLING = /* glsl */ `
${COMMON}
uniform sampler2D tSource;
uniform sampler2D tMask;      // _ScCharacterMask: 0.4 on the characters, 1 elsewhere (white without paraffin)
uniform vec4 uBloomThreshold; // vScBloomThreshold: threshold, knee (GammaToLinear(threshold), half of it)
uniform bool uBloom;
void main() {
  vec3 c = finiteColor(texture2D(tSource, vUv).rgb);
  if (uBloom) {
    float br = max(c.z, max(c.y, c.x));
    float soft = clamp(br - uBloomThreshold.x + uBloomThreshold.y, 0.0, uBloomThreshold.y * 2.0);
    soft = soft * soft / (uBloomThreshold.y * 4.0 + 1e-4);
    c *= max(soft, br - uBloomThreshold.x) / max(br, 1e-4);
  }
  gl_FragColor = vec4(c, texture2D(tMask, vUv).r >= 0.5 ? 1.0 : 0.0);
}`;

/** ScGaussFilter's GaussX (dir (0.707, 0.707)) / GaussY (dir (-0.707, 0.707)), 9 taps paired */
const GAUSS = /* glsl */ `
${COMMON}
uniform sampler2D tSource;
uniform vec2 uSigmaMul; // vScSigmaMul: sigma, step multiplier
uniform vec2 uDir;
uniform vec2 uTexel;    // 1 / _ScreenParams.xy: the camera's pixels, not the half-size target's
void main() {
  vec4 src = texture2D(tSource, vUv);
  if (uSigmaMul.x * uSigmaMul.y <= 0.0) { gl_FragColor = src; return; }
  float norm = 1.0 / (uSigmaMul.x * 2.50662827);
  float s2 = uSigmaMul.x * uSigmaMul.x;
  vec4 acc = vec4(0.0);
  float wsum = 0.0;
  const int K = ${GAUSS_KERNEL >> 1};
  for (int i = -K; i <= K; i += 2) {
    float fi = float(i);
    vec2 uv = vUv + uTexel * (fi + 0.5) * uSigmaMul.y * uDir;
    float w = norm * exp(-(fi * fi) / s2) + norm * exp(-((fi + 1.0) * (fi + 1.0)) / s2) * uSigmaMul.y;
    acc += texture2D(tSource, uv) * w;
    wsum += w;
  }
  gl_FragColor = acc / wsum;
}`;

/** one ScLUT pass 0's uniforms: x multiply, y screen, z additive, w overlay; colours linear */
const FILTER_UNIFORMS = (p: string) => /* glsl */ `
uniform float u${p}Intensity;
uniform vec4 u${p}Contrast, u${p}Threshold, u${p}Gradation, u${p}Rotate;
uniform vec3 u${p}Multiply1, u${p}Multiply2, u${p}Screen1, u${p}Screen2, u${p}Additive1, u${p}Additive2, u${p}Overlay1, u${p}Overlay2;
`;
const FILTER_CALL = (p: string) =>
  `colorFilter(src, u${p}Intensity, u${p}Contrast, u${p}Threshold, u${p}Gradation, u${p}Rotate, u${p}Multiply1, u${p}Multiply2, ` +
  `u${p}Screen1, u${p}Screen2, u${p}Additive1, u${p}Additive2, u${p}Overlay1, u${p}Overlay2)`;

/**
 * Bloom & Soft Focus Composite, then (without COMPOSITE_ONLY) URP UberPost's LDR grading and the Sc uber pass: the colour filter, and
 * the paraffin on the characters. Run as one pass when there's no depth of field between them; with it, once as
 * COMPOSITE_ONLY (into the DOF's input) and once with the composite's intensities at 0.
 */
const FINAL = /* glsl */ `
${COMMON}
uniform sampler2D tSource;
uniform sampler2D tSoftFocus;
uniform sampler2D tBloom;
uniform sampler2D tMask;       // _ScCharacterMask
uniform sampler2D tFilterMask; // _ScColorFilterMask: the wider blur's alpha (the blurred character mask)
uniform float uSoftFocusIntensity;
uniform float uBloomIntensity; // × the (linear) tint, white
uniform float uSaturation;     // _HueSatCon.y: 1 + saturation / 100
uniform bool uColorFilter;     // the uber pass runs (a preset's colour filter is on)
uniform float uDiag;           // vScColorFilterParams.x in the LUT pass: 0.5 sqrt(W^2 + H^2) / W
uniform float uMaskBlend;      // vScColorFilterParams.w: max(bloom intensity x scatter, soft focus intensity x scatter) / 20
uniform float uCharacterSampling; // vScColorFilterParams.z: the paraffin's characterSampling
${FILTER_UNIFORMS("Cf")}
${FILTER_UNIFORMS("Pf")}
// ScLUT pass 0 (the vertex gradient, then the fragment's threshold and contrast, per pixel here), then the uber pass's
// blend of one volume over the camera's image src (gamma): linear result
vec3 colorFilter(vec3 src, float I, vec4 contrast, vec4 threshold, vec4 gradation, vec4 rotate, vec3 mul1, vec3 mul2,
                 vec3 scr1, vec3 scr2, vec3 add1, vec3 add2, vec3 ovl1, vec3 ovl2) {
  vec2 d = vUv - 0.5;
  vec4 ang = rotate * 6.28318548;
  vec4 grad = vec4(dot(vec2(sin(ang.x), cos(ang.x)) * uDiag, d), dot(vec2(sin(ang.y), cos(ang.y)) * uDiag, d),
                   dot(vec2(sin(ang.z), cos(ang.z)) * uDiag, d), dot(vec2(sin(ang.w), cos(ang.w)) * uDiag, d)) + 0.5;
  vec4 t = clamp(gradation * (grad - 1.0) + threshold + 1.0, 0.0, 1.0);
  t = clamp(t + contrast * (t - t * t), 0.0, 1.0);
  vec3 add = clamp(mix(add2, add1, t.z), 0.0, 1.0);
  vec3 mul = clamp(mix(mul2, mul1, t.x), 0.0, 1.0);
  vec3 scr = clamp(mix(scr2, scr1, t.y), 0.0, 1.0);
  vec3 ovl = linearToSrgb(clamp(mix(ovl2, ovl1, t.w), 0.0, 1.0));
  vec3 srcL = srgbToLinear(src);
  vec3 srcG = linearToSrgb(srcL);
  vec3 hi = step(vec3(0.5), srcG), lo = step(srcG, vec3(0.5));
  vec3 ov = ovl * 2.0 * srcG * lo + (1.0 - 2.0 * (1.0 - ovl) * (1.0 - srcG)) * hi;
  vec3 x = mix(srcL, clamp(srgbToLinear(ov), 0.0, 1.0), I);
  x = x * (I * (mul - 1.0) + 1.0) + add * I;
  return 1.0 - (1.0 - x) * (1.0 - I * scr);
}
void main() {
  vec3 src = finiteColor(texture2D(tSource, vUv).rgb);
  vec3 sf = texture2D(tSoftFocus, vUv).rgb;
  vec3 c = mix(src, sf, uSoftFocusIntensity) + texture2D(tBloom, vUv).rgb * uBloomIntensity;
#ifdef COMPOSITE_ONLY
  gl_FragColor = vec4(c, 1.0);
  return;
#endif

  // UberPost (UNITY_COLORSPACE_GAMMA): to linear, LDR grading (the LUT's input and output clamped), back to sRGB
  vec3 lin = clamp(srgbToLinear(c), 0.0, 1.0);
  float luma = dot(lin, vec3(0.2126729, 0.7151522, 0.0721750));
  lin = clamp(vec3(luma) + uSaturation * (lin - vec3(luma)), 0.0, 1.0);
  c = linearToSrgb(lin);

  if (uColorFilter) {
    src = c;
    vec3 cf = ${FILTER_CALL("Cf")};
    vec3 pf = ${FILTER_CALL("Pf")};
    // the paraffin times the soft focus image (vScColorFilterParams2.x = 1: soft focus is on), characterSampling of it
    pf *= uCharacterSampling * (srgbToLinear(sf) - 1.0) + 1.0;
    // m: 1 off the characters (mask >= 0.5), there blended toward the blurred mask; 1 everywhere without paraffin
    float character = texture2D(tMask, vUv).r >= 0.5 ? 1.0 : 0.0;
    float m = clamp(uMaskBlend, 0.0, 1.0) * (texture2D(tFilterMask, vUv).a - character) + character;
    if (uPfIntensity <= 0.0) m = 1.0;
    c = linearToSrgb(m * (cf - pf) + pf);
  }
  gl_FragColor = vec4(c, 1.0); // gamma values, written as they are (no output encoding)
}`;


const pass = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>, defines: Record<string, string> = {}) =>
  new FullScreenQuad(
    new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, defines, depthTest: false, depthWrite: false, toneMapped: false })
  );

const solid = (v: number) => {
  const t = new THREE.DataTexture(new Uint8Array([v, v, v, 255]), 1, 1, THREE.RGBAFormat);
  t.needsUpdate = true;
  return t;
};
const BLACK = solid(0);
const WHITE = solid(255);
const DIAG_X = new THREE.Vector2(0.707, 0.707);
const DIAG_Y = new THREE.Vector2(-0.707, 0.707);

const lin3 = (c: RGB) => new THREE.Vector3(gammaToLinear(c[0]), gammaToLinear(c[1]), gammaToLinear(c[2]));
/** _GaussSigmaMul: sigma = min(blur, kernel), step multiplier blur / kernel past it */
const sigmaMul = (blur: number) => new THREE.Vector2(Math.min(blur, GAUSS_KERNEL), blur > GAUSS_KERNEL ? blur / GAUSS_KERNEL : 1);

/** A volume's uniforms (FILTER_UNIFORMS), at its constructor's defaults with intensity 0 */
function filterUniforms(p: string): Record<string, THREE.IUniform> {
  return {
    [`u${p}Intensity`]: { value: 0 },
    [`u${p}Contrast`]: { value: new THREE.Vector4() },
    [`u${p}Threshold`]: { value: new THREE.Vector4() },
    [`u${p}Gradation`]: { value: new THREE.Vector4() },
    [`u${p}Rotate`]: { value: new THREE.Vector4() },
    [`u${p}Multiply1`]: { value: lin3([1, 1, 1]) },
    [`u${p}Multiply2`]: { value: lin3([1, 1, 1]) },
    [`u${p}Screen1`]: { value: lin3([0, 0, 0]) },
    [`u${p}Screen2`]: { value: lin3([0, 0, 0]) },
    [`u${p}Additive1`]: { value: lin3([0, 0, 0]) },
    [`u${p}Additive2`]: { value: lin3([0, 0, 0]) },
    [`u${p}Overlay1`]: { value: lin3([0.5, 0.5, 0.5]) },
    [`u${p}Overlay2`]: { value: lin3([0.5, 0.5, 0.5]) },
  };
}

/** ScLUTPass.Execute's vectors for one volume: x multiply, y screen, z additive, w overlay; a gradation that's off has
 * threshold 0 and gradation intensity 0 (t = 1, colour1) */
function setFilter(u: Record<string, THREE.IUniform>, p: string, f: Filter | undefined): void {
  u[`u${p}Intensity`].value = f?.intensity ?? 0;
  const groups = [f?.multiply, undefined, f?.additive, f?.overlay];
  u[`u${p}Contrast`].value.fromArray(groups.map((x) => x?.contrast ?? 0));
  u[`u${p}Threshold`].value.fromArray(groups.map((x) => x?.threshold ?? 0));
  u[`u${p}Gradation`].value.fromArray(groups.map((x) => (x ? 1 : 0)));
  u[`u${p}Rotate`].value.fromArray(groups.map((x) => x?.rotate ?? 0));
  u[`u${p}Multiply1`].value = lin3(f?.multiply?.c1 ?? [1, 1, 1]);
  u[`u${p}Multiply2`].value = lin3(f?.multiply?.c2 ?? [1, 1, 1]);
  u[`u${p}Additive1`].value = lin3(f?.additive?.c1 ?? [0, 0, 0]);
  u[`u${p}Additive2`].value = lin3(f?.additive?.c2 ?? [0, 0, 0]);
  u[`u${p}Overlay1`].value = lin3(f?.overlay?.c1 ?? [0.5, 0.5, 0.5]);
  u[`u${p}Overlay2`].value = lin3(f?.overlay?.c2 ?? [0.5, 0.5, 0.5]);
}


export class StoryPost {
  /** the camera's image: half float (HDR on), 2× MSAA, depth for the DOF */
  private readonly scene: THREE.WebGLRenderTarget;
  private readonly mask: THREE.WebGLRenderTarget;
  private readonly bloomPing: THREE.WebGLRenderTarget;
  private readonly bloomPong: THREE.WebGLRenderTarget;
  private readonly sfPing: THREE.WebGLRenderTarget;
  private readonly sfPong: THREE.WebGLRenderTarget;
  /** the composite (the DOF's input) and the DOF's output, when the DOF is on */
  private readonly composite: THREE.WebGLRenderTarget;
  private readonly dofOut: THREE.WebGLRenderTarget;
  private readonly samplingPass: FullScreenQuad;
  private readonly gaussPass: FullScreenQuad;
  private readonly finalPass: FullScreenQuad;
  /** the same program as COMPOSITE_ONLY (sharing its uniforms), into the DOF's input */
  private readonly compositePass: FullScreenQuad;
  /** character meshes whose mask program is compiled (their layer set); one render-time compile runs at a time */
  private maskWarm = new WeakSet<THREE.Object3D>();
  private maskCompiling: Promise<unknown> | null = null;
  /** Guru2/SRP/Mask/CharacterMask: _Attribute Default (0.4; SchoolCharacterBearer.IsHairRenderers is false), and the
   * shader's default culling (back faces), as the game draws it */
  private readonly maskMaterial = new THREE.MeshBasicMaterial({
    color: new THREE.Color().setRGB(MASK_CHARACTER, MASK_CHARACTER, MASK_CHARACTER, THREE.LinearSRGBColorSpace),
    toneMapped: false,
  });
  private readonly size = new THREE.Vector2();
  private readonly clearColor = new THREE.Color();
  private preset: Preset | null = null;
  /** half-float colour targets can be rendered to (EXT_color_buffer_float / _half_float); without, none of this */
  readonly supported: boolean;
  private compiled = false;

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    if (import.meta.env.DEV && THREE.REVISION !== "187") console.warn(`three r${THREE.REVISION}: check renderMask's frame step-back`);
    this.supported = renderer.extensions.has("EXT_color_buffer_float") || renderer.extensions.has("EXT_color_buffer_half_float");
    // UniversalRP-HighQuality's MSAA is 2× (the DOF had 4× while it owned the target)
    const samples = Math.min(2, renderer.capabilities.maxSamples);
    const depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedInt248Type);
    depthTexture.format = THREE.DepthStencilFormat; // the toon materials use stencil
    // half float: an 8-bit target with the sRGB colour space below gets an SRGB8_ALPHA8 resolve texture under an RGBA8
    // multisampled buffer, and the resolve fails (black frame)
    this.scene = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples, depthTexture, stencilBuffer: true });
    // The canvas's values, not linear ones: the toon materials write gamma values as they are, three's own materials
    // (the background, props) encode for the output, and three (r170 to r187) encodes for a render target only when it's flagged
    // as an XR one (its colour space then plays the canvas's: WebGLPrograms outputColorSpace, three.js#23278). The
    // flag changes nothing else for a target without external textures.
    this.scene.texture.colorSpace = THREE.SRGBColorSpace;
    (this.scene as THREE.WebGLRenderTarget & { isXRRenderTarget: boolean }).isXRRenderTarget = true;
    this.mask = new THREE.WebGLRenderTarget(1, 1, { format: THREE.RedFormat, type: THREE.UnsignedByteType });
    const half = { type: THREE.HalfFloatType, depthBuffer: false };
    this.bloomPing = new THREE.WebGLRenderTarget(1, 1, half);
    this.bloomPong = new THREE.WebGLRenderTarget(1, 1, half);
    this.sfPing = new THREE.WebGLRenderTarget(1, 1, half);
    this.sfPong = new THREE.WebGLRenderTarget(1, 1, half);
    this.composite = new THREE.WebGLRenderTarget(1, 1, half);
    this.dofOut = new THREE.WebGLRenderTarget(1, 1, half);
    this.samplingPass = pass(SAMPLING, {
      tSource: { value: this.scene.texture },
      tMask: { value: WHITE },
      uBloomThreshold: { value: new THREE.Vector4() },
      uBloom: { value: false },
    });
    this.gaussPass = pass(GAUSS, {
      tSource: { value: null },
      uSigmaMul: { value: new THREE.Vector2() },
      uDir: { value: DIAG_X },
      uTexel: { value: new THREE.Vector2() },
    });
    this.finalPass = pass(FINAL, {
      tSource: { value: this.scene.texture },
      tSoftFocus: { value: this.sfPong.texture },
      tBloom: { value: BLACK },
      tMask: { value: WHITE },
      tFilterMask: { value: BLACK },
      uSoftFocusIntensity: { value: SOFT_FOCUS.intensity },
      uBloomIntensity: { value: 0 },
      uSaturation: { value: 1 },
      uColorFilter: { value: false },
      uDiag: { value: 0.5 },
      uMaskBlend: { value: 0 },
      uCharacterSampling: { value: 0 },
      ...filterUniforms("Cf"),
      ...filterUniforms("Pf"),
    });
    this.compositePass = pass(FINAL, (this.finalPass.material as THREE.ShaderMaterial).uniforms, { COMPOSITE_ONLY: "" });
  }

  /** The scene target's depth, for the DOF. */
  get depthTexture(): THREE.DepthTexture {
    return this.scene.depthTexture as THREE.DepthTexture;
  }

  /**
   * The line's or event's `lighting.postEffect` (プリセットポストエフェクト開始 / 終了): the preset's volume, at once
   * (PresetPostProcessStartCommand instantiates a weight-1 global volume, `Story/PresetPostProcess/PostProcessPresetMap`).
   */
  setPreset(name: string | null | undefined): void {
    const preset = (name && PRESETS[name]) || null;
    if (name && !preset) console.warn(`[StoryPost] unknown post effect preset ${name}`);
    this.preset = preset;
    const u = (this.finalPass.material as THREE.ShaderMaterial).uniforms;
    u.uSaturation.value = 1 + (preset?.saturation ?? 0) / 100;
    // ScUberPostPass runs when the colour filter or the paraffin is on (ScColorFilterVolume.IsActive: intensity > 0)
    u.uColorFilter.value = Boolean(preset && (preset.colorFilter.intensity > 0 || (preset.paraffin?.intensity ?? 0) > 0));
    setFilter(u, "Cf", preset?.colorFilter);
    setFilter(u, "Pf", preset?.paraffin);
    u.uCharacterSampling.value = preset?.paraffin?.characterSampling ?? 0;
    // vScColorFilterParams.w: max(bloom intensity × scatter / its max, soft focus intensity × scatter / 20); every
    // preset has bloom
    u.uMaskBlend.value = Math.max(preset ? (BLOOM.intensity * BLOOM.scatter) / BLOOM_SCATTER_MAX : 0, (SOFT_FOCUS.intensity * SOFT_FOCUS.scatter) / 20);
  }

  /**
   * The programs, before the first frame needs them: each for the target it draws into (three keys a program on the
   * target's colour space: the passes into half-float targets are linear, the last pass is the canvas's).
   */
  compile(): void {
    if (this.compiled || !this.supported) return;
    this.compiled = true;
    const cam = new THREE.OrthographicCamera();
    const quad = new THREE.PlaneGeometry(2, 2);
    const prev = this.renderer.getRenderTarget();
    const warm = (p: FullScreenQuad, target: THREE.WebGLRenderTarget | null) => {
      this.renderer.setRenderTarget(target);
      this.renderer.compile(new THREE.Mesh(quad, p.material as THREE.Material), cam);
    };
    warm(this.samplingPass, this.sfPong);
    warm(this.gaussPass, this.sfPing);
    warm(this.compositePass, this.composite);
    warm(this.finalPass, null);
    this.renderer.setRenderTarget(prev);
    quad.dispose();
  }

  private blur(from: THREE.WebGLRenderTarget, via: THREE.WebGLRenderTarget, sigma: THREE.Vector2, first: THREE.Vector2, second: THREE.Vector2): void {
    const u = (this.gaussPass.material as THREE.ShaderMaterial).uniforms;
    u.uSigmaMul.value.copy(sigma);
    u.tSource.value = from.texture;
    u.uDir.value = first;
    this.renderer.setRenderTarget(via);
    this.gaussPass.render(this.renderer);
    u.tSource.value = via.texture;
    u.uDir.value = second;
    this.renderer.setRenderTarget(from);
    this.gaussPass.render(this.renderer);
  }

  /** The meshes under `roots` not drawn into the mask yet (the outline and depth twins never are). */
  private freshMaskMeshes(roots: Iterable<THREE.Object3D>): THREE.Mesh[] {
    const fresh: THREE.Mesh[] = [];
    for (const root of roots) {
      root.traverse((o) => {
        if ((o as THREE.Mesh).isMesh && !isSyntheticTwin(o) && !this.maskWarm.has(o)) fresh.push(o as THREE.Mesh);
      });
    }
    return fresh;
  }

  /**
   * Compile the mask programs of `roots` for the mask target: every mesh under them on the bearer's mask material for
   * the compile (its own skinning and morph variant each; only mask variants are built). At once with `sync`, else
   * compileAsync's promise.
   */
  private compileMask(roots: THREE.Object3D[], scene: THREE.Scene, camera: THREE.Camera, sync: boolean): Promise<unknown> {
    const renderer = this.renderer;
    const meshes: THREE.Mesh[] = [];
    for (const root of roots) root.traverse((o) => (o as THREE.Mesh).isMesh && meshes.push(o as THREE.Mesh));
    const own = meshes.map((m) => m.material);
    for (const m of meshes) m.material = this.maskMaterial;
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(this.mask);
    let done: Promise<unknown> = Promise.resolve();
    if (sync) roots.forEach((root) => renderer.compile(root, camera, scene));
    else done = Promise.all(roots.map((root) => renderer.compileAsync(root, camera, scene)));
    renderer.setRenderTarget(prev);
    meshes.forEach((m, i) => (m.material = own[i]));
    return done.catch(() => {});
  }

  /** Meshes whose mask programs are ready: drawn into the mask from now on */
  private warmMask(fresh: THREE.Mesh[]): void {
    for (const m of fresh) {
      m.layers.enable(CHARACTER_MASK_LAYER);
      this.maskWarm.add(m);
    }
  }

  /**
   * A character model's mask programs, before a line shows her (StageCanvas.prepareGpu, in the line's gate), so the
   * first frame under a preset with paraffin has her in the mask: the novel view's frozen picture can be that frame
   * (105-ep5-part7's school gate, #131).
   */
  prepareMask(root: THREE.Object3D, scene: THREE.Scene, camera: THREE.Camera): Promise<void> {
    const fresh = this.supported ? this.freshMaskMeshes([root]) : [];
    if (!fresh.length) return Promise.resolve();
    return this.compileMask([root], scene, camera, false).then(() => this.warmMask(fresh));
  }

  /** The GL context was restored: every mask program is gone */
  forgetMask(): void {
    this.maskWarm = new WeakSet();
  }

  /**
   * ScCharacterMaskPass: the characters' meshes (`characters`, their roots), 0.4 over a clear of 1, own depth. Their
   * mask programs come from the line's gate (prepareMask); a mesh new since (a hand prop, a stand-in) compiles here,
   * asynchronously so the line doesn't hitch (it joins the mask once ready; the rest of the cast is drawn meanwhile), or
   * at once with `sync` (a frame that stays on screen). Call it right after the scene's render (below).
   */
  private renderMask(scene: THREE.Scene, camera: THREE.PerspectiveCamera, characters: Iterable<THREE.Object3D>, sync: boolean): void {
    const renderer = this.renderer;
    const roots = [...characters];
    const fresh = this.freshMaskMeshes(roots);
    if (fresh.length && sync) {
      void this.compileMask(roots, scene, camera, true);
      this.warmMask(fresh);
      this.maskCompiling = null;
    } else if (fresh.length && !this.maskCompiling) {
      const p: Promise<void> = this.compileMask(roots, scene, camera, false).then(() => {
        this.warmMask(fresh);
        if (this.maskCompiling === p) this.maskCompiling = null;
      });
      this.maskCompiling = p;
    }
    const layers = camera.layers.mask;
    const background = scene.background;
    const override = scene.overrideMaterial;
    renderer.getClearColor(this.clearColor);
    const clearAlpha = renderer.getClearAlpha();
    camera.layers.set(CHARACTER_MASK_LAYER);
    scene.background = null;
    scene.overrideMaterial = this.maskMaterial;
    renderer.setClearColor(0xffffff, 1);
    renderer.setRenderTarget(this.mask); // autoClear clears it
    // the same frame as the scene's render just before: three updates each skeleton (bone matrices, bone texture upload)
    // and geometry once per info.render.frame, which every render() call steps on, so without this the mask redid the
    // cast's skinning (105-ep5-part4 line 34 on an M5 Max: 0.50 → 0.28 ms GPU/frame at 786×442, the same as no mask,
    // identical pixels; docs/story-reader.md, "Post-processing"). Leans on three's internals (WebGLObjects.update's
    // updateMap, WebGLRenderer.render's frame++, which r187 moved before projectObject: the step-back still lands on the
    // scene pass's number; checked on r187, warned in the constructor): on upgrades, check the mask follows the poses.
    // The world matrices are the scene pass's too.
    renderer.info.render.frame--;
    const matrixAuto = scene.matrixWorldAutoUpdate;
    scene.matrixWorldAutoUpdate = false;
    renderer.render(scene, camera);
    scene.matrixWorldAutoUpdate = matrixAuto;
    camera.layers.mask = layers;
    scene.background = background;
    scene.overrideMaterial = override;
    renderer.setClearColor(this.clearColor, clearAlpha);
  }

  /**
   * Draw the frame: the scene, soft focus and bloom, the depth of field when `dof` is on, colour grading and the
   * colour filter (and on `characters`, the roots of the cast's models, the paraffin). `still`: the frame stays on screen
   * (novel mode's frozen picture), so it can't go without the paraffin's mask (renderMask). False when half-float
   * targets aren't available (draw the scene directly then).
   */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, now: number, dof: StoryDof | null,
         characters: Iterable<THREE.Object3D>, still = false): boolean {
    if (!this.supported) return false;
    if (!this.compiled) this.compile();
    renderer.getDrawingBufferSize(this.size);
    const w = Math.max(1, Math.floor(this.size.x)), h = Math.max(1, Math.floor(this.size.y));
    // eScDownSampling.Half (ScPostProcessData.GaussDownSampling 2)
    const wh = Math.max(1, Math.floor(w / 2)), hh = Math.max(1, Math.floor(h / 2));
    if (this.scene.width !== w || this.scene.height !== h) {
      this.scene.setSize(w, h);
      for (const t of [this.bloomPing, this.bloomPong, this.sfPing, this.sfPong]) t.setSize(wh, hh);
      this.mask.setSize(Math.max(1, Math.floor(w / MASK_DOWNSAMPLE)), Math.max(1, Math.floor(h / MASK_DOWNSAMPLE)));
    }
    const prevTarget = renderer.getRenderTarget();
    const autoClear = renderer.autoClear;
    renderer.setRenderTarget(this.scene);
    renderer.render(scene, camera); // autoClear clears it
    // after the scene, to reuse its skinning (renderMask)
    const paraffin = (this.preset?.paraffin?.intensity ?? 0) > 0;
    if (paraffin) this.renderMask(scene, camera, characters, still);
    const maskTex = paraffin ? this.mask.texture : WHITE;
    renderer.autoClear = false; // every pass below covers its whole target

    const bloom = this.preset !== null; // every preset turns ScBloomVolume on
    const sampling = (this.samplingPass.material as THREE.ShaderMaterial).uniforms;
    const gauss = (this.gaussPass.material as THREE.ShaderMaterial).uniforms;
    const final = (this.finalPass.material as THREE.ShaderMaterial).uniforms;
    gauss.uTexel.value.set(1 / w, 1 / h);
    sampling.tMask.value = maskTex;
    final.tMask.value = maskTex;
    // soft focus: Gauss Blit, then (bloom on: the MRT passes) X and Y, or (bloom off) Y twice
    sampling.uBloom.value = false;
    renderer.setRenderTarget(this.sfPong);
    this.samplingPass.render(renderer);
    this.blur(this.sfPong, this.sfPing, sigmaMul(SOFT_FOCUS.scatter), bloom ? DIAG_X : DIAG_Y, DIAG_Y);
    if (bloom) {
      const t = gammaToLinear(BLOOM.threshold);
      sampling.uBloom.value = true;
      sampling.uBloomThreshold.value.set(t, t * 0.5, 0, 0);
      renderer.setRenderTarget(this.bloomPong);
      this.samplingPass.render(renderer);
      this.blur(this.bloomPong, this.bloomPing, sigmaMul(BLOOM.scatter), DIAG_X, DIAG_Y);
      final.tBloom.value = this.bloomPong.texture;
      final.uBloomIntensity.value = BLOOM.intensity;
    } else {
      final.tBloom.value = BLACK;
      final.uBloomIntensity.value = 0;
    }
    // _ScColorFilterMask: with paraffin on, the alpha of whichever blur is wider (bloom's in every preset)
    const bloomWider = bloom && (BLOOM.intensity * BLOOM.scatter) / BLOOM_SCATTER_MAX > (SOFT_FOCUS.intensity * SOFT_FOCUS.scatter) / 20;
    final.tFilterMask.value = paraffin ? (bloomWider ? this.bloomPong.texture : this.sfPong.texture) : BLACK;
    final.uDiag.value = (0.5 * Math.hypot(w, h)) / w;

    if (dof?.active) {
      // full-size targets only the DOF needs, sized while it's on
      if (this.composite.width !== w || this.composite.height !== h) {
        this.composite.setSize(w, h);
        this.dofOut.setSize(w, h);
      }
      final.tSource.value = this.scene.texture;
      renderer.setRenderTarget(this.composite);
      this.compositePass.render(renderer);
      dof.apply(renderer, this.composite.texture, this.depthTexture, w, h, camera, now, this.dofOut);
      final.tSource.value = this.dofOut.texture;
      final.uSoftFocusIntensity.value = 0;
      final.uBloomIntensity.value = 0;
    } else {
      final.tSource.value = this.scene.texture;
    }
    renderer.setRenderTarget(prevTarget);
    this.finalPass.render(renderer);
    final.uSoftFocusIntensity.value = SOFT_FOCUS.intensity;
    renderer.autoClear = autoClear;
    return true;
  }

  dispose(): void {
    for (const t of [this.scene, this.mask, this.bloomPing, this.bloomPong, this.sfPing, this.sfPong, this.composite, this.dofOut]) t.dispose();
    this.scene.depthTexture?.dispose();
    this.maskMaterial.dispose();
    for (const p of [this.samplingPass, this.gaussPass, this.finalPass, this.compositePass]) {
      (p.material as THREE.Material).dispose();
      p.dispose();
    }
  }
}
