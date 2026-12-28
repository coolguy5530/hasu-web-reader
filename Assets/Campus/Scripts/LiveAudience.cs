using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEngine;

namespace HasuCampus
{
    /// <summary>
    /// The crowd's part of a recorded concert (M17a): the show's own audience tracks (&lt;live&gt;/audience.json and
    /// audience/&lt;timeline&gt;.json: AudienceBodyColorTrack, AudiencePenlightTrack, AudienceAnimationTrack, exported from the
    /// timelines by hasu-web-reader) and the operator's reactions (index.json audienceReactions), played on stage 38's
    /// crowd (CampusCrowd's hooks) as the browser's src/live/audience.ts AudienceTimeline plays them:
    /// - the body colour of the segment's clip at its local time;
    /// - the penlights: AudiencePenlightMixerBehaviour hands the latest clip's colours (one list, or one per area in area
    ///   mode) with transitionRate = clamp01(clip time / (noise / 60)), cubed, from the list it was heading for before,
    ///   carried across segments;
    /// - the bases' animation: on each new clip (and around each reaction, which interrupts it for 2 s with "Welcome"),
    ///   the bases fire in a shuffled order spread over the clip's noise frames, each drawing its trigger from shuffled
    ///   lottery values against the clip's weights (AudienceAnimationMixerBehaviour.ProcessFrame, WeightedLottery.DrawLots);
    ///   here the trigger goes to the base's own Animator, whose controller (the game's) crossfades into its state. The
    ///   shuffles are the browser's seeded ones (the game draws them from Unity's Random).
    /// </summary>
    public sealed class LiveAudience
    {
        sealed class Clip
        {
            public float start, end;
            public (string trigger, float speed, float weight)[] triggers;
            public int noise;
        }

        sealed class PenlightClip
        {
            public float start, end;
            public Vector4[] colors;
            public int noise;
            public bool areaMode;
            public Dictionary<int, Vector4[]> areas;
        }

        sealed class Timeline
        {
            public float? windowFrom, windowTo;
            public readonly List<(float from, float to, Color color)> body = new List<(float, float, Color)>();
            public readonly List<PenlightClip> penlight = new List<PenlightClip>();
            public readonly List<Clip> animation = new List<Clip>();
        }

        sealed class Transition
        {
            public float start, end;
            public (string trigger, float speed, float weight)[] triggers;
            public int noise, seed;
            public int[] order, lottery;
        }

        const int FrameRate = 60, MaxColorsPerArea = 20;
        const float ReactionSeconds = 2;
        /// <summary>InterruptReactionPattern's table (audience.ts REACTION_PATTERNS).</summary>
        static readonly Dictionary<int, ((string, float, float)[] triggers, int noise)> ReactionPatterns =
            new Dictionary<int, ((string, float, float)[], int)> { [0] = (new[] { ("Welcome", 1f, 1f) }, 15) };

        readonly LiveRecording recording;
        readonly Dictionary<string, Timeline> timelines = new Dictionary<string, Timeline>();
        readonly Dictionary<int, List<Transition>> transitions = new Dictionary<int, List<Transition>>();
        PenlightClip drawnFrom, drawnTo;
        bool penlightsSet;
        Color? drawnBody;
        bool bodySet;
        (int segment, int transition, int pick)[] fired = Array.Empty<(int, int, int)>();

        /// <summary>The penlight transition and body colour last handed to the crowd (for checks).</summary>
        public float PenlightRate { get; private set; } = 1;
        public int PenlightColorCount => drawnTo?.colors.Length ?? 0;
        public Color? BodyColor => drawnBody;
        public int TriggersFired { get; private set; }

        LiveAudience(LiveRecording recording) => this.recording = recording;

        /// <summary>How many of the concert's timelines have crowd tracks of its own here.</summary>
        public int Timelines => timelines.Count;

