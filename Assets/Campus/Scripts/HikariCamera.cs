using UnityEngine;
using static UnityEngine.Mathf;

namespace HasuCampus
{
    /// <summary>M16. Cuts use presentation timestamps from the supplied movie.
    /// Poses fit the relative motion of the set in the picture, in amphitheater space.</summary>
    public static class HikariCamera
    {
        public static readonly Vector3 Credit = new Vector3(0, 23, 8);
        public const float FirstCredit = 127.5f, CreditInterval = 5.25f;
        public const float LastCredit = FirstCredit + HikariMemories.Count * CreditInterval;
        public const float Dawn = 275.5f, End = 283.75f;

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

            public void Apply(Camera cam, Transform stage, float pan, float tilt, float zoom)
            {
                float range = distance * Pow(1.08f, zoom);
                // A viewer's tilt stops before the eye drops under the deck. The
                // song's own camera (tilt 0) is never changed by this.
                float lowest = Asin(Clamp((0.12f - target.y) / range, -1, 1)) * Rad2Deg;
                float elevation = Clamp(Max(pitch + tilt, Min(pitch, lowest)), -58, 90);
                var angle = Quaternion.Euler(elevation, yaw + pan, roll);
                var eye = target + angle * Vector3.back * range;
                if (eye.y < 0.12f) eye.y = 0.12f;
                cam.transform.SetPositionAndRotation(stage.TransformPoint(eye), stage.rotation * angle);
                // Keep a landscape shot's horizontal coverage on narrower windows.
                float fit = Max(1, (16f / 9) / cam.aspect);
                cam.fieldOfView = Min(100, 2 * Rad2Deg * Atan(fit * Tan(lens * Deg2Rad * 0.5f)));
            }
        }

        // Source frame zero has PTS 1:10:06.244, 3 ms into the supplied song.
        // Rounding each 24000/1001 timestamp to the nearest millisecond with
        // this phase reproduces the PTS of all 2,830 measured source frames.
        public static float Seconds(int frame) => (float)(System.Math.Round(frame * 1001.0 / 24 + 2.6875) / 1000);

        /// <summary>The source frame on screen at a time (the inverse of Seconds).</summary>
        public static int Frame(float seconds) => (int)System.Math.Floor((seconds * 1000 - 2.6875) * 24 / 1001 + 0.02);

        readonly struct Key
        {
            public readonly float time, yaw, pitch, range, lens, bank, height, slide;

            // Angles in degrees, distance and focus height in meters. The optional
            // slide is a lateral shift of the orbit center along the camera's right.
            public Key(int frame, float yaw, float pitch, float range, float lens, float bank, float height, float slide = 0)
            {
                time = Seconds(frame);
                this.yaw = yaw;
                this.pitch = pitch;
                this.range = range;
                this.lens = lens;
                this.bank = bank;
                this.height = height;
                this.slide = slide;
            }
        }

        // A cut has its own curves. Never smooth a tangent across two shots.
        // Use unwrapped yaw so a long orbit doesn't take the short way round.
        sealed class Take
        {
            public readonly float start;
            readonly AnimationCurve yaw, pitch, range, lens, bank, height, slide;

            public Take(params Key[] keys)
            {
                start = keys[0].time;
                yaw = Curve(k => k.yaw);
                pitch = Curve(k => k.pitch);
                range = Curve(k => k.range);
                lens = Curve(k => k.lens);
                bank = Curve(k => k.bank);
                height = Curve(k => k.height);
                slide = Curve(k => k.slide);

                AnimationCurve Curve(System.Func<Key, float> value)
                {
                    var points = new Keyframe[keys.Length];
                    float Slope(int i) => (value(keys[i + 1]) - value(keys[i])) / (keys[i + 1].time - keys[i].time);
                    for (int i = 0; i < keys.Length; i++)
                    {
                        // Constant speed for straight pans. Stop at a reversal and
                        // limit the tangent between unequal speeds to avoid overshoot.
                        float a = Slope(Max(0, i - 1)), b = Slope(Min(i, keys.Length - 2));
                        float slope = a * b <= 0 ? 0 : 2 * a * b / (a + b);
                        points[i] = new Keyframe(keys[i].time, value(keys[i]), slope, slope);
                    }
                    return new AnimationCurve(points);
                }
            }

