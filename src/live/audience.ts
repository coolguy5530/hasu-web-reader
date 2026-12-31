/**
 * The venue's crowd (scripts/export_live_audience.py: live/stage/<stage>_audience.glb + .json, and the live's
 * audience.json timeline tracks), drawn the way the game's AudienceRenderingAreaManager does (5.1.0 code):
 * - Each base character (7 in the hall) plays its own Animator; every frame its skinned mesh is baked
 *   (AudienceRenderer.RenderLOD0, BakeMesh) and drawn once per seat that shows LOD0. Here: one AnimationMixer per
 *   base, the bake on the CPU (about 500 vertices each), an InstancedMesh per base.
 * - LOD1 seats draw the base's static card (GetSharedMesh(MeshFilter)) with the cutout shader; farther seats draw
 *   no body. The choice is AudienceCullingAndLODComputeShader's: projected size 1.6 / (2 × _FoVScale × distance)
 *   (_FoVScale taken as tan(fov / 2)) against lodData's screen sizes, after a ±0.5 × ±1.8 × ±0.5 m box test against
 *   the frustum.
 * - Every visible seat holds two penlights, placed by its base's animated hands: the instance's seat matrix ×
 *   _PenlightRelativeMatrix (AudienceRenderer.CalculateRelativeMatrix: the hand bone's position relative to the
 *   character and its rotation, no scale; the penlight objects under the hands play no part), the colour a hash of the seat index into the
 *   area's colour list (Custom/IndirectUnlit/AudiencePenlightLeft/Right, converted from its Metal program), ×
 *   the emission texture × _EmissionStrength. The list is the colours in order (initializePenlightColorIfNeeded
 *   ignores the weights): the clip's (the timeline's own, or for a timeline the dump lacks the exporter's derived one,
 *   audience.json derivedPenlight: a unit song's singers' colours, else the whole list, plus one-colour clips timed
 *   from the broadcast), else the venue's default, or the
 *   live's own (audience.json penlights) where the venue's is for another roster (the hall's is the 105th's).
 * - The body is Custom/IndirectUnlit/AudienceBody: texture × _BaseColor, which AudienceBodyColorTrack sets. The
 *   texture is the body material's atlas, or a base's meshes' own where they were made for another (bases[].ownTexture).
 * - AudienceAnimationTrack clips name triggers with weights and speeds: on each new clip the bases fire in a shuffled
 *   order spread over transitionFrameNoiseScale frames, each drawing its trigger from shuffled lottery values
 *   (stateAt); the controller crossfades from AnyState into that trigger's looping state. The operator's reactions
 *   (index.json audienceReactions) interrupt the clip for 2 s with "Welcome" (REACTION_PATTERNS): in the MCs they
 *   come every 2 s, so the crowd holds its penlights up. Evaluated from the timeline time (seeded shuffles, so a seek
 *   lands where playing would); the game's own random draws aren't reproduced.
 * - A new penlight clip changes the colours seat by seat: a seat takes the new list once rate³ passes a hash of its
 *   index (penlightAt), from the list the crowd was heading for before.
 * Not ported yet: look-at (off in every hall).
 *
 * The scene's own audience figures (export_live_audience.py --figures: live/crowd/<stage>_figures.*; the 1st music hall's
 * 436, the off-campus venues') draw through the same class: plain scene objects, each an Animator on
 * Mob001_AnimationController over a skinned body and two penlights under its hands. No timeline drives them, so every
 * one plays the default state (Wait) in step: one bake per frame, instanced per figure. Their body keeps its material's
 * colour and alpha clip (URP Unlit: _BaseMap × _BaseColor), and the penlights are the scene's own (Effect/rs_penlight),
 * drawn where they hang under the hands.
 */
import * as THREE from "three";

export interface AudienceMaterialJson {
  name: string;
  shader: string | null;
  floats: Record<string, number>;
  colors: Record<string, number[]>;
  textures: Record<string, string>;
}

interface ClipJson {
  rate: number;
  frames: number;
  loop: boolean;
  tracks: Record<string, { p?: number[]; q?: number[]; s?: number[] }>;
}

type PenlightMeshJson = { position: number[]; uv: number[]; index: number[] };

export interface AudienceStageJson {
  stage: string;
  /** the scene's own figures (<stage>_figures.json), not the crowd: see the top of this file */
  figures?: boolean;
  /** the venue's nodes the figures replace, by name (their penlights, exported in the stage GLB under unposed hands) */
  hide?: string[];
  /** the figures' penlight texture: the slot of penlightL / penlightR's textures that rs_penlight samples */
  penlightTexture?: string;
  /** seats: [x, y, z, euler y, base, euler x, euler z, scale] (Unity space, degrees; x and z absent when both are 0, and in older
   * exports; the scale (uniform) only on figures whose isn't 1) */
  areas: { area: number; seats: [number, number, number, number, number, number?, number?, number?][]; axisOffset: [number, number][]; penlightColors: number[][]; lookAt: boolean }[];
  lod: number[];
  /** ownTexture: the base draws with its meshes' own GLB material maps, not the body material's atlas (the play-off arena, the beach) */
  bases: { root: string; lod0?: string; lod1?: string; handL?: string; handR?: string; penlightL?: number; penlightR?: number; ownTexture?: boolean }[];
  body: AudienceMaterialJson;
  card: AudienceMaterialJson;
  penlightL: AudienceMaterialJson | null;
  penlightR: AudienceMaterialJson | null;
  penlightMeshes: PenlightMeshJson[];
  clips: Record<string, ClipJson>;
  controller: {
    default: string;
    states: Record<string, { clip: string | null; speed: number }>;
    triggers: Record<string, { state: string; duration: number; offset: number; fixed: boolean }>;
  };
}

type AnimationData = { triggers: [string, number, number][]; noise: number };
type AnimationClipEntry = [number, number, AnimationData];
/**
 * A new clip for AudienceAnimationMixerBehaviour (ProcessFrame, RVA 0x4FE38D0): a timeline clip starting, an operator
 * reaction interrupting it, or the clip coming back after the interrupt. Its animators fire until `end` (the next
 * one resets them).
 */
