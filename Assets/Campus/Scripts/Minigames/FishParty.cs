using System;
using System.Collections;
using System.Collections.Generic;
using UnityEngine;
using Part = HasuCampus.HudKit.Part;

namespace HasuCampus
{
    /// <summary>
    /// Fishing from 蓮ノ湖's pier (M10c, #39): the lake from the 蓮を散歩 mirror's backup (LakePlace, by the user's source
    /// order: the game has the lake only as 2D pictures) in its daylight, and the story's own fishing: the rod as
    /// Tsuzuri holds it, its line out, standing (mot_00_04311, ppadv303 in her right hand at 103-ep17-part5's offsets);
    /// the bite's sound (se_adv_loop_drown_0001) and Hime's snatch of the rod (05270, the rod in her left hand at
    /// 104-ep6-part4's offsets); the catch's splash (se_adv_waterrise_0001), the fish on the line (ppadv613_getfish in her
    /// right hand), her look at it and holding it up (05280, 05281), as that scene plays them. The rules are FishRound's
    /// (borrowed: docs/data-not-from-the-dump.md). Where she stands, the pier's end, and the camera (the walk's own) are
    /// ours. Space: hold and let go in the fight (a press to strike at the bite); Esc back to the campus.
    /// </summary>
    public sealed class FishParty : CampusMinigame
    {
        /// <summary>Its place's id (CampusPlaces), reached from a disc on the campus (CampusDoors).</summary>
        public const string PlaceId = "fishing";
        const string RodScene = "103-ep17-part5", CatchScene = "104-ep6-part4";
        const string Tsuzuri = "綴理", Hime = "姫芽";
        const string Stand = "mot_00_04311", Snatch = "mot_00_05270", Look = "mot_00_05280", Show = "mot_00_05281";
        public const string BiteSound = "se_adv_loop_drown_0001", CatchSound = "se_adv_waterrise_0001";
        /// <summary>Ours (composed): the pier's end (its deck, from the mirror's lakeside), facing out over the lake.</summary>
        static readonly Vector3 PierEnd = new Vector3(185f, -18.9f, -104.5f);
        const float PierYaw = 180;
        const float CameraPitch = 14, CameraDistance = 3.2f;
        const string BestKey = "campus.fishing.best";
        /// <summary>Its one-time tips' ids (MinigameHud.Tip).</summary>
        public const string TipWait = "fishing.wait", TipLine = "fishing.line";
        /// <summary>Ours (composed): a nibble twitches the rod (°, s) and plays the bite's sound softly.</summary>
        const float TwitchAngle = 5, TwitchTime = 0.3f, NibbleVolume = 0.35f;
        public static int? FixedSeed;

        public FishRound Round { get; private set; }
        public Func<KeyCode, bool> KeyHeld = Input.GetKey, KeyDown = Input.GetKeyDown;
        public GameObject Rod => rod;
        public GameObject Catch => fishOnLine;

        LakePlace.Built lake;
        Light sun;
        FishHud hud;
        readonly Dictionary<string, GameObject> prefabs = new Dictionary<string, GameObject>();
        readonly Dictionary<string, (AnimationClip a, AnimationClip l)> motions = new Dictionary<string, (AnimationClip, AnimationClip)>();
        StoryScene.Item rodStanding, rodFighting, fishItem;
        GameObject rod, fishOnLine;
        AudioSource biting;
        FishRound.Phase phaseWas;
        int endedWas, nibbledWas;
        Quaternion rodRest;
        float twitchAt = -99;
        AudioSource nibbling;
        bool heldUp;

        public override bool Running => Round != null;
        public override MinigameHud Hud => hud;

