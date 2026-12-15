using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using Unity.Collections;
using UnityEditor;
using UnityEngine;
using UnityEngine.Animations;
using UnityEngine.Experimental.Animations;
using UnityEngine.Playables;

// A live recording's muscle stream on a PJSK stand-in, with Unity's humanoid IK on the hands
// (hasu-web-reader PJSK cast swap in the live viewer). The live stream has muscles but no IK goals, so the
// goals come from the performer's own game Avatar: the stream's pose on it gives each hand's goal
// (AnimationHumanStream.GetGoalPositionFromPose / GetGoalRotationFromPose), expressed relative to the
// body and scaled by the two Avatars' humanScale, the way a clip's recorded goals carry over to another
// humanoid. Then the stand-in takes the same muscles and Unity's IK solves its arms to those goals.
//
//   Unity -batchmode -nographics -projectPath <this> -executeMethod LiveBake.Run -quit
//   env RB_JOB: {"stream":"<json>","rig":"<performer body bundle>","model":{"id":"07airi","glb":"Assets/Models/07airi_skel.glb"},
//                "out":"<json>","check":{"clipBundle":"<story motion bundle>","rig":"<Kaho body bundle>"}}
//   stream: {"t0":..,"fps":..,"frames":[{"m":[95 muscles],"p":[bodyPosition],"q":[bodyRotation]}]} (Unity axes, HumanTrait
//   muscle order: the live packets' HumanPose); writes {"bones":[..],"t0","fps","q":[frames x bones x (x,y,z,w)],
//   "handGaps":[[performer wrists, stand-in wrists without IK, target, with IK, error L, error R, body moved, body y]]}
//
// Checks it makes: the goals from a pose equal the goals a story clip recorded, on the Avatar the clips were made on
// (Kaho's: 0.00 cm, 0.00 deg on mot_00_01520's clips); the performer's goals are in metres (their left-right offset
// equals her posed wrists'); 2026-12-15, Megumi's 「ド！ド！ド！」 practice on Airi: IK lands both wrists on their goals
// (95% of frames within 0.002 model units), and her wrists at 561 s are 9.4 cm apart instead of 6.5 (Megumi's: 9.2).

public struct HumanPoseJob : IAnimationJob
{
    public NativeArray<MuscleHandle> handles;
    // muscle values in HumanTrait order (HumanPose.muscles, the stream's order); index[i] = handles[i]'s muscle
    public NativeArray<float> muscles;
    public NativeArray<int> index;
    public Vector3 bodyPos;
    public Quaternion bodyRot;
    // 0: set the pose, read the goals from it; 1: set the pose, solve IK to gp/gr; 2: pass the input clip
    // through, read its recorded goals (gp/gr) and the goals from its pose (gp2/gr2)
    public int mode;
    public NativeArray<Vector3> gp, gp2;
    public NativeArray<Quaternion> gr, gr2;
    // humanScale, bodyLocalPosition (3), bodyLocalRotation (4), isHumanStream
    public NativeArray<float> info;

    public void ProcessRootMotion(AnimationStream stream) { }

    public void ProcessAnimation(AnimationStream stream)
    {
        info[8] = stream.isHumanStream ? 1 : 0;
        if (!stream.isHumanStream) return;
        var h = stream.AsHuman();
        if (mode != 2)
        {
            for (int i = 0; i < handles.Length; i++) h.SetMuscle(handles[i], muscles[index[i]]);
            h.bodyLocalPosition = bodyPos;
            h.bodyLocalRotation = bodyRot;
        }
        info[0] = h.humanScale;
        var bp = h.bodyLocalPosition; var br = h.bodyLocalRotation;
        info[1] = bp.x; info[2] = bp.y; info[3] = bp.z;
        info[4] = br.x; info[5] = br.y; info[6] = br.z; info[7] = br.w;
        for (int k = 0; k < 2; k++)
        {
            var g = k == 0 ? AvatarIKGoal.LeftHand : AvatarIKGoal.RightHand;
            if (mode == 0)
            {
                gp[k] = h.GetGoalPositionFromPose(g);
                gr[k] = h.GetGoalRotationFromPose(g);
            }
            else if (mode == 1)
            {
                h.SetGoalPosition(g, gp[k]);
                h.SetGoalRotation(g, gr[k]);
                h.SetGoalWeightPosition(g, 1f);
                h.SetGoalWeightRotation(g, 1f);
            }
            else
            {
                gp[k] = h.GetGoalPosition(g);
                gr[k] = h.GetGoalRotation(g);
                gp2[k] = h.GetGoalPositionFromPose(g);
                gr2[k] = h.GetGoalRotationFromPose(g);
            }
        }
        if (mode == 1) h.SolveIK();
    }
}

