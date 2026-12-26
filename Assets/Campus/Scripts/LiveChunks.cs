using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using UnityEngine;

namespace HasuCampus
{
    /// <summary>
    /// The recorded Fes×LIVE streams' per-member chunks (hasu-web-reader's scripts/alst_export.py and mrs_export.py write
    /// them; the local live store has them as &lt;live&gt;/{motion,sub,lip}/chunk_NNNN.bin, 60 s each), read and sampled as the
    /// browser's live viewer does: ports of src/live/motion.ts (parseChunk, dropResetFrames, bracket, sampleTrack),
    /// subbones.ts (parseSubChunk, dropResetSubFrames, SubBoneStore.sample) and face.ts (parseLipChunk, LipStore.sample).
    /// Times are the show's (its audio.m4a's) seconds. All little-endian, every array 4-byte aligned:
    /// - motion "LLM1": u16 version, u16 members, f32 start, f32 end; per member u16 id, u16 reserved, u32 n, f32 time[n],
    ///   f32 pos[n×3], f32 rot[n×4] (HumanPose bodyPosition / bodyRotation), i16 muscles[n×95] (×1000), pad to 4;
    /// - helper bones "LLS1": u16 version, u16 members; per member u16 id, u16 reserved, u32 n, f32 time[n],
    ///   i16 pos[n×16×3] (0.1 mm), i16 rot[n×26×4] (×32767), pad to 4 (Unity local space, named by the costume's avatar
    ///   JSON subBones in packet order);
    /// - lip "LLL1": u16 version, u16 members; per member u16 id, u16 reserved, u32 n, f32 time[n], u8 values[n×6]
    ///   (A, I, U, E, O, Close, ×255), pad to 4.
    /// </summary>
    public static class LiveChunks
    {
        public const int Muscles = 95, SubMove = 16, SubRotate = 26, Mouth = 6;
        /// <summary>motion.ts MAX_BLEND_GAP: frames further apart than this (s) aren't blended across; the earlier holds.</summary>
        public const float MaxBlendGap = 0.5f;
        /// <summary>motion.ts MAX_BLEND_SPEED: a root step faster than this (m/s) is a teleport, held then snapped.</summary>
        public const float MaxBlendSpeed = 8f;
        /// <summary>motion.ts RESET_TOLERANCE: a body rotation this close to identity is a tracking-restart frame.</summary>
        const float ResetTolerance = 1e-4f;
        /// <summary>face.ts LipStore.sample: lip frames further apart than this (s) aren't blended.</summary>
        const float LipBlendGap = 0.2f;

        public sealed class MotionTrack
        {
            public float[] times, pos, rot;
            public short[] muscles;
        }

        public sealed class SubTrack
        {
            public float[] times;
            public short[] pos, rot;
        }

        public sealed class LipTrack
        {
            public float[] times;
            public byte[] values;
        }

        sealed class Reader
        {
            readonly byte[] b;
            public int at;
            public Reader(byte[] bytes, int start) { b = bytes; at = start; }
            public ushort U16() { var v = BitConverter.ToUInt16(b, at); at += 2; return v; }
            public uint U32() { var v = BitConverter.ToUInt32(b, at); at += 4; return v; }
            public float[] Floats(int n) { var a = new float[n]; Buffer.BlockCopy(b, at, a, 0, n * 4); at += n * 4; return a; }
            public short[] Shorts(int n) { var a = new short[n]; Buffer.BlockCopy(b, at, a, 0, n * 2); at += n * 2; return a; }
            public byte[] Bytes(int n) { var a = new byte[n]; Buffer.BlockCopy(b, at, a, 0, n); at += n; return a; }
            public void Align() => at = (at + 3) & ~3;
        }

        static void Magic(byte[] b, string want)
        {
            if (!BitConverter.IsLittleEndian) throw new PlatformNotSupportedException("The chunks are little-endian");
            if (b == null || b.Length < 8) throw new InvalidDataException($"Not a {want} chunk (too short)");
            var magic = Encoding.ASCII.GetString(b, 0, 4);
            if (magic != want) throw new InvalidDataException($"Not a {want} chunk ({magic})");
        }

