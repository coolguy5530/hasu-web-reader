/**
 * The video the show timelines play on the venue's screens (scripts/export_live_screens.py: screens.json and
 * live/screen/<clip>.mp4; docs/live-viewer.md, "Venue screens").
 *
 * A segment's timeline plays a clip on the venue's VideoPlayer, which renders into a RenderTexture that the
 * screens in the timeline prefab sample: 竜胆祭's lyric folding screens, The Buds' projection on the school
 * building, BGP's Overture screen. Inspix.Timeline.VideoPlayableMixerBehaviour (5.1.0, ProcessFrame 0x5007B4C)
 * drives the player: cleared to black when the clip is set at the segment's start, paused while no clip plays,
 * playing at the clip's time inside one (re-seeking when the timeline jumps 0.2 s or more), and at the clip's
 * end HoldMovie (0x50080F0) seeks to its length in whole seconds and pauses, so the last frame stays up. The
 * screens are prefab objects: they exist only while their segment plays, inside their ActivationTrack windows.
 *
 * Shaders, from their Metal programs (Universal Forward):
 * - Shader Graphs/RS_LyricAdd: base(uv) × _BaseColor × sRGB(_EmitionMapColor) × emission(uv), alpha from
 *   _Default_LightMap (white when unassigned), blended SrcAlpha One without depth writes. On these materials
 *   both maps are the video.
 * - Shader Graphs/RS_YaezakiDisplay: lerp(_MainTex, _StopMovieTex, _MovieSwitch) × _ScreenAOTex × sRGB(
 *   _DisplayOverlayColor) × _ScreenDotAlphaTexture(uv × _DotRepeat) × _MovieAlpha + _RefColor, opaque.
 * - Shader Graphs/RS_DomeDisplay (stage 30): lerp(_MainTex, _StopMovieTex, _MovieSwitch) × _ScreenAOTex × overlay(
 *   _ScreenDotAlphaTexture(uv × _DotRepeat) × _MovieAlpha, sRGB(_DisplayOverlayColor)) + _ReRrangeTex(uv1) ×
 *   _RefColor, opaque; overlay(a, b) = a ≤ 0.5 ? 2ab : 1 − 2(1 − a)(1 − b), the dots the base (_Threshold,
 *   _repeatX/Y and _X/_Y are leftovers the program doesn't read).
 * Screens of the stage scene itself (screens.json "venue": stage 30's OffScreen_2501, off, no stage-30 movie surviving)
 * are part of the venue: drawn with it and its stage dressing (showVenue), not per segment.
 * Shader Graph converts a colour property to sRGB before using it; the project renders in gamma space, so
 * textures are sampled as stored and the output written as is.
 */
import * as THREE from "three";
import { assetUrl } from "../remoteAssets";

interface MaterialJson {
  name: string;
  shader: string;
  floats: Record<string, number>;
  colors: Record<string, number[]>;
  /** texture slots that sample the video */
  movie: string[];
  tex: Record<string, [string, number[]]>;
}

interface ScreenJson {
  path: string;
  /** seconds from the segment start; null: to its end */
  windows: [number, number | null][];
  /** world, column-major, Unity space */
  matrix: number[];
  mesh: { position: number[]; uv: number[]; uv1?: number[]; index: number[][] };
  materials: (MaterialJson | null)[];
}

interface TimelineJson {
  videos: { clip: string; start: number; end: number; clipIn: number }[];
  screens: ScreenJson[];
}

export interface ScreensJson {
  format: string;
  clips: Record<string, { file: string; duration: number; width: number; height: number }>;
  textures: Record<string, { file: string; wrap: number[] }>;
  timelines: Record<string, TimelineJson>;
  /**
   * the stage scene's own screens, drawn with the venue; clips: movies on them by live time (stage 30's rebuilt from the
   * broadcast, scripts/screen_recon.py), on the materials' movie slots, each held at its last frame to its end
   */
  venue?: { source?: string; screens: ScreenJson[]; clips?: { clip: string; start: number; end: number }[] };
}

