import * as THREE from "three";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";

/**
 * The story's depth of field (`被写界深度開始 / 変更 / 終了`), as the game draws it: URP 14's Bokeh DepthOfField
 * (Unity 2022.3.62's com.unity.render-pipelines.universal 14.0.12), ported pass for pass from
 * `PostProcessPass.DoBokehDepthOfField` / `PrepareBokehKernel` and `Shaders/PostProcessing/BokehDepthOfField.shader`.
 *
 * The game: `DepthOfFieldStartCommand` (5.1.0 RVA 0x4138A64) instantiates `Story/PostProcessDepthOfFieldVolume`, a
 * global Volume (weight 1) whose profile's DepthOfField is Bokeh with 5 blades, curvature 1, rotation 0, and `Set`
 * (0x4138AAC) writes the command's operands to focusDistance (m), focalLength (mm) and aperture (f-stop).
 * `DepthOfFieldChangeCommand.TweenSet` (0x4138234) DOTween.To's each of them over its time (DOTween's default ease,
 * OutQuad); the end command removes the volume. The camera is the story camera (vertical FOV 10°, near 0.3).
 *
 * URP: maxCoC = (A F) / (P - F) with F = focalLength / 1000, A = focalLength / aperture, P = focusDistance; a pixel at
 * eye depth d has CoC (1 - P / d) maxCoC, clamped to [-1, 1], times maxRadius = min(0.05, 14 px / height) of the
 * screen height: at most 14 pixels at any resolution. Passes: CoC (full size, R8), prefilter (half size: 4 taps,
 * largest CoC, CoC-premultiplied colour), the 42-tap bokeh blur, a 4-tap tent, then the composite over the full-size
 * image. The game renders in gamma space, so the shader's UNITY_COLORSPACE_GAMMA branches apply: the prefilter turns
 * the (CoC-premultiplied) colour linear, the blur runs linear, and the composite turns the image linear, blends and
 * writes it back as gamma. The scene target holds what the canvas would (see the constructor).
 */

export interface DofParams {
  focusDistance: number;
  focalLength: number;
  aperture: number;
}

/** the profile's blades (Story/PostProcessDepthOfFieldVolume) */
const BLADES = { count: 5, curvature: 1, rotation: 0 };
const SAMPLE_COUNT = 42;

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const COMMON = /* glsl */ `
uniform vec4 uSourceSize; // full size: w, h, 1/w, 1/h (PostProcessUtils.SetSourceSize)
uniform vec4 uCoCParams;  // focus distance, max CoC, max radius, 1 / aspect
varying vec2 vUv;
#define FocusDist uCoCParams.x
#define MaxCoC uCoCParams.y
#define MaxRadius uCoCParams.z
float max3(float a, float b, float c) { return max(a, max(b, c)); }
// Color.hlsl SRGBToLinear / LinearToSRGB (the exact curves; URP's fast-conversion keyword is off by default)
vec3 srgbToLinear(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c)); }
vec3 linearToSrgb(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c)); }
float min3(float a, float b, float c) { return min(a, min(b, c)); }
// URP's Stop NaN pass (StopNaN.shader): a texel with a NaN or ±Inf channel turns black. The bit test is Common.hlsl's
// IsNaN / IsInf, which fast maths can't fold away. Negative channels become 0, as an 8-bit or R11G11B10 target stores
// them (srgbToLinear's pow would make them NaN). Without this one bad texel of the scene target reaches every bokeh
// tap that covers it, up to maxRadius around, and the composite draws a black disc.
vec3 finiteColor(vec3 c) {
  return any(greaterThanEqual(floatBitsToUint(c) & 0x7FFFFFFFu, uvec3(0x7F800000u))) ? vec3(0.0) : max(c, 0.0);
}
`;

const COC = /* glsl */ `
#include <packing>
${COMMON}
uniform sampler2D tDepth;
uniform float uNear;
uniform float uFar;
void main() {
  float depth = texture2D(tDepth, vUv).x;
  float linearEyeDepth = -perspectiveDepthToViewZ(depth, uNear, uFar);
  float coc = (1.0 - FocusDist / linearEyeDepth) * MaxCoC;
  float nearCoC = clamp(coc, -1.0, 0.0);
  float farCoC = clamp(coc, 0.0, 1.0);
  gl_FragColor = vec4(clamp((farCoC + nearCoC + 1.0) * 0.5, 0.0, 1.0));
}`;

