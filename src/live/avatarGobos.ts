/**
 * The light patterns the timelines project onto the members (`Inspix/InGame/Light/AvatarMaskedRender`, exported as
 * effects/<timeline>.json "projectors" by scripts/export_live_effects.py): e.g. 今、過去、未来の三原色's soft spot
 * (CharaGobo_Maru) and its rotating tiled strokes (CharaGobo_Hana001).
 *
 * In the game a projector is a decal box (y -1..0) drawn by the "AvatarOnlyDecal" render feature (APK
 * resources.assets: LowResolutionRenderFeature, tag AvatarMaskedRender, before transparents, full resolution)
 * only where stencil == 1, which "AvatarStencil" writes on every visible member pixel (layer 21 redrawn with
 * Custom/StencilOnlyPass: ZTest LessEqual, no colour, stencil 1 Replace); the decal reconstructs the surface from
 * depth. Here each member mesh gets a second pass that evaluates the same fragment program at its own surface,
 * depth-tested against it: the same pixels, the same position, no depth copy or stencil.
 *
 * The fragment program (Metal source in the shader bundle, the _FracUVEnable variant): object-space position p
 * (the box turned about its y by -0.3 × _Time.y × _BaseScroll), d = lerp(_SourceDiameter, 1, -p.y), outside
 * |x|, |z| <= d/2, -1 <= y <= 0 discarded; uv = fract((p.xz / d + 0.5) × ST); range falloff over _GoboMin.._GoboMax
 * against _LightRange / _NearAtten; colour from the texture and _Color, × max(global_GoboIntensity + 1, 0) ×
 * _BaseMapFactor; out = alpha × _AlphaCoefficient × colour (with _MulAlphaToRGB). The materials' _AlphaCoefficient
 * is -1.72, so out is negative, and the blend (SrcColor, One) adds out²: the pattern brightens the members (as the
 * archive video shows at 3014 s), which needs the intermediate target to keep the sign. Here out² is added
 * directly.
 */
import * as THREE from "three";

/** One projector as exported (Unity space). */
export interface ProjectorJson {
  path: string;
  windows: [number, number][];
  /** object -> world, column-major (Unity space): the exact prefab chain, non-uniform parent scales included */
  matrix: number[];
  tex: string;
  st: number[];
  color: number[];
  alphaRemap: number[];
  fracUV: boolean;
  sourceDiameter: number; goboMin: number; goboMax: number; lightRange: number; nearAtten: number;
  baseMapFactor: number; baseScroll: number; strobeSwitch: number; strobeSpeed: number;
  mulAlphaToRGB: number; alphaCoefficient: number;
}

/** A projector in force this frame: its data, texture, and the values its renderer tracks give it. */
export interface ActiveProjector { p: ProjectorJson; map: THREE.Texture; color: number[]; baseScroll: number }

/** Projectors drawn at once (the game's songs use one at a time). */
const MAX = 2;

const VERT = /* glsl */ `
#include <common>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
varying vec3 vWorld;
void main() {
  #include <skinbase_vertex>
  #include <begin_vertex>
  #include <morphtarget_vertex>
  #include <skinning_vertex>
  #include <project_vertex>
  vWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
}`;

