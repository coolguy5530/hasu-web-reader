/**
 * A live's venue as the choreo viewer draws it, out of LiveStage so the character viewer can stand members in it too
 * (2026-12-21, #161): the stage GLB (live/stage/<index.stage>.glb, export_live_stage.py) with its materials converted
 * as the game draws them (prepareVenue: the lightbake, room, glass, ocean and unlit shaders, the reflection probes),
 * the timelines' material lighting (renderers.json, stageLighting.ts), the moving lights (dmx.json), the screens'
 * video, the timeline props and particle effects, the venue's own particles, the crowd and the stream's room props,
 * and the stage dressings the timelines switch. Everything goes under `host.parent` in the game's space, where the
 * members stand (LiveStage: its scene, at the origin).
 *
 * The host (LiveStage, or the character viewer's stage) owns the renderer, the camera and the members: it calls
 * update(t) each frame after posing them (the avatar tracks write to their materials through host.applyAvatarTrack),
 * updateCrowd once its camera has moved, drawParticles / beforeRender before drawing, and asks `bloom` whether to draw
 * through the venue's bloom.
 */
import * as THREE from "three";
import type { GLTF, GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { loadGlbWithProgress } from "../engine/glbDownload";
import { InspixBloom } from "./bloom";
import {
  StageLighting, copyGlassMaterial, copyLightbakeMaterial, createGlassMaterial, createLightbakeMaterial, createRoomBgMaterial,
  bindProbe, decodeProbeCube, readsProbe, copyOceanMaterial, createOceanMaterial, createSkyDomeMaterial, createVenueShaderMaterial, createUnlitGraphMaterial, RealtimeProbe, type RealtimeProbeJson, isGlass, isGlow, isLightbake, isOcean, isRoomBg,
  isSkyDome, isVertexWindAlpha, lightReaches, probeFor, UNITY_PROBES, URP_LIT_SHADER, type MainLight, type ReflectionProbe, type RendererTrack,
  type RenderersJson, type AvatarValues,
} from "./stageLighting";
import { DmxEngine, type DmxJson, type DmxTimelineJson } from "./dmx";
import { createMirrorBallDecalMaterial, DMX_LAYER, DmxRenderer } from "./dmxRender";
import type { LookAtEnv } from "./lightLookAt";
import { batchVenue, unbatchVenue } from "./venueBatch";
import { plainByArchive, propsByArchive, reconByArchive, showsInactive } from "./venueDressing";
import { VenueSetSwitch } from "./venueSets";
import { VenueScreens, type ScreensJson } from "./venueScreens";
import { VenueActivations } from "./venueActivations";
import { BUILTIN_UNLIT_TEXTURE, TvScreens, imagesAt, placeProp, prepareProp, propAssetId, venueHasProp, type PropEntry, type PropsJson } from "./props";
import { TimedAssets, wallSecondsAt, type TimedJson } from "./timedAssets";
import { TimelineProps, type TimelinePropsJson } from "./timelineProps";
import { TimelineEffects, VenueEffects, type EffectsJson, type EffectsTimelineJson } from "./timelineEffects";
import { Audience, AudienceTimeline, dumpOnlyAudience, FIGURE_PENLIGHT, type AudienceJson, type AudienceStageJson } from "./audience";
import { AvatarGobos } from "./avatarGobos";
import type { LiveIndex } from "./motion";
import type { Vec3 } from "./humanoid";

/**
 * Materials (one per submesh) of each renderer in a venue GLB, by scene path (export_live_stage.py):
 * paths from the glTF node names (GLTFLoader renames duplicates, so they come from parser.json),
 * static-batched renderers from their extras.renderer. `nodes`, if given, gets each renderer node's path.
 */
function venuePaths(gltf: GLTF, nodes?: Map<THREE.Object3D, string>): Map<string, THREE.Material[]> {
  const json = gltf.parser.json as { nodes: { name?: string }[] };
  const assoc = gltf.parser.associations;
  const nodeName = (o: THREE.Object3D): string | null => {
    const a = assoc.get(o) as { nodes?: number } | undefined;
    return a?.nodes !== undefined ? (json.nodes[a.nodes].name ?? "") : null;
  };
  const materials = (o: THREE.Object3D): THREE.Material[] =>
    (o as THREE.Mesh).isMesh
      ? [(o as THREE.Mesh).material as THREE.Material]
      : o.children // a multi-primitive mesh: one child Mesh per primitive
          .filter((c) => (c as THREE.Mesh).isMesh && nodeName(c) === null)
          .map((c) => (c as THREE.Mesh).material as THREE.Material);
  const out = new Map<string, THREE.Material[]>();
  const visit = (o: THREE.Object3D, path: string) => {
    for (const c of o.children) {
      const n = nodeName(c);
      if (n === null) continue;
      const p = path ? `${path}/${n}` : n;
      const m = materials(c);
      if (c.userData.renderer) out.set(c.userData.renderer, m);
      else if (m.length) out.set(p, m);
      nodes?.set(c, c.userData.renderer ? c.userData.renderer : p);
      visit(c, p);
    }
  };
  for (const root of gltf.scene.children) visit(root, ""); // the root node (the stage id) isn't in the paths
  return out;
}

/** Free a tree's geometry, materials and the textures they hold (as uniforms or as material maps). */
function freeTree(root: THREE.Object3D) {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    // a batch's own matrices and indirect textures go with BatchedMesh.dispose (its geometry too)
    if ((o as THREE.BatchedMesh).isBatchedMesh) (o as THREE.BatchedMesh).dispose();
    else mesh.geometry?.dispose();
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) if (m) freeMaterial(m);
  });
}

/** Free a material and the textures it holds (as uniforms or as material maps). */
function freeMaterial(m: THREE.Material) {
  for (const v of Object.values((m as THREE.ShaderMaterial).uniforms ?? {})) {
    const tex = v?.value as THREE.Texture | null;
    if (tex?.isTexture) tex.dispose();
  }
  for (const v of Object.values(m)) if ((v as THREE.Texture | null)?.isTexture) (v as THREE.Texture).dispose();
  m.dispose();
}

/** What the venue needs from the stage it's drawn on. */
export interface VenueHost {
  readonly renderer: THREE.WebGLRenderer;
  /** Where the venue and its parts go, in the game's space (LiveStage: its scene). */
  readonly parent: THREE.Object3D;
  /** The scene drawn: the realtime probes render it with only the venue's top-level object shown (`probeRoot`). */
  readonly scene: THREE.Scene;
  readonly loader: GLTFLoader;
  /** The cameras that draw the moving lights (their layer is turned on). */
  readonly cameras: THREE.Camera[];
  invalidate(): void;
  /** Compile and upload a model before it's first drawn (gpuWarmup.ts). */
  warm(root: THREE.Object3D): Promise<void>;
  /** The timelines' avatar tracks (CharacterLighting) onto the members' materials. */
  applyAvatarTrack(track: RendererTrack, values: AvatarValues): void;
  /** The members' drawn meshes, for the timelines' light patterns on them (avatarGobos.ts). */
  memberMeshes(): Iterable<THREE.Mesh>;
  /** A member's HumanBodyBones bone in Unity world space at video time t (the aimed lights' targets), or null. */
  bone(cid: number, bone: number, t: number): Vec3 | null;
  /** The venue model is in (before its lighting): a room's bounds, a reframe. */
  loaded?(venue: THREE.Object3D): void;
  /** Renderers to leave out of the venue's batches (the campus walk's day colours each of its outfield's by name). */
  keepApart?(mesh: THREE.Mesh): boolean;
  /**
   * The crowd plays only what the dump gives (the campus walk's concerts, as its Unity walk does: the user, 2026-12-25):
   * the live's own tracks and the operator's reactions over them, else the venue's own penlight colours; not the
   * exports' stand-ins (timelines copied from another live, penlights derived from the roster or a unit's singers, the
   * stand-in clip over a reaction where the timeline isn't in the dump: dumpOnlyAudience).
   */
  crowdFromDumpOnly?: boolean;
  /** Loading ended (in or failed): the stage shows or hides its own floor. */
  settled?(): void;
}

/**
 * Which of the venue's parts to load (all by default; a still room in the character viewer takes the model alone; the
 * campus walk switches the show's on when one starts, enableParts).
 */
export interface VenueParts {
  lighting: boolean;
  dmx: boolean;
  screens: boolean;
  effects: boolean;
  timelineProps: boolean;
  venueFx: boolean;
  crowd: boolean;
  timed: boolean;
  props: boolean;
}
export const ALL_PARTS: VenueParts = {
  lighting: true, dmx: true, screens: true, effects: true, timelineProps: true, venueFx: true, crowd: true, timed: true, props: true,
};