const PREFILTER = /* glsl */ `
${COMMON}
uniform sampler2D tColor;
uniform sampler2D tCoC;
void main() {
  vec3 duv = uSourceSize.zwz * vec3(0.5, 0.5, -0.5);
  vec2 uv0 = vUv - duv.xy, uv1 = vUv - duv.zy, uv2 = vUv + duv.zy, uv3 = vUv + duv.xy;
  vec3 c0 = finiteColor(texture2D(tColor, uv0).rgb), c1 = finiteColor(texture2D(tColor, uv1).rgb);
  vec3 c2 = finiteColor(texture2D(tColor, uv2).rgb), c3 = finiteColor(texture2D(tColor, uv3).rgb);
  float coc0 = texture2D(tCoC, uv0).r * 2.0 - 1.0, coc1 = texture2D(tCoC, uv1).r * 2.0 - 1.0;
  float coc2 = texture2D(tCoC, uv2).r * 2.0 - 1.0, coc3 = texture2D(tCoC, uv3).r * 2.0 - 1.0;
  vec3 avg = (c0 + c1 + c2 + c3) / 4.0; // COC_LUMA_WEIGHTING 0
  float cocMin = min(coc0, min3(coc1, coc2, coc3));
  float cocMax = max(coc0, max3(coc1, coc2, coc3));
  float coc = (-cocMin > cocMax ? cocMin : cocMax) * MaxRadius;
  avg *= smoothstep(0.0, uSourceSize.w * 2.0, abs(coc));
  avg = srgbToLinear(avg); // UNITY_COLORSPACE_GAMMA: the game renders in gamma space
  gl_FragColor = vec4(avg, coc);
}`;

const BLUR = /* glsl */ `
${COMMON}
#define SAMPLE_COUNT ${SAMPLE_COUNT}
#define PI 3.14159265359
uniform sampler2D tSource;
uniform vec4 uBokehKernel[SAMPLE_COUNT];
uniform vec2 uBokehConstants;
void accumulate(vec4 samp0, vec2 uv, vec4 disp, inout vec4 farAcc, inout vec4 nearAcc) {
  vec4 samp = texture2D(tSource, uv + disp.wy);
  float farCoC = max(min(samp0.a, samp.a), 0.0);
  float farWeight = clamp((farCoC - disp.z + uBokehConstants.y) / uBokehConstants.y, 0.0, 1.0);
  float nearWeight = clamp((-samp.a - disp.z + uBokehConstants.y) / uBokehConstants.y, 0.0, 1.0);
  nearWeight *= step(uBokehConstants.x, -samp.a);
  farAcc += vec4(samp.rgb, 1.0) * farWeight;
  nearAcc += vec4(samp.rgb, 1.0) * nearWeight;
}
void main() {
  vec4 samp0 = texture2D(tSource, vUv);
  vec4 farAcc = vec4(0.0), nearAcc = vec4(0.0);
  accumulate(samp0, vUv, vec4(0.0), farAcc, nearAcc);
  for (int si = 0; si < SAMPLE_COUNT; si++) accumulate(samp0, vUv, uBokehKernel[si], farAcc, nearAcc);
  farAcc.rgb /= farAcc.a + (farAcc.a == 0.0 ? 1.0 : 0.0);
  nearAcc.rgb /= nearAcc.a + (nearAcc.a == 0.0 ? 1.0 : 0.0);
  nearAcc.a *= PI / float(SAMPLE_COUNT + 1);
  float alpha = clamp(nearAcc.a, 0.0, 1.0);
  gl_FragColor = vec4(mix(farAcc.rgb, nearAcc.rgb, alpha), alpha);
}`;

