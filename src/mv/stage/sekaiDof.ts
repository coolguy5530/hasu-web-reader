/**
 * The MV's depth of field as the game draws it (SekaiDofTrack; 2026-12-25, docs/pjsk-mv.md "Depth of field"): the
 * passes of Hidden/Sekai/V2/SekaiDepthOfField (the 7.2.0 APK's asset pack, GLES3) in the order
 * SekaiPostProcessPass.UpdateSekaiDof (RVA 0xAF01374) issues them, on the targets AllocSekaiDofHandle (0xAEFF274) makes:
 * - the circle of confusion (the game packs (coc + 1) / 2 into the frame's alpha, "Alpha CoC"; here it's computed where it's read): coc =
 *   clamp(coefficient × (1 − focus / z), −1, 1), what the game's programs write to their second target from
 *   _CoCParams = (focus, coefficient) (PostEffectV2.ApplySekaiDoF: coefficient = f × focalLength / (aperture × (focus −
 *   f)), f the focal length in metres); here from the scene's depth
 * - down to the post size (256 px tall, as the bloom's), the background's and foreground's CoC apart: each the most of
 *   four diagonal taps one post texel out, the colour their average with the centre ("MidDownSampleMRT")
 * - each blurred down then across, five taps 1.75 / (2 × 256) of the frame apart (Blur, 0xAF044C8: even weights for the
 *   background, 1 / .75 / .5 for the foreground, its CoC never below its unblurred one), halved again ("Downsample With
 *   Coc Conserve") and blurred at the same spacing
 * - the frame mixed toward the half-size background blur by the background CoC, then toward the foreground blur by the
 *   larger of its own foreground CoC and the blur's × 1.15 ("Dof Apply Source Bg Fg"; "… Bg" alone with
 *   disableForeBokeh)
 * The saturation blur takes the blurred mid-size background as its soft copy while this is on (`blurred`).
 */
import * as THREE from "three";
import { postSize } from "./postBlur";

const VERTEX = `varying vec2 vUv;
void main() { vUv = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0., 1.); }`;

/** the game's CoC (its programs' second target) at a pixel, from the scene's depth: computed where it's read rather than
 * packed into a full-size copy of the frame first ("Alpha CoC"), which on a phone is a 12 MB target and a pass */
const COC_GLSL = `uniform sampler2D depth;
uniform float nearPlane, farPlane, focus, coefficient;
float cocAt(vec2 uv) {
  float d = texture2D(depth, uv).r;
  float z = nearPlane * farPlane / (farPlane - d * (farPlane - nearPlane));
  return clamp(coefficient * (1. - focus / max(z, 1e-4)), -1., 1.);
}`;

/** MidDownSampleMRT's taps (one target per pass here, `mode` picks the background's or the foreground's CoC) and
 * Downsample With Coc Conserve */
const DOWN = `uniform sampler2D source;
uniform vec2 texel;
uniform float mode; // 0 the background's CoC (coc), 1 the foreground's (−coc), both from the frame's depth; 2 conserve (the max)
varying vec2 vUv;
${COC_GLSL}
float cocOf(vec4 t, vec2 uv) { return mode < .5 ? cocAt(uv) : mode < 1.5 ? -cocAt(uv) : t.a; }
void main() {
  vec2 ua = vUv - texel, ub = vUv + vec2(texel.x, -texel.y), uc = vUv + vec2(-texel.x, texel.y), ue = vUv + texel;
  vec4 a = texture2D(source, ua), b = texture2D(source, ub), c = texture2D(source, uc), e = texture2D(source, ue);
  vec3 rgb = (a.rgb + b.rgb + c.rgb + e.rgb + texture2D(source, vUv).rgb) * .2;
  // (into an 8-bit target: the signed CoC clamps to 0..1)
  gl_FragColor = vec4(rgb, clamp(max(max(cocOf(a, ua), cocOf(b, ub)), max(cocOf(c, uc), cocOf(e, ue))), 0., 1.));
}`;

/** Blur Mid Bg / Low Bg (even taps, the centre's CoC), Blur Mid Fg (1, .75, .5) and Low Fg (even), the CoC kept from `floor` */
const BLUR = `uniform sampler2D source, cocFloor;
uniform vec2 offsets;
uniform float kind; // 0 background, 1 the mid foreground, 2 the low foreground
varying vec2 vUv;
void main() {
  vec4 c0 = texture2D(source, vUv);
  vec4 s1 = texture2D(source, vUv + offsets) + texture2D(source, vUv - offsets);
  vec4 s2 = texture2D(source, vUv + 2. * offsets) + texture2D(source, vUv - 2. * offsets);
  if (kind < .5) { gl_FragColor = vec4((c0.rgb + s1.rgb + s2.rgb) * .2, c0.a); return; }
  vec4 c = kind < 1.5 ? (c0 + s1 * .75 + s2 * .5) * .285714298 : (c0 + s1 + s2) * .2;
  gl_FragColor = vec4(c.rgb, max(c.a, texture2D(cocFloor, vUv).a));
}`;

const APPLY = `uniform sampler2D source, bgLow, fgLow;
uniform float fore;
varying vec2 vUv;
${COC_GLSL}
void main() {
  vec4 s = texture2D(source, vUv);
  float coc = cocAt(vUv);
  vec4 c = mix(s, texture2D(bgLow, vUv), max(coc, 0.));
  if (fore > .5) {
    vec4 f = texture2D(fgLow, vUv);
    c = mix(c, f, min(max(max(-coc, 0.), f.a * 1.15), 1.));
  }
  gl_FragColor = vec4(c.rgb, 1.);
}`;

