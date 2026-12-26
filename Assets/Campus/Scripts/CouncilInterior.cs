using System.Collections.Generic;
using UnityEngine;
using static UnityEngine.Mathf;
using static UnityEngine.Vector3;

namespace HasuCampus
{
    /// <summary>Composed from story pictures 043, 044 and 053. The camera in 043 looks northwest.
    /// The ceiling and skirting meet at about (4125,686) and (-2445,686) in the 1940 × 1100 picture.
    /// With 2.8 m from floor to ceiling at the corner (y 1006 to 321), a panel is about 1.16 m,
    /// the windowsill 0.87 m high and the two cases 1.2 m wide. The reverse walls are estimates.</summary>
    sealed class CouncilInterior
    {
        // Only managed data survives between visits. Meshes, textures, materials and bundles
        // belong to the scene and can all unload when she leaves.
        readonly StageMesh solid = new StageMesh(), windows = new StageMesh(), doors = new StageMesh(), floor = new StageMesh();
        StageMesh detail;
        readonly List<Bounds> boxes = new List<Bounds>();
        Bounds cabinets;
        const int Size = 768;
        readonly Color32[] carpet = new Color32[Size * Size];
        readonly List<Vector3> seats = new List<Vector3>();
        const int Walnut = 0x65321d, Trim = 0x411e12, Cream = 0xffebcb, Metal = 0x2e2221;
        const float X = 3.5f, Z = 3.75f, H = 2.8f;
        static readonly Vector3 Pot = new Vector3(-3.02f, 0, -1.07f);
        const float WallDepth = 0.56f, WallX = X - 0.2f, DoorZ = -2.32f, DoorWidth = 1.92f;
        const float DoorFace = WallX - WallDepth / 2;
        public static readonly Vector3 Entry = new Vector3(DoorFace - 0.87f, 0, DoorZ);
        public static bool ByDoor(Vector3 p) => p.x > DoorFace - 0.6f && Abs(p.z - DoorZ) < DoorWidth / 2 + 0.09f;
        void Solid(Vector3 centre, Vector3 size) => boxes.Add(new Bounds(centre, size));

        // Bounds in the original sprites, top left to bottom right. Each family of faces shares one draw call.
        static Rect Crop(float left, float top, float right, float bottom) =>
            Rect.MinMaxRect(left / 1940, 1 - bottom / 1100, right / 1940, 1 - top / 1100);

        void Face(Vector3 origin, Vector3 width, Vector3 height, Rect crop) =>
            detail.Patch(origin, origin + width, origin + width + height, origin + height, crop);

        void Block(float x, float y, float z, float w, float h, float d, int colour, int top = -1) =>
            solid.Box(new Vector3(x, y, z), new Vector3(w, h, d), colour, top);

        public void Install(CouncilRoom room, Texture2D view, Texture2D hallway)
        {
            // Scene-local fill and window light for the player and the game's lit materials.
            RenderSettings.ambientMode = UnityEngine.Rendering.AmbientMode.Flat;
            RenderSettings.ambientLight = new Color(0.85f, 0.71f, 0.62f);
            var sun = new GameObject("Evening through the lace").AddComponent<Light>();
            sun.transform.SetParent(room.transform, false);
            sun.type = LightType.Directional;
            sun.transform.rotation = Quaternion.Euler(24, 107, 0);
            sun.color = new Color(1, 0.84f, 0.68f);
            sun.intensity = 1.1f;

            foreach (var box in boxes) room.Solid(box.center, box.size);
            room.Surface(windows.ToMesh("Windows and display cases"), view);
            room.Surface(doors.ToMesh("Council doors"), hallway);
            room.Surface(solid.ToMesh("Panelling and fittings"), solid.Palette(), true);
            var tex = new Texture2D(Size, Size, TextureFormat.RGB24, true);
            tex.SetPixels32(carpet);
            tex.Apply(true, true);
            room.Surface(floor.ToMesh("Carpet"), tex, true);
        }

