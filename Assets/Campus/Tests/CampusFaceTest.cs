using System.Collections;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using HasuCampus;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.SceneManagement;
using UnityEngine.TestTools;

/// <summary>
/// The game's faces, blink, helper bones and face bones on the campus (CampusMember: FaceRig, SubBones, FaceBones):
/// what bound and was found per member, the blink's times (story mode's, as the browser's storyBlinkAt), pictures of
/// Kaho's face open, half-closed and shut, and of her run with the helper bones driven and as the prefab has them (elbows, knees,
/// shoulders), and every helper bone's local transform in that pose (out/unity_subbones.json, for the browser's).
///   node tools/run_unity.mjs -runTests -testPlatform PlayMode -testFilter CampusFaceTest \
///     -testResults "$PWD/out/results.xml" -logFile "$PWD/out/unity.log"
/// </summary>
public class CampusFaceTest
{
    /// <summary>The pose compared with the browser: the run-out's @a (mot_00_40002, the browser's run) at 1.5 s.</summary>
    const double RunAt = 1.5;

    static void Log(string s) => Debug.Log("CAMPUS " + s);

    static void Shot(Camera cam, string name, int w = 960, int h = 720)
    {
        var rt = new RenderTexture(w, h, 24);
        cam.targetTexture = rt;
        cam.Render();
        RenderTexture.active = rt;
        var tex = new Texture2D(w, h, TextureFormat.RGB24, false);
        tex.ReadPixels(new Rect(0, 0, w, h), 0, 0);
        tex.Apply();
        RenderTexture.active = null;
        cam.targetTexture = null;
        Directory.CreateDirectory(BundleStore.OutDir);
        var path = Path.Combine(BundleStore.OutDir, name + ".png");
        File.WriteAllBytes(path, tex.EncodeToPNG());
        rt.Release();
        Object.Destroy(rt);
        Object.Destroy(tex);
        Log("wrote " + path);
    }

    static void Aim(Camera cam, Vector3 at, Vector3 from, float fov)
    {
        cam.fieldOfView = fov;
        cam.transform.position = from;
        cam.transform.LookAt(at);
    }

    static IEnumerator Frames(int n)
    {
        for (int i = 0; i < n; i++) yield return null;
    }

    static string F(float v) => v.ToString("R", CultureInfo.InvariantCulture);

    [UnityTest, Timeout(1800000)]
    public IEnumerator FacesAndHelperBones()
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

        // what each member got
        foreach (var m in new[] { p }.Concat(boot.Members))
            Log($"{m.name} ({m.Costume}): {m.SubBones?.Report ?? "no helper bones"}; " +
                $"face {(m.Face == null ? "none" : $"{m.Face.Character}, {m.Face.Found} of {m.Face.Named} shapes found")}");
        Assert.IsNotNull(p.SubBones, "no helper bones on her");
        Assert.IsNotNull(p.Face, "no face on her");

        // the blink's times (story mode's, the browser's storyBlinkAt on her EmotionData: every 5 s for Kaho)
        foreach (var m in new[] { p }.Concat(boot.Members))
        {
            var starts = Enumerable.Range(0, 20000).Select(i => i / 1000.0)
                .Where(t => m.BlinkAt(t) > 0 && m.BlinkAt(t - 0.001) == 0).Select(t => t.ToString("F3", CultureInfo.InvariantCulture)).ToList();
            Log($"blinks for {m.Cid} in 0-20 s start at {string.Join(", ", starts)}" + (starts.Count == 0 ? "" : "; at 0.05 s into the first: " +
                m.BlinkAt(double.Parse(starts[0], CultureInfo.InvariantCulture) + 0.05).ToString("F4", CultureInfo.InvariantCulture)));
        }
        Assert.Greater(p.BlinkAt(5.15), 0.9f, "she doesn't blink at 5.15 s (Kaho: every 5 s, shut from 5.1 s)");

        // her face, standing: open, then half-closed, then shut (the blink held shut, 0.1-0.2 s into one)
        yield return Frames(45);
        boot.Follow.enabled = false;
        var cam = Camera.main;
        cam.nearClipPlane = 0.02f;
        Time.timeScale = 0; // she holds still; the blink follows her clock, set here
        var head = p.Animator.GetBoneTransform(HumanBodyBones.Head);
        var eyes = head.position + Vector3.up * 0.07f;
        Aim(cam, eyes, eyes + p.transform.forward * 0.55f + p.transform.right * 0.12f, 30f);
        double start = Enumerable.Range(0, 10000).Select(i => i / 1000.0).First(t => p.BlinkAt(t) > 0) - 0.001;
        double open = start + 1.0;
        foreach (var (t, label) in new[] { (open, "open"), (start + 0.05, "half"), (start + 0.15, "blink") })
        {
            p.clock = t;
            yield return Frames(2);
            Log($"face {label}: clock {t:F3}, blink {p.BlinkAt(t):F2}");
            Shot(cam, "unity_face_" + label);
        }
        p.clock = open; // her eyes open for the rest

