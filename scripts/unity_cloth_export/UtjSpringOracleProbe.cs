using System;
using System.Collections;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text;
using HasuProbe;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.Animations;
using UnityEngine.Playables;
using UnityEngine.TestTools;
using Unity.Animations.SpringBones;

/// <summary>
/// The game's UTJ SpringBone running a costume's springs while it plays a story motion, as ground truth for
/// src/engine/castSwap/utjSpringBone.ts. Needs a BundleProbe copy with the SpringBone package embedded
/// (Packages/com.unity.springbone: github.com/unity3d-jp/UnityChanSpringBone release/1.2, MIT, whose runtime asmdef is the
/// game's assembly name com.unity.animations.springbone; kept out of this repo), patched with the 5.1.0 build's fields
/// (SpringBone: springType, index, enabledJobSystem, PrioritizePhysics, which skips the angle limits, and explicitlyChild,
/// which ComputeChildPosition takes first; colliders: springType; enum SpringType) and the test asmdef referencing it
/// (docs/live-viewer.md, "UTJ SpringBone oracle"). Manifest (make_probe_manifest.py): costume group, then motion group.
///   HASU_PROBE_MANIFEST=<manifest.json> HASU_ORACLE_MOTION=mot_00_20911 Unity -batchmode -projectPath <project> \
///     -runTests -testPlatform PlayMode -testFilter UtjSpringOracleProbe -testResults <xml> -logFile <log>
/// HASU_ORACLE_FPS (60): rendered frames a second; SpringManager steps once a LateUpdate by 1/simulationFrameRate, as
/// the game's UpdateDynamics does. HASU_ORACLE_SECONDS (8). HASU_UTJ_RESET=1 puts every tip back on the bone's rest
/// direction at the first motion frame (what our viewer does on a jump); 0 (default) is the game: tips initialised at
/// SpringManager.Awake on the rest pose, then the motion starts.
/// Writes <outDir>/<costume>_<motion>_utj<suffix>.json: per frame (after LateUpdate) key bones' world positions in glTF
/// space (x negated), and front / side shots at HASU_ORACLE_SHOT_AT seconds (default the last frame).
/// </summary>
public class UtjSpringOracleProbe
{
    static readonly CultureInfo Inv = CultureInfo.InvariantCulture;
    static string F(float v) => Math.Round(v, 4).ToString("G", Inv);
    static string V3Gltf(Vector3 v) => $"[{F(-v.x)},{F(v.y)},{F(v.z)}]";

