import * as THREE from "three";
import { LiveCast } from "../live/liveCast";
import { ChunkStore, type LiveIndex } from "../live/motion";
import { PlaybackClock } from "../live/clock";
import { OnAirCamera } from "../live/onAirCamera";
import { stageCameras, type FixedCameraSetting } from "../live/fixedCamera";
import { qrot, toGltfT, type Vec3 } from "../live/humanoid";
import { unityEuler, type CameraPose } from "../live/broadcastCamera";
import type { AudienceStageJson } from "../live/audience";
import { liveSongs } from "../live/setlist";
import { assetUrl } from "../remoteAssets";
import { NO_RECORDING, type PerformanceShow, type PerformanceSong, type PerformanceTrack, type ViewAdjust, type ViewLimits } from "./performance";
import type { CampusStage } from "./campusStage";
import { areaReach, type Reach } from "./halls";

/**
 * A recorded Fes×LIVE concert played on its own stage on the walk (port plan item 13): the Unity walk's `LiveShow`, on
 * the site's own parts. The members are the recording's (liveCast.ts, as the choreo viewer poses them), each song plays
 * to its stretch of the concert's audio (PlaybackClock, the audio the master clock), the venue plays the song's own
 * timeline in place (its lighting, moving lights, screens, effects and crowd: LiveVenue.enableParts on the campus's own
 * venue, its clock the show's), and the views are the game's: the broadcast's switcher (On air, onAirCamera.ts), the
 * song's own cameras (Song camera), then the venue's fixed Arena and Stand cameras (stageCameras.json), which a drag
 * turns within their rotateAngleLimit and the wheel zooms within their fovRange, kept where they're left.
 *
 * The walking player stays one of the crowd, as herself (the user, 2026-12-25): she isn't one of the cast. The songs'
 * lighting reaches only the cast: its avatar tracks write the materials of the members a track names (the cast's rigs,
 * applyAvatarTrack), and nothing in it writes the toon shaders' shared light (toonGlobals), so she keeps the walk's.
 */

/** The wheel's zoom on the fixed cameras: degrees of field of view a step (a notch). */
const ZOOM_STEP = 2;
/** The views where the songs have their own cameras and the recording the broadcast's switcher. */
const ON_AIR = "On air";
const SONG_CAMERA = "Song camera";

/** A song of the concert: its segment of the live and who's on stage in it. */
export interface LiveSong extends PerformanceSong {
  timeline: string;
  performers: number[];
}

export type { Reach };

/** Whether a point (three.js) is over a reach's floor. */
export const inReach = (r: Reach, p: { x: number; y: number; z: number }) =>
  p.x >= r.x0 && p.x <= r.x1 && p.z >= r.z0 && p.z <= r.z1 && Math.abs(p.y - r.y) < 2;

export interface LiveShowOptions {
  /** The songs' chip (the Unity walk's note: what the data lacks), or none. */
  note?: string | null;
  /**
   * Whether the songs' own timelines play on the venue (its moving lights, screens, effects and the timelines' props,
   * switched on for a song); off, the venue stays as it is (a concert without song lighting in the data). On by default.
   */
  lit?: boolean;
  /** The game's song jackets by song timeline (songJackets): the picker's tiles. */
  jackets?: Readonly<Record<string, string>>;
}

let jacketsOnce: Promise<Readonly<Record<string, string>>> | null = null;
/**
 * The game's song jackets by song timeline (public/data/song_jackets.json: masterdata musics.tsv's JacketId, the table
 * the front page's setlists are built from), fetched once a page; none (logged) where it didn't load.
 */
export function songJackets(): Promise<Readonly<Record<string, string>>> {
  jacketsOnce ??= fetch(`${import.meta.env.BASE_URL}data/song_jackets.json`)
    .then((r) => (r.ok ? (r.json() as Promise<{ timelines: Record<string, string> }>) : Promise.reject(new Error(`${r.status}`))))
    .then((j) => j.timelines)
    .catch((e) => {
      console.warn("[campus] song jackets unavailable:", e);
      jacketsOnce = null; // (tried again with the next concert)
      return {};
    });
  return jacketsOnce;
}