const FRAG = /* glsl */ `
uniform int uCount;
uniform mat4 uW2O[${MAX}];      // the page's world -> the projector's (turned) object space
uniform vec4 uColor[${MAX}];
uniform vec4 uRange[${MAX}];    // _SourceDiameter, _GoboMin, _GoboMax, _LightRange
uniform vec4 uMix[${MAX}];      // _NearAtten, max(global_GoboIntensity + 1, 0) × _BaseMapFactor, strobe, _MulAlphaToRGB
uniform vec4 uAlpha[${MAX}];    // _AlphaCoefficient, _AlphaRemap.xy, _FracUVEnable
uniform vec4 uST[${MAX}];
uniform sampler2D uMap0;
uniform sampler2D uMap1;
varying vec3 vWorld;

// The box's width at depth -p.y (the beam widens from _SourceDiameter at its top to 1 at its base).
float width(int i, vec3 p) {
  float sd = uRange[i].x;
  return (1.0 - sd) * (-p.y) + sd;
}

vec2 projUV(int i, vec3 p) {
  vec2 uv = (p.xz / width(i, p) + 0.5) * uST[i].xy + uST[i].zw;
  return uAlpha[i].w > 0.5 ? fract(uv) : uv;
}

// The decal's colour at object-space p with its texture sample, squared for Blend SrcColor One.
vec3 projector(int i, vec4 tex4, vec3 p) {
  float d = width(i, p);
  vec3 lim = vec3(d * 0.5, 0.5, d * 0.5) - abs(p + vec3(0.0, 0.5, 0.0));
  if (lim.x < 0.0 || lim.y < 0.0 || lim.z < 0.0) return vec3(0.0);
  float g = uRange[i].y + (-p.y) * (uRange[i].z - uRange[i].y);
  float lr2 = uRange[i].w * uRange[i].w, near = uRange[i].w * uMix[i].x;
  float atten = clamp((lr2 - g * g) / (lr2 - near * near), 0.0, 1.0);
  float alpha = clamp(tex4.a * uAlpha[i].y + uAlpha[i].z, 0.0, 1.0) * uColor[i].a;
  float ac = alpha * uAlpha[i].x;
  float mulA = 1.0 + uMix[i].w * (ac - 1.0);
  // the strobe scales c, which is normalized next: as in the game's compiled program it changes nothing unless 0
  float k = uMix[i].z * mulA;
  vec3 c = k * tex4.rgb;
  float l2 = dot(c, c);
  if (l2 < 1e-12) return vec3(0.0);
  vec3 n = 1.0 - c * inversesqrt(l2);
  vec3 col = 1.0 - 2.0 * n * (1.0 - uColor[i].rgb) + uColor[i].rgb;
  col = clamp(atten * col * uMix[i].y, 0.0, 1.0);
  vec3 o = mulA * col;
  return o * o; // Blend SrcColor One
}

void main() {
  vec3 sum = vec3(0.0);
  if (uCount > 0) {
    vec3 p = (uW2O[0] * vec4(vWorld, 1.0)).xyz;
    sum += projector(0, texture2D(uMap0, projUV(0, p)), p);
  }
  if (uCount > 1) {
    vec3 p = (uW2O[1] * vec4(vWorld, 1.0)).xyz;
    sum += projector(1, texture2D(uMap1, projUV(1, p)), p);
  }
  if (dot(sum, sum) <= 0.0) discard;
  gl_FragColor = vec4(sum, 1.0);
}`;

const MIRROR_X = new THREE.Matrix4().makeScale(-1, 1, 1);
const tmpM = new THREE.Matrix4(), turn = new THREE.Matrix4();

/** The overlay passes on the members' meshes and their shared material. */
export class AvatarGobos {
  readonly material: THREE.ShaderMaterial;
  /** member mesh -> its overlay, for the meshes on stage (a freed rig's are dropped at the next update) */
  private overlays = new Map<THREE.Mesh, THREE.Mesh>();
  private on = false;

  static isOverlay(o: THREE.Object3D): boolean {
    return !!o.userData.avatarGobo;
  }

  /** Run fn with the overlays out of the scene graph (a deep clone of a rig mustn't copy them). */
  withoutOverlays<T>(fn: () => T): T {
    const parents = [...this.overlays].map(([mesh, o]) => (o.removeFromParent(), [mesh, o] as const));
    try {
      return fn();
    } finally {
      for (const [mesh, o] of parents) mesh.add(o);
    }
  }

