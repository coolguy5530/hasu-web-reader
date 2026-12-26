/**
 * The MV's depth of field as the game draws it (SekaiDofTrack; 2026-12-25, docs/pjsk-mv.md "Depth of field"): the
 * passes of Hidden/Sekai/V2/SekaiDepthOfField (the 7.2.0 APK's asset pack, GLES3) in the order
 * SekaiPostProcessPass.UpdateSekaiDof (RVA 0xAF01374) issues them, on the targets AllocSekaiDofHandle (0xAEFF274) makes:
 * - the circle of confusion, packed (coc + 1) / 2 into the frame's alpha (RGBA8, full size; "Alpha CoC"): coc =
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

const COC = `uniform sampler2D source, depth;
uniform float nearPlane, farPlane, focus, coefficient;
varying vec2 vUv;
void main() {
  float d = texture2D(depth, vUv).r;
  float z = nearPlane * farPlane / (farPlane - d * (farPlane - nearPlane));
  float coc = clamp(coefficient * (1. - focus / max(z, 1e-4)), -1., 1.);
  gl_FragColor = vec4(texture2D(source, vUv).rgb, coc * .5 + .5);
}`;

/** MidDownSampleMRT's taps (one target per pass here: `fg` picks the foreground's CoC) and Downsample With Coc Conserve */
const DOWN = `uniform sampler2D source;
uniform vec2 texel;
uniform float mode; // 0 the background's CoC, 1 the foreground's (both from the packed frame), 2 conserve (the max)
varying vec2 vUv;
float cocOf(float a) { return mode < .5 ? a * 2. - 1. : mode < 1.5 ? (1. - a) * 2. - 1. : a; }
void main() {
  vec4 a = texture2D(source, vUv - texel), b = texture2D(source, vUv + vec2(texel.x, -texel.y));
  vec4 c = texture2D(source, vUv + vec2(-texel.x, texel.y)), e = texture2D(source, vUv + texel);
  vec3 rgb = (a.rgb + b.rgb + c.rgb + e.rgb + texture2D(source, vUv).rgb) * .2;
  // (into an 8-bit target: the signed CoC clamps to 0..1)
  gl_FragColor = vec4(rgb, clamp(max(max(cocOf(a.a), cocOf(b.a)), max(cocOf(c.a), cocOf(e.a))), 0., 1.));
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
void main() {
  vec4 s = texture2D(source, vUv);
  vec4 c = mix(s, texture2D(bgLow, vUv), max(s.a * 2. - 1., 0.));
  if (fore > .5) {
    vec4 f = texture2D(fgLow, vUv);
    c = mix(c, f, min(max(max((1. - s.a) * 2. - 1., 0.), f.a * 1.15), 1.));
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
  const coc = target(), midBg = target(), midFg = target(), lowBg = target(), lowFg = target();
  const tmpMid = target(), tmpLow = target(), floorMid = target(), floorLow = target();
  const all = [coc, midBg, midFg, lowBg, lowFg, tmpMid, tmpLow, floorMid, floorLow];
  const pass = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>) =>
    new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending });
  const cocPass = pass(COC, { source: { value: null }, depth: { value: null }, nearPlane: { value: 0.1 }, farPlane: { value: 500 }, focus: { value: 10 }, coefficient: { value: 0 } });
  const down = pass(DOWN, { source: { value: null }, texel: { value: new THREE.Vector2() }, mode: { value: 0 } });
  const blur = pass(BLUR, { source: { value: null }, cocFloor: { value: null }, offsets: { value: new THREE.Vector2() }, kind: { value: 0 } });
  const apply = pass(APPLY, { source: { value: null }, bgLow: { value: null }, fgLow: { value: null }, fore: { value: 1 } });
  const copy = pass(`uniform sampler2D source; varying vec2 vUv; void main() { gl_FragColor = texture2D(source, vUv); }`, { source: { value: null } });
  const mesh = new THREE.Mesh<THREE.BufferGeometry, THREE.Material>(new THREE.PlaneGeometry(2, 2), cocPass);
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
  /** Blur: down (0, 1.75 / (2H)) into `tmp`, then across (1.75 / (2H) / (W / H), 0) back (the same spacing at both sizes) */
  const blurTwice = (renderer: THREE.WebGLRenderer, t: THREE.WebGLRenderTarget, tmp: THREE.WebGLRenderTarget, kind: number, floorOf: THREE.Texture | null, w: number, h: number) => {
    const u = blur.uniforms;
    u.kind.value = kind;
    u.cocFloor.value = floorOf;
    const step = 1.75 / (2 * h);
    u.source.value = t.texture;
    (u.offsets.value as THREE.Vector2).set(0, step);
    draw(renderer, blur, tmp);
    u.source.value = tmp.texture;
    (u.offsets.value as THREE.Vector2).set(step / (w / h), 0);
    draw(renderer, blur, t);
  };
  const downsample = (renderer: THREE.WebGLRenderer, from: THREE.Texture, to: THREE.WebGLRenderTarget, mode: number, w: number, h: number) => {
    down.uniforms.source.value = from;
    (down.uniforms.texel.value as THREE.Vector2).set(1 / w, 1 / h);
    down.uniforms.mode.value = mode;
    draw(renderer, down, to);
  };
  const keep = (renderer: THREE.WebGLRenderer, from: THREE.WebGLRenderTarget, to: THREE.WebGLRenderTarget) => {
    copy.uniforms.source.value = from.texture;
    draw(renderer, copy, to);
  };

  return {
    render(renderer, source, depth, to, p) {
      const { width: W, height: H } = postSize(p.width, p.height);
      const key = `${p.width}x${p.height}`;
      if (key !== size) {
        size = key;
        coc.setSize(p.width, p.height);
        for (const t of [midBg, midFg, tmpMid, floorMid]) t.setSize(W, H);
        for (const t of [lowBg, lowFg, tmpLow, floorLow]) t.setSize(Math.max(1, W >> 1), Math.max(1, H >> 1));
      }
      const c = cocPass.uniforms;
      c.source.value = source;
      c.depth.value = depth;
      c.nearPlane.value = p.near;
      c.farPlane.value = p.far;
      c.focus.value = p.focus;
      c.coefficient.value = p.coefficient;
      draw(renderer, cocPass, coc);
      // (the game's InvRenderTargetSize is the mid target's for the first downsample, half its size for the second)
      downsample(renderer, coc.texture, midBg, 0, W, H);
      blurTwice(renderer, midBg, tmpMid, 0, null, W, H);
      downsample(renderer, midBg.texture, lowBg, 2, W / 2, H / 2);
      blurTwice(renderer, lowBg, tmpLow, 0, null, W, H);
      if (!p.disableFore) {
        downsample(renderer, coc.texture, midFg, 1, W, H);
        keep(renderer, midFg, floorMid);
        blurTwice(renderer, midFg, tmpMid, 1, floorMid.texture, W, H);
        downsample(renderer, midFg.texture, lowFg, 2, W / 2, H / 2);
        keep(renderer, lowFg, floorLow);
        blurTwice(renderer, lowFg, tmpLow, 2, floorLow.texture, W, H);
      }
      const a = apply.uniforms;
      a.source.value = coc.texture;
      a.bgLow.value = lowBg.texture;
      a.fgLow.value = lowFg.texture;
      a.fore.value = p.disableFore ? 0 : 1;
      draw(renderer, apply, to);
    },
    blurred: midBg.texture,
    dispose() {
      for (const t of all) t.dispose();
      for (const m of [cocPass, down, blur, apply, copy]) m.dispose();
      mesh.geometry.dispose();
    },
  };
}