export class LiveShow implements PerformanceShow {
  readonly songs: LiveSong[];
  readonly views: string[];
  /** Whether its songs' timelines play on the venue (LiveShowOptions.lit). */
  readonly lit: boolean;
  /** A song's track opened ahead of begin (primeTrack), and which song. */
  private primed: { song: PerformanceSong; track: SongTrack } | null = null;
  private cast: LiveCast | null = null;
  private store: ChunkStore;
  /** The broadcast's switcher, made at the first start (its track is the whole concert's: not fetched on every walk). */
  private onAirCam: OnAirCamera | null = null;
  /** Which start the venue's show parts were asked for (a leave and a quick start again mustn't take the old one's). */
  private partsAsked = 0;
  private fixed: FixedCameraSetting[];
  private song: LiveSong | null = null;
  private view = 0;
  /** The venue's show parts are in (enableParts resolved) for the song begun. */
  private partsIn = false;
  private partsOn = false;
  /** The pose On air drew last this song (a camera it can't draw holds it). */
  private onAirLast: CameraPose | null = null;
  private track: SongTrack | null = null;
  /** The show time drawn last (s on the live's clock). */
  showTime = 0;

  constructor(
    private stage: CampusStage,
    readonly index: LiveIndex,
    readonly liveBase: string,
    private liveId: string,
    readonly title: string,
    readonly subtitle: string | null,
    private concert: string,
    private reach: Reach,
    readonly crowd: boolean,
    opts: LiveShowOptions = {},
  ) {
    this.lit = opts.lit ?? true;
    this.store = new ChunkStore(liveBase, index);
    const cams = stageCameras(index.stage);
    this.fixed = cams ? [cams.arena, cams.stand] : [];
    const date = dateOf(liveId);
    const note = opts.note ?? null;
    const gaps = index.gaps ?? [];
    // the choreo viewer's setlist (setlist.ts: the English title, else the label's; the Japanese when it differs)
    const timeline = new Map((index.timelines ?? []).map((t) => [t.start, t.timeline]));
    this.songs = songsOf(index).map((s) => ({
      title: s.label,
      subtitle: [s.sub, concert, date].filter(Boolean).join("  ·  "),
      ja: s.sub || null,
      jacket: opts.jackets?.[timeline.get(s.start) ?? ""] ?? null,
      note,
      // (the recording's gaps: the performers hold their last frame, LiveShow.Song.NoteAt)
      noteAt: (seconds: number) => (gaps.some(([a, b]) => s.start + seconds >= a && s.start + seconds < b) ? NO_RECORDING : note),
      start: s.start,
      length: s.end - s.start,
      timeline: timeline.get(s.start) ?? "",
      performers: index.members.filter((m) => onStageDuring(m.visibility ?? [], s.start, s.end)).map((m) => m.characterId),
    }));
    // the song's own cameras first where the songs have them (after On air where the recording has the switcher), then
    // the game's fixed cameras
    // (a concert whose timelines don't play has no song cameras either: LiveShow.SongCameras)
    const song = this.lit && (index.timelineCameras?.length ?? 0) > 0;
    const onAir = OnAirCamera.offered(index);
    this.views = [...(song && onAir && index.camera ? [ON_AIR] : []), ...(song ? [SONG_CAMERA] : []), ...(this.fixed.length ? ["Arena", "Stand"] : [])];
  }

  /** Whether a point (three.js, the campus's space) is in reach: over the floor the show starts from. */
  inReach(p: { x: number; y: number; z: number }): boolean {
    return inReach(this.reach, p);
  }

  hiddenMembers(song: PerformanceSong): readonly number[] {
    return (song as LiveSong).performers;
  }

  readonly walkable = true;
  // (she stays where she stands, one of the crowd, even in a song her recorded self sings: the user, 2026-12-25)
  readonly hidesPlayer = false;

