/**
 * The Project Sekai MV player's scene (docs/pjsk-mv.md, phase 3): Hasu members dancing an MV's positions on a plain
 * floor, under the MV camera or a free one, clocked by the page's audio element (update(t) each frame).
 *
 * Each position plays its Character<n> track's dance, baked by Unity into humanoid muscles (MvBake.cs), through the
 * member's own Avatar (HumanoidSolver, as the live viewer poses the stream), so nothing here retargets by hand. Her
 * place on stage is the formation (`Position` / `PositionOffset`) in metres as the clip has it, not scaled by her
 * height: against the official ROKI video (2026-12-18, docs/pjsk-mv.md) the height-scaled formation put the outer
 * dancers out of frame and the close-ups off their faces; unscaled, both match.
 *
 * The MV's stage (stage/MvEnvironment.ts, pjsk-hasu's, on our export: scripts/export_pjsk_mv_stage.py) loads beside
 * the dancers; without one (not exported yet, or it failed) the plain floor stays. After pjsk-hasu's MvStage.ts; its
 * effects, post effects and props are still to come (phase 4).
 */
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { useLiveLighting } from "../live/memberToon";
import { toonGlobals } from "../engine/gameToonMaterial";
import { HumanoidSolver, qmul, qrot, toGltfQ, toGltfT, type AvatarJson, type Quat, type Vec3 } from "../live/humanoid";
import { applyHumanoidPose, type PosedRig } from "../live/humanoidPose";
import { borrowCanvas, type PreviewSource } from "../live/costumePreview";
import type { PreviewModel } from "../live/LiveStage";
import { outfitOf } from "../live/wardrobe";
import { clonePerformer, loadHasuPerformer, type HasuPerformer, performerPreviewModel } from "./hasuPerformer";
import { FaceDriver } from "./faceTransfer";
import { applyMvCamera, CameraAdjustment } from "./mvCamera";
import { loadMvEnvironment, setToonLightDirection, stageLight, type MvEnvironment } from "./stage/MvEnvironment";
import { DISTORTION_LAYER, distortionUniforms, loadMvEffects, type MvEffects, type PastBindings } from "./stage/MvEffects";
import { loadMvPost, type MvPost } from "./stage/MvPost";
import { loadPenlights, type Penlights } from "./stage/penlights";
import { MvItems, type BonePair, type Contact, type ItemInfo } from "./stage/MusicItems";
import type { CasterSet } from "./stage/planarReflection";
import type { ExternalCapsuleCollider } from "../engine/cloth";
import { assetUrl } from "../remoteAssets";
import { loadPjskCatalog } from "../castSwapStore";
import { materialTextures, objectMaterials, texturesBytes } from "../engine/perfInfo";
import { activeClip, clipTimeOf, sampleSpan, trackFor } from "./schedule";
import { MvBindings, trackKey, type ModelState, type TrackKey } from "./bindings";
import type { CameraClip, FaceClip, MotionClip, MvCutIn, MvJson, MvTrack } from "./format";
import { MvSource } from "./source";

/**
 * The game's MV camera rigs (prefabs MainCamera_MV and SubCamera in the APK's own data, docs/pjsk-mv.md, "The game's
 * camera rigs"): the main camera's near and far, and the sub camera's
 */
const MV_NEAR = 0.1, MV_FAR = 500;
/** The shared toon light a stage sets (the live viewer's LIGHT_GLOBALS), saved round a cut-in's frame */
const LIGHT_GLOBALS = ["_MainLightPosition", "_MainLightColor", "unity_SHAr", "unity_SHAg", "unity_SHAb"] as const;
/** A cut-in's scene loads this long before its window (seconds of song), and is let go this long after it */
const CUTIN_AHEAD = 12, CUTIN_AFTER = 3;
/** CutInClip.OFF_SCREEN_SIMULATE_DURATION (7.2.0): the cut-in is simulated this long before it shows, the MV before it comes back */
const OFF_SCREEN_SIMULATE = 2;

/** A cut-in's scene: a second MvStage on the cut-in's own MV, drawing with the host's renderer. */
interface CutInScene {
  info: MvCutIn;
  stage: MvStage;
  /** its one position loaded (load() done) */
  ready: boolean;
  /** the cut-in dancer's gameCharacterUnits id (its mv.json position), to find who stands in for her */
  unit: number | null;
  /** the costume last asked of it (setCostume once per change) */
  costume: string | null;
  /**
   * with the free camera: the MV stage's world into the cut-in's, taken once as the cut-in starts (so the view doesn't
   * sway with the dance): her stand-in's place and facing on the MV's stage onto the cut-in dancer's
   */
  freeMap: THREE.Matrix4 | null;
}
const SUB_NEAR = 0.01, SUB_FAR = 1000;

/**
 * The sub camera's clear colour, where it films nothing: the SubCamera rig prefab's Camera background (clear flags 3,
 * solid colour), which SubCamera.Setup keeps as defaultBackgroundColor; the same as pjsk-hasu had.
 */
/** the SubCamera rig at its prefab pose (identity, Unity's +z ahead: three's camera turned about y) and its Camera's FOV */
const SUB_REST = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
const SUB_REST_FOV = 30;
const SUB_BACKGROUND = new THREE.Color().setRGB(0.729411780834198, 0.8666666746139526, 1, THREE.LinearSRGBColorSpace);

export type CameraMode = "mv" | "free";

interface Slot {
  /** the MusicVideoData character entry: a main position, or an insert copy (bindings.ts) */
  position: number;
  /** an insert copy of this main position's character: she wears its costume, cloned (bindings.ts copyOf) */
  copyOf: number | null;
  costume: string | null;
  /** a costume cast but not loaded yet: it loads shortly before she's first on screen (ensure) */
  pending: string | null;
  /** her costume's load, while it runs */
  loading: Promise<void> | null;
  /** her costume didn't load: nothing to wait for */
  failed?: boolean;
  /** bumped by every dress(): a load that finishes after a newer one started is dropped */
  token: number;
  performer: HasuPerformer | null;
  rig: PosedRig | null;
  face: FaceDriver | null;
  /** the formation's Position and PositionOffset this frame (glTF axes), for effects bound to them */
  frames?: { position: THREE.Object3D; offset: THREE.Object3D };
  /** her humanoid bones' rest rotations in her model, for effects bound to a bone */
  restQ?: Map<string, THREE.Quaternion>;
  /**
   * the scale of an effect on her bones: PJSK's CharacterModel.Setup scales the one-unit body (hips at 0.592) by the
   * dancer's height below PositionOffset, so a bone's effects grow with her; ours, her rest hip height / 0.592
   */
  effectScale?: number;
  /**
   * her height for the camera rig's CameraAdjustment, as a PJSK dancer's: her rest head height / .833 (every PJSK
   * Avatar's head bone at one-unit height), so a shot framed for a PJSK face keeps hers in frame
   */
  heightM?: number;
  /**
   * the original PJSK dancer as an invisible skeleton (her character's Avatar at her height, the MV's muscles solved
   * on it), for the props' contact: where her hands were when the clip put the prop there (MusicItems.ts)
   */
  reference?: { rig: PosedRig; root: THREE.Group; restQ: Map<string, THREE.Quaternion> };
  /** the props' contact for her this frame (her and the reference's hands, head and torso), built once */
  contact?: Contact | null;
}

const _m = new Float32Array(95);

/** A costume not needed yet loads this long before she's first on screen (0585's twenty extra dancers, 0681's copies). */
const LOOKAHEAD = 20;

/**
 * An effect's PJSK body node (LiveEffectClip.parentNodeName on a Character<n> track) -> the Hasu member's humanoid bone
 * (RetargetBake.cs's table: Waist is the Spine, Spine the Chest, Chest the UpperChest; fingers and attach points go to
 * the hand, the toe's CharacterCrossShadow to the toe), and the PJSK node's rest rotation in its model (glTF axes; the
 * ladies_m body, Unity (x, y, z, w) -> (x, −y, −z, w)): the effect turns with the member's bone from her rest pose on
 * top of the PJSK rest, as if the bone were the PJSK one.
 */
const PJSK_NODE: Record<string, [string, [number, number, number, number]]> = (() => {
  const q90z: [number, number, number, number] = [0, 0, Math.SQRT1_2, Math.SQRT1_2];
  const out: Record<string, [string, [number, number, number, number]]> = {
    Hip: ["Hips", q90z], Waist: ["Spine", q90z], Spine: ["Chest", [-0.07, 0.07, 0.704, 0.704]],
    Chest: ["UpperChest", [-0.021, 0.021, 0.707, 0.707]], Chest_const: ["UpperChest", [0, 0, -Math.SQRT1_2, Math.SQRT1_2]],
    Neck: ["Neck", q90z], Head: ["Head", q90z],
  };
  for (const [side, sign] of [["Left", -1], ["Right", 1]] as const) {
    out[`${side}_Toe`] = [`${side}Toes`, [0.5 * sign, 0.5 * sign, -0.5, 0.5]];
    out[`${side}_Ankle`] = [`${side}Foot`, [0, 0, 0, 1]];
    out[`${side}_Wrist`] = [`${side}Hand`, [0, 0, 0, 1]];
    out[`${side}_Hand_Attach`] = [`${side}Hand`, [0, 0, 0, 1]];
    out[`${side}_Elbow`] = [`${side}LowerArm`, [0, 0, 0, 1]];
    out[`CL_${side}_ElbowCapsuleCollider`] = [`${side}LowerArm`, [0, 0, 0, 1]];
    for (const f of ["Thumb", "Index", "Middle", "Ring", "Pinky"])
      for (const k of ["01", "02", "03"]) out[`${side}_${f}_${k}`] = [`${side}Hand`, [0.998, 0.028 * sign, -0.051 * sign, -0.001]];
  }
  return out;
})();
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _v = new THREE.Vector3();
/** the dancer anchors' past poses (anchorAt): her body sampled this often a second, interpolated between */
const ANCHOR_HZ = 30;
const _pa = new THREE.Vector3(), _pb = new THREE.Vector3(), _sa = new THREE.Vector3(), _sb = new THREE.Vector3();
const _qa = new THREE.Quaternion(), _qb = new THREE.Quaternion();
const _anchor = new THREE.Object3D();
const _size2 = new THREE.Vector2();
const _m4 = new THREE.Matrix4(), _scale = new THREE.Vector3();

