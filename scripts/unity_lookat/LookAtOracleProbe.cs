using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using HasuProbe;
using NUnit.Framework;
using UnityEditor.Animations;
using UnityEngine;
using UnityEngine.TestTools;

/// <summary>Drives Unity's humanoid look-at from OnAnimatorIK, as Tecotec.ModelHandler.OnIKPass does.</summary>
public class LookAtDriver : MonoBehaviour
{
    public Vector3 target;
    public float weight, body, head, eyes, clamp;
    Animator anim;
    void Awake() { anim = GetComponent<Animator>(); }
    void OnAnimatorIK(int layer)
    {
        anim.SetLookAtWeight(weight, body, head, eyes, clamp);
        anim.SetLookAtPosition(target);
    }
}

/// <summary>
/// Ground truth for src/engine/storyLookAt.ts: Unity's own humanoid look-at on a story costume. Manifest: the costume
/// group, then the motion group (HASU_ORACLE_MOTION, its @a clip held at HASU_ORACLE_TIME seconds). The character
/// stands at HASU_ORACLE_POS facing HASU_ORACLE_YAW (Unity degrees). For a grid of targets around the head (and
/// HASU_ORACLE_TARGET, a world point), records the bones' world rotations with the look-at off and on, in both the
/// target mode weights (0.5, 0.1, 0.25, 0.25, 0.5) and the angle mode weights (0.5, 0, 0, 0.25, 0.5), plus the rest
/// (prefab) rotations and the humanoid muscles. Run in play mode:
///   HASU_PROBE_MANIFEST=<lookat_manifest.json> HASU_ORACLE_MOTION=mot_00_00390 Unity -batchmode -projectPath <BundleProbe> \
///     -runTests -testPlatform PlayMode -testFilter LookAtOracleProbe -testResults <xml> -logFile <log>
/// Writes <outDir>/lookat_oracle.json (Unity space).
/// </summary>
public class LookAtOracleProbe
{
    static readonly CultureInfo Inv = CultureInfo.InvariantCulture;
    static string F(float v) => Math.Round(v, 6).ToString("G", Inv);
    static string V3(Vector3 v) => $"[{F(v.x)},{F(v.y)},{F(v.z)}]";
    static string Q(Quaternion q) => $"[{F(q.x)},{F(q.y)},{F(q.z)},{F(q.w)}]";
    static Vector3 ParseV3(string s, Vector3 d)
    {
        if (string.IsNullOrEmpty(s)) return d;
        var p = s.Split(',').Select(x => float.Parse(x, Inv)).ToArray();
        return new Vector3(p[0], p[1], p[2]);
    }

    static readonly HumanBodyBones[] Bones = {
        HumanBodyBones.Hips, HumanBodyBones.Spine, HumanBodyBones.Chest, HumanBodyBones.UpperChest, HumanBodyBones.Neck,
        HumanBodyBones.Head, HumanBodyBones.LeftEye, HumanBodyBones.RightEye };