  get preparing(): boolean {
    const s = this.song;
    if (!s || !this.cast) return false;
    // the venue's show parts, the song's first motion, the costumes on stage at its start, and the switcher's track
    // (asked for here: the session doesn't draw the show, which would fetch them, while it prepares)
    const t = s.start + 0.05;
    this.cast.prefetch(t);
    const ready = this.partsIn && this.store.isReady(t) && !this.cast.pendingStageModels(t).length && (!this.onAirCam || this.onAirCam.ready);
    // the song's audio waits with it, from its start
    if (ready) this.track?.go();
    return !ready;
  }

  get limits(): ViewLimits {
    const c = this.viewKind(this.view) === "fixed" ? this.fixed[this.fixedIndex(this.view)] : null;
    if (!c) return { yaw: 0, pitchMin: 0, pitchMax: 0, distanceMin: 0, distanceMax: 0, easeBack: false };
    const l = c.rotateAngleLimit;
    return { yaw: l, pitchMin: -l, pitchMax: l, distanceMin: (c.fovRange[0] - c.fov) / ZOOM_STEP, distanceMax: (c.fovRange[1] - c.fov) / ZOOM_STEP, easeBack: false };
  }

  openTrack(song: PerformanceSong): PerformanceTrack {
    // (made, and its audio started, in the tap or key that picked the song: a phone lets that element play from then on;
    // or made there ahead of the show, primeTrack, while its stage loads)
    this.track?.dispose();
    const primed = this.primed?.song === song ? this.primed.track : null;
    this.dropPrimed(primed);
    // (versioned, from the file's own path: an <audio> element skips the fetch wrapper that versions links, as in LiveViewer)
    this.track = primed ?? new SongTrack(assetUrl(`/assets/live/${this.liveId}/audio.m4a`), song.start, song.length);
    return this.track;
  }

  /**
   * A song's track made now, in the tap or key that picked it, for a show that begins later (its stage loads first: the
   * hall concerts): openTrack takes it then. A phone lets the element play only if it started in the tap.
   */
  primeTrack(song: PerformanceSong) {
    this.dropPrimed();
    this.primed = { song, track: new SongTrack(assetUrl(`/assets/live/${this.liveId}/audio.m4a`), song.start, song.length) };
  }

  /** The primed track freed (the show never began), unless it's `keep`. */
  dropPrimed(keep: SongTrack | null = null) {
    if (this.primed && this.primed.track !== keep) this.primed.track.dispose();
    this.primed = null;
  }

  begin(song: PerformanceSong) {
    this.song = song as LiveSong;
    this.onAirLast = null;
    const st = this.stage;
    if (!this.cast) {
      this.cast = new LiveCast(st.castHost(), this.store, this.index, assetUrl("/assets/live"), this.liveBase);
      st.performers = this.cast;
    }
    // (only where a view draws it: the song waits for its track)
    const drawn = this.views[0] === ON_AIR || this.views[0] === SONG_CAMERA;
    this.onAirCam ??= drawn && OnAirCamera.offered(this.index) ? new OnAirCamera(this.index, this.liveBase, () => undefined) : null;
    this.cast.preload(song.start);
    // (a concert whose timelines don't play leaves the venue as it is)
    if (!this.lit) this.partsIn = true;
    else if (!this.partsOn) {
      this.partsOn = true;
      this.partsIn = false;
      const asked = ++this.partsAsked;
      void st.setShowParts(true).then(() => {
        if (asked === this.partsAsked && this.partsOn) this.partsIn = true;
      });
    }
  }

  draw(seconds: number, v: ViewAdjust) {
    const s = this.song;
    const cast = this.cast;
    if (!s || !cast) return;
    this.view = v.view;
    const t = s.start + seconds;
    this.showTime = t;
    this.stage.showTime = t;
    if (cast.lowMemory) cast.sweepRigs(t); // (phones: costumes not needed for a while freed, as the choreo viewer does)
    cast.pose(t, { playing: true });
    const camera = this.stage.camera;
    if (!v.walking) this.placeCamera(camera, t, v);
    cast.prepareView(camera);
  }

  private viewKind(v: number): "onAir" | "song" | "fixed" {
    const name = this.views[v];
    return name === ON_AIR ? "onAir" : name === SONG_CAMERA ? "song" : "fixed";
  }

