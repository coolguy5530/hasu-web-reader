using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using UnityEditor;
using UnityEngine;
using UnityEngine.Animations;
using UnityEngine.Playables;

// Project Sekai 3D MV dances as Unity humanoid poses (spike for hasu-web-reader's MV section). The MV's character
// timeline holds generic Transform clips (motion_<mv>_<pos>[_male]) bound to the PJSK body prefab's own hierarchy
// (Position/PositionOffset/Hip/...). Each clip plays on the game's body prefab through a PlayableGraph, generic,
// and HumanPoseHandler reads the humanoid pose (muscles, bodyPosition, bodyRotation) from an Avatar built on that
// body with RetargetBake's bone map and settings, so a Hasu member can be posed from it by HumanoidSolver as in a
// Fes×LIVE. Nothing here solves by hand: playback and the humanoid pose are Unity's.
//
//   Unity -batchmode -nographics -projectPath <this> -executeMethod MvBake.Run -quit
//   env MB_JOB: {"fps":30,"out":"<dir>","body":"<body bundle>","clipBundle":"<character timeline bundle>","clips":["motion_0002_02"]}
//   writes <out>/<clip>.bin (frames x 102 float32: 95 muscles in HumanTrait order, bodyPosition xyz, bodyRotation xyzw;
//   Unity axes, bodyPosition per unit of humanScale) and <out>/<clip>.json (fps, frames, humanScale, round-trip error).
public static class MvBake
{
    [Serializable] class Job { public float fps = 30; public string @out; public string body; public string clipBundle; public string[] clips; }

    static string F(float v) => v.ToString("R", CultureInfo.InvariantCulture);

    public static void Run()
    {
        try { RunInner(); }
        catch (Exception e) { Debug.LogError("[MvBake] " + e); EditorApplication.Exit(1); }
    }

