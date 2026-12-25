using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;
using static UnityEngine.Mathf;
using static HasuCampus.HikariLights.Tile;
using Object = UnityEngine.Object;

namespace HasuCampus
{
    /// <summary>Original lighting arrangement around a second 9 m deck, registered to
    /// 02_yagaistage. Only the camera sees it. The walk stays on its own collision mesh.</summary>
    sealed class HikariField : IDisposable
    {
        // Stage 38 uses layers 0, 21, 22 and 25.
        public const int Layer = 31;
        readonly List<Object> owned = new List<Object>();
        readonly Material[] buds = new Material[18], flowers = new Material[18];
        readonly Transform root;
        readonly HikariView view;
        readonly Shader shader;
        Texture2D atlas;
        HikariScreens screens;
        public bool HasCredits => view.HasCredits;
        Material tracery, dust, sky, horizon, glints, counter, heart, goldDust;
        Transform floor, fireflies, overlook, motes, stars;
        Transform clockwise, anticlockwise, nightDome;
        readonly Camera viewer;

        public HikariField(Camera camera, Transform stage)
        {
            viewer = camera;
            shader = Shader.Find("Universal Render Pipeline/Unlit");
            root = new GameObject("Hikari lights").transform;
            root.SetParent(stage, false);
            view = new HikariView(camera, shader);
        }

        Material Add(Mesh mesh, Texture texture, bool additive, out Transform node, int layer = Layer)
        {
            owned.Add(mesh);
            var material = new Material(shader) { mainTexture = texture };
            owned.Add(material);
            material.SetFloat("_Cull", 0);
            if (additive)
            {
                material.renderQueue = (int)RenderQueue.Transparent;
                material.SetFloat("_ZWrite", 0);
                material.SetFloat("_DstBlend", (float)BlendMode.One);
            }
            var go = new GameObject(mesh.name) { layer = layer };
            node = go.transform;
            node.SetParent(layer == Layer ? floor : layer == HikariView.Overlook ? overlook : root, false);
            go.AddComponent<MeshFilter>().sharedMesh = mesh;
            var renderer = go.AddComponent<MeshRenderer>();
            renderer.shadowCastingMode = ShadowCastingMode.Off;
            renderer.receiveShadows = false;
            renderer.sharedMaterial = material;
            return material;
        }

        static Vector3 Around(float angle, float radius, float y) =>
            new Vector3(Sin(angle) * radius, y, Cos(angle) * radius);