        /// <summary>A motion chunk (motion.ts parseChunk): each member's track, tracking-restart frames dropped.</summary>
        public static Dictionary<int, MotionTrack> ParseMotion(byte[] bytes)
        {
            Magic(bytes, "LLM1");
            var r = new Reader(bytes, 6);
            int members = r.U16();
            r.at = 16;
            var output = new Dictionary<int, MotionTrack>();
            for (int m = 0; m < members; m++)
            {
                int cid = r.U16();
                r.U16();
                int n = (int)r.U32();
                var tr = new MotionTrack { times = r.Floats(n), pos = r.Floats(n * 3), rot = r.Floats(n * 4), muscles = r.Shorts(n * Muscles) };
                r.Align();
                output[cid] = DropResetFrames(tr);
            }
            return output;
        }

        /// <summary>
        /// motion.ts dropResetFrames: when a performer's tracking restarts the stream carries frames with an identity body
        /// rotation and a default pose; no real body rotation is that close to identity, so they go (the member then holds
        /// her last real frame across the gap).
        /// </summary>
        static MotionTrack DropResetFrames(MotionTrack tr)
        {
            int n = tr.times.Length;
            var keep = new List<int>(n);
            for (int i = 0; i < n; i++)
            {
                bool reset = Mathf.Abs(tr.rot[i * 4]) < ResetTolerance && Mathf.Abs(tr.rot[i * 4 + 1]) < ResetTolerance &&
                             Mathf.Abs(tr.rot[i * 4 + 2]) < ResetTolerance && Mathf.Abs(Mathf.Abs(tr.rot[i * 4 + 3]) - 1) < ResetTolerance;
                if (!reset) keep.Add(i);
            }
            if (keep.Count == n) return tr;
            return new MotionTrack
            {
                times = Pick(tr.times, keep, 1), pos = Pick(tr.pos, keep, 3), rot = Pick(tr.rot, keep, 4), muscles = Pick(tr.muscles, keep, Muscles),
            };
        }

        static T[] Pick<T>(T[] src, List<int> keep, int width)
        {
            var dst = new T[keep.Count * width];
            for (int k = 0; k < keep.Count; k++) Array.Copy(src, keep[k] * width, dst, k * width, width);
            return dst;
        }

        /// <summary>A helper-bone chunk (subbones.ts parseSubChunk), tracking-restart frames dropped.</summary>
        public static Dictionary<int, SubTrack> ParseSub(byte[] bytes)
        {
            Magic(bytes, "LLS1");
            var r = new Reader(bytes, 6);
            int members = r.U16();
            var output = new Dictionary<int, SubTrack>();
            for (int m = 0; m < members; m++)
            {
                int cid = r.U16();
                r.U16();
                int n = (int)r.U32();
                var tr = new SubTrack { times = r.Floats(n), pos = r.Shorts(n * SubMove * 3), rot = r.Shorts(n * SubRotate * 4) };
                r.Align();
                output[cid] = DropResetSubFrames(tr);
            }
            return output;
        }

        /// <summary>
        /// subbones.ts dropResetSubFrames: a restart frame's helper rotations are almost all exactly identity, so a frame
        /// where at least three quarters of the 26 are goes.
        /// </summary>
        static SubTrack DropResetSubFrames(SubTrack tr)
        {
            int n = tr.times.Length;
            var keep = new List<int>(n);
            for (int i = 0; i < n; i++)
            {
                int ident = 0;
                for (int b = 0; b < SubRotate; b++)
                {
                    int o = (i * SubRotate + b) * 4;
                    if (Math.Abs((int)tr.rot[o]) <= 2 && Math.Abs((int)tr.rot[o + 1]) <= 2 && Math.Abs((int)tr.rot[o + 2]) <= 2 && Math.Abs((int)tr.rot[o + 3]) >= 32760) ident++;
                }
                if (ident < SubRotate * 0.75f) keep.Add(i);
            }
            if (keep.Count == n) return tr;
            return new SubTrack { times = Pick(tr.times, keep, 1), pos = Pick(tr.pos, keep, SubMove * 3), rot = Pick(tr.rot, keep, SubRotate * 4) };
        }

