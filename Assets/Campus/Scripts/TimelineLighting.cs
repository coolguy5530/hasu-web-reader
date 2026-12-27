using System;
using System.Collections.Generic;
using System.Linq;
using Inspix;
using Inspix.Timeline;
using Inspix.Timeline.Avatar;
using UnityEngine;
using UnityEngine.Timeline;
using Object = UnityEngine.Object;

namespace HasuCampus
{
    /// <summary>
    /// A song timeline's renderer tracks on the venue and its avatar tracks on the performers (M17b): the BG washes and
    /// house light (_BaseColor, the _A_Lightmap channels, the swapped lightmaps), the gobos' colours, and the members'
    /// CharacterLighting (key light, shadow, rim, eye highlight). The data is the game's (RendererTrack /
    /// AvatarRendererTrack stubs read from the bundle); the mixing is the game's RendererMixerBehaviour /
    /// IntegratedRendererClip.FindActiveClips as hasu-web-reader's stageLighting.ts ports it: at Root time t a track takes
    /// the first two of its clips (by start) that contain t, a and then b, with w = EaseInOut(0, 1, 1, 0)((t − b.start) /
    /// (a.end − b.start)) and value = a·w + b·(1 − w) (w > 0.99 → a, w &lt; 0.01 → b; textures and keywords from a); a blank
    /// track (no clip) leaves the material's own value. Every frame the properties the tracks touch go back to their own
    /// values, then the tracks in force write theirs in track order.
    ///
    /// Materials: a track with useOriginalMaterial writes the renderer's shared material itself, so every renderer using
    /// it follows (RendererTrackCore.RegisterBoundMaterialIndex, 5.1.0 0x4FF636C); otherwise its targets get their own copy
    /// for the show. Dispose puts the copies' renderers back on their own materials and every shared material back on
    /// the values it had, so the venue is byte for byte as it was (CampusBudsLightingTest checks every property).
    /// </summary>
    public sealed class TimelineLighting : IDisposable
    {
        /// <summary>A clip of a track in Root time: its values (index into the track's property names).</summary>
        sealed class Clip
        {
            public double start, end;
            public Color[] colors;
            public float[] floats;
            public Texture[] textures;
            public bool[] keywords;
            public Vector4[] vectors;
        }

        /// <summary>One material property a track writes, and the material's own value.</summary>
        sealed class Slot
        {
            public Material material;
            public int id;
            public Kind kind;
            public string keyword;
            public Color ownColor;
            public float ownFloat;
            public Vector4 ownVector;
            public Texture ownTexture;
            public bool ownKeyword;
            public void Reset()
            {
                switch (kind)
                {
                    case Kind.Color: material.SetColor(id, ownColor); break;
                    case Kind.Float: material.SetFloat(id, ownFloat); break;
                    case Kind.Vector: material.SetVector(id, ownVector); break;
                    case Kind.Texture: material.SetTexture(id, ownTexture); break;
                    case Kind.Keyword: if (ownKeyword) material.EnableKeyword(keyword); else material.DisableKeyword(keyword); break;
                }
            }
        }

        enum Kind { Color, Float, Vector, Texture, Keyword }

        sealed class Bound
        {
            public string name;
            public bool avatar;
            public string[] targets;
            public string[] colorNames, floatNames;
            public Clip[] clips;
            public double[] maxEnd;
            /// <summary>Per property (colours, floats, textures, keywords, vectors): the materials' slots.</summary>
            public Slot[][] colors, floats, textures, keywords, vectors;
            public int materials;
        }

        /// <summary>
        /// For the checks against hasu-web-reader only: clip times rounded as its exports write them (export_live_lighting.py's
        /// r6: 6 decimals; export_live_dmx.py's r5: 6 significant digits), so a check time on a clip's edge, or a clip's first
        /// frame on the cue player's 1/60 s grid, falls on the same side as there. The walk plays the bundle's exact times.
        /// </summary>
        public static bool RoundLikeTheBrowsersExport;

        /// <summary>export_live_lighting.py's r6: 6 decimals (check mode only).</summary>
        internal static double Round6(double x) => RoundLikeTheBrowsersExport && !double.IsInfinity(x) ? Math.Round(x, 6, MidpointRounding.ToEven) : x;

