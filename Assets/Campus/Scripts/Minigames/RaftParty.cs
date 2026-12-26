using System;
using System.Collections;
using System.Collections.Generic;
using UnityEngine;
using Part = HasuCampus.HudKit.Part;

namespace HasuCampus
{
    /// <summary>
    /// Rafting across 蓮ノ湖 (M10d, #40): the lake from the 蓮を散歩 mirror's backup (LakePlace, as the fishing's) and the
    /// story's crossing (104-ep1-part8; StoryScene reads it): the raft on her left foot and the wake from it (ppadv328,
    /// ppadv337), the branch she paddles with (329; snapping into 331 with the wood's crack), her height over the water
    /// as the scene stands her (0.465 m), the paddling loop (04320), capsizing (04321) with its splash (ppadv346, its
    /// sound) into floating (04330, in the water, the raft gone) and surfacing, and the lunge at the finish (04322). Each
    /// stroke plays the boat's sound the paddling motion carries (se_adv_boat_0001). The rules are RaftRound's (borrowed:
    /// docs/data-not-from-the-dump.md). The course (from just off the pier straight across, 130 m, in a lane 25 m either
    /// side) and the camera (the walk's own, behind the raft) are ours. A/D strokes, Space climbs back on, Esc to the campus.
    /// </summary>
    public sealed class RaftParty : CampusMinigame
    {
        /// <summary>Its place's id (CampusPlaces), reached from a disc on the campus (CampusDoors).</summary>
        public const string PlaceId = "rafting";
        const string Slug = "104-ep1-part8";
        const string Kosuzu = "小鈴", Sayaka = "さやか";
        const string Paddle = "mot_00_04320", Fall = "mot_00_04321", Float = "mot_00_04330", Lunge = "mot_00_04322";
        public const string BoatSound = "se_adv_boat_0001", SplashSound = "se_adv_waterfall_0001", RiseSound = "se_adv_waterrise_0001", SnapSound = "se_adv_woodcrush_0001";
        const string Splash = "ppadv346_watersplash_humansize";
        /// <summary>Ours (composed): the start, just off the pier's end; straight across is −z; the course and its lane (m).</summary>
        static readonly Vector3 Start = new Vector3(185f, 0, -108f);
        const float StartYaw = 180, Course = 130, HalfWidth = 25;
        const float CameraPitch = 16, CameraDistance = 4.2f;
        /// <summary>Ours: how far below the water her feet are while she floats (m), her chest at the waterline.</summary>
        const float FloatDepth = -1.15f;
        const string BestKey = "campus.rafting.best";
        /// <summary>Its one-time tips' ids (MinigameHud.Tip), and the branch's wear (%) at which the second shows.</summary>
        public const string TipSides = "rafting.sides", TipBranch = "rafting.branch";
        const float BranchTipAt = 60;

        public RaftRound Round { get; private set; }
        public Func<KeyCode, bool> KeyDown = Input.GetKeyDown;
        public GameObject Raft => raft;
        public GameObject Oar => oar;

        LakePlace.Built lake;
        Light sun;
        RaftHud hud;
        readonly Dictionary<string, GameObject> prefabs = new Dictionary<string, GameObject>();
        readonly Dictionary<string, (AnimationClip a, AnimationClip l)> motions = new Dictionary<string, (AnimationClip, AnimationClip)>();
        StoryScene.Item raftItem, wakeItem, branchItem;
        StoryScene.Item? brokenItem;
        float standing;
        GameObject raft, wake, oar;
        RaftRound.Phase phaseWas;
        int strokesWas;
        bool snappedWas;

        public override bool Running => Round != null;
        public override MinigameHud Hud => hud;

