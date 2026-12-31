/**
 * Three.js scene for the Fes×LIVE choreo viewer: the performers (liveCast.ts: one rig per member, posed every frame from
 * the decoded live motion) in the live's venue (liveVenue.ts), drawn through the viewer's cameras (free orbit, presets,
 * the stream's own camera, the fan cam, the Arena and Stand views, My camera), the mirror and the venue's bloom.
 */
import { type ChunkCacheStats } from "./chunkCache";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { KTX2Loader } from "three/examples/jsm/loaders/KTX2Loader.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { qrot, toGltfT, type Vec3 } from "./humanoid";
import { ChunkStore, type LiveIndex } from "./motion";
import { InspixBloom } from "./bloom";
import { LiveVenue } from "./liveVenue";
import { HEAD_TOP, LiveCast, PREROLL_SLICE_MS, type Member, type Rig } from "./liveCast";
import { LIGHT_GLOBALS, useLiveLighting } from "./memberToon";
import { setToonTime, toonGlobals } from "../engine/gameToonMaterial";
import type { CameraPose } from "./broadcastCamera";
import { IdolCamera, IdolCameraInput } from "./idolCamera";
import { OnAirCamera } from "./onAirCamera";
import { TimelineCameraPlayer, lookRotation, type TimelineCameraJson } from "./timelineCamera";
import { PathRecorder, type KeyClip } from "./myCamera";
import { FixedCamera, stageCameras, type FixedView } from "./fixedCamera";
import { borrowCanvas } from "./costumePreview";
import { LivePlayer } from "./player/player";
import { PLAIN_SPOT, findSpot, type PlayerSpot } from "./player/placement";
import { isTouch } from "./touch";

import { MEMBER_COLORS } from "./memberColors";
import { type PreviewModel } from "./costumeKit";
import { UPLOAD_BUDGET_MS, warmUp } from "../engine/gpuWarmup";
import { type Cast } from "./wardrobe";
export { MEMBER_COLORS };

export type CameraPreset = "front" | "back" | "left" | "right" | "top";


export interface StageDiagnostics {
  motion: ChunkCacheStats;
  lip: ChunkCacheStats;
  sub: ChunkCacheStats;
  /** Costume models loaded (lowMemory frees idle ones). */
  rigs: number;
  /**
   * Their textures' estimated GPU memory (MB). This, not the JS heap, is what runs a phone out of
   * memory: about 100–200 MB per costume as exported, and no browser reports GPU memory to pages.
   */
  textureMB: number;
  /** Largest costume texture side for new loads (0 = as exported). */
  textureCap: number;
  /** Costumes loaded with the game's ASTC textures (the rest as decoded RGBA). */
  astcRigs: number;
  rigsFreed: number;
  lowMemory: boolean;
  /** three.js resources uploaded to the GPU. */
  geometries: number;
  textures: number;
  drawCalls: number;
  canvas: string;
  venue: boolean;
  /** Venue renderers drawn by batches (venueBatch.ts), and how many batches. */
  venueBatched: { batched: number; batches: number };
  /** Venue materials not drawn because their shader isn't ported: shader -> material count. */
  venueHidden: Record<string, number>;
  /** cullMembers is on, and what it skipped in the last view drawn. */
  culled: { members: number; outlines: number } | null;
}

export { isTouch };
export type { BuiltModel, PreviewModel } from "./costumeKit";

/** frameMembers: room round the joints (m) for hair, a skirt and fingertips, and the share of the frame they fill. */
const FRAME_MARGIN = 0.12;
const FRAME_FILL = 0.9;
const TMP_V = new THREE.Vector3();

/** The viewer's own vertical field of view (the on-air camera brings the stream's). */
const DEFAULT_FOV = 32;
/** Reflection through the x = 0 plane. */
const MIRROR_X = new THREE.Matrix4().makeScale(-1, 1, 1);

