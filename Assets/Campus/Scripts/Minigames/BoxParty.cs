using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using UnityEngine;

namespace HasuCampus
{
    /// <summary>
    /// Carrying boxes into Kaho's room (M10b, #38): a place of its own, built from the scene where Sayaka and Rurino
    /// bring Kaho's boxes up to her room (104-ep1-part17; StoryScene reads it): her room ppadv202_kahoroom with its desk
    /// and chair, the boxes already stacked in it and her notes, where the scene shows them; Sayaka and Rurino by the
    /// door holding boxes as they come in (mot_00_04490, ppadv320 on the hand at the scene's offsets).
    ///
    /// She lifts each box (mot_00_02160, the box in her hands where the story's load is taken up, 2.0 s in, with its
    /// sound), holds it (04490) while a marker sweeps over the stack she faces, and sets it down (02161, landing where the
    /// story's load is put down, 2.5 s in, with its sound): single boxes (ppadv320) on the left stack, doubles
    /// (ppadv365, as Sayaka carries one in 104-ep3-part8, at the same offsets) on the right. The rules are BoxRound's
    /// (borrowed: docs/data-not-from-the-dump.md). Where she stands, the two stacks and the next box on the floor are
    /// ours (composed), as is the camera: the walk's own, behind her, as the scene's 10° shots can't take in a stack
    /// growing 2 m. A stack full to the ceiling (2.25 m) slides further into the room and a fresh one starts (composed:
    /// the user, 2026-12-25). Space lifts and sets down, A/D picks the stack, Esc goes back to the dorm.
    /// </summary>
    public sealed class BoxParty : CampusMinigame
    {
        public const string Slug = "104-ep1-part17";
        /// <summary>Its place's id (CampusPlaces), reached from the dorm's corridor (CampusDoors).</summary>
        public const string PlaceId = "boxes";
        const string Sayaka = "さやか", Rurino = "瑠璃乃", Kozue = "梢";
        const string Room = "ppadv202_kahoroom";
        /// <summary>The turn Sayaka and Rurino come into her room with their boxes.</summary>
        const int HelpersTurn = 9;
        const string Lift = "mot_00_02160", Put = "mot_00_02161", HoldBox = "mot_00_04490";
        public const string Single = "ppadv320_cardboard", Double = "ppadv365_cardboard_doble";
        public const string LiftSound = "se_adv_materials_lift_0001", PutSound = "se_adv_materials_put_0002";
        /// <summary>Where the lift takes the load up and the put lays it down (s into each), from the scenes that use them.</summary>
        const string LiftScene = "103-ep1-part2", PutScene = "104-ep4-part1";
        const int LiftTurn = 35, PutTurn = 0;

        /// <summary>Ours (composed): where she stands and faces, the two stacks' feet (singles left, doubles right), the next box.</summary>
        static readonly Vector3 StandAt = new Vector3(0.85f, -1.25f, -1.15f);
        const float StandYaw = 0;
        static readonly Vector3[] StackAt = { new Vector3(0.3f, -1.25f, -0.45f), new Vector3(1.4f, -1.25f, -0.45f) };
        static readonly Vector3 NextAt = new Vector3(1.3f, -1.25f, -1.05f);
        /// <summary>The walk's camera behind her, high enough to see the stacks' tops and near enough to stay in the room.</summary>
        const float CameraPitch = 28, CameraDistance = 1.7f;
        /// <summary>How high a stack may go in her room before it's carried further in (m: its ceiling is about 2.3 m).</summary>
        const float MaxStack = 2.25f;
        /// <summary>How far back a full stack slides as it's carried in (m), and how long it takes (s).</summary>
        const float CarryBack = 0.6f, CarryTime = 1.2f;
        const string BestKey = "campus.boxes.best";
        /// <summary>A test's seed for the boxes (else the clock's).</summary>
        public static int? FixedSeed;

        public BoxRound Round { get; private set; }
        public Func<KeyCode, bool> KeyDown = Input.GetKeyDown;
        /// <summary>The boxes standing on each stack, bottom first.</summary>
        public IReadOnlyList<GameObject> Stack(int i) => stacks[i];
        /// <summary>The box in her hands, or null.</summary>
        public GameObject InHand => inHand;

