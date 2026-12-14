using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using HasuProbe;
using UnityEditor;
using UnityEngine;

/// <summary>
/// Exports serialized MagicaCloth2 component and collider data from Hasu costume prefabs
/// to compact JSON (one file per costume under outDir/cloth-raw/<costume>.json).
///
/// Only reads public serialized Unity fields via SerializedObject (no MagicaCloth2 runtime code).
/// Duplicate sibling GameObject names are disambiguated with "#<occ>" (0-based occurrence among
/// same-named siblings), matching GLTFLoader's original node names in child order.
/// AnimationCurves inside CurveSerializeData are sampled at 9 evenly spaced knots [0..1] using
/// Unity's own AnimationCurve.Evaluate.
///
/// Run:
///   HASU_PROBE_MANIFEST=<manifest.json> Unity -batchmode -quit \
///     -projectPath <BundleProbe> -executeMethod ClothExport.Run -logFile <log>
/// </summary>
public static class ClothExport
{
    static readonly CultureInfo Inv = CultureInfo.InvariantCulture;

    public static void Run()
    {
        try
        {
            var man = Probe.LoadManifest();
            var outDir = Path.Combine(man.outDir, "cloth-raw");
            Directory.CreateDirectory(outDir);
            var force = Environment.GetEnvironmentVariable("HASU_CLOTH_FORCE") == "1";
            int done = 0, withMagica = 0;
            var loadedField = typeof(Probe).GetField(
                "Loaded",
                System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Static);

            foreach (var g in man.groups.Where(g => g.name.StartsWith("3d_costume_")))
            {
                var outPath = Path.Combine(outDir, g.name + ".json");
                if (!force && File.Exists(outPath)) { done++; continue; }

                var main = Probe.LoadGroup(g);
                if (main == null) { Probe.Log($"{g.name}: no main bundle"); continue; }
                var prefabName = main.GetAllAssetNames().FirstOrDefault(n => main.LoadAsset<GameObject>(n) != null);
                if (prefabName == null) { Probe.Log($"{g.name}: no prefab"); continue; }

                var go = UnityEngine.Object.Instantiate(main.LoadAsset<GameObject>(prefabName));
                var json = Dump(g.name, go, out bool hasMagica);
                if (hasMagica)
                {
                    File.WriteAllText(outPath, json);
                    withMagica++;
                }
                UnityEngine.Object.DestroyImmediate(go);
                done++;

                // Unload between costumes so 467 costumes stay within memory
                AssetBundle.UnloadAllAssetBundles(true);
                if (loadedField != null)
                {
                    ((System.Collections.IDictionary)loadedField.GetValue(null)).Clear();
                }
                if (done % 25 == 0) Probe.Log($"cloth: {done} done ({withMagica} magica2)");
            }
            Probe.Log($"cloth: {done} total ({withMagica} magica2)");
            EditorApplication.Exit(0);
        }
        catch (Exception e)
        {
            Debug.LogException(e);
            Probe.Log("FAILED " + e.Message);
            EditorApplication.Exit(1);
        }
    }

    static string Dump(string costume, GameObject root, out bool hasMagica)
    {
        var behaviours = root.GetComponentsInChildren<MonoBehaviour>(true);
        var colliders = new List<MonoBehaviour>();
        var colliderIndex = new Dictionary<MonoBehaviour, int>();
        var cloths = new List<MonoBehaviour>();

        foreach (var b in behaviours)
        {
            if (b == null) continue;
            var t = b.GetType().FullName ?? "";
            if (t == "MagicaCloth2.MagicaCapsuleCollider" ||
                t == "MagicaCloth2.MagicaSphereCollider" ||
                t == "MagicaCloth2.MagicaPlaneCollider")
            {
                colliderIndex[b] = colliders.Count;
                colliders.Add(b);
            }
            else if (t == "MagicaCloth2.MagicaCloth")
            {
                cloths.Add(b);
            }
        }

        hasMagica = cloths.Count > 0;
        if (!hasMagica) return "";

        var sb = new StringBuilder(16384);
        sb.Append("{\"costume\":").Append(Q(costume));

        // Colliders
        sb.Append(",\"colliders\":[");
        for (int i = 0; i < colliders.Count; i++)
        {
            if (i > 0) sb.Append(',');
            WriteCollider(sb, colliders[i], root.transform);
        }
        sb.Append("]");

        // Cloths
        sb.Append(",\"cloths\":[");
        for (int i = 0; i < cloths.Count; i++)
        {
            if (i > 0) sb.Append(',');
            WriteCloth(sb, cloths[i], root.transform, colliderIndex);
        }
        sb.Append("]}");
        return sb.ToString();
    }

