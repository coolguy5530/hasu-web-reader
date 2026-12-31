/**
 * The stream's own camera, as the choreo viewer's On air view plays it, out of LiveStage so the character viewer can
 * show it too (2026-12-21, #161): whichever camera the broadcast's switcher had on air (camera.json, broadcastCamera.ts),
 * its Timeline cuts playing the song's own camera (timelineCamera.ts) and its Target shots following a member
 * (idolCamera.ts BroadcastTargetCamera). A live without the switcher's track but with song cameras follows those; a
 * Timeline cut whose song has no camera in the dump shows the switcher's last shot before it (heldShot).
 * Unity world space, video seconds.
 */
import type { LiveIndex } from "./motion";
import { broadcastPose, programCamera, type CameraJson, type CameraPose } from "./broadcastCamera";
import { BroadcastTargetCamera, type FocusTarget } from "./idolCamera";
import { TimelineCameraPlayer, type BoneLookup } from "./timelineCamera";

/** What the cameras read from the stage: members' bones at a time (the song cameras' base points), and a member's head and hips now. */
export interface OnAirEnv {
  bone: BoneLookup;
  focus: (characterId: number) => FocusTarget | null;
}

export class OnAirCamera {
  /** The switcher's track (camera.json), once loaded. */
  private track: CameraJson | null = null;
  /** camera.json's fetch ended without a track (a 404, an error): an offline render stops waiting for it. */
  private trackFailed = false;
  /** The song timelines' cameras (index.json timelineCameras), shown while the switcher is on Timeline. */
  private timelines: TimelineCameraPlayer | null = null;
  /** The broadcast switcher's Target cameras by camera id, started when one comes on air. */
  private targets = new Map<number, BroadcastTargetCamera>();

  constructor(private index: LiveIndex, liveBase: string, changed: () => void) {
    if (index.timelineCameras?.length) this.timelines = new TimelineCameraPlayer(liveBase, changed);
    if (index.camera) {
      fetch(`${liveBase}/camera.json`)
        .then((r) => (r.ok ? (r.json() as Promise<CameraJson>) : null))
        .then((j) => {
          this.track = j;
          this.trackFailed = !j;
          changed();
        })
        .catch(() => {
          this.trackFailed = true;
        });
    }
  }

  /** Whether the live has a stream camera to show: the switcher's track, or song cameras. */
  static offered(index: LiveIndex): boolean {
    return !!index.camera || !!index.timelineCameras?.length;
  }

  /** Whether it has song cameras of its own (index.json timelineCameras). */
  static songCameras(index: LiveIndex): boolean {
    return !!index.timelineCameras?.length;
  }

  /** Something to play: the switcher's track has loaded, or the live has song cameras. */
  get ready(): boolean {
    return !!this.track || !!this.timelines;
  }

  /**
   * The on-air camera at video time t, or null to hold the last view (the switcher's track or a song camera still
   * loading, a camera type it doesn't have, a Target shot whose member isn't there yet). `song`: the song timeline's
   * camera alone, whatever the switcher shows (null outside a song with one).
   */
  pose(t: number, env: OnAirEnv, song = false): CameraPose | null {
    this.prefetch(t);
    if (song) return this.timelinePose(t, env.bone);
    // a live without the switcher's track (camera.json) but with song cameras follows the songs' cameras;
    // one with it holds the view until the track has loaded
    if (this.index.camera && !this.track) return null;
    const [type, id] = this.track ? (programCamera(this.track, t) ?? [0, 0]) : [10, 0];
    if (type === 10) {
      const pose = this.timelinePose(t, env.bone);
      // a song camera still loading holds the view; a cut with none (its timeline isn't in the dump: the MRS
      // concerts, 撫子祭, A Day in Summer Light) shows the switcher's last shot it can draw, the same after a
      // seek or a shared link as in playback
      if (pose || !this.track || this.songAt(t).current) return pose;
      return this.heldShot(this.track, t, env);
    }
    if (type === 2) return this.target(id, t, env);
    return broadcastPose(this.track!, this.index.cameras ?? [], t);
  }

