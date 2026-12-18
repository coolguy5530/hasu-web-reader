/**
 * The members' foot shadows, which FootShadowManipulator creates per member and switches with its isVisible
 * commands (index.json members[].footShadow, scripts/alst_export.py). CreateFootShadow (5.1.0 RVA 0x4FD78DC)
 * loads one of two Resources prefabs by InGameOption.schoolLive: `3d_prefab_crossshadow` (CrossShadow) in a
 * Fes×LIVE, `3d_prefab_metaballshadow` (MetaballShadow) in a With×MEETS. InitShadowColor (0x4FD781C) gives it
 * black in a Fes×LIVE and the manipulator's metaballShadowColor (0.21, 0.21, 0.35, 0.5; its ctor) in a
 * With×MEETS. The concerts' timelines also set it: every FootShadowColorTrack in the dump (one per timeline,
 * all 48 with a Root director, 2026-12-15) is a single black clip, the same black.
 *
 * MetaballShadow (the APK's `resources.assets`: component path id 109931, read in dump.cs field order; its
 * material `3d_material_metaballshadow`, shader `Inspix/InGame/Character/MetaBallShadow`):
 * - a quad of side quadScale (3 m) that UpdateObjectPosition (0x4FD9254) keeps at (hips.x, root.y + height,
 *   hips.z), height 0.001;
 * - UpdateMaterial (0x4FD92EC) sets _UVs0 = the hips, _UVs1 / _UVs2 = the midpoint of each foot and its
 *   toes, each as GetUvVector (0x4FD9558): ((p.x - quad.x) / quadScale + 0.5, (p.z - quad.z) / quadScale + 0.5);
 *   _MainColor = the colour, _Scale = shadowScale / quadScale (0.015 / 3, at 0x4FD94C8), _Cutoff 0.25,
 *   _Clamp 1.6, _Darkness 0.5;
 * - the fragment program (GLES3): f = Σ _Scale / |uv - _UVs_i|², alpha = max(min(f, _Clamp) - _Cutoff, 0) ×
 *   _Darkness, rgb = _MainColor; Blend SrcAlpha OneMinusSrcAlpha, ZWrite Off, ZTest LEqual, queue
 *   Transparent+90.
 * In uv units |Δuv|² = |Δxz|² / quadScale², so f = Σ shadowScale × quadScale / |Δxz|² in metres, which doesn't
 * depend on how the quad is turned. It's evaluated in the quad's own space (offsets from the hips), so the
 * viewer's mirror (a scene scale of -1 at render time) moves the whole shadow with her.
 *
 * CrossShadow (component path id 123496: colour black, quadScale 2, height 0.001; two children, LeftShadow
 * and RightShadow, each a Unity Quad turned flat (+90° about x) with `3d_material_crossshadow`):
 * - SetupRenderers (0x4FD696C) scales each quad (quadScale, quadScale, 1): 2 m × 2 m;
 * - UpdateRootPosition (0x4FD6B54) keeps the prefab at (hips.x, root.y + height, hips.z), and
 *   UpdateFootPosition (0x4FD6BEC) moves each quad to its foot/toes midpoint in x and z at that height;
 * - UpdateMaterial (0x4FD6C7C) sets `_Color` to the colour. The material is URP's Sprite-Lit-Default, whose
 *   UniversalForward pass (the one the 3D renderer draws) is texture × vertex colour × _Color × _RendererColor:
 *   `3d_texture_crossshadow` (white, a soft four-lobed cross in alpha, at most 75/255) in black. Blend SrcAlpha
 *   OneMinusSrcAlpha, ZWrite Off, ZTest LEqual, Cull Off, queue Transparent. scripts/export_live_shadow.py
 *   exports the texture to live/shadow/.
 * Gamma space, like the other converted shaders.
 */
import * as THREE from "three";

const HEIGHT = 0.001;
const METABALL = { quadScale: 3, color: [0.21, 0.21, 0.35], scale: 0.015, cutoff: 0.25, clamp: 1.6, darkness: 0.5 };
const CROSS = { quadScale: 2, color: [0, 0, 0, 1] };
export const CROSS_SHADOW_TEXTURE = "shadow/3d_texture_crossshadow.png";

/** One member's shadow; place() it each frame from her posed bones (three.js world space). */
export interface FootShadow {
  readonly object: THREE.Object3D;
  place(hips: THREE.Vector3, leftFoot: THREE.Vector3, leftToes: THREE.Vector3, rightFoot: THREE.Vector3, rightToes: THREE.Vector3, rootY: number): void;
  dispose(): void;
}