export class MvStage implements PreviewSource {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(30, 1, MV_NEAR, MV_FAR);
  readonly controls: OrbitControls;
  private resizeObserver: ResizeObserver | null;
  private meta: MvJson | null = null;
  private slots: Slot[] = [];
  /** who plays which track where (the insert copies and CharacterOverrideTracks), and their state this frame */
  private bindings: MvBindings | null = null;
  private states: ModelState[] = [];
  /** each Character track key's dance and face tracks (the female variant), the layers left out */
  private keyTracks = new Map<TrackKey, { motion: MvTrack | null; face: MvTrack | null }>();
  /** the insert copies' clips, loaded after the first load's gate, and any that didn't load (nothing to wait for) */
  private insertClips: Promise<unknown> = Promise.resolve();
  private badClips = new Set<string>();
  private motions = new Map<string, MotionClip>();
  private faces = new Map<string, FaceClip>();
  private cameras = new Map<string, CameraClip>();
  private time = 0;
  private disposed = false;
  /** the MV's stage, when it has one exported */
  private env: MvEnvironment | null = null;
  /** the MV's post effects (stage/post.json), drawn while the stage shows */
  private post: MvPost | null = null;
  /** the MV's effects (effects/), when exported */
  private effects: MvEffects | null = null;
  /** the MV's props (items/, export_pjsk_mv_items.py), when it has any */
  private items: MvItems | null = null;
  /** the crowd's penlights (penlight/, export_pjsk_mv_penlight.py), when the MV has them: under the stage's root */
  private penlights: Penlights | null = null;
  /** an effect binding's stage node, looked up once */
  private effectParents = new Map<string, THREE.Object3D | null>();
  /** the sub camera and its target, when a monitor shows it (LiveMonitor imageType 1) */
  private sub: { camera: THREE.PerspectiveCamera; target: THREE.WebGLRenderTarget } | null = null;
  /** the sub camera was posed for this frame (poseSubCamera) */
  private subPosed = false;
  /** the effect prefabs' monitors were handed to the stage (adoptEffectMonitors) */
  private monitorsAdopted = false;
  /** the camera rigs' height adjustment for the framed dancers (from the stage export) */
  private adjust: { main: CameraAdjustment; sub: CameraAdjustment } | null = null;
  /** the last finished frame, for the monitors showing the main camera (imageType 0) */
  private mainFeed: THREE.FramebufferTexture | null = null;
  /** the plain floor and grid, hidden while the MV's stage shows */
  private plainFloor: THREE.Object3D[] = [];
  /** show the MV's stage (and its character light on the dancers) when it has one */
  showStage = true;
  /** The costume picker's preview has the renderer (lendRenderer): the stage doesn't draw. */
  private lent = false;
  readonly lowMemory = typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches;
  cameraMode: CameraMode = "mv";
  /** a cut-in scene drawn through its host's free camera (followHost poses this camera) */
  private externalCamera = false;
  /** secondary hair, ribbon and skirt physics (engine/cloth.ts) */
  cloth = true;
  /** the MV's effects (particles, meshes) and post effects (bloom, colour grading, depth of field), with the stage */
  showEffects = true;
  showPost = true;
  /** Screenshot tiles: the bloom would blur each tile's edges on its own (renderOnce) */
  private suppressBloom = false;
  /** positions not drawn (the side panel's eye and solo) */
  private hidden = new Set<number>();
  /** the position the free camera follows (its target on her hips), or null */
  private follow: number | null = null;
  private followAt = new THREE.Vector3();
  /** the render resolution as a fraction of the screen's (capped at 2 device pixels per CSS pixel) */
  private resolution = 1;
  /**
   * The MV's cut-ins (mv.json `cutins`): played in their windows with the MV camera, as the game plays a cut-in its player
   * has unlocked (all of them here, the user's call, 2026-12-21; the settings' Cut-ins switch turns them off)
   */
  cutIns = true;
  private cutInScenes = new Map<number, CutInScene>();
  /** the colour over the picture in a cut-in's entry or exit (its fade), drawn last */
  private overlay: { scene: THREE.Scene; camera: THREE.OrthographicCamera; material: THREE.MeshBasicMaterial; geometry: THREE.PlaneGeometry } | null = null;
  /** a cut-in's scene, drawing through its host's renderer (no canvas, size or controls of its own to keep) */
  private readonly host: MvStage | null;
  onSlotChange: (position: number, state: "loading" | "ready" | "error" | "empty", message?: string) => void = () => {};
  /** the first load's progress: parts done of total, and what it's still waiting for */
  onProgress: (done: number, total: number, waiting: string) => void = () => {};

  constructor(private container: HTMLElement, private source: MvSource, host?: MvStage) {
    this.host = host ?? null;
    if (host) this.renderer = host.renderer;
    else {
      this.renderer = new THREE.WebGLRenderer({ antialias: true, stencil: true });
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
      // draws and triangles per frame, for the diagnostics, not per render call (the post pass ends on one quad)
      this.renderer.info.autoReset = false;
      useLiveLighting();
      container.appendChild(this.renderer.domElement);
      this.renderer.domElement.style.display = "block";
    }
    this.scene.background = new THREE.Color("#0d0f17");
    this.scene.add(new THREE.HemisphereLight("#ffffff", "#2a2f3d", 1.4));
    const floor = new THREE.Mesh(new THREE.CircleGeometry(12, 64), new THREE.MeshBasicMaterial({ color: "#1b2030" }));
    floor.rotation.x = -Math.PI / 2;
    this.scene.add(floor);
    this.plainFloor.push(floor);
    const grid = new THREE.GridHelper(24, 24, "#3a4258", "#262c3c");
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.5;
    this.scene.add(grid);
    this.plainFloor.push(grid);
    this.camera.position.set(0, 1.4, 7);
    // (a cut-in's scene: controls on no element, so freeing them doesn't touch the host canvas's touch-action)
    this.controls = new OrbitControls(this.camera, host ? document.createElement("div") : this.renderer.domElement);
    this.controls.target.set(0, 1.0, 0);
    this.controls.enableDamping = true;
    this.controls.enabled = false;
    this.resizeObserver = host ? null : new ResizeObserver(() => this.resize());
    if (this.resizeObserver) {
      this.resizeObserver.observe(container);
      this.resize();
    }
    if (import.meta.env.DEV && !host) (window as unknown as { __mvStage?: MvStage }).__mvStage = this;
  }

