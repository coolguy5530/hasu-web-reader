using System;
using System.Collections;
using System.IO;
using UnityEngine;

namespace HasuCampus
{
    /// <summary>
    /// A short scripted run of a build, for checking the Mac app (README "Building the Mac app"): with
    /// `-campus-smoke &lt;dir&gt;` on its command line it walks from the gate, goes to the dorm hall and back, plays a
    /// few seconds of The Buds' Otome Anthology on the front block, then quits. Every frame goes to &lt;dir&gt; as a numbered
    /// JPEG at a fixed 30 fps (Time.captureFramerate), which ffmpeg joins; the log says what it did.
    ///   HasuCampus.app/Contents/MacOS/HasuCampus -campus-smoke "$PWD/out/smoke" -logFile "$PWD/out/smoke.log"
    /// </summary>
    public class CampusSmoke : MonoBehaviour
    {
        string dir, error;
        int frames;
        /// <summary>A run that hangs quits anyway after this long (real time).</summary>
        const float Limit = 600;

        static void Log(string s) => Debug.Log("CAMPUS smoke " + s);

        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
        static void Arm()
        {
            var args = Environment.GetCommandLineArgs();
            int i = Array.IndexOf(args, "-campus-smoke");
            if (i < 0 || i + 1 >= args.Length) return;
            var go = new GameObject("Campus smoke");
            DontDestroyOnLoad(go);
            go.AddComponent<CampusSmoke>().dir = Path.GetFullPath(args[i + 1]);
        }

        IEnumerator Start()
        {
            // (only an earlier run's frames go, whatever folder it's given)
            Directory.CreateDirectory(dir);
            foreach (var f in Directory.GetFiles(dir, "?????.jpg")) File.Delete(f);
            Time.captureFramerate = 30;
            Log($"to {dir}; data in {HasuPaths.Project}, {HasuPaths.Checkout}");
            // (a nested coroutine's exception would stop this one too, so a step that fails says so in `error`)
            yield return Run();
            Quit(error == null ? 0 : 1);
        }

        void Update()
        {
            if (Time.realtimeSinceStartup > Limit) { error ??= $"still running after {Limit} s"; Quit(2); }
        }

        void Quit(int code)
        {
            CampusBootstrap.VirtualStick = null;
            if (error != null) Debug.LogError("CAMPUS smoke failed: " + error);
            Log($"done: {frames} frames, exit {code}");
            Application.Quit(code);
        }

        void Fail(string why) => error ??= why;

        IEnumerator Run()
        {
            StartCoroutine(Record());
            CampusBootstrap boot = null;
            for (float t = 0; t < 300; t += Time.unscaledDeltaTime)
            {
                boot ??= FindObjectOfType<CampusBootstrap>();
                if (boot != null && boot.state != CampusBootstrap.State.Loading) break;
                yield return null;
            }
            if (boot == null || boot.state != CampusBootstrap.State.Ready) { Fail($"the walk didn't load ({boot?.state})"); yield break; }
            Log("campus ready");
            yield return Seconds(1);
            Cameras();

            yield return Walk(new Vector2(0, 1), 4);
            yield return boot.GoTo(CampusHallway.Dorm);
            if (!Arrived(boot, CampusHallway.Dorm)) yield break;
            Log("in the dorm hall");
            yield return Walk(new Vector2(0, 1), 3);
            yield return boot.GoTo(CampusBootstrap.Campus);
            if (!Arrived(boot, CampusBootstrap.Campus)) yield break;
            Log("back on the campus");

            var buds = boot.Buds;
            if (buds == null || !Physics.Raycast(new Vector3(1.5f, 3, 9.5f), Vector3.down, out var hit, 8, ~0, QueryTriggerInteraction.Ignore))
            { Fail("no Buds venue or front block"); yield break; }
            boot.Player.PlaceAt(hit.point, 180);
            boot.Follow.yaw = 180;
            yield return Seconds(1);
            if (!boot.Performances.Begin(boot.Performances.VenueHere, buds, 1))
            { Fail("Otome Anthology didn't start: " + boot.Performances.Error); yield break; }
            Log("Otome Anthology started");
            while (buds.Preparing) yield return null;
            // (an error shows only for a while, so it's watched every frame; the song's clock is its audio's, so it must keep
            // up with real time, not game time: with captureFramerate a frame is 1/30 s however long it really takes)
            float began = Time.realtimeSinceStartup, from = boot.Performances.Seconds;
            for (float t = 0; t < 8 && error == null; t += Time.deltaTime)
            {
                if (!string.IsNullOrEmpty(boot.Performances.Error)) Fail(boot.Performances.Error);
                yield return null;
            }
            if (error != null) yield break;
            float real = Time.realtimeSinceStartup - began, song = boot.Performances.Seconds - from;
            if (song < real * 0.8f) { Fail($"the song's clock moved {song:F1} s in {real:F1} s"); yield break; }
            Log($"Otome Anthology moved {song:F1} s in {real:F1} s, at {boot.Performances.Seconds:F1} s");
            boot.Performances.Leave();
            yield return Seconds(1);
        }

