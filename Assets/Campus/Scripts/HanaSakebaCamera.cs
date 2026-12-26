using System;
using Key = HasuCampus.MovieTakes.Key;
using Take = HasuCampus.MovieTakes.Take;

namespace HasuCampus
{
    /// <summary>
    /// M18. Hana Sakeba Yume Kakeru's shots in the supplied movie, in the field stage's space (FieldStage: the origin at
    /// the middle of the curtain at deck height, +z towards the gym; yaw 180 looks at the stage from the field). The song
    /// starts at SongStart in the film; each take starts on the film frame of its cut (Local/hs/shots.json, checked by
    /// eye), and its keys are first estimates from the frames: poses, lenses and where the members stand are estimates.
    /// </summary>
    public static class HanaSakebaCamera
    {
        /// <summary>
        /// The song's first sample in the film (s): the supplied Ogg (the fandom wiki's, 204.693 s) against the movie's
        /// stereo track, 25 six-second windows at 8 kHz (interpolated between samples, so about ±0.06 ms) all at 650.820
        /// (r 0.94 to 0.99), with no edit between.
        /// </summary>
        public const double SongStart = 650.820;
        /// <summary>The song's length (s): the supplied Ogg's.</summary>
        public const float Length = 204.693f;

        /// <summary>The curtain in the film: closing over the floral panel, then drawn back from the staircase.</summary>
        public const double CloseFrom = 764.98, CloseTo = 765.45, OpenFrom = 766.0, OpenTo = 767.85;

        /// <summary>Song time (s) of a film time.</summary>
        public static float Song(double movie) => (float)(movie - SongStart);

        /// <summary>The song's film frames, as the dance fit counts them (tools/movie/song.py): song frame 0 is the
        /// film's frame FirstFrame, the first at or after SongStart.</summary>
        public const int FirstFrame = 15605, Frames = 4907;

        /// <summary>Song time (s) of song frame n.</summary>
        public static float FrameSeconds(int n) => Song(MovieTakes.MovieSeconds(FirstFrame + n));

        /// <summary>Whether song frame n is a take's first.</summary>
        public static bool IsCut(int n) => Cuts.Contains(FirstFrame + n);


        static int Frame(double seconds) => (int)Math.Round(seconds * 24000 / 1001);

        // Film seconds; target x, y, z; yaw, pitch, distance, vertical field of view, bank.
        static Key K(double s, float x, float y, float z, float yaw, float pitch, float range, float lens, float bank = 0) =>
            new Key(Frame(s), x, y, z, yaw, pitch, range, lens, bank);