const POST_BLUR = /* glsl */ `
${COMMON}
uniform sampler2D tSource;
uniform vec4 uDownSampleScaleFactor;
void main() {
  vec4 duv = uSourceSize.zwzw * uDownSampleScaleFactor.zwzw * vec4(0.5, 0.5, -0.5, 0.0);
  vec4 acc = texture2D(tSource, vUv - duv.xy);
  acc += texture2D(tSource, vUv - duv.zy);
  acc += texture2D(tSource, vUv + duv.zy);
  acc += texture2D(tSource, vUv + duv.xy);
  gl_FragColor = acc * 0.25;
}`;

const COMPOSITE = /* glsl */ `
${COMMON}
uniform sampler2D tColor;
uniform sampler2D tDof;
uniform sampler2D tCoC;
void main() {
  vec4 dof = texture2D(tDof, vUv);
  float coc = (texture2D(tCoC, vUv).r - 0.5) * 2.0 * MaxRadius;
  float ffa = smoothstep(uSourceSize.w * 2.0, uSourceSize.w * 4.0, coc);
  vec4 color = texture2D(tColor, vUv);
  color.rgb = srgbToLinear(finiteColor(color.rgb)); // UNITY_COLORSPACE_GAMMA
  float alpha = max3(dof.r, dof.g, dof.b);
  color = mix(color, vec4(dof.rgb, alpha), ffa + dof.a - ffa * dof.a);
  gl_FragColor = vec4(linearToSrgb(color.rgb), color.a); // gamma values, written as they are (no output encoding)
}`;

/** PostProcessPass.PrepareBokehKernel: 3 rings of 7, 14, 21 points on the blades' rotated N-gon, × maxRadius. */
function bokehKernel(maxRadius: number, rcpAspect: number): THREE.Vector4[] {
  const kRings = 4, kPointsPerRing = 7;
  const { count: bladeCount, rotation: rotDeg } = BLADES;
  const curvature = 1 - BLADES.curvature;
  const rotation = THREE.MathUtils.degToRad(rotDeg);
  const out: THREE.Vector4[] = [];
  for (let ring = 1; ring < kRings; ring++) {
    const bias = 1 / kPointsPerRing;
    const radius = (ring + bias) / (kRings - 1 + bias);
    const points = ring * kPointsPerRing;
    for (let point = 0; point < points; point++) {
      const phi = (2 * Math.PI * point) / points;
      const nt = Math.cos(Math.PI / bladeCount);
      const dt = Math.cos(phi - ((2 * Math.PI) / bladeCount) * Math.floor((bladeCount * phi + Math.PI) / (2 * Math.PI)));
      const r = radius * Math.pow(nt / dt, curvature);
      const u = r * Math.cos(phi - rotation), v = r * Math.sin(phi - rotation);
      const uRadius = u * maxRadius, vRadius = v * maxRadius;
      out.push(new THREE.Vector4(uRadius, vRadius, Math.hypot(uRadius, vRadius), uRadius * rcpAspect));
    }
  }
  return out;
}

const pass = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>) =>
  new FullScreenQuad(
    new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false })
  );