        StoryScene scene;
        Camera cam;
        Light sun;
        BoxHud hud;
        readonly Dictionary<string, GameObject> prefabs = new Dictionary<string, GameObject>();
        readonly Dictionary<string, (AnimationClip a, AnimationClip l)> motions = new Dictionary<string, (AnimationClip, AnimationClip)>();
        StoryScene.Item carried;
        float liftAt, putAt;
        readonly List<GameObject>[] stacks = { new List<GameObject>(), new List<GameObject>() };
        readonly Transform[] stackRoots = new Transform[2];
        /// <summary>Each kind's size at the scene's scale (across, up, deep) and how far below its pivot its bottom is.</summary>
        readonly Dictionary<string, (Vector3 size, float bottom)> sizes = new Dictionary<string, (Vector3, float)>();
        readonly List<CampusMember> helpers = new List<CampusMember>();
        readonly List<GameObject> falling = new List<GameObject>();
        readonly List<(Transform group, float t)> carrying = new List<(Transform, float)>();
        int carriedWas;
        CameraClearFlags clearWas;
        Color backgroundWas;
        GameObject nextBox, inHand, marker;
        string carriedKind;
        Material markerMaterial;
        BoxRound.Phase phaseWas;
        int gradedWas, boxWas = -1;
        bool lifted;
        float yaw;
        float pitchWas, distanceWas;

        protected override IEnumerator Build(Action<bool> done)
        {
            scene = StoryScene.Load(Slug);
            if (scene == null) { done(false); yield break; }
            var set = scene.Props(0, 999);
            var held = scene.ItemOf(Sayaka, "cardboard_sa");
            // (Sayaka and Rurino come in at turn 9, where the scene shows her room again a little further forward: their
            // places taken into turn 0's room, which is the one built)
            Vector3 RoomAt(int turn) => scene.Props(turn, 999).FirstOrDefault(p => p.id == Room).pose.position;
            var shift = RoomAt(0) - RoomAt(HelpersTurn);
            var helperAt = new[] { (Sayaka, 1032, "cardboard_sa"), (Rurino, 1033, "cardboard_ru") }
                .Select(h => (cid: h.Item2, at: scene.PlaceOf(h.Item1, HelpersTurn, 99), item: scene.ItemOf(h.Item1, h.Item3))).ToList();
            var lift = StoryScene.Load(LiftScene);
            var putScene = StoryScene.Load(PutScene);
            if (set.Count == 0 || held == null)
            {
                Debug.LogError($"[campus] {Slug} doesn't have the boxes' staging");
                done(false);
                yield break;
            }
            carried = held.Value;
            // where each motion takes up and lays down its load, from the story's own cues (2.0 s and 2.5 s)
            liftAt = (lift?.SoundAt(LiftTurn, LiftSound) ?? 4.5f) - (lift?.MotionAt(LiftTurn, Kozue, Lift) ?? 2.5f);
            putAt = (putScene?.SoundAt(PutTurn, PutSound) ?? 6.5f) - (putScene?.MotionAt(PutTurn, Kozue, Put) ?? 4f);

            foreach (var id in set.Select(p => p.id).Concat(new[] { Single, Double }).Distinct())
                yield return LoadProp(id, prefabs);
            if (prefabs[Single] == null || prefabs[Double] == null)
            {
                Debug.LogError("[campus] the boxes didn't load (run tools/make_manifest.py again?)");
                done(false);
                yield break;
            }
            foreach (var m in new[] { Lift, Put, HoldBox })
            {
                bool ok = false;
                yield return LoadMotion(m, motions, x => ok = x);
                if (!ok) { done(false); yield break; }
            }
            yield return CampusSound.Load(LiftSound, PutSound);

            foreach (var p in set)
                if (prefabs.TryGetValue(p.id, out var prefab) && prefab != null)
                {
                    var go = Instantiate(prefab, p.pose.position, p.pose.Rotation, transform);
                    go.name = p.alias;
                    go.transform.localScale = p.pose.scale;
                }
            var light = scene.LightAt(0, 999);
            sun = StoryLight();
            sun.color = light?.colour ?? Color.white;
            sun.transform.rotation = Quaternion.Euler(light?.rotation ?? new Vector3(20, 0, 0));
            foreach (var kind in new[] { Single, Double }) sizes[kind] = SizeOf(kind);
            for (int i = 0; i < 2; i++)
            {
                stackRoots[i] = new GameObject($"Stack {i}").transform;
                stackRoots[i].SetParent(transform, false);
                stackRoots[i].position = StackAt[i];
            }
            markerMaterial = new Material(Shader.Find("Universal Render Pipeline/Unlit"));
            markerMaterial.SetColor("_BaseColor", new Color(0.4f, 1f, 0.55f));
            marker = GameObject.CreatePrimitive(PrimitiveType.Cube);
            Destroy(marker.GetComponent<Collider>());
            marker.name = "Marker";
            marker.transform.SetParent(transform, false);
            marker.GetComponent<Renderer>().sharedMaterial = markerMaterial;
            marker.SetActive(false);

            // Sayaka and Rurino by the door with boxes, as they come in (whoever you aren't)
            foreach (var (cid, at, item) in helperAt)
            {
                if (cid == boot.PlayerCid || at == null || item == null) continue;
                GameObject go = null;
                yield return Cast(cid, g => go = g);
                if (go == null) continue;
                var m = go.AddComponent<CampusMember>();
                m.Init(CampusBootstrap.CostumeOf(cid), motions[HoldBox].l ?? motions[HoldBox].a, boot.Breathing, null, null, moves: false);
                m.PlaceAt(at.Value.position + shift, at.Value.rotation.y);
                StoryScene.Attach(m, prefabs[Single], item.Value);
                helpers.Add(m);
            }
            done(true);
        }

