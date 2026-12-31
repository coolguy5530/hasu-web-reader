/**
 * The venue's bloom, ported from the game's `Inspix.PostProcessing.InspixPostFXRenderPass` and its
 * shader `Inspix/InGame/PostProcessing/Bloom` (5.1.0 client; RVAs and data in CLAUDE.md, "Live venue
 * and its lighting"). It is not URP's Bloom: no knee, no mip pyramid sum, no scatter.
 *
 * The live camera renders into an HDR target (AlphaBlendCamera's B10G11R11_UFloatPack32 render
 * textures), so additive lights and bright lightbake surfaces exceed 1 there. ApplyBloom then:
 *   1. copies the camera target (the composite reads the copy as _SourceTex);
 *   2. pass 0 from the camera target into a (int)(tempTexRes × screen) / 2 target: 4 bilinear taps
 *      at (±1, ±1) source texels, averaged, then × max(b - threshold, 0) / max(b, 1e-5) with
 *      b = max(r, g, b) (a hard threshold);
 *   3. pass 1 for each further iteration, halving the size each time (stopping before either side
 *      would go under 4): the same 4 taps, averaged;
 *   4. pass 2 from the last (smallest) target back into the camera target:
 *      _SourceTex + intensity × (4 bilinear taps at (±0.5, ±0.5) of its texels, averaged).
 * The intermediate targets are GetTemporaryRT(id, w, h, 0, Bilinear), whose format is the default
 * LDR one: 8-bit UNorm, so each stage is clamped to [0, 1]. URP's post (clamp + neutral LUT in LDR
 * grading mode) and the Hidden/AlphaBlend display composite then clamp the result to [0, 1].
 *
 * With GlobalVolumeProfile2504's values (iteration 4, threshold 1, intensity 1.5, tempTexRes 0.75)
 * only colours above 1 bloom, so a frame with nothing brighter than white is drawn unchanged.
 */
import * as THREE from "three";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";
import { FINITE_COLOR } from "../engine/shaders/finiteColor";

/** InspixBloomVolume as the venue's GlobalVolumeProfile2504 sets it (lowResolution off: the default). */
export const VENUE_BLOOM = { iteration: 4, threshold: 1, intensity: 1.5, tempTexRes: 0.75 };

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

/**
 * The four (±k, ±k) texel taps every pass of the game's shader starts with, averaged. The prefilter's go through
 * finiteColor (shaders/finiteColor.ts: URP's Stop NaN, as the story's depth of field has it), and so does the combine's
 * read of the camera image: the float scene target keeps NaN and Inf, and without the guard the prefilter would carry
 * one into the whole chain. The 8-bit targets after it can't hold them. (A view under 8 px has no chain, and its
 * combine taps the scene unguarded.) Unlike URP's per-texel pass it tests the bilinear taps, so a bad texel blacks out
 * the taps that touch it. The game's bloom has no guard: it runs (AfterRenderingTransparents) before URP's post, where
 * Stop NaN would be.
 */
const taps = (finite: boolean) => {
  const tap = (uv: string) => (finite ? `finiteColor(texture2D(tMain, ${uv}).rgb)` : `texture2D(tMain, ${uv}).rgb`);
  return /* glsl */ `
uniform sampler2D tMain;
uniform vec2 uTexel;
varying vec2 vUv;
${FINITE_COLOR}
vec3 taps(float k) {
  vec4 o = uTexel.xyxy * vec4(-k, -k, k, -k) + vUv.xyxy;
  vec3 s = ${tap("o.xy")} + ${tap("o.zw")};
  o = uTexel.xyxy * vec4(-k, k, k, k) + vUv.xyxy;
  s += ${tap("o.xy")} + ${tap("o.zw")};
  return s * 0.25;
}`;
};

/** Pass 0: downsample with the brightness threshold. */
const PREFILTER = /* glsl */ `
${taps(true)}
uniform float uThreshold;
void main() {
  vec3 c = taps(1.0);
  float b = max(c.r, max(c.g, c.b));
  float w = max(b - uThreshold, 0.0) / max(b, 1e-5);
  gl_FragColor = vec4(c, 1.0) * w;
}`;

/** Pass 1: downsample. */
const DOWNSAMPLE = /* glsl */ `
${taps(false)}
void main() {
  gl_FragColor = vec4(taps(1.0), 1.0);
}`;

/** Pass 2: the smallest target, upsampled, added to the camera image. */
const COMBINE = /* glsl */ `
${taps(false)}
uniform sampler2D tSource;
uniform float uIntensity;
void main() {
  vec3 src = finiteColor(texture2D(tSource, vUv).rgb);
  gl_FragColor = vec4(taps(0.5) * uIntensity + src, 1.0); // the game's targets have no alpha
}`;

