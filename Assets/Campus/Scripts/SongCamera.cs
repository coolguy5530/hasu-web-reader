using System;
using System.Collections.Generic;
using System.Linq;
using Inspix.Timeline;
using UnityEngine;

namespace HasuCampus
{
    /// <summary>
    /// The song's own cameras (M17b): the `&lt;Song&gt;_Camera` rigs in the timeline prefab (Cam_X / Cam_Move / Cam_RotY /
    /// Cam_RotX / Cam_PosZ / Cam_Offset / Cam_Rot / Cam), animated natively by their AnimationTracks, and the
    /// ActiveCameraTrack's clips (stubs read from the bundle) saying which rig is on air and where its root goes: the
    /// weighted mean of some members' bones, damped. The choice and the tracking are a port of hasu-web-reader's
    /// src/live/timelineCamera.ts TimelineCameraPlayer (the game's ActiveCameraMixerBehaviour.ProcessFrame,
    /// LiveCameraTrackCore, AvatarTracePosition, BuildCameraState), on the rigs' own transforms. The browser has no export
    /// of The Buds' rigs; here they come straight from the bundle.
    ///
    /// Where the game cross-dissolves two cameras (AlphaBlendCamera), one view is shown and it cuts halfway through, as the
    /// browser does (docs/data-not-from-the-dump.md).
    /// </summary>
    public sealed class SongCamera
    {
        const double Frame = 1 / 60.0;

        sealed class Active
        {
            public double start, end;
            public Transform rig;
            public Camera camera;
            public bool lookAt, update, complex, ignoreHeight;
            public float smooth;
            public (int cid, HumanBodyBones bone, float weight)[] points;
            public Transform aimRoot, aim;
        }

        sealed class Tracker
        {
            public Active clip;
            public Vector3 pos, vel;
            public bool pending;
        }

        public struct Pose
        {
            public Vector3 position;
            public Quaternion rotation;
            public float fov, near, far;
            public string camera;
        }

        readonly List<Active> clips = new List<Active>();
        readonly List<Tracker> trackers = new List<Tracker>();
        readonly HashSet<Transform> rigs = new HashSet<Transform>();
        double lastT = double.NaN;
        public int Clips => clips.Count;
        public int Rigs => rigs.Count;

        public SongCamera(SongTimeline timeline)
        {
            foreach (var (sub, track) in timeline.Tracks<ActiveCameraTrack>())
            {
                foreach (var tc in track.GetClips())
                {
                    if (!(tc.asset is ActiveCameraClip c)) continue;
                    var rig = timeline.Find(c.Camera);
                    var cam = rig ? rig.GetComponentsInChildren<Camera>(true).FirstOrDefault(x => x.name == "Cam") ?? rig.GetComponentInChildren<Camera>(true) : null;
                    if (cam == null) continue;
                    double s0 = sub.Offset + tc.start, s1 = Math.Min(s0 + tc.duration, sub.End);
                    clips.Add(new Active
                    {
                        start = s0, end = s1, rig = rig.transform, camera = cam, lookAt = c.Mode == CameraTrackingType.LookAtPointTracking,
                        update = c.ShouldUpdateTracePoint, complex = c.UseComplexBasePoint, ignoreHeight = c.IgnoreHeight, smooth = c.SmoothTimeSec,
                        points = c.TrackingPoints.Select(p => (p.CharacterId, p.Bone, p.Weight)).ToArray(),
                        aimRoot = timeline.Find(c.LookAtRoot)?.transform, aim = timeline.Find(c.LookAt)?.transform,
                    });
                    rigs.Add(rig.transform);
                }
            }
            clips.Sort((a, b) => a.start != b.start ? a.start.CompareTo(b.start) : a.end.CompareTo(b.end));
        }

        static double EaseInOut(double k) => k * k * (3 - 2 * k);

