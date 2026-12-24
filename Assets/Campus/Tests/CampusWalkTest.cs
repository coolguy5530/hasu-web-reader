using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using HasuCampus;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.TestTools;

/// <summary>
/// The campus walk in play mode, driven by a scripted stick (CampusBootstrap.VirtualStick): it loads, she walks and
/// runs on the game's walk and run loops, the hedge stops her, the members stand where the data puts them; pictures of each.
/// Fails if the sky isn't drawn with the game's own shader or the first picture has the error shader's magenta in it.
///   node tools/run_unity.mjs -runTests -testPlatform PlayMode -testFilter CampusWalkTest \
///     -testResults "$PWD/out/results.xml" -logFile "$PWD/out/unity.log"
/// </summary>
public class CampusWalkTest
{
    static void Log(string s) => Debug.Log("CAMPUS " + s);

    /// <summary>The most of a picture that may be magenta (255, 0, 255 within 25): Unity's error shader draws it.</summary>
    const float MaxMagenta = 0.002f;
    /// <summary>The most of a picture one colour may cover: more, and nothing was drawn (all black, all magenta).</summary>
    const float MaxOneColour = 0.95f;

    /// <summary>
    /// A picture from the camera into out/; returns the share of its pixels that are Unity's magenta error shader, and
    /// the share its commonest colour covers.
    /// </summary>
    static (float magenta, float oneColour) Shot(Camera cam, string name)
    {
        var rt = new RenderTexture(1280, 720, 24);
        var was = cam.targetTexture; // (a clip may be recording it: ClipRecorder)
        cam.targetTexture = rt;
        cam.Render();
        RenderTexture.active = rt;
        var tex = new Texture2D(1280, 720, TextureFormat.RGB24, false);
        tex.ReadPixels(new Rect(0, 0, 1280, 720), 0, 0);
        tex.Apply();
        RenderTexture.active = null;
        cam.targetTexture = was;
        rt.Release();
        Object.Destroy(rt);
        Directory.CreateDirectory(BundleStore.OutDir);
        var path = Path.Combine(BundleStore.OutDir, name + ".png");
        File.WriteAllBytes(path, tex.EncodeToPNG());
        var pixels = tex.GetPixels32();
        float magenta = (float)pixels.Count(c => c.r > 230 && c.g < 30 && c.b > 230) / pixels.Length;
        float oneColour = (float)pixels.GroupBy(c => (c.r << 16) | (c.g << 8) | c.b).Max(g => g.Count()) / pixels.Length;
        Log($"wrote {path} ({magenta:P2} magenta, {oneColour:P2} one colour)");
        Object.Destroy(tex);
        return (magenta, oneColour);
    }

    /// <summary>
    /// Whether this run's Metal compiler couldn't write its cache (from a Claude session before one Terminal.app run has
    /// warmed it, README "Checking it"): then shaders not compiled yet, URP's own included, draw as Unity's magenta.
    /// </summary>
    static bool MetalCacheUnwritable()
    {
        var log = Application.consoleLogPath;
        if (string.IsNullOrEmpty(log) || !File.Exists(log)) return false;
        using var reader = new StreamReader(new FileStream(log, FileMode.Open, FileAccess.Read, FileShare.ReadWrite));
        string line;
        while ((line = reader.ReadLine()) != null)
            if (line.Contains("monolithic_metal.pcm") && line.Contains("Operation not permitted")) return true;
        return false;
    }

    /// <summary>The largest and median pose change per frame of the last Hold.</summary>
    static float lastMax, lastMedian, lastMaxAt;

