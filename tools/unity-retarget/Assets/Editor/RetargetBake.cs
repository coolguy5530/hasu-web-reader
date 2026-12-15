using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using UnityEditor;
using UnityEngine;
using UnityEngine.Animations;
using UnityEngine.Experimental.Animations;
using UnityEngine.Playables;

// Unity's own humanoid retargeting for the hasu-web-reader PJSK cast swap (scripts/pjsk_bake_motions.py
// drives it). For each PJSK model: a humanoid Avatar built by AvatarBuilder from the model's skeleton
// (a skeleton-only GLB imported by glTFast) and the Hasu -> PJSK bone mapping. For each Hasu motion
// bundle: its humanoid clips, played on that Avatar through a PlayableGraph, the story clips with
// Unity's humanoid IK on the hand goals recorded in the clip (HandGoalsIK), and the PJSK bones
// recorded per frame. Nothing here solves or blends by hand: Avatar, muscle retargeting and IK are
// Unity's.
//
//   Unity -batchmode -nographics -projectPath tools/unity-retarget -executeMethod RetargetBake.Run -quit
//   env RB_JOB = job JSON: {"fps":30,"out":"<dir>","models":[{"id":"05minori","glb":"Assets/Models/05minori_skel.glb"}],
//                           "motions":[{"id":"mot_00_01520","bundle":"<file>"}]}
//   writes <out>/<model>/<motion>.json: {"bones":[...],"fps":30,"clips":{"m_00_01520@l":{"length":..,"q":[..],"hip":[..]}}}
//   (per clip, frame-major: q = frames x bones x (x,y,z,w), hip = frames x (x,y,z); Unity's axes)

// Unity's humanoid IK on the clip's own goals: weight 1 on the hand goals (their positions and
// rotations stay what the clip recorded, retargeted to this Avatar), then Unity's solver.
public struct HandGoalsIK : IAnimationJob
{
    public void ProcessRootMotion(AnimationStream stream) { }
    public void ProcessAnimation(AnimationStream stream)
    {
        var h = stream.AsHuman();
        foreach (var g in new[] { AvatarIKGoal.LeftHand, AvatarIKGoal.RightHand })
        {
            h.SetGoalWeightPosition(g, 1f);
            h.SetGoalWeightRotation(g, 1f);
        }
        h.SolveIK();
    }
}

public static class RetargetBake
{
    [Serializable] class Model { public string id; public string glb; }
    [Serializable] class Motion { public string id; public string bundle; }
    [Serializable] class Job { public float fps = 30; public string @out; public Model[] models; public Motion[] motions; }

    // Unity humanoid bone -> PJSK bone (the reader's pjskRetarget.ts BONE_MAP, through Hasu's Avatar)
    static readonly List<(string human, string bone)> Map = BuildMap();

    static List<(string, string)> BuildMap()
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

    // story clips (in / action / loop / out, with variants such as @r@i) and the breathing layer;
    // the hand-grip layers play at weight 0 in the story and aren't baked
    static readonly Regex StoryClip = new Regex(@"^m_\d+_\d+(@[a-z])*@[iaol]$");
    const string Breathing = "m_breathing@l";

    static string F(float v) => v.ToString("R", CultureInfo.InvariantCulture);

    public static void Run()
    {
        try { RunInner(); }
        catch (Exception e) { Debug.LogError("[RetargetBake] " + e); EditorApplication.Exit(1); }
    }

    static void RunInner()
    {
        var jobPath = Environment.GetEnvironmentVariable("RB_JOB") ?? throw new Exception("missing env RB_JOB");
        var job = JsonUtility.FromJson<Job>(File.ReadAllText(jobPath));
        AssetDatabase.Refresh();

        // every motion's clips, once
        var motionClips = new List<(string id, AnimationClip[] clips)>();
        foreach (var mo in job.motions)
        {
            var ab = AssetBundle.LoadFromFile(mo.bundle);
            if (ab == null) throw new Exception($"can't load bundle {mo.bundle}");
            var clips = new Dictionary<string, AnimationClip>();
            foreach (var o in ab.LoadAllAssets())
            {
                if (o is AnimationClip c) clips[c.name] = c;
                if (o is RuntimeAnimatorController rc) foreach (var c2 in rc.animationClips) clips[c2.name] = c2;
            }
            var keep = clips.Values.Where(c => c.humanMotion && (StoryClip.IsMatch(c.name) || c.name == Breathing)).ToArray();
            motionClips.Add((mo.id, keep));
            ab.Unload(false);
        }

        foreach (var model in job.models)
        {
            var (go, animator, bones, hip) = BuildModel(model);
            var dir = Path.Combine(job.@out, model.id);
            Directory.CreateDirectory(dir);
            foreach (var (id, clips) in motionClips)
            {
                var sb = new StringBuilder();
                sb.Append("{\"model\":\"").Append(model.id).Append("\",\"motion\":\"").Append(id).Append("\",\"fps\":").Append(F(job.fps));
                sb.Append(",\"bones\":[").Append(string.Join(",", bones.Select(b => "\"" + b.name + "\""))).Append("],\"clips\":{");
                for (int ci = 0; ci < clips.Length; ci++)
                {
                    if (ci > 0) sb.Append(',');
                    Bake(sb, clips[ci], animator, bones, hip, job.fps, ik: clips[ci].name != Breathing);
                }
                sb.Append("}}");
                File.WriteAllText(Path.Combine(dir, id + ".json"), sb.ToString());
            }
            Debug.Log($"[RetargetBake] {model.id}: {motionClips.Count} motions");
            UnityEngine.Object.DestroyImmediate(go);
        }
        Debug.Log("[RetargetBake] done");
    }