        /// <summary>The on-air camera at Root time t (after the timeline's evaluation), or null before its first clip.</summary>
        public Pose? At(double t, LightAim.BoneAt bone)
        {
            double dt = t - lastT;
            if (!(dt >= 0 && dt < 0.25)) trackers.Clear(); // a jump: snap
            lastT = t;
            // ActiveCameraMixerBehaviour.ProcessFrame: the first two clips with weight; none: the last clip holds
            Active c1 = null, c2 = null, last = null;
            foreach (var c in clips)
            {
                if (c.start > t) break;
                last = c;
                if (t < c.end)
                {
                    if (c1 == null) c1 = c;
                    else if (c2 == null) c2 = c;
                }
            }
            c1 ??= last;
            if (c1 == null) return null;
            double w1 = c2 != null ? 1 - EaseInOut(Math.Min(1, Math.Max(0, (t - c2.start) / Math.Max(1e-6, c1.end - c2.start)))) : 1;
            var b1 = Track(c1, bone, t, (float)Math.Max(0, dt));
            Vector3? b2 = c2 != null ? Track(c2, bone, t, (float)Math.Max(0, dt)) : (Vector3?)null;
            trackers.RemoveAll(k => k.clip != c1 && k.clip != c2);
            if (c2 != null && c2.rig == c1.rig && !c1.lookAt && !c2.lookAt) return Build(c1, Vector3.Lerp(b2.Value, b1, (float)w1), null);
            if (c2 != null && c2.rig == c1.rig && c1.lookAt && c2.lookAt && c1.aim == c2.aim && c1.aimRoot == c2.aimRoot)
                return Build(c1, b1, Vector3.Lerp(b2.Value, b1, (float)w1));
            if (c2 != null && w1 < 0.5) return Build(c2, b2.Value, c2.lookAt ? b2 : null);
            return Build(c1, b1, c1.lookAt ? b1 : (Vector3?)null);
        }

        Vector3 Track(Active clip, LightAim.BoneAt bone, double t, float dt)
        {
            var k = trackers.FirstOrDefault(x => x.clip == clip);
            if (k == null || k.pending)
            {
                // SetForNewClip, when the clip first plays; joined later, a clip that keeps its point takes it at its start
                var p = !clip.update && t - clip.start > Frame * 1.5 ? Target(clip, bone, clip.start, true) : null;
                p ??= Target(clip, bone, t, false);
                bool pending = p.Value.missing > 0;
                if (k != null) { k.pos = p.Value.target; k.pending = pending; }
                else trackers.Add(k = new Tracker { clip = clip, pos = p.Value.target, pending = pending });
                return k.pos;
            }
            var (target, missing) = Target(clip, bone, t, false).Value;
            if (missing > 0) { k.pos = target; k.vel = Vector3.zero; }
            else if (clip.update) k.pos = Vector3.SmoothDamp(k.pos, target, ref k.vel, clip.smooth, Mathf.Infinity, dt);
            return k.pos;
        }

        /// <summary>LiveCameraTrackCore.CalculateCurrentTargetPosition (the simple path is the origin).</summary>
        static (Vector3 target, int missing)? Target(Active clip, LightAim.BoneAt bone, double t, bool strict)
        {
            var pts = clip.complex ? clip.points : Array.Empty<(int, HumanBodyBones, float)>();
            var p = Vector3.zero;
            int missing = 0;
            if (pts.Length == 1)
            {
                var b = bone(pts[0].Item1, pts[0].Item2, t);
                if (b.HasValue) p = b.Value;
                else if (strict) return null;
                else missing++;
            }
            else if (pts.Length > 1)
            {
                float sum = 0;
                var acc = Vector3.zero;
                foreach (var (cid, bn, w) in pts)
                {
                    var b = bone(cid, bn, t);
                    if (!b.HasValue)
                    {
                        if (strict) return null;
                        missing++;
                        continue;
                    }
                    sum += w;
                    acc += b.Value * w;
                }
                if (sum > 0) p = acc / sum;
            }
            if (clip.ignoreHeight) p.y = 0;
            return (p, missing);
        }

        /// <summary>
        /// BuildCameraState: the rig with its root at the base point (its rotation as authored); a look-at shot keeps the
        /// camera at its offset from the root as if the root were at the origin and turns it to the aim target, whose root
        /// goes onto the look-at point.
        /// </summary>
        static Pose Build(Active clip, Vector3 root, Vector3? lookAt)
        {
            var rig = clip.rig;
            var cam = clip.camera;
            if (!lookAt.HasValue)
            {
                rig.position = root;
                return new Pose { position = cam.transform.position, rotation = cam.transform.rotation, fov = cam.fieldOfView, near = cam.nearClipPlane, far = cam.farClipPlane, camera = rig.name };
            }
            rig.position = Vector3.zero;
            var offset = cam.transform.position;
            var aim = lookAt.Value;
            if (clip.aimRoot && clip.aim) aim += clip.aim.position - clip.aimRoot.position;
            var dir = aim - offset;
            var rot = dir.sqrMagnitude > 1e-10f ? Quaternion.LookRotation(dir, Vector3.up) : Quaternion.identity;
            return new Pose { position = offset, rotation = rot, fov = cam.fieldOfView, near = cam.nearClipPlane, far = cam.farClipPlane, camera = rig.name };
        }
    }
}
