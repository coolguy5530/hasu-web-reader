using System;
using System.Collections.Generic;
using System.Linq;
using Inspix.Dmx;
using Inspix.Timeline;
using UnityEngine;

namespace HasuCampus
{
    /// <summary>
    /// Follow spots (M17b): the song timeline's LightLookAtTracks, each turning one fixture onto a member's bone (or the
    /// weighted mean of several) while its clips play, over the cues' pan/tilt. The tracks and clips are the game's
    /// (LightLookAtTrack / LightLookAtClip stubs); the track is named after the fixture's scene path and bound by name to
    /// the first BasePropertySetter on that object. The maths is a port of hasu-web-reader's src/live/lightLookAt.ts (the
    /// game's LightLookAtMixerBehaviour.ProcessFrame 0x4FF3048, AvatarTracePosition, OverwriteLightDirection 0x4FF35B8,
    /// LocalDirectionToRot 0x4FF3840, CalcCurrentLocalDirection 0x4FF37B4; its comments say what each does), here on the
    /// scene's own transforms and the performers' own bones, with Unity's Vector3.Slerp and SmoothDamp.
    /// </summary>
    public sealed class LightAim
    {
        const float WeightEpsilon = 1.17549435e-38f; // Mathf.Epsilon on ARM (flush-to-zero): FLT_MIN
        const float FullWeight = 0.99f;
        const double Frame = 1 / 60.0;
        const double MaxStep = 2;

        sealed class Clip
        {
            public double start, end, mixIn, mixOut;
            public bool follow, zeroHeight;
            public float smooth;
            public (int cid, HumanBodyBones bone, float weight)[] points;
        }

        sealed class Track
        {
            public string name;
            public int fixture;
            public Transform node;
            /// <summary>The bound setter is a FixturePropertySetter: the current pan/tilt from its cache, else its transforms.</summary>
            public bool cache;
            public Clip[] clips;
        }

        sealed class Trace
        {
            public Clip clip;
            public Vector3 pos, vel;
            public bool reset, pending;
        }

        /// <summary>A member's bone in world space at Root time t, or null when she isn't there.</summary>
        public delegate Vector3? BoneAt(int cid, HumanBodyBones bone, double t);

        readonly List<Track> tracks = new List<Track>();
        readonly DmxConsole console;
        readonly Dictionary<Track, Trace[]> traces = new Dictionary<Track, Trace[]>();
        readonly Dictionary<int, ((float pan, float tilt) aim, int writes)> held = new Dictionary<int, ((float, float), int)>();
        readonly Dictionary<int, (float pan, float tilt)> aims = new Dictionary<int, (float, float)>();
        double lastT = double.NaN;
        public int Tracks => tracks.Count;
        public int Clips => tracks.Sum(t => t.clips.Length);

        public LightAim(SongTimeline timeline, DmxConsole console)
        {
            this.console = console;
            foreach (var (sub, track) in timeline.Tracks<LightLookAtTrack>())
            {
                var go = timeline.Find(track.name);
                var setter = go ? go.GetComponent<BasePropertySetter>() : null;
                int id = go ? console.FixtureAt(go.GetComponent<Fixture>()) : -1;
                if (setter == null || id < 0) continue;
                var clips = new List<Clip>();
                foreach (var tc in track.GetClips())
                {
                    if (!(tc.asset is LightLookAtClip c)) continue;
                    double s0 = sub.Offset + tc.start, s1 = Math.Min(s0 + tc.duration, sub.End);
                    if (s1 <= s0) continue;
                    // the old single-bone form (useComplexBasePoint off): the track's character and the clip's bone
                    var points = c.UseComplexBasePoint
                        ? c.TrackingPoints.Select(p => (p.CharacterId, p.Bone, p.Weight)).ToArray()
                        : new[] { (track.AvatarCostumeId, c.humanBones, 1f) };
                    clips.Add(new Clip
                    {
                        start = s0, end = s1, mixIn = tc.mixInDuration, mixOut = tc.mixOutDuration,
                        follow = c.IsFollowing, zeroHeight = c.FollowZeroHeight, smooth = c.SmoothTimeSec, points = points,
                    });
                }
                // clip order kept: the mixer's input order (PlayableBlendWeight takes the first two inputs with weight)
                if (clips.Count > 0) tracks.Add(new Track { name = track.name, fixture = id, node = setter.transform, cache = setter is FixturePropertySetter, clips = clips.ToArray() });
            }
        }

