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
    /// Places (M3): the campus or one of the members' rooms (CampusRooms), one at a time: going into a room unloads the
    /// campus's scene and the bundles only it uses (and frees the members), and coming out unloads the room. The way in
    /// (the user's pick, 2026-12-23; not from the game, docs/data-not-from-the-dump.md): a marker on the floor just
    /// inside the main gate, where you start; by it, E takes her into her own room. The room's door, on its left wall,
    /// takes her back to the marker. P opens the list of every place. In her own room she can open her wardrobe by it
    /// (E): every exported costume of hers (hasu-web-reader's public/data/live_costumes.json, named as the character
    /// viewer's Outfit list names them), and she walks on in the one picked. F opens it anywhere in her room.
    ///
    /// Space: the browser's stage space is glTF's (x mirrored), so a point (x, y, z) there is (−x, y, z) here and a
    /// facing of `yaw` degrees there is −yaw here.
    /// </summary>
    public class CampusBootstrap : MonoBehaviour
    {
        public string playerCostume = "3d_costume_1006103101";
        /// <summary>Where you start: on the road in from the main gate, beside its hedge, facing the school (CampusGame.tsx START).</summary>
        public Vector3 start = new Vector3(-4f, -1.22f, 30f);
        public float startYaw = 180f;
        public bool spawnMembers = true;

        public enum State { Loading, Ready, Failed }
        public State state = State.Loading;
        public CampusMember Player { get; private set; }
        /// <summary>The members built now (those near you).</summary>
        public readonly List<CampusMember> Members = new List<CampusMember>();
        public FollowCamera Follow { get; private set; }
        public CampusHud Hud { get; private set; }
        public FieldStage Stage { get; private set; }
        public HikariStage Hikari { get; private set; }
        public HikariPerformance Performance { get; private set; }
        public bool Performing => Performance != null && Performance.IsRunning;
        public bool hikariSilent;
        public string hikariAudioOverride;
        public HikariPerformance.CueConfig? hikariCues;
        FieldStage.Set savedSet;
        public System.Func<KeyCode, bool> KeyDown = Input.GetKeyDown;
        bool AtStage => Stage != null && !Stage.Moving && Near == null && Stage.InReach(Player.transform.position);
        bool AtHikari => Place == Campus && Hikari != null && !Performing && Near == null && Hikari.InReach(Player.transform.position);
        public CampusTalks Talks { get; private set; }
        public CampusMap Map { get; private set; }

        /// <summary>A member to meet: her data, where she stands (the open floor nearest her spot), and her model once built.</summary>
        public class Slot
        {
            public CampusTalks.Member data;
            public Vector3 spot;
            public CampusMember member;
            public bool building;
            string talkLabel;
            /// <summary>The prompt button's words for talking to her.</summary>
            public string TalkLabel => talkLabel ??= $"Talk to {data.name}";
            /// <summary>Her costume didn't load or set up: she isn't tried again.</summary>
            public bool failed;
        }
        /// <summary>Everyone but you.</summary>
        public readonly List<Slot> Slots = new List<Slot>();
        /// <summary>The one near enough to talk to (the nearest), and the one being talked to.</summary>
        public Slot Near { get; private set; }
        public Slot Talking { get; private set; }
        /// <summary>Loading, changing who you walk as, going to another place or changing clothes.</summary>
        public bool Busy => state == State.Loading || switching || moving;
        public int PlayerCid => CharacterOf(playerCostume);
        public CampusMenu Menu { get; private set; }
        /// <summary>Where she is: "38" (the campus) or a room's id.</summary>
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
        /// <summary>Where the marker into her room stands on the campus.</summary>
        public Vector3 MarkerAt => markerAt;
        /// <summary>Whether she's by the marker (on the campus, with a room of her own) or by a room's door.</summary>
        public bool AtMarker => Place == Campus && MyRoom != null && Flat(Player.transform.position, markerAt) < MarkerReach;
        public bool AtDoor => Place != Campus && Flat(Player.transform.position, RoomDoor) < DoorReach;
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
        (float pitch, float distance)? beforeTalk;
        PerformanceSnapshot perfSnapshot;
        bool switching, moving;
        float nearCheck;

        /// <summary>The campus's place id (stage 38).</summary>
        public const string Campus = "38";
        /// <summary>
        /// The way into her room: a marker near here (the open floor nearest it), just inside the main gate beside where
        /// you start, and how near it she goes in (m). Composed, not the game's (docs/data-not-from-the-dump.md).
        /// </summary>
        static readonly Vector3 MarkerNear = new Vector3(-5.5f, -1.22f, 28.5f);
        const float MarkerReach = 0.9f;
        /// <summary>
        /// The rooms' door (all eleven share one shell): in the left wall (x 1.64), its opening z 0 to 1 m, onto a short
        /// passage (our exports' room/back_wall); how near its middle she goes out (m).
        /// </summary>
        public static readonly Vector3 RoomDoor = new Vector3(1.4f, 0f, 0.5f);
        const float DoorReach = 0.8f;

        GameObject campusCollider, roomCollider, marker;
        Vector3 markerAt;
        Vector3 returnAt;
        float returnYaw;
        JObject catalog;

        IEnumerator Start()
        {
            Hud = gameObject.AddComponent<CampusHud>();
            Hud.boot = this;
            yield return LoadPlace(Campus);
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
            Menu = new CampusMenu(cam);
            markerAt = OpenSpot(MarkerNear);
            marker = Keep(MakeMarker(markerAt));

            MakeSlots();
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

        /// <summary>Load a place's scene (its lighting and render settings the active ones) and its collider.</summary>
        IEnumerator LoadPlace(string id)
        {
            AssetBundle stage = null;
            yield return BundleStore.LoadGroup($"3d_stage_{id}", b => stage = b);
            if (stage == null) { Fail($"stage {id} didn't load"); yield break; }
            var path = stage.GetAllScenePaths()[0];
            var op = SceneManager.LoadSceneAsync(path, LoadSceneMode.Additive);
            while (!op.isDone) yield return null;
            var scene = SceneManager.GetSceneByPath(path);
            SceneManager.SetActiveScene(scene);
            foreach (var c in scene.GetRootGameObjects().SelectMany(r => r.GetComponentsInChildren<Camera>(true))) c.gameObject.SetActive(false);
            string report = null;
            if (id == Campus)
            {
                if (campusCollider == null) campusCollider = Keep(CampusColliders.Load(id, false, out report));
                else campusCollider.SetActive(true);
                if (campusCollider == null) { Fail(report); yield break; }
                WatchSky(scene);
                yield return FieldStage.Load(savedSet, s => Stage = s);
                yield return HikariStage.Load(s => Hikari = s);
            }
            else if ((roomCollider = Keep(CampusColliders.Load(id, true, out report))) == null) { Fail(report); yield break; }
            if (report != null) Debug.Log("[campus] " + report);
            PlaceScene = scene;
            Place = id;
        }

        /// <summary>Unload the place she's in: its scene, the bundles only it uses, its collider (the campus's is kept, off).</summary>
        IEnumerator UnloadPlace()
        {
            bool releaseStage = Stage != null;
            bool releaseHikari = Hikari != null;
            if (releaseStage) savedSet = Stage.Current;
            var op = SceneManager.UnloadSceneAsync(PlaceScene);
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
            BundleStore.Release($"3d_stage_{Place}");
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
        /// Go to a place: a room ("06"…) or back to the campus ("38"). In a room she stands where the member stands in
        /// its With×MEETS streams (the origin, facing the stream's camera), seen from the camera's side; back on the
        /// campus she's where she left it.
        /// </summary>
        public IEnumerator GoTo(string id)
        {
            if (Busy || state != State.Ready || id == Place || (id != Campus && CampusRooms.Of(id) == null)) yield break;
            moving = true;
            state = State.Loading;
            StopPerformance(HikariPerformance.EndReason.Aborted);
            Menu.Hide();
            EndTalk();
            Near = null;
            Player.held = true;
            Player.wantSpeed = 0;
            if (Place == Campus)
            {
                returnAt = Player.transform.position;
                returnYaw = Player.transform.eulerAngles.y;
                // the members go with the campus (KeepMembers builds them again when she's back)
                foreach (var s in Slots) if (s.member != null) Free(s);
                yield return null;
                yield return null;
            }
            float t0 = Time.realtimeSinceStartup;
            yield return UnloadPlace();
            yield return LoadPlace(id);
            if (state == State.Failed) { moving = false; yield break; }
            Follow.castMask = id == Campus ? ~(1 << CampusColliders.CameraLayer) : 1 << CampusColliders.CameraLayer;
            marker.SetActive(id == Campus);
            if (id == Campus) { Player.PlaceAt(returnAt, returnYaw); Follow.yaw = returnYaw; }
            else { Player.PlaceAt(Floor(Vector3.zero), 0); Follow.yaw = 180; Follow.pitch = 10; }
            var room = CampusRooms.Of(id);
            FindWardrobe();
            Player.held = false;
            state = State.Ready;
            moving = false;
            Debug.Log($"[campus] at {(room != null ? room.ja : "the campus")} after {Time.realtimeSinceStartup - t0:F1} s: " +
                $"{BundleStore.LoadedCount} bundles loaded{(WardrobeBounds is Bounds w ? $", wardrobe at {w.center:F2}" : "")}");
        }

        /// <summary>
        /// The marker into her room: a flat disc on the floor in the site's pink (docs/ui.md), 0.9 m across. Composed, not
        /// the game's: stage 38 has no dorm and no door to one.
        /// </summary>
        static GameObject MakeMarker(Vector3 at)
        {
            var go = GameObject.CreatePrimitive(PrimitiveType.Cylinder);
            go.name = "Room marker";
            Destroy(go.GetComponent<Collider>());
            go.transform.position = at + Vector3.up * 0.01f;
            go.transform.localScale = new Vector3(0.9f, 0.01f, 0.9f);
            var m = new Material(Shader.Find("Universal Render Pipeline/Unlit"));
            m.SetColor("_BaseColor", new Color(1f, 0.31f, 0.63f));
            go.GetComponent<Renderer>().sharedMaterial = m;
            return go;
        }

        /// <summary>What E, or the HUD's prompt button, does where she is.</summary>
        public enum Act { None, Talk, Curtain, Hikari, IntoRoom, OutToCampus, Wardrobe }

        /// <summary>
        /// What E does here, the one place that decides it for the key, the button's words (Prompt) and its click
        /// (Interact): talking to the member near her first (as the browser's CampusGame.tsx), then the field stage's
        /// curtain, the outdoor theater's performance, the gate marker into her room, a room's door back to the campus,
        /// her wardrobe in her own room.
        /// </summary>
        public Act Here =>
            Busy || state != State.Ready || Player == null || Performing || Talking != null || (Menu != null && Menu.Open) ? Act.None :
            Near != null && Near.member != null ? Act.Talk :
            AtStage ? Act.Curtain :
            AtHikari ? Act.Hikari :
            AtMarker ? Act.IntoRoom :
            AtDoor ? Act.OutToCampus :
            AtWardrobe && MyRoom?.id == Place ? Act.Wardrobe : Act.None;

        /// <summary>The prompt button's words for what E does here (CampusHud), or null where it does nothing.</summary>
        public string Prompt
        {
            get
            {
                switch (Here)
                {
                    case Act.Talk: return Near.TalkLabel;
                    case Act.Curtain: return Stage.Prompt;
                    case Act.Hikari: return Hikari.Prompt;
                    case Act.IntoRoom: return MyRoom.GoLabel;
                    case Act.OutToCampus: return "Back to the campus";
                    case Act.Wardrobe: return "Open the wardrobe";
                    default: return null;
                }
            }
        }

        /// <summary>Do what E does here (the key and the HUD's button). True if it did something.</summary>
        public bool Interact()
        {
            switch (Here)
            {
                case Act.Talk: StartTalk(); return true;
                case Act.Curtain: Stage.Cycle(); return true;
                case Act.Hikari: StartPerformance(); return true;
                case Act.IntoRoom: StartCoroutine(GoTo(MyRoom.id)); return true;
                case Act.OutToCampus:
                    returnAt = markerAt;
                    returnYaw = startYaw;
                    StartCoroutine(GoTo(Campus));
                    return true;
                case Act.Wardrobe: ShowWardrobe(); return true;
                default: return false;
            }
        }

        /// <summary>Her wardrobe, in her own room where it has one.</summary>
        void FindWardrobe()
        {
            var room = CampusRooms.Of(Place);
            WardrobeBounds = room != null && room.cid == PlayerCid ? CampusRooms.Wardrobe(room, PlaceScene) : null;
        }

        /// <summary>The places: the campus and every room.</summary>
        public void ShowPlaces()
        {
            if (Performing) return;
            var items = new List<CampusMenu.Item>
            {
                new CampusMenu.Item { label = "Campus", sub = "学校前2512", on = Place == Campus, pick = () => StartCoroutine(GoTo(Campus)) },
            };
            foreach (var r in CampusRooms.All)
                items.Add(new CampusMenu.Item { label = r.en, sub = r.ja, on = Place == r.id, pick = () => StartCoroutine(GoTo(r.id)) });
            Menu.Show("Places", items);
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
            if (Performing) return;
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
                    sub = ((string)series?["ja"] ?? (string)c["nameJa"]) + (hair != usualHair ? $"  ·  Hair {hair}" : ""),
                    on = id == playerCostume,
                    pick = () => StartCoroutine(Wear(id)),
                });
            }
            Menu.Show($"Wardrobe  ·  {items.Count} outfits", items);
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
                else s = new Slot { data = m, spot = spots[m.cid] };
                Slots.Add(s);
            }
        }

        /// <summary>Build the members near you (one at a time) and free those far away, twice a second.</summary>
        IEnumerator KeepMembers()
        {
            var wait = new WaitForSeconds(0.5f);
            while (true)
            {
                if (Player != null && !switching && !moving && !Performing && Place == Campus)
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
                m.Init(costume, clip, breathing, null, null, moves: false);
            }
            catch (System.Exception e)
            {
                Debug.LogWarning($"[campus] {s.data.name}: {costume} can't be set up ({e.Message}); not tried again");
                s.failed = true;
                Destroy(go);
                StartCoroutine(ReleaseLater(costume));
                yield break;
            }
            m.PlaceAt(s.spot, s.data.yaw);
            go.name = s.data.name;
            s.member = m;
            Members.Add(m);
            Debug.Log($"[campus] built {s.data.name} at {s.spot:F1}");
        }

        void Free(Slot s)
        {
            Debug.Log($"[campus] freed {s.data.name}");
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

        /// <summary>A costume's prefab, made (its bundles loaded: release them with BundleStore.Release when it's gone).</summary>
        IEnumerator Spawn(string costume, System.Action<GameObject> done)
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
            if (s == null || Talking != null || Busy || Performing || s.member == null) return;
            var talk = Talks.NextTalk(s.data);
            if (talk == null) return;
            Talking = s;
            beforeTalk ??= (Follow.pitch, Follow.distance);
            var d = s.member.transform.position - Player.transform.position;
            Follow.yaw = Mathf.Atan2(d.x, d.z) * Mathf.Rad2Deg + TalkView.turn;
            Follow.pitch = TalkView.pitch;
            Follow.distance = TalkView.distance;
            Hud.ShowTalk(s.data, talk);
            Debug.Log($"[campus] talking to {s.data.name}: {CampusTalks.ReaderLink(s.data, talk)}");
        }

        /// <summary>The talk's over: the follow camera as it was (its yaw stays: behind you, facing where you looked).</summary>
        public void EndTalk()
        {
            if (Talking == null) return;
            Talking = null;
            if (beforeTalk.HasValue) (Follow.pitch, Follow.distance) = beforeTalk.Value;
            beforeTalk = null;
            Hud.HideTalk();
        }

        // ------------------------------------------------------------------ hikari performance

        struct PerformanceSnapshot
        {
            public bool valid;
            public bool followEnabled;
            public float followYaw, followPitch, followDistance;
            public int followCastMask;
            public Vector3 camPos;
            public Quaternion camRot;
            public float camFov;
            public Vector3 playerPos;
            public float playerYaw;
            public bool playerHeld;
            public string costume;
        }

        /// <summary>Start the Hikari no Naka de Hana Saite spectator performance at the outdoor theater.</summary>
        public bool StartPerformance()
        {
            if (Busy || state != State.Ready || Place != Campus || Player == null || Hikari == null || Performing || Talking != null)
                return false;
            var cam = Camera.main;
            if (cam == null || Follow == null) return false;

            Menu?.Hide();
            if (Hud != null)
            {
                if (Hud.MenuOpen) Hud.ToggleMenu();
                if (Hud.MapOpen) Hud.ToggleMap();
            }

            perfSnapshot = new PerformanceSnapshot
            {
                valid = true,
                followEnabled = Follow.enabled,
                followYaw = Follow.yaw,
                followPitch = Follow.pitch,
                followDistance = Follow.distance,
                followCastMask = Follow.castMask,
                camPos = cam.transform.position,
                camRot = cam.transform.rotation,
                camFov = cam.fieldOfView,
                playerPos = Player.transform.position,
                playerYaw = Player.transform.eulerAngles.y,
                playerHeld = Player.held,
                costume = playerCostume,
            };

            Player.held = true;
            Player.wantSpeed = 0;
            Follow.enabled = false;

            if (Performance == null) Performance = gameObject.AddComponent<HikariPerformance>();
            var audioPath = HikariPerformance.ResolveAudioPath(hikariSilent, hikariAudioOverride);
            Performance.Begin(Hikari, cam, audioPath, hikariCues, reason => StopPerformance(reason));
            return Performing;
        }

        /// <summary>Stop the outdoor theater performance and restore camera, walk position, outfit and stage lights. Idempotent.</summary>
        public void StopPerformance(HikariPerformance.EndReason reason = HikariPerformance.EndReason.UserExit)
        {
            if (!perfSnapshot.valid && (Performance == null || !Performance.IsRunning)) return;
            var snap = perfSnapshot;
            perfSnapshot.valid = false;

            Performance?.StopShow(reason);
            if (Hikari != null) Hikari.RestoreRestingVisuals();

            if (!snap.valid) return;
            var cam = Camera.main;
            if (cam != null)
            {
                cam.fieldOfView = snap.camFov;
                cam.transform.SetPositionAndRotation(snap.camPos, snap.camRot);
            }
            if (Follow != null)
            {
                Follow.yaw = snap.followYaw;
                Follow.pitch = snap.followPitch;
                Follow.distance = snap.followDistance;
                Follow.castMask = snap.followCastMask;
                Follow.enabled = snap.followEnabled;
            }
            if (Player != null)
            {
                Player.PlaceAt(snap.playerPos, snap.playerYaw);
                Player.wantSpeed = 0;
                Player.held = snap.playerHeld;
            }
            if (!string.IsNullOrEmpty(snap.costume)) playerCostume = snap.costume;
        }

        // ------------------------------------------------------------------ who you walk as

        /// <summary>Walk as another member (a character id): she takes your place; whoever you were goes back to her spot.</summary>
        public void WalkAs(int cid)
        {
            if (state != State.Ready || Busy || cid == PlayerCid || Talks.Of(cid) == null) return;
            StartCoroutine(SwitchTo(cid));
        }

        IEnumerator SwitchTo(int cid)
        {
            switching = true;
            StopPerformance(HikariPerformance.EndReason.Aborted);
            EndTalk();
            Near = null;
            var at = Player.transform.position;
            var yaw = Player.transform.eulerAngles.y;
            var old = playerCostume;
            var slot = Slots.Find(s => s.data.cid == cid);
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
        /// before one Terminal.app run has warmed it: README, "Checking it").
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
            if (Performing)
            {
                Player.wantSpeed = 0;
                if (KeyDown(KeyCode.Escape)) StopPerformance(HikariPerformance.EndReason.UserExit);
                return;
            }
            var room = CampusRooms.Of(Place);
            bool mine = room != null && room.cid == PlayerCid;
            bool free = Talking == null && !Hud.MenuOpen && !Hud.MapOpen;
            if (Menu.Open)
            {
                Menu.Keys();
                Player.wantSpeed = 0;
                return;
            }
            if (free && Input.GetKeyDown(KeyCode.P)) { ShowPlaces(); return; }
            if (free && KeyDown(KeyCode.E) && Interact()) return;
            if (free && mine && Input.GetKeyDown(KeyCode.F)) { ShowWardrobe(); return; }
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
            }
            // the one you talk to turns to you; the others back to where they face
            foreach (var s in Slots)
            {
                if (s.member == null) continue;
                s.member.wantSpeed = 0;
                var d = Player.transform.position - s.member.transform.position;
                s.member.wantYaw = s == Talking ? Mathf.Atan2(d.x, d.z) * Mathf.Rad2Deg : s.data.yaw;
            }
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
            if (push.sqrMagnitude > 0.0025f && Talking == null && !Hud.MenuOpen)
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
            StopPerformance(HikariPerformance.EndReason.Aborted);
            Application.logMessageReceived -= SkyVariantFellBack;
            FreeStandIns();
            if (Player != null) Destroy(Player.gameObject);
            foreach (var s in Slots) if (s.member != null) Destroy(s.member.gameObject);
            if (marker != null)
            {
                Destroy(marker.GetComponent<Renderer>().sharedMaterial);
                Destroy(marker);
            }
            foreach (var c in new[] { campusCollider, roomCollider })
                if (c != null)
                {
                    foreach (var mc in c.GetComponentsInChildren<MeshCollider>(true)) Destroy(mc.sharedMesh);
                    Destroy(c);
                }
            Menu?.Destroy();
            if (PlaceScene.IsValid() && PlaceScene.isLoaded) SceneManager.UnloadSceneAsync(PlaceScene);
        }

        void Fail(string why)
        {
            state = State.Failed;
            Debug.LogError("[campus] " + why);
        }
    }
}
