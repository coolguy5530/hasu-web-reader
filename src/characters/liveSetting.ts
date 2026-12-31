import * as THREE from "three";
import type { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { LiveVenue, type VenueHost, type VenueParts, ALL_PARTS } from "../live/liveVenue";
import { OnAirCamera, type OnAirEnv } from "../live/onAirCamera";
import type { CameraPose } from "../live/broadcastCamera";
import type { FocusTarget } from "../live/idolCamera";
import { InspixBloom } from "../live/bloom";
import { AvatarTrackWriter, LIGHT_GLOBALS, bindAvatarTrack, type AvatarBinding, type MemberMaterialSlot } from "../live/memberToon";
import type { AvatarValues, RendererTrack } from "../live/stageLighting";
import { markOccluder } from "../live/dmxRender";
import { humanBoneName } from "../live/items";
import { qrot, toGltfT, type Vec3 } from "../live/humanoid";
import { toonGlobals } from "../engine/gameToonMaterial";
import { warmUp } from "../engine/gpuWarmup";
import { isTouch } from "../live/touch";
import { assetUrl } from "../remoteAssets";
import type { LiveInfo } from "./performance";
import type { LiveIndex } from "../live/motion";

/**
 * A performance's own setting in the character viewer (#161, 2026-12-21): the live's venue behind the members dancing
 * it, as the choreo viewer draws it (LiveVenue: the stage GLB, its lighting tracks, moving lights, screens, effects and
 * crowd), and the stream's own camera as a view (OnAirCamera: the broadcast's switcher, or the song's timeline camera
 * alone). Both work in the live's stage space, which is the floor's (the ground group's) while members dance in its
 * formation from the stage's middle (Performance.centred, their stands at the origin): the page puts them there while
 * either is on.
 *
 * Phones get the choreo viewer's phone default (its Light quality: no moving lights, bloom or crowd), computers its
 * Game quality. The members keep the character viewer's unshaded look: the timelines' avatar tracks tint and light
 * them as in the choreo viewer, less the shadow steps.
 */

/** The live camera views: the broadcast's switcher (its song cameras, fixed cameras and Target shots), or the song's own camera alone. */
export type LiveCamera = "stream" | "song";

/** A member dancing a part of the live, as the setting reads her. */
export interface Dancer {
  /** The recorded member whose part she dances (the cameras' and lights' character id). */
  performer: number;
  model: THREE.Object3D;
  slots: MemberMaterialSlot[];
  /** Her drawn meshes (the costume looks'). */
  meshes: THREE.Mesh[];
  /** A HumanBodyBones bone's world position now, or null. */
  boneNow(human: string): THREE.Vector3 | null;
  /** A bone at video time v in her stand's frame (Unity space; Performance.boneAt), or null. */
  boneAt(v: number, human: string): Vec3 | null;
  stand: THREE.Object3D;
}

export interface SettingHost {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  /** The floor's group (a child of the scene): the live's stage space, which the venue's root follows. */
  ground: THREE.Object3D;
  loader: GLTFLoader;
  camera: THREE.PerspectiveCamera;
  invalidate(): void;
  dancers(): Dancer[];
}

/** The choreo viewer's quality on this device: Light on a touch screen, Game elsewhere (LiveViewer QUALITY). */
const PHONE = isTouch();
const QUALITY = PHONE
  ? { movingLights: "off" as const, bloom: false, crowd: false }
  : { movingLights: "full" as const, bloom: true, crowd: true };

/**
 * A venue as a room (a With×MEETS room or a concert stage, room.ts loadVenueRoom): the model alone, in its own materials'
 * lighting (no live: no tracks, lights, screens or crowd).
 */
const STILL: VenueParts = {
  lighting: false, dmx: false, screens: false, effects: false, timelineProps: false, venueFx: false, crowd: false, timed: false, props: false,
};

/** The toon shaders' shadow-step uniforms, which the character viewer keeps off (characterStage.ts `unshaded`). */
const SHADOW_UNIFORMS = ["_1stShadowStep", "_2ndShadowStep", "_1stShadowFather", "_2ndShadowFather"];

export class LiveSetting {
  private venue: LiveVenue | null = null;
  private venueLive: LiveInfo | null = null;
  private onAir: OnAirCamera | null = null;
  private onAirLive: LiveInfo | null = null;
  private bloomPass: InspixBloom | null = null;
  private bloomTarget: { samples: number; noAlpha: boolean } | null = null;
  private readonly bloomSupported: boolean;
  /** The light globals as they were before the venue's tracks moved them, put back when it goes. */
  private savedLight: THREE.Vector4[] | null = null;
  private writer = new AvatarTrackWriter();
  private bindings = new WeakMap<RendererTrack, Map<THREE.Object3D, AvatarBinding[]>>();
  private occluders = new WeakSet<THREE.Object3D>();
  /** The video time of this frame's update (bone lookups at it read the posed models). */
  private now = NaN;
  private viewport = new THREE.Vector4();
  /**
   * What the venue goes under: a child of the scene that follows the floor's group (its matrix copied each frame), so
   * the realtime probes' capture, which draws the scene's child holding the venue alone, leaves the members out, as
   * LiveStage's does. Hidden for see-through pictures and the selection outline.
   */
  readonly root = new THREE.Group();
  private env: OnAirEnv = {
    bone: (cid, bone, t) => this.bone(cid, bone, t),
    focus: (cid) => this.focus(cid),
  };

  constructor(private host: SettingHost) {
    this.bloomSupported = InspixBloom.supported(host.renderer);
    this.root.name = "live venue";
    this.root.matrixAutoUpdate = false;
    host.scene.add(this.root);
  }

  /** The root on the floor's group as it is now (its own world matrix: the renderer updates what's under it each frame). */
  private follow() {
    this.host.ground.updateMatrix();
    this.root.matrix.copy(this.host.ground.matrix);
    this.root.matrixWorldNeedsUpdate = true; // updateWorldMatrix skips a matrixAutoUpdate-off node without it (r185)
    this.root.updateWorldMatrix(true, false);
  }

  /**
   * A light preset picked while the venue is on (lightPresets.ts): the light it puts back when it goes is that one,
   * not the one it came on over.
   */
  lightChanged() {
    if (this.savedLight) this.savedLight = LIGHT_GLOBALS.map((k) => (toonGlobals[k].value as THREE.Vector4).clone());
  }

  /** The venue drawn: shown, with its model in. */
  get venueShown(): boolean {
    return !!this.venue?.visible;
  }

  /** The venue is loading (the page shows a spinner on its tile). */
  get venueLoading(): boolean {
    return !!this.venue && !this.venue.ready;
  }

  /** Whether a live has the stream's camera (the switcher's track), and song cameras of its own. */
  static cameras(index: LiveIndex): { stream: boolean; song: boolean } {
    // (a live with song cameras and no switcher track: its stream camera would be the song's, offered once as that)
    return { stream: !!index.camera, song: OnAirCamera.songCameras(index) };
  }

  /**
   * The venue of `live` behind the members (null: none). One at a time: another live's, or none, frees the last one
   * whole (its model, textures, crowd, screens and bloom targets), and the light globals go back.
   */
  setVenue(live: LiveInfo | null) {
    if (live === this.venueLive) return;
    this.dropVenue();
    if (!live?.index.stage) return;
    this.venueLive = live;
    this.savedLight = LIGHT_GLOBALS.map((k) => (toonGlobals[k].value as THREE.Vector4).clone());
    this.follow();
    this.venue = this.makeVenue(live.index, assetUrl(`/assets/live/${live.id}`), this.root);
    this.venue.movingLights = QUALITY.movingLights;
    this.venue.crowd = QUALITY.crowd;
    this.venue.show(true);
  }

  /**
   * A venue under `parent`, with what it needs from the character viewer's stage; without a live (`liveBase` null) a
   * still one, the model alone (STILL: a room).
   */
  makeVenue(index: LiveIndex, liveBase: string | null, parent: THREE.Object3D, hooks: Pick<VenueHost, "loaded" | "settled"> = {}): LiveVenue {
    const h = this.host;
    const parts: VenueParts = liveBase ? ALL_PARTS : STILL;
    return new LiveVenue({
      ...hooks,
      renderer: h.renderer, parent, scene: h.scene, loader: h.loader, cameras: [h.camera],
      invalidate: () => h.invalidate(),
      warm: (root) => warmUp(h.renderer, root, h.camera, h.scene),
      applyAvatarTrack: (track, values) => this.applyAvatarTrack(track, values),
      memberMeshes: () => this.memberMeshes(),
      bone: (cid, bone, t) => this.bone(cid, bone, t),
    }, index, assetUrl("/assets/live"), liveBase, parts);
  }

  private dropVenue() {
    if (!this.venue) return;
    this.venue.release();
    this.venue = null;
    this.venueLive = null;
    this.writer.reset();
    if (this.savedLight) LIGHT_GLOBALS.forEach((k, i) => (toonGlobals[k].value as THREE.Vector4).copy(this.savedLight![i]));
    this.savedLight = null;
    this.bloomPass?.dispose();
    this.bloomPass = null;
    this.host.invalidate();
  }

  /** The stream's camera of `live` (null: none), loaded once per live. */
  setCameraLive(live: LiveInfo | null) {
    if (live === this.onAirLive) return;
    this.onAirLive = live;
    this.onAir = live && OnAirCamera.offered(live.index)
      ? new OnAirCamera(live.index, assetUrl(`/assets/live/${live.id}`), () => this.host.invalidate())
      : null;
  }

  dispose() {
    this.dropVenue();
    this.setCameraLive(null);
    this.root.removeFromParent();
  }

  /**
   * The venue at video time v, once the members are posed: the avatar tracks go back and are written again, the
   * venue's lighting, lights, screens and effects step. True where another frame is needed.
   */
  update(v: number, opts: { playing: boolean; rate: number; dt: number }): boolean {
    this.now = v;
    this.writer.reset();
    if (!this.venue) return false;
    this.follow();
    for (const d of this.host.dancers()) {
      if (this.occluders.has(d.model)) continue;
      markOccluder(d.model); // she hides the lens flares behind her (dmxRender.ts)
      this.occluders.add(d.model);
    }
    return this.venue.update(v, { ...opts, camera: this.host.camera });
  }

  /** The venue's screens show the frame for video time v (an offline clip waits for them; true without). */
  screensReady(v: number): boolean {
    return this.venue?.screensReady(v) ?? true;
  }

  /** After the camera has moved: the crowd's LODs. */
  afterCamera(v: number) {
    this.venue?.updateCrowd(v, this.host.camera);
  }

  /**
   * The stream's camera at video time v (Unity space of the live's stage), or null to hold the last view. `song`:
   * the song's own camera alone.
   */
  cameraPose(v: number, song: boolean): CameraPose | null {
    this.now = v;
    return this.onAir?.ready ? this.onAir.pose(v, this.env, song) : null;
  }

  /** Point a camera like a Unity camera pose in the live's stage space (the ground's frame), as LiveStage.applyCameraPose. */
  applyPose(pose: CameraPose, camera: THREE.PerspectiveCamera) {
    this.follow();
    const m = this.root.matrixWorld;
    const pos = new THREE.Vector3(...toGltfT(pose.position)).applyMatrix4(m);
    const fwd = new THREE.Vector3(...toGltfT(qrot(pose.rotation, [0, 0, 1]))).transformDirection(m);
    const up = new THREE.Vector3(...toGltfT(qrot(pose.rotation, [0, 1, 0]))).transformDirection(m);
    camera.position.copy(pos);
    camera.up.copy(up);
    camera.lookAt(pos.add(fwd));
    if (camera.fov !== pose.fov) {
      camera.fov = pose.fov;
      camera.updateProjectionMatrix();
    }
  }

  /**
   * Draw the scene with the venue's particles, moving lights and bloom (LiveStage.render's order). `bloom` false: a
   * picture drawn in tiles, whose edges the bloom would seam (LiveStage's suppressBloom). `into`: a target to draw into
   * instead of the canvas (the campus walk's depth of field after it: drawn into, it returns the scene pass's depth, the
   * target's own or the bloom's).
   */
  render(camera: THREE.PerspectiveCamera, bloom: boolean, still: LiveVenue | null = null, into: THREE.WebGLRenderTarget | null = null): THREE.DepthTexture | null {
    const { renderer, scene } = this.host;
    const v = this.venue ?? still;
    const size = renderer.getSize(new THREE.Vector2());
    camera.updateMatrixWorld();
    v?.drawParticles(camera);
    this.viewport.set(0, 0, size.x, size.y);
    // the world matrices once, before the moving lights read them (beforeRender: the gobos' and beams' object space;
    // else a frame old while a head pans, #441), then the renderer's own update is off for the frame's passes, as in
    // LiveStage.render
    scene.updateMatrixWorld(true); // forced: the matrixAutoUpdate-off holders (VLB, items) too, whatever the scene's own flag
    const matrixAuto = scene.matrixWorldAutoUpdate;
    scene.matrixWorldAutoUpdate = false;
    const before = renderer.getRenderTarget();
    try {
      v?.beforeRender(renderer, scene, camera, this.viewport);
      if (into) renderer.setRenderTarget(into);
      if (bloom && QUALITY.bloom && this.bloomSupported && v?.bloom) {
        this.bloomTarget ??= InspixBloom.target(renderer);
        this.bloomPass ??= new InspixBloom(this.bloomTarget);
        // (kept once asked for, till the bloom's freed: a talk turns its depth of field on and off line by line)
        if (into) this.bloomPass.useDepth(true);
        this.bloomPass.render(renderer, scene, camera, size.x, size.y);
        return into ? this.bloomPass.depthTexture : null;
      }
      renderer.render(scene, camera);
      return into ? into.depthTexture : null;
    } finally {
      if (into) renderer.setRenderTarget(before);
      scene.matrixWorldAutoUpdate = matrixAuto;
    }
  }

  /** Whether render() would draw through the bloom's targets (the live's venue, else `still`, has a bloom volume). */
  blooms(still: LiveVenue | null): boolean {
    return !!(this.venue ?? still)?.bloom;
  }

  /** No venue drawn: the bloom's HDR targets go (about 100 MB at a 2x 1280 x 800 canvas), as LiveStage frees them unused. */
  releaseBloom() {
    this.bloomPass?.dispose();
    this.bloomPass = null;
  }

  /** The members' CharacterLighting: an avatar track's values on the members dancing those parts, less the shadow steps. */
  private applyAvatarTrack(track: RendererTrack, values: AvatarValues) {
    const ids = track.characters ?? [];
    if (!ids.length) return;
    let byModel = this.bindings.get(track);
    if (!byModel) this.bindings.set(track, (byModel = new Map()));
    for (const d of this.host.dancers()) {
      if (!ids.includes(d.performer) || !d.slots.length) continue;
      let b = byModel.get(d.model);
      if (!b) {
        const shadow = new Set<THREE.IUniform>();
        for (const slot of d.slots) for (const m of slot.materials) for (const k of SHADOW_UNIFORMS) if (m.uniforms[k]) shadow.add(m.uniforms[k]);
        b = bindAvatarTrack(track, d.slots).filter((x) => !shadow.has(x.u));
        byModel.set(d.model, b);
      }
      this.writer.apply(values, b);
    }
  }

  /** The members' drawn meshes (their costume looks, not the outline twins), for the projected light patterns. */
  private *memberMeshes(): Iterable<THREE.Mesh> {
    for (const d of this.host.dancers()) yield* d.meshes;
  }

  /** A world point in the live's stage space (Unity's): the ground's frame, mirrored in x. */
  private toStage(p: THREE.Vector3): Vec3 {
    this.follow();
    const g = this.root.worldToLocal(p.clone());
    return toGltfT([g.x, g.y, g.z]);
  }

  /** A member's HumanBodyBones bone at video time t in the stage's space (now: as posed; else her motion solved there). */
  private bone(cid: number, bone: number, t: number): Vec3 | null {
    const d = this.host.dancers().find((x) => x.performer === cid);
    const human = humanBoneName(bone);
    if (!d || human === null) return null;
    if (Math.abs(t - this.now) < 1e-6) {
      const p = d.boneNow(human);
      return p ? this.toStage(p) : null;
    }
    const local = d.boneAt(t, human);
    if (!local) return null;
    d.stand.updateMatrixWorld();
    return this.toStage(new THREE.Vector3(...toGltfT(local)).applyMatrix4(d.stand.matrixWorld));
  }

  /** A member's head and hips now in the stage's space, for the Target shots; null while she isn't drawn. */
  private focus(cid: number): FocusTarget | null {
    const d = this.host.dancers().find((x) => x.performer === cid);
    const head = d?.boneNow("Head");
    const hips = d?.boneNow("Hips");
    return head && hips ? { head: this.toStage(head), hips: this.toStage(hips) } : null;
  }
}
