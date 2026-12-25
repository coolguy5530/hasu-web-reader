using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using UnityEngine;

namespace HasuCampus
{
    /// <summary>
    /// Tea in the club room (M10a, #37): a place of its own, built from the story's scene where Kaho brews Kozue a cup
    /// (104-ep13-part11, turn 4; StoryScene reads it): the club room set ppadv133_clubroom_9_nopot with its whiteboard
    /// and chairs where that turn leaves them, the teapot (ppadv740, swapped for ppadv741 with its stream while the tea
    /// pours), the cup on its saucer (ppadv737) on the table, the guest's cup and saucer (ppadv014, ppadv705), the
    /// motions (pour mot_00_06190, finish 06191, the saucer held 06200 and served 06201, seated 20011, drinking 22850),
    /// the pour and the cup's sounds, the story's cameras and its light (from the camera's side, as each of those lines
    /// turns it), and the night sky picture behind (story_bg_image_515).
    ///
    /// You pour as whoever you walk as, where Kaho stands; the club sits at the table: Kozue in her seat and Ginko in
    /// hers, as the scene has them, and two more on the chairs it puts across from them (whoever you aren't, in the
    /// order below). The rules are TeaRound's (borrowed: docs/data-not-from-the-dump.md). Space pours while held, A/D
    /// picks who to serve, Space serves; Esc goes back to the campus.
    /// </summary>
    public sealed class TeaParty : MonoBehaviour
    {
        public const string Slug = "104-ep13-part11";
        /// <summary>Its place's id (CampusPlaces), reached from the club room (CampusDoors).</summary>
        public const string PlaceId = "tea";
        const int Turn = 4;
        const string Kaho = "花帆", Kozue = "梢", Ginko = "吟子";
        const string Pour = "mot_00_06190", Finish = "mot_00_06191", Hold = "mot_00_06200", Serve = "mot_00_06201";
        const string Sit = "mot_00_20011", Drink = "mot_00_22850";
        public const string PourSound = "se_adv_pour_tea_0001", CupSound = "se_adv_teacup_put_0001";
        /// <summary>The pour's sound as the scene plays it (se_play volume 0.7, fade 0.7 s; se_stop fade 1 s).</summary>
        const float PourVolume = 0.7f, PourFadeIn = 0.7f, PourFadeOut = 1f;
        /// <summary>Who sits at the table, first to last (Kozue and Ginko as the scene has them, then The Buds).</summary>
        static readonly int[] GuestOrder = { 1021, 1041, 1032, 1033, 1031, 1042, 1043, 1051, 1052 };
        static readonly Dictionary<int, string> OtherNames = new Dictionary<int, string> { [1021] = "Kozue" };
        const string BestKey = "campus.tea.best";
        /// <summary>A test's seed for the orders (else the clock's).</summary>
        public static int? FixedSeed;

        /// <summary>What the place loaded (each once per load; Release lets them go).</summary>
        static readonly List<string> Loaded = new List<string>();

        public TeaRound Round { get; private set; }
        public int[] SeatCids { get; private set; }
        /// <summary>The guests at the table, seat by seat.</summary>
        public IReadOnlyList<CampusMember> Seated => guests;
        /// <summary>The props in her hands now (the teapot, the saucer).</summary>
        public IReadOnlyList<GameObject> InHand => held;
        public Func<KeyCode, bool> KeyHeld = Input.GetKey, KeyDown = Input.GetKeyDown;

        CampusBootstrap boot;
        StoryScene scene;
        Camera cam;
        Light sun;
        TeaHud hud;
        GameObject tableCup, bg;
        Material bgMaterial;
        Texture2D bgTexture;
        readonly Dictionary<string, GameObject> prefabs = new Dictionary<string, GameObject>();
        readonly Dictionary<string, (AnimationClip a, AnimationClip l)> motions = new Dictionary<string, (AnimationClip, AnimationClip)>();
        StoryScene.Item teapot, stream, saucer, guestCup, guestSaucer;
        StoryScene.Pose pourAt;
        float serveTurn, streamAt, cupSoundAt;
        readonly List<(Vector3 at, float yaw)> seats = new List<(Vector3, float)>();
        readonly List<CampusMember> guests = new List<CampusMember>();
        readonly List<GameObject> held = new List<GameObject>();
        readonly Dictionary<CampusMember, (List<GameObject> props, double until)> drinking = new Dictionary<CampusMember, (List<GameObject>, double)>();
        /// <summary>A moment's camera and light, as the scene has them.</summary>
        struct Moment { public Vector3 position, rotation; public float fov; public Vector3 light; public Color colour; }
        Moment overview, serveShot, resultShot;
        CameraClearFlags clearWas;
        Color backgroundWas;
        float fovWas;
        AudioSource pouring;
        TeaRound.Phase phaseWas;
        int orderWas = -1, gradedWas;
        bool streaming, cupSounded, menuWas;
        float yaw;

