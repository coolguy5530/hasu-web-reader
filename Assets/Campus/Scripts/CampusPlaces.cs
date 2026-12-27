using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.SceneManagement;

namespace HasuCampus
{
    /// <summary>
    /// Every place the walk can load (M4, docs/campus-roadmap.md): stage 38 (the campus), the eleven members' rooms
    /// (CampusRooms.All), the story rooms (CampusRooms.Story: the school's and the dorm's hallways, #54, and the council room), the music halls' dated versions and the
    /// With×MEETS club room, lesson room and studio (whole scenes, 3d_stage_NN; names as the masterdata's livelocations
    /// has them), and the story's 3D sets behind the campus's and the hubs' doors (ppadv prefabs; names as the character
    /// viewer's story sets, hasu-web-reader's src/characters/storySets.ts).
    ///
    /// A story set stands where the story shows it about its characters: SpawnStorySet puts its root at the origin, and
    /// she starts where the story's characters stand while it's shown (storySets.ts
    /// `stand`, their median position, taken into the set's frame: R(−turn)·(stand − at)), facing the way the story's
    /// camera looks at them (−turn), so the camera over her shoulder sees the set as the story frames it.
    /// </summary>
    public static class CampusPlaces
    {
        /// <summary>A Unity scene (3d_stage_NN), a story set (a ppadv prefab), a story room (built), or a minigame's own place (M10).</summary>
        public enum PlaceKind { StageScene, StorySet, StoryRoom, Minigame }

        public sealed class PlaceDef
        {
            public string id, ja, en;
            public PlaceKind kind;
            /// <summary>Whether its collider is the camera's only (a room the camera stays inside), not the campus's way.</summary>
            public bool forCamera;
            /// <summary>Where she starts in it (world, the set at the origin) and facing (degrees).</summary>
            public Vector3 spawn;
            public float spawnYaw;
            public bool isMemberRoom;
            /// <summary>Where its way out leads (a logical place: the campus, a hall, the club room), or null for the campus.</summary>
            public string parent;
        }

        public sealed class MenuEntry
        {
            public string logicalId, en, ja;
            public bool isSeasonal;
        }

        public struct StorySetResult
        {
            public bool ok;
            public string error, report;
            public Scene scene;
            public GameObject collider;
        }

        static readonly Dictionary<string, PlaceDef> ById = new Dictionary<string, PlaceDef>();
        static readonly List<MenuEntry> MenuEntries = new List<MenuEntry>();