        /// <summary>
        /// The concert's audience tracks from the local store, or null where it has no audience.json. Only its own: the
        /// timelines hasu-web-reader borrowed from another hall stage (`standIns`: ALC 第2部's and 撫子祭's talks, from 37)
        /// are left out, as are its composed `penlights` and `derivedPenlight` lists (D4, D5: the user, 2026-12-25), so
        /// a concert without tracks of its own leaves the crowd its venue's own colours.
        /// </summary>
        public static LiveAudience Load(LiveRecording recording)
        {
            var file = Path.Combine(recording.Directory, "audience.json");
            if (!File.Exists(file)) return null;
            var a = new LiveAudience(recording);
            var json = JObject.Parse(File.ReadAllText(file));
            var borrowed = new HashSet<string>((json["standIns"] as JObject)?.Properties().Select(p => p.Name) ?? Enumerable.Empty<string>());
            if (json["timelines"] is JObject map)
                foreach (var p in map.Properties())
                {
                    if (p.Value.Type != JTokenType.String || borrowed.Contains(p.Name)) continue;
                    var path = Path.Combine(recording.Directory, (string)p.Value);
                    if (File.Exists(path)) a.timelines[p.Name] = ReadTimeline(JObject.Parse(File.ReadAllText(path)));
                }
            return a;
        }

        static Vector4 V4(JToken c) => new Vector4((float)c[0], (float)c[1], (float)c[2], (float)c[3]);

        static Vector4[] Colors(JToken list) => list.Take(MaxColorsPerArea).Select(V4).ToArray();

        static Timeline ReadTimeline(JObject j)
        {
            var tl = new Timeline();
            if (j["window"] is JArray w)
            {
                tl.windowFrom = (float)w[0];
                tl.windowTo = w[1].Type == JTokenType.Null ? (float?)null : (float)w[1];
            }
            foreach (var b in j["body"] ?? new JArray()) tl.body.Add(((float)b[0], (float)b[1], (Color)V4(b[2])));
            foreach (var p in j["penlight"] ?? new JArray())
            {
                var c = p[2];
                tl.penlight.Add(new PenlightClip
                {
                    start = (float)p[0], end = (float)p[1], colors = Colors(c["colors"]), noise = (int?)c["noise"] ?? 0,
                    areaMode = (bool?)c["areaMode"] ?? false,
                    areas = (c["areas"] ?? new JArray()).ToDictionary(x => (int)x["area"], x => Colors(x["colors"])),
                });
            }
            foreach (var a in j["animation"] ?? new JArray())
            {
                var d = a[2];
                tl.animation.Add(new Clip
                {
                    start = (float)a[0], end = (float)a[1], noise = (int?)d["noise"] ?? 0,
                    triggers = d["triggers"].Select(x => ((string)x[0], (float)x[1], (float)x[2])).ToArray(),
                });
            }
            return tl;
        }

        Timeline TimelineOf(int segment) =>
            segment >= 0 && timelines.TryGetValue(recording.Segments[segment].timeline, out var tl) ? tl : null;

