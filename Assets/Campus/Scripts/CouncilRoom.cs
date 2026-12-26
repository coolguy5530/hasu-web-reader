using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;
using Unity.Animations.SpringBones;
using UnityEngine;
using UnityEngine.SceneManagement;
using static UnityEngine.Vector3;

namespace HasuCampus
{
    /// <summary>M4. The game stages seven props in front of a still. Give them a common floor and tabletop
    /// in a separate scene so its lights, furniture and collision all go away together on exit.</summary>
    public sealed class CouncilRoom : MonoBehaviour
    {
        public const string Id = "council";
        /// <summary>The chairs' cushion top (CouncilInterior.SeatTop).</summary>
        public const float SeatTop = CouncilInterior.SeatTop;
        /// <summary>The cushion's underside.</summary>
        public const float SeatUnderside = CouncilInterior.SeatTop - CouncilInterior.Cushion;
        public static Vector3 Entry => CouncilInterior.Entry;
        public static bool ByDoor(Vector3 p) => CouncilInterior.ByDoor(p);

        const string Room = "story_bg_image_043", Door = "story_bg_image_053";
        const string Table = "ppadv078_seitokaitable", Chair = "ppadv079_seitokaichair";
        const string Cookies = "ppadv084_cookiebox", Tablet = "ppadv085_tablet";
        static readonly string[] Assets = { Room, Door, Table, Chair, Cookies, Tablet };
        const string Part = "103-ep12-part7";
        static string Scenario => Path.Combine(HasuPaths.Checkout, "public", "data", "scenarios", Part + ".json");
        public static bool Available => Assets.All(BundleStore.Has) && File.Exists(Scenario);

        static CouncilInterior interior;
        static JToken[] layout;
        static string uniform;
        static CampusTalks.Member sachi;
        public CampusBootstrap.Slot Sachi { get; private set; }

        public static IEnumerator Load(CampusRooms.StoryRoom.Built ready)
        {
            var assets = new Dictionary<string, UnityEngine.Object>();
            foreach (string id in Assets)
            {
                AssetBundle bundle = null;
                yield return BundleStore.LoadGroup(id, b => bundle = b, SceneManager.GetActiveScene());
                if (!bundle) yield break;
                var type = id == Room || id == Door ? typeof(Texture2D) : typeof(GameObject);
                assets[id] = bundle.LoadAsset(id, type);
                if (!assets[id]) yield break;
            }

            var room = new GameObject("生徒会室").AddComponent<CouncilRoom>();
            bool built = false;
            try
            {
                var shell = interior ?? new CouncilInterior();
                var bounds = room.Furnish(interior == null ? shell : null, assets);
                if (interior == null)
                {
                    shell.Build(bounds);
                    interior = shell;
                }
                shell.Install(room, (Texture2D)assets[Room], (Texture2D)assets[Door]);
                built = true;
            }
            catch (Exception e)
            {
                Debug.LogException(e);
            }
            if (!built) yield break;
            yield return room.SeatSachi();
            ready(resident: room.Sachi);
        }

        readonly List<UnityEngine.Object> generated = new List<UnityEngine.Object>();

        public void Surface(Mesh mesh, Texture2D texture, bool ownTexture = false)
        {
            var part = new GameObject(mesh.name);
            part.transform.SetParent(transform, false);
            var material = new Material(Shader.Find("Universal Render Pipeline/Unlit"));
            material.SetFloat("_Cull", 0);
            material.SetTexture("_BaseMap", texture);
            part.AddComponent<MeshFilter>().sharedMesh = mesh;
            part.AddComponent<MeshRenderer>().sharedMaterial = material;
            generated.Add(mesh);
            generated.Add(material);
            if (ownTexture) generated.Add(texture);
        }

        void OnDestroy()
        {
            foreach (var obj in generated) Destroy(obj);
        }

        public void Solid(Vector3 centre, Vector3 size)
        {
            var box = gameObject.AddComponent<BoxCollider>();
            box.center = centre;
            box.size = size;
        }