interface Transition extends AnimationData {
  start: number;
  end: number;
  seed: number;
  /** the shuffled animator slots and lottery values (made when first needed) */
  order?: number[];
  lottery?: number[];
}
/** What the timeline gives a frame: the segment's audience clips at its local time (null: none). */
export interface AudienceAt {
  body: number[] | null;
  penlight: PenlightState | null;
  animation: { transitions: Transition[]; local: number } | null;
}

type PenlightClip = {
  colors: number[][];
  noise: number;
  areaMode: boolean;
  areas: { area: number; colors: number[][] }[];
  /** made by the exporter where the dump lacks the timeline: "singers" (a unit song's), "whole list", or "broadcast" (a
   * one-colour clip timed from the broadcast, LIVE_EXTRA_CLIPS) (export_live_audience.py derived_clips) */
  derived?: "singers" | "whole list" | "broadcast";
};
/**
 * The penlights' colours at a moment (AudienceRenderingAreaManager): the list being left (`from`), the latest clip's
 * (`to`; null = the venue's defaults) and how far the change has got (0..1, already cubed).
 */
type PenlightState = { from: PenlightClip | null; to: PenlightClip | null; rate: number };

export interface AudienceTimelineJson {
  window?: [number, number | null];
  body: [number, number, number[]][];
  penlight: [number, number, PenlightClip][];
  animation: AnimationClipEntry[];
}

export interface AudienceJson {
  stage: string | null;
  timelines: Record<string, string | null>;
  standIns?: Record<string, string>;
  /** every area's list where no clip plays, when the venue's default is another roster's (live_penlights) */
  penlights?: number[][];
  /** where `penlights` came from (the exporter's note; not read) */
  penlightsFrom?: string;
  /** timeline -> its derived clips, for timelines the dump lacks: one at its start (a unit song its singers' colours,
   * else the whole list), then any one-colour clips timed from the broadcast (export_live_audience.py derived_clips,
   * LIVE_EXTRA_CLIPS); used where the timeline has no clips of its own */
  derivedPenlight?: Record<string, [number, number, PenlightClip][]>;
}

/**
 * A live's audience.json without the exports' stand-ins (the campus walk's crowds: LiveVenue's crowdFromDumpOnly): no
 * timelines copied from another live (`standIns`), no penlights derived from the roster or a unit's singers
 * (`penlights`, `derivedPenlight`). What's left is the live's own tracks.
 */
export function dumpOnlyAudience(a: AudienceJson): AudienceJson {
  const copied = new Set(Object.keys(a.standIns ?? {}));
  return { stage: a.stage, timelines: Object.fromEntries(Object.entries(a.timelines).filter(([k]) => !copied.has(k))) };
}

/** A node only the scenes with their own audience figures have (each figure's left penlight; liveVenue.ts loads
 * <stage>_figures for those). */
export const FIGURE_PENLIGHT = "Audience_Penlight_have_L";

const MAX_COLORS = 96; // penlight colours over every area's list (uniform array; identical lists are shared)
const MAX_AREAS = 16; // the play-off arena (3d_stage_30) has 16
/** The crowd's colour where no AudienceBodyColorTrack clip plays: what every timeline sets (0.149 in songs, up to 0.2
 * in a few MCs); the material's own white never shows in the game. */
const FALLBACK_BODY = new THREE.Vector4(0.149, 0.149, 0.149, 1);
const BOX = new THREE.Vector3(0.5, 1.8, 0.5); // the compute shader's culling box half extents
const FRAME_RATE = 60; // the timelines' frame rate: transitionFrameNoiseScale counts these frames
/**
 * The operator's crowd reactions (index.json audienceReactions): InterruptReactionPattern's table (static ctor, RVA
 * 0x4F74AF4; the only pattern is 0, trigger "Welcome" at speed 1, weight 1, over 15 frames). Each one interrupts the
 * timeline's clip for ANIMATION_TIME = 2 s after it was sent (AudienceAnimationInterpreter.StartInterrupt, RVA
 * 0x4F74708); one arriving during an interrupt is dropped, and the timeline's clip starts over when it ends.
 */
const REACTION_PATTERNS: Record<number, AnimationData> = { 0: { triggers: [["Welcome", 1, 1]], noise: 15 } };
const REACTION_SECONDS = 2;
/**
 * What a segment whose timeline bundle no dump has (the MRS-era concerts) plays under the operator's reactions: the
 * MC timelines' clip (trigger Wait over 90 frames). Without it the reactions would have no clip to interrupt.
 */
const STAND_IN_CLIP: AnimationData = { triggers: [["Wait", 1, 1]], noise: 90 };

