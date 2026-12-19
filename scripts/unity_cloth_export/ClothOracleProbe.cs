using System;
using System.Collections;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text;
using HasuProbe;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.TestTools;

/// <summary>
/// Records how the game's own MagicaCloth 2 moves each costume's cloth under a scripted motion, as ground
/// truth for src/engine/cloth.ts (scripts/cloth_check.ts oracle). Copy into BundleProbe's Assets/Tests (it
/// needs the MagicaCloth2 package imported there) and run in play mode:
///   HASU_PROBE_MANIFEST=<manifest.json> Unity -batchmode -projectPath <BundleProbe> -runTests \
///     -testPlatform PlayMode -testFilter ClothOracleProbe -testResults <xml> -logFile <log>
/// Writes <outDir>/<costume>_oracle.json: per frame the hips' world position and local rotation, the
/// head and right upper leg's local rotations, every SP_* bone's world position and every 10th vertex of
/// the "Skirt" renderer, all in glTF space (x negated).
///
/// MagicaCloth simulates right after LateUpdate, writing the bones before its OnPostSimulation event,
/// writes skirt meshes before rendering, and restores the bones at the next EarlyUpdate. So bones are read
/// in OnPostSimulation and the skirt at the start of the next frame (meshes aren't restored). A LateUpdate
/// or WaitForEndOfFrame reader sees the animated pose without the cloth.
///
/// Motion (60 fps, Time.captureFramerate): 30 frames at rest; 40 frames of hip sway (0.15 m), head yaw
/// (25 deg) and a right-leg kick (45 deg); 40 frames of hip yaw (50 deg); 50 frames to settle.
/// </summary>
public class ClothOracleProbe
{
    static readonly CultureInfo Inv = CultureInfo.InvariantCulture;
    static string F(float v) => Math.Round(v, 5).ToString("G", Inv);
    static string V3Gltf(Vector3 v) => $"[{F(-v.x)},{F(v.y)},{F(v.z)}]";
    static string QGltf(Quaternion q) => $"[{F(q.x)},{F(-q.y)},{F(-q.z)},{F(q.w)}]";

    const int RestFrames = 30, KickFrames = 40, TurnFrames = 40, SettleFrames = 50;

    /// <summary>
    /// The game's MagicaCloth timing, 50 Hz and at most 5 steps a frame (as in ClothMotionOracleProbe;
    /// HASU_ORACLE_HZ / HASU_ORACLE_STEPS override it). Call in play mode.
    /// </summary>
    static void SetGameTiming()
    {
        int hz = int.TryParse(Environment.GetEnvironmentVariable("HASU_ORACLE_HZ"), out var h) ? h : 50;
        int steps = int.TryParse(Environment.GetEnvironmentVariable("HASU_ORACLE_STEPS"), out var s) ? s : 5;
        var mm = Type.GetType("MagicaCloth2.MagicaManager, MagicaClothV2");
        Assert.IsNotNull(mm, "MagicaManager not found");
        mm.GetMethod("SetSimulationFrequency").Invoke(null, new object[] { hz });
        mm.GetMethod("SetMaxSimulationCountPerFrame").Invoke(null, new object[] { steps });
        Probe.Log($"MagicaCloth timing: {hz} Hz, {steps} steps a frame at most");
    }

