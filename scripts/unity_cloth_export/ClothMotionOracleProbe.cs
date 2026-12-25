using System;
using System.Collections;
using System.Collections.Generic;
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

/// <summary>
/// Records how the game's own MagicaCloth 2 moves a costume's cloth while the costume plays one of the game's story
/// motions (Unity's Animator retargets it onto the costume's own Avatar), as ground truth for src/engine/cloth.ts
/// (scripts/cloth_check.ts oracle, which replays the recorded pose). Manifest: two groups, the costume first, then
/// the motion bundle (HASU_ORACLE_MOTION = its container, e.g. mot_00_20911). Run in play mode:
///   HASU_PROBE_MANIFEST=<manifest.json> HASU_ORACLE_MOTION=mot_00_20911 Unity -batchmode -projectPath <BundleProbe> \
///     -runTests -testPlatform PlayMode -testFilter ClothMotionOracleProbe -testResults <xml> -logFile <log>
/// Writes <outDir>/<costume>_<motion>_oracle.json (version 3): per frame the animated pose the cloth simulated from
/// (every non-SP transform's local position and rotation, read in MagicaManager.OnPreSimulation), the SP bones as
/// MagicaCloth wrote them (OnPostSimulation: world positions and rotations), every cloth's particles (base position and
/// rotation, simulated position) and every 5th skirt vertex (start of the next frame, when MagicaCloth has put bone cloth
/// transforms back to their initial local poses, so only a mesh cloth's are its result), in glTF space.
/// HASU_ORACLE_LOG_SKIN=<cloth name> logs which transforms each of that cloth's proxy vertices is skinned to.
///
/// Motion (60 fps): 10 frames at rest, then the motion's @a then @l (looped) from frame 10, where the cloth is reset
/// to the new pose (what the reader does when a character's first motion snaps her out of the rest pose).
///
/// A live stream's motion instead: HASU_ORACLE_POSES=<poses.json> (live_stream_poses.py: a member's recorded HumanPose
/// at 60 fps) with a manifest of the costume group alone; each frame from 10 sets the pose with
/// HumanPoseHandler.SetHumanPose (the Animator off). Writes <costume>_stream_<HASU_ORACLE_TAG>_oracle.json.
/// Inspix.SubBoneController and FaceBonesCopier are missing scripts here, so helper bones stay at rest; the replay
/// uses the same recorded pose, so both solvers see the same body.
/// </summary>
[Serializable] public class StreamPoseFrame { public float t; public float[] bodyPosition; public float[] bodyRotation; public float[] muscles; }
[Serializable] public class StreamPoseFile { public float fps; public float t0; public StreamPoseFrame[] frames; }
public class ClothMotionOracleProbe
{
    static readonly CultureInfo Inv = CultureInfo.InvariantCulture;
    static string F(float v) => Math.Round(v, 5).ToString("G", Inv);
    static string V3Gltf(Vector3 v) => $"[{F(-v.x)},{F(v.y)},{F(v.z)}]";
    static string QGltf(Quaternion q) => $"[{F(q.x)},{F(-q.y)},{F(-q.z)},{F(q.w)}]";

    const int RestFrames = 10;

    /// <summary>
    /// The game's MagicaCloth timing, 50 Hz and at most 5 steps a frame (Inspix.MagicaCloth.MagicaClothCalculate.
    /// SetSimulationSettings, called by StoryModelSpaceManager.Init and InLiveSettingChanger.SwitchToLiveSceneSetting).
    /// HASU_ORACLE_HZ / HASU_ORACLE_STEPS override it (90 / 3 are MagicaCloth's defaults, which captures before
    /// 2026-12-17 ran at). Call in play mode: MagicaManager ignores it before.
    /// </summary>
    static void SetGameTiming()
    {
        int hz = int.TryParse(Environment.GetEnvironmentVariable("HASU_ORACLE_HZ"), out var h) ? h : 50;
        int steps = int.TryParse(Environment.GetEnvironmentVariable("HASU_ORACLE_STEPS"), out var s) ? s : 5;
        var mm = Type.GetType("MagicaCloth2.MagicaManager, MagicaClothV2");
        Assert.IsNotNull(mm, "MagicaManager not found");
        mm.GetMethod("SetSimulationFrequency").Invoke(null, new object[] { hz });
        mm.GetMethod("SetMaxSimulationCountPerFrame").Invoke(null, new object[] { steps });
        Probe.Log($"MagicaCloth timing: {mm.GetMethod("GetSimulationFrequency").Invoke(null, null)} Hz, " +
                  $"{mm.GetMethod("GetMaxSimulationCountPerFrame").Invoke(null, null)} steps a frame at most");
    }

