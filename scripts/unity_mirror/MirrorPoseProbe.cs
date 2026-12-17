using System;
using System.Collections;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using HasuProbe;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.Animations;
using UnityEngine.Playables;
using UnityEngine.TestTools;

/// <summary>
/// What Unity makes of a story motion's clips, mirrored ones included (m_MuscleClip.m_Mirror): each motion group's
/// @i/@a/@l/@o clips are played on Kaho's own Animator (manifest group 0, the costume) through an AnimationClipPlayable
/// (Foot IK off, as the game's states), evaluated at fixed times, and read back with HumanPoseHandler.GetHumanPose:
/// muscles, bodyPosition, bodyRotation (Unity space). Ground truth for scripts/unity_assets.py's mirror.
/// Writes <outDir>/<motion>_pose.json.
/// </summary>
public class MirrorPoseProbe
{
    static readonly CultureInfo Inv = CultureInfo.InvariantCulture;
    static string F(float v) => float.IsFinite(v) ? Math.Round(v, 6).ToString("G", Inv) : "null";

    [UnityTest, Timeout(1800000)]
    public IEnumerator RecordHumanPoses()
    {
        LogAssert.ignoreFailingMessages = true;
        var man = Probe.LoadManifest();
        Directory.CreateDirectory(man.outDir);
        var main = Probe.LoadGroup(man.groups[0]);
        Assert.IsNotNull(main, "costume bundle (group 0) didn't load");
        var prefabName = main.GetAllAssetNames().FirstOrDefault(n => main.LoadAsset<GameObject>(n) != null);
        Assert.IsNotNull(prefabName, "no prefab in group 0");
        var go = UnityEngine.Object.Instantiate(main.LoadAsset<GameObject>(prefabName));
        var allTransforms = go.GetComponentsInChildren<Transform>(true);
        var animator = go.GetComponentsInChildren<Animator>(true).FirstOrDefault(a => a.avatar != null && a.avatar.isHuman);
        if (animator == null)
        {
            var avatars = Resources.FindObjectsOfTypeAll<Avatar>().Where(a => a.isHuman).ToArray();
            var body = allTransforms.FirstOrDefault(t => t.name.EndsWith("DeA") && t.name.StartsWith("SC"));
            Assert.IsNotNull(body, "no SC*DeA body root");
            var av = avatars.FirstOrDefault(a => a.name.StartsWith(body.name)) ?? avatars.FirstOrDefault(a => !a.name.Contains("Face"));
            animator = body.gameObject.GetComponent<Animator>() ?? body.gameObject.AddComponent<Animator>();
            animator.avatar = av;
        }
        animator.applyRootMotion = false;
        animator.cullingMode = AnimatorCullingMode.AlwaysAnimate;
        animator.runtimeAnimatorController = null;
        Probe.Log($"animator on {animator.name}, avatar {animator.avatar.name}, humanScale {animator.humanScale}");
        var handler = new HumanPoseHandler(animator.avatar, animator.transform);
        var pose = new HumanPose();
        yield return null;

        foreach (var g in man.groups.Skip(1))
        {
            var bundle = Probe.LoadGroup(g);
            var all = bundle.LoadAllAssets();
            var clips = all.OfType<AnimationClip>().Concat(all.OfType<RuntimeAnimatorController>().SelectMany(c => c.animationClips))
                .Distinct().Where(c => c.name.StartsWith("m_" + g.name.Substring(4) + "@")).ToArray();
            var sb = new StringBuilder();
            sb.Append("{\"motion\":\"").Append(g.name).Append("\",\"humanScale\":").Append(F(animator.humanScale)).Append(",\"clips\":{");
            bool firstClip = true;
            foreach (var clip in clips)
            {
                var graph = PlayableGraph.Create("mirror");
                graph.SetTimeUpdateMode(DirectorUpdateMode.Manual);
                var output = AnimationPlayableOutput.Create(graph, "out", animator);
                var p = AnimationClipPlayable.Create(graph, clip);
                p.SetApplyFootIK(false);
                p.SetApplyPlayableIK(false);
                output.SetSourcePlayable(p);
                graph.Play();
                if (!firstClip) sb.Append(',');
                firstClip = false;
                sb.Append('"').Append(clip.name).Append("\":{\"length\":").Append(F(clip.length)).Append(",\"frames\":[");
                int n = Math.Max(2, Mathf.CeilToInt(clip.length * 10f) + 1);
                for (int i = 0; i < n; i++)
                {
                    float t = Math.Min(clip.length, i / 10f);
                    p.SetTime(t);
                    graph.Evaluate(0f);
                    handler.GetHumanPose(ref pose);
                    if (i > 0) sb.Append(',');
                    sb.Append("{\"t\":").Append(F(t)).Append(",\"bodyPosition\":[").Append(F(pose.bodyPosition.x)).Append(',').Append(F(pose.bodyPosition.y)).Append(',').Append(F(pose.bodyPosition.z))
                      .Append("],\"bodyRotation\":[").Append(F(pose.bodyRotation.x)).Append(',').Append(F(pose.bodyRotation.y)).Append(',').Append(F(pose.bodyRotation.z)).Append(',').Append(F(pose.bodyRotation.w))
                      .Append("],\"muscles\":[").Append(string.Join(",", pose.muscles.Select(F))).Append("]}");
                }
                sb.Append("]}");
                graph.Destroy();
                Probe.Log($"{g.name} {clip.name}: {n} frames");
            }
            sb.Append("}}");
            File.WriteAllText(Path.Combine(man.outDir, g.name + "_pose.json"), sb.ToString());
            yield return null;
        }
        handler.Dispose();
        UnityEngine.Object.Destroy(go);
        Probe.Log("mirror probe done");
    }
}
