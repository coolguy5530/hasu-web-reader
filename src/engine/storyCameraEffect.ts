import * as THREE from "three";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";

/**
 * The story's sepia and monochrome (`セピア開始 / 終了`, `モノクロ開始 / 終了`), as the game draws them.
 *
 * The game: `StoryCameraEffectCommand.DoExecute` (5.1.0 RVA 0x41417E4) loads `SepiaMonochromeMaterial`
 * (`Resources.Load`, the APK's resources.assets) onto the story view and sets `_Dark` (operand 1, default 0.05) and
 * `_Strength` (operand 2, default 0.05; the monochrome commands set 0), then tweens `_LerpTime` from 0 to 1 (start) or
 * 1 to 0 (end) over operand 0 (default 0), linearly on Time.deltaTime; an end takes the material off when it's done
 * (`Reset`, 0x4141AE0). The view shows the story camera's picture, so the effect covers the 3D stage and not the stills
 * or the novel page drawn over it. Its fragment program (`Custom/SepiaMonochromeShader`, GLES3), on gamma values:
 *
 *   y = max(dot(c, (0.29891, 0.58661, 0.11448)) - _Dark, 0)
 *   out = mix(c, (min(y + _Strength, 1), y, max(y - _Strength, 0)), _LerpTime), alpha kept
 */

const DEFAULT_DARK = 0.05;
const DEFAULT_STRENGTH = 0.05;

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const FRAG = /* glsl */ `
uniform sampler2D tColor;
uniform float uLerpTime;
uniform float uDark;
uniform float uStrength;
varying vec2 vUv;
void main() {
  vec4 c = texture2D(tColor, vUv);
  float y = max(dot(c.rgb, vec3(0.298909992, 0.586610019, 0.114480004)) - uDark, 0.0);
  vec3 tinted = vec3(min(y + uStrength, 1.0), y, max(y - uStrength, 0.0));
  gl_FragColor = vec4(mix(c.rgb, tinted, uLerpTime), c.a); // gamma values, written as they are
}`;

export type CameraEffectKind = "sepia" | "monochrome";

export class StoryCameraEffect {
  private readonly target: THREE.WebGLRenderTarget;
  private readonly quad: FullScreenQuad;
  private readonly uniforms = {
    tColor: { value: null as THREE.Texture | null },
    uLerpTime: { value: 0 },
    uDark: { value: DEFAULT_DARK },
    uStrength: { value: DEFAULT_STRENGTH },
  };
  private readonly size = new THREE.Vector2();
  /** _LerpTime's tween (from -> to over dur from start, on the stage clock); the material is on while `on` */
  private lerp = { from: 0, to: 0, start: 0, dur: 0 };
  private on = false;
  private compiled = false;
  private prevTarget: THREE.WebGLRenderTarget | null = null;

  /**
   * `supported`: StoryPost's (half-float targets can be rendered to). Without them StoryPost draws the stage straight to
   * the canvas and there's no effect either; with them StoryPost draws the stage into its own target and only its final
   * full-screen pass lands here, so this target needs no depth or multisampling.
   */
  constructor(private readonly renderer: THREE.WebGLRenderer, private readonly supported: boolean) {
    // half float, holding the canvas's gamma values (as StoryPost's targets: three encodes for a target flagged as an XR
    // one, as it does for the canvas)
    this.target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
    this.target.texture.colorSpace = THREE.SRGBColorSpace;
    (this.target as THREE.WebGLRenderTarget & { isXRRenderTarget: boolean }).isXRRenderTarget = true;
    this.uniforms.tColor.value = this.target.texture;
    this.quad = new FullScreenQuad(
      new THREE.ShaderMaterial({
        vertexShader: VERT,
        fragmentShader: FRAG,
        uniforms: this.uniforms,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
      })
    );
  }

  /**
   * The line's or event's lighting: which effect is on (the last start's), reached over `fadeSec` on the stage clock
   * `now`. A start fades in from none, as the game's does even over a running effect; an end fades the one that's on out.
   */
  set(lighting: { sepia?: boolean; monochrome?: boolean } | undefined, fadeSec: number, now: number): void {
    const kind: CameraEffectKind | null = lighting?.monochrome ? "monochrome" : lighting?.sepia ? "sepia" : null;
    if (kind && this.supported) {
      this.on = true;
      this.uniforms.uDark.value = DEFAULT_DARK;
      this.uniforms.uStrength.value = kind === "monochrome" ? 0 : DEFAULT_STRENGTH;
      this.lerp = { from: 0, to: 1, start: now, dur: fadeSec };
      if (!this.compiled) this.compile();
    } else if (this.on) {
      this.lerp = { from: this.lerpAt(now), to: 0, start: now, dur: fadeSec };
    }
  }

  private lerpAt(now: number): number {
    const { from, to, start, dur } = this.lerp;
    const k = dur <= 0 ? 1 : Math.min(1, Math.max(0, (now - start) / dur));
    return from + (to - from) * k;
  }

  /** the program, when a story first turns an effect on (in the line's loading gate, not on its first frame) */
  private compile(): void {
    this.compiled = true;
    const quad = new THREE.PlaneGeometry(2, 2);
    this.renderer.compile(new THREE.Mesh(quad, this.quad.material as THREE.Material), new THREE.OrthographicCamera());
    quad.dispose();
  }

  /** Before the stage is drawn: true when an effect is on, the stage then going to this target (finish() draws it). */
  begin(now: number): boolean {
    if (!this.on) return false;
    const renderer = this.renderer;
    const lerpTime = this.lerpAt(now);
    if (lerpTime <= 0 && this.lerp.to === 0) {
      this.on = false; // the end's fade is done: Reset takes the material off
      return false;
    }
    this.uniforms.uLerpTime.value = lerpTime;
    renderer.getDrawingBufferSize(this.size);
    const w = Math.max(1, Math.floor(this.size.x)), h = Math.max(1, Math.floor(this.size.y));
    if (this.target.width !== w || this.target.height !== h) this.target.setSize(w, h);
    this.prevTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(this.target);
    return true;
  }

  /** After the stage is drawn into the target (begin() returned true): draws it with the effect where it was going. */
  finish(): void {
    this.renderer.setRenderTarget(this.prevTarget);
    this.quad.render(this.renderer);
  }

  dispose(): void {
    this.target.dispose();
    (this.quad.material as THREE.Material).dispose();
    this.quad.dispose();
  }
}
