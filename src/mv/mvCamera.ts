/**
 * The MV camera (docs/pjsk-mv.md, "The camera"): main_camera_<id> as Unity plays it (MvSample.cs), 60 fps: mainCam's pose,
 * and the parameter node's FOV and focus that Sekai.Core.PostEffectV2.LateUpdate reads. Unity axes are mirrored in x
 * like the dancers' (humanoid.ts toGltfT/toGltfQ), and the camera turned about its y, since a Unity camera looks along
 * +z and a three.js one along −z.
 *
 * The camera rig's CameraAdjustment raises or lowers it for the dancer a shot frames (CameraAdjustment below).
 */
import * as THREE from "three";
import type { CameraClip, TimelineClip } from "./format";
import { activeClip, clipTimeOf } from "./schedule";
import { groupTracks, sampleGroup, type Track } from "./stage/tracks";

/** SekaiCameraAspect.TargetAspect (the class's static constructor: 0x3fe38e39) */
const TARGET_ASPECT = 16 / 9;
/**
 * The FOV of a camera clip without the parameter node (fixed cameras: MVs 0212, 0325): the rig prefab's own, its
 * parameter node CamParam at z 0.5 (MainCamera_MV in the APK's data), so 50°.
 */
const FALLBACK_FOV = 50.0;
/** Between frames further apart than this, the camera cut: hold the earlier frame (pjsk-hasu's mvCamera.ts) */
const CUT_M = 0.5, CUT_DEG = 20, CUT_FOV = 5;

const _qa = new THREE.Quaternion(), _qb = new THREE.Quaternion(), _pa = new THREE.Vector3(), _pb = new THREE.Vector3();
const FLIP = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);

/**
 * SekaiCameraAspect.CalculateVerticalFov (0x560FDF8): on a screen narrower than 16:9 the vertical FOV widens so the
 * horizontal FOV stays what it is at 16:9 (CameraAspectUtility.CalculateFOV); otherwise as is.
 */
export function verticalFov(fov16x9: number, aspect: number): number {
  if (aspect >= TARGET_ASPECT) return fov16x9;
  const h = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(fov16x9) / 2) * TARGET_ASPECT);
  return THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(h / 2) / aspect));
}

function frame(clip: CameraClip, f: number, pos: THREE.Vector3, rot: THREE.Quaternion): number {
  const d = clip.data, o = f * 9;
  pos.set(-d[o], d[o + 1], d[o + 2]);
  rot.set(d[o + 3], -d[o + 4], -d[o + 5], d[o + 6]);
  return d[o + 7];
}

/**
 * Put `camera` where the MV camera is at song time t. Returns the focus distance (for a depth of field later), or null
 * when there's no camera clip at t. fitAspect: widen the FOV on a screen narrower than 16:9 (the main camera's
 * SekaiCameraAspect); the sub camera renders into its own 1280 × 768 target at its clip's FOV.
 */