        public static void Release()
        {
            foreach (var n in Loaded) BundleStore.Release(n);
            Loaded.Clear();
        }

        static IEnumerator LoadGroup(string name, Action<AssetBundle> done)
        {
            Loaded.Add(name);
            yield return BundleStore.LoadGroup(name, done);
        }

        static GameObject PrefabOf(AssetBundle b, string name) =>
            b == null ? null : b.LoadAsset<GameObject>(name) ?? b.LoadAllAssets<GameObject>().FirstOrDefault();

        /// <summary>Build the place in the active scene (the bundles, the set, the guests); null on failure.</summary>
        public static IEnumerator Load(CampusBootstrap boot, Action<TeaParty> ready)
        {
            var scene = StoryScene.Load(Slug);
            if (scene == null) { ready(null); yield break; }
            var party = new GameObject("Tea party").AddComponent<TeaParty>();
            party.boot = boot;
            party.scene = scene;
            bool ok = false;
            yield return party.Build(b => ok = b);
            if (!ok) { Destroy(party.gameObject); party = null; }
            ready(party);
        }

        IEnumerator Build(Action<bool> done)
        {
            // what the scene's turn has: the set as it stands at the line's end (the table's cup is ours each order)
            var set = scene.Props(Turn, 999).Where(p => p.alias != "saucer03").ToList();
            var cup = scene.Shown(Turn, "saucer03");
            var items = new[] { scene.ItemOf(Kaho, "teapot"), scene.ItemOf(Kaho, "teapot2"), scene.ItemOf(Kaho, "saucer"),
                                scene.ItemOf(Kozue, "teacup"), scene.ItemOf(Kozue, "saucer02") };
            var pour = scene.PlaceOf(Kaho, Turn, 3);
            var served = scene.PlaceOf(Kaho, Turn, 17);
            var kozue = scene.PlaceOf(Kozue, Turn, 27);
            var ginko = scene.PlaceOf(Ginko, Turn, 6);
            if (set.Count == 0 || cup == null || items.Any(i => i == null) || pour == null || served == null || kozue == null || ginko == null)
            {
                Debug.LogError($"[campus] {Slug} doesn't have the tea scene's staging");
                done(false);
                yield break;
            }
            (teapot, stream, saucer, guestCup, guestSaucer) = (items[0].Value, items[1].Value, items[2].Value, items[3].Value, items[4].Value);
            pourAt = pour.Value;
            // when the stream shows after the pour starts, and the cup's sound after the serve does (both 2.5 s in this scene)
            streamAt = (scene.ItemAt(Turn, Kaho, "teapot2", stream.id) ?? 8) - (scene.MotionAt(Turn, Kaho, Pour) ?? 5.5f);
            cupSoundAt = (scene.SoundAt(Turn, CupSound) ?? 26) - (scene.MotionAt(Turn, Kaho, Serve) ?? 23.5f);
            // how far she turns past her guest to hand the saucer over (70° against Kozue's bearing of 43°)
            serveTurn = Mathf.DeltaAngle(Bearing(pourAt.position, kozue.Value.position), served.Value.rotation.y);
            // the story's cameras: every one of this scene's is a 10° two-shot or close-up, none the whole table; the
            // widest, the pour's (her at the pot, Ginko, Kozue and the seat beside her), stands for the table, and the
            // serve's frames Kozue's seat, so it's for a cup served there. (The drink's close-up of Kozue needs Kaho moved
            // aside, as the scene moves her; here she stays at the pot and would fill it.)
            overview = MomentAt(Turn, 6);
            serveShot = MomentAt(Turn, 23);
            // and the result's: the scene's first shot of its cast (Kaho and Kozue, line 1), clear of the near seat, whose
            // guest leans into the pour's frame as she drinks
            resultShot = MomentAt(0, 4);

            // the bundles: the set, the props, the motions, the sounds
            foreach (var id in set.Select(p => p.id).Concat(new[] { cup.Value.id }).Concat(items.Select(i => i.Value.id)).Distinct())
            {
                AssetBundle b = null;
                yield return LoadGroup(id, x => b = x);
                prefabs[id] = PrefabOf(b, id);
                if (prefabs[id] == null) Debug.LogWarning($"[campus] {id} didn't load (run tools/make_manifest.py again?)");
            }
            foreach (var m in new[] { Pour, Finish, Hold, Serve, Sit, Drink })
            {
                AssetBundle b = null;
                yield return LoadGroup(m, x => b = x);
                string c = m.Replace("mot_", "m_");
                motions[m] = (CampusMember.Clip(b, c + "@a"), CampusMember.Clip(b, c + "@l"));
                if (motions[m].a == null && motions[m].l == null) { Debug.LogError($"[campus] {m} didn't load (run tools/make_manifest.py again?)"); done(false); yield break; }
            }
            yield return CampusSound.Load(PourSound, CupSound);

            if (prefabs[cup.Value.id] == null || prefabs[teapot.id] == null || prefabs[saucer.id] == null)
            {
                Debug.LogError("[campus] the tea's cup, teapot or saucer didn't load (run tools/make_manifest.py again?)");
                done(false);
                yield break;
            }
            foreach (var p in set)
                if (prefabs.TryGetValue(p.id, out var prefab) && prefab != null)
                {
                    var go = Instantiate(prefab, p.pose.position, p.pose.Rotation, transform);
                    go.name = p.alias;
                    go.transform.localScale = p.pose.scale;
                }
            tableCup = Instantiate(prefabs[cup.Value.id], cup.Value.pose.position, cup.Value.pose.Rotation, transform);
            tableCup.transform.localScale = cup.Value.pose.scale;
            Background(scene.BackgroundAt(0, 0));
            sun = new GameObject("Story light").AddComponent<Light>();
            sun.transform.SetParent(transform, false);
            sun.type = LightType.Directional;
            sun.intensity = 1; // (the story's light: StoryScene.directionalLight, intensity 1; story-reader.md)

            // the seats: Kozue's and Ginko's as the scene has them, then the two chairs across the table from them
            seats.Add((kozue.Value.position, kozue.Value.rotation.y));
            seats.Add((ginko.Value.position, ginko.Value.rotation.y));
            foreach (var p in set.Where(p => p.id == "ppadv061_clubroomchair" && Mathf.Abs(p.pose.position.x - kozue.Value.position.x) > 0.5f)
                         .OrderByDescending(p => p.pose.position.z))
                seats.Add((p.pose.position, p.pose.rotation.y));
            var cids = GuestOrder.Where(c => c != boot.PlayerCid && BundleStore.Has(CampusBootstrap.CostumeOf(c))).Take(seats.Count).ToList();
            for (int i = 0; i < cids.Count; i++)
            {
                var costume = CampusBootstrap.CostumeOf(cids[i]);
                GameObject go = null;
                Loaded.Add(costume);
                yield return boot.Spawn(costume, g => go = g);
                if (go == null) { cids.RemoveAt(i--); continue; }
                go.transform.SetParent(transform, true);
                var m = go.AddComponent<CampusMember>();
                m.Init(costume, motions[Sit].l ?? motions[Sit].a, boot.Breathing, null, null, moves: false);
                m.PlaceAt(seats[i].at, seats[i].yaw);
                go.name = NameOf(cids[i]);
                guests.Add(m);
            }
            SeatCids = cids.ToArray();
            if (guests.Count == 0) { Debug.LogError("[campus] no one to sit at the table"); done(false); yield break; }
            done(true);
        }

