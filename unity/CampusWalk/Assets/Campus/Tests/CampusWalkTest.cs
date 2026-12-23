using System.Collections;
using System.IO;
using System.Linq;
using HasuCampus;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.TestTools;

/// <summary>
/// The campus walk in play mode, driven by a scripted stick (CampusBootstrap.VirtualStick): it loads, she walks and
/// runs on the game's root motion, the hedge stops her, the members stand where the data puts them; pictures of each.
///   Unity -batchmode -projectPath unity/CampusWalk -runTests -testPlatform PlayMode -testFilter CampusWalkTest \
///     -testResults out/results.xml -logFile out/unity.log
/// </summary>
public class CampusWalkTest
{
    static void Log(string s) => Debug.Log("CAMPUS " + s);

    static void Shot(Camera cam, string name)
    {
        var rt = new RenderTexture(1280, 720, 24);
        cam.targetTexture = rt;
        cam.Render();
        RenderTexture.active = rt;
        var tex = new Texture2D(1280, 720, TextureFormat.RGB24, false);
        tex.ReadPixels(new Rect(0, 0, 1280, 720), 0, 0);
        tex.Apply();
        RenderTexture.active = null;
        cam.targetTexture = null;
        Directory.CreateDirectory(BundleStore.OutDir);
        var path = Path.Combine(BundleStore.OutDir, name + ".png");
        File.WriteAllBytes(path, tex.EncodeToPNG());
        Log("wrote " + path);
    }

    static IEnumerator Hold(Vector2 stick, bool run, float seconds, CampusMember p, string label)
    {
        CampusBootstrap.VirtualStick = stick;
        CampusBootstrap.VirtualRun = run;
        var from = p.transform.position;
        float maxLead = 0, t = 0;
        var hips = p.Animator.GetBoneTransform(HumanBodyBones.Hips);
        while (t < seconds)
        {
            yield return null;
            t += Time.deltaTime;
            if (hips) maxLead = Mathf.Max(maxLead, Mathf.Abs(Vector3.Dot(hips.position - p.transform.position, p.transform.forward)));
        }
        var moved = p.transform.position - from;
        Log($"{label}: moved {new Vector2(moved.x, moved.z).magnitude:F2} m in {seconds} s (to {p.transform.position:F2}), " +
            $"walk speed {p.WalkSpeed:F2} m/s, run speed {p.RunSpeed:F2} m/s, hips ahead of her at most {maxLead:F2} m");
    }

    [UnityTest, Timeout(1800000)]
    public IEnumerator Walk()
    {
        LogAssert.ignoreFailingMessages = true;
        Time.captureFramerate = 30;
        var camGo = new GameObject("Main Camera") { tag = "MainCamera" };
        camGo.AddComponent<Camera>();
        var boot = new GameObject("Campus").AddComponent<CampusBootstrap>();
        float waited = 0;
        while (boot.state == CampusBootstrap.State.Loading && waited < 900) { yield return null; waited += Time.unscaledDeltaTime; }
        Assert.AreEqual(CampusBootstrap.State.Ready, boot.state, "the campus didn't load");
        var p = boot.Player;
        Log($"ready after {Time.realtimeSinceStartup:F0} s: her at {p.transform.position:F2}; members: " +
            string.Join(", ", boot.Members.Select(m => $"{m.name} {m.transform.position:F1}")));
        var cam = Camera.main;
        for (int i = 0; i < 30; i++) yield return null;
        foreach (var r in Object.FindObjectsOfType<Renderer>(true))
            foreach (var m in r.sharedMaterials)
                if (m != null && m.shader != null && m.shader.name.Contains("SkyDome"))
                    Log($"sky {r.name}: shader={m.shader.name} supported={m.shader.isSupported} passes={m.passCount} " +
                        $"localKw=[{string.Join(",", m.shaderKeywords)}] globalKw=[{string.Join(",", Shader.enabledGlobalKeywords.Select(k => k.name))}]");
        Shot(cam, "unity_start");

        yield return Hold(new Vector2(0, 1), false, 4f, p, "walk forward");
        Shot(cam, "unity_walk");
        yield return Hold(new Vector2(0, 1), true, 3f, p, "run forward");
        boot.Follow.yaw = p.transform.eulerAngles.y + 120f;
        for (int i = 0; i < 3; i++) yield return null;
        Shot(cam, "unity_run_side");
        yield return Hold(Vector2.zero, false, 1.5f, p, "stop");

        // into the hedge down the middle of the gate road (her +x from the start): she should stop beside it
        p.PlaceAt(new Vector3(-4f, p.transform.position.y, 30f), 180f);
        boot.Follow.yaw = 180f;
        yield return Hold(new Vector2(-1, 0), true, 3f, p, "run into the hedge");

        // the members: in front of Ginko at the gate
        var ginko = boot.Members.FirstOrDefault(m => m.name == "Ginko");
        if (ginko)
        {
            var spot = ginko.transform.position + ginko.transform.forward * 2.2f;
            p.PlaceAt(spot, ginko.transform.eulerAngles.y + 180f);
            boot.Follow.yaw = p.transform.eulerAngles.y + 25f;
            boot.Follow.pitch = 6f;
            boot.Follow.distance = 2.6f;
            CampusBootstrap.VirtualStick = Vector2.zero;
            for (int i = 0; i < 40; i++) yield return null;
            Shot(cam, "unity_ginko");
        }
        CampusBootstrap.VirtualStick = null;
    }
}
