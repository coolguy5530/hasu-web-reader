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
    [Serializable] internal class Model { public string id; public string glb; }
    [Serializable] class Motion { public string id; public string bundle; }
    [Serializable] class Rig { public string id; public string bundle; }
    [Serializable] class Job { public float fps = 30; public string @out; public Model[] models; public Motion[] motions; public Rig[] rigs; }

    // Unity humanoid bone -> PJSK bone (the reader's pjskRetarget.ts BONE_MAP, through Hasu's Avatar)
    internal static readonly List<(string human, string bone)> Map = BuildMap();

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

    // Hand props across rigs (env RB_JOB with "rigs": the Hasu body bundles, each with the game's own
    // humanoid Avatar). A bone's rotation with its postQ applied is Unity's normalized humanoid frame,
    // and at zero muscles every Avatar's normalized frames coincide, so posing a Hasu rig and a PJSK
    // model with HumanPoseHandler into the zero human pose gives Q = (PJSK hand)^-1 * (Hasu hand) =
    // postQ_pjsk * postQ_hasu^-1: a prop held at L in the Hasu hand sits at Q * L in the PJSK hand.
    // Also measured over seeded random muscle poses (maxDevDeg, ~9 degrees): that compares the two hands
    // in body space, which differ because Unity derives muscle axes from each Avatar's own rest bones
    // (mostly the torso: see HandDrift), not the hand-local postQ relation, which is pose-independent. Writes <out>/hands.json
    // {"<rig>": {"<model>": {"LeftHand": [x,y,z,w], "RightHand": [..], "maxDevDeg": ..}}} (Unity axes).
    public static void HandFrames()
    {
        try { HandFramesInner(); }
        catch (Exception e) { Debug.LogError("[RetargetBake] " + e); EditorApplication.Exit(1); }
    }

    static void HandFramesInner()
    {
        var job = JsonUtility.FromJson<Job>(File.ReadAllText(Environment.GetEnvironmentVariable("RB_JOB")));
        AssetDatabase.Refresh();
        var hands = new[] { HumanBodyBones.LeftHand, HumanBodyBones.RightHand };
        var poses = new List<float[]> { new float[HumanTrait.MuscleCount] };
        var rnd = new System.Random(1234);
        for (int k = 0; k < 24; k++)
        {
            var m = new float[HumanTrait.MuscleCount];
            for (int i = 0; i < m.Length; i++) m[i] = (float)(rnd.NextDouble() * 2 - 1) * 0.8f;
            poses.Add(m);
        }
        var models = job.models.Select(BuildModel).ToArray();
        var sb = new StringBuilder("{");
        bool firstRig = true;
        foreach (var rig in job.rigs)
        {
            var ab = AssetBundle.LoadFromFile(rig.bundle);
            if (ab == null) throw new Exception($"can't load bundle {rig.bundle}");
            var objs = ab.LoadAllAssets();
            var avatar = objs.OfType<Avatar>().FirstOrDefault(a => a.isHuman) ?? throw new Exception($"{rig.id}: no humanoid Avatar");
            var prefab = objs.OfType<GameObject>().FirstOrDefault(g => g.transform.parent == null) ?? throw new Exception($"{rig.id}: no model");
            var hasu = UnityEngine.Object.Instantiate(prefab);
            if (!hasu.TryGetComponent<Animator>(out var hasuAnim)) hasuAnim = hasu.AddComponent<Animator>();
            hasuAnim.avatar = avatar;
            var hasuHandler = new HumanPoseHandler(avatar, hasu.transform);
            if (!firstRig) sb.Append(',');
            firstRig = false;
            sb.Append('"').Append(rig.id).Append("\":{");
            for (int mi = 0; mi < models.Length; mi++)
            {
                var (go, anim, _, _) = models[mi];
                var handler = new HumanPoseHandler(anim.avatar, go.transform);
                if (mi > 0) sb.Append(',');
                sb.Append('"').Append(job.models[mi].id).Append("\":{");
                float maxDev = 0;
                foreach (var hb in hands)
                {
                    var hasuBone = hasuAnim.GetBoneTransform(hb);
                    var pjskBone = anim.GetBoneTransform(hb);
                    Quaternion first = Quaternion.identity;
                    for (int pi = 0; pi < poses.Count; pi++)
                    {
                        var pose = new HumanPose { bodyPosition = new Vector3(0, 1, 0), bodyRotation = Quaternion.identity, muscles = poses[pi] };
                        hasuHandler.SetHumanPose(ref pose);
                        var pose2 = new HumanPose { bodyPosition = new Vector3(0, 1, 0), bodyRotation = Quaternion.identity, muscles = poses[pi] };
                        handler.SetHumanPose(ref pose2);
                        var wh = Quaternion.Inverse(hasu.transform.rotation) * hasuBone.rotation;
                        var wp = Quaternion.Inverse(go.transform.rotation) * pjskBone.rotation;
                        var q = Quaternion.Inverse(wp) * wh;
                        if (pi == 0) first = q;
                        else maxDev = Mathf.Max(maxDev, Quaternion.Angle(first, q));
                    }
                    sb.Append('"').Append(hb).Append("\":[").Append(F(first.x)).Append(',').Append(F(first.y)).Append(',').Append(F(first.z)).Append(',').Append(F(first.w)).Append("],");
                }
                sb.Append("\"maxDevDeg\":").Append(F(maxDev)).Append('}');
                Debug.Log($"[RetargetBake] {rig.id} -> {job.models[mi].id}: hand frames, max deviation {maxDev:F3} deg over {poses.Count} poses");
                handler.Dispose();
            }
            sb.Append('}');
            hasuHandler.Dispose();
            UnityEngine.Object.DestroyImmediate(hasu);
            ab.Unload(true);
        }
        sb.Append('}');
        Directory.CreateDirectory(job.@out);
        File.WriteAllText(Path.Combine(job.@out, "hands.json"), sb.ToString());
        Debug.Log("[RetargetBake] hands done");
    }

    // Diagnostic for HandFrames' drift: one muscle at a time (+-1, the rest 0) on a Hasu rig and a PJSK
    // model, how far Q moves from its zero-pose value, and how far the muscle turns its own bone on each
    // Avatar (a different turn = different muscle limits or signs). Logs the muscles that move Q.
    public static void HandDrift()
    {
        try { HandDriftInner(); }
        catch (Exception e) { Debug.LogError("[RetargetBake] " + e); EditorApplication.Exit(1); }
    }

    static void HandDriftInner()
    {
        var job = JsonUtility.FromJson<Job>(File.ReadAllText(Environment.GetEnvironmentVariable("RB_JOB")));
        AssetDatabase.Refresh();
        var (go, anim, _, _) = BuildModel(job.models[0]);
        var pjskH = new HumanPoseHandler(anim.avatar, go.transform);
        foreach (var rig in job.rigs)
        {
            var ab = AssetBundle.LoadFromFile(rig.bundle);
            var objs = ab.LoadAllAssets();
            var avatar = objs.OfType<Avatar>().First(a => a.isHuman);
            var hasu = UnityEngine.Object.Instantiate(objs.OfType<GameObject>().First(g => g.transform.parent == null));
            if (!hasu.TryGetComponent<Animator>(out var hasuAnim)) hasuAnim = hasu.AddComponent<Animator>();
            hasuAnim.avatar = avatar;
            var hasuH = new HumanPoseHandler(avatar, hasu.transform);
            Quaternion Pose(HumanPoseHandler h, GameObject root, Animator a, HumanBodyBones b, float[] m)
            {
                var pose = new HumanPose { bodyPosition = new Vector3(0, 1, 0), bodyRotation = Quaternion.identity, muscles = (float[])m.Clone() };
                h.SetHumanPose(ref pose);
                return Quaternion.Inverse(root.transform.rotation) * a.GetBoneTransform(b).rotation;
            }
            var zero = new float[HumanTrait.MuscleCount];
            foreach (var hb in new[] { HumanBodyBones.LeftHand, HumanBodyBones.RightHand })
            {
                var q0 = Quaternion.Inverse(Pose(pjskH, go, anim, hb, zero)) * Pose(hasuH, hasu, hasuAnim, hb, zero);
                for (int i = 0; i < HumanTrait.MuscleCount; i++)
                {
                    var bone = (HumanBodyBones)HumanTrait.BoneFromMuscle(i);
                    float worstQ = 0, hasuTurn = 0, pjskTurn = 0;
                    foreach (var v in new[] { -1f, 1f })
                    {
                        var m = new float[HumanTrait.MuscleCount];
                        m[i] = v;
                        var q = Quaternion.Inverse(Pose(pjskH, go, anim, hb, m)) * Pose(hasuH, hasu, hasuAnim, hb, m);
                        worstQ = Mathf.Max(worstQ, Quaternion.Angle(q0, q));
                        // the muscle's own bone, local turn from the zero pose
                        var hz = hasuAnim.GetBoneTransform(bone); var pz = anim.GetBoneTransform(bone);
                        if (hz == null || pz == null) continue;
                        Pose(hasuH, hasu, hasuAnim, hb, zero); var hl0 = hz.localRotation;
                        Pose(hasuH, hasu, hasuAnim, hb, m); var hl1 = hz.localRotation;
                        Pose(pjskH, go, anim, hb, zero); var pl0 = pz.localRotation;
                        Pose(pjskH, go, anim, hb, m); var pl1 = pz.localRotation;
                        hasuTurn = Mathf.Max(hasuTurn, Quaternion.Angle(hl0, hl1));
                        pjskTurn = Mathf.Max(pjskTurn, Quaternion.Angle(pl0, pl1));
                    }
                    if (worstQ > 0.5f)
                        Debug.Log($"[RetargetBake] drift {rig.id} {hb}: muscle {i} {HumanTrait.MuscleName[i]} moves Q {worstQ:F2} deg; turns {bone} {hasuTurn:F1} deg on Hasu, {pjskTurn:F1} deg on PJSK");
                }
            }
            hasuH.Dispose();
            UnityEngine.Object.DestroyImmediate(hasu);
            ab.Unload(true);
        }
        pjskH.Dispose();
        Debug.Log("[RetargetBake] drift done");
    }

    internal static (GameObject, Animator, Transform[], Transform) BuildModel(Model model)
    {
        var prefab = AssetDatabase.LoadAssetAtPath<GameObject>(model.glb);
        if (prefab == null) throw new Exception($"no model at {model.glb}");
        var go = UnityEngine.Object.Instantiate(prefab);
        go.name = model.id;
        var (avatar, mapped, byName) = BuildAvatar(go, model.id);
        if (!go.TryGetComponent<Animator>(out var animator)) animator = go.AddComponent<Animator>();
        animator.avatar = avatar;
        animator.applyRootMotion = false;
        return (go, animator, mapped.Select(m => byName[m.bone]).ToArray(), byName["Hip"]);
    }

    // A humanoid Avatar on a PJSK skeleton's current (rest) pose, with Map and the game Avatars' settings; also used by
    // MvBake on the game's own body prefab
    internal static (Avatar, List<(string human, string bone)>, Dictionary<string, Transform>) BuildAvatar(GameObject go, string id)
    {
        var all = go.GetComponentsInChildren<Transform>(true);
        var byName = new Dictionary<string, Transform>();
        foreach (var t in all) if (!byName.ContainsKey(t.name)) byName[t.name] = t;
        var mapped = Map.Where(m => byName.ContainsKey(m.bone)).ToList();
        var desc = new HumanDescription
        {
            human = mapped.Select(m => new HumanBone { humanName = m.human, boneName = m.bone, limit = new HumanLimit { useDefaultValues = true } }).ToArray(),
            skeleton = all.Select(t => new SkeletonBone { name = t.name, position = t.localPosition, rotation = t.localRotation, scale = t.localScale }).ToArray(),
            // the game's own Avatars' settings (every Hasu body Avatar checked: KahDeA/LbA/TrA, KozDeA,
            // SayDeA, TsuDeA), so the stand-in's humanoid splits limb roll like the one the motions were
            // made on; Unity's defaults (0.5) put part of the forearm roll on the hand and skew both
            // the baked arms and the hand-prop frames by up to ~9 degrees
            upperArmTwist = 1f, lowerArmTwist = 0f, upperLegTwist = 1f, lowerLegTwist = 0f,
            armStretch = 0.05f, legStretch = 0.05f, feetSpacing = 0f, hasTranslationDoF = false,
        };
        var avatar = AvatarBuilder.BuildHumanAvatar(go, desc);
        if (!avatar.isValid || !avatar.isHuman) throw new Exception($"{id}: avatar build failed");
        var missing = Map.Where(m => !byName.ContainsKey(m.bone)).Select(m => m.bone).ToArray();
        Debug.Log($"[RetargetBake] {id}: humanoid avatar, {mapped.Count} bones" + (missing.Length > 0 ? $", unmapped {string.Join(" ", missing)}" : ""));
        return (avatar, mapped, byName);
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