        public void Build(Bounds table)
        {
            detail = windows;
            Solid(down * 0.05f, new Vector3(2 * X, 0.1f, 2 * Z));
            Solid(up * H, new Vector3(2 * X, 0.16f, 2 * Z));
            foreach (int side in new[] { -1, 1 })
            {
                // Allow for the follow camera's last 0.4 m behind the player's 0.25 m radius,
                // including the near plane and the relief of the door and curtains.
                Solid(new Vector3(side * WallX, H / 2, 0), new Vector3(WallDepth, H, 2 * Z));
                Solid(new Vector3(0, H / 2, side * (Z - 0.09f)), new Vector3(2 * X, H, 0.34f));
                // Six tall panels, with recessed joints.
                for (int i = 0; i < 6; i++)
                    Face(new Vector3(-X + i * 2 * X / 6, 0, side * Z), right * (2 * X / 6), up * H,
                        Crop(1344, 326, 1556, 497));
                for (int i = 1; i < 6; i++)
                    Block(-X + i * 2 * X / 6, H / 2, side * (Z - 0.005f), 0.009f, H, 0.01f, Trim);
                Block(0, 0.052f, side * (Z - 0.02f), 2 * X, 0.104f, 0.045f, Walnut);
            }
            Windows();
            Cabinets();
            Ceiling();
            Plant();
            detail = doors;
            SlidingDoors();
            detail = floor;
            Face(new Vector3(-X, 0, -Z), right * (2 * X), forward * (2 * Z), new Rect(0, 0, 1, 1));
            Carpet(table);
        }

        void Windows()
        {
            // The window bays continue round behind the viewpoint. Pleat the lace in depth, then
            // gather each green curtain into a narrow tie above the sill.
            var start = new Vector3(-X, 0, -Z);
            var end = start + forward * (2 * Z);
            solid.Quad(start, end, end + up * 0.9f, start + up * 0.9f, 0xb89b80, 0xf3bd8b);
            solid.Quad(start + up * 0.9f, end + up * 0.9f, end + up * H, start + up * H, 0xf3bd8b, Cream);
            const float first = -3.53f, span = 1.6f;
            Block(-3.39f, 2.73f, -0.33f, 0.23f, 0.14f, 6.82f, 0xf3c481);
            Block(-3.43f, 0.86f, -0.33f, 0.14f, 0.05f, 6.82f, Cream);
            for (int bay = 0; bay < 4; bay++)
            {
                float z = first + bay * span;
                const int n = 40;
                var lace = Crop(297, 315, 580, 806);
                Vector3 Fold(int i) => new Vector3(-3.4f + 0.024f * Cos(i * PI / 2), 0, z + span * i / n);
                for (int i = 0; i < n; i++)
                {
                    var a = Fold(i);
                    var b = Fold(i + 1);
                    detail.Patch(a + up * 0.86f, b + up * 0.86f, b + up * 2.67f, a + up * 2.67f,
                        new Rect(lace.x + i * lace.width / n, lace.y, lace.width / n, lace.height));
                }
            }
            for (int i = 0; i <= 4; i++)
            foreach (int side in new[] { -1, 1 })
            {
                if ((i == 0 && side < 0) || (i == 4 && side > 0)) continue;
                float centre = first + span * i + side * 0.12f;
                Vector3 Hem(int j, float y, float w) => new Vector3(-3.26f + 0.028f * Cos(j * PI / 2),
                    y, centre + (j / 12f - 0.5f) * w);
                for (int j = 0; j < 12; j++)
                {
                    float u = 585 + j * 5;
                    detail.Patch(Hem(j, 0.85f, 0.21f), Hem(j + 1, 0.85f, 0.21f),
                        Hem(j + 1, 1.52f, 0.10f), Hem(j, 1.52f, 0.10f), Crop(u, 610, u + 5, 807));
                    detail.Patch(Hem(j, 1.52f, 0.10f), Hem(j + 1, 1.52f, 0.10f),
                        Hem(j + 1, 2.67f, 0.24f), Hem(j, 2.67f, 0.24f), Crop(u, 312, u + 5, 608));
                }
                Block(-3.26f, 1.52f, centre, 0.08f, 0.061f, 0.12f, 0xa4854d);
            }
        }