export interface SekaiDof {
  /** The frame (`source`, its depth `depth`) through the depth of field into `to`. */
  render(renderer: THREE.WebGLRenderer, source: THREE.Texture, depth: THREE.Texture, to: THREE.WebGLRenderTarget, p: {
    width: number; height: number; near: number; far: number; focus: number; coefficient: number; disableFore: boolean;
  }): void;
  /**
   * The background's blurred mid-size frame of the last render (`m_BlurHandle`: UpdateSekaiDof copies it there, and
   * while the depth of field is on UpdateSaturationBlur reads it instead of its own box blur, Render 0xAF008AC)
   */
  readonly blurred: THREE.Texture;
  dispose(): void;
}

export function createSekaiDof(): SekaiDof {
  const target = () => new THREE.WebGLRenderTarget(1, 1, { colorSpace: THREE.NoColorSpace, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
  const midBg = target(), midFg = target(), lowBg = target(), lowFg = target();
  const tmpMid = target(), tmpLow = target(), floorMid = target(), floorLow = target();
  const all = [midBg, midFg, lowBg, lowFg, tmpMid, tmpLow, floorMid, floorLow];
  const pass = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>) =>
    new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending });
  const cocUniforms = () => ({ depth: { value: null }, nearPlane: { value: 0.1 }, farPlane: { value: 500 }, focus: { value: 10 }, coefficient: { value: 0 } });
  const down = pass(DOWN, { source: { value: null }, texel: { value: new THREE.Vector2() }, mode: { value: 0 }, ...cocUniforms() });
  const blur = pass(BLUR, { source: { value: null }, cocFloor: { value: null }, offsets: { value: new THREE.Vector2() }, kind: { value: 0 } });
  const apply = pass(APPLY, { source: { value: null }, bgLow: { value: null }, fgLow: { value: null }, fore: { value: 1 }, ...cocUniforms() });
  const mesh = new THREE.Mesh<THREE.BufferGeometry, THREE.Material>(new THREE.PlaneGeometry(2, 2), down);
  mesh.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(mesh);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const draw = (renderer: THREE.WebGLRenderer, m: THREE.Material, to: THREE.WebGLRenderTarget) => {
    mesh.material = m;
    renderer.setRenderTarget(to);
    renderer.render(scene, camera);
  };
  let size = "";
  /**
   * Blur: down (0, 1.75 / (2H)) from `from` into `tmp`, then across (1.75 / (2H) / (W / H), 0) into `to` (the same
   * spacing at both sizes); a foreground's CoC kept from `from`, its unblurred downsample
   */
  const blurTwice = (renderer: THREE.WebGLRenderer, from: THREE.WebGLRenderTarget, tmp: THREE.WebGLRenderTarget, to: THREE.WebGLRenderTarget, kind: number, w: number, h: number) => {
    const u = blur.uniforms;
    u.kind.value = kind;
    // (only the foreground reads it: the background blurs back into `from`, and a target bound as a texture while it's
    // drawn into is a feedback loop WebGL refuses to draw)
    u.cocFloor.value = kind > 0 ? from.texture : null;
    const step = 1.75 / (2 * h);
    u.source.value = from.texture;
    (u.offsets.value as THREE.Vector2).set(0, step);
    draw(renderer, blur, tmp);
    u.source.value = tmp.texture;
    (u.offsets.value as THREE.Vector2).set(step / (w / h), 0);
    draw(renderer, blur, to);
  };
  const downsample = (renderer: THREE.WebGLRenderer, from: THREE.Texture, to: THREE.WebGLRenderTarget, mode: number, w: number, h: number) => {
    down.uniforms.source.value = from;
    (down.uniforms.texel.value as THREE.Vector2).set(1 / w, 1 / h);
    down.uniforms.mode.value = mode;
    draw(renderer, down, to);
  };

  return {
    render(renderer, source, depth, to, p) {
      const { width: W, height: H } = postSize(p.width, p.height);
      const key = `${p.width}x${p.height}`;
      if (key !== size) {
        size = key;
        for (const t of [midBg, midFg, tmpMid, floorMid]) t.setSize(W, H);
        for (const t of [lowBg, lowFg, tmpLow, floorLow]) t.setSize(Math.max(1, W >> 1), Math.max(1, H >> 1));
      }
      for (const m of [down, apply]) {
        const c = m.uniforms;
        c.depth.value = depth;
        c.nearPlane.value = p.near;
        c.farPlane.value = p.far;
        c.focus.value = p.focus;
        c.coefficient.value = p.coefficient;
      }
      // (the game's InvRenderTargetSize is the mid target's for the first downsample, half its size for the second)
      downsample(renderer, source, midBg, 0, W, H);
      blurTwice(renderer, midBg, tmpMid, midBg, 0, W, H);
      downsample(renderer, midBg.texture, lowBg, 2, W / 2, H / 2);
      blurTwice(renderer, lowBg, tmpLow, lowBg, 0, W, H);
      if (!p.disableFore) {
        downsample(renderer, source, floorMid, 1, W, H);
        blurTwice(renderer, floorMid, tmpMid, midFg, 1, W, H);
        downsample(renderer, midFg.texture, floorLow, 2, W / 2, H / 2);
        blurTwice(renderer, floorLow, tmpLow, lowFg, 2, W, H);
      }
      const a = apply.uniforms;
      a.source.value = source;
      a.bgLow.value = lowBg.texture;
      a.fgLow.value = lowFg.texture;
      a.fore.value = p.disableFore ? 0 : 1;
      draw(renderer, apply, to);
    },
    blurred: midBg.texture,
    dispose() {
      for (const t of all) t.dispose();
      for (const m of [down, blur, apply]) m.dispose();
      mesh.geometry.dispose();
    },
  };
}
