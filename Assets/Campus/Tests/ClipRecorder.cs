using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using HasuCampus;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.SceneManagement;

/// <summary>
/// A clip for a PR (CLAUDE.md: PRs show the change on video): every frame a camera draws, as numbered JPEGs in
/// out/clips/&lt;name&gt;/, which tools/make_clip.py joins into out/clips/&lt;name&gt;.mp4. The test sets
/// Time.captureFramerate (30), so a clip runs at game speed however slowly the run goes.
///
/// While it records, the camera draws into a texture of its own, so what it draws itself comes along (the rooms' menu
/// is a canvas on that camera). Each frame is read as soon as the camera has drawn it (URP's endCameraRendering), so
/// a frame the camera drew elsewhere (a test's picture borrowing it) isn't in the clip, nor one drawn while `pause` says
/// so (a place loading). With CAMPUS_HUD_SHOTS=1 the HUD's panel (CampusPictures.DrawHud) is drawn over each frame.
///   var clip = ClipRecorder.Begin("walk", cam);  ...  clip.End();
/// A test's teardown calls EndAll, so a clip a failed assert left running is closed.
/// </summary>
public class ClipRecorder : MonoBehaviour
{
    const int W = 1280, H = 720;
    static readonly List<ClipRecorder> Running = new List<ClipRecorder>();
    Camera cam;
    RenderTexture rt, before;
    RenderTexture hud;
    Texture2D frame;
    string dir;
    int frames;
    System.Func<bool> pause;

    /// <summary>
    /// Start recording a camera; hud is the HUD panel's texture to draw over it (only with CAMPUS_HUD_SHOTS=1); pause, if
    /// given, leaves out frames while it's true.
    /// </summary>
    public static ClipRecorder Begin(string name, Camera cam, RenderTexture hud = null, System.Func<bool> pause = null)
    {
        var dir = Path.Combine(BundleStore.OutDir, "clips", name);
        if (Directory.Exists(dir)) Directory.Delete(dir, true);
        Directory.CreateDirectory(dir);
        var go = new GameObject("Clip " + name);
        // (in the camera's scene: the active one is the place's, which goes when she changes place)
        SceneManager.MoveGameObjectToScene(go, cam.gameObject.scene);
        var r = go.AddComponent<ClipRecorder>();
        r.cam = cam;
        r.dir = dir;
        r.hud = CampusPictures.HudShots ? hud : null;
        r.pause = pause;
        r.rt = new RenderTexture(W, H, 24);
        r.frame = new Texture2D(W, H, TextureFormat.RGBA32, false);
        r.before = cam.targetTexture;
        cam.targetTexture = r.rt;
        RenderPipelineManager.endCameraRendering += r.Drawn;
        Running.Add(r);
        return r;
    }

    void Drawn(ScriptableRenderContext context, Camera c)
    {
        // (a stacked camera draws into the same picture after it: CameraStack)
        if (c != CameraStack.Last(cam) || cam.targetTexture != rt || (pause?.Invoke() ?? false)) return;
        CampusPictures.Read(rt, frame);
        if (hud != null) CampusPictures.DrawHud(frame, hud);
        File.WriteAllBytes(Path.Combine(dir, $"{frames++:D5}.jpg"), frame.EncodeToJPG(92));
    }

    /// <summary>Stop recording: the camera draws where it did before. Returns the frames' folder.</summary>
    public string End()
    {
        if (!Running.Remove(this)) return dir;
        RenderPipelineManager.endCameraRendering -= Drawn;
        if (cam != null && cam.targetTexture == rt) cam.targetTexture = before;
        rt.Release();
        Destroy(rt);
        Destroy(frame);
        Destroy(gameObject);
        Debug.Log($"CAMPUS clip {Path.GetFileName(dir)}: {frames} frames ({frames / 30f:F1} s at 30 fps) in {dir}");
        return dir;
    }

    /// <summary>End every clip still running (a test's teardown: an assert that failed mid-clip left it going).</summary>
    public static void EndAll()
    {
        foreach (var r in Running.ToArray()) r.End();
    }
}

/// <summary>What the tests' pictures and clips share: reading a render texture, and drawing the HUD over a picture.</summary>
public static class CampusPictures
{
    /// <summary>
    /// Whether pictures and clips include the HUD (CAMPUS_HUD_SHOTS=1). Its shaders (UI Toolkit's, the SDF text) compile
    /// only outside a Claude session (the Metal compiler can't write its cache there): warm it with tools/warm_metal.mjs from
    /// Terminal.app. Drawing them uncompiled draws the error shader, then crashed Metal (2026-12-22).
    /// </summary>
    public static bool HudShots => System.Environment.GetEnvironmentVariable("CAMPUS_HUD_SHOTS") == "1";

