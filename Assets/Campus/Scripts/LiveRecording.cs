using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEngine;

namespace HasuCampus
{
    /// <summary>
    /// One recorded Fes×LIVE concert in the local live store (AssetStore.Root/live/&lt;id&gt;/, hasu-web-reader's exports of the
    /// game's streams, never copied into the project): its index.json (the members, each costume's spawn root, who's on
    /// stage when, the segments with their timelines, the operator's crowd reactions), the members' expression packets
    /// (expressions.json) and hand props (items.json, with the masterdata liveitems table live/item/items.json). The
    /// chunks are read per song (LiveChunks.Window).
    /// </summary>
    public sealed class LiveRecording
    {
        public sealed class Costume
        {
            public float from;
            public string id;
            /// <summary>The avatar root the game spawned the costume at (CharacterModelInitialData), in the venue's space.</summary>
            public Vector3 root;
            public Quaternion rootRotation = Quaternion.identity;
        }

        public sealed class Member
        {
            public int cid;
            public string name;
            public readonly List<Costume> costumes = new List<Costume>();
            /// <summary>VisibleCommunicator's on-stage changes (t, visible), show time.</summary>
            public readonly List<(float t, bool visible)> visibility = new List<(float, bool)>();

            /// <summary>Whether she's on stage at t (LiveStage.visibleAt: visible until the first change says otherwise).</summary>
            public bool VisibleAt(float t)
            {
                bool v = true;
                foreach (var (at, visible) in visibility)
                {
                    if (at > t) break;
                    v = visible;
                }
                return v;
            }

            /// <summary>Whether she's on stage at any moment of [from, to).</summary>
            public bool VisibleDuring(float from, float to)
            {
                if (VisibleAt(from)) return true;
                foreach (var (at, visible) in visibility) if (visible && at >= from && at < to) return true;
                return false;
            }

            /// <summary>The costumes she wears at some moment of [from, to) (CostumeAt anywhere in it).</summary>
            public IEnumerable<Costume> CostumesDuring(float from, float to)
            {
                var first = CostumeAt(from);
                foreach (var c in costumes)
                    if (c == first || (c.from - 0.5f >= from && c.from - 0.5f < to)) yield return c;
            }

            /// <summary>Her costume period at t (LiveStage.entryAt: 0.5 s early, else the first).</summary>
            public Costume CostumeAt(float t)
            {
                Costume c = null;
                foreach (var e in costumes) if (t >= e.from - 0.5f) c = e;
                return c ?? costumes.FirstOrDefault();
            }
        }

        public sealed class Segment
        {
            public float start, end;
            public string timeline, label, kind, titleJa, titleEn;
        }

        /// <summary>A hand prop (items.json: CharacterItemManipulator): shown from `from` until `until` (∞), visible per IsVisible.</summary>
        public sealed class Item
        {
            public int item;
            public float from, until = float.PositiveInfinity;
            public readonly List<(float t, bool visible)> visible = new List<(float, bool)>();
            /// <summary>The bone it follows (masterdata liveitems bone, Unity's HumanBodyBones), or null if unknown.</summary>
            public HumanBodyBones? bone;
            public string Asset => $"3d_item_{item:D9}";

            /// <summary>items.ts itemsAt: spawned, not yet destroyed, and shown at t.</summary>
            public bool ShownAt(float t)
            {
                if (t < from || t >= until) return false;
                bool v = false;
                foreach (var (at, on) in visible)
                {
                    if (at > t) break;
                    v = on;
                }
                return v;
            }
        }