        public void Build(Texture blossom, string creditDirectory)
        {
            floor = new GameObject("Luminous stage").transform;
            floor.SetParent(root, false);
            overlook = new GameObject("Sunrise").transform;
            overlook.SetParent(root, false);
            atlas = HikariLights.Atlas(blossom);
            owned.Add(atlas);
            screens = new HikariScreens(root, shader, atlas);
            view.ReadCredits(creditDirectory);
            HikariCamera.PlaceLookout(overlook, HasCredits);
            var rng = new System.Random(38);
            float Next() => (float)rng.NextDouble();
            var mesh = new HikariLights();
            stars = new GameObject("Star field").transform;
            stars.SetParent(root, false);
            Dome(stars, false);
            Dome(overlook, true);
            Sunrise(mesh);
            Terraces(mesh);

            // Petals drift across the actual campus between the viewer and the bank.
            for (int i = 0; i < 205; i++)
            {
                var pos = Around(Next() * 2 * PI, Sqrt(Next()) * 6.8f, Next() * 12 - 1);
                mesh.Light(pos, 0.022f + Next() * 0.044f, Flower, Next() * PI);
                mesh.Light(pos, 0.125f, Halo);
            }
            dust = Add(mesh.Finish("Falling blossoms"), atlas, true, out fireflies, 0);

            // Stage 38 collision_38: the 18 outer vertices of the top face are
            // 4.4991 m from centre, every 20 degrees, beginning at 14 from +x.
            var stage = new StageMesh();
            Vector3 Rim(int i) => Around((76 - i * 20) * Deg2Rad, 4.4991f, 0);
            for (int i = 0; i < 18; i++)
            {
                var a = Rim(i);
                var b = Rim(i + 1);
                stage.Quad(a, b, Vector3.zero, Vector3.zero, 0x090e22, 0x3a2054);
                stage.Quad(a, b, b + Vector3.down * 0.193f, a + Vector3.down * 0.193f, 0x414665, 0x211638);
                mesh.Strip(a, b, Vector3.up * 0.18f);
                mesh.Strip(a, b, Vector3.up * 0.055f);
                mesh.Strip(a * 0.96f + Vector3.up * 0.01f, b * 0.96f + Vector3.up * 0.01f, a * 0.016f, b * 0.016f);
                for (int j = 0; j < 7; j++) mesh.Light(Vector3.Lerp(a, b, j / 7f), 0.52f, Halo);
            }
            var palette = stage.Palette();
            owned.Add(palette);
            Add(stage.Finish("Hikari deck"), palette, false, out _);
            tracery = Add(mesh.Finish("Luminous rim"), atlas, true, out _);

            // Dense dust on the two whorls and the smaller, pink centre rosette.
            var other = new HikariLights();
            for (int i = 0; i < 13600; i++)
            {
                float a = Next() * 2 * PI;
                float r = i % 3 == 0 ? Sqrt(Next()) * 4.26f :
                    2.61f + Cos(8 * a + i % 2 * PI) * 1.36f + (Next() + Next() - 1) * 0.42f;
                var lights = i % 2 == 0 ? mesh : other;
                lights.OnDeck(Around(a, r, 0.012f), 0.018f + Next() * 0.125f, i % 4 == 0 ? Flower : Star, a);
            }
            glints = Add(mesh.Finish("Deck glints"), atlas, true, out clockwise);
            counter = Add(other.Finish("Counter-rotating glints"), atlas, true, out anticlockwise);
            for (int i = 0; i < 2300; i++)
            {
                float a = Next() * 2 * PI;
                float r = (0.76f + 0.46f * Cos(8 * a) + (Next() - 0.5f) * 0.23f) * (1 + i % 3) * 0.52f;
                mesh.OnDeck(Around(a, r, 0.017f), 0.034f + Next() * 0.087f, Flower, a);
            }
            heart = Add(mesh.Finish("Rosette"),atlas,true,out _);

            // Each band has closed buds and open cups on the same stems.
            var cups = new HikariLights();
            var heads = new[] { mesh, cups };
            for (int band = 0; band < buds.Length; band++)
            {
                float radius = 5.45f + band * 0.86f + band * band * 0.102f;
                int n = 41 + band * 19;
                for (int i = 0; i < n; i++)
                {
                    var p = Around((i + Next()) * 2 * PI / n, radius + (Next() - 0.5f) * radius * 0.11f,
                        -0.9f + Next() * 1.68f);
                    float r = (0.055f + Next() * 0.082f) * (1 + band * 0.036f);
                    foreach (var batch in heads)
                    {
                        batch.Strip(p + Vector3.down * 2.3f, p, Vector3.right * (0.055f * r));
                        batch.Light(p, r * 4, Halo);
                        batch.Light(p + Vector3.down * 1.9f, r * 1.75f, Halo);
                    }
                    mesh.Strip(p - Vector3.up * r, p + Vector3.up * r * 0.32f, Vector3.right * r * 0.05f, Vector3.right * r * 1.17f);
                    mesh.Strip(p + Vector3.up * r * 0.32f, p + Vector3.up * r * 1.62f, Vector3.right * r * 1.17f, Vector3.zero);
                    mesh.Light(p, r * 1.38f, Star);
                    cups.Light(p, r, Star);
                    for (int j = 0; j < 7; j++)
                    {
                        float a = j * 2 * PI / 7 + i;
                        var across = Around(a + PI / 2, 0.84f * r, 0);
                        var middle = p + Around(a, r, r * 0.25f);
                        cups.Strip(p, middle, Vector3.zero, across);
                        cups.Strip(middle, p + Around(a, 1.58f * r, r * 1.03f), across, Vector3.zero);
                    }
                }
                buds[band] = Add(mesh.Finish("Blue buds"),atlas,true,out _);
                flowers[band] = Add(cups.Finish("Gold flowers"),atlas,true,out _);
            }

            for (int i = 0; i < 490; i++)
            {
                var p = Around(Next() * 2 * PI, 4 + Next() * 13, Next() * 11);
                mesh.Light(p, 0.21f, Halo);
                mesh.Light(p, 0.045f, Star);
            }
            goldDust = Add(mesh.Finish("Rising lights"),atlas,true,out motes);

            // From flower height the field recedes into a softly lit horizon.
            for (int i = 0; i < 600; i++)
            {
                float angle = i * 2 * PI / 600;
                var across = Around(angle + PI / 2, 1, 0);
                var pos = Around(angle, 60, 1);
                if (i % 10 == 0) mesh.Glow(pos, 17 * across, Vector3.up * 37);
                mesh.Glow(pos, (0.1f + 0.24f * Next()) * across, Vector3.up * (5 + 26 * Next()));
            }
            horizon = Add(mesh.Finish("Distant light"), atlas, true, out _);

            // The upward looks and the credits need sky above the old horizon.
            for (int i = 0; i < 4800; i++)
            {
                var p = Around((Next() - 0.5f) * PI * 1.4f, 70, Next() * 125 - 7);
                mesh.Light(p, 0.09f + Next() * Next() * 0.57f, Star, Next() * PI);
                if (i % 10 == 0) mesh.Light(p, 2, Halo);
                if (i % 50 == 0) mesh.Glow(p, 8 * Vector3.right, 7 * Vector3.up);
            }
            sky = Add(mesh.Finish("Night sky"), atlas, true, out var glows);
            glows.SetParent(stars, false);
        }

