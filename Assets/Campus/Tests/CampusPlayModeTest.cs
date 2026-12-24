using System.Collections;
using System.IO;
using HasuCampus;
using UnityEngine;
using UnityEngine.TestTools;

public abstract class CampusPlayModeTest
{
    protected static void Shot(Camera cam, string name, int w = 960, int h = 720, System.Action<Texture2D> check = null)
    {
        var rt = new RenderTexture(w, h, 24);
        var was = cam.targetTexture; // (a clip may be recording it: ClipRecorder)
        cam.targetTexture = rt;
        cam.Render();
        RenderTexture.active = rt;
        var tex = new Texture2D(w, h, TextureFormat.RGB24, false);
        tex.ReadPixels(new Rect(0, 0, w, h), 0, 0);
        tex.Apply();
        RenderTexture.active = null;
        cam.targetTexture = was;
        Directory.CreateDirectory(BundleStore.OutDir);
        var path = Path.Combine(BundleStore.OutDir, name + ".png");
        try
        {
            File.WriteAllBytes(path, tex.EncodeToPNG());
            check?.Invoke(tex);
        }
        finally
        {
            rt.Release();
            Object.Destroy(rt);
            Object.Destroy(tex);
        }
        Debug.Log("CAMPUS wrote " + path);
    }

    /// <summary>
    /// Take down what the test built, so a test after it in the same run starts clean (members left standing fired their
    /// motions' AnimationEvents into the next test). The bundles stay loaded: MagicaCloth doesn't recover after
    /// AssetBundle.UnloadAllAssetBundles, and BundleStore loads each once.
    /// </summary>
    [UnityTearDown]
    public IEnumerator TearDown()
    {
        ClipRecorder.EndAll();
        CampusBootstrap.VirtualStick = null;
        CampusBootstrap.VirtualRun = false;
        Time.timeScale = 1;
        Time.captureFramerate = 0;
        var boot = Object.FindObjectOfType<CampusBootstrap>();
        if (boot != null) Object.Destroy(boot.gameObject);
        if (Camera.main != null) Object.Destroy(Camera.main.gameObject);
        // CampusBootstrap.OnDestroy unloads its place and destroys the members.
        for (int i = 0; i < 5; i++) yield return null;
    }
}