export class LiveStage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(DEFAULT_FOV, 1, 0.05, 200);
  readonly controls: OrbitControls;
  /** The performers (liveCast.ts). */
  private readonly cast: LiveCast;
  get members() {
    return this.cast.members;
  }
  follow: number | null = null;
  /** Fan cam: the game's idol camera on `follow` (idolCamera.ts), instead of orbiting. */
  fanCamActive = false;
  /** The fan cam (the game's IdolTargetingCamera) and its gestures on the canvas. */
  private readonly idolCam = new IdolCamera();
  /** The venue's Arena and Stand views (fixedCamera.ts; null without its camera settings), and the one in use. */
  private readonly fixedCams: Record<FixedView, FixedCamera> | null;
  fixedView: FixedView | null = null;
  private idolInput: IdolCameraInput;
  /** Draw members in one flat colour each instead of their costume textures. */
  get plain() {
    return this.cast.plain;
  }
  set plain(on: boolean) {
    this.cast.plain = on;
  }
  /** Unit vector (three.js space) from the stage towards the audience: members face +z at MC lineups. */
  audience = new THREE.Vector3(0, 0, 1);
  /** Mirror the view left-right (a dance mirror). */
  mirror = false;
  /** The free camera glides on after a drag (OrbitControls damping); off, it stops where the pointer lets go. */
  set cameraGlide(on: boolean) {
    if (!on) {
      // a glide under way stops here: undamped, update() would apply all that's left of it in one frame
      const c = this.controls as unknown as { _sphericalDelta: THREE.Spherical; _panOffset: THREE.Vector3 };
      c._sphericalDelta.set(0, 0, 0);
      c._panOffset.set(0, 0, 0);
    }
    this.controls.enableDamping = on;
  }
  /** Time (s) of the last update. */
  time = 0;

  private loader = new GLTFLoader();
  private ktx2 = new KTX2Loader();
  /** Apply the packet's helper-bone transforms (toggle to compare). */
  get subBones() {
    return this.cast.subBones;
  }
  set subBones(on: boolean) {
    this.cast.subBones = on;
  }
  get cloth() {
    return this.cast.cloth;
  }
  set cloth(on: boolean) {
    this.cast.cloth = on;
  }
  /**
   * Viewer options that trade the game's detail for speed (LiveViewer's Quality presets).
   * movingLights: the moving lights in full, cones and string lights without the floor pools (no depth
   * pass), or off. faces: expressions, blinks and lip-sync for everyone, only for members
   * big enough on screen, or nobody (liveCast.ts faces).
   */
  movingLights: "full" | "beams" | "off" = "full";
  get faces() {
    return this.cast.faces;
  }
  set faces(f: "all" | "near" | "off") {
    this.cast.faces = f;
  }
  /**
   * Skip members outside a view (per view, so split and mirror keep theirs), and the outline pass of
   * members too small in it (LiveViewer's Light and Minimal).
   */
  get cullMembers() {
    return this.cast.cullMembers;
  }
  set cullMembers(on: boolean) {
    this.cast.cullMembers = on;
  }
  /**
   * Compile and upload a costume, the venue and props before they're first drawn (engine/gpuWarmup.ts), so
   * their first frame doesn't stall. Off only to compare (window.__liveStage.gpuWarmup).
   */
  gpuWarmup = true;
  /**
   * ms of warm-up texture uploads per frame. LiveViewer lifts it to Infinity while its loading cover is up:
   * nothing plays then, so spreading the uploads over frames would only make the load longer.
   */
  uploadBudgetMs = UPLOAD_BUDGET_MS;
  /** Members skipped in the last frame drawn, over its views: outside one, and without outlines (diagnostics). */
  get culled() {
    return this.cast.culled;
  }
  private resolution = 1;
  /** Placeholder floor and grid, hidden while the venue model is shown. */
  private floor: THREE.Mesh;
  private grid: THREE.GridHelper;
  private dmxViewport = new THREE.Vector4();
  /** The live's venue (liveVenue.ts): its model, lighting, moving lights, screens, effects and crowd. */
  private readonly v: LiveVenue;
  /** Show the venue (setStage). */
  private showStage = false;
  private disposed = false;
  private lastFrame = performance.now();
  /**
   * Render on demand: update(t) is the costly part (motion solve, faces, lighting tracks, DMX,
   * render), so the viewer only calls it while needsUpdate(t). That's every frame while playing;
   * while paused, only after something that changes the picture: a seek, the camera moving (orbit,
   * its damping glide, follow, fan-cam swing), a setting, or a load finishing.
   */
  private dirty = true;
  private drawnT = NaN;
  private drawnKey = "";
  /**
   * Draws the mirrored main view: the main camera's world matrix conjugated by the x mirror, looking
   * at the scene scaled by -1 in x. That gives the mirror image of the main view, and since every
   * object matrix is then mirrored, three flips triangle winding (culling, two-sided normals) itself.
   */
  private readonly mirrorCamera = new THREE.PerspectiveCamera();
  /**
   * The venue's bloom (bloom.ts), on while the venue is shown: its InspixBloomVolume lives in the
   * venue scene, and without it the game's volume stack has intensity 0 and the pass draws nothing.
   * Set false to compare. One per view (main, back).
   */
  bloom = true;
  private readonly bloomSupported: boolean;
  /** The bloom scene target's format and MSAA samples (InspixBloom.target). */
  private readonly bloomTarget: { samples: number; noAlpha: boolean };
  private bloomPass: InspixBloom | null = null;
  /** The clock as the viewer last saw it: the screens' video plays along (set before each update). */
  playback = { playing: false, rate: 1 };
  private showCrowd = true;
  /** Draw the crowd where the venue has one (the quality menu's choice). */
  get crowd() {
    return this.showCrowd;
  }
  set crowd(on: boolean) {
    if (on === this.showCrowd) return;
    this.showCrowd = on;
    this.invalidate(); // a paused frame redraws with or without it
  }
  /** Optional Photo Studio lighting override (direction in glTF space + RGB tint). */
  private photoLight: { dir: [number, number, number]; color: [number, number, number] } | null = null;
  /** When true, render() skips bloom even if enabled (multi-tile screenshots avoid tile-edge bloom seams). */
  private suppressBloom = false;
  private onAir = false;
  /** The stream's own camera (onAirCamera.ts: the switcher, its song cameras and Target shots), where the live has one. */
  private onAirCam: OnAirCamera | null = null;
  /**
   * My camera (myCamera.ts): the viewer plays the user's camera work, compiled into a song camera timeline and played
   * by its own TimelineCameraPlayer on video time. While recording, the free camera has the view and is sampled.
   */
  private myCam = false;
  private readonly myCamPlayer = new TimelineCameraPlayer(null, () => this.invalidate()); // never fetches
  private myCamRecorder: PathRecorder | null = null;
  /** A My camera clip set the view at the last update (so its fov goes back to the viewer's when none does). */
  private myCamShown = false;
  /**
   * Framing: paused, the visitor dragged the view, so it's theirs (to Add key or Update a key) until the clock moves
   * again (play, a seek), when the camera goes back to the work. The time it was taken at.
   */
  private myCamFreeAt: number | null = null;
  /** What the song cameras read from the stage: members' bones (LiveCast.boneWorldAt). */
  private boneLookup = (cid: number, bone: number, t: number) => this.cast.boneWorldAt(cid, bone, t);
  /** The player character ("otaku mode", player/): built on first use, null while off. */
  private player: LivePlayer | null = null;
  /** Where it stands in the venue (findSpot), worked out once the venue has loaded. */
  private venueSpot: PlayerSpot | null = null;
  /** A player view had the camera last frame (see playerViewChanged). */
  private playerViewWas = false;
  /** Drag-to-look in the player views (the site's pointer handlers). */
  private playerDrag: { id: number; x: number; y: number } | null = null;
  /** Exporting an MP4 (videoExport.ts): the player, which runs on wall-clock time, stays out of it. */
  offline = false;
  /** The venue's bounds when it is a room (see setCamera), and the last camera preset chosen. */
  private roomBox: THREE.Box3 | null = null;
  private lastPreset: CameraPreset = "front";
  /** The user orbited since the last preset (a room loading late then leaves the view alone). */
  private cameraTouched = false;
  /** The lip and helper-bone chunks (the cast's), which the capture tools read from the page with the motion's `store`
   *  (headless_live.mjs, render_costume_thumbs.mjs). */
  get lips() {
    return this.cast.lips;
  }
  get subs() {
    return this.cast.subs;
  }
  /** Load costumes only as needed and free idle ones (phones/tablets; liveCast.ts RIG_IDLE_MS). */
  get lowMemory() {
    return this.cast.lowMemory;
  }
  /** Costumes freed so far (lowMemory), for the debug overlay. */
  get freedRigs() {
    return this.cast.freedRigs;
  }
  /** Largest costume texture side (0 = as exported). */
  get textureCap() {
    return this.cast.textureCap;
  }
  /**
   * Load costumes' ASTC versions where the GPU has ASTC (CostumeKit.useAstc). `?astc=0` turns it off to compare.
   */
  get useAstc(): boolean {
    return this.cast.kit.useAstc;
  }
  set useAstc(on: boolean) {
    this.cast.kit.useAstc = on;
  }

  constructor(
    private container: HTMLElement,
    readonly store: ChunkStore,
    private index: LiveIndex,
    assetBase: string,
    liveBase: string,
  ) {
    const fixed = stageCameras(index.stage);
    this.fixedCams = fixed ? { arena: new FixedCamera(fixed.arena), stand: new FixedCamera(fixed.stand) } : null;
    if (OnAirCamera.offered(index)) this.onAirCam = new OnAirCamera(index, liveBase, () => this.invalidate());
    // No alpha in the frame, as in the game: the Fes view renders into B10G11R11_UFloatPack32 targets
    // (docs/live-viewer.md, Bloom), so the alpha its opaque shaders write (the crowd's atlas alpha, outline edges)
    // is dropped and blending that reads the destination alpha gets 1. three.js asks for an alpha canvas whatever
    // its `alpha` option says (r170, still in r187), which showed the page through those pixels, so the context is
    // made here with alpha: false and otherwise three's attributes; the bloom's scene target has no alpha either where
    // the driver allows (bloom.ts)
    const canvas = document.createElement("canvas");
    canvas.addEventListener("webglcontextcreationerror", (e) => console.warn("[live] WebGL:", (e as WebGLContextEvent).statusMessage), { once: true });
    const context = canvas.getContext("webgl2", {
      alpha: false, depth: true, antialias: true,
      stencil: true, // the game's toon materials use it (brows and eyes show through the fringe)
      preserveDrawingBuffer: false, powerPreference: "default", failIfMajorPerformanceCaveat: false,
    });
    if (!context) throw new Error("Error creating WebGL context."); // what three throws when it can't make one
    this.renderer = new THREE.WebGLRenderer({ canvas, context });
    // a lost context back (phones short of memory, #436): three rebuilds its programs and textures, but a paused view
    // draws only on a change, and the targets the venue draws once and keeps come back empty
    canvas.addEventListener("webglcontextrestored", this.contextRestored);
    useLiveLighting();
    this.renderer.setPixelRatio(this.pixelRatio());
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // the ASTC costumes are raw-format KTX2 (no Basis transcoder needed)
    this.loader.setKTX2Loader(this.ktx2.detectSupport(this.renderer));
    this.v = new LiveVenue({
      renderer: this.renderer, parent: this.scene, scene: this.scene, loader: this.loader,
      cameras: [this.camera, this.mirrorCamera],
      invalidate: () => this.invalidate(),
      warm: (root) => this.warm(root),
      applyAvatarTrack: (track, values) => this.cast.applyAvatarTrack(track, values),
      memberMeshes: () => this.cast.memberMeshes(),
      bone: (cid, bone, t) => this.cast.boneWorldAt(cid, bone, t),
      loaded: (venue) => {
        this.venueSpot = null; // the player's spot, found on the venue's meshes when needed
        // a room (the With×MEETS venues, a few metres across) bounds the camera presets
        const box = new THREE.Box3().setFromObject(venue);
        const size = box.getSize(new THREE.Vector3());
        if (size.x < 20 && size.z < 20) {
          this.roomBox = box;
          // re-frame the preset inside the room, unless the view was taken over meanwhile (the stream's
          // camera, following a member, or the user orbiting)
          if (!this.onAir && this.follow === null && !this.cameraTouched) this.setCamera(this.lastPreset);
        }
      },
      settled: () => this.applyStage(),
    }, index, assetBase, liveBase);
    this.bloomSupported = InspixBloom.supported(this.renderer);
    this.bloomTarget = this.bloomSupported ? InspixBloom.target(this.renderer) : { samples: 0, noAlpha: false }; // once, while the context is new
    this.mirrorCamera.matrixAutoUpdate = false;
    this.mirrorCamera.matrixWorldAutoUpdate = false;
    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.display = "block";
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    // the idol camera's gestures drive it or the Arena / Stand view; neither while the costume picker has the canvas
    this.idolInput = new IdolCameraInput(
      this.renderer.domElement,
      () => (this.lent ? null : this.fanCamActive ? this.idolCam : this.fixedView ? (this.fixedCams?.[this.fixedView] ?? null) : null),
      () => this.invalidate(),
    );
    this.controls.enableDamping = true;
    this.controls.target.set(0, 1.0, 0);
    this.controls.addEventListener("change", () => this.invalidate());
    this.controls.addEventListener("start", () => {
      this.cameraTouched = true; // the user grabbed the view
      if (this.myCam && !this.myCamRecorder && !this.playback.playing) {
        this.myCamFreeAt = this.time; // My camera: framing
        this.camera.up.set(0, 1, 0); // orbit about world up, as the free camera does (a pose's tilted up would roll it)
      }
    });
    this.renderer.domElement.addEventListener("pointerdown", this.onPlayerPointerDown);
    window.addEventListener("pointermove", this.onPlayerPointerMove);
    window.addEventListener("pointerup", this.onPlayerPointerUp);
    window.addEventListener("pointercancel", this.onPlayerPointerUp);

    this.scene.background = new THREE.Color("#10131b");
    // Scene lights for the plain look and costumes exported without their Unity materials; the
    // game's toon materials take ChLight (and no ambient) from memberToon.ts instead.
    this.scene.add(new THREE.HemisphereLight("#ffffff", "#2a2f3d", 1.4));
    const sun = new THREE.DirectionalLight("#ffffff", 1.6);
    sun.position.set(3, 8, 6);
    this.scene.add(sun);
    this.floor = new THREE.Mesh(new THREE.CircleGeometry(14, 64), new THREE.MeshBasicMaterial({ color: "#1b2030" }));
    this.floor.rotation.x = -Math.PI / 2;
    this.scene.add(this.floor);
    this.grid = new THREE.GridHelper(28, 28, "#3a4258", "#262c3c");
    (this.grid.material as THREE.Material).transparent = true;
    (this.grid.material as THREE.Material).opacity = 0.6;
    this.scene.add(this.grid);

    this.cast = new LiveCast({
      renderer: this.renderer, parent: this.scene, scene: this.scene, loader: this.loader, camera: this.camera,
      frameCamera: () => {
        this.layout();
        this.camera.updateMatrixWorld();
        return this.camera;
      },
      invalidate: () => this.invalidate(),
      warm: (root) => this.warm(root),
      gobos: () => this.v.gobos,
    }, store, index, assetBase, liveBase);
    this.resize();
    this.setCamera("front");
  }

  private contextRestored = () => {
    this.v.contextRestored();
    this.invalidate();
  };

  dispose() {
    this.renderer.domElement.removeEventListener("pointerdown", this.onPlayerPointerDown);
    window.removeEventListener("pointermove", this.onPlayerPointerMove);
    window.removeEventListener("pointerup", this.onPlayerPointerUp);
    window.removeEventListener("pointercancel", this.onPlayerPointerUp);
    this.player?.dispose();
    this.renderer.domElement.removeEventListener("webglcontextrestored", this.contextRestored);
    this.v.dispose();
    this.idolInput.dispose();
    this.disposed = true;
    this.controls.dispose();
    this.bloomPass?.dispose();
    this.cast.dispose();
    this.ktx2.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  private pixelRatio(): number {
    return Math.min(window.devicePixelRatio, 2) * this.resolution;
  }

  /** Render at a fraction of the screen's resolution (1 = full). */
  setResolution(scale: number) {
    if (scale === this.resolution) return;
    this.resolution = scale;
    this.renderer.setPixelRatio(this.pixelRatio());
    this.resize();
  }

  resize() {
    if (this.lent) return; // the costume picker's preview has the canvas; release() resizes it back
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = "100%";
    this.renderer.domElement.style.height = "100%";
    this.layout();
    // setSize clears the canvas; redraw now so a capped frame rate doesn't show it blank
    if (!this.disposed && this.time) {
      this.cast.finishPrerolls();
      this.render();
    }
    this.invalidate();
  }

  /** The view in CSS pixels: the whole canvas. Sets the camera's aspect and projection (every frame). */
  private layout(): { w: number; h: number } {
    const { x: w, y: h } = this.renderer.getSize(new THREE.Vector2());
    if (!this.camera.view?.enabled) {
      this.camera.aspect = Math.max(1, w) / Math.max(1, h);
    }
    this.camera.updateProjectionMatrix();
    return { w, h };
  }

  /** Draw the current posed scene once without advancing time (screenshots, Photo Studio). */
  renderOnce(opts?: { suppressBloom?: boolean }) {
    const prev = this.suppressBloom;
    if (opts?.suppressBloom !== undefined) this.suppressBloom = opts.suppressBloom;
    try {
      this.cast.finishPrerolls();
      this.render();
    } finally {
      this.suppressBloom = prev;
    }
  }

  /** Current camera snapshot for Photo Studio bookmarks and restore. */
  getCameraSnapshot(): { position: [number, number, number]; target: [number, number, number]; fov: number } {
    return {
      position: this.camera.position.toArray() as [number, number, number],
      target: this.controls.target.toArray() as [number, number, number],
      fov: this.camera.fov,
    };
  }

  /** Recall a camera snapshot (hands control back to free orbit if onAir/fixed/fanCam/following were active). */
  setCameraSnapshot(snap: { position: [number, number, number]; target: [number, number, number]; fov: number }) {
    this.leavePlayerView();
    if (this.onAir) this.setOnAir(false);
    this.leaveMyCamera();
    if (this.fixedView) this.setFixedView(null);
    if (this.fanCamActive) this.fanCam(null);
    this.follow = null; // or following her would drag the shot back to her
    this.camera.position.set(snap.position[0], snap.position[1], snap.position[2]);
    this.controls.target.set(snap.target[0], snap.target[1], snap.target[2]);
    this.camera.up.set(0, 1, 0);
    this.camera.fov = snap.fov;
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.invalidate();
  }

  /**
   * Photo Studio's Subject: aim the free camera at members `cids` (every visible one when empty) as posed this frame,
   * looking from where it looks now and as close as fits them in `frame`, the part of the canvas the shot keeps (its
   * crop, as fractions of the width and height). False when none of them is drawn.
   */
  frameMembers(cids: number[], frame = { w: 1, h: 1 }): boolean {
    if (!(frame.w > 0 && frame.h > 0)) frame = { w: 1, h: 1 }; // a crop not measured yet
    const box = new THREE.Box3();
    for (const m of this.members.values()) {
      if (!m.visible || !m.present || !m.active?.model || !m.pose) continue;
      if (cids.length && !cids.includes(m.cid)) continue;
      this.cast.jointBox(m.active, m.pose, box);
    }
    if (box.isEmpty()) return false;
    box.max.y += HEAD_TOP;
    box.expandByScalar(FRAME_MARGIN);
    const center = box.getCenter(new THREE.Vector3());
    const forward = new THREE.Vector3().subVectors(this.controls.target, this.camera.position).normalize();
    const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0));
    if (right.lengthSq() < 1e-8) right.set(1, 0, 0); // looking straight down
    right.normalize();
    const up = new THREE.Vector3().crossVectors(right, forward);
    const tanV = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2) * frame.h * FRAME_FILL;
    const tanH = (tanV / frame.h) * this.camera.aspect * frame.w;
    // the distance from the centre that keeps every corner of the box inside the frame (a corner nearer the camera
    // than the centre needs more room)
    let dist = 0.5;
    for (let i = 0; i < 8; i++) {
      TMP_V.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(center);
      const depth = TMP_V.dot(forward);
      dist = Math.max(dist, Math.abs(TMP_V.dot(right)) / tanH - depth, Math.abs(TMP_V.dot(up)) / tanV - depth);
    }
    const position = center.clone().addScaledVector(forward, -dist);
    // backing off from a view that looks up would sink it under the floor: no lower than it is now, or 0.3 m
    position.y = Math.max(position.y, Math.min(this.camera.position.y, 0.3));
    const room = this.showStage && this.v.object ? this.roomBox : null;
    if (room) this.pullIntoRoom(position, center, room);
    this.setCameraSnapshot({ position: position.toArray(), target: center.toArray(), fov: this.camera.fov });
    return true;
  }

  /** Override toon main light direction & tint (Photo Studio presets); null restores live lighting. */
  setPhotoLighting(preset: { dir: [number, number, number]; color: [number, number, number] } | null) {
    this.photoLight = preset;
    this.invalidate();
  }

  /** Override eye gaze in Photo Studio ("recorded" restores live eye pose). */
  setPhotoGaze(mode: "recorded" | "camera" | "front", cid: number | null = null) {
    this.cast.setPhotoGaze(mode, cid);
  }

  /** Temporarily override one member's facial expression key (Photo Studio expression sheet). */
  setPhotoExpression(cid: number, key: string | null) {
    this.cast.setPhotoExpression(cid, key);
  }

  /** Visible members currently on stage, ordered by proximity to camera (for Photo Studio selectors). */
  getVisibleMembers(): { cid: number; name: string; hasFace: boolean; expressionKeys: string[] }[] {
    return this.cast.getVisibleMembers();
  }

  /** Draw the frame, mirrored left-right when `mirror` (through mirrorCamera and a mirrored scene). */
  private render() {
    const { w, h } = this.layout();
    const bloom = !this.suppressBloom && this.bloom && this.v.bloom && this.bloomSupported;
    if (!bloom && this.bloomPass) {
      // free the HDR targets (hundreds of MB at 4K) while unused
      this.bloomPass.dispose();
      this.bloomPass = null;
    }
    const draw = (cam: THREE.Camera) => {
      if (!bloom) return this.renderer.render(this.scene, cam);
      this.bloomPass ??= new InspixBloom(this.bloomTarget);
      this.bloomPass.render(this.renderer, this.scene, cam, w, h);
    };
    this.cast.culled = { members: 0, outlines: 0 };
    // the camera isn't in the scene: OrbitControls leaves its world matrix a frame old, which the pools'
    // depth (its redraw check and inverse view) would read
    this.camera.updateMatrixWorld();
    this.v.drawParticles(this.camera); // the particles face the camera as it is now
    this.renderer.setViewport(0, 0, w, h);
    this.cast.prepareView(this.camera); // in unmirrored stage space: the mirror is applied below
    this.dmxViewport.set(0, 0, w, h);
    // Every renderer.render() works out all the world matrices again (~7,400 nodes with the venue, ~0.8 ms),
    // and a frame has more than one (the pools' depth pass, one per cull side). Posing is done by now, so
    // work them out once here and let every pass reuse them.
    const lightPos = toonGlobals._MainLightPosition.value as THREE.Vector4;
    const lightCol = toonGlobals._MainLightColor.value as THREE.Vector4;
    const savedLightPos = this.photoLight ? lightPos.clone() : null;
    const savedLightCol = this.photoLight ? lightCol.clone() : null;
    if (this.photoLight) {
      const [lx, ly, lz] = this.photoLight.dir;
      const len = Math.hypot(lx, ly, lz) || 1;
      lightPos.set(lx / len, ly / len, lz / len, 0);
      lightCol.set(this.photoLight.color[0], this.photoLight.color[1], this.photoLight.color[2], 1);
    }
    this.scene.matrixWorldAutoUpdate = false;
    try {
      if (!this.mirror) {
        this.updateWorld();
        this.v.beforeRender(this.renderer, this.scene, this.camera, this.dmxViewport);
        draw(this.camera);
        return;
      }
      const mc = this.mirrorCamera;
      mc.fov = this.camera.fov;
      mc.near = this.camera.near;
      mc.far = this.camera.far;
      mc.aspect = this.camera.aspect;
      if (this.camera.view?.enabled) {
        const v = this.camera.view;
        mc.setViewOffset(v.fullWidth, v.fullHeight, v.fullWidth - v.width - v.offsetX, v.offsetY, v.width, v.height);
      } else {
        mc.clearViewOffset();
      }
      mc.updateProjectionMatrix();
      mc.matrixWorld.copy(MIRROR_X).multiply(this.camera.matrixWorld).multiply(MIRROR_X);
      mc.matrixWorldInverse.copy(mc.matrixWorld).invert();
      // the toon shaders' light direction is a uniform, so mirror it with the scene
      lightPos.x = -lightPos.x;
      this.scene.scale.x = -1;
      try {
        this.updateWorld(); // the mirrored draw (and the decals' object space) needs the mirrored matrices
        this.v.beforeRender(this.renderer, this.scene, mc, this.dmxViewport);
        draw(mc);
      } finally {
        this.scene.scale.x = 1;
        lightPos.x = -lightPos.x;
        this.updateWorld(true); // posing next frame reads world matrices, hidden ones' included
      }
    } finally {
      if (savedLightPos) lightPos.copy(savedLightPos);
      if (savedLightCol) lightCol.copy(savedLightCol);
      this.scene.matrixWorldAutoUpdate = true;
    }
  }

  /**
   * Work out the world matrices while render() has turned the renderer's own update off. That flag also
   * keeps scene.updateMatrixWorld() from recomputing the scene's own matrix (the mirror's scale): inside
   * render(), update the scene through this, never scene.updateMatrixWorld() directly.
   *
   * Hidden top-level objects aren't drawn, so their subtrees are skipped unless `all`: the costumes a member isn't
   * wearing, members off stage or out of view, the venue while it's off (3,601 of 9,092 nodes at BGP 47:32,
   * docs/choreo-viewer-performance.md, N). Their matrices are then as old as the last frame they were shown in:
   * whatever poses them works out the matrices it reads itself (the cloth, the items, getWorldQuaternion's chain
   * walks), and captureProbes refreshes the venue's.
   */
  private updateWorld(all = false) {
    const scene = this.scene;
    scene.updateMatrix();
    scene.matrixWorld.copy(scene.matrix);
    scene.matrixWorldNeedsUpdate = false;
    for (const c of scene.children) if (all || c.visible) c.updateMatrixWorld(true);
    this.v.worldUpdated(all);
  }

  /**
   * The player character on or off (player/: idol-live-house-simulator.ai.studio's otaku at the venue's front
   * row). Returns it, for the controls; turning it on hands the camera to its third-person view.
   */
  setPlayer(on: boolean): LivePlayer | null {
    if (on && !this.player) {
      this.player = new LivePlayer(this.scene);
      this.placePlayer();
    } else if (!on && this.player) {
      if (this.playerViewWas) this.exitPlayerView(true);
      this.player.dispose();
      this.player = null;
      this.playerDrag = null;
    }
    this.invalidate();
    return this.player;
  }

  get livePlayer(): LivePlayer | null {
    return this.player;
  }

  /** A player view (first person, third person, …) has the camera. */
  private get playerView(): boolean {
    return !!this.player?.cameraMode;
  }

  /** Stand the player at the venue's front row while the venue is shown, else on the plain floor. */
  private placePlayer() {
    if (!this.player) return;
    const venue = this.v.object;
    const shown = this.showStage && venue;
    if (shown && !this.venueSpot) this.venueSpot = findSpot(venue, this.v.meshes, this.index.stage);
    this.player.place(shown ? this.venueSpot! : PLAIN_SPOT);
  }

  /**
   * A player view taking the camera or giving it back: like the fan cam, it replaces orbiting, the stream's
   * camera and the Arena / Stand view; giving it back returns to the last preset.
   */
  private playerViewChanged(on: boolean) {
    this.playerViewWas = on;
    if (on) {
      this.leaveMyCamera(); // (My camera, beta)
      if (this.fanCamActive) {
        this.fanCamActive = false;
        this.follow = null;
      }
      this.fixedView = null;
      this.onAir = false;
      this.controls.enabled = false;
      this.idolInput.enabled = false;
      return;
    }
    this.exitPlayerView(true);
  }

  /**
   * A player view gives the camera back: its camera mode off, the camera's fov, up and rotation order reset, and
   * orbiting or the idol camera's input on for whichever camera has the view. `restore`: no other camera takes over
   * (the HUD's Viewer button, the player turned off), so the view goes back to the last preset.
   */
  private exitPlayerView(restore: boolean) {
    this.player?.state.setCameraMode(null);
    this.playerViewWas = false;
    this.playerDrag = null;
    this.camera.fov = DEFAULT_FOV;
    this.camera.up.set(0, 1, 0);
    this.camera.rotation.order = "XYZ";
    this.camera.updateProjectionMatrix();
    this.controls.enabled = !this.fanCamActive && !this.onAir && !this.fixedView;
    this.idolInput.enabled = this.fanCamActive || this.fixedView !== null;
    if (restore && !this.fanCamActive && !this.onAir && !this.fixedView) this.setCamera(this.lastPreset);
    this.invalidate();
  }

  /** Another camera chosen while a player view had it: the player view gives way. */
  private leavePlayerView() {
    if (this.player?.cameraMode || this.playerViewWas) this.exitPlayerView(false);
  }

  private onPlayerPointerDown = (e: PointerEvent) => {
    if (!this.playerView || this.lent || this.playerDrag) return;
    this.playerDrag = { id: e.pointerId, x: e.clientX, y: e.clientY };
  };
  private onPlayerPointerMove = (e: PointerEvent) => {
    const d = this.playerDrag;
    if (!d || e.pointerId !== d.id) return;
    this.player?.state.look(e.clientX - d.x, e.clientY - d.y);
    d.x = e.clientX;
    d.y = e.clientY;
    this.invalidate();
  };
  private onPlayerPointerUp = (e: PointerEvent) => {
    if (this.playerDrag?.id === e.pointerId) this.playerDrag = null;
  };

  /**
   * How lit the members are (1 = ChLight in full): a song's CharacterLighting track replaces the key light
   * with _KeyLightColor × _MainLightIntensity (_OverrideMainLightColor), read from a member's clothes. The
   * player dims with it. Tracks only apply with the venue shown.
   */
  private memberLightLevel(): number {
    if (!this.v.visible) return 1;
    for (const m of this.members.values()) {
      const slots = m.present ? m.active?.slots : undefined;
      const u = (slots?.find((s) => s.category === 2) ?? slots?.[0])?.materials[0]?.uniforms;
      if (!u) continue;
      if (!((u._OverrideMainLightColor?.value ?? 0) > 0.5)) return 1;
      const c = u._KeyLightColor?.value as { x?: number; y?: number; z?: number; r?: number; g?: number; b?: number } | undefined;
      if (!c) return 1;
      const [r, g, b] = [c.x ?? c.r ?? 1, c.y ?? c.g ?? 1, c.z ?? c.b ?? 1];
      return (0.2126 * r + 0.7152 * g + 0.0722 * b) * (u._MainLightIntensity?.value ?? 1);
    }
    return 1;
  }

  /**
   * Fan cam: the game's idol camera on one member (idolCamera.ts IdolCamera, the player's LiveCameraType 4):
   * 5 m audience-side of her head, trailing her, with the game's drag / right-drag / wheel gestures
   * instead of orbiting. null turns it off.
   */
  fanCam(cid: number | null) {
    if (cid !== null) this.leavePlayerView();
    if (cid !== null && this.fixedView) this.fixedView = null;
    if (cid !== null) this.leaveMyCamera();
    this.follow = cid;
    this.fanCamActive = cid !== null;
    this.idolCam.reset(); // SetTargetIdol / Enable: the default framing
    this.idolInput.enabled = this.fanCamActive || this.fixedView !== null;
    this.controls.enabled = !this.fanCamActive && !this.onAir && !this.fixedView;
    if (!this.fanCamActive) {
      this.camera.fov = DEFAULT_FOV;
      this.camera.up.set(0, 1, 0);
      this.camera.updateProjectionMatrix();
      this.setCamera(this.lastPreset);
    }
    this.invalidate();
  }

  /**
   * Members the game's cameras can focus on now (IsFocusableChecker: on stage, hips inside the focus area), nearest the
   * stage's centre line first: who My camera's moves offer first (the others wait in the wings in some lives).
   */
  focusableMembers(): number[] {
    return this.cast.focusableMembers();
  }

  /** The venue's fixed views the camera menu can offer: Arena and Stand, when its settings were exported. */
  get fixedViews(): FixedView[] {
    return this.fixedCams ? ["arena", "stand"] : [];
  }

  /**
   * The game's Arena view or Stand view (LiveCameraType 2 / 3, FesLiveFixedCamera): the venue's fixed camera,
   * reset to its default framing, which the idol camera's gestures turn, slide and zoom within its limits.
   * null hands the view back to the last preset.
   */
  setFixedView(view: FixedView | null) {
    if (view && !this.fixedCams) return;
    if (view) {
      this.leavePlayerView();
      if (this.onAir) this.setOnAir(false);
      this.leaveMyCamera();
      if (this.fanCamActive) {
        this.fanCamActive = false;
        this.follow = null;
      }
      this.fixedCams![view].reset(); // Enable → ResetToDefaultAngle
    }
    this.fixedView = view;
    this.idolInput.enabled = view !== null || this.fanCamActive;
    this.controls.enabled = !view && !this.fanCamActive && !this.onAir;
    if (!view) {
      this.camera.fov = DEFAULT_FOV;
      this.camera.up.set(0, 1, 0);
      this.camera.updateProjectionMatrix();
      this.setCamera(this.lastPreset);
    }
    this.invalidate();
  }

  /** The camera preset last chosen (what on air and the Arena / Stand view hand the view back to). */
  get preset(): CameraPreset {
    return this.lastPreset;
  }

  /** Pull camera position `pos` in along its line to `target` until it's inside the With×MEETS room's walls and ceiling. */
  private pullIntoRoom(pos: THREE.Vector3, target: THREE.Vector3, room: THREE.Box3) {
    const d = pos.clone().sub(target);
    let k = 1;
    for (const ax of ["x", "y", "z"] as const) {
      const lim = d[ax] > 0 ? room.max[ax] - 0.3 - target[ax] : room.min[ax] + 0.3 - target[ax];
      if (Math.abs(d[ax]) > 1e-6 && d[ax] * lim >= 0) k = Math.min(k, lim / d[ax]);
    }
    pos.copy(target).addScaledVector(d, Math.max(0.01, k)); // a floor only against a degenerate box
  }

  setCamera(preset: CameraPreset) {
    this.leavePlayerView(); // a preset takes the view back from the player's camera
    if (this.fixedView) {
      // a preset takes the view back from the Arena / Stand camera
      this.fixedView = null;
      this.idolInput.enabled = this.fanCamActive;
      this.controls.enabled = !this.fanCamActive && !this.onAir;
      this.camera.fov = DEFAULT_FOV;
      this.camera.up.set(0, 1, 0);
      this.camera.updateProjectionMatrix();
    }
    if (this.onAir) this.setOnAir(false); // a preset takes the view back from the stream's camera
    this.leaveMyCamera(); // and from My camera
    this.lastPreset = preset;
    this.cameraTouched = false;
    const target = new THREE.Vector3(0, 1.0, 0);
    const a = this.audience.clone().setY(0).normalize();
    const side = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), a);
    const pos = {
      front: a.clone().multiplyScalar(12).add(new THREE.Vector3(0, 1.4, 0)),
      back: a.clone().multiplyScalar(-12).add(new THREE.Vector3(0, 1.8, 0)),
      left: side.clone().multiplyScalar(-11).add(new THREE.Vector3(0, 1.4, 0)),
      right: side.clone().multiplyScalar(11).add(new THREE.Vector3(0, 1.4, 0)),
      top: a.clone().multiplyScalar(0.01).add(new THREE.Vector3(0, 16, 0)),
    }[preset];
    if (this.follow !== null) {
      const m = this.members.get(this.follow);
      if (m) {
        target.set(m.hips.x, 1.0, m.hips.z);
        pos.multiplyScalar(0.45).add(new THREE.Vector3(m.hips.x, 0.3, m.hips.z));
      }
    }
    // a With×MEETS room: the front view is the director's fixed camera from the stream (where the
    // broadcast watched from); the other views stay inside the walls and under the ceiling (the
    // concert distances are outside them), pulling the camera in along its line to the target
    const room = this.showStage && this.v.object ? this.roomBox : null;
    const fixed = this.index.cameras?.[0];
    if (room && fixed && preset === "front" && this.follow === null) {
      const [ex, ey] = fixed.euler.map(THREE.MathUtils.degToRad);
      const fwd = toGltfT([Math.sin(ey) * Math.cos(ex), -Math.sin(ex), Math.cos(ey) * Math.cos(ex)]);
      pos.fromArray(toGltfT(fixed.position));
      target.copy(pos).addScaledVector(new THREE.Vector3(...fwd), Math.max(1, Math.abs(pos.z)));
    } else if (room) {
      this.pullIntoRoom(pos, target, room);
    }
    this.camera.position.copy(pos);
    this.controls.target.copy(target);
    this.controls.update();
  }

  /** Character ids on stage at the last update. */
  onStageMembers(): Set<number> {
    return this.cast.onStageMembers();
  }

  /**
   * Where member cid's hips are at time t (three.js world space, same placement as update), for
   * looking ahead of the playhead. False while she's off stage, that motion chunk isn't loaded or
   * her costume's avatar (with its humanScale) hasn't arrived.
   */
  positionAt(cid: number, t: number, out: THREE.Vector3): boolean {
    return this.cast.positionAt(cid, t, out);
  }

  /**
   * Override slots' costumes and motion sources (wardrobe.ts). A costume replaces every recorded period
   * (keeping each period's spawn root); a source drives the slot with another performer's recording.
   * Rigs of costumes no longer worn stay cached (lowMemory frees them as usual).
   */
  setCast(cast: Cast) {
    this.cast.setCast(cast);
  }

  /** Project Sekai stand-ins by character id (`?pjsk=1023:07airi`): the story reader's cast swap (castSwap.ts) on a
   * member, her own rig kept hidden and posed, its pose and face copied onto the stand-in every frame. */
  setPjskCast(cast: Record<number, string>) {
    this.cast.setPjskCast(cast);
  }

  /** The costume a member wears in the recording at the time last drawn (the picker's "As recorded"). */
  recordedCostume(cid: number): string | null {
    return this.cast.recordedCostume(cid);
  }

  /** Compile `root`'s programs and upload its textures before it's first drawn (gpuWarmup). */
  private warm(root: THREE.Object3D): Promise<void> {
    if (!this.gpuWarmup) return Promise.resolve();
    return warmUp(this.renderer, root, this.camera, this.scene, { stop: () => this.disposed, budgetMs: () => this.uploadBudgetMs });
  }

  /**
   * A worn key's model for the costume picker's preview (costumePreview.ts), built like a stage rig (game looks,
   * grafted head) but not in the stage's scene, with its costume look on. `free` releases what only it uses.
   */
  previewModel(key: string): Promise<PreviewModel | null> {
    return this.cast.previewModel(key);
  }

  /** The costume picker's preview has the renderer (lendRenderer): the stage neither draws nor takes input. */
  private lent = false;

  /**
   * Lend the renderer, canvas and all, to the costume picker's preview (costumePreview.ts), like the game's
   * render studio drawing into the same GPU: costumes already on stage are drawn from the textures they have
   * uploaded instead of a second WebGL context holding copies. The canvas moves into `container`; the stage
   * stops drawing and taking gestures until release() puts it back. The modal covers the stage meanwhile.
   */
  lendRenderer(container: HTMLElement): { renderer: THREE.WebGLRenderer; release: () => void } {
    this.lent = true;
    const controls = this.controls.enabled;
    this.controls.enabled = false;
    // full resolution for one small figure, under the venue's base light (the songs' light tracks set their own)
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    const light = LIGHT_GLOBALS.map((k) => (toonGlobals[k].value as THREE.Vector4).clone());
    useLiveLighting();
    const putBack = borrowCanvas(this.renderer.domElement, container, this.container);
    return {
      renderer: this.renderer,
      release: () => {
        if (!this.lent) return;
        this.lent = false;
        if (this.disposed) return; // dispose() took the canvas out; don't put a dead one back
        this.controls.enabled = controls; // off while fan cam or on air drives the camera
        LIGHT_GLOBALS.forEach((k, i) => (toonGlobals[k].value as THREE.Vector4).copy(light[i]));
        this.renderer.setPixelRatio(this.pixelRatio());
        putBack();
        this.renderer.setScissorTest(false);
        this.renderer.autoClear = true;
        this.resize();
      },
    };
  }

  /**
   * Show or hide the venue model (live/stage/<index.stage>.glb), downloading it on first show. It
   * is exported in the same game space as the members, so it goes in at the origin.
   */
  setStage(show: boolean) {
    this.showStage = show;
    this.v.show(show);
    this.applyStage();
  }

  /** Nothing of the venue left to wait for: it's off, the live has none, or it and its lighting have loaded (or failed). */
  get stageReady(): boolean {
    return this.v.ready;
  }

  /** The venue model is shown but still downloading. */
  get stageLoading(): boolean {
    return this.v.loading;
  }

  private applyStage() {
    this.invalidate();
    const shown = this.showStage && !!this.v.object;
    this.floor.visible = !shown;
    this.grid.visible = !shown;
    this.placePlayer();
  }

  /**
   * A concert whose song and MC timelines aren't in any dump (it lists timelines, but no renderers.json exists): the
   * venue keeps its materials' own values. Not set for rooms (With×MEETS lists no timelines: the game lit them with
   * their lightmaps alone) or when the download failed for another reason.
   */
  get lightingMissing(): boolean {
    return this.v.lightingMissing;
  }
  /**
   * The concert has lighting, but some segments' timelines aren't in any dump: they play another hall stage's
   * version (`standIn`) or the export's `fallback` house lights, or stay unlit.
   */
  get lightingPartial(): boolean {
    return this.v.lightingPartial;
  }

  /** Offline export: the screens show the frame for t (true without screens). */
  screensReady(t: number): boolean {
    return this.v.screensReady(t);
  }

  /** The DMX engine and renderer, for debugging in devtools (window.__liveStage.lights). */
  get lights() {
    return this.v.lights;
  }

  /**
   * Preload costumes in priority order: first the active costumes of members on stage at `t0`,
   * then remaining costumes two at a time in the background (liveCast.ts preload).
   */
  preload(t0 = 0) {
    this.cast.preload(t0);
  }

  setVisible(cid: number, visible: boolean) {
    this.cast.setVisible(cid, visible);
  }

  /** Whether some costume's textures are still waiting for their top mip level (the thumbnail driver waits for them). */
  topMipsPending(): boolean {
    return this.cast.topMipsPending();
  }

  /** Costumes whose model is still downloading or being set up (Auto quality waits these out). */
  rigsLoading(): number {
    return this.cast.rigsLoading();
  }

  /** Memory and load counters for the debug overlay and the crash detector (diagnostics.ts). */
  diagnostics(): StageDiagnostics {
    const c = this.cast.diagnostics();
    const mem = this.renderer.info.memory;
    const canvas = this.renderer.domElement;
    return {
      motion: c.motion,
      lip: c.lip,
      sub: c.sub,
      rigs: c.rigs,
      textureMB: c.textureMB,
      astcRigs: c.astcRigs,
      textureCap: c.textureCap,
      rigsFreed: c.rigsFreed,
      lowMemory: c.lowMemory,
      geometries: mem.geometries,
      textures: mem.textures,
      drawCalls: this.renderer.info.render.calls,
      canvas: `${canvas.width}×${canvas.height}`,
      venue: this.showStage,
      venueBatched: this.v.batched,
      venueHidden: this.v.hidden,
      culled: c.culled,
    };
  }

  loadedModels(): { loaded: number; total: number; missing: number } {
    return this.cast.loadedModels();
  }

  /** Names of visible on-stage members at time `t` whose 3D costume GLB is still loading. */
  pendingStageModels(t: number): string[] {
    return this.cast.pendingStageModels(t);
  }

  /**
   * Scrub LOD: the timeline is being dragged (call on each of the drag's seeks). For SCRUB_HOLD_MS after, the cloth
   * isn't simulated (liveCast.ts scrubbed).
   */
  scrubbed() {
    this.cast.scrubbed();
  }

  /** Whether a paused landing's cloth is still being run in (PREROLL_S) as of the last frame: capture tools wait for it. */
  clothSettling(): boolean {
    return this.cast.clothSettling();
  }

  /** Something changed that update(t) would draw differently: a load finished, a setting moved. */
  invalidate() {
    this.dirty = true;
  }

  /**
   * The lips and helper bones at t have arrived (or don't exist), the costumes on stage have their textures' top
   * mip level (deferredMip0.ts), and On air, the stream's camera files at t (OnAirCamera.loaded, #913): what an
   * offline render (Export MP4, live_capture.mjs) waits for besides motion.
   */
  timedReady(t: number): boolean {
    return this.cast.timedReady(t) && (!this.onAir || !this.onAirCam || this.onAirCam.loaded(t));
  }

  /**
   * The cast's, for the tools that call them from the page: costume_thumbs_driver.js frees each costume it drew,
   * headless_live.mjs waits for the full-size textures (topMipsOnStage), recon_render_page.js draws a view.
   */
  unloadRig(m: Member, costume: string, rig: Rig) {
    this.cast.unloadRig(m, costume, rig);
  }
  topMipsOnStage(): boolean {
    return this.cast.topMipsOnStage();
  }
  prepareView(cam: THREE.PerspectiveCamera) {
    this.cast.prepareView(cam);
  }

  /** Whether update(t) would draw a different frame from the last one (see `dirty`). */
  needsUpdate(t: number): boolean {
    // the stores retry a failed chunk on a later prefetch, and while idle update() doesn't run
    this.cast.prefetch(t);
    if (this.onAir) this.onAirCam?.prefetch(t);
    if (this.lent) return false;
    // (a paused landing's cloth runs on out of view: prerollCloth)
    return this.dirty || this.cast.prerollRunning || t !== this.drawnT || this.settingsKey() !== this.drawnKey;
  }

  /**
   * The settings the viewer assigns directly, and the chunk stores' load counters: a change in any
   * of them means the next update(t) draws something new.
   */
  private settingsKey(): string {
    return [
      this.plain, this.mirror, this.follow, this.fanCamActive,
      this.subBones, this.cloth, this.movingLights, this.faces, this.bloom, this.cullMembers,
      ...this.cast.versions,
    ].join();
  }

  /** Pose everyone for time t and render. */
  update(t: number, stepDt?: number) {
    if (this.disposed || this.lent) return;
    const cast = this.cast;
    if (cast.lowMemory) cast.sweepRigs(t);
    // a paused landing's cloth run at this time (LiveCast.prerollCloth)
    const landed = t === cast.prerollT && stepDt === undefined && !this.playback.playing && cast.cloth && performance.now() >= cast.scrubUntil;
    let sliced = false;
    if (cast.prerollHeld && landed) {
      // one in view still to finish: only its next slice, the frame held till it's done
      if (!cast.prerollCloth(cast.prerolling)) {
        this.dirty = true;
        return;
      }
      sliced = true;
    } else if (cast.prerollRunning && landed && !this.dirty && this.settingsKey() === this.drawnKey) {
      // only those out of view left, and nothing else to draw: their slices, no frame (they aren't in it)
      cast.prerollCloth(cast.prerolling);
      return;
    }
    cast.prerollHeld = false;
    // before the work, so anything it sets off (controls' change, a load) asks for the next frame
    this.dirty = false;
    this.drawnT = t;
    this.drawnKey = this.settingsKey();
    this.time = t;
    setToonTime(t); // _TimeParameters: the eye highlights' shimmer runs on the show's clock
    const { prerolls, scrubbing } = cast.pose(t, { stepDt, playing: this.playback.playing });
    const now = performance.now();
    // after an idle stretch (nothing redrawn while paused) step one frame, not the whole gap
    const gap = (now - this.lastFrame) / 1000;
    const dt = stepDt !== undefined ? stepDt : (gap > 0.25 ? 1 / 60 : Math.min(0.1, gap));
    this.lastFrame = now;
    this.v.movingLights = this.movingLights;
    this.v.crowd = this.crowd;
    this.v.plain = this.plain;
    // offline export steps frame by frame (stepDt): the screens' video seeks, it doesn't play
    if (this.v.update(t, { playing: this.playback.playing && stepDt === undefined, rate: this.playback.rate, dt, camera: this.camera })) {
      this.dirty = true;
    }
    if (this.player) {
      this.player.group.visible = !this.offline;
      if (!this.offline) this.player.update(dt, this.memberLightLevel());
      this.dirty = true; // it keeps moving (the beat, its eased values), paused or not
      // an MP4 export keeps a player view's camera (the player itself is hidden and holds still meanwhile)
      if (this.playerView !== this.playerViewWas) this.playerViewChanged(this.playerView);
    }
    if (this.follow !== null && !this.fanCamActive && !this.fixedView && !this.playerViewWas) {
      const m = this.members.get(this.follow);
      if (m?.present) {
        const goal = new THREE.Vector3(m.hips.x, this.controls.target.y, m.hips.z);
        const delta = goal.sub(this.controls.target).multiplyScalar(0.15);
        this.controls.target.add(delta);
        this.camera.position.add(delta);
        // the camera eases towards her over many frames: keep drawing until it arrives (the controls'
        // change event stops below 1 mm of movement per frame)
        if (delta.lengthSq() > 1e-8) this.dirty = true;
      }
    }
    if (this.playerViewWas && this.player!.applyCamera(this.camera, dt)) {
      // the orbit target ahead of the camera: split view's back camera turns about it, and a preset hands over from it
      const fwd = this.camera.getWorldDirection(new THREE.Vector3());
      this.controls.target.copy(this.camera.position).addScaledVector(fwd, 3);
    } else if (this.fanCamActive && this.follow !== null) {
      const target = cast.focusTarget(this.follow);
      this.applyCameraPose(this.idolCam.step(target, t, dt));
      // the orbit target on her head, where orbiting starts when the fan cam hands the view back
      if (target) this.controls.target.set(-target.head[0], target.head[1], target.head[2]);
      if (this.idolCam.settling) this.dirty = true;
    } else if (this.fixedView && this.fixedCams) this.applyCameraPose(this.fixedCams[this.fixedView].pose());
    else if (this.onAir && this.onAirCam?.ready) this.applyBroadcastCamera(t);
    else if (this.myCam) this.applyMyCamera(t);
    else this.controls.update();
    cast.applyPhotoGazeOverride();
    this.v.updateCrowd(t, this.camera); // its LODs follow this frame's camera
    // a paused landing's cloth, those this frame's camera sees first: the frame waits for them (prerollCloth)
    if (prerolls.length && !scrubbing) {
      // (no second slice in a frame the held one above ran in)
      if (!cast.prerollCloth(prerolls, sliced ? 0 : PREROLL_SLICE_MS, true)) {
        cast.prerollHeld = true;
        this.dirty = true; // the rest next frame: the last frame drawn stays up till then
        return;
      }
    } else cast.prerollRunning = false;
    this.render();
  }

  /**
   * Follow the stream's own camera (camera.json: whichever camera its switcher had on air; see
   * broadcastCamera.ts). Orbiting is off meanwhile; setOnAir(false) or a preset hands the view back.
   */
  setOnAir(on: boolean) {
    if (on) this.leavePlayerView();
    if (on === this.onAir) return;
    if (on && this.fixedView) {
      this.fixedView = null;
      this.idolInput.enabled = this.fanCamActive;
    }
    if (on) this.leaveMyCamera();
    this.onAir = on;
    this.controls.enabled = !on;
    if (!on) {
      this.camera.fov = DEFAULT_FOV;
      this.camera.up.set(0, 1, 0);
      this.camera.updateProjectionMatrix();
      this.setCamera(this.lastPreset);
    }
    this.invalidate();
  }

  private applyBroadcastCamera(t: number) {
    const pose = this.onAirCam?.pose(t, { bone: this.boneLookup, focus: (cid) => this.cast.focusTarget(cid) });
    if (!pose) return; // a camera type camera.json doesn't have: hold the last view
    this.applyCameraPose(pose);
  }

  /** Whether My camera is the view (setMyCamera). */
  get myCamera(): boolean {
    return this.myCam;
  }

  /**
   * My camera (myCamera.ts): the user's camera work plays, compiled into a song camera timeline (setMyCameraWork).
   * Before its first clip, and while recording, the free camera has the view. Off hands the view back to the preset.
   */
  setMyCamera(on: boolean) {
    if (on === this.myCam) return;
    if (on) {
      this.leavePlayerView(); // (otaku mode's player views, beta)
      if (this.onAir) this.setOnAir(false);
      if (this.fixedView || this.fanCamActive) {
        // from the Arena / Stand view or the fan cam: the free camera with the viewer's own fov, as they hand it back
        this.fixedView = null;
        this.fanCamActive = false;
        this.idolInput.enabled = false;
        this.camera.fov = DEFAULT_FOV;
        this.camera.up.set(0, 1, 0);
        this.camera.updateProjectionMatrix();
      }
      this.follow = null;
    }
    this.myCam = on;
    this.myCamShown = false;
    this.myCamFreeAt = null;
    this.controls.enabled = true;
    if (!on) {
      this.myCamRecorder = null;
      this.camera.fov = DEFAULT_FOV;
      this.camera.up.set(0, 1, 0);
      this.camera.updateProjectionMatrix();
      this.setCamera(this.lastPreset);
    }
    this.invalidate();
  }

  /** Another view takes over from My camera: its state goes, without handing the view back (the caller sets it). */
  private leaveMyCamera() {
    if (!this.myCam) return;
    this.myCam = false;
    this.myCamShown = false;
    this.myCamFreeAt = null;
    this.myCamRecorder = null;
  }

  /** The user's camera work, compiled (myCamera.ts compileWork); null: none. */
  setMyCameraWork(json: TimelineCameraJson | null) {
    this.myCamPlayer.set("my", json);
    this.invalidate();
  }

  /** Record the free camera (My camera's Record): from now on every drawn frame is sampled until stopRecording. */
  startRecording() {
    if (!this.myCam) this.setMyCamera(true);
    this.myCamRecorder = new PathRecorder();
    this.camera.up.set(0, 1, 0); // orbit about world up (a key's or shot's tilted up would roll the recording)
    this.myCamShown = false; // keep the fov the camera has now: the recording starts from the view on screen
    this.controls.enabled = true;
    this.invalidate();
  }

  /** The recorder while recording: what's recorded so far, and whether a jump in time ended it. */
  get recorder(): PathRecorder | null {
    return this.myCamRecorder;
  }

  /** End the recording and hand back what it took as keys in `group` (null: nothing, or too short). */
  stopRecording(group: string): KeyClip[] | null {
    const rec = this.myCamRecorder;
    this.myCamRecorder = null;
    this.invalidate();
    return rec?.finish(group) ?? null;
  }

  /** My camera's view is the visitor's (framing, paused) rather than the work's. */
  get myCameraFree(): boolean {
    return this.myCamFreeAt !== null;
  }

  private applyMyCamera(t: number) {
    if (this.myCamRecorder) {
      this.controls.enabled = true;
      this.controls.update();
      this.myCamRecorder.add(t, this.cameraPose());
      return;
    }
    if (this.myCamFreeAt !== null && (t !== this.myCamFreeAt || this.playback.playing)) this.myCamFreeAt = null; // back to the work
    if (this.myCamFreeAt !== null) {
      this.controls.enabled = true;
      this.controls.update();
      return;
    }
    const pose = this.myCamPlayer.pose("my", t, 0, this.boneLookup);
    // paused, the view can be grabbed to frame a key (the controls' start event makes it the visitor's)
    this.controls.enabled = !pose || !this.playback.playing;
    if (pose) {
      this.applyCameraPose(pose);
      this.myCamShown = true;
      return;
    }
    if (this.myCamShown) {
      // before the first clip (a seek back): the free camera again, with the viewer's fov
      this.myCamShown = false;
      this.camera.fov = DEFAULT_FOV;
      this.camera.up.set(0, 1, 0);
      this.camera.updateProjectionMatrix();
    }
    this.controls.update();
  }

  /** The main camera as a Unity camera pose (the inverse of applyCameraPose), for recording it. */
  cameraPose(): CameraPose {
    this.camera.updateMatrixWorld();
    const e = this.camera.matrixWorld.elements;
    // three's camera looks down -z with +y up, Unity's down +z: forward = -(column 2), up = column 1
    const fwd = toGltfT([-e[8], -e[9], -e[10]]);
    const up = toGltfT([e[4], e[5], e[6]]);
    return { position: toGltfT(this.camera.position.toArray() as Vec3), rotation: lookRotation(fwd, up), fov: this.camera.fov };
  }

  /** Point the main camera like a Unity camera pose (position, rotation looking down +z, vertical fov). */
  private applyCameraPose(pose: CameraPose) {
    const pos = toGltfT(pose.position);
    const fwd = toGltfT(qrot(pose.rotation, [0, 0, 1]));
    const up = toGltfT(qrot(pose.rotation, [0, 1, 0]));
    this.camera.position.set(pos[0], pos[1], pos[2]);
    this.camera.up.set(up[0], up[1], up[2]);
    this.camera.lookAt(pos[0] + fwd[0], pos[1] + fwd[1], pos[2] + fwd[2]);
    // keep the orbit target ahead of the camera, so handing the view back doesn't jump
    this.controls.target.set(pos[0] + fwd[0] * 3, pos[1] + fwd[1] * 3, pos[2] + fwd[2] * 3);
    if (this.camera.fov !== pose.fov) {
      this.camera.fov = pose.fov;
      this.camera.updateProjectionMatrix();
    }
  }
}
