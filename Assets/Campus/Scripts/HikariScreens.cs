using System;
using System.IO;
using System.Linq;
using UnityEngine;
using UnityEngine.Rendering;
using static UnityEngine.Mathf;
using Object = UnityEngine.Object;

namespace HasuCampus
{
    /// <summary>Optional local clips, each a folder of 24 fps JPEGs. Sample them at the
    /// music cursor, including when frames are skipped or the test jumps between cues.
    /// No second audio stream, playback clock or platform-specific video shader.</summary>
    sealed class HikariScreens : IDisposable
    {
        // Local soundtrack seconds. The opening screens overlap the gold wave.
        // Later the credits give each of 25 pictures about 5.25 s on its own.
        const float Rise = 70, GroupEnd = 115, Solo = 127.5f, Interval = 5.25f;
        const int Fps = 24;
        readonly Camera cam;
        readonly Transform root;
        readonly string[][] clips, stage;
        readonly Panel[] panels;
        readonly Texture2D border;
        readonly Material frame;

        public HikariScreens(Transform parent, Camera cam, Shader shader, string directory)
        {
            this.cam = cam;
            root = parent;
            if (!Directory.Exists(directory)) return;
            try
            {
                var dirs = Directory.GetDirectories(directory).OrderBy(d => d, StringComparer.Ordinal).ToArray();
                string[][] Read(bool performance) => dirs
                    .Where(d => Path.GetFileName(d).StartsWith("stage-", StringComparison.Ordinal) == performance)
                    .Select(d => Directory.GetFiles(d, "*.jpg").OrderBy(f => f, StringComparer.Ordinal).ToArray())
                    .Where(files => files.Length > 0).ToArray();
                clips = Read(false);
                stage = Read(true);
            }
            catch (Exception e) when (e is IOException || e is UnauthorizedAccessException)
            {
                Debug.LogWarning("[campus] Cannot open the Hikari screens folder: " + e.Message);
                return;
            }
            if (clips.Length == 0) return;
            border = Border();
            frame = new Material(shader) { mainTexture = border, renderQueue = (int)RenderQueue.Transparent + 10 };
            frame.SetFloat("_Surface", 1);
            frame.SetFloat("_SrcBlend", (float)BlendMode.SrcAlpha);
            frame.SetFloat("_DstBlend", (float)BlendMode.OneMinusSrcAlpha);
            frame.SetFloat("_ZWrite", 0);
            panels = new Panel[Min(3, clips.Length + (stage.Length > 0 ? 1 : 0))];
            for (int i = 0; i < panels.Length; i++) panels[i] = new Panel(parent, frame, shader);
        }

        public void Draw(float t)
        {
            if (panels == null) return;
            bool solo = t >= Solo;
            if (t < Rise || (!solo && t >= GroupEnd) || t >= Solo + 25 * Interval)
            {
                foreach (var panel in panels) panel.Hide();
                return;
            }
            for (int i = 0; i < panels.Length; i++)
            {
                var panel = panels[i];
                if (solo && i > 0) { panel.Hide(); continue; }
                float side = solo ? -1 : i - (panels.Length - 1) * 0.5f;
                float span = solo ? Interval : 5;
                float elapsed = solo ? t - Solo : t - Rise - Abs(side) * 0.45f;
                if (elapsed < 0) { panel.Hide(); continue; }
                int shot = FloorToInt(elapsed / span);
                float age = elapsed - shot * span;
                float remaining = solo ? span - age : Min(span - age, GroupEnd - t);
                float visibility = SmoothStep(0, 1, Min(age, remaining) / 0.48f);
                if (visibility <= 0) { panel.Hide(); continue; }
                bool center = !solo && i == 1 && stage.Length > 0;
                int index = solo ? shot : shot * 3 + i;
                var files = center ? stage[shot % stage.Length] : clips[index % clips.Length];
                int frameIndex = FloorToInt((age - (span - (float)files.Length / Fps) * 0.5f) * Fps);
                if (!panel.Display(files[Clamp(frameIndex, 0, files.Length - 1)])) continue;

                // Arrange in perspective above the deck. Limit the width on a tall screen
                // and let each frame float at its own depth and angle as the camera orbits.
                // Keep both upper corners free for the song title and Leave button.
                float x = 0.5f + side * (solo ? 0.27f : 0.295f);
                float y = (solo ? 0.64f : 0.785f - 0.125f * Abs(side)) + 0.017f * Sin(age * 0.85f + i);
                float depth = Vector3.Distance(cam.transform.position, root.position) + 3 + Cos(age * 0.6f);
                var pos = cam.ViewportToWorldPoint(new Vector3(x, y + (1 - visibility) * 0.09f, depth));
                var angle = Quaternion.Euler(4, side * 13, 3 * Sin(age * 0.7f + side) - side * 3);
                panel.Screen.SetPositionAndRotation(pos, cam.transform.rotation * angle);
                float size = solo ? 0.31f : 0.24f;
                float height = 2 * depth * Tan(cam.fieldOfView * Deg2Rad * 0.5f) * size;
                height *= Min(1, cam.aspect / panel.Aspect) * visibility;
                panel.Screen.localScale = new Vector3(height * panel.Aspect, height, 1);
            }
        }