        protected override IEnumerator Build(Action<bool> done)
        {
            var scene = StoryScene.Load(Slug);
            if (scene == null) { done(false); yield break; }
            // (in the scene only Sayaka's raft is shown as an item; Kosuzu's offsets are the same kind of thing)
            var raftAt = scene.ItemOf(Sayaka, "raft");
            var wakeAt = scene.ItemOf(Sayaka, "watersplash_rack");
            var branchAt = scene.ItemOf(Kosuzu, "woodstick");
            var spawn = scene.PlaceOf(Kosuzu, 0, 2.5f);
            var water = scene.Props(0, 99).Find(p => p.id.StartsWith("ppadv339"));
            if (raftAt == null || wakeAt == null || branchAt == null || spawn == null || water.id == null)
            {
                Debug.LogError($"[campus] {Slug} doesn't have the crossing's staging");
                done(false);
                yield break;
            }
            (raftItem, wakeItem, branchItem) = (raftAt.Value, wakeAt.Value, branchAt.Value);
            // (the broken branch is hers at turn 2, as she goes in)
            brokenItem = scene.HeldAt(Kosuzu, "woodstick_broke1", 2, 0);
            // her height over the water as the scene stands her on the raft; in it, her chest at the waterline (ours: the
            // scene's own height, 0.015 m, left her standing on our water, its water plane's height in its prefab not
            // being in our data, and the floating motion treads water upright)
            standing = spawn.Value.position.y - water.pose.position.y;
            lake = LakePlace.Build(transform);
            if (lake == null) { done(false); yield break; }
            var ids = new List<string> { raftItem.id, wakeItem.id, branchItem.id, Splash };
            if (brokenItem != null) ids.Add(brokenItem.Value.id);
            foreach (var id in ids) if (!prefabs.ContainsKey(id)) yield return LoadProp(id, prefabs);
            if (prefabs[raftItem.id] == null || prefabs[branchItem.id] == null) { done(false); yield break; }
            foreach (var m in new[] { Paddle, Fall, Float, Lunge })
            {
                bool ok = false;
                yield return LoadMotion(m, motions, x => ok = x);
                if (!ok) { done(false); yield break; }
            }
            yield return CampusSound.Load(BoatSound, SplashSound, RiseSound, SnapSound);
            sun = StoryLight();
            LakePlace.Light(sun);
            done(true);
        }

        public override void Begin()
        {
            TakeCamera(true, CameraPitch, CameraDistance, LakePlace.Horizon);
            boot.Follow.yaw = StartYaw;
            hud = new RaftHud(boot.Hud) { Again = NewRound, Back = () => boot.LeaveGame() };
            boot.Player.held = true;
            boot.Player.wantSpeed = 0;
            boot.Player.Stand();
            NewRound();
        }

        void NewRound()
        {
            float fall = motions[Fall].a != null ? motions[Fall].a.length : 3.6f;
            float lunge = motions[Lunge].a != null ? motions[Lunge].a.length : 1.5f;
            Round = new RaftRound(Course, HalfWidth, fall, lunge + 1);
            hud.HideResult();
            phaseWas = RaftRound.Phase.Paddling;
            strokesWas = 0;
            snappedWas = false;
            OnBoard();
            Place();
        }

        /// <summary>Her on the raft with the branch, the wake from it, paddling.</summary>
        void OnBoard()
        {
            Attach(ref raft, raftItem);
            Attach(ref wake, wakeItem);
            Attach(ref oar, Round.snapped && brokenItem != null ? brokenItem.Value : branchItem);
            boot.Player.Act(motions[Paddle].a, motions[Paddle].l);
        }

        void Attach(ref GameObject go, StoryScene.Item item)
        {
            if (go != null) Destroy(go);
            go = prefabs.TryGetValue(item.id, out var p) && p != null ? StoryScene.Attach(boot.Player, p, item) : null;
        }

        void Drop(ref GameObject go)
        {
            if (go != null) Destroy(go);
            go = null;
        }

        /// <summary>Her where the round has the raft: along the course from the start, off its line, turned by its heading.</summary>
        void Place()
        {
            var r = Round;
            var forward = Quaternion.Euler(0, StartYaw, 0) * Vector3.forward;
            var right = Quaternion.Euler(0, StartYaw, 0) * Vector3.right;
            float up = r.phase == RaftRound.Phase.Floating ? FloatDepth : standing;
            var at = Start + forward * r.across + right * r.off;
            at.y = LakePlace.WaterY + up;
            float yaw = StartYaw + r.heading * Mathf.Rad2Deg;
            boot.Player.transform.SetPositionAndRotation(at, Quaternion.Euler(0, yaw, 0));
            boot.Follow.yaw = Mathf.MoveTowardsAngle(boot.Follow.yaw, yaw, 90 * Time.deltaTime);
        }