            public Shot Sample(float t, Vector3 offset)
            {
                float y = yaw.Evaluate(t);
                var target = Vector3.up * height.Evaluate(t) +
                    Quaternion.Euler(0, y, 0) * Vector3.right * slide.Evaluate(t) + offset;
                return new Shot(target, y, pitch.Evaluate(t), range.Evaluate(t), lens.Evaluate(t), bank.Evaluate(t));
            }
        }

        // Source frame, yaw, pitch, distance, vertical field of view, bank, height, lateral shift.
        static readonly Take[] Shots =
        {
            // Terraces. Slow track across the wall, then a straight overhead push.
            // The deck rim fixes the eye (tools/hikari/deck_camera.py): 407 px wide
            // and 43 px deep at 0:01.67 (768 x 432) puts the eye 15.2 m from the
            // deck's centre and 6.1 degrees above it, i.e. 1.6 m up. That is the
            // orbit below: target 0.72 m, range 15.1 m, pitch 3.4. The centre sits
            // 17.5 px left of the image centre there (the eye 0.39 m right), and
            // the speakers drift 21 px right over the shot (0.52 m of track).
            new Take(new Key(0, 0, 3.4f, 15.1f, 35, 0, 0.72f, 0.65f),
                new Key(79, 0, 3.4f, 15.1f, 35, 0, 0.72f, 0.13f)),
            // Looking straight down.
            new Take(new Key(80, 0, 90, 7.7f, 32, 0, 0),
                new Key(132, 0, 90, 7.02f, 32, 0, 0)),
            // Tilt down from the raised hand. The background rises fastest in the first second.
            new Take(new Key(133, -6, -38.1f, 1.96f, 25, 0, 1.54f),
                new Key(145, -4.85f, -32.1f, 2.19f, 26.5f, 0, 1.49f),
                new Key(158, -3.4f, -23.35f, 2.6f, 28.6f, 0, 1.42f),
                new Key(171, -2.2f, -17.8f, 2.91f, 29.6f, 0, 1.31f),
                new Key(188, -1.5f, -16, 3.03f, 30, 0, 1.3f)),
            // Three slow pans toward the audience. The lamp drifts to the right in each.
            new Take(new Key(189, 168, -6, 3, 42, 0, 1.4f),
                new Key(229, 166.45f, -6, 3, 42, 0, 1.4f)),
            // Audience close-up.
            new Take(new Key(230, 185, -11, 2.5f, 29, 0, 1.2f),
                new Key(268, 183.77f, -11, 2.5f, 29, 0, 1.2f)),
            // Hands.
            new Take(new Key(269, 168, 2, 3, 32, 0, 0.75f),
                new Key(309, 166.7f, 2.18f, 3, 32, 0, 0.75f)),
            // Back to the blossom line.
            // Shot 6 turned 5 degrees up (the film shows no ground here). Shots 7-9 are fitted
            // to the film's grass strip between the deck edge and the wall's foot (and the left
            // speaker in 438): higher, looking down, narrower than before.
            new Take(new Key(310, -4, -20, 4, 32, 0, 1.67f),
                new Key(357, -1.55f, -20, 4, 32, 0, 1.67f)),
            // Fast pullback on the downbeat, slowing into the wide shot.
            new Take(new Key(358, 0, 14.3f, 8.07f, 6.5f, 0, 1.19f),
                new Key(362, 0, 14.3f, 8.3f, 13.8f, 0, 1.19f),
                new Key(368, 0, 14.3f, 8.6f, 17.8f, 0, 1.19f),
                new Key(378, 0, 14.3f, 8.8f, 21, 0, 1.19f),
                new Key(388, 0, 14.3f, 9.04f, 23.9f, 0, 1.19f),
                new Key(397, 0, 14.3f, 9.24f, 25.9f, 0, 1.19f)),
            // Along the blossom canopy, rolling a little clockwise.
            new Take(new Key(398, 1.5f, 7.2f, 2.95f, 20.5f, -0.3f, 1.25f, -1.05f),
                new Key(438, -1.5f, 6.9f, 2.8f, 20.5f, -1.3f, 1.25f, -1.47f)),
            // Return.
            new Take(new Key(439, -16, 5.2f, 3.1f, 23, 2.75f, 1.25f, 1.5f),
                new Key(472, -16, 5.0f, 3.1f, 23, 3.65f, 1.25f, 1.95f)),
            // Two short pullbacks. Heights from the dancers' feet (tools/hikari/camera_lift.py):
            // the eye stood about 0.9-1.0 m too high here and in the next shot.
            new Take(new Key(473, -38, 17, 5.9f, 36, 0, 0.18f),
                new Key(504, -38, 17, 5.9f, 38.1f, 0, 0.23f)),
            // Other wing.
            new Take(new Key(505, 35, 16, 5.55f, 36, 0, 0.07f),
                new Key(532, 35, 16, 5.55f, 38.1f, 0, 0.08f)),
            // At step height. Hold the bank.
            new Take(new Key(533, -16, -8, 8, 43, -9, 1.4f, 0.27f),
                new Key(570, -16, -8, 8, 43, -9, 1.4f, -0.27f)),
            // Travel under the blossoms.
            new Take(new Key(571, -14, -28, 2.4f, 28, 0, 1.36f),
                new Key(591, -8, -24, 2.65f, 29, 0, 1.31f),
                new Key(614, -1, -18, 3.14f, 31, 0, 1.26f)),
            // Blue reveal. The rapid pull begins just before the camera clears the buds.
            new Take(new Key(615, 0, -16, 4, 39, 0, 1.45f),
                new Key(630, 0, -15.6f, 4.72f, 38, 0, 1.55f),
                new Key(638, 0, -14, 5.2f, 38, 0, 1.51f),
                new Key(651, 0, -11.8f, 6.48f, 37, 0, 1.51f),
                new Key(657, 0, -9.1f, 7.85f, 37, 0, 1.44f),
                new Key(665, 0, -0.2f, 10.2f, 36, 0, 1.31f),
                new Key(677, 0, 6.7f, 16.4f, 35, 0, 1.08f),
                new Key(691, 0, 11.4f, 23.55f, 35, 0, 1.01f),
                new Key(705, 0, 15, 29.6f, 35, 0, 1.04f)),
            // Tilt through the light shafts.
            new Take(new Key(706, -5, -37, 4, 46, 0, 3.23f),
                new Key(750, -5, -28, 4, 46, 0, 2.56f)),
            // The field drifts up and left behind the close-up.
            new Take(new Key(751, -1, 9, 3.9f, 33, 0, 1.36f),
                new Key(794, 0.57f, 13, 3.9f, 33, 0, 1.36f)),
            // Dolly past the first row of blue lights, with increasing horizontal speed.
            new Take(new Key(795, 17, -7.20f, 9.65f, 39, 0, 1.41f),
                new Key(825, 10.5f, -8.30f, 9.18f, 39, 0, 1.41f),
                new Key(855, 2, -8.90f, 8.9f, 39, 0, 1.38f),
                new Key(884, -11.5f, -10.20f, 8.3f, 39, 0, 1.4f)),
            // Descend into the trio and pull away. No cut as the formation changes.
            // The first three heights from the dancers' feet (camera_lift.py), tapering out
            // as the camera reaches them.
            new Take(new Key(885, 0, 17.8f, 9.6f, 41, 0, 0.16f),
                new Key(916, 0, 14.1f, 8, 36, 0, 0.47f),
                new Key(944, 0, 5.3f, 6.6f, 31, 0, 0.91f),
                new Key(965, 0, -0.8f, 4.9f, 28, 0, 1.27f),
                new Key(981, 0, -2.2f, 4.38f, 26, 0, 1.27f),
                new Key(997, 0, -2.2f, 4.38f, 26, 0, 1.27f),
                new Key(1005, 0, -2.2f, 4.38f, 26, 0, 1.27f, 0.7f),
                new Key(1029, 0, -2.2f, 5.35f, 28, 0, 1.27f, 0.7f),
                new Key(1066, 0, -2.2f, 7.6f, 33, 0, 1.27f, 0.7f)),
            // Sweep around the solo, then brake. Keep yaw unwrapped through the turn.
            new Take(new Key(1067, 107, -9, 4.1f, 34, 0, 1.4f),
                new Key(1078, 76, -9, 4, 33, 0, 1.4f),
                new Key(1094, 11, -18.00f, 3.6f, 30, 0, 1.761f),
                new Key(1106, -44, -14.00f, 3.5f, 30, 0, 1.671f),
                new Key(1117, -72, -9.00f, 3.9f, 31, 0, 1.538f),
                new Key(1134, -88, -7.00f, 4.6f, 33, 0, 1.560f),
                new Key(1149, -96, -5.00f, 5.35f, 35, 0, 1.626f)),
            // Reverse the orbit. Use the far light shafts to separate the camera from the crossing dancers.
            new Take(new Key(1150, -37, -9.50f, 7.3f, 36, 0, 1.3f),
                new Key(1173, -12, -9.50f, 7.3f, 36, 0, 1.3f),
                new Key(1196, 11, -9.50f, 7.3f, 36, 0, 1.3f),
                new Key(1218, 28, -9.50f, 7.3f, 36, 0, 1.3f),
                new Key(1237, 34, -9.50f, 7.3f, 36, 0, 1.3f)),
            // Slow track right in the picture.
            new Take(new Key(1238, 9, 1.5f, 3.4f, 29, 0, 1.32f),
                new Key(1327, 7, 1.5f, 3.4f, 29, 0, 1.32f)),
            // Open out from the pair.
            new Take(new Key(1328, 0, -3.06f, 1.27f, 17.9f, 0, 1.23f),
                new Key(1338, 0, -3.06f, 2.72f, 20.2f, 0, 1.23f),
                new Key(1354, 0, -3.06f, 4.14f, 23.2f, 0, 1.23f),
                new Key(1368, 0, -3.06f, 5.22f, 25.5f, 0, 1.23f)),
            // Center-line pullback.
            new Take(new Key(1369, 0, -2, 5.4f, 33, 0, 1.25f),
                new Key(1434, 0, -2, 6.6f, 33, 0, 1.25f),
                new Key(1445, 0, -2, 6.8f, 33, 0, 1.25f, -0.68f),
                new Key(1450, 0, -2, 6.89f, 33, 0, 1.25f, -1.2f),
                new Key(1456, 0, -2, 7, 33, 0, 1.25f, -1.7f)),
            // Alternating solo pans.
            new Take(new Key(1457, -14, -8.5f, 3.67f, 32, 0, 1.28f),
                new Key(1495, 2, -8.5f, 3.67f, 32, 0, 1.28f)),
            // Reverse.
            new Take(new Key(1496, 11, -8.5f, 3.67f, 32, 0, 1.28f),
                new Key(1536, -2, -8.5f, 3.67f, 32, 0, 1.28f)),
            // Canted track across the blue field.
            new Take(new Key(1537, -42, -3, 3.2f, 29, -5, 1.34f),
                new Key(1576, -6, -3, 3.2f, 29, -5, 1.34f),
                new Key(1614, 34, -3, 3.2f, 29, -5, 1.34f)),
            // Push straight into the changing floor.
            new Take(new Key(1615, 0, 31, 8.24f, 42, 0, 0.74f),
                new Key(1650, 0, 31, 7.55f, 38, 0, 0.74f),
                new Key(1685, 0, 31, 6.86f, 33, 0, 0.74f)),
            // Low angle to the first frames.
            new Take(new Key(1686, 13, -18.60f, 6.25f, 44, -7, 2.268f),
                new Key(1713, 2, -19.00f, 6.15f, 44, -6.5f, 2.331f),
                new Key(1741, -13, -19.60f, 6, 43, -6, 2.419f)),
            // Reveal the line of performers against the horizon.
            new Take(new Key(1742, 0, 0.50f, 2.6f, 24, 0, 1.22f),
                new Key(1753, 0, 0.50f, 3.8f, 27, 0, 1.22f),
                new Key(1774, 0, 0.50f, 5.35f, 30, 0, 1.22f),
                new Key(1801, 0, 0.50f, 5.74f, 30, 0, 1.22f)),
            // One continuous orbit. Accelerate into the deck, then slow down in the close-up.
            new Take(new Key(1802, 159, -0.78f, 25.1f, 38, 9, 3.26f, 4.27f),
                new Key(1826, 121.4f, -2.11f, 21.58f, 35, 6.5f, 2.55f, 3.06f),
                new Key(1850, 87.3f, -2.49f, 18, 32, 3.8f, 2.1f, 1.9f),
                new Key(1874, 52.7f, -2.76f, 14, 27.8f, 1.87f, 1.49f, 0.83f),
                new Key(1896, 21.6f, -2.33f, 11.26f, 24.75f, 0.78f, 1.35f, 0.25f),
                new Key(1920, -21.8f, -0.18f, 9.08f, 25.03f, 0.09f, 1.37f, 0.05f),
                new Key(1944, -68.88f, 1.18f, 7.28f, 25.45f, -0.57f, 1.35f),
                new Key(1968, -112.1f, 0.75f, 5.64f, 24.59f, -0.98f, 1.21f),
                new Key(1992, -146, 0.49f, 4.06f, 22.3f, -0.28f, 1.13f),
                new Key(2010, -162, 1.19f, 3.55f, 21, 0.35f, 1.22f)),
            // Very slow drift to the right across the bottom row.
            new Take(new Key(2011, 5.5f, -5, 10, 39, 0, 1.45f),
                new Key(2062, -5, -5, 10, 39, 0, 1.45f)),
            // Tilt down inside the arc.
            new Take(new Key(2063, 15.4f, -35.46f, 2.36f, 42.51f, -0.15f, 1.87f),
                new Key(2087, 3.85f, -31.95f, 2.59f, 43.41f, -0.09f, 1.66f),
                new Key(2110, -7.22f, -28.51f, 2.67f, 44.61f, 0.03f, 1.49f)),
            // Keep tracking through the cut.
            new Take(new Key(2111, 15.5f, -26.85f, 3.88f, 44.69f, 0.77f, 2.261f),
                new Key(2142, 4.93f, -25.49f, 3.7f, 43.56f, 0.13f, 2.158f),
                new Key(2172, -5.5f, -24.38f, 3.55f, 42.25f, -0.7f, 2.056f)),
            // The picture frames keep moving throughout the four portraits.
            new Take(new Key(2173, 53.6f, -5.78f, 4.85f, 30.22f, -0.12f, 1.52f),
                new Key(2209, 16.45f, -4.96f, 4.45f, 29.06f, 0.01f, 1.27f),
                new Key(2245, -18.21f, -3.71f, 3.96f, 28.02f, -1.13f, 1.16f),
                new Key(2280, -51.74f, -3.28f, 3.72f, 26.3f, -3.89f, 1.08f)),
            // A short wide pullback.
            new Take(new Key(2281, 4.3f, -0.11f, 7.18f, 34.24f, 0.74f, 1.05f),
                new Key(2303, -3.45f, -3.34f, 8, 34.58f, -0.69f, 1.45f)),
            // Look along the lower row.
            new Take(new Key(2304, 29.02f, -1.49f, 4.6f, 29.24f, 0.17f, 1.28f),
                new Key(2340, -0.06f, -1.21f, 4.65f, 29.73f, -0.14f, 1.18f),
                new Key(2377, -28.96f, -0.87f, 5.04f, 30.16f, -0.64f, 1.15f)),
            // A 21 degree clockwise move. The two moving floor patterns
            // have their own, much faster rotations in HikariField.
            new Take(new Key(2378, 0, 90, 8.67f, 31, 0, 0),
                new Key(2411, -20.9f, 90, 9.35f, 31, 0, 0)),
            // Pass the foreground flowers.
            new Take(new Key(2412, 9, -5.16f, 14.5f, 44.53f, 11.08f, 2.26f, 0.1f),
                new Key(2454, -6.5f, -4.8f, 16.74f, 46.84f, 8.56f, 1.71f, -0.22f)),
            // 1:44. Sweep left and rise. Fit to the upper frames and the line of gold flowers.
            new Take(new Key(2455, 60.82f, -10.31f, 5.867f, 34.94f, 1.35f, 1.343f),
                new Key(2467, 40.46f, -6.34f, 6.037f, 34, 2.7f, 1.212f),
                new Key(2479, 20.1f, -1.09f, 6.219f, 33.13f, 3.82f, 1.081f),
                new Key(2491, -0.42f, 5.095f, 6.427f, 32.42f, 4.89f, 0.959f),
                new Key(2503, -20.82f, 10.91f, 6.634f, 31.74f, 6.13f, 0.834f),
                new Key(2515, -40.25f, 16.49f, 6.856f, 31.14f, 7.41f, 0.72f),
                new Key(2526, -59.61f, 21.46f, 7.101f, 30.65f, 8.7f, 0.616f)),
            // Overhead again. Clockwise again, at 1.745 degrees per frame.
            new Take(new Key(2527, 0, 90, 4.86f, 35, 0, 0),
                new Key(2583, -97.72f, 90, 6.84f, 35, 0, 0)),
            // Hold the close-up.
            new Take(new Key(2584, 0, -5.33f, 2.89f, 28.2f, 0, 1.53f),
                new Key(2621, 0, -5.33f, 2.89f, 28.2f, 0, 1.53f)),
            // Pull up through the gallery, then follow the stars. The overlook dissolves in on a locked camera.
            new Take(new Key(2622, 0, 16, 5.46f, 32, 0, 1.17f),
                new Key(2646, 0, 19, 6.25f, 33, 0, 1.15f),
                new Key(2670, 0, 24, 8.4f, 35, 0, 1.23f),
                new Key(2694, 0, 29, 11.5f, 37, 0, 1.62f),
                new Key(2707, 0, 29, 14.7f, 39, 0, 2.05f),
                new Key(2721, 0, 26.4f, 17.6f, 40, 0, 3.02f),
                new Key(2735, 0, 21.5f, 19, 40, 0, 4.69f),
                new Key(2749, 0, 12, 18, 40, 0, 8.97f),
                new Key(2763, 0, 3.5f, 16.64f, 39, 0, 12.18f),
                new Key(2777, 0, -3, 15.4f, 38, 0, 15.4f),
                new Key(2797, 0, -9, 14.1f, 37, 0, 18.6f),
                new Key(2829, 0, -13, 13, 36, 0, 20.8f),
                new Key(2877, 0, -18, 11, 36, 0, 23)),
        };