const BODY_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
}`;

// The crowd's shaders write the texture's alpha, as the game's do (opaque: Blend One Zero). The game's frame has no
// alpha to keep it (B10G11R11), and neither has the viewer's (an alpha: false canvas, an R11F_G11F_B10F bloom
// target: LiveStage, bloom.ts), so it's dropped there too
const BODY_FRAG = /* glsl */ `
uniform sampler2D _MainTex;
uniform vec4 _BaseColor;
uniform float uCutoff;
varying vec2 vUv;
void main() {
  vec4 c = texture2D(_MainTex, vUv) * _BaseColor;
  if (c.a < uCutoff) discard;
  gl_FragColor = c;
}`;

const PENLIGHT_VERT = /* glsl */ `
uniform mat4 uRelative; // _PenlightRelativeMatrix: the hand's penlight in the character's space
attribute float aSeat;
attribute float aArea;
varying vec2 vUv;
flat varying uint vSeat;
flat varying int vArea;
void main() {
  vUv = uv;
  vSeat = uint(aSeat);
  vArea = int(aArea);
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * uRelative * vec4(position, 1.0);
}`;

// The figures' penlights (Effect/rs_penlight, a Shader Graph; its Metal program read 2026-12-30): opaque (Blend One Zero),
// _Color through the graph's linear-to-sRGB conversion (uColor, done once on the CPU) × the texture's rgb; _Emission
// isn't read
const FIGURE_PENLIGHT_FRAG = /* glsl */ `
uniform sampler2D uTex;
uniform vec3 uColor;
varying vec2 vUv;
out vec4 outColor;
void main() {
  outColor = vec4(uColor * texture(uTex, vUv).rgb, 1.0);
}`;

/** The Shader Graph's linear-to-sRGB node, as rs_penlight's program does it. */
const toSrgb = (c: number) => (c <= 0.0031308 ? c * 12.9232101 : 1.055 * Math.abs(c) ** (1 / 2.4) - 0.055);

// Custom/IndirectUnlit/AudiencePenlight{Left,Right}'s fragment program: the seat index hashed (0xa3c59ac3, three
// rounds of × 0x9e3779b9 and a 16-bit xor-shift) against _TransitionRate chooses between the current and the next
// list, a second hash of index + the hand's salt picks the colour in it: Left 0xc8a, Right 0x4d2, the only difference
// between the two programs (RenderPenlightMeshIndirect, 0x501D784, draws the right-hand mesh with the Right material),
// so a seat's two sticks pick independently. r × length goes through half precision before the uint conversion, as
// the program does. Here two lists per area, packed into one array.
const PENLIGHT_FRAG = /* glsl */ `
precision highp int;
uniform sampler2D _EmissionTexture;
uniform float _EmissionStrength;
uniform uint uSalt;
uniform vec4 uColors[${MAX_COLORS}];
uniform int uOffset[${MAX_AREAS}];
uniform int uLength[${MAX_AREAS}];
uniform int uNextOffset[${MAX_AREAS}];
uniform int uNextLength[${MAX_AREAS}];
uniform float _TransitionRate;
varying vec2 vUv;
flat varying uint vSeat;
flat varying int vArea;
out vec4 outColor;
float hash01(uint x) {
  uint h = (x ^ 0xa3c59ac3u) * 0x9e3779b9u;
  h = ((h >> 16u) ^ h) * 0x9e3779b9u;
  h = ((h >> 16u) ^ h) * 0x9e3779b9u;
  return fract(float(h) * 2.32830644e-10);
}
// float -> half, round to nearest even, as Metal's half() (packHalf2x16's rounding is left to the driver): the 13
// low mantissa bits go. Exact for x >= 6.1e-5 (half's normal range); below it the index is 0 either way
float toHalf(float x) {
  uint b = floatBitsToUint(x);
  b += 0xfffu + ((b >> 13u) & 1u);
  return uintBitsToFloat(b & ~0x1fffu);
}
void main() {
  int a = clamp(vArea, 0, ${MAX_AREAS - 1});
  bool next = hash01(vSeat) < _TransitionRate;
  int n = next ? uNextLength[a] : uLength[a];
  if (n <= 0) discard;
  int i = min(int(toHalf(hash01(vSeat + uSalt) * float(n))), n - 1);
  vec4 c = uColors[(next ? uNextOffset[a] : uOffset[a]) + i];
  outColor = c * texture(_EmissionTexture, vUv) * _EmissionStrength;
}`;

function buildClip(name: string, c: ClipJson, base: THREE.Object3D): THREE.AnimationClip {
  const tracks: THREE.KeyframeTrack[] = [];
  const times = (n: number) => Array.from({ length: n }, (_, i) => i / c.rate);
  for (const [rel, ch] of Object.entries(c.tracks)) {
    const node = findPath(base, rel);
    if (!node) continue;
    for (const [k, prop, size, Track] of [
      ["p", "position", 3, THREE.VectorKeyframeTrack],
      ["q", "quaternion", 4, THREE.QuaternionKeyframeTrack],
      ["s", "scale", 3, THREE.VectorKeyframeTrack],
    ] as const) {
      const v = ch[k];
      if (!v) continue;
      const n = v.length / size;
      tracks.push(new Track(`${node.uuid}.${prop}`, n === 1 ? [0] : times(n), v));
    }
  }
  return new THREE.AnimationClip(name, (c.frames - 1) / c.rate, tracks);
}

/** A node's name as exported: GLTFLoader makes repeated names unique (Armature_1, ...) and keeps the original here. */
const nodeName = (o: THREE.Object3D): string => (o.userData.name as string | undefined) ?? o.name;

/** The node at a Unity transform path relative to root ('' = root), by the children's exported names. */
function findPath(root: THREE.Object3D, rel: string): THREE.Object3D | null {
  let node: THREE.Object3D | undefined = root;
  for (const name of rel ? rel.split("/") : []) {
    node = node.children.find((c) => nodeName(c) === name);
    if (!node) return null;
  }
  return node;
}

/** The first node under root with this exported name. */
function findNamed(root: THREE.Object3D, name: string | undefined): THREE.Object3D | null {
  if (!name) return null;
  let found: THREE.Object3D | null = null;
  root.traverse((o) => {
    if (!found && nodeName(o) === name) found = o;
  });
  return found;
}

/** 0..n-1 shuffled (Fisher-Yates on rand; the game's own random draws aren't reproduced). */
function shuffled(n: number, seed: number, salt: number): number[] {
  const a = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rand(seed * 64 + i, salt) * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** A deterministic 0..1 per seat and salt (the game's axis offsets come from Unity's Random; not reproduced). */
function rand(seat: number, salt: number): number {
  let h = (seat * 0x9e3779b1 + salt * 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

interface Seat {
  matrix: THREE.Matrix4;
  /** where the culling box sits (the seat position) */
  pos: THREE.Vector3;
  area: number;
  /** index among its area's seats of its base (the game hashes this matrix index for the penlight colour) */
  index: number;
}

interface Base {
  root: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  /** one action per controller clip (made when first needed) */
  actions: Map<string, THREE.AnimationAction>;
  seats: Seat[];
  skinned: THREE.SkinnedMesh | null;
  bodyGeo: THREE.BufferGeometry | null;
  body: THREE.InstancedMesh | null;
  card: THREE.InstancedMesh | null;
  penlights: { mesh: THREE.InstancedMesh; hand: THREE.Object3D; mat: THREE.ShaderMaterial }[];
}

const WHITE = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
WHITE.needsUpdate = true;
const TMP_M = new THREE.Matrix4();
const TMP_V = new THREE.Vector3();
const TMP_BOX = new THREE.Box3();
const FRUSTUM = new THREE.Frustum();

export class Audience {
  readonly group = new THREE.Group();
  private bases: Base[] = [];
  private bodyMat: THREE.ShaderMaterial;
  private cardMat: THREE.ShaderMaterial;
  /** body and card materials on the bases' own atlases, one per material and texture */
  private ownMats = new Map<string, THREE.ShaderMaterial>();
  private penMats: THREE.ShaderMaterial[] = [];
  /** the figures' penlights (rs_penlight): their own colour, none of the crowd's lists */
  private figurePenMats: THREE.ShaderMaterial[] = [];
  private loader = new THREE.TextureLoader();
  private defaultBody: THREE.Vector4;
  private lastCamera = new THREE.Matrix4();
  /** fov and aspect (a resize or a phone turning re-culls too) */
  private lastProjection = new THREE.Matrix4();
  private dirtyLod = true;
  private areaColors: number[][][];

  constructor(
    private readonly rig: THREE.Object3D,
    private readonly data: AudienceStageJson,
    private readonly textureBase: string,
    private readonly onLoad: () => void,
    /** the live's own default list (audience.json penlights), in place of the venue's */
    penlights?: number[][],
  ) {
    this.group.name = "audience";
    this.rig.visible = false; // posed for the bake only
    this.rig.updateMatrixWorld(true);
    const tex = (m: AudienceMaterialJson, slot: string) => {
      const name = m.textures[slot];
      if (!name) return null;
      // (lossless WebP since 2026-12-21; a crowd exported before has only the PNG, tried when the .webp isn't there)
      const t = this.loader.load(`${this.textureBase}/${name}.webp`, () => this.onLoad(), undefined, () => {
        this.loader.load(`${this.textureBase}/${name}.png`, (png) => {
          t.image = png.image;
          t.needsUpdate = true;
          this.onLoad();
        });
      });
      t.flipY = false; // glTF-convention UVs, like the venue's
      t.colorSpace = THREE.NoColorSpace; // gamma-space project: sampled as stored
      return t;
    };
    const color = (m: AudienceMaterialJson, k: string, d = [1, 1, 1, 1]) => new THREE.Vector4(...((m.colors[k] ?? d) as [number, number, number, number]));
    // the figures' body has no AudienceBodyColorTrack: their material's own colour and alpha clip
    this.defaultBody = data.figures ? color(data.body, "_BaseColor") : FALLBACK_BODY.clone();
    const bodyCutoff = data.figures && data.body.floats._AlphaClip === 1 ? (data.body.floats._Cutoff ?? 0.5) : -1;
    this.bodyMat = new THREE.ShaderMaterial({
      name: "audience-body",
      vertexShader: BODY_VERT,
      fragmentShader: BODY_FRAG,
      uniforms: { _MainTex: { value: tex(data.body, "_MainTex") }, _BaseColor: { value: this.defaultBody.clone() }, uCutoff: { value: bodyCutoff } },
    });
    this.cardMat = new THREE.ShaderMaterial({
      name: "audience-card",
      vertexShader: BODY_VERT,
      fragmentShader: BODY_FRAG,
      uniforms: {
        _MainTex: { value: data.figures ? null : tex(data.card, "_MainTex") }, // (the figures have no card)
        _BaseColor: this.bodyMat.uniforms._BaseColor, // one body colour (SetBodyMaterialBaseColor sets both)
        uCutoff: { value: data.card.floats._Cutoff ?? 0.5 },
      },
    });
    this.areaColors = data.areas.map((a) => (penlights ?? a.penlightColors).map((c) => c.slice(0, 4)));
    const penGeo = data.penlightMeshes.map(penlightGeometry);
    const areaIndex = new Map(data.areas.map((a, i) => [a.area, i]));
    let seatNo = 0;
    // the base characters are the rig's top nodes, in the export's order (two can share a name)
    const tops = [...this.rig.children];
    for (const b of data.bases) {
      const k = tops.findIndex((o) => nodeName(o) === b.root);
      const root = k >= 0 ? tops.splice(k, 1)[0] : null;
      if (!root) {
        this.bases.push({ root: new THREE.Object3D(), mixer: new THREE.AnimationMixer(new THREE.Object3D()), actions: new Map(), seats: [], skinned: null, bodyGeo: null, body: null, card: null, penlights: [] });
        continue;
      }
      const base: Base = { root, mixer: new THREE.AnimationMixer(root), actions: new Map(), seats: [], skinned: null, bodyGeo: null, body: null, card: null, penlights: [] };
      const skinned = findNamed(root, b.lod0);
      if (skinned instanceof THREE.SkinnedMesh) base.skinned = skinned;
      this.bases.push(base);
    }
    // seats -> their base; Unity space to the page's: x mirrored, the y and z rotations reversed (Quaternion.Euler
    // turns z, then x, then y: three's YXZ order) (SetupAudienceInstances, 0x5020014: TRS(position + a random point
    // in axisOffsetRange, Euler(rotation), 1); a seat's index is its place among the area's seats of its base, one
    // worker each)
    const rad = THREE.MathUtils.degToRad;
    const euler = new THREE.Euler(0, 0, 0, "YXZ");
    for (const a of data.areas) {
      const ai = areaIndex.get(a.area) ?? 0;
      const perBase = new Map<number, number>();
      for (const [x, y, z, ry, bi, rx = 0, rz = 0, scale = 1] of a.seats) {
        const base = this.bases[bi];
        seatNo++;
        if (!base) continue;
        const index = perBase.get(bi) ?? 0;
        perBase.set(bi, index + 1);
        const off = a.axisOffset.map(([lo, hi], k) => lo + (hi - lo) * rand(seatNo, k));
        const m = new THREE.Matrix4().makeRotationFromEuler(euler.set(rad(rx), rad(-ry), rad(-rz)));
        if (scale !== 1) m.scale(TMP_V.setScalar(scale));
        m.setPosition(-(x + off[0]), y + off[1], z + off[2]);
        base.seats.push({ matrix: m, pos: new THREE.Vector3(-x, y, z), area: ai, index });
      }
    }
    for (const [i, base] of this.bases.entries()) {
      const b = data.bases[i];
      const n = base.seats.length;
      if (!n || !base.root.parent) continue;
      if (base.skinned) {
        const src = base.skinned.geometry;
        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(src.attributes.position.count * 3), 3).setUsage(THREE.DynamicDrawUsage));
        if (src.attributes.uv) geo.setAttribute("uv", src.attributes.uv);
        if (src.index) geo.setIndex(src.index);
        base.bodyGeo = geo;
        base.body = this.instanced(geo, b.ownTexture ? this.ownMaterial(this.bodyMat, base.skinned) : this.bodyMat, n, `audience-body-${i}`);
      }
      const card = findNamed(base.root, b.lod1);
      if (card instanceof THREE.Mesh) base.card = this.instanced(card.geometry, b.ownTexture ? this.ownMaterial(this.cardMat, card) : this.cardMat, n, `audience-card-${i}`);
      for (const [side, name] of [["penlightL", b.handL], ["penlightR", b.handR]] as const) {
        const hand = findNamed(base.root, name);
        const src = penGeo[b[side] ?? -1];
        const m = data[side];
        if (!hand || !src || !m) continue;
        const mat = data.figures ? this.figurePenlightMaterial(m, data.penlightTexture ? tex(m, data.penlightTexture) : null) : this.penlightMaterial(m, tex(m, "_EmissionTexture"), side === "penlightR" ? 0x4d2 : 0xc8a);
        const geo = src.clone();
        geo.setAttribute("aSeat", new THREE.InstancedBufferAttribute(new Float32Array(base.seats.map((s) => s.index)), 1));
        geo.setAttribute("aArea", new THREE.InstancedBufferAttribute(new Float32Array(base.seats.map((s) => s.area)), 1));
        const mesh = this.instanced(geo, mat, n, `audience-penlight-${side}-${i}`);
        base.seats.forEach((s, k) => mesh.setMatrixAt(k, s.matrix));
        mesh.count = n;
        base.penlights.push({ mesh, hand, mat });
        if (data.figures) this.figurePenMats.push(mat);
        else this.penMats.push(mat);
      }
    }
    this.setPenlightColors(null, null);
  }

  private instanced(geo: THREE.BufferGeometry, mat: THREE.Material, n: number, name: string): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geo, mat, n);
    mesh.name = name;
    mesh.count = 0;
    mesh.frustumCulled = false; // culled per seat below
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(mesh);
    return mesh;
  }

  /** The body or card material on the atlas of the mesh's own GLB material (its map); the body colour stays one uniform. */
  private ownMaterial(mat: THREE.ShaderMaterial, mesh: THREE.Mesh): THREE.ShaderMaterial {
    const map = (mesh.material as THREE.MeshStandardMaterial).map;
    if (!map) return mat;
    const key = `${mat.name}:${map.uuid}`;
    let own = this.ownMats.get(key);
    if (!own) {
      map.colorSpace = THREE.NoColorSpace; // sampled as stored, like the PNGs (the rig is never drawn, so not uploaded yet)
      own = new THREE.ShaderMaterial({
        name: mat.name,
        vertexShader: mat.vertexShader,
        fragmentShader: mat.fragmentShader,
        uniforms: { _MainTex: { value: map }, _BaseColor: mat.uniforms._BaseColor, uCutoff: mat.uniforms.uCutoff },
      });
      this.ownMats.set(key, own);
    }
    return own;
  }

  /** salt: the hand's colour-pick salt (AudiencePenlightLeft 0xc8a, AudiencePenlightRight 0x4d2) */
  private penlightMaterial(m: AudienceMaterialJson, emission: THREE.Texture | null, salt: number): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      name: "audience-penlight",
      vertexShader: PENLIGHT_VERT,
      fragmentShader: PENLIGHT_FRAG,
      glslVersion: THREE.GLSL3,
      uniforms: {
        uRelative: { value: new THREE.Matrix4() },
        _EmissionTexture: { value: emission },
        _EmissionStrength: { value: m.floats._EmissionStrength ?? 1 },
        uSalt: { value: salt },
        uColors: { value: Array.from({ length: MAX_COLORS }, () => new THREE.Vector4()) },
        uOffset: { value: new Array(MAX_AREAS).fill(0) },
        uLength: { value: new Array(MAX_AREAS).fill(0) },
        uNextOffset: { value: new Array(MAX_AREAS).fill(0) },
        uNextLength: { value: new Array(MAX_AREAS).fill(0) },
        _TransitionRate: { value: 0 },
      },
    });
  }

  /** A figure's penlight (Effect/rs_penlight): _Color, its texture (null: the white the shader falls back to). */
  private figurePenlightMaterial(m: AudienceMaterialJson, map: THREE.Texture | null): THREE.ShaderMaterial {
    const [r, g, b] = m.colors._Color ?? [1, 1, 1];
    return new THREE.ShaderMaterial({
      name: "audience-figure-penlight",
      vertexShader: PENLIGHT_VERT,
      fragmentShader: FIGURE_PENLIGHT_FRAG,
      glslVersion: THREE.GLSL3,
      uniforms: {
        uRelative: { value: new THREE.Matrix4() },
        uTex: { value: map ?? WHITE },
        uColor: { value: new THREE.Vector3(toSrgb(r), toSrgb(g), toSrgb(b)) },
      },
    });
  }

  /** The areas' colour lists for a clip: one list, or one per area in area mode (the clip's own for areas it doesn't
   * name; SetDataToPenlightControllers), at most MAX_PENLIGHT_COLORS_LENGTH; null = the venue's defaults. */
  private areaLists(clip: PenlightClip | null): number[][][] {
    return this.data.areas.map((a, i) => {
      const l = !clip ? this.areaColors[i] : clip.areaMode ? (clip.areas.find((x) => x.area === a.area)?.colors ?? clip.colors) : clip.colors;
      return l.slice(0, 20).map((c) => c.slice(0, 4));
    });
  }

  /** Both lists of every area into the shaders' one colour array (identical lists shared). */
  private setPenlightColors(from: PenlightClip | null, to: PenlightClip | null) {
    const flat: number[][] = [];
    const shared = new Map<string, [number, number]>();
    const pack = (lists: number[][][]) => {
      const offset = new Array(MAX_AREAS).fill(0);
      const length = new Array(MAX_AREAS).fill(0);
      lists.slice(0, MAX_AREAS).forEach((l, i) => {
        const key = JSON.stringify(l);
        let at = shared.get(key);
        if (!at) {
          const take = l.slice(0, MAX_COLORS - flat.length);
          at = [flat.length, take.length];
          flat.push(...take);
          shared.set(key, at);
        }
        [offset[i], length[i]] = at;
      });
      return [offset, length];
    };
    const [offset, length] = pack(this.areaLists(from));
    const [nextOffset, nextLength] = pack(this.areaLists(to));
    for (const mat of this.penMats) {
      const u = mat.uniforms;
      (u.uColors.value as THREE.Vector4[]).forEach((v, k) => v.set(...((flat[k] ?? [0, 0, 0, 0]) as [number, number, number, number])));
      u.uOffset.value = offset;
      u.uLength.value = length;
      u.uNextOffset.value = nextOffset;
      u.uNextLength.value = nextLength;
    }
    this.colorsKey = [from, to];
  }

  private colorsKey: [PenlightClip | null, PenlightClip | null] | null = null;

  /**
   * One frame: the timeline's body colour and penlight colours (segment-local clips, or null), the bases'
   * animation, the bake, and the LOD / culling per seat for this camera.
   */
  update(t: number, camera: THREE.PerspectiveCamera, at: AudienceAt) {
    const bc = this.bodyMat.uniforms._BaseColor.value as THREE.Vector4;
    if (at.body) bc.set(at.body[0], at.body[1], at.body[2], at.body[3]);
    else bc.copy(this.defaultBody);
    const pen = at.penlight ?? { from: null, to: null, rate: 1 };
    if (!this.colorsKey || pen.from !== this.colorsKey[0] || pen.to !== this.colorsKey[1]) this.setPenlightColors(pen.from, pen.to);
    for (const mat of this.penMats) mat.uniforms._TransitionRate.value = pen.rate;
    // the LODs first: the bake below skips bases with no LOD0 seat this frame
    camera.updateMatrixWorld();
    if (this.dirtyLod || !camera.matrixWorld.equals(this.lastCamera) || !camera.projectionMatrix.equals(this.lastProjection)) {
      this.lastCamera.copy(camera.matrixWorld);
      this.lastProjection.copy(camera.projectionMatrix);
      this.dirtyLod = false;
      this.lod(camera);
    }
    for (const [bi, base] of this.bases.entries()) {
      if (!base.seats.length) continue;
      this.pose(base, bi, t, at.animation);
      base.root.updateMatrixWorld(true);
      // the bake: the skinned mesh's vertices in its own space (BakeMesh)
      if (base.skinned && base.bodyGeo && base.body?.count) {
        const pos = base.bodyGeo.attributes.position as THREE.BufferAttribute;
        for (let k = 0; k < pos.count; k++) {
          base.skinned.getVertexPosition(k, TMP_V);
          pos.setXYZ(k, TMP_V.x, TMP_V.y, TMP_V.z);
        }
        pos.needsUpdate = true;
      }
      for (const p of base.penlights) relativeMatrix(base.root, p.hand, p.mat.uniforms.uRelative.value as THREE.Matrix4);
    }
  }

  /** A clip's action; slot 1 is a second one for a state crossfading into itself. */
  private action(base: Base, clip: string, slot: number): THREE.AnimationAction | null {
    const key = `${clip}#${slot}`;
    let a = base.actions.get(key);
    if (!a) {
      const c = this.data.clips[clip];
      if (!c) return null;
      a = base.mixer.clipAction(buildClip(clip, c, base.root));
      a.play();
      a.setEffectiveWeight(0);
      base.actions.set(key, a);
    }
    return a;
  }

  /**
   * The state a base is in at segment time `local`, as AudienceAnimationMixerBehaviour.ProcessFrame sets it: each new
   * clip shuffles the animators and the lottery values 0..n-1 (PrepareNewClipTransition), and the animator in slot i
   * fires once (i + 1) / n of transitionFrameNoiseScale frames have passed (all at once for 0), its trigger drawn
   * with probability lottery[i] / n against the cumulative weights (GetTriggerNameAndSpeed, WeightedLottery.DrawLots).
   * Animators still waiting when the next clip comes never fire. -> the state, the time it was entered, its speed
   * and the transition into it; null = the default state (no clip has fired yet in this segment: when a segment's
   * timeline stops, the mixer disables and re-enables the animators (OnBehaviourPause 0x4FE3ECC, OnPlayableDestroy
   * 0x4FE40C4) and their m_KeepAnimatorStateOnDisable is off, so each segment starts from the default state).
   */
  private stateAt(bi: number, transitions: Transition[], local: number) {
    const n = this.bases.length;
    for (let k = transitions.length - 1; k >= 0; k--) {
      const tr = transitions[k];
      if (tr.start > local || !tr.triggers.length) continue;
      tr.order ??= shuffled(n, tr.seed, 1);
      tr.lottery ??= shuffled(n, tr.seed, 2);
      const slot = tr.order.indexOf(bi);
      const enter = tr.start + (tr.noise > 0 ? ((slot + 1) / n) * (tr.noise / FRAME_RATE) : 0);
      if (enter > local || enter >= tr.end) continue;
      const p = tr.lottery[slot] / n;
      const total = tr.triggers.reduce((sum, x) => sum + x[2], 0);
      let cum = 0;
      const pick = tr.triggers.find((x) => (cum += x[2]) / total >= p) ?? tr.triggers[tr.triggers.length - 1];
      const trigger = this.data.controller.triggers[pick[0]];
      if (!trigger) continue;
      return { state: trigger.state, enter, speed: pick[1], duration: trigger.duration, offset: trigger.offset };
    }
    return null;
  }

  /** A base's pose: its state's loop (the controller's states all loop), crossfaded from the previous state. */
  private pose(base: Base, bi: number, t: number, anim: AudienceAt["animation"]) {
    const ctrl = this.data.controller;
    const cur = anim ? this.stateAt(bi, anim.transitions, anim.local) : null;
    const prev = anim && cur ? this.stateAt(bi, anim.transitions, cur.enter - 1e-6) : null;
    const local = anim ? anim.local : t;
    const set = (state: string | undefined, enter: number, speed: number, offset: number, weight: number, slot = 0) => {
      const st = state ? ctrl.states[state] : undefined;
      const a = st?.clip ? this.action(base, st.clip, slot) : null;
      if (!a) return null;
      const len = a.getClip().duration || 1;
      const x = offset * len + (local - enter) * speed * st!.speed;
      a.time = ((x % len) + len) % len;
      a.setEffectiveWeight(weight);
      return a;
    };
    const used = new Set<THREE.AnimationAction>();
    if (!cur) {
      const a = set(ctrl.default, 0, 1, 0, 1);
      if (a) used.add(a);
    } else {
      const w = cur.duration > 0 ? Math.min(Math.max((local - cur.enter) / cur.duration, 0), 1) : 1;
      const from = prev ? prev.state : ctrl.default;
      const p = prev ? set(prev.state, prev.enter, prev.speed, prev.offset, 1 - w) : set(ctrl.default, 0, 1, 0, 1 - w);
      if (p) used.add(p);
      // the same clip on both sides (every AnyState transition has canTransitionToSelf): the old playthrough fades
      // out while the new one starts over, on a second action
      const same = ctrl.states[from]?.clip === ctrl.states[cur.state]?.clip;
      const c = set(cur.state, cur.enter, cur.speed, cur.offset, p === null ? 1 : w, same ? 1 : 0);
      if (c) used.add(c);
    }
    for (const a of base.actions.values()) if (!used.has(a)) a.setEffectiveWeight(0);
    base.mixer.update(0);
  }

  /** AudienceCullingAndLODComputeShader on the CPU: the box test, then LOD0 / LOD1 / penlights only. */
  private lod(camera: THREE.PerspectiveCamera) {
    FRUSTUM.setFromProjectionMatrix(TMP_M.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const fovScale = Math.tan(THREE.MathUtils.degToRad(camera.fov) * 0.5);
    const cam = camera.getWorldPosition(new THREE.Vector3());
    const [lod0, lod1] = this.data.lod;
    for (const base of this.bases) {
      let n0 = 0, n1 = 0, np = 0;
      for (const s of base.seats) {
        TMP_BOX.min.copy(s.pos).sub(BOX);
        TMP_BOX.max.copy(s.pos).add(BOX);
        if (!FRUSTUM.intersectsBox(TMP_BOX)) continue;
        for (const p of base.penlights) p.mesh.setMatrixAt(np, s.matrix);
        // the penlights' seat attributes follow the instance order
        for (const p of base.penlights) {
          (p.mesh.geometry.attributes.aSeat as THREE.InstancedBufferAttribute).setX(np, s.index);
          (p.mesh.geometry.attributes.aArea as THREE.InstancedBufferAttribute).setX(np, s.area);
        }
        np++;
        const size = 1.6 / (2 * fovScale * Math.max(Math.sqrt(s.pos.distanceToSquared(cam)), 0.01));
        if (size >= lod0 && base.body) base.body.setMatrixAt(n0++, s.matrix);
        else if (size >= lod1 && base.card) base.card.setMatrixAt(n1++, s.matrix);
      }
      if (base.body) {
        base.body.count = n0;
        base.body.instanceMatrix.needsUpdate = true;
      }
      if (base.card) {
        base.card.count = n1;
        base.card.instanceMatrix.needsUpdate = true;
      }
      for (const p of base.penlights) {
        p.mesh.count = np;
        p.mesh.instanceMatrix.needsUpdate = true;
        p.mesh.geometry.attributes.aSeat.needsUpdate = true;
        p.mesh.geometry.attributes.aArea.needsUpdate = true;
      }
    }
  }

  dispose() {
    for (const m of [this.bodyMat, this.cardMat, ...this.ownMats.values(), ...this.penMats, ...this.figurePenMats]) m.dispose();
    for (const base of this.bases) {
      base.bodyGeo?.dispose();
      for (const p of base.penlights) p.mesh.geometry.dispose();
    }
  }
}