        // The initial shows precede the first message on 043. stateBefore includes those shows, unlike
        // preEvents. ItemShow (5.1.0 RVA 0x4154b10) replaces all three local transforms on the prefab root.
        static JToken[] ReadLayout()
        {
            var turns = JObject.Parse(File.ReadAllText(Scenario))["turns"]
                .Where(t => (string)t["stateBefore"]["background"]?["bgId"] == Room).ToArray();
            var state = turns.First()["stateBefore"];
            // The script labels chair01 as Sachi's. Her first line here still uses the
            // seated idle. Story character 1011 wears costume character 9007 (emotion_sachi).
            var turn = turns.First(t => (int?)t["characterId"] == 1011);
            var actor = turn["stateBefore"]["characters"].Values().First(c => (int?)c["characterId"] == 1011);
            uniform = (string)actor["costumeId"];
            sachi = new CampusTalks.Member
            {
                cid = (int)actor["characterId"], name = (string)actor["nameEn"], ja = (string)actor["name"],
                idle = (string)actor["motionId"], parts = new[] { Part }
            };
            var english = turn["translations"];
            var line = new CampusTalks.Line
            {
                ja = (string)turn["textJp"],
                en = (string)(english["en_curated"]?["text"] ?? english["en_riimuda"]?["text"]
                    ?? english["en_idolst"]?["text"] ?? english["en_hasuko"]?["text"])
            };
            sachi.talks.Add(new CampusTalks.Talk { line = (int)turn["lineNumber"], lines = new List<CampusTalks.Line> { line } });
            // Detach the seven transforms so they don't retain the whole scenario through Parent.
            return state["props"].Values().Where(p => (bool)p["visible"]).Select(p => p.DeepClone()).ToArray();
        }

        IEnumerator SeatSachi()
        {
            // Let an older manifest keep loading the room while its two new groups are absent.
            if (!BundleStore.Has(uniform) || !BundleStore.Has(sachi.idle))
            {
                Debug.LogWarning("[campus] Run tools/make_manifest.py again for Sachi.");
                yield break;
            }
            AssetBundle costume = null, motion = null;
            yield return BundleStore.LoadGroup(uniform, b => costume = b, gameObject.scene);
            yield return BundleStore.LoadGroup(sachi.idle, b => motion = b, gameObject.scene);
            var prefab = costume ? costume.LoadAsset<GameObject>(uniform) : null;
            var idle = CampusMember.Clip(motion, sachi.idle.Replace("mot_", "m_") + "@l");
            if (!prefab || !idle) { Debug.LogWarning("[campus] Sachi's costume or seated loop didn't load."); yield break; }

            var chair = transform.Find("seitokaichair01");
            var centre = CouncilInterior.SeatCentre(chair.position, chair.rotation);
            var model = Instantiate(prefab, transform, false);
            model.name = sachi.name;
            foreach (var animator in model.GetComponentsInChildren<Animator>(true)) animator.fireEvents = false;
            var member = model.AddComponent<CampusMember>();
            member.Init(uniform, idle, CampusMember.Clip(motion, "m_breathing@l"), null, null, moves: false);
            // Align her seated hips over the fitted seat. The chair's local +x faces the table.
            var hips = member.Animator.GetBoneTransform(HumanBodyBones.Hips);
            float yaw = chair.eulerAngles.y + 90;
            member.PlaceAt(centre, yaw);
            var shift = Vector3.Scale(centre - hips.position, new Vector3(1, 0, 1));
            member.PlaceAt(centre + shift, yaw);
            SeatHerSkirt(model, centre, Quaternion.Euler(0, yaw, 0));
            Sachi = new CampusBootstrap.Slot { member = member, spot = centre, data = sachi };
        }

        /// <summary>The seat's panel for her skirt: across her, and how far behind the seat's centre it reaches.</summary>
        const float SkirtSeatWidth = 0.8f, SkirtSeatBack = 0.45f;

        /// <summary>
        /// Her skirt's springs collide with her body only, as the game's do, and the game's chair has no seat, so its back
        /// hung down through ours to 0.2 m (#79, the user's OK, 2026-12-25): one UTJ panel at the cushion's top, facing up,
        /// for the chains under her (the back ones and the side ones toward her back). The skirt's own angle limits (5° to 20° a bone, applied after
        /// collisions) don't let it fold flat on the seat, so it stops inside the cushion.
        /// UTJ's panel acts only on a tip over it, so a tip at its edge flips on and off it each step (a side chain's
        /// shook 20 mm a frame): the panel reaches well past those chains' tips (0.37 m across, 0.31 m back at most), and
        /// the front and front-side chains, which drape over the cushion's edges, don't meet it.
        /// </summary>
        void SeatHerSkirt(GameObject model, Vector3 centre, Quaternion facing)
        {
            float front = CouncilInterior.SeatDepth / 2, depth = front + SkirtSeatBack;
            var ahead = facing * forward;
            var panel = new GameObject("Seat for her skirt");
            panel.transform.SetParent(transform, false);
            panel.transform.SetPositionAndRotation(centre + up * CouncilInterior.SeatTop + ahead * (front - depth / 2),
                Quaternion.LookRotation(up, ahead));
            var seat = panel.AddComponent<SpringPanelCollider>();
            (seat.width, seat.height) = (SkirtSeatWidth, depth); // (its local x and y: across her and ahead)
            foreach (var bone in model.GetComponentsInChildren<SpringBone>(true))
                if (bone.name.Contains("SkirtBack") || bone.name.Contains("SkirtSide03")) bone.panelColliders = bone.panelColliders.Append(seat).ToArray();
        }

