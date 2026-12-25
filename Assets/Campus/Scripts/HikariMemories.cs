using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;
using static UnityEngine.Mathf;
using static UnityEngine.Vector3;
using Object = UnityEngine.Object;

namespace HasuCampus
{
    /// <summary>The settings of the 25 credit pictures in the supplied cut, without the
    /// cast. A shared camera visits their separate sets on an isolated layer. The views
    /// are estimates, with the camera moving between the foreground and background.</summary>
    sealed class HikariMemories : IDisposable
    {
        public const int Count = 25;
        readonly List<Object> owned = new List<Object>();
        readonly Transform[] sets = new Transform[Count];
        readonly Material gleam;

        public HikariMemories(Transform parent, Shader shader, Texture atlas)
        {
            gleam = new Material(shader) { mainTexture = atlas, renderQueue = (int)RenderQueue.Transparent };
            gleam.color = new Color(0.57f, 0.51f, 0.47f);
            gleam.SetFloat("_Cull", 0);
            gleam.SetFloat("_ZWrite", 0);
            gleam.SetFloat("_DstBlend", (float)BlendMode.One);
            owned.Add(gleam);
            for (int i = 0; i < Count; i++)
            {
                var set = sets[i] = new GameObject($"Memory {i+1:00}").transform;
                set.SetParent(parent, false);
                set.localPosition = new Vector3(32 * (i % 5), -80, 32 * (i / 5));
                var m = new StageMesh();
                var lights = new HikariLights();
                Build(i + 1, m, lights);
                var palette = m.Palette();
                var mat = new Material(shader) { mainTexture = palette };
                mat.SetFloat("_Cull", 0);
                owned.Add(palette);
                owned.Add(mat);
                Attach(set, m.Finish("Scenery"), mat);
                Attach(set, lights.Finish("Atmosphere"), gleam);
            }
        }

        void Attach(Transform parent, Mesh mesh, Material material)
        {
            owned.Add(mesh);
            var go = new GameObject(mesh.name) { layer = HikariView.Miniature };
            go.transform.SetParent(parent, false);
            go.AddComponent<MeshFilter>().sharedMesh = mesh;
            var renderer = go.AddComponent<MeshRenderer>();
            renderer.sharedMaterial = material;
            renderer.shadowCastingMode = ShadowCastingMode.Off;
        }

        public void Render(Camera cam, RenderTexture target, int index, float u)
        {
            var set = sets[index];
            float slide = (u - 0.5f) * (index % 2 == 0 ? 1 : -1);
            var focus = new Vector3(0, 1.55f, 0.8f);
            var eye = new Vector3(slide * 1.6f, 1.25f + 0.4f * Sin(index * 3 + u), -5.2f + 0.9f * u);
            switch (index + 1)
            {
                case 2: focus = up * 1.43f; eye *= 0.48f; eye.y = 1.6f; break;
                case 7: focus += up * 0.8f; break;
                case 8: focus = forward * 1.4f; eye = new Vector3(2 + slide, 5, -2.1f); break;
                case 14: eye.y = 2.7f; focus.y = 1.14f; break;
                case 17: eye.y = 0.4f; focus.y = 2.45f; break;
                case 19: focus.y = 2.7f; break;
                case 22: eye.y = 3.2f; focus.y = 1; break;
            }
            cam.transform.SetPositionAndRotation(set.TransformPoint(eye),
                set.rotation * Quaternion.LookRotation(focus - eye));
            cam.fieldOfView = 36;
            cam.targetTexture = target;
            cam.Render();
            cam.targetTexture = null;
        }