export function applyMvCamera(
  camera: THREE.PerspectiveCamera, track: TimelineClip[], clips: Map<string, CameraClip>, t: number, fitAspect = true,
): number | null {
  const entry = activeClip(track, t);
  const clip = entry ? clips.get(entry.clip) : undefined;
  if (!entry || !clip) return null;
  const ct = clipTimeOf(entry, (clip.frames - 1) / clip.fps, t);
  const f = ct * clip.fps;
  const i = Math.min(Math.floor(f), clip.frames - 1), j = Math.min(i + 1, clip.frames - 1), w = f - i;
  const fa = frame(clip, i, _pa, _qa);
  const fb = frame(clip, j, _pb, _qb);
  const cut = _pa.distanceTo(_pb) > CUT_M || THREE.MathUtils.radToDeg(_qa.angleTo(_qb)) > CUT_DEG || Math.abs(fa - fb) > CUT_FOV;
  if (cut || w <= 0) {
    camera.position.copy(_pa);
    camera.quaternion.copy(_qa);
  } else {
    camera.position.lerpVectors(_pa, _pb, w);
    camera.quaternion.slerpQuaternions(_qa, _qb, w);
  }
  camera.quaternion.multiply(FLIP);
  const fov16x9 = Number.isNaN(fa) ? FALLBACK_FOV : cut || w <= 0 ? fa : fa + (fb - fa) * w;
  const fov = fitAspect ? verticalFov(fov16x9, camera.aspect) : fov16x9;
  if (Math.abs(camera.fov - fov) > 1e-4) {
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
  return clip.data[(cut || w <= 0 ? i : j) * 9 + 8];
}

/** CameraAdjustment.ADJUSTMENT_HEIGHT (its GetHeightOffset's literal at 0x1FAEA8C) */
const ADJUSTMENT_HEIGHT = 0.883;
const STEP = 1 / 60;

/**
 * The camera rig's height for the dancers a shot frames (Sekai.Core.CameraAdjustment on the rig's root, 7.2.0:
 * LateUpdate 0x561C3C0, GetHeightOffset 0x561C46C, fed by SetupCameraUtility.SetupCameraOffset 0x56321F8). Its fields
 * are animated by the MV's camera_adjustment clip (stage.json `cameraAdjustment`, export_pjsk_mv_stage.py); each frame
 * it sets the root's local y to
 *   off(target) + (off(secondTarget) − off(target)) × clamp01(targetLerp),
 *   off(n) = Height[n] × (HeelOffset[n] + .883) − D × (defaultHeelOffset[n] + .883)  (0 for no target),
 * D = secondDefaultHeight when n is the second target and that's set, else defaultHeight (the original dancer's height,
 * per shot). Height and HeelOffset are the dancer's (CharacterModel), defaultHeelOffset the position's
 * (MusicVideoData). While the component is off the root keeps its last height. Our sampled camera is the rig's child
 * (MvSample.cs), so the offset is added on top.
 */
export class CameraAdjustment {
  private groups = new Map<string, Track[][]>();
  /** [start, end) spans the component is on */
  private on: [number, number][] = [];

  constructor(tracks: Track[], rig: "MainCameraAdjustment" | "SubCameraAdjustment") {
    for (const g of groupTracks(tracks.filter((tr) => tr.target === rig))) {
      const key = g[0].property;
      if (!this.groups.has(key)) this.groups.set(key, []);
      this.groups.get(key)!.push(g);
    }
    let end = 0;
    for (const gs of this.groups.values()) for (const g of gs) for (const tr of g) end = Math.max(end, (tr.start ?? 0) + (tr.duration ?? 0));
    let open: number | null = null;
    for (let i = 0, n = Math.ceil(end / STEP); i <= n; i++) {
      const t = i * STEP;
      const live = this.field("enabled", t, 1) > 0.5;
      if (live && open === null) open = t;
      else if (!live && open !== null) (this.on.push([open, t]), (open = null));
    }
    if (open !== null) this.on.push([open, Infinity]);
  }

  /** whether the MV has the component at all */
  get present(): boolean {
    return this.groups.size > 0;
  }

  private field(name: string, t: number, fallback: number): number {
    let v = fallback;
    for (const g of this.groups.get(name) ?? []) {
      const r = sampleGroup(g, t);
      if (r && typeof r.value === "number") v = r.value;
    }
    return v;
  }

  /**
   * The rig's y offset at t. `height(n)`: position n's dancer's height in metres (null without one: no offset);
   * `heel(n)`: her heel offset; `defaultHeel(n)`: the position's.
   */
  offset(t: number, height: (n: number) => number | null, heel: (n: number) => number, defaultHeel: (n: number) => number): number {
    if (!this.present) return 0;
    // off: the height it was left at (the last moment it was on)
    let at: number | null = null;
    for (const [a, b] of this.on) {
      if (a > t) break;
      at = Math.min(t, b - STEP / 2);
    }
    if (at === null) return 0;
    const target = Math.round(this.field("target", at, -1));
    const second = Math.round(this.field("secondTarget", at, -1));
    const lerp = this.field("targetLerp", at, 0);
    const dflt = this.field("defaultHeight", at, 0);
    const dflt2 = this.field("secondDefaultHeight", at, 0);
    const off = (n: number) => {
      if (n < 0) return 0;
      const h = height(n);
      if (h === null) return 0;
      // (by index, as the game's: with target == secondTarget both take secondDefaultHeight)
      const d = second === n && dflt2 !== 0 ? dflt2 : dflt;
      return h * (heel(n) + ADJUSTMENT_HEIGHT) - d * (defaultHeel(n) + ADJUSTMENT_HEIGHT);
    };
    const a = off(target), b = off(second);
    return a + (b - a) * Math.max(0, lerp >= 0 ? Math.min(lerp, 1) : 0);
  }
}
