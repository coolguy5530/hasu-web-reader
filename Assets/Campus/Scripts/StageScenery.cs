using System.Collections.Generic;
using UnityEngine;
using static UnityEngine.Mathf;
using static UnityEngine.Vector3;

namespace HasuCampus
{
    /// <summary>M14. The platform, proscenium and garden sets are estimates from the film.
    /// See docs/campus-roadmap.md for the views, dimensions and borrowed parts.</summary>
    sealed class StageScenery
    {
        const int Gold = 0xffc358, LightGold = 0xffeb99, Red = 0xc20b36, Wine = 0x780627;
        const int Rose = 0xff4267, Leaf = 0x4f984b, Mint = 0x9cdb93, Ice = 0xb9edff;
        const int Steps = 18;
        const float Rise = 0.18f, Tread = 0.35f, Height = FieldStage.DeckHeight;
        const float PadRadius = 2.4f;
        // The crest's centre sits on top of the arch, not across it: fitted to the movie's wide shots, 1.45 m above
        // M14's first estimate from the clip (M18).
        const float CrestHeight = 10.15f;
        readonly Transform root;
        readonly GameObject flowers;
        readonly StageMesh m = new StageMesh();
        public readonly List<Collider> Platforms = new List<Collider>();
        /// <summary>The staircase's treads and landing (a show's camera keeps above them: FieldStage.FloorUnder).</summary>
        public readonly List<Collider> Treads = new List<Collider>();
        public readonly Mesh Pad;
        public Texture2D Palette() => m.Palette();

        public StageScenery(Transform root, GameObject flowers)
        {
            this.root = root;
            this.flowers = flowers;
            Pad = m.RoundDeck(PadRadius, Height, Gold, Red);
        }

        // The hall's bare FBX has the seam at u = 0.5. The shading travels with its UVs.
        public static Texture2D Folds()
        {
            const int width = 512, height = 128;
            var texture = new Texture2D(width, height, TextureFormat.RGBA32, true) { wrapMode = TextureWrapMode.Clamp };
            var pixels = new Color32[width * height];
            for (int y = 0; y < height; y++)
            for (int x = 0; x < width; x++)
            {
                float v = y / (float)height;
                float seam = Abs((x + 0.5f) / width - 0.5f);
                float wave = seam * 109 + 0.5f * Sin(seam * 56 + v * 3);
                float light = 0.5f + 0.36f * Cos(wave) + 0.14f * Cos(2 * wave + 1.1f);
                var cloth = Color.Lerp(new Color(0.34f, 0.01f, 0.11f), new Color(0.87f, 0.07f, 0.27f), light);
                cloth += new Color(0.25f, 0.1f, 0.05f) * Pow(1 - v, 4);
                pixels[y * width + x] = seam < 0.004f || y < 3 ? new Color(1, 0.76f, 0.3f) : cloth;
            }
            texture.SetPixels32(pixels);
            texture.Apply(true, true);
            return texture;
        }

        public Mesh Build(Material material)
        {
            // The reverse view shows three separate tongues, with the middle one longest.
            Floor(new Vector3(0, -Height / 2, 3), new Vector3(34, Height, 7.2f), Gold, Red);
            Runway(0, 13.6f, material);
            for (int side = -1; side <= 1; side += 2)
            {
                Runway(side * 11.6f, 11.5f, material);
                Garland(new Vector3(side * 1.55f, 0, 6.6f), new Vector3(side * 10.05f, 0, 6.6f));
                Garland(new Vector3(side * 13.15f, 0, 6.6f), new Vector3(side * 17, 0, 6.6f));
                Wing(side);
                Frame(side);
                // Continue the brass runway outlines around the apron.
                m.Rod(new Vector3(side * 1.52f, 0.02f, 4.6f), new Vector3(side * 10.08f, 0.02f, 4.6f), 0.027f, Gold);
                m.Rod(new Vector3(side * 13.12f, 0.02f, 4.6f), new Vector3(side * 17, 0.02f, 2.6f), 0.027f, Gold);
            }
            Staircase();
            Windows();
            Crown();
            return m.Finish("Field stage");
        }