        void Cabinets()
        {
            var sideboard = new Vector3(-1.21f, 0.45f, 3.52f);
            cabinets = new Bounds(sideboard, new Vector3(1.88f, 0.9f, 0.46f));
            Solid(cabinets.center, cabinets.size);
            foreach (float x in new[] { -2.75f, 0.33f })
            {
                var centre = new Vector3(x, 1.205f, 3.525f);
                var size = new Vector3(1.2f, 2.29f, 0.45f);
                solid.Box(centre, size, Trim);
                Solid(centre, size);
                cabinets.Encapsulate(new Bounds(centre, size));
                Block(x, 2.36f, 3.51f, 1.27f, 0.054f, 0.48f, Walnut);
                Block(x, 2.31f, 3.51f, 1.235f, 0.046f, 0.46f, Trim);
                foreach (int s in new[] { -1, 1 }) Block(x + s * 0.55f, 0.04f, 3.36f, 0.075f, 0.08f, 0.08f, Trim);
                for (int j = 0; j < 3; j++)
                {
                    float a = x - 0.6f + 0.4f * j;
                    Face(new Vector3(a, 0.06f, 3.293f), right * 0.4f, up * 0.76f,
                        Crop(1034 + 78 * j, 814 + j * 3, 1112 + 78 * j, 998 + j * 7));
                    Face(new Vector3(a, 0.82f, 3.296f), right * 0.4f, up * 1.47f,
                        Crop(1035 + 77 * j, 438 - j * 6, 1112 + 77 * j, 811));
                    Block(a, 1.57f, 3.29f, 0.018f, 1.49f, 0.026f, Walnut);
                }
            }

            // Books behind glazing, certificates, and the five awards across the low sideboard.
            Block(-1.21f, 0.47f, 3.525f, 1.88f, 0.81f, 0.45f, Walnut);
            Block(-1.21f, 0.87f, 3.51f, 1.9f, 0.055f, 0.49f, Trim, Walnut);
            for (int i = 0; i < 3; i++)
                Face(new Vector3(-2.15f + i * 0.627f, 0.06f, 3.294f), right * 0.622f, up * 0.784f,
                    Crop(1275, 828, 1414, 1014));
            for (int i = 0; i < 2; i++)
            {
                float x = -1.8f + 0.69f * i;
                Block(x + 0.234f, 1.8f, 3.721f, 0.47f, 0.34f, 0.054f, Trim);
                Face(new Vector3(x, 1.63f, 3.692f), right * 0.47f, up * 0.34f,
                    i == 0 ? Crop(1421, 512, 1530, 592) : Crop(1582, 504, 1689, 591));
            }
            // Profile the vase and cup around their axes. The plaques lean against their stands.
            Award(-1.95f, 0.34f, 0.118f, Crop(1317, 716, 1370, 802), 0.54f, 0.93f, 1, 0.84f, 0.4f, 0.7f);
            Face(new Vector3(-1.81f, 0.9f, 3.368f), right * 0.32f, up * 0.36f + forward * 0.12f, Crop(1375, 711, 1451, 800));
            Award(-0.54f, 0.415f, 0.08f, Crop(1629, 694, 1666, 807), 1, 1, 0.26f, 0.16f, 0.5f, 0.84f, 0.94f, 0.95f);
            Block(-1.21f, 0.94f, 3.49f, 0.32f, 0.08f, 0.16f, Metal);
            Block(-0.83f, 0.934f, 3.46f, 0.2f, 0.073f, 0.14f, Trim);
            Plate(-1.21f, 1.104f, 0.183f, Crop(1463, 706, 1549, 792));
            Plate(-0.83f, 0.994f, 0.083f, Crop(1557, 764, 1596, 803));
        }

