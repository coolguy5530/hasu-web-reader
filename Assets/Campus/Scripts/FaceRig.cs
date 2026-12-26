using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEngine;

namespace HasuCampus
{
    /// <summary>
    /// A costume's face, as the browser's src/live/face.ts FaceRig ports it: the character's expression
    /// AnimatorController as a Face layer (a direct blend over expression keys, each key a pose or a blink blend) and an
    /// overriding Mouth layer (per key, a direct blend of six mouth clips weighted by the lip-sync values), on the face
    /// meshes' blend shapes. Its data is our export of the game's (scripts/export_live_face.py: the costume's
    /// ExpressionSettings and expression controller), read at run time from the local store
    /// (live/face/&lt;costume&gt;_face.json), never copied into the project.
    /// </summary>
    public class FaceRig
    {
        /// <summary>The mouth at rest, in LipSyncData order: A, I, U, E, O, Close.</summary>
        public static readonly float[] RestMouth = { 0, 0, 0, 0, 0, 1 };
        static readonly Dictionary<string, int> LipParam = new Dictionary<string, int>
        {
            ["lip_a"] = 0, ["lip_i"] = 1, ["lip_u"] = 2, ["lip_e"] = 3, ["lip_o"] = 4, ["lip_close"] = 5,
        };
        /// <summary>Retired expression slots that draw a leftover clip (face.ts RETIRED_SLOTS; docs/live-viewer.md).</summary>
        static readonly Dictionary<string, Dictionary<int, string>> RetiredSlots = new Dictionary<string, Dictionary<int, string>>
        {
            ["tsuzuri"] = new Dictionary<int, string> { [3] = "expression_laugh" },
        };

        class Pose
        {
            public Dictionary<string, float> open, blink;
            /// <summary>Every shape it sets, open or blinking.</summary>
            public string[] shapes;
        }

        class MouthKey
        {
            public string[] parameters;
            public Dictionary<string, float>[] clips;
        }

        /// <summary>A blend shape on one renderer, and the weight Unity gives its full shape (its last frame's).</summary>
        struct Target
        {
            public SkinnedMeshRenderer renderer;
            public int index;
            public float full;
        }

        readonly Dictionary<string, List<Target>> targets = new Dictionary<string, List<Target>>();
        readonly HashSet<string> mouthShapes = new HashSet<string>();
        readonly List<Target> touched = new List<Target>();
        readonly Dictionary<string, Pose> face = new Dictionary<string, Pose>();
        readonly Dictionary<string, MouthKey> mouth = new Dictionary<string, MouthKey>();
        readonly Dictionary<int, (string key, bool blink)> slots = new Dictionary<int, (string key, bool blink)>();
        readonly Dictionary<string, int> slotOfKey = new Dictionary<string, int>();
        readonly Dictionary<string, float> faceAcc = new Dictionary<string, float>(), mouthAcc = new Dictionary<string, float>();
        /// <summary>What the last Apply drew (it's skipped when nothing changed: the face holds between blinks).</summary>
        (int next, int last, float w, float blink, float m0, float m1, float m2, float m3, float m4, float m5)? drawn;

        public string Character { get; private set; }
        /// <summary>How many of the shapes the face data names were found on the meshes, of how many.</summary>
        public int Found { get; private set; }
        public int Named { get; private set; }

        /// <summary>The costume's face JSON from the local store, or null (logged) without one or if it can't be read.</summary>
        public static FaceRig Load(string costume, GameObject model)
        {
            var file = Path.Combine(AssetStore.Root, "live", "face", costume + "_face.json");
            if (!File.Exists(file))
            {
                Debug.LogWarning($"[campus] {costume}: no face data at {file}");
                return null;
            }
            try
            {
                return new FaceRig(JObject.Parse(File.ReadAllText(file)), model);
            }
            catch (Exception e)
            {
                Debug.LogWarning($"[campus] {costume}: face data {file} unreadable ({e.Message}); no face");
                return null;
            }
        }

        static Dictionary<string, float> Weights(JToken o) =>
            o == null || o.Type == JTokenType.Null ? null : ((JObject)o).Properties().ToDictionary(p => p.Name, p => (float)p.Value);