        // Heights and radii measured on 02_yagaistage. Leave a stone lip
        // at the edge of each tread. These pieces only dress the performance.
        void Terraces(HikariLights lights)
        {
            var rng = new System.Random(14);
            float Next() => (float)rng.NextDouble();
            var lawn = new StageMesh();
            var lamps = new StageMesh();
            float[] edges = { 4.731f, 6.739f, 8.721f, 10.674f, 12.831f };
            float[] levels = { -0.393f, -0.088f, 0.185f, 0.492f };
            for (int row = 0; row < 4; row++)
            {
                for (int k = row == 0 ? 0 : 8; k < (row == 0 ? 18 : 16); k++)
                {
                    float y = levels[row] + 0.006f;
                    Vector3 At(int n, float r) => Around((76 - 20 * n) * Deg2Rad, r, y);
                    float inner = edges[row] + 0.21f, outer = edges[row + 1] - 0.03f;
                    lawn.Patch(At(k, inner), At(k + 1, inner), At(k + 1, outer), At(k, outer), new Rect(0, 0, 1, 1));
                    if (row == 0 || k % 2 == 0) continue;
                    var p = At(k, inner - 0.11f);
                    lamps.Box(p + Vector3.up * 0.09f, new Vector3(0.15f, 0.18f, 0.15f), 0xffd77b, 0xfff4d1);
                    lights.Light(p + Vector3.up * 0.18f, 1.05f, Halo);
                    lights.Light(p + Vector3.up * 0.18f, 0.21f, Star);
                }
            }
            for (int side = -1; side <= 1; side += 2)
            {
                var p = new Vector3(3.2f * side, 0.015f, -4.69f);
                lights.Light(p, 1.65f, Halo);
                lights.Light(p, 0.48f, Star);
                lights.Glow(p, Vector3.right * 1.35f, Vector3.up * 0.23f);
            }
            var grass = new Texture2D(256, 128, TextureFormat.RGB24, true);
            var pixels = new Color32[256 * 128];
            for (int i = 0; i < pixels.Length; i++)
            {
                float x = (i % 256) / 256f, y = (i / 256) / 128f;
                float value = Sin(y * PI) * 0.44f + Next() * 0.18f + PerlinNoise(8 * x, 6 * y) * 0.23f;
                pixels[i] = Color.Lerp(new Color(0.042f, 0.072f, 0.102f), new Color(0.41f, 0.52f, 0.12f), value);
            }
            grass.SetPixels32(pixels);
            grass.Apply(true, true);
            owned.Add(grass);
            Add(lawn.Finish("Terrace grass"),grass,false,out _,0);
            // Reverse angles look up the steps towards the lamp and the shade
            // of the trees on the audience side.
            var post = new Vector3(-1.4f, 0.7f, -18.8f);
            var cap = post + Vector3.up * 3.1f;
            lamps.Rod(post, cap, 0.061f, 0x1e1e34);
            lamps.Box(cap, new Vector3(0.37f, 0.55f, 0.37f), 0x656894, 0x282843);
            lamps.Box(cap + Vector3.up * 0.32f, new Vector3(0.51f, 0.09f, 0.51f), 0x171a2e);
            for (int k = 0; k < 4; k++)
            {
                var corner = Around(PI / 4 + k * PI / 2, 0.27f, 0);
                lamps.Rod(cap + corner + Vector3.up * 0.27f, cap + corner - Vector3.up * 0.27f, 0.022f, 0x171a2e);
                lamps.Rod(cap + corner + Vector3.up * 0.36f, cap + Vector3.up * 0.52f, 0.035f, 0x171a2e);
            }
            var palette = lamps.Palette();
            owned.Add(palette);
            Add(lamps.Finish("Terrace lamps"),palette,false,out _,0);
            var glow = Add(lights.Finish("Footlights"),atlas,true,out _,0);
            glow.color = new Color(1.68f, 1.13f, 0.5f);

            // Put the dense lower sprays behind the stone, leaving the full
            // branches from Stage 33 visible along the top.
            for (int i = 0; i < 4800; i++)
            {
                float a = (Next() - 0.5f) * 2.52f;
                float y = 3.52f + 0.22f * Sin(a * 14) + (Next() + Next() - 1) * 0.98f;
                var p = Around(a, 7.6f + Next() * 1.7f, y);
                lights.Light(p, 0.072f + Next() * 0.19f, Flower, Next() * PI);
            }
            var canopy = Add(lights.Finish("Backlit cherry blossom"),atlas,true,out _,0);
            canopy.color = new Color(0.115f, 0.061f, 0.066f);
            for (int i = 0; i < 4800; i++)
            {
                float a = PI + (Next() - 0.5f) * 1.94f;
                var p = Around(a, 17 + Next() * 4, 2.65f + 0.53f * Sin(a * 16) + Next() * 2.25f);
                lights.Light(p, 0.12f + Next() * 0.42f, Flower, Next() * PI);
            }
            var shade = Add(lights.Finish("Audience blossom"),atlas,true,out _,0);
            shade.color = new Color(0.011f, 0.014f, 0.025f);
        }