public static class LiveBake
{
    [Serializable] class Frame { public float[] m; public float[] p; public float[] q; }
    [Serializable] class Stream { public float t0; public float fps; public Frame[] frames; }
    [Serializable] class Check { public string clipBundle; public string rig; }
    [Serializable] class Job { public string stream; public string rig; public RetargetBake.Model model; public string @out; public Check check; }

    static string F(float v) => v.ToString("R", CultureInfo.InvariantCulture);

    static int[] MuscleIndex(MuscleHandle[] handles)
    {
        var names = HumanTrait.MuscleName;
        // finger handles are named "LeftHand.Thumb.1 Stretched" where HumanTrait says "Left Thumb 1 Stretched"
        static string Norm(string n) => n.Replace("LeftHand.", "Left ").Replace("RightHand.", "Right ").Replace('.', ' ');
        return handles.Select(h => Array.IndexOf(names, Norm(h.name))).Select(i => i < 0 ? throw new Exception("unknown muscle handle") : i).ToArray();
    }

    public static void Run()
    {
        try { RunInner(); }
        catch (Exception e) { Debug.LogError("[LiveBake] " + e); EditorApplication.Exit(1); }
    }

    class Rig : IDisposable
    {
        public GameObject go; public Animator anim; public PlayableGraph graph; public AnimationScriptPlayable job;
        public HumanPoseJob data;
        public Rig(GameObject go, Animator anim, Playable input = default)
        {
            this.go = go; this.anim = anim;
            graph = PlayableGraph.Create("livebake");
            graph.SetTimeUpdateMode(DirectorUpdateMode.Manual);
            var handles = new MuscleHandle[MuscleHandle.muscleHandleCount];
            MuscleHandle.GetMuscleHandles(handles);
            data = new HumanPoseJob
            {
                handles = new NativeArray<MuscleHandle>(handles, Allocator.Persistent),
                muscles = new NativeArray<float>(handles.Length, Allocator.Persistent),
                index = new NativeArray<int>(MuscleIndex(handles), Allocator.Persistent),
                gp = new NativeArray<Vector3>(2, Allocator.Persistent), gp2 = new NativeArray<Vector3>(2, Allocator.Persistent),
                gr = new NativeArray<Quaternion>(2, Allocator.Persistent), gr2 = new NativeArray<Quaternion>(2, Allocator.Persistent),
                info = new NativeArray<float>(9, Allocator.Persistent),
                bodyRot = Quaternion.identity,
            };
            job = AnimationScriptPlayable.Create(graph, data, 1);
            var output = AnimationPlayableOutput.Create(graph, "out", anim);
            output.SetSourcePlayable(job);
            graph.Play();
        }
        public void Eval(int mode)
        {
            data.mode = mode;
            job.SetJobData(data);
            graph.Evaluate(0f);
        }
        public float Scale => data.info[0];
        public Vector3 BodyPos => new Vector3(data.info[1], data.info[2], data.info[3]);
        public Quaternion BodyRot => new Quaternion(data.info[4], data.info[5], data.info[6], data.info[7]);
        public void Dispose()
        {
            graph.Destroy();
            data.handles.Dispose(); data.muscles.Dispose(); data.index.Dispose(); data.gp.Dispose(); data.gp2.Dispose();
            data.gr.Dispose(); data.gr2.Dispose(); data.info.Dispose();
        }
    }