        BoxCollider Solid(Vector3 centre, Vector3 size)
        {
            var box = root.gameObject.AddComponent<BoxCollider>();
            box.center = centre;
            box.size = size;
            return box;
        }

        void Floor(Vector3 centre, Vector3 size, int side, int top)
        {
            m.Box(centre, size, side, top);
            Platforms.Add(Solid(centre, size));
        }

        void Runway(float x, float end, Material material)
        {
            const float start = 6.6f;
            float length = end - start;
            Floor(new Vector3(x, -Height / 2 - 0.006f, start + length / 2),
                new Vector3(3.1f, Height, length), Gold, Red);
            var pad = new GameObject("Round runway end");
            pad.transform.SetParent(root, false);
            pad.transform.localPosition = new Vector3(x, 0, end);
            pad.AddComponent<MeshFilter>().sharedMesh = Pad;
            pad.AddComponent<MeshRenderer>().sharedMaterial = material;
            var floor = pad.AddComponent<MeshCollider>();
            floor.sharedMesh = Pad;
            floor.convex = true;
            Platforms.Add(floor);

            for (int s = -1; s <= 1; s += 2)
            {
                // Seven access steps meet the circle just inside its edge.
                for (int i = 0; i < 7; i++)
                {
                    float h = (7 - i) * Rise;
                    Floor(new Vector3(x + s * (2.38f + i * 0.32f), h / 2 - Height, end),
                        new Vector3(0.32f, h, 1.7f), Wine, Red);
                }
                var a = new Vector3(x + s * 1.52f, 0.02f, start);
                Garland(a, new Vector3(a.x, a.y, end - 1.85f));
                m.Rod(a - forward * 2, a, 0.027f, Gold);
            }
            for (int k = 0; k < 64; k++)
            {
                float t = 2 * PI * k / 64;
                var d = new Vector3(Cos(t), 0, Sin(t));
                var p = pad.transform.localPosition + d * PadRadius;
                if (Abs(d.z) < 0.41f || (d.z < 0 && Abs(d.x) < 0.67f)) continue;
                Bloom(m, p + up * 0.08f, k, 0.16f);
            }
        }

        void Staircase()
        {
            // Start behind the curtain, widening down towards the apron.
            const float start = -0.6f;
            for (int i = 0; i < Steps; i++)
            {
                float z = start - i * Tread;
                float h = (i + 1) * Rise;
                float width = 14 - 4f * i / Steps;
                var centre = new Vector3(0, (h - Height) / 2, z - Tread / 2);
                m.Box(centre, new Vector3(width, Height + h, Tread), 0xca772d, Gold);
                m.Panel(0, h - 0.03f, z + 0.004f, width, 0.03f, LightGold);
                Treads.Add(Solid(centre, new Vector3(width, Height + h, Tread)));
            }
            float top = Steps * Rise;
            float back = start - Tread * Steps;
            var landing = new Vector3(0, (top - Height) / 2, back - 0.6f);
            var size = new Vector3(10, top + Height, 1.2f);
            m.Box(landing, size, Wine, Gold);
            Treads.Add(Solid(landing, size));
            for (int s = -1; s <= 1; s += 2)
            {
                var a = new Vector3(6.89f * s, 0, start);
                var b = new Vector3(4.89f * s, top, back);
                for (int i = 0; i <= Steps; i++)
                {
                    var p = Lerp(a, b, i / (float)Steps);
                    m.Rod(p, p + up, 0.032f, Gold);
                }
                m.Rod(a + up, b + up, 0.06f, LightGold);
                Garland(a + up, b + up);
                var edge = new Vector3(s * 7.22f, 0, back);
                m.Quad(a, edge, edge + up * top, b, Wine, Red);
                // The slant in plan needs its own local axes.
                var rail = new GameObject("Stair rail");
                rail.transform.SetParent(root, false);
                rail.transform.localPosition = (a + b) / 2 + up * 0.55f;
                rail.transform.localRotation = Quaternion.LookRotation(new Vector3(b.x - a.x, 0, b.z - a.z));
                rail.AddComponent<BoxCollider>().size = new Vector3(0.12f, top + 1, 6.65f);
                // Continue both rails across the landing, up to the windows. Without this
                // return it's possible to walk round the rail and fall between it and the wall.
                var end = b - forward * 1.1f;
                Solid((b + end + up) / 2, new Vector3(0.12f, 1, 1.1f));
                m.Rod(end, end + up, 0.032f, Gold);
                m.Rod(b + up, end + up, 0.06f, LightGold);
                Garland(b + up, end + up);
            }
        }