        public string Id { get; private set; }
        public string Title { get; private set; }
        public string Directory { get; private set; }
        public string Stage { get; private set; }
        public float ChunkSeconds { get; private set; } = 60;
        public float Duration { get; private set; }
        /// <summary>
        /// Whether Unity's twist distribution applies to the muscles (index.json twistDistribution): false for the 2023
        /// SyncMotionData recordings, whose rotations already place each limb's twist (LivePerformer poses them through an
        /// Avatar that keeps it, as the browser's humanoid.ts skips its distribution).
        /// </summary>
        public bool TwistDistribution { get; private set; } = true;
        /// <summary>Stretches of the show the archive's recording lacks (index.json gaps: [from, to), show time).</summary>
        public readonly List<(float from, float to)> Gaps = new List<(float, float)>();
        public readonly List<Member> Members = new List<Member>();
        public readonly List<Segment> Segments = new List<Segment>();
        /// <summary>The operator's crowd reactions (AudienceReactionReceiver): (t, pattern), on the timelines' clock.</summary>
        public readonly List<(float t, int pattern)> AudienceReactions = new List<(float, int)>();
        readonly Dictionary<int, LiveFaceTiming.Track> expressions = new Dictionary<int, LiveFaceTiming.Track>();
        readonly Dictionary<int, List<Item>> items = new Dictionary<int, List<Item>>();

        public static string StoreDirectory(string id) => Path.Combine(AssetStore.Root, "live", id);

        /// <summary>The concert from the local store; throws if its index is missing or unreadable.</summary>
        public static LiveRecording Load(string id)
        {
            var dir = StoreDirectory(id);
            var indexFile = Path.Combine(dir, "index.json");
            if (!File.Exists(indexFile)) throw new FileNotFoundException("Missing the concert's recording", indexFile);
            var index = JObject.Parse(File.ReadAllText(indexFile));
            var rec = new LiveRecording
            {
                Id = id, Directory = dir, Title = (string)index["title"], Stage = (string)index["stage"],
                ChunkSeconds = (float?)index["chunkSeconds"] ?? 60, Duration = (float?)index["duration"] ?? 0,
                TwistDistribution = (bool?)index["twistDistribution"] ?? true,
            };
            foreach (var m in index["members"])
            {
                var member = new Member { cid = (int)m["characterId"], name = (string)m["name"] };
                foreach (var c in m["costumes"])
                {
                    var r = c["root"] as JArray;
                    var q = c["rootRotation"] as JArray;
                    member.costumes.Add(new Costume
                    {
                        from = (float)c["from"], id = (string)c["costume"],
                        // (motion.ts LEGACY_ROOT for indexes exported before roots were written)
                        root = r != null ? new Vector3((float)r[0], (float)r[1], (float)r[2]) : new Vector3(100, 0, 0),
                        rootRotation = q != null ? new Quaternion((float)q[0], (float)q[1], (float)q[2], (float)q[3]) : Quaternion.identity,
                    });
                }
                if (m["visibility"] is JArray vis)
                    foreach (var v in vis) member.visibility.Add(((float)v["t"], (bool)v["visible"]));
                rec.Members.Add(member);
            }
            var tls = (JArray)index["timelines"];
            for (int i = 0; i < tls.Count; i++)
            {
                var t = tls[i];
                rec.Segments.Add(new Segment
                {
                    start = (float)t["start"], end = i + 1 < tls.Count ? (float)tls[i + 1]["start"] : rec.Duration,
                    timeline = (string)t["timeline"], label = (string)t["label"], kind = (string)t["kind"],
                    titleJa = (string)t["titleJa"], titleEn = (string)t["titleEn"],
                });
            }
            if (index["gaps"] is JArray gaps)
                foreach (var g in gaps) rec.Gaps.Add(((float)g[0], (float)g[1]));
            if (index["audienceReactions"] is JArray reactions)
                foreach (var a in reactions) rec.AudienceReactions.Add(((float)a[0], (int)a[1]));
            rec.ReadExpressions(Path.Combine(dir, "expressions.json"));
            rec.ReadItems(Path.Combine(dir, "items.json"), Path.Combine(AssetStore.Root, "live", "item", "items.json"));
            return rec;
        }

