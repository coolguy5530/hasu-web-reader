using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using UnityEditor;
using UnityEngine;
using UnityEngine.Animations;
using UnityEngine.Playables;

// Project Sekai 3D MV dances as Unity humanoid poses (hasu-web-reader's MV section, docs/pjsk-mv.md). The MV's
// character timeline holds generic Transform clips (motion_<mv>_<pos>[_male]) bound to the PJSK body prefab's own
// hierarchy (Position/PositionOffset/Hip/...). Each clip plays on the game's body prefab through a PlayableGraph,
// generic, and HumanPoseHandler reads the humanoid pose from an Avatar built on that body (RetargetBake.BuildAvatar),
// so a Hasu member can be posed from it by HumanoidSolver as in a Fes×LIVE. The formation (the animated Position and
// PositionOffset above Hip) is stored apart, in the body's own units, so replaying the pose on another body's
// humanScale doesn't rescale where she stands. Playback and the humanoid pose are Unity's.
//
//   Unity -batchmode -nographics -projectPath <this> -executeMethod MvBake.Run -quit
//   env MB_JOB: {"fps":30,"bakes":[{"out":"<dir>","body":"<body bundle>","prefab":"body","clipBundle":"<character timeline
//   bundle>","clips":["motion_0002_02"]}, ...]}; prefab is the body bundle's root for the position's prefabType
//   (Sekai.Core.ModelPrefabType: 0 body, 1 sit_body, 2 guitar_body). Each bake writes <out>/<clip>.bin, frames x 116 float32 (Unity axes): 95 muscles (HumanTrait order), bodyPosition xyz (per unit
//   of humanScale, Position/PositionOffset at identity), bodyRotation xyzw, then Position's and PositionOffset's local
//   position xyz and rotation xyzw; and <out>/<clip>.json (fps, frames, length, humanScale, checks; "still" when no joint
//   moved 5 cm: a layer such as a bone-scale clip, not a dance). A frame f is at
//   f / fps; the last frame is the last whole one within the clip.
public static class MvBake
{
    [Serializable] class Bake { public string @out; public string body; public string prefab = "body"; public string clipBundle; public string[] clips; }
    [Serializable] class Job { public float fps = 30; public Bake[] bakes; }

    const int Stride = 116;
    static string F(float v) => v.ToString("R", CultureInfo.InvariantCulture);

    public static void Run()
    {
        try { RunInner(); }
        catch (Exception e) { Debug.LogError("[MvBake] " + e); EditorApplication.Exit(1); }
    }

    static void RunInner()
    {
        var job = JsonUtility.FromJson<Job>(File.ReadAllText(Environment.GetEnvironmentVariable("MB_JOB") ?? throw new Exception("missing env MB_JOB")));
        // a bundle file loads once per process
        var bundles = new Dictionary<string, AssetBundle>();
        AssetBundle Load(string path) => bundles.TryGetValue(path, out var b) ? b
            : bundles[path] = AssetBundle.LoadFromFile(path) ?? throw new Exception($"can't load {path}");
        var missing = new List<string>();
        foreach (var bake in job.bakes) RunBake(bake, job.fps, Load, missing);
        if (missing.Count > 0) throw new Exception($"clips not found: {string.Join(", ", missing)}");
        Debug.Log("[MvBake] done");
    }