        // A separate mesh sits behind the travelling curtain and hides the staircase.
        public Mesh Opening()
        {
            var panel = m;
            panel.Panel(0, 0, -0.41f, 14.5f, 8.5f, 0xe66c94, 0xfff3d0);
            var centre = new Vector3(0, 4.05f, -0.32f);
            Emblem(panel, centre, 1.68f);
            for (int s = -1; s <= 1; s += 2)
            {
                for (int j = 0; j < 7; j++)
                for (int i = 0; i < 32; i++)
                {
                    float x = (i + 0.35f * Sin(7 * j + i)) * 0.22f;
                    float y = (j + 0.4f * Cos(i * 4 + j)) * (0.16f + Pow(x / 7, 5));
                    Bloom(panel, new Vector3(s * x, y, -0.35f + 0.022f * j), i + j, 0.23f + 0.08f * Sin(i + j));
                }
            }
            return panel.Finish("Floral opening");
        }

        // Eight luminous bays, with a climbing rose in each and a fanlight over the landing.
        void Windows()
        {
            const float z = -8;
            float bottom = Steps * Rise;
            var wall = Solid(new Vector3(0, 3.55f, z - 0.12f), new Vector3(14.4f, 9.8f, 0.24f));
            m.Box(wall.center, wall.size, Wine);
            for (int i = 0; i < 8; i++)
            {
                float x = (i - 3.5f) * 1.76f;
                var p = new Vector3(x, bottom + 2.7f, z + 0.05f);
                m.Rosette(p, 0.85f, Gold);
                m.Rosette(p + forward * 0.01f, 0.76f, 0xffffe7);
                m.Panel(x, bottom, z + 0.07f, 1.68f, 2.7f, Gold);
                m.Panel(x, bottom, z + 0.08f, 1.51f, 2.7f, 0x8ce6c6, 0xffffe7);
                for (int j = -1; j <= 1; j++)
                    m.Panel(x + j * 0.38f, bottom, z + 0.09f, 0.018f, 3.32f, 0x658481);
                for (int j = 1; j <= 6; j++)
                    m.Panel(x, bottom + j * 0.45f, z + 0.10f, 1.52f, 0.018f, 0x658481);
                var stem = new Vector3(x, bottom, z + 0.13f);
                for (int k = 1; k <= 5; k++)
                {
                    var next = new Vector3(x + Sin(3 * k + i) * 0.38f, bottom + k * 0.57f, z + 0.13f);
                    m.Rod(stem, next, 0.022f, 0x386547);
                    m.Rosette(next, 0.19f, 0xbc244c, 6);
                    m.Rosette(next + forward * 0.05f, 0.09f, Rose, 5);
                    stem = next;
                }
            }
            Emblem(m, new Vector3(0, 7.51f, z + 0.2f), 0.92f);
        }

        static void Emblem(StageMesh mesh, Vector3 p, float r)
        {
            mesh.Rosette(p, r, Gold);
            mesh.Rosette(p + forward * 0.02f, 0.93f * r, 0xfff5ce);
            mesh.Rosette(p + forward * 0.04f, 0.88f * r, 0xe89444, 12);
            mesh.Rosette(p + forward * (0.05f + r * 0.23f), 0.47f * r, Red, 8);
            mesh.Rosette(p + forward * (0.06f + r * 0.37f), 0.17f * r, Gold);
        }