const TMP_PARENT = new THREE.Matrix4();
const TMP_A = new THREE.Vector3();
const TMP_B = new THREE.Vector3();
const TMP_QP = new THREE.Quaternion();
const TMP_QC = new THREE.Quaternion();
const TMP_QH = new THREE.Quaternion();
const TMP_Q = new THREE.Quaternion();
const ONE = new THREE.Vector3(1, 1, 1);

/**
 * AudienceRenderer.CalculateRelativeMatrix (0x501D34C), with P the character's parent, C the character, H the hand
 * bone: TRS(P⁻¹·H.position − P⁻¹·C.position, (P⁻¹·H.rotation)·(P⁻¹·C.rotation)⁻¹, 1). The mirror into glTF space
 * conjugates every term alike, so the formula carries over.
 */
function relativeMatrix(chara: THREE.Object3D, hand: THREE.Object3D, out: THREE.Matrix4) {
  const parent = chara.parent;
  if (parent) {
    TMP_PARENT.copy(parent.matrixWorld).invert();
    parent.getWorldQuaternion(TMP_QP).invert();
  } else {
    TMP_PARENT.identity();
    TMP_QP.identity();
  }
  hand.getWorldPosition(TMP_A).applyMatrix4(TMP_PARENT);
  chara.getWorldPosition(TMP_B).applyMatrix4(TMP_PARENT);
  TMP_QH.multiplyQuaternions(TMP_QP, hand.getWorldQuaternion(TMP_Q));
  TMP_QC.multiplyQuaternions(TMP_QP, chara.getWorldQuaternion(TMP_Q)).invert();
  out.compose(TMP_A.sub(TMP_B), TMP_QH.multiply(TMP_QC), ONE);
}