        static CampusPlaces()
        {
            Stage("38", "学校前2512", "Campus", false, null);
            // the 1st music hall (音楽堂) and the 2nd (八重咲ステージ), by season (CampusSeason); 31 is the 2nd's With×MEETS version
            Stage("01", "音楽堂ライブステージ", "1st music hall", false, Campus);
            Stage("18", "音楽堂ライブステージ(秋装飾Ver)", "1st music hall, autumn", false, Campus);
            Stage("19", "音楽堂ライブステージ(ハロウィン)", "1st music hall, Halloween", false, Campus);
            Stage("22", "音楽堂ライブステージ(プロジェクションマッピング)", "1st music hall, projection mapping", false, Campus);
            Stage("25", "音楽堂ライブステージ(冬装飾Ver)", "1st music hall, winter", false, Campus);
            Stage("26", "八重咲ステージ", "2nd music hall", false, Campus);
            Stage("33", "八重咲ステージ2504", "2nd music hall, 2025-04", false, Campus);
            Stage("35", "八重咲ステージ2506", "2nd music hall, 2025-06", false, Campus);
            Stage("37", "八重咲ステージ2510", "2nd music hall, 2025-10", false, Campus);
            Stage("39", "八重咲ステージ2603", "2nd music hall, 2026-03", false, Campus);
            Stage("31", "八重咲ステージ_with用", "2nd music hall (With×MEETS)", false, Campus);
            Stage("03", "部室", "Club room", true, Campus);
            Stage("07", "レッスンルーム", "Lesson room", true, "03");
            Stage("24", "撮影スタジオ", "Studio", true, "03");
            foreach (var r in CampusRooms.All)
                Add(new PlaceDef { id = r.id, ja = r.ja, en = r.en, kind = PlaceKind.StageScene, forCamera = true, isMemberRoom = true, parent = r.exitTo });
            foreach (var r in CampusRooms.Story)
                Add(new PlaceDef { id = r.id, ja = r.ja, en = r.card ?? r.en, kind = PlaceKind.StoryRoom, spawn = r.entry, spawnYaw = r.yaw, parent = r.exitTo });

            // storySets.ts: name, then spawn = R(−turn)·(stand − at) and yaw = −turn, worked out from its at, turn, stand.
            // The school's are behind doors in its 2F hallway, the dorm's in its corridor (CampusDoors), the club's in 03.
            string school = CampusHallway.School, dorm = CampusHallway.Dorm;
            Story("ppadv141_hall", "Hall", new Vector3(0.07f, 2.75f, 21.70f), 180, true, school);
            Story("ppadv161_classroom", "Classroom", new Vector3(2.00f, 0f, 0.15f), 270, true, school);
            Story("ppadv169_rooftop_night", "Rooftop, night", new Vector3(0f, 0f, 2.25f), 180, false, school);
            Story("ppadv101_clubroom", "Club room (story)", new Vector3(0f, -0.15f, 1.75f), 180, true, "03");
            Story("ppadv131_lessonroom", "Lesson room (story)", new Vector3(0f, 0f, 1.00f), 180, true, "03");
            Story("ppadv171_lounge", "Lounge", new Vector3(-3.90f, 0.20f, 4.50f), 180, true, dorm);
            Story("ppadv180_lounge_night", "Lounge, night", new Vector3(-2.20f, 0f, 1.15f), 180, true, dorm);
            Story("ppadv111_bath", "Bath", new Vector3(1.98f, -0.90f, -5.00f), 180, true, dorm);
            Story("ppadv164_schoolgate_spring", "School gate, spring", new Vector3(-2.49f, 0f, 2.46f), 180, false, Campus);
            Story("ppadv165_schoolgate_normal", "School gate", new Vector3(9.75f, 0f, 65.77f), 9.85f, false, Campus);
            Story("ppadv166_schoolgate_snow_night", "School gate, snow night", new Vector3(1.30f, 0.25f, -1.10f), 180, false, Campus);
            Story("ppadv167_schoolgate_event_10512", "School gate, event", new Vector3(2.60f, -1.25f, 33.10f), 180, false, Campus);
            Story("ppadv139_courtyard", "Courtyard", new Vector3(5.94f, 0f, 0.08f), 180, false, Campus);
            Story("ppadv153_courtyard_evening", "Courtyard, evening", new Vector3(-6.84f, -0.78f, 3.79f), 180, false, Campus);
            Story("ppadv154_courtyard_night", "Courtyard, night", new Vector3(6.37f, 0f, 0f), 180, false, Campus);
            Story("ppadv157_courtyard_snow", "Courtyard, snow", new Vector3(0.37f, 0f, 1.49f), 180, false, Campus);

            // M10's minigames (CampusMinigame): tea in the club room (TeaParty builds it from 104-ep13-part11), reached from the club room (03)
            Add(new PlaceDef { id = TeaParty.PlaceId, ja = "部室・お茶", en = "Tea in the club room", kind = PlaceKind.Minigame, parent = "03" });
            // and carrying boxes into Kaho's room (BoxParty, from 104-ep1-part17), reached from the dorm corridor
            Add(new PlaceDef { id = BoxParty.PlaceId, ja = "花帆の部屋・引っ越し", en = "Boxes into Kaho's room", kind = PlaceKind.Minigame, parent = CampusHallway.Dorm });
            // and fishing from 蓮ノ湖's pier (FishParty: the lake from the 蓮を散歩 mirror), reached from the campus
            Add(new PlaceDef { id = FishParty.PlaceId, ja = "蓮ノ湖・釣り", en = "Fishing at Lake Hasu", kind = PlaceKind.Minigame, parent = Campus });
            // and rafting across it (RaftParty), from beside the fishing's disc
            Add(new PlaceDef { id = RaftParty.PlaceId, ja = "蓮ノ湖・いかだ", en = "Rafting across Lake Hasu", kind = PlaceKind.Minigame, parent = Campus });

            // Places, in order, after the campus (the members' rooms and the halls' cards follow: CampusBootstrap.ShowPlaces)
            AddMenu("school_hall", "Hall", "ppadv141_hall");
            AddMenu("classroom", "Classroom", "ppadv161_classroom");
            AddMenu("rooftop", "Rooftop, night", "ppadv169_rooftop_night");
            AddMenu("ongakudou", "1st music hall", "音楽堂ライブステージ");
            AddMenu("dainiongakudou", "2nd music hall", "八重咲ステージ");
            AddMenu("31", "2nd music hall (With×MEETS)", "八重咲ステージ_with用");
            AddMenu("03", "Club room", "部室");
            AddMenu("07", "Lesson room", "レッスンルーム");
            AddMenu("24", "Studio", "撮影スタジオ");
            AddMenu("story_clubroom", "Club room (story)", "ppadv101_clubroom");
            AddMenu("story_lessonroom", "Lesson room (story)", "ppadv131_lessonroom");
            AddMenu(TeaParty.PlaceId, "Tea in the club room", "部室・お茶");
            AddMenu(BoxParty.PlaceId, "Boxes into Kaho's room", "花帆の部屋・引っ越し");
            AddMenu(FishParty.PlaceId, "Fishing at Lake Hasu", "蓮ノ湖・釣り");
            AddMenu(RaftParty.PlaceId, "Rafting across Lake Hasu", "蓮ノ湖・いかだ");
            AddMenu("dorm_lounge", "Dorm lounge", "寮");
            AddMenu("dorm_bath", "Bath", "ppadv111_bath");
            AddMenu("story_gate", "School gate (story)", "正門");
            AddMenu("story_courtyard", "Courtyard (story)", "中庭");
        }