        void Plate(float x, float y, float radius, Rect crop)
        {
            // Chord strips keep the printed face circular up close.
            for (int i = 0; i < 24; i++)
            {
                float a = i / 12f - 1;
                float b = (i + 1) / 12f - 1;
                float half = Sqrt(1 - Pow((a + b) / 2, 2));
                Face(new Vector3(x - half * radius, y + a * radius, 3.413f), right * (2 * half * radius),
                    up * ((b - a) * radius), new Rect(crop.center.x - half * crop.width / 2,
                        crop.y + i * crop.height / 24, half * crop.width, crop.height / 24));
            }
        }

        void Award(float x, float height, float radius, Rect crop, params float[] profile)
        {
            int n = profile.Length - 1;
            Vector3 Point(int i, int j)
            {
                float angle = i * PI / 10;
                return new Vector3(x, 0.9f + height * j / n, 3.46f) +
                    radius * profile[j] * (right * Sin(angle) - forward * Cos(angle));
            }
            for (int j = 0; j < n; j++)
            for (int i = -5; i < 15; i++)
            {
                int k = (i + 5) % 10;
                detail.Patch(Point(i, j), Point(i + 1, j), Point(i + 1, j + 1), Point(i, j + 1),
                    new Rect(crop.center.x + (k - 5) * crop.width * 0.072f * profile[j],
                        crop.y + j * crop.height / n, crop.width * 0.072f * profile[j], crop.height / n));
            }
        }

        void Ceiling()
        {
            var corner = new Vector3(-X, H, -Z);
            solid.Quad(corner, corner + right * 7, corner + right * 7 + forward * 7.5f,
                corner + forward * 7.5f, 0xae9d93, 0x756560);
            for (int j = -4; j <= 4; j++)
            {
                Block(0, H - 0.003f, j * 0.75f, 7, 0.004f, 0.005f, 0x716461);
                Block(j * 0.75f, H - 0.003f, 0, 0.005f, 0.004f, 7.5f, 0x716461);
            }
            // Cassette air conditioner, louvres, fluorescent strips, roll-up screen and projector.
            Block(-0.68f, 2.768f, -0.12f, 1.43f, 0.065f, 1.43f, 0xc8af9b);
            Block(-0.68f, 2.731f, -0.12f, 1.37f, 0.018f, 1.37f, 0xe3cdb5);
            for (int i = -9; i <= 9; i++)
                Block(-0.68f, 2.718f, -0.12f + i * 0.042f, 0.76f, 0.01f, 0.023f, 0x594841);
            foreach (int side in new[] { -1, 1 })
            {
                Block(-0.68f, 2.718f, -0.12f + side * 0.549f, 0.78f, 0.01f, 0.04f, 0x594841);
                Block(-0.68f + side * 0.549f, 2.718f, -0.12f, 0.04f, 0.01f, 0.78f, 0x594841);
            }
            foreach (float x in new[] { -1.08f, 1.93f })
            foreach (float z in new[] { -1.27f, 1.31f })
            {
                Block(x, 2.763f, z, 2.16f, 0.06f, 0.16f, 0xe4d6cb);
                Block(x, 2.726f, z, 2.13f, 0.016f, 0.138f, 0xfff9df);
            }
            Block(-0.74f, 2.72f, 2.22f, 2.87f, 0.14f, 0.18f, 0xc5b8ab);
            Block(-0.74f, 2.67f, 2.12f, 2.75f, 0.033f, 0.04f, 0xfff9df);
            Block(-0.74f, 2.785f, -1.95f, 0.49f, 0.02f, 0.34f, Cream);
            Block(-0.74f, 2.7f, -1.95f, 0.18f, 0.14f, 0.19f, Metal);
            Block(-0.74f, 2.6f, -1.95f, 0.44f, 0.133f, 0.33f, 0x1e1919);
            solid.Rod(new Vector3(-0.61f, 2.55f, -1.98f), new Vector3(-0.61f, 2.55f, -1.71f), 0.078f, Metal, 16);
        }