        /// <summary>
        /// A box kind at the scene's scale: its size across (x), up (y) and deep (z), and its bottom below its pivot, from
        /// its renderers' bounds (the scene's first box stands 0.2 m up: the pivot isn't the bottom).
        /// </summary>
        (Vector3 size, float bottom) SizeOf(string kind)
        {
            var go = Instantiate(prefabs[kind], Vector3.zero, Quaternion.identity);
            go.transform.localScale = carried.pose.scale;
            var rs = go.GetComponentsInChildren<Renderer>();
            (Vector3, float) result = (new Vector3(0.4f, 0.3f, 0.4f), 0);
            if (rs.Length > 0)
            {
                var b = rs[0].bounds;
                foreach (var r in rs.Skip(1)) b.Encapsulate(r.bounds);
                result = (b.size, -b.min.y);
            }
            Destroy(go);
            Debug.Log($"[campus] {kind}: {result.Item1:F2} m, bottom {result.Item2:F2} m below its pivot");
            return result;
        }

        /// <summary>Where a box of a kind goes to stand with its bottom at `foot`.</summary>
        Vector3 Standing(string kind, Vector3 foot) => foot + Vector3.up * sizes[kind].bottom;

        public override bool Running => Round != null;

        public override void Begin()
        {
            cam = boot.Follow.GetComponent<Camera>();
            pitchWas = boot.Follow.pitch;
            distanceWas = boot.Follow.distance;
            boot.Follow.enabled = true;
            boot.Follow.pitch = CameraPitch;
            boot.Follow.distance = CameraDistance;
            clearWas = cam.clearFlags;
            backgroundWas = cam.backgroundColor;
            cam.clearFlags = CameraClearFlags.SolidColor;
            cam.backgroundColor = Color.black;
            hud = new BoxHud(cam);
            boot.Player.held = true;
            boot.Player.wantSpeed = 0;
            boot.Player.Stand();
            boot.Player.PlaceAt(StandAt, StandYaw);
            yaw = StandYaw;
            NewRound();
        }

        void NewRound()
        {
            foreach (var s in stacks) { foreach (var b in s) Destroy(b); s.Clear(); }
            foreach (var (g, _) in carrying) if (g != null) Destroy(g.gameObject);
            carrying.Clear();
            var lift = motions[Lift].a != null ? motions[Lift].a.length : 4.6f;
            int Fits(string kind) => Mathf.Max(1, Mathf.FloorToInt(MaxStack / sizes[kind].size.y));
            Round = new BoxRound(Mathf.Min(liftAt + 0.4f, lift), putAt, FixedSeed ?? Environment.TickCount, Fits(Single), Fits(Double));
            carriedWas = 0;
            hud.HideResult();
            phaseWas = BoxRound.Phase.Result;
            gradedWas = 0;
            boxWas = -1;
            OnReady();
        }

        void Update()
        {
            if (Round == null || boot.Player == null) return;
            hud.Tick();
            UpdateFalling();
            UpdateCarrying();
            UpdateWobble();
            if (KeysBlocked()) return;
            if (KeyDown(KeyCode.Escape)) { boot.LeaveGame(); return; }
            if (Round.phase == BoxRound.Phase.Result)
            {
                if (KeyDown(KeyCode.Space) || KeyDown(KeyCode.Return)) NewRound();
                return;
            }
            int turn = (KeyDown(KeyCode.D) || KeyDown(KeyCode.RightArrow) ? 1 : 0) - (KeyDown(KeyCode.A) || KeyDown(KeyCode.LeftArrow) ? 1 : 0);
            Round.Update(Time.deltaTime, KeyDown(KeyCode.Space), turn);
            Show();
        }