export class StoryDof {
  private readonly scene: THREE.WebGLRenderTarget;
  private readonly coc: THREE.WebGLRenderTarget;
  private readonly ping: THREE.WebGLRenderTarget;
  private readonly pong: THREE.WebGLRenderTarget;
  private readonly common = { uSourceSize: { value: new THREE.Vector4() }, uCoCParams: { value: new THREE.Vector4() } };
  private readonly cocPass: FullScreenQuad;
  private readonly prefilterPass: FullScreenQuad;
  private readonly blurPass: FullScreenQuad;
  private readonly postBlurPass: FullScreenQuad;
  private readonly compositePass: FullScreenQuad;
  private readonly size = new THREE.Vector2();
  /** the volume's values now, and the change command's tween */
  private enabled = false;
  private current: DofParams = { focusDistance: 10, focalLength: 50, aperture: 5.6 };
  private tween: { from: DofParams; to: DofParams; start: number; dur: number } | null = null;
  /** the kernel's maxRadius / rcpAspect (PrepareBokehKernel reruns when they change) */
  private kernelRadius = -1;
  private kernelAspect = -1;
  /** half-float colour targets can be rendered to (EXT_color_buffer_float / _half_float); without, no DOF */
  private readonly supported: boolean;
  private compiled = false;

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    this.supported = renderer.extensions.has("EXT_color_buffer_float") || renderer.extensions.has("EXT_color_buffer_half_float");
    const samples = Math.min(4, renderer.capabilities.maxSamples);
    const depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedInt248Type);
    depthTexture.format = THREE.DepthStencilFormat; // the toon materials use stencil
    // half float: an 8-bit target with the sRGB colour space below gets an SRGB8_ALPHA8 resolve texture under an RGBA8
    // multisampled buffer, and the resolve fails (black frame)
    this.scene = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples, depthTexture, stencilBuffer: true });
    // The canvas's values, not linear ones: the toon materials write gamma values as they are, three's own materials
    // (the background, props) encode for the output, and three r170 encodes for a render target only when it's flagged
    // as an XR one (its colour space then plays the canvas's: WebGLPrograms outputColorSpace, three.js#23278). The
    // flag changes nothing else for a target without external textures.
    this.scene.texture.colorSpace = THREE.SRGBColorSpace;
    (this.scene as THREE.WebGLRenderTarget & { isXRRenderTarget: boolean }).isXRRenderTarget = true;
    this.coc = new THREE.WebGLRenderTarget(1, 1, { format: THREE.RedFormat, type: THREE.UnsignedByteType, depthBuffer: false });
    const half = { type: THREE.HalfFloatType, depthBuffer: false };
    this.ping = new THREE.WebGLRenderTarget(1, 1, half);
    this.pong = new THREE.WebGLRenderTarget(1, 1, half);
    const c = this.common;
    this.cocPass = pass(COC, { ...c, tDepth: { value: depthTexture }, uNear: { value: 0.3 }, uFar: { value: 1000 } });
    this.prefilterPass = pass(PREFILTER, { ...c, tColor: { value: this.scene.texture }, tCoC: { value: this.coc.texture } });
    this.blurPass = pass(BLUR, {
      ...c,
      tSource: { value: this.ping.texture },
      uBokehKernel: { value: bokehKernel(0, 1) },
      uBokehConstants: { value: new THREE.Vector2() },
    });
    this.postBlurPass = pass(POST_BLUR, {
      ...c,
      tSource: { value: this.pong.texture },
      uDownSampleScaleFactor: { value: new THREE.Vector4(0.5, 0.5, 2, 2) },
    });
    this.compositePass = pass(
      COMPOSITE,
      { ...c, tColor: { value: this.scene.texture }, tDof: { value: this.ping.texture }, tCoC: { value: this.coc.texture } }
    );
  }

  /**
   * The line's or event's `lighting.dof`: on/off and the end values. `durationSec` > 0 tweens the values there
   * (被写界深度変更, OutQuad on the stage clock `now`); start/end and line snapshots apply at once.
   */
  set(dof: ({ enabled: boolean } & DofParams) | undefined, durationSec: number, now: number): void {
    this.advance(now); // a tween in progress while no frame was drawn (orbit view, hidden tab) starts the next from where it is
    const to = dof ? { focusDistance: dof.focusDistance, focalLength: dof.focalLength, aperture: dof.aperture } : this.current;
    const wasOn = this.enabled;
    this.enabled = Boolean(dof?.enabled) && this.supported;
    if (this.enabled && !this.compiled) this.compile();
    if (durationSec > 0 && wasOn && this.enabled) {
      this.tween = { from: { ...this.current }, to, start: now, dur: durationSec };
    } else {
      this.tween = null;
      this.current = { ...to };
    }
  }

  /**
   * The five programs, when the story first turns DOF on: set() runs from the line's snapshot or events, so a line that
   * starts with DOF compiles them in its loading gate rather than on its first frame.
   */
  private compile(): void {
    this.compiled = true;
    const cam = new THREE.OrthographicCamera();
    const quad = new THREE.PlaneGeometry(2, 2);
    for (const p of [this.cocPass, this.prefilterPass, this.blurPass, this.postBlurPass, this.compositePass]) {
      this.renderer.compile(new THREE.Mesh(quad, p.material as THREE.Material), cam);
    }
    quad.dispose();
  }

  private advance(now: number): void {
    if (this.tween) {
      const k = Math.min(1, (now - this.tween.start) / this.tween.dur);
      const e = 1 - (1 - k) * (1 - k); // DOTween OutQuad
      const { from, to } = this.tween;
      this.current = {
        focusDistance: from.focusDistance + (to.focusDistance - from.focusDistance) * e,
        focalLength: from.focalLength + (to.focalLength - from.focalLength) * e,
        aperture: from.aperture + (to.aperture - from.aperture) * e,
      };
      if (k >= 1) this.tween = null;
    }
  }

  /** Draw the frame with depth of field and return true, or false when it's off (draw normally then). */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, now: number): boolean {
    if (!this.enabled) return false;
    this.advance(now);
    renderer.getDrawingBufferSize(this.size);
    const w = Math.max(1, Math.floor(this.size.x)), h = Math.max(1, Math.floor(this.size.y));
    const wh = Math.max(1, Math.floor(w / 2)), hh = Math.max(1, Math.floor(h / 2));
    if (this.scene.width !== w || this.scene.height !== h) {
      this.scene.setSize(w, h);
      this.coc.setSize(w, h);
      this.ping.setSize(wh, hh);
      this.pong.setSize(wh, hh);
    }
    // PostProcessPass.DoBokehDepthOfField's constants, from the parameters as DepthOfField clamps them (focusDistance
    // MinFloatParameter 0.1, aperture ClampedFloatParameter 1-32, focalLength 1-300)
    const P = Math.max(0.1, this.current.focusDistance);
    const aperture = THREE.MathUtils.clamp(this.current.aperture, 1, 32);
    const focalLength = THREE.MathUtils.clamp(this.current.focalLength, 1, 300);
    const F = focalLength / 1000;
    const A = focalLength / aperture;
    const maxCoC = (A * F) / (P - F);
    const maxRadius = Math.min(0.05, 14 / h);
    const rcpAspect = 1 / (wh / hh);
    this.common.uSourceSize.value.set(w, h, 1 / w, 1 / h);
    // _CoCParams as URP sets it (its shader doesn't read .w either: the kernel carries the aspect)
    this.common.uCoCParams.value.set(P, maxCoC, maxRadius, rcpAspect);
    const blur = (this.blurPass.material as THREE.ShaderMaterial).uniforms;
    if (this.kernelRadius !== maxRadius || this.kernelAspect !== rcpAspect) {
      this.kernelRadius = maxRadius;
      this.kernelAspect = rcpAspect;
      blur.uBokehKernel.value = bokehKernel(maxRadius, rcpAspect);
    }
    const uvMargin = (1 / h) * 2;
    blur.uBokehConstants.value.set(uvMargin, uvMargin * 2);
    const cocU = (this.cocPass.material as THREE.ShaderMaterial).uniforms;
    cocU.uNear.value = camera.near;
    cocU.uFar.value = camera.far;

    const prevTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(this.scene);
    renderer.render(scene, camera); // autoClear clears it
    const autoClear = renderer.autoClear;
    renderer.autoClear = false; // every pass below covers its whole target
    renderer.setRenderTarget(this.coc);
    this.cocPass.render(renderer);
    renderer.setRenderTarget(this.ping);
    this.prefilterPass.render(renderer);
    renderer.setRenderTarget(this.pong);
    this.blurPass.render(renderer);
    renderer.setRenderTarget(this.ping);
    this.postBlurPass.render(renderer);
    renderer.setRenderTarget(prevTarget);
    this.compositePass.render(renderer);
    renderer.autoClear = autoClear;
    return true;
  }

  dispose(): void {
    for (const t of [this.scene, this.coc, this.ping, this.pong]) t.dispose();
    this.scene.depthTexture?.dispose();
    for (const p of [this.cocPass, this.prefilterPass, this.blurPass, this.postBlurPass, this.compositePass]) {
      (p.material as THREE.Material).dispose();
      p.dispose();
    }
  }
}