        static float Bearing(Vector3 from, Vector3 to) => Mathf.Atan2(to.x - from.x, to.z - from.z) * Mathf.Rad2Deg;

        string NameOf(int cid) => boot.Talks?.Of(cid)?.name ?? (OtherNames.TryGetValue(cid, out var n) ? n : cid.ToString());

        /// <summary>The scene's background picture where it stands (a sprite there: its size in metres), from tools/make_ui_assets.py's PNG.</summary>
        void Background((string id, Vector3 position, Vector2 size)? b)
        {
            if (b == null) return;
            var path = System.IO.Path.Combine(Application.dataPath, "..", "Local", "story_bg", b.Value.id + ".png");
            if (!System.IO.File.Exists(path)) { Debug.LogWarning($"[campus] no {path}: run tools/make_ui_assets.py"); return; }
            bgTexture = new Texture2D(2, 2, TextureFormat.RGBA32, false) { name = b.Value.id };
            if (!bgTexture.LoadImage(System.IO.File.ReadAllBytes(path))) return;
            bgMaterial = new Material(Shader.Find("Universal Render Pipeline/Unlit"));
            bgMaterial.SetTexture("_BaseMap", bgTexture);
            bg = GameObject.CreatePrimitive(PrimitiveType.Quad);
            Destroy(bg.GetComponent<Collider>());
            bg.name = b.Value.id;
            bg.transform.SetParent(transform, false);
            bg.transform.position = b.Value.position;
            bg.transform.localScale = new Vector3(b.Value.size.x, b.Value.size.y, 1);
            bg.GetComponent<Renderer>().sharedMaterial = bgMaterial;
        }