    [UnityTest, Timeout(1800000)]
    public IEnumerator RecordMotionOracle()
    {
        LogAssert.ignoreFailingMessages = true;
        Time.captureFramerate = 60;
        var man = Probe.LoadManifest();
        Directory.CreateDirectory(man.outDir);
        var posePath = Environment.GetEnvironmentVariable("HASU_ORACLE_POSES");
        var poses = string.IsNullOrEmpty(posePath) ? null : JsonUtility.FromJson<StreamPoseFile>(File.ReadAllText(posePath));
        var motionName = poses != null ? "stream_" + (Environment.GetEnvironmentVariable("HASU_ORACLE_TAG") ?? "poses")
            : Environment.GetEnvironmentVariable("HASU_ORACLE_MOTION");
        int motionFrames = poses != null ? poses.frames.Length
            : int.TryParse(Environment.GetEnvironmentVariable("HASU_ORACLE_FRAMES"), out var mf) ? mf : 480;
        Assert.IsFalse(string.IsNullOrEmpty(motionName), "HASU_ORACLE_MOTION not set");
        Assert.AreEqual(poses != null ? 1 : 2, man.groups.Length,
            poses != null ? "manifest: the costume group only" : "manifest: costume group, then motion group");

        var camGo = new GameObject("Main Camera");
        camGo.tag = "MainCamera";
        camGo.AddComponent<Camera>().transform.SetPositionAndRotation(new Vector3(0f, 0.9f, 3.0f), Quaternion.Euler(0f, 180f, 0f));

        var g = man.groups[0];
        var main = Probe.LoadGroup(g);
        Assert.IsNotNull(main, $"failed to load {g.name}");
        var prefabName = main.GetAllAssetNames().FirstOrDefault(n => main.LoadAsset<GameObject>(n) != null);
        AnimationClip[] clips = Array.Empty<AnimationClip>();
        AnimationClip clipA = null, clipL = null;
        if (poses == null)
        {
            var motionBundle = Probe.LoadGroup(man.groups[1]);
            Assert.IsNotNull(motionBundle, "failed to load the motion bundle");
            var allMotion = motionBundle.LoadAllAssets();
            Probe.Log("motion bundle assets: " + string.Join(", ", allMotion.Select(o => $"{o.GetType().Name}:{o.name}")));
            clips = allMotion.OfType<AnimationClip>()
                .Concat(allMotion.OfType<RuntimeAnimatorController>().SelectMany(c => c.animationClips))
                .Concat(Resources.FindObjectsOfTypeAll<AnimationClip>().Where(c => c.name.Contains(motionName.Substring(4))))
                .Distinct().ToArray();
            Probe.Log("motion clips: " + string.Join(", ", clips.Select(c => $"{c.name} {c.length:F2}s human={c.humanMotion}")));
            clipA = clips.FirstOrDefault(c => c.name.EndsWith("@a"));
            clipL = clips.FirstOrDefault(c => c.name.EndsWith("@l") && !c.name.Contains("breathing"));
            Assert.IsNotNull(clipA, "no @a clip");
            Assert.IsNotNull(clipL, "no @l clip");
        }

        var go = UnityEngine.Object.Instantiate(main.LoadAsset<GameObject>(prefabName));
        var allTransforms = go.GetComponentsInChildren<Transform>(true);

        // The body's Animator: the prefab's own, else one added on the body model root with the body Avatar
        var animator = go.GetComponentsInChildren<Animator>(true).FirstOrDefault(a => a.avatar != null && a.avatar.isHuman);
        if (animator == null)
        {
            var avatars = Resources.FindObjectsOfTypeAll<Avatar>().Where(a => a.isHuman).ToArray();
            Probe.Log("no prefab Animator; human avatars loaded: " + string.Join(", ", avatars.Select(a => a.name)));
            var body = allTransforms.FirstOrDefault(t => t.name.EndsWith("DeA") && t.name.StartsWith("SC"));
            Assert.IsNotNull(body, "no SC*DeA body root");
            var av = avatars.FirstOrDefault(a => a.name.StartsWith(body.name)) ?? avatars.FirstOrDefault(a => !a.name.Contains("Face"));
            Assert.IsNotNull(av, "no body Avatar");
            animator = body.gameObject.GetComponent<Animator>() ?? body.gameObject.AddComponent<Animator>();
            animator.avatar = av;
        }
        animator.applyRootMotion = false;
        animator.cullingMode = AnimatorCullingMode.AlwaysAnimate;
        animator.runtimeAnimatorController = null;
        var handler = poses != null ? new HumanPoseHandler(animator.avatar, animator.transform) : null;
        if (poses != null) animator.enabled = false; // the stream's pose comes from SetHumanPose alone
        Probe.Log($"animator on {animator.name}, avatar {animator.avatar.name}" + (poses != null ? $"; {motionFrames} stream poses from {poses.t0} s" : ""));

        var cloths = go.GetComponentsInChildren<MonoBehaviour>(true)
                       .Where(b => b != null && b.GetType().FullName == "MagicaCloth2.MagicaCloth").ToArray();
        foreach (var cl in cloths)
        {
            var sd = cl.GetType().GetProperty("SerializeData")?.GetValue(cl);
            // ClothUpdateMode.Unscaled (2; e.g. 3019102201's WaistRibbon02) runs on Time.unscaledDeltaTime, which here is
            // the wall clock, not the 60 fps captureFramerate (a batch-mode frame takes a fraction of 1/60 s, so such a
            // cloth stepped every ~4 frames). In the game, at timeScale 1, both clocks agree: run it on game time.
            var um = sd?.GetType().GetField("updateMode");
            if (um != null && Convert.ToInt32(um.GetValue(sd)) == 2)
            {
                um.SetValue(sd, Enum.ToObject(um.FieldType, 0));
                Probe.Log($"{cl.gameObject.name}: updateMode Unscaled -> Normal (game time)");
            }
            var cull = sd?.GetType().GetField("cullingSettings")?.GetValue(sd);
            if (cull != null)
            {
                var cm = cull.GetType().GetField("cameraCullingMode");
                if (cm != null) cm.SetValue(cull, Enum.ToObject(cm.FieldType, 0));
                var dcl = cull.GetType().GetField("distanceCullingLength")?.GetValue(cull);
                dcl?.GetType().GetField("use")?.SetValue(dcl, false);
            }
        }
        // HASU_ORACLE_ABLATE=restore,limit,bend,collide,backstop,gravity,friction: switch those constraints off on the skirt (paired with
        // cloth_check's CLOTH_* knobs, to find which one our solver does differently)
        var ablate = (Environment.GetEnvironmentVariable("HASU_ORACLE_ABLATE") ?? "").Split(',').Where(x => x.Length > 0).ToHashSet();
        var ablateTargetEnv = Environment.GetEnvironmentVariable("HASU_ORACLE_ABLATE_TARGET") ?? "Skirt";
        var ablateTarget = ablateTargetEnv.StartsWith("Extension_") ? ablateTargetEnv : "Extension_MagicaCloth_" + ablateTargetEnv;
        foreach (var cl in cloths.Where(c => c.gameObject.name == ablateTarget))
        {
            var sd = cl.GetType().GetProperty("SerializeData")?.GetValue(cl);
            object Sub(string n) => sd.GetType().GetField(n).GetValue(sd);
            void Set(object o, string n, object v) { var f = o.GetType().GetField(n); f.SetValue(o, f.FieldType.IsEnum ? Enum.ToObject(f.FieldType, v) : v); }
            if (ablate.Contains("restore")) Set(Sub("angleRestorationConstraint"), "useAngleRestoration", false);
            if (ablate.Contains("limit")) Set(Sub("angleLimitConstraint"), "useAngleLimit", false);
            if (ablate.Contains("bend")) Set(Sub("triangleBendingConstraint"), "stiffness", 0f);
            if (ablate.Contains("collide")) Set(Sub("colliderCollisionConstraint"), "mode", 0);
            if (ablate.Contains("backstop")) Set(Sub("motionConstraint"), "useBackstop", false);
            if (ablate.Contains("gravity")) sd.GetType().GetField("gravity").SetValue(sd, 0f);
            if (ablate.Contains("friction")) Set(Sub("colliderCollisionConstraint"), "friction", 0f);
        }
        Probe.Log("ablate: " + string.Join(",", ablate) + " on " + ablateTarget);
        float deadline = Time.realtimeSinceStartup + 20f;
        int validCount = 0;
        while (Time.realtimeSinceStartup < deadline)
        {
            validCount = cloths.Count(cl => (bool)(cl.GetType().GetMethod("IsValid")?.Invoke(cl, null) ?? false));
            if (validCount == cloths.Length) break;
            System.Threading.Thread.Sleep(50);
            yield return null;
        }
        foreach (var cl in cloths) cl.GetType().GetMethod("SetParameterChange")?.Invoke(cl, null);
        yield return null;
        SetGameTiming();
        Probe.Log($"motion oracle {g.name} {motionName}: {cloths.Length} MagicaCloth, {validCount} IsValid");
        // HASU_ORACLE_LOG_SKIN=<cloth name>: which transforms each proxy vertex is skinned to (team-level arrays)
        var logSkin = Environment.GetEnvironmentVariable("HASU_ORACLE_LOG_SKIN");
        if (!string.IsNullOrEmpty(logSkin))
        {
            var mmT0 = Type.GetType("MagicaCloth2.MagicaManager, MagicaClothV2");
            object P0(object o, string n) => (o is Type t ? t : o.GetType()).GetProperties(BindingFlags.Public | BindingFlags.Static | BindingFlags.Instance).First(pp => pp.Name == n).GetValue(o is Type ? null : o);
            object F0(object o, string n) => o.GetType().GetField(n, BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance)?.GetValue(o);
            object N0(object o) => o.GetType().GetMethods().First(m => m.Name == "GetNativeArray" && !m.IsGenericMethod && m.GetParameters().Length == 0).Invoke(o, null);
            object I0(object na, int i) => na.GetType().GetMethod("get_Item", new[] { typeof(int) }).Invoke(na, new object[] { i });
            var vm = P0(mmT0, "VMesh");
            var bone = P0(mmT0, "Bone");
            var taa = (UnityEngine.Jobs.TransformAccessArray)F0(bone, "transformAccessArray");
            var tdArr0 = N0(F0(P0(mmT0, "Team"), "teamDataArray"));
            var bwNa = N0(F0(vm, "boneWeights"));
            var sbNa = N0(F0(vm, "skinBoneTransformIndices"));
            foreach (var cl in cloths.Where(c => c.gameObject.name == logSkin))
            {
                int teamId = (int)P0(P0(cl, "Process"), "TeamId");
                var td = I0(tdArr0, teamId);
                int Start(string ch) => (int)F0(F0(td, ch), "startIndex");
                int Len(string ch) => (int)F0(F0(td, ch), "dataLength");
                int mv = Start("proxyMeshChunk"), sb0 = Start("proxySkinBoneChunk"), t0 = Start("proxyTransformChunk");
                Probe.Log($"skin {logSkin}: team {teamId}, {Len("proxyMeshChunk")} vertices, {Len("proxySkinBoneChunk")} skin bones, {Len("proxyTransformChunk")} transforms");
                for (int k = 0; k < Len("proxyMeshChunk"); k++)
                {
                    var bwv = I0(bwNa, mv + k);
                    var wv = F0(bwv, "weights");
                    var biv = F0(bwv, "boneIndices");
                    var comps = new[] { "x", "y", "z", "w" };
                    var parts = new List<string>();
                    foreach (var c in comps)
                    {
                        float wc = (float)F0(wv, c);
                        int bc = (int)F0(biv, c);
                        if (wc <= 0f) continue;
                        int tindex = (int)I0(sbNa, sb0 + bc) + t0;
                        parts.Add($"{taa[tindex].name}:{wc:F3}(b{bc})");
                    }
                    Probe.Log($"skin v{k} " + string.Join(" ", parts));
                }
            }
        }

        // Playables: @a, then @l looped, evaluated by hand each frame (before LateUpdate, so MagicaCloth sees it); unused
        // with stream poses
        var graph = PlayableGraph.Create("oracle");
        graph.SetTimeUpdateMode(DirectorUpdateMode.Manual);
        var output = AnimationPlayableOutput.Create(graph, "out", animator);
        var mixer = AnimationMixerPlayable.Create(graph, 2);
        var pa = poses == null ? AnimationClipPlayable.Create(graph, clipA) : default;
        var pl = poses == null ? AnimationClipPlayable.Create(graph, clipL) : default;
        if (poses == null)
        {
            graph.Connect(pa, 0, mixer, 0);
            graph.Connect(pl, 0, mixer, 1);
        }
        // The story's additive breathing layer (ModelHandler.ApplyLayerWeight(Breathing, w); 0.2 when the command omits it)
        float breathing = float.TryParse(Environment.GetEnvironmentVariable("HASU_ORACLE_BREATHING"), NumberStyles.Float, Inv, out var bw) ? bw : 0f;
        var clipB = clips.FirstOrDefault(c => c.name == "m_breathing@l");
        var layers = AnimationLayerMixerPlayable.Create(graph, 2);
        graph.Connect(mixer, 0, layers, 0);
        layers.SetInputWeight(0, 1f);
        AnimationClipPlayable pb = default;
        if (clipB != null && breathing > 0f && poses == null)
        {
            pb = AnimationClipPlayable.Create(graph, clipB);
            pb.SetApplyFootIK(false);
            graph.Connect(pb, 0, layers, 1);
            layers.SetLayerAdditive(1, true);
            layers.SetInputWeight(1, breathing);
        }
        if (poses == null) output.SetSourcePlayable(layers);
        Probe.Log($"breathing layer: {(pb.IsValid() ? breathing.ToString(Inv) : "off")}");
        if (poses == null)
        {
            pa.SetApplyFootIK(false);
            pl.SetApplyFootIK(false);
        }

        var spBones = allTransforms.Where(t => t.name.Contains("_SP_")).OrderBy(t => t.name).ToArray();
        var poseBones = allTransforms.Where(t => t != go.transform && !t.name.Contains("_SP_")).ToArray();
        var skirtSmr = go.GetComponentsInChildren<SkinnedMeshRenderer>(true).FirstOrDefault(r => r.name == "Skirt");

        var sb = new StringBuilder(1 << 24);
        sb.Append("{\"costume\":\"").Append(g.name).Append("\",\"motion\":\"").Append(motionName)
          .Append("\",\"fps\":60,\"version\":3");
        if (poses != null) sb.Append(",\"t0\":").Append(F(poses.t0));
        else sb.Append(",\"clipA\":").Append(F(clipA.length)).Append(",\"clipL\":").Append(F(clipL.length));
        int total = RestFrames + motionFrames;
        // stream poses: one action phase (no clip lengths)
        int actionEnd = poses != null ? total : RestFrames + Mathf.Min(motionFrames, Mathf.CeilToInt(clipA.length * 60f));
        sb.Append(",\"phases\":{\"rest\":[0,").Append(RestFrames).Append("],\"action\":[").Append(RestFrames).Append(',')
          .Append(actionEnd).Append(']');
        if (poses == null) sb.Append(",\"loop\":[").Append(actionEnd).Append(',').Append(total).Append(']');
        sb.Append('}');
        sb.Append(",\"spNames\":[").Append(string.Join(",", spBones.Select(b => "\"" + b.name + "\""))).Append(']');
        sb.Append(",\"poseNames\":[").Append(string.Join(",", poseBones.Select(b => "\"" + b.name + "\""))).Append(']');
        sb.Append(",\"frames\":[");

        var baked = skirtSmr != null ? new Mesh() : null;
        string pendingPose = null, pendingBones = null;
        var mm = Type.GetType("MagicaCloth2.MagicaManager, MagicaClothV2");
        var preSim = mm?.GetField("OnPreSimulation", BindingFlags.Public | BindingFlags.Static);
        var postSim = mm?.GetField("OnPostSimulation", BindingFlags.Public | BindingFlags.Static);
        Assert.IsNotNull(preSim, "MagicaManager.OnPreSimulation not found");
        Assert.IsNotNull(postSim, "MagicaManager.OnPostSimulation not found");
        Action capturePose = () =>
        {
            var p = new StringBuilder(poseBones.Length * 60);
            p.Append(",\"pose\":[");
            for (int i = 0; i < poseBones.Length; i++)
            {
                if (i > 0) p.Append(',');
                var t = poseBones[i];
                p.Append('[').Append(V3Gltf(t.localPosition).Trim('[', ']')).Append(',').Append(QGltf(t.localRotation).Trim('[', ']')).Append(']');
            }
            p.Append(']');
            pendingPose = p.ToString();
        };
        // MagicaCloth's own skirt particles (its proxy, in the exported proxy's order): the animated base pose its
        // constraints aim at (basePosArray) and the simulated positions (nextPosArray), read after the simulation
        var mmT = Type.GetType("MagicaCloth2.MagicaManager, MagicaClothV2");
        Func<object, string, object> Fld = (o, n) => o.GetType().GetField(n, BindingFlags.Public | BindingFlags.Instance)?.GetValue(o);
        Func<object, object> Native = o => o.GetType().GetMethods().First(m => m.Name == "GetNativeArray" && !m.IsGenericMethod && m.GetParameters().Length == 0).Invoke(o, null);
        Func<object, int, object> Item = (na, i) => na.GetType().GetMethod("get_Item", new[] { typeof(int) }).Invoke(na, new object[] { i });
        Func<object, string, object> Prop = (o, n) => (o is Type t ? t : o.GetType()).GetProperties(BindingFlags.Public | BindingFlags.Static | BindingFlags.Instance).First(pp => pp.Name == n).GetValue(o is Type ? null : o);
        Func<object, Vector3> F3 = f => new Vector3((float)Fld(f, "x"), (float)Fld(f, "y"), (float)Fld(f, "z"));
        Func<string> captureParticles = () =>
        {
            // every cloth's particles, by cloth name: MagicaCloth's base and simulated positions in its particle order
            var team = Prop(mmT, "Team");
            var tdArr = Native(Fld(team, "teamDataArray"));
            var sim = Prop(mmT, "Simulation");
            var baseNa = Native(Fld(sim, "basePosArray"));
            var nextNa = Native(Fld(sim, "nextPosArray"));
            var baseRotNa = Native(Fld(sim, "baseRotArray"));
            var b = new StringBuilder(1 << 14);
            b.Append(",\"particles\":{");
            bool firstCloth = true;
            foreach (var cl in cloths)
            {
                var proc = Prop(cl, "Process");
                int teamId = (int)Prop(proc, "TeamId");
                if (teamId <= 0) continue;
                var chunk = Fld(Item(tdArr, teamId), "particleChunk");
                int start = (int)Fld(chunk, "startIndex"), len = (int)Fld(chunk, "dataLength");
                if (!firstCloth) b.Append(',');
                firstCloth = false;
                b.Append('"').Append(cl.gameObject.name).Append("\":{\"base\":[");
                for (int i = 0; i < len; i++) { if (i > 0) b.Append(','); b.Append(V3Gltf(F3(Item(baseNa, start + i)))); }
                b.Append("],\"baseRot\":[");
                for (int i = 0; i < len; i++)
                {
                    if (i > 0) b.Append(',');
                    var qv = Item(baseRotNa, start + i);
                    var qf = Fld(qv, "value");
                    b.Append(QGltf(new Quaternion((float)Fld(qf, "x"), (float)Fld(qf, "y"), (float)Fld(qf, "z"), (float)Fld(qf, "w"))));
                }
                b.Append("],\"sim\":[");
                for (int i = 0; i < len; i++) { if (i > 0) b.Append(','); b.Append(V3Gltf(F3(Item(nextNa, start + i)))); }
                b.Append("]}");
            }
            b.Append('}');
            return b.ToString();
        };
        // MagicaCloth's gravity falloff per cloth (TeamData.gravityDot / gravityRatio), logged at a few frames
        int dotFrame = 0;
        Action logGravity = () =>
        {
            dotFrame++;
            if (dotFrame != 2 && dotFrame != 60 && dotFrame != 300) return;
            var team = Prop(mmT, "Team");
            var tdArr = Native(Fld(team, "teamDataArray"));
            foreach (var cl in cloths)
            {
                var proc = Prop(cl, "Process");
                int teamId = (int)Prop(proc, "TeamId");
                if (teamId <= 0) continue;
                var td = Item(tdArr, teamId);
                Probe.Log($"gravity f{dotFrame} {cl.gameObject.name}: dot {(float)Fld(td, "gravityDot"):F3} ratio {(float)Fld(td, "gravityRatio"):F3} compWorldQ {cl.transform.rotation}");
            }
        };
        Action captureBones = () =>
        {
            try { logGravity(); } catch (Exception e) { Probe.Log("gravity log failed: " + e.Message); }
            pendingBones = ",\"spPos\":[" + string.Join(",", spBones.Select(b => V3Gltf(b.position))) + "]"
                + ",\"spRot\":[" + string.Join(",", spBones.Select(b => QGltf(b.rotation))) + "]";
            try { pendingBones += captureParticles(); } catch (Exception e) { Probe.Log("particle capture failed: " + e.Message); }
        };
        preSim.SetValue(null, Delegate.Combine((Delegate)preSim.GetValue(null), capturePose));
        postSim.SetValue(null, Delegate.Combine((Delegate)postSim.GetValue(null), captureBones));

        int simFrames = 0;
        for (int f = 0; f < total; f++)
        {
            if (f >= RestFrames && poses != null)
            {
                var pf = poses.frames[f - RestFrames];
                var hp = new HumanPose
                {
                    bodyPosition = new Vector3(pf.bodyPosition[0], pf.bodyPosition[1], pf.bodyPosition[2]),
                    bodyRotation = new Quaternion(pf.bodyRotation[0], pf.bodyRotation[1], pf.bodyRotation[2], pf.bodyRotation[3]),
                    muscles = pf.muscles,
                };
                handler.SetHumanPose(ref hp);
                if (f == RestFrames)
                    foreach (var cl in cloths) cl.GetType().GetMethod("ResetCloth")?.Invoke(cl, new object[] { false });
            }
            else if (f >= RestFrames)
            {
                float t = (f - RestFrames) / 60f;
                bool inA = t < clipA.length;
                pa.SetTime(inA ? t : clipA.length);
                pl.SetTime(inA ? 0 : (t - clipA.length) % clipL.length);
                mixer.SetInputWeight(0, inA ? 1f : 0f);
                mixer.SetInputWeight(1, inA ? 0f : 1f);
                if (pb.IsValid()) pb.SetTime(t % clipB.length);
                graph.Evaluate(0f);
                if (f == RestFrames)
                    foreach (var cl in cloths) cl.GetType().GetMethod("ResetCloth")?.Invoke(cl, new object[] { false });
            }
            pendingPose = null;
            pendingBones = null;
            yield return null;
            if (pendingBones == null || pendingPose == null) continue; // no simulation ran for this frame
            simFrames++;
            if (sb[sb.Length - 1] == '}') sb.Append(',');
            sb.Append("{\"f\":").Append(f).Append(pendingPose).Append(pendingBones);
            if (skirtSmr != null)
            {
                skirtSmr.BakeMesh(baked);
                var verts = baked.vertices;
                var l2w = skirtSmr.transform.localToWorldMatrix;
                sb.Append(",\"skirtVerts\":[");
                for (int vi = 0; vi < verts.Length; vi += 5)
                {
                    if (vi > 0) sb.Append(',');
                    sb.Append(V3Gltf(l2w.MultiplyPoint3x4(verts[vi])));
                }
                sb.Append("],\"skirtCount\":").Append(verts.Length);
            }
            sb.Append('}');
        }
        preSim.SetValue(null, Delegate.Remove((Delegate)preSim.GetValue(null), capturePose));
        postSim.SetValue(null, Delegate.Remove((Delegate)postSim.GetValue(null), captureBones));
        sb.Append("]}");
        var outFile = Path.Combine(man.outDir, $"{g.name}_{motionName}{(pb.IsValid() ? "_b" + breathing.ToString(Inv) : "")}{(ablate.Count > 0 ? "_" + ablateTarget.Replace("Extension_MagicaCloth_", "") + "-no-" + string.Join("-", ablate.OrderBy(x => x)) : "")}_oracle.json");
        File.WriteAllText(outFile, sb.ToString());
        Probe.Log($"motion oracle {g.name} {motionName}: {simFrames}/{total} frames simulated, {spBones.Length} SP bones, {poseBones.Length} pose bones, skirt={(skirtSmr != null)} -> {outFile}");

        graph.Destroy();
        handler?.Dispose();
        if (baked != null) UnityEngine.Object.DestroyImmediate(baked);
        UnityEngine.Object.DestroyImmediate(go);
        UnityEngine.Object.DestroyImmediate(camGo);
    }
}
