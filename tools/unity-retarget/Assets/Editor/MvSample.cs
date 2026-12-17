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
// local position, rotation and scale per frame. Face clips need the game's face instead ("prefabBundle" / "prefab"):
// it is the root, and the blendshape weights of its SkinnedMeshRenderer at "renderer" (e.g. "Face") are recorded.
// Unity does the curve evaluation; nothing here interpolates.
//
//   Unity -batchmode -nographics -projectPath <this> -executeMethod MvSample.Run -quit
//   env MS_JOB: {"fps":60,"out":"<dir>","clipBundle":"<bundle>","clips":["main_camera_0002"],"paths":[{"hash":3326594866,"name":"hca5kGW"}]}
//           or {"fps":60,"out":"<dir>","clipBundle":"<bundle>","clips":["face_0002_01"],"prefabBundle":"<face bundle>","prefab":"face","renderer":"Face"}
//   writes <out>/<clip>.json: {"clip","fps","frames","length","paths":[hash..],"data":[frame-major: per path px,py,pz, qx,qy,qz,qw, sx,sy,sz]}
//   or, for a renderer, {"clip","fps","frames","length","shapes":[name..],"data":[frame-major: per shape weight 0-100]}
//   (Unity axes; a frame f is at f / fps, the last whole frame within the clip). Several jobs in one run: {"jobs":[...]}.
public static class MvSample
{
    [Serializable] class PathName { public uint hash; public string name; }
    [Serializable] class Jobs { public Job[] jobs; }
    [Serializable] class Job
    {
        public float fps = 60; public string @out; public string clipBundle; public string[] clips; public PathName[] paths;
        public string prefabBundle; public string prefab; public string renderer;
    }

    static string F(float v) => v.ToString("R", CultureInfo.InvariantCulture);

    public static void Run()
    {
        try { RunInner(); }
        catch (Exception e) { Debug.LogError("[MvSample] " + e); EditorApplication.Exit(1); }
    }

    static void RunInner()
    {
        var text = File.ReadAllText(Environment.GetEnvironmentVariable("MS_JOB") ?? throw new Exception("missing env MS_JOB"));
        var list = JsonUtility.FromJson<Jobs>(text)?.jobs;
        if (list == null || list.Length == 0) list = new[] { JsonUtility.FromJson<Job>(text) };
        // a bundle file loads once per process
        var bundles = new Dictionary<string, AssetBundle>();
        AssetBundle Load(string path) => bundles.TryGetValue(path, out var b) ? b
            : bundles[path] = AssetBundle.LoadFromFile(path) ?? throw new Exception($"can't load {path}");
        var missing = new List<string>();
        foreach (var job in list) RunJob(job, Load, missing);
        if (missing.Count > 0) throw new Exception($"clips not found: {string.Join(", ", missing)}");
        Debug.Log("[MvSample] done");
    }

    static void RunJob(Job job, Func<string, AssetBundle> load, List<string> missing)
    {
        Directory.CreateDirectory(job.@out);
        GameObject root;
        SkinnedMeshRenderer smr = null;
        string[] shapes = Array.Empty<string>();
        if (!string.IsNullOrEmpty(job.prefab))
        {
            var prefab = load(job.prefabBundle).LoadAllAssets<GameObject>().FirstOrDefault(g => g.name == job.prefab && g.transform.parent == null)
                ?? throw new Exception($"no `{job.prefab}` in {job.prefabBundle}");
            root = UnityEngine.Object.Instantiate(prefab);
            root.name = job.prefab;
            smr = root.transform.Find(job.renderer)?.GetComponent<SkinnedMeshRenderer>() ?? throw new Exception($"no SkinnedMeshRenderer at {job.renderer}");
            shapes = Enumerable.Range(0, smr.sharedMesh.blendShapeCount).Select(i => smr.sharedMesh.GetBlendShapeName(i)).ToArray();
        }
        else root = new GameObject("rig");
        var nodes = (job.paths ?? Array.Empty<PathName>()).Select(p =>
        {
            var c = new GameObject(p.name).transform;
            c.SetParent(root.transform, false);
            return c;
        }).ToArray();
        if (!root.TryGetComponent<Animator>(out var animator)) animator = root.AddComponent<Animator>();
        animator.runtimeAnimatorController = null;
        animator.avatar = null;
        animator.cullingMode = AnimatorCullingMode.AlwaysAnimate;
        animator.applyRootMotion = false;

        var clips = load(job.clipBundle).LoadAllAssets<AnimationClip>().GroupBy(c => c.name).ToDictionary(g => g.Key, g => g.First());
        foreach (var name in job.clips)
        {
            if (!clips.TryGetValue(name, out var clip)) { missing.Add($"{name} ({job.clipBundle})"); continue; }
            foreach (var n in nodes) { n.localPosition = Vector3.zero; n.localRotation = Quaternion.identity; n.localScale = Vector3.one; }
            if (smr) for (int i = 0; i < shapes.Length; i++) smr.SetBlendShapeWeight(i, 0);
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
                if (smr)
                    for (int i = 0; i < shapes.Length; i++)
                    {
                        if (sb.Length > 0) sb.Append(',');
                        sb.Append(F(smr.GetBlendShapeWeight(i)));
                    }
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
            var header = smr
                ? $"\"shapes\":[{string.Join(",", shapes.Select(n => "\"" + n + "\""))}]"
                : $"\"paths\":[{string.Join(",", job.paths.Select(p => p.hash))}]";
            File.WriteAllText(Path.Combine(job.@out, name + ".json"),
                $"{{\"clip\":\"{name}\",\"fps\":{F(job.fps)},\"frames\":{frames},\"length\":{F(clip.length)},{header},\"data\":[{sb}]}}");
            Debug.Log($"[MvSample] {name}: {frames} frames, {nodes.Length} paths");
        }
        UnityEngine.Object.DestroyImmediate(root);
    }
}