        /// <summary>export_live_dmx.py's r5: 6 significant digits (check mode only).</summary>
        internal static double Round6Significant(double x) => RoundLikeTheBrowsersExport && x != 0 && !double.IsInfinity(x)
            ? double.Parse(x.ToString("G6", System.Globalization.CultureInfo.InvariantCulture), System.Globalization.CultureInfo.InvariantCulture) : x;

        readonly List<Bound> tracks = new List<Bound>();
        readonly List<Slot> allSlots = new List<Slot>();
        /// <summary>Shared materials written, with a full copy of each as it was.</summary>
        readonly Dictionary<Material, Material> sharedBefore = new Dictionary<Material, Material>();
        /// <summary>Renderers given their own copies, with their own materials.</summary>
        readonly Dictionary<Renderer, Material[]> copied = new Dictionary<Renderer, Material[]>();
        readonly Dictionary<(Renderer, int), Material> copies = new Dictionary<(Renderer, int), Material>();
        public int VenueTracks { get; private set; }
        public int AvatarTracks { get; private set; }
        /// <summary>Tracks whose targets weren't found (scene paths), for the log.</summary>
        public readonly List<string> Missing = new List<string>();

        /// <param name="performers">The song's performers (a member's costume model by character id), for the avatar tracks.</param>
        public TimelineLighting(SongTimeline timeline, IReadOnlyDictionary<int, GameObject> performers)
        {
            foreach (var (sub, track) in timeline.Tracks<RendererTrack>())
            {
                var renderers = new List<Renderer>();
                var targets = (track.TargetObjects ?? Array.Empty<TimelineBindableField>()).Select(f => f?.ObjectName).ToArray();
                foreach (var path in targets)
                {
                    var go = timeline.Find(path);
                    var r = go ? go.GetComponent<Renderer>() : null;
                    if (r) renderers.Add(r);
                    else Missing.Add($"{track.name}: {path}");
                }
                var slots = renderers.Select(r => (r, track.MaterialIndex)).ToList();
                var b = Make(track, sub, track.name, false, targets, track.ColorPropertyNames, track.FloatPropertyNames,
                    track.TexturePropertyNames, track.Keywords, track.TextureStPropertyNames, slots, track.UseOriginalMaterial, timeline);
                if (b != null) { tracks.Add(b); VenueTracks++; }
            }
            foreach (var (sub, track) in timeline.Tracks<AvatarRendererTrack>())
            {
                var slots = new List<(Renderer, int)>();
                if (track.UseAvatarPartsSelector)
                {
                    var categories = new HashSet<int>(track.Resolver?.ModelPartCategoryIndexes ?? Array.Empty<int>());
                    foreach (var cid in track.Resolver?.CharacterIds ?? Array.Empty<int>())
                    {
                        if (!performers.TryGetValue(cid, out var model) || !model) continue;
                        // AvatarModelsMaterialSlotResolver: every slot of her renderers in those categories
                        foreach (var reference in model.GetComponentsInChildren<CharacterMeshReference>(true))
                            foreach (var c in reference.CategorizedMeshRenderers)
                                if (categories.Contains((int)c.Category))
                                    foreach (var r in c.MeshRenderers)
                                        if (r) for (int i = 0; i < r.sharedMaterials.Length; i++) slots.Add((r, i));
                    }
                }
                else
                {
                    foreach (var cid in track.AvatarCostumeId)
                    {
                        if (!performers.TryGetValue(cid, out var model) || !model) continue;
                        var renderers = model.GetComponentsInChildren<CharacterMeshReference>(true)
                            .SelectMany(m => m.CategorizedMeshRenderers).SelectMany(c => c.MeshRenderers).Where(r => r).ToList();
                        foreach (var reference in track.MaterialRefDataArray)
                        {
                            var r = renderers.FirstOrDefault(x => x.name == reference.MeshName);
                            if (r) foreach (var i in reference.MaterialIndexes) if (i >= 0 && i < r.sharedMaterials.Length) slots.Add((r, i));
                        }
                    }
                }
                var b = Make(track, sub, track.name, true, null, track.ColorPropertyNames, track.FloatPropertyNames,
                    track.TexturePropertyNames, track.Keywords, track.TextureStPropertyNames, slots, track.UseOriginalMaterial, timeline);
                if (b != null) { tracks.Add(b); AvatarTracks++; }
            }
        }