    static void WriteCollider(StringBuilder sb, MonoBehaviour b, Transform root)
    {
        var t = b.GetType().Name;
        var kind = t == "MagicaCapsuleCollider" ? "capsule"
                 : t == "MagicaSphereCollider" ? "sphere"
                 : "plane";
        var so = new SerializedObject(b);
        sb.Append("{\"path\":").Append(Q(RelPath(b.transform, root)));
        sb.Append(",\"type\":").Append(Q(kind));
        sb.Append(",\"enabled\":").Append(b.enabled ? "true" : "false");
        sb.Append(",\"center\":"); WriteVec3(sb, Vec3Prop(so, "center"));
        sb.Append(",\"size\":"); WriteVec3(sb, Vec3Prop(so, "size"));
        if (kind == "capsule")
        {
            sb.Append(",\"direction\":").Append(IntProp(so, "direction", 1));
            sb.Append(",\"reverseDirection\":").Append(BoolProp(so, "reverseDirection") ? "true" : "false");
            sb.Append(",\"radiusSeparation\":").Append(BoolProp(so, "radiusSeparation") ? "true" : "false");
            sb.Append(",\"alignedOnCenter\":").Append(BoolProp(so, "alignedOnCenter", true) ? "true" : "false");
        }
        sb.Append('}');
    }