        void Show()
        {
            var r = Round;
            if (r.graded != gradedWas) { gradedWas = r.graded; OnGraded(); }
            if (r.phase == BoxRound.Phase.Ready && r.boxIndex != boxWas) OnReady();
            if (r.phase != phaseWas)
            {
                switch (r.phase)
                {
                    case BoxRound.Phase.Lifting: OnLift(); break;
                    case BoxRound.Phase.Aiming: OnAim(); break;
                    case BoxRound.Phase.Placing: OnPlace(); break;
                    case BoxRound.Phase.Result: OnResult(); break;
                }
                phaseWas = r.phase;
            }
            if (!lifted && (r.phase == BoxRound.Phase.Lifting ? r.phaseTime >= liftAt : r.phase == BoxRound.Phase.Aiming || r.phase == BoxRound.Phase.Placing))
                TakeUp();
            // she faces the stack she's picked (straight ahead between them while she lifts)
            float want = r.phase == BoxRound.Phase.Aiming || r.phase == BoxRound.Phase.Placing ? Bearing(StandAt, StackAt[r.stack]) : StandYaw;
            yaw = Mathf.MoveTowardsAngle(yaw, want, 200 * Time.deltaTime);
            boot.Player.transform.rotation = Quaternion.Euler(0, yaw, 0);
            boot.Follow.yaw = Mathf.MoveTowardsAngle(boot.Follow.yaw, (StandYaw + yaw) / 2, 120 * Time.deltaTime);
            if (r.phase == BoxRound.Phase.Aiming) PlaceMarker(r.stack, r.marker);
            else marker.SetActive(false);
            if (r.phase != BoxRound.Phase.Result)
            {
                hud.ShowRound(r);
                hud.Hint(r.phase == BoxRound.Phase.Ready ? "Space: lift the box" :
                         r.phase == BoxRound.Phase.Aiming ? "A / D: left or right stack   ·   Space: set it down" : "");
            }
        }

        string Kind => Round.doubled ? Double : Single;

        /// <summary>
        /// Where on a stack a box of a kind goes, `offset` of its width off the middle, in the stack's own frame (it sways):
        /// on its top, as many boxes up as stand on it, its pivot its bottom's height above that.
        /// </summary>
        Vector3 OnStack(int s, string kind, float offset) =>
            new Vector3(offset * sizes[kind].size.x, stacks[s].Count * sizes[s == 0 ? Single : Double].size.y + sizes[kind].bottom, 0);

        void PlaceMarker(int s, float offset)
        {
            var size = sizes[Kind].size;
            marker.SetActive(true);
            marker.transform.SetParent(stackRoots[s], false);
            marker.transform.localPosition = OnStack(s, Kind, offset) - Vector3.up * (sizes[Kind].bottom - 0.01f);
            marker.transform.localRotation = Quaternion.identity;
            marker.transform.localScale = new Vector3(size.x, 0.02f, size.z);
        }

        void OnReady()
        {
            boxWas = Round.boxIndex;
            lifted = false;
            boot.Player.EndAct();
            if (inHand != null) { Destroy(inHand); inHand = null; }
            if (nextBox != null) Destroy(nextBox);
            nextBox = Instantiate(prefabs[Kind], Standing(Kind, NextAt), Quaternion.Euler(0, 15, 0), transform);
            nextBox.transform.localScale = carried.pose.scale;
            nextBox.name = "Next box";
        }

        void OnLift() => boot.Player.Act(motions[Lift].a, motions[Lift].l);

        /// <summary>The box off the floor and into her hands (where the lift takes its load up, or late if a frame skipped it).</summary>
        void TakeUp()
        {
            lifted = true;
            nextBox.SetActive(false);
            carriedKind = Kind;
            inHand = StoryScene.Attach(boot.Player, prefabs[carriedKind], carried);
            CampusSound.Play(this, LiftSound);
        }

        void OnAim() => boot.Player.Act(motions[HoldBox].a, motions[HoldBox].l);

        void OnPlace() => boot.Player.Act(motions[Put].a, motions[Put].l);