        /// <summary>A lip chunk (face.ts parseLipChunk).</summary>
        public static Dictionary<int, LipTrack> ParseLip(byte[] bytes)
        {
            Magic(bytes, "LLL1");
            var r = new Reader(bytes, 6);
            int members = r.U16();
            var output = new Dictionary<int, LipTrack>();
            for (int m = 0; m < members; m++)
            {
                int cid = r.U16();
                r.U16();
                int n = (int)r.U32();
                output[cid] = new LipTrack { times = r.Floats(n), values = r.Bytes(n * Mouth) };
                r.Align();
            }
            return output;
        }

        // ------------------------------------------------------------------ sampling

        /// <summary>The last frame at or before t, by bisection (lo, hi as motion.ts and subbones.ts leave them).</summary>
        static void Bisect(float[] times, double t, out int lo, out int hi)
        {
            lo = 0;
            hi = times.Length - 1;
            while (hi - lo > 1)
            {
                int mid = (lo + hi) >> 1;
                if (times[mid] <= t) lo = mid;
                else hi = mid;
            }
        }

        /// <summary>subbones.ts / face.ts: the frames round t, both the first before it.</summary>
        static void FrameAt(float[] times, double t, out int lo, out int hi)
        {
            if (t <= times[0]) lo = hi = 0;
            else Bisect(times, t, out lo, out hi);
        }

        /// <summary>
        /// motion.ts bracket: the frames round t, the blend between them and whether it blends (false: holding across a gap
        /// over MaxBlendGap or a teleport over MaxBlendSpeed, the earlier frame until the later arrives), or false if t is
        /// outside the track (±0.2 s). The game lerps between buffered packets (MotionReceiver.Update → GetLerpData) with
        /// no cap; the caps are the viewer's.
        /// </summary>
        static bool Bracket(MotionTrack tr, double t, out int lo, out int hi, out float k, out bool blend)
        {
            var times = tr.times;
            int n = times.Length;
            lo = hi = 0;
            k = 0;
            blend = false;
            if (n == 0 || t < times[0] - 0.2 || t > times[n - 1] + 0.2) return false;
            Bisect(times, t, out lo, out hi);
            float t0 = times[lo], t1 = times[hi];
            if (hi == lo || t1 <= t0) return true;
            float dx = tr.pos[hi * 3] - tr.pos[lo * 3], dy = tr.pos[hi * 3 + 1] - tr.pos[lo * 3 + 1], dz = tr.pos[hi * 3 + 2] - tr.pos[lo * 3 + 2];
            float reach = MaxBlendSpeed * (t1 - t0);
            if (t1 - t0 > MaxBlendGap || dx * dx + dy * dy + dz * dz > reach * reach)
            {
                k = t < t1 ? 0 : 1;
                return true;
            }
            k = (float)Math.Min(1, Math.Max(0, (t - t0) / ((double)t1 - t0)));
            blend = true;
            return true;
        }

        /// <summary>
        /// motion.ts sampleTrack: the body position and rotation (HumanPose bodyPosition, bodyRotation: lerp and slerp, as
        /// the game's GetLerpData) and the 95 muscles (lerped, /1000) at t, and whether it blends; false outside the track.
        /// </summary>
        public static bool Sample(MotionTrack tr, double t, float[] muscles, out Vector3 pos, out Quaternion rot, out bool blend)
        {
            pos = default;
            rot = Quaternion.identity;
            if (tr == null || !Bracket(tr, t, out int lo, out int hi, out float k, out blend)) { blend = false; return false; }
            var p = tr.pos;
            pos = new Vector3(p[lo * 3] + (p[hi * 3] - p[lo * 3]) * k, p[lo * 3 + 1] + (p[hi * 3 + 1] - p[lo * 3 + 1]) * k,
                p[lo * 3 + 2] + (p[hi * 3 + 2] - p[lo * 3 + 2]) * k);
            var q = tr.rot;
            var a = new Quaternion(q[lo * 4], q[lo * 4 + 1], q[lo * 4 + 2], q[lo * 4 + 3]);
            var b = new Quaternion(q[hi * 4], q[hi * 4 + 1], q[hi * 4 + 2], q[hi * 4 + 3]);
            rot = Slerp(a, b, k);
            int ma = lo * Muscles, mb = hi * Muscles;
            for (int i = 0; i < Muscles; i++) muscles[i] = (tr.muscles[ma + i] + (tr.muscles[mb + i] - tr.muscles[ma + i]) * k) / 1000f;
            return true;
        }