    static void RunBake(Bake job, float fps, Func<string, AssetBundle> load, List<string> missing)
    {
        Directory.CreateDirectory(job.@out);
        var prefab = load(job.body).LoadAllAssets<GameObject>().FirstOrDefault(g => g.name == job.prefab && g.transform.parent == null)
            ?? throw new Exception($"no `{job.prefab}` prefab in {job.body}");
        var go = UnityEngine.Object.Instantiate(prefab);
        go.name = job.prefab;
        var all = go.GetComponentsInChildren<Transform>(true);
        var rest = all.ToDictionary(t => t, t => (t.localPosition, t.localRotation, t.localScale));
        var (avatar, map, byName) = RetargetBake.BuildAvatar(go, $"{Path.GetFileName(job.body)}/{job.prefab}");
        var position = byName["Position"];
        var offset = byName["PositionOffset"];
        // the Avatar's muscle zero is this rest pose: a T-pose has the upper arms level
        var arm = byName["Left_Elbow"].position - byName["Left_Arm"].position;
        Debug.Log($"[MvBake] rest: left upper arm {Vector3.Angle(arm, Vector3.ProjectOnPlane(arm, Vector3.up)):F1} deg from level");

        // playback: a generic Animator (no Avatar, no controller, never culled) so the clip's Transform curves drive
        // the bones as in the game
        if (!go.TryGetComponent<Animator>(out var animator)) animator = go.AddComponent<Animator>();
        animator.runtimeAnimatorController = null;
        animator.cullingMode = AnimatorCullingMode.AlwaysAnimate;
        animator.applyRootMotion = false;
        animator.avatar = avatar;
        animator.Rebind();
        float humanScale = animator.humanScale;
        animator.avatar = null;
        animator.Rebind();
        var handler = new HumanPoseHandler(avatar, go.transform);
        // a second copy for the read/write check: the read pose written back through the same Avatar (it checks the
        // pose's encoding only, not playback or another body)
        var check = UnityEngine.Object.Instantiate(prefab);
        var checkAll = check.GetComponentsInChildren<Transform>(true).GroupBy(t => t.name).ToDictionary(g => g.Key, g => g.First());
        var checkHandler = new HumanPoseHandler(avatar, check.transform);
        var joints = map.Select(m => m.bone).ToArray();
        var restWorld = joints.ToDictionary(j => j, j => byName[j].position);

        var clips = load(job.clipBundle).LoadAllAssets<AnimationClip>().GroupBy(c => c.name).ToDictionary(g => g.Key, g => g.First());
        foreach (var name in job.clips)
        {
            if (!clips.TryGetValue(name, out var clip)) { missing.Add($"{name} ({job.clipBundle})"); continue; }
            foreach (var kv in rest) { kv.Key.localPosition = kv.Value.localPosition; kv.Key.localRotation = kv.Value.localRotation; kv.Key.localScale = kv.Value.localScale; }
            var graph = PlayableGraph.Create("mvbake");
            graph.SetTimeUpdateMode(DirectorUpdateMode.Manual);
            var output = AnimationPlayableOutput.Create(graph, "out", animator);
            var cp = AnimationClipPlayable.Create(graph, clip);
            cp.SetApplyFootIK(false);
            output.SetSourcePlayable(cp);
            graph.Play();

            int n = Mathf.FloorToInt(clip.length * fps + 1e-3f) + 1;
            var buf = new float[n * Stride];
            var pose = new HumanPose();
            float maxErr = 0, sumErr = 0, moved = 0; string worst = "";
            int checks = 0;
            for (int f = 0; f < n; f++)
            {
                cp.SetTime(f / fps);
                graph.Evaluate(0f);
                int o = f * Stride;
                foreach (var j in joints) moved = Mathf.Max(moved, (byName[j].position - restWorld[j]).magnitude);
                // the formation, then the pose without it
                var pp = position.localPosition; var pr = position.localRotation;
                var op = offset.localPosition; var or = offset.localRotation;
                buf[o + 102] = pp.x; buf[o + 103] = pp.y; buf[o + 104] = pp.z;
                buf[o + 105] = pr.x; buf[o + 106] = pr.y; buf[o + 107] = pr.z; buf[o + 108] = pr.w;
                buf[o + 109] = op.x; buf[o + 110] = op.y; buf[o + 111] = op.z;
                buf[o + 112] = or.x; buf[o + 113] = or.y; buf[o + 114] = or.z; buf[o + 115] = or.w;
                position.localPosition = Vector3.zero; position.localRotation = Quaternion.identity;
                offset.localPosition = Vector3.zero; offset.localRotation = Quaternion.identity;
                handler.GetHumanPose(ref pose);
                Array.Copy(pose.muscles, 0, buf, o, 95);
                buf[o + 95] = pose.bodyPosition.x; buf[o + 96] = pose.bodyPosition.y; buf[o + 97] = pose.bodyPosition.z;
                buf[o + 98] = pose.bodyRotation.x; buf[o + 99] = pose.bodyRotation.y; buf[o + 100] = pose.bodyRotation.z; buf[o + 101] = pose.bodyRotation.w;
                if (f % 10 == 0)
                {
                    var p2 = pose;
                    checkHandler.SetHumanPose(ref p2);
                    foreach (var j in joints)
                    {
                        var e = ((byName[j].position - go.transform.position) - (checkAll[j].position - check.transform.position)).magnitude;
                        sumErr += e;
                        checks++;
                        if (e > maxErr) { maxErr = e; worst = $"{j} @ frame {f}"; }
                    }
                }
                // the formation back (the check compared both bodies without it), in case the clip doesn't animate it every frame
                position.localPosition = pp; position.localRotation = pr;
                offset.localPosition = op; offset.localRotation = or;
            }
            graph.Destroy();
            // a clip that leaves the body at rest is either one that didn't play (which the read/write check can't see) or a
            // layer, not a dance: MV 0060's motion_0060_03_scale, a second Character1 track scaling bones under the dance.
            // It's flagged ("still") for the exporter to sort out, not baked as a dance.
            bool still = moved < 0.05f;
            if (still) Debug.LogWarning($"[MvBake] {name}: no joint moved more than {moved * 1000:F1} mm from rest (a layer, or it didn't play)");
            var bytes = new byte[buf.Length * 4];
            Buffer.BlockCopy(buf, 0, bytes, 0, bytes.Length);
            File.WriteAllBytes(Path.Combine(job.@out, name + ".bin"), bytes);
            var meta = $"{{\"clip\":\"{name}\",\"fps\":{F(fps)},\"frames\":{n},\"length\":{F(clip.length)},\"stride\":{Stride},\"humanScale\":{F(humanScale)},"
                + $"\"still\":{(still ? "true" : "false")},\"maxMovedM\":{F(moved)},\"readWriteMaxM\":{F(maxErr)},\"readWriteMeanM\":{F(sumErr / Mathf.Max(1, checks))},\"worst\":\"{worst}\"}}";
            File.WriteAllText(Path.Combine(job.@out, name + ".json"), meta);
            Debug.Log($"[MvBake] {name}: {n} frames, joints moved up to {moved:F2} m; read/write max {maxErr * 1000:F2} mm ({worst}), mean {sumErr / Mathf.Max(1, checks) * 1000:F3} mm");
        }
        handler.Dispose();
        checkHandler.Dispose();
        UnityEngine.Object.DestroyImmediate(go);
        UnityEngine.Object.DestroyImmediate(check);
    }
}