        FaceRig(JObject json, GameObject model)
        {
            Character = (string)json["character"];
            foreach (var p in ((JObject)json["face"]).Properties())
            {
                var pose = new Pose { open = Weights(p.Value["open"]) ?? new Dictionary<string, float>(), blink = Weights(p.Value["blink"]) };
                pose.shapes = pose.open.Keys.Concat(pose.blink?.Keys ?? Enumerable.Empty<string>()).Distinct().ToArray();
                face[p.Name] = pose;
            }
            foreach (var p in ((JObject)json["mouth"]).Properties())
                mouth[p.Name] = new MouthKey
                {
                    parameters = p.Value["params"].Select(x => (string)x).ToArray(),
                    clips = p.Value["clips"].Select(Weights).ToArray(),
                };
            foreach (var r in model.GetComponentsInChildren<SkinnedMeshRenderer>(true))
            {
                var mesh = r.sharedMesh;
                if (mesh == null) continue;
                for (int i = 0; i < mesh.blendShapeCount; i++)
                {
                    var name = mesh.GetBlendShapeName(i);
                    if (!targets.TryGetValue(name, out var list)) targets[name] = list = new List<Target>();
                    int frames = mesh.GetBlendShapeFrameCount(i);
                    list.Add(new Target { renderer = r, index = i, full = frames > 0 ? mesh.GetBlendShapeFrameWeight(i, frames - 1) : 100f });
                }
            }
            foreach (var k in mouth.Values) foreach (var c in k.clips) foreach (var s in c.Keys) mouthShapes.Add(s);
            var used = new HashSet<string>(mouthShapes);
            foreach (var f in face.Values) foreach (var s in f.shapes) used.Add(s);
            foreach (var s in used) if (targets.TryGetValue(s, out var list)) touched.AddRange(list);
            Named = used.Count;
            Found = used.Count(targets.ContainsKey);
            // ExpressionSettings.GetExpressionKey / GetAbleBlink per slot, except that a disabled slot or one whose clip is
            // missing draws another face (RetiredSlots, else normal) and blinks like that face
            var expressions = json["expressions"].ToArray();
            bool BlinkOf(string key) => expressions.FirstOrDefault(x => (bool)x["enable"] && (string)x["key"] == key)?["ableBlink"]?.Value<bool>() ?? true;
            foreach (var e in expressions)
            {
                int index = (int)e["index"];
                bool enable = (bool)e["enable"];
                string own = (string)e["key"];
                string key = enable ? own : RetiredSlots.TryGetValue(Character ?? "", out var r) && r.TryGetValue(index, out var k) ? k : "expression_normal";
                if (!face.ContainsKey(key)) key = "expression_normal";
                slots[index] = (key, enable && key == own ? (bool)e["ableBlink"] : BlinkOf(key));
                if (enable) slotOfKey.TryAdd(own, index);
            }
        }

        /// <summary>The slot of an enabled expression key (0, normal, if it has none).</summary>
        public int SlotOf(string key) => slotOfKey.TryGetValue(key, out var i) ? i : 0;

        (string key, bool blink) Slot(int index) => slots.TryGetValue(index, out var s) ? s : ("expression_normal", true);

        /// <summary>ExpressionSettings.GetAbleBlink: whether a blink may start on an expression slot (face.ts ableBlink).</summary>
        public bool AbleBlink(int index) => Slot(index).blink;

        void Set(Target t, float v) => t.renderer.SetBlendShapeWeight(t.index, Mathf.Clamp(v / 100f, 0f, 1.5f) * t.full);

        /// <summary>
        /// The face for an expression crossfade (slot `next` at weight w over slot `last`), the mouth's lip-sync weights
        /// (RestMouth: closed) and the blink (0 open, 1 closed).
        /// </summary>
        public void Apply(int next, int last, float w, float[] mouthWeights, float blink)
        {
            float b = Slot(w >= 0.5f ? next : last).blink ? blink : 0;
            var now = (next, last, w, b, mouthWeights[0], mouthWeights[1], mouthWeights[2], mouthWeights[3], mouthWeights[4], mouthWeights[5]);
            if (drawn == now) return;
            drawn = now;
            faceAcc.Clear();
            mouthAcc.Clear();
            Accumulate(Slot(next).key, w, mouthWeights, b);
            if (w < 1) Accumulate(Slot(last).key, 1 - w, mouthWeights, b);
            foreach (var t in touched) t.renderer.SetBlendShapeWeight(t.index, 0);
            foreach (var kv in faceAcc)
            {
                if (mouthShapes.Contains(kv.Key)) continue; // the Mouth layer overrides these
                if (targets.TryGetValue(kv.Key, out var list)) foreach (var t in list) Set(t, kv.Value);
            }
            foreach (var kv in mouthAcc)
                if (targets.TryGetValue(kv.Key, out var list)) foreach (var t in list) Set(t, kv.Value);
        }