  constructor() {
    const v4 = () => Array.from({ length: MAX }, () => new THREE.Vector4());
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uCount: { value: 0 },
        uW2O: { value: Array.from({ length: MAX }, () => new THREE.Matrix4()) },
        uColor: { value: v4() }, uRange: { value: v4() }, uMix: { value: v4() }, uAlpha: { value: v4() }, uST: { value: v4() },
        uMap0: { value: null }, uMap1: { value: null },
      },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      depthFunc: THREE.LessEqualDepth,
      // the same surface as the member's own pass: pulled forward a hair so it wins the depth test
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
      side: THREE.FrontSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendEquation: THREE.AddEquation,
    });
  }

  /**
   * Set the projectors in force (video time t, the moving lights' global_GoboIntensity) and make sure `meshes`
   * (the members' drawn meshes, not their outlines: AvatarStencil marks only the lit passes) have their pass.
   */
  update(active: ActiveProjector[], t: number, goboIntensity: number, meshes: Iterable<THREE.Mesh>) {
    const u = this.material.uniforms;
    const n = Math.min(MAX, active.length);
    u.uCount.value = n;
    for (let i = 0; i < n; i++) {
      const { p, map, color, baseScroll } = active[i];
      // Unity object space of the turned box, from the page's world (x mirrored); _Time.y is the video time here
      tmpM.fromArray(p.matrix).invert();
      const a = -0.3 * t * baseScroll, c = Math.cos(a), s = Math.sin(a);
      turn.set(c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1);
      (u.uW2O.value[i] as THREE.Matrix4).copy(turn).multiply(tmpM).multiply(MIRROR_X);
      (u.uColor.value[i] as THREE.Vector4).set(color[0], color[1], color[2], color[3]);
      (u.uRange.value[i] as THREE.Vector4).set(p.sourceDiameter, p.goboMin, p.goboMax, p.lightRange);
      const strobe = 1 + p.strobeSwitch * (0.5 * Math.cos(2 * Math.PI * t * p.strobeSpeed) - 0.5);
      (u.uMix.value[i] as THREE.Vector4).set(p.nearAtten, Math.max(goboIntensity * p.baseMapFactor + p.baseMapFactor, 0), strobe, p.mulAlphaToRGB);
      (u.uAlpha.value[i] as THREE.Vector4).set(p.alphaCoefficient, p.alphaRemap[0], p.alphaRemap[1], p.fracUV ? 1 : 0);
      (u.uST.value[i] as THREE.Vector4).set(p.st[0], p.st[1], p.st[2], p.st[3]);
      u[i === 0 ? "uMap0" : "uMap1"].value = map;
    }
    const on = n > 0 && active.slice(0, n).every((a) => a.map.image);
    if (on) {
      const current = new Set<THREE.Mesh>();
      for (const m of meshes) {
        current.add(m);
        this.attach(m);
      }
      // rigs freed or swapped since (costume changes, the low-memory sweep): let their meshes go
      for (const [mesh, o] of this.overlays) {
        if (current.has(mesh)) continue;
        o.removeFromParent();
        this.overlays.delete(mesh);
      }
    }
    if (on !== this.on) for (const o of this.overlays.values()) o.visible = on;
    this.on = on;
  }

  /** The member mesh's overlay: the same geometry, skeleton and blend-shape weights, drawn after it. */
  private attach(mesh: THREE.Mesh) {
    if (this.overlays.has(mesh)) return;
    let o: THREE.Mesh;
    if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) {
      const sk = mesh as THREE.SkinnedMesh;
      const so = new THREE.SkinnedMesh(sk.geometry, this.material);
      so.bind(sk.skeleton, sk.bindMatrix);
      so.bindMode = sk.bindMode;
      o = so;
    } else o = new THREE.Mesh(mesh.geometry, this.material);
    o.morphTargetInfluences = mesh.morphTargetInfluences; // shared: the face's expressions move it too
    o.frustumCulled = false;
    o.renderOrder = 4500; // AvatarOnlyDecal comes before the transparent pass (the particles draw at 5000+)
    o.name = `${mesh.name} (gobo)`;
    o.userData.avatarGobo = true;
    o.visible = this.on;
    mesh.add(o); // inherits the mesh's place and visibility
    o.updateMatrixWorld(true);
    if ((o as THREE.SkinnedMesh).isSkinnedMesh) (o as THREE.SkinnedMesh).bindMatrixInverse.copy((mesh as THREE.SkinnedMesh).bindMatrixInverse);
    this.overlays.set(mesh, o);
  }

  hide() {
    if (!this.on) return;
    for (const o of this.overlays.values()) o.visible = false;
    this.on = false;
  }

  dispose() {
    for (const o of this.overlays.values()) o.removeFromParent();
    this.overlays.clear();
    this.material.dispose();
  }
}
