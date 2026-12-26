using System.Linq;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace HasuCampus
{
    /// <summary>
    /// The members' own rooms (docs/campus-roadmap.md M3): the With×MEETS rooms, livelocations NN 名前自室 (names as the
    /// masterdata has them; src/characters/room.ts ROOMS), each a whole scene in the dump (3d_stage_NN.unity), and whose
    /// room it is. All eleven share one shell, 6.1 × 3.3 m, with the stream's camera on its open side (+z) and the
    /// member at the origin facing it.
    ///
    /// The wardrobe: only Megumi's room (12, `cloth_stand`, a clothes stand) and Izumi's (32, `cloth`, the clothes
    /// hanging on her back wall) name their clothes. In Ginko's, Hime's, Kosuzu's, Tsuzuri's (a clothes rack), Kozue's
    /// (a chest of drawers) and Rurino's (a wardrobe) the clothes or their furniture are part of larger meshes, so their
    /// wardrobe is a spot by them; Ceras's, Kaho's and Sayaka's rooms show no clothes, so theirs are spots by their bed or
    /// shelves. All nine were picked by eye with the user (2026-12-23; docs/data-not-from-the-dump.md).
    /// </summary>
    public static class CampusRooms
    {
        public class Room
        {
            public string id, ja, en;
            public int cid;
            /// <summary>The scene object that is her wardrobe (the outermost of that name), or null where none is named.</summary>
            public string wardrobe;
            /// <summary>Else a spot picked by eye (x, z in the room's space), or null.</summary>
            public Vector2? spot;
            /// <summary>
            /// How near the wardrobe's footprint she opens it (m): Reach, or more where furniture fills the floor before it
            /// (the nearest floor she can walk to is further off).
            /// </summary>
            public float reach = Reach;
            public string Stage => this is StoryRoom ? null : $"3d_stage_{id}";
            public bool OwnedBy(int character) => cid > 0 && cid == character;
            string goLabel;
            /// <summary>The prompt on approach. A door goes back to its own hallway even after fast travel.</summary>
            public string GoLabel => goLabel ??= this is StoryRoom story ? story.prompt : $"Enter {en}";
            /// <summary>The place its door opens onto: the members' rooms open onto the dorm hall.</summary>
            public string exitTo = CampusHallway.Dorm;
        }

        /// <summary>How near a wardrobe's footprint she opens it (m), unless its room says more.</summary>
        public const float Reach = 0.8f;

        static Room R(string id, int cid, string ja, string en, string wardrobe = null, Vector2? spot = null, float reach = Reach) =>
            new Room { id = id, cid = cid, ja = ja, en = en, wardrobe = wardrobe, spot = spot, reach = reach };

        /// <summary>Whether a point (her position) is near enough a room's wardrobe (bounds w) to open it: from its footprint.</summary>
        public static bool Reaches(Room room, Bounds w, Vector3 p) =>
            Mathf.Sqrt(w.SqrDistance(new Vector3(p.x, w.center.y, p.z))) < (room?.reach ?? Reach);

        public static readonly Room[] All =
        {
            R("06", 1031, "花帆自室", "Kaho's room", spot: new Vector2(-1.32f, -0.32f)), // by her white shelves
            R("09", 1032, "さやか自室", "Sayaka's room", spot: new Vector2(0.98f, -1.22f)), // by the white open shelves
            R("10", 1022, "綴理自室", "Tsuzuri's room", spot: new Vector2(-0.61f, -1.22f)), // the black clothes rack
            R("11", 1021, "梢自室", "Kozue's room", spot: new Vector2(-1.08f, -1.16f), reach: 1.1f), // the chest of drawers by her bed (a chair and the bed's foot before it)
            R("12", 1023, "慈自室", "Megumi's room", "cloth_stand"),
            R("15", 1033, "瑠璃乃自室", "Rurino's room", spot: new Vector2(-1.14f, 1.02f)), // the purple wardrobe
            R("27", 1041, "吟子自室", "Ginko's room", spot: new Vector2(-0.9f, -0.95f)), // the furisode on its kimono stand
            R("28", 1043, "姫芽自室", "Hime's room", spot: new Vector2(-1.0f, -1.2f)), // the lilac clothes hanging by her lamp
            R("29", 1042, "小鈴自室", "Kosuzu's room", spot: new Vector2(-0.5f, -1.25f), reach: 1.2f), // the rail of clothes behind the sofa (the sofa before it)
            R("32", 1051, "泉自室", "Izumi's room", "cloth"),
            R("34", 1052, "セラス自室", "Ceras's room", spot: new Vector2(-1.6f, -0.6f)), // left of her bed
        };

        // The halls and council room have their own entry pose, door and scene builder.
        // Their colliders also stop the camera. No member owns one.
        public sealed class StoryRoom : Room
        {
            /// <summary>
            /// Its Places card, the prompt by its door and, for a hall, the prompt for going back into it (null for the
            /// council room, which no door opens onto).
            /// </summary>
            public string card, prompt, back;
            public Vector3 entry;
            public float yaw, pitch;
            public System.Func<bool> available;
            public System.Func<Vector3, bool> byDoor;
            /// <summary>Pass the scene's doors or seated resident back to the walk after a successful load.</summary>
            public delegate void Built(CampusHallway hall = null, CampusBootstrap.Slot resident = null);
            public System.Func<Built, System.Collections.IEnumerator> build;

            public StoryRoom() { cid = -1; exitTo = CampusBootstrap.Campus; }
        }

        public static readonly StoryRoom Council = new StoryRoom
        {
            id = CouncilRoom.Id, ja = "生徒会室", en = "Student council room", card = "Council room",
            prompt = "Enter the council room", exitTo = CampusHallway.School,
            entry = CouncilRoom.Entry, yaw = -44, pitch = 8, byDoor = CouncilRoom.ByDoor,
            available = () => CouncilRoom.Available, build = CouncilRoom.Load
        };
        public static readonly StoryRoom School = new StoryRoom
        {
            id = CampusHallway.School, ja = "校舎2階廊下", en = "School hallway", card = "School hall",
            prompt = "Enter the school", back = "Back to the school hall", entry = new Vector3(0.25f, 0, -0.3f), yaw = 90, pitch = 6,
            byDoor = CampusHallway.AtSchoolStairs, available = () => CampusHallway.Available(CampusHallway.School),
            build = ready => CampusHallway.Load(CampusHallway.School, hall => ready(hall))
        };
        public static readonly StoryRoom Dorm = new StoryRoom
        {
            id = CampusHallway.Dorm, ja = "寮の廊下", en = "Dorm hallway", card = "Dorm hall",
            prompt = "Enter the dorm", back = "Back to the dorm hall", entry = new Vector3(0, 0, 31.2f), yaw = 180, pitch = 6,
            byDoor = CampusHallway.AtDormStairs, available = () => CampusHallway.Available(CampusHallway.Dorm),
            build = ready => CampusHallway.Load(CampusHallway.Dorm, hall => ready(hall))
        };
        public static readonly StoryRoom[] Story = { School, Dorm, Council };

        static readonly System.Collections.Generic.Dictionary<string, Room> ById = All.Concat(Story).ToDictionary(r => r.id);
        public static Room Of(string id) => id != null && ById.TryGetValue(id, out var room) ? room : null;

        /// <summary>The bounds of a room's wardrobe in the loaded scene (its renderers', or 0.4 m round its spot), or null.</summary>
        public static Bounds? Wardrobe(Room room, Scene scene)
        {
            if (room?.spot is Vector2 p) return new Bounds(new Vector3(p.x, 0.8f, p.y), new Vector3(0.4f, 1.6f, 0.4f));
            if (room?.wardrobe == null || !scene.IsValid()) return null;
            var node = scene.GetRootGameObjects().SelectMany(g => g.GetComponentsInChildren<Transform>(true))
                .Where(t => t.name == room.wardrobe)
                .OrderBy(t => Depth(t)).FirstOrDefault();
            var rs = node == null ? new Renderer[0] : node.GetComponentsInChildren<Renderer>();
            if (rs.Length == 0) return null;
            var b = rs[0].bounds;
            foreach (var r in rs.Skip(1)) b.Encapsulate(r.bounds);
            return b;
        }

        static int Depth(Transform t)
        {
            int d = 0;
            for (; t.parent != null; t = t.parent) d++;
            return d;
        }
    }
}
