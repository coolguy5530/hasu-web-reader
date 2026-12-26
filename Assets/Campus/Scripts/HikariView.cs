using System;
using System.IO;
using UnityEngine;
using UnityEngine.Rendering;
using static UnityEngine.Mathf;
using Object = UnityEngine.Object;

namespace HasuCampus
{
    /// <summary>Composite only during a transition. The walk and luminous deck use
    /// exactly the same projection and stage origin throughout their dissolve.</summary>
    sealed class HikariView : IDisposable
    {
        public const int Overlook = 30, Miniature = 29;
        const int BlendLayer = 28, Field = 1 << HikariField.Layer, Dawn = 1 << Overlook;
        readonly Camera cam, second;
        readonly int mask;
        readonly CameraClearFlags clear;
        readonly Color background;
        readonly Transform overlay;
        readonly Material blend;
        readonly Transform[] letters = new Transform[7];
        readonly Material[] ink = new Material[7];
        RenderTexture buffer;
        public bool HasCredits => letters[0];

        public HikariView(Camera camera, Shader shader)
        {
            cam = camera;
            mask = cam.cullingMask;
            clear = cam.clearFlags;
            background = cam.backgroundColor;
            second = new GameObject("Hikari dissolve").AddComponent<Camera>();
            second.enabled = false;
            blend = new Material(shader) { renderQueue = (int)RenderQueue.Overlay };
            blend.SetFloat("_Surface", 1);
            blend.SetFloat("_SrcBlend", (float)BlendMode.SrcAlpha);
            blend.SetFloat("_DstBlend", (float)BlendMode.OneMinusSrcAlpha);
            blend.SetFloat("_DstBlendAlpha", (float)BlendMode.OneMinusSrcAlpha);
            blend.SetFloat("_ZWrite", 0);
            overlay = Sheet("Hikari dissolve", blend, BlendLayer);
        }

        Transform Sheet(string name, Material material, int layer)
        {
            var go = GameObject.CreatePrimitive(PrimitiveType.Quad);
            go.name = name;
            go.layer = layer;
            go.GetComponent<Collider>().enabled = false;
            go.transform.SetParent(cam.transform, false);
            var renderer = go.GetComponent<MeshRenderer>();
            renderer.shadowCastingMode = ShadowCastingMode.Off;
            renderer.sharedMaterial = material;
            go.SetActive(false);
            return go.transform;
        }

        // Only type. Six contiguous pages of one long scroll, then the end marks.
        public void ReadCredits(string directory)
        {
            if (string.IsNullOrEmpty(directory) || !Directory.Exists(directory)) return;
            try
            {
                for (int i = 0; i < letters.Length; i++)
                {
                    var bytes = File.ReadAllBytes(Path.Combine(directory, i == 6 ? "end.png" : i + ".png"));
                    var texture = new Texture2D(2, 2, TextureFormat.RGB24, false) { wrapMode = TextureWrapMode.Clamp };
                    var mat = ink[i] = new Material(blend.shader) { mainTexture = texture, renderQueue = 3900 };
                    mat.SetFloat("_DstBlend", (float)BlendMode.One);
                    mat.SetFloat("_ZWrite", 0);
                    letters[i] = Sheet("Hikari type", mat, i == 6 ? Overlook : HikariField.Layer);
                    if (!texture.LoadImage(bytes, true)) throw new IOException("Invalid Hikari lettering");
                }
            }
            catch (Exception e) when (e is IOException || e is UnauthorizedAccessException)
            {
                ClearCredits();
                Debug.LogWarning("[campus] Skipping Hikari lettering: " + e.Message);
            }
        }