    [UnityTest, Timeout(1800000)]
    public IEnumerator RecordUtjOracle()
    {
        LogAssert.ignoreFailingMessages = true;
        int fps = int.TryParse(Environment.GetEnvironmentVariable("HASU_ORACLE_FPS"), out var fp) ? fp : 60;
        float seconds = float.TryParse(Environment.GetEnvironmentVariable("HASU_ORACLE_SECONDS"), NumberStyles.Float, Inv, out var se) ? se : 8f;
        bool reset = Environment.GetEnvironmentVariable("HASU_UTJ_RESET") == "1";
        Time.captureFramerate = fps;
        var man = Probe.LoadManifest();
        Directory.CreateDirectory(man.outDir);
        var motionName = Environment.GetEnvironmentVariable("HASU_ORACLE_MOTION");
        Assert.IsFalse(string.IsNullOrEmpty(motionName), "HASU_ORACLE_MOTION not set");

        var g = man.groups[0];
        var main = Probe.LoadGroup(g);
        Assert.IsNotNull(main, $"failed to load {g.name}");
        var prefabName = main.GetAllAssetNames().FirstOrDefault(n => main.LoadAsset<GameObject>(n) != null);
        var motionBundle = Probe.LoadGroup(man.groups[1]);
        var allMotion = motionBundle.LoadAllAssets();
        var clips = allMotion.OfType<AnimationClip>()
            .Concat(allMotion.OfType<RuntimeAnimatorController>().SelectMany(c => c.animationClips)).Distinct().ToArray();
        Probe.Log("motion clips: " + string.Join(", ", clips.Select(c => $"{c.name} {c.length:F2}s")));
        var clipA = clips.FirstOrDefault(c => c.name.EndsWith("@a"));
        var clipL = clips.FirstOrDefault(c => c.name.EndsWith("@l") && !c.name.Contains("breathing"));
        Assert.IsNotNull(clipA, "no @a clip");
        Assert.IsNotNull(clipL, "no @l clip");

        var go = UnityEngine.Object.Instantiate(main.LoadAsset<GameObject>(prefabName));
        var all = go.GetComponentsInChildren<Transform>(true);
        Probe.Log("missing scripts: " + Probe.MissingScripts(new[] { go }));

        var managers = go.GetComponentsInChildren<SpringManager>(true);
        Probe.Log($"SpringManagers: {managers.Length}; bones {string.Join(",", managers.Select(m => m.springBones?.Length ?? -1))}; " +
                  string.Join(" ", managers.Select(m => $"rate={m.simulationFrameRate} auto={m.automaticUpdates} ratio={m.dynamicRatio} gravity={m.gravity} angle={m.enableAngleLimits} coll={m.enableCollision} len={m.enableLengthLimits} ground={m.collideWithGround}")));
        foreach (var b in go.GetComponentsInChildren<SpringBone>(true).Where(b => b.name.Contains("SkirtFront01_0")))
            Probe.Log($"bone {b.name}: stiff={b.stiffnessForce} drag={b.dragForce} spring={b.springForce} pivot={(b.pivotNode ? b.pivotNode.name : "-")} " +
                      $"y=[{b.yAngleLimits.active} {b.yAngleLimits.min} {b.yAngleLimits.max}] z=[{b.zAngleLimits.active} {b.zAngleLimits.min} {b.zAngleLimits.max}] " +
                      $"r={b.radius} sph={b.sphereColliders?.Length} cap={b.capsuleColliders?.Length} pan={b.panelColliders?.Length} prio={b.PrioritizePhysics} explicit={(b.explicitlyChild ? b.explicitlyChild.name : "-")}");
        var rcs = go.GetComponentsInChildren<RotationConstraint>(true);
        Probe.Log($"RotationConstraints: {rcs.Length} ({string.Join(",", rcs.Select(r => r.name + (r.constraintActive ? "" : " inactive")))})");

        var animator = go.GetComponentsInChildren<Animator>(true).FirstOrDefault(a => a.avatar != null && a.avatar.isHuman);
        if (animator == null)
        {
            var avatars = Resources.FindObjectsOfTypeAll<Avatar>().Where(a => a.isHuman).ToArray();
            var body = all.FirstOrDefault(t => t.name.EndsWith("DcA") && t.name.StartsWith("SC")) ?? all.FirstOrDefault(t => t.name.EndsWith("DeA") && t.name.StartsWith("SC"));
            Assert.IsNotNull(body, "no SC* body root");
            var av = avatars.FirstOrDefault(a => a.name.StartsWith(body.name)) ?? avatars.FirstOrDefault(a => !a.name.Contains("Face"));
            animator = body.gameObject.GetComponent<Animator>() ?? body.gameObject.AddComponent<Animator>();
            animator.avatar = av;
        }
        animator.applyRootMotion = false;
        animator.cullingMode = AnimatorCullingMode.AlwaysAnimate;
        animator.runtimeAnimatorController = null;
        Probe.Log($"animator on {animator.name}, avatar {animator.avatar.name}");

        GameObject camGo = null, lightGo = null;
        var graph = PlayableGraph.Create("utj-oracle");
        try
        {
            graph.SetTimeUpdateMode(DirectorUpdateMode.Manual);
            var output = AnimationPlayableOutput.Create(graph, "out", animator);
            var mixer = AnimationMixerPlayable.Create(graph, 2);
            var pa = AnimationClipPlayable.Create(graph, clipA);
            var pl = AnimationClipPlayable.Create(graph, clipL);
            graph.Connect(pa, 0, mixer, 0);
            graph.Connect(pl, 0, mixer, 1);
            output.SetSourcePlayable(mixer);
            pa.SetApplyFootIK(false);
            pl.SetApplyFootIK(false);

            string[] keys = { "_Hips", "_LUpLeg", "_LLeg", "_LFoot", "_RLeg", "_SkirtRoot",
                "_SP_SkirtFront01_01", "_SP_SkirtFront01_02", "_SP_SkirtFront01_03", "_SP_SkirtFront01_04", "_SP_SkirtFront01_End",
                "_SP_LSkirtFront01_01", "_SP_LSkirtFront01_02", "_SP_LSkirtFront01_03", "_SP_LSkirtFront01_04", "_SP_LSkirtFront01_End",
                "_SP_RSkirtFront01_End", "_SP_LSkirtSide01_End", "_SP_SkirtBack01_End" };
            var keyT = keys.Select(k => all.FirstOrDefault(t => t.name.EndsWith(k))).ToArray();
            Probe.Log("keys: " + string.Join(",", keyT.Select((t, i) => t ? t.name : "MISSING " + keys[i])));
            Assert.IsNotNull(keyT[0], "no _Hips bone (the cameras frame her by it)");

            // cameras: the character faces +z (Unity); front from +z, side from her left (-x in Unity = +x in glTF)
            camGo = new GameObject("Main Camera");
            camGo.tag = "MainCamera";
            var cam = camGo.AddComponent<Camera>();
            cam.fieldOfView = 30f;
            cam.backgroundColor = new Color(0.85f, 0.85f, 0.85f);
            cam.clearFlags = CameraClearFlags.SolidColor;
            lightGo = new GameObject("light");
            var light = lightGo.AddComponent<Light>();
            light.type = LightType.Directional;
            lightGo.transform.rotation = Quaternion.Euler(30f, 160f, 0f);

            int total = Mathf.RoundToInt(seconds * fps);
            float shotAt = float.TryParse(Environment.GetEnvironmentVariable("HASU_ORACLE_SHOT_AT"), NumberStyles.Float, Inv, out var sa) ? sa : seconds;
            int shotFrame = Mathf.Clamp(Mathf.RoundToInt(shotAt * fps), 1, total) - 1;
            var bones = go.GetComponentsInChildren<SpringBone>(true);
            var initTip = typeof(SpringBone).GetMethod("InitializeSpringLengthAndTipPosition", BindingFlags.NonPublic | BindingFlags.Instance);
            var sb = new StringBuilder(1 << 20);
            sb.Append("{\"costume\":\"").Append(g.name).Append("\",\"motion\":\"").Append(motionName).Append("\",\"fps\":").Append(fps)
              .Append(",\"reset\":").Append(reset ? "true" : "false").Append(",\"clipA\":").Append(F(clipA.length)).Append(",\"clipL\":").Append(F(clipL.length))
              .Append(",\"keys\":[").Append(string.Join(",", keyT.Select(t => "\"" + (t ? t.name : "") + "\""))).Append("],\"frames\":[");
            string suffix = (reset ? "_reset" : "") + $"_{fps}fps";
            for (int f = 0; f < total; f++)
            {
                float t = f / (float)fps;
                bool inA = t < clipA.length;
                pa.SetTime(inA ? t : clipA.length);
                pl.SetTime(inA ? 0 : (t - clipA.length) % clipL.length);
                mixer.SetInputWeight(0, inA ? 1f : 0f);
                mixer.SetInputWeight(1, inA ? 0f : 1f);
                graph.Evaluate(0f);
                if (f == 0 && reset)
                    foreach (var b in bones) initTip.Invoke(b, null);
                // (WaitForEndOfFrame never fires in batchmode) resumes next frame before its LateUpdate: the transforms still
                // hold this frame's constraints and SpringManager.UpdateDynamics result (the manual graph doesn't re-evaluate)
                yield return null;
                if (f > 0) sb.Append(',');
                sb.Append("{\"t\":").Append(F(t)).Append(",\"p\":[").Append(string.Join(",", keyT.Select(k => k ? V3Gltf(k.position) : "null"))).Append("]}");
                if (f == shotFrame)
                {
                    var hips = keyT[0].position;
                    camGo.transform.SetPositionAndRotation(new Vector3(hips.x, hips.y + 0.1f, hips.z + 3.2f), Quaternion.Euler(0f, 180f, 0f));
                    Probe.Shot(cam, Path.Combine(man.outDir, $"{g.name}_{motionName}{suffix}_front.png"), 700, 900);
                    camGo.transform.SetPositionAndRotation(new Vector3(hips.x - 3.2f, hips.y + 0.1f, hips.z + 0.25f), Quaternion.Euler(0f, 90f, 0f));
                    Probe.Shot(cam, Path.Combine(man.outDir, $"{g.name}_{motionName}{suffix}_side.png"), 700, 900);
                }
            }
            sb.Append("]}");
            var outFile = Path.Combine(man.outDir, $"{g.name}_{motionName}_utj{suffix}.json");
            File.WriteAllText(outFile, sb.ToString());
            Probe.Log($"utj oracle {g.name} {motionName}: {total} frames at {fps} fps -> {outFile}");
        }
        finally
        {
            graph.Destroy();
            UnityEngine.Object.DestroyImmediate(go);
            if (camGo != null) UnityEngine.Object.DestroyImmediate(camGo);
            if (lightGo != null) UnityEngine.Object.DestroyImmediate(lightGo);
        }
    }
}
