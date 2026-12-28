using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace HasuCampus
{
    /// <summary>
    /// The campus walk in Unity (docs/campus-roadmap.md M12): stage 38 as the game ships it, the member you walk (Kaho
    /// in her winter uniform with loafers by default; the character menu picks another of The Buds' eight), and the
    /// others standing where the browser's version puts them (this repo's data/campus/npcs.json, HasuPaths), each built when you come
    /// near and freed when you're far (campusStage.ts NEAR and FAR). Near one, Talk (E) has her turn to you and say her
    /// story lines, the camera over your shoulder (CampusHud draws it). WASD or the arrow keys move her relative to the
    /// camera, Shift walks (keys run), a mouse drag turns the view, the wheel zooms.
    ///
    /// Places (M3/M4): walking through a door unloads the previous scene and its unshared bundles.
    /// The two glass entrances behind the stage lead to the school hallway and dorm corridor.
    /// A room opens back into the same corridor. M4's floor discs (CampusDoors) lead from the campus, those halls and the
    /// club room into the music halls and the story's sets (CampusPlaces), in the season / date's version (CampusSeason,
    /// T), and a white disc back. P still offers direct travel to any place.
    /// In her own room she can open her wardrobe by it
    /// (E): every exported costume of hers (hasu-web-reader's public/data/live_costumes.json, named as the character
    /// viewer's Outfit list names them), and she walks on in the one picked. F opens it anywhere in her room.
    ///
    /// Performances (M16, M17): a place registers its venues when it loads (Performances.Venues: the campus, Hikari at
    /// the amphitheater and The Buds after Snowmelt at its stage; each version of the 1st music hall, its four concerts, and
    /// of the 2nd, its eight and its crowd);
    /// in reach of one, E (Start performance) hands the walk to the PerformanceSession, which gives it back as it was.
    /// This is its host (IPerformanceHost): the camera, her, the living campus, the crowd and the menu. A hall concert of
    /// another version of the hall reloads the hall in its version first and the season's back after (D7).
    ///
    /// Space: the browser's stage space is glTF's (x mirrored), so a point (x, y, z) there is (−x, y, z) here and a
    /// facing of `yaw` degrees there is −yaw here.
    /// </summary>
    public class CampusBootstrap : MonoBehaviour, IPerformanceHost
    {
        public string playerCostume = "3d_costume_1006103101";
        /// <summary>Where you start: on the road in from the main gate, beside its hedge, facing the school (CampusGame.tsx START).</summary>
        public Vector3 start = new Vector3(-4f, -1.22f, 30f);
        public float startYaw = 180f;
        public bool spawnMembers = true;
        /// <summary>M6 living campus: runtime NavMesh, 4-slot school-day schedule, NPC walking, pair meetings, and LOD.</summary>
        public bool enableLivingCampus = true;

        public enum State { Loading, Ready, Failed }
        public State state = State.Loading;
        public CampusMember Player { get; private set; }
        /// <summary>The members built now (those near you).</summary>
        public readonly List<CampusMember> Members = new List<CampusMember>();
        public FollowCamera Follow { get; private set; }
        public CampusHud Hud { get; private set; }
        public FieldStage Stage { get; private set; }
        public HikariStage Hikari { get; private set; }
        /// <summary>The minigame of the place she's in (M10: CampusMinigame), and each by its kind.</summary>
        public CampusMinigame Game { get; private set; }
        public TeaParty Tea => Game as TeaParty;
        public BoxParty Boxes => Game as BoxParty;
        /// <summary>The shows and the venues they start at (M17: PerformanceSession, PerformanceVenues).</summary>
        public PerformanceSession Performances { get; private set; }
        /// <summary>Hikari's show, from the venues (its tests reach it here), or null without one.</summary>
        public HikariPerformance Performance => Performances != null ? Performances.Venues.Find<HikariPerformance>() : null;
        /// <summary>Hana Sakeba's show on the field stage (M18), or null without one.</summary>
        public HanaSakebaPerformance HanaSakeba => Performances != null ? Performances.Venues.Find<HanaSakebaPerformance>() : null;
        /// <summary>The Buds after Snowmelt at its stage (M17a), from the venues, or null without its recording.</summary>
        public LiveShow Buds => Concert(BudsShow.LiveId);
        /// <summary>A recorded concert at a venue of the place she's in (M17a, M17d), by its id, or null.</summary>
        public LiveShow Concert(string liveId) => Performances?.Venues.All
            .Where(v => v.Place == Place && v.Alive)
            .SelectMany(v => v.Shows).OfType<LiveShow>().FirstOrDefault(s => s && s.LiveId == liveId);
        public bool Performing => Performances != null && Performances.Active;
        public CampusCrowd Crowd { get; private set; }
        FieldStage.Set savedSet;
        bool savedCrowdToggle;
        public System.Func<KeyCode, bool> KeyDown = Input.GetKeyDown;
        bool AtStage => Stage != null && !Stage.Moving && Near == null && Stage.InReach(Player.transform.position);
        public CampusTalks Talks { get; private set; }
        public CampusMap Map { get; private set; }
        public CampusNavMesh NavMesh { get; private set; }
        public CampusSchedule Schedule { get; private set; }
        public CampusLiving Living { get; private set; }

        /// <summary>A member to meet: her data, where she stands (the open floor nearest her spot), and her model once built.</summary>
        public class Slot
        {
            public CampusTalks.Member data;
            public Vector3 spot;
            public float yaw;
            public CampusMember member;
            public bool building;
            string talkLabel;
            /// <summary>The prompt button's words for talking to her.</summary>
            public string TalkLabel => talkLabel ??= $"Talk to {data.name}";
            /// <summary>Her costume didn't load or set up: she isn't tried again.</summary>
            public bool failed;

            // M6 living campus state
            public CampusSchedule.DaySlot assignedSlot;
            public bool hasAssignedSlot;
            public readonly List<Vector3> path = new List<Vector3>();
            public int cornerIndex;
            public Vector3 goal;
            public float goalYaw;
            public CampusLiving.AgentState agentState;
            public Slot chatPartner;
            public CampusTalks.Talk chatTalk;
            /// <summary>The campus place of the chat (CampusSchedule.PlaceAt), and whether its exchange is from there.</summary>
            public string chatPlace;
            public bool chatAtPlace;
            public int chatLineIndex;
            public float chatTimer;
            public float chatCooldownUntil;
            public float stuckTimer;
            public Vector3 stuckCheckPos;
            public int stuckCount;
        }
        /// <summary>Everyone but you.</summary>
        public readonly List<Slot> Slots = new List<Slot>();
        /// <summary>The one near enough to talk to (the nearest), and the one being talked to.</summary>
        public Slot Near { get; private set; }
        public Slot Talking { get; private set; }
        /// <summary>Loading, changing who you walk as, going to another place or changing clothes.</summary>
        public bool Busy => state == State.Loading || switching || moving || Performing;
        public int PlayerCid => CharacterOf(playerCostume);
        public CampusMenu Menu { get; private set; }
        /// <summary>The season / date (M4, CampusSeason: the music halls' and story sets' versions); December, as stage 38.</summary>
        public CampusSeason.Season Season { get; private set; } = CampusSeason.Default;
        /// <summary>Where she is as a place ("38", "school", "ongakudou", "story_gate", a room's id): Place's version-free name.</summary>
        public string LogicalPlace { get; private set; }
        /// <summary>Where she is: "38" (the campus), a room's id, a stage number ("22") or a story set ("ppadv141_hall").</summary>
        public string Place { get; private set; }
        /// <summary>The scene of the place she's in.</summary>
        public Scene PlaceScene { get; private set; }
        /// <summary>Her wardrobe's bounds, in her own room where it has one.</summary>
        public Bounds? WardrobeBounds { get; private set; }
        /// <summary>The room of the member she is, if she has one.</summary>
        public CampusRooms.Room MyRoom
        {
            get
            {
                if (myRoomCid != PlayerCid) { myRoomCid = PlayerCid; myRoom = CampusRooms.All.FirstOrDefault(r => r.cid == PlayerCid); }
                return myRoom;
            }
        }
        CampusRooms.Room myRoom;
        int myRoomCid = -1;
        readonly List<CampusRooms.StoryRoom> available = new List<CampusRooms.StoryRoom>();
        readonly List<CampusHallway.Door> entrances = new List<CampusHallway.Door>();
        CampusHallway hall;
        // A seated visitor belongs to the room scene. The outdoor slots stream independently.
        Slot resident;
        readonly List<CampusHallway.Door> doors = new List<CampusHallway.Door>();
        /// <summary>The doors of the place she's in: #54's (the school's entrances, the halls' doors) and the M4 discs.</summary>
        public IReadOnlyList<CampusHallway.Door> Doors => doors;
        /// <summary>The school's two entrances (the map's pin names them).</summary>
        public IReadOnlyList<CampusHallway.Door> Entrances => entrances;
        /// <summary>The M4 discs in the place she's in (CampusDoors).</summary>
        public IReadOnlyList<CampusDoors.DoorInstance> ActiveDoors => activeDoors;
        readonly List<CampusDoors.DoorInstance> activeDoors = new List<CampusDoors.DoorInstance>();
        CampusPlaces.PlaceDef currentPlaceDef;
        /// <summary>
        /// Where she starts in the place just loaded: its spawn, on the floor below it. (A set the story shows as a
        /// backdrop has its characters' spot above its floor: the hall, ppadv141, 4 m up.)
        /// </summary>
        Vector3 spawnAt;

        void RefreshDoors()
        {
            doors.Clear();
            if (Place == Campus) doors.AddRange(entrances);
            else if (hall) doors.AddRange(hall.doors);
            doors.AddRange(activeDoors.Select(d => d.door));
        }

        /// <summary>A door's name, as the HUD shows it over the door: a hall's card, a room's name, an M4 place's.</summary>
        public string DoorName(string destination) =>
            CampusRooms.Of(destination) is CampusRooms.StoryRoom story ? story.card
            : CampusRooms.Of(destination)?.en ?? (destination == Campus ? "Exit to campus" : CampusPlaces.NameOf(destination));
        public IReadOnlyList<Vector3> StairSigns => hall ? hall.stairSigns : null;

        /// <summary>Where the nearest door in reach leads (the one the HUD names on that side): a place's id, or null.</summary>
        public string Destination
        {
            get
            {
                if (Player == null) return null;
                CampusHallway.Door nearest = null;
                float best = CampusHallway.Door.Reach;
                foreach (var door in doors)
                {
                    float d = door.Distance(Player.transform.position);
                    if (d < best) { best = d; nearest = door; }
                }
                return nearest?.destination;
            }
        }

        /// <summary>Where the door of the place she's in leads: its own exitTo, or the campus where that hall is missing.</summary>
        CampusRooms.StoryRoom ExitTo =>
            CampusRooms.Of(CampusRooms.Of(Place)?.exitTo) is CampusRooms.StoryRoom next && available.Contains(next) ? next : null;
        public bool AtDoor => CampusRooms.Of(Place) is CampusRooms.StoryRoom story
            ? story.byDoor(Player.transform.position) : CampusRooms.Of(Place) != null && Flat(Player.transform.position, RoomDoor) < DoorReach;
        static float Flat(Vector3 a, Vector3 b) => Vector2.Distance(new Vector2(a.x, a.z), new Vector2(b.x, b.z));
        /// <summary>Whether she's near enough her wardrobe to open it.</summary>
        public bool AtWardrobe => WardrobeBounds is Bounds w && CampusRooms.Reaches(CampusRooms.Of(Place), w, Player.transform.position);

        /// <summary>Movement asked for by a test instead of the keys (x right, y forward, 0-1), and whether it runs.</summary>
        public static Vector2? VirtualStick;
        public static bool VirtualRun;

        const string Standing = "mot_00_00010"; // 通常立ち
        /// <summary>
        /// Members are built within NEAR (m) of where they stand and freed past FAR, one at a time (campusStage.ts: the
        /// campus's parts are 40-150 m apart, so two or three are in memory at once); closer on phones.
        /// </summary>
        static float NearM => Application.isMobilePlatform ? 32 : 48;
        static float FarM => Application.isMobilePlatform ? 48 : 70;
        /// <summary>She can talk to someone this close (m): campusStage.ts TALK_DISTANCE.</summary>
        public const float TalkDistance = 2.4f;
        /// <summary>
        /// The camera while talking (campusStage.ts TALK_VIEW): turned off the line from you to her (0.45 rad there,
        /// mirrored here), its pitch and distance.
        /// </summary>
        static readonly (float turn, float pitch, float distance) TalkView = (-0.45f * Mathf.Rad2Deg, 0.08f * Mathf.Rad2Deg, 2.4f);

        AnimationClip breathing;
        CampusMember.Stride walkStride;
        CampusMember.Stride? runStride;
        readonly Dictionary<string, AnimationClip> idles = new Dictionary<string, AnimationClip>();
        readonly Dictionary<int, Vector3> spots = new Dictionary<int, Vector3>();
        (float pitch, float distance, float yaw)? beforeTalk;
        bool switching, moving;
        float nearCheck;

        /// <summary>The campus's place id (stage 38).</summary>
        public const string Campus = "38";
        /// <summary>
        /// All eleven rooms have the same passage (z 0 to 1 m) from x 1.64 to the
        /// inside face of the entrance door at x 3.734 (collision_06 through 34).
        /// </summary>
        public static readonly Vector3 RoomDoor = new Vector3(3.734f, 0f, 0.5f);
        const float DoorReach = 0.8f;
        public static readonly Vector3 RoomEntry = RoomDoor + Vector3.left * (DoorReach + 0.3f);

        GameObject campusCollider, roomCollider;
        Vector3 returnAt;
        float returnYaw;
        JObject catalog;

        IEnumerator Start()
        {
            Hud = gameObject.AddComponent<CampusHud>();
            Hud.boot = this;
            Performances = gameObject.AddComponent<PerformanceSession>();
            Performances.Host = this;
            Performances.Left += HallVersionBack;
            yield return LoadPlace(Campus, Campus);
            if (state == State.Failed) yield break;
            Talks = CampusTalks.For(PlayerCid);
            // everyone's spot, before anyone's collider stands in it
            foreach (var m in Talks.members) spots[m.cid] = OpenSpot(m.at);

            // the gaits and the standing motion
            AssetBundle standing = null, walkB = null, runB = null;
            yield return BundleStore.LoadGroup(Standing, b => standing = b);
            yield return BundleStore.LoadGroup(CampusMember.Walk.motion, b => walkB = b);
            yield return BundleStore.LoadGroup(CampusMember.Run.motion, b => runB = b);
            idles[Standing] = CampusMember.Clip(standing, "m_00_00010@l");
            breathing = CampusMember.Clip(standing, "m_breathing@l");
            var walkClip = CampusMember.Clip(walkB, CampusMember.Walk.clip);
            var runClip = CampusMember.Clip(runB, CampusMember.Run.clip);
            if (idles[Standing] == null || walkClip == null) { Fail("the standing motion or the walk didn't load (run tools/make_manifest.py again?)"); yield break; }
            walkStride = CampusMember.StrideOf(walkClip, CampusMember.Walk);
            runStride = runClip ? CampusMember.StrideOf(runClip, CampusMember.Run) : (CampusMember.Stride?)null;

            // her
            GameObject me = null;
            yield return Spawn(playerCostume, g => me = g);
            if (me == null) { Fail($"{playerCostume} didn't load"); yield break; }
            var cam = Camera.main != null ? Camera.main : Keep(new GameObject("Main Camera") { tag = "MainCamera" }).AddComponent<Camera>();
            cam.nearClipPlane = 0.05f;
            cam.farClipPlane = 1500f;
            cam.fieldOfView = 45f;
            Follow = cam.gameObject.GetComponent<FollowCamera>();
            if (Follow == null) Follow = cam.gameObject.AddComponent<FollowCamera>(); // (not ??: Unity's missing components aren't C# null)
            Follow.pointerOnUi = Hud.PointerOnUi;
            MakePlayer(me, Floor(start), startYaw);
            Follow.yaw = startYaw;
            Map = CampusMap.Render(new[] { me });
            Menu = new CampusMenu(Hud);
            foreach (var room in CampusRooms.Story)
            {
                if (room.available()) available.Add(room);
                else Debug.LogWarning($"[campus] {room.en} unavailable. Check the local data and rebuild the manifest and collision meshes.");
            }
            foreach (var door in CampusHallway.Entrance)
                if (available.Any(r => r.id == door.destination)) entrances.Add(door);
            RefreshDoors();

            MakeSlots();
            if (enableLivingCampus)
            {
                NavMesh = new CampusNavMesh();
                yield return NavMesh.Build(campusCollider, new[] { Stage?.transform, Hikari?.transform });
                // Night gathers outside the school's dorm door (the way to the dorm, CampusHallway.Entrance)
                var dormDoor = CampusHallway.Entrance.FirstOrDefault(d => d.destination == CampusHallway.Dorm);
                Schedule = new CampusSchedule(dormDoor != null ? dormDoor.outside : new Vector3(1.75f, -0.624f, -9.75f), FindCafeteriaFront());
                Living = new CampusLiving(this, NavMesh, Schedule, p => OpenSpot(p));
                Debug.Log($"[campus] living campus: NavMesh ready={NavMesh.IsReady}, cafeteria front at {Schedule.CafeteriaAnchor:F1}, " +
                    $"dorm door at {Schedule.DormAnchor:F1}");
                Living.SyncNewSlots();
            }
            state = State.Ready;
            if (spawnMembers) StartCoroutine(KeepMembers());
            Debug.Log($"[campus] ready, walking as {Player.name}; talks from {Talks.source}");
        }

        void MakePlayer(GameObject me, Vector3 at, float yaw)
        {
            Player = me.AddComponent<CampusMember>();
            Player.Init(playerCostume, idles[Standing], breathing, walkStride, runStride, moves: true);
            Player.PlaceAt(at, yaw);
            me.name = Talks.Of(PlayerCid)?.name ?? playerCostume;
            Follow.target = me.transform;
        }

        /// <summary>
        /// Load a place's scene (its lighting and render settings the active ones), its collider and its doors. A place
        /// other than the campus that can't be loaded or built takes her back to the campus instead of failing the walk.
        /// </summary>
        IEnumerator LoadPlace(string logicalId, string assetId)
        {
            var def = CampusPlaces.Of(assetId);
            if (def == null) { Fail($"unknown place {assetId}"); yield break; }
            string failed = null;
            if (def.kind == CampusPlaces.PlaceKind.Minigame)
            {
                // a scene of its own, the set built in it from the story's props (unloading it takes them); no doors: Esc
                PlaceScene = SceneManager.CreateScene(assetId);
                SceneManager.SetActiveScene(PlaceScene);
                yield return CampusMinigame.Load(assetId, this, g => Game = g);
                if (Game == null) failed = $"{def.en} didn't load (run tools/make_manifest.py and make_ui_assets.py?)";
            }
            else if (def.kind == CampusPlaces.PlaceKind.StoryRoom && CampusRooms.Of(assetId) is CampusRooms.StoryRoom story)
            {
                PlaceScene = SceneManager.CreateScene(assetId);
                SceneManager.SetActiveScene(PlaceScene);
                bool ready = false;
                yield return story.build((corridor, guest) =>
                {
                    hall = corridor;
                    resident = guest;
                    if (resident != null) Members.Add(resident.member);
                    ready = true;
                });
                if (!ready) failed = $"could not build {story.en}";
            }
            else if (def.kind == CampusPlaces.PlaceKind.StorySet)
            {
                CampusPlaces.StorySetResult res = default;
                yield return CampusPlaces.SpawnStorySet(assetId, def, r => res = r);
                PlaceScene = res.scene;
                if (res.ok)
                {
                    roomCollider = Keep(res.collider);
                    if (res.report != null) Debug.Log("[campus] " + res.report);
                }
                else failed = res.error;
            }
            else
            {
                AssetBundle stage = null;
                yield return BundleStore.LoadGroup($"3d_stage_{assetId}", b => stage = b);
                if (stage == null)
                {
                    BundleStore.Release($"3d_stage_{assetId}"); // (what of the group did load)
                    if (assetId == Campus || def.isMemberRoom) { Fail($"stage {assetId} didn't load"); yield break; }
                    Debug.LogWarning($"[campus] stage {assetId} didn't load (run tools/make_manifest.py?). Back to the campus.");
                    yield return LoadPlace(Campus, Campus);
                    yield break;
                }
                var path = stage.GetAllScenePaths()[0];
                var op = SceneManager.LoadSceneAsync(path, LoadSceneMode.Additive);
                while (!op.isDone) yield return null;
                var scene = SceneManager.GetSceneByPath(path);
                SceneManager.SetActiveScene(scene);
                foreach (var c in scene.GetRootGameObjects().SelectMany(r => r.GetComponentsInChildren<Camera>(true))) c.gameObject.SetActive(false);
                PlaceScene = scene;
                string report = null;
                if (assetId == Campus)
                {
                    if (campusCollider == null) campusCollider = Keep(CampusColliders.Load(assetId, false, out report));
                    else campusCollider.SetActive(true);
                    if (campusCollider == null) { Fail(report); yield break; }
                    WatchSky(scene);
                    yield return FieldStage.Load(savedSet, s => Stage = s);
                    if (Stage != null)
                    {
                        // Hana Sakeba Yume Kakeru, started from the field in front of the runways (M18)
                        var hana = Stage.gameObject.AddComponent<HanaSakebaPerformance>();
                        hana.Stage = Stage;
                        hana.Session = Performances;
                        Performances.Venues.Add("hanasakeba", Campus, "The field stage", Stage.InAudience, Stage, hana);
                    }
                    yield return HikariStage.Load(s => Hikari = s);
                    if (Hikari != null && Hikari.Performance != null)
                    {
                        Hikari.Performance.Session = Performances;
                        Performances.Venues.Add("hikari", Campus, "The amphitheater", Hikari.InReach, Hikari, Hikari.Performance);
                    }
                    Crowd = CampusCrowd.Load(scene, savedCrowdToggle);
                    // The Buds after Snowmelt on its own stage, started from the gate road's front block (M17a)
                    var buds = BudsShow.Create(scene);
                    if (buds != null)
                    {
                        buds.Session = Performances;
                        buds.Crowd = () => Crowd;
                        Performances.Venues.Add("buds", Campus, BudsShow.Venue, buds.InReach, buds, buds);
                    }
                }
                else if ((roomCollider = Keep(CampusColliders.Load(assetId, def.forCamera, out report))) == null)
                {
                    if (def.isMemberRoom) { Fail(report); yield break; }
                    failed = report;
                }
                // the music halls' concerts, in each of their versions (M17d: the 1st's four; M17c: the 2nd's eight, its crowd
                // playing their tracks)
                if (failed == null && HallConcerts.Of(assetId) is HallConcerts concerts &&
                    concerts.Register(Performances.Venues, scene, assetId, Performances, StartInHallVersion, () => Crowd) != null && concerts.HasCrowd)
                    Crowd = CampusCrowd.Load(scene, false, $"3d_stage_{assetId}");
                if (report != null && failed == null) Debug.Log("[campus] " + report);
            }

            currentPlaceDef = def;
            Place = assetId;
            LogicalPlace = logicalId;
            if (failed != null)
            {
                Debug.LogWarning($"[campus] {def.en}: {failed}. Back to the campus.");
                yield return UnloadPlace();
                yield return LoadPlace(Campus, Campus);
                yield break;
            }
            Physics.SyncTransforms();
            spawnAt = Physics.Raycast(def.spawn + Vector3.up * 1.5f, Vector3.down, out var ground, 12f, ~0, QueryTriggerInteraction.Ignore)
                ? ground.point : def.spawn;
            ClearDoors();
            activeDoors.AddRange(CampusDoors.BuildForPlace(logicalId, def, hall ? hall.transform : null, spawnAt, p => OpenSpot(p), Keep));
            RefreshDoors();
        }

        void ClearDoors()
        {
            foreach (var d in activeDoors) d.Destroy();
            activeDoors.Clear();
            doors.Clear();
        }

        /// <summary>Unload the place she's in: its scene, the bundles only it uses, its collider (the campus's is kept, off).</summary>
        IEnumerator UnloadPlace()
        {
            Performances?.Venues.RemovePlace(Place);
            ClearDoors();
            hall = null;
            if (resident != null) Members.Remove(resident.member);
            resident = null;
            bool minigame = currentPlaceDef != null && currentPlaceDef.kind == CampusPlaces.PlaceKind.Minigame;
            if (Game != null) Game.Cleanup();
            bool releaseStage = Stage != null;
            bool releaseHikari = Hikari != null;
            if (releaseStage) savedSet = Stage.Current;
            if (Crowd != null)
            {
                // (the campus's toggle: a hall's crowd shows only while a song plays)
                if (Place == Campus) savedCrowdToggle = Crowd.UserEnabled;
                Destroy(Crowd.gameObject);
                Crowd = null;
            }
            var op = PlaceScene.IsValid() ? SceneManager.UnloadSceneAsync(PlaceScene) : null;
            while (op != null && !op.isDone) yield return null;
            if (releaseStage)
            {
                Stage = null;
                FieldStage.Release();
            }
            if (releaseHikari)
            {
                Hikari = null;
                HikariStage.Release();
            }
            if (minigame)
            {
                Game = null;
                // (the guests went with the scene; their bundles a frame after)
                yield return null;
                yield return null;
                CampusMinigame.Release();
            }
            // Generated rooms' and story sets' bundles follow their scene, including on teardown or failed entry.
            if (currentPlaceDef != null && currentPlaceDef.kind == CampusPlaces.PlaceKind.StageScene) BundleStore.Release($"3d_stage_{Place}");
            if (Place == Campus) campusCollider.SetActive(false);
            else if (roomCollider != null)
            {
                foreach (var c in roomCollider.GetComponentsInChildren<MeshCollider>()) Destroy(c.sharedMesh);
                Destroy(roomCollider);
                roomCollider = null;
            }
            yield return Resources.UnloadUnusedAssets();
        }

        /// <summary>
        /// Go to a place: a room ("06"…), a hall, an M4 place ("ongakudou", "school_hall", "22"…; a logical one takes the
        /// season's version) or back to the campus ("38"). Through a door she comes out by the door of the place she
        /// left (its threshold); else in a member's room she stands just inside its front door, facing in, in a hall at
        /// its entry, in an M4 place where the story's characters stand, and back on the campus where she left it.
        /// </summary>
        public IEnumerator GoTo(string id, bool throughDoor = false) => Go(id, throughDoor, false);

        /// <summary>
        /// Go to a place (Go above); `version`, a version of it other than the season's (the halls' concerts, D7: the
        /// season stays); `at`, where she stands and the camera looks from there instead of where she'd come in.
        /// </summary>
        IEnumerator Go(string id, bool throughDoor, bool reload, string version = null, WalkPose? at = null)
        {
            if (Busy || state != State.Ready || string.IsNullOrEmpty(id)) yield break;
            if (CampusRooms.Of(id) is CampusRooms.StoryRoom target && !available.Contains(target)) yield break;
            var assetId = version ?? CampusSeason.Resolve(id, Season);
            if (CampusPlaces.Of(assetId) == null || (!reload && (id == Place || id == LogicalPlace) && assetId == Place)) yield break;
            moving = true;
            state = State.Loading;
            Menu.Hide();
            EndTalk();
            Near = null;
            Player.held = true;
            Player.StandStill();
            if (Place == Campus)
            {
                returnAt = Player.transform.position;
                returnYaw = Player.transform.eulerAngles.y;
                Living?.PauseForRoom();
                NavMesh?.SetActive(false);
                // the members go with the campus (KeepMembers builds them again when she's back)
                foreach (var s in Slots) if (s.member != null) Free(s);
                yield return null;
                yield return null;
            }
            var from = LogicalPlace;
            // (out of the way: her capsule, where she stood in the old place, would meet the new one's floor and door searches)
            Player.PlaceAt(Vector3.down * 1000, Player.transform.eulerAngles.y);
            float t0 = Time.realtimeSinceStartup;
            yield return UnloadPlace();
            yield return LoadPlace(id, assetId);
            if (state == State.Failed) { moving = false; yield break; }
            var room = CampusRooms.Of(Place); // A failed build takes her back to the campus.
            var story = room as CampusRooms.StoryRoom;
            Follow.castMask = currentPlaceDef.forCamera ? 1 << CampusColliders.CameraLayer : ~(1 << CampusColliders.CameraLayer);
            if (Place == Campus)
            {
                NavMesh?.SetActive(true);
                Schedule?.RefreshCafeteria(FindCafeteriaFront());
            }
            // A physical exit returns to the matching threshold. Fast travel to the
            // campus keeps its old behaviour, restoring the spot where she left it.
            var threshold = throughDoor && Place == assetId ? Doors.FirstOrDefault(d => d.destination == from) : null;
            if (at is WalkPose stand && Place == assetId) ((IPerformanceHost)this).Pose = stand;
            else if (threshold != null)
            {
                Player.PlaceAt(threshold.outside, threshold.yaw);
                Follow.yaw = threshold.yaw;
                Follow.pitch = 6;
            }
            else if (Place == Campus) { Player.PlaceAt(returnAt, returnYaw); Follow.yaw = returnYaw; }
            else if (Game != null) { } // (the minigame puts her where it plays: its Begin)
            else if (story != null)
            {
                Player.PlaceAt(story.entry, story.yaw);
                Follow.yaw = story.yaw;
                Follow.pitch = story.pitch;
            }
            else if (room != null)
            {
                Player.PlaceAt(Floor(RoomEntry), -90);
                Follow.yaw = -90;
                Follow.pitch = 6;
            }
            else
            {
                Player.PlaceAt(spawnAt, currentPlaceDef.spawnYaw);
                Follow.yaw = currentPlaceDef.spawnYaw;
                Follow.pitch = 10;
            }
            FindWardrobe();
            Player.held = Game != null;
            state = State.Ready;
            moving = false;
            if (Game != null) Game.Begin();
            Debug.Log($"[campus] at {currentPlaceDef.ja} ({Place}) after {Time.realtimeSinceStartup - t0:F1} s: " +
                $"{BundleStore.LoadedCount} bundles loaded{(WardrobeBounds is Bounds w ? $", wardrobe at {w.center:F2}" : "")}");
        }

        /// <summary>
        /// Change the season / date (T, or the top of Places). Stage 38 stays December night (the user, 2026-12-25: option
        /// A); in a place whose version changes she's taken to the new version. Not while she's moving.
        /// </summary>
        public void SetSeason(CampusSeason.Season season)
        {
            if (Busy || state != State.Ready) return;
            Season = season;
            string resolved = CampusSeason.Resolve(LogicalPlace, Season);
            Debug.Log($"[campus] season set to {CampusSeason.Label(season)} ({LogicalPlace} → {resolved})");
            if (resolved != Place && CampusPlaces.Of(resolved) != null) StartCoroutine(Go(LogicalPlace, false, true));
            else if (Menu != null && Menu.Open) ShowSeasons();
        }

        /// <summary>Whether the hall she's in is a concert's version, not the season's (D7): the season's goes back when it ends.</summary>
        public bool InConcertVersion { get; private set; }

        /// <summary>
        /// A hall concert picked (the venue's Start, D7): one held in another version of the hall reloads the hall in that
        /// version, she standing where she stood, and starts there; false (the session's own Begin) in its own version.
        /// Missing audio refuses it before anything reloads.
        /// </summary>
        bool StartInHallVersion(IPerformanceShow show, int song)
        {
            if (!(show is LiveShow live) || live.Stage == Place || HallConcerts.Of(Place)?.IsVersion(live.Stage) != true) return false;
            if (Busy || state != State.Ready) return false; // (the session's Begin refuses or plays it here)
            var s = live.Songs[song];
            if (!live.HasAudio(s))
            {
                Performances.Refuse(show, new FileNotFoundException("Missing the song's audio", s.AudioPath));
                return true;
            }
            StartCoroutine(BeginInVersion(live.Stage, live.LiveId, song));
            return true;
        }

        IEnumerator BeginInVersion(string version, string liveId, int song)
        {
            var pose = ((IPerformanceHost)this).Pose;
            Debug.Log($"[campus] {liveId} was held in {version}: the hall reloads in that version (the season stays {CampusSeason.Label(Season)})");
            yield return Go(LogicalPlace, false, true, version, pose);
            if (Place != version) yield break; // (it didn't load: she's back on the campus)
            InConcertVersion = true;
            // (the follow camera back on her first: the session keeps the camera's pose to give back)
            yield return null;
            yield return null;
            if (Busy || Place != version) { HallVersionBack(); yield break; }
            var show = Concert(liveId);
            var venue = show != null ? Performances.Venues.All.FirstOrDefault(v => v.Place == Place && v.Shows.Contains(show)) : null;
            if (venue == null || !Performances.Begin(venue, show, song)) HallVersionBack();
        }

        // The song's over, or never began: the season's version of the hall again, she where she stood (once the walk is
        // free: putting her outfit back, say, keeps it busy a moment).
        void HallVersionBack()
        {
            if (!InConcertVersion || !this || !isActiveAndEnabled) return;
            StartCoroutine(VersionBack());
        }

        IEnumerator VersionBack()
        {
            for (int i = 0; i < 6000 && InConcertVersion && (Busy || state != State.Ready); i++) yield return null;
            if (!InConcertVersion || Busy || state != State.Ready) yield break;
            InConcertVersion = false;
            if (HallConcerts.Of(Place) == null) yield break; // (she's somewhere else by now)
            var back = CampusSeason.Resolve(LogicalPlace, Season);
            if (back != Place && CampusPlaces.Of(back) != null)
                yield return Go(LogicalPlace, false, true, back, ((IPerformanceHost)this).Pose);
        }

        /// <summary>The season / date picker (T, or the top entry in Places).</summary>
        public void ShowSeasons()
        {
            var items = new List<CampusMenu.Item>();
            foreach (var info in CampusSeason.All)
            {
                var s = info.season;
                items.Add(new CampusMenu.Item { label = info.label, sub = $"{info.ja}  ·  {info.note}", on = s == Season, pick = () => SetSeason(s) });
            }
            // (the months in Poppins Regular, as the game's activity record sets its years and months)
            Menu.Show("Season / Date", items, Hud.DateFontDef);
        }

        /// <summary>Something has the walk now (loading, moving, a show, a talk, a list open, the tea): E does nothing.</summary>
        bool Taken => Busy || state != State.Ready || Player == null || Talking != null || (Menu != null && Menu.Open) || Game != null;

        /// <summary>What E, or the HUD's prompt button, does where she is.</summary>
        public enum Act { None, Talk, Curtain, IntoRoom, Exit, Wardrobe, Perform }

        /// <summary>
        /// What E does here, the one place that decides it for the key, the button's words (Prompt) and its click
        /// (Interact): talking to the member near her first (as the browser's CampusGame.tsx), then the field stage's
        /// curtain, a door into a hall or room, the way back, her wardrobe in her own room.
        /// </summary>
        public Act Here =>
            Taken ? Act.None :
            Near != null && Near.member != null ? Act.Talk :
            Performances != null && Performances.VenueHere != null ? Act.Perform :
            AtStage ? Act.Curtain :
            Destination != null ? Act.IntoRoom :
            AtDoor ? Act.Exit :
            AtWardrobe && MyRoom?.id == Place ? Act.Wardrobe : Act.None;

        /// <summary>The prompt button's words for what E does here (CampusHud), or null where it does nothing.</summary>
        public string Prompt
        {
            get
            {
                switch (Here)
                {
                    case Act.Talk: return Near.TalkLabel;
                    case Act.Perform: return "Start performance";
                    case Act.Curtain: return Stage.Prompt;
                    case Act.IntoRoom: return GoLabel(Destination);
                    case Act.Exit: return ExitTo?.back ?? "Back to the campus";
                    case Act.Wardrobe: return "Open the wardrobe";
                    default: return null;
                }
            }
        }

        /// <summary>The prompt by a door: the way back ("Back to the school hall"), an M4 disc's words, a room's or hall's.</summary>
        string GoLabel(string destination)
        {
            if (destination == currentPlaceDef?.parent)
                return CampusRooms.Of(destination) is CampusRooms.StoryRoom hallway && hallway.back != null ? hallway.back
                    : $"Back to {CampusPlaces.DisplayName(destination)}";
            return activeDoors.FirstOrDefault(d => d.door.destination == destination)?.prompt
                ?? CampusRooms.Of(destination)?.GoLabel ?? $"To {CampusPlaces.DisplayName(destination)}";
        }

        /// <summary>Do what E does here (the key and the HUD's button). True if it did something.</summary>
        public bool Interact()
        {
            if (Hud != null && (Hud.MenuOpen || Hud.MapOpen)) return false;
            switch (Here)
            {
                case Act.Talk: StartTalk(); return true;
                case Act.Perform: return Performances.Interact();
                case Act.Curtain: Stage.Cycle(); return true;
                case Act.IntoRoom: StartCoroutine(GoTo(Destination, throughDoor: true)); return true;
                case Act.Exit: StartCoroutine(GoTo(ExitTo?.id ?? Campus, throughDoor: true)); return true;
                case Act.Wardrobe: ShowWardrobe(); return true;
                default: return false;
            }
        }

        /// <summary>Her wardrobe, in her own room where it has one.</summary>
        void FindWardrobe()
        {
            var room = CampusRooms.Of(Place);
            WardrobeBounds = room != null && room.OwnedBy(PlayerCid) ? CampusRooms.Wardrobe(room, PlaceScene) : null;
        }

        /// <summary>The places: the season / date, the campus, the M4 places (in the season's version), every room and hall.</summary>
        public void ShowPlaces()
        {
            if (Performing) return;
            var items = new List<CampusMenu.Item>
            {
                new CampusMenu.Item { label = $"Season / Date: {CampusSeason.ShortLabel(Season)}", sub = $"{CampusSeason.JaLabel(Season)}  ·  T", pick = ShowSeasons },
                new CampusMenu.Item { label = "Campus", sub = "学校前2512", on = Place == Campus, pick = () => StartCoroutine(GoTo(Campus)),
                    picture = CampusMenu.Pictures.Place(Campus) },
            };
            foreach (var entry in CampusPlaces.Menu)
            {
                if (!CampusPlaces.CanVisit(entry.logicalId)) continue;
                var logical = entry.logicalId;
                var resolved = CampusSeason.Resolve(logical, Season);
                var def = CampusPlaces.Of(resolved);
                items.Add(new CampusMenu.Item
                {
                    label = entry.en,
                    sub = entry.isSeasonal && def != null ? def.ja : entry.ja,
                    on = LogicalPlace == logical,
                    pick = () => StartCoroutine(GoTo(logical)),
                    picture = CampusMenu.Pictures.Place(resolved),
                });
            }
            void AddRoom(CampusRooms.Room r, string label) =>
                items.Add(new CampusMenu.Item { label = label, sub = r.ja, on = Place == r.id, pick = () => StartCoroutine(GoTo(r.id)),
                    picture = CampusMenu.Pictures.Place(r.id) });
            foreach (var r in CampusRooms.All) AddRoom(r, r.en);
            foreach (var r in available) AddRoom(r, r.card);
            Menu.Show("Places", items);
        }

        /// <summary>Time-of-day picker (K, or the HUD clock chip): auto cycle, pinned slot, or pause/resume.</summary>
        public void ShowClock()
        {
            if (Schedule == null || Menu == null || Busy || Place != Campus) return;
            bool auto = !Schedule.PinnedSlot.HasValue;
            var items = new List<CampusMenu.Item>
            {
                new CampusMenu.Item
                {
                    label = $"Auto cycle ({CampusSchedule.DayMinutes} min/day)",
                    sub = "Morning → Lunch → After school → Night",
                    on = auto && !Schedule.Paused,
                    pick = () => { Schedule.SetPinned(null); Schedule.Paused = false; Living?.ReplanAll(); Menu.Hide(); },
                },
                new CampusMenu.Item
                {
                    label = "Morning",
                    sub = "Main gate & school front",
                    on = Schedule.PinnedSlot == CampusSchedule.DaySlot.Morning,
                    pick = () => { Schedule.SetPinned(CampusSchedule.DaySlot.Morning); Living?.ReplanAll(); Menu.Hide(); },
                },
                new CampusMenu.Item
                {
                    label = "Lunch",
                    sub = "Cafeteria front & courtyard",
                    on = Schedule.PinnedSlot == CampusSchedule.DaySlot.Lunch,
                    pick = () => { Schedule.SetPinned(CampusSchedule.DaySlot.Lunch); Living?.ReplanAll(); Menu.Hide(); },
                },
                new CampusMenu.Item
                {
                    label = "After school",
                    sub = "School front, 2nd music hall & gym",
                    on = Schedule.PinnedSlot == CampusSchedule.DaySlot.AfterSchool,
                    pick = () => { Schedule.SetPinned(CampusSchedule.DaySlot.AfterSchool); Living?.ReplanAll(); Menu.Hide(); },
                },
                new CampusMenu.Item
                {
                    label = "Night",
                    sub = "By the dorm door, the gate & courtyard",
                    on = Schedule.PinnedSlot == CampusSchedule.DaySlot.Night,
                    pick = () => { Schedule.SetPinned(CampusSchedule.DaySlot.Night); Living?.ReplanAll(); Menu.Hide(); },
                },
                new CampusMenu.Item
                {
                    label = Schedule.Paused ? "Resume clock" : "Pause clock",
                    sub = Schedule.Paused ? "Continue advancing the school day" : $"Freeze at {Schedule.Label} {Schedule.DisplayTime}",
                    on = Schedule.Paused,
                    pick = () => { Schedule.Paused = !Schedule.Paused; Menu.Hide(); },
                },
            };
            Menu.Show($"Time of day  ·  {Schedule.Label} {Schedule.DisplayTime}", items);
        }

        /// <summary>Locate a walkable spot just outside stage 38's cafeteria (05_syokudo) facing the courtyard.</summary>
        Vector3? FindCafeteriaFront()
        {
            Transform found = null;
            if (PlaceScene.IsValid() && PlaceScene.isLoaded)
            {
                foreach (var root in PlaceScene.GetRootGameObjects())
                {
                    foreach (var t in root.GetComponentsInChildren<Transform>(true))
                    {
                        if (t.name == "05_syokudo") { found = t; break; }
                    }
                    if (found != null) break;
                }
            }
            if (found == null)
            {
                var go = GameObject.Find("05_syokudo");
                if (go != null) found = go.transform;
            }
            if (found == null) return null;
            var renderers = found.GetComponentsInChildren<Renderer>(true);
            if (renderers.Length == 0) return OpenSpot(found.position);
            var b = renderers[0].bounds;
            for (int i = 1; i < renderers.Length; i++) b.Encapsulate(renderers[i].bounds);

            var courtyard = CampusSchedule.CourtyardCenter;
            var candidates = new[]
            {
                new Vector3(b.center.x, b.min.y, b.max.z + 3.5f),
                new Vector3(b.center.x, b.min.y, b.min.z - 3.5f),
                new Vector3(b.max.x + 3.5f, b.min.y, b.center.z),
                new Vector3(b.min.x - 3.5f, b.min.y, b.center.z),
            };
            Vector3? best = null;
            float bestDist = float.MaxValue;
            foreach (var c in candidates)
            {
                if (NavMesh != null && NavMesh.SampleFloor(c, out var hit, 8f))
                {
                    if (hit.x > b.min.x + 0.2f && hit.x < b.max.x - 0.2f && hit.z > b.min.z + 0.2f && hit.z < b.max.z - 0.2f)
                        continue;
                    float d = Vector3.Distance(hit, courtyard);
                    if (d < bestDist) { bestDist = d; best = hit; }
                }
            }
            if (best.HasValue) return best.Value;

            var dir = courtyard - b.center;
            dir.y = 0f;
            dir = dir.sqrMagnitude > 1e-4f ? dir.normalized : Vector3.forward;
            float reach = Mathf.Abs(dir.x) * b.extents.x + Mathf.Abs(dir.z) * b.extents.z + 3.5f;
            return OpenSpot(new Vector3(b.center.x + dir.x * reach, b.min.y, b.center.z + dir.z * reach));
        }

        /// <summary>The costume catalog (hasu-web-reader's public/data/live_costumes.json, as the character viewer's; HasuPaths).</summary>
        JObject Catalog
        {
            get
            {
                if (catalog != null) return catalog;
                var file = Path.Combine(HasuPaths.Checkout, "public", "data", "live_costumes.json");
                return catalog = JObject.Parse(File.ReadAllText(file));
            }
        }

        /// <summary>
        /// Her wardrobe: every exported costume of hers, in the character viewer's order (series, then hairstyle), named
        /// as it names them (the series' English and Japanese; a hairstyle that isn't her usual one tagged).
        /// </summary>
        public void ShowWardrobe()
        {
            var mine = Catalog["costumes"].Where(c => (int)c["characterId"] == PlayerCid).ToList();
            int usualHair = mine.GroupBy(c => (int)c["hair"]).OrderByDescending(g => g.Count()).First().Key;
            var items = new List<CampusMenu.Item>();
            foreach (var c in mine.Where(c => (bool)c["exported"]).OrderBy(c => (int)c["seriesId"]).ThenBy(c => (int)c["hair"]))
            {
                string id = (string)c["id"];
                var series = Catalog["series"][((int)c["seriesId"]).ToString()];
                int hair = (int)c["hair"];
                items.Add(new CampusMenu.Item
                {
                    label = (string)series?["en"] ?? (string)c["nameJa"],
                    sub = (string)series?["ja"] ?? (string)c["nameJa"],
                    on = id == playerCostume,
                    pick = () => StartCoroutine(Wear(id)),
                    // (the character viewer's card: its thumbnail, and "Hair 2" on it for a hairstyle that isn't her usual one)
                    picture = (bool?)c["thumb"] == false ? null : CampusMenu.Pictures.Costume(id),
                    chip = hair != usualHair ? $"Hair {hair}" : null,
                });
            }
            Menu.Show($"Wardrobe  ·  {items.Count}", items);
        }

        /// <summary>Put her in another costume where she stands; the old one's bundles go (those no one else needs).</summary>
        public IEnumerator Wear(string costume)
        {
            if (Busy || costume == playerCostume) yield break;
            moving = true;
            GameObject go = null;
            yield return Spawn(costume, g => go = g);
            if (go == null) { Debug.LogWarning($"[campus] {costume} didn't load"); BundleStore.Release(costume); moving = false; yield break; }
            var old = Player;
            var was = playerCostume;
            try
            {
                playerCostume = costume;
                MakePlayer(go, old.transform.position, old.transform.eulerAngles.y);
            }
            catch (System.Exception e)
            {
                Debug.LogWarning($"[campus] {costume} can't be set up ({e.Message}); keeping {was}");
                playerCostume = was;
                Player = old;
                Follow.target = old.transform;
                Destroy(go);
                StartCoroutine(ReleaseLater(costume));
                moving = false;
                yield break;
            }
            var m = Player;
            Destroy(old.gameObject);
            yield return null;
            yield return null;
            BundleStore.Release(was);
            yield return Resources.UnloadUnusedAssets();
            moving = false;
            Debug.Log($"[campus] wearing {costume}: walk {m.WalkSpeed:F2} m/s, run {m.RunSpeed:F2} m/s, {BundleStore.LoadedCount} bundles loaded");
            if (Menu.Open) ShowWardrobe();
        }

        /// <summary>The slots for everyone but you, keeping those already built.</summary>
        void MakeSlots()
        {
            var old = Slots.ToDictionary(s => s.data.cid);
            Slots.Clear();
            foreach (var m in Talks.members)
            {
                if (m.cid == PlayerCid) continue;
                if (old.TryGetValue(m.cid, out var s)) s.data = m;
                else s = new Slot { data = m, spot = spots[m.cid], yaw = m.yaw };
                Slots.Add(s);
            }
        }

        /// <summary>Build the members near you (one at a time) and free those far away, twice a second.</summary>
        IEnumerator KeepMembers()
        {
            var wait = new WaitForSeconds(0.5f);
            while (true)
            {
                if (Player != null && !switching && !moving && Place == Campus)
                {
                    var p = Player.transform.position;
                    foreach (var s in Slots)
                        if (s.member != null && s != Talking && Vector3.Distance(s.spot, p) > FarM) Free(s);
                    var next = Slots.Where(s => s.member == null && !s.building && !s.failed && Vector3.Distance(s.spot, p) < NearM)
                        .OrderBy(s => Vector3.Distance(s.spot, p)).FirstOrDefault();
                    if (next != null) yield return Build(next);
                }
                yield return wait;
            }
        }

        /// <summary>Her, in her uniform and her standing motion, at her spot.</summary>
        IEnumerator Build(Slot s)
        {
            s.building = true;
            var idle = s.data.idle;
            if (!idles.ContainsKey(idle))
            {
                AssetBundle motion = null;
                yield return BundleStore.LoadGroup(idle, b => motion = b);
                idles[idle] = CampusMember.Clip(motion, idle.Replace("mot_", "m_") + "@l");
            }
            var clip = idles[idle] ?? idles[Standing];
            var costume = CostumeOf(s.data.cid);
            GameObject go = null;
            yield return Spawn(costume, g => go = g);
            // (a change of who you walk as under way: whether she's still someone to meet is known after it)
            while (switching) yield return null;
            s.building = false;
            if (go != null && (moving || Place != Campus))
            {
                // (she went into a room meanwhile: the members went with the campus)
                Destroy(go);
                StartCoroutine(ReleaseLater(costume));
                yield break;
            }
            if (go == null)
            {
                Debug.LogWarning($"[campus] {s.data.name}: {costume} didn't load; not tried again");
                s.failed = true;
                BundleStore.Release(costume);
                yield break;
            }
            if (!Slots.Contains(s))
            {
                // (she's who you walk as now)
                Destroy(go);
                StartCoroutine(ReleaseLater(costume));
                yield break;
            }
            var m = go.AddComponent<CampusMember>();
            try
            {
                if (enableLivingCampus) m.Init(costume, clip, breathing, walkStride, null, moves: true);
                else m.Init(costume, clip, breathing, null, null, moves: false);
            }
            catch (System.Exception e)
            {
                Debug.LogWarning($"[campus] {s.data.name}: {costume} can't be set up ({e.Message}); not tried again");
                s.failed = true;
                Destroy(go);
                StartCoroutine(ReleaseLater(costume));
                yield break;
            }
            m.PlaceAt(enableLivingCampus ? Floor(s.spot) : s.spot, enableLivingCampus ? s.yaw : s.data.yaw);
            go.name = s.data.name;
            s.member = m;
            Members.Add(m);
            if (hiddenMembers.Contains(s.data.cid)) HideMember(m);
            Debug.Log($"[campus] built {s.data.name} at {s.spot:F1}");
        }

        void Free(Slot s)
        {
            Debug.Log($"[campus] freed {s.data.name}");
            Living?.OnMemberFreed(s);
            Members.Remove(s.member);
            Destroy(s.member.gameObject);
            s.member = null;
            if (Near == s) Near = null;
            StartCoroutine(ReleaseLater(CostumeOf(s.data.cid)));
        }

        /// <summary>Her costume's bundles unloaded once her model's gone (Destroy waits for the frame's end).</summary>
        static IEnumerator ReleaseLater(string costume)
        {
            yield return null;
            yield return null;
            BundleStore.Release(costume);
        }

        /// <summary>The standing motion's additive breathing layer, for anyone built elsewhere (the minigames' cast).</summary>
        public AnimationClip Breathing => breathing;

        /// <summary>Out of a minigame, back to where its disc stands (its place's parent).</summary>
        public void LeaveGame()
        {
            if (Game == null || Busy) return;
            StartCoroutine(GoTo(CampusPlaces.Of(Place)?.parent ?? Campus, throughDoor: true));
        }

        /// <summary>A costume's prefab, made (its bundles loaded: release them with BundleStore.Release when it's gone).</summary>
        public IEnumerator Spawn(string costume, System.Action<GameObject> done)
        {
            AssetBundle b = null;
            yield return BundleStore.LoadGroup(costume, x => b = x);
            var prefab = b == null ? null : b.GetAllAssetNames().Select(n => b.LoadAsset<GameObject>(n)).FirstOrDefault(g => g != null);
            var go = prefab == null ? null : Keep(Instantiate(prefab));
            // no AnimationEvents: the motions' Dispatch (the standing motion's every 0.33 s) goes to the game's own
            // script, which loads missing, so each one only logged "has no receiver!" as an error, and one landing in a
            // test's teardown (where ignoreFailingMessages no longer applies) failed it now and then (#24). From the
            // moment she's made, before CampusMember takes her Animator over
            if (go != null) foreach (var a in go.GetComponentsInChildren<Animator>(true)) a.fireEvents = false;
            done(go);
        }

        /// <summary>
        /// Into the walk's own scene: what's made while a place's scene is the active one (for its lighting) would
        /// otherwise be unloaded with it.
        /// </summary>
        GameObject Keep(GameObject go)
        {
            if (go != null && go.transform.parent == null) SceneManager.MoveGameObjectToScene(go, gameObject.scene);
            return go;
        }

        /// <summary>The character of a costume, 3d_costume_&lt;series&gt;&lt;cid&gt;&lt;nn&gt; (wardrobe.ts characterOf), or 0 for another name.</summary>
        public static int CharacterOf(string costume) =>
            costume.Length >= "3d_costume_".Length + 8 && int.TryParse(costume.Substring("3d_costume_".Length + 4, 4), out var cid) ? cid : 0;

        /// <summary>The campus costume of a member: series 1006 (src/campus/npcs.ts campusCostume).</summary>
        public static string CostumeOf(int cid) => $"3d_costume_1006{cid}{(cid == 1021 || cid == 1032 ? "02" : "01")}";

        // ------------------------------------------------------------------ talking

        /// <summary>Talk to the member near you: she turns to you, the camera looks at her over your shoulder.</summary>
        public void StartTalk()
        {
            var s = Near;
            if (s == null || Talking != null || Busy || s.member == null) return;
            var talk = Talks.NextTalk(s.data);
            if (talk == null) return;
            Talking = s;
            Living?.OnPlayerStartTalk(s);
            beforeTalk ??= (Follow.pitch, Follow.distance, Follow.yaw);
            Follow.pitch = TalkView.pitch;
            Follow.distance = TalkView.distance;
            if (s == resident)
            {
                // She stays seated. Look across the table instead of turning the chair.
                Follow.speaker = s.member.Animator.GetBoneTransform(HumanBodyBones.Head);
                Follow.yaw = s.member.transform.eulerAngles.y + 180;
            }
            else
            {
                var d = s.member.transform.position - Player.transform.position;
                Follow.yaw = Mathf.Atan2(d.x, d.z) * Mathf.Rad2Deg + TalkView.turn;
            }
            Hud.ShowTalk(s.data, talk);
            Debug.Log($"[campus] talking to {s.data.name}: {CampusTalks.ReaderLink(s.data, talk)}");
        }

        /// <summary>The talk's over: the follow camera as it was (its yaw stays: behind you, facing where you looked).</summary>
        public void EndTalk()
        {
            if (Talking == null) return;
            var was = Talking;
            if (beforeTalk.HasValue)
            {
                Follow.pitch = beforeTalk.Value.pitch;
                Follow.distance = beforeTalk.Value.distance;
                if (Talking == resident) Follow.yaw = beforeTalk.Value.yaw;
            }
            Follow.speaker = null;
            Talking = null;
            beforeTalk = null;
            Hud.HideTalk();
            Living?.OnPlayerEndTalk(was);
        }

        // ------------------------------------------------------------------ who you walk as

        /// <summary>Walk as another member (a character id): she takes your place; whoever you were goes back to her spot.</summary>
        public void WalkAs(int cid)
        {
            if (state != State.Ready || Busy || Game != null || cid == PlayerCid || Talks.Of(cid) == null) return;
            StartCoroutine(SwitchTo(cid));
        }

        IEnumerator SwitchTo(int cid)
        {
            switching = true;
            EndTalk();
            Menu.Hide(); // (her list, her wardrobe, isn't the new member's)
            Near = null;
            var at = Player.transform.position;
            var yaw = Player.transform.eulerAngles.y;
            var old = playerCostume;
            var slot = Slots.Find(s => s.data.cid == cid);
            Living?.OnSlotRemoved(slot);
            if (slot?.member != null) Free(slot);
            Destroy(Player.gameObject);
            Player = null;
            StartCoroutine(ReleaseLater(old));
            playerCostume = CostumeOf(cid);
            GameObject me = null;
            yield return Spawn(playerCostume, g => me = g);
            if (me == null)
            {
                Debug.LogWarning($"[campus] {playerCostume} didn't load: back to {old}");
                playerCostume = old;
                yield return Spawn(old, g => me = g);
            }
            if (me == null)
            {
                switching = false;
                Fail($"neither {CostumeOf(cid)} nor {old} loaded");
                yield break;
            }
            try
            {
                Talks = CampusTalks.For(PlayerCid);
                MakePlayer(me, at, yaw);
                MakeSlots();
                Living?.SyncNewSlots();
                FindWardrobe();
            }
            catch (System.Exception e)
            {
                Fail($"walking as {playerCostume} failed: {e.Message}");
                yield break;
            }
            finally
            {
                switching = false;
            }
            Debug.Log($"[campus] walking as {Player.name}; talks from {Talks.source}");
        }

        // ------------------------------------------------------------------ the campus

        /// <summary>
        /// The nearest open floor to p within 8 m, at about its height (within a step): room for her to stand 0.6 m
        /// clear each way, not in a flower bed or a hedge (the browser's Ground.openSpotNear), searched in rings 0.5 m
        /// apart; else the floor under p.
        /// </summary>
        static Vector3 OpenSpot(Vector3 p)
        {
            for (float r = 0; r <= 8f; r += 0.5f)
            {
                int n = r == 0 ? 1 : Mathf.CeilToInt(2 * Mathf.PI * r / 0.5f);
                for (int k = 0; k < n; k++)
                {
                    float a = k * 2 * Mathf.PI / n;
                    var q = new Vector3(p.x + r * Mathf.Cos(a), p.y, p.z + r * Mathf.Sin(a));
                    if (!Physics.Raycast(q + Vector3.up * 0.45f, Vector3.down, out var hit, 1.35f, ~0, QueryTriggerInteraction.Ignore)) continue;
                    if (hit.normal.y < 0.7f) continue;
                    var f = hit.point;
                    if (!Physics.CheckCapsule(f + Vector3.up * 0.95f, f + Vector3.up * 1.5f, 0.6f, ~0, QueryTriggerInteraction.Ignore)
                        && !Physics.CheckCapsule(f + Vector3.up * 0.65f, f + Vector3.up * 1.5f, 0.3f, ~0, QueryTriggerInteraction.Ignore))
                        return f;
                }
            }
            return Floor(p);
        }

        /// <summary>The sky dome's renderers (Sky_Moon/sky: Sc_bg036_sky, Shader Graphs/RS_SkyDomeRepeat_MultiTex) and their shaders.</summary>
        readonly List<Renderer> sky = new List<Renderer>();
        string[] skyShaders;
        /// <summary>The stand-in's material copies (freed when the campus loads again or the walk goes).</summary>
        readonly List<Material> standIns = new List<Material>();
        /// <summary>Whether stage 38 has its sky dome.</summary>
        public bool HasSky => sky.Count > 0;
        /// <summary>Why the sky is drawn with the stand-in, or null while it has the game's own shader.</summary>
        public string SkyStandIn { get; private set; }

        static bool IsSky(Material m) => m != null && m.shader != null && m.shader.name.Contains("SkyDome");

        /// <summary>
        /// The sky with the game's shader if it can be drawn here, else the stand-in (StandInSky); each time the campus
        /// loads (it's loaded again when she comes back from a room).
        /// </summary>
        void WatchSky(Scene scene)
        {
            Application.logMessageReceived -= SkyVariantFellBack;
            FreeStandIns();
            sky.Clear();
            SkyStandIn = null;
            sky.AddRange(scene.GetRootGameObjects().SelectMany(g => g.GetComponentsInChildren<Renderer>(true))
                .Where(r => r.sharedMaterials.Any(IsSky)));
            if (sky.Count == 0) { Debug.LogWarning("[campus] no sky dome on stage 38"); return; }
            var mats = sky.SelectMany(r => r.sharedMaterials).Where(IsSky).ToList();
            skyShaders = mats.Select(m => m.shader.name).Distinct().ToArray();
            var broken = mats.FirstOrDefault(m => !m.shader.isSupported);
            if (broken != null) StandInSky($"{broken.shader.name} isn't supported here");
            else Application.logMessageReceived += SkyVariantFellBack;
        }

        /// <summary>A variant of the sky's shader that falls back to Unity's error shader says so when it's first drawn.</summary>
        void SkyVariantFellBack(string message, string stack, LogType type)
        {
            if (SkyStandIn != null || !message.Contains("Hidden/Shader Graph/FallbackError")) return;
            var shader = skyShaders.FirstOrDefault(message.Contains);
            if (shader == null) return;
            Application.logMessageReceived -= SkyVariantFellBack;
            StandInSky($"a variant of {shader} fell back to the error shader");
        }

        void FreeStandIns()
        {
            foreach (var m in standIns) Destroy(m);
            standIns.Clear();
        }

        /// <summary>
        /// The stand-in sky, for when the game's can't be drawn here, which would be Unity's magenta: URP's Unlit with the
        /// material's own first texture, on copies of the sky's materials (the bundle's stay as they are for the next
        /// load). Not the game's sky. It happens when the Metal compiler can't write its cache (a run from a Claude session
        /// before tools/warm_metal.mjs has warmed it: README, "Checking it").
        /// </summary>
        void StandInSky(string why)
        {
            SkyStandIn = why;
            var unlit = Shader.Find("Universal Render Pipeline/Unlit");
            if (unlit == null) { Debug.LogWarning($"[campus] no URP Unlit for the sky's stand-in, so it stays as it is: {why}"); return; }
            var copies = new Dictionary<Material, Material>();
            Material StandIn(Material m)
            {
                if (!IsSky(m)) return m;
                if (copies.TryGetValue(m, out var c)) return c;
                var tex = m.GetTexturePropertyNames().Select(m.GetTexture).FirstOrDefault(t => t != null);
                c = new Material(unlit) { name = m.name + " (stand-in)" };
                if (tex) c.SetTexture("_BaseMap", tex);
                c.SetColor("_BaseColor", Color.white);
                standIns.Add(c);
                return copies[m] = c;
            }
            foreach (var r in sky) r.sharedMaterials = r.sharedMaterials.Select(StandIn).ToArray();
            Debug.LogWarning($"[campus] the sky has a stand-in, URP's Unlit with its own texture, not the game's shader: {why}");
        }

        /// <summary>The floor under a point (within 1.5 m above and below), or the point.</summary>
        static Vector3 Floor(Vector3 p) =>
            Physics.Raycast(p + Vector3.up * 1.5f, Vector3.down, out var hit, 3f, ~0, QueryTriggerInteraction.Ignore) ? hit.point : p;

        void Update()
        {
            if (state != State.Ready || Player == null) return;
            // (the M4 discs are the walk's, not the venue's: out of sight while a show plays, the hall's way out on its stage)
            foreach (var d in activeDoors)
                if (d.marker && d.marker.activeSelf == Performing) d.marker.SetActive(!Performing);
            if (Performing)
            {
                // (Esc, and R and N where a show has several songs, are the session's: PerformanceSession.Update)
                // (the living campus waits for the show: members walking stop where they are, as with a menu open)
                foreach (var s in Slots) if (s.member != null) s.member.wantSpeed = 0;
                // (walking in the show's crowd: her steps, nothing else of the walk's)
                if (Performances.Walking) Steer(true);
                else Player.wantSpeed = 0;
                return;
            }
            var room = CampusRooms.Of(Place);
            bool mine = room != null && room.OwnedBy(PlayerCid);
            bool free = Talking == null && !Hud.MenuOpen && !Hud.MapOpen;
            if (Menu.Open)
            {
                Menu.Keys();
                Player.wantSpeed = 0;
                foreach (var s in Slots) if (s.member != null) s.member.wantSpeed = 0;
                return;
            }
            if (free && KeyDown(KeyCode.P)) { ShowPlaces(); return; }
            // (in a minigame, it takes the keys)
            if (Game != null) { Player.wantSpeed = 0; return; }
            if (free && KeyDown(KeyCode.T)) { ShowSeasons(); return; }
            if (free && Place == Campus && enableLivingCampus && KeyDown(KeyCode.K)) { ShowClock(); return; }
            if (free && KeyDown(KeyCode.E) && Interact()) return;
            if (free && mine && Input.GetKeyDown(KeyCode.F)) { ShowWardrobe(); return; }
            if (free && Place == Campus && Crowd != null && Crowd.Available && KeyDown(KeyCode.B))
            {
                Crowd.ToggleUserEnabled();
                return;
            }
            // who's near enough to talk to, a few times a second (as the browser's onTick)
            nearCheck -= Time.deltaTime;
            if (nearCheck <= 0)
            {
                nearCheck = 0.15f;
                Near = null;
                float best = TalkDistance;
                foreach (var s in Slots)
                {
                    if (s.member == null) continue;
                    float d = Vector3.Distance(s.member.transform.position, Player.transform.position);
                    if (d < best) (Near, best) = (s, d);
                }
                if (resident?.member != null && Flat(resident.spot, Player.transform.position) < best)
                    Near = resident;
            }
            if (enableLivingCampus && Place == Campus && Living != null)
            {
                Living.Tick(Time.deltaTime);
            }
            else
            {
                // the one you talk to turns to you; the others back to where they face
                foreach (var s in Slots)
                {
                    if (s.member == null) continue;
                    s.member.wantSpeed = 0;
                    var d = Player.transform.position - s.member.transform.position;
                    s.member.wantYaw = s == Talking ? Mathf.Atan2(d.x, d.z) * Mathf.Rad2Deg : s.data.yaw;
                }
            }
            Steer(Talking == null && !Hud.MenuOpen);
        }

        /// <summary>Her steps from the keys (or a test's stick), relative to the camera; standing still unless she may move.</summary>
        void Steer(bool free)
        {
            Vector2 push;
            bool runs;
            if (VirtualStick is Vector2 v) { push = v; runs = VirtualRun; }
            else
            {
                push = new Vector2(
                    (Input.GetKey(KeyCode.D) || Input.GetKey(KeyCode.RightArrow) ? 1 : 0) - (Input.GetKey(KeyCode.A) || Input.GetKey(KeyCode.LeftArrow) ? 1 : 0),
                    (Input.GetKey(KeyCode.W) || Input.GetKey(KeyCode.UpArrow) ? 1 : 0) - (Input.GetKey(KeyCode.S) || Input.GetKey(KeyCode.DownArrow) ? 1 : 0));
                runs = !(Input.GetKey(KeyCode.LeftShift) || Input.GetKey(KeyCode.RightShift));
            }
            // (standing still while talking or choosing who to walk as)
            if (push.sqrMagnitude > 0.0025f && free)
            {
                push = Vector2.ClampMagnitude(push, 1);
                Player.wantYaw = Follow.yaw + Mathf.Atan2(push.x, push.y) * Mathf.Rad2Deg;
                Player.wantSpeed = runs && Player.HasRun ? Player.RunSpeed : Player.WalkSpeed * push.magnitude;
            }
            else Player.wantSpeed = 0;
        }

        /// <summary>Everything it made goes with it: her, the members, the colliders, the menu, the place's scene.</summary>
        void OnDestroy()
        {
            if (Performing) Performances.Leave();
            if (Game != null) Game.Cleanup();
            Application.logMessageReceived -= SkyVariantFellBack;
            FreeStandIns();
            ClearDoors();
            if (Crowd != null)
            {
                Destroy(Crowd.gameObject);
                Crowd = null;
            }
            NavMesh?.Dispose();
            if (Player != null) Destroy(Player.gameObject);
            foreach (var s in Slots) if (s.member != null) Destroy(s.member.gameObject);
            foreach (var c in new[] { campusCollider, roomCollider })
                if (c != null)
                {
                    foreach (var mc in c.GetComponentsInChildren<MeshCollider>(true)) Destroy(mc.sharedMesh);
                    Destroy(c);
                }
            CampusHallway.Forget();
            Menu?.Destroy();
            if (PlaceScene.IsValid() && PlaceScene.isLoaded) SceneManager.UnloadSceneAsync(PlaceScene);
        }

        void Fail(string why)
        {
            state = State.Failed;
            Debug.LogError("[campus] " + why);
        }

        // ------------------------------------------------------------------ performances (IPerformanceHost)

        readonly HashSet<int> hiddenMembers = new HashSet<int>();
        readonly List<Renderer> hiddenRenderers = new List<Renderer>();
        /// <summary>The members hidden for a show (character ids): their walking copies, and any built while it plays.</summary>
        public IReadOnlyCollection<int> HiddenMembers => hiddenMembers;

        void HideMember(CampusMember m) => PerformanceSession.HideRenderers(m.transform, hiddenRenderers);

        Camera IPerformanceHost.Camera => Follow != null ? Follow.GetComponent<Camera>() : null;
        bool IPerformanceHost.FollowEnabled
        {
            get => Follow != null && Follow.enabled;
            set { if (Follow != null) Follow.enabled = value; }
        }
        bool IPerformanceHost.Held
        {
            get => Player != null && Player.held;
            set { if (Player != null) Player.held = value; }
        }
        void IPerformanceHost.StandStill() { if (Player != null) Player.StandStill(); }
        Transform IPerformanceHost.Player => Player != null ? Player.transform : null;
        string IPerformanceHost.Place => Place;
        // (Here's guard, and the HUD's character menu or whole map, as Interact refuses)
        bool IPerformanceHost.Blocked => Taken || (Hud != null && (Hud.MenuOpen || Hud.MapOpen));
        bool IPerformanceHost.PointerOnUi() => Hud != null && Hud.PointerOnUi();
        bool IPerformanceHost.KeyDown(KeyCode key) => KeyDown(key);
        WalkPose IPerformanceHost.Pose
        {
            get => Player == null ? default : new WalkPose
            {
                At = Player.transform.position, Yaw = Player.transform.eulerAngles.y,
                ViewYaw = Follow != null ? Follow.yaw : 0, ViewPitch = Follow != null ? Follow.pitch : 0,
                ViewDistance = Follow != null ? Follow.distance : 0,
            };
            set
            {
                if (Player == null) return;
                Player.StandStill();
                Player.PlaceAt(value.At, value.Yaw);
                if (Follow == null) return;
                Follow.yaw = value.ViewYaw;
                Follow.pitch = value.ViewPitch;
                Follow.distance = value.ViewDistance;
            }
        }
        string IPerformanceHost.Outfit => playerCostume;
        void IPerformanceHost.Wear(string costume) { if (isActiveAndEnabled) StartCoroutine(Wear(costume)); }

        void IPerformanceHost.HideMembers(IReadOnlyCollection<int> members)
        {
            hiddenMembers.UnionWith(members);
            foreach (var s in Slots) if (s.member != null && hiddenMembers.Contains(s.data.cid)) HideMember(s.member);
        }

        void IPerformanceHost.ShowMembers()
        {
            PerformanceSession.ShowRenderers(hiddenRenderers);
            hiddenMembers.Clear();
        }

        void IPerformanceHost.SetCrowd(bool performing)
        {
            if (Crowd != null) Crowd.SetPerformanceActive(performing);
        }

        void IPerformanceHost.ShowPicker(string title, IList<CampusMenu.Item> items) => Menu?.Show(title, items);
        void IPerformanceHost.HidePicker() => Menu?.Hide();
    }
}