        void Update()
        {
            if (Round == null || boot.Player == null) return;
            hud.Tick();
            if (KeysBlocked()) return;
            if (KeyDown(KeyCode.Escape)) { boot.LeaveGame(); return; }
            var r = Round;
            if (r.phase == RaftRound.Phase.Result)
            {
                // (not the first second: Space may still be being pressed from climbing back on)
                if (r.phaseTime >= 1 && (KeyDown(KeyCode.Space) || KeyDown(KeyCode.Return))) NewRound();
                r.Update(Time.deltaTime, 0, false);
                return;
            }
            int stroke = (KeyDown(KeyCode.D) || KeyDown(KeyCode.RightArrow) ? 1 : 0) - (KeyDown(KeyCode.A) || KeyDown(KeyCode.LeftArrow) ? 1 : 0);
            r.Update(Time.deltaTime, stroke, KeyDown(KeyCode.Space));
            if (r.strokes != strokesWas) { strokesWas = r.strokes; CampusSound.Play(this, BoatSound, 0.8f); }
            if (r.snapped && !snappedWas)
            {
                snappedWas = true;
                CampusSound.Play(this, SnapSound);
                if (brokenItem != null) Attach(ref oar, brokenItem.Value);
                hud.Shout("BRANCH SNAPPED", HudKit.Orange, 0, "Weaker strokes now");
            }
            if (r.phase != phaseWas)
            {
                switch (r.phase)
                {
                    case RaftRound.Phase.Paddling: CampusSound.Play(this, RiseSound); OnBoard(); break;
                    case RaftRound.Phase.Capsized: OnCapsize(); break;
                    case RaftRound.Phase.Floating: OnFloat(); break;
                    case RaftRound.Phase.Finished: OnFinish(); break;
                    case RaftRound.Phase.Result: OnResult(); break;
                }
                phaseWas = r.phase;
            }
            Place();
            if (r.phase != RaftRound.Phase.Result)
            {
                hud.Show(r);
                if (r.phase == RaftRound.Phase.Floating) hud.Hint(Part.Words("Tap"), Part.Key("Space", pulse: true), Part.Words("fast"), Part.Gap, Part.Words("Climb on"));
                else if (r.phase == RaftRound.Phase.Paddling) hud.Hint(Part.Key("A"), Part.Key("D"), Part.Words("Paddle"));
                else hud.Hint();
                if (r.phase == RaftRound.Phase.Paddling && r.strokes > 0) hud.Tip(TipSides, "Switch sides each stroke");
                if (!r.snapped && r.branch < BranchTipAt) hud.Tip(TipBranch, "Rest or the branch wears");
            }
        }

        void OnCapsize()
        {
            boot.Player.Act(motions[Fall].a, motions[Fall].l);
            CampusSound.Play(this, SplashSound);
            hud.Shout("CAPSIZED", HudKit.Orange);
        }

        /// <summary>In the water: the raft and the wake gone, floating (04330), with the human-sized splash where she went in.</summary>
        void OnFloat()
        {
            Drop(ref raft);
            Drop(ref wake);
            Drop(ref oar); // (gone under with her, as the scene takes her broken branch)
            boot.Player.Act(motions[Float].a, motions[Float].l);
            if (prefabs.TryGetValue(Splash, out var s) && s != null)
                Destroy(Instantiate(s, boot.Player.transform.position, Quaternion.identity, transform), 3f);
        }

        void OnFinish()
        {
            boot.Player.Act(motions[Lunge].a, motions[Lunge].l);
            hud.Shout("Made it across!", HudKit.Pink);
        }

        void OnResult()
        {
            var r = Round;
            // (back on the raft for the result, if time ran out while she was in the water)
            OnBoard();
            // (the best is the quickest crossing, in hundredths of a second; one not finished isn't kept)
            var (best, newBest) = r.finished ? SaveBest(BestKey, Mathf.RoundToInt(r.time * 100), lowerIsBetter: true)
                : (PlayerPrefs.GetInt(BestKey, int.MaxValue), false);
            hud.ShowResult(r, best, newBest);
            hud.Hint();
        }

        public override void Cleanup()
        {
            Drop(ref raft);
            Drop(ref wake);
            Drop(ref oar);
            if (boot.Player != null) boot.Player.ClearAct();
            RestoreCamera();
            hud?.Destroy();
            hud = null;
            Round = null; // (its Update stops: the scene goes over the next frames)
        }

        void OnDestroy()
        {
            lake?.Destroy();
            hud?.Destroy();
        }
    }
}
