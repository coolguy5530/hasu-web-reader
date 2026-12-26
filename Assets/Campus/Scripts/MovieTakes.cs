using UnityEngine;
using static UnityEngine.Mathf;

namespace HasuCampus
{
    /// <summary>
    /// A song's shots from the supplied movie (M18; Hikari's HikariCamera is the same idea, written for its deck): each
    /// cut has its own curves, keyed by the film's own frames. Poses are in the stage's space.
    /// </summary>
    public static class MovieTakes
    {
        /// <summary>
        /// Presentation time (s) of the film's frame k. Its 24000/1001 cadence rounded to the millisecond with this
        /// phase gives every frame from 10:38.68 to 14:22 (5,354 measured packets) exactly.
        /// </summary>
        public static double MovieSeconds(int k) => System.Math.Round(k * 1001.0 / 24 - 0.04) / 1000;

        public readonly struct Shot
        {
            public readonly Vector3 target;
            public readonly float yaw, pitch, distance, lens, roll;

            public Shot(Vector3 target, float yaw, float pitch, float distance, float lens, float roll = 0)
            {
                this.target = target;
                this.yaw = yaw;
                this.pitch = pitch;
                this.distance = distance;
                this.lens = lens;
                this.roll = roll;
            }

            public Vector3 Eye => target + Quaternion.Euler(pitch, yaw, roll) * Vector3.back * distance;

            /// <summary>
            /// The camera on this shot with the audience's pan, tilt and zoom; `floor` gives the lowest the eye may be at a
            /// point of the stage's space (the deck or field under it), so no drag takes it inside the set.
            /// </summary>
            public void Apply(Camera cam, Transform stage, float pan, float tilt, float zoom, System.Func<Vector3, float> floor = null)
            {
                float elevation = Clamp(pitch + tilt, -58, 90);
                var angle = Quaternion.Euler(elevation, yaw + pan, roll);
                float range = distance * Pow(1.08f, zoom);
                var eye = target + angle * Vector3.back * range;
                if (floor != null) eye.y = Max(eye.y, floor(eye));
                cam.transform.SetPositionAndRotation(stage.TransformPoint(eye), stage.rotation * angle);
                // Keep a landscape shot's horizontal coverage on narrower windows.
                float fit = Max(1, (16f / 9) / cam.aspect);
                cam.fieldOfView = Min(100, 2 * Rad2Deg * Atan(fit * Tan(lens * Deg2Rad * 0.5f)));
            }
        }

        /// <summary>
        /// The camera at one of the film's frames: where it looks (x, y, z in the stage's space), from which direction
        /// (yaw, pitch, bank in degrees), how far back (m) and its vertical field of view (degrees).
        /// </summary>
        public readonly struct Key
        {
            public readonly float time, x, y, z, yaw, pitch, range, lens, bank;

            public Key(int frame, float x, float y, float z, float yaw, float pitch, float range, float lens, float bank = 0)
            {
                time = (float)MovieSeconds(frame);
                this.x = x;
                this.y = y;
                this.z = z;
                this.yaw = yaw;
                this.pitch = pitch;
                this.range = range;
                this.lens = lens;
                this.bank = bank;
            }
        }

        // A cut has its own curves. Never smooth a tangent across two shots.
        // Use unwrapped yaw so a long orbit doesn't take the short way round.
        public sealed class Take
        {
            /// <summary>Movie time of its first frame.</summary>
            public readonly float start;
            readonly AnimationCurve x, y, z, yaw, pitch, range, lens, bank;

            public Take(params Key[] keys)
            {
                start = keys[0].time;
                x = Curve(k => k.x);
                y = Curve(k => k.y);
                z = Curve(k => k.z);
                yaw = Curve(k => k.yaw);
                pitch = Curve(k => k.pitch);
                range = Curve(k => k.range);
                lens = Curve(k => k.lens);
                bank = Curve(k => k.bank);

                AnimationCurve Curve(System.Func<Key, float> value)
                {
                    var points = new Keyframe[keys.Length];
                    float Slope(int i) => keys.Length < 2 ? 0 :
                        (value(keys[i + 1]) - value(keys[i])) / (keys[i + 1].time - keys[i].time);
                    for (int i = 0; i < keys.Length; i++)
                    {
                        // Constant speed for straight pans. Stop at a reversal and
                        // limit the tangent between unequal speeds to avoid overshoot.
                        float a = Slope(Max(0, Min(i - 1, keys.Length - 2))), b = Slope(Max(0, Min(i, keys.Length - 2)));
                        float slope = a * b <= 0 ? 0 : 2 * a * b / (a + b);
                        points[i] = new Keyframe(keys[i].time, value(keys[i]), slope, slope);
                    }
                    return new AnimationCurve(points);
                }
            }

            public Shot Sample(float t) => new Shot(new Vector3(x.Evaluate(t), y.Evaluate(t), z.Evaluate(t)),
                yaw.Evaluate(t), pitch.Evaluate(t), range.Evaluate(t), lens.Evaluate(t), bank.Evaluate(t));
        }

        /// <summary>The take playing at movie time t (the first before its start).</summary>
        public static int Find(Take[] takes, float t)
        {
            int i = 0;
            while (i + 1 < takes.Length && t >= takes[i + 1].start) i++;
            return i;
        }
    }
}