        /// <summary>Start: her where Kaho pours, the story's camera, the HUD, a round.</summary>
        public void Begin()
        {
            cam = boot.Follow.GetComponent<Camera>();
            boot.Follow.enabled = false;
            clearWas = cam.clearFlags;
            backgroundWas = cam.backgroundColor;
            fovWas = cam.fieldOfView;
            cam.clearFlags = CameraClearFlags.SolidColor;
            cam.backgroundColor = Color.black;
            hud = new TeaHud(cam);
            boot.Player.held = true;
            boot.Player.wantSpeed = 0;
            // (she came in walking: standing now, or her walk's loop would leave her metres off)
            boot.Player.Stand();
            NewRound();
        }

        void NewRound()
        {
            var finish = motions[Finish].a != null ? motions[Finish].a.length : 1.6f;
            var serve = motions[Serve].a != null ? motions[Serve].a.length : 5.3f;
            Round = new TeaRound(guests.Count, finish, serve, FixedSeed ?? Environment.TickCount);
            hud.HideResult();
            phaseWas = TeaRound.Phase.Result;
            orderWas = -1;
            gradedWas = 0;
            OnOrder();
        }

        /// <summary>The scene's camera and light at a moment (turn, s into it).</summary>
        Moment MomentAt(int turn, float offset)
        {
            var c = scene.CameraAt(turn, offset) ?? (new Vector3(2, 0.15f, -6), new Vector3(1, 320, 0), 10f);
            var l = scene.LightAt(turn, offset) ?? (c.rotation, Color.white);
            return new Moment { position = c.position, rotation = c.rotation, fov = c.fov, light = l.rotation, colour = l.colour };
        }

        void Shot(Moment s)
        {
            cam.transform.SetPositionAndRotation(s.position, Quaternion.Euler(s.rotation));
            cam.fieldOfView = s.fov;
            sun.transform.rotation = Quaternion.Euler(s.light);
            sun.color = s.colour;
        }

        void Update()
        {
            if (Round == null || boot.Player == null) return;
            hud.Tick();
            // (no keys while a list or the member menu is open, nor the frame one closes: its Esc or Enter was its own)
            bool menu = (boot.Menu != null && boot.Menu.Open) || boot.Hud.MenuOpen || boot.Busy;
            bool blocked = menu || menuWas;
            menuWas = menu;
            if (blocked) return;
            if (KeyDown(KeyCode.Escape)) { boot.LeaveTea(); return; }
            if (Round.phase == TeaRound.Phase.Result)
            {
                if (KeyDown(KeyCode.Space) || KeyDown(KeyCode.Return)) NewRound();
                UpdateDrinkers();
                return;
            }
            int turn = (KeyDown(KeyCode.D) || KeyDown(KeyCode.RightArrow) ? 1 : 0) - (KeyDown(KeyCode.A) || KeyDown(KeyCode.LeftArrow) ? 1 : 0);
            Round.Update(Time.deltaTime, KeyHeld(KeyCode.Space), KeyDown(KeyCode.Space), turn);
            Show();
        }

