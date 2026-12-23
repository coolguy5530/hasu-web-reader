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
    /// hanging on her back wall) name their clothes; the others have no wardrobe until one is picked by eye (ask).
    /// </summary>
    public static class CampusRooms
    {
        public class Room
        {
            public string id, ja, en;
            public int cid;
            /// <summary>The scene object that is her wardrobe (the outermost of that name), or null where none is named.</summary>
            public string wardrobe;
            public string Stage => $"3d_stage_{id}";
        }

        static Room R(string id, int cid, string ja, string en, string wardrobe = null) =>
            new Room { id = id, cid = cid, ja = ja, en = en, wardrobe = wardrobe };

        public static readonly Room[] All =
        {
            R("06", 1031, "花帆自室", "Kaho's room"),
            R("09", 1032, "さやか自室", "Sayaka's room"),
            R("10", 1022, "綴理自室", "Tsuzuri's room"),
            R("11", 1021, "梢自室", "Kozue's room"),
            R("12", 1023, "慈自室", "Megumi's room", "cloth_stand"),
            R("15", 1033, "瑠璃乃自室", "Rurino's room"),
            R("27", 1041, "吟子自室", "Ginko's room"),
            R("28", 1043, "姫芽自室", "Hime's room"),
            R("29", 1042, "小鈴自室", "Kosuzu's room"),
            R("32", 1051, "泉自室", "Izumi's room", "cloth"),
            R("34", 1052, "セラス自室", "Ceras's room"),
        };

        public static Room Of(string id) => All.FirstOrDefault(r => r.id == id);

        /// <summary>The bounds of a room's wardrobe in the loaded scene (its renderers'), or null.</summary>
        public static Bounds? Wardrobe(Room room, Scene scene)
        {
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
