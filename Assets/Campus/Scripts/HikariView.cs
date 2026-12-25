using System;
using UnityEngine;
using UnityEngine.Rendering;
using Object = UnityEngine.Object;

namespace HasuCampus
{
    /// <summary>Both views share the same lens and transform. Only the dissolve needs
    /// two draws. Render the field offscreen and composite it before the walk's HUD.</summary>
    sealed class HikariView : IDisposable
    {
        const int Field = 1 << HikariField.Layer;
        static readonly Color Night = new Color(0.016f, 0.029f, 0.109f);
        readonly Camera cam, second;
        readonly int mask;
        readonly CameraClearFlags clear;
        readonly Color background;
        readonly GameObject screen;
        readonly Material blend;
        RenderTexture buffer;

        public HikariView(Camera camera, Shader shader)
        {
            cam = camera;
            mask = cam.cullingMask;
            clear = cam.clearFlags;
            background = cam.backgroundColor;
            second = new GameObject("Hikari dissolve").AddComponent<Camera>();
            second.enabled = false;
            screen = GameObject.CreatePrimitive(PrimitiveType.Quad);
            screen.name = "Hikari view";
            screen.GetComponent<Collider>().enabled = false;
            screen.transform.SetParent(cam.transform, false);
            screen.SetActive(false);
            blend = new Material(shader) { renderQueue = (int)RenderQueue.Overlay };
            blend.SetFloat("_Surface", 1);
            blend.SetFloat("_SrcBlend", (float)BlendMode.SrcAlpha);
            blend.SetFloat("_DstBlend", (float)BlendMode.OneMinusSrcAlpha);
            blend.SetFloat("_ZWrite", 0);
            blend.SetFloat("_Cull", 0);
            var renderer = screen.GetComponent<MeshRenderer>();
            renderer.shadowCastingMode = ShadowCastingMode.Off;
            renderer.sharedMaterial = blend;
        }

        public void Draw(float amount)
        {
            cam.cullingMask = amount >= 1 ? Field : mask & ~Field;
            cam.clearFlags = amount >= 1 ? CameraClearFlags.SolidColor : clear;
            cam.backgroundColor = amount >= 1 ? Night : background;
            bool fading = amount > 0 && amount < 1;
            screen.SetActive(fading);
            if (!fading)
            {
                ReleaseBuffer();
                return;
            }

            int w = Mathf.Max(1, cam.pixelWidth), h = Mathf.Max(1, cam.pixelHeight);
            if (!buffer || w != buffer.width || h != buffer.height)
            {
                ReleaseBuffer();
                buffer = RenderTexture.GetTemporary(w, h, 24);
                blend.mainTexture = buffer;
            }
            second.CopyFrom(cam);
            second.transform.SetPositionAndRotation(cam.transform.position, cam.transform.rotation);
            second.cullingMask = Field;
            second.clearFlags = CameraClearFlags.SolidColor;
            second.backgroundColor = Night;
            second.targetTexture = buffer;
            second.Render();

            float z = cam.nearClipPlane * 2;
            float height = 2 * z * Mathf.Tan(cam.fieldOfView * Mathf.Deg2Rad * 0.5f);
            screen.transform.localPosition = Vector3.forward * z;
            screen.transform.localScale = new Vector3(height * cam.aspect, height, 1);
            blend.color = new Color(1, 1, 1, amount);
        }

        void ReleaseBuffer()
        {
            if (!buffer) return;
            if (second) second.targetTexture = null;
            blend.mainTexture = null;
            RenderTexture.ReleaseTemporary(buffer);
            buffer = null;
        }

        public void Dispose()
        {
            if (cam)
            {
                cam.cullingMask = mask;
                cam.clearFlags = clear;
                cam.backgroundColor = background;
            }
            ReleaseBuffer();
            if (screen)
            {
                screen.SetActive(false);
                Object.Destroy(screen);
            }
            if (second) Object.Destroy(second.gameObject);
            Object.Destroy(blend);
        }
    }
}