        Bound Make(TrackAsset track, SongTimeline.Sub sub, string name, bool avatar, string[] targets, string[] colors, string[] floats,
            string[] textures, string[] keywords, string[] vectors, List<(Renderer r, int index)> slots, bool shared, SongTimeline timeline)
        {
            colors ??= Array.Empty<string>();
            floats ??= Array.Empty<string>();
            textures ??= Array.Empty<string>();
            keywords ??= Array.Empty<string>();
            vectors ??= Array.Empty<string>();
            if (colors.Length + floats.Length + textures.Length + vectors.Length == 0) return null;
            var clips = Clips(track, sub, colors.Length, floats.Length, textures.Length, keywords.Length, vectors.Length);
            if (clips.Count == 0) return null;
            var mats = new List<Material>();
            foreach (var (r, index) in slots)
            {
                var own = r.sharedMaterials;
                if (index < 0 || index >= own.Length || !own[index]) continue;
                Material m;
                if (shared)
                {
                    m = copied.TryGetValue(r, out var original) ? original[index] : own[index];
                    if (!sharedBefore.ContainsKey(m)) sharedBefore[m] = new Material(m) { name = m.name };
                }
                else if (!copies.TryGetValue((r, index), out m))
                {
                    if (!copied.ContainsKey(r)) copied[r] = own;
                    var list = r.sharedMaterials;
                    m = list[index] = new Material(own[index]) { name = own[index].name + " (show)" };
                    r.sharedMaterials = list;
                    copies[(r, index)] = m;
                }
                if (!mats.Contains(m)) mats.Add(m);
            }
            // (an avatar track on a member who isn't in the song keeps its clips, for AvatarValues, and writes nothing)
            if (mats.Count == 0 && !avatar) { Missing.Add($"{name}: no material"); return null; }
            Slot[][] Group(string[] names, Kind kind) => names.Select(n => mats.Where(m => kind == Kind.Keyword || m.HasProperty(n))
                .Select(m => Own(new Slot { material = m, id = Shader.PropertyToID(n), kind = kind, keyword = n })).ToArray()).ToArray();
            var b = new Bound
            {
                name = name, avatar = avatar, targets = targets, colorNames = colors, floatNames = floats, clips = clips.ToArray(), materials = mats.Count,
                colors = Group(colors, Kind.Color), floats = Group(floats, Kind.Float), textures = Group(textures, Kind.Texture),
                keywords = Group(keywords, Kind.Keyword), vectors = Group(vectors, Kind.Vector),
            };
            b.maxEnd = new double[b.clips.Length];
            for (int i = 0; i < b.clips.Length; i++) b.maxEnd[i] = Math.Max(b.clips[i].end, i > 0 ? b.maxEnd[i - 1] : double.NegativeInfinity);
            return b;
        }

        Slot Own(Slot s)
        {
            // one slot per material and property: two tracks writing the same property share its own value
            var same = allSlots.FirstOrDefault(x => x.material == s.material && x.id == s.id && x.kind == s.kind && x.keyword == s.keyword);
            if (same != null) return same;
            var m = s.material;
            switch (s.kind)
            {
                case Kind.Color: s.ownColor = m.GetColor(s.id); break;
                case Kind.Float: s.ownFloat = m.GetFloat(s.id); break;
                case Kind.Vector: s.ownVector = m.GetVector(s.id); break;
                case Kind.Texture: s.ownTexture = m.GetTexture(s.id); break;
                case Kind.Keyword: s.ownKeyword = m.IsKeywordEnabled(s.keyword); break;
            }
            allSlots.Add(s);
            return s;
        }

