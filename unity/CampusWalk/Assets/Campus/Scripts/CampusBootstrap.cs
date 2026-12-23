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
    /// in her winter uniform with loafers by default), and The Buds' members standing where the browser's version puts
    /// them (public/data/campus/npcs.json). WASD or the arrow keys move her relative to the camera, Shift walks (keys
    /// run), a mouse drag turns the view, the wheel zooms.
    ///
    /// Places (M3): the campus or one of the members' rooms (CampusRooms), one at a time: going into a room unloads the
    /// campus's scene and the bundles only it uses (and hides the members), and coming out unloads the room. M opens the
    /// list of places (for now: the way in from the campus, a door or marker, is still to be settled). In her own room
    /// she can open her wardrobe by it (E): every exported costume of hers (public/data/live_costumes.json, named as the
    /// character viewer's Outfit list names them), and she walks on in the one picked. F opens it anywhere in her room
    /// while the rooms without a named wardrobe have none.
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
        public readonly List<CampusMember> Members = new List<CampusMember>();
        public FollowCamera Follow { get; private set; }
        public CampusMenu Menu { get; private set; }
        /// <summary>Where she is: "38" (the campus) or a room's id.</summary>
        public string Place { get; private set; }
        /// <summary>The scene of the place she's in.</summary>
        public Scene PlaceScene { get; private set; }
        /// <summary>Her wardrobe's bounds, in her own room where it has one.</summary>
        public Bounds? WardrobeBounds { get; private set; }
        /// <summary>Whether she's near enough her wardrobe to open it.</summary>
        public bool AtWardrobe => WardrobeBounds is Bounds w && Mathf.Sqrt(w.SqrDistance(new Vector3(Player.transform.position.x, w.center.y, Player.transform.position.z))) < WardrobeReach;
        /// <summary>The member she is (the costume id's character).</summary>
        public int Cid => int.Parse(playerCostume.Substring("3d_costume_".Length + 4, 4));
        public bool Busy { get; private set; }

        /// <summary>Movement asked for by a test instead of the keys (x right, y forward, 0-1), and whether it runs.</summary>
        public static Vector2? VirtualStick;
        public static bool VirtualRun;

        const string Standing = "mot_00_00010"; // 通常立ち
        const string Campus = "38";
        /// <summary>How near her wardrobe she opens it (m, from its footprint).</summary>
        const float WardrobeReach = 0.8f;

        AnimationClip idle, breathing;
        CampusMember.Stride walkStride;
        CampusMember.Stride? runStride;
        GameObject campusCollider, roomCollider;
        Vector3 returnAt;
        float returnYaw;
        JObject catalog;

        IEnumerator Start()
        {
            yield return LoadPlace(Campus);
            if (state == State.Failed) yield break;

            // the gaits and the standing motion
            AssetBundle standing = null, walkB = null, runB = null;
            yield return BundleStore.LoadGroup(Standing, b => standing = b);
            yield return BundleStore.LoadGroup(CampusMember.Walk.motion, b => walkB = b);
            yield return BundleStore.LoadGroup(CampusMember.Run.motion, b => runB = b);
            idle = CampusMember.Clip(standing, "m_00_00010@l");
            breathing = CampusMember.Clip(standing, "m_breathing@l");
            var walkClip = CampusMember.Clip(walkB, CampusMember.Walk.clip);
            var runClip = CampusMember.Clip(runB, CampusMember.Run.clip);
            if (idle == null || walkClip == null) { Fail("the standing motion or the walk didn't load"); yield break; }
            walkStride = new CampusMember.Stride { clip = walkClip, from = CampusMember.Walk.from, to = CampusMember.Walk.to };
            runStride = runClip ? new CampusMember.Stride { clip = runClip, from = CampusMember.Run.from, to = CampusMember.Run.to } : (CampusMember.Stride?)null;

            // her
            GameObject me = null;
            yield return Spawn(playerCostume, g => me = g);
            if (me == null) { Fail($"{playerCostume} didn't load"); yield break; }
            Player = MakePlayer(me);
            Player.PlaceAt(Floor(start), startYaw);
            var cam = Camera.main != null ? Camera.main : Keep(new GameObject("Main Camera") { tag = "MainCamera" }).AddComponent<Camera>();
            cam.nearClipPlane = 0.05f;
            cam.farClipPlane = 1500f;
            cam.fieldOfView = 45f;
            Follow = cam.gameObject.GetComponent<FollowCamera>();
            if (Follow == null) Follow = cam.gameObject.AddComponent<FollowCamera>(); // (not ??: Unity's missing components aren't C# null)
            Follow.target = me.transform;
            Follow.yaw = startYaw;
            Menu = new CampusMenu(cam);

            if (spawnMembers) yield return SpawnMembers(breathing);
            state = State.Ready;
            Debug.Log($"[campus] ready: {Members.Count} members");
        }

        CampusMember MakePlayer(GameObject go)
        {
            var m = go.AddComponent<CampusMember>();
            m.Init(idle, breathing, walkStride, runStride, moves: true);
            return m;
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
                StandInSky(scene);
            }
            else if ((roomCollider = Keep(CampusColliders.Load(id, true, out report))) == null) { Fail(report); yield break; }
            if (report != null) Debug.Log("[campus] " + report);
            PlaceScene = scene;
            Place = id;
        }

        /// <summary>Unload the place she's in: its scene, the bundles only it uses, its collider (the campus's is kept, off).</summary>
        IEnumerator UnloadPlace()
        {
            var op = SceneManager.UnloadSceneAsync(PlaceScene);
            while (op != null && !op.isDone) yield return null;
            BundleStore.UnloadGroup($"3d_stage_{Place}");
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
            Busy = true;
            state = State.Loading;
            Menu.Hide();
            Menu.Hint(null);
            Player.held = true;
            Player.wantSpeed = 0;
            if (Place == Campus) { returnAt = Player.transform.position; returnYaw = Player.transform.eulerAngles.y; }
            float t0 = Time.realtimeSinceStartup;
            yield return UnloadPlace();
            foreach (var m in Members) m.gameObject.SetActive(id == Campus);
            yield return LoadPlace(id);
            if (state == State.Failed) { Busy = false; yield break; }
            Follow.castMask = id == Campus ? ~(1 << CampusColliders.CameraLayer) : 1 << CampusColliders.CameraLayer;
            if (id == Campus) { Player.PlaceAt(returnAt, returnYaw); Follow.yaw = returnYaw; }
            else { Player.PlaceAt(Floor(Vector3.zero), 0); Follow.yaw = 180; Follow.pitch = 10; }
            var room = CampusRooms.Of(id);
            WardrobeBounds = room != null && room.cid == Cid ? CampusRooms.Wardrobe(room, PlaceScene) : null;
            Player.held = false;
            state = State.Ready;
            Busy = false;
            Debug.Log($"[campus] at {(room != null ? room.ja : "the campus")} after {Time.realtimeSinceStartup - t0:F1} s: " +
                $"{BundleStore.LoadedCount} bundles loaded{(WardrobeBounds is Bounds w ? $", wardrobe at {w.center:F2}" : "")}");
        }

        /// <summary>The places: the campus and every room.</summary>
        public void ShowPlaces()
        {
            var items = new List<CampusMenu.Item>
            {
                new CampusMenu.Item { label = "Campus", sub = "学校前2512", on = Place == Campus, pick = () => StartCoroutine(GoTo(Campus)) },
            };
            foreach (var r in CampusRooms.All)
                items.Add(new CampusMenu.Item { label = r.en, sub = r.ja, on = Place == r.id, pick = () => StartCoroutine(GoTo(r.id)) });
            Menu.Show("Places", items);
        }

        /// <summary>The costume catalog (public/data/live_costumes.json, as the character viewer's).</summary>
        JObject Catalog
        {
            get
            {
                if (catalog != null) return catalog;
                // the hasu-web-reader checkout: HASU_WEB_READER, else the one this project sits in
                var repo = System.Environment.GetEnvironmentVariable("HASU_WEB_READER") ?? Path.Combine(Application.dataPath, "..", "..", "..");
                var file = Path.Combine(repo, "public", "data", "live_costumes.json");
                return catalog = JObject.Parse(File.ReadAllText(file));
            }
        }

        /// <summary>
        /// Her wardrobe: every exported costume of hers, in the character viewer's order (series, then hairstyle), named
        /// as it names them (the series' English and Japanese; a hairstyle that isn't her usual one tagged).
        /// </summary>
        public void ShowWardrobe()
        {
            var mine = Catalog["costumes"].Where(c => (int)c["characterId"] == Cid).ToList();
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
            Busy = true;
            GameObject go = null;
            yield return Spawn(costume, g => go = g);
            if (go == null) { Debug.LogWarning($"[campus] {costume} didn't load"); Busy = false; yield break; }
            var old = Player;
            var m = MakePlayer(go);
            m.PlaceAt(old.transform.position, old.transform.eulerAngles.y);
            Player = m;
            Follow.target = go.transform;
            Destroy(old.gameObject);
            yield return null;
            var was = playerCostume;
            playerCostume = costume;
            BundleStore.UnloadGroup(was); // (the members on the campus are the others: none wears hers)
            yield return Resources.UnloadUnusedAssets();
            Busy = false;
            Debug.Log($"[campus] wearing {costume}: walk {m.WalkSpeed:F2} m/s, run {m.RunSpeed:F2} m/s, {BundleStore.LoadedCount} bundles loaded");
            if (Menu.Open) ShowWardrobe();
        }

        /// <summary>The browser's members (npcs.json): each in her uniform, in her standing motion, at her spot.</summary>
        IEnumerator SpawnMembers(AnimationClip breathing)
        {
            var file = Path.Combine(Application.dataPath, "..", "..", "..", "public", "data", "campus", "npcs.json");
            if (!File.Exists(file)) { Debug.LogWarning($"[campus] no {file}"); yield break; }
            var data = JObject.Parse(File.ReadAllText(file));
            int me = Cid;
            foreach (var n in data["npcs"])
            {
                int cid = (int)n["cid"];
                if (cid == me) continue;
                var at = n["at"].Select(v => (float)v).ToArray();
                AssetBundle motion = null;
                yield return BundleStore.LoadGroup((string)n["idle"], b => motion = b);
                var idle = CampusMember.Clip(motion, ((string)n["idle"]).Replace("mot_", "m_") + "@l");
                if (idle == null) { yield return BundleStore.LoadGroup(Standing, b => motion = b); idle = CampusMember.Clip(motion, "m_00_00010@l"); }
                GameObject go = null;
                yield return Spawn(CostumeOf(cid), g => go = g);
                if (go == null) continue;
                var m = go.AddComponent<CampusMember>();
                m.Init(idle, breathing, null, null, moves: false);
                m.PlaceAt(OpenSpot(new Vector3(-at[0], at[1], at[2])), -(float)n["yaw"]);
                go.name = (string)n["name"];
                Members.Add(m);
            }
        }

        /// <summary>A costume's prefab, made.</summary>
        IEnumerator Spawn(string costume, System.Action<GameObject> done)
        {
            AssetBundle b = null;
            yield return BundleStore.LoadGroup(costume, x => b = x);
            var prefab = b == null ? null : b.GetAllAssetNames().Select(n => b.LoadAsset<GameObject>(n)).FirstOrDefault(g => g != null);
            done(prefab == null ? null : Keep(Instantiate(prefab)));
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

        /// <summary>The campus costume of a member: series 1006 (src/campus/npcs.ts campusCostume).</summary>
        public static string CostumeOf(int cid) => $"3d_costume_1006{cid}{(cid == 1021 || cid == 1032 ? "02" : "01")}";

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

        /// <summary>
        /// The sky dome's Shader Graph (RS_SkyDomeRepeat_MultiTex) has no compiled variant for this project's renderer
        /// settings (Unity falls back to its magenta error shader: the bundle holds only the variants the game's own
        /// settings used), so for now it's drawn with URP's Unlit and its own first texture. A stand-in, not the game's
        /// sky: docs/campus-roadmap.md, M12.
        /// </summary>
        static void StandInSky(Scene scene)
        {
            var unlit = Shader.Find("Universal Render Pipeline/Unlit");
            foreach (var r in scene.GetRootGameObjects().SelectMany(g => g.GetComponentsInChildren<Renderer>(true)))
                foreach (var m in r.sharedMaterials)
                {
                    if (m == null || m.shader == null || !m.shader.name.Contains("SkyDome")) continue;
                    var tex = m.GetTexturePropertyNames().Select(m.GetTexture).FirstOrDefault(t => t != null);
                    m.shader = unlit;
                    if (tex) m.SetTexture("_BaseMap", tex);
                    m.SetColor("_BaseColor", Color.white);
                    Debug.Log($"[campus] sky {r.name}: stand-in Unlit with {(tex ? tex.name : "no texture")}");
                }
        }

        /// <summary>The floor under a point (within 1.5 m above and below), or the point.</summary>
        static Vector3 Floor(Vector3 p) =>
            Physics.Raycast(p + Vector3.up * 1.5f, Vector3.down, out var hit, 3f, ~0, QueryTriggerInteraction.Ignore) ? hit.point : p;

        void Update()
        {
            if (state != State.Ready || Player == null) return;
            var room = CampusRooms.Of(Place);
            bool mine = room != null && room.cid == Cid;
            Menu.Hint(!Menu.Open && AtWardrobe ? "E   Wardrobe" : null);
            if (Menu.Open)
            {
                Menu.Keys();
                Player.wantSpeed = 0;
                return;
            }
            if (Input.GetKeyDown(KeyCode.M)) { ShowPlaces(); return; }
            if (mine && (Input.GetKeyDown(KeyCode.E) && AtWardrobe || Input.GetKeyDown(KeyCode.F))) { ShowWardrobe(); return; }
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
            if (push.sqrMagnitude > 0.0025f)
            {
                push = Vector2.ClampMagnitude(push, 1);
                Player.wantYaw = Follow.yaw + Mathf.Atan2(push.x, push.y) * Mathf.Rad2Deg;
                float walk = Player.WalkSpeed > 0 ? Player.WalkSpeed : 0.70f;
                float run = Player.RunSpeed > 0 ? Player.RunSpeed : 1.6f;
                Player.wantSpeed = runs && Player.HasRun ? run : walk * push.magnitude;
            }
            else Player.wantSpeed = 0;
        }

        /// <summary>Everything it made goes with it: her, the members, the colliders, the menu, the place's scene.</summary>
        void OnDestroy()
        {
            if (Player != null) Destroy(Player.gameObject);
            foreach (var m in Members) if (m != null) Destroy(m.gameObject);
            foreach (var c in new[] { campusCollider, roomCollider })
                if (c != null)
                {
                    foreach (var mc in c.GetComponentsInChildren<MeshCollider>()) Destroy(mc.sharedMesh);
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