    static (GameObject, Animator, AssetBundle) LoadRig(string bundle)
    {
        var ab = AssetBundle.LoadFromFile(bundle) ?? throw new Exception($"can't load {bundle}");
        var objs = ab.LoadAllAssets();
        var avatar = objs.OfType<Avatar>().First(a => a.isHuman);
        var go = UnityEngine.Object.Instantiate(objs.OfType<GameObject>().First(g => g.transform.parent == null));
        // a fresh Animator: the prefab's own culls (CullUpdateTransforms, and nothing renders in batch mode), so a
        // PlayableGraph got no humanoid stream from it
        if (go.TryGetComponent<Animator>(out var old)) UnityEngine.Object.DestroyImmediate(old);
        var anim = go.AddComponent<Animator>();
        anim.avatar = avatar;
        anim.applyRootMotion = false;
        anim.cullingMode = AnimatorCullingMode.AlwaysAnimate;
        anim.enabled = true;
        go.SetActive(true);
        anim.Rebind();
        return (go, anim, ab);
    }

    static void RunInner()
    {
        var job = JsonUtility.FromJson<Job>(File.ReadAllText(Environment.GetEnvironmentVariable("RB_JOB")));
        AssetDatabase.Refresh();
        if (job.check != null && !string.IsNullOrEmpty(job.check.clipBundle)) CheckGoals(job.check);

        var stream = JsonUtility.FromJson<Stream>(File.ReadAllText(job.stream));
        var (perfGo, perfAnim, perfAb) = LoadRig(job.rig);
        var (airiGo, airiAnim, bones, hip) = RetargetBake.BuildModel(job.model);
        using var perf = new Rig(perfGo, perfAnim);
        using var airi = new Rig(airiGo, airiAnim);
        var perfL = perfAnim.GetBoneTransform(HumanBodyBones.LeftHand); var perfR = perfAnim.GetBoneTransform(HumanBodyBones.RightHand);
        var airiL = airiAnim.GetBoneTransform(HumanBodyBones.LeftHand); var airiR = airiAnim.GetBoneTransform(HumanBodyBones.RightHand);
        var airiHips = airiAnim.GetBoneTransform(HumanBodyBones.Hips);
        var p0 = stream.frames[0].p;
        var sbQ = new StringBuilder(); var sbD = new StringBuilder(); var sbA = new StringBuilder();
        double sumUnit = 0; int nUnit = 0;
        for (int f = 0; f < stream.frames.Length; f++)
        {
            var fr = stream.frames[f];
            var bodyPos = new Vector3(fr.p[0] - p0[0], fr.p[1], fr.p[2] - p0[2]);
            var bodyRot = new Quaternion(fr.q[0], fr.q[1], fr.q[2], fr.q[3]);
            foreach (var r in new[] { perf, airi })
            {
                for (int i = 0; i < fr.m.Length; i++) r.data.muscles[i] = fr.m[i];
                r.data.bodyPos = bodyPos; r.data.bodyRot = bodyRot;
            }
            // the performer: her goals from the pose, relative to her body, per unit of her humanScale
            perf.Eval(0);
            // bodyLocalPosition is normalized (per unit of humanScale, like HumanPose.bodyPosition); the goals
            // are in the rig's own units
            float ps = perf.Scale; var pb = perf.BodyPos * ps; var pq = perf.BodyRot;
            // unit check: the goals' left-right offset against her posed wrists' (metres)
            var goalGap = perf.data.gp[0] - perf.data.gp[1];
            var wristGap = perfL.position - perfR.position;
            if (wristGap.magnitude > 0.05f) { sumUnit += goalGap.magnitude / wristGap.magnitude; nUnit++; }
            var relP = new Vector3[2]; var relQ = new Quaternion[2];
            for (int k = 0; k < 2; k++)
            {
                relP[k] = Quaternion.Inverse(pq) * (perf.data.gp[k] - pb) / ps;
                relQ[k] = Quaternion.Inverse(pq) * perf.data.gr[k];
            }
            // the stand-in without IK (for the report), then with the goals on its own body
            airi.Eval(0);
            float gapNoIk = (airi.data.gp[0] - airi.data.gp[1]).magnitude;
            float s = airi.Scale; var ab = airi.BodyPos * s; var aq = airi.BodyRot;
            for (int k = 0; k < 2; k++)
            {
                airi.data.gp[k] = ab + aq * (relP[k] * s);
                airi.data.gr[k] = aq * relQ[k];
            }
            var target = airi.data.gp[0] - airi.data.gp[1];
            var tL = airi.data.gp[0]; var tR = airi.data.gp[1];
            airi.Eval(1);
            float gapIk = (airiL.position - airiR.position).magnitude;
            float errL = (airiL.position - tL).magnitude, errR = (airiR.position - tR).magnitude;
            var bodyAfter = airi.BodyPos * s;
            // Unity's own arm after IK, for checking a port: shoulder, elbow, wrist and the goal, per hand
            foreach (var (side, goal) in new[] { ("Left", tL), ("Right", tR) })
            {
                var ua = airiAnim.GetBoneTransform(side == "Left" ? HumanBodyBones.LeftUpperArm : HumanBodyBones.RightUpperArm);
                var la = airiAnim.GetBoneTransform(side == "Left" ? HumanBodyBones.LeftLowerArm : HumanBodyBones.RightLowerArm);
                var hd = side == "Left" ? airiL : airiR;
                foreach (var v in new[] { ua.position, la.position, hd.position, goal, airiHips.position })
                {
                    if (sbA.Length > 0) sbA.Append(',');
                    sbA.Append(F(v.x)).Append(',').Append(F(v.y)).Append(',').Append(F(v.z));
                }
            }
            foreach (var b in bones)
            {
                if (sbQ.Length > 0) sbQ.Append(',');
                var q = b.localRotation;
                sbQ.Append(F(q.x)).Append(',').Append(F(q.y)).Append(',').Append(F(q.z)).Append(',').Append(F(q.w));
            }
            if (sbD.Length > 0) sbD.Append(',');
            sbD.Append('[').Append(F(wristGap.magnitude)).Append(',').Append(F(gapNoIk)).Append(',').Append(F(target.magnitude)).Append(',').Append(F(gapIk))
               .Append(',').Append(F(errL)).Append(',').Append(F(errR)).Append(',').Append(F((bodyAfter - ab).magnitude)).Append(',').Append(F(ab.y)).Append(']');
            if (f == 0) Debug.Log($"[LiveBake] humanScale performer {ps:F4}, stand-in {s:F4}; isHumanStream {perf.data.info[8]} {airi.data.info[8]}");
        }
        Debug.Log($"[LiveBake] goal/wrist left-right gap ratio on the performer: {(nUnit > 0 ? sumUnit / nUnit : double.NaN):F4} over {nUnit} frames");
        var sb = new StringBuilder();
        sb.Append("{\"model\":\"").Append(job.model.id).Append("\",\"t0\":").Append(F(stream.t0)).Append(",\"fps\":").Append(F(stream.fps));
        sb.Append(",\"bones\":[").Append(string.Join(",", bones.Select(b => "\"" + b.name + "\""))).Append("]");
        sb.Append(",\"q\":[").Append(sbQ).Append("],\"handGaps\":[").Append(sbD).Append("],\"arms\":[").Append(sbA).Append("]}");
        File.WriteAllText(job.@out, sb.ToString());
        perfAb.Unload(true);
        Debug.Log($"[LiveBake] wrote {stream.frames.Length} frames to {job.@out}");
    }

