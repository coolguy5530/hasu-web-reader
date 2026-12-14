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
/// Dumps the cloth topology MagicaCloth 2 builds for each costume (from the game's prebuilt data): the
/// proxy mesh (positions, attributes, triangles, parents, depths, roots, base lines) and the distance and
/// triangle-bending constraint data, as <outDir>/<costume>_topology.json for scripts/export_live_cloth.py.
/// This is data computed from the game's assets, read through reflection (the members are internal).
/// Copy into BundleProbe's Assets/Tests (MagicaCloth2 imported) and run in play mode, one costume per
/// process or many (bundles stay loaded between costumes; MagicaCloth doesn't come back after
/// AssetBundle.UnloadAllAssetBundles):
///   HASU_PROBE_MANIFEST=<manifest.json> Unity -batchmode -projectPath <BundleProbe> -runTests \
///     -testPlatform PlayMode -testFilter ClothTopologyProbe -testResults <xml> -logFile <log>
/// Positions are in the proxy mesh's local space; initLocalToWorld (column-major, Unity space) takes them
/// to world space at build time, and componentLocalToWorld is the cloth component's matrix now.
/// </summary>
public class ClothTopologyProbe
{
    static readonly CultureInfo Inv = CultureInfo.InvariantCulture;
    const BindingFlags Any = BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance;

    static object Get(object o, string name)
    {
        if (o == null) return null;
        var t = o.GetType();
        while (t != null)
        {
            var f = t.GetField(name, Any);
            if (f != null) return f.GetValue(o);
            var p = t.GetProperty(name, Any);
            if (p != null) return p.GetValue(o);
            t = t.BaseType;
        }
        return null;
    }

    /// <summary>A NativeArray / ExSimpleNativeArray / managed array as object[].</summary>
    static Array AsArray(object a)
    {
        if (a == null) return null;
        if (a is Array arr) return arr;
        var isCreated = a.GetType().GetProperty("IsCreated");
        if (isCreated != null && !(bool)isCreated.GetValue(a)) return null;
        var toArray = a.GetType().GetMethod("ToArray", Type.EmptyTypes);
        try { return toArray?.Invoke(a, null) as Array; }
        catch (TargetInvocationException) { return null; } // not allocated for this cloth
    }

    static string Num(object v) => v switch
    {
        float f => Math.Round(f, 6).ToString("G", Inv),
        double d => Math.Round(d, 6).ToString("G", Inv),
        _ => Convert.ToString(v, Inv),
    };

    /// <summary>Flat JSON list: scalars as they are, structs (float3, int3, VertexAttribute...) field by field.</summary>
    static string Flat(object a)
    {
        var arr = AsArray(a);
        if (arr == null) return "[]";
        var sb = new StringBuilder("[");
        bool first = true;
        foreach (var e in arr)
        {
            if (e == null) continue;
            var t = e.GetType();
            if (t.IsPrimitive)
            {
                if (!first) sb.Append(',');
                sb.Append(Num(e));
                first = false;
                continue;
            }
            AppendStruct(sb, e, ref first);
        }
        return sb.Append(']').ToString();
    }

    /// <summary>A struct's public fields in order, nested structs (quaternion.value) flattened.</summary>
    static void AppendStruct(StringBuilder sb, object e, ref bool first)
    {
        foreach (var f in e.GetType().GetFields(BindingFlags.Public | BindingFlags.Instance))
        {
            var v = f.GetValue(e);
            if (v != null && !v.GetType().IsPrimitive) { AppendStruct(sb, v, ref first); continue; }
            if (!first) sb.Append(',');
            sb.Append(Num(v));
            first = false;
        }
    }

    static string Matrix(object m)
    {
        if (m == null) return "null";
        if (m is Matrix4x4 um) return "[" + string.Join(",", Enumerable.Range(0, 16).Select(i => Num(um[i % 4, i / 4]))) + "]";
        // Unity.Mathematics float4x4: columns c0..c3
        var cols = new[] { "c0", "c1", "c2", "c3" }.Select(c => Get(m, c));
        return "[" + string.Join(",", cols.SelectMany(c => new[] { "x", "y", "z", "w" }.Select(k => Num(Get(c, k))))) + "]";
    }