    static (GameObject, Animator, Transform[], Transform) BuildModel(Model model)
    {
        var prefab = AssetDatabase.LoadAssetAtPath<GameObject>(model.glb);
        if (prefab == null) throw new Exception($"no model at {model.glb}");
        var go = UnityEngine.Object.Instantiate(prefab);
        go.name = model.id;
        var all = go.GetComponentsInChildren<Transform>(true);
        var byName = new Dictionary<string, Transform>();
        foreach (var t in all) if (!byName.ContainsKey(t.name)) byName[t.name] = t;
        var mapped = Map.Where(m => byName.ContainsKey(m.bone)).ToList();
        var desc = new HumanDescription
        {
            human = mapped.Select(m => new HumanBone { humanName = m.human, boneName = m.bone, limit = new HumanLimit { useDefaultValues = true } }).ToArray(),
            skeleton = all.Select(t => new SkeletonBone { name = t.name, position = t.localPosition, rotation = t.localRotation, scale = t.localScale }).ToArray(),
            upperArmTwist = 0.5f, lowerArmTwist = 0.5f, upperLegTwist = 0.5f, lowerLegTwist = 0.5f,
            armStretch = 0.05f, legStretch = 0.05f, feetSpacing = 0f, hasTranslationDoF = false,
        };
        var avatar = AvatarBuilder.BuildHumanAvatar(go, desc);
        if (!avatar.isValid || !avatar.isHuman) throw new Exception($"{model.id}: avatar build failed");
        var missing = Map.Where(m => !byName.ContainsKey(m.bone)).Select(m => m.bone).ToArray();
        Debug.Log($"[RetargetBake] {model.id}: humanoid avatar, {mapped.Count} bones" + (missing.Length > 0 ? $", unmapped {string.Join(" ", missing)}" : ""));
        if (!go.TryGetComponent<Animator>(out var animator)) animator = go.AddComponent<Animator>();
        animator.avatar = avatar;
        animator.applyRootMotion = false;
        return (go, animator, mapped.Select(m => byName[m.bone]).ToArray(), byName["Hip"]);
    }

    static void Bake(StringBuilder sb, AnimationClip clip, Animator animator, Transform[] bones, Transform hip, float fps, bool ik)
    {
        var graph = PlayableGraph.Create("bake");
        graph.SetTimeUpdateMode(DirectorUpdateMode.Manual);
        var output = AnimationPlayableOutput.Create(graph, "out", animator);
        var cp = AnimationClipPlayable.Create(graph, clip);
        cp.SetApplyFootIK(false); // the game's story states have Foot IK off
        if (ik)
        {
            var job = AnimationScriptPlayable.Create(graph, new HandGoalsIK(), 1);
            job.ConnectInput(0, cp, 0, 1f);
            output.SetSourcePlayable(job);
        }
        else output.SetSourcePlayable(cp);
        graph.Play();
        int n = Mathf.Max(1, Mathf.CeilToInt(clip.length * fps - 1e-4f));
        var q = new StringBuilder();
        var h = new StringBuilder();
        for (int f = 0; f <= n; f++)
        {
            cp.SetTime(Mathf.Min(clip.length, f / fps));
            graph.Evaluate(0f);
            foreach (var b in bones)
            {
                if (q.Length > 0) q.Append(',');
                var r = b.localRotation;
                q.Append(F(r.x)).Append(',').Append(F(r.y)).Append(',').Append(F(r.z)).Append(',').Append(F(r.w));
            }
            if (h.Length > 0) h.Append(',');
            var p = hip.localPosition;
            h.Append(F(p.x)).Append(',').Append(F(p.y)).Append(',').Append(F(p.z));
        }
        graph.Destroy();
        sb.Append('"').Append(clip.name).Append("\":{\"length\":").Append(F(clip.length)).Append(",\"frames\":").Append(n + 1);
        sb.Append(",\"q\":[").Append(q).Append("],\"hip\":[").Append(h).Append("]}");
    }
}