    // The goals a story clip recorded, against the goals its own pose gives on the Avatar it was made
    // on (Kaho's body Avatar), relative to the body per unit of humanScale: if they agree, goals taken
    // from a pose are what the clips record.
    static void CheckGoals(Check check)
    {
        var (go, anim, rigAb) = LoadRig(check.rig);
        var ab = AssetBundle.LoadFromFile(check.clipBundle) ?? throw new Exception("clip bundle");
        var clips = new List<AnimationClip>();
        foreach (var o in ab.LoadAllAssets())
        {
            if (o is AnimationClip c && c.humanMotion) clips.Add(c);
            if (o is RuntimeAnimatorController rc) clips.AddRange(rc.animationClips.Where(c => c.humanMotion));
        }
        foreach (var clip in clips.Distinct().Where(c => !c.name.Contains("breathing")).Take(4))
        {
            var graph = PlayableGraph.Create("check");
            graph.SetTimeUpdateMode(DirectorUpdateMode.Manual);
            var cp = AnimationClipPlayable.Create(graph, clip);
            cp.SetApplyFootIK(false);
            var handles = new MuscleHandle[MuscleHandle.muscleHandleCount];
            MuscleHandle.GetMuscleHandles(handles);
            var data = new HumanPoseJob
            {
                handles = new NativeArray<MuscleHandle>(handles, Allocator.Persistent),
                muscles = new NativeArray<float>(handles.Length, Allocator.Persistent),
                index = new NativeArray<int>(MuscleIndex(handles), Allocator.Persistent),
                gp = new NativeArray<Vector3>(2, Allocator.Persistent), gp2 = new NativeArray<Vector3>(2, Allocator.Persistent),
                gr = new NativeArray<Quaternion>(2, Allocator.Persistent), gr2 = new NativeArray<Quaternion>(2, Allocator.Persistent),
                info = new NativeArray<float>(9, Allocator.Persistent), mode = 2, bodyRot = Quaternion.identity,
            };
            var job = AnimationScriptPlayable.Create(graph, data, 1);
            job.ConnectInput(0, cp, 0, 1f);
            AnimationPlayableOutput.Create(graph, "out", anim).SetSourcePlayable(job);
            graph.Play();
            var diffs = new List<float>(); var angs = new List<float>(); var spans = new List<float>();
            int n = Mathf.Max(1, Mathf.CeilToInt(clip.length * 30));
            for (int f = 0; f <= n; f++)
            {
                cp.SetTime(Mathf.Min(clip.length, f / 30f));
                graph.Evaluate(0f);
                float s = data.info[0];
                for (int k = 0; k < 2; k++)
                {
                    diffs.Add((data.gp[k] - data.gp2[k]).magnitude / s);
                    angs.Add(Quaternion.Angle(data.gr[k], data.gr2[k]));
                }
                spans.Add((data.gp[0] - data.gp[1]).magnitude);
            }
            diffs.Sort(); angs.Sort();
            Debug.Log($"[LiveBake] check {clip.name}: recorded vs from-pose hand goals, position median {diffs[diffs.Count / 2] * 100:F2} / max {diffs[^1] * 100:F2} (cm per unit humanScale), rotation median {angs[angs.Count / 2]:F2} / max {angs[^1]:F2} deg, hand span {spans.Average():F3}");
            graph.Destroy();
            data.handles.Dispose(); data.muscles.Dispose(); data.index.Dispose(); data.gp.Dispose(); data.gp2.Dispose();
            data.gr.Dispose(); data.gr2.Dispose(); data.info.Dispose();
        }
        ab.Unload(true);
        UnityEngine.Object.DestroyImmediate(go);
        rigAb.Unload(true);
    }