        protected override IEnumerator Build(Action<bool> done)
        {
            var rods = StoryScene.Load(RodScene);
            var catches = StoryScene.Load(CatchScene);
            var standing = rods?.ItemOf(Tsuzuri, "rod01");
            var fighting = catches?.HeldAt(Hime, "rod", 42, 99);
            var onLine = catches?.HeldAt(Hime, "getfish", 42, 99);
            if (standing == null || fighting == null || onLine == null) { Debug.LogError("[campus] the fishing scenes' rod and fish aren't there"); done(false); yield break; }
            (rodStanding, rodFighting, fishItem) = (standing.Value, fighting.Value, onLine.Value);
            lake = LakePlace.Build(transform);
            if (lake == null) { done(false); yield break; }
            foreach (var id in new[] { rodStanding.id, rodFighting.id, fishItem.id }) if (!prefabs.ContainsKey(id)) yield return LoadProp(id, prefabs);
            if (prefabs[rodStanding.id] == null || prefabs[rodFighting.id] == null || prefabs[fishItem.id] == null) { done(false); yield break; }
            foreach (var m in new[] { Stand, Snatch, Look, Show })
            {
                bool ok = false;
                yield return LoadMotion(m, motions, x => ok = x);
                if (!ok) { done(false); yield break; }
            }
            yield return CampusSound.Load(BiteSound, CatchSound);
            sun = StoryLight();
            LakePlace.Light(sun);
            done(true);
        }

        public override void Begin()
        {
            TakeCamera(true, CameraPitch, CameraDistance, LakePlace.Horizon);
            boot.Follow.yaw = PierYaw;
            hud = new FishHud(boot.Hud) { Again = NewRound, Back = () => boot.LeaveGame() };
            boot.Player.held = true;
            boot.Player.wantSpeed = 0;
            boot.Player.Stand();
            var at = Physics.Raycast(PierEnd + Vector3.up * 1.5f, Vector3.down, out var hit, 3f) ? hit.point : PierEnd;
            boot.Player.PlaceAt(at, PierYaw);
            NewRound();
        }

        void NewRound()
        {
            float land = (motions[Look].a != null ? motions[Look].a.length : 1.5f) + (motions[Show].a != null ? motions[Show].a.length : 0.8f) + 0.6f;
            Round = new FishRound(land, FixedSeed ?? Environment.TickCount);
            hud.HideResult();
            phaseWas = FishRound.Phase.Waiting; // (OnWait now: not again on the first frame)
            endedWas = 0;
            OnWait();
        }

        void Update()
        {
            if (Round == null || boot.Player == null) return;
            hud.Tick();
            if (KeysBlocked()) return;
            if (KeyDown(KeyCode.Escape)) { boot.LeaveGame(); return; }
            if (Round.phase == FishRound.Phase.Result)
            {
                if (KeyDown(KeyCode.Space) || KeyDown(KeyCode.Return)) NewRound();
                return;
            }
            Round.Update(Time.deltaTime, KeyHeld(KeyCode.Space), KeyDown(KeyCode.Space));
            var r = Round;
            if (r.phase == FishRound.Phase.Waiting && r.nibbled > nibbledWas) OnNibble();
            nibbledWas = r.phase == FishRound.Phase.Waiting ? r.nibbled : 0;
            Twitch();
            if (r.ended != endedWas) { endedWas = r.ended; OnEnded(); }
            if (r.phase != phaseWas)
            {
                switch (r.phase)
                {
                    case FishRound.Phase.Waiting: OnWait(); break;
                    case FishRound.Phase.Bite: OnBite(); break;
                    case FishRound.Phase.Fight: OnFight(); break;
                    case FishRound.Phase.Result: OnResult(); break;
                }
                phaseWas = r.phase;
            }
            // (her look at the fish over, she holds it up: once)
            if (r.phase == FishRound.Phase.Landing && !heldUp && fishOnLine != null && boot.Player.ActInLoop && r.phaseTime > 1f)
            {
                heldUp = true;
                boot.Player.Act(motions[Show].a, motions[Show].l);
            }
            if (r.phase != FishRound.Phase.Result)
            {
                hud.Show(r);
                // (no prompt while she waits: pressing then only scares the fish)
                if (r.phase == FishRound.Phase.Bite) hud.Hint(Part.Key("Space"), Part.Words("Hook"));
                else if (r.phase == FishRound.Phase.Fight) hud.Hint(Part.Words("Hold"), Part.Key("Space"), Part.Words("Reel in"));
                else hud.Hint();
            }
        }