    static void RunInner()
    {
        var job = JsonUtility.FromJson<Job>(File.ReadAllText(Environment.GetEnvironmentVariable("MB_JOB") ?? throw new Exception("missing env MB_JOB")));
        Directory.CreateDirectory(job.@out);

        var bodyAb = AssetBundle.LoadFromFile(job.body) ?? throw new Exception($"can't load {job.body}");
        var prefab = bodyAb.LoadAllAssets<GameObject>().FirstOrDefault(g => g.name == "body" && g.transform.parent == null)
            ?? throw new Exception("no `body` prefab in the body bundle");
        var go = UnityEngine.Object.Instantiate(prefab);
        go.name = "body";
        foreach (var c in go.GetComponentsInChildren<Component>(true))
            if (c is MonoBehaviour mb) mb.enabled = false; // the game's scripts are missing here anyway
        var all = go.GetComponentsInChildren<Transform>(true);
        var byName = new Dictionary<string, Transform>();
        foreach (var t in all) if (!byName.ContainsKey(t.name)) byName[t.name] = t;
        var rest = all.ToDictionary(t => t, t => (t.localPosition, t.localRotation, t.localScale));

        // the Avatar on the rest pose, as RetargetBake.BuildModel builds it for the cast swap
        var map = MapPairs().Where(m => byName.ContainsKey(m.bone)).ToList();
        var desc = new HumanDescription
        {
            human = map.Select(m => new HumanBone { humanName = m.human, boneName = m.bone, limit = new HumanLimit { useDefaultValues = true } }).ToArray(),
            skeleton = all.Select(t => new SkeletonBone { name = t.name, position = t.localPosition, rotation = t.localRotation, scale = t.localScale }).ToArray(),
            upperArmTwist = 1f, lowerArmTwist = 0f, upperLegTwist = 1f, lowerLegTwist = 0f,
            armStretch = 0.05f, legStretch = 0.05f, feetSpacing = 0f, hasTranslationDoF = false,
        };
        var avatar = AvatarBuilder.BuildHumanAvatar(go, desc);
        if (!avatar.isValid || !avatar.isHuman) throw new Exception("avatar build failed");
        // playback: a generic Animator (no Avatar) so the clip's Transform curves drive the bones as in the game
        if (!go.TryGetComponent<Animator>(out var animator)) animator = go.AddComponent<Animator>();
        animator.avatar = avatar;
        animator.Rebind();
        float humanScale = animator.humanScale;
        animator.avatar = null;
        animator.Rebind();
        Debug.Log($"[MvBake] avatar: {map.Count} human bones, humanScale {F(humanScale)}");
        animator.applyRootMotion = false;
        var handler = new HumanPoseHandler(avatar, go.transform);
        // a second copy for the round-trip check: the read pose written back through the same Avatar
        var check = UnityEngine.Object.Instantiate(prefab);
        var checkAll = check.GetComponentsInChildren<Transform>(true).GroupBy(t => t.name).ToDictionary(g => g.Key, g => g.First());
        var checkHandler = new HumanPoseHandler(avatar, check.transform);
        var joints = map.Select(m => m.bone).ToArray();

        var clipAb = AssetBundle.LoadFromFile(job.clipBundle) ?? throw new Exception($"can't load {job.clipBundle}");
        var clips = clipAb.LoadAllAssets<AnimationClip>().ToDictionary(c => c.name);
        foreach (var name in job.clips)
        {
            if (!clips.TryGetValue(name, out var clip)) { Debug.LogWarning($"[MvBake] no clip {name}"); continue; }
            foreach (var kv in rest) { kv.Key.localPosition = kv.Value.localPosition; kv.Key.localRotation = kv.Value.localRotation; kv.Key.localScale = kv.Value.localScale; }
            var graph = PlayableGraph.Create("mvbake");
            graph.SetTimeUpdateMode(DirectorUpdateMode.Manual);
            var output = AnimationPlayableOutput.Create(graph, "out", animator);
            var cp = AnimationClipPlayable.Create(graph, clip);
            cp.SetApplyFootIK(false);
            output.SetSourcePlayable(cp);
            graph.Play();

            int n = Mathf.Max(1, Mathf.CeilToInt(clip.length * job.fps - 1e-4f)) + 1;
            var buf = new float[n * 102];
            var pose = new HumanPose();
            float maxErr = 0, sumErr = 0; string worst = "";
            for (int f = 0; f < n; f++)
            {
                cp.SetTime(Mathf.Min(clip.length, f / job.fps));
                graph.Evaluate(0f);
                handler.GetHumanPose(ref pose);
                Array.Copy(pose.muscles, 0, buf, f * 102, 95);
                buf[f * 102 + 95] = pose.bodyPosition.x; buf[f * 102 + 96] = pose.bodyPosition.y; buf[f * 102 + 97] = pose.bodyPosition.z;
                buf[f * 102 + 98] = pose.bodyRotation.x; buf[f * 102 + 99] = pose.bodyRotation.y; buf[f * 102 + 100] = pose.bodyRotation.z; buf[f * 102 + 101] = pose.bodyRotation.w;
                if (f % 10 == 0)
                {
                    var p2 = pose;
                    checkHandler.SetHumanPose(ref p2);
                    foreach (var j in joints)
                    {
                        var a = byName[j].position - go.transform.position;
                        var b = checkAll[j].position - check.transform.position;
                        var e = (a - b).magnitude;
                        sumErr += e;
                        if (e > maxErr) { maxErr = e; worst = $"{j} @ frame {f}"; }
                    }
                }
            }
            graph.Destroy();
            var bytes = new byte[buf.Length * 4];
            Buffer.BlockCopy(buf, 0, bytes, 0, bytes.Length);
            File.WriteAllBytes(Path.Combine(job.@out, name + ".bin"), bytes);
            int checks = (n + 9) / 10 * joints.Length;
            var meta = $"{{\"clip\":\"{name}\",\"fps\":{F(job.fps)},\"frames\":{n},\"length\":{F(clip.length)},\"humanScale\":{F(humanScale)},\"roundTripMaxM\":{F(maxErr)},\"roundTripMeanM\":{F(sumErr / checks)},\"worst\":\"{worst}\"}}";
            File.WriteAllText(Path.Combine(job.@out, name + ".json"), meta);
            Debug.Log($"[MvBake] {name}: {n} frames, round trip max {maxErr * 1000:F2} mm ({worst}), mean {sumErr / checks * 1000:F3} mm");
        }
        handler.Dispose();
        checkHandler.Dispose();
        Debug.Log("[MvBake] done");
    }

    // RetargetBake's Unity humanoid bone -> PJSK bone map
    static List<(string human, string bone)> MapPairs()
    {
        var m = new List<(string, string)>
        {
            ("Hips", "Hip"), ("Spine", "Waist"), ("Chest", "Spine"), ("UpperChest", "Chest"),
            ("Neck", "Neck"), ("Head", "Head"),
        };
        foreach (var s in new[] { "Left", "Right" })
        {
            m.Add(($"{s}Shoulder", $"{s}_Shoulder"));
            m.Add(($"{s}UpperArm", $"{s}_Arm"));
            m.Add(($"{s}LowerArm", $"{s}_Elbow"));
            m.Add(($"{s}Hand", $"{s}_Wrist"));
            m.Add(($"{s}UpperLeg", $"{s}_Thigh"));
            m.Add(($"{s}LowerLeg", $"{s}_Knee"));
            m.Add(($"{s}Foot", $"{s}_Ankle"));
            m.Add(($"{s}Toes", $"{s}_Toe"));
            foreach (var (hf, pf) in new[] { ("Thumb", "Thumb"), ("Index", "Index"), ("Middle", "Middle"), ("Ring", "Ring"), ("Little", "Pinky") })
            {
                m.Add(($"{s} {hf} Proximal", $"{s}_{pf}_01"));
                m.Add(($"{s} {hf} Intermediate", $"{s}_{pf}_02"));
                m.Add(($"{s} {hf} Distal", $"{s}_{pf}_03"));
            }
        }
        return m;
    }
}
