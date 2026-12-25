using System;
using UnityEngine;
using UnityEngine.Rendering;
using static UnityEngine.Mathf;
using Object = UnityEngine.Object;

namespace HasuCampus
{
    /// <summary>World-space frames above the field. The image in each is a separate
    /// perspective render of a miniature set. No view of the performance itself.</summary>
    sealed class HikariScreens : IDisposable
    {
        const float Rise = 69.75f, GroupEnd = 115.48f;
        // The long approach sees the reverse of the gallery. Complete the
        // circle with the same camera feeds, without rendering them twice.
        const int Columns = 16;
        readonly Panel[] gallery = new Panel[3 * Columns];
        readonly Camera lens;
        readonly HikariMemories scenes;
        readonly RenderTexture solo = Target(640);
        readonly Panel single;
        readonly Mesh[] shapes = { Shape(false, false), Shape(false, true), Shape(true, false), Shape(true, true) };
        readonly Texture2D edge = Border();
        int next;

        public HikariScreens(Transform parent, Shader shader, Texture atlas)
        {
            lens = new GameObject("Hikari memory camera").AddComponent<Camera>();
            lens.enabled = false;
            lens.transform.SetParent(parent, false);
            lens.cullingMask = 1 << HikariView.Miniature;
            lens.clearFlags = CameraClearFlags.SolidColor;
            lens.backgroundColor = new Color(0.04f, 0.045f, 0.13f);
            lens.nearClipPlane = 0.06f;
            lens.farClipPlane = 26;
            lens.allowHDR = false;
            scenes = new HikariMemories(parent, shader, atlas);
            for (int i = 0; i < gallery.Length; i++)
            {
                int j = i % 5 == 1 ? 2 : 0;
                var target = i < HikariMemories.Count ? Target(224) : gallery[i - HikariMemories.Count].target;
                gallery[i] = new Panel(parent, shader, target, shapes[j], shapes[j + 1], edge);
            }
            single = new Panel(parent, shader, solo, shapes[0], shapes[1], edge);
        }

        static RenderTexture Target(int width) => new RenderTexture(width, width * 9 / 16, 16);

        public void Draw(float t, bool lettering, Vector3 eye)
        {
            bool group = t >= Rise && t < GroupEnd;
            if (group) Gallery(t, eye);
            else foreach (var panel in gallery) panel.Hide();

            float elapsed = t - HikariCamera.FirstCredit;
            if (elapsed < 0 || t >= HikariCamera.LastCredit) { single.Hide(); return; }
            int index = FloorToInt(elapsed / HikariCamera.CreditInterval);
            float age = Repeat(elapsed, HikariCamera.CreditInterval);
            float fade = SmoothStep(0, 1, Min(age, 4.98f - age) / 0.48f);
            if (fade <= 0) { single.Hide(); return; }
            scenes.Render(lens, solo, index, age / HikariCamera.CreditInterval);
            single.Place(HikariCamera.Credit, Quaternion.Euler(-18, lettering ? -8 : 0, 0),
                lettering ? 4.84f : 7.6f, 16f / 9, fade, 1 - fade);
        }

        void Gallery(float t, Vector3 eye)
        {
            // Three staggered arcs. The front comes down into the crane shot.
            float lift = SmoothStep(0, 1, (t - 111.4f) / 1.8f);
            bool orbit = HikariCamera.Orbit(t);
            float leave = SmoothStep(0, 1, (GroupEnd - t) / 0.76f);
            for (int i = 0; i < gallery.Length; i++)
            {
                var panel = gallery[i];
                bool reverse = i >= HikariMemories.Count;
                if (reverse && !orbit) { panel.Hide(); continue; }
                int row = i % 3;
                float offset = i / 3 - (row == 0 ? 4 : 3.5f);
                float enter = SmoothStep(0, 1, (t - Rise - 0.06f * Abs(offset) - 0.1f * row) / 0.63f);
                if (enter <= 0) { panel.Hide(); continue; }
                // Refresh two distant views per frame, and the central moving
                // pictures on every draw. The solo camera has its own larger target.
                bool front = i == 14 && lift > 0;
                if (!reverse && (!panel.target.IsCreated() || front || Abs(offset) < 1 ||
                    i == next || i == (next + 1) % HikariMemories.Count))
                    scenes.Render(lens, panel.target, i, 0.5f + 0.48f * Sin(0.62f * t + i));

                // Lock the picture centers to the set throughout each sweep.
                float radius = 7.8f + row * 0.45f;
                float height = 3.55f + 3.45f * SmoothStep(1, 0, (t - 72.5f) / 2.6f) + row * 2.48f
                    + 0.3f * Sin(i * 4);
                float angle = offset * (360f / Columns + 15 * lift);
                var arc = Quaternion.Euler(0, angle, 0);
                var pos = arc * new Vector3(0, height + (1 - enter) * 2, radius * (1 - 0.21f * lift));
                float opacity = enter * leave;
                if (orbit)
                {
                    // Approaching from outside, only the inward faces are visible.
                    float facing = Vector3.Dot(pos - eye, arc * Vector3.forward);
                    opacity *= SmoothStep(0, 1, facing / 2);
                }
                var rotation = arc * Quaternion.Euler(-15 - row * 5 + lift * 32, -angle * lift * 0.5f,
                    5 * Cos(i * 7));
                bool round = i % 5 == 1;
                float aspect = round ? 1 : i % 4 == 0 ? 1.08f : 16f / 9;
                float width = (aspect > 1.5f ? 2.68f : 1.62f) + 0.35f * Sin(i * 5);
                if (front)
                {
                    pos = Vector3.Lerp(pos, new Vector3(0, 6.5f, -3), lift);
                    rotation = Quaternion.Slerp(rotation, Quaternion.Euler(10, -8, 0), lift);
                    width = Lerp(width, 7.4f, lift);
                }
                panel.Place(pos, rotation, width, aspect, opacity, 1 - SmoothStep(0, 1, (t - 70.5f) / 1.9f));
            }
            next = (next + 2) % HikariMemories.Count;
        }