        /// <summary>humanoid.ts qslerp (the shorter way; a near-straight blend normalized), in doubles as the browser does.</summary>
        public static Quaternion Slerp(Quaternion a, Quaternion b, float t)
        {
            double d = (double)a.x * b.x + (double)a.y * b.y + (double)a.z * b.z + (double)a.w * b.w;
            double s = d < 0 ? -1 : 1;
            d *= s;
            if (d > 0.9995)
            {
                double x = a.x + (s * b.x - a.x) * t, y = a.y + (s * b.y - a.y) * t, z = a.z + (s * b.z - a.z) * t, w = a.w + (s * b.w - a.w) * t;
                double n = Math.Sqrt(x * x + y * y + z * z + w * w);
                if (n == 0) n = 1;
                return new Quaternion((float)(x / n), (float)(y / n), (float)(z / n), (float)(w / n));
            }
            double th = Math.Acos(d);
            double k0 = Math.Sin((1 - t) * th) / Math.Sin(th), k1 = s * Math.Sin(t * th) / Math.Sin(th);
            return new Quaternion((float)(a.x * k0 + b.x * k1), (float)(a.y * k0 + b.y * k1), (float)(a.z * k0 + b.z * k1), (float)(a.w * k0 + b.w * k1));
        }

        /// <summary>
        /// subbones.ts SubBoneStore.sample: the helper bones' local positions (16 × 3, m) and rotations (26 × 4, normalized)
        /// at t; `blend` false (the body holding across a gap or a teleport) holds these too. False without frames.
        /// </summary>
        public static bool SampleSub(SubTrack tr, double t, bool blend, float[] pos, float[] rot)
        {
            if (tr == null || tr.times.Length == 0) return false;
            var times = tr.times;
            FrameAt(times, t, out int lo, out int hi);
            float span = times[hi] - times[lo];
            float k = blend && span > 0 && span <= MaxBlendGap ? (float)Math.Min(1, Math.Max(0, (t - times[lo]) / span)) : t < times[hi] ? 0 : 1;
            for (int c = 0; c < SubMove * 3; c++)
            {
                float a = tr.pos[lo * SubMove * 3 + c];
                pos[c] = (a + (tr.pos[hi * SubMove * 3 + c] - a) * k) / 10000f;
            }
            for (int b = 0; b < SubRotate; b++)
            {
                int ao = (lo * SubRotate + b) * 4, bo = (hi * SubRotate + b) * 4;
                float dot = (float)tr.rot[ao] * tr.rot[bo] + (float)tr.rot[ao + 1] * tr.rot[bo + 1] + (float)tr.rot[ao + 2] * tr.rot[bo + 2] + (float)tr.rot[ao + 3] * tr.rot[bo + 3];
                float s = dot < 0 ? -1 : 1, n = 0;
                for (int c = 0; c < 4; c++)
                {
                    float v = tr.rot[ao + c] * (1 - k) + s * tr.rot[bo + c] * k;
                    rot[b * 4 + c] = v;
                    n += v * v;
                }
                n = Mathf.Sqrt(n);
                if (n == 0) n = 1;
                for (int c = 0; c < 4; c++) rot[b * 4 + c] /= n;
            }
            return true;
        }

