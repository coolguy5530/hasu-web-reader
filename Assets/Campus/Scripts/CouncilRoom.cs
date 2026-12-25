using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;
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
        public static Vector3 Entry => CouncilInterior.Entry;
        public static bool ByDoor(Vector3 p) => CouncilInterior.ByDoor(p);

        const string Room = "story_bg_image_043", Door = "story_bg_image_053";
        const string Table = "ppadv078_seitokaitable", Chair = "ppadv079_seitokaichair";
        const string Cookies = "ppadv084_cookiebox", Tablet = "ppadv085_tablet";
        static readonly string[] Assets = { Room, Door, Table, Chair, Cookies, Tablet };
        static string Scenario => Path.Combine(HasuPaths.Checkout, "public", "data", "scenarios", "103-ep12-part7.json");
        public static bool Available => Assets.All(BundleStore.Has) && File.Exists(Scenario);

        static CouncilInterior interior;
        static JToken[] layout;

        public static IEnumerator Load(Action ready)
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
                ready();
            }
            catch (Exception e)
            {
                Debug.LogException(e);
            }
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
            var state = JObject.Parse(File.ReadAllText(Scenario))["turns"].Select(t => t["stateBefore"])
                .First(s => (string)s["background"]?["bgId"] == Room);
            // Detach the seven transforms so they don't retain the whole scenario through Parent.
            return state["props"].Values().Where(p => (bool)p["visible"]).Select(p => p.DeepClone()).ToArray();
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