function pass(fragmentShader: string, uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader,
    uniforms: { tMain: { value: null }, uTexel: { value: new THREE.Vector2() }, ...uniforms },
    depthTest: false,
    depthWrite: false,
  });
}

/**
 * The bloom for one view: renders the scene into an HDR target, then runs the game's passes and
 * writes the result to the canvas viewport the renderer has set. One per view, since the passes
 * size their targets from the view (the game's Screen.width/height).
 */
/** A depth texture with the stencil (the toon materials use it; without the stencil format, the multisampled depth doesn't resolve either: StoryPost's). */
export function depthStencilTexture(): THREE.DepthTexture {
  const t = new THREE.DepthTexture(1, 1, THREE.UnsignedInt248Type);
  t.format = THREE.DepthStencilFormat;
  return t;
}

export class InspixBloom {
  /**
   * The scene, rendered as it would go to the canvas (see constructor): the game's HDR camera target,
   * B10G11R11_UFloatPack32 (R11F_G11F_B10F: no alpha, so what opaque shaders write there is dropped and
   * blending reads a destination alpha of 1), else half float RGBA; multisampled and with a stencil buffer
   * like the canvas.
   */
  private source: THREE.WebGLRenderTarget;
  private mips: THREE.WebGLRenderTarget[] = [];
  private prefilter = pass(PREFILTER, { uThreshold: { value: VENUE_BLOOM.threshold } });
  private downsample = pass(DOWNSAMPLE, {});
  private combine = pass(COMBINE, { tSource: { value: null }, uIntensity: { value: VENUE_BLOOM.intensity } });
  private quad = new FullScreenQuad(this.combine);
  private width = 0;
  private height = 0;

  /** Whether the R11F_G11F_B10F target has been checked complete (see render). */
  private checked = false;

  constructor(private format: { samples: number; noAlpha: boolean }) {
    this.source = InspixBloom.makeSource(format);
  }

  /** The scene pass's depth (`useDepth`), or null. */
  get depthTexture(): THREE.DepthTexture | null {
    return this.source.depthTexture;
  }

  /** Keep the scene pass's depth as a texture, resolved from its samples (a depth of field drawn after: the campus walk's talks), or not. */
  useDepth(on: boolean) {
    if (on === !!this.source.depthTexture) return;
    this.source.dispose();
    this.source = InspixBloom.makeSource(this.format, on);
    this.width = this.height = 0;
    this.checked = false;
  }