        /// <summary>One expression key's face and mouth at weight kw, added to the accumulators.</summary>
        void Accumulate(string key, float kw, float[] mouthWeights, float b)
        {
            if (kw <= 0) return;
            if (face.TryGetValue(key, out var f))
            {
                foreach (var s in f.shapes)
                {
                    f.open.TryGetValue(s, out var open);
                    float v = open;
                    if (f.blink != null)
                    {
                        f.blink.TryGetValue(s, out var closed);
                        v = open + (closed - open) * b;
                    }
                    faceAcc[s] = (faceAcc.TryGetValue(s, out var a) ? a : 0) + kw * v;
                }
            }
            if (mouth.TryGetValue(key, out var m))
            {
                for (int i = 0; i < m.parameters.Length; i++)
                {
                    float lw = mouthWeights[LipParam.TryGetValue(m.parameters[i], out var li) ? li : 5];
                    if (lw <= 0) continue;
                    foreach (var kv in m.clips[i]) mouthAcc[kv.Key] = (mouthAcc.TryGetValue(kv.Key, out var a) ? a : 0) + kw * lw * kv.Value;
                }
            }
        }

        /// <summary>A character's Tecotec.EmotionData BlinkData (the browser's faceTiming.ts BlinkTiming), in seconds.</summary>
        public struct BlinkTiming
        {
            public double BlinkInterval, CloseTime, CloseStayTime, OpenFadeTime;
        }

        /// <summary>
        /// Each character's EmotionData (3d/emotions/emotion_&lt;name&gt;.json), as the browser's storyWardrobe.ts
        /// EMOTION_DATA and storyBlink.ts LIVE_ONLY name them.
        /// </summary>
        static readonly Dictionary<int, string> EmotionData = new Dictionary<int, string>
        {
            [1021] = "emotion_kozue", [1022] = "emotion_tuzuri", [1023] = "emotion_megumi",
            [1031] = "emotion_kaho", [1032] = "emotion_sayaka", [1033] = "emotion_rurino",
            [1041] = "emotion_ginko", [1042] = "emotion_kosuzu", [1043] = "emotion_hime",
            [1051] = "emotion_izumi", [1052] = "emotion_ceras",
            [9007] = "emotion_sachi", [9011] = "emotion_hiromi", [9012] = "emotion_maika", [9013] = "emotion_aoi",
        };

        /// <summary>A character's blink timing from the local store, or null (logged) without one: her eyes stay open.</summary>
        public static BlinkTiming? LoadBlinkTiming(int cid)
        {
            if (!EmotionData.TryGetValue(cid, out var name)) return null;
            var file = Path.Combine(AssetStore.Root, "3d", "emotions", name + ".json");
            try
            {
                var b = JObject.Parse(File.ReadAllText(file))["BlinkData"];
                return new BlinkTiming
                {
                    BlinkInterval = (double)b["BlinkInterval"], CloseTime = (double)b["CloseTime"],
                    CloseStayTime = (double)b["CloseStayTime"], OpenFadeTime = (double)b["OpenFadeTime"],
                };
            }
            catch (Exception e)
            {
                Debug.LogWarning($"[campus] {cid}: blink data {file} unreadable ({e.Message}); no blink");
                return null;
            }
        }

        /// <summary>
        /// How the game blinks a character away from a live stream (the browser's faceTiming.ts storyBlinkAt, story mode's
        /// EmotionHandler.ManagedUpdate), at time t on a clock that starts when she appears: every BlinkInterval seconds
        /// the eyelids close linearly over CloseTime, stay shut for CloseStayTime and snap open on the first frame of
        /// OpenFadeTime. 0 = open, 1 = shut. A live costume's AutoBlink has no timer of its own (it blinks only on a
        /// stream's switch packets), so off a stream this is the game's rule. The game's timer also stands still while her
        /// expression doesn't allow blinking or is fading; here the phase runs on, as in the browser.
        /// </summary>
        public static float StoryBlinkAt(BlinkTiming b, double t)
        {
            double period = b.BlinkInterval + b.CloseTime + b.CloseStayTime + b.OpenFadeTime;
            if (!(period > 0) || t < 0) return 0;
            double d = t % period - b.BlinkInterval;
            if (d < 0) return 0;
            if (d < b.CloseTime) return (float)(d / b.CloseTime);
            return d < b.CloseTime + b.CloseStayTime ? 1 : 0;
        }
    }
}