        void Type(float t)
        {
            if (!HasCredits) return;
            float z = cam.nearClipPlane * 3;
            float unit = 2 * z * Tan(cam.fieldOfView * Deg2Rad * 0.5f) * Min(1, cam.aspect / (16f / 9)) / 1080;
            float top = (t - 119) * (550 * 24000f / (1001 * 96));
            for (int i = 0; i < 6; i++)
            {
                float y = 540 + top - (i + 0.5f) * 3600;
                bool visible = Abs(y) <= 2340 && t < HikariCamera.Dawn;
                letters[i].gameObject.SetActive(visible);
                if (!visible) continue;
                letters[i].localPosition = new Vector3(384 * unit, y * unit, z);
                letters[i].localScale = new Vector3(960 * unit, 3600 * unit, 1);
            }
            letters[6].gameObject.SetActive(t > 285.6f);
            if (t <= 285.6f) return;
            letters[6].localPosition = new Vector3(0, -432 * unit, z);
            letters[6].localScale = new Vector3(1920 * unit, 216 * unit, 1);
            ink[6].color = Color.white * Clamp01(t - 285.6f);
        }

        public void Draw(float t)
        {
            Type(t);
            float blue = SmoothStep(0, 1, (t - 25.68f) / 1.02f);
            float sun = InverseLerp(HikariCamera.Dawn, 277.5f, t);
            float black = InverseLerp(281.92f, HikariCamera.End, t);
            bool campus = blue < 1;
            cam.cullingMask = campus ? mask & ~(Field | Dawn | 1 << Miniature) : sun < 1 ? Field : Dawn;
            if (t < HikariDance.End) cam.cullingMask |= 1 << HikariDance.Layer;
            cam.clearFlags = campus ? clear : CameraClearFlags.SolidColor;
            cam.backgroundColor = campus ? background : Color.black;
            float amount = campus ? blue : sun < 1 ? sun : black;
            bool fading = amount > 0 && amount < 1;
            overlay.gameObject.SetActive(fading);
            if (!fading) { ReleaseBuffer(); return; }

            cam.cullingMask |= 1 << BlendLayer;
            if (black <= 0)
            {
                int w = Max(1, cam.pixelWidth), h = Max(1, cam.pixelHeight);
                if (!buffer || w != buffer.width || h != buffer.height)
                {
                    ReleaseBuffer();
                    buffer = RenderTexture.GetTemporary(w, h, 24);
                    blend.mainTexture = buffer;
                }
                second.CopyFrom(cam);
                second.transform.SetPositionAndRotation(cam.transform.position, cam.transform.rotation);
                second.cullingMask = campus ? Field | (1 << HikariDance.Layer) : Dawn;
                second.clearFlags = CameraClearFlags.SolidColor;
                second.backgroundColor = Color.black;
                second.targetTexture = buffer;
                second.Render();
            }
            float z = cam.nearClipPlane * 2;
            float height = 2 * z * Tan(cam.fieldOfView * Deg2Rad * 0.5f);
            overlay.localPosition = Vector3.forward * z;
            overlay.localScale = new Vector3(height * cam.aspect, height, 1);
            blend.color = black > 0 ? new Color(0, 0, 0, amount) : new Color(1, 1, 1, amount);
        }

        void ReleaseBuffer()
        {
            if (!buffer) return;
            if (second) second.targetTexture = null;
            blend.mainTexture = null;
            RenderTexture.ReleaseTemporary(buffer);
            buffer = null;
        }

        void ClearCredits()
        {
            for (int i = 0; i < letters.Length; i++)
            {
                // The camera and its child quads may already be gone during teardown.
                if (ink[i])
                {
                    Object.Destroy(ink[i].mainTexture);
                    Object.Destroy(ink[i]);
                    ink[i] = null;
                }
                if (letters[i])
                {
                    letters[i].gameObject.SetActive(false);
                    Object.Destroy(letters[i].gameObject);
                }
                letters[i] = null;
            }
        }

        public void Dispose()
        {
            if (cam)
            {
                cam.cullingMask = mask;
                cam.clearFlags = clear;
                cam.backgroundColor = background;
            }
            ClearCredits();
            ReleaseBuffer();
            if (overlay)
            {
                overlay.gameObject.SetActive(false);
                Object.Destroy(overlay.gameObject);
            }
            if (second) Object.Destroy(second.gameObject);
            Object.Destroy(blend);
        }
    }
}