        static double EaseIn(double x) => x * x * (3 - 2 * x);

        static float ClipWeight(Clip c, double t)
        {
            if (t < c.start || t > c.end) return 0;
            double w = 1;
            if (c.mixIn > 1e-6) w *= EaseIn(Math.Min(1, Math.Max(0, (t - c.start) / c.mixIn)));
            if (c.mixOut > 1e-6) w *= 1 - EaseIn(Math.Min(1, Math.Max(0, (t - (c.end - c.mixOut)) / c.mixOut)));
            return (float)w;
        }

        /// <summary>The aimed lights' pan/tilt at Root time t over the cues' values (after DmxConsole.Advance), by fixture id.</summary>
        public IReadOnlyDictionary<int, (float pan, float tilt)> Aim(double t, BoneAt bone)
        {
            aims.Clear();
            double step = t - lastT;
            bool jump = !(step >= 0 && step < MaxStep);
            if (jump) { traces.Clear(); held.Clear(); }
            float dt = jump ? 0 : (float)step;
            lastT = t;
            foreach (var track in tracks)
            {
                if (!console.TryLight(track.fixture, out var fx)) continue;
                Clip c1 = null, c2 = null;
                float w1 = 0;
                foreach (var c in track.clips)
                {
                    float w = ClipWeight(c, t);
                    if (w < WeightEpsilon) continue;
                    if (c1 == null) { c1 = c; w1 = w; }
                    else { c2 = c; break; }
                }
                if (c1 == null || w1 == 0)
                {
                    // after a clip the setter keeps the last aim until a cue writes the light's pan/tilt again
                    if (held.TryGetValue(track.fixture, out var h) && h.writes == fx.aimWrites) aims[track.fixture] = h.aim;
                    else held.Remove(track.fixture);
                    continue;
                }
                if (!traces.TryGetValue(track, out var tr)) traces[track] = tr = new Trace[2];
                for (int i = 0; i < 2; i++) if (tr[i] != null && tr[i].clip != c1 && tr[i].clip != c2) tr[i] = null;
                var p1 = TraceOf(tr, c1, t, dt, bone);
                Vector3? p2 = c2 != null ? TraceOf(tr, c2, t, dt, bone) : (Vector3?)null;
                var target = p2.HasValue ? Vector3.Lerp(p2.Value, p1, Mathf.Clamp01(w1)) : p1;
                var aim = Direction(track, fx, target, w1, p2.HasValue);
                aims[track.fixture] = aim;
                held[track.fixture] = (aim, fx.aimWrites);
            }
            return aims;
        }

        Vector3 TraceOf(Trace[] traces, Clip clip, double t, float dt, BoneAt bone)
        {
            var tr = traces.FirstOrDefault(x => x?.clip == clip);
            if (tr == null || tr.pending)
            {
                // SetForNewClip, when the clip first has weight; joined later (a jump into it), a clip that keeps its
                // point takes it at its start
                double t0 = clip.start + (clip.mixIn > 1e-6 ? Frame : 0);
                var p = !clip.follow && t - t0 > Frame * 1.5 ? Point(clip, t0, bone, true) : null;
                p ??= Point(clip, t, bone, false);
                bool pending = p.Value.missing > 0;
                if (tr != null) { tr.pos = p.Value.pos; tr.pending = pending; return tr.pos; }
                tr = new Trace { clip = clip, pos = p.Value.pos, pending = pending };
                int i = Array.IndexOf(traces, null);
                if (i >= 0) traces[i] = tr;
                return tr.pos;
            }
            if (tr.reset)
            {
                var p = Point(clip, t, bone, false).Value;
                tr.pos = p.pos;
                tr.vel = Vector3.zero;
                tr.reset = !p.complete;
            }
            else if (clip.follow)
            {
                var p = Point(clip, t, bone, false).Value;
                tr.reset = !p.complete;
                tr.pos = Vector3.SmoothDamp(tr.pos, p.pos, ref tr.vel, clip.smooth, Mathf.Infinity, dt);
            }
            return tr.pos;
        }