        void ReadExpressions(string file)
        {
            if (!File.Exists(file)) { Debug.LogWarning($"[campus] {Id}: no expressions.json; faces stay normal"); return; }
            foreach (var p in JObject.Parse(File.ReadAllText(file)).Properties())
            {
                if (!int.TryParse(p.Name, out int cid)) continue;
                var e = p.Value;
                expressions[cid] = new LiveFaceTiming.Track
                {
                    t = e["t"].Select(x => (double)x).ToArray(), next = e["next"].Select(x => (int)x).ToArray(),
                    last = e["last"].Select(x => (int)x).ToArray(), w = e["w"].Select(x => (float)x).ToArray(),
                    switches = e["switch"]?.Select(x => (bool)x).ToArray(),
                };
            }
        }

        void ReadItems(string file, string tableFile)
        {
            if (!File.Exists(file)) return;
            var table = File.Exists(tableFile) ? (JObject)JObject.Parse(File.ReadAllText(tableFile))["items"] : null;
            if (table == null) Debug.LogWarning($"[campus] no live item table at {tableFile}: hand props left out");
            foreach (var p in ((JObject)JObject.Parse(File.ReadAllText(file))["members"]).Properties())
            {
                if (!int.TryParse(p.Name, out int cid)) continue;
                var list = new List<Item>();
                foreach (var e in p.Value)
                {
                    var item = new Item { item = (int)e["item"], from = (float)e["from"] };
                    if (e["until"] != null && e["until"].Type != JTokenType.Null) item.until = (float)e["until"];
                    foreach (var v in e["visible"]) item.visible.Add(((float)v[0], (int)v[1] != 0));
                    var bone = table?[item.item.ToString()]?["bone"];
                    if (bone != null && bone.Type == JTokenType.Integer && Enum.IsDefined(typeof(HumanBodyBones), (int)bone))
                        item.bone = (HumanBodyBones)(int)bone;
                    list.Add(item);
                }
                items[cid] = list;
            }
        }

        public LiveFaceTiming.Track Expressions(int cid) => expressions.TryGetValue(cid, out var e) ? e : null;
        public IReadOnlyList<Item> Items(int cid) => items.TryGetValue(cid, out var l) ? l : (IReadOnlyList<Item>)Array.Empty<Item>();

        /// <summary>Whether t falls in a stretch the recording lacks (Gaps).</summary>
        public bool InGap(float t) => Gaps.Exists(g => t >= g.from && t < g.to);

        /// <summary>Whether any of [from, to) falls in a gap.</summary>
        public bool GapDuring(float from, float to) => Gaps.Exists(g => g.from < to && g.to > from);

        /// <summary>The songs (segments of kind song) in show order.</summary>
        public IEnumerable<Segment> Songs => Segments.Where(s => s.kind == "song");

        /// <summary>The segment playing at t (the last to start at or before it), or null before the first.</summary>
        public int SegmentAt(float t)
        {
            int k = -1;
            for (int i = 0; i < Segments.Count; i++) if (Segments[i].start <= t) k = i;
            return k;
        }

        /// <summary>The members on stage at some moment of a stretch of the show (a song's performers).</summary>
        public IEnumerable<Member> OnStageDuring(float from, float to) => Members.Where(m => m.VisibleDuring(from, to));

        /// <summary>The chunk numbers covering [from, to) and one either side (for the hold at the edges).</summary>
        public (int first, int last) ChunkRange(float from, float to) =>
            (Math.Max(0, (int)Math.Floor(from / ChunkSeconds) - 1), (int)Math.Floor(to / ChunkSeconds) + 1);

        /// <summary>The chunks of ChunkRange, read now (LiveShow reads the same a chunk a frame).</summary>
        public LiveChunks.Window ReadChunks(float from, float to)
        {
            var window = new LiveChunks.Window(ChunkSeconds);
            var (first, last) = ChunkRange(from, to);
            for (int i = first; i <= last; i++) window.Read(Directory, i);
            return window;
        }
    }
}