export class LiveVenue {
  /** The venue model (index.stage), downloaded on first show. */
  private venue: THREE.Object3D | null = null;
  private venueRequested = false;
  /** Stops the venue GLB's download while it's under way (dispose, or the stage hidden before it's in). */
  private venueDownload: AbortController | null = null;
  /** The venue GLB's meshes, and the shared material each per-renderer copy was made from (venueBatch.ts). */
  private venueMeshes: THREE.Mesh[] = [];
  /** The host's last world update skipped the hidden venue: its world matrices may be older than that frame. */
  private venueWorldStale = false;
  private venueSources = new WeakMap<THREE.Material, THREE.Material>();
  /** The venue's per-renderer copies by glTF material (one per Unity material: GLTFLoader may clone one for meshes
   *  with other attributes), for the timelines' shared tracks (stageLighting.ts RendererTrack.shared). */
  private venueByGltfMaterial = new Map<number, THREE.Material[]>();
  private venueGltfMaterial = new WeakMap<THREE.Material, number>();
  /** Venue renderers drawn by batches, and how many batches. */
  private venueBatched = { batched: 0, batches: 0 };
  /** Which of the venue's stage dressings the playing timeline shows (venueSets.ts), for venues with two. */
  private venueSets: VenueSetSwitch | null = null;
  /** The venue shaders' time (Unity's _TimeParameters.x): the playback time, so a paused frame stays put. */
  private venueClock: THREE.IUniform<number> = { value: 0 };
  /** The venue's realtime reflection probes (stages 01, 18), rendered by the viewer. */
  private realtimeProbes: RealtimeProbe[] = [];
  /** The decoded probe cubes (decodeProbeCube), freed with the stage. */
  private probeTargets: THREE.WebGLCubeRenderTarget[] = [];
  /** Each decoded cube's decode again, from its kept face images: a restored context has them empty (#436). */
  private probeRedecodes: (() => void)[] = [];
  private probeDecodeTable: Promise<Record<string, Record<string, [number, number]>>> | null = null;

