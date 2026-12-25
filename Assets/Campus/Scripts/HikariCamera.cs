using UnityEngine;
using static UnityEngine.Mathf;

namespace HasuCampus
{
    /// <summary>Shots in amphitheater space. The song, not the frame rate, decides when to cut.
    /// Positions, lens choices and blocking are our estimates from the supplied movie (M16).</summary>
    static class HikariCamera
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
                float elevation = Clamp(pitch + tilt, -58, 90);
                var angle = Quaternion.Euler(elevation, yaw + pan, roll);
                float range = distance * Pow(1.08f, zoom);
                var eye = target + angle * Vector3.back * range;
                if (eye.y < 0.12f) eye.y = 0.12f;
                cam.transform.SetPositionAndRotation(stage.TransformPoint(eye), stage.rotation * angle);
                // Keep a landscape shot's horizontal coverage on narrower windows.
                float fit = Max(1, (16f / 9) / cam.aspect);
                cam.fieldOfView = Min(100, 2 * Rad2Deg * Atan(fit * Tan(lens * Deg2Rad * 0.5f)));
            }

            public static Shot Between(Shot a, Shot b, float t) => new Shot(
                Vector3.Lerp(a.target, b.target, t), Lerp(a.yaw, b.yaw, t), Lerp(a.pitch, b.pitch, t),
                Lerp(a.distance, b.distance, t), Lerp(a.lens, b.lens, t), Lerp(a.roll, b.roll, t));
        }

        // Orbit angles, distance, height of the point of interest, vertical FOV and bank.
        static Shot Deck(float yaw, float pitch, float distance, float height = 1.62f, float lens = 39, float roll = 0)
            => new Shot(Vector3.up * height, yaw, pitch, distance, lens, roll);

        // Cut to where the formation stood. The lens looks through that space
        // at the actual wall, petals, light field or sky beyond it.
        static Shot Close(float yaw, float pitch, float distance, float roll = 0)
            => new Shot(new Vector3(0, 1.34f, 0), yaw, pitch, distance * 0.61f, 32, roll);

        static Shot Move(float t, float start, float end, Shot a, Shot b)
        {
            float u = InverseLerp(start, end, t);
            return Shot.Between(a, b, Lerp(u, SmoothStep(0, 1, u), 0.55f));
        }

        // Each row ends at a cut or a change in the dolly move, in song seconds.
        static readonly (float end, Shot from, Shot to)[] Shots =
        {
            // On the real stage: audience, a cut straight down, alternating sides and
            // then a canted view right up against the steps.
            (3.33f, Deck(0, 6, 18, 1.23f, 35), Deck(0, 6, 15.4f, 1.22f, 35)),
            (5.54f, Deck(-4, 90, 7.7f, 0, 32), Deck(5, 90, 7, 0, 32)),
            (7.88f, Close(-19, -26, 5.8f), Close(-6, -19, 5.1f)),
            // Reverse angle towards the audience and the cut to the terrace.
            (9.58f, Deck(162, -6, 3, 1.4f, 42), Deck(179, -6, 2, 1.4f, 42)),
            (11.21f, Deck(185, -11, 2.5f, 1.2f, 29), Deck(192, -12, 2, 1.2f, 29)),
            (12.92f, Deck(168, 2, 3, 0.75f, 32), Deck(170, 1, 2, 0.84f, 32)),
            (14.92f, Close(-24, -15, 6.5f), Close(6, -9, 7.7f)),
            (16.58f, Deck(-7, 14, 8, 0.9f, 34), Deck(4, 9, 7.8f, 1, 34)),
            (18.33f, Close(16, 2, 5.9f), Close(-8, -3, 5.2f)),
            (19.75f, Close(-23, 4, 5.6f), Close(-15, 2, 5.5f)),
            (21.08f, Deck(-41, 21, 6.1f, 1.1f), Deck(-28, 15, 5.3f, 1.1f)),
            (22.25f, Deck(39, 18, 5.3f, 1.1f), Deck(23, 11, 5.9f, 1.2f)),
            (23.83f, Deck(32, -7, 9, 1.46f, 48, -12), Deck(14, -7, 8, 1.46f, 48, -9)),
            (25.67f, Close(-12, -24, 5.6f), Close(5, -20, 5)),

            // Pull back across the first flowers, then crane high enough to see the field.
            (27.21f, Deck(7, -13, 6.7f, 1.65f, 50), Deck(0, -4, 13, 1.45f, 46)),
            (29.46f, Deck(0, -4, 13, 1.45f, 46), Deck(0, 9, 23, 0.68f, 34)),
            (31.33f, Deck(-16, -37, 4.1f, 3.24f, 47), Deck(-4, -28, 4, 2.6f, 45)),
            (33.17f, Close(11, 7, 5.6f), Close(1, 4, 5.1f)),
            (36.92f, Deck(-38, -4, 11.5f, 1.3f), Deck(-6, -3, 9, 1.4f)),
            (40.83f, Deck(15, 15, 10), Close(-6, 2, 5.6f)),
            (44.5f, Close(17, -3, 5.25f), Close(-15, 0, 7)),
            (47.96f, Close(-21, -9, 6.4f, 6), Close(15, -3, 5.5f)),
            (51.62f, Deck(9, -4, 10.2f), Deck(26, 4, 8.2f)),
            (55.38f, Close(-12, 5, 5.15f), Close(9, 2, 5.25f)),
            (60.79f, Close(14, -5, 5.75f), Deck(-12, 6, 9.8f)),
            (64.12f, Close(-21, -7, 6.3f), Close(4, -4, 5.15f)),
            (67.38f, Close(16, 1, 5.35f), Close(-13, 4, 6.15f)),

            // Follow the floor pattern into gold, look up into the ring of pictures,
            // then roll out of the wide establishing shot as the camera approaches.
            (70.33f, Deck(-12, 40, 7.6f, 0.75f), Deck(13, 31, 6.1f, 0.72f)),
            (72.67f, Deck(17, -14, 6.25f, 1.85f, 44, -9), Deck(-14, -13, 6.1f, 1.66f, 41, -5)),
            (75.17f, Close(-14, -7, 5.7f), Close(7, -4, 5.3f)),
            // Track off-centre over the flowers, clearing the nearest buds
            // before lowering the eye to just above the rim.
            (77.21f, new Shot(new Vector3(4.4f, 3.2f, 0), 11, -1, 24, 36, 9),
                new Shot(new Vector3(1.8f, 2.24f, 0), 5, -3.8f, 15.3f, 34, 3)),
            (79.08f, new Shot(new Vector3(1.8f, 2.24f, 0), 5, -3.8f, 15.3f, 34, 3),
                Deck(1, -2.6f, 9.8f, 1.26f, 30)),
            (80.58f, Deck(1, -2.6f, 9.8f, 1.26f, 30), Deck(-2, 2, 7.25f, 0.94f, 28)),
            (82, Deck(-2, 2, 7.25f, 0.94f, 28), Deck(-5, 0.5f, 5.2f, 1.16f, 27)),
            (83.88f, Deck(-5, 0.5f, 5.2f, 1.16f, 27), Deck(-7, 0, 3, 1.38f, 20)),
            (86.04f, Deck(-28, -5, 10.8f, 1.45f), Deck(6, -5, 10, 1.45f)),
            (88.04f,
                new Shot(new Vector3(-1.2f, 6.1f, 8.4f), -12, -34, 6.8f, 42, -4),
                new Shot(new Vector3(0.64f, 5.57f, 8.2f), 7, -29, 7.4f, 46, 2)),
            (90.62f, Deck(24, -21, 3.8f, 1.88f, 45), Deck(4, -14, 4, 1.68f, 42)),
            (91.46f, Close(-33, -5, 5.65f), Close(-27, 0, 5.25f)),
            (92.42f, Close(-13, 0, 6.2f), Close(-6, -5, 5.3f)),
            (93.12f, Close(7, -5, 5.1f), Close(15, 0, 5.6f)),
            (95.12f, Close(34, 3, 5.7f), Close(22, -2, 6.8f)),
            (96.08f, Deck(25, 0, 10, 2), Deck(10, 3, 9.5f, 1.4f)),
            (97.13f, Close(-26, 6, 5.2f), Close(-18, 7, 5.9f)),
            (99.17f, Close(11, 2, 5.3f), Close(-9, 7, 6.8f)),
            (100.58f, Deck(5, 90, 8.67f, 0, 31), Deck(28, 90, 9.4f, 0, 31)),
            (102.42f, Deck(-28, -6, 18, 2.1f, 47, 10), Deck(-9, -7, 15, 2.1f, 43, 7)),
            (105.42f, Deck(-20, 14, 8), Close(11, 6, 6)),
            (107.79f, Deck(-30, 90, 4.9f, 0), Deck(0, 90, 5.85f, 0)),
            (109.38f, Close(16, -5, 5.6f), Close(1, 2, 5.1f)),
            (113.1f, Deck(-12, 7, 7), Deck(12, 25, 17, 2.2f)),
            (114.1f, Deck(12, 25, 17, 2.2f), Deck(3, 22, 16, 4)),
            (116.65f, Deck(3, 22, 16, 4), Deck(0, -31, 13, 22)),
        };

        public static Shot Sample(float t, bool hasCredits)
        {
            float start = 0;
            foreach (var shot in Shots)
            {
                float cut = Round(shot.end * 24) / 24;
                if (t < cut) return Move(t, start, cut, shot.from, shot.to);
                start = cut;
            }
            // Hold the stars until the overlook dissolves in. Keep the picture at
            // the left quarter when there is lettering, centered when there isn't.
            var aim = CreditAim(hasCredits);
            var stars = new Shot(aim, 0, -18, 11, 36);
            if (t < Dawn) return Move(t, start, 120, Shots[Shots.Length - 1].to, stars);
            return Move(t, Dawn, End, stars, new Shot(aim, 0, -18, 10.7f, 35));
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