  private static makeSource({ samples, noAlpha }: { samples: number; noAlpha: boolean }, depth = false): THREE.WebGLRenderTarget {
    const source = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      ...(noAlpha ? { format: THREE.RGBFormat, internalFormat: "R11F_G11F_B10F" as const } : {}),
      colorSpace: THREE.SRGBColorSpace,
      samples,
      depthBuffer: true,
      stencilBuffer: true,
      // only the colour is read after the scene pass (and, asked for, the depth): the multisampled depth and stencil are
      // dropped after it (since r186 three keeps them unless told to, even when they aren't resolved)
      ...(depth ? { depthTexture: depthStencilTexture() } : {}),
      resolveDepthBuffer: depth,
      resolveStencilBuffer: false,
      storeMultisampledDepthBuffer: false,
      storeMultisampledStencilBuffer: false,
    });
    // three encodes built-in materials to renderer.outputColorSpace only on the canvas (and XR
    // targets, which take the target texture's colour space); into any other target they write
    // linear values. The flag makes them write the same sRGB-encoded (= the game's gamma-space)
    // values as on the canvas, while the shader materials that already write gamma-space values
    // (stageLighting.ts) are unaffected. Half float has no sRGB format, so nothing decodes on read.
    // (three marks the flag "TODO remove"; if an upgrade drops it, built-in materials turn linear here)
    (source as unknown as { isXRRenderTarget: boolean }).isXRRenderTarget = true;
    return source;
  }

  /** WebGL2 can render to half float only with EXT_color_buffer_float (or the half float one). */
  static supported(renderer: THREE.WebGLRenderer): boolean {
    return renderer.capabilities.isWebGL2 && (renderer.extensions.has("EXT_color_buffer_float") || renderer.extensions.has("EXT_color_buffer_half_float"));
  }

  /**
   * The scene target's format and MSAA samples: 2, like the game's InspixLiveURPAsset (MSAA 2x; see
   * CLAUDE.md, Bloom), which also halves the fill cost of the additive beams and floor pools. The largest
   * count the driver supports up to that (GL_MAX_SAMPLES covers every format, but some drivers allow fewer
   * or none for a float format, and asking for more fails). R11F_G11F_B10F, the game's own format, where
   * it's renderable (EXT_color_buffer_float) with as many samples as RGBA16F; else RGBA16F, which keeps
   * the alpha the game drops: the canvas still shows it opaque, but blending that reads the destination alpha
   * sees what the shaders wrote there, not the game's 1. LiveStage asks once, while the context is new.
   */
  static target(renderer: THREE.WebGLRenderer): { samples: number; noAlpha: boolean } {
    const gl = renderer.getContext() as WebGL2RenderingContext;
    const samples = (format: number) => {
      const counts = gl.getInternalformatParameter(gl.RENDERBUFFER, format, gl.SAMPLES) as Int32Array | null;
      return Math.max(0, ...[...(counts ?? [])].filter((n) => n <= 2));
    };
    const rgba = samples(gl.RGBA16F);
    if (renderer.extensions.has("EXT_color_buffer_float")) {
      const r11 = samples(gl.R11F_G11F_B10F);
      if (r11 >= rgba) return { samples: r11, noAlpha: true };
    }
    return { samples: rgba, noAlpha: false };
  }

  /** Targets for a view of w × h device pixels: the camera image and the game's downsample chain. */
  private setSize(w: number, h: number) {
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.source.setSize(w, h);
    for (const m of this.mips) m.dispose();
    this.mips = [];
    // ApplyBloom: (int)(tempTexRes × Screen.width/height), then per iteration: stop if either side
    // is under 4, else halve (integer division) and add a target
    let mw = Math.trunc(VENUE_BLOOM.tempTexRes * w);
    let mh = Math.trunc(VENUE_BLOOM.tempTexRes * h);
    for (let i = 0; i < VENUE_BLOOM.iteration; i++) {
      if (mw < 4 || mh < 4) break;
      mw = Math.trunc(mw / 2);
      mh = Math.trunc(mh / 2);
      // the default LDR format (8-bit UNorm), bilinear; Unity's wrap mode for these isn't set by
      // the pass, clamping keeps the screen edges from picking up the opposite side
      this.mips.push(new THREE.WebGLRenderTarget(mw, mh, {
        type: THREE.UnsignedByteType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
      }));
    }
  }

  /**
   * Render `scene` through `camera` with the bloom into the canvas viewport currently set on the
   * renderer (viewW × viewH CSS pixels).
   */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, viewW: number, viewH: number) {
    const pr = renderer.getPixelRatio();
    // the canvas viewport three sets for the view: CSS size × pixel ratio, floored (setViewport)
    this.setSize(Math.max(1, Math.floor(viewW * pr)), Math.max(1, Math.floor(viewH * pr)));
    const canvasTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(this.source);
    if (this.format.noAlpha && !this.checked) {
      // a driver can list R11F_G11F_B10F samples for renderbuffers yet not attach it the way three does (e.g.
      // through WEBGL_multisampled_render_to_texture): then RGBA16F, as before
      this.checked = true;
      const gl = renderer.getContext();
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        console.warn("[live] bloom: R11F_G11F_B10F target incomplete, using RGBA16F");
        const depth = !!this.source.depthTexture;
        this.source.dispose();
        this.format = { ...this.format, noAlpha: false };
        this.source = InspixBloom.makeSource(this.format, depth);
        this.width = this.height = 0;
        this.setSize(Math.max(1, Math.floor(viewW * pr)), Math.max(1, Math.floor(viewH * pr)));
        renderer.setRenderTarget(this.source);
      }
    }
    renderer.render(scene, camera);

    const autoClear = renderer.autoClear;
    renderer.autoClear = false; // every pass covers its whole target
    let src: THREE.Texture = this.source.texture;
    let sw = this.width, sh = this.height;
    this.mips.forEach((m, i) => {
      const mat = i === 0 ? this.prefilter : this.downsample;
      mat.uniforms.tMain.value = src;
      (mat.uniforms.uTexel.value as THREE.Vector2).set(1 / sw, 1 / sh);
      this.quad.material = mat;
      renderer.setRenderTarget(m);
      this.quad.render(renderer);
      src = m.texture;
      sw = m.width;
      sh = m.height;
    });
    const c = this.combine;
    c.uniforms.tSource.value = this.source.texture;
    // no iteration (a view under 8 px): the game blits the camera target through pass 2 onto itself
    c.uniforms.tMain.value = this.mips.length ? src : this.source.texture;
    (c.uniforms.uTexel.value as THREE.Vector2).set(1 / sw, 1 / sh);
    this.quad.material = c;
    renderer.setRenderTarget(canvasTarget);
    this.quad.render(renderer);
    renderer.autoClear = autoClear;
  }

  dispose() {
    this.source.dispose();
    for (const m of this.mips) m.dispose();
    for (const m of [this.prefilter, this.downsample, this.combine]) m.dispose();
    this.quad.dispose();
  }
}