        // the run-out's @a at 1.5 s, held: the helper bones driven and as the prefab has them
        AssetBundle runOut = null;
        yield return BundleStore.LoadGroup("mot_00_40002", b => runOut = b);
        var runOutClip = CampusMember.Clip(runOut, "m_00_40002@a");
        Assert.IsNotNull(runOutClip, "no m_00_40002@a");
        p.Hold(runOutClip, RunAt);
        yield return Frames(3);
        var json = new StringBuilder("[\n");
        bool first = true;
        foreach (var d in p.SubBones.Dump())
        {
            json.Append(first ? "" : ",\n").Append(
                $"  {{\"output\": \"{d.output}\", \"input\": \"{d.input}\", \"category\": \"{d.category}\", " +
                $"\"rotation\": [{F(d.rotation.x)}, {F(d.rotation.y)}, {F(d.rotation.z)}, {F(d.rotation.w)}], " +
                $"\"position\": [{F(d.position.x)}, {F(d.position.y)}, {F(d.position.z)}], " +
                $"\"inputRotation\": [{F(d.inputRotation.x)}, {F(d.inputRotation.y)}, {F(d.inputRotation.z)}, {F(d.inputRotation.w)}]}}");
            first = false;
        }
        File.WriteAllText(Path.Combine(BundleStore.OutDir, "unity_subbones.json"), json.Append("\n]\n").ToString());
        Log($"wrote {Path.Combine(BundleStore.OutDir, "unity_subbones.json")} ({p.SubBones.Count} helpers, run @a at {RunAt} s)");

        Transform Bone(HumanBodyBones b) => p.Animator.GetBoneTransform(b);
        var hips = Bone(HumanBodyBones.Hips).position;
        var side = p.transform.right;
        var views = new (string name, Vector3 at, Vector3 from, float fov)[]
        {
            ("body", hips + Vector3.up * 0.05f, hips + Vector3.up * 0.05f + side * 2.4f, 40f),
            ("elbow", Bone(HumanBodyBones.RightLowerArm).position, Bone(HumanBodyBones.RightLowerArm).position + side * 0.7f, 30f),
            ("knee", Bone(HumanBodyBones.RightLowerLeg).position, Bone(HumanBodyBones.RightLowerLeg).position + side * 0.8f + p.transform.forward * 0.3f, 30f),
            ("shoulder", Bone(HumanBodyBones.RightUpperArm).position, Bone(HumanBodyBones.RightUpperArm).position + side * 0.55f + p.transform.forward * 0.35f + Vector3.up * 0.1f, 32f),
        };
        foreach (var on in new[] { true, false })
        {
            p.helperBones = on;
            yield return Frames(3);
            foreach (var v in views)
            {
                Aim(cam, v.at, v.from, v.fov);
                Shot(cam, $"unity_helpers_{v.name}_{(on ? "on" : "off")}");
            }
        }
        p.helperBones = true;
        Time.timeScale = 1;
    }

    /// <summary>
    /// Take down what the test built, so a test after it in the same run starts clean (members left standing fired their
    /// motions' AnimationEvents into the next test). The bundles stay loaded: MagicaCloth doesn't recover after
    /// AssetBundle.UnloadAllAssetBundles, and BundleStore loads each once.
    /// </summary>
    [UnityTearDown]
    public IEnumerator TearDown()
    {
        Time.timeScale = 1;
        Time.captureFramerate = 0;
        var boot = Object.FindObjectOfType<CampusBootstrap>();
        if (boot != null)
        {
            foreach (var m in boot.Members) if (m != null) Object.Destroy(m.gameObject);
            if (boot.Player != null) Object.Destroy(boot.Player.gameObject);
            Object.Destroy(boot.gameObject);
        }
        if (Camera.main != null) Object.Destroy(Camera.main.gameObject);
        for (int i = SceneManager.sceneCount - 1; i >= 0; i--)
        {
            var scene = SceneManager.GetSceneAt(i);
            if (scene.path.StartsWith("Assets/school-resources")) yield return SceneManager.UnloadSceneAsync(scene);
        }
        for (int i = 0; i < 5; i++) yield return null;
    }
}