    static void WriteCloth(
        StringBuilder sb,
        MonoBehaviour b,
        Transform root,
        Dictionary<MonoBehaviour, int> colliderIndex)
    {
        var so = new SerializedObject(b);
        var sd = so.FindProperty("serializeData");
        var s2 = so.FindProperty("serializeData2");

        int clothType = IntProp(sd, "clothType", 1);
        sb.Append("{\"name\":").Append(Q(b.gameObject.name));
        sb.Append(",\"path\":").Append(Q(RelPath(b.transform, root)));
        sb.Append(",\"enabled\":").Append(b.enabled ? "true" : "false");
        sb.Append(",\"clothType\":").Append(clothType);
        sb.Append(",\"connectionMode\":").Append(IntProp(sd, "connectionMode", 0));
        sb.Append(",\"updateMode\":").Append(IntProp(sd, "updateMode", 0));
        sb.Append(",\"rotationalInterpolation\":").Append(F(FloatProp(sd, "rotationalInterpolation", 0.5f)));
        sb.Append(",\"rootRotation\":").Append(F(FloatProp(sd, "rootRotation", 0.5f)));
        sb.Append(",\"animationPoseRatio\":").Append(F(FloatProp(sd, "animationPoseRatio", 0f)));
        sb.Append(",\"blendWeight\":").Append(F(FloatProp(sd, "blendWeight", 1f)));
        sb.Append(",\"gravity\":").Append(F(FloatProp(sd, "gravity", 5f)));
        sb.Append(",\"gravityDirection\":"); WriteVec3(sb, Vec3Prop(sd, "gravityDirection", new Vector3(0, -1, 0)));
        sb.Append(",\"gravityFalloff\":").Append(F(FloatProp(sd, "gravityFalloff", 0f)));
        sb.Append(",\"damping\":"); WriteCurveData(sb, sd.FindPropertyRelative("damping"));
        sb.Append(",\"radius\":"); WriteCurveData(sb, sd.FindPropertyRelative("radius"));

        // Root bones (BoneCloth)
        sb.Append(",\"roots\":[");
        var roots = sd.FindPropertyRelative("rootBones");
        if (roots != null && roots.isArray)
        {
            bool first = true;
            for (int i = 0; i < roots.arraySize; i++)
            {
                var tr = roots.GetArrayElementAtIndex(i).objectReferenceValue as Transform;
                if (tr == null) continue;
                if (!first) sb.Append(',');
                first = false;
                sb.Append(Q(RelPath(tr, root)));
            }
        }
        sb.Append(']');

        // Source renderers (MeshCloth)
        sb.Append(",\"renderers\":[");
        var srcs = sd.FindPropertyRelative("sourceRenderers");
        if (srcs != null && srcs.isArray)
        {
            bool first = true;
            for (int i = 0; i < srcs.arraySize; i++)
            {
                var r = srcs.GetArrayElementAtIndex(i).objectReferenceValue as Renderer;
                if (r == null) continue;
                if (!first) sb.Append(',');
                first = false;
                sb.Append(Q(RelPath(r.transform, root)));
            }
        }
        sb.Append(']');

        // SelectionData (positions + Fixed/Move/Invalid attributes)
        var sel = s2?.FindPropertyRelative("selectionData");
        if (sel != null)
        {
            var posArr = sel.FindPropertyRelative("positions");
            var attrArr = sel.FindPropertyRelative("attributes");
            bool include = clothType == 0;
            if (!include && attrArr != null && attrArr.isArray && attrArr.arraySize > 0)
            {
                // For BoneCloth, include selection if any vertex is Invalid (0) or multiple Fixed (1) exist
                include = true;
            }
            if (include && posArr != null && posArr.isArray && posArr.arraySize > 0)
            {
                sb.Append(",\"selection\":{\"maxConnectionDistance\":")
                  .Append(F(FloatProp(sel, "maxConnectionDistance", 0f)));
                sb.Append(",\"positions\":[");
                for (int i = 0; i < posArr.arraySize; i++)
                {
                    if (i > 0) sb.Append(',');
                    var p = ReadVec3(posArr.GetArrayElementAtIndex(i), Vector3.zero);
                    sb.Append(F(p.x)).Append(',').Append(F(p.y)).Append(',').Append(F(p.z));
                }
                sb.Append("],\"attributes\":[");
                if (attrArr != null && attrArr.isArray)
                {
                    for (int i = 0; i < attrArr.arraySize; i++)
                    {
                        if (i > 0) sb.Append(',');
                        var el = attrArr.GetArrayElementAtIndex(i);
                        var valProp = el.FindPropertyRelative("Value");
                        sb.Append(valProp != null ? valProp.intValue : el.intValue);
                    }
                }
                sb.Append("]}");
            }
        }

        // Inertia
        var ic = sd.FindPropertyRelative("inertiaConstraint");
        sb.Append(",\"inertia\":{");
        sb.Append("\"world\":").Append(F(FloatProp(ic, "worldInertia", 1f)));
        sb.Append(",\"local\":").Append(F(FloatProp(ic, "localInertia", 1f)));
        sb.Append(",\"depth\":").Append(F(FloatProp(ic, "depthInertia", 0f)));
        sb.Append(",\"centrifugal\":").Append(F(FloatProp(ic, "centrifualAcceleration", 0f)));
        sb.Append(",\"moveLimit\":"); WriteCheckSlider(sb, ic?.FindPropertyRelative("movementSpeedLimit"));
        sb.Append(",\"rotLimit\":"); WriteCheckSlider(sb, ic?.FindPropertyRelative("rotationSpeedLimit"));
        sb.Append(",\"particleLimit\":"); WriteCheckSlider(sb, ic?.FindPropertyRelative("particleSpeedLimit"));
        sb.Append(",\"teleportMode\":").Append(IntProp(ic, "teleportMode", 0));
        sb.Append(",\"teleportDistance\":").Append(F(FloatProp(ic, "teleportDistance", 0.5f)));
        sb.Append(",\"teleportRotation\":").Append(F(FloatProp(ic, "teleportRotation", 90f)));
        sb.Append(",\"smoothing\":").Append(F(FloatProp(ic, "movementInertiaSmoothing", 0f)));
        sb.Append(",\"localMoveLimit\":"); WriteCheckSlider(sb, ic?.FindPropertyRelative("localMovementSpeedLimit"));
        sb.Append(",\"localRotLimit\":"); WriteCheckSlider(sb, ic?.FindPropertyRelative("localRotationSpeedLimit"));
        sb.Append(",\"anchorInertia\":").Append(F(FloatProp(ic, "anchorInertia", 0f)));
        sb.Append('}');
        sb.Append(",\"normalAxis\":").Append(IntProp(sd, "normalAxis", 1));
        sb.Append(",\"stabilizationTime\":").Append(F(FloatProp(sd, "stablizationTimeAfterReset", 0.1f)));

        // Distance, tether, bending
        var dc = sd.FindPropertyRelative("distanceConstraint");
        sb.Append(",\"distance\":{\"stiffness\":"); WriteCurveData(sb, dc?.FindPropertyRelative("stiffness")); sb.Append('}');
        var tc = sd.FindPropertyRelative("tetherConstraint");
        sb.Append(",\"tether\":{\"compression\":").Append(F(FloatProp(tc, "distanceCompression", 0f))).Append('}');
        var bc = sd.FindPropertyRelative("triangleBendingConstraint");
        sb.Append(",\"bending\":{\"stiffness\":").Append(F(FloatProp(bc, "stiffness", 0f))).Append('}');

        // Angle restoration
        var ar = sd.FindPropertyRelative("angleRestorationConstraint");
        sb.Append(",\"angleRestoration\":{\"enabled\":").Append(BoolProp(ar, "useAngleRestoration") ? "true" : "false");
        sb.Append(",\"stiffness\":"); WriteCurveData(sb, ar?.FindPropertyRelative("stiffness"));
        sb.Append(",\"velocityAttenuation\":").Append(F(FloatProp(ar, "velocityAttenuation", 0.8f)));
        sb.Append(",\"gravityFalloff\":").Append(F(FloatProp(ar, "gravityFalloff", 0f)));
        sb.Append('}');

        // Angle limit
        var al = sd.FindPropertyRelative("angleLimitConstraint");
        sb.Append(",\"angleLimit\":{\"enabled\":").Append(BoolProp(al, "useAngleLimit") ? "true" : "false");
        sb.Append(",\"limitAngle\":"); WriteCurveData(sb, al?.FindPropertyRelative("limitAngle"));
        sb.Append(",\"stiffness\":").Append(F(FloatProp(al, "stiffness", 1f)));
        sb.Append('}');

        // Motion constraint (maxDistance + backstop)
        var mc = sd.FindPropertyRelative("motionConstraint");
        sb.Append(",\"motion\":{\"useMaxDistance\":").Append(BoolProp(mc, "useMaxDistance") ? "true" : "false");
        sb.Append(",\"maxDistance\":"); WriteCurveData(sb, mc?.FindPropertyRelative("maxDistance"));
        sb.Append(",\"useBackstop\":").Append(BoolProp(mc, "useBackstop") ? "true" : "false");
        sb.Append(",\"backstopRadius\":").Append(F(FloatProp(mc, "backstopRadius", 10f)));
        sb.Append(",\"backstopDistance\":"); WriteCurveData(sb, mc?.FindPropertyRelative("backstopDistance"));
        sb.Append(",\"stiffness\":").Append(F(FloatProp(mc, "stiffness", 1f)));
        sb.Append('}');

        // Spring constraint
        var sc = sd.FindPropertyRelative("springConstraint");
        sb.Append(",\"spring\":{\"enabled\":").Append(BoolProp(sc, "useSpring") ? "true" : "false");
        sb.Append(",\"power\":").Append(F(FloatProp(sc, "springPower", 0f)));
        sb.Append(",\"limitDistance\":").Append(F(FloatProp(sc, "limitDistance", 0.1f)));
        sb.Append(",\"normalLimitRatio\":").Append(F(FloatProp(sc, "normalLimitRatio", 1f)));
        sb.Append('}');

        // Collider collision
        var cc = sd.FindPropertyRelative("colliderCollisionConstraint");
        sb.Append(",\"collision\":{\"mode\":").Append(IntProp(cc, "mode", 0));
        sb.Append(",\"friction\":").Append(F(FloatProp(cc, "friction", 0f)));
        sb.Append(",\"colliders\":[");
        var clist = cc?.FindPropertyRelative("colliderList");
        if (clist != null && clist.isArray)
        {
            bool first = true;
            for (int i = 0; i < clist.arraySize; i++)
            {
                var cobj = clist.GetArrayElementAtIndex(i).objectReferenceValue as MonoBehaviour;
                if (cobj == null || !colliderIndex.TryGetValue(cobj, out int idx)) continue;
                if (!first) sb.Append(',');
                first = false;
                sb.Append(idx);
            }
        }
        sb.Append("]}");

        sb.Append('}');
    }

