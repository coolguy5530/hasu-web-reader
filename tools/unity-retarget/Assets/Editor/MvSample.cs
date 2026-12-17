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

// Samples a PJSK MV's Transform clips (the camera rig, props) as Unity plays them, without the rig itself: a compiled
// clip keeps only CRC32 hashes of its paths, so each hash gets a direct child whose name has that CRC32
// (scripts/pjsk_forge_names.py), and the clip, played generic through a PlayableGraph, drives those children. Records each one's
// local position, rotation and scale per frame. Unity does the curve evaluation; nothing here interpolates.
//
//   Unity -batchmode -nographics -projectPath <this> -executeMethod MvSample.Run -quit
//   env MS_JOB: {"fps":60,"out":"<dir>","clipBundle":"<bundle>","clips":["main_camera_0002"],"paths":[{"hash":3326594866,"name":"hca5kGW"}]}
//   writes <out>/<clip>.json: {"clip","fps","frames","length","paths":[hash..],"data":[frame-major: per path px,py,pz, qx,qy,qz,qw, sx,sy,sz]}
//   (Unity axes; a frame f is at f / fps, the last whole frame within the clip)
public static class MvSample
{
    [Serializable] class PathName { public uint hash; public string name; }
    [Serializable] class Job { public float fps = 60; public string @out; public string clipBundle; public string[] clips; public PathName[] paths; }

    static string F(float v) => v.ToString("R", CultureInfo.InvariantCulture);

    public static void Run()
    {
        try { RunInner(); }
        catch (Exception e) { Debug.LogError("[MvSample] " + e); EditorApplication.Exit(1); }
    }

    static void RunInner()
    {
        var job = JsonUtility.FromJson<Job>(File.ReadAllText(Environment.GetEnvironmentVariable("MS_JOB") ?? throw new Exception("missing env MS_JOB")));
        Directory.CreateDirectory(job.@out);
        var root = new GameObject("rig");
        var nodes = job.paths.Select(p =>
        {
            var c = new GameObject(p.name).transform;
            c.SetParent(root.transform, false);
            return c;
        }).ToArray();
        var animator = root.AddComponent<Animator>();
        animator.cullingMode = AnimatorCullingMode.AlwaysAnimate;
        animator.applyRootMotion = false;

        var ab = AssetBundle.LoadFromFile(job.clipBundle) ?? throw new Exception($"can't load {job.clipBundle}");
        var clips = ab.LoadAllAssets<AnimationClip>().GroupBy(c => c.name).ToDictionary(g => g.Key, g => g.First());
        var missing = new List<string>();
        foreach (var name in job.clips)
        {
            if (!clips.TryGetValue(name, out var clip)) { missing.Add(name); continue; }
            foreach (var n in nodes) { n.localPosition = Vector3.zero; n.localRotation = Quaternion.identity; n.localScale = Vector3.one; }
            var graph = PlayableGraph.Create("mvsample");
            graph.SetTimeUpdateMode(DirectorUpdateMode.Manual);
            var output = AnimationPlayableOutput.Create(graph, "out", animator);
            var cp = AnimationClipPlayable.Create(graph, clip);
            output.SetSourcePlayable(cp);
            graph.Play();
            int frames = Mathf.FloorToInt(clip.length * job.fps + 1e-3f) + 1;
            var sb = new StringBuilder();
            for (int f = 0; f < frames; f++)
            {
                cp.SetTime(f / job.fps);
                graph.Evaluate(0f);
                foreach (var n in nodes)
                {
                    if (sb.Length > 0) sb.Append(',');
                    var p = n.localPosition; var q = n.localRotation; var s = n.localScale;
                    sb.Append(F(p.x)).Append(',').Append(F(p.y)).Append(',').Append(F(p.z)).Append(',');
                    sb.Append(F(q.x)).Append(',').Append(F(q.y)).Append(',').Append(F(q.z)).Append(',').Append(F(q.w)).Append(',');
                    sb.Append(F(s.x)).Append(',').Append(F(s.y)).Append(',').Append(F(s.z));
                }
            }
            graph.Destroy();
            File.WriteAllText(Path.Combine(job.@out, name + ".json"),
                $"{{\"clip\":\"{name}\",\"fps\":{F(job.fps)},\"frames\":{frames},\"length\":{F(clip.length)},\"paths\":[{string.Join(",", job.paths.Select(p => p.hash))}],\"data\":[{sb}]}}");
            Debug.Log($"[MvSample] {name}: {frames} frames, {nodes.Length} paths");
        }
        if (missing.Count > 0) throw new Exception($"clips not in {job.clipBundle}: {string.Join(", ", missing)}");
        Debug.Log("[MvSample] done");
    }
}