  private fixedIndex(v: number): number {
    return Math.max(0, v - this.views.findIndex((n) => n !== ON_AIR && n !== SONG_CAMERA));
  }

  /** The camera for the view picked at live time t (before its first shot, or while it loads: the Arena camera). */
  private placeCamera(camera: THREE.PerspectiveCamera, t: number, v: ViewAdjust) {
    const kind = this.viewKind(v.view);
    const cast = this.cast!;
    if (kind !== "fixed" && this.onAirCam) {
      const env = { bone: (cid: number, bone: number, at: number) => cast.boneWorldAt(cid, bone, at), focus: (cid: number) => cast.focusTarget(cid) };
      // On air: the switcher's program (the song's camera while it's on air); a camera it can't draw holds the last pose
      const pose = this.onAirCam.pose(t, env, kind === "song") ?? (kind === "onAir" ? this.onAirLast : null);
      if (pose) {
        this.onAirLast = pose;
        return applyPose(camera, pose);
      }
    }
    // FesLiveFixedCamera: its default angle turned by the audience's (pitch, yaw), its lens zoomed within range
    const c = this.fixed[kind === "fixed" ? this.fixedIndex(v.view) : 0];
    if (!c) return;
    const fov = THREE.MathUtils.clamp(c.fov + v.distance * ZOOM_STEP, c.fovRange[0], c.fovRange[1]);
    applyPose(camera, { position: c.position, rotation: unityEuler([c.euler[0] + v.pitch, c.euler[1] + v.yaw, c.euler[2]]), fov });
  }

  /** The song's over: the performers out of sight (kept for the next song), the venue's clock the walk's again. */
  end() {
    this.cast?.hide();
    this.song = null;
    this.stage.showTime = null;
  }

  /** Leaving: the cast freed, the venue's show parts off, the audio stopped. */
  unload() {
    this.end();
    this.track?.dispose();
    this.track = null;
    this.dropPrimed();
    if (this.cast) {
      if (this.stage.performers === this.cast) this.stage.performers = null;
      this.cast.release();
      this.cast = null;
    }
    if (this.partsOn) {
      this.partsOn = this.partsIn = false;
      this.partsAsked++;
      void this.stage.setShowParts(false);
    }
  }

  /** The song's audio hasn't started for a while (a slow link): the bar offers to play on without sound. */
  get slowAudio(): boolean {
    return !this.preparingNow && !!this.track?.slow;
  }

  /** Play on without sound (the choreo viewer's offer): the song's clock runs by itself. */
  withoutSound() {
    this.track?.withoutSound();
  }

  private get preparingNow(): boolean {
    return !!this.song && this.preparing;
  }

  describe(error: unknown): string {
    void error;
    return `Couldn’t play ${this.title}.`;
  }
}

/**
 * A song's stretch of the concert's audio as the session's clock (the Unity web player's WebAudioTrack): the live
 * viewer's PlaybackClock on the concert's audio.m4a, from the song's start. Its audio starts as it's made (in the tap or
 * key that picked the song, which a phone needs) and holds there while the show prepares; go() plays it from the song's
 * start. While it waits (the audio loading or held) it reads length 0, so the session's clock waits too.
 */
class SongTrack implements PerformanceTrack {
  private audio = new Audio();
  private clock: PlaybackClock;
  private going = false;
  /** The song's audio has played since go(): a stall after that holds the clock where it is, not at the start. */
  private started = false;

  constructor(url: string, private start: number, private length: number) {
    this.audio.preload = "auto";
    this.audio.src = url;
    this.clock = new PlaybackClock(this.audio);
    this.clock.time = start;
    // played now and held at once: the element is allowed to play later (iOS), and nothing is heard meanwhile
    this.clock.play();
    this.clock.pause();
  }

  go() {
    if (this.going) return;
    this.going = true;
    this.clock.time = this.start;
    this.clock.play();
  }