    static void WriteCurveData(StringBuilder sb, SerializedProperty p)
    {
        if (p == null) { sb.Append("{\"v\":0}"); return; }
        float val = FloatProp(p, "value", 0f);
        bool useCurve = BoolProp(p, "useCurve", false);
        sb.Append("{\"v\":").Append(F(val));
        if (useCurve)
        {
            var cp = p.FindPropertyRelative("curve");
            var curve = cp?.animationCurveValue;
            if (curve != null && curve.length > 0)
            {
                sb.Append(",\"c\":[");
                const int N = 9;
                for (int i = 0; i < N; i++)
                {
                    if (i > 0) sb.Append(',');
                    sb.Append(F(curve.Evaluate(i / (float)(N - 1))));
                }
                sb.Append(']');
            }
        }
        sb.Append('}');
    }

    static void WriteCheckSlider(StringBuilder sb, SerializedProperty p)
    {
        if (p == null || !BoolProp(p, "use", false)) { sb.Append("null"); return; }
        sb.Append(F(FloatProp(p, "value", 0f)));
    }

    static void WriteVec3(StringBuilder sb, Vector3 v)
    {
        sb.Append('[').Append(F(v.x)).Append(',').Append(F(v.y)).Append(',').Append(F(v.z)).Append(']');
    }