        /// <summary>Hand the crowd its body colour, penlights and triggers at show time t.</summary>
        public void Draw(CampusCrowd crowd, float t)
        {
            if (crowd == null || !crowd.Available) return;
            int k = recording.SegmentAt(t);
            var seg = k >= 0 ? recording.Segments[k] : null;
            var tl = TimelineOf(k);
            float local = seg != null ? t - seg.start : 0;
            bool inWindow = tl != null && !(tl.windowFrom is float a && local < a) && !(tl.windowTo is float b && local >= b);

            // the body colour of the clip at this time, else the crowd's own
            Color? body = null;
            if (inWindow)
                foreach (var (from, to, color) in tl.body)
                    if (from <= local && local < to) { body = color; break; }
            if (!bodySet || body != drawnBody)
            {
                crowd.SetBodyColor(body);
                drawnBody = body;
                bodySet = true;
            }

            // the penlights: the latest clip and the one before it, across segments
            var (cur, curStart, curEnd, prev) = PenlightAt(k, t);
            if (!penlightsSet || cur != drawnTo || prev != drawnFrom)
            {
                crowd.SetPenlightColors(AreaLists(crowd, prev), AreaLists(crowd, cur), 1);
                drawnFrom = prev;
                drawnTo = cur;
                penlightsSet = true;
            }
            float rate = 1;
            if (cur != null && cur.noise > 0) rate = Mathf.Clamp01((Mathf.Min(t, curEnd) - curStart) / (cur.noise / (float)FrameRate));
            PenlightRate = rate * rate * rate;
            crowd.SetPenlightTransition(PenlightRate);

            // the bases' triggers (to the crowd's animators while it's drawn: they're off while it's hidden)
            if (!inWindow || tl.animation.Count == 0 || !crowd.Visible) return;
            var list = Transitions(k, tl);
            int n = crowd.BaseSlots;
            if (fired.Length != n) fired = Enumerable.Repeat((-1, -1, -1), n).ToArray();
            for (int bi = 0; bi < n; bi++)
            {
                var state = StateAt(bi, n, list, local);
                if (state == null) continue;
                var (ti, pick) = state.Value;
                if (fired[bi] == (k, ti, pick)) continue;
                fired[bi] = (k, ti, pick);
                var tr = list[ti].triggers[pick];
                crowd.TriggerAnimation(bi, tr.trigger, tr.speed);
                TriggersFired++;
            }
        }

        /// <summary>Back to the crowd's own: its body colour, the venue's penlights, its animators' default state.</summary>
        public void Reset(CampusCrowd crowd)
        {
            penlightsSet = bodySet = false;
            drawnFrom = drawnTo = null;
            drawnBody = null;
            fired = Array.Empty<(int, int, int)>();
            if (crowd == null || !crowd.Available) return;
            crowd.SetBodyColor(null);
            crowd.ResetPenlightColors();
            crowd.ResetAnimation();
        }

        IReadOnlyList<IReadOnlyList<Vector4>> AreaLists(CampusCrowd crowd, PenlightClip clip)
        {
            var ids = crowd.AreaIds;
            var lists = new IReadOnlyList<Vector4>[ids.Count];
            for (int i = 0; i < ids.Count; i++)
                lists[i] = clip == null ? crowd.DefaultAreaColors(i)
                    : clip.areaMode && clip.areas.TryGetValue(ids[i], out var own) ? own : clip.colors;
            return lists;
        }

        /// <summary>audience.ts penlightAt: the latest clip to start by t (its start and end in show time) and the one before.</summary>
        (PenlightClip cur, float start, float end, PenlightClip prev) PenlightAt(int k, float t)
        {
            PenlightClip cur = null, prev = null;
            float start = 0, end = 0;
            for (int j = k; j >= 0 && prev == null; j--)
            {
                var seg = recording.Segments[j];
                var tl = TimelineOf(j);
                if (tl == null) continue;
                for (int i = tl.penlight.Count - 1; i >= 0; i--)
                {
                    var c = tl.penlight[i];
                    float s = seg.start + c.start;
                    if (s > t || s >= seg.end) continue;
                    if (cur == null)
                    {
                        cur = c;
                        start = s;
                        end = Mathf.Min(seg.start + c.end, seg.end);
                    }
                    else { prev = c; break; }
                }
            }
            return (cur, start, end, prev);
        }