        // Each miniature is one solid mesh plus one batch of lights. Use the same
        // flower and halo atlas as the field so light sources stay legible at 224 px.
        static void Build(int id, StageMesh m, HikariLights lights)
        {
            var rng = new System.Random(id);
            float Rand() => (float)rng.NextDouble();
            const int Brass = 0xffd477, Ivory = 0xfff2d6, Oak = 0x854528, Ink = 0x34243e;
            void Glow(Vector3 p, float r)
            {
                lights.Light(p, r, HikariLights.Tile.Halo);
                lights.Light(p, r * 0.15f, HikariLights.Tile.Star);
            }
            void Floor(int color, int far)
            {
                m.Quad(new Vector3(-10, 0, -5), new Vector3(10, 0, -5),
                    new Vector3(10, 0, 9), new Vector3(-10, 0, 9), color, far);
            }
            void Curtains(int color)
            {
                for (int side = -1; side <= 1; side += 2)
                for (int k = 0; k < 15; k++)
                {
                    float x = side * (1.48f + k * 0.32f);
                    var a = new Vector3(x, -0.2f, 2.6f - k * 0.21f);
                    var b = new Vector3(x + side * 0.23f, 6, a.z);
                    m.Quad(a, b, b + right * 0.18f, a + right * 0.18f, color, Ink);
                    m.Quad(a, b, b - right * 0.18f, a - right * 0.18f, color, Oak);
                    var tie = a + up * 1.66f;
                    m.Rod(tie - right * 0.19f, tie + right * 0.19f, 0.027f, Brass);
                    if (k == 1)
                    {
                        m.Rod(tie, tie + new Vector3(0.21f, -0.7f, -0.11f), 0.018f, Brass);
                        m.Rosette(tie + new Vector3(0.21f, -0.7f, -0.11f), 0.08f, Brass, 6, 1.8f);
                    }
                }
            }
            void Flowers(Vector3 p, float r, int color)
            {
                for (int i = 0; i < 48; i++)
                {
                    var q = p + r * new Vector3(Rand() - 0.5f, Rand() - 0.5f, Rand() - 0.5f);
                    m.Rosette(q, r * (0.04f + 0.13f * Rand()), i % 3 == 0 ? Ivory : color, 6);
                    if (i % 7 == 0) Glow(q, r * 0.3f);
                }
            }
            void Concert(int low, int high, int trim)
            {
                m.Panel(0, 0, 6, 28, 10, low, high);
                Floor(Ink, low);
                for (int k = 0; k < 9; k++)
                {
                    float z = 1.4f + 0.37f * k;
                    m.Box(new Vector3(0, k * 0.21f, z), new Vector3(10, 0.21f, 0.4f), low, trim);
                    m.Panel(0, k * 0.21f + 0.05f, z - 0.22f, 10, 0.035f, Ivory);
                }
                for (int k = -3; k <= 3; k++)
                {
                    var p = new Vector3(k * 1.46f, 4.7f, 3);
                    m.Rosette(p, 0.14f, Ivory);
                    Glow(p, 2.5f);
                    float dx = (id == 20 || id == 3) ? -k * 0.58f : k * 0.51f;
                    lights.Strip(p, new Vector3(dx, 0, -0.5f), right * 0.035f, right * 0.31f);
                    m.Box(p + up * 0.19f, new Vector3(0.42f, 0.33f, 0.31f), Ink);
                    if (id == 18 || id == 15)
                    {
                        m.Rod(new Vector3(k * 1.55f, 1, 4.1f), new Vector3(k * 1.55f, 5, 4.1f), 0.045f, Brass);
                        m.Rosette(new Vector3(1.55f * k, 2.65f + 0.55f * Cos(k * 2), 4), 0.44f, Brass, 5);
                    }
                }
            }
            void Rail(float z)
            {
                for (int i = -24; i <= 24; i++)
                    m.Box(new Vector3(i * 0.35f, 0.6f, z), new Vector3(0.035f, 1.2f, 0.05f), Ink);
                m.Box(new Vector3(0, 1.2f, z), new Vector3(17, 0.065f, 0.09f), 0x826d88, Ivory);
            }

            switch (id)
            {
                case 1: case 2: case 5: case 11: case 12:
                    Floor(Oak, Ivory);
                    m.Panel(0, 0, 4, 22, 7, 0xffc97a, Ivory);
                    Curtains(id == 5 ? 0xac162b : id == 11 ? 0x64577f : Brass);
                    m.Box(new Vector3(0, 2.8f, 3.65f), new Vector3(0.08f, 6, 0.15f), Oak);
                    m.Box(new Vector3(0, 2.9f, 3.65f), new Vector3(7, 0.11f, 0.15f), Oak);
                    if (id == 1 || id == 11)
                    {
                        for (int k=-6; k <= 6; k++)
                        {
                            var p = new Vector3(k * 0.46f, 3.07f + 0.51f * Cos(k * 0.65f), 1.75f);
                            Flowers(p, 0.57f, id == 1 ? 0xf06999 : 0x5b588e);
                            m.Rod(p, p + new Vector3(0.39f, -0.23f, 0), 0.027f, 0x489353);
                        }
                    }
                    Glow(new Vector3(-0.8f, 2, 2.9f), 3.2f);
                    if (id == 2)
                    {
                        m.Rod(zero, up * 1.5f, 0.019f, 0x527843);
                        m.Rosette(up * 1.5f, 0.27f, 0xe83718, 19);
                        m.Rosette(new Vector3(0, 1.49f, -0.09f), 0.067f, Brass);
                    }
                    else if (id == 12)
                    {
                        m.Box(new Vector3(-2, 1, 0), new Vector3(1.5f, 1, 0.14f), Ink);
                        m.Box(new Vector3(-2, 0.4f, 0), new Vector3(2.1f, 0.8f, 1), Oak);
                    }
                    else
                    {
                        Flowers(new Vector3(-2.15f, 0.97f, -0.4f), 1.5f, id == 11 ? Ink : 0xff5374);
                        Flowers(new Vector3(2, 0.3f, 0), 1.3f, 0xfd9279);
                    }
                    break;
                case 3: case 4: case 15: case 18: case 20: case 21:
                    if (id == 3) Concert(0x382543, 0xffc865, Brass);
                    if (id == 4) Concert(0x16326c, 0x679aff, 0x5594fa);
                    if (id == 15) Concert(0xce273b, 0x57bfff, Brass);
                    if (id == 18) Concert(0x00add4, 0x16488e, 0xaaffef);
                    if (id == 20) Concert(0x541183, 0x220d4b, 0xdc6afb);
                    if (id == 21)
                    {
                        Concert(0x7590cd, 0xd5fbff, Ivory);
                        m.Panel(0, 1.9f, 4, 3.8f, 2.5f, 0xae1230, 0xfb4f5d);
                        m.Rosette(new Vector3(0, 3.1f, 3.9f), 0.85f, Brass, 8);
                    }
                    if (id == 15 || id == 18 || id == 21)
                        for (int i = -4; i <= 4; i+=2)
                            Flowers(new Vector3(i, 0.2f, 0.7f), 1.25f, id == 15 ? 0xf42854 : 0xfa86bf);
                    else for (int i = -1; i <= 1; i+=2)
                    {
                        var tip = new Vector3(0.85f * i, 1.56f, 0);
                        m.Rod(tip, tip - up * 1.56f, 0.021f, Ink);
                        m.Rod(tip - left * 0.16f, tip + left * 0.16f, 0.06f, 0xb2b0c9);
                    }
                    break;
                case 6: case 7: case 25:
                    bool day = id == 6;
                    m.Panel(0, -3, 8, 30, 16, day ? Ivory : 0x28448d, day ? 0x14ace4 : 0x070a2a);
                    Floor(day ? 0xc6c5bd : 0x132441, Ink);
                    Rail(1);
                    if (id == 7)
                    {
                        m.Rod(new Vector3(-1, 0, 1), new Vector3(-1, 3.1f, 1), 0.045f, Ink);
                        m.Rosette(new Vector3(-1, 3.1f, 1), 0.16f, 0x68ecff);
                        Glow(new Vector3(-1, 3.1f, 0.9f), 2.5f);
                    }
                    if (day)
                    {
                        for (int k = 0; k < 45; k++)
                            m.Rosette(new Vector3(Rand() * 15 - 7.5f, 2.45f + Rand() * 1.2f, 6), 0.77f, 0xfffff9, 0, 0.44f);
                    }
                    if (day)
                        for (int k = 0; k < 25; k++) m.Rosette(new Vector3(Rand() * 7 - 3.5f, Rand() * 3 + 1, Rand() * 3),
                            0.1f, k % 2 == 0 ? 0xff70a5 : Brass, 5);
                    else for (int k = 0; k < 170; k++) lights.Light(new Vector3(15 * Rand() - 7, 7 * Rand(), 5),
                        0.12f * Rand(), HikariLights.Tile.Star);
                    if (id == 25) for (int k = 0; k < 28; k++)
                        m.Rosette(new Vector3(4 + Rand() * 2, 1 + Rand() * 4, 3 + Rand()), 0.8f, 0x121e35, 10);
                    break;
                case 8: case 9: case 13: case 17:
                    bool chapel = id == 17;
                    Floor(0x643233, Brass);
                    m.Panel(0, 0, 5, 25, 9, Ink, chapel ? 0x202f84 : Oak);
                    for (int i=-8; i <= 8; i++)
                    {
                        if (chapel)
                        {
                            float x = i * 1.5f;
                            m.Panel(x, 0, 4, 1.25f, 5, 0x318cfa, 0xc6ffff);
                            m.Rosette(new Vector3(x, 4.94f, 4), 0.63f, 0x589bff, 0, 1.56f);
                            m.Rod(new Vector3(x, 0, 3.92f), new Vector3(x, 5.9f, 3.92f), 0.024f, 0x21367b);
                            for (int k = 1; k < 6; k++)
                                m.Rosette(new Vector3(x, k, 3.95f), 0.55f, k % 2 == 0 ? 0x24438e : 0x729aff, 4);
                            Glow(new Vector3(x, 2.4f, 3.8f), 2.4f);
                        }
                        else
                        {
                            var p = new Vector3(i * 0.49f, 0, 3.8f);
                            m.Rod(p, p + up * (3 + 1.8f * Abs(Sin(i * 0.48f))), 0.225f, i % 2 == 0 ? Brass : 0xb87443, 10);
                            m.Box(new Vector3(i * 0.49f, 0, 0), new Vector3(0.48f, 0.06f, 9), Oak, i % 2 == 0 ? 0xeaa054 : 0xffc880);
                        }
                    }
                    if (id == 8) Curtains(0x9b1829);
                    if (id == 9 || id == 13)
                    {
                        m.Box(new Vector3(0, 0.51f, 2.89f), new Vector3(5.5f, 1, 0.96f), Oak, Brass);
                        for (int k=-22; k <= 22; k++)
                            m.Box(new Vector3(k * 0.086f, 1.04f, 2.17f), new Vector3(0.078f, 0.05f, 0.58f), Ink, Ivory);
                    }
                    if (id == 13) for (int j=-2; j <= 2; j++) Flowers(new Vector3(j, 0.5f, 0), 1, 0xffc4dc);
                    break;
                case 14: case 23:
                    m.Panel(0, -1, 9, 26, 12, Ivory, 0x37b8fb);
                    Floor(0xfff5e4, 0xdab39a);
                    for (int k = 0; k < 6; k++)
                    for (int side=-1; side <= 1; side+=2)
                    {
                        var p = new Vector3(2.55f * side, 0, k * 1.9f - 2);
                        m.Box(p + up * 0.4f, new Vector3(1.5f, 0.8f, 2), 0x3c7538, 0x8bc94d);
                        m.Rod(p, p + up * 3.8f, 0.13f, Oak);
                        m.Rod(p + up * 1.6f, p + up * 3.05f - left * side * 0.9f, 0.061f, Oak);
                        Flowers(p + up * 3.54f, 2.3f, id == 23 ? 0xffaadc : 0x769e3c);
                        for (int i = 0; i < 75; i++)
                        {
                            m.Rosette(p + new Vector3(Rand() - 0.5f, 0.82f, Rand() * 2 - 1), 0.18f, 0x819e39, 8);
                            var leaf = new Vector3(Rand() * 4 - 2, Rand() * 0.01f + 0.01f, Rand() * 8 - 2);
                            lights.OnDeck(leaf, 0.067f, HikariLights.Tile.Flower, Rand() * PI);
                        }
                    }
                    break;
                case 10: case 16: case 19: case 24:
                    Floor(Oak, Ivory);
                    m.Panel(0, 0, 3, 24, 6, 0xc1b6ac, Ivory);
                    if (id == 19)
                    {
                        for (int x=-3; x <= 3; x++)
                            m.Panel(x * 1.25f, 0, 2.89f, 1.18f, 2.9f, 0x55372e, 0xb67052);
                        m.Quad(new Vector3(-9, 3.6f, -5), new Vector3(9, 3.6f, -5),
                            new Vector3(9, 3.6f, 5), new Vector3(-9, 3.6f, 5), Ink, Oak);
                        for (int k=-1; k < 4; k++) for (int x=-4; x <= 4; x+=2)
                            Glow(new Vector3(x, 3.5f, k), 1.1f);
                    }
                    else if (id == 10)
                    {
                        for (int x=-12; x <= 12; x++) m.Panel(x * 0.5f, 0, 2.8f, 0.46f, 3, 0x468797, 0x97dee2);
                        m.Box(new Vector3(0, 0.44f, 0), new Vector3(3.8f, 0.88f, 1.3f), Oak, Brass);
                    }
                    else
                    {
                        if (id == 16)
                        {
                            m.Panel(1.7f, 0, 2.68f, 2.4f, 3.2f, 0x645353, 0xaf9990);
                            m.Panel(1.66f, 0.032f, 2.65f, 2.22f, 3.02f, 0x85685a, 0xc3a783);
                            m.Rosette(new Vector3(0.87f, 1.29f, 2.61f), 0.074f, Brass);
                        }
                        float w = id == 16 ? 1.6f : 5;
                        m.Panel(0, 1, 2.43f, w, 1.6f, Oak);
                        m.Panel(0, 1.09f, 2.4f, w - 0.17f, 1.42f, Ivory);
                        m.Rosette(new Vector3(0, 1.94f, 2.26f), 0.35f, id == 16 ? 0xc4a366 : 0xff95b4, 8);
                        m.Rod(new Vector3(-w / 2, 2.6f, 2.7f), new Vector3(0, 3.4f, 2.7f), 0.012f, Ink);
                        m.Rod(new Vector3(w / 2, 2.6f, 2.7f), new Vector3(0, 3.4f, 2.7f), 0.012f, Ink);
                        if (id == 24) for (int k=-2; k <= 2; k++)
                            Flowers(new Vector3(k, 2.65f, 2.5f), 0.75f, 0xf96295);
                    }
                    break;
                case 22:
                    m.Panel(0, 0, 5, 24, 6, Ink, 0x211a23);
                    Floor(0x63444d, Ink);
                    for (int i=-2; i <= 2; i++)
                    {
                        m.Box(new Vector3(i * 1.7f, 0.6f, 2), new Vector3(1.6f, 1.2f, 1), Ink, Oak);
                        m.Rod(new Vector3(i * 1.7f, 1, 2), new Vector3(-i, 5, 3), 0.03f, Brass);
                        for (int k=-1; k <= 1; k++)
                            m.Rosette(new Vector3(i * 1.7f + k * 0.48f, 0.64f, 1.47f), 0.22f, 0x544359);
                        m.Rod(new Vector3(i * 1.7f, 0, 1.45f), new Vector3(i * 1.7f, 1.2f, 1.45f), 0.03f, Brass);
                    }
                    Glow(new Vector3(-1, 3, 1), 3);
                    break;
            }
            for (int i = 0; i < 70; i++)
                lights.Light(new Vector3(Rand() * 9 - 4.5f, Rand() * 5, Rand() * 5 - 2), 0.02f + 0.06f * Rand(), HikariLights.Tile.Star);
        }

        public void Dispose()
        {
            foreach (var obj in owned) Object.Destroy(obj);
        }
    }
}
