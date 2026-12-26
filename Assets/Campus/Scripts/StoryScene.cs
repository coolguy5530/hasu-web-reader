using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEngine;

namespace HasuCampus
{
    /// <summary>
    /// A story part's staging, read from hasu-web-reader's compiled scenario (public/data/scenarios/&lt;slug&gt;.json,
    /// HasuPaths): its props, the cast's places, the items in their hands and the camera, so a place built from a scene
    /// takes the game's own numbers instead of copies of them. The script's coordinates are Unity's (story-reader.md,
    /// "Story scripts": only the browser flips z), so they're used as they are.
    /// </summary>
    public sealed class StoryScene
    {
        public struct Pose
        {
            public Vector3 position, rotation, scale;
            public Quaternion Rotation => Quaternion.Euler(rotation);
        }

        public struct Prop
        {
            public string id, alias;
            public Pose pose;
        }

        /// <summary>A hand prop (キャラ小物直接表示): which prop, on which bone, at what offsets.</summary>
        public struct Item
        {
            public string id;
            public HumanBodyBones bone;
            public Pose pose;
        }

        public readonly string slug;
        readonly JArray turns;

        StoryScene(string slug, JArray turns)
        {
            this.slug = slug;
            this.turns = turns;
        }

        public static StoryScene Load(string slug)
        {
            var file = Path.Combine(HasuPaths.Checkout, "public", "data", "scenarios", slug + ".json");
            if (!File.Exists(file)) { Debug.LogWarning($"[campus] no scenario {file}"); return null; }
            return new StoryScene(slug, (JArray)JObject.Parse(File.ReadAllText(file))["turns"]);
        }

        /// <summary>Every event of a turn, pre-line then during it, with its offset into the line (s).</summary>
        IEnumerable<JObject> Events(int turn)
        {
            var t = turns[turn];
            foreach (var k in new[] { "preEvents", "intraEvents" })
                if (t[k] is JArray a) foreach (JObject e in a) yield return e;
        }

        IEnumerable<JObject> EventsUpTo(int turn, float offset) =>
            Enumerable.Range(0, turn + 1).SelectMany(i => Events(i).Where(e => i < turn || ((float?)e["turnOffsetSec"] ?? 0) <= offset));

        static Vector3 V(JToken t, Vector3 or) => t is JArray a && a.Count >= 3 ? new Vector3((float)a[0], (float)a[1], (float)a[2]) : or;

        static Pose PoseOf(JToken o) => new Pose
        {
            position = V(o["position"], Vector3.zero),
            rotation = V(o["rotation"], Vector3.zero),
            scale = V(o["scale"], Vector3.one),
        };

        /// <summary>The props standing at a moment (turn, s into it): each prop event carries the whole set after it.</summary>
        public List<Prop> Props(int turn, float offset)
        {
            var last = EventsUpTo(turn, offset).LastOrDefault(e => e["props"] is JObject);
            if (last == null) return new List<Prop>();
            return ((JObject)last["props"]).Properties()
                .Where(p => (bool?)p.Value["visible"] ?? true)
                .Select(p => new Prop { id = (string)p.Value["id"], alias = p.Name, pose = PoseOf(p.Value) })
                .ToList();
        }

        /// <summary>A prop shown by alias in a turn (its first show), e.g. the cup put on the table.</summary>
        public Prop? Shown(int turn, string alias)
        {
            var e = Events(turn).FirstOrDefault(x => (string)x["type"] == "prop_show" && (string)x["alias"] == alias);
            return e == null ? (Prop?)null : new Prop { id = (string)e["id"], alias = alias, pose = PoseOf(e) };
        }

        /// <summary>The hand prop a character (by her name in the script, 花帆) first takes under a key.</summary>
        public Item? ItemOf(string character, string key)
        {
            foreach (var e in Enumerable.Range(0, turns.Count).SelectMany(Events))
            {
                if ((string)e["type"] != "char_item" || (string)e["character"] != character || (string)e["key"] != key || e["id"] == null || e["id"].Type == JTokenType.Null) continue;
                var it = e["characterState"]?["items"]?[key];
                if (it == null) continue;
                return new Item
                {
                    id = (string)it["id"],
                    bone = System.Enum.TryParse<HumanBodyBones>((string)it["bone"], out var b) ? b : HumanBodyBones.RightHand,
                    pose = PoseOf(it),
                };
            }
            return null;
        }