  /** live/stage/probe-decode.json (scripts/export_probe_decode.py): stage -> cubemap -> decode, for older GLBs. */
  private probeDecode(): Promise<Record<string, Record<string, [number, number]>>> {
    return (this.probeDecodeTable ??= fetch(`${this.assetBase}/stage/probe-decode.json`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { stages?: Record<string, Record<string, [number, number]>> } | null) => j?.stages ?? {})
      .catch(() => ({})));
  }
  /** Re-render the realtime probes before the next frame (venue loaded, lighting changed). */
  private probesDirty = false;
  private probesRenderedAt = 0;
  private probesCapturedAt = NaN;
  /** Venue materials left out because the viewer doesn't port their shader: shader -> material count. */
  private venueHidden: Record<string, number> = {};
  /** The venue's renderer materials by scene path, and the timelines' material lighting on them. */
  private venuePaths = new Map<string, THREE.Material[]>();
  /** The venue's reflection probes, whose intensity the timelines' probe tracks set (stageLighting.ts
   *  probeIntensity). Names can repeat (3d_stage_18). */
  private venueProbes: ReflectionProbe[] = [];
  private lighting: StageLighting | null = null;
  /** The venue's moving lights (dmx.json): cue playback and its drawing on the venue's nodes. */
  private dmx: DmxEngine | null = null;
  private dmxRender: DmxRenderer | null = null;
  private venueSettled = false;
  /** Its lighting (renderers.json, dmx.json) has settled too and the venue is batched: it looks as it will. */
  private venueLit = false;
  /** Each part's load, once started (enableParts may ask for one again). */
  private loads: Partial<Record<keyof VenueParts, Promise<void>>> = {};
  /** The latest lighting, moving lights and batching (relight), which the next waits for. */
  private lit: Promise<void> | null = null;
  private showStage = false;
  private disposed = false;
  /** Does the venue scene have a bloom volume (stage GLB scenes[0].extras.bloom, false if not)? The With×MEETS rooms don't. */
  private venueBloom = true;
  /** The venue's time-driven objects (loadTimed), once loaded. */
  private timed: TimedAssets | null = null;
  /** The timelines' particle effects (effects.json: confetti, ribbons, sparks, floor gobos), once loaded. */
  private effects: TimelineEffects | null = null;
  /** The video the timelines play on the venue's screens (venueScreens.ts), once loaded. */
  private screens: VenueScreens | null = null;
  /** The venue scene's own particles (live/stage-fx/<stage>.json: motes, clouds, snow), once loaded. */
  private venueFx: VenueEffects | null = null;
  /** The timelines' ActivationTracks on venue objects (venueActivations.ts), once the venue and its lighting are in. */
  private venueActs: VenueActivations | null = null;
  /** The DMX fixtures' scene paths (dmx.json): their parts' activations are dmx.ts's. */
  private dmxFixturePaths: string[] = [];
  /** The timeline prefabs' own meshes and the venue objects stored inactive (timelineProps.ts), once loaded. */
  private timelineProps: TimelineProps | null = null;
  /** renderers.json, kept for the activations (built after batching). */
  private renderersData: RenderersJson | null = null;
  /** The venue's crowd (audience.ts), once loaded, and its timeline tracks (the live's audience.json). */
  private crowdModel: Audience | null = null;
  private crowdTracks: AudienceTimeline | null = null;
  /** The timelines' light patterns on the members (avatarGobos.ts), with the effects. */
  private gobosModel: AvatarGobos | null = null;
  /** A With×MEETS room's props (props.json): each spawn's prefab root, placed under the venue. */
  private roomProps: {
    entry: PropEntry; root: THREE.Object3D; rest: { position: THREE.Vector3; quaternion: THREE.Quaternion }; screens: TvScreens | null;
  }[] = [];
  /** What the aimed lights read from the stage (DmxEngine.aim). */
  private lookAtEnv: LookAtEnv = {
    bone: (cid, bone, t) => this.host.bone(cid, bone, t),
    node: (pid) => this.dmxRender?.nodePose(pid) ?? null,
  };
  /** The viewer's choices (LiveViewer's quality): the moving lights in full, without their floor pools, or off. */
  movingLights: "full" | "beams" | "off" = "full";
  /** Draw the crowd where the venue has one. */
  crowd = true;
  /** Practice's plain look: no effects, screens or crowd. */
  plain = false;
  /** update() asked for another frame (a capture or a catch-up under way). */
  private again = false;
  private lightingHeld = false;
  /** The venue's particle systems left undrawn (hideVenueFx), by who asked. */
  private fxHidden = new Map<string, (path: string, material: string) => boolean>();
  /**
   * The materials prepareVenue made (each shared conversion and its per-renderer copies), freed with the venue: some
   * are on no object in the tree by then (renderers batched away, timeline props switched off), and their textures are
   * clones the conversions made.
   */
  private ownMaterials = new Set<THREE.Material>();
  /** The textures the venue's GLBs made (prepareVenue), freed with it. */
  private ownTextures = new Set<THREE.Texture>();
  private settle: (loaded: boolean) => void = () => undefined;
  /** Resolves once the model is in (true) or couldn't be (false), after show(true); hidden while it downloads, not until the next show. */
  readonly whenSettled = new Promise<boolean>((resolve) => (this.settle = resolve));

  constructor(
    private host: VenueHost,
    private index: LiveIndex,
    /** .../assets/live */
    private assetBase: string,
    /** The live's own folder (renderers.json, dmx.json...); null for a venue without a live (a still room). */
    private liveBase: string | null,
    private parts: VenueParts = ALL_PARTS,
  ) {}

  private get renderer() {
    return this.host.renderer;
  }

  /** The live's folder name (wm-20241114), from liveBase; null for a venue without a live. */
  private get liveId(): string | null {
    return this.liveBase?.split(/[?#]/)[0].split("/").filter(Boolean).pop() ?? null;
  }

  private invalidate() {
    this.host.invalidate();
  }

  private warm(root: THREE.Object3D) {
    return this.host.warm(root);
  }

  /** A file of the live's (null without a live). */
  private liveFile<T>(name: string): Promise<{ status: number; json: T | null }> {
    if (!this.liveBase) return Promise.resolve({ status: 404, json: null });
    return fetch(`${this.liveBase}/${name}`)
      .then(async (r) => ({ status: r.status, json: r.ok ? ((await r.json()) as T) : null }))
      .catch(() => ({ status: 0, json: null }));
  }

  /** The venue model once it's in (in the host's parent), or null. */
  get object(): THREE.Object3D | null {
    return this.venue;
  }

  /** The scene's child the venue is under (itself in LiveStage), which a realtime probe's capture leaves shown. */
  private probeRoot(): THREE.Object3D {
    let o: THREE.Object3D = this.venue!;
    while (o.parent && o.parent !== this.host.scene) o = o.parent;
    return o;
  }

  /** The venue GLB's meshes as loaded (otaku mode's spot search reads them, beta). */
  get meshes(): THREE.Mesh[] {
    return this.venueMeshes;
  }

  /** It's on and in: drawn this frame. */
  get visible(): boolean {
    return !!this.venue?.visible;
  }

  /** The venue's bloom applies (its scene has an InspixBloomVolume) and it's shown. */
  get bloom(): boolean {
    return this.venueBloom && this.visible;
  }

  /** Nothing of the venue left to wait for: it's off, the live has none, or it and its lighting have loaded (or failed). */
  get ready(): boolean {
    return !this.showStage || !this.index.stage || (this.venueSettled && this.venueLit);
  }

  /** The venue model is shown but still downloading. */
  get loading(): boolean {
    return this.showStage && this.venueRequested && !this.venueSettled;
  }

  get shown(): boolean {
    return this.showStage;
  }

  /** Venue renderers drawn by batches (venueBatch.ts), and how many batches. */
  get batched() {
    return this.venueBatched;
  }

  /** Venue materials not drawn because their shader isn't ported: shader -> material count. */
  get hidden() {
    return this.venueHidden;
  }

  /** The timelines' light patterns on the members (a preview copy of a rig leaves them out). */
  get gobos(): AvatarGobos | null {
    return this.gobosModel;
  }

  /**
   * Show or hide the venue model (live/stage/<index.stage>.glb), downloading it on first show. It is exported in the
   * same game space as the members, so it goes in at the origin of the host's parent.
   */
  show(show: boolean) {
    this.showStage = show;
    const id = this.index.stage;
    if (!show && this.venueDownload) {
      // hidden while it downloads (Practice, the data saver's answer): stopped, and the next show starts it over
      this.venueDownload.abort();
      this.venueDownload = null;
      this.venueRequested = false;
    }
    if (show && id && !this.venueRequested) {
      this.venueRequested = true;
      const download = (this.venueDownload = new AbortController());
      // (its download's progress is the choreo viewer's loading bar, glbDownloads)
      loadGlbWithProgress(this.host.loader, `${this.assetBase}/stage/${id}.glb`, download.signal)
        .then(async (gltf) => {
          if (this.venueDownload === download) this.venueDownload = null;
          await this.prepareVenue(gltf);
          await this.warm(gltf.scene); // with every set shown, so switching one in later doesn't stall
          if (this.disposed) {
            // let go of while it loaded: what the warm-up uploaded goes too
            freeTree(gltf.scene);
            for (const t of this.ownTextures) t.dispose();
            return;
          }
          this.venueSets = VenueSetSwitch.create(id, gltf.scene, this.index.timelines ?? []);
          this.venue = gltf.scene;
          this.host.parent.add(gltf.scene);
          this.applyVisible();
          this.host.loaded?.(gltf.scene);
          void this.loadParts(gltf.scene, id);
          void this.loadRecon(gltf.scene);
        })
        .catch((e) => {
          if (download.signal.aborted) {
            if (this.disposed) this.venueLit = true;
            return; // let go of while it downloaded (hidden: the next show asks again)
          }
          console.warn(`[live] stage ${id}:`, e);
          this.venueLit = true; // nothing more is coming
        })
        .finally(() => {
          if (download.signal.aborted && !this.disposed) return; // hidden while it downloaded: not settled yet
          this.venueSettled = true;
          this.applyVisible();
          this.host.settled?.();
          this.settle(!!this.venue);
        });
    }
    this.applyVisible();
  }

  private applyVisible() {
    this.invalidate();
    if (this.venue) this.venue.visible = this.showStage;
  }

  /**
   * Switch parts of the venue on or off in place (the campus walk: stage 38 drawn with its lighting alone until a show
   * starts on it). A part switched on once the venue is in loads then, if it hasn't yet: the promise resolves when they're
   * in (or couldn't be). Before the venue is in, they load with it. A part switched off is hidden, and kept for switching
   * on again until release(). The lighting stays on once it's on (the materials would keep its last values). Switching
   * the lighting or the moving lights on batches the venue again: both decide which renderers share a batch.
   */
  async enableParts(parts: Partial<VenueParts>): Promise<void> {
    const asked = Object.fromEntries(Object.entries(parts).filter(([, on]) => on !== undefined)) as Partial<VenueParts>;
    this.parts = { ...this.parts, ...asked, lighting: this.loads.lighting ? true : (asked.lighting ?? this.parts.lighting) };
    this.invalidate();
    if (this.venue && !this.disposed) await this.loadParts(this.venue, this.index.stage!);
  }

  /**
   * The lighting tracks held (the campus walk by day: its materials and probes back to their own values, which the host
   * then sets itself), or playing again from the next update. The venue's switches, particles and moving lights go on.
   */
  get lightingPaused(): boolean {
    return this.lightingHeld;
  }

  set lightingPaused(paused: boolean) {
    if (paused === this.lightingHeld) return;
    this.lightingHeld = paused;
    if (paused) this.lighting?.clear();
    this.probesDirty = true;
    this.invalidate();
  }

  /**
   * The venue's own particle systems `hidden` picks (by path under the scene's root, and material name) left undrawn, as
   * `key` asks (the campus walk's day and its story ground each have one); null: that one's taken back.
   */
  hideVenueFx(key: string, hidden: ((path: string, material: string) => boolean) | null) {
    if (hidden) this.fxHidden.set(key, hidden);
    else this.fxHidden.delete(key);
    if (this.venueFx) this.venueFx.hidden = this.fxFilter();
    this.invalidate();
  }

  /** Every hideVenueFx pick at once, or null where there's none. */
  private fxFilter(): ((path: string, material: string) => boolean) | null {
    const all = [...this.fxHidden.values()];
    return all.length ? (path, material) => all.some((f) => f(path, material)) : null;
  }

  /** The parts switched on, each loaded once, with the venue in. */
  private async loadParts(venue: THREE.Object3D, id: string) {
    const loads = await Promise.allSettled([
      this.relight(venue),
      this.loadPart("props", () => this.loadProps(venue)),
      this.loadPart("timed", () => this.loadTimed(id)),
      this.loadPart("effects", () => this.loadEffects()),
      this.loadPart("screens", () => this.loadScreens()),
      this.loadPart("timelineProps", () => this.loadTimelineProps()),
      this.loadPart("venueFx", () => this.loadVenueEffects(id)),
      this.loadPart("crowd", () => this.loadAudience(id)),
    ]);
    for (const l of loads) if (l.status === "rejected") console.warn(`[live] stage ${id}:`, l.reason);
  }

  private loadPart(part: keyof VenueParts, load: () => Promise<void>): Promise<void> {
    if (!this.parts[part]) return Promise.resolve();
    return (this.loads[part] ??= load());
  }

  /**
   * The lighting tracks and the moving lights as they're switched on, then the venue batched: once they're in (which
   * materials the tracks drive stay apart, the moving lights put their receivers on layers), and again whenever one is
   * switched on later; then its activations (again: the moving lights' fixtures switch their own parts) and the
   * batches' programs.
   */
  private relight(venue: THREE.Object3D): Promise<void> {
    const before = this.lit;
    return (this.lit = (async () => {
      let batched = false;
      if (before) {
        await before;
        if (this.disposed || (["lighting", "dmx"] as const).every((k) => !this.parts[k] || this.loads[k])) return;
        batched = true;
        this.venueLit = false;
      }
      // the batches undone, once what decides them is about to change (the moving lights set up their receivers on the
      // batches' renderers as they arrive: just before that, so the venue isn't drawn unbatched while they download)
      const unbatch = () => {
        if (!batched) return;
        batched = false;
        unbatchVenue(venue, (batch) => this.dmxRender?.restoreReceivers(batch));
        this.venueBatched = { batched: 0, batches: 0 };
      };
      const loads = await Promise.allSettled([
        this.loadPart("lighting", () => this.loadStageLighting()),
        this.loadPart("dmx", () => this.loadDmx(venue, unbatch)),
      ]);
      for (const l of loads) if (l.status === "rejected") console.warn(`[live] stage ${this.index.stage}:`, l.reason);
      if (this.disposed) return;
      unbatch();
      // every switched object in its scene state, as the batches and the activations built again need it
      this.venueActs?.restore();
      this.venueActs = null;
      // every set goes into the batches (they leave hidden renderers out), which then follow the switch
      if (this.venueSets) this.venueSets.withAllShown(() => this.batchVenue(venue));
      else this.batchVenue(venue);
      this.setupActivations(venue);
      await this.warm(venue); // the batches' programs are another variant (USE_BATCHING)
      this.venueLit = true;
      this.invalidate();
    })());
  }

  /**
   * The host worked out the world matrices; `all`: hidden objects' too. A world update that skipped the hidden venue
   * leaves its matrices older than that frame (captureProbes refreshes them).
   */
  worldUpdated(all: boolean) {
    if (this.venue) this.venueWorldStale = !all && !this.venue.visible;
  }

  dispose() {
    this.disposed = true;
    this.venueDownload?.abort(); // a venue let go of while it downloads stops there, not 30 MB later
    this.venueDownload = null;
    for (const r of this.realtimeProbes) r.dispose();
    this.realtimeProbes = [];
    for (const t of this.probeTargets) t.dispose();
    this.probeTargets = [];
    this.probeRedecodes = [];
    this.timed?.dispose();
    this.timelineProps?.dispose();
    this.effects?.dispose();
    this.screens?.dispose();
    this.venueFx?.dispose();
    this.crowdModel?.dispose();
    this.gobosModel?.dispose();
    this.dmxRender?.dispose();
    this.lighting?.dispose();
  }

  /**
   * The venue's model moved by `d` after prepareVenue (the character viewer's concert room, placed round her spot): its
   * realtime probes' eyes move with it (which probe a renderer uses was picked before, relative to the model).
   */
  shiftProbes(d: THREE.Vector3) {
    for (const p of this.realtimeProbes) p.shift(d);
    this.probesDirty = true;
  }

  /**
   * The WebGL context came back empty (LiveStage, #436): what the venue drew once and keeps is drawn again, the decoded
   * probe cubes, the realtime probes and the pools' depth.
   */
  contextRestored() {
    for (const redecode of this.probeRedecodes) redecode();
    this.probesDirty = true;
    this.dmxRender?.venueChanged();
  }

  /**
   * Free everything the venue holds on the GPU and take it out of the host (dispose leaves the model, as LiveStage's
   * renderer goes with it; a host that stays, as the character viewer's, drops a venue it's done with).
   */
  release() {
    // (the trees first: dispose() takes some parts out of them, the screens' built ones)
    const roots = [this.venue, this.timed?.group, this.timelineProps?.group, this.effects?.group, this.screens?.group,
      this.screens?.venueGroup, this.venueFx?.group, this.crowdModel?.group];
    for (const r of roots) {
      if (!r) continue;
      r.removeFromParent();
      freeTree(r);
    }
    // and the renderers batched away (out of the tree: their per-renderer materials hold textures the warm-up uploaded)
    for (const m of this.venueMeshes) freeTree(m);
    this.venueMeshes = [];
    for (const m of this.ownMaterials) freeMaterial(m);
    this.ownMaterials.clear();
    for (const t of this.ownTextures) t.dispose();
    this.ownTextures.clear();
    this.dispose();
    this.venue = null;
  }

  /** Offline export: the screens show the frame for t (true without screens). */
  screensReady(t: number): boolean {
    return !this.screens || !this.on("screens") || this.screens.readyAt(t, this.effectsShown);
  }

  private get effectsShown() {
    return !!this.venue?.visible && !this.plain;
  }

  /** The venue is shown and the part is switched on (enableParts). */
  private on(part: keyof VenueParts) {
    return !!this.venue?.visible && this.parts[part];
  }

  /**
   * The venue at video time t, after the members are posed (the avatar tracks write to their materials): the
   * timelines' lighting and switches, the moving lights, screens, effects and time-driven objects. `playing`: the
   * screens' video plays along (an offline export steps it frame by frame); `dt`: the frame's step for the sparkles;
   * `camera`: the view drawn (the sparkles are world-sized). True where another frame is needed (a catch-up after a
   * seek, a probe capture held back, sparkles moving).
   */
  update(t: number, opts: { playing: boolean; rate: number; dt: number; camera: THREE.PerspectiveCamera }): boolean {
    this.again = false;
    if (this.timelineProps) this.timelineProps.group.visible = this.on("timelineProps"); // part of the venue
    if (!this.on("screens")) this.screens?.showVenue(false, () => false); // so are the scene's own screens
    if (this.venue?.visible) {
      this.venueClock.value = t;
      // switched objects change what the DMX pools land on and what the realtime probes see, like the sets
      const switched = this.venueActs?.update(t) ?? false;
      if ((this.venueSets?.update(t) ?? false) || switched) {
        this.dmxRender?.venueChanged();
        this.probesDirty = true;
      }
      // the scene's own screens, and the movie rebuilt for them (offline export steps: the video seeks, it doesn't play)
      if (this.parts.screens) this.screens?.showVenue(true, (name) => this.venueSets?.shows(name) ?? true, t, opts.playing, opts.rate);
      if (this.parts.timelineProps) this.timelineProps?.update(t);
      for (const p of this.roomProps) {
        p.root.visible = this.parts.props && placeProp(p.root, p.rest, p.entry, t);
        p.screens?.show(imagesAt(p.entry, t));
      }
      if (!this.lightingHeld) this.lighting?.update(t);
      this.captureProbes(t);
      if (this.dmxRender) this.dmxRender.pools = this.movingLights === "full";
      this.dmxRender?.setTime(t); // the mirror ball's dots (timeline props) run on it with the lights off too
      if (this.movingLights === "off" || !this.parts.dmx) this.dmxRender?.hide();
      else {
        this.dmx?.update(t);
        this.dmxRender?.update(t, this.dmx?.aim(this.lookAtEnv));
        // after a seek the engine catches up in budgeted slices: keep drawing until it's there
        if (this.dmx && !this.dmx.ready) this.again = true;
      }
    }
    if (this.venueFx) {
      if (this.effectsShown && this.parts.venueFx) {
        this.venueFx.update(t);
        if (!this.venueFx.ready) this.again = true; // catching up after a seek
      } else this.venueFx.hide();
    }
    if (this.screens) {
      if (this.effectsShown && this.parts.screens) {
        const lighting = this.lighting;
        this.screens.update(t, opts.playing, opts.rate, lighting ? {
          value: (path, prop) => lighting.rendererValue(path, prop, t),
          texture: (path, prop) => lighting.rendererTexture(path, prop, t),
        } : undefined);
      }
      else this.screens.hide();
    }
    if (this.effects) {
      if (this.effectsShown && this.parts.effects) {
        this.effects.update(t); // drawn in drawParticles(), once the camera has moved for this frame
        if (!this.effects.ready) this.again = true; // catching up after a seek
        const active = this.effects.projectors.map(({ p, map }) => ({
          p, map,
          color: (this.lighting?.rendererValue(p.path, "_Color", t) as number[] | null) ?? p.color,
          baseScroll: (this.lighting?.rendererValue(p.path, "_BaseScroll", t) as number | null) ?? p.baseScroll,
        }));
        // global_GoboIntensity is the moving lights' cue value: only kept current while they play (0 when off)
        const gobo = this.movingLights === "off" || !this.parts.dmx ? 0 : (this.dmx?.goboIntensity ?? 0);
        if (active.length) this.gobosModel?.update(active, t, gobo, this.host.memberMeshes());
        else this.gobosModel?.hide();
      } else {
        this.effects.hide();
        this.gobosModel?.hide();
      }
    }
    if (this.timed && this.index.dateTime) {
      this.timed.group.visible = this.on("timed"); // part of the venue
      if (this.timed.group.visible) {
        this.timed.resize(this.renderer.domElement.height, opts.camera.fov); // sparkles are world-sized
        this.timed.update(wallSecondsAt(this.index.dateTime, t), opts.dt);
        if (this.timed.animating) this.again = true; // the sparkles keep moving
      }
    }
    return this.again;
  }

  /** The crowd at video time t, once this frame's camera has moved (its LODs follow it). */
  updateCrowd(t: number, camera: THREE.PerspectiveCamera) {
    if (!this.crowdModel) return;
    const show = this.on("crowd") && this.crowd && !this.plain;
    this.crowdModel.group.visible = show;
    // the crowd's pose follows the show's clock (still while paused, the same after a seek)
    if (show) this.crowdModel.update(t, camera, this.crowdTracks?.at(t) ?? { body: null, penlight: null, animation: null });
  }

  /** The particles face the camera as it is now: before the frame is drawn. */
  drawParticles(camera: THREE.Camera) {
    if (!this.effectsShown) return;
    if (this.parts.effects) this.effects?.draw(camera);
    if (this.parts.venueFx) this.venueFx?.draw(camera);
  }

  /** The moving lights' depth and pools for this view, before it's drawn (DmxRenderer.beforeRender). */
  beforeRender(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, viewport: THREE.Vector4) {
    // (with the moving lights off too: the mirror ball's dots read its depth)
    if (this.venue?.visible) this.dmxRender?.beforeRender(renderer, scene, camera, viewport);
  }

  /**
   * Swap the venue's exported PBR materials (the Unity shader is in their extras) for unlit ones:
   * the hall is lit by its baked lightmaps, not by the scene lights that shade the members. The
   * game renders in gamma space, so colour factors are read as sRGB like the textures, and three's
   * linear-space product then encodes back to the game's plain product.
   */
  private async prepareVenue(gltf: GLTF, timed = false) {
    // false = the scene has no InspixBloomVolume; older exports don't say (the concert stages all have one)
    if (!timed) this.venueBloom = gltf.scene.userData.bloom !== false;
    const off = new THREE.MeshBasicMaterial({ visible: false });
    const texture = (i: number) => gltf.parser.getDependency("texture", i) as Promise<THREE.Texture>;
    // Reflection probes (export_live_stage.py): six face images each, reflected by the URP Lit variants
    const parser = gltf.parser as unknown as {
      loadImageSource(i: number, loader: THREE.Loader): Promise<THREE.Texture>;
      textureLoader: THREE.Loader;
    };
    type ProbeJson = {
      name: string; intensity: number; faces?: number[]; position?: number[]; boxSize?: number[]; importance?: number;
      realtime?: RealtimeProbeJson; cubemap?: string; decode?: [number, number];
    };
    const halfFloat = InspixBloom.supported(this.renderer);
    // how URP decodes each cubemap: the export's "decode", else (GLBs from before 2026-12-15) live/stage/probe-decode.json
    const table = (gltf.scene.userData.reflectionProbes ?? []).some((p: ProbeJson) => p.faces && !p.decode) ||
      (gltf.scene.userData.skyboxReflection && !gltf.scene.userData.skyboxReflection.decode)
      ? (await this.probeDecode())[this.index.stage ?? ""] ?? {} : {};
    /** A probe's cube (decoded into a half-float target, three's axes, where it isn't read as stored) and its flip. */
    const cubeOf = async (faces: number[], cubemap?: string, decode?: [number, number]) => {
      const images = await Promise.all(faces.map((i) => parser.loadImageSource(i, parser.textureLoader)));
      const faceCube = () => {
        const cube = new THREE.CubeTexture(images.map((t) => t.image));
        cube.colorSpace = THREE.NoColorSpace;
        cube.needsUpdate = true;
        return cube;
      };
      const cube = faceCube();
      const d = decode ?? (cubemap !== undefined ? table[cubemap] : undefined);
      if (!d || (d[0] === 1 && d[1] === 0)) return { cube: cube as THREE.Texture, flip: -1 };
      const target = decodeProbeCube(this.renderer, cube, d, halfFloat);
      cube.dispose();
      this.probeTargets.push(target);
      this.probeRedecodes.push(() => {
        const again = faceCube();
        decodeProbeCube(this.renderer, again, d, halfFloat, target);
        again.dispose();
      });
      return { cube: target.texture as THREE.Texture, flip: 1 };
    };
    const realtime: RealtimeProbe[] = [];
    const probes: ReflectionProbe[] = (await Promise.all(
      ((gltf.scene.userData.reflectionProbes ?? []) as ProbeJson[]).map(async (p): Promise<ReflectionProbe | null> => {
        if (p.realtime) {
          // rendered by the viewer (RealtimeProbe), like the engine does each frame
          const rt = new RealtimeProbe(p.name, p.realtime, p.intensity, p.position, p.boxSize, p.importance, halfFloat);
          realtime.push(rt);
          return rt.probe;
        }
        if (!p.faces) return null;
        return {
          name: p.name, intensity: p.intensity, ...(await cubeOf(p.faces, p.cubemap, p.decode)), position: p.position, boxSize: p.boxSize,
          importance: p.importance, users: new Set(),
        };
      }),
    )).filter((p): p is ReflectionProbe => !!p);
    // what URP reflects where no probe covers a renderer: the scene's generated skybox reflection, or
    // (false: 02 and 04 have no skybox) nothing, the engine's default cube, taken to be black
    const skyJson = gltf.scene.userData.skyboxReflection as { faces: number[]; intensity: number; cubemap?: string; decode?: [number, number] } | false | undefined;
    const sky: ReflectionProbe | undefined = skyJson
      ? { name: "skybox", intensity: skyJson.intensity, ...(await cubeOf(skyJson.faces, skyJson.cubemap, skyJson.decode)), users: new Set() }
      : skyJson === false ? { name: "skybox (none)", intensity: 0, cube: null, flip: -1, users: new Set() } : undefined;
    if (!timed) {
      this.venueProbes = probes;
      for (const r of this.realtimeProbes) r.dispose();
      this.realtimeProbes = realtime;
      this.probesDirty = true;
    } else for (const r of realtime) r.dispose(); // only the main venue's probes are rendered
    // the venue's own renderers only: UNITY_PROBES comes from the stage scenes, not the timed objects or props
    const unityProbes = timed ? undefined : UNITY_PROBES[this.index.stage ?? ""];
    const nodePaths = new Map<THREE.Object3D, string>();
    if (unityProbes) venuePaths(gltf, nodePaths);
    const unityMatched = new Set<string>();
    const meshes: THREE.Mesh[] = [];
    gltf.scene.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
    });
    // a renderer's world bounds (its own geometry), to pick its reflection probe the way Unity does
    gltf.scene.updateMatrixWorld(true);
    const bounds = (mesh: THREE.Mesh) => {
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      return mesh.geometry.boundingBox!.clone().applyMatrix4(mesh.matrixWorld);
    };
    // ChLight (export_live_stage.py): URP Lit surfaces on a layer its culling mask has are lit by it
    const light = gltf.scene.userData.mainLight as MainLight | undefined;
    const hidden = timed ? this.venueHidden : (this.venueHidden = {});
    const convert = async (src: THREE.MeshStandardMaterial, lit: boolean, probe: ReflectionProbe | undefined): Promise<THREE.Material> => {
      src.dispose();
      const shader: string = src.userData.unityShader ?? "";
      // Every additive material here is a light the show's cues drive (DMX beams and their floor
      // decals, Densyoku string and flower lights, blinders, penlights). At rest they're dimmed to
      // nothing, so the static stage leaves them out; the DMX fixtures' own meshes get their
      // materials back from DmxRenderer (loadDmx).
      // 竜胆祭's mirror ball dots (timeline props): a projector the DmxRenderer gives its depth (adoptDecals)
      if (shader === "Inspix/InGame/Light/MirrorBallDecal") {
        const u = (src.userData.unity ?? {}) as { floats?: Record<string, number>; colors?: Record<string, number[]>; textures?: Record<string, number>; textureST?: Record<string, number[]> };
        const i = u.textures?._MainTex;
        const tex = i !== undefined ? await texture(i).catch(() => null) : null;
        return createMirrorBallDecalMaterial({ name: src.name, floats: u.floats ?? {}, colors: u.colors ?? {}, st: u.textureST?._MainTex }, tex);
      }
      // shaders ported in stageLighting.ts that take only the material (RS_Shadow_Alpha, ...); before the additive
      // test, as some exports flag a ported shader additive
      const ported = createVenueShaderMaterial(src, texture);
      if (ported) return ported;
      if (src.userData.additive) return off;
      // Venue exports with the full Unity material (export_live_stage.py): the game's lightbake
      // shading, which the timelines' renderer tracks drive (stageLighting.ts).
      // a stream's approved exception draws a material unlit (venueDressing.ts PLAIN_BY_ARCHIVE: wm-20241128's hall floor)
      if (isLightbake(src)) return createLightbakeMaterial(src, texture, probe, lit ? light : undefined, plainByArchive(this.liveId, src.name));
      // With×MEETS rooms: their own background shader (an unlit base × lightmap on uv1)
      if (isRoomBg(src)) return createRoomBgMaterial(src.name, src.userData.unity, texture);
      // RS_Glass (3d_stage_02's dome): its probe's reflection at the glass colour's alpha (the probe is
      // per renderer, below)
      if (isGlass(src) && (probes.length || sky)) return createGlassMaterial(src);
      if (isSkyDome(src)) return createSkyDomeMaterial(src, texture);
      // RS_Ocean (the beach's sea): its probe and tangents are per renderer, below
      if (isOcean(src)) return createOceanMaterial(src, texture, this.venueClock, lit ? light : undefined);
      // RS_Glow (moons, glow balls) and RS_VertexWind_Alpha (the sea's reflection band): unlit, alpha-blended
      if (isGlow(src) || isVertexWindAlpha(src)) return createUnlitGraphMaterial(src, texture, this.venueClock);
      // URP Unlit (texture × _BaseColor), Unity's built-in Unlit/Texture (its texture alone) and
      // Unlit/Color (_Color alone): what three's basic material draws
      const builtin = BUILTIN_UNLIT_TEXTURE.test(shader);
      const unlitColor = shader === "Unlit/Color";
      if (shader === "Universal Render Pipeline/Unlit" || builtin || unlitColor) {
        const c = unlitColor ? (src.userData.unity?.colors?._Color ?? [1, 1, 1, 1]) : builtin ? [1, 1, 1] : src.color.toArray();
        const m = new THREE.MeshBasicMaterial({
          name: src.name, map: unlitColor ? null : src.map, color: new THREE.Color().setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace),
          // the built-in Unlit/Texture is opaque and culls back faces whatever its material kept from other shaders
          transparent: builtin ? false : src.transparent, opacity: builtin ? 1 : src.opacity,
          alphaTest: builtin ? 0 : src.alphaTest, side: builtin ? THREE.FrontSide : src.side,
          depthWrite: builtin ? true : src.depthWrite,
        });
        // Unity alpha-tests the texture alone; the factor's alpha would cut it all.
        if (src.alphaTest > 0) m.opacity = 1;
        return m;
      }
      // Anything else is a shader the viewer hasn't ported: left out
      // rather than drawn as a flat texture, like the story reader's prepareGameCostume. Listed in the
      // diagnostics (scripts/audit_live_shaders.py lists them for every venue).
      hidden[shader || "(no shader)"] = (hidden[shader || "(no shader)"] ?? 0) + 1;
      return off;
    };
    // a renderer's layer (export_live_stage.py node extras.layer; a multi-primitive node's meshes sit
    // under it), for the main light's culling mask
    const layerOf = (mesh: THREE.Mesh): number =>
      (mesh.userData.layer ?? (mesh.userData.pid === undefined && mesh.userData.renderer === undefined ? mesh.parent?.userData.layer : 0)) ?? 0;
    const converted = new Map<string, Promise<THREE.Material>>();
    const probeIds = new Map<ReflectionProbe, number>();
    // A mesh on a character's rig (an ancestor `…Hips`): the stage export leaves the character's skinned body out, so
    // what hangs off its bones stays at the bind pose with nothing under it. The URP Lit ones (金沢's background people's
    // hair, the halls' penlight holders) are left out with their character; the crowd draws the audience (audience.ts).
    const onRig = (mesh: THREE.Object3D) => {
      for (let o = mesh.parent; o; o = o.parent) if (/(^|[_:])Hips$/.test((o.userData.name as string | undefined) ?? o.name)) return true;
      return false;
    };
    await Promise.all(
      meshes.map(async (mesh) => {
        const srcs = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        // the exported materials' textures (GLTFLoader clones a texture read through another UV set): release frees them
        for (const m of srcs) for (const v of Object.values(m)) if ((v as THREE.Texture | null)?.isTexture) this.ownTextures.add(v as THREE.Texture);
        const lit = lightReaches(light, layerOf(mesh));
        // the reflection URP gives this renderer (the URP Lit variants read it): Unity's own pick where
        // it sits in two probes (UNITY_PROBES), else probeFor's rule
        const path = unityProbes && (nodePaths.get(mesh) ?? (mesh.parent ? nodePaths.get(mesh.parent) : undefined));
        const named = path ? unityProbes[path] : undefined;
        const unityProbe = named !== undefined ? probes.find((p) => p.name === named) : undefined;
        if (unityProbe) unityMatched.add(path!);
        const probe = unityProbe ?? probeFor(probes, bounds(mesh), sky);
        const mats = await Promise.all(
          srcs.map(async (s) => {
            if (s.userData.unityShader === URP_LIT_SHADER && onRig(mesh)) {
              hidden["URP Lit on a character"] = (hidden["URP Lit on a character"] ?? 0) + 1;
              return off;
            }
            // one conversion per material, light state and (for the materials that reflect one) probe:
            // batches group renderers by it (batchVenue). By probe object, not name: stage 18 has two
            // probes called "Reflection Probe"
            // a material drawn unlit (venueDressing.ts PLAIN_BY_ARCHIVE) reflects nothing
            const own = readsProbe(s) && !plainByArchive(this.liveId, s.name) ? probe : undefined;
            const key = `${s.uuid}|${lit}|${own ? (probeIds.get(own) ?? probeIds.set(own, probeIds.size).get(own)) : ""}`;
            if (!converted.has(key)) converted.set(key, convert(s as THREE.MeshStandardMaterial, lit, own));
            const m = await converted.get(key)!;
            // one instance per renderer: the timelines set properties per renderer, like Unity's
            // material instances
            if (m === off) return m;
            if (m.userData.glass) return copyGlassMaterial(m as THREE.ShaderMaterial, own);
            if (m.userData.ocean) return copyOceanMaterial(m as THREE.ShaderMaterial, own, !!mesh.geometry.attributes.tangent);
            const copy = m.userData.lightbake || m.userData.roomBg || m.userData.skyDome || m.userData.unlitGraph || m.userData.ownUniforms
              ? copyLightbakeMaterial(m as THREE.ShaderMaterial) : m.clone();
            // the copy's uniforms are its own: give the swaying ones the stage's clock back, and register
            // the reflecting ones with their probe (a realtime probe hands its users each new render)
            if (m.userData.unlitGraph) (copy as THREE.ShaderMaterial).uniforms.uTime = this.venueClock;
            if (m.userData.lightbake && own) bindProbe(copy as THREE.ShaderMaterial, own);
            this.venueSources.set(copy, m);
            this.ownMaterials.add(m).add(copy);
            return copy;
          }),
        );
        mesh.material = Array.isArray(mesh.material) ? mats : mats[0];
        if (!timed) {
          srcs.forEach((s, i) => {
            const gi = (gltf.parser.associations.get(s) as { materials?: number } | undefined)?.materials;
            if (gi !== undefined && mats[i] !== off) this.venueGltfMaterial.set(mats[i], gi);
          });
        }
      }),
    );
    // a re-export that renames a listed renderer or drops its probe would quietly fall back to probeFor
    for (const path of Object.keys(unityProbes ?? {})) {
      if (!unityMatched.has(path)) console.warn(`UNITY_PROBES: ${this.index.stage} has no renderer ${path} or no probe ${unityProbes![path]}`);
    }
    if (!timed) {
      this.venueMeshes = meshes;
      this.venueByGltfMaterial.clear();
      for (const mesh of meshes) {
        for (const c of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
          const gi = this.venueGltfMaterial.get(c);
          if (gi === undefined) continue;
          const list = this.venueByGltfMaterial.get(gi);
          if (list) list.push(c);
          else this.venueByGltfMaterial.set(gi, [c]);
        }
      }
    }
    // Renderers the game starts disabled (DMX beams, effects) stay hidden, and so do objects it has inactive, unless the
    // stream's broadcast shows them (venueDressing.ts)
    gltf.scene.traverse((o) => {
      if (o.userData.rendererEnabled === false) o.visible = false;
      // a kept subtree's node, or a static-batched renderer from inside one (extras.inactiveRoot)
      const root = (o.userData.inactiveRoot as string | undefined) ?? (o.userData.name as string | undefined) ?? o.name;
      if (o.userData.active === false && !showsInactive(this.liveId, root)) o.visible = false;
    });
    if (!timed) this.venuePaths = venuePaths(gltf); // the timed objects' GLB (loadTimed) borrows only the materials
    // every texture its GLB made (release frees them: some end up only on the batches' or the shared source materials)
    for (const k of gltf.parser.associations.keys()) if ((k as THREE.Texture).isTexture) this.ownTextures.add(k as THREE.Texture);
  }

  /**
   * The venue's time-driven objects (timedAssets.ts: 3d_stage_02's fountain clocks and Shinkansen), for
   * lives whose index has the stream's wall clock (dateTime). They go in with the venue and show with it.
   */
  private async loadTimed(stage: string) {
    if (!this.index.dateTime) return;
    const json: TimedJson | null = await fetch(`${this.assetBase}/stage/${stage}_timed.json`)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    if (!json || this.disposed) return;
    const glb = json.triggers.length
      ? await this.host.loader.loadAsync(`${this.assetBase}/stage/${stage}_timed.glb`).catch(() => null)
      : null;
    if (glb) await this.prepareVenue(glb, true);
    const file = json.clocks[0]?.particles.texture;
    const texture = file
      ? await new THREE.TextureLoader().loadAsync(`${this.assetBase}/stage/${file}`).catch(() => null)
      : null;
    if (texture) texture.colorSpace = THREE.NoColorSpace; // gamma-space project: sample as stored
    if (this.disposed) return texture?.dispose();
    this.timed = new TimedAssets(json, glb, this.renderer, texture);
    this.host.parent.add(this.timed.group);
    this.invalidate();
  }

  /** Dressing rebuilt from the archive video (venueDressing.ts RECON_BY_ARCHIVE): part of the venue, shown with it. */
  private async loadRecon(venue: THREE.Object3D) {
    for (const name of reconByArchive(this.liveId)) {
      const gltf = await this.host.loader.loadAsync(`${this.assetBase}/recon/${name}.glb`).catch((e) => (console.warn(`[live] recon ${name}:`, e), null));
      if (this.disposed) return gltf && freeTree(gltf.scene);
      if (!gltf) continue;
      await this.warm(gltf.scene);
      if (this.disposed) return freeTree(gltf.scene); // let go of during the warm-up: what it uploaded goes too
      venue.add(gltf.scene);
      this.invalidate();
    }
  }

  /**
   * The room props the recording spawns (props.json, scripts/alst_export.py; With×MEETS only), from
   * live/prop/<3d_prop_NNN>/ (export_costume.py), only those the venue lists, as in the game. They go under
   * the venue, so they show with it.
   */
  private async loadProps(venue: THREE.Object3D) {
    if (!this.index.props) return;
    const { json: data } = await this.liveFile<PropsJson>("props.json");
    if (!data || this.disposed) return;
    const archive = new Map(propsByArchive(this.liveId).filter((a) => !data.props.some((e) => e.prop === a.prop)).map((a) => [a.prop, a]));
    const extra = [...archive.keys()]
      .map((prop): PropEntry => ({ prop, from: 0, until: null, visible: [[0, 1]], position: [], rotation: [], trigger: [], images: [] }));
    const entries = [...data.props, ...extra].filter((e) => venueHasProp(this.index.stage, e.prop));
    const models = new Map<number, Promise<THREE.Object3D | null>>();
    for (const entry of entries) {
      if (!models.has(entry.prop)) {
        const id = propAssetId(entry.prop);
        models.set(entry.prop, this.host.loader.loadAsync(`${this.assetBase}/prop/${id}/${id}.glb`).then(prepareProp)
          .then(async (model) => (await this.warm(model), model)) // its copies share its materials and textures
          .catch((e) => (console.warn(`[live] prop ${id}:`, e), null)));
      }
    }
    for (const entry of entries) {
      const model = await models.get(entry.prop)!;
      if (this.disposed) {
        // let go of while they loaded: what the warm-up uploaded goes too (each model once its load is through)
        for (const m of models.values()) void m.then((loaded) => loaded && freeTree(loaded));
        return;
      }
      if (!model) continue;
      // every spawn is a copy of the untouched model (one shown already may have a picture on its screen)
      const scene = model.clone();
      const hide = archive.get(entry.prop)?.hideMaterials;
      if (hide) {
        scene.traverse((o) => {
          const m = (o as THREE.Mesh).material as THREE.Material | undefined;
          if ((o as THREE.Mesh).isMesh && m && !Array.isArray(m) && hide.includes(m.name)) o.visible = false;
        });
      }
      const root = scene.children[0] ?? scene; // the prefab root: what WorldPosition/WorldRotation move
      if (entry.parts) {
        // the parts, their subtrees and their ancestors stay; every other branch is hidden
        const parts: THREE.Object3D[] = [];
        scene.traverse((o) => entry.parts!.includes(o.name) && parts.push(o));
        if (parts.length < entry.parts.length) console.warn(`[live] prop ${propAssetId(entry.prop)}: parts ${entry.parts} not all found`);
        const keep = new Set<THREE.Object3D>();
        for (const p of parts) {
          p.traverse((c) => keep.add(c));
          for (let a = p.parent; a; a = a.parent) keep.add(a);
        }
        scene.traverse((o) => !keep.has(o) && (o.visible = false));
        // the recorded Move placed the old prefab, which was the part alone: the part's origin goes to the root's
        if (entry.partAtMove) {
          scene.updateMatrixWorld(true);
          for (const p of parts) p.position.copy(p.parent!.worldToLocal(root.getWorldPosition(new THREE.Vector3())));
        }
      }
      venue.add(scene);
      const screens = entry.images?.length ? new TvScreens(scene, this.assetBase, () => this.invalidate()) : null;
      this.roomProps.push({ entry, root, rest: { position: root.position.clone(), quaternion: root.quaternion.clone() }, screens });
    }
    this.invalidate();
  }

  /**
   * The realtime reflection probes (stages 01, 18), after this frame's venue lighting: the engine
   * re-renders them every frame, and the venue changes only with the timelines' lighting (a function of
   * t), so recapture after loading and whenever the lighting's time moved, at most 10 times a second. A
   * skipped capture asks for another frame, so a paused seek still ends with a current one.
   */
  private captureProbes(t: number) {
    if (!this.realtimeProbes.length || !this.venue) return;
    const moved = !!this.lighting && t !== this.probesCapturedAt;
    if (!this.probesDirty && !moved) return;
    const now = performance.now();
    if (!this.probesDirty && now - this.probesRenderedAt < 100) {
      this.again = true;
      return;
    }
    // world matrices are current after posing (the venue's unless it was hidden in the last frame, which updateWorld
    // skips); don't let each of the six renders recompute them
    if (this.venueWorldStale) {
      this.venue.updateMatrixWorld(true);
      this.venueWorldStale = false;
    }
    const scene = this.host.scene;
    const auto = scene.matrixWorldAutoUpdate;
    scene.matrixWorldAutoUpdate = false;
    for (const r of this.realtimeProbes) r.capture(this.renderer, scene, this.probeRoot());
    scene.matrixWorldAutoUpdate = auto;
    this.probesDirty = false;
    this.probesRenderedAt = now;
    this.probesCapturedAt = t;
  }

  /**
   * A concert whose song and MC timelines aren't in any dump (it lists timelines, but no renderers.json exists): the
   * venue keeps its materials' own values. Not set for rooms (With×MEETS lists no timelines: the game lit them with
   * their lightmaps alone) or when the download failed for another reason.
   */
  lightingMissing = false;
  /**
   * The concert has lighting, but some segments' timelines aren't in any dump: they play another hall stage's
   * version (`standIn`) or the export's `fallback` house lights, or stay unlit.
   */
  lightingPartial = false;

  /** Per-segment material lighting of the live (renderers.json), once the venue is in. */
  private async loadStageLighting() {
    if (!this.liveBase) return;
    const { status, json: data } = await this.liveFile<RenderersJson>("renderers.json");
    this.lightingMissing = !data && status === 404 && !!this.index.timelines?.length;
    this.lightingPartial = !!data && (this.index.timelines ?? []).some((s) => !data.timelines[s.timeline] || !!data.timelines[s.timeline].standIn);
    if (!data || this.disposed) return;
    this.renderersData = data;
    const paths = this.venuePaths;
    this.lighting = new StageLighting(
      data, this.index.timelines, (p, tl) => paths.get(p) ?? this.timelineProps?.materialsAt(p, tl) ?? [], this.liveBase,
      (track, values) => this.host.applyAvatarTrack(track, values),
      () => this.invalidate(),
    );
    this.probesDirty = true; // the venue's look changed
    // venue renderers only: timeline props (timeline-props.glb) aren't grouped, nor with the venue's (BGP's `Wire_Densyoku (1)`
    // names the prop Densyoku_2603_merge, alone on its material there)
    this.lighting.sharedWith = (m) => this.venueByGltfMaterial.get(this.venueGltfMaterial.get(m) ?? -1) ?? [m];
    this.lighting.probeTarget = {
      own: (name) => this.venueProbes.find((p) => p.name === name)?.intensity,
      // a track binds by name: every probe of that name (Unity's path binding can't tell them apart either)
      set: (name, intensity) => {
        for (const p of this.venueProbes) {
          if (p.name !== name) continue;
          for (const m of p.users) m.uniforms.uEnvIntensity.value = intensity ?? p.intensity;
        }
      },
    };
    this.wireActivations(); // the snow's module tracks
    this.invalidate();
  }

  /**
   * The venue's moving lights (dmx.json, scripts/export_live_dmx.py): the cues the timelines play on
   * the fixtures (dmx.ts), drawn as beam cones, floor pools and string lights on the venue's own
   * nodes (dmxRender.ts). Absent for lives exported before it.
   */
  private async loadDmx(venue: THREE.Object3D, beforeSetup?: () => void) {
    const base = this.liveBase;
    if (!base) return;
    const { json: data } = await this.liveFile<DmxJson>("dmx.json");
    if (!data || this.disposed) return;
    // a segment's cues load when it's first reached: redraw when they arrive (it may be paused there)
    const load = (path: string): Promise<DmxTimelineJson | null> =>
      fetch(`${base}/${path}`)
        .then((r) => (r.ok ? r.json() : null))
        .finally(() => this.invalidate());
    beforeSetup?.();
    this.dmxFixturePaths = data.fixtures.map((f) => f.path);
    this.dmx = new DmxEngine(data, this.index.timelines, load);
    this.dmxRender = new DmxRenderer(this.dmx, venue, base, () => this.invalidate());
    if (this.timelineProps) this.dmxRender.adoptDecals(this.timelineProps.decals); // whichever loads last
    this.invalidate();
    for (const cam of this.host.cameras) cam.layers.enable(DMX_LAYER);
  }

  /** The video on the venue's screens (screens.json, scripts/export_live_screens.py; venueScreens.ts). */
  private async loadScreens() {
    if (!this.liveBase || !this.index.timelines?.length) return; // only the concerts' timelines play any
    const { json: data } = await this.liveFile<ScreensJson>("screens.json");
    if (!data || this.disposed) return;
    const screens = new VenueScreens(data, this.index.timelines, this.liveBase, this.assetBase, () => this.invalidate());
    this.host.parent.add(screens.group, screens.venueGroup);
    screens.buildAll();
    await this.warm(screens.group); // their programs compile now, not on a song's first frame
    await this.warm(screens.venueGroup);
    screens.hide();
    screens.showVenue(false, () => false); // until the frame loop shows them with the venue
    if (this.disposed) return screens.dispose();
    this.screens = screens;
    this.invalidate();
  }

  /**
   * The timeline prefabs' own meshes (timeline-props.json + .glb, scripts/export_live_timeline_props.py), drawn
   * with the venue's materials; part of the venue, shown with it.
   */
  private async loadTimelineProps() {
    if (!this.liveBase || !this.index.timelines?.length) return;
    const { json } = await this.liveFile<TimelinePropsJson>("timeline-props.json");
    if (!json || this.disposed) return;
    const glb = await this.host.loader.loadAsync(`${this.liveBase}/timeline-props.glb`).catch(() => null);
    if (!glb || this.disposed) return;
    await this.prepareVenue(glb, true);
    // a venue object is on while renderers.json's activations have it on, from its inactive scene state
    const props = new TimelineProps(json, glb, this.index.timelines, (p, t) => this.venueActs?.stateAt(p, t, false).on ?? false);
    if (this.disposed) return props.dispose();
    this.host.parent.add(props.group);
    this.timelineProps = props;
    this.dmxRender?.adoptDecals(props.decals); // the mirror ball's dots read the moving lights' depth
    this.lighting?.rebind(); // their renderer tracks find their materials now
    this.invalidate();
  }

  /**
   * The particle effects the timelines switch on (effects.json, scripts/export_live_effects.py; timelineEffects.ts).
   * They go in with the venue and show with it. Absent for lives exported without them.
   */
  private async loadEffects() {
    if (!this.liveBase || !this.index.timelines?.length) return; // only the concerts' timelines have any
    const { json: data } = await this.liveFile<EffectsJson>("effects.json");
    if (!data || this.disposed) return;
    this.effects = new TimelineEffects(data, this.index.timelines, this.liveBase, () => this.invalidate());
    this.host.parent.add(this.effects.group);
    this.gobosModel = new AvatarGobos();
    this.invalidate();
  }

  /**
   * The venue's crowd (export_live_audience.py: live/crowd/<id>_audience.json + .glb; audience.ts) and the live's
   * audience tracks (audience.json). Absent for venues without one (the rooms) and lives exported before it. A venue
   * whose scene has its own audience figures (the 1st music hall, the off-campus venues: their penlights are in the
   * stage GLB) has <id>_figures.json + .glb instead, drawn the same way; the stage GLB's penlights they replace are hidden.
   */
  private async loadAudience(id: string) {
    const base = `${this.assetBase}/crowd`;
    const get = (file: string): Promise<AudienceStageJson | null> =>
      fetch(`${base}/${file}.json`)
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
    // (the crowd venues' GLBs have the marker too, under their crowd's rigs: the crowd first)
    let file = `${id}_audience`;
    let data = await get(file);
    if (!data && !this.disposed && this.venue?.getObjectByName(FIGURE_PENLIGHT)) data = await get((file = `${id}_figures`));
    if (!data || this.disposed) return;
    const [gltf, tracks] = await Promise.all([
      this.host.loader.loadAsync(`${base}/${file}.glb`).catch((e) => (console.warn(`[live] audience ${id}:`, e), null)),
      this.index.timelines?.length ? this.liveFile<AudienceJson>("audience.json").then((r) => r.json) : Promise.resolve(null),
    ]);
    if (!gltf || this.disposed) return;
    if (data.hide?.length) {
      const hide = new Set(data.hide);
      this.venue?.traverse((o) => {
        if (hide.has((o.userData.name as string | undefined) ?? o.name)) o.visible = false;
      });
    }
    // (the walk's crowds: the live's own tracks only, and no stand-in clip over a reaction where the dump has no timeline)
    const dumpOnly = !!this.host.crowdFromDumpOnly;
    const own = tracks && dumpOnly ? dumpOnlyAudience(tracks) : tracks;
    this.crowdModel = new Audience(gltf.scene, data, base, () => this.invalidate(), own?.penlights);
    // a live without audience tracks (no timeline bundles) still has the operator's reactions (on the stand-in clip);
    // nothing drives the figures (no AudienceAnimationTrack for their venues, which the reactions interrupt)
    const reactions = this.index.audienceReactions ?? [];
    if (!data.figures && (own || (!dumpOnly && reactions.length && this.index.timelines?.length))) {
      const data: AudienceJson = own ?? { stage: this.index.stage ?? null, timelines: {} };
      this.crowdTracks = new AudienceTimeline(data, this.index.timelines, this.liveBase ?? "", () => this.invalidate(), reactions, !dumpOnly);
    }
    this.host.parent.add(this.crowdModel.group);
    this.invalidate();
  }

  /** The venue's own particles (export_live_effects.py --venue; timelineEffects.ts VenueEffects); absent for most venues. */
  private async loadVenueEffects(id: string) {
    const base = `${this.assetBase}/stage-fx`;
    const data: EffectsTimelineJson | null = await fetch(`${base}/${id}.json`)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    if (!data || this.disposed) return;
    this.venueFx = new VenueEffects(data, `${base}/${id}`, () => this.invalidate());
    this.venueFx.hidden = this.fxFilter();
    this.host.parent.add(this.venueFx.group);
    this.wireActivations();
    this.invalidate();
  }

  /**
   * The venue objects the timelines switch (renderers.json activations; venueActivations.ts). Built after batchVenue,
   * whose batches leave hidden renderers out and then follow their visibility.
   */
  private setupActivations(venue: THREE.Object3D) {
    const tls = this.renderersData?.timelines ?? {};
    // the fixtures' own parts (竜胆祭's laser BeamRoots) are switched by DmxEngine.inactiveParts, from dmx.json
    const fixture = (p: string) => this.dmxFixturePaths.some((f) => p === f || p.startsWith(`${f}/`));
    const acts = Object.fromEntries(Object.entries(tls).map(([k, v]) => [k, v.activations?.filter((a) => !fixture(a.path))]));
    if (!Object.values(acts).some((a) => a?.length)) return;
    this.venueActs = new VenueActivations(venue, this.index.timelines ?? [], acts);
    const missing = this.venueActs.missing;
    if (missing.length) console.info(`[live] activations on objects the venue export doesn't have: ${missing.join(", ")}`);
    this.wireActivations();
  }

  /** The venue's particle systems follow the activations and the module tracks too, whichever loads last. */
  private wireActivations() {
    const acts = this.venueActs;
    if (acts && this.venueFx) this.venueFx.setActivations(acts.trackedPaths, (p, t, initial) => acts.stateAt(p, t, initial));
    const lighting = this.lighting;
    if (lighting && this.venueFx) this.venueFx.setParticleTracks(lighting.particlePaths(), (p, t) => lighting.particleValues(p, t));
  }

  /** Draw the venue's like renderers as batches (venueBatch.ts). */
  private batchVenue(venue: THREE.Object3D) {
    if (this.disposed) return;
    try {
      // (the host's own picks drawn apart too, as a track's materials are)
      const apart = this.host.keepApart;
      const driven = this.lighting?.drivenMaterials() ?? new Set<THREE.Material>();
      if (apart) for (const m of this.venueMeshes) if (!Array.isArray(m.material) && apart(m)) driven.add(m.material);
      batchVenue(venue, this.venueMeshes, {
        sourceOf: (m) => this.venueSources.get(m),
        driven,
        skipLayer: DMX_LAYER,
        onBatch: (batch, meshes) => {
          this.dmxRender?.replaceReceivers(batch, meshes);
          this.venueBatched = { batched: this.venueBatched.batched + meshes.length, batches: this.venueBatched.batches + 1 };
        },
      });
    } catch (e) {
      console.warn("[live] venue batching:", e); // the batches made so far stand; the rest draw as before
    }
    this.invalidate();
  }

  /** The DMX engine and renderer, for debugging in devtools (window.__liveStage.lights). */
  get lights() {
    return this.dmx ? { engine: this.dmx, renderer: this.dmxRender } : null;
  }
}