        void Hold(StoryScene.Item item)
        {
            if (rod != null) Destroy(rod);
            rod = StoryScene.Attach(boot.Player, prefabs[item.id], item);
            if (rod != null) rodRest = rod.transform.localRotation;
        }

        /// <summary>A nibble: the rod twitches and the bite's sound plays softly, for a moment.</summary>
        void OnNibble()
        {
            twitchAt = Time.time;
            CampusSound.Stop(this, nibbling, 0);
            nibbling = CampusSound.Play(this, BiteSound, NibbleVolume);
        }

        void Twitch()
        {
            float t = Time.time - twitchAt;
            if (nibbling != null && t >= TwitchTime) { CampusSound.Stop(this, nibbling, 0.15f); nibbling = null; }
            if (rod == null || t > TwitchTime + Time.deltaTime) return;
            float a = t < TwitchTime ? TwitchAngle * Mathf.Sin(t / TwitchTime * Mathf.PI * 2) : 0;
            rod.transform.localRotation = rodRest * Quaternion.Euler(a, 0, 0);
        }

        /// <summary>Rod out, line in the water: the story's standing pose with the rod (04311).</summary>
        void OnWait()
        {
            if (fishOnLine != null) { Destroy(fishOnLine); fishOnLine = null; }
            StopBite();
            Hold(rodStanding);
            boot.Player.Act(motions[Stand].a, motions[Stand].l);
            hud.Tip(TipWait, "Wait for the bite");
        }

        void OnBite()
        {
            CampusSound.Stop(this, nibbling, 0);
            nibbling = null;
            biting = CampusSound.Play(this, BiteSound, 1, 0, loop: true);
            hud.Callout("BITE!", Round.biteWindow);
        }

        /// <summary>Struck: she snatches the rod up (05270), into her left hand as Hime's.</summary>
        void OnFight()
        {
            Hold(rodFighting);
            boot.Player.Act(motions[Snatch].a, motions[Snatch].l);
            hud.HideCallout();
            hud.Tip(TipLine, "Keep the marker in the bright band");
        }

        void OnEnded()
        {
            var r = Round;
            StopBite();
            if (r.lastLoss == FishRound.Loss.None)
            {
                CampusSound.Play(this, CatchSound);
                heldUp = false;
                fishOnLine = StoryScene.Attach(boot.Player, prefabs[fishItem.id], fishItem);
                boot.Player.Act(motions[Look].a, motions[Look].l);
                hud.Shout("CAUGHT", HudKit.Pink, r.lastPoints, r.fish.name);
            }
            else
            {
                hud.HideCallout();
                var (word, cause) = r.lastLoss == FishRound.Loss.Scared ? ("TOO SOON", "It swam off") : r.lastLoss == FishRound.Loss.Late ? ("TOO LATE", "It let go") :
                                    r.lastLoss == FishRound.Loss.Snapped ? ("SNAPPED", "Line too tight") : ("GOT AWAY", "Line too slack");
                hud.Shout(word, HudKit.Orange, 0, cause);
            }
        }

        void StopBite()
        {
            CampusSound.Stop(this, biting, 0.3f);
            biting = null;
        }

        void OnResult()
        {
            StopBite();
            Hold(rodStanding);
            boot.Player.Act(motions[Stand].a, motions[Stand].l);
            var (best, newBest) = SaveBest(BestKey, Round.score);
            hud.ShowResult(Round, best, newBest);
            hud.Hint();
        }

        public override void Cleanup()
        {
            StopBite();
            CampusSound.Stop(this, nibbling, 0);
            nibbling = null;
            if (rod != null) Destroy(rod);
            if (fishOnLine != null) Destroy(fishOnLine);
            rod = fishOnLine = null;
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