const METABALL_VERT = /* glsl */ `
varying vec2 vXZ;
void main() {
  vXZ = position.xz; // the flat quad's own space: metres from the hips, unaffected by the mirror
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const METABALL_FRAG = /* glsl */ `
uniform vec2 uPoints[3];
uniform vec3 uColor;
uniform float uScale;
uniform float uCutoff;
uniform float uClamp;
uniform float uDarkness;
varying vec2 vXZ;
void main() {
  float f = 0.0;
  for (int i = 0; i < 3; i++) {
    vec2 d = vXZ - uPoints[i];
    f += uScale / max(dot(d, d), 1e-8);
  }
  float a = max(min(f, uClamp) - uCutoff, 0.0) * uDarkness;
  gl_FragColor = vec4(uColor, a);
}`;

/** With×MEETS: MetaballShadow. */
export class MetaballShadow implements FootShadow {
  readonly object: THREE.Mesh;
  private readonly uniforms;

  constructor() {
    const q = METABALL.quadScale;
    this.uniforms = {
      uPoints: { value: [new THREE.Vector2(), new THREE.Vector2(), new THREE.Vector2()] },
      uColor: { value: new THREE.Vector3(...METABALL.color) },
      uScale: { value: METABALL.scale * q }, // _Scale (scale / quadScale) × quadScale²: uv² to metres²
      uCutoff: { value: METABALL.cutoff },
      uClamp: { value: METABALL.clamp },
      uDarkness: { value: METABALL.darkness },
    };
    const geom = new THREE.PlaneGeometry(q, q).rotateX(-Math.PI / 2);
    const mat = new THREE.ShaderMaterial({
      vertexShader: METABALL_VERT, fragmentShader: METABALL_FRAG, uniforms: this.uniforms,
      transparent: true, depthWrite: false, depthTest: true, side: THREE.DoubleSide,
    });
    this.object = new THREE.Mesh(geom, mat);
    this.object.name = "footShadow";
    this.object.renderOrder = 90; // queue Transparent+90: after the venue, before nothing in particular
    this.object.frustumCulled = false;
    this.object.visible = false;
  }

  /** The quad under the hips at the avatar root's height; the metaballs: the hips and each foot/toes midpoint. */
  place(hips: THREE.Vector3, leftFoot: THREE.Vector3, leftToes: THREE.Vector3, rightFoot: THREE.Vector3, rightToes: THREE.Vector3, rootY: number) {
    this.object.position.set(hips.x, rootY + HEIGHT, hips.z);
    // the metaball centres relative to the quad (the hips)
    const [h, l, r] = this.uniforms.uPoints.value;
    h.set(0, 0);
    l.set((leftFoot.x + leftToes.x) / 2 - hips.x, (leftFoot.z + leftToes.z) / 2 - hips.z);
    r.set((rightFoot.x + rightToes.x) / 2 - hips.x, (rightFoot.z + rightToes.z) / 2 - hips.z);
  }

  dispose() {
    this.object.geometry.dispose();
    (this.object.material as THREE.Material).dispose();
  }
}

const CROSS_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const CROSS_FRAG = /* glsl */ `
uniform sampler2D _MainTex;
uniform vec4 _Color;
varying vec2 vUv;
void main() {
  gl_FragColor = texture2D(_MainTex, vUv) * _Color;
}`;

/**
 * What every member's CrossShadow shares, owned by the stage: the texture (no mips, bilinear, clamped, as the
 * game's), the material (hidden until the texture is in) and the quad.
 */
export class CrossShadowKit {
  readonly texture = new THREE.Texture();
  readonly material: THREE.ShaderMaterial;
  readonly geometry: THREE.BufferGeometry;

  /** Loads `url` through fetch (the app's retry, remoteAssets.ts); onLoad once it's drawable. */
  constructor(url: string, onLoad: () => void) {
    const t = this.texture;
    t.generateMipmaps = false;
    t.minFilter = THREE.LinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.flipY = false; // the bitmap is flipped as it's decoded
    this.material = new THREE.ShaderMaterial({
      vertexShader: CROSS_VERT, fragmentShader: CROSS_FRAG,
      uniforms: { _MainTex: { value: t }, _Color: { value: new THREE.Vector4(...CROSS.color) } },
      transparent: true, depthWrite: false, depthTest: true, side: THREE.DoubleSide,
    });
    this.material.visible = false;
    // Unity's Quad (x, y in -0.5..0.5, uv = position + 0.5) turned +90° about x puts uv's u along Unity +x and
    // v along +z; the viewer's x is Unity's negated
    const q = CROSS.quadScale;
    this.geometry = new THREE.PlaneGeometry(q, q).applyMatrix4(new THREE.Matrix4().set(
      -1, 0, 0, 0,
      0, 0, 1, 0,
      0, 1, 0, 0,
      0, 0, 0, 1,
    ));
    fetch(url)
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((b) => createImageBitmap(b, { imageOrientation: "flipY" }))
      .then((img) => {
        t.image = img;
        t.needsUpdate = true;
        this.material.visible = true;
        onLoad();
      })
      .catch((e) => console.warn(`foot shadow texture: ${url}: ${e}`));
  }

  dispose() {
    this.texture.dispose();
    this.material.dispose();
    this.geometry.dispose();
  }
}

/** Fes×LIVE: CrossShadow, a soft cross under each foot. */
export class CrossShadow implements FootShadow {
  readonly object = new THREE.Group();
  private readonly quads: [THREE.Mesh, THREE.Mesh];

  constructor(kit: CrossShadowKit) {
    const quad = () => {
      const m = new THREE.Mesh(kit.geometry, kit.material);
      m.renderOrder = 0; // queue Transparent
      m.frustumCulled = false;
      this.object.add(m);
      return m;
    };
    this.quads = [quad(), quad()];
    this.object.name = "footShadow";
    this.object.visible = false;
  }

  /** Each quad at its foot/toes midpoint, at the avatar root's height. */
  place(_hips: THREE.Vector3, leftFoot: THREE.Vector3, leftToes: THREE.Vector3, rightFoot: THREE.Vector3, rightToes: THREE.Vector3, rootY: number) {
    const y = rootY + HEIGHT;
    this.quads[0].position.set((leftFoot.x + leftToes.x) / 2, y, (leftFoot.z + leftToes.z) / 2);
    this.quads[1].position.set((rightFoot.x + rightToes.x) / 2, y, (rightFoot.z + rightToes.z) / 2);
  }

  dispose() {
    // everything is the kit's
  }
}

/** Is the member's foot shadow on at t (the last command at or before it; on before the first). */
export function footShadowOn(changes: [number, number][] | undefined, t: number): boolean {
  let on = true;
  for (const [at, v] of changes ?? []) {
    if (at > t) break;
    on = v !== 0;
  }
  return on;
}