/** The penlight mesh (Unity space in the JSON) in glTF space: x mirrored, the winding reversed, v flipped. */
function penlightGeometry(m: PenlightMeshJson): THREE.BufferGeometry {
  const pos = new Float32Array(m.position.length);
  for (let i = 0; i < pos.length; i += 3) {
    pos[i] = -m.position[i];
    pos[i + 1] = m.position[i + 1];
    pos[i + 2] = m.position[i + 2];
  }
  const uv = new Float32Array(m.uv.length);
  for (let i = 0; i < uv.length; i += 2) {
    uv[i] = m.uv[i];
    uv[i + 1] = 1 - m.uv[i + 1];
  }
  const idx: number[] = [];
  for (let i = 0; i < m.index.length; i += 3) idx.push(m.index[i], m.index[i + 2], m.index[i + 1]);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** The audience tracks at a video time: the live's segments (index.json timelines) and audience.json's files. */
export class AudienceTimeline {
  private files = new Map<string, AudienceTimelineJson | null | "loading">();
  private transitionCache = new Map<number, Transition[]>();
  private standIns = new Map<number, AudienceTimelineJson | null>();

  constructor(
    private readonly data: AudienceJson,
    private readonly segments: { start: number; timeline: string }[],
    private readonly base: string,
    private readonly onLoad: () => void,
    /** index.json audienceReactions: [[t, pattern]] on the timelines' clock */
    private readonly reactions: [number, number][] = [],
    /** Whether a segment the bundles lack plays the stand-in clip over its reactions (standIn). */
    private readonly standInClips = true,
  ) {}

  /** A segment whose timeline isn't in the bundles: STAND_IN_CLIP throughout if a reaction falls in it, else null. */
  private standIn(k: number): AudienceTimelineJson | null {
    if (!this.standInClips) return null;
    let tl = this.standIns.get(k);
    if (tl === undefined) {
      const seg = this.segments[k];
      const end = (this.segments[k + 1]?.start ?? seg.start + 1e6) - seg.start;
      const any = this.reactions.some(([t]) => t >= seg.start && t < seg.start + end);
      tl = any ? { body: [], penlight: [], animation: [[0, end, STAND_IN_CLIP]] } : null;
      this.standIns.set(k, tl);
    }
    return tl;
  }

  /**
   * A segment's new clips: each animation clip's start, and around every operator reaction during one the
   * interrupt (REACTION_SECONDS) and the clip starting over after it. A clip starting during an interrupt is
   * skipped (GetAnimationData returns the interrupt's data); where no clip plays, the mixer doesn't run.
   */
  private transitions(k: number, tl: AudienceTimelineJson): Transition[] {
    const cached = this.transitionCache.get(k);
    if (cached) return cached;
    const seg = this.segments[k];
    const segEnd = (this.segments[k + 1]?.start ?? Infinity) - seg.start;
    const clips = tl.animation;
    const clipAt = (l: number) => clips.find(([s0, s1]) => s0 <= l && l < s1);
    const windows: [number, number, AnimationData][] = [];
    for (const [t, pattern] of this.reactions) {
      const l = t - seg.start;
      const data = REACTION_PATTERNS[pattern];
      if (!data || l < 0 || l >= segEnd || !clipAt(l)) continue;
      if (windows.length && l < windows[windows.length - 1][1]) continue; // still interrupted: dropped
      windows.push([l, l + REACTION_SECONDS, data]);
    }
    const inWindow = (l: number) => windows.some(([a, b]) => a <= l && l < b);
    const out: Omit<Transition, "seed">[] = [];
    for (const [s0, s1, d] of clips) if (!inWindow(s0)) out.push({ start: s0, end: s1, ...d });
    for (const [a, b, d] of windows) {
      out.push({ start: a, end: b, ...d });
      const back = clipAt(b);
      if (back) out.push({ start: b, end: back[1], ...back[2] });
    }
    out.sort((x, y) => x.start - y.start);
    const seedBase = Math.round(seg.start * 1000);
    const list = out.map((tr, i) => ({ ...tr, end: Math.min(tr.end, out[i + 1]?.start ?? Infinity), seed: seedBase + i }));
    this.transitionCache.set(k, list);
    return list;
  }

  private timeline(name: string): AudienceTimelineJson | null {
    const f = this.files.get(name);
    if (f === "loading") return null;
    if (f !== undefined) return f;
    const path = this.data.timelines[name];
    if (!path) {
      this.files.set(name, null);
      return null;
    }
    this.files.set(name, "loading");
    fetch(`${this.base}/${path}`)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
      .then((j: AudienceTimelineJson | null) => {
        this.files.set(name, j);
        this.onLoad();
      });
    return null;
  }

  /** -> the body colour, penlight clip and animation clips at video time t (null where the segment has none). */
  at(t: number): AudienceAt {
    let k = -1;
    this.segments.forEach((s, i) => {
      if (s.start <= t) k = i;
    });
    const seg = this.segments[k];
    const tl = !seg ? null : seg.timeline in this.data.timelines ? this.timeline(seg.timeline) : this.standIn(k);
    const penlight = k >= 0 ? this.penlightAt(k, t) : null;
    if (!seg || !tl) return { body: null, penlight, animation: null };
    const local = t - seg.start;
    if (tl.window && (local < tl.window[0] || (tl.window[1] !== null && local >= tl.window[1]))) return { body: null, penlight, animation: null };
    const body = tl.body.find(([s0, s1]) => s0 <= local && local < s1)?.[2] ?? null;
    return { body, penlight, animation: tl.animation.length ? { transitions: this.transitions(k, tl), local } : null };
  }

  /**
   * The penlights' colour change at t. The area managers live as long as the venue, so their state carries across
   * segments: AudiencePenlightMixerBehaviour.ProcessFrame (0x4FE5348) hands the current clip's colours and
   * transitionRate = clamp01(clip time / (transitionFrameNoiseScale / 60)) to UpdatePenlightColorWithTransition
   * (0x501EAB4), which on a new list makes the list it was heading for the one being left
   * (SetNextPenlightColorIfNeeded, 0x501F6BC) and sets the shader's _TransitionRate to rate³. Where no clip plays the
   * last values stay. -> null while an earlier segment's file is still loading (the defaults show meanwhile).
   */
  private penlightAt(k: number, t: number): PenlightState | null {
    const found: { start: number; end: number; clip: PenlightClip }[] = [];
    for (let j = k; j >= 0 && found.length < 2; j--) {
      const seg = this.segments[j];
      const tl = this.timeline(seg.timeline);
      if (this.files.get(seg.timeline) === "loading") return null;
      // the timeline's own clips, else the exporter's derived one where the dump lacks the timeline
      const clips = tl?.penlight.length ? tl.penlight : (this.data.derivedPenlight?.[seg.timeline] ?? []);
      const segEnd = this.segments[j + 1]?.start ?? Infinity;
      for (let i = clips.length - 1; i >= 0 && found.length < 2; i--) {
        const [s0, s1, clip] = clips[i];
        const start = seg.start + s0;
        if (start > t || start >= segEnd) continue;
        found.push({ start, end: Math.min(seg.start + s1, segEnd), clip });
      }
    }
    const [cur, prev] = found;
    if (!cur) return { from: null, to: null, rate: 1 };
    const span = cur.clip.noise / FRAME_RATE;
    const rate = span > 0 ? Math.min(Math.max((Math.min(t, cur.end) - cur.start) / span, 0), 1) : 1;
    return { from: prev?.clip ?? null, to: cur.clip, rate: rate ** 3 };
  }
}
