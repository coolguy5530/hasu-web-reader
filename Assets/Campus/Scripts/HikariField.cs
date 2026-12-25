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
        readonly Material[] rings = new Material[18];
        readonly Transform root;
        readonly HikariView view;
        readonly Shader shader;
        Texture2D atlas;
        HikariScreens screens;
        Material petals, veins, tracery, dust, sky;
        Transform crown, fireflies;

        public HikariField(Camera camera, Transform stage)
        {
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
            node.SetParent(root, false);
            go.AddComponent<MeshFilter>().sharedMesh = mesh;
            var renderer = go.AddComponent<MeshRenderer>();
            renderer.shadowCastingMode = ShadowCastingMode.Off;
            renderer.receiveShadows = false;
            renderer.sharedMaterial = material;
            return material;
        }

        static Vector3 Around(float angle, float radius, float y) =>
            new Vector3(Sin(angle) * radius, y, Cos(angle) * radius);

        public void Build(Texture flowers, Camera cam, string screenDirectory)
        {
            screens = new HikariScreens(root, cam, shader, screenDirectory);
            atlas = HikariLights.Atlas(flowers);
            owned.Add(atlas);
            var rng = new System.Random(38);
            float Next() => (float)rng.NextDouble();
            var mesh = new HikariLights();

            // Small moving lights on the real stage before the reveal.
            for (int i = 0; i < 120; i++)
            {
                var pos = Around(Next() * 2 * PI, Sqrt(Next()) * 4.3f, 0.15f + Next() * 2.8f);
                mesh.Light(pos, 0.035f + Next() * 0.065f, Star);
                mesh.Light(pos, 0.28f, Halo);
            }
            dust = Add(mesh.Finish("Warm sparks"), atlas, true, out fireflies, 0);

            var stage = new StageMesh();
            var deck = stage.RoundDeck(4.5f, 0.24f, 0x335881, 0x14233c);
            var palette = stage.Palette();
            owned.Add(palette);
            Add(deck, palette, false, out _);

            // The luminous rim, then two interlocking rosettes above the floor.
            const int steps = 256;
            for (int k = 0; k < steps; k++)
            {
                float a = k * 2 * PI / steps, b = (k + 1) * 2 * PI / steps;
                Vector3 p = Around(a, 4.51f, 0), q = Around(b, 4.51f, 0);
                mesh.Strip(p, q, Vector3.up * 0.16f);
                mesh.Strip(p, q, Vector3.up * 0.042f);
                var lift = Vector3.up * 0.035f;
                mesh.Strip(p * 0.94f + lift, q * 0.94f + lift, p * 0.018f);
                for (int row = 0; row < 2; row++)
                {
                    Vector3 Petal(float u) => Around(u, 2.45f + 1.34f * Cos(8 * u + row * PI), 0.04f);
                    var width = Vector3.Cross(Petal(a) - Petal(b), Vector3.up).normalized * 0.026f;
                    mesh.Strip(Petal(a), Petal(b), width);
                }
                if (k % 8 == 0) mesh.Light(p, 0.3f, Halo);
            }
            tracery = Add(mesh.Finish("Luminous rim"), atlas, true, out _);

            Bloom(mesh);

            // Each band can change colour independently on the song clock.
            for (int band = 0; band < rings.Length; band++)
            {
                float radius = 5.45f + band * 0.84f + band * band * 0.083f;
                int n = 42 + band * 12;
                for (int i = 0; i < n; i++)
                {
                    var p = Around((i + Next()) * 2 * PI / n, radius + (Next() - 0.5f) * radius * 0.12f,
                        -1.1f + Next() * 1.25f);
                    float r = (0.08f + Next() * 0.12f) * (1 + band * 0.04f);
                    mesh.Strip(p + Vector3.down * 1.9f, p, Vector3.right * (0.06f * r));
                    mesh.Light(p, r * 2.8f, Halo);
                    mesh.Light(p, r, Flower, Next() * PI);
                    if (i % 5 == 0) mesh.Light(p, r * 1.35f, Star);
                    mesh.Light(p + Vector3.down * 1.6f, r * 1.65f, Halo);
                }
                rings[band] = Add(mesh.Finish("Flower ring " + band), atlas, true, out _);
            }

            for (int i = 0; i < 1800; i++)
            {
                var p = Around((Next() - 0.5f) * PI * 1.4f, 70, Next() * 52 - 7);
                mesh.Light(p, 0.09f + Next() * Next() * 0.43f, Star, Next() * PI);
                if (i % 10 == 0) mesh.Light(p, 2, Halo);
            }
            sky = Add(mesh.Finish("Night sky"), atlas, true, out _);
        }

        // Two whorls of tapered light ribbons. The edge lines and little points at
        // the tips stay bright even with the camera looking across the flower.
        void Bloom(HikariLights mesh)
        {
            var edges = new HikariLights();
            const int slices = 30;
            for (int row = 0; row < 2; row++)
            for (int i = 0; i < 8; i++)
            {
                float angle = (i + 0.5f * row) * PI / 4;
                Vector3 p = Vector3.up * 0.22f, width = Vector3.zero;
                for (int k = 1; k <= slices; k++)
                {
                    float t = (float)k / slices;
                    var q = Around(angle, (row == 0 ? 2.7f : 1.55f) * t, 0.22f + (row == 0 ? 1.4f : 2.55f) * t * t);
                    var next = Around(angle + PI / 2, (row == 0 ? 0.69f : 0.46f) * Sin(PI * t), 0);
                    mesh.Strip(p, q, width, next);
                    var line = Around(angle, -0.019f, 0.022f);
                    edges.Strip(p + width, q + next, line);
                    edges.Strip(p - width, q - next, line);
                    p = q;
                    width = next;
                }
                edges.Light(p, 0.19f, Star, angle);
                edges.Light(p, 0.41f, Halo);
            }
            petals = Add(mesh.Finish("Petals"), atlas, true, out crown);
            veins = Add(edges.Finish("Petal edges"), atlas, true, out var lines);
            lines.SetParent(crown, false);
        }

        public void Draw(float seconds, float duration)
        {
            // The local 4:48 Vorbis track reaches the same phrases 1.10 s before the
            // reference clip. The HUD and return to the walk use actual audio time.
            float t = seconds + 1.1f;
            float reveal = SmoothStep(0, 1, (t - 26.5f) / 2.5f);
            float fade = duration > 0 ? SmoothStep(0, 1, (duration - seconds) / 3f) : 1;
            fireflies.localRotation = Quaternion.Euler(0, 9 * t, 0);
            fireflies.localPosition = Vector3.up * (0.13f * Sin(0.85f * t));
            dust.color = new Color(1, 0.72f, 0.39f) * ((0.75f + 0.2f * Sin(t * 2)) * fade);
            float mix = reveal * fade;
            if (mix > 0)
            {
                screens.Draw(seconds);
                float encore = SmoothStep(0, 1, (t - 116) / 9);
                Color Colour(float phase)
                {
                    float gold = SmoothStep(0, 1, (t - 69 - phase * 7) / 2);
                    gold *= 1 - encore * (0.5f + 0.5f * Sin(t * 0.18f - phase * 5));
                    return Color.Lerp(new Color(0.26f, 0.73f, 1.45f), new Color(1.5f, 0.92f, 0.28f), gold);
                }
                var heart = Colour(0);
                for (int i = 0; i < rings.Length; i++)
                {
                    float phase = (float)i / (rings.Length - 1);
                    float wave = Sin(phase * 14 - t * 2.7f);
                    rings[i].color = Colour(phase) * (0.8f + 0.2f * wave);
                }
                sky.color = Color.Lerp(new Color(0.36f, 0.5f, 0.9f), heart, 0.25f);
                tracery.color = heart * 1.2f;
                petals.color = Color.Lerp(heart, new Color(0.99f, 0.45f, 0.84f), 0.55f) * 0.29f;
                veins.color = Color.Lerp(heart, Color.white, 0.4f);
                crown.localRotation = Quaternion.Euler(0, t * 8, 0);
                float open = 1 + 0.18f * Sin(t * 1.2f);
                crown.localScale = new Vector3(open, 2 - open, open) * SmoothStep(0, 1, (t - 26.5f) / 3);
            }
            view.Draw(mix);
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