        void OnGraded()
        {
            var r = Round;
            var g = r.lastGrade.Value;
            int s = r.lastStack;
            string kind = carriedKind ?? Single;
            if (inHand != null) { Destroy(inHand); inHand = null; }
            CampusSound.Play(this, PutSound);
            bool kept = g == BoxRules.Grade.Perfect || g == BoxRules.Grade.Good;
            // where it lands: on the stack it was set down on, as far off its middle as the marker was
            // (a box set on the wrong stack lands there before it falls)
            var box = Instantiate(prefabs[kind], stackRoots[s], false);
            box.transform.localPosition = OnStack(s, kind, r.placedAt);
            box.transform.localScale = carried.pose.scale;
            if (!kept) box.transform.SetParent(transform, true);
            box.name = kind;
            if (kept) stacks[s].Add(box);
            else falling.Add(box);
            if (r.carried != carriedWas) { carriedWas = r.carried; CarryIn(s); }
            hud.Flash(g == BoxRules.Grade.Perfect ? $"Perfect!  +{r.lastPoints}" : g == BoxRules.Grade.Good ? $"Good  +{r.lastPoints}" :
                      g == BoxRules.Grade.WrongStack ? "Wrong stack!" : g == BoxRules.Grade.Collapse ? "It toppled!" : "Missed!",
                      g == BoxRules.Grade.Perfect ? MinigameHud.Good : g == BoxRules.Grade.Good ? MinigameHud.Fair : MinigameHud.Bad);
        }

        /// <summary>A box that missed or toppled tips over the side and drops to the floor, then goes.</summary>
        void UpdateFalling()
        {
            for (int i = falling.Count - 1; i >= 0; i--)
            {
                var b = falling[i];
                if (b == null) { falling.RemoveAt(i); continue; }
                float floor = StandAt.y + sizes[b.name == Double ? Double : Single].bottom;
                var p = b.transform.position;
                if (p.y > floor + 0.01f)
                {
                    p.y = Mathf.Max(floor, p.y - 3f * Time.deltaTime);
                    b.transform.position = p + b.transform.right * 0.6f * Time.deltaTime;
                    b.transform.Rotate(0, 0, -160 * Time.deltaTime, Space.Self);
                }
                else
                {
                    falling.RemoveAt(i);
                    Destroy(b, 1.5f);
                }
            }
        }

        /// <summary>A stack full to the ceiling goes further into the room (composed): its boxes slide back together and go.</summary>
        void CarryIn(int s)
        {
            var group = new GameObject($"Carried in ({s})").transform;
            group.SetParent(transform, false);
            group.position = StackAt[s];
            foreach (var b in stacks[s]) if (b != null) b.transform.SetParent(group, true);
            stacks[s].Clear();
            carrying.Add((group, 0));
        }

        void UpdateCarrying()
        {
            for (int i = carrying.Count - 1; i >= 0; i--)
            {
                var (g, t) = carrying[i];
                t += Time.deltaTime;
                if (g == null) { carrying.RemoveAt(i); continue; }
                g.position += Vector3.forward * CarryBack / CarryTime * Time.deltaTime;
                if (t >= CarryTime) { Destroy(g.gameObject); carrying.RemoveAt(i); }
                else carrying[i] = (g, t);
            }
        }

        /// <summary>Each stack sways about its foot by its wobble: up to 4° at 100%.</summary>
        void UpdateWobble()
        {
            if (Round == null) return;
            for (int i = 0; i < 2; i++)
            {
                float a = Round.wobble[i] / 100 * 4 * Mathf.Sin(Time.time * 2 * Mathf.PI * 0.7f + i * 1.3f);
                stackRoots[i].localRotation = Quaternion.Euler(0, 0, a);
            }
        }

        void OnResult()
        {
            boot.Player.EndAct();
            if (inHand != null) { Destroy(inHand); inHand = null; }
            if (nextBox != null) nextBox.SetActive(false);
            marker.SetActive(false);
            var (best, newBest) = SaveBest(BestKey, Round.score);
            hud.ShowResult(BoxRules.Rank(Round.score), Round.score, best, newBest,
                $"Perfect {Round.perfects}   Good {Round.goods}{(Round.cleared ? "   ·   every box in! +" + BoxRules.ClearBonus : "")}", "the dorm");
            hud.Hint("");
        }

        public override void Cleanup()
        {
            if (inHand != null) Destroy(inHand);
            inHand = null;
            if (boot.Player != null) boot.Player.ClearAct();
            if (boot.Follow != null)
            {
                boot.Follow.pitch = pitchWas;
                boot.Follow.distance = distanceWas;
            }
            if (cam != null)
            {
                cam.clearFlags = clearWas;
                cam.backgroundColor = backgroundWas;
            }
            hud?.Destroy();
            hud = null;
            Round = null; // (its Update stops: the scene goes over the next frames)
            foreach (var h in helpers) if (h != null) Destroy(h.gameObject);
            helpers.Clear();
        }

        void OnDestroy()
        {
            if (markerMaterial != null) Destroy(markerMaterial);
            hud?.Destroy();
        }
    }
}