        static Texture2D Border()
        {
            var texture = new Texture2D(512, 288, TextureFormat.RGBA32, true);
            for (int y = 0; y < texture.height; y++)
            for (int x = 0; x < texture.width; x++)
            {
                float d = Min(Min(x, 511 - x) * 0.5625f, Min(y, 287 - y));
                float line = Clamp01(2.5f - Abs(d - 16)) + Clamp01(1.6f - Abs(d - 11));
                float glow = 0.8f * Exp(-Abs(d - 16) * 0.24f);
                texture.SetPixel(x, y, new Color(1, 0.77f + 0.22f * line, 0.32f + 0.53f * line, Clamp01(glow + line)));
            }
            texture.Apply(true, true);
            return texture;
        }

        sealed class Panel
        {
            public readonly Transform Screen;
            public float Aspect => (float)picture.width / picture.height;
            readonly Texture2D picture = new Texture2D(2, 2, TextureFormat.RGB24, false);
            readonly Material image;
            string path, skipped;

            public Panel(Transform parent, Material frame, Shader shader)
            {
                image = new Material(shader) { mainTexture = picture, renderQueue = (int)RenderQueue.Transparent + 9 };
                Screen = Quad("Floating screen", parent, image);
                var rim = Quad("Frame", Screen, frame);
                rim.localScale = new Vector3(1.125f, 1.125f, 1);
                rim.localPosition = Vector3.back * 0.01f;
                Hide();
            }

            static Transform Quad(string name, Transform parent, Material mat)
            {
                var go = GameObject.CreatePrimitive(PrimitiveType.Quad);
                go.name = name;
                go.layer = HikariField.Layer;
                go.transform.SetParent(parent, false);
                go.GetComponent<Collider>().enabled = false;
                var renderer = go.GetComponent<MeshRenderer>();
                renderer.shadowCastingMode = ShadowCastingMode.Off;
                renderer.sharedMaterial = mat;
                return go.transform;
            }

            public void Hide() => Screen.gameObject.SetActive(false);

            public bool Display(string file)
            {
                if (file != path)
                {
                    if (skipped != null && Path.GetDirectoryName(file) == skipped) { Hide(); return false; }
                    try
                    {
                        if (!picture.LoadImage(File.ReadAllBytes(file))) throw new IOException("Invalid image");
                        path = file;
                    }
                    catch (Exception e) when (e is IOException || e is UnauthorizedAccessException)
                    {
                        Debug.LogWarning("[campus] Skipping a Hikari screen: " + e.Message);
                        skipped = Path.GetDirectoryName(file);
                        Hide();
                        return false;
                    }
                }
                Screen.gameObject.SetActive(true);
                return true;
            }

            public void Release()
            {
                Object.Destroy(picture);
                Object.Destroy(image);
            }
        }

        public void Dispose()
        {
            if (panels == null) return;
            foreach (var panel in panels) panel.Release();
            Object.Destroy(frame);
            Object.Destroy(border);
        }
    }
}