/** Shader Graph's linear-to-sRGB conversion of a colour property, as the programs compute it. */
function srgb(c: number[]): THREE.Vector3 {
  const f = (x: number) => (x <= 0.0031308 ? x * 12.9232101 : 1.055 * Math.pow(Math.abs(x), 1 / 2.4) - 0.055);
  return new THREE.Vector3(f(c[0]), f(c[1]), f(c[2]));
}

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const LYRIC_FRAG = /* glsl */ `
uniform sampler2D uBase;
uniform sampler2D uEmit;
uniform sampler2D uAlpha;
uniform vec3 uBaseColor;
uniform vec3 uEmitColor;
varying vec2 vUv;
void main() {
  vec3 c = uEmitColor * texture2D(uEmit, vUv).rgb * texture2D(uBase, vUv).rgb * uBaseColor;
  gl_FragColor = vec4(c, texture2D(uAlpha, vUv).r);
}`;

const YAEZAKI_FRAG = /* glsl */ `
uniform sampler2D uMain;
uniform sampler2D uDot;
uniform sampler2D uAO;
uniform sampler2D uStop;
uniform vec3 uOverlay;
uniform vec3 uRef;
uniform vec2 uDotRepeat;
uniform float uMovieAlpha;
uniform float uMovieSwitch;
varying vec2 vUv;
void main() {
  vec3 overlay = uOverlay * texture2D(uDot, vUv * uDotRepeat).rgb * uMovieAlpha;
  vec3 movie = mix(texture2D(uMain, vUv).rgb, texture2D(uStop, vUv).rgb, uMovieSwitch) * texture2D(uAO, vUv).rgb;
  gl_FragColor = vec4(movie * overlay + uRef, 1.0);
}`;

const DOME_VERT = /* glsl */ `
attribute vec2 uv1;
varying vec2 vUv;
varying vec2 vUv1;
void main() {
  vUv = uv;
  vUv1 = uv1;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const DOME_FRAG = /* glsl */ `