        /// <summary>face.ts LipStore.sample: the six mouth values (0-1) at t, FaceRig.RestMouth without frames.</summary>
        public static void SampleLip(LipTrack tr, double t, float[] mouth)
        {
            if (tr == null || tr.times.Length == 0)
            {
                Array.Copy(FaceRig.RestMouth, mouth, Mouth);
                return;
            }
            var times = tr.times;
            FrameAt(times, t, out int lo, out int hi);
            float span = times[hi] - times[lo];
            float k = span > 0 && span < LipBlendGap ? (float)Math.Min(1, Math.Max(0, (t - times[lo]) / span)) : 0;
            for (int c = 0; c < Mouth; c++) mouth[c] = (tr.values[lo * 6 + c] * (1 - k) + tr.values[hi * 6 + c] * k) / 255f;
        }

        // ------------------------------------------------------------------ the chunks of a stretch of the show

        /// <summary>
        /// A recording's chunks over a stretch of the show (a song and a chunk either side), each kind by its chunk number,
        /// sampled as the browser's stores sample them: the motion from the chunk under t, else the one before or after
        /// (ChunkStore.sample); the helper bones and lips from the chunk under t only.
        /// </summary>
        public sealed class Window
        {
            public readonly float ChunkSeconds;
            readonly Dictionary<int, Dictionary<int, MotionTrack>> motion = new Dictionary<int, Dictionary<int, MotionTrack>>();
            readonly Dictionary<int, Dictionary<int, SubTrack>> sub = new Dictionary<int, Dictionary<int, SubTrack>>();
            readonly Dictionary<int, Dictionary<int, LipTrack>> lip = new Dictionary<int, Dictionary<int, LipTrack>>();

            public Window(float chunkSeconds) => ChunkSeconds = chunkSeconds;

            public int ChunkAt(double t) => Math.Max(0, (int)Math.Floor(t / ChunkSeconds));
            public int MotionChunks => motion.Count;

            /// <summary>Read chunk i of each kind from a live's folder (a missing helper-bone or lip chunk is left out).</summary>
            public void Read(string liveDir, int i)
            {
                string name = $"chunk_{i:D4}.bin";
                string m = Path.Combine(liveDir, "motion", name), s = Path.Combine(liveDir, "sub", name), l = Path.Combine(liveDir, "lip", name);
                if (File.Exists(m)) motion[i] = ParseMotion(File.ReadAllBytes(m));
                if (File.Exists(s)) sub[i] = ParseSub(File.ReadAllBytes(s));
                if (File.Exists(l)) lip[i] = ParseLip(File.ReadAllBytes(l));
            }

            public bool HasMotion(int i) => motion.ContainsKey(i);

            public bool SampleMotion(int cid, double t, float[] muscles, out Vector3 pos, out Quaternion rot, out bool blend)
            {
                int i = ChunkAt(t);
                // (the chunk under t, then the one before and after: ChunkStore.sample)
                for (int k = 0; k < 3; k++)
                {
                    int j = k == 0 ? i : k == 1 ? i - 1 : i + 1;
                    if (motion.TryGetValue(j, out var c) && c.TryGetValue(cid, out var tr) && Sample(tr, t, muscles, out pos, out rot, out blend))
                        return true;
                }
                pos = default;
                rot = Quaternion.identity;
                blend = false;
                return false;
            }

            public bool SampleSub(int cid, double t, bool blend, float[] pos, float[] rot) =>
                sub.TryGetValue(ChunkAt(t), out var c) && c.TryGetValue(cid, out var tr) && LiveChunks.SampleSub(tr, t, blend, pos, rot);

            public void SampleLip(int cid, double t, float[] mouth) =>
                LiveChunks.SampleLip(lip.TryGetValue(ChunkAt(t), out var c) && c.TryGetValue(cid, out var tr) ? tr : null, t, mouth);

            /// <summary>Frames a chunk's member keeps after the restart frames went (for checks against the browser's).</summary>
            public int FramesIn(int chunk, int cid) => motion.TryGetValue(chunk, out var c) && c.TryGetValue(cid, out var tr) ? tr.times.Length : -1;
        }
    }