        /// <summary>The round, shown: what each step starts (motions, props, sounds, camera), then the HUD.</summary>
        void Show()
        {
            var r = Round;
            if (r.graded != gradedWas) { gradedWas = r.graded; OnGraded(); }
            if (r.phase == TeaRound.Phase.Order && r.orderIndex != orderWas) OnOrder();
            if (r.phase != phaseWas)
            {
                switch (r.phase)
                {
                    case TeaRound.Phase.Pouring: OnPour(); break;
                    case TeaRound.Phase.Finishing: OnFinish(); break;
                    case TeaRound.Phase.Serving: OnServing(); break;
                    case TeaRound.Phase.Handing: OnHand(); break;
                    case TeaRound.Phase.Result: OnResult(); break;
                }
                phaseWas = r.phase;
            }
            var me = boot.Player;
            if (r.phase == TeaRound.Phase.Pouring && !streaming && r.phaseTime > TeaRules.PourDelay)
            {
                streaming = true;
                Swap(stream);
                pouring = CampusSound.Play(this, PourSound, PourVolume, PourFadeIn, loop: true);
            }
            if (r.phase == TeaRound.Phase.Handing && !cupSounded && r.phaseTime >= cupSoundAt)
            {
                cupSounded = true;
                CampusSound.Play(this, CupSound);
            }
            // she faces the cup while pouring and turns to her guest (past her, as the story hands it over) to serve
            float want = r.phase == TeaRound.Phase.Serving || r.phase == TeaRound.Phase.Handing
                ? Bearing(me.transform.position, seats[r.chosen].at) + serveTurn : pourAt.rotation.y;
            yaw = Mathf.MoveTowardsAngle(yaw, want, 240 * Time.deltaTime);
            me.transform.rotation = Quaternion.Euler(0, yaw, 0);
            UpdateDrinkers();

            if (r.phase != TeaRound.Phase.Result)
            {
                int seat = r.phase == TeaRound.Phase.Serving || r.phase == TeaRound.Phase.Handing ? r.chosen : r.order.seat;
                hud.ShowOrder(SeatCids[r.order.seat], NameOf(SeatCids[r.order.seat]), r.order.tier, TeaRules.ShowsNumbers(r.orderIndex), r.patience / r.patienceMax);
                hud.ShowGauge(r.volume, r.order.Target, TeaRules.ShowsNumbers(r.orderIndex), TeaRules.FadesPastHalf(r.orderIndex));
                hud.Hint(r.phase == TeaRound.Phase.Order ? "Hold Space to pour" :
                         r.phase == TeaRound.Phase.Pouring ? "Let go of Space to stop" :
                         r.phase == TeaRound.Phase.Serving ? $"A / D: serve {NameOf(SeatCids[seat])}?   Space: serve" : "");
            }
            hud.ShowStats(r);
        }

        void OnOrder()
        {
            orderWas = Round.orderIndex;
            var me = boot.Player;
            me.EndAct();
            DropHeld();
            Hand(teapot);
            tableCup.SetActive(true);
            me.PlaceAt(pourAt.position, pourAt.rotation.y);
            yaw = pourAt.rotation.y;
            streaming = false;
            Shot(overview);
        }

        void OnPour()
        {
            var (a, l) = motions[Pour];
            // into the pour 0.35 s before its stream shows (TeaRules.PourDelay), not from her first reach for the pot
            boot.Player.Act(a, l, Mathf.Max(0, streamAt - TeaRules.PourDelay));
        }

        void OnFinish()
        {
            if (streaming) Swap(teapot);
            streaming = false;
            CampusSound.Stop(this, pouring, PourFadeOut);
            pouring = null;
            boot.Player.Act(motions[Finish].a, motions[Finish].l);
        }

        void OnServing()
        {
            DropHeld();
            tableCup.SetActive(false);
            Hand(saucer);
            boot.Player.Act(motions[Hold].a, motions[Hold].l);
            Shot(overview);
        }