  resize() {
    if (this.lent || this.host) return;
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = "100%";
    this.renderer.domElement.style.height = "100%";
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  setCameraMode(mode: CameraMode) {
    this.cameraMode = mode;
    this.controls.enabled = mode === "free";
  }

  /**
   * The free camera's presets, as the live viewer's (LiveStage.setCamera): in front, behind, either side or above the
   * stage's middle, the MV's audience side being +z (glTF); around the followed dancer, closer, when there is one.
   */
  setPreset(preset: "front" | "back" | "left" | "right" | "top") {
    this.setCameraMode("free");
    const target = new THREE.Vector3(0, 1.0, 0);
    const pos = {
      front: new THREE.Vector3(0, 1.4, 8),
      back: new THREE.Vector3(0, 1.8, -8),
      left: new THREE.Vector3(-7.5, 1.4, 0),
      right: new THREE.Vector3(7.5, 1.4, 0),
      top: new THREE.Vector3(0, 11, 0.01),
    }[preset];
    const hips = this.follow !== null ? this.hipsOf(this.follow) : null;
    if (hips) {
      target.set(hips.x, 1.0, hips.z);
      pos.multiplyScalar(0.45).add(new THREE.Vector3(hips.x, 0.3, hips.z));
      this.followAt.copy(target);
    }
    this.camera.position.copy(pos);
    this.controls.target.copy(target);
    this.camera.up.set(0, 1, 0);
    this.camera.fov = 30;
    this.camera.updateProjectionMatrix();
    this.controls.update();
  }

  /** Follow position n with the free camera (its target keeps to her hips), or nobody. */
  setFollow(position: number | null) {
    this.follow = position;
    const hips = position !== null ? this.hipsOf(position) : null;
    if (hips) this.followAt.set(hips.x, 1.0, hips.z);
  }

  /** Her hips: position n's model, or where it isn't drawn now, one of her insert copies that is. */
  private hipsOf(position: number): THREE.Vector3 | null {
    const own = this.slots.filter((s) => s.position === position || s.copyOf === position);
    const s = own.find((x) => this.drawn(x, this.time)) ?? this.slots[position];
    const hips = s?.rig ? s.rig.nodes[s.rig.solver.av.hips] : null;
    return hips ? hips.getWorldPosition(new THREE.Vector3()) : null;
  }

  /** Hide the positions in `hidden` (and their insert copies), show the rest. */
  setHidden(hidden: Iterable<number>) {
    this.hidden = new Set(hidden);
    for (const s of this.slots) if (s.performer) s.performer.model.visible = this.drawn(s, this.time);
  }

  /** Hidden in the viewer (the side panel's eye and solo): her own position's, or her main position's for a copy. */
  private viewerHidden(s: Slot): boolean {
    return this.hidden.has(s.position) || (s.copyOf !== null && this.hidden.has(s.copyOf));
  }

  /** Whether the dancer playing track `key` is hidden at t by its CharacterMeshOffTrack. */
  private meshOff(key: TrackKey | null, t: number): boolean {
    const off = key !== null ? this.meta?.meshOff?.[key] : undefined;
    return !!off?.some(([a, b]) => t >= a && t < b);
  }

  /** whether the dancer that track key drives has her floor reflection off at t (or every reflection is) */
  private reflectionOff(key: TrackKey | null, t: number): boolean {
    const r = this.meta?.reflectionOff;
    const within = (spans?: [number, number][]) => !!spans?.some(([a, b]) => t >= a && t < b);
    return within(r?.all) || (key !== null && within(r?.[key]));
  }

  /** Model s's state at t (every model's worked out once per time). */
  private stateOf(s: Slot, t: number): ModelState {
    if (this.bindings && t !== this.statesAt) {
      this.states = this.bindings.at(t);
      this.statesAt = t;
    }
    return this.states[s.position] ?? { key: trackKey(s.position, false), offset: null, visible: true, controlled: false };
  }

  private statesAt = NaN;

  /**
   * Whether model s is drawn at t: the MV draws it (bindings.ts: its insert copies and CharacterOverrideTracks), it
   * plays a track, and neither the viewer nor the MV's CharacterMeshOffTrack hides it (which the overrides outdo).
   */
  private drawn(s: Slot, t: number): boolean {
    if (!s.performer || this.viewerHidden(s)) return false;
    const st = this.stateOf(s, t);
    return st.visible && st.key !== null && (st.controlled || !this.meshOff(st.key, t));
  }

  /** Render at `scale` of the screen's resolution (1, 0.75, 0.5). */
  setResolution(scale: number) {
    this.resolution = scale;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2) * scale);
    this.resize();
  }

  getCameraSnapshot(): { position: [number, number, number]; target: [number, number, number]; fov: number } {
    return {
      position: this.camera.position.toArray() as [number, number, number],
      target: this.controls.target.toArray() as [number, number, number],
      fov: this.camera.fov,
    };
  }

  /** Draw one frame now (screenshots): `suppressBloom` leaves the post pass out (a tiled shot's tiles would differ). */
  renderOnce(opts?: { suppressBloom?: boolean }) {
    const prev = this.suppressBloom;
    if (opts?.suppressBloom !== undefined) this.suppressBloom = opts.suppressBloom;
    try {
      this.render();
    } finally {
      this.suppressBloom = prev;
    }
  }

  /** For the diagnostics panel: what's loaded, and the renderer's counts. */
  diagnostics() {
    const textures = new Set<THREE.Texture>();
    this.scene.traverse((o) => {
      for (const m of objectMaterials(o)) for (const t of materialTextures(m)) textures.add(t);
    });
    const info = this.renderer.info;
    return {
      dancers: { ready: this.slots.filter((s) => s.performer).length, total: this.slots.filter((s) => s.costume).length },
      stage: !!this.env,
      effects: !!this.effects,
      post: !!this.post,
      textureMB: texturesBytes(textures) / 1e6,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      calls: info.render.calls,
      triangles: info.render.triangles,
      pixelRatio: this.renderer.getPixelRatio(),
      resolution: this.resolution,
    };
  }

  /**
   * Load the MV's data and dress its positions: cast[n] is position n's costume id, or null for nobody (an insert copy
   * wears her main position's). `at`: where playback starts; a dancer first on screen well after it loads later (ensure).
   */
  async load(cast: (string | null)[], at = 0): Promise<MvJson> {
    const meta = await this.source.meta();
    this.meta = meta;
    const b = new MvBindings(meta);
    this.bindings = b;
    const usable = (tracks: MvTrack[]) => tracks.filter((t) => t.clips.every((c) => !meta.motions[c.clip]?.still));
    const keys = new Set<TrackKey>(b.defaultKey);
    for (const o of meta.overrides ?? []) keys.add(trackKey(o.track, o.insert));
    for (const key of keys) {
      const tracks = usable(b.tracksOf(key)), n = parseInt(key, 10);
      this.keyTracks.set(key, { motion: trackFor(tracks, n, "motion", "female"), face: trackFor(tracks, n, "face", "female") });
    }
    this.slots = meta.positions.map((_, position) => ({
      position, copyOf: b.copyOf[position], costume: null, pending: null, loading: null, token: 0, performer: null, rig: null, face: null,
    }));
    // everything at once: the costumes (the biggest part) don't wait for the clips; the copies' clips not even the gate
    const clips: Promise<unknown>[] = Object.entries(meta.camera.clips).map(async ([name, c]) =>
      this.cameras.set(name, await this.source.camera(name, c.frames, c.fps)));
    const later: Promise<unknown>[] = [];
    for (const [key, { motion, face }] of this.keyTracks) {
      const into = key.endsWith("_insert") ? later : clips;
      for (const c of motion?.clips ?? []) {
        const m = meta.motions[c.clip];
        if (m && !this.motions.has(c.clip)) {
          const load = this.source.motion(c.clip, m.frames, m.fps).then((x) => this.motions.set(c.clip, x));
          into.push(into === later ? load.catch(() => this.badClips.add(c.clip)) : load);
        }
      }
      for (const c of face?.clips ?? []) {
        const f = meta.faces[c.clip];
        if (f) into.push(this.source.face(c.clip, f.frames, f.fps, f.shapes).then((x) => this.faces.set(c.clip, x)));
      }
    }
    this.insertClips = Promise.all(later).catch((e) => console.warn("[mv] insert copies' clips:", e));
    // the positions cast (cast.ts's dancingPositions): dressed now if they're on screen soon after `at`, else later
    for (const s of this.slots) {
      const costume = cast[s.position];
      if (costume && s.copyOf === null && b.dances(s.position)) s.pending = costume;
    }
    const soon = this.slots.filter((s) => s.pending && this.needed(s, at));
    // the first load's parts, for its progress bar: the clips, each dancer, the stage, the effects
    const parts: [string, Promise<unknown>][] = [
      ["dances and cameras", Promise.all(clips)],
      ...soon.map((s): [string, Promise<unknown>] => [`dancer ${s.position + 1}`, this.dressPending(s)]),
      ["stage", this.loadStage()],
      ["effects", this.loadEffects()],
      ["props", this.loadItems()],
    ];
    const pending = new Set(parts.map(([name]) => name));
    const report = () => this.onProgress(parts.length - pending.size, parts.length, [...pending][0] ?? "");
    report();
    await Promise.all(parts.map(([name, p]) => p.finally(() => {
      pending.delete(name);
      report();
    })));
    return meta;
  }

  /** The MV's stage (stage/stage.json + stage.glb), or none: an MV whose stage isn't exported keeps the plain floor. */
  private async loadStage() {
    try {
      // (dev only: `?stageOverride=<url>` loads a re-export from there, to test it before it goes to the bucket)
      const override = import.meta.env.DEV && !this.host ? new URLSearchParams(location.search).get("stageOverride") : null;
      const base = override || assetUrl(`${this.source.base}/stage`);
      const [env, post] = await Promise.all([
        loadMvEnvironment(base),
        loadMvPost(base).catch((e) => {
          console.warn("[mv] post effects:", e);
          return null;
        }),
      ]);
      if (!env || this.disposed) {
        post?.dispose();
        return env?.dispose();
      }
      this.post = post;
      env.update(this.time);
      this.env = env;
      this.adjust = { main: new CameraAdjustment(env.cameraAdjustment, "MainCameraAdjustment"), sub: new CameraAdjustment(env.cameraAdjustment, "SubCameraAdjustment") };
      this.scene.add(env.root);
      const penlights = this.loadPenlights(env);
      await this.adoptEffectMonitors();
      this.ensureSubFeed();
      this.applyStageVisibility();
      // (in the stage's part of the first load, so the first frame has the crowd)
      await penlights;
    } catch (e) {
      console.warn("[mv] stage:", e);
    }
  }

  /** The crowd's penlights (penlight/), for an MV whose stageInfo names its own (21 MVs; 1000 is none). */
  private async loadPenlights(env: MvEnvironment) {
    if (env.penlightId === 1000) return;
    try {
      // (dev only: `?penlightOverride=<url>`, as stageOverride)
      const override = import.meta.env.DEV && !this.host ? new URLSearchParams(location.search).get("penlightOverride") : null;
      const penlights = await loadPenlights(override || assetUrl(`${this.source.base}/penlight`));
      if (!penlights || this.disposed) return penlights?.dispose();
      penlights.update(this.time);
      this.penlights = penlights;
      env.root.add(penlights.root);
    } catch (e) {
      console.warn("[mv] penlights:", e);
    }
  }

  /**
   * The MV's props (items/stage.json + stage.glb, the stage's format), or none; and for each position holding one, the
   * original PJSK dancer's reference skeleton (her character's Avatar, pjsk/3d/model/, at her height).
   */
  private async loadItems() {
    try {
      const env = await loadMvEnvironment(assetUrl(`${this.source.base}/items`));
      if (!env || this.disposed) return env?.dispose();
      const infos = (env.items ?? []) as ItemInfo[];
      const items = new MvItems(env, infos);
      const models = await loadPjskCatalog();
      // one failed avatar leaves her props where the MV put them; the others still get contact
      await Promise.all([...items.references()].map(async ([position, ref]) => {
        const model = models.find((x) => x.characterId === ref.characterId);
        const s = this.slots[position];
        if (!model || !s) return;
        try {
          const r = await fetch(assetUrl(`/assets/pjsk/3d/model/${model.id}/${model.id}_avatar.json`));
          if (r.ok) s.reference = referenceRig((await r.json()) as AvatarJson, ref.heightM);
        } catch (e) {
          console.warn(`[mv] props: position ${position}'s reference avatar:`, e);
        }
      }));
      if (this.disposed) return items.dispose();
      this.items = items;
      this.scene.add(items.root);
    } catch (e) {
      console.warn("[mv] props:", e);
    }
  }

  /** Her contact for the props: her bones and the reference's, paired (BonePair), or null without a reference. */
  private contactOf(s: Slot): Contact | null {
    if (s.contact !== undefined) return s.contact;
    const ref = s.reference, rig = s.rig, rest = s.restQ;
    if (!ref || !rig || !rest) return null;
    const bone = (r: PosedRig, name: string) => {
      const i = r.solver.av.bones[name];
      return i === undefined ? null : r.nodes[i];
    };
    const pair = (name: string): BonePair | null => {
      const source = bone(ref.rig, name), target = bone(rig, name);
      const rs = ref.restQ.get(name), rt = rest.get(name);
      return source && target && rs && rt ? { source, target, correction: rs.clone().invert().multiply(rt) } : null;
    };
    const lh = pair("LeftHand"), rh = pair("RightHand");
    const waist = bone(rig, "Spine"), chest = bone(rig, "UpperChest") ?? bone(rig, "Chest");
    const chestRest = rest.get("UpperChest") ?? rest.get("Chest");
    s.contact = {
      hands: lh && rh ? [lh, rh] : null,
      head: pair("Head"),
      // her chest's forward (the model's +z) in the chest's own frame
      torso: waist && chest && chestRest ? { waist, chest, chestForwardLocal: new THREE.Vector3(0, 0, 1).applyQuaternion(chestRest.clone().invert()) } : null,
    };
    return s.contact;
  }

  /** The MV's effects (effects/effects.json + effects.glb), or none. */
  private async loadEffects() {
    try {
      // (dev only: `?effectsOverride=<url>`, as stageOverride)
      const override = import.meta.env.DEV && !this.host ? new URLSearchParams(location.search).get("effectsOverride") : null;
      const effects = await loadMvEffects(override || assetUrl(`${this.source.base}/effects`));
      if (!effects || this.disposed) return effects?.dispose();
      this.effects = effects;
      this.scene.add(effects.root);
      await this.adoptEffectMonitors();
      this.ensureSubFeed();
    } catch (e) {
      console.warn("[mv] effects:", e);
    }
  }

  /** The effect prefabs' monitors handed to the stage, once both are loaded (whichever loads second does it). */
  private async adoptEffectMonitors() {
    const env = this.env, effects = this.effects;
    if (!env || !effects || this.monitorsAdopted || this.disposed) return;
    this.monitorsAdopted = true;
    await env.adoptMonitors(effects.monitors, effects.base).catch((e) => console.warn("[mv] effect monitors:", e));
  }

  /** The sub camera's target, when a monitor (the stage's or an effect's) shows it and the MV has a sub camera clip. */
  private ensureSubFeed() {
    const env = this.env;
    if (!env || this.sub || this.disposed || !env.hasSubMonitors || !this.meta?.camera.subTrack?.length) return;
    // the game's target (pjsk_mv_package.py's subTarget: cameraInfo's custom size, else 256 x 128)
    const [w, h] = this.meta.camera.subTarget ?? [256, 128];
    const camera = new THREE.PerspectiveCamera(30, w / h, SUB_NEAR, SUB_FAR);
    const target = new THREE.WebGLRenderTarget(w, h, { depthBuffer: true, colorSpace: THREE.NoColorSpace });
    this.sub = { camera, target };
    env.setSubFeed(target.texture, w / h);
  }

  /**
   * An effect's parent: a stage node (binding "StageDecoration0" and the node's name), or a dancer's (Character<n> or
   * Character<n>_insert: the model playing that track now, bindings.ts): the formation's Position / PositionOffset, or
   * a PJSK body node stood in for by her humanoid bone (PJSK_NODE), at the bone and turned as the PJSK bone would be.
   */
  private effectParent(binding: string, name: string): THREE.Object3D | null {
    // the SubCamera rig's nodes (subCam, its Camera at the identity under it): the posed sub camera, where there is one
    if (binding.startsWith("SubCamera")) return this.sub && this.subPosed ? this.sub.camera : null;
    const position = this.characterPosition(binding);
    if (position !== null) return this.dancerAnchor(position, name);
    const env = this.env;
    if (!env) return null;
    const key = `${binding}|${name}`;
    if (!this.effectParents.has(key)) {
      // by the node's stageId ("<binding>:<path>", path ending in the name): GLTFLoader renames repeated node names
      // (`root_1`), so o.name can't be trusted
      let found: THREE.Object3D | null = null;
      env.root.traverse((o) => {
        const id = String(o.userData.stageId ?? "");
        if (found || !id.startsWith(`${binding}:`)) return;
        const path = id.slice(binding.length + 1);
        if (path === name || path.endsWith(`/${name}`)) found = o;
      });
      this.effectParents.set(key, found);
    }
    return this.effectParents.get(key) ?? null;
  }

  private anchors = new Map<string, THREE.Object3D>();
  /** each dancer anchor's past world matrices (anchorAt), per step of 1 / ANCHOR_HZ s, for the rig they were taken on */
  private anchorHistory = new Map<string, { rig: unknown; name: string; samples: Map<number, THREE.Matrix4 | null> }>();
  /** what anchorAt and the other past bindings hand back (matrixWorld = matrix: no parent, not recomposed) */
  private pastAnchor = Object.assign(new THREE.Object3D(), { matrixAutoUpdate: false });

  private dancerAnchor(position: number, name: string): THREE.Object3D | null {
    const s = this.slots.find((x) => x.position === position);
    const p = s?.performer, rig = s?.rig;
    // hidden by the viewer: no effects on her; hidden by the MV (meshOff) her effects play on, as the game's
    // CharacterMeshOff turns off only her renderers
    if (!s || !p || !rig || this.viewerHidden(s)) return null;
    const frame = this.anchorFrame(s, name);
    if (frame !== undefined) return frame;
    const key = `${position}|${name}`;
    let a = this.anchors.get(key);
    if (!a) this.anchors.set(key, (a = new THREE.Object3D()));
    if (!this.anchorPose(s, name, a)) return null;
    a.updateMatrixWorld(true);
    return a;
  }

  /** Her model ("") or a formation frame (Position, PositionOffset) for an anchor name (null: none yet), else undefined. */
  private anchorFrame(s: Slot, name: string): THREE.Object3D | null | undefined {
    if (!name) return s.performer!.model;
    if (name === "Position" || name === "PositionOffset") return s.frames ? (name === "Position" ? s.frames.position : s.frames.offset) : null;
    return undefined;
  }

  /** The model position playing a Character<n>(_insert) track now (bindings.ts), or null for another binding. */
  private characterPosition(binding: string): number | null {
    const ch = /^Character(\d+)(_insert)?$/.exec(binding);
    if (!ch) return null;
    const key = trackKey(Number(ch[1]), !!ch[2]);
    const model = this.states.findIndex((st) => st.key === key);
    return model >= 0 ? model : this.bindings ? this.bindings.defaultKey.indexOf(key) : Number(ch[1]);
  }

  /** A PJSK body node's place on her as she's posed now (dancerAnchor), into `a`; false where there's no such bone. */
  private anchorPose(s: Slot, name: string, a: THREE.Object3D): boolean {
    const p = s.performer!, rig = s.rig!;
    const node = name.split("/").reverse().map((n) => PJSK_NODE[n]).find(Boolean);
    const bone = name.split("/").map((n) => PJSK_NODE[n]?.[0]).find(Boolean);
    const i = bone ? rig.solver.av.bones[bone] : undefined;
    const target = i !== undefined ? rig.nodes[i] : null;
    const rest = bone ? s.restQ?.get(bone) : undefined;
    if (!target || !rest) return false;
    // world = model · (bone now in her model · her rest⁻¹) · PJSK rest; at the bone's position
    p.model.updateWorldMatrix(true, false);
    target.updateWorldMatrix(true, false);
    const modelQ = p.model.getWorldQuaternion(_q2);
    const boneQ = target.getWorldQuaternion(_q).premultiply(modelQ.clone().invert());
    a.quaternion.copy(modelQ).multiply(boneQ).multiply(rest.clone().invert()).multiply(_q.fromArray(node![1]));
    target.getWorldPosition(a.position);
    a.scale.setScalar(s.effectScale ?? 1);
    return true;
  }

  /**
   * A dancer anchor's world matrix at song time t (an earlier one: her world-space effects' particles stay where they
   * were born), as `dancerAnchor` would have given it then: her body posed at ANCHOR_HZ steps (poseBody), kept per
   * anchor, interpolated; her pose now put back after. Null where she isn't posed then (the caller takes now's).
   */
  private anchorAt(position: number, name: string, t: number): THREE.Object3D | null {
    const s = this.slots.find((x) => x.position === position);
    if (!s?.performer || !s.rig || this.viewerHidden(s)) return null;
    const key = `${position}|${name}`;
    let h = this.anchorHistory.get(key);
    if (!h || h.rig !== s.rig) this.anchorHistory.set(key, (h = { rig: s.rig, name, samples: new Map() }));
    const f = t * ANCHOR_HZ, k0 = Math.floor(f);
    if (!h.samples.has(k0) || !h.samples.has(k0 + 1)) this.fillAnchors(s, k0, Math.max(k0 + 1, Math.ceil(this.time * ANCHOR_HZ)));
    const a = h.samples.get(k0), b = h.samples.get(k0 + 1);
    if (!a || !b) return null;
    const w = f - k0;
    a.decompose(_pa, _qa, _sa);
    b.decompose(_pb, _qb, _sb);
    const o = this.pastAnchor;
    o.matrix.compose(_pa.lerp(_pb, w), _qa.slerp(_qb, w), _sa.lerp(_sb, w));
    return o;
  }

  /**
   * Her anchors' samples from step `from` to `to` (ANCHOR_HZ), those still missing. What posing her at those times
   * touches (her bones, her model's and formation frames' places, the bindings table stateOf keeps) is put back exactly
   * after, so the frame drawn is the one pose() and afterPose() made (the face's gaze on her eyes included).
   */
  private fillAnchors(s: Slot, from: number, to: number) {
    const prefix = `${s.position}|`;
    const mine = [...this.anchorHistory.entries()].filter(([k, h]) => k.startsWith(prefix) && h.rig === s.rig).map(([, h]) => h);
    if (!mine.length) return;
    const p = s.performer!, rig = s.rig!;
    const saved = { states: this.states, at: this.statesAt, model: p.model.position.clone(), bones: rig.nodes.map((n) => n && [n.position.clone(), n.quaternion.clone()] as const),
      frames: s.frames ? [s.frames.position, s.frames.offset].map((f) => [f.position.clone(), f.quaternion.clone()] as const) : null };
    let touched = false;
    for (let k = from; k <= to; k++) {
      if (mine.every((h) => h.samples.has(k))) continue;
      this.posePending = false;
      const ok = !!this.poseBody(s, k / ANCHOR_HZ);
      touched = true;
      // (her clip not loaded yet: left to sample again later, not cached as nothing)
      if (!ok && this.posePending) continue;
      for (const h of mine) {
        if (h.samples.has(k)) continue;
        if (!ok) {
          h.samples.set(k, null);
          continue;
        }
        const m = new THREE.Matrix4();
        const fr = this.anchorFrame(s, h.name);
        let found = !!fr;
        if (fr) {
          fr.updateWorldMatrix(true, false);
          m.copy(fr.matrixWorld);
        } else if (fr === undefined && (found = this.anchorPose(s, h.name, _anchor))) m.compose(_anchor.position, _anchor.quaternion, _anchor.scale);
        h.samples.set(k, found ? m : null);
      }
    }
    for (const h of mine) {
      // (kept to the last 30 s and the next second)
      if (h.samples.size > 2000) for (const k of h.samples.keys()) if (k < from - 30 * ANCHOR_HZ || k > to + ANCHOR_HZ) h.samples.delete(k);
    }
    if (!touched) return;
    this.states = saved.states;
    this.statesAt = saved.at;
    p.model.position.copy(saved.model);
    rig.nodes.forEach((n, i) => {
      const b = saved.bones[i];
      if (n && b) (n.position.copy(b[0]), n.quaternion.copy(b[1]));
    });
    if (s.frames && saved.frames) {
      [s.frames.position, s.frames.offset].forEach((f, i) => (f.position.copy(saved.frames![i][0]), f.quaternion.copy(saved.frames![i][1]), f.updateMatrixWorld(true)));
    }
    p.model.updateMatrixWorld(true);
  }

  /** set by poseBody: her motion clip at that time isn't loaded yet */
  private posePending = false;

  setShowStage(on: boolean) {
    this.showStage = on;
    this.applyStageVisibility();
  }

  private applyStageVisibility() {
    const on = this.showStage && !!this.env;
    if (this.env) this.env.root.visible = on;
    for (const o of this.plainFloor) o.visible = !on;
  }

  /** Put costume `costume` (or nobody) on position n, and on her insert copies. */
  async setCostume(position: number, costume: string | null) {
    const s = this.slots[position];
    if (!s || s.copyOf !== null || (costume && !this.bindings?.dances(position))) return;
    s.pending = null;
    await this.dress(s, costume);
  }

  /** Whether model s is on screen within LOOKAHEAD of t (or at t). */
  private needed(s: Slot, t: number): boolean {
    const span = this.bindings?.nextSpan(s.position, t);
    return !!span && span[0] < t + LOOKAHEAD;
  }

  /** Dress s in her pending costume now. */
  private dressPending(s: Slot): Promise<void> {
    const costume = s.pending;
    s.pending = null;
    return costume ? this.dress(s, costume) : Promise.resolve();
  }

  /** Start loading the cast costumes needed from t on (a seek too). */
  private ensure(t: number) {
    for (const s of this.slots) if (s.pending && this.needed(s, t)) void this.dressPending(s);
  }

  /**
   * Whether everyone the MV draws at t is dressed and has her clips, and the cut-in covering t is loaded: starts what's
   * missing (an export or screenshot waits on it, videoExport.ts's ready).
   */
  readyAt(t: number): boolean {
    this.ensure(t);
    const cut = this.cutInReady(t);
    const states = this.bindings?.at(t);
    return cut && this.slots.every((s) => {
      const st = states?.[s.position];
      if (!st?.visible || st.key === null) return true;
      const main = s.copyOf !== null ? this.slots[s.copyOf] : s;
      if (!main.costume && !main.pending) return true;
      if (main.failed) return true;
      if (s.pending || main.pending || s.loading || main.loading || !s.performer) return false;
      const motion = this.keyTracks.get(st.key)?.motion;
      const entry = motion ? activeClip(motion.clips, t) : null;
      return !entry || this.motions.has(entry.clip) || this.badClips.has(entry.clip);
    });
  }

  /** Dress everyone the MV draws within [from, to] and load the copies' clips (frame-by-frame renders, before stepping). */
  async whenDressed(from: number, to: number): Promise<void> {
    const want = this.slots.filter((s) => s.pending && this.bindings?.dressSpans[s.position].some(([a, b]) => a < to && b > from));
    await Promise.all([...want.map((s) => this.dressPending(s)), this.insertClips]);
    await Promise.all(this.slots.map((s) => s.loading));
  }

  private dress(s: Slot, costume: string | null): Promise<void> {
    if (s.costume === costume && (s.performer || !costume)) return s.loading ?? Promise.resolve();
    const run = this.dressNow(s, costume).finally(() => {
      if (s.loading === run) s.loading = null;
    });
    s.loading = run;
    return run;
  }

  private async dressNow(s: Slot, costume: string | null) {
    const token = ++s.token;
    s.costume = costume;
    s.failed = false;
    this.undress(s);
    const copies = this.slots.filter((x) => x.copyOf === s.position);
    for (const c of copies) {
      c.costume = costume;
      this.undress(c);
    }
    if (!costume) return this.onSlotChange(s.position, "empty");
    this.onSlotChange(s.position, "loading");
    try {
      // (a cut-in's dancer wearing what the MV's dancer wears: a copy sharing its textures, nothing downloaded again)
      const worn = this.host?.slots.find((x) => x.costume === costume && x.performer)?.performer;
      const p = worn ? clonePerformer(worn) : await loadHasuPerformer(costume);
      if (this.disposed || s.token !== token) return p.dispose();
      this.install(s, p);
      // her insert copies: the same costume, its geometry and textures shared
      for (const c of copies) if (c.costume === costume) this.install(c, clonePerformer(p));
      this.onSlotChange(s.position, "ready");
    } catch (e) {
      if (s.token !== token) return;
      s.failed = true;
      console.warn(`[mv] position ${s.position} (${costume}):`, e);
      this.onSlotChange(s.position, "error", String(e));
    }
  }

  private undress(s: Slot) {
    s.performer?.dispose();
    s.performer = null;
    s.rig = null;
    s.face = null;
    s.contact = undefined;
  }

  /** Put performer p in as model s: her rig, rest pose, sizes and face. */
  private install(s: Slot, p: HasuPerformer) {
    const av = p.avatar;
    const byName = (n: string) => p.model.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(n)) ?? null;
    s.performer = p;
    s.rig = { solver: new HumanoidSolver(av, true), nodes: av.nodes.map((n) => byName(n.name)), model: p.model };
    p.model.updateMatrixWorld(true);
    const modelInv = p.model.getWorldQuaternion(new THREE.Quaternion()).invert();
    s.restQ = new Map(Object.entries(av.bones).flatMap(([human, i]) => {
      const bone = byName(av.nodes[i].name);
      return bone ? [[human, bone.getWorldQuaternion(new THREE.Quaternion()).premultiply(modelInv)] as [string, THREE.Quaternion]] : [];
    }));
    const hips = byName(av.nodes[av.hips].name);
    const modelY = p.model.getWorldPosition(new THREE.Vector3()).y;
    s.effectScale = hips ? Math.max(0.1, (hips.getWorldPosition(new THREE.Vector3()).y - modelY) / 0.592) : 1;
    const head = av.bones.Head !== undefined ? byName(av.nodes[av.bones.Head].name) : null;
    s.heightM = head ? (head.getWorldPosition(new THREE.Vector3()).y - modelY) / 0.833 : undefined;
    s.face = new FaceDriver(p);
    p.setLight(null);
    p.model.visible = this.drawn(s, this.time);
    this.scene.add(p.model);
    this.scene.add(p.reflection);
  }

  /** Song time t, in seconds of the audio file (the MV timeline's 0 s is the audio's 0 s; docs/pjsk-mv.md, "Audio"). */
  update(t: number) {
    this.time = t;
  }

  /** Draw one frame at the time last set by update(): the MV, or in a cut-in's window the cut-in, under its fade. */
  render() {
    if (this.disposed || this.lent) return;
    const t = this.time;
    const cut = this.host ? null : this.cutInNow(t);
    if (cut) {
      // the MV itself simulated off screen for the last moments before it comes back (CutInClip.ContainsMainOffScreenSimulate)
      if (t >= cut.info.start + cut.info.duration - OFF_SCREEN_SIMULATE) this.animate(t);
      // (the free camera still answers drags and eases meanwhile: the cut-in's view follows it)
      else if (this.cameraMode !== "mv") this.controls.update();
      cut.stage.followHost(this, t, this.cameraMode !== "mv" ? cut.freeMap : null);
      // (the cut-in's stage sets the shared toon light; the MV's is put back after, for a stage whose own tracks don't)
      const light = LIGHT_GLOBALS.map((k) => (toonGlobals[k].value as THREE.Vector4).clone());
      cut.stage.render();
      LIGHT_GLOBALS.forEach((k, i) => (toonGlobals[k].value as THREE.Vector4).copy(light[i]));
    } else {
      this.renderer.info.reset();
      this.animate(t);
      this.draw(t);
    }
    if (!this.host) this.drawFade(t);
  }

  /** Pose the dancers, their props and cloth, and the camera, for song time t (render's first half). */
  private animate(t: number) {
    this.ensure(t);
    const posed = this.slots.map((s) => this.pose(s, t));
    // (one not posed now, her clip not loaded yet, isn't drawn: she'd stand at rest where she was)
    for (const s of this.slots) if (s.performer) s.performer.model.visible = this.drawn(s, t) && posed[s.position];
    // the props, after the dancers (their held parts onto her hands), before her helper bones and cloth step (a guitar's
    // body is a collider for her tie and skirt)
    let propColliders: Map<number, ExternalCapsuleCollider[]> | null = null;
    if (this.items) {
      // the bones the contact reads: only hers whose props have held parts (a reference)
      for (const s of this.slots) if (s.reference && posed[s.position]) s.performer?.model.updateMatrixWorld(true);
      propColliders = this.items.update(
        t,
        // a prop isn't parented to its dancer (CharacterNode.SetupAndBindMusicItem: under the node's root), so it stays
        // where its clip puts it, drawn with her own track's MeshOff, wherever an override moved her
        (n) => {
          const s = this.slots[n];
          return !!s?.performer && !this.viewerHidden(s) && !this.meshOff(this.bindings?.defaultKey[n] ?? trackKey(n, false), t);
        },
        // no contact for a dancer not posed this frame, or moved elsewhere by an override (her prop isn't with her)
        (n) => (this.slots[n] && posed[n] && !this.states[n]?.offset?.some((v) => v !== 0) ? this.contactOf(this.slots[n]) : null),
      );
    }
    for (const s of this.slots) if (posed[s.position]) s.performer!.afterPose(t, this.cloth, propColliders?.get(s.position));
    if (this.externalCamera) {
      // (a cut-in scene under its host's free camera: posed by followHost)
    } else if (this.cameraMode === "mv" && this.meta) {
      // the focus distance, for the depth of field (none where the clip has none)
      const track = this.cameraTrack(t);
      const focus = applyMvCamera(this.camera, track, this.cameras, t);
      // (no clip at t leaves the camera as it was: its offset is in it already)
      if (focus !== null) this.camera.position.y += this.rigOffset(track === this.meta.camera.track ? "main" : "sub", t);
      if (focus !== null && Number.isFinite(focus)) this.camera.userData.focusM = focus;
      else delete this.camera.userData.focusM;
    } else {
      const hips = this.follow !== null ? this.hipsOf(this.follow) : null;
      if (hips) {
        // the target keeps to her hips, and the camera moves with it (the view around her stays as set)
        const to = _v.set(hips.x, 1.0, hips.z);
        const d = to.clone().sub(this.followAt);
        this.camera.position.add(d);
        this.controls.target.add(d);
        this.followAt.copy(to);
      }
      this.controls.update();
      delete this.camera.userData.focusM; // no depth of field off the MV camera
    }
  }

  /** Draw the stage, effects and dancers as animate() left them (render's second half). */
  private draw(t: number) {
    const env = this.env && this.showStage ? this.env : null;
    if (env) {
      const toLight = env.update(t, this.camera, this.cameraMode === "mv" && !this.externalCamera);
      if (toLight) setToonLightDirection(toLight);
      this.penlights?.update(t);
    } else stageLight.sekaiFogColor.value.set(0, 0, 0, 0); // (no stage, no fog on the dancers)
    // each dancer under her Character<n> light (neutral without the stage)
    // (an insert copy's track under its own light where the stage has one: Character<n>AmbientLight_insert)
    for (const s of this.slots) {
      if (!s.performer) continue;
      const key = this.states[s.position]?.key ?? this.bindings?.defaultKey[s.position] ?? trackKey(s.position, false);
      s.performer.setLight(env ? env.characterLight(parseInt(key, 10), t, key.endsWith("_insert")) : null);
      // her floor reflection, where the stage has a floor that shows it (not the plain floor, nor the planar reflection the
      // game draws instead); the stage's fog on her, only with the stage
      s.performer.syncReflection(!!env && env.reflectiveFloor && !this.reflectionOff(key as TrackKey, t));
      s.performer.setFog(!!env);
    }
    const subPosed = !!env && !!this.sub && this.poseSubCamera(t);
    this.subPosed = subPosed;
    if (this.effects) {
      this.effects.root.visible = !!env && this.showEffects;
      // (dev only: `?noPastBindings` plays world-space particles with their binding as now, to compare)
      const past = import.meta.env.DEV && new URLSearchParams(location.search).has("noPastBindings") ? undefined : this.past;
      if (env && this.showEffects) this.effects.update(t, this.camera, (binding, name) => this.effectParent(binding, name), past);
    }
    const subFed = !!env && subPosed && env.wantsSubFeed;
    if (subFed) {
      env.cameraPass(true, this.sub!.camera);
      this.effects?.cameraPass(true, this.sub!.camera);
      this.renderSubFeed(t);
    }
    env?.cameraPass(false, subFed ? this.camera : undefined);
    this.effects?.cameraPass(false, subFed ? this.camera : undefined);
    // the planar floor reflection for this camera, before the frame that samples it (PlanarReflectionPass: before the opaques)
    if (env?.planarReflection) this.renderPlanar(env, this.camera, t);
    if (env && this.post && this.showPost) {
      this.post.noBloom = this.suppressBloom;
      // the bloom's sources: the stage, the effects, and the dancers (their rim × emission, hasuPerformer.ts)
      const glowing = [env.root, ...(this.effects && this.showEffects ? [this.effects.root] : []), ...this.slots.flatMap((s) => (s.performer ? [s.performer.model, s.performer.reflection] : []))];
      this.post.effectDistortion = env.effectDistortion && this.effects?.hasDistortion && this.showEffects ? this.drawEffectDistortion : null;
      this.post.render(this.renderer, this.scene, this.camera, t, glowing, env.decoration, env.heightFog, env.lensFlares);
    } else this.renderer.render(this.scene, this.camera);
    env?.cameraPass(null);
    this.effects?.cameraPass(null);
    if (env?.wantsMainFeed) this.copyMainFeed(env);
  }

  /**
   * The cut-in showing at song time t, if its scene is ready (else the MV plays on); and the cut-ins' scenes loaded ahead of
   * their windows and let go after. With the free camera too: it goes along (freeMap).
   */
  private cutInNow(t: number): CutInScene | null {
    const list = this.meta?.cutins ?? [];
    // (loaded by time alone: a look through a free camera doesn't throw a cut-in's scene away)
    for (const info of list) {
      const end = info.start + info.duration;
      const near = this.cutIns && t >= info.start - info.entry[4] - CUTIN_AHEAD && t <= end + Math.max(CUTIN_AFTER, info.exit[5] + 0.5);
      const have = this.cutInScenes.get(info.index);
      if (near && !have) this.loadCutIn(info);
      else if (!near && have) {
        have.stage.dispose();
        this.cutInScenes.delete(info.index);
      }
    }
    if (!this.cutIns) return null;
    let showing: CutInScene | null = null;
    for (const c of this.cutInScenes.values()) {
      if (!c.ready) continue;
      const end = c.info.start + c.info.duration;
      // dressed as the cast: whoever stands in for the cut-in's character, else the first position's dancer
      const want = this.cutInCostume(c);
      if (c.costume !== want) {
        c.costume = want;
        void c.stage.setCostume(0, want);
      }
      // hidden with her stand-in (the side panel's eye and solo)
      const at = this.cutInPosition(c);
      c.stage.setHidden(at >= 0 && this.hidden.has(at) ? [0] : []);
      if (t >= c.info.start - OFF_SCREEN_SIMULATE && t < c.info.start) c.stage.simulate(t, this);
      if (t >= c.info.start && t < end) showing = c;
      else c.freeMap = null;
    }
    // the free camera goes along into the cut-in, at the same angle, height and zoom from its dancer as from her
    // stand-in on the MV's stage (the user's view kept rather than the cut-in's own camera)
    if (showing && this.cameraMode !== "mv" && !showing.freeMap) {
      const at = this.cutInPosition(showing);
      const from = this.anchorOf(at >= 0 ? at : this.slots.find((s) => s.performer)?.position ?? 0);
      // (her dance run at t first: a seek straight into the window finds her not posed yet)
      showing.stage.simulate(t, this);
      const to = showing.stage.anchorOf(0);
      if (from && to) {
        showing.freeMap = new THREE.Matrix4()
          .makeTranslation(to.p.x, to.p.y, to.p.z)
          .multiply(new THREE.Matrix4().makeRotationY(to.yaw - from.yaw))
          .multiply(new THREE.Matrix4().makeTranslation(-from.p.x, -from.p.y, -from.p.z));
      } else showing.freeMap = new THREE.Matrix4();
    }
    return showing;
  }

  /** A dancer's place on the floor (her hips over it) and the way she faces (yaw about up), for the free camera's cut-ins. */
  anchorOf(position: number): { p: THREE.Vector3; yaw: number } | null {
    const own = this.slots.filter((s) => s.position === position || s.copyOf === position);
    const s = own.find((x) => this.drawn(x, this.time)) ?? this.slots[position];
    const hips = s?.rig ? s.rig.nodes[s.rig.solver.av.hips] : null;
    if (!hips) return null;
    const p = hips.getWorldPosition(new THREE.Vector3());
    p.y = 0;
    const ahead = new THREE.Vector3(0, 0, 1).applyQuaternion(hips.getWorldQuaternion(new THREE.Quaternion()));
    return { p, yaw: Math.atan2(ahead.x, ahead.z) };
  }

  private loadCutIn(info: MvCutIn) {
    const stage = new MvStage(this.container, new MvSource(String(info.mv)), this);
    const c: CutInScene = { info, stage, ready: false, unit: null, costume: null, freeMap: null };
    this.cutInScenes.set(info.index, c);
    void (async () => {
      try {
        const meta = await stage.source.meta();
        c.unit = meta.positions[0]?.id ?? null;
        c.costume = this.cutInCostume(c);
        await stage.load([c.costume], info.start);
        await stage.whenDressed(info.start, info.start + info.duration);
        if (this.cutInScenes.get(info.index) === c) c.ready = true;
      } catch (e) {
        console.warn(`[mv] cut-in ${info.mv}:`, e);
      }
    })();
  }

  /** Who dances a cut-in: the position whose MV dancer is the cut-in's (same gameCharacterUnits id), else the first one cast. */
  private cutInCostume(c: CutInScene): string | null {
    const at = this.cutInPosition(c);
    // (a cast costume not loaded yet, pending, counts: it's hers)
    const worn = (s: Slot | undefined) => s?.costume ?? s?.pending ?? null;
    return (at >= 0 ? worn(this.slots[at]) : null) ?? worn(this.slots.find((s) => worn(s))) ?? null;
  }

  /** The MV position whose dancer is the cut-in's (the same gameCharacterUnits id), or −1. */
  private cutInPosition(c: CutInScene): number {
    return c.unit !== null ? this.meta?.positions.findIndex((p) => p.id === c.unit) ?? -1 : -1;
  }

  /**
   * Whether the cut-in covering song time t (with its fades) is ready to draw, starting its load if it isn't (an export
   * or screenshot waits on this: the player's own frames skip a cut-in that isn't loaded yet).
   */
  cutInReady(t: number): boolean {
    if (!this.cutIns) return true;
    const info = this.meta?.cutins?.find((c) => t >= c.start - c.entry[4] - OFF_SCREEN_SIMULATE && t <= c.start + c.duration + c.exit[5]);
    if (!info) return true;
    if (!this.cutInScenes.has(info.index)) this.loadCutIn(info);
    return !!this.cutInScenes.get(info.index)?.ready;
  }

  /**
   * A cut-in scene: its host's view settings and picture size, then song time t; with the host's free camera, that
   * camera carried into this scene by `freeMap` (this scene's own MV camera otherwise).
   */
  private followHost(host: MvStage, t: number, freeMap: THREE.Matrix4 | null = null) {
    this.externalCamera = !!freeMap;
    if (freeMap) {
      host.camera.updateMatrixWorld();
      _m4.multiplyMatrices(freeMap, host.camera.matrixWorld).decompose(this.camera.position, this.camera.quaternion, _scale);
      if (this.camera.fov !== host.camera.fov) {
        this.camera.fov = host.camera.fov;
        this.camera.updateProjectionMatrix();
      }
      delete this.camera.userData.focusM; // (no depth of field off the MV camera)
    }
    this.cloth = host.cloth;
    this.showEffects = host.showEffects;
    this.showPost = host.showPost;
    this.showStage = host.showStage;
    this.suppressBloom = host.suppressBloom;
    if (this.camera.aspect !== host.camera.aspect) {
      this.camera.aspect = host.camera.aspect;
      this.camera.updateProjectionMatrix();
    }
    this.time = t;
  }

  /** A cut-in scene off screen just before its window: its dance and cloth run, nothing drawn. */
  private simulate(t: number, host: MvStage) {
    this.followHost(host, t);
    this.animate(t);
  }

  /**
   * A cut-in's fade (CutInClip, 7.2.0: ContainsWithTransition spans start − entry in to end + exit out): its entry colour
   * rising over `in` seconds up to its start and falling over `out` after, the exit's the same round its end.
   */
  private drawFade(t: number) {
    if (!this.cutIns) return;
    let color: number[] | null = null, alpha = 0;
    for (const c of this.cutInScenes.values()) {
      if (!c.ready) continue;
      const { start, duration, entry, exit } = c.info;
      const end = start + duration;
      const ramp = (edge: number, f: number[]) => {
        const [r, g, b, a, fin, fout] = f;
        const v = t < edge ? (fin > 0 ? 1 - (edge - t) / fin : 0) : fout > 0 ? 1 - (t - edge) / fout : 0;
        if (v > 0 && v * a > alpha) [color, alpha] = [[r, g, b], Math.min(1, v) * a];
      };
      ramp(start, entry);
      ramp(end, exit);
    }
    if (!color || alpha <= 0) return;
    if (!this.overlay) {
      const material = new THREE.MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false, toneMapped: false });
      const scene = new THREE.Scene();
      const geometry = new THREE.PlaneGeometry(2, 2);
      scene.add(new THREE.Mesh(geometry, material));
      this.overlay = { scene, camera: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), material, geometry };
    }
    const [r, g, b] = color as number[];
    this.overlay.material.color.setRGB(r, g, b, THREE.SRGBColorSpace);
    this.overlay.material.opacity = alpha;
    const auto = this.renderer.autoClear;
    this.renderer.autoClear = false;
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.overlay.scene, this.overlay.camera);
    this.renderer.autoClear = auto;
  }

  /**
   * The sub camera at t (before the effects: those on its rig follow it), false where it isn't drawn: no clip, or its
   * clip's `off` runs (the feed then holds its last frame).
   */
  private poseSubCamera(t: number, camera = this.sub!.camera, follow = true): boolean {
    const track = this.meta!.camera.subTrack!;
    const entry = activeClip(track, t);
    const info = entry && this.meta!.camera.clips[entry.clip];
    if (!entry || !info) return false;
    // a clip whose extrapolation is None (0) lets go of the camera outside it: Timeline stops driving the SubCamera
    // rig, which is back at its prefab pose (subCam and Camera at the identity under the root at the origin, FOV 30;
    // docs/pjsk-mv.md "The game's camera rigs"). お気に召すまま's sub_Camera_0106 ends at 69.9 s, its main monitor shows
    // the sub camera until 113.4 s
    const released = (t > entry.start + entry.duration && entry.post === 0) || (t < entry.start && entry.pre === 0);
    if (released) {
      camera.position.set(0, 0, 0);
      camera.quaternion.copy(SUB_REST);
      if (camera.fov !== SUB_REST_FOV) {
        camera.fov = SUB_REST_FOV;
        camera.updateProjectionMatrix();
      }
    } else {
      const f = Math.round(clipTimeOf(entry, (info.frames - 1) / info.fps, t) * info.fps);
      if (info.off?.some(([a, b]) => f >= a && f <= b)) return false;
      if (applyMvCamera(camera, track, this.cameras, t, false) === null) return false;
    }
    camera.position.y += this.rigOffset("sub", t);
    camera.updateMatrixWorld();
    if (follow) this.env?.followSubCamera(camera);
    return true;
  }

  /**
   * The bindings at an earlier song time, for the effects' world-space particles (MvEffects' PastBindings): the MV
   * camera from its clip (none under the free camera, whose past isn't kept), the sub camera from its clip, a stage
   * node from the stage's tracks, a dancer's anchor from her body posed then (anchorAt).
   */
  private past: PastBindings = {
    camera: (t) => {
      if (this.cameraMode !== "mv" || this.externalCamera || !this.meta) return null;
      const cam = (this.pastCamera ??= this.camera.clone());
      cam.aspect = this.camera.aspect;
      const track = this.cameraTrack(t);
      if (applyMvCamera(cam, track, this.cameras, t) === null) return null;
      cam.position.y += this.rigOffset(track === this.meta.camera.track ? "main" : "sub", t);
      cam.updateMatrixWorld();
      return cam;
    },
    resolve: (binding, name, t) => {
      if (binding.startsWith("SubCamera")) {
        if (!this.sub) return null;
        const cam = (this.pastSubCamera ??= this.sub.camera.clone());
        return this.poseSubCamera(t, cam, false) ? cam : null;
      }
      // (the model playing the track now: one a track was handed to since is taken as hers then too)
      const position = this.characterPosition(binding);
      if (position !== null) return this.anchorAt(position, name, t);
      const node = this.effectParent(binding, name);
      if (!node || !this.env) return null;
      this.env.nodeWorldAt(node, t, this.pastAnchor.matrix);
      return this.pastAnchor;
    },
    moves: (binding, name) => {
      if (binding === "MainCamera" || binding.startsWith("SubCamera") || this.characterPosition(binding) !== null) return true;
      const node = this.effectParent(binding, name);
      return !!node && !!this.env?.nodeMoves(node);
    },
  };
  private pastCamera: THREE.PerspectiveCamera | null = null;
  private pastSubCamera: THREE.PerspectiveCamera | null = null;

  /**
   * The effect distortion buffer (EffectDistortionManager, stageInfo.enableEffectDistortion: 0728's water, 0538's and
   * 0597's draw nothing): ColorMap-Mask-Distortion's DistortedUvBuffer twins (MvEffects' DISTORTION_LAYER) added up
   * through the MV camera into a float target the frame's size, cleared to 0, for the post's ApplyDistortion.
   */
  private readonly drawEffectDistortion = (depth: THREE.Texture): THREE.Texture => {
    const size = this.renderer.getDrawingBufferSize(_size2);
    // (full size: DistortedUvBufferPass draws against the camera's depth target, so its buffer is the camera's size)
    const w = size.x, h = size.y;
    if (!this.distortionTarget || this.distortionTarget.width !== w || this.distortionTarget.height !== h) {
      this.distortionTarget?.dispose();
      this.distortionTarget = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false, colorSpace: THREE.NoColorSpace });
    }
    distortionUniforms.distortionDepth.value = depth;
    distortionUniforms.distortionSize.value.set(w, h);
    const cam = (this.distortionCamera ??= new THREE.PerspectiveCamera());
    cam.copy(this.camera, false);
    cam.layers.set(DISTORTION_LAYER);
    const background = this.scene.background;
    const clear = this.renderer.getClearColor(this.clearColor);
    const alpha = this.renderer.getClearAlpha();
    this.scene.background = null;
    this.renderer.setRenderTarget(this.distortionTarget);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.clear(true, false, false);
    this.renderer.render(this.scene, cam);
    this.renderer.setRenderTarget(null);
    this.renderer.setClearColor(clear, alpha);
    this.scene.background = background;
    return this.distortionTarget.texture;
  };
  private readonly clearColor = new THREE.Color();
  private distortionTarget: THREE.WebGLRenderTarget | null = null;
  private distortionCamera: THREE.PerspectiveCamera | null = null;

  /** The sub camera's frame for the monitors that show it (posed by poseSubCamera). */
  private renderSubFeed(t: number) {
    const { camera, target } = this.sub!;
    // (the reflection pass runs for each camera the URP renderer draws, the sub camera's too)
    if (this.env?.planarReflection) this.renderPlanar(this.env, camera, t);
    const background = this.scene.background;
    const clear = this.renderer.getClearColor(new THREE.Color());
    const alpha = this.renderer.getClearAlpha();
    this.scene.background = null;
    this.renderer.setRenderTarget(target);
    this.renderer.setClearColor(SUB_BACKGROUND, 1);
    this.renderer.clear(true, true, true);
    this.renderer.render(this.scene, camera);
    this.renderer.setRenderTarget(null);
    this.renderer.setClearColor(clear, alpha);
    this.scene.background = background;
  }

  /**
   * The planar floor reflection (stage/planarReflection.ts) for `camera`: the stage's casters, the props', and the dancers'
   * toon meshes (their Character-Caster pass: colour-blended, no rim)
   */
  private renderPlanar(env: MvEnvironment, camera: THREE.PerspectiveCamera, t: number) {
    const performers = this.slots.flatMap((s) => (s.performer ? [s.performer] : []));
    const dancers: CasterSet = { meshes: performers.flatMap((p) => p.casters), drawn: () => true, blend: true };
    for (const p of performers) p.setCasterPass(true);
    env.renderPlanarReflection(this.renderer, this.scene, camera, [dancers, ...(this.items?.casters ?? [])], t);
    for (const p of performers) p.setCasterPass(false);
  }

  /** The main or sub camera rig's CameraAdjustment height at t, for the dancers in their positions now. */
  private rigOffset(rig: "main" | "sub", t: number): number {
    const a = this.adjust?.[rig];
    if (!a?.present || !this.meta) return 0;
    const positions = this.meta.positions;
    const heel = (n: number) => positions[n]?.defaultHeelOffset ?? 0;
    // her heel offset: the position's default (our costumes carry no CharacterModel.HeelOffset)
    // a target is a formation slot: the model a CharacterOverrideTrack put there (the game's character override map)
    const height = (n: number) => {
      const s = this.slots[this.bindings?.formationModel(n, t) ?? n] ?? this.slots[n];
      return s?.performer && s.heightM ? s.heightM : null;
    };
    return a.offset(t, height, heel, heel);
  }

  /** The finished frame, copied for the monitors showing the main camera: they show it next frame (pjsk-hasu's). */
  private copyMainFeed(env: MvEnvironment) {
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    if (!this.mainFeed || this.mainFeed.image.width !== size.x || this.mainFeed.image.height !== size.y) {
      this.mainFeed?.dispose();
      this.mainFeed = new THREE.FramebufferTexture(size.x, size.y);
      this.mainFeed.colorSpace = THREE.NoColorSpace;
      this.mainFeed.minFilter = this.mainFeed.magFilter = THREE.LinearFilter;
    }
    this.renderer.copyFramebufferToTexture(this.mainFeed);
    env.setMainFeed(this.mainFeed);
  }

  /**
   * The camera to follow: the main camera's track. Where that is one parked frame (MVs 0212, 0325 park it on a screen
   * in the stage, which shows the sub camera, as the official 0212 video does), the sub camera's instead while the
   * stage and its sub-camera monitors aren't shown, so the dance is still the picture.
   */
  private cameraTrack(t: number) {
    const { track, subTrack } = this.meta!.camera;
    const main = activeClip(track, t);
    const parked = main && (this.meta!.camera.clips[main.clip]?.frames ?? 2) <= 1;
    const screen = this.showStage && this.env?.hasSubMonitors && this.sub;
    return parked && subTrack?.length && !screen ? subTrack : track;
  }

  /**
   * Pose model s for time t with the track it plays now (bindings.ts), where an override put it; false when she has no
   * dance to play now or the MV doesn't draw her (her helper bones and cloth then wait).
   */
  private pose(s: Slot, t: number): boolean {
    const body = this.poseBody(s, t);
    if (!body) return false;
    const { tracks, muscles: m, formation } = body;
    if (s.reference && !this.viewerHidden(s)) {
      // the reference: the same muscles and formation, its own humanScale (her character's at her height)
      const { bodyPos, offR, formP, formR, offP, rootQ } = formation;
      const ref = s.reference.rig, s_r = ref.solver.av.scale;
      const innerR = qrot(offR, [bodyPos[0] * s_r, bodyPos[1] * s_r, bodyPos[2] * s_r]);
      const midR = qrot(formR, [offP[0] + innerR[0], offP[1] + innerR[1], offP[2] + innerR[2]]);
      applyHumanoidPose(ref, ref.solver.solve(m, [formP[0] + midR[0], formP[1] + midR[1], formP[2] + midR[2]], rootQ));
      s.reference.root.updateMatrixWorld(true);
    }
    const fe = tracks.face ? activeClip(tracks.face.clips, t) : null;
    const fc = fe ? this.faces.get(fe.clip) ?? null : null;
    s.face?.update(fc, fe && fc ? clipTimeOf(fe, (fc.frames - 1) / fc.fps, t) : 0, t);
    return true;
  }

  /**
   * Her body at song time t (the humanoid solve, her model's and formation frames' places), nothing else: pose()'s
   * first half, and the past poses her effects' world-space particles were born at (anchorAt). Null where she isn't
   * posed then.
   */
  private poseBody(s: Slot, t: number) {
    const p = s.performer, rig = s.rig;
    const st = this.stateOf(s, t);
    const tracks = st.visible && st.key !== null ? this.keyTracks.get(st.key) : undefined;
    if (!p || !rig || !tracks?.motion) return null;
    const entry = activeClip(tracks.motion.clips, t);
    const clip = entry ? this.motions.get(entry.clip) : undefined;
    if (entry && !clip) this.posePending = true;
    if (!entry || !clip) return null;
    const ct = clipTimeOf(entry, (clip.frames - 1) / clip.fps, t);
    const { i, j, w } = sampleSpan(clip.frames, ct, clip.fps);
    for (let k = 0; k < 95; k++) {
      const a = clip.muscles[i * 95 + k];
      _m[k] = a + (clip.muscles[j * 95 + k] - a) * w;
    }
    const b = clip.body;
    const lerp3 = (o: number): Vec3 => [0, 1, 2].map((k) => b[i * 21 + o + k] + (b[j * 21 + o + k] - b[i * 21 + o + k]) * w) as Vec3;
    const nlerp4 = (o: number): Quat => {
      const qa = [0, 1, 2, 3].map((k) => b[i * 21 + o + k]);
      const qb = [0, 1, 2, 3].map((k) => b[j * 21 + o + k]);
      const sgn = qa[0] * qb[0] + qa[1] * qb[1] + qa[2] * qb[2] + qa[3] * qb[3] < 0 ? -1 : 1;
      const q = qa.map((v, k) => v + (qb[k] * sgn - v) * w);
      const n = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
      return [q[0] / n, q[1] / n, q[2] / n, q[3] / n];
    };
    const bodyPos = lerp3(0), bodyRot = nlerp4(3);
    const formP = lerp3(7), formR = nlerp4(10), offP = lerp3(14), offR = nlerp4(17);
    const s_h = rig.solver.av.scale;
    // hips = P + R_P·(O + R_O·(bodyPosition · s)), rotation R_P·R_O·bodyRotation (Unity space); s her humanScale
    const inner = qrot(offR, [bodyPos[0] * s_h, bodyPos[1] * s_h, bodyPos[2] * s_h]);
    const mid = qrot(formR, [offP[0] + inner[0], offP[1] + inner[1], offP[2] + inner[2]]);
    const rootT: Vec3 = [formP[0] + mid[0], formP[1] + mid[1], formP[2] + mid[2]];
    const rootQ = qmul(qmul(formR, offR), bodyRot);
    if (!s.frames) s.frames = { position: new THREE.Object3D(), offset: new THREE.Object3D() };
    // her model where a CharacterOverrideClip put it (CharacterModel.UpdatePosition: the root's world position), else
    // where it was made; the formation is under it
    const at = st.offset ?? [0, 0, 0];
    p.model.position.set(at[0], at[1], at[2]);
    // Unity -> glTF axes: x negated, quaternions (x, −y, −z, w)
    const P = s.frames.position, O = s.frames.offset;
    P.position.set(-formP[0] + at[0], formP[1] + at[1], formP[2] + at[2]);
    P.quaternion.set(formR[0], -formR[1], -formR[2], formR[3]);
    O.position.copy(_v.set(-offP[0], offP[1], offP[2]).applyQuaternion(P.quaternion).add(P.position));
    O.quaternion.copy(P.quaternion).multiply(_q.set(offR[0], -offR[1], -offR[2], offR[3]));
    P.updateMatrixWorld(true);
    O.updateMatrixWorld(true);
    const pose = rig.solver.solve(_m, rootT, rootQ);
    applyHumanoidPose(rig, pose);
    return { tracks, muscles: _m, formation: { bodyPos, offR, formP, formR, offP, rootQ } };
  }

  /** PreviewSource: the renderer for the costume picker's preview, drawing into `container` until release(). */
  lendRenderer(container: HTMLElement): { renderer: THREE.WebGLRenderer; release: () => void } {
    this.lent = true;
    this.renderer.info.autoReset = true; // the preview's draws aren't the stage's (diagnostics)
    const controls = this.controls.enabled;
    this.controls.enabled = false;
    const putBack = borrowCanvas(this.renderer.domElement, container, this.container);
    return {
      renderer: this.renderer,
      release: () => {
        if (!this.lent) return;
        this.lent = false;
        this.renderer.info.autoReset = false;
        if (this.disposed) return;
        this.controls.enabled = controls;
        putBack();
        this.renderer.setScissorTest(false);
        this.renderer.autoClear = true;
        this.resize();
      },
    };
  }

  /**
   * PreviewSource: a costume for the picker's preview, outside the scene. One a position already wears is cloned (its
   * geometry and textures shared, nothing downloaded again); any other is loaded. No head grafting here: the key is the
   * outfit.
   */
  async previewModel(key: string): Promise<PreviewModel | null> {
    const costume = outfitOf(key);
    const worn = this.slots.find((s) => s.costume === costume && s.performer)?.performer;
    let p: HasuPerformer;
    try {
      p = worn ? clonePerformer(worn) : await loadHasuPerformer(costume);
    } catch (e) {
      console.warn(`[mv] preview ${costume}:`, e);
      return null;
    }
    return performerPreviewModel(p, costume);
  }

  /** The costume each position wears now. */
  costumes(): (string | null)[] {
    return this.slots.map((s) => s.costume);
  }

  dispose() {
    this.disposed = true;
    this.resizeObserver?.disconnect();
    this.controls.dispose();
    for (const c of this.cutInScenes.values()) c.stage.dispose();
    this.cutInScenes.clear();
    this.overlay?.material.dispose();
    this.overlay?.geometry.dispose();
    for (const s of this.slots) s.performer?.dispose();
    this.env?.dispose();
    this.effects?.dispose();
    this.items?.dispose();
    this.penlights?.dispose();
    this.post?.dispose();
    this.sub?.target.dispose();
    this.distortionTarget?.dispose();
    this.mainFeed?.dispose();
    if (this.host) return; // (the renderer and its canvas are the host's)
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

/**
 * A PJSK character's skeleton without its mesh, from her Avatar (pjsk/3d/model/<id>/<id>_avatar.json: each node's
 * parent and rest transform at the game's one-unit size, hips at 0.592) scaled to her height in metres, as the game
 * scales the body (docs/pjsk-mv.md, "Which body the dances are baked on"); posed by the same solver as the members.
 */
function referenceRig(av: AvatarJson, heightM: number): NonNullable<Slot["reference"]> {
  const scaled: AvatarJson = { ...av, scale: av.scale * heightM, nodes: av.nodes.map((n) => ({ ...n, t: [n.t[0] * heightM, n.t[1] * heightM, n.t[2] * heightM] })) };
  const root = new THREE.Group();
  root.name = "pjsk-reference";
  const nodes = scaled.nodes.map((n) => {
    const o = new THREE.Object3D();
    o.name = n.name;
    const t = toGltfT(n.t as Vec3), q = toGltfQ(n.r as Quat);
    o.position.set(t[0], t[1], t[2]);
    o.quaternion.set(q[0], q[1], q[2], q[3]);
    return o;
  });
  scaled.nodes.forEach((n, i) => (n.parent >= 0 ? nodes[n.parent] : root).add(nodes[i]));
  root.updateMatrixWorld(true);
  // the humanoid bones' rest rotations in the rig's space (the props' BonePair corrections)
  const restQ = new Map(Object.entries(scaled.bones).map(([name, i]) => [name, nodes[i].getWorldQuaternion(new THREE.Quaternion())] as [string, THREE.Quaternion]));
  return { rig: { solver: new HumanoidSolver(scaled, true), nodes, model: root }, root, restQ };
}