    /// <summary>
    /// When the members' faces change and blink on a recorded stream: a port of hasu-web-reader's src/live/faceTiming.ts
    /// (expressionAt, switchBlink), the game's Inspix.CharacterExpression.ExpressionManager played on each expression
    /// packet (&lt;live&gt;/expressions.json: per member t, next, last, w, switch). A switch packet restarts AutoExpression (a
    /// 0.11 s OutQuad tween of the weight from 0 to 1) and AutoBlink (0.1 s closing, 0.1 s opening, through the
    /// BlinkController's EaseInOut) if both its expressions allow blinking; any other packet sets the weight it carries.
    /// </summary>
    public static class LiveFaceTiming
    {
        public sealed class Track
        {
            /// <summary>Packet times in double, as the browser reads them (a float's error at 1000 s moves a 0.11 s fade).</summary>
            public double[] t;
            public float[] w;
            public int[] next, last;
            public bool[] switches;
        }

        const float SwitchFade = 0.11f, BlinkClose = 0.1f, BlinkOpen = 0.1f;
        static float OutQuad(float k) => 1 - (1 - k) * (1 - k);
        static float Clamp01(double x) => (float)Math.Min(1, Math.Max(0, x));
        /// <summary>Unity's AnimationCurve.EaseInOut(0, 0, 1, 1): a smoothstep.</summary>
        public static float EaseInOut(float x) => x * x * (3 - 2 * x);
        // (a packet at exactly 0 is the exporter's state from before the video: no fade or blink from it)
        static bool FromBefore(Track tr, int i) => tr.t[i] == 0;

        static int PacketAt(Track tr, double t)
        {
            if (tr.t.Length == 0 || t < tr.t[0]) return -1;
            int lo = 0, hi = tr.t.Length - 1;
            while (hi - lo > 1)
            {
                int mid = (lo + hi) >> 1;
                if (tr.t[mid] <= t) lo = mid;
                else hi = mid;
            }
            return tr.t[hi] <= t ? hi : lo;
        }

        /// <summary>The expression crossfade at t: slot `next` at weight w (of next) over slot `last`.</summary>
        public static (int next, int last, float w) ExpressionAt(Track tr, double t)
        {
            int lo = tr != null ? PacketAt(tr, t) : -1;
            if (lo < 0) return (0, 0, 1);
            if (tr.switches != null && tr.switches[lo])
                return (tr.next[lo], tr.last[lo], FromBefore(tr, lo) ? 1 : OutQuad(Clamp01((t - tr.t[lo]) / SwitchFade)));
            float w = tr.w[lo];
            int n = lo + 1;
            // the weight ramp between consecutive updates of the same crossfade
            if (n < tr.t.Length && !FromBefore(tr, lo) && !(tr.switches != null && tr.switches[n]) && tr.next[n] == tr.next[lo] &&
                tr.last[n] == tr.last[lo] && tr.t[n] - tr.t[lo] < 1)
                w = tr.w[lo] + (tr.w[n] - tr.w[lo]) * Clamp01((t - tr.t[lo]) / (tr.t[n] - tr.t[lo]));
            return (tr.next[lo], tr.last[lo], Mathf.Clamp01(w));
        }

        /// <summary>The blink at t (0 open, 1 shut): only after a switch packet whose two expressions both allow it.</summary>
        public static float SwitchBlink(Track tr, double t, Func<int, int, bool> ableBlink)
        {
            if (tr?.switches == null) return 0;
            for (int i = PacketAt(tr, t); i >= 0 && t - tr.t[i] < BlinkClose + BlinkOpen; i--)
                if (tr.switches[i] && !FromBefore(tr, i) && ableBlink(tr.next[i], tr.last[i])) return BlinkWeight((float)(t - tr.t[i]));
            return 0;
        }

        static float BlinkWeight(float d)
        {
            if (d < 0 || d >= BlinkClose + BlinkOpen) return 0;
            return EaseInOut(d < BlinkClose ? OutQuad(d / BlinkClose) : 1 - OutQuad((d - BlinkClose) / BlinkOpen));
        }
    }
}