        /// <summary>
        /// audience.ts transitions: a segment's new clips, each clip's start and, around every reaction during one, the
        /// interrupt and the clip starting over after it (a clip starting during an interrupt is skipped).
        /// </summary>
        List<Transition> Transitions(int k, Timeline tl)
        {
            if (transitions.TryGetValue(k, out var cached)) return cached;
            var seg = recording.Segments[k];
            float segEnd = seg.end - seg.start;
            Clip ClipAt(float l) => tl.animation.FirstOrDefault(c => c.start <= l && l < c.end);
            var windows = new List<(float from, float to, (string, float, float)[] triggers, int noise)>();
            foreach (var (t, pattern) in recording.AudienceReactions)
            {
                float l = t - seg.start;
                if (!ReactionPatterns.TryGetValue(pattern, out var data) || l < 0 || l >= segEnd || ClipAt(l) == null) continue;
                if (windows.Count > 0 && l < windows[windows.Count - 1].to) continue;
                windows.Add((l, l + ReactionSeconds, data.triggers, data.noise));
            }
            bool InWindow(float l) => windows.Any(w => w.from <= l && l < w.to);
            var list = new List<Transition>();
            foreach (var c in tl.animation)
                if (!InWindow(c.start)) list.Add(new Transition { start = c.start, end = c.end, triggers = c.triggers, noise = c.noise });
            foreach (var w in windows)
            {
                list.Add(new Transition { start = w.from, end = w.to, triggers = w.triggers, noise = w.noise });
                var back = ClipAt(w.to);
                if (back != null) list.Add(new Transition { start = w.to, end = back.end, triggers = back.triggers, noise = back.noise });
            }
            // (a stable sort by start, as Array.prototype.sort)
            list = list.Select((tr, i) => (tr, i)).OrderBy(x => x.tr.start).ThenBy(x => x.i).Select(x => x.tr).ToList();
            int seedBase = (int)Math.Round(seg.start * 1000.0, MidpointRounding.AwayFromZero);
            for (int i = 0; i < list.Count; i++)
            {
                if (i + 1 < list.Count) list[i].end = Mathf.Min(list[i].end, list[i + 1].start);
                list[i].seed = seedBase + i;
            }
            transitions[k] = list;
            return list;
        }

        /// <summary>audience.ts stateAt: the transition and trigger a base is in at segment time `local`, or null (none fired yet).</summary>
        static (int transition, int pick)? StateAt(int bi, int n, List<Transition> list, float local)
        {
            for (int k = list.Count - 1; k >= 0; k--)
            {
                var tr = list[k];
                if (tr.start > local || tr.triggers.Length == 0) continue;
                tr.order ??= Shuffled(n, tr.seed, 1);
                tr.lottery ??= Shuffled(n, tr.seed, 2);
                int slot = Array.IndexOf(tr.order, bi);
                float enter = tr.start + (tr.noise > 0 ? (slot + 1) / (float)n * (tr.noise / (float)FrameRate) : 0);
                if (enter > local || enter >= tr.end) continue;
                float p = tr.lottery[slot] / (float)n;
                float total = tr.triggers.Sum(x => x.weight), cum = 0;
                int pick = tr.triggers.Length - 1;
                for (int i = 0; i < tr.triggers.Length; i++)
                {
                    cum += tr.triggers[i].weight;
                    if (cum / total >= p) { pick = i; break; }
                }
                return (k, pick);
            }
            return null;
        }

        /// <summary>audience.ts shuffled: a seeded Fisher-Yates of 0..n-1.</summary>
        public static int[] Shuffled(int n, int seed, int salt)
        {
            var a = Enumerable.Range(0, n).ToArray();
            for (int i = n - 1; i > 0; i--)
            {
                int j = (int)Math.Floor(Rand((double)seed * 64 + i, salt) * (i + 1));
                (a[i], a[j]) = (a[j], a[i]);
            }
            return a;
        }

        /// <summary>
        /// audience.ts rand, in JavaScript's arithmetic: the first products and sum are doubles (rounded past 2^53, as
        /// the browser's are) taken to 32 bits, then Math.imul's 32-bit products.
        /// </summary>
        public static double Rand(double seat, int salt)
        {
            double v = seat * 2654435761.0 + salt * 2246822507.0;
            double m = v % 4294967296.0;
            if (m < 0) m += 4294967296.0;
            uint h = (uint)m;
            unchecked
            {
                h = (h ^ (h >> 16)) * 0x7feb352du;
                h = (h ^ (h >> 15)) * 0x846ca68bu;
                return (h ^ (h >> 16)) / 4294967296.0;
            }
        }
    }
}