        // An azimuth/elevation texture on a real sky dome. Use the same URP
        // material as the stage so it can also render in batch on Metal.
        void Dome(Transform parent, bool dawn)
        {
            const int w = 1536, h = 640;
            float arc = dawn ? 1.72f : PI;
            var texture = new Texture2D(w, h, TextureFormat.RGB24, true) { wrapMode = TextureWrapMode.Clamp };
            owned.Add(texture);
            var pixels = new Color32[w * h];
            var rng = new System.Random(117);
            for (int y = 0; y < h; y++)
            for (int x = 0; x < w; x++)
            {
                float a = (x / (float)w - 0.5f) * PI * 2;
                float b = (y / (float)h - 0.5f) * arc;
                float u = 45 + a * (dawn ? 13 : 10);
                float v = 53 + b * (dawn ? 58 : 8);
                float f = PerlinNoise(u, v) * 0.53f + PerlinNoise(u * 2, v * 2) * 0.24f +
                    PerlinNoise(u * 5, v * 5) * 0.14f + PerlinNoise(u * 12, v * 12) * 0.09f;
                if (dawn)
                {
                    float r = new Vector2(a - 0.39f, b + 0.038f).magnitude;
                    var c = Color.Lerp(new Color(1, 0.71f, 0.61f), new Color(0.08f, 0.51f, 0.71f), (b + 0.04f) * 4.7f);
                    c = Color.Lerp(c, new Color(1, 0.93f, 0.84f), SmoothStep(0, 1, (f - 0.49f) * 4.1f));
                    pixels[y * w + x] = c + new Color(1, 0.82f, 0.36f) * (0.09f / (r + 0.002f));
                }
                else
                {
                    float star = (float)rng.NextDouble();
                    float haze = f * f * (0.28f + 0.72f * PerlinNoise(6 * u, 6 * v));
                    var c = new Color(0.008f, 0.024f, 0.095f) + new Color(0.11f, 0.31f, 0.6f) * haze;
                    if (star > 0.966f) c += new Color(0.56f, 0.79f, 1) * (star - 0.966f) * 16;
                    pixels[y * w + x] = c;
                }
            }
            texture.SetPixels32(pixels);
            texture.Apply(true, true);
            var dome = new StageMesh();
            const int columns = 72, rows = 36;
            Vector3 At(int x, int y)
            {
                float b = (y / (float)rows - 0.5f) * arc;
                return Around((x / (float)columns - 0.5f) * PI * 2, 200 * Cos(b), 200 * Sin(b));
            }
            for (int x = 0; x < columns; x++)
            for (int y = 0; y < rows; y++)
                dome.Patch(At(x, y), At(x + 1, y), At(x + 1, y + 1), At(x, y + 1),
                    new Rect(x / (float)columns, y / (float)rows, 1f / columns, 1f / rows));
            Add(dome.Finish(dawn ? "Morning sky" : "Stars"),texture,false,out var node,
                dawn ? HikariView.Overlook : Layer);
            node.SetParent(parent, false);
            if (!dawn) nightDome = node;
        }