  /** The switcher's Target camera on member id / 100, started the first time it's asked for. */
  private target(id: number, t: number, env: OnAirEnv): CameraPose | null {
    let cam = this.targets.get(id);
    if (!cam) this.targets.set(id, (cam = new BroadcastTargetCamera()));
    return cam.step(env.focus(Math.floor(id / 100)), t);
  }

  /**
   * The last shot before the switcher's row at t that this view can draw: a fixed, virtual or cameraman camera as
   * it was at that shot's end, or a Target camera still following its member; null if there's none.
   */
  private heldShot(track: CameraJson, t: number, env: OnAirEnv): CameraPose | null {
    const rows = track.switch;
    let k = rows.length - 1;
    while (k >= 0 && rows[k][0] > t) k--;
    for (k--; k >= 0; k--) {
      const [start, type, id] = rows[k];
      if (type === 2) return this.target(id, t, env);
      if (type === 1 || type === 3 || type === 4) {
        const end = Math.max(start, rows[k + 1][0] - 1e-3);
        const pose = broadcastPose(track, this.index.cameras ?? [], end);
        if (pose) return pose;
      }
    }
    return null;
  }

  /**
   * Ask for the song camera files of the timeline playing at t and the next one within 30 s, whichever camera the
   * switcher shows: only asked for by the song camera's own pose, a song the switcher cuts to after a fixed camera
   * (an MC) held the last view until its file came, and an offline render waiting on loaded() never asked (#913).
   * pose() calls it every frame (the choreo viewer, the character viewer), and LiveStage.needsUpdate while On air (an
   * export waits on loaded() without drawing).
   */
  prefetch(t: number) {
    const { current, next, nextStart } = this.songAt(t);
    this.timelines?.keep(current, next && nextStart - t < 30 ? next : null);
  }

  /**
   * Whether the files the camera at t needs have arrived: the switcher's track, and the song's camera file while
   * the switcher is on it (prefetch asks for it). A fetch that failed counts as arrived, so an export holds the last
   * view as playback does rather than waiting on every frame. What LiveStage.timedReady (Export MP4, the headless
   * captures) waits for while On air.
   */
  loaded(t: number): boolean {
    if (this.index.camera && !this.track) return this.trackFailed;
    const type = this.track ? (programCamera(this.track, t)?.[0] ?? 0) : 10;
    if (type !== 10 || !this.timelines) return true;
    const { current } = this.songAt(t);
    return !current || this.timelines.loaded(current);
  }

  /** The timeline playing at t and the next one, each only if it has a song camera, and where the current starts. */
  private songAt(t: number): { current: string | null; next: string | null; start: number; nextStart: number } {
    const list = this.index.timelineCameras ?? [];
    const tls = this.index.timelines;
    let i = -1;
    for (let k = 0; k < tls.length; k++) if (tls[k].start <= t) i = k;
    const seg = tls[i];
    const next = tls[i + 1];
    return {
      current: seg && list.includes(seg.timeline) ? seg.timeline : null,
      next: next && list.includes(next.timeline) ? next.timeline : null,
      start: seg?.start ?? 0,
      nextStart: next?.start ?? Infinity,
    };
  }

  /**
   * The song timeline's camera at t (timelineCamera.ts), or null outside a song with an exported camera. Its
   * clips follow members' bones: their world positions come from this frame's solved poses (members are
   * posed before this runs, as in the game, where LiveCameraTrackCore works in LateUpdate).
   */
  private timelinePose(t: number, bone: BoneLookup): CameraPose | null {
    const cams = this.timelines;
    if (!cams) return null;
    const { current, start } = this.songAt(t);
    if (!current) return null;
    return cams.pose(current, t - start, start, bone);
  }
}