        /// <summary>A track's clips in Root time, an integrated clip's sub-clips expanded, cut to the sub-timeline's window, by start.</summary>
        static List<Clip> Clips(TrackAsset track, SongTimeline.Sub sub, int nc, int nf, int nt, int nk, int nv)
        {
            var out_ = new List<Clip>();
            foreach (var tc in track.GetClips())
            {
                double c0 = sub.Offset + tc.start, c1 = Math.Min(c0 + tc.duration, sub.End);
                if (tc.asset is IntegratedRendererClip ic)
                {
                    // sub-clip times are the (sub-)timeline's own, not the clip's (export_live_lighting.py's note)
                    foreach (var s in ic.Clips ?? Array.Empty<IntegratedRendererClip.Clip>())
                    {
                        double a = sub.Offset + s.StartSec, e = sub.Offset + s.EndSec;
                        if (e <= c0 || a >= c1 || ic.Templates == null || s.ClipTemplateIndex >= ic.Templates.Length) continue;
                        var v = ic.Templates[s.ClipTemplateIndex];
                        out_.Add(Values(Round6(Math.Max(a, c0)), Round6(Math.Min(e, c1)), v.ColorValues, v.FloatValues, v.TextureValues, v.KeywordValues, v.TextureStValues, nc, nf, nt, nk, nv));
                    }
                }
                else if (tc.asset is RendererClip rc && c1 > c0)
                    out_.Add(Values(Round6(c0), Round6(c1), rc.ColorValues, rc.FloatValues, rc.TextureValues, rc.KeywordValues, rc.TextureStValues, nc, nf, nt, nk, nv));
            }
            out_.Sort((x, y) => x.start != y.start ? x.start.CompareTo(y.start) : x.end.CompareTo(y.end));
            return out_;
        }

        static Clip Values(double s, double e, Color[] c, float[] f, Texture[] t, bool[] k, Vector4[] v, int nc, int nf, int nt, int nk, int nv) => new Clip
        {
            start = s, end = e,
            colors = (c ?? Array.Empty<Color>()).Take(nc).ToArray(),
            floats = (f ?? Array.Empty<float>()).Take(nf).ToArray(),
            textures = (t ?? Array.Empty<Texture>()).Take(nt).ToArray(),
            keywords = (k ?? Array.Empty<bool>()).Take(nk).ToArray(),
            vectors = (v ?? Array.Empty<Vector4>()).Take(nv).ToArray(),
        };

        /// <summary>The game's choice of clips at t: the first two containing t (a, then b) and a's weight, or null (blank).</summary>
        static (Clip a, Clip b, float w)? Active(Bound t, double time)
        {
            var clips = t.clips;
            Clip a = null, b = null;
            for (int i = 0; i < clips.Length; i++)
            {
                if (clips[i].start > time) break;
                if (t.maxEnd[i] < time || clips[i].end < time) continue;
                if (a == null) a = clips[i];
                else { b = clips[i]; break; }
            }
            if (a == null) return null;
            float w = 1;
            if (b != null)
            {
                double span = a.end - b.start;
                double k = span > 0 ? Math.Min(1, Math.Max(0, (time - b.start) / span)) : 1;
                w = span > 0 ? (float)(1 - k * k * (3 - 2 * k)) : 0;
                if (w > 0.99f) b = null;
                else if (w < 0.01f) { a = b; b = null; w = 1; }
            }
            return (a, b, w);
        }

        /// <summary>The tracks at Root time t, on the materials.</summary>
        public void Apply(double t)
        {
            foreach (var s in allSlots) s.Reset();
            foreach (var track in tracks)
            {
                var act = Active(track, t);
                if (act == null) continue;
                var (a, b, w) = act.Value;
                for (int i = 0; i < track.colors.Length; i++)
                {
                    if (i >= a.colors.Length) continue;
                    var v = b != null && i < b.colors.Length ? a.colors[i] * w + b.colors[i] * (1 - w) : a.colors[i];
                    foreach (var s in track.colors[i]) s.material.SetColor(s.id, v);
                }
                for (int i = 0; i < track.floats.Length; i++)
                {
                    if (i >= a.floats.Length) continue;
                    var v = b != null && i < b.floats.Length ? a.floats[i] * w + b.floats[i] * (1 - w) : a.floats[i];
                    foreach (var s in track.floats[i]) s.material.SetFloat(s.id, v);
                }
                for (int i = 0; i < track.vectors.Length; i++)
                {
                    if (i >= a.vectors.Length) continue;
                    var v = b != null && i < b.vectors.Length ? a.vectors[i] * w + b.vectors[i] * (1 - w) : a.vectors[i];
                    foreach (var s in track.vectors[i]) s.material.SetVector(s.id, v);
                }
                for (int i = 0; i < track.textures.Length; i++)
                {
                    var tex = i < a.textures.Length ? a.textures[i] : null;
                    foreach (var s in track.textures[i]) s.material.SetTexture(s.id, tex ? tex : s.ownTexture);
                }
                for (int i = 0; i < track.keywords.Length && i < a.keywords.Length; i++)
                    foreach (var s in track.keywords[i])
                        if (a.keywords[i]) s.material.EnableKeyword(s.keyword); else s.material.DisableKeyword(s.keyword);
            }
        }

