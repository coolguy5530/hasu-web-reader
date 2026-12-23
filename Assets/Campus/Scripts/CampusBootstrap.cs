using System.Collections;
using System.Collections.Generic;
using System.Linq;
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
        public CampusTalks Talks { get; private set; }
        public CampusMap Map { get; private set; }

        /// <summary>A member to meet: her data, where she stands (the open floor nearest her spot), and her model once built.</summary>
        public class Slot
        {
            public CampusTalks.Member data;
            public Vector3 spot;
            public CampusMember member;
            public bool building;
            /// <summary>Her costume didn't load or set up: she isn't tried again.</summary>
            public bool failed;
        }
        /// <summary>Everyone but you.</summary>
        public readonly List<Slot> Slots = new List<Slot>();
        /// <summary>The one near enough to talk to (the nearest), and the one being talked to.</summary>
        public Slot Near { get; private set; }
        public Slot Talking { get; private set; }
        /// <summary>Loading, or changing who you walk as.</summary>
        public bool Busy => state == State.Loading || switching;
        public int PlayerCid => CharacterOf(playerCostume);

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
        bool switching;
        float nearCheck;

        IEnumerator Start()
        {
            Hud = gameObject.AddComponent<CampusHud>();
            Hud.boot = this;
            AssetBundle stage = null;
            yield return BundleStore.LoadGroup("3d_stage_38", b => stage = b);
            if (stage == null) { Fail("stage 38 didn't load"); yield break; }
            var path = stage.GetAllScenePaths()[0];
            var op = SceneManager.LoadSceneAsync(path, LoadSceneMode.Additive);
            while (!op.isDone) yield return null;
            var scene = SceneManager.GetSceneByPath(path);
            SceneManager.SetActiveScene(scene); // its lighting and render settings
            foreach (var c in scene.GetRootGameObjects().SelectMany(r => r.GetComponentsInChildren<Camera>(true))) c.gameObject.SetActive(false);
            if (CampusColliders.Load(out var report) == null) { Fail(report); yield break; }
            Debug.Log("[campus] " + report);
            StandInSky(scene);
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
            if (idles[Standing] == null || walkClip == null) { Fail("the standing motion or the walk didn't load"); yield break; }
            walkStride = new CampusMember.Stride { clip = walkClip, from = CampusMember.Walk.from, to = CampusMember.Walk.to };
            runStride = runClip ? new CampusMember.Stride { clip = runClip, from = CampusMember.Run.from, to = CampusMember.Run.to } : (CampusMember.Stride?)null;

            // her
            GameObject me = null;
            yield return Spawn(playerCostume, g => me = g);
            if (me == null) { Fail($"{playerCostume} didn't load"); yield break; }
            var cam = Camera.main != null ? Camera.main : new GameObject("Main Camera") { tag = "MainCamera" }.AddComponent<Camera>();
            cam.nearClipPlane = 0.05f;
            cam.farClipPlane = 1500f;
            cam.fieldOfView = 45f;
            Follow = cam.gameObject.GetComponent<FollowCamera>();
            if (Follow == null) Follow = cam.gameObject.AddComponent<FollowCamera>(); // (not ??: Unity's missing components aren't C# null)
            Follow.pointerOnUi = Hud.PointerOnUi;
            MakePlayer(me, Floor(start), startYaw);
            Follow.yaw = startYaw;
            Map = CampusMap.Render(new[] { me });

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
                if (Player != null && !switching)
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
            done(prefab == null ? null : Instantiate(prefab));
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

        // ------------------------------------------------------------------ who you walk as

        /// <summary>Walk as another member (a character id): she takes your place; whoever you were goes back to her spot.</summary>
        public void WalkAs(int cid)
        {
            if (state != State.Ready || switching || cid == PlayerCid || Talks.Of(cid) == null) return;
            StartCoroutine(SwitchTo(cid));
        }

        IEnumerator SwitchTo(int cid)
        {
            switching = true;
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
                float walk = Player.WalkSpeed > 0 ? Player.WalkSpeed : 0.70f;
                float run = Player.RunSpeed > 0 ? Player.RunSpeed : 1.6f;
                Player.wantSpeed = runs && Player.HasRun ? run : walk * push.magnitude;
            }
            else Player.wantSpeed = 0;
        }

        /// <summary>Everything it made goes with it: her and the members.</summary>
        void OnDestroy()
        {
            if (Player != null) Destroy(Player.gameObject);
            foreach (var s in Slots) if (s.member != null) Destroy(s.member.gameObject);
        }

        void Fail(string why)
        {
            state = State.Failed;
            Debug.LogError("[campus] " + why);
        }
    }
}