  read() {
    this.clock.sync(); // (each frame, as the choreo viewer's loop does: it ends the hold once the audio plays)
    if (this.going && !this.clock.waiting) this.started = true;
    // before the song's audio first plays it reads length 0 (the session's clock waits); a stall later holds the time
    if (!this.started) return { seconds: 0, duration: 0 };
    return { seconds: Math.max(0, this.clock.time - this.start), duration: this.length };
  }

  /** Waiting on its audio past the choreo viewer's patience (PlaybackClock.slowStart). */
  get slow(): boolean {
    return this.going && !this.started && this.clock.slowStart;
  }

  withoutSound() {
    this.clock.playSilently();
  }

  dispose() {
    this.clock.pause();
    this.audio.removeAttribute("src");
    this.audio.load();
  }
}

/** Point a camera like a Unity camera pose (position, rotation looking down +z, vertical fov), as LiveStage does. */
function applyPose(camera: THREE.PerspectiveCamera, pose: CameraPose) {
  const pos = toGltfT(pose.position);
  const fwd = toGltfT(qrot(pose.rotation, [0, 0, 1]));
  const up = toGltfT(qrot(pose.rotation, [0, 1, 0]));
  camera.position.set(pos[0], pos[1], pos[2]);
  camera.up.set(up[0], up[1], up[2]);
  camera.lookAt(pos[0] + fwd[0], pos[1] + fwd[1], pos[2] + fwd[2]);
  if (camera.fov !== pose.fov) {
    camera.fov = pose.fov;
    camera.updateProjectionMatrix();
  }
}

/** Whether a member is on stage at any moment of [from, to) (her recording's VisibleCommunicator switches). */
function onStageDuring(visibility: { t: number; visible: boolean }[], from: number, to: number): boolean {
  let on = true;
  for (const e of visibility) {
    if (e.t > from) {
      if (on) return true;
      if (e.t >= to) return false;
    }
    on = e.visible;
  }
  return on;
}

/** A live's songs as the choreo viewer lists them (setlist.ts), or none for a With×MEETS (its chapters aren't songs). */
const songsOf = (index: LiveIndex) => ((index.timelines as { kind?: string }[]).some((t) => t.kind === "song") ? liveSongs(index) : []);
/** A live's date (yyyy-mm-dd) from its id (fes-20251228), or null. */
export const dateOf = (id: string) => {
  const m = id.match(/(\d{4})(\d{2})(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
};

/**
 * 105期 Fes×LIVE 〜The Buds after Snowmelt〜 (fes-20251228) on its own stage, stage 38 by the school steps (the Unity
 * walk's `BudsShow`): its six songs, started from the gate road's front block of the crowd (3d_stage_38_audience.json's
 * area 0, the seats nearest the stage, 0.5 m round), the crowd playing the show's own tracks, each song's own timeline
 * on the stage. null (logged) where its index or the crowd's layout can't be read.
 */
export const BUDS = { live: "fes-20251228", venue: "The Buds' stage", title: "The Buds after Snowmelt", reachMargin: 0.5 };

export async function budsShow(stage: CampusStage): Promise<LiveShow | null> {
  try {
    const base = assetUrl(`/assets/live/${BUDS.live}`);
    const [index, layout, jackets] = await Promise.all([
      // (the campus's own light is this live's: its index is in already)
      stage.liveIndex?.id === BUDS.live ? Promise.resolve(stage.liveIndex.index)
        : fetch(`${base}/index.json`).then((r) => (r.ok ? (r.json() as Promise<LiveIndex>) : Promise.reject(new Error(`index.json: ${r.status}`)))),
      fetch(assetUrl("/assets/live/crowd/3d_stage_38_audience.json")).then((r) => (r.ok ? (r.json() as Promise<AudienceStageJson>) : Promise.reject(new Error(`crowd layout: ${r.status}`)))),
      songJackets(),
    ]);
    const reach = areaReach(layout, 0, BUDS.reachMargin);
    if (!reach) throw new Error("no crowd layout for its reach");
    return new LiveShow(stage, index, base, BUDS.live, BUDS.title, "105期 Fes×LIVE  ·  2025-12-28", BUDS.title, reach, true, { jackets });
  } catch (e) {
    console.warn("[campus] The Buds' concert unavailable:", e);
    return null;
  }
}