    static IEnumerator Hold(Vector2 stick, bool run, float seconds, CampusMember p, string label)
    {
        CampusBootstrap.VirtualStick = stick;
        CampusBootstrap.VirtualRun = run;
        var from = p.transform.position;
        float maxLead = 0, t = 0;
        var hips = p.Animator.GetBoneTransform(HumanBodyBones.Hips);
        // how far her pose moves each frame (the muscles' distance): a loop's seam or a hard blend stands out
        var poses = new HumanPoseHandler(p.Animator.avatar, p.Animator.transform);
        var pose = new HumanPose();
        float[] last = null;
        var steps = new System.Collections.Generic.List<float>();
        while (t < seconds)
        {
            yield return null;
            t += Time.deltaTime;
            if (hips) maxLead = Mathf.Max(maxLead, Mathf.Abs(Vector3.Dot(hips.position - p.transform.position, p.transform.forward)));
            poses.GetHumanPose(ref pose);
            if (last != null) steps.Add(Mathf.Sqrt(pose.muscles.Select((m, i) => (m - last[i]) * (m - last[i])).Sum()));
            if (steps.Count > 0 && steps[steps.Count - 1] >= steps.Max()) lastMaxAt = t;
            last = (float[])pose.muscles.Clone();
        }
        poses.Dispose();
        var moved = p.transform.position - from;
        steps.Sort();
        lastMax = steps.LastOrDefault();
        lastMedian = steps.Count > 0 ? steps[steps.Count / 2] : 0;
        Log($"{label}: moved {new Vector2(moved.x, moved.z).magnitude:F2} m in {seconds} s (to {p.transform.position:F2}), " +
            $"walk speed {p.WalkSpeed:F2} m/s, run speed {p.RunSpeed:F2} m/s, hips ahead of her at most {maxLead:F2} m, " +
            $"pose change per frame at most {lastMax:F2} at {lastMaxAt:F2} s (median {lastMedian:F2})");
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
        Log($"global keywords: {string.Join(", ", Shader.enabledGlobalKeywords.Select(k => k.name))}");
        foreach (var r in Object.FindObjectsOfType<Renderer>(true))
            foreach (var m in r.sharedMaterials)
                if (m != null && m.shader != null && (m.shader.name.Contains("SkyDome") || r.name == "sky"))
                    Log($"sky {r.name}: shader={m.shader.name} supported={m.shader.isSupported} passes={m.passCount} " +
                        $"keywords=[{string.Join(",", m.shaderKeywords)}]");
        // each picture's magenta and commonest colour (Shot): the sky is in some of them (unity_ginko's top), not all
        var shots = new Dictionary<string, (float magenta, float oneColour)>();
        shots["unity_start"] = Shot(cam, "unity_start");

        var clip = ClipRecorder.Begin("walk-run", cam); // (for the PR: CLAUDE.md)
        yield return Hold(new Vector2(0, 1), false, 4f, p, "walk forward");
        shots["unity_walk"] = Shot(cam, "unity_walk");
        yield return Hold(new Vector2(0, 1), true, 3f, p, "run forward");
        // no seam, no hard blend from the walk: the run's seam was 8.5 times the median (2026-12-23), the loop's 1.5
        Assert.Less(lastMax, 2 * lastMedian, "her run jumps somewhere (a seam or a hard blend)");
        boot.Follow.yaw = p.transform.eulerAngles.y + 120f;
        for (int i = 0; i < 3; i++) yield return null;
        shots["unity_run_side"] = Shot(cam, "unity_run_side");
        yield return Hold(Vector2.zero, false, 1.5f, p, "stop");

        // into the hedge down the middle of the gate road (her +x from the start): she should stop beside it
        p.PlaceAt(new Vector3(-4f, p.transform.position.y, 30f), 180f);
        boot.Follow.yaw = 180f;
        yield return Hold(new Vector2(-1, 0), true, 3f, p, "run into the hedge");
        clip.End();

        // the members: in front of Ginko at the gate
        // (built once you're within 48 m of her: she's 16 m from the start)
        var slot = boot.Slots.FirstOrDefault(s => s.data.name == "Ginko");
        for (float w = 0; slot != null && slot.member == null && w < 120; w += Time.deltaTime) yield return null;
        var ginko = slot?.member;
        if (ginko)
        {
            var spot = ginko.transform.position + ginko.transform.forward * 2.2f;
            p.PlaceAt(spot, ginko.transform.eulerAngles.y + 180f);
            boot.Follow.yaw = p.transform.eulerAngles.y + 25f;
            boot.Follow.pitch = 6f;
            boot.Follow.distance = 2.6f;
            CampusBootstrap.VirtualStick = Vector2.zero;
            for (int i = 0; i < 40; i++) yield return null;
            shots["unity_ginko"] = Shot(cam, "unity_ginko");
        }
        CampusBootstrap.VirtualStick = null;

        // the sky: stage 38 has it, with the game's own shader (no stand-in), and every picture is drawn (not one colour)
        // without the error shader's magenta; unless this run's Metal compiler can't write its cache, when that can't be
        // checked here
        Assert.IsTrue(boot.HasSky, "stage 38 has no sky dome");
        var magenta = shots.OrderByDescending(s => s.Value.magenta).First();
        var blank = shots.OrderByDescending(s => s.Value.oneColour).First();
        bool drawn = boot.SkyStandIn == null && magenta.Value.magenta <= MaxMagenta && blank.Value.oneColour <= MaxOneColour;
        if (!drawn && MetalCacheUnwritable())
            Assert.Inconclusive($"the Metal shader cache can't be written in this run, so shaders can't be drawn ({magenta.Key} " +
                $"{magenta.Value.magenta:P2} magenta, {blank.Key} {blank.Value.oneColour:P2} one colour; sky: " +
                $"{boot.SkyStandIn ?? "its own shader"}): run the test once from Terminal.app (README, \"Checking it\")");
        Assert.IsNull(boot.SkyStandIn, "the sky fell back to its stand-in");
        Assert.LessOrEqual(magenta.Value.magenta, MaxMagenta, $"{magenta.Key} has Unity's magenta error shader in it");
        Assert.LessOrEqual(blank.Value.oneColour, MaxOneColour, $"{blank.Key} is one colour: nothing was drawn");
    }

    /// <summary>A clip a failed assert left running is closed (ClipRecorder).</summary>
    [UnityTearDown]
    public IEnumerator TearDown()
    {
        ClipRecorder.EndAll();
        CampusBootstrap.VirtualStick = null;
        yield return null;
    }
}