        Bounds Furnish(CouncilInterior shell, Dictionary<string, UnityEngine.Object> assets)
        {
            var props = layout ??= ReadLayout();
            JToken Find(string name) => props.First(p => (string)p["id"] == name);
            static Vector3 Read(JToken v) => new Vector3((float)v[0], (float)v[1], (float)v[2]);
            static Quaternion Rotation(JToken prop) => Quaternion.Euler(Read(prop["rotation"]));
            var table = Find(Table);
            // Align the table's two occupied sides with the cabinets (+z) and windows (-x).
            var turn = Quaternion.Euler(0, 90, 0) * Quaternion.Inverse(Rotation(table));
            Vector3 Offset(JToken p, JToken origin) => turn * (Read(p["position"]) - Read(origin["position"]));

            Transform Place(JToken prop, Vector3 at)
            {
                string id = (string)prop["id"];
                var item = Instantiate((GameObject)assets[id], transform, false);
                item.name = (string)prop["alias"];
                item.transform.SetPositionAndRotation(at, turn * Rotation(prop));
                item.transform.localScale = Read(prop["scale"]);
                return item.transform;
            }

            // At the close-up's scale the tabletop is 1.16 m high. Fit the whole 078 uniformly to
            // the seated table in 044, with its legs on the carpet. The centre is open.
            var desk = Place(table, zero);
            var parts = desk.GetComponentsInChildren<MeshRenderer>();
            Bounds Extent() => parts.Select(r => r.bounds).Aggregate((a, b) => { a.Encapsulate(b); return a; });
            var original = Extent();
            float fit = 0.73f / original.size.y;
            desk.localScale *= fit;
            desk.position = down * (original.min.y * fit);
            var bounds = Extent();
            foreach (var part in parts.Where(p => p.name.StartsWith("table", StringComparison.Ordinal)))
            {
                var b = part.bounds;
                Solid(new Vector3(b.center.x, b.max.y / 2, b.center.z), new Vector3(b.size.x, b.max.y, b.size.z));
            }

            // Keep the tabletop pair together (including their authored separation and orientation).
            var cookies = Find(Cookies);
            var corner = Offset(cookies, table) * fit;
            corner.z -= 0.04f; // Keep the tablet's folding stand clear of the edge after fitting the table.
            corner.y = bounds.max.y;
            Place(cookies, corner);
            var tablet = Find(Tablet);
            var separation = Offset(tablet, cookies);
            separation.y = 0;
            Place(tablet, corner + separation);

            // 079 enables only semotare. Order the backs by the story offsets along the
            // window side. Keep full-size seats at least 0.60 m apart on the fitted edge.
            var chairs = props.Where(p => (string)p["id"] == Chair).OrderBy(p => Offset(p, table).z).ToArray();
            bool AtEnd(JToken p) => (turn * Rotation(p) * right).z < -0.5f;
            var row = chairs.Where(p => !AtEnd(p)).ToArray();
            var middle = row[row.Length / 2];
            for (int i = 0; i < row.Length; i++)
            {
                float offset = Offset(row[i], middle).z * fit;
                float gap = 0.60f * (i - row.Length / 2);
                float z = Mathf.Abs(offset) < Mathf.Abs(gap) ? gap : offset;
                Seat(row[i], bounds.min.x - 0.51f, bounds.center.z + z);
            }
            var end = chairs.Single(AtEnd);
            float x = Mathf.Clamp(bounds.min.x + Offset(end, middle).x * fit, bounds.min.x + 0.34f, bounds.max.x - 0.34f);
            Seat(end, x, bounds.max.z + 0.51f);
            return bounds;

            void Seat(JToken prop, float seatX, float seatZ)
            {
                var back = Place(prop, new Vector3(seatX, 0.36f, seatZ));
                shell?.Seat(back.position, back.rotation);
            }
        }
    }
}
