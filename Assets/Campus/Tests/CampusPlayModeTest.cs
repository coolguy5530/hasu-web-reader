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
        yield return TearDownMore();
    }
}