        static void Bloom(StageMesh mesh, Vector3 p, int i, float r)
        {
            mesh.Rosette(p, 1.4f * r, i % 2 == 0 ? Leaf : Mint, 8);
            mesh.Rosette(p + forward * (0.3f * r), r, i % 3 == 0 ? Ice : i % 3 == 1 ? Rose : Red, 7);
            mesh.Rosette(p + forward * (0.57f * r), r * 0.35f, LightGold, 5);
        }

        void Garland(Vector3 a, Vector3 b)
        {
            int count = CeilToInt(Distance(a, b) / 0.22f);
            m.Rod(a, b, 0.11f, Leaf);
            for (int i = 0; i <= count; i++)
                Bloom(m, Lerp(a, b, i / (float)count) + new Vector3(0, 0.05f * Cos(i), 0.08f), i, 0.15f);
            var bouquet = Object.Instantiate(flowers, root, false);
            bouquet.transform.localPosition = (a + b) / 2 - up * 0.09f;
            bouquet.transform.localScale *= 1.9f;
        }

        void Wing(int sign)
        {
            // Red wing walls, fluted gold trim and flower-filled niches.
            float x = 12 * sign;
            var centre = new Vector3(x, 2.9f, 0.52f);
            var size = new Vector3(10, 5.8f, 0.52f);
            m.Box(centre, size, Wine);
            Solid(centre, size);
            m.Panel(x, 0, 0.79f, 10, 5.8f, 0x9a0524, Red);
            m.Panel(x, 0, 0.82f, 10, 0.14f, Gold);
            for (int i = 0; i < 2; i++)
            {
                float u = sign * (9.72f + 4.75f * i);
                var at = new Vector3(u, 4.1f, 0.84f);
                m.Rosette(at, 1.15f, Gold);
                m.Panel(u, 0.1f, 0.85f, 2.3f, 4, Gold);
                m.Panel(u, 0.16f, 0.87f, 2.09f, 3.98f, Leaf);
                for (int j = 0; j < 13; j++)
                for (int k = -2; k <= 2; k++)
                {
                    if (j == 12 && Abs(k) == 2) continue;
                    var p = new Vector3(u + 0.4f * k, 0.36f + j * 0.365f, 0.93f);
                    Bloom(m, p, j * 5 + k + 3, 0.245f);
                }
            }
            for (int i = 0; i < 3; i++)
            {
                float u = sign * (7.5f + i * 4.6f);
                float h = i == 0 ? 7.05f : 5.9f;
                m.Box(new Vector3(u, h / 2, 0.96f), new Vector3(0.78f, h, 0.48f), Red);
                for (int s = -1; s <= 1; s += 2)
                    m.Rod(new Vector3(u + s * 0.38f, 0, 1.2f), new Vector3(u + s * 0.38f, h, 1.2f), 0.055f, Gold);
                m.Box(new Vector3(u, 1.75f, 0.96f), new Vector3(0.88f, 0.21f, 0.58f), Gold);
                Garland(new Vector3(u, h - 0.95f, 1.24f), new Vector3(u, h, 1.24f));
                Emblem(m, new Vector3(u, h, 1.26f), 0.54f);
            }
            for (int i = 0; i < 24; i++)
            {
                Vector3 Rim(float t) => new Vector3(sign * (7 + t * 10),
                    5.8f + 1.2f * (1 - t) + 0.24f * Sin(t * 4 * PI), 0.85f);
                var a = Rim(i / 24f);
                var b = Rim((i + 1) / 24f);
                m.Quad(a, b, new Vector3(b.x, 5.64f, b.z), new Vector3(a.x, 5.64f, a.z), Red);
                m.Rod(a, b, 0.09f, Gold);
            }
        }

