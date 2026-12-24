using System.Collections;
using System.IO;
using System.Linq;
using HasuCampus;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.SceneManagement;
using UnityEngine.TestTools;

/// <summary>
/// The browser's v1 in Unity, in play mode: the minimap (small and whole), walking up to Ginko and talking to her (the
/// prompt, her turning to you, the message window, its last line's buttons, the camera back after), the character
/// menu and walking as Sayaka, and members built near you and freed far away (at Hime's 2nd music hall). Pictures of
/// each in out/, with the HUD drawn over them (its panel into a texture) when CAMPUS_HUD_SHOTS=1 (from Terminal.app).
///   [CAMPUS_HUD_SHOTS=1] node tools/run_unity.mjs -runTests -testPlatform PlayMode -testFilter CampusParityTest \
///     -testResults "$PWD/out/results.xml" -logFile "$PWD/out/unity.log"
/// </summary>
public class CampusParityTest
{
    const int W = 1280, H = 720;
    static RenderTexture ui;

    static void Log(string s) => Debug.Log("CAMPUS " + s);

    /// <summary>The camera's picture with the HUD's over it (UI Toolkit draws premultiplied).</summary>
    static void Shot(Camera cam, string name)
    {
        var rt = new RenderTexture(W, H, 24);
        var was = cam.targetTexture; // (a clip may be recording it: ClipRecorder)
        cam.targetTexture = rt;
        cam.Render();
        cam.targetTexture = was;
        var scene = CampusPictures.Read(rt, W, H);
        rt.Release();
        if (CampusPictures.HudShots) CampusPictures.DrawHud(scene, ui);
        Save(scene, name);
    }

    static void Save(Texture2D scene, string name)
    {
        Directory.CreateDirectory(BundleStore.OutDir);
        var path = Path.Combine(BundleStore.OutDir, name + ".png");
        File.WriteAllBytes(path, scene.EncodeToPNG());
        Object.Destroy(scene);
        Log("wrote " + path);
    }

    static IEnumerator Frames(int n)
    {
        for (int i = 0; i < n; i++) yield return null;
    }

    /// <summary>Wait (up to `seconds` of game time) for a condition.</summary>
    static IEnumerator Until(System.Func<bool> ok, float seconds)
    {
        float t = 0;
        while (!ok() && t < seconds) { yield return null; t += Time.deltaTime; }
    }

    /// <summary>That a part of the HUD is laid out on the screen at least this big (not off its edge, nor squeezed flat).</summary>
    static void OnScreen(CampusHud hud, Rect r, float minW, float minH, string what)
    {
        var screen = hud.ScreenBounds;
        Log($"{what}: {r} on a screen of {screen}");
        Assert.GreaterOrEqual(r.width, minW, $"{what} is too narrow");
        Assert.GreaterOrEqual(r.height, minH, $"{what} is too short");
        Assert.IsTrue(r.xMin >= screen.xMin - 1 && r.yMin >= screen.yMin - 1 && r.xMax <= screen.xMax + 1 && r.yMax <= screen.yMax + 1, $"{what} is off the screen");
    }