    /// <summary>A render texture's pixels, into a new texture (the caller destroys it).</summary>
    public static Texture2D Read(RenderTexture rt, int w, int h)
    {
        var tex = new Texture2D(w, h, TextureFormat.RGBA32, false);
        Read(rt, tex);
        return tex;
    }

    /// <summary>A render texture's pixels, into a texture of its size (its CPU copy: no upload).</summary>
    public static void Read(RenderTexture rt, Texture2D into)
    {
        var was = RenderTexture.active;
        RenderTexture.active = rt;
        into.ReadPixels(new Rect(0, 0, into.width, into.height), 0, 0, false);
        RenderTexture.active = was;
    }

    static MethodInfo updatePanels, repaintPanels;
    static Texture2D over;

    /// <summary>
    /// A picture from a camera into out/&lt;name&gt;.png: it renders into a texture of its own and puts the camera's target
    /// back, so a clip recording that camera isn't cut off; check gets the picture's pixels before it's freed.
    /// </summary>
    public static void Shot(Camera cam, string name, int w, int h, RenderTexture hud = null, System.Action<Texture2D> check = null)
    {
        var rt = new RenderTexture(w, h, 24);
        var was = cam.targetTexture; // (a clip may be recording it: ClipRecorder)
        cam.targetTexture = rt;
        try
        {
            cam.Render();
            Save(name, rt, hud, check);
        }
        finally
        {
            cam.targetTexture = was; // (first: Unity logs an error releasing a texture a camera still targets)
            rt.Release();
            Object.Destroy(rt);
        }
    }

    /// <summary>
    /// A picture from the follow camera with the walk's UI over it: it draws into a texture of its own over `frames`
    /// frames of its own (the canvas laid out for it first), instead of one cam.Render().
    /// </summary>
    public static IEnumerator ShotOverFrames(Camera cam, string name, int w, int h, int frames, RenderTexture hud = null, System.Action<Texture2D> check = null)
    {
        var rt = new RenderTexture(w, h, 24);
        var was = cam.targetTexture; // (a clip may be recording it: ClipRecorder)
        cam.targetTexture = rt;
        try
        {
            for (int i = 0; i < frames; i++) yield return null;
            Save(name, rt, hud, check);
        }
        finally
        {
            cam.targetTexture = was; // (first: Unity logs an error releasing a texture a camera still targets)
            rt.Release();
            Object.Destroy(rt);
        }
    }

    /// <summary>Read a render texture, draw the HUD over it if there is one, write out/&lt;name&gt;.png and run check.</summary>
    static void Save(string name, RenderTexture rt, RenderTexture hud, System.Action<Texture2D> check)
    {
        var tex = Read(rt, rt.width, rt.height);
        try
        {
            if (hud != null && HudShots) DrawHud(tex, hud);
            Directory.CreateDirectory(BundleStore.OutDir);
            var path = Path.Combine(BundleStore.OutDir, name + ".png");
            File.WriteAllBytes(path, tex.EncodeToPNG());
            check?.Invoke(tex);
            Debug.Log("CAMPUS wrote " + path);
        }
        finally { Object.Destroy(tex); }
    }

    /// <summary>
    /// The HUD's panel (drawn into its texture, PanelSettings.targetTexture) over a picture of the same size, on the
    /// picture's CPU copy (EncodeToPNG / EncodeToJPG read that). Batch mode draws no panels on its own, so they're laid
    /// out and drawn now; UI Toolkit draws premultiplied.
    /// </summary>
    public static void DrawHud(Texture2D scene, RenderTexture ui)
    {
        if (updatePanels == null)
        {
            var runtime = typeof(UnityEngine.UIElements.PanelSettings).Assembly.GetType("UnityEngine.UIElements.UIElementsRuntimeUtility");
            updatePanels = runtime.GetMethod("UpdateRuntimePanels");
            repaintPanels = runtime.GetMethod("RepaintOffscreenPanels");
        }
        updatePanels.Invoke(null, null);
        repaintPanels.Invoke(null, null);
        if (over == null || over.width != scene.width || over.height != scene.height)
        {
            if (over != null) Object.Destroy(over);
            over = new Texture2D(scene.width, scene.height, TextureFormat.RGBA32, false);
        }
        Read(ui, over);
        var a = scene.GetPixels32();
        var b = over.GetPixels32();
        for (int i = 0; i < a.Length; i++)
        {
            float k = 1 - b[i].a / 255f;
            a[i] = new Color32((byte)Mathf.Min(255, b[i].r + a[i].r * k), (byte)Mathf.Min(255, b[i].g + a[i].g * k), (byte)Mathf.Min(255, b[i].b + a[i].b * k), 255);
        }
        scene.SetPixels32(a);
    }
}
