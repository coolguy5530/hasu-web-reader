using System.Collections;
using HasuCampus;
using UnityEngine;
using UnityEngine.TestTools;

public abstract class CampusPlayModeTest
{
    /// <summary>
    /// A picture from a camera into out/&lt;name&gt;.png (CampusPictures.Shot: it puts the camera's target back, so a
    /// clip recording it isn't cut off, and check gets the picture's pixels before it's freed).
    /// </summary>
    protected static void Shot(Camera cam, string name, int w = 960, int h = 720, System.Action<Texture2D> check = null)
        => CampusPictures.Shot(cam, name, w, h, null, check);

    /// <summary>
    /// What a test tears down besides the walk: its own cameras, scenes, bundles. Called last, after the frames below
    /// have let CampusBootstrap.OnDestroy unload its place and destroy the members.
    /// </summary>
    protected virtual IEnumerator TearDownMore() { yield break; }

    /// <summary>The keys a test presses (a game's KeyDown reads them), for one frame each with Press.</summary>
    protected readonly System.Collections.Generic.HashSet<KeyCode> down = new System.Collections.Generic.HashSet<KeyCode>();

    protected IEnumerator Press(KeyCode k)
    {
        down.Add(k);
        yield return null;
        down.Remove(k);
    }

    /// <summary>Frames until `done`, at most `frames`; asserts it came (`what`).</summary>
    protected static IEnumerator Until(System.Func<bool> done, int frames, string what)
    {
        for (int i = 0; i < frames && !done(); i++) yield return null;
        NUnit.Framework.Assert.IsTrue(done(), what);
    }

    /// <summary>
    /// The HUD's panel drawn into a texture of its own for the pictures and clips (only with CAMPUS_HUD_SHOTS=1: its
    /// shaders need the Metal cache warm), or null; the teardown lets it go.
    /// </summary>
    RenderTexture panelTexture;
    /// <summary>The user's own tip flags, as they were before a test forgot them (restored at teardown).</summary>
    readonly System.Collections.Generic.Dictionary<string, int?> tipsWere = new System.Collections.Generic.Dictionary<string, int?>();

    /// <summary>The minigame's tips shown again for the test's clip; the user's own flags come back at teardown.</summary>
    protected void ForgetTips(params string[] ids)
    {
        foreach (var id in ids)
        {
            string key = MinigameHud.TipPref(id);
            if (!tipsWere.ContainsKey(id)) tipsWere[id] = PlayerPrefs.HasKey(key) ? PlayerPrefs.GetInt(key) : (int?)null;
        }
        MinigameHud.ForgetTips(ids);
    }

    protected RenderTexture HudShots(CampusBootstrap boot)
    {
        if (CampusPictures.HudShots && panelTexture == null) boot.Hud.Panel.targetTexture = panelTexture = new RenderTexture(1280, 720, 24);
        return panelTexture;
    }

    /// <summary>A 1280 × 720 picture that must show something drawn: not mostly dark, not the error shader's magenta.</summary>
    protected static void Drawn(Camera cam, string name, RenderTexture hud = null) => CampusPictures.Shot(cam, name, 1280, 720, hud, image =>
    {
        int lit = 0, magenta = 0;
        foreach (var p in image.GetPixels32())
        {
            if (p.r + p.g + p.b > 90) lit++;
            if (p.r > 200 && p.g < 60 && p.b > 200) magenta++;
        }
        NUnit.Framework.Assert.Greater(lit, image.width * image.height / 5, name + " is mostly dark");
        NUnit.Framework.Assert.Less(magenta, image.width * image.height / 20, name + " draws the error shader");
    });

    /// <summary>
    /// Take down what the test built, so a test after it in the same run starts clean (members left standing fired their
    /// motions' AnimationEvents into the next test). The bundles stay loaded: MagicaCloth doesn't recover after
    /// AssetBundle.UnloadAllAssetBundles, and BundleStore loads each once (a test that unloads them says so in
    /// TearDownMore, whatever this comment says).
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
        if (panelTexture != null) { panelTexture.Release(); Object.Destroy(panelTexture); panelTexture = null; }
        foreach (var kv in tipsWere)
        {
            if (kv.Value is int v) PlayerPrefs.SetInt(MinigameHud.TipPref(kv.Key), v);
            else PlayerPrefs.DeleteKey(MinigameHud.TipPref(kv.Key));
        }
        if (tipsWere.Count > 0) PlayerPrefs.Save();
        tipsWere.Clear();
        yield return TearDownMore();
    }
}