        static readonly Take[] Shots =
        {
            // Over the crowd at eye level: the whole set, the hills behind.
            new Take(K(647.939, 0, 4.35f, -0.19f, 180, -7.2f, 37, 30.6f), K(650.94, 0, 4.35f, -0.19f, 180, -7.2f, 32, 30.6f)),
            // Out of the white: Cerise in front of the floral panel.
            new Take(K(651.025, 0, 1.5f, 12.5f, 180, -3, 3.9f, 34), K(651.94, 0, 1.5f, 12.5f, 180, -3, 3.6f, 34)),
            // DOLLCHESTRA by the right-hand pillar.
            new Take(K(652.026, -2.5f, 1.4f, 12, 176, -2, 4.2f, 34), K(653.40, -2.5f, 1.4f, 12, 176, -2, 4, 34)),
            // Mira-Cra Park!, a little from the left.
            new Take(K(653.486, 2.5f, 1.4f, 12, 184, -2, 4.4f, 34), K(654.74, 2.5f, 1.4f, 12, 184, -2, 4.2f, 34)),
            // Cerise, pulling back over the crowd.
            new Take(K(654.821, 0, 1.34f, 13.06f, 180, -13.8f, 6, 39.2f), K(656.3, 0, 2.8f, 11, 180, -9, 20, 34), K(657.86, 0, 4.6f, 7, 180, -5, 50, 30.6f)),
            // DOLLCHESTRA from below, front left.
            new Take(K(657.949, -1, 1.5f, 12, 190, -14, 3.5f, 40), K(659.95, -1.3f, 1.5f, 12, 187, -14, 3.5f, 40)),
            // The hands on white: the panel close.
            new Take(K(660.034, 0, 3, 0, 180, 0, 4, 30), K(661.03, 0, 3, 0, 180, 0, 4, 30)),
            // Mira-Cra from low on the left, tracking right.
            new Take(K(661.119, 11, 1.3f, 9.5f, 205, -8, 5, 38), K(662.4, 11.6f, 1.3f, 10.5f, 220, -8, 5.5f, 38), K(663.66, 11.6f, 1.2f, 11, 240, -8, 6, 38)),
            // Rurino from the side.
            new Take(K(663.746, 6, 1.45f, 10, 190, -3, 2.2f, 30), K(664.45, 6, 1.45f, 10, 194, -3, 2.2f, 30)),
            // Megumi, then up and back over the trio on the middle runway's round end.
            new Take(K(664.539, 0, 1.4f, 13.6f, 180, -5, 1.2f, 30), K(665.16, 0, 0.8f, 13.6f, 180, 25, 6, 34), K(665.70, 0, 0, 13.6f, 180, 60, 10, 34)),
            // Kaho, the floral panel behind.
            new Take(K(665.790, 1.5f, 1.45f, 12.5f, 180, 0, 1.8f, 28), K(666.75, 1.5f, 1.45f, 12.5f, 180, 0, 1.8f, 28)),
            // Ginko against the wing.
            new Take(K(666.833, -5, 1.4f, 11, 172, -3, 3, 32), K(668.17, -5, 1.4f, 11, 168, -3, 3, 32)),
            // Cerise in front of the panel, then in on Kozue.
            new Take(K(668.251, 0, 1.3f, 12.8f, 180, 0, 9, 30), K(670.50, -0.5f, 1.5f, 12.8f, 180, 0, 1.8f, 30)),
            // From low at the deck's edge: against the sky, roses in front.
            new Take(K(670.587, -1, 2, 13, 175, -30, 3.5f, 50), K(672.38, -0.5f, 2, 13, 172, -30, 3.5f, 50)),
            // Ginko and Kozue against the wing.
            new Take(K(672.463, 3, 1.4f, 12.5f, 180, 0, 2.6f, 30), K(674.88, 3, 1.4f, 12.5f, 176, 0, 2.6f, 30)),
            // Kaho close, then with Kozue.
            new Take(K(674.966, -5, 1.45f, 11.5f, 182, 0, 1.5f, 28), K(675.59, -5, 1.45f, 11.5f, 182, 0, 1.5f, 28)),
            new Take(K(675.633, -5, 1.45f, 11.5f, 188, 0, 1.6f, 28), K(677.59, -5, 1.45f, 11.5f, 186, 0, 2.2f, 28)),
            // Kaho from low on the deck, the crown and sky behind.
            new Take(K(677.677, -1, 1.7f, 12, 200, -15, 3, 36), K(680.34, -1, 1.7f, 12, 190, -15, 3, 36)),
            // An eye.
            new Take(K(680.430, 0, 1.55f, 3, 180, 0, 0.5f, 20), K(680.97, 0, 1.55f, 3, 180, 0, 0.5f, 20)),
            // A fast pan along the faces, out to Cerise under the crown.
            new Take(K(681.014, -1, 1.5f, 13, 190, 0, 1.5f, 30), K(681.4, 1, 1.5f, 13, 170, 0, 1.8f, 30), K(683.51, 0, 2.6f, 12.5f, 180, -4, 9, 34)),
            // Kaho and Kozue in front of the panel.
            new Take(K(683.600, 0, 1.4f, 12.5f, 180, 0, 3, 30), K(685.22, 2.5f, 1.4f, 12.5f, 188, 0, 3, 30)),
            // Kozue running, the audience to the right.
            new Take(K(685.310, -2, 1.5f, 13, 150, -12, 2.5f, 36), K(686.47, -2, 1.5f, 13, 140, -12, 2.5f, 36)),
            // Ginko, then wide under the crown.
            new Take(K(686.561, 2, 1.45f, 12.5f, 178, 0, 2, 30), K(689.39, 0, 2.5f, 12.5f, 180, -4, 8, 34)),
            // Kozue between the pillars, pulling back.
            new Take(K(689.480, 0, 1.5f, 13, 180, 0, 3, 30), K(692.73, 0, 1.8f, 12, 180, 2, 9, 32)),
            // Tsuzuri pointing, Kosuzu by her, the crown above.
            new Take(K(692.817, -1, 1.6f, 12.8f, 170, -15, 1.5f, 34), K(695.23, -2, 2, 12.5f, 180, -5, 7, 32)),
            // DOLLCHESTRA in front of the panel.
            new Take(K(695.320, -2.5f, 1.4f, 12.5f, 182, 0, 3.5f, 30), K(697.65, -2.5f, 1.4f, 12.5f, 182, 0, 3.5f, 30)),
            // Kosuzu from below, the sky behind.
            new Take(K(697.739, -2, 1.5f, 12.5f, 190, -10, 2, 34), K(699.15, -2, 1.6f, 12.5f, 215, -25, 2, 34)),
            // Kosuzu from above, three quick views.
            new Take(K(699.240, 0, 1.3f, 11, 180, 45, 2.5f, 34), K(699.57, 0, 1.3f, 11, 180, 45, 2.5f, 34)),
            new Take(K(699.657, 0, 1.3f, 11, 180, 35, 3, 34), K(699.99, 0, 1.3f, 11, 180, 35, 3, 34)),
            new Take(K(700.074, 0, 1.1f, 11, 180, 30, 4, 34), K(700.61, 0, 1.1f, 11, 180, 30, 4.5f, 34)),
            // Sayaka with the left of the set and the sky.
            new Take(K(700.700, -0.5f, 1.4f, 8, 200, -8, 2.5f, 32), K(702.49, -0.5f, 1.4f, 8, 182, -6, 2.8f, 32)),
            // Sayaka close from the side, then from the front.
            new Take(K(702.577, -0.5f, 1.45f, 8, 125, 0, 1.8f, 30), K(703.20, -0.5f, 1.45f, 8, 128, 0, 1.8f, 30)),
            new Take(K(703.286, -0.5f, 1.45f, 8, 186, 0, 1.4f, 30), K(703.62, -0.5f, 1.45f, 8, 186, 0, 1.4f, 30)),
            // Feet and floor lights.
            new Take(K(703.703, 0, 0.3f, 11, 0, -3, 2.2f, 40), K(704.95, 0, 0.3f, 11, 0, -3, 2.2f, 40)),
            // Sayaka close, the crown behind.
            new Take(K(705.038, 0, 1.5f, 8, 182, -8, 1.4f, 30), K(705.58, 0, 1.5f, 8, 182, -8, 1.4f, 30)),
            // Kosuzu facing the field: the grandstand behind her.
            new Take(K(705.663, 1, 1.5f, 13, 20, 0, 1.6f, 32), K(705.95, 1, 1.5f, 13, 20, 0, 1.6f, 32)),
            // Tsuzuri against the wing.
            new Take(K(706.039, 2, 1.5f, 12.5f, 178, 0, 1.5f, 30), K(706.45, 2, 1.5f, 12.5f, 178, 0, 1.5f, 30)),
            // DOLLCHESTRA, the camera swinging right, the hills behind.
            new Take(K(706.539, 0, 1.3f, 12.5f, 200, -5, 4, 32), K(707.9, 0, 1.3f, 12.5f, 180, 0, 4, 32), K(709.29, 0, 1.3f, 12.5f, 150, 0, 3.5f, 32)),
            // The trio from low at the deck's edge, roses in front.
            new Take(K(709.375, 0, 1.4f, 13, 180, -8, 5, 34), K(711.46, 0.5f, 1.4f, 13, 176, -8, 5, 34)),
            // Tsuzuri, then far up and back over the middle runway.
            new Take(K(711.544, 0, 1.45f, 13.6f, 180, 0, 1.5f, 30), K(713.2, 0, 1, 13.6f, 180, 10, 6, 34), K(714.88, 0, 0, 13.6f, 180, 40, 14, 34)),
            // From the crowd, over their heads.
            new Take(K(714.964, 11.6f, 2, 9, 180, -2, 20, 30), K(715.59, 11.6f, 2, 9, 180, -2, 19, 30)),
            // Mira-Cra in front of the panel.
            new Take(K(715.673, 11.6f, 1.3f, 11.5f, 185, 0, 5, 30), K(718.09, 11.6f, 1.3f, 11.5f, 182, 0, 4.5f, 30)),
            // Megumi, the camera arcing round her.
            new Take(K(718.176, 10.5f, 1.45f, 11.5f, 188, 0, 2.6f, 30), K(718.76, 10.5f, 1.45f, 11.5f, 186, 0, 2.6f, 30)),
            new Take(K(718.801, 10.5f, 1.45f, 11.5f, 182, 0, 2.4f, 30), K(719.47, 10.5f, 1.45f, 11.5f, 178, 0, 2.4f, 30)),
            new Take(K(719.510, 10.5f, 1.45f, 11.5f, 174, -5, 2.4f, 30), K(719.76, 10.5f, 1.45f, 11.5f, 172, -5, 2.4f, 30)),
            new Take(K(719.802, 10.5f, 1.45f, 11.5f, 168, -6, 2.8f, 30), K(720.84, 10.5f, 1.45f, 11.5f, 160, -8, 2.8f, 30)),
            // Rurino pointing by the wing.
            new Take(K(720.929, 11.6f, 1.45f, 11.5f, 205, -5, 2, 30), K(722.2, 11.6f, 1.45f, 11.5f, 190, -3, 2.3f, 30), K(723.55, 11.6f, 1.45f, 11.5f, 172, -3, 2.5f, 30)),
            // Hime from above, her arm up.
            new Take(K(723.640, 11.6f, 1.2f, 11, 10, 25, 3, 34), K(725.10, 11.6f, 1.2f, 11, 8, 25, 3, 34)),
            // Hime's hands; from above; close.
            new Take(K(725.183, 11.6f, 1.4f, 11, 15, 20, 1.3f, 30), K(725.39, 11.6f, 1.4f, 11, 15, 20, 1.3f, 30)),
            new Take(K(725.475, 11.6f, 1.4f, 11, 30, 35, 1.5f, 30), K(725.72, 11.6f, 1.4f, 11, 30, 35, 1.5f, 30)),
            new Take(K(725.808, 11.6f, 1.45f, 11, 35, 15, 1.5f, 30), K(726.18, 11.6f, 1.45f, 11, 33, 15, 1.5f, 30)),
            new Take(K(726.225, 11.6f, 1.45f, 11, 250, 5, 1.6f, 30), K(726.77, 11.6f, 1.45f, 11, 245, 5, 1.6f, 30)),
            // Mira-Cra, rising overhead above the middle runway.
            new Take(K(726.851, 0, 1.2f, 12.5f, 180, 5, 6, 34), K(727.8, 0, 0.5f, 13.6f, 180, 45, 7, 34), K(729.39, 0, 0, 13.6f, 180, 60, 7, 34)),
            // Skirts, low and close.
            new Take(K(729.479, 0, 0.8f, 12.5f, 180, -10, 2, 34), K(730.98, 0, 1.3f, 12.5f, 200, -5, 1.8f, 34)),
            // Mira-Cra facing the field: the trees and crowd behind.
            new Take(K(731.064, 11.6f, 1.3f, 11.5f, 5, 0, 4, 32), K(732.81, 11.6f, 1.3f, 11.5f, 5, 0, 4, 32)),
            // Rurino close, the crown behind.
            new Take(K(732.899, 11.6f, 1.5f, 11.5f, 200, -6, 1.8f, 30), K(733.81, 11.6f, 1.5f, 11.5f, 220, -6, 1.8f, 30)),
            // Hime, then the trio.
            new Take(K(733.900, 11.6f, 1.4f, 10.5f, 172, 0, 2, 30), K(735.48, 11.6f, 1.4f, 10.5f, 168, 0, 4, 30)),
            // All nine: low from the left, swinging to the front over the crowd.
            new Take(K(735.568, 0, 1, 3, 225, 2, 14, 34), K(739.11, 0, 1.4f, 3, 185, 2, 20, 34)),
            // Kaho in front of the flowers.
            new Take(K(739.197, 0, 1.4f, 2.5f, 180, 0, 2, 30), K(740.15, 0, 1.4f, 2.5f, 180, 0, 2, 30)),
            // Kozue's hands.
            new Take(K(740.239, -1, 1.2f, 2.5f, 180, 0, 0.8f, 30), K(740.78, -1, 1.2f, 2.5f, 180, 0, 0.8f, 30)),
            // The nine in a line in front of the panel, pushing in.
            new Take(K(740.865, 0, 1.2f, 3, 180, -2, 12, 30), K(743.28, 0, 1.2f, 3, 180, -2, 9, 30)),
            // Dancing, the camera low on the left and moving.
            new Take(K(743.368, 0, 1.1f, 3.5f, 210, -10, 8, 34), K(746.33, 0, 1.1f, 3.5f, 190, -10, 8, 34)),
            // DOLLCHESTRA past Kosuzu's back.
            new Take(K(746.412, 2, 1.4f, 3, 200, 0, 2.5f, 30), K(747.29, 2, 1.4f, 3, 196, 0, 2.5f, 30)),
            // Mira-Cra close.
            new Take(K(747.372, -2, 1.4f, 3, 180, 0, 2.5f, 30), K(749.58, -2, 1.4f, 3, 180, 0, 2.5f, 30)),
            // The nine, wide, the logo above.
            new Take(K(749.666, 0, 2, 2, 180, 3, 14, 30), K(751.33, 0, 2, 2, 180, 3, 14, 30)),
            new Take(K(751.417, 0, 1.6f, 2.5f, 180, 0, 7, 30), K(752.17, 0, 1.6f, 2.5f, 180, 0, 7, 30)),
            new Take(K(752.251, 0, 1.3f, 3, 180, 0, 6, 30), K(755.21, 0, 1.3f, 3, 180, 0, 5, 30)),
            // Kozue close, then pulling back.
            new Take(K(755.296, -1, 1.5f, 3, 180, 0, 1.3f, 30), K(755.46, -1, 1.5f, 3, 180, 0, 1.3f, 30)),
            new Take(K(755.546, -1, 1.5f, 3, 180, 0, 2, 30), K(757.67, -1, 1.4f, 3, 180, 0, 6, 30)),
            // Mira-Cra.
            new Take(K(757.757, -3, 1.3f, 3, 180, 0, 4, 30), K(758.80, -3, 1.3f, 3, 180, 0, 4, 30)),
            // Legs, low behind the plants at the deck's edge.
            new Take(K(758.883, 0, 0.6f, 4, 180, -5, 2.5f, 38), K(760.42, 0, 0.6f, 4, 180, -5, 2.5f, 38)),
            // Behind the nine, out over the crowd to the grandstand.
            new Take(K(760.510, 0, 1, 10, 0, 5, 9, 40), K(761.22, 0, 1, 10, 0, 5, 9, 40)),
            // DOLLCHESTRA, the logo behind.
            new Take(K(761.302, 2, 1.4f, 3, 180, 0, 2.5f, 30), K(761.59, 2, 1.4f, 3, 180, 0, 2.5f, 30)),
            new Take(K(761.636, 2, 1.4f, 3, 176, 0, 2.3f, 30), K(762.05, 2, 1.4f, 3, 176, 0, 2.3f, 30)),
            // Kozue in front, then wide.
            new Take(K(762.136, 0, 1.2f, 3, 180, 0, 4, 30), K(763.89, 0, 1.4f, 3, 180, 10, 12, 30)),
            // Kaho close.
            new Take(K(763.972, 0, 1.5f, 3, 180, 0, 1.8f, 28), K(764.35, 0, 1.5f, 3, 180, 0, 1.8f, 28)),
            new Take(K(764.389, 0, 1.5f, 3, 186, 0, 1.7f, 28), K(764.85, 0, 1.5f, 3, 186, 0, 1.7f, 28)),
            // The panel, the curtain closing and parting, then in up the staircase to the windows.
            new Take(K(764.931, 0, 3, 0, 180, 5, 22, 32), K(767.9, 0, 3, -2, 180, 4, 12, 34),
                K(770.27, 0, 4.5f, -7, 180, -10, 3, 34)),
            // Izumi and Ceras at the windows on the landing.
            new Take(K(770.353, 0, 4.7f, -7.4f, 180, 0, 1.5f, 30), K(772.19, 0, 4.7f, -7.4f, 180, 0, 1.5f, 30)),
            new Take(K(772.271, 0, 4.6f, -7.4f, 180, 0, 3, 32), K(774.98, 0, 4.6f, -7.4f, 175, 0, 3, 32)),
            // From low on the stairs.
            new Take(K(775.066, 0, 3.5f, -6, 180, -15, 7, 36), K(777.15, 0, 3.5f, -6, 180, -15, 7, 36)),
            // Behind the pair, out over the field.
            new Take(K(777.235, 0, 2.5f, 0, 0, 12, 7.5f, 45), K(778.82, 0, 2.5f, 0, 0, 12, 7.5f, 45)),
            // Izumi waving on the stairs, from the side.
            new Take(K(778.903, -1, 4, -6, 210, 0, 3, 32), K(783.70, -1, 4, -6, 200, 0, 3, 32)),
            // Down the stairs together.
            new Take(K(783.783, 0, 3.5f, -6, 180, 0, 4, 32), K(789.79, 0, 2, -3, 180, 0, 6, 32)),
            // High over the stairs, the pair at the foot.
            new Take(K(789.872, 0, 1.5f, -3, 210, 35, 11, 34), K(793.04, 0, 1.5f, -3, 205, 35, 11, 34)),
            // Izumi pointing, the rose pillar behind.
            new Take(K(793.126, -3, 1.5f, -1, 160, 0, 2, 30), K(794.71, -3, 1.5f, -1, 160, 0, 2, 30)),
            new Take(K(794.794, -3, 1.5f, -1, 165, 0, 1.5f, 30), K(795.25, -3, 1.5f, -1, 165, 0, 1.5f, 30)),
            // The pair on the stairs, then down to their feet.
            new Take(K(795.336, 0, 2, -3, 180, 0, 8, 32), K(800.25, 0, 0.5f, -1, 180, 0, 2, 34)),
            // The pair at the front of the stage, between the pillars.
            new Take(K(800.341, 0, 1.4f, 0, 180, 0, 4, 30), K(801.97, 0, 1.4f, 0, 180, 0, 4, 30)),
            new Take(K(802.051, 0, 1.4f, 0.5f, 180, 0, 2, 30), K(803.80, 0, 1.4f, 0.5f, 180, 0, 3, 30)),
            // From the crowd: the whole set, the staircase open.
            new Take(K(803.886, 0, 3, -2, 180, 0, 35, 32), K(806.60, 0, 3, -2, 180, 0, 30, 32)),
            // DOLLCHESTRA, the staircase behind.
            new Take(K(806.681, 3, 1.4f, 1, 180, 0, 4, 30), K(809.64, 3, 1.4f, 1, 180, 0, 4, 30)),
            // Mira-Cra.
            new Take(K(809.726, -3, 1.4f, 1, 180, 0, 4, 30), K(812.52, -3, 1.4f, 1, 180, 0, 4, 30)),
            // Hime close.
            new Take(K(812.603, -3, 1.5f, 1, 180, 0, 1.2f, 28), K(812.94, -3, 1.5f, 1, 180, 0, 1.2f, 28)),
            // Kaho, the staircase opening out behind.
            new Take(K(813.021, 0, 1.5f, 1, 180, 0, 2, 30), K(815.23, 0, 1.5f, 1, 180, 0, 4, 30)),
            // Across the set from low on the right.
            new Take(K(815.314, 0, 2, 0, 120, 0, 12, 34), K(818.19, 0, 2, 0, 125, 0, 12, 34)),
            // Mira-Cra, the staircase behind.
            new Take(K(818.276, -3, 1.4f, 1, 180, 0, 3, 30), K(820.36, -3, 1.4f, 1, 180, 0, 3, 30)),
            // Ginko, Megumi and Kaho.
            new Take(K(820.445, 2, 1.4f, 1, 180, 0, 3, 30), K(822.40, 2, 1.4f, 1, 180, 0, 3, 30)),
            // Everyone, from the crowd.
            new Take(K(822.488, 0, 2.5f, -1, 180, 0, 30, 32), K(827.20, 0, 2.5f, -1, 180, 0, 24, 32)),
            // DOLLCHESTRA from below, the crown and sky.
            new Take(K(827.285, 3, 1.5f, 1, 165, -10, 6, 34), K(828.33, 3, 1.5f, 1, 165, -10, 6, 34)),
            // The stairs.
            new Take(K(828.411, 3, 2, -3, 180, 0, 3, 32), K(829.45, 3, 2, -3, 180, 0, 3, 32)),
            // Izumi, Kaho and Ceras at the front.
            new Take(K(829.537, 0, 1.3f, 2, 180, 0, 4, 30), K(832.87, 0, 1.3f, 2, 180, 0, 4, 30)),
            // The stairs and a window, members to the side.
            new Take(K(832.957, -3, 2, -2, 180, 0, 5, 32), K(834.87, -3, 2, -2, 180, 0, 5, 32)),
            // Kaho close; the group; from the left.
            new Take(K(834.959, 0, 1.5f, 2, 180, 0, 1.5f, 28), K(835.67, 0, 1.5f, 2, 180, 0, 1.5f, 28)),
            new Take(K(835.752, 0, 1.3f, 2, 180, 0, 4, 30), K(836.50, 0, 1.3f, 2, 180, 0, 4, 30)),
            new Take(K(836.586, 0, 1.3f, 2, 200, 0, 5, 30), K(837.46, 0, 1.3f, 2, 200, 0, 5, 30)),
            // The eleven out along the middle runway, from high in front.
            new Take(K(837.545, 0, 1, 8, 180, 25, 10, 34), K(838.92, 0, 1, 8, 180, 25, 10, 34)),
            // The set with its curtains drawn back, wide.
            new Take(K(839.005, 0, 3, -1, 180, 3, 20, 32), K(842.09, 0, 3, -1, 180, 3, 20, 32)),
            // Slowly further back.
            new Take(K(842.175, 0, 3, -1, 180, 3, 22, 32), K(851.52, 0, 3, -1, 180, 3, 32, 32)),
            // From high behind the stage, over the eleven to the crowd and the grandstand.
            new Take(K(851.601, 0, 1, 12, 0, 12, 14, 40), K(855.56, 0, 1, 12, 0, 12, 14, 40)),
        };

        // (after Shots: static fields start in order)
        static readonly System.Collections.Generic.HashSet<int> Cuts =
            new System.Collections.Generic.HashSet<int>(System.Linq.Enumerable.Select(Shots, s => Frame(s.start)));

        /// <summary>The camera at this song time.</summary>
        public static MovieTakes.Shot Sample(float songSeconds)
        {
            float t = (float)(songSeconds + SongStart);
            return Shots[MovieTakes.Find(Shots, t)].Sample(t);
        }
    }
}