        void Plant()
        {
            var p = Pot;
            Solid(p + up * 0.86f, new Vector3(0.54f, 1.72f, 0.54f));
            solid.Rod(p, p + up * 0.413f, 0.216f, 0x253054, 24);
            solid.Rod(p + up * 0.39f, p + up * 0.42f, 0.234f, 0x334674, 24);
            // Braided stems. The leaf whorls are lit from the window side.
            for (int i = 0; i < 24; i++)
            {
                Vector3 Rim(int k) => p + up * 0.412f + 0.22f * (right * Cos(k * PI / 12) + forward * Sin(k * PI / 12));
                solid.Quad(p + up * 0.412f, Rim(i), Rim(i + 1), p + up * 0.412f, Metal);
            }
            for (int i = 0; i < 2; i++)
            {
                Vector3 Stem(int k) => p + up * (0.405f + k * 0.043f) +
                    0.024f * (right * Cos(k * 0.64f + PI * i) + forward * Sin(k * 0.64f + PI * i));
                for (int k = 0; k < 28; k++) solid.Rod(Stem(k), Stem(k + 1), 0.03f, 0xb88246);
            }
            var random = new System.Random(43);
            float Noise() => (float)random.NextDouble() - 0.5f;
            for (int k = 0; k < 940; k++)
            {
                float v = k / 940f;
                float angle = k * 2.4f + Noise() * 0.15f;
                var radial = new Vector3(Sin(angle), 0, Cos(angle));
                var axis = Cross(up, radial);
                var crown = p + up * (1.4f + v * 0.63f) + radial * (0.26f * Sqrt(4 * v * (1 - v)));
                var tip = crown + radial * (0.14f + 0.12f * Noise()) + axis * Noise() * 0.14f
                    - up * (0.18f - v * 0.21f + Noise() * 0.16f);
                var ridge = (crown + tip) / 2 + up * 0.043f;
                float light = v - 0.12f * radial.x + Noise() * 0.32f;
                int leaf = light > 0.72f ? 0xd9eb51 : light > 0.4f ? 0xa8bd29 : 0x726214;
                solid.Quad(crown, ridge + axis * 0.04f, tip, ridge - axis * 0.04f, leaf, 0x484410);
            }
        }

        void SlidingDoors()
        {
            const float z = DoorZ, leaf = DoorWidth / 2;
            var basePoint = new Vector3(X, 0, Z);
            solid.Quad(basePoint, basePoint + back * (2 * Z), basePoint + back * (2 * Z) + up * H,
                basePoint + up * H, 0xb28e70, Cream);
            Block(3.47f, 0.403f, 0, 0.058f, 0.806f, 7.5f, 0xb88765);
            Block(3.46f, 0.82f, 0, 0.08f, 0.044f, 7.5f, Cream);
            Block(3.429f, 1.103f, z, 0.06f, 2.206f, 2.04f, Trim);
            for (int i = 0; i < 2; i++)
            {
                float edge = z + leaf * (1 - i);
                float x = 3.39f - i * 0.022f;
                // 053 cuts off below the handles. Extend the recessed wood panels down to the track.
                var a = new Vector3(x, 0, edge);
                int l = i == 0 ? 374 : 936;
                int r = i == 0 ? 932 : 1552;
                Face(a, back * (leaf - 0.003f), up * 0.54f, Crop(l, 839, r, 1082));
                Face(a + up * 0.54f, back * (leaf - 0.003f), up * 1.61f, Crop(l, 95, r, 1087));
                Block(3.405f, 1.096f, z + (i == 0 ? 1 : -1), 0.088f, 2.192f, 0.08f, Cream);
            }
            Block(3.398f, 2.18f, z, 0.104f, 0.08f, 2.09f, Cream);
            Block(3.39f, 0.025f, z, 0.085f, 0.05f, 1.96f, Walnut);
            Block(3.465f, 1.89f, z - 1.177f, 0.055f, 0.413f, 0.16f, Walnut);
            Face(new Vector3(3.433f, 1.687f, z - 1.1f), back * 0.152f, up * 0.408f, Crop(1602, 122, 1688, 356));
        }

