/**
 * The MV camera (docs/pjsk-mv.md, "The camera"): main_camera_<id> as Unity plays it (MvSample.cs), 60 fps: mainCam's pose,
 * and the parameter node's FOV and focus that Sekai.Core.PostEffectV2.LateUpdate reads. Unity axes are mirrored in x
 * like the dancers' (humanoid.ts toGltfT/toGltfQ), and the camera turned about its y, since a Unity camera looks along
 * +z and a three.js one along −z.
 *
 * Not yet: CameraAdjustment's height offset (the targeted dancer's height against the MV's defaultHeight; its clip
 * animates a MonoBehaviour the export doesn't sample yet), so the camera sits at the authored height.
 */
import * as THREE from "three";
import type { CameraClip, TimelineClip } from "./format";
import { activeClip, clipTimeOf } from "./schedule";

/** SekaiCameraAspect.TargetAspect (the class's static constructor: 0x3fe38e39) */
const TARGET_ASPECT = 16 / 9;
/**
 * The FOV of a camera clip without the parameter node (fixed cameras: MVs 0212, 0325), whose value is in the rig prefab,
 * not the CDN bundles: 27.0°, the 50 mm lens. The MVs' FOVs sit on a few lenses on a 24 mm-high sensor (37.8° 35 mm,
 * 27.0° 50 mm, 22.6° 60 mm, 17.1° 80 mm, 11.4° 120 mm), and 50 mm is the commonest, at the start of a clip and overall.
 */
const FALLBACK_FOV = 27.0;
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