    [UnityTest, Timeout(1800000)]
    public IEnumerator TalkMapMenu()
    {
        LogAssert.ignoreFailingMessages = true;
        Time.captureFramerate = 30;
        // (where each talk is up to: npcs.json's, and the per-player files' for walking as Kaho or Sayaka)
        foreach (var cid in new[] { 1031, 1041, 1043 })
        {
            PlayerPrefs.DeleteKey($"campus.talk.{cid}");
            foreach (var me in new[] { 1031, 1032 }) PlayerPrefs.DeleteKey($"campus.talk.{me}.{cid}");
        }
        var camGo = new GameObject("Main Camera") { tag = "MainCamera" };
        camGo.AddComponent<Camera>();
        var boot = new GameObject("Campus").AddComponent<CampusBootstrap>();
        CampusBootstrap.VirtualStick = Vector2.zero;
        yield return null;
        ui = new RenderTexture(W, H, 24);
        if (CampusPictures.HudShots) boot.Hud.Panel.targetTexture = ui;
        float waited = 0;
        while (boot.state == CampusBootstrap.State.Loading && waited < 900) { yield return null; waited += Time.unscaledDeltaTime; }
        Assert.AreEqual(CampusBootstrap.State.Ready, boot.state, "the campus didn't load");
        var hud = boot.Hud;
        var cam = Camera.main;
        Log($"ready after {Time.realtimeSinceStartup:F0} s; font {StoryFont.Source}; talks from {boot.Talks.source}; slots " +
            string.Join(", ", boot.Slots.Select(s => $"{s.data.name} {s.spot:F1}")));

        // the minimap, and the whole map
        yield return Until(() => boot.Members.Count >= 2, 120);
        yield return Frames(20);
        Shot(cam, "unity_minimap");
        hud.ToggleMap();
        yield return Frames(3);
        OnScreen(hud, hud.MapBounds, 600, 600, "the whole map");
        Shot(cam, "unity_map_full");
        hud.ToggleMap();

        // up to Ginko, from her side: the prompt; then the talk
        var ginko = boot.Slots.First(s => s.data.name == "Ginko");
        yield return Until(() => ginko.member != null, 120);
        Assert.NotNull(ginko.member, "Ginko wasn't built near the gate");
        var her = ginko.member.transform;
        var side = her.position + her.right * 2f;
        boot.Player.PlaceAt(side, Quaternion.LookRotation(her.position - side).eulerAngles.y);
        boot.Follow.yaw = boot.Player.transform.eulerAngles.y + 30f;
        yield return Frames(20);
        Assert.AreSame(ginko, boot.Near, "Ginko isn't near enough to talk to");
        Shot(cam, "unity_talk_prompt");
        float pitch = boot.Follow.pitch, distance = boot.Follow.distance;
        var clip = ClipRecorder.Begin("talk-ginko", cam, ui); // (for the PR: CLAUDE.md)
        yield return Frames(30);
        boot.StartTalk();
        Assert.AreSame(ginko, boot.Talking, "the talk didn't start");
        yield return Frames(45);
        var toMe = boot.Player.transform.position - her.position;
        toMe.y = 0;
        float off = Vector3.Angle(her.forward, toMe);
        Log($"talking to Ginko: she faces {off:F1}° off you; {hud.ReaderLink}");
        Assert.Less(off, 15f, "she didn't turn to you");
        OnScreen(hud, hud.WindowBounds, 1000, 200, "the message window");
        Shot(cam, "unity_talk");
        // (a line every 1.5 s, so the clip can be read)
        while (hud.Talking) { int i = hud.LineIndex; hud.Next(); if (hud.LineIndex == i) break; yield return Frames(45); }
        yield return Frames(2);
        Shot(cam, "unity_talk_last");
        boot.EndTalk();
        yield return Frames(30);
        clip.End();
        Assert.IsFalse(hud.Talking);
        Assert.AreEqual(pitch, boot.Follow.pitch, 1e-3f, "the camera's pitch didn't come back");
        Assert.AreEqual(distance, boot.Follow.distance, 1e-3f, "the camera's distance didn't come back");
        boot.StartTalk();
        Log($"Ginko's next talk: {hud.ReaderLink}");
        boot.EndTalk();

        // the character menu; walking as Sayaka
        hud.ToggleMenu();
        yield return Frames(3);
        OnScreen(hud, hud.MenuBounds, 800, 400, "the character menu");
        Shot(cam, "unity_menu");
        hud.ToggleMenu();
        boot.WalkAs(1032);
        yield return Until(() => !boot.Busy, 120);
        Assert.AreEqual(1032, boot.PlayerCid);
        Assert.IsFalse(boot.Slots.Any(s => s.data.cid == 1032), "Sayaka is still among those you meet");
        var kaho = boot.Slots.First(s => s.data.cid == 1031);
        yield return Until(() => kaho.member != null, 120);
        Log($"walking as {boot.Player.name}; built: {string.Join(", ", boot.Members.Select(m => m.name))}");
        boot.Follow.yaw = boot.Player.transform.eulerAngles.y + 150f;
        yield return Frames(20);
        Shot(cam, "unity_as_sayaka");

        // to Hime at the 2nd music hall: the gate's members freed, her built
        var hime = boot.Slots.First(s => s.data.name == "Hime");
        var spot = hime.spot + Quaternion.Euler(0, hime.data.yaw, 0) * Vector3.forward * 2.2f + Vector3.up * 0.1f;
        boot.Player.PlaceAt(spot, Quaternion.LookRotation(hime.spot - spot).eulerAngles.y);
        boot.Follow.yaw = boot.Player.transform.eulerAngles.y + 20f;
        yield return Until(() => hime.member != null && boot.Members.Count == 1, 60);
        Log($"at Hime's: built {string.Join(", ", boot.Members.Select(m => m.name))}");
        Assert.NotNull(hime.member, "Hime wasn't built");
        Assert.IsNull(ginko.member, "Ginko wasn't freed");
        Assert.IsNull(kaho.member, "Kaho wasn't freed");
        yield return Frames(20);
        Shot(cam, "unity_hime");
        CampusBootstrap.VirtualStick = null;
    }

    /// <summary>Take down what the test built, so the next test starts from nothing (as CampusFaceTest does).</summary>
    [UnityTearDown]
    public IEnumerator TearDown()
    {
        ClipRecorder.EndAll();
        Time.captureFramerate = 0;
        CampusBootstrap.VirtualStick = null;
        var boot = Object.FindObjectOfType<CampusBootstrap>();
        if (boot != null) Object.Destroy(boot.gameObject);
        if (Camera.main != null) Object.Destroy(Camera.main.gameObject);
        for (int i = SceneManager.sceneCount - 1; i >= 0; i--)
        {
            var scene = SceneManager.GetSceneAt(i);
            if (scene.path.StartsWith("Assets/school-resources")) yield return SceneManager.UnloadSceneAsync(scene);
        }
        for (int i = 0; i < 5; i++) yield return null;
    }
}