        void Frame(int s)
        {
            // Mask the space between the front pillars and the garden windows, even when
            // viewed from the landing. The gold-edged legs taper towards the foot of the stairs.
            var wall = Solid(new Vector3(s * 7.1f, 3.4f, -4), new Vector3(0.2f, 9.4f, 8.1f));
            m.Box(wall.center, wall.size, Wine);
            var foot = new Vector3(s * 6.9f, 0, 0.76f);
            var head = new Vector3(s * 4.85f, 6.68f, 0.76f);
            m.Quad(foot, foot + right * (s * 0.44f), new Vector3(s * 7.34f, head.y, head.z), head, Wine, Red);
            m.Rod(foot, head, 0.046f, Gold);
            for (int i = 1; i < 5; i++)
                m.Rod(foot + right * (s * i * 0.08f), head + right * (s * i * 0.45f), 0.075f, Wine);

            // Housing for the rail, with the banks of lights visible above the wings.
            const int Steel = 0x343344;
            m.Box(new Vector3(s * 8, 8.08f, 0.35f), new Vector3(10, 1.04f, 0.76f), 0x241e30);
            m.Panel(s * 9.2f, 5.6f, 0.71f, 7.6f, 2.05f, Wine, 0x301731);
            for (int i = 0; i < 16; i++)
            {
                float x = s * (3.05f + i * 0.62f);
                var a = new Vector3(x, 7.69f, 0.76f);
                var b = new Vector3(x + s * 0.62f, 8.52f, 0.76f);
                m.Rod(a, b, 0.032f, Steel);
                m.Rod(a + up * 0.83f, b - up * 0.83f, 0.032f, Steel);
                if (i % 3 == 0)
                    for (int j = 0; j < 4; j++)
                        m.Rosette((a + b) / 2 + new Vector3(j % 2 * 0.22f - 0.11f, j / 2 * 0.22f - 0.11f, 0.05f),
                            0.092f, 0xfff7cf);
            }
        }

        void Crown()
        {
            // A fixed scalloped valance masks the top of the travelling panels.
            for (int s = -1; s <= 1; s += 2)
            {
                Vector3 Arch(float t) => new Vector3(s * 7.55f * t, 8.95f - 2 * t * t, 0.79f);
                Vector3 Hem(float t) => new Vector3(s * 7.55f * t,
                    8.02f - 1.92f * t - 0.78f * Abs(Sin(2 * PI * t)), 0.95f);
                for (int k = 0; k < 48; k++)
                {
                    float a = k / 48f, b = (k + 1) / 48f;
                    m.Quad(Arch(a), Arch(b), Hem(b), Hem(a), 0xc80d39, 0x6e0428);
                    m.Rod(Arch(a), Arch(b), 0.072f, Gold);
                    m.Rod(Hem(a), Hem(b), 0.096f, Gold);
                    m.Rod(Hem(a) + up * 0.34f, Hem(b) + up * 0.34f, 0.033f, LightGold);
                }
                var tie = Hem(0.5f);
                m.Rod(tie, tie - up * 0.84f, 0.033f, Gold);
                m.Rosette(tie - up * 0.84f, 0.14f, Gold, 6, 1.5f);

                // The pair of folded gold fans above the crest (M18: raised with it, as the film's wide shots have them).
                var basePoint = new Vector3(s * 1.3f, CrestHeight - 0.2f, 0.4f);
                for (int i = 0; i < 9; i++)
                {
                    Vector3 Fold(int j)
                    {
                        float t = j * 0.16f;
                        return basePoint + new Vector3(s * 2.7f * Sin(t), 2.56f * Cos(t), 0.2f * (j % 2));
                    }
                    m.Quad(Lerp(basePoint, Fold(i), 0.05f), Fold(i), Fold(i + 1),
                        Lerp(basePoint, Fold(i + 1), 0.05f), i % 2 == 0 ? Gold : 0xc78028);
                }
            }
            Emblem(m, new Vector3(0, CrestHeight, 1.04f), 1.47f);
        }
    }
}
