using System.Collections.Generic;
using System.Linq;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.SceneManagement;
using UnityEngine.Video;

/// <summary>
/// Everything of a venue scene a song's timeline may touch (M17b), to check it's put back exactly: every object's active
/// state, transform and components; every renderer's materials and enabled state; every material's shader, keywords,
/// render queue and each of its properties (bit for bit); the reflection probes' intensity, the particle systems' module
/// values the snow tracks animate, the VideoPlayer's settings, and the lights' shader globals.
/// </summary>
public sealed class VenueState
{
    readonly Dictionary<string, string> values = new Dictionary<string, string>();

    public static VenueState Capture(Scene scene)
    {
        var s = new VenueState();
        var materials = new HashSet<Material>();
        foreach (var root in scene.GetRootGameObjects())
        {
            foreach (var t in root.GetComponentsInChildren<Transform>(true))
            {
                string path = Path(t);
                // (the campus's own objects that move on their own: the crowd, the walk, Hikari's and the show's)
                if (path.StartsWith("The Buds") || path.StartsWith("Hikari") || path.StartsWith("Bloom Garden Party") || path == "Picture" || path == "Close") continue;
                var go = t.gameObject;
                s.values[path + " active"] = go.activeSelf.ToString();
                s.values[path + " trs"] = Bits(t.localPosition) + Bits(t.localRotation) + Bits(t.localScale);
                s.values[path + " components"] = string.Join(",", go.GetComponents<Component>().Select(c => c ? c.GetType().Name : "missing"));
                foreach (var r in go.GetComponents<Renderer>())
                {
                    s.values[path + " renderer"] = r.enabled + " " + string.Join(",", r.sharedMaterials.Select(m => m ? m.GetInstanceID().ToString() : "null"));
                    foreach (var m in r.sharedMaterials) if (m) materials.Add(m);
                }
                foreach (var p in go.GetComponents<ReflectionProbe>()) s.values[path + " probe"] = p.intensity.ToString("R");
                foreach (var ps in go.GetComponents<ParticleSystem>())
                    s.values[path + " particles"] = $"{Curve(ps.emission.rateOverTime)} {Curve(ps.main.startLifetime)} {Curve(ps.main.gravityModifier)} " +
                                                   $"{Curve(ps.noise.strength)} {Curve(ps.velocityOverLifetime.speedModifier)} {Bits(ps.shape.position)}";
                foreach (var v in go.GetComponents<VideoPlayer>())
                    s.values[path + " video"] = $"{v.source} {(v.clip ? v.clip.name : "null")} {v.timeReference} {v.isLooping} {v.skipOnDrop} {v.audioOutputMode}";
            }
        }
        foreach (var m in materials)
        {
            var key = $"material {m.GetInstanceID()} {m.name}";
            var shader = m.shader;
            var props = new List<string> { shader.name, m.renderQueue.ToString(), string.Join(" ", m.shaderKeywords.OrderBy(k => k)) };
            for (int i = 0; i < shader.GetPropertyCount(); i++)
            {
                var name = shader.GetPropertyName(i);
                switch (shader.GetPropertyType(i))
                {
                    case ShaderPropertyType.Color:
                    case ShaderPropertyType.Vector: props.Add(name + Bits(m.GetVector(name))); break;
                    case ShaderPropertyType.Float:
                    case ShaderPropertyType.Range: props.Add(name + Bits(m.GetFloat(name))); break;
                    case ShaderPropertyType.Texture:
                        var tex = m.GetTexture(name);
                        props.Add(name + (tex ? tex.GetInstanceID().ToString() : "null") + Bits(m.GetTextureScale(name)) + Bits(m.GetTextureOffset(name)));
                        break;
                    case ShaderPropertyType.Int: props.Add(name + m.GetInteger(name)); break;
                }
            }
            s.values[key] = string.Join("|", props);
        }
        s.values["global_BeamIntensity"] = Bits(Shader.GetGlobalFloat("global_BeamIntensity"));
        s.values["global_GoboIntensity"] = Bits(Shader.GetGlobalFloat("global_GoboIntensity"));
        return s;
    }

    public int Count => values.Count;

    /// <summary>
    /// Leave out what changes on its own (a second capture a while later differs there: the clouds and particles' own
    /// animation), so a comparison sees only what a show left behind.
    /// </summary>
    public int DropUnsteady(VenueState later)
    {
        var unsteady = values.Where(kv => !later.values.TryGetValue(kv.Key, out var v) || v != kv.Value).Select(kv => kv.Key).ToList();
        foreach (var k in unsteady) values.Remove(k);
        return unsteady.Count;
    }

    public int Materials => values.Keys.Count(k => k.StartsWith("material "));

    /// <summary>What differs from another capture (missing or changed entries), up to `max`.</summary>
    public List<string> Diff(VenueState after, int max = 30)
    {
        var out_ = new List<string>();
        foreach (var kv in values)
        {
            if (!after.values.TryGetValue(kv.Key, out var v)) out_.Add($"{kv.Key}: gone");
            else if (v != kv.Value) out_.Add($"{kv.Key}: {Short(kv.Value)} → {Short(v)}");
            if (out_.Count >= max) return out_;
        }
        return out_;
    }

    static string Short(string s) => s.Length > 160 ? s.Substring(0, 160) + "…" : s;

    static string Path(Transform t)
    {
        var names = new List<string>();
        for (; t != null; t = t.parent) names.Add(t.name);
        names.Reverse();
        return string.Join("/", names);
    }

    static string Bits(float f) => System.BitConverter.SingleToInt32Bits(f).ToString("x8");
    static string Bits(Vector2 v) => $"({Bits(v.x)} {Bits(v.y)})";
    static string Bits(Vector3 v) => $"({Bits(v.x)} {Bits(v.y)} {Bits(v.z)})";
    static string Bits(Vector4 v) => $"({Bits(v.x)} {Bits(v.y)} {Bits(v.z)} {Bits(v.w)})";
    static string Bits(Quaternion q) => $"({Bits(q.x)} {Bits(q.y)} {Bits(q.z)} {Bits(q.w)})";
    static string Curve(ParticleSystem.MinMaxCurve c) => $"{c.mode}:{Bits(c.constant)}/{Bits(c.constantMin)}/{Bits(c.constantMax)}/{Bits(c.curveMultiplier)}";
}