    [UnityTest, Timeout(1800000)]
    public IEnumerator RecordOracle()
    {
        LogAssert.ignoreFailingMessages = true;
        Time.captureFramerate = 60;
        var man = Probe.LoadManifest();
        Directory.CreateDirectory(man.outDir);
        var keepPreBuild = Environment.GetEnvironmentVariable("HASU_ORACLE_NO_PREBUILD") != "1";

        var camGo = new GameObject("Main Camera");
        camGo.tag = "MainCamera";
        camGo.AddComponent<Camera>().transform.SetPositionAndRotation(new Vector3(0f, 0.9f, 3.0f), Quaternion.Euler(0f, 180f, 0f));

        foreach (var g in man.groups)
        {
            var main = Probe.LoadGroup(g);
            Assert.IsNotNull(main, $"failed to load {g.name}");
            var prefabName = main.GetAllAssetNames().FirstOrDefault(n => main.LoadAsset<GameObject>(n) != null);
            Assert.IsNotNull(prefabName, $"no prefab in {g.name}");

            var go = UnityEngine.Object.Instantiate(main.LoadAsset<GameObject>(prefabName));
            var allTransforms = go.GetComponentsInChildren<Transform>(true);
            var cloths = go.GetComponentsInChildren<MonoBehaviour>(true)
                           .Where(b => b != null && b.GetType().FullName == "MagicaCloth2.MagicaCloth")
                           .ToArray();
            foreach (var cl in cloths)
            {
                // Simulate regardless of cameras and distance
                var sd = cl.GetType().GetProperty("SerializeData")?.GetValue(cl);
                var cull = sd?.GetType().GetField("cullingSettings")?.GetValue(sd);
                if (cull != null)
                {
                    var cm = cull.GetType().GetField("cameraCullingMode");
                    if (cm != null) cm.SetValue(cull, Enum.ToObject(cm.FieldType, 0));
                    var dcl = cull.GetType().GetField("distanceCullingLength")?.GetValue(cull);
                    dcl?.GetType().GetField("use")?.SetValue(dcl, false);
                }
                if (!keepPreBuild)
                {
                    var s2 = cl.GetType().GetMethod("GetSerializeData2")?.Invoke(cl, null);
                    var pb = s2?.GetType().GetField("preBuildData")?.GetValue(s2);
                    pb?.GetType().GetField("enabled")?.SetValue(pb, false);
                }
            }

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
            Probe.Log($"oracle {g.name}: {cloths.Length} MagicaCloth, {validCount} IsValid, preBuild {keepPreBuild}");

            Transform FindSuffix(string suf) => allTransforms.FirstOrDefault(t => t.name.EndsWith(suf));
            var hips = FindSuffix("_Hips");
            var head = FindSuffix("_Head");
            var rUpLeg = FindSuffix("_RUpLeg");
            var spBones = allTransforms.Where(t => t.name.Contains("_SP_")).OrderBy(t => t.name).ToArray();
            var skirtSmr = go.GetComponentsInChildren<SkinnedMeshRenderer>(true).FirstOrDefault(r => r.name == "Skirt");
            Assert.IsNotNull(hips, "no Hips");
            var hipsRestPos = hips.localPosition;
            var hipsRestRot = hips.localRotation;
            var headRestRot = head != null ? head.localRotation : Quaternion.identity;
            var rLegRestRot = rUpLeg != null ? rUpLeg.localRotation : Quaternion.identity;

            var sb = new StringBuilder(1 << 21);
            sb.Append("{\"costume\":\"").Append(g.name).Append("\",\"fps\":60,\"version\":2");
            sb.Append(",\"phases\":{\"rest\":[0,").Append(RestFrames)
              .Append("],\"kick\":[").Append(RestFrames).Append(',').Append(RestFrames + KickFrames)
              .Append("],\"turn\":[").Append(RestFrames + KickFrames).Append(',').Append(RestFrames + KickFrames + TurnFrames)
              .Append("],\"settle\":[").Append(RestFrames + KickFrames + TurnFrames).Append(',')
              .Append(RestFrames + KickFrames + TurnFrames + SettleFrames).Append("]}");
            sb.Append(",\"spNames\":[").Append(string.Join(",", spBones.Select(b => "\"" + b.name + "\""))).Append("],\"frames\":[");

            var baked = skirtSmr != null ? new Mesh() : null;
            int total = RestFrames + KickFrames + TurnFrames + SettleFrames;
            // Bones as MagicaCloth wrote them, captured from its post-simulation event
            string pendingBones = null;
            var postSim = Type.GetType("MagicaCloth2.MagicaManager, MagicaClothV2")
                              ?.GetField("OnPostSimulation", BindingFlags.Public | BindingFlags.Static);
            Assert.IsNotNull(postSim, "MagicaManager.OnPostSimulation not found");
            Action capture = () =>
            {
                pendingBones = ",\"hipsPos\":" + V3Gltf(hips.position) +
                    ",\"hipsRot\":" + QGltf(hips.localRotation) +
                    ",\"headRot\":" + QGltf(head != null ? head.localRotation : Quaternion.identity) +
                    ",\"rLegRot\":" + QGltf(rUpLeg != null ? rUpLeg.localRotation : Quaternion.identity) +
                    ",\"spPos\":[" + string.Join(",", spBones.Select(b => V3Gltf(b.position))) + "]";
            };
            postSim.SetValue(null, Delegate.Combine((Delegate)postSim.GetValue(null), capture));
            int simFrames = 0;
            for (int f = 0; f < total; f++)
            {
                float sway = 0f, headYawDeg = 0f, legKickDeg = 0f, hipsYawDeg = 0f;
                if (f >= RestFrames && f < RestFrames + KickFrames)
                {
                    float s = Mathf.Sin(2f * Mathf.PI * 1.5f * (f - RestFrames) / 60f);
                    sway = 0.15f * s;
                    headYawDeg = 25f * s;
                    legKickDeg = 45f * Mathf.Max(0f, s);
                }
                else if (f >= RestFrames + KickFrames && f < RestFrames + KickFrames + TurnFrames)
                {
                    hipsYawDeg = 50f * Mathf.Sin(2f * Mathf.PI * 1.5f * (f - RestFrames - KickFrames) / 60f);
                }

                hips.position = hips.parent.TransformPoint(hipsRestPos) + new Vector3(sway, 0f, 0f);
                hips.rotation = Quaternion.AngleAxis(hipsYawDeg, Vector3.up) * (hips.parent.rotation * hipsRestRot);
                if (head != null)
                    head.rotation = Quaternion.AngleAxis(headYawDeg, Vector3.up) * (head.parent.rotation * headRestRot);
                if (rUpLeg != null)
                    rUpLeg.rotation = Quaternion.AngleAxis(-legKickDeg, Vector3.right) * (rUpLeg.parent.rotation * rLegRestRot);

                pendingBones = null;
                yield return null;
                if (pendingBones == null) continue; // no simulation ran for this frame
                simFrames++;

                if (sb[sb.Length - 1] == '}') sb.Append(',');
                sb.Append("{\"f\":").Append(f).Append(pendingBones);
                if (skirtSmr != null)
                {
                    skirtSmr.BakeMesh(baked);
                    var verts = baked.vertices;
                    var l2w = skirtSmr.transform.localToWorldMatrix;
                    sb.Append(",\"skirtVerts\":[");
                    for (int vi = 0; vi < verts.Length; vi += 10)
                    {
                        if (vi > 0) sb.Append(',');
                        sb.Append(V3Gltf(l2w.MultiplyPoint3x4(verts[vi])));
                    }
                    sb.Append("],\"skirtCount\":").Append(verts.Length);
                }
                sb.Append('}');
            }
            postSim.SetValue(null, Delegate.Remove((Delegate)postSim.GetValue(null), capture));
            sb.Append("]}");
            File.WriteAllText(Path.Combine(man.outDir, g.name + "_oracle.json"), sb.ToString());
            Probe.Log($"oracle {g.name}: {simFrames}/{total} frames simulated, {spBones.Length} SP bones, skirt={(skirtSmr != null)}");

            if (baked != null) UnityEngine.Object.DestroyImmediate(baked);
            UnityEngine.Object.DestroyImmediate(go);
            AssetBundle.UnloadAllAssetBundles(true);
            var loadedField = typeof(Probe).GetField("Loaded", BindingFlags.NonPublic | BindingFlags.Static);
            if (loadedField != null) ((System.Collections.IDictionary)loadedField.GetValue(null)).Clear();
        }
        UnityEngine.Object.DestroyImmediate(camGo);
    }
}