        const string Campus = CampusBootstrap.Campus;

        static void Add(PlaceDef def) => ById[def.id] = def;

        static void Stage(string id, string ja, string en, bool forCamera, string parent) =>
            Add(new PlaceDef { id = id, ja = ja, en = en, kind = PlaceKind.StageScene, forCamera = forCamera, parent = parent });

        static void Story(string id, string en, Vector3 spawn, float yaw, bool forCamera, string parent) =>
            Add(new PlaceDef { id = id, ja = id, en = en, kind = PlaceKind.StorySet, forCamera = forCamera, spawn = spawn, spawnYaw = yaw, parent = parent });

        static void AddMenu(string logicalId, string en, string ja) =>
            MenuEntries.Add(new MenuEntry { logicalId = logicalId, en = en, ja = ja, isSeasonal = CampusSeason.IsSeasonal(logicalId) });

        public static IReadOnlyList<MenuEntry> Menu => MenuEntries;

        /// <summary>
        /// Whether a place's data is here: the lake's minigames need Local/lake.bin (from the private mirror backup,
        /// tools/make_lake.py; the Mac app has none), so without it they have no door or menu entry.
        /// </summary>
        public static bool CanVisit(string logicalId) =>
            logicalId != FishParty.PlaceId && logicalId != RaftParty.PlaceId || System.IO.File.Exists(LakePlace.PathOf);

        /// <summary>A concrete place (a stage number, a room's id, a ppadv id), or null.</summary>
        public static PlaceDef Of(string assetId) => assetId != null && ById.TryGetValue(assetId, out var def) ? def : null;

        /// <summary>A place's name on its door and card ("1st music hall", "Kaho's room", "School hall").</summary>
        public static string NameOf(string logicalOrAssetId) =>
            logicalOrAssetId == Campus ? "Campus"
            : MenuEntries.FirstOrDefault(e => e.logicalId == logicalOrAssetId)?.en ?? Of(logicalOrAssetId)?.en ?? logicalOrAssetId;

        /// <summary>The same in a sentence ("Back to the dorm lounge"; a member's room keeps its name).</summary>
        public static string DisplayName(string logicalOrAssetId)
        {
            var en = NameOf(logicalOrAssetId);
            return CampusRooms.Of(logicalOrAssetId) is CampusRooms.Room r && !(r is CampusRooms.StoryRoom) ? en
                : "the " + char.ToLowerInvariant(en[0]) + en.Substring(1);
        }

        /// <summary>
        /// A story set in a scene of its own (its bundles go when the scene does: BundleStore.LoadGroup's owner): its root
        /// at the origin (these sets are shown at scale 1), its cameras off, under a neutral light (the sets bring none: a
        /// directional light as hasu-web-reader's viewers light members, white ×1 at (45, 180, 0), and a flat ambient;
        /// docs/data-not-from-the-dump.md), and its collider (Local/collision_&lt;id&gt;.bin, tools/make_collision.py).
        /// The result's scene is set even when it fails, for the caller to unload.
        /// </summary>
        public static IEnumerator SpawnStorySet(string assetId, PlaceDef def, Action<StorySetResult> done)
        {
            var scene = SceneManager.CreateScene(assetId);
            SceneManager.SetActiveScene(scene);
            RenderSettings.ambientMode = AmbientMode.Flat;
            RenderSettings.ambientLight = new Color(0.72f, 0.74f, 0.78f, 1f);
            RenderSettings.skybox = null;

            AssetBundle bundle = null;
            yield return BundleStore.LoadGroup(assetId, b => bundle = b, scene);
            var prefab = bundle == null ? null : bundle.LoadAsset<GameObject>(assetId)
                ?? bundle.GetAllAssetNames().Select(n => bundle.LoadAsset<GameObject>(n)).FirstOrDefault(g => g != null);
            if (prefab == null)
            {
                done(new StorySetResult { scene = scene, error = $"story set {assetId} didn't load (run tools/make_manifest.py?)" });
                yield break;
            }
            var col = CampusColliders.Load(assetId, def.forCamera, out var report);
            if (col == null)
            {
                done(new StorySetResult { scene = scene, error = report });
                yield break;
            }

            var light = new GameObject("ChLight").AddComponent<Light>();
            light.transform.rotation = Quaternion.Euler(45f, 180f, 0f);
            light.type = LightType.Directional;
            light.color = Color.white;
            light.intensity = 1f;
            light.shadows = LightShadows.None;

            var root = UnityEngine.Object.Instantiate(prefab);
            root.name = assetId;
            root.transform.SetPositionAndRotation(Vector3.zero, Quaternion.identity);
            foreach (var c in root.GetComponentsInChildren<Camera>(true)) c.gameObject.SetActive(false);

            done(new StorySetResult { ok = true, report = report, scene = scene, collider = col });
        }
    }
}