        // Dance channels hold the last pose of a shot until the same cut.
        internal static bool IsCut(int frame)
        {
            float time = Seconds(frame);
            foreach (var shot in Shots)
            {
                if (shot.start == time) return true;
                if (shot.start > time) break;
            }
            return false;
        }

        public static bool Orbit(float t) => t >= Seconds(1802) && t < Seconds(2011);

        /// <summary>The take (shot) on screen at t, counted from 0 at the terraces.</summary>
        public static int ShotAt(float t)
        {
            int i = 0;
            while (i + 1 < Shots.Length && t >= Shots[i + 1].start) i++;
            return i;
        }

        public static Shot Sample(float t, bool hasCredits)
        {
            int i = ShotAt(t);
            var offset = (CreditAim(hasCredits) - Vector3.up * Credit.y) *
                SmoothStep(0, 1, (t - 116.66f) / 3.34f);
            return Shots[i].Sample(t, offset);
        }

        static Vector3 CreditAim(bool hasCredits) => Credit + Vector3.right * (hasCredits ? 3.15f : 0);

        // Leave the camera on the stars for the dissolve. Place the lookout
        // so the camera is 6.6 m back, looking down 3.8 degrees into the set.
        public static void PlaceLookout(Transform lookout, bool hasCredits)
        {
            lookout.localRotation = Quaternion.Euler(-21.8f, 0, 0);
            lookout.localPosition = CreditAim(hasCredits) + Quaternion.Euler(-18, 0, 0) * Vector3.back * 4.4f
                - lookout.localRotation * Vector3.up * 1.26f;
        }
    }
}