        /// <summary>CalculateBasePositionWithComplexSetting at Root time t; strict: null if any bone is missing.</summary>
        static (Vector3 pos, bool complete, int missing)? Point(Clip clip, double t, BoneAt bone, bool strict)
        {
            var pts = clip.points;
            var pos = Vector3.zero;
            bool complete = true;
            int missing = 0;
            if (pts.Length == 1)
            {
                var b = bone(pts[0].cid, pts[0].bone, t);
                if (!b.HasValue && strict) return null;
                if (b.HasValue) pos = b.Value; else missing++;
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
                        complete = false;
                        missing++;
                        continue;
                    }
                    sum += w;
                    acc += b.Value * w;
                }
                if (sum == 0) return (pos, complete, missing);
                pos = acc / sum;
            }
            if (clip.zeroHeight) pos.y = 0;
            return (pos, complete, missing);
        }

        /// <summary>OverwriteLightDirection + LocalDirectionToRot: the pan/tilt aiming the light at the target.</summary>
        static (float pan, float tilt) Direction(Track track, (float pan, float tilt, int aimWrites, BasePropertySetter panTilt, FixturePropertySetter setter) fx,
            Vector3 target, float w1, bool two)
        {
            var d = target - track.node.position;
            d = d.magnitude > 1e-5f ? d.normalized : Vector3.zero;
            var local = Quaternion.Inverse(track.node.rotation) * d;
            if (w1 < FullWeight && !two) local = Vector3.Slerp(CurrentDirection(track, fx), local, w1);
            float pan = Mathf.Atan2(local.x, local.z) * -Mathf.Rad2Deg;
            float tilt = Mathf.Atan2(Mathf.Sqrt(local.x * local.x + local.z * local.z), -local.y) * Mathf.Rad2Deg;
            return (pan, tilt);
        }

        /// <summary>CalcCurrentLocalDirection (RotToLocalDirection: AngleAxis(yRot, up) · AngleAxis(xRot, right) · down).</summary>
        static Vector3 CurrentDirection(Track track, (float pan, float tilt, int aimWrites, BasePropertySetter panTilt, FixturePropertySetter setter) fx)
        {
            float xRot, yRot;
            if (track.cache || fx.panTilt.PanTransform == null || fx.panTilt.TiltTransform == null) { xRot = -fx.tilt; yRot = -fx.pan; }
            else
            {
                // the transforms' localEulerAngles: each turned about its axis from an identity rest rotation (ZXY order)
                yRot = Euler(Quaternion.AngleAxis(fx.pan, fx.panTilt.PanAxis)).y;
                xRot = Euler(Quaternion.AngleAxis(fx.tilt, fx.panTilt.TiltAxis)).x;
            }
            return Quaternion.AngleAxis(yRot, Vector3.up) * (Quaternion.AngleAxis(xRot, Vector3.right) * Vector3.down);
        }

        /// <summary>Unity's eulerAngles x and y, in −180..180.</summary>
        static Vector2 Euler(Quaternion q)
        {
            var e = q.eulerAngles;
            return new Vector2(Mathf.DeltaAngle(0, e.x), Mathf.DeltaAngle(0, e.y));
        }
    }
}