        // The closing lookout. Layer the ridges and trees behind the metal
        // railing, stone seats and tilted map so dragging still reveals depth.
        void Sunrise(HikariLights lights)
        {
            const int Dark = 0x343449, Edge = 0xffca83;
            var m = new StageMesh();
            var rng = new System.Random(276);
            float Next() => (float)rng.NextDouble();
            int[] colours = { 0xcaa4a0, 0xb08485, 0x766783, 0x514c68, 0x393655 };
            for (int row = 0; row < colours.Length; row++)
            {
                float z = 96 - 15 * row;
                Vector3 Ridge(float x) => new Vector3(x, 5 - row * 1.45f - x * 0.084f +
                    1.7f * Sin(x * 0.14f + row) + 0.57f * Cos(x * 0.35f + row) + Next() * 0.3f, z);
                var a = Ridge(-100);
                for (float x=-99.6f; x < 100; x+=0.4f)
                {
                    var b = Ridge(x);
                    m.Quad(a, b, b - Vector3.up * 50, a - Vector3.up * 50,
                        colours[row], 0xffc799);
                    a = b;
                }
            }

            m.Quad(new Vector3(-12, 0, -7), new Vector3(12, 0, -7), new Vector3(12, 0, 1.5f), new Vector3(-12, 0, 1.5f),
                0x32324e, 0xf7ed82);
            for (int i=-54; i <= 54; i++)
            {
                var p = new Vector3(i * 0.16f, 0, 1.4f);
                m.Rod(p, p + Vector3.up * 1.09f, 0.013f, 0x946253);
                var shade = new Vector3(-1.85f, 0, -2.9f);
                p.y = 0.006f;
                m.Quad(p, p + Vector3.right * 0.029f, p + shade + Vector3.right * 0.035f, p + shade, 0x8b7149, 0x64603c);
            }
            for (int i = 0; i < 2; i++)
                m.Box(new Vector3(0, 0.045f + i * 1.05f, 1.4f), new Vector3(18, 0.045f, 0.045f), 0x8a5258, Edge);
            for (int i=-1; i <= 0; i++)
            {
                float x = i * 2.38f - 1.42f;
                m.Box(new Vector3(x, 0.44f, 0.05f), new Vector3(1.53f, 0.12f, 0.46f), 0x716373, 0xffebb7);
                for (int j=-1; j <= 1; j+=2)
                    m.Box(new Vector3(x + j * 0.61f, 0.19f, 0.05f), new Vector3(0.19f, 0.38f, 0.42f), Dark);
            }
            var corner = new Vector3(0.43f, 0.41f, -0.5f);
            var wide = Vector3.right * 1.04f;
            var slope = new Vector3(0, 0.45f, 0.32f);
            m.Quad(corner, corner + wide, corner + wide + slope, corner + slope, Dark, 0x535174);
            foreach (var a in new[]{corner, corner + wide})
            {
                m.Rod(a, a - Vector3.up * 0.41f, 0.023f, Dark);
                m.Rod(a, a + slope, 0.022f, Dark);
            }
            m.Rod(corner + slope, corner + slope + wide, 0.016f, Edge);
            m.Rod(corner, corner + wide, 0.02f, Dark);
            for (int i = 0; i < 930; i++)
            {
                float x = Next() * 22 - 11;
                float y = Next() * 0.75f + Max(0, Abs(x) - 4) * 0.4f;
                var p = new Vector3(x, y, 3 + Next() * 5);
                int leaf = i % 2 == 0 ? 0x71722f : 0xb1a92f;
                m.Rosette(p, 0.11f + Next() * 0.28f, leaf, 9);
                if (i % 6 == 0) lights.Light(p, 0.6f, Halo);
            }
            var palette = m.Palette();
            owned.Add(palette);
            Add(m.Finish("Lookout"),palette,false,out _,HikariView.Overlook);
            lights.Glow(new Vector3(3.08f, 1.4f, 0.8f), Vector3.right * 5.9f, Vector3.up * 4.5f);
            lights.Glow(new Vector3(3.08f, 1.4f, 0.8f), Vector3.right * 1.34f, Vector3.up * 1.34f);
            lights.Glow(new Vector3(1.5f, 1.24f, -0.7f), Vector3.right * 5.8f, Vector3.up * 1.32f);
            var sun=Add(lights.Finish("Sunlight"),atlas,true,out _,HikariView.Overlook);
            sun.color = new Color(1.2f, 0.83f, 0.42f);
        }