uniform sampler2D uMain;
uniform sampler2D uDot;
uniform sampler2D uAO;
uniform sampler2D uStop;
uniform sampler2D uReflection;
uniform vec3 uOverlay;
uniform vec3 uRef;
uniform vec2 uDotRepeat;
uniform float uMovieAlpha;
uniform float uMovieSwitch;
varying vec2 vUv;
varying vec2 vUv1;
void main() {
  vec3 a = texture2D(uDot, vUv * uDotRepeat).rgb * uMovieAlpha;
  vec3 overlay = mix(2.0 * a * uOverlay, 1.0 - 2.0 * (1.0 - a) * (1.0 - uOverlay), step(0.5, a));
  vec3 movie = mix(texture2D(uMain, vUv).rgb, texture2D(uStop, vUv).rgb, uMovieSwitch) * texture2D(uAO, vUv).rgb;
  gl_FragColor = vec4(movie * overlay + texture2D(uReflection, vUv1).rgb * uRef, 1.0);
}`;

const WRAP = [THREE.RepeatWrapping, THREE.ClampToEdgeWrapping, THREE.MirroredRepeatWrapping];
/** Unity space (left-handed) to three's: x negated */
const FLIP = new THREE.Matrix4().makeScale(-1, 1, 1);

/** One clip's player: a muted <video> and its texture, black until its first frame is up. */
class ClipPlayer {
  readonly video: HTMLVideoElement;
  readonly texture: THREE.VideoTexture;
  private framed = false;

  /** The clip couldn't be loaded: its screens stay black and export doesn't wait for it. */
  failed = false;

  constructor(url: string, onFrame: () => void) {
    const v = (this.video = document.createElement("video"));
    v.muted = true;
    v.playsInline = true;
    v.crossOrigin = "anonymous";
    v.preload = "auto";
    v.src = url;
    this.texture = new THREE.VideoTexture(v);
    this.texture.colorSpace = THREE.NoColorSpace; // gamma-space project: sample as stored
    const frame = () => {
      this.framed = true;
      // VideoTexture uploads on requestVideoFrameCallback, which a paused seek or a hidden tab (offline export)
      // may not run before the next draw: upload this frame with it
      this.texture.needsUpdate = true;
      onFrame();
    };
    v.addEventListener("seeked", frame);
    v.addEventListener("loadeddata", frame);
    v.addEventListener("error", () => {
      this.failed = true;
      console.warn(`[live] screen video ${url}:`, v.error?.message ?? v.error);
      onFrame();
    });
  }

  /**
   * Whether the texture holds a frame of the clip (else the screen is black, as after clearVideoTexture). Once it
   * has one it keeps it through later seeks, like the RenderTexture, which only the clip being set clears.
   */
  get ready(): boolean {
    return this.framed && !this.failed;
  }

  /** Show the clip at `time`, playing at `rate` or paused. */
  sync(time: number, playing: boolean, rate: number) {
    const v = this.video;
    if (this.failed) return;
    if (playing) {
      if (v.playbackRate !== rate) v.playbackRate = rate;
      // the mixer's re-seek threshold; not while a seek is still on its way (a slow connection would never land one)
      if (!v.seeking && Math.abs(v.currentTime - time) >= 0.2) v.currentTime = time;
      if (v.paused) void v.play().catch(() => {}); // autoplay rules: muted video may play without a gesture
    } else {
      if (!v.paused) v.pause();
      if (!v.seeking && Math.abs(v.currentTime - time) > 0.5 / 30) v.currentTime = time;
    }
  }

  /** The frame for `time` is up (offline export waits for it), or the clip failed. */
  at(time: number): boolean {
    const v = this.video;
    return this.failed || (this.framed && !v.seeking && Math.abs(v.currentTime - time) <= 0.5 / 30);
  }

  pause() {
    if (!this.video.paused) this.video.pause();
  }

  dispose() {
    this.video.pause();
    this.video.removeAttribute("src");
    this.video.load();
    this.texture.dispose();
  }
}

/** A material property the timelines' renderer tracks can set: the track's value, or the material's own (null). */
interface Binding {
  property: string;
  kind: "color" | "float" | "texture";
  set: (v: number[] | number | string | null) => void;
}

/** The renderer tracks in force on the screens (StageLighting.rendererValue / rendererTexture at this time). */
export interface ScreenTracks {
  value(path: string, property: string): number[] | number | null;
  texture(path: string, property: string): string | null;
}

/** A segment's screens: their meshes and materials. */
interface Built {
  root: THREE.Group;
  screens: { json: ScreenJson; mesh: THREE.Mesh; bindings: Binding[] }[];
  /** the materials' video slots, set to the playing clip's texture (or black) each frame */
  movieUniforms: THREE.IUniform<THREE.Texture>[];
}

export class VenueScreens {
  readonly group = new THREE.Group();
  /** the venue's own screens (screens.json "venue"); LiveStage shows them with the venue */
  readonly venueGroup = new THREE.Group();
  private venue: Built | null = null;
  /** the clip on the venue's own screens now */
  private venueClip: string | null = null;
  private built = new Map<string, Built>();
  private players = new Map<string, ClipPlayer>();
  private textures = new Map<string, THREE.Texture>();
  private loader = new THREE.TextureLoader();
  private black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  private white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  private shown: string | null = null;

  constructor(
    private data: ScreensJson,
    private timelines: { start: number; timeline: string }[],
    private liveBase: string,
    private assetBase: string,
    private invalidate: () => void,
  ) {
    this.group.name = "venueScreens";
    this.venueGroup.name = "venueOwnScreens";
    this.venueGroup.visible = false;
    this.black.needsUpdate = this.white.needsUpdate = true;
    for (const tl of Object.values(data.timelines)) tl.videos.sort((a, b) => a.start - b.start); // at() takes the last started
  }

  /** Build every segment's screens and show them (to compile their programs before playback reaches them); hide() after. */
  buildAll() {
    for (const [key, tl] of Object.entries(this.data.timelines)) this.build(key, tl).root.visible = true;
    if (this.data.venue) {
      this.venue ??= this.buildScreens("venue", this.data.venue.screens, this.venueGroup);
      this.venue.root.visible = this.venueGroup.visible = true;
    }
  }

  /**
   * The venue's own screens: shown with the venue, each where `shows` says its top-level object is (venueSets.ts), with
   * the clip for time t on them, `playing` at `rate`.
   */
  showVenue(venueShown: boolean, shows: (name: string) => boolean, t = 0, playing = false, rate = 1) {
    this.venueGroup.visible = venueShown && !!this.venue;
    if (!this.venue) return;
    let anyShown = false;
    if (venueShown) {
      for (const { json, mesh } of this.venue.screens) anyShown = (mesh.visible = shows(json.path.split("/")[0])) || anyShown;
    }
    // no video decoding for screens nobody sees (the other stage dressing): a phone has few decoders
    const now = anyShown ? this.venueAt(t) : null;
    if (this.venueClip && this.venueClip !== now?.clip) {
      this.players.get(this.venueClip)?.dispose();
      this.players.delete(this.venueClip);
    }
    this.venueClip = now?.clip ?? null;
    if (!anyShown) return;
    let tex: THREE.Texture = this.black; // the material's own _MainTex is black too (off)
    if (now) {
      const p = this.player(now.clip);
      p.sync(now.time, playing && now.running, rate);
      if (p.ready) tex = p.texture;
    }
    for (const u of this.venue.movieUniforms) u.value = tex;
  }

  /** The venue clip at live time t and the time in it (held at its last frame). */
  private venueAt(t: number) {
    // venue clips are only the movies rebuilt from the broadcast (screen_recon.py; 蓮華祭's and 撫子祭's play through the
    // timelines), in the beta lane only (user, 2026-12-20; docs/beta.md): the site shows those screens off
    if (!__BETA__ && !import.meta.env.DEV) return null;
    const c = this.data.venue?.clips?.find((x) => x.start <= t && t < x.end);
    if (!c) return null;
    const last = Math.max(0, this.data.clips[c.clip].duration - 1 / 30);
    return { clip: c.clip, time: Math.min(t - c.start, last), running: t - c.start < last };
  }

  /**
   * What's on the screens at time t of the live: the segment with screens, the time in it, and the clip the
   * mixer has on the player (the one playing now, else the last one started, held) at its time, `running`
   * while it plays on (not before its start, past its end or held at its last frame).
   */
  private at(t: number) {
    let seg: { start: number; timeline: string } | undefined;
    for (const s of this.timelines) if (s.start <= t) seg = s;
    const tl = seg && this.data.timelines[seg.timeline];
    if (!seg || !tl) return null;
    const local = t - seg.start;
    let video: TimelineJson["videos"][number] | undefined;
    for (const v of tl.videos) if (v.start <= local) video = v;
    if (!video) return { key: seg.timeline, tl, local, clip: null, time: 0, running: false };
    const hold = Math.floor(this.data.clips[video.clip].duration); // HoldMovie: VideoPlayer.time = (long)length
    const inClip = local < video.end;
    const time = Math.min((inClip ? local : video.end) - video.start + video.clipIn, hold);
    return { key: seg.timeline, tl, local, clip: video.clip, time, running: inClip && time < hold };
  }

  /** The screens and video at time t of the live; `playing` at `rate` (the clock's). */
  update(t: number, playing: boolean, rate: number, tracks?: ScreenTracks) {
    const now = this.at(t);
    const key = now?.key ?? null;
    if (key !== this.shown) {
      if (this.shown) this.built.get(this.shown)!.root.visible = false;
      // the clips another segment plays: let them go (a phone keeps only so many video decoders and buffers)
      const keep = new Set(now ? now.tl.videos.map((v) => v.clip) : []);
      if (this.venueClip) keep.add(this.venueClip);
      for (const [clip, p] of this.players) {
        if (keep.has(clip)) continue;
        p.dispose();
        this.players.delete(clip);
      }
      this.shown = key;
    }
    for (const [clip, p] of this.players) if (clip !== now?.clip && clip !== this.venueClip) p.pause(); // only the clip on the player plays
    if (!now) return;
    const b = this.build(now.key, now.tl);
    b.root.visible = true;
    for (const { json, mesh, bindings } of b.screens) {
      mesh.visible = json.windows.some(([s, e]) => now.local >= s && (e === null || now.local < e));
      // the timelines' renderer tracks fade them in and out (The Buds' _BaseColor) and dim them (BGP's overlay)
      if (mesh.visible) for (const bd of bindings) bd.set(bd.kind === "texture" ? (tracks?.texture(json.path, bd.property) ?? null) : (tracks?.value(json.path, bd.property) ?? null));
    }
    let tex: THREE.Texture = this.black; // cleared when the clip is set, until its first frame
    if (now.clip) {
      const p = this.player(now.clip);
      p.sync(now.time, playing && now.running, rate);
      if (p.ready) tex = p.texture;
    }
    for (const u of b.movieUniforms) u.value = tex;
  }

  /** Offline export: put the clips on the frame for t (paused) and say whether they're up; `timelines` false: the venue's own only. */
  readyAt(t: number, timelines = true): boolean {
    const v = this.venueAt(t);
    if (v) {
      const p = this.player(v.clip);
      p.sync(v.time, false, 1);
      if (!p.at(v.time)) return false;
    }
    if (!timelines) return true; // the plain look: the timelines' screens aren't drawn
    const now = this.at(t);
    if (!now?.clip) return true;
    const p = this.player(now.clip);
    p.sync(now.time, false, 1);
    return p.at(now.time);
  }

  hide() {
    for (const b of this.built.values()) b.root.visible = false;
    for (const [clip, p] of this.players) if (clip !== this.venueClip) p.pause(); // the venue's own screens go on
    this.shown = null;
  }

  dispose() {
    for (const p of this.players.values()) p.dispose();
    for (const t of this.textures.values()) t.dispose();
    for (const b of [...this.built.values(), ...(this.venue ? [this.venue] : [])]) {
      b.root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) {
          m.geometry.dispose();
          for (const mat of [m.material].flat()) mat.dispose();
        }
      });
    }
    this.venueGroup.removeFromParent();
    this.black.dispose();
    this.white.dispose();
    this.group.removeFromParent();
  }

  private player(clip: string): ClipPlayer {
    let p = this.players.get(clip);
    if (!p) {
      const c = this.data.clips[clip];
      p = new ClipPlayer(assetUrl(`${this.assetBase}/${c.file}`), () => this.invalidate());
      this.players.set(clip, p);
    }
    return p;
  }

  /**
   * A texture a renderer track puts on a screen (renderers.json's, a file under the live folder), wrapped like the
   * slot's own texture (renderers.json doesn't say; a tiled slot keeps tiling).
   */
  private trackTexture(file: string, like: THREE.Texture): THREE.Texture {
    const key = `track:${file}|${like.wrapS}|${like.wrapT}`;
    let t = this.textures.get(key);
    if (!t) {
      t = this.loader.load(`${this.liveBase}/${file}`, () => this.invalidate());
      t.colorSpace = THREE.NoColorSpace; // flipY as loaded: the screens use Unity's uv, not the venue GLB's flipped one
      t.wrapS = like.wrapS;
      t.wrapT = like.wrapT;
      this.textures.set(key, t);
    }
    return t;
  }

  private texture(name: string | undefined): THREE.Texture {
    if (!name) return this.white;
    let t = this.textures.get(name);
    if (!t) {
      const info = this.data.textures[name];
      t = this.loader.load(`${this.liveBase}/${info.file}`, () => this.invalidate());
      t.colorSpace = THREE.NoColorSpace;
      t.wrapS = WRAP[info.wrap[0]] ?? THREE.RepeatWrapping;
      t.wrapT = WRAP[info.wrap[1]] ?? THREE.RepeatWrapping;
      this.textures.set(name, t);
    }
    return t;
  }

  private build(key: string, tl: TimelineJson): Built {
    let b = this.built.get(key);
    if (b) return b;
    b = this.buildScreens(key, tl.screens, this.group);
    this.built.set(key, b);
    return b;
  }

  private buildScreens(name: string, list: ScreenJson[], parent: THREE.Group): Built {
    const root = new THREE.Group();
    root.name = name;
    const movieUniforms: THREE.IUniform<THREE.Texture>[] = [];
    const screens = list.map((json) => {
      const geo = new THREE.BufferGeometry();
      const p = json.mesh.position.slice();
      for (let i = 0; i < p.length; i += 3) p[i] = -p[i]; // Unity's x
      geo.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
      if (json.mesh.uv.length) geo.setAttribute("uv", new THREE.Float32BufferAttribute(json.mesh.uv, 2));
      if (json.mesh.uv1?.length) geo.setAttribute("uv1", new THREE.Float32BufferAttribute(json.mesh.uv1, 2));
      const index: number[] = [];
      json.mesh.index.forEach((sub, slot) => {
        const start = index.length;
        for (let i = 0; i < sub.length; i += 3) index.push(sub[i], sub[i + 2], sub[i + 1]); // mirrored: flip the winding
        geo.addGroup(start, sub.length, slot);
      });
      geo.setIndex(index);
      const bindings: Binding[] = [];
      const mats = json.materials.map((m) => this.material(m, movieUniforms, bindings));
      const mesh = new THREE.Mesh(geo, mats);
      mesh.name = json.path;
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(FLIP).multiply(new THREE.Matrix4().fromArray(json.matrix)).multiply(FLIP);
      mesh.matrixWorldNeedsUpdate = true;
      mesh.frustumCulled = false;
      root.add(mesh);
      return { json, mesh, bindings };
    });
    root.visible = false;
    parent.add(root);
    return { root, screens, movieUniforms };
  }

  private material(m: MaterialJson | null, movieUniforms: THREE.IUniform<THREE.Texture>[], bindings: Binding[]): THREE.Material {
    if (!m) return new THREE.MeshBasicMaterial({ visible: false }); // a slot without the video: not a screen
    const slot = (name: string): THREE.IUniform<THREE.Texture> => {
      const u = { value: m.movie.includes(name) ? this.black : this.texture(m.tex[name]?.[0]) };
      if (m.movie.includes(name)) movieUniforms.push(u);
      else {
        const own = u.value;
        bindings.push({ property: name, kind: "texture", set: (v) => (u.value = typeof v === "string" ? this.trackTexture(v, own) : own) });
      }
      return u;
    };
    /** a colour uniform: sRGB-converted like Shader Graph does a colour property, or as stored */
    const color = (name: string, fallback: number[], convert: boolean) => {
      const own = m.colors[name] ?? fallback;
      const toVec = (c: number[]) => (convert ? srgb(c) : new THREE.Vector3(c[0], c[1], c[2]));
      const u = { value: toVec(own) };
      bindings.push({ property: name, kind: "color", set: (v) => u.value.copy(toVec(Array.isArray(v) ? v : own)) });
      return u;
    };
    const float = (name: string, fallback: number) => {
      const own = m.floats[name] ?? fallback;
      const u = { value: own };
      bindings.push({ property: name, kind: "float", set: (v) => (u.value = typeof v === "number" ? v : own) });
      return u;
    };
    const cull = m.floats._Cull ?? 2;
    const side = cull === 0 ? THREE.DoubleSide : cull === 1 ? THREE.BackSide : THREE.FrontSide;
    if (m.shader === "Shader Graphs/RS_DomeDisplay") {
      return new THREE.ShaderMaterial({
        name: m.name,
        vertexShader: DOME_VERT,
        fragmentShader: DOME_FRAG,
        side,
        uniforms: {
          uMain: slot("_MainTex"),
          uDot: slot("_ScreenDotAlphaTexture"),
          uAO: slot("_ScreenAOTex"),
          uStop: slot("_StopMovieTex"),
          uReflection: slot("_ReRrangeTex"),
          uOverlay: color("_DisplayOverlayColor", [1, 1, 1, 1], true),
          uRef: color("_RefColor", [0, 0, 0, 1], false),
          uDotRepeat: { value: new THREE.Vector2(m.floats._DotRepeatX ?? 1, m.floats._DotRepeatY ?? 1) },
          uMovieAlpha: float("_MovieAlpha", 1),
          uMovieSwitch: float("_MovieSwitch", 0),
        },
      });
    }
    if (m.shader === "Shader Graphs/RS_YaezakiDisplay") {
      return new THREE.ShaderMaterial({
        name: m.name,
        vertexShader: VERT,
        fragmentShader: YAEZAKI_FRAG,
        side,
        uniforms: {
          uMain: slot("_MainTex"),
          uDot: slot("_ScreenDotAlphaTexture"),
          uAO: slot("_ScreenAOTex"),
          uStop: slot("_StopMovieTex"),
          uOverlay: color("_DisplayOverlayColor", [1, 1, 1, 1], true),
          uRef: color("_RefColor", [0, 0, 0, 1], false),
          uDotRepeat: { value: new THREE.Vector2(m.floats._DotRepeatX ?? 1, m.floats._DotRepeatY ?? 1) },
          uMovieAlpha: float("_MovieAlpha", 1),
          uMovieSwitch: float("_MovieSwitch", 0),
        },
      });
    }
    // Shader Graphs/RS_LyricAdd (export_live_screens.py reports any other screen shader)
    return new THREE.ShaderMaterial({
      name: m.name,
      vertexShader: VERT,
      fragmentShader: LYRIC_FRAG,
      side,
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.SrcAlphaFactor,
      blendDst: THREE.OneFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneFactor,
      uniforms: {
        uBase: slot("_Base_color"),
        uEmit: slot("_EmitionMap"),
        uAlpha: slot("_Default_LightMap"),
        uBaseColor: color("_BaseColor", [1, 1, 1, 1], false),
        uEmitColor: color("_EmitionMapColor", [1, 1, 1, 1], true),
      },
    });
  }
}