    /// <summary>
    /// Hierarchy path relative to prefab root, disambiguating duplicate sibling names with "#<occ>"
    /// when earlier siblings under the same parent share the exact same name.
    /// </summary>
    static string RelPath(Transform t, Transform root)
    {
        var parts = new List<string>();
        var cur = t;
        while (cur != null && cur != root)
        {
            var name = cur.name;
            var parent = cur.parent;
            if (parent != null)
            {
                int occ = 0;
                int siblingIdx = cur.GetSiblingIndex();
                for (int i = 0; i < siblingIdx; i++)
                {
                    if (parent.GetChild(i).name == name) occ++;
                }
                if (occ > 0) name = name + "#" + occ;
            }
            parts.Add(name);
            cur = parent;
        }
        parts.Reverse();
        return string.Join("/", parts);
    }

    static int IntProp(SerializedObject so, string name, int def = 0)
    {
        var p = so.FindProperty(name);
        return p != null ? p.intValue : def;
    }
    static int IntProp(SerializedProperty parent, string name, int def = 0)
    {
        var p = parent?.FindPropertyRelative(name);
        return p != null ? p.intValue : def;
    }
    static float FloatProp(SerializedProperty parent, string name, float def = 0f)
    {
        var p = parent?.FindPropertyRelative(name);
        return p != null ? p.floatValue : def;
    }
    static bool BoolProp(SerializedObject so, string name, bool def = false)
    {
        var p = so.FindProperty(name);
        return p != null ? p.boolValue : def;
    }
    static bool BoolProp(SerializedProperty parent, string name, bool def = false)
    {
        var p = parent?.FindPropertyRelative(name);
        return p != null ? p.boolValue : def;
    }
    static Vector3 ReadVec3(SerializedProperty p, Vector3 def)
    {
        if (p == null) return def;
        if (p.propertyType == SerializedPropertyType.Vector3) return p.vector3Value;
        // Unity.Mathematics.float3 is serialized as a generic struct with x, y, z float fields
        var px = p.FindPropertyRelative("x");
        var py = p.FindPropertyRelative("y");
        var pz = p.FindPropertyRelative("z");
        if (px != null && py != null && pz != null)
            return new Vector3(px.floatValue, py.floatValue, pz.floatValue);
        return def;
    }
    static Vector3 Vec3Prop(SerializedObject so, string name, Vector3 def = default)
    {
        return ReadVec3(so.FindProperty(name), def);
    }
    static Vector3 Vec3Prop(SerializedProperty parent, string name, Vector3 def = default)
    {
        return ReadVec3(parent?.FindPropertyRelative(name), def);
    }
    static string F(float v) => float.IsNaN(v) || float.IsInfinity(v) ? "0" : Math.Round(v, 5).ToString("G", Inv);
    static string Q(string s) => "\"" + (s ?? "").Replace("\\", "\\\\").Replace("\"", "\\\"") + "\"";
}
