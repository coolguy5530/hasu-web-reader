using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace HasuCampus
{
    /// <summary>Game corridor sets with the walk's own door assignments (M3/M4).
    /// All anchors are in Unity metres. Their y is the landing under the door.</summary>
    public sealed class CampusHallway : MonoBehaviour
    {
        public const string School = "school", Dorm = "dorm";
        const string Hall = "ppadv148_schoolhouse_hallway2f", Corridor = "ppadv190_corridor_dorm";
        const string DoorPicture = "story_bg_image_053";
        // 105-ep7-part4 uses 148 at scale 1. 105-ep8-part10 uses 190 and 196 at scale 1.2.
        const float DormScale = 1.2f;

        public sealed class Door
        {
            public readonly string destination;
            public readonly Vector3 at;
            public readonly Vector3 outside;
            public readonly float yaw;
            public Door(string destination, Vector3 at, Vector3 stepOut, float yaw)
            {
                this.destination = destination;
                this.at = at;
                outside = at + stepOut;
                this.yaw = yaw;
            }

            /// <summary>How near the door she opens it (m, flat), and how far above or below its landing.</summary>
            public const float Reach = 1.35f, Rise = 0.45f;

            /// <summary>Her flat distance from the door, or infinity off its landing.</summary>
            public float Distance(Vector3 p)
            {
                var d = p - at;
                return Mathf.Abs(d.y) < Rise ? new Vector2(d.x, d.z).magnitude : float.PositiveInfinity;
            }

            public bool InReach(Vector3 p) => Distance(p) < Reach;
        }

        // Stage 38, kousya_stair_main. Facing the school, Unity -x is to the right.
        public static readonly Door[] Entrance =
        {
            new Door(School, new Vector3(-1.75f, -0.624f, -10.93f), Vector3.forward * 1.18f, -90),
            new Door(Dorm, new Vector3(1.75f, -0.624f, -10.93f), Vector3.forward * 1.18f, 90),
        };

        // Only Izumi's door is named by the story. In 196, door22 is the leaf swung open.
        // Use the eleven nearest doors from the stair landing, alternating sides.
        static readonly (string room, string leaf)[] DormDoors =
        {
            ("06", "door16"), ("09", "door18"), ("10", "door15"), ("11", "door19"),
            ("12", "door14"), ("15", "door20"), ("27", "door13"), ("28", "door21"),
            ("29", "door12"), ("32", "door22"), ("34", "door11"),
        };

        public readonly List<Door> doors = new List<Door>();
        public readonly List<Vector3> stairSigns = new List<Vector3>();
        Material plaque;
        /// <summary>Each hall's collision mesh, read once and kept between visits (Forget frees them).</summary>
        static readonly Dictionary<string, Mesh> Collision = new Dictionary<string, Mesh>();

        // The council door is skipped on its own when the council room is missing.
        public static bool Available(string id) =>
            File.Exists(CampusColliders.FilePath(id)) && BundleStore.Has(id == School ? Hall : Corridor);

        /// <summary>Free the kept collision meshes (when the walk is destroyed).</summary>
        public static void Forget()
        {
            foreach (var mesh in Collision.Values) if (mesh) Destroy(mesh);
            Collision.Clear();
        }

        public static IEnumerator Load(string id, Action<CampusHallway> ready)
        {
            var scene = SceneManager.GetActiveScene();
            string prop = id == School ? Hall : Corridor;
            AssetBundle group = null;
            yield return BundleStore.LoadGroup(prop, b => group = b, scene);
            var prefab = group ? group.LoadAsset<GameObject>(prop) : null;
            if (!prefab) yield break;
            Texture2D sign = null;
            if (id == School && CouncilRoom.Available)
            {
                AssetBundle picture = null;
                yield return BundleStore.LoadGroup(DoorPicture, b => picture = b, scene);
                sign = picture ? picture.LoadAsset<Texture2D>(DoorPicture) : null;
                if (!sign) yield break;
            }

            GameObject floor;
            if (Collision.TryGetValue(id, out var mesh) && mesh) floor = CampusColliders.Wrap(id, mesh);
            else
            {
                floor = CampusColliders.Load(id, false, out var report);
                if (!floor) { Debug.LogWarning(report); yield break; }
                Collision[id] = floor.GetComponent<MeshCollider>().sharedMesh;
            }
            var hall = floor.AddComponent<CampusHallway>();
            var model = Instantiate(prefab, floor.transform, false);
            model.transform.SetLocalPositionAndRotation(Vector3.zero, Quaternion.identity);
            model.transform.localScale = Vector3.one;
            // The buildings have baked light. The character needs StoryScene.directionalLight
            // (5.1.0 SetCameraRotate, 0x4158630). First shots of 148 in 105-ep7-part4 and
            // 190 in 105-ep7-part3, undoing the latter set's 180 degree story rotation.
            var light = new GameObject("Story light").AddComponent<Light>();
            light.transform.SetParent(floor.transform, false);
            light.type = LightType.Directional;
            light.color = Color.white;
            light.intensity = 1;
            light.transform.localRotation = Quaternion.Euler(0, id == School ? 90 : 51 - 180, 0);
            if (id == School) hall.SchoolDoors(sign);
            else
            {
                floor.transform.localScale = Vector3.one * DormScale;
                if (!hall.MemberDoors(model)) yield break;
            }
            ready(hall);
        }

        // The stair meshes end part-way down to the next floor. Stop on the landing.
        void Landing(Vector3 centre, Vector3 size)
        {
            var box = gameObject.AddComponent<BoxCollider>();
            box.center = centre;
            box.size = size;
        }

        public static bool AtSchoolStairs(Vector3 p) => p.x < -0.7f || p.x > 22.5f;
        // In the corridor's own space, like its landing (the set is scaled by DormScale).
        public static bool AtDormStairs(Vector3 p) =>
            p.x / DormScale > 0.42f && Mathf.Abs(p.z / DormScale - 26.01f) < 1.53f;

        void SchoolDoors(Texture2D picture)
        {
            Landing(new Vector3(-2.08f, 1, -2), new Vector3(0.1f, 3, 8));
            Landing(new Vector3(23.91f, 1, -2), new Vector3(0.1f, 3, 8));
            stairSigns.Add(new Vector3(-2, 0, -0.25f));
            stairSigns.Add(new Vector3(23.82f, 0, -0.25f));
            if (!picture) return;
            // Middle door in wood_south. The noticeboard is on its right.
            var frame = new Vector3(10.915f, 0, 1.60f);
            doors.Add(new Door(CouncilRoom.Id, frame, Vector3.back * 1.05f, -90));
            var sign = GameObject.CreatePrimitive(PrimitiveType.Quad);
            sign.name = "生徒会室";
            sign.GetComponent<Collider>().enabled = false;
            sign.transform.SetParent(transform, false);
            sign.transform.localPosition = frame + new Vector3(-0.70f, 1.64f, 0.055f);
            sign.transform.localScale = new Vector3(0.16f, 0.435f, 1);
            plaque = new Material(Shader.Find("Universal Render Pipeline/Unlit"));
            plaque.SetTexture("_BaseMap", picture);
            plaque.SetTextureScale("_BaseMap", new Vector2(86f / 1940, 234f / 1100));
            plaque.SetTextureOffset("_BaseMap", new Vector2(1602f / 1940, 744f / 1100));
            sign.GetComponent<MeshRenderer>().sharedMaterial = plaque;
        }

        bool MemberDoors(GameObject model)
        {
            Landing(new Vector3(1.38f, 1, 26.01f), new Vector3(0.16f, 3, 3.12f));
            stairSigns.Add(new Vector3(1.3f, 0, 26.01f) * DormScale);
            var parts = model.GetComponentsInChildren<MeshRenderer>();
            foreach (var (id, name) in DormDoors)
            {
                var leaf = parts.FirstOrDefault(r => r.name == name);
                if (!leaf) return false;
                var foot = leaf.bounds.center;
                foot.y = 0;
                doors.Add(new Door(id, foot, Vector3.left * Mathf.Sign(foot.x) * 1.03f, 0));
            }
            return true;
        }

        void OnDestroy()
        {
            if (plaque) Destroy(plaque);
        }
    }
}
