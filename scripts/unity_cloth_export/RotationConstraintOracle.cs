using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.Animations;
using UnityEngine.TestTools;

/// <summary>
/// Ground truth for Unity's RotationConstraint (a native component, no source): random synthetic setups (parent and
/// source rotations, source weights, constraint weight, rest and offset angles, affected axes), each evaluated by the
/// engine for one frame from two different starting local rotations. HASU_RC_OUT=<json>. Unity space, quaternions xyzw.
/// </summary>
public class RotationConstraintOracle
{
    static readonly CultureInfo Inv = CultureInfo.InvariantCulture;
    static string Q(Quaternion q) => string.Format(Inv, "[{0:R},{1:R},{2:R},{3:R}]", q.x, q.y, q.z, q.w);
    static string V(Vector3 v) => string.Format(Inv, "[{0:R},{1:R},{2:R}]", v.x, v.y, v.z);

    [UnityTest, Timeout(600000)]
    public IEnumerator Record()
    {
        var outPath = Environment.GetEnvironmentVariable("HASU_RC_OUT") ?? "/tmp/rc_oracle.json";
        var rng = new System.Random(1234);
        float R(float a, float b) => a + (float)rng.NextDouble() * (b - a);
        Quaternion RandQ() => Quaternion.Euler(R(-180, 180), R(-180, 180), R(-180, 180));
        var sb = new StringBuilder();
        sb.Append("[");
        int cases = 600;
        for (int c = 0; c < cases; c++)
        {
            var parent = new GameObject("P");
            parent.transform.rotation = RandQ();
            var target = new GameObject("C");
            target.transform.SetParent(parent.transform, false);
            int ns = 1 + rng.Next(3);
            var srcs = new List<Transform>();
            var weights = new List<float>();
            for (int i = 0; i < ns; i++)
            {
                var sp = new GameObject("SP" + i);
                sp.transform.rotation = RandQ();
                var s = new GameObject("S" + i);
                s.transform.SetParent(sp.transform, false);
                s.transform.localRotation = RandQ();
                srcs.Add(s.transform);
                // mostly a few spread-out rotations; some cases small spreads (the realistic thigh pairs)
                weights.Add(rng.Next(4) == 0 ? R(0.1f, 5f) : (float)Math.Round(R(0.1f, 1f), 2));
            }
            if (c % 3 == 0 && ns > 1)
                for (int i = 1; i < ns; i++) srcs[i].rotation = srcs[0].rotation * Quaternion.Euler(R(-40, 40), R(-40, 40), R(-40, 40));
            var rc = target.AddComponent<RotationConstraint>();
            for (int i = 0; i < ns; i++) rc.AddSource(new ConstraintSource { sourceTransform = srcs[i], weight = weights[i] });
            float w = c % 5 == 0 ? 1f : (float)Math.Round(R(0f, 1f), 2);
            var rest = c % 2 == 0 ? Vector3.zero : new Vector3(R(-180, 180), R(-180, 180), R(-180, 180));
            var off = c % 4 == 0 ? new Vector3(0, 0, 180) : new Vector3(R(-180, 180), R(-180, 180), R(-180, 180));
            var axes = Axis.None;
            int am = c % 8 == 0 ? 7 : 1 + rng.Next(7);
            if ((am & 1) != 0) axes |= Axis.X;
            if ((am & 2) != 0) axes |= Axis.Y;
            if ((am & 4) != 0) axes |= Axis.Z;
            rc.weight = w;
            rc.rotationAtRest = rest;
            rc.rotationOffset = off;
            rc.rotationAxis = axes;
            rc.locked = true;
            rc.constraintActive = true;
            var outs = new List<string>();
            var starts = new List<string>();
            for (int trial = 0; trial < 2; trial++)
            {
                var start = RandQ();
                target.transform.localRotation = start;
                yield return null;
                starts.Add(Q(start));
                outs.Add(Q(target.transform.localRotation));
            }
            if (c > 0) sb.Append(',');
            sb.Append("{\"parent\":").Append(Q(parent.transform.rotation));
            sb.Append(",\"sources\":[");
            for (int i = 0; i < ns; i++) { if (i > 0) sb.Append(','); sb.Append(Q(srcs[i].rotation)); }
            sb.Append("],\"weights\":[");
            for (int i = 0; i < ns; i++) { if (i > 0) sb.Append(','); sb.Append(weights[i].ToString("R", Inv)); }
            sb.Append("],\"weight\":").Append(w.ToString("R", Inv));
            sb.Append(",\"rest\":").Append(V(rest)).Append(",\"offset\":").Append(V(off)).Append(",\"axes\":").Append(am);
            sb.Append(",\"starts\":[").Append(string.Join(",", starts)).Append("],\"out\":[").Append(string.Join(",", outs)).Append("]}");
            UnityEngine.Object.Destroy(parent);
            foreach (var s in srcs) UnityEngine.Object.Destroy(s.parent.gameObject);
        }
        sb.Append("]");
        File.WriteAllText(outPath, sb.ToString());
        Debug.Log($"PROBE rc oracle: {cases} cases -> {outPath}");
    }
}