        // A fan for the image and a separate, feathered double rim. Put the rim
        // on the same transform as its picture so they stay aligned at grazing angles.
        static Mesh Shape(bool round, bool rim)
        {
            const int sides = 64;
            var vertices = new Vector3[sides * 2];
            var uv = new Vector2[vertices.Length];
            var indices = new int[6 * sides];
            for (int i = 0; i < sides; i++)
            {
                float angle = i * 2 * PI / sides;
                var p = new Vector2(Cos(angle), Sin(angle));
                if (!round) p /= Max(Abs(p.x), Abs(p.y));
                int a = i * 2, b = (a + 2) % vertices.Length;
                vertices[a] = p * (rim ? 0.46f : 0);
                vertices[a + 1] = p * (rim ? 0.60f : 0.5f);
                uv[a] = rim ? Vector2.up * 0.5f : Vector2.one * 0.5f;
                uv[a + 1] = rim ? new Vector2(1, 0.5f) : (p + Vector2.one) * 0.5f;
                int k = 6 * i;
                indices[k] = a;
                indices[k + 1] = b;
                indices[k + 2] = b + 1;
                indices[k + 3] = a;
                indices[k + 4] = b + 1;
                indices[k + 5] = a + 1;
            }
            return new Mesh { name = rim ? "Gold rim" : "Picture", vertices = vertices, uv = uv, triangles = indices };
        }

        static Texture2D Border()
        {
            var texture = new Texture2D(128, 1, TextureFormat.RGBA32, true) { wrapMode = TextureWrapMode.Clamp };
            for (int i = 0; i < 128; i++)
            {
                float d = Min(Abs(i - 37), Abs(i - 50));
                float line = Clamp01(3.5f - d);
                float glow = 0.78f * Exp(-d * 0.079f);
                texture.SetPixel(i, 0, new Color(1, 0.76f + line * 0.24f, 0.38f + line * 0.53f, Clamp01(glow + line)));
            }
            texture.Apply(true, true);
            return texture;
        }

        sealed class Panel
        {
            readonly Transform frame;
            readonly Material image, trim;
            public readonly RenderTexture target;

            public Panel(Transform parent, Shader shader, RenderTexture target, Mesh picture, Mesh border, Texture edge)
            {
                this.target = target;
                image = Face(target, 3009);
                trim = Face(edge, 3010);
                frame = Part("Floating screen", parent, picture, image);
                Part("Frame", frame, border, trim);
                Hide();

                Material Face(Texture source, int queue)
                {
                    var mat = new Material(shader) { mainTexture = source, renderQueue = queue };
                    mat.SetFloat("_Surface", 1);
                    mat.SetFloat("_Cull", 0);
                    mat.SetFloat("_SrcBlend", (float)BlendMode.SrcAlpha);
                    mat.SetFloat("_DstBlend", (float)BlendMode.OneMinusSrcAlpha);
                    mat.SetFloat("_DstBlendAlpha", (float)BlendMode.OneMinusSrcAlpha);
                    mat.SetFloat("_ZWrite", 0);
                    return mat;
                }
            }

            static Transform Part(string name, Transform parent, Mesh mesh, Material material)
            {
                var go = new GameObject(name) { layer = HikariField.Layer };
                go.transform.SetParent(parent, false);
                go.AddComponent<MeshFilter>().sharedMesh = mesh;
                var renderer = go.AddComponent<MeshRenderer>();
                renderer.shadowCastingMode = ShadowCastingMode.Off;
                renderer.sharedMaterial = material;
                return go.transform;
            }

            public void Place(Vector3 center, Quaternion rotation, float width, float aspect, float opacity, float flash)
            {
                frame.localPosition = center;
                frame.localRotation = rotation;
                frame.localScale = new Vector3(width, width / aspect, 1);
                float scale = aspect * 9 / 16;
                image.mainTextureScale = new Vector2(scale, 1);
                image.mainTextureOffset = new Vector2((1 - scale) * 0.5f, 0);
                image.mainTexture = flash > 0.93f ? Texture2D.whiteTexture : target;
                image.color = new Color(1 + flash, 1 + flash, 1 + flash * 0.6f, opacity);
                trim.color = new Color(1, 1, 1, opacity);
                frame.gameObject.SetActive(true);
            }

            public void Hide() => frame.gameObject.SetActive(false);

            public void Release(bool ownsTexture)
            {
                if (ownsTexture)
                {
                    target.Release();
                    Object.Destroy(target);
                }
                Object.Destroy(image);
                Object.Destroy(trim);
            }
        }

        public void Dispose()
        {
            if (lens) lens.targetTexture = null;
            scenes.Dispose();
            for (int i = 0; i < gallery.Length; i++) gallery[i].Release(i < HikariMemories.Count);
            single.Release(true);
            foreach (var shape in shapes) Object.Destroy(shape);
            Object.Destroy(edge);
        }
    }
}