        /// <summary>
        /// The cameras and the pipeline as they are, and the main camera drawn once into a texture (as the minimap's is):
        /// beside the screen's frames, whether the view or only its way to the screen is wrong.
        /// </summary>
        void Cameras()
        {
            Log($"pipeline {UnityEngine.Rendering.GraphicsSettings.currentRenderPipeline?.name ?? "built-in"}, quality " +
                $"{QualitySettings.names[QualitySettings.GetQualityLevel()]}, screen {Screen.width}×{Screen.height}, " +
                $"{SystemInfo.graphicsDeviceType}");
            foreach (var c in Camera.allCameras)
                Log($"camera {c.name}{(c == Camera.main ? " (main)" : "")}: depth {c.depth}, rect {c.rect}, target " +
                    $"{(c.targetTexture ? c.targetTexture.name + " " + c.targetTexture.width + "×" + c.targetTexture.height : "screen")}, " +
                    $"clear {c.clearFlags}, mask {c.cullingMask:X}, hdr {c.allowHDR}, msaa {c.allowMSAA}, near {c.nearClipPlane} far " +
                    $"{c.farClipPlane}, at {c.transform.position} {c.transform.eulerAngles}");
            var cam = Camera.main;
            if (cam == null) { Log("no main camera"); return; }
            var rt = new RenderTexture(1280, 720, 24);
            var was = cam.targetTexture;
            cam.targetTexture = rt;
            cam.Render();
            cam.targetTexture = was;
            var t = new Texture2D(1280, 720, TextureFormat.RGBA32, false);
            var active = RenderTexture.active;
            RenderTexture.active = rt;
            t.ReadPixels(new Rect(0, 0, 1280, 720), 0, 0);
            RenderTexture.active = active;
            var path = Path.Combine(Path.GetDirectoryName(dir), "smoke-main-camera.jpg");
            File.WriteAllBytes(path, t.EncodeToJPG(90));
            Log("main camera into a texture: " + path);
            rt.Release();
            Destroy(rt);
            Destroy(t);
        }

        /// <summary>Whether GoTo got there (it returns quietly when busy, not ready or failed).</summary>
        bool Arrived(CampusBootstrap boot, string place)
        {
            if (boot.state == CampusBootstrap.State.Ready && boot.LogicalPlace == place) return true;
            Fail($"didn't get to {place}: {boot.state} in {boot.LogicalPlace}");
            return false;
        }

        static IEnumerator Walk(Vector2 stick, float seconds)
        {
            CampusBootstrap.VirtualStick = stick;
            yield return Seconds(seconds);
            CampusBootstrap.VirtualStick = null;
        }

        /// <summary>Game time (with captureFramerate, a frame is 1/30 s however long it takes).</summary>
        static IEnumerator Seconds(float s)
        {
            for (float t = 0; t < s; t += Time.deltaTime) yield return null;
        }

        /// <summary>
        /// The screen as shown, HUD included, copied on the GPU (CaptureScreenshotAsTexture read the 3D view as black
        /// under URP on Metal: only the HUD came out, 2026-12-26).
        /// </summary>
        IEnumerator Record()
        {
            var end = new WaitForEndOfFrame();
            RenderTexture rt = null;
            Texture2D frame = null;
            while (true)
            {
                yield return end;
                if (rt == null || rt.width != Screen.width || rt.height != Screen.height)
                {
                    if (rt != null) { rt.Release(); Destroy(rt); Destroy(frame); }
                    rt = new RenderTexture(Screen.width, Screen.height, 0, RenderTextureFormat.ARGB32);
                    frame = new Texture2D(Screen.width, Screen.height, TextureFormat.RGBA32, false);
                }
                ScreenCapture.CaptureScreenshotIntoRenderTexture(rt);
                var was = RenderTexture.active;
                RenderTexture.active = rt;
                frame.ReadPixels(new Rect(0, 0, rt.width, rt.height), 0, 0);
                RenderTexture.active = was;
                // (the copy is upside down where the GPU's origin is at the top, as Metal's is)
                if (SystemInfo.graphicsUVStartsAtTop) Flip(frame);
                if (frames % 15 == 0) Magenta(frame, frames);
                File.WriteAllBytes(Path.Combine(dir, $"{frames++:D5}.jpg"), frame.EncodeToJPG(90));
            }
        }

        /// <summary>The most of a frame that may be Unity's error shader's magenta (CampusWalkTest's MaxMagenta).</summary>
        const float MaxMagenta = 0.002f;

        /// <summary>
        /// Fails the run on a frame with Unity's magenta error shader in it (a shader the build left out: the dorm
        /// corridor's built-in Unlit/Texture, 2026-12-26), as the play-mode tests check their pictures.
        /// </summary>
        void Magenta(Texture2D t, int index)
        {
            var px = t.GetPixels32();
            int n = 0;
            foreach (var c in px) if (c.r > 230 && c.g < 30 && c.b > 230) n++;
            float share = (float)n / px.Length;
            if (share > MaxMagenta) Fail($"frame {index:D5} is {share:P1} magenta (a shader missing from the build)");
        }

        static void Flip(Texture2D t)
        {
            var px = t.GetPixels32();
            int w = t.width, h = t.height;
            for (int y = 0; y < h / 2; y++)
                for (int x = 0; x < w; x++)
                    (px[y * w + x], px[(h - 1 - y) * w + x]) = (px[(h - 1 - y) * w + x], px[y * w + x]);
            t.SetPixels32(px);
        }
    }
}