        // Half the difference between the angular speeds of the two
        // patterns, integrated from frame 2378. Their common rotation
        // belongs to the camera. Both leave view on the next cut.
        static readonly float[] FloorAngles =
        {
            0, 2.45f, 5.23f, 8.36f, 11.89f, 15.89f, 20.39f, 25.49f, 31.21f, 37.49f, 44.16f,
            50.98f, 57.66f, 63.93f, 69.58f, 74.64f, 79.11f, 83.06f, 86.54f, 89.62f, 92.33f,
            94.73f, 96.87f, 98.77f, 100.45f, 101.96f, 103.3f, 104.48f, 105.54f, 106.48f,
            107.3f, 108.02f, 108.66f, 109.21f
        };

        static float FloorAngle(float t)
        {
            if (t < HikariCamera.Seconds(2378) || t >= HikariCamera.Seconds(2412)) return 0;
            int i = 0;
            while (i + 1 < FloorAngles.Length && t >= HikariCamera.Seconds(2379 + i)) i++;
            if (i == FloorAngles.Length - 1) return FloorAngles[i];
            float u = InverseLerp(HikariCamera.Seconds(2378 + i), HikariCamera.Seconds(2379 + i), t);
            return Lerp(FloorAngles[i], FloorAngles[i + 1], u);
        }

        public void Draw(float t)
        {
            fireflies.localRotation = Quaternion.Euler(0, 7 * t, 0);
            fireflies.localPosition = Vector3.down * (t * 0.26f);
            dust.color = new Color(1, 0.55f, 0.81f) * 0.82f;
            floor.gameObject.SetActive(t >= 25.68f && t < 116.65f);
            overlook.gameObject.SetActive(t >= HikariCamera.Dawn && t < HikariCamera.End);
            sky.color = new Color(0.21f, 0.34f, 0.54f) * (0.75f + Sin(t * 1.45f) * 0.095f);
            if (floor.gameObject.activeSelf)
            {
                float gold = SmoothStep(0, 1, (t - 67.9f) / 2);
                Color blue = new Color(0.27f, 0.63f, 1.38f), amber = new Color(1.55f, 0.98f, 0.22f);
                Color color = Color.Lerp(blue, amber, gold);
                for (int i = 0; i < buds.Length; i++)
                {
                    float phase = (float)i / (buds.Length - 1);
                    float wave = i < 3 ? SmoothStep(0, 1, (t - 68.4f - phase * 15) / 2) :
                        SmoothStep(0, 1, (t - 74.8f - phase * 1.6f) / 1.2f);
                    float pulse = 0.92f + 0.12f * Sin(phase * 14 - t * 2.7f);
                    buds[i].color = blue * (1.15f * pulse * (1 - wave));
                    flowers[i].color = amber * (pulse * wave);
                }
                horizon.color = Color.Lerp(blue, amber, SmoothStep(0, 1, (t - 75) / 2)) * 0.21f;
                float turn = FloorAngle(t);
                clockwise.localRotation = Quaternion.Euler(0, -turn, 0);
                anticlockwise.localRotation = Quaternion.Euler(0, turn, 0);
                counter.color = glints.color = color * (0.42f + 0.09f * Sin(2 * t));
                heart.color = new Color(1, 0.56f, 0.82f) * (0.26f + 0.05f * Cos(3 * t));
                tracery.color = color * 1.52f;
                goldDust.color = new Color(1, 1, 0.35f) * gold;
                motes.localPosition = Vector3.up * (0.5f * Sin(t * 0.73f));
                motes.localRotation = Quaternion.Euler(0, 4 * t, 0);
            }
            // The plate behind the credits moves down about 12.2 px/s at
            // 270 px high. The framed shot and type keep their own motion.
            // Roll the dome on the last cut so neither UV pole crosses the
            // picture during the long climb through the credits.
            nightDome.localRotation = t < HikariCamera.Seconds(2622) ? Quaternion.identity : Quaternion.Euler(0, 0, 90);
            stars.localRotation = Quaternion.Euler(1.52f * Max(0, t - 120), 0, 0);
            screens.Draw(t, HasCredits, root.InverseTransformPoint(viewer.transform.position));
            view.Draw(t);
        }

        public void Dispose()
        {
            screens?.Dispose();
            view.Dispose();
            if (root)
            {
                root.gameObject.SetActive(false);
                Object.Destroy(root.gameObject);
            }
            foreach (var obj in owned) Object.Destroy(obj);
        }
    }
}