    [UnityTest, Timeout(1800000)]
    public IEnumerator RecordLookAt()
    {
        LogAssert.ignoreFailingMessages = true;
        var man = Probe.LoadManifest();
        Directory.CreateDirectory(man.outDir);
        var motionName = Environment.GetEnvironmentVariable("HASU_ORACLE_MOTION");
        var time = float.Parse(Environment.GetEnvironmentVariable("HASU_ORACLE_TIME") ?? "1.0", Inv);
        var pos = ParseV3(Environment.GetEnvironmentVariable("HASU_ORACLE_POS"), Vector3.zero);
        var yaw = float.Parse(Environment.GetEnvironmentVariable("HASU_ORACLE_YAW") ?? "0", Inv);
        var extra = Environment.GetEnvironmentVariable("HASU_ORACLE_TARGET");

        var main = Probe.LoadGroup(man.groups[0]);
        var prefabName = main.GetAllAssetNames().First(n => main.LoadAsset<GameObject>(n) != null);
        var motionBundle = Probe.LoadGroup(man.groups[1]);
        var all = motionBundle.LoadAllAssets();
        var clips = all.OfType<AnimationClip>().Concat(all.OfType<RuntimeAnimatorController>().SelectMany(c => c.animationClips)).Distinct().ToArray();
        var clipA = clips.First(c => c.name.EndsWith("@a"));
        Probe.Log($"clip {clipA.name} {clipA.length:F2}s human={clipA.humanMotion}");

        var go = UnityEngine.Object.Instantiate(main.LoadAsset<GameObject>(prefabName));
        go.transform.SetPositionAndRotation(pos, Quaternion.Euler(0, yaw, 0));
        var anim = go.GetComponentsInChildren<Animator>(true).FirstOrDefault(a => a.avatar != null && a.avatar.isHuman);
        Assert.IsNotNull(anim, "no humanoid Animator");
        // the rest (prefab) rotations, before any animation runs
        var rest = Bones.Select(b => anim.GetBoneTransform(b)).Select(t => t ? t.rotation : Quaternion.identity).ToArray();
        var restPos = Bones.Select(b => anim.GetBoneTransform(b)).Select(t => t ? t.position : Vector3.zero).ToArray();

        var ctrl = new AnimatorController();
        ctrl.AddLayer("Base");
        var layers = ctrl.layers;
        layers[0].iKPass = true;
        ctrl.layers = layers;
        var state = ctrl.layers[0].stateMachine.AddState("pose");
        state.motion = time < 0 ? null : clipA; // HASU_ORACLE_TIME < 0: no clip, the Avatar's default pose
        anim.runtimeAnimatorController = ctrl;
        anim.applyRootMotion = false;
        anim.cullingMode = AnimatorCullingMode.AlwaysAnimate;
        anim.speed = 0f;
        var driver = anim.gameObject.AddComponent<LookAtDriver>();
        anim.Play("pose", 0, Mathf.Clamp01(Mathf.Max(0, time) / clipA.length));
        yield return null;
        anim.Update(0f);
        var handler = new HumanPoseHandler(anim.avatar, anim.transform);

        var head = anim.GetBoneTransform(HumanBodyBones.Head);
        var fwd = go.transform.forward;
        // the targets: azimuth (degrees, + = the character's right) x elevation at 2 m from the head
        var targets = new List<(string label, Vector3 p)>();
        var azStep = int.Parse(Environment.GetEnvironmentVariable("HASU_ORACLE_AZSTEP") ?? "30");
        var els = (Environment.GetEnvironmentVariable("HASU_ORACLE_ELS") ?? "-40,-20,0,20,40").Split(',').Select(int.Parse).ToArray();
        var dists = (Environment.GetEnvironmentVariable("HASU_ORACLE_DISTS") ?? "2").Split(',').Select(x => float.Parse(x, Inv)).ToArray();
        foreach (var dist in dists)
            foreach (var el in els)
                for (int az = -180; az < 180; az += azStep)
                {
                    var dir = Quaternion.AngleAxis(az, Vector3.up) * Quaternion.AngleAxis(-el, go.transform.right) * fwd;
                    targets.Add(($"az{az}_el{el}_d{dist.ToString(Inv)}", head.position + dist * dir));
                }
        if (!string.IsNullOrEmpty(extra)) targets.Add(("extra", ParseV3(extra, Vector3.zero)));

        // HASU_ORACLE_MODES: "name:weight,body,head,eyes,clamp;..." (default: the game's target and angle modes)
        var modesEnv = Environment.GetEnvironmentVariable("HASU_ORACLE_MODES") ?? "target:0.5,0.1,0.25,0.25,0.5;angle:0.5,0,0,0.25,0.5";
        var modes = modesEnv.Split(';').Select(m => { var kv = m.Split(':'); var v = kv[1].Split(',').Select(x => float.Parse(x, Inv)).ToArray();
            return (name: kv[0], w: v[0], b: v[1], h: v[2], e: v[3], c: v[4]); }).ToArray();
        var sb = new StringBuilder();
        sb.Append("{\"clip\":\"").Append(clipA.name).Append("\",\"time\":").Append(F(time)).Append(",\"pos\":").Append(V3(pos)).Append(",\"yaw\":").Append(F(yaw));
        sb.Append(",\"bones\":[").Append(string.Join(",", Bones.Select(b => $"\"{b}\""))).Append("]");
        sb.Append(",\"rest\":[").Append(string.Join(",", rest.Select(Q))).Append("],\"restPos\":[").Append(string.Join(",", restPos.Select(V3))).Append("]");
        sb.Append(",\"samples\":[");
        bool first = true;

        IEnumerator Sample(float w, float b, float h, float e, float c, Vector3 t, List<string> outRot, List<string> outPos, List<string> outMus)
        {
            driver.weight = w; driver.body = b; driver.head = h; driver.eyes = e; driver.clamp = c; driver.target = t;
            // a manual evaluation runs the IK pass (OnAnimatorIK) at once; speed 0 holds the clip time
            anim.Update(0f);
            yield return null;
            anim.Update(0f);
            foreach (var bone in Bones) { var tr = anim.GetBoneTransform(bone); outRot.Add(tr ? Q(tr.rotation) : "null"); outPos.Add(tr ? V3(tr.position) : "null"); }
            var hp = new HumanPose(); handler.GetHumanPose(ref hp);
            outMus.Add("[" + string.Join(",", hp.muscles.Select(F)) + "]");
        }

        // the pose with the look-at off
        var offRot = new List<string>(); var offPos = new List<string>(); var offMus = new List<string>();
        yield return Sample(0, 0, 0, 0, 0.5f, head.position + fwd, offRot, offPos, offMus);
        sb.Append($"{{\"label\":\"off\",\"rot\":[{string.Join(",", offRot)}],\"pos\":[{string.Join(",", offPos)}],\"muscles\":{offMus[0]}}}");
        first = false;
        int n = 0;
        foreach (var (mode, w, b, h, e, c) in modes)
            foreach (var (label, p) in targets)
            {
                if (n++ % 20 == 0) Probe.Log($"sample {n}");
                var r = new List<string>(); var ps = new List<string>(); var m = new List<string>();
                yield return Sample(w, b, h, e, c, p, r, ps, m);
                sb.Append(first ? "" : ",");
                sb.Append($"{{\"label\":\"{mode}:{label}\",\"target\":{V3(p)},\"rot\":[{string.Join(",", r)}],\"pos\":[{string.Join(",", ps)}],\"muscles\":{m[0]}}}");
            }
        sb.Append("],\"muscleNames\":[").Append(string.Join(",", HumanTrait.MuscleName.Select(n => $"\"{n}\""))).Append("]}");
        var path = Path.Combine(man.outDir, Environment.GetEnvironmentVariable("HASU_ORACLE_OUT") ?? "lookat_oracle.json");
        File.WriteAllText(path, sb.ToString());
        Probe.Log("wrote " + path + $" ({targets.Count * modes.Length + 1} samples)");
    }
}