    // The PJSK models' Unity-built humanoid Avatars, for the live viewer's muscle solver (src/live/humanoid.ts): one
    // asset bundle of them (scripts/export_pjsk_avatars.py reads it into <model>_avatar.json, export_live_avatar.py's
    // format), plus, per model, the bone rotations HumanPoseHandler gives for a few muscle poses, to check the browser
    // solver against.
    //   env RB_JOB: {"models":[{"id":..,"glb":..}],"out":"<dir>","stream":"<optional stream json for the poses>"}
    [Serializable] class AvatarJob { public RetargetBake.Model[] models; public string @out; public string stream; }

    public static void ExportAvatars()
    {
        try { ExportAvatarsInner(); }
        catch (Exception e) { Debug.LogError("[LiveBake] " + e); EditorApplication.Exit(1); }
    }

    static void ExportAvatarsInner()
    {
        var job = JsonUtility.FromJson<AvatarJob>(File.ReadAllText(Environment.GetEnvironmentVariable("RB_JOB")));
        AssetDatabase.Refresh();
        Directory.CreateDirectory(job.@out);
        if (!AssetDatabase.IsValidFolder("Assets/Avatars")) AssetDatabase.CreateFolder("Assets", "Avatars");
        var paths = new List<string>();
        var poses = new List<(float[] m, Vector3 p, Quaternion q)>();
        var rnd = new System.Random(1234);
        poses.Add((new float[HumanTrait.MuscleCount], new Vector3(0, 1, 0), Quaternion.identity));
        for (int k = 0; k < 4; k++)
        {
            var m = new float[HumanTrait.MuscleCount];
            for (int i = 0; i < m.Length; i++) m[i] = (float)(rnd.NextDouble() * 2 - 1) * 0.8f;
            poses.Add((m, new Vector3(0, 1, 0), Quaternion.Euler(0, 30 * k, 0)));
        }
        if (!string.IsNullOrEmpty(job.stream))
        {
            var st = JsonUtility.FromJson<Stream>(File.ReadAllText(job.stream));
            foreach (var f in new[] { st.frames.Length / 4, st.frames.Length / 2, st.frames.Length * 9 / 10 })
            {
                var fr = st.frames[f];
                poses.Add((fr.m, new Vector3(0, fr.p[1], 0), new Quaternion(fr.q[0], fr.q[1], fr.q[2], fr.q[3])));
            }
        }
        foreach (var model in job.models)
        {
            var (go, anim, bones, hip) = RetargetBake.BuildModel(model);
            var path = $"Assets/Avatars/{model.id}.asset";
            AssetDatabase.DeleteAsset(path);
            var avatar = UnityEngine.Object.Instantiate(anim.avatar);
            avatar.name = model.id + "Avatar";
            AssetDatabase.CreateAsset(avatar, path);
            paths.Add(path);
            // HumanPoseHandler's bones for each pose (local rotations, Unity axes; the hip's world position)
            var handler = new HumanPoseHandler(anim.avatar, go.transform);
            var sb = new StringBuilder();
            sb.Append("{\"model\":\"").Append(model.id).Append("\",\"humanScale\":").Append(F(anim.humanScale));
            sb.Append(",\"bones\":[").Append(string.Join(",", bones.Select(b => "\"" + b.name + "\""))).Append("],\"poses\":[");
            for (int pi = 0; pi < poses.Count; pi++)
            {
                var (m, p, q) = poses[pi];
                var pose = new HumanPose { bodyPosition = p, bodyRotation = q, muscles = (float[])m.Clone() };
                handler.SetHumanPose(ref pose);
                if (pi > 0) sb.Append(',');
                sb.Append("{\"m\":[").Append(string.Join(",", m.Select(F))).Append("],\"p\":[").Append(F(p.x)).Append(',').Append(F(p.y)).Append(',').Append(F(p.z));
                sb.Append("],\"q\":[").Append(F(q.x)).Append(',').Append(F(q.y)).Append(',').Append(F(q.z)).Append(',').Append(F(q.w)).Append("],\"r\":[");
                sb.Append(string.Join(",", bones.Select(b => { var r = b.localRotation; return $"{F(r.x)},{F(r.y)},{F(r.z)},{F(r.w)}"; })));
                var hp = hip.position;
                sb.Append("],\"hip\":[").Append(F(hp.x)).Append(',').Append(F(hp.y)).Append(',').Append(F(hp.z)).Append("]}");
            }
            sb.Append("]}");
            File.WriteAllText(Path.Combine(job.@out, model.id + "_poses.json"), sb.ToString());
            handler.Dispose();
            UnityEngine.Object.DestroyImmediate(go);
        }
        AssetDatabase.SaveAssets();
        var build = new AssetBundleBuild { assetBundleName = "pjsk_avatars", assetNames = paths.ToArray() };
        var manifest = BuildPipeline.BuildAssetBundles(job.@out, new[] { build }, BuildAssetBundleOptions.UncompressedAssetBundle, BuildTarget.StandaloneOSX);
        if (manifest == null) throw new Exception("asset bundle build failed");
        Debug.Log($"[LiveBake] {paths.Count} avatars -> {Path.Combine(job.@out, "pjsk_avatars")}");
    }