    [UnityTest, Timeout(1800000)]
    public IEnumerator DumpTopology()
    {
        LogAssert.ignoreFailingMessages = true;
        var man = Probe.LoadManifest();
        Directory.CreateDirectory(man.outDir);
        foreach (var g in man.groups)
        {
            var main = Probe.LoadGroup(g);
            Assert.IsNotNull(main, $"failed to load {g.name}");
            var prefabName = main.GetAllAssetNames().FirstOrDefault(n => main.LoadAsset<GameObject>(n) != null);
            var go = UnityEngine.Object.Instantiate(main.LoadAsset<GameObject>(prefabName));
            var root = go.transform;
            var cloths = go.GetComponentsInChildren<MonoBehaviour>(true)
                           .Where(b => b != null && b.GetType().FullName == "MagicaCloth2.MagicaCloth").ToArray();
            float deadline = Time.realtimeSinceStartup + 20f;
            while (Time.realtimeSinceStartup < deadline &&
                   cloths.Any(cl => !(bool)(cl.GetType().GetMethod("IsValid")?.Invoke(cl, null) ?? false)))
            {
                System.Threading.Thread.Sleep(50);
                yield return null;
            }
            yield return null;

            var sb = new StringBuilder(1 << 20);
            sb.Append("{\"costume\":\"").Append(g.name).Append("\",\"cloths\":[");
            int n = 0;
            foreach (var cl in cloths)
            {
                var proc = Get(cl, "Process");
                var container = Get(proc, "ProxyMeshContainer");
                var vm = Get(container, "shareVirtualMesh");
                if (vm == null) { Probe.Log($"{g.name} {cl.gameObject.name}: no proxy mesh"); continue; }
                if (n++ > 0) sb.Append(',');
                var path = string.Join("/", cl.transform.GetComponentsInParent<Transform>(true).TakeWhile(t => t != root).Reverse().Select(t => t.name));
                sb.Append("{\"name\":\"").Append(cl.gameObject.name).Append("\",\"path\":\"").Append(path).Append('"');
                sb.Append(",\"clothType\":").Append(Num(Convert.ToInt32(Get(proc, "clothType") ?? -1)));
                sb.Append(",\"initLocalToWorld\":").Append(Matrix(Get(vm, "initLocalToWorld")));
                sb.Append(",\"componentLocalToWorld\":").Append(Matrix(cl.transform.localToWorldMatrix));
                foreach (var f in new[] { "localPositions", "localNormals", "localTangents", "attributes", "triangles",
                                          "lines", "edges", "vertexParentIndices", "vertexDepths", "vertexRootIndices",
                                          "baseLineStartDataIndices", "baseLineDataCounts", "baseLineData",
                                          "vertexBindPoseRotations", "vertexToTransformRotations", "joinIndices",
                                          "referenceIndices" })
                    sb.Append(",\"").Append(f).Append("\":").Append(Flat(Get(vm, f)));
                var dist = Get(proc, "distanceConstraintData");
                sb.Append(",\"distance\":{\"index\":").Append(Flat(Get(dist, "indexArray")))
                  .Append(",\"data\":").Append(Flat(Get(dist, "dataArray")))
                  .Append(",\"dist\":").Append(Flat(Get(dist, "distanceArray"))).Append('}');
                var bend = Get(proc, "bendingConstraintData");
                sb.Append(",\"bending\":{\"pairs\":").Append(Flat(Get(bend, "trianglePairArray")))
                  .Append(",\"rest\":").Append(Flat(Get(bend, "restAngleOrVolumeArray")))
                  .Append(",\"sign\":").Append(Flat(Get(bend, "signOrVolumeArray"))).Append('}');
                // Bone transforms of a BoneCloth proxy, in vertex order
                var tdata = Get(vm, "transformData");
                var tlist = Get(tdata, "transformList") as IList;
                if (tlist != null)
                {
                    sb.Append(",\"transforms\":[").Append(string.Join(",", tlist.Cast<Transform>().Select(t =>
                        t == null ? "null" : "\"" + string.Join("/", t.GetComponentsInParent<Transform>(true).TakeWhile(x => x != root).Reverse().Select(x => x.name)) + "\""))).Append(']');
                }
                sb.Append('}');
            }
            sb.Append("]}");
            File.WriteAllText(Path.Combine(man.outDir, g.name + "_topology.json"), sb.ToString());
            Probe.Log($"topology {g.name}: {n}/{cloths.Length} cloths");
            UnityEngine.Object.Destroy(go);
            // Let MagicaCloth retire the costume's teams before the next one (bundles stay loaded: MagicaCloth
            // doesn't come back after AssetBundle.UnloadAllAssetBundles)
            for (int k = 0; k < 5; k++) yield return null;
        }
    }
}