        /// <summary>
        /// The hand prop a character holds under a key at a moment, from her state then (a prop the script shows on her
        /// through a socket or a later command is in her state's items even where no item command names it).
        /// </summary>
        public Item? HeldAt(string character, string key, int turn, float offset)
        {
            JToken it = null;
            foreach (var e in EventsUpTo(turn, offset))
                if ((string)e["character"] == character && e["characterState"]?["items"] is JObject items)
                    it = items[key];
            if (it == null || it.Type == JTokenType.Null) return null;
            return new Item
            {
                id = (string)it["id"],
                bone = System.Enum.TryParse<HumanBodyBones>((string)it["bone"], out var b) ? b : HumanBodyBones.RightHand,
                pose = PoseOf(it),
            };
        }

        /// <summary>Where a character stands and faces at a moment (the last state the script gave her up to it).</summary>
        public Pose? PlaceOf(string character, int turn, float offset)
        {
            Pose? at = null;
            foreach (var e in EventsUpTo(turn, offset))
            {
                if ((string)e["character"] != character) continue;
                if (e["characterState"] is JObject s) at = PoseOf(s);
                else if ((string)e["type"] == "char_rotate" && at is Pose p) { p.rotation = V(e["rotation"], p.rotation); at = p; }
                else if ((string)e["type"] == "char_spawn") at = PoseOf(e);
            }
            return at;
        }

        /// <summary>The story camera at a moment: position, rotation and vertical field of view.</summary>
        public (Vector3 position, Vector3 rotation, float fov)? CameraAt(int turn, float offset)
        {
            var e = EventsUpTo(turn, offset).LastOrDefault(x => x["camera"] is JObject);
            if (e == null) return null;
            var c = e["camera"];
            return (V(c["position"], Vector3.zero), V(c["rotation"], Vector3.zero), (float?)c["fov"] ?? 10);
        }

        /// <summary>The story light at a moment (ライト回転, ライト光源色変更): its rotation and colour; null before any.</summary>
        public (Vector3 rotation, Color colour)? LightAt(int turn, float offset)
        {
            var e = EventsUpTo(turn, offset).LastOrDefault(x => x["lighting"] is JObject);
            if (e == null) return null;
            var l = e["lighting"];
            var c = V(l["color"], Vector3.one);
            return (V(l["rotation"], Vector3.zero), new Color(c.x, c.y, c.z));
        }

        /// <summary>The background picture shown at a moment: its id, where it stands and its size (m).</summary>
        public (string id, Vector3 position, Vector2 size)? BackgroundAt(int turn, float offset)
        {
            var e = EventsUpTo(turn, offset).LastOrDefault(x => x["background"] is JObject);
            if (e == null) return null;
            var b = e["background"];
            var size = b["size"] is JArray s && s.Count >= 2 ? new Vector2((float)s[0], (float)s[1]) : new Vector2(19.4f, 11f);
            return ((string)b["bgId"], V(b["position"], new Vector3(0, 0, 50)), size);
        }

        /// <summary>When (s into the turn) a character starts a motion in it, or null.</summary>
        public float? MotionAt(int turn, string character, string motion) =>
            (float?)Events(turn).FirstOrDefault(e => (string)e["type"] == "char_motion" && (string)e["character"] == character && (string)e["motionId"] == motion)?["turnOffsetSec"];

        /// <summary>When (s into the turn) a character's hand prop under a key changes to an id, or null.</summary>
        public float? ItemAt(int turn, string character, string key, string id) =>
            (float?)Events(turn).FirstOrDefault(e => (string)e["type"] == "char_item" && (string)e["character"] == character && (string)e["key"] == key && (string)e["id"] == id)?["turnOffsetSec"];

        /// <summary>When (s into the turn) a sound effect starts, or null.</summary>
        public float? SoundAt(int turn, string se) =>
            (float?)Events(turn).FirstOrDefault(e => (string)e["type"] == "se_play" && (string)e["seId"] == se)?["turnOffsetSec"];

        /// <summary>
        /// A hand prop on a member (CharaItemBoneShowCommand → ModelAttachItemHandler.Attach: SetParent(bone, false), then
        /// the local position, euler angles and scale), made from its prefab. Null if she has no such bone.
        /// </summary>
        public static GameObject Attach(CampusMember m, GameObject prefab, Item item)
        {
            var bone = m.Animator.GetBoneTransform(item.bone);
            if (bone == null || prefab == null) return null;
            var go = Object.Instantiate(prefab, bone, false);
            go.name = item.id;
            go.transform.localPosition = item.pose.position;
            go.transform.localRotation = item.pose.Rotation;
            go.transform.localScale = item.pose.scale;
            return go;
        }
    }
}