        /// <summary>
        /// The value the venue tracks in force give a property of the renderer at a scene path at Root time t (the last
        /// track writing it), or null: for the checks against hasu-web-reader's StageLighting.rendererValue.
        /// </summary>
        public Vector4? Value(string path, string property, double t)
        {
            Vector4? result = null;
            foreach (var track in tracks)
            {
                if (track.avatar || track.targets == null || Array.IndexOf(track.targets, path) < 0) continue;
                var act = Active(track, t);
                if (act == null) continue;
                var (a, b, w) = act.Value;
                int ci = Array.IndexOf(track.colorNames, property), fi = Array.IndexOf(track.floatNames, property);
                if (ci >= 0 && ci < a.colors.Length)
                    result = b != null && ci < b.colors.Length ? (Vector4)(a.colors[ci] * w + b.colors[ci] * (1 - w)) : (Vector4)a.colors[ci];
                else if (fi >= 0 && fi < a.floats.Length)
                    result = new Vector4(b != null && fi < b.floats.Length ? a.floats[fi] * w + b.floats[fi] * (1 - w) : a.floats[fi], 0, 0, 0);
            }
            return result;
        }

        /// <summary>
        /// Each avatar track's mixed values at Root time t (null where no clip is in force), keyed by its name and its
        /// occurrence among the timeline's avatar tracks: for the checks against what hasu-web-reader's StageLighting hands
        /// to applyAvatar.
        /// </summary>
        public Dictionary<string, (Color?[] colors, float?[] floats, Vector4?[] vectors)> AvatarValues(double t)
        {
            var result = new Dictionary<string, (Color?[], float?[], Vector4?[])>();
            var occurrence = new Dictionary<string, int>();
            foreach (var track in tracks)
            {
                if (!track.avatar) continue;
                occurrence.TryGetValue(track.name, out var n);
                occurrence[track.name] = n + 1;
                var act = Active(track, t);
                if (act == null) continue;
                var (a, b, w) = act.Value;
                Color? C(int i) => i < a.colors.Length ? (b != null && i < b.colors.Length ? a.colors[i] * w + b.colors[i] * (1 - w) : a.colors[i]) : (Color?)null;
                float? F(int i) => i < a.floats.Length ? (b != null && i < b.floats.Length ? a.floats[i] * w + b.floats[i] * (1 - w) : a.floats[i]) : (float?)null;
                Vector4? V(int i) => i < a.vectors.Length ? (b != null && i < b.vectors.Length ? a.vectors[i] * w + b.vectors[i] * (1 - w) : a.vectors[i]) : (Vector4?)null;
                result[$"{track.name}#{n}"] = (Enumerable.Range(0, track.colors.Length).Select(C).ToArray(),
                    Enumerable.Range(0, track.floats.Length).Select(F).ToArray(), Enumerable.Range(0, track.vectors.Length).Select(V).ToArray());
            }
            return result;
        }

        /// <summary>The venue track names and each one's targets and properties (for the reference checks).</summary>
        public IEnumerable<(string name, string[] targets)> VenueTargets => tracks.Where(t => !t.avatar && t.targets != null).Select(t => (t.name, t.targets));

        /// <summary>Back to the venue's and the performers' own materials, as they were.</summary>
        public void Dispose()
        {
            foreach (var s in allSlots) s.Reset();
            foreach (var kv in copied)
            {
                if (!kv.Key) continue;
                kv.Key.sharedMaterials = kv.Value;
            }
            foreach (var m in copies.Values) if (m) Object.Destroy(m);
            foreach (var kv in sharedBefore)
            {
                if (kv.Key)
                {
                    kv.Key.CopyPropertiesFromMaterial(kv.Value);
                    kv.Key.shaderKeywords = kv.Value.shaderKeywords;
                }
                Object.Destroy(kv.Value);
            }
            copied.Clear();
            copies.Clear();
            sharedBefore.Clear();
            allSlots.Clear();
            tracks.Clear();
        }
    }
}
