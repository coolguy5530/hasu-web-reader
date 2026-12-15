/**
 * The members' foot shadows: the game's MetaballShadow (Inspix.Character.FootShadow), which
 * FootShadowManipulator creates per member and switches with its isVisible commands (index.json
 * members[].footShadow, scripts/alst_export.py).
 *
 * From the 5.1.0 APK (`resources.assets`: the MetaballShadow component, path id 109931, read in dump.cs
 * field order; its material `3d_material_metaballshadow`, shader `Inspix/InGame/Character/MetaBallShadow`):
 * - a quad of side quadScale (3 m) that UpdateObjectPosition (RVA 0x4FD9254) keeps at (hips.x, root.y +
 *   height, hips.z), height 0.001;
 * - UpdateMaterial (0x4FD92EC) sets _UVs0 = the hips, _UVs1 / _UVs2 = the midpoint of each foot and its
 *   toes, each as GetUvVector (0x4FD9558): ((p.x - quad.x) / quadScale + 0.5, (p.z - quad.z) / quadScale + 0.5);
 *   _MainColor = the colour, _Scale = shadowScale / quadScale (0.015 / 3, at 0x4FD94C8), _Cutoff 0.25,
 *   _Clamp 1.6, _Darkness 0.5;
 * - the colour: the component's (0.216, 0.216, 0.353) until a timeline's FootShadowColorTrack sets it
 *   (SetColor), and the track's mixer keeps the last colour once a clip ends (FootShadowColorMixerBehaviour.
 *   UpdateShadowColor, 0x50138AC: Σ weight × clip + (1 - Σ weight) × the previous colour). All 48 timelines
 *   with a Root director in the dump have one: a single clip from 0 over the whole timeline, black
 *   (2026-12-15; no exporter reads the track, so a non-black clip would go unseen). So: black from the live's
 *   first timeline on, the component's colour before it and in streams without timelines (With×MEETS);
 * - the fragment program (GLES3): f = Σ _Scale / |uv - _UVs_i|², alpha = max(min(f, _Clamp) - _Cutoff, 0) ×
 *   _Darkness, rgb = _MainColor; Blend SrcAlpha OneMinusSrcAlpha, ZWrite Off, ZTest LEqual, queue
 *   Transparent+90.
 * In uv units |Δuv|² = |Δxz|² / quadScale², so f = Σ shadowScale × quadScale / |Δxz|² in metres, which doesn't
 * depend on how the quad is turned. It's evaluated in the quad's own space (offsets from the hips), so the
 * viewer's mirror (a scene scale of -1 at render time) moves the whole shadow with her. Gamma space, like
 * the other converted shaders.
 */
import * as THREE from "three";

const QUAD_SCALE = 3;
const HEIGHT = 0.001;
const SHADOW = { color: [0.21568628, 0.21568628, 0.35294119], scale: 0.015, cutoff: 0.25, clamp: 1.6, darkness: 0.5 };
const TIMELINE_COLOR = [0, 0, 0]; // every FootShadowColorTrack clip in the dump

const VERT = /* glsl */ `
varying vec2 vXZ;
void main() {
  vXZ = position.xz; // the flat quad's own space: metres from the hips, unaffected by the mirror
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const FRAG = /* glsl */ `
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

/** One member's shadow quad; place() it each frame from her posed bones. */
export class FootShadow {
  readonly mesh: THREE.Mesh;
  private readonly uniforms;

  constructor() {
    this.uniforms = {
      uPoints: { value: [new THREE.Vector2(), new THREE.Vector2(), new THREE.Vector2()] },
      uColor: { value: new THREE.Vector3(...SHADOW.color) },
      uScale: { value: SHADOW.scale * QUAD_SCALE }, // _Scale (scale / quadScale) × quadScale²: uv² to metres²
      uCutoff: { value: SHADOW.cutoff },
      uClamp: { value: SHADOW.clamp },
      uDarkness: { value: SHADOW.darkness },
    };
    const geom = new THREE.PlaneGeometry(QUAD_SCALE, QUAD_SCALE).rotateX(-Math.PI / 2);
    const mat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, uniforms: this.uniforms,
      transparent: true, depthWrite: false, depthTest: true, side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(geom, mat);
    this.mesh.name = "footShadow";
    this.mesh.renderOrder = 90; // queue Transparent+90: after the venue, before nothing in particular
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  /**
   * Put the quad under the hips at the avatar root's height (three.js world space) and feed the
   * metaballs: the hips and each foot's foot/toes midpoint.
   */
  place(hips: THREE.Vector3, leftFoot: THREE.Vector3, leftToes: THREE.Vector3, rightFoot: THREE.Vector3, rightToes: THREE.Vector3, rootY: number) {
    this.mesh.position.set(hips.x, rootY + HEIGHT, hips.z);
    // the metaball centres relative to the quad (the hips)
    const [h, l, r] = this.uniforms.uPoints.value;
    h.set(0, 0);
    l.set((leftFoot.x + leftToes.x) / 2 - hips.x, (leftFoot.z + leftToes.z) / 2 - hips.z);
    r.set((rightFoot.x + rightToes.x) / 2 - hips.x, (rightFoot.z + rightToes.z) / 2 - hips.z);
  }

  /** The timelines' colour once one has started, else the component's own. */
  setTimelineColor(on: boolean) {
    this.uniforms.uColor.value.fromArray(on ? TIMELINE_COLOR : SHADOW.color);
  }

  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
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