    // The game's own Avatars under HumanPoseHandler, for checking the browser solver's body frame and centre of mass:
    // per rig, the hips' world position and rotation for a few muscle poses (seeded random, body rotation turned).
    //   env RB_JOB: {"rigs":[{"id":..,"bundle":"<prefix-stripped body FBX bundle>"}],"out":"<dir>"}
    [Serializable] class RigEntry { public string id; public string bundle; }
    [Serializable] class RigPoseJob2 { public RigEntry[] rigs; public string @out; }

    public static void RigPoses()
    {
        try { RigPosesInner(); }
        catch (Exception e) { Debug.LogError("[LiveBake] " + e); EditorApplication.Exit(1); }
    }

    static void RigPosesInner()
    {
        var job = JsonUtility.FromJson<RigPoseJob2>(File.ReadAllText(Environment.GetEnvironmentVariable("RB_JOB")));
        Directory.CreateDirectory(job.@out);
        var rnd = new System.Random(4321);
        var poses = new List<(float[] m, Vector3 p, Quaternion q)> { (new float[HumanTrait.MuscleCount], new Vector3(0, 1, 0), Quaternion.identity) };
        for (int k = 0; k < 6; k++)
        {
            var m = new float[HumanTrait.MuscleCount];
            for (int i = 0; i < m.Length; i++) m[i] = (float)(rnd.NextDouble() * 2 - 1) * 0.6f;
            poses.Add((m, new Vector3(0.1f * k, 1, -0.05f * k), Quaternion.Euler(10 * k, 40 * k, -5 * k)));
        }
        foreach (var rig in job.rigs)
        {
            var (go, anim, ab) = LoadRig(rig.bundle);
            var handler = new HumanPoseHandler(anim.avatar, go.transform);
            var hips = anim.GetBoneTransform(HumanBodyBones.Hips);
            var sb = new StringBuilder("{\"id\":\"" + rig.id + "\",\"poses\":[");
            for (int pi = 0; pi < poses.Count; pi++)
            {
                var (m, p, q) = poses[pi];
                var pose = new HumanPose { bodyPosition = p, bodyRotation = q, muscles = (float[])m.Clone() };
                handler.SetHumanPose(ref pose);
                var hp = hips.position; var hr = hips.rotation;
                if (pi > 0) sb.Append(',');
                sb.Append("{\"m\":[").Append(string.Join(",", m.Select(F))).Append("],\"p\":[").Append(F(p.x)).Append(',').Append(F(p.y)).Append(',').Append(F(p.z));
                sb.Append("],\"q\":[").Append(F(q.x)).Append(',').Append(F(q.y)).Append(',').Append(F(q.z)).Append(',').Append(F(q.w));
                sb.Append("],\"hipsP\":[").Append(F(hp.x)).Append(',').Append(F(hp.y)).Append(',').Append(F(hp.z));
                sb.Append("],\"hipsR\":[").Append(F(hr.x)).Append(',').Append(F(hr.y)).Append(',').Append(F(hr.z)).Append(',').Append(F(hr.w)).Append("]}");
            }
            sb.Append("]}");
            File.WriteAllText(Path.Combine(job.@out, rig.id + ".json"), sb.ToString());
            handler.Dispose();
            UnityEngine.Object.DestroyImmediate(go);
            ab.Unload(true);
            Debug.Log($"[LiveBake] rig poses {rig.id}");
        }
    }
}