        public static Vector3 SeatCentre(Vector3 backrest, Quaternion yaw)
        {
            var centre = backrest + yaw * right * 0.256f;
            centre.y = 0;
            return centre;
        }

        /// <summary>
        /// The cushion's top: where Sachi's seated loop (103-ep12-part7) rests, its skin 0.381 m up, pressed in 9 mm
        /// and level with the bottom of 079's back (0.387 m).
        /// </summary>
        public const float SeatTop = 0.39f;
        /// <summary>The cushion across (room x) and deep (room z); it stands square in the room whatever the back's angle.</summary>
        public const float SeatWidth = 0.508f, SeatDepth = 0.506f;
        public const float Cushion = 0.091f;

        public void Seat(Vector3 backrest, Quaternion yaw)
        {
            var centre = SeatCentre(backrest, yaw);
            seats.Add(centre);
            Solid(centre + up * 0.47f, new Vector3(0.57f, 0.94f, 0.57f));
            solid.Box(centre + up * (SeatTop - Cushion / 2), new Vector3(SeatWidth, Cushion, SeatDepth), 0x72351d, 0xc67d46);
            solid.Rod(centre + up * 0.085f, centre + up * (SeatTop - Cushion), 0.042f, Metal, 12);
            for (int j = 0; j < 5; j++)
            {
                var wheel = centre + Quaternion.Euler(0, 72 * j, 0) * right * 0.217f;
                solid.Rod(centre + up * 0.114f, wheel + up * 0.064f, 0.017f, Metal);
                solid.Rod(wheel + up * 0.034f, wheel + up * 0.034f + forward * 0.031f, 0.034f, Metal, 12);
            }
        }

        void Carpet(Bounds table)
        {
            // Fine herringbone and soft contact shadows, in room coordinates. No baked lightmap in the dump.
            var centre = table.center;
            var half = table.extents;
            var shelf = cabinets.min;
            float rightEdge = cabinets.max.x;
            for (int j = 0; j < Size; j++)
            for (int i = 0; i < Size; i++)
            {
                float x = X * (2f * i / Size - 1);
                float z = Z * (2f * j / Size - 1);
                float edge = Max(Abs(x - centre.x) - half.x, Abs(z - centre.z) - half.z);
                float light = 1 - 0.13f * x / X - 0.15f * Pow(Abs(z) / Z, 4);
                light -= 0.33f * Clamp01(1 - Abs(edge + 0.34f) / 1.05f);
                foreach (var p in seats)
                    light -= 0.26f * Clamp01(1 - ((x - p.x) * (x - p.x) + (z - p.z) * (z - p.z)) * 2);
                float cabinetDistance = Max(shelf.z - z, Max(shelf.x - x, x - rightEdge));
                light -= 0.17f * Clamp01(1 - cabinetDistance * 3);
                light -= 0.45f * Clamp01(1 - (new Vector3(x, 0, z) - Pot).sqrMagnitude * 3);
                int thread = ((i + (((i / 16) & 1) == 0 ? j : -j)) & 3);
                light += 0.024f * (thread - 1.5f);
                carpet[j * Size + i] = new Color(0.83f * light, 0.735f * light, 0.595f * light);
            }
        }
    }
}