        void OnHand()
        {
            cupSounded = false;
            boot.Player.Act(motions[Serve].a, motions[Serve].l);
            if (Round.chosen == 0) Shot(serveShot);
        }

        void OnGraded()
        {
            var r = Round;
            var g = r.lastGrade.Value;
            hud.Flash(g == TeaRules.Grade.Perfect ? $"Perfect!  +{r.lastPoints}" : g == TeaRules.Grade.Good ? $"Good  +{r.lastPoints}" :
                      g == TeaRules.Grade.Miss ? "Not quite…" : g == TeaRules.Grade.Spilled ? "Spilled!" :
                      g == TeaRules.Grade.Late ? "Too slow…" : "That wasn't her order",
                      g == TeaRules.Grade.Perfect ? new Color(0.6f, 1f, 0.65f) : g == TeaRules.Grade.Good ? new Color(1f, 0.93f, 0.55f) : new Color(1f, 0.6f, 0.6f));
            if (streaming) { Swap(teapot); streaming = false; }
            CampusSound.Stop(this, pouring, PourFadeOut);
            pouring = null;
            // whoever got the cup drinks it: the guest's cup and saucer in her hands, as Kozue's are
            if (r.servedSeat < 0 || r.servedSeat >= guests.Count) return;
            DropHeld();
            var guest = guests[r.servedSeat];
            if (drinking.TryGetValue(guest, out var was)) foreach (var p in was.props) Destroy(p);
            var props = new List<GameObject> { StoryScene.Attach(guest, prefabs[guestCup.id], guestCup), StoryScene.Attach(guest, prefabs[guestSaucer.id], guestSaucer) };
            var (a, l) = motions[Drink];
            guest.Act(a, l);
            drinking[guest] = (props, (a != null ? a.length : 4.3) + 1);
            Shot(overview);
        }

        /// <summary>A guest who's drunk her tea puts it down and sits as she did.</summary>
        void UpdateDrinkers()
        {
            foreach (var kv in drinking.ToList())
            {
                if (kv.Key.ActTime < kv.Value.until) continue;
                foreach (var p in kv.Value.props) if (p != null) Destroy(p);
                kv.Key.EndAct();
                drinking.Remove(kv.Key);
            }
        }

        void OnResult()
        {
            var me = boot.Player;
            me.EndAct();
            DropHeld();
            tableCup.SetActive(false);
            CampusSound.Stop(this, pouring, PourFadeOut);
            pouring = null;
            int best = PlayerPrefs.GetInt(BestKey, 0);
            bool newBest = Round.score > best;
            if (newBest) { PlayerPrefs.SetInt(BestKey, Round.score); PlayerPrefs.Save(); }
            hud.ShowResult(Round, Math.Max(best, Round.score), newBest);
            hud.Hint("");
            Shot(resultShot);
        }

        void Hand(StoryScene.Item item)
        {
            var go = StoryScene.Attach(boot.Player, prefabs[item.id], item);
            if (go != null) held.Add(go);
        }

        void Swap(StoryScene.Item item)
        {
            DropHeld();
            Hand(item);
        }

        void DropHeld()
        {
            foreach (var go in held) if (go != null) Destroy(go);
            held.Clear();
        }

        /// <summary>Done here (she's going back): her hand props, her motion, the camera as it was, the HUD.</summary>
        public void Cleanup()
        {
            DropHeld();
            // (at once: the motions' bundles are let go right after)
            if (boot.Player != null) boot.Player.ClearAct();
            CampusSound.Stop(this, pouring, 0);
            if (cam != null)
            {
                cam.clearFlags = clearWas;
                cam.backgroundColor = backgroundWas;
                cam.fieldOfView = fovWas;
            }
            if (boot.Follow != null) boot.Follow.enabled = true;
            hud?.Destroy();
            hud = null;
            foreach (var g in guests) if (g != null) Destroy(g.gameObject);
            guests.Clear();
        }

        void OnDestroy()
        {
            if (bgMaterial != null) Destroy(bgMaterial);
            if (bgTexture != null) Destroy(bgTexture);
            hud?.Destroy();
        }
    }
}
