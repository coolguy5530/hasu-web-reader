using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using HasuCampus;
using Newtonsoft.Json.Linq;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.TestTools;
using Object = UnityEngine.Object;

/// <summary>
/// The 1st music hall's four Fes×LIVE concerts (M17d, #67) through the real walk, from the local live store and audio:
/// - `FourConcertsAtTheirFixedTimes`: the hall in December's version (22) lists all four; Start performance on the floor
///   in front of the stage; each concert from the picker, three of them reloading the hall in their own version first
///   (D7: the season stays December) and the December hall back after; one song each on a fixed clock, every performer's
///   hips, head, elbows and wrists at its five fixed times against the browser's LiveStage (out/live-reference,
///   tools/live_reference.mjs: within 2 cm) and her arms' and legs' bones turned as the browser's (the 2023 recordings
///   keeping each limb's twist: against what Unity's own distribution would make of them too); faces and lips moving,
///   feet on the stage; the walk back after each. Pictures out/unity_hall1_*.png and a clip a concert (hall1-&lt;live&gt;).
/// - `GapsHoldThePose`: in the Halloween hall (19), the stretch of 10月度 第1部 with a gap in its recording (856.7–896.7 s,
///   during the change of set, everyone on stage; no song has one): the performers hold their last frame and the chip says
///   "No recording here", then move on after it.
/// - `AudioOnTheShowsClock`: a song of each concert as Unity decodes its own Ogg (tools/make_live_audio.py) against the
///   show's audio decoded by ffmpeg (within one motion frame), the session's clock on the audio's samples; then a failure
///   mid-song and missing audio (refused before the hall reloads), each giving back the walk and the season's hall.
///   [CAMPUS_HUD_SHOTS=1] node tools/run_unity.mjs -runTests -testPlatform PlayMode -testFilter CampusHallConcertTest \
///     -testResults "$PWD/out/hall1.xml" -logFile "$PWD/out/hall1.log"
/// </summary>
public class CampusHallConcertTest : CampusPlayModeTest
{
    sealed class Clock : IPerformanceTrack
    {
        public float seconds, length = 200;
        public Exception fail;
        public bool disposed;
        public (float position, float length) Read() => fail != null ? throw fail : (seconds, length);
        public void Dispose() => disposed = true;
    }

    /// <summary>The concerts in the order played: December's in its own version first, then the three reloading.</summary>
    static readonly string[] Order = { "fes-20231228", "fes-20231030", "fes-20231030-2", "fes-20240229" };

    static JObject Reference(string live)
    {
        var file = Path.Combine(BundleStore.OutDir, "live-reference", live + ".json");
        if (!File.Exists(file)) Assert.Inconclusive($"No reference at {file}: run node --experimental-transform-types tools/live_reference.mjs {live}");
        return JObject.Parse(File.ReadAllText(file));
    }

    static IEnumerator Boot(Action<CampusBootstrap> done)
    {
        var boot = new GameObject("Campus").AddComponent<CampusBootstrap>();
        boot.spawnMembers = false;
        CampusBootstrap.VirtualStick = Vector2.zero;
        // (by the clock, not frames: a first boot in a run compiles shaders and loads bundles at any frame rate)
        for (float t0 = Time.realtimeSinceStartup; boot.state == CampusBootstrap.State.Loading && Time.realtimeSinceStartup - t0 < 900;) yield return null;
        Assert.AreEqual(CampusBootstrap.State.Ready, boot.state);
        done(boot);
    }

    static IEnumerator Frames(int n)
    {
        for (int i = 0; i < n; i++) yield return null;
    }

    /// <summary>Into the 1st music hall (its version for the season), the hall's venue there.</summary>
    static IEnumerator IntoTheHall(CampusBootstrap boot, string version)
    {
        yield return boot.GoTo(HallConcerts.First.Place);
        Assert.AreEqual(version, boot.Place, "the season's version of the hall");
        Assert.AreEqual(HallConcerts.First.Place, boot.LogicalPlace);
        if (HallVenue(boot) == null) Assert.Inconclusive("No hall concerts: the local live store, the hall's figures or stageCameras.json is missing");
    }

    static PerformanceVenues.Venue HallVenue(CampusBootstrap boot) =>
        boot.Performances.Venues.All.FirstOrDefault(v => v.Id == HallConcerts.First.VenueId && v.Place == boot.Place);

    /// <summary>The hall's floor in front of the stage, a few rows back, under the Arena camera.</summary>
    static Vector3 Floor()
    {
        Assert.IsTrue(Physics.Raycast(new Vector3(0, 1, 9), Vector3.down, out var hit, 5, ~0, QueryTriggerInteraction.Ignore), "the hall's floor");
        return hit.point;
    }

    /// <summary>How much of a picture is the error shader's magenta, and whether one colour covers nearly all of it.</summary>
    internal static void CheckPicture(Texture2D image, string name)
    {
        var px = image.GetPixels32();
        int magenta = px.Count(p => p.r > 240 && p.b > 240 && p.g < 20);
        var top = px.GroupBy(p => (p.r >> 3, p.g >> 3, p.b >> 3)).Max(g => g.Count());
        Assert.Less(magenta, px.Length / 500, $"{name}: the error shader (a cold Metal cache: run once from Terminal.app)");
        Assert.Less(top, px.Length * 0.95f, $"{name}: nothing drawn");
    }

    static float BlendShapeSum(LivePerformer p)
    {
        float sum = 0;
        foreach (var r in p.Model.GetComponentsInChildren<SkinnedMeshRenderer>())
            if (r.sharedMesh != null)
                for (int i = 0; i < r.sharedMesh.blendShapeCount; i++) sum += r.GetBlendShapeWeight(i) * (i + 1);
        return sum;
    }

    static Vector3 V(JToken a) => new Vector3((float)a[0], (float)a[1], (float)a[2]);
    static Quaternion Q(JToken a) => new Quaternion((float)a[0], (float)a[1], (float)a[2], (float)a[3]);

    static readonly HumanBodyBones[] Joints = { HumanBodyBones.LeftLowerArm, HumanBodyBones.RightLowerArm, HumanBodyBones.LeftHand, HumanBodyBones.RightHand };
    static readonly HumanBodyBones[] Turned =
    {
        HumanBodyBones.LeftUpperArm, HumanBodyBones.LeftLowerArm, HumanBodyBones.RightUpperArm, HumanBodyBones.RightLowerArm,
        HumanBodyBones.LeftUpperLeg, HumanBodyBones.LeftLowerLeg, HumanBodyBones.RightUpperLeg, HumanBodyBones.RightLowerLeg,
    };

    /// <summary>E at the venue, a concert from the list, then its song.</summary>
    static IEnumerator Pick(CampusBootstrap boot, int show, int song, int songs)
    {
        boot.KeyDown = k => k == KeyCode.E;
        yield return null;
        boot.KeyDown = _ => false;
        Assert.IsTrue(boot.Menu.Open, "the concerts");
        Assert.AreEqual(HallConcerts.First.Lives.Length, boot.Menu.Count, "all four concerts in every version of the hall (D7)");
        yield return Frames(10);
        boot.Menu.Pick(show);
        Assert.IsTrue(boot.Menu.Open, "its songs");
        Assert.AreEqual(songs, boot.Menu.Count, "its songs only (D12)");
        yield return Frames(10);
        boot.Menu.Pick(song);
    }

    [UnityTest, Timeout(3600000)]
    public IEnumerator FourConcertsAtTheirFixedTimes()
    {
        LogAssert.ignoreFailingMessages = true; // Missing scripts in the game bundles.
        Time.captureFramerate = 30;
        var refs = Order.ToDictionary(l => l, Reference);
        var cam = new GameObject("Main Camera") { tag = "MainCamera" }.AddComponent<Camera>();
        CampusBootstrap boot = null;
        yield return Boot(b => boot = b);
        var ui = CampusPictures.HudShots ? new RenderTexture(1280, 720, 24) : null;
        if (ui) boot.Hud.Panel.targetTexture = ui;
        var clock = new Clock();
        LiveShow.ClockForChecks = (c, s) =>
        {
            clock.length = s.Length;
            clock.seconds = 0;
            clock.disposed = false;
            return clock;
        };
        var summary = new List<string>();
        try
        {
            Assert.AreEqual(CampusSeason.Season.WinterDec, boot.Season);
            yield return IntoTheHall(boot, "22");
            var venue = HallVenue(boot);
            var shows = venue.Shows.Cast<LiveShow>().ToList();
            CollectionAssert.AreEqual(HallConcerts.First.Lives, shows.Select(s => s.LiveId), "the four, in date order");
            CollectionAssert.AreEqual(new[] { "19", "18", "22", "25" }, shows.Select(s => s.Stage), "each on the hall's version it was held in (第2部 on 18, not its timelines' 20)");
            CollectionAssert.AreEqual(new[] { 6, 3, 5, 6 }, shows.Select(s => s.Songs.Count), "their songs");
            CollectionAssert.AreEqual(new[] { "103期10月度Fes×LIVE 第1部", "103期10月度Fes×LIVE 第2部", "103期12月度Fes×LIVE", "103期2月度Fes×LIVE" }, shows.Select(s => s.Title));
            Assert.IsTrue(shows.All(s => !s.HasCrowd && s.Songs.All(x => x.Note == HallConcerts.First.Note)), "no crowd tracks, and the chip says no song lighting or crowd tracks");
            Assert.IsTrue(shows.All(s => s.Songs.All(x => !x.Recording.GapDuring(x.Start, x.End))), "no song falls in a gap of its recording");
            CollectionAssert.AreEqual(new[] { false, false, false, true }, shows.Select(s => s.Recording.TwistDistribution), "the 2023 recordings keep their twist");
            Assert.AreEqual("Overture", shows[3].Songs[0].Title, "2月度's Overture keeps its chapter's name");

            // Out of reach where she comes in (on the stage) and at the back; in reach on the floor in front of the stage.
            Assert.IsFalse(venue.InReach(boot.Player.transform.position), $"where she comes in, {boot.Player.transform.position}");
            Assert.IsFalse(venue.InReach(new Vector3(0, -1.27f, 30)), "the back of the hall");
            var stand = Floor();
            Assert.IsTrue(venue.InReach(stand), $"the floor in front of the stage {stand}");
            boot.Player.PlaceAt(stand, 180);
            boot.Follow.yaw = 180;
            boot.Follow.pitch = 8;
            yield return Frames(20);
            Assert.AreEqual(HallConcerts.First.VenueId, boot.Performances.VenueHere?.Id);
            Assert.AreEqual("Start performance", boot.Hud.PromptText);
            var at = boot.Player.transform.position;
            float yaw = boot.Player.transform.eulerAngles.y;
            string outfit = boot.playerCostume;
            float lens = cam.fieldOfView;

            // Before: the Arena camera's view of the December stage, nothing on it; and the walk's.
            var arena = shows[2].Cameras[0];
            Assert.AreEqual("Arena", arena.name);
            var still = new GameObject("Arena (before)").AddComponent<Camera>();
            still.CopyFrom(cam);
            still.transform.SetPositionAndRotation(arena.position, Quaternion.Euler(arena.euler));
            still.fieldOfView = arena.fov;
            still.enabled = false;
            Shot(still, "unity_hall1_before", 1280, 720, t => CheckPicture(t, "before"));
            Object.Destroy(still.gameObject);
            CampusPictures.Shot(cam, "unity_hall1_walk_before", 1280, 720, ui);

            void CheckWalkBack(string when, string version)
            {
                Assert.IsFalse(boot.Performing, when);
                Assert.AreEqual(version, boot.Place, $"{when}: the season's hall");
                Assert.AreEqual(CampusSeason.Season.WinterDec, boot.Season, $"{when}: the season unchanged");
                Assert.IsFalse(boot.InConcertVersion, when);
                Assert.Less(Vector3.Distance(at, boot.Player.transform.position), 0.1f, $"{when}: her spot");
                Assert.AreEqual(yaw, boot.Player.transform.eulerAngles.y, 1f, $"{when}: her facing");
                Assert.AreEqual(outfit, boot.playerCostume, $"{when}: her outfit");
                Assert.IsTrue(boot.Follow.enabled, when);
                Assert.IsFalse(boot.Player.held, when);
                Assert.AreEqual(lens, cam.fieldOfView, 0.01f, $"{when}: the lens");
                Assert.IsFalse(boot.Player.GetComponentsInChildren<Renderer>().Any(r => r.forceRenderingOff), $"{when}: she's shown");
                Assert.AreEqual(HallConcerts.First.VenueId, boot.Performances.VenueHere?.Id, $"{when}: in reach again");
                Assert.IsTrue(boot.ActiveDoors.All(d => d.marker.activeSelf), $"{when}: the discs back");
            }

            var errors = new List<string>();
            foreach (var live in Order)
            {
                var reference = refs[live];
                var listed = HallVenue(boot).Shows.Cast<LiveShow>().ToList();
                int showIndex = listed.FindIndex(s => s.LiveId == live);
                var listedShow = listed[showIndex];
                string timeline = (string)reference["song"]["timeline"];
                int songIndex = listedShow.Songs.ToList().FindIndex(s => s.Segment.timeline == timeline);
                Assert.GreaterOrEqual(songIndex, 0, $"{live}: {timeline} in its songs");
                string version = listedShow.Stage;
                bool reloads = version != boot.Place;
                var clip = ClipRecorder.Begin("hall1-" + live, cam, ui, () => (boot.Busy && !boot.Performing) || (boot.Concert(live)?.Preparing ?? false));
                yield return Frames(15);
                yield return Pick(boot, showIndex, songIndex, listedShow.Songs.Count);
                // (a concert of another version: the hall reloads in its version, then the song starts there)
                for (int i = 0; i < 9000 && !boot.Performing; i++) yield return null;
                Assert.IsTrue(boot.Performing, $"{live}: started");
                Assert.AreEqual(version, boot.Place, $"{live}: in the hall's version it was held in");
                Assert.AreEqual(reloads, boot.InConcertVersion, $"{live}: reloaded for it");
                Assert.AreEqual(CampusSeason.Season.WinterDec, boot.Season, $"{live}: the season unchanged (D7)");
                var show = boot.Concert(live);
                Assert.AreSame(show, boot.Performances.Show);
                var song = show.Songs[songIndex];
                Assert.Less(Vector3.Distance(at, boot.Player.transform.position), 0.1f, $"{live}: she stands where she stood");
                Assert.IsFalse(boot.Player.GetComponentsInChildren<Renderer>().Any(r => r.forceRenderingOff), $"{live}: she watches as herself");
                for (float waited = 0; show.Preparing && waited < 180; waited += Time.unscaledDeltaTime) yield return null;
                Assert.IsFalse(show.Preparing, $"{live}: the performers loaded");
                yield return Frames(2);
                Assert.AreEqual(song.Title, boot.Hud.ConcertTitle);
                Assert.IsTrue(boot.ActiveDoors.Count > 0 && boot.ActiveDoors.All(d => !d.marker.activeSelf), $"{live}: the walk's discs out of sight (the way out is on the stage)");
                Assert.AreEqual(HallConcerts.First.Note, boot.Hud.ConcertNote);
                Assert.AreEqual("Arena", boot.Hud.ConcertView);
                Assert.AreEqual("Walk in the audience", boot.Hud.ConcertWalk);
                Assert.Less(Vector3.Distance(cam.transform.position, show.Cameras[0].position), 1e-3f, $"{live}: the Arena camera");
                foreach (var p in show.Performers)
                {
                    Assert.AreEqual(show.Recording.TwistDistribution, p.PoseAvatar == p.Body.avatar, $"{p.Model.name}: its own Avatar only where twist is distributed");
                    Assert.IsTrue(p.PoseAvatar.isHuman);
                }

                // The five fixed times against the browser's: hips, head, elbows and wrists, and the limbs' turn.
                float worst = 0, worstTurn = 0, twistedTurn = 0;
                int checkedPoses = 0;
                foreach (var t in reference["fixed"].Select(x => (float)x))
                {
                    clock.seconds = t - song.Start;
                    yield return null;
                    Assert.AreEqual(t, show.ShowTime, 1e-3f);
                    foreach (var m in ((JObject)reference["members"]).Properties())
                    {
                        var pose = m.Value["poses"].First(p => Mathf.Abs((float)p["t"] - t) < 1e-3f);
                        var performer = show.PerformerOf(int.Parse(m.Name));
                        Assert.IsNotNull(performer, $"{live}: {m.Value["name"]} loaded");
                        Assert.AreEqual((bool)pose["visible"], performer.Shown, $"{live}: {m.Value["name"]} on stage at {t:F2}");
                        if (!(bool)pose["visible"]) continue;
                        checkedPoses++;
                        float dh = Vector3.Distance(V(pose["hips"]), performer.Bone(HumanBodyBones.Hips));
                        float dd = Vector3.Distance(V(pose["head"]), performer.Bone(HumanBodyBones.Head));
                        float dj = Joints.Max(b => Vector3.Distance(V(pose["limbs"][b.ToString()]["pos"]), performer.Bone(b)));
                        float turn = Turned.Max(b => Quaternion.Angle(Q(pose["limbs"][b.ToString()]["rot"]), performer.Body.GetBoneTransform(b).rotation));
                        float twisted = pose["twisted"] == null ? 0 :
                            Turned.Max(b => Quaternion.Angle(Q(pose["twisted"][b.ToString()]["rot"]), performer.Body.GetBoneTransform(b).rotation));
                        worst = Mathf.Max(worst, dh, dd, dj);
                        worstTurn = Mathf.Max(worstTurn, turn);
                        twistedTurn = Mathf.Max(twistedTurn, twisted);
                        Debug.Log($"CAMPUS hall1 pose {live} {m.Value["name"]} at {t:F3}: hips {dh * 100:F2} cm, head {dd * 100:F2} cm, elbows and wrists {dj * 100:F2} cm, " +
                                  $"limbs turned {turn:F2}° from the browser's" + (pose["twisted"] != null ? $" ({twisted:F1}° from Unity's twist distribution of the same muscles)" : ""));
                        if (dh > 0.02f || dd > 0.02f || dj > 0.02f) errors.Add($"{live} {m.Value["name"]} {t:F2}: hips {dh * 100:F2}, head {dd * 100:F2}, joints {dj * 100:F2} cm");
                        if (turn > 1) errors.Add($"{live} {m.Value["name"]} {t:F2}: limbs {turn:F2}° from the browser's");
                    }
                }
                Assert.Greater(checkedPoses, 0, $"{live}: poses checked");
                // The Avatar rebuild takes the twist shares as Unity's distribution does (these costumes keep 1, 0, 1, 0 and
                // these recordings carry no forearm or shin roll, so their own distribution changes nothing): one performer's
                // last pose through her Avatar rebuilt as it is (as her own), and keeping half of each limb's roll (as the
                // browser's solver with those shares)
                if (!show.Recording.TwistDistribution)
                {
                    var m = ((JObject)reference["members"]).Properties().First(x => x.Value["poses"].Last()["half"] != null);
                    var pose = m.Value["poses"].Last();
                    var p = show.PerformerOf(int.Parse(m.Name));
                    var hp = p.Pose;
                    var asIs = LivePerformer.TwistKept(p.Body, null);
                    var halfAvatar = LivePerformer.TwistKept(p.Body, 0.5f);
                    float Through(Avatar a, Func<HumanBodyBones, float> off)
                    {
                        var h = new HumanPoseHandler(a, p.Body.transform);
                        var copy = hp;
                        h.SetHumanPose(ref copy);
                        h.Dispose();
                        return Turned.Max(off);
                    }
                    var own = Turned.ToDictionary(b => b, b => Quaternion.identity);
                    Through(p.Body.avatar, b => { own[b] = p.Body.GetBoneTransform(b).rotation; return 0; });
                    float rebuilt = Through(asIs, b => Quaternion.Angle(own[b], p.Body.GetBoneTransform(b).rotation));
                    float half = Through(halfAvatar, b => Quaternion.Angle(Q(pose["half"][b.ToString()]["rot"]), p.Body.GetBoneTransform(b).rotation));
                    float halfFromKept = Turned.Max(b => Quaternion.Angle(Q(pose["half"][b.ToString()]["rot"]), Q(pose["limbs"][b.ToString()]["rot"])));
                    Object.Destroy(asIs);
                    Object.Destroy(halfAvatar);
                    Debug.Log($"CAMPUS hall1 twist shares {live} {m.Value["name"]}: her Avatar rebuilt as it is within {rebuilt:F3}° of her own; " +
                              $"keeping half of each limb's roll, within {half:F3}° of the browser's (which turns her limbs up to {halfFromKept:F1}° from the recording's)");
                    if (rebuilt > 0.01f) errors.Add($"{live}: the rebuilt Avatar {rebuilt:F3}° from her own");
                    if (half > 1) errors.Add($"{live}: half-twist {half:F2}° from the browser's");
                    Assert.Greater(halfFromKept, 1, $"{live}: the half shares change something to check");
                }
                summary.Add($"{live} {song.Title}: {checkedPoses} poses, worst {worst * 100:F2} cm, limbs within {worstTurn:F2}°" +
                            (show.Recording.TwistDistribution ? "" : $" (Unity's twist distribution would be off by up to {twistedTurn:F1}°)"));

                // Play from 30 s: faces and lips move, feet on the stage, the props in hand.
                var drawn = show.Performers.Where(p => p.Shown).ToList();
                var faces = new List<float>();
                float lowestFoot = float.MaxValue;
                for (int i = 0; i < 180; i++)
                {
                    clock.seconds = 30 + i / 30f;
                    yield return null;
                    var shown = show.Performers.Where(p => p.Shown).ToList();
                    if (i % 15 == 0 && shown.Count > 0) faces.Add(shown.Sum(BlendShapeSum));
                    foreach (var p in shown) lowestFoot = Mathf.Min(lowestFoot, p.Bone(HumanBodyBones.LeftFoot).y, p.Bone(HumanBodyBones.RightFoot).y);
                    if (i == 90) Shot(cam, $"unity_hall1_{live}_arena", 1280, 720, t => CheckPicture(t, live + " arena"));
                }
                Assert.Greater(faces.Distinct().Count(), 4, $"{live}: faces and lips move");
                Assert.That(lowestFoot, Is.InRange(-0.06f, 0.2f), $"{live}: feet on the stage");
                Debug.Log($"CAMPUS hall1 {live}: feet from {lowestFoot:F3} m; face states {faces.Distinct().Count()} of {faces.Count}; " +
                          $"props in hand {show.Performers.Sum(p => p.PropsShown)}");

                // The Stand camera with V, and a close look at the performers.
                boot.KeyDown = k => k == KeyCode.V;
                yield return null;
                boot.KeyDown = _ => false;
                for (int i = 0; i < 60; i++) { clock.seconds = 36 + i / 30f; yield return null; }
                Assert.AreEqual("Stand", boot.Performances.ViewName);
                Shot(cam, $"unity_hall1_{live}_stand", 1280, 720, t => CheckPicture(t, live + " stand"));
                var shownNow = show.Performers.Where(p => p.Shown).ToList();
                Assert.Greater(shownNow.Count, 0, $"{live}: someone on stage");
                var close = new GameObject("Close").AddComponent<Camera>();
                close.CopyFrom(cam);
                close.enabled = false;
                var mid = shownNow.Aggregate(Vector3.zero, (a, p) => a + p.Bone(HumanBodyBones.Head)) / shownNow.Count;
                float spread = shownNow.Max(p => Vector3.Distance(p.Bone(HumanBodyBones.Head), mid));
                close.transform.position = mid + new Vector3(0, -0.2f, 2.2f + spread * 1.6f);
                close.transform.LookAt(mid - new Vector3(0, 0.4f, 0));
                close.fieldOfView = 38;
                Shot(close, $"unity_hall1_{live}_close", 1280, 720, t => CheckPicture(t, live + " close"));
                // (the 2023 recordings: one performer's arm as posed, and as her costume's own Avatar would twist it)
                if (!show.Recording.TwistDistribution)
                {
                    var p = shownNow[0];
                    var elbow = p.Bone(HumanBodyBones.RightLowerArm);
                    var wrist = p.Bone(HumanBodyBones.RightHand);
                    var centre = (elbow + wrist) / 2;
                    var side = Vector3.Cross(wrist - elbow, Vector3.up).normalized;
                    if (side.sqrMagnitude < 0.5f) side = Vector3.forward;
                    close.transform.position = centre + side * 0.55f + Vector3.up * 0.1f;
                    close.transform.LookAt(centre);
                    close.fieldOfView = 40;
                    Shot(close, $"unity_hall1_{live}_twist_kept", 960, 720);
                    var twisted = p.Body.GetBoneTransform(HumanBodyBones.RightLowerArm).rotation;
                    var own = new HumanPoseHandler(p.Body.avatar, p.Body.transform);
                    var hp = p.Pose;
                    own.SetHumanPose(ref hp);
                    float off = Quaternion.Angle(twisted, p.Body.GetBoneTransform(HumanBodyBones.RightLowerArm).rotation);
                    Shot(close, $"unity_hall1_{live}_twist_distributed", 960, 720);
                    own.Dispose();
                    Debug.Log($"CAMPUS hall1 twist {live} {p.Model.name}: her right forearm turns {off:F1}° between the recording's twist and her Avatar's distribution");
                }
                Object.Destroy(close.gameObject);

                // A drag that stays, walking in the audience and back.
                boot.Performances.MoveView(-15, 4, 0);
                for (int i = 0; i < 30; i++) { clock.seconds = 38 + i / 30f; yield return null; }
                Assert.AreEqual(180 - 15, cam.transform.eulerAngles.y, 0.5f, $"{live}: turned and kept");
                boot.KeyDown = k => k == KeyCode.G;
                yield return null;
                boot.KeyDown = _ => false;
                Assert.IsTrue(boot.Performances.Walking);
                for (int i = 0; i < 45; i++) { clock.seconds = 40 + i / 30f; yield return null; }
                Assert.AreEqual("Back to the view", boot.Hud.ConcertWalk);
                boot.KeyDown = k => k == KeyCode.G;
                yield return null;
                boot.KeyDown = _ => false;
                Assert.IsFalse(boot.Performances.Walking);

                // Leave (Esc for December's, the bar's button for the others): the walk back, and the December hall.
                if (live == Order[0])
                {
                    boot.KeyDown = k => k == KeyCode.Escape;
                    yield return null;
                    boot.KeyDown = _ => false;
                }
                else boot.Performances.Leave();
                Assert.IsTrue(clock.disposed, $"{live}: the clock closed");
                for (int i = 0; i < 9000 && (boot.Busy || boot.Place != "22"); i++) yield return null;
                yield return Frames(20);
                clip.End();
                CheckWalkBack($"after {live}", "22");
                Assert.AreEqual(0, show ? show.Performers.Count : 0, $"{live}: the performers unloaded");
            }
            CampusPictures.Shot(cam, "unity_hall1_walk_after", 1280, 720, ui);
            foreach (var line in summary) Debug.Log("CAMPUS hall1 " + line);
            Assert.IsEmpty(errors, "every performer within 2 cm and 1° of the browser's");
        }
        finally
        {
            LiveShow.ClockForChecks = null;
            if (ui)
            {
                boot.Hud.Panel.targetTexture = null;
                ui.Release();
                Object.Destroy(ui);
            }
        }
    }

    [UnityTest, Timeout(1800000)]
    public IEnumerator GapsHoldThePose()
    {
        LogAssert.ignoreFailingMessages = true;
        Time.captureFramerate = 30;
        var cam = new GameObject("Main Camera") { tag = "MainCamera" }.AddComponent<Camera>();
        CampusBootstrap boot = null;
        yield return Boot(b => boot = b);
        var ui = CampusPictures.HudShots ? new RenderTexture(1280, 720, 24) : null;
        if (ui) boot.Hud.Panel.targetTexture = ui;
        var clock = new Clock();
        LiveShow.ClockForChecks = (c, s) => { clock.length = s.Length; return clock; };
        try
        {
            boot.SetSeason(CampusSeason.Season.Halloween);
            yield return IntoTheHall(boot, "19");
            var venue = HallVenue(boot);
            var show = boot.Concert("fes-20231030");
            Assert.IsNotNull(show);
            var gap = show.Recording.Gaps[0];
            Assert.AreEqual(856.656f, gap.from, 1e-3f);
            Assert.AreEqual(896.734f, gap.to, 1e-3f);
            // the stretch it falls in: the change of set (転換) before Trick & Cute, everyone on stage
            var seg = show.Recording.Segments.Single(s => s.start <= gap.from && s.end >= gap.to);
            Assert.AreEqual("talk", seg.kind);
            int index = show.AddSong(show.SongOf(seg));
            var stretch = show.Songs[index];
            Assert.AreEqual(6, stretch.Performers.Length);
            var stand = Floor();
            boot.Player.PlaceAt(stand, 180);
            yield return Frames(10);
            var at = boot.Player.transform.position;

            Assert.IsTrue(boot.Performances.Begin(venue, show, index));
            Assert.IsFalse(boot.InConcertVersion, "its own version: no reload");
            for (float waited = 0; show.Preparing && waited < 180; waited += Time.unscaledDeltaTime) yield return null;
            Assert.IsFalse(show.Preparing);
            var clip = ClipRecorder.Begin("hall1-gap", cam, ui, () => show.Preparing);
            var bones = new[] { HumanBodyBones.Hips, HumanBodyBones.Head, HumanBodyBones.LeftHand, HumanBodyBones.RightFoot };
            Dictionary<int, Vector3[]> Snapshot() => show.Performers.Where(p => p.Shown).ToDictionary(p => p.Cid, p => bones.Select(p.Bone).ToArray());
            float Moved(Dictionary<int, Vector3[]> a, Dictionary<int, Vector3[]> b) =>
                a.Keys.Intersect(b.Keys).Max(k => a[k].Zip(b[k], Vector3.Distance).Max());

            // before the gap: moving, the songs' chip
            for (int i = 0; i < 60; i++) { clock.seconds = gap.from - 3 + i / 30f - stretch.Start; yield return null; }
            Assert.AreEqual(HallConcerts.First.Note, boot.Hud.ConcertNote);
            var before = Snapshot();
            // in it: everyone held on her last frame, "No recording here"
            clock.seconds = gap.from + 1 - stretch.Start;
            yield return null;
            var held = Snapshot();
            Assert.AreEqual(6, held.Count, "everyone on stage, held");
            yield return Frames(2);
            Assert.AreEqual(PerformanceSong.NoRecording, boot.Hud.ConcertNote, "the chip over the gap");
            for (int i = 0; i < 90; i++)
            {
                clock.seconds = gap.from + 2 + i * 0.4f - stretch.Start;
                yield return null;
                if (i == 45) Shot(cam, "unity_hall1_gap_arena", 1280, 720, t => CheckPicture(t, "gap"));
            }
            var later = Snapshot();
            float drift = Moved(held, later);
            Debug.Log($"CAMPUS hall1 gap: held {drift * 1000:F3} mm over {gap.to - gap.from - 3:F0} s of the gap");
            Assert.Less(drift, 1e-4f, "the pose held over the gap");
            Assert.AreEqual(PerformanceSong.NoRecording, boot.Hud.ConcertNote);
            // after it: moving again, the chip gone back
            for (int i = 0; i < 90; i++) { clock.seconds = gap.to + 0.5f + i / 30f - stretch.Start; yield return null; }
            Assert.AreEqual(HallConcerts.First.Note, boot.Hud.ConcertNote, "the chip after the gap");
            Assert.Greater(Moved(held, Snapshot()), 0.01f, "moving after the gap");
            Assert.Greater(Moved(before, held), 0, "moving before the gap");
            clip.End();

            boot.KeyDown = k => k == KeyCode.Escape;
            yield return null;
            boot.KeyDown = _ => false;
            yield return Frames(5);
            Assert.IsFalse(boot.Performing);
            Assert.AreEqual("19", boot.Place, "its own version stays");
            Assert.Less(Vector3.Distance(at, boot.Player.transform.position), 0.1f);
        }
        finally
        {
            LiveShow.ClockForChecks = null;
            if (ui)
            {
                boot.Hud.Panel.targetTexture = null;
                ui.Release();
                Object.Destroy(ui);
            }
        }
    }

    /// <summary>How far b lags a (samples), by cross-correlation within ±window samples (positive: b is late).</summary>
    internal static int Lag(float[] a, float[] b, int window)
    {
        int best = 0;
        double bestValue = double.MinValue;
        int n = Mathf.Min(a.Length, b.Length) - 2 * window;
        for (int lag = -window; lag <= window; lag++)
        {
            double sum = 0;
            for (int i = window; i < window + n; i++) sum += a[i] * b[i + lag];
            if (sum > bestValue) { bestValue = sum; best = lag; }
        }
        return best;
    }

    internal static float[] Mono(float[] data, int channels, int from, int count, int step)
    {
        var o = new float[count / step];
        for (int i = 0; i < o.Length; i++)
        {
            float s = 0;
            for (int k = 0; k < step; k++)
                for (int c = 0; c < channels; c++) s += data[(from + i * step + k) * channels + c];
            o[i] = s / (step * channels);
        }
        return o;
    }

    /// <summary>Unity's decode of a song's Ogg against the show's audio (ms; positive: late).</summary>
    internal static float DecodeLag(AudioClip clip, string refFile)
    {
        var bytes = File.ReadAllBytes(refFile);
        var reference = new float[bytes.Length / 4];
        Buffer.BlockCopy(bytes, 0, reference, 0, bytes.Length);
        int from = 4 * 48000, count = 8 * 48000;
        var data = new float[(from + count) * clip.channels];
        Assert.IsTrue(clip.GetData(data, 0), "the decoded samples");
        int coarse = Lag(Mono(reference, 1, from, count, 4), Mono(data, clip.channels, from, count, 4), 1200) * 4;
        var a1 = Mono(reference, 1, from, count, 1);
        var b1 = Mono(data, clip.channels, from, count, 1);
        int fine = coarse;
        double best = double.MinValue;
        for (int lag = coarse - 8; lag <= coarse + 8; lag++)
        {
            double sum = 0;
            for (int i = 8000; i < a1.Length - 8000; i++) sum += a1[i] * b1[i + lag];
            if (sum > best) { best = sum; fine = lag; }
        }
        return fine * 1000f / 48000;
    }

    [UnityTest, Timeout(2400000)]
    public IEnumerator AudioOnTheShowsClock()
    {
        LogAssert.ignoreFailingMessages = true;
        var cam = new GameObject("Main Camera") { tag = "MainCamera" }.AddComponent<Camera>();
        CampusBootstrap boot = null;
        yield return Boot(b => boot = b);
        yield return IntoTheHall(boot, "22");
        var stand = Floor();
        boot.Player.PlaceAt(stand, 180);
        yield return Frames(10);
        var at = boot.Player.transform.position;
        string emptyAudio = Path.Combine(BundleStore.OutDir, "hall1-no-audio");
        try
        {
            // One song a concert (the reference's), each on its own Ogg: December's in its own version, the rest reloading.
            foreach (var live in Order)
            {
                var reference = Reference(live);
                var listed = HallVenue(boot).Shows.Cast<LiveShow>().ToList();
                int showIndex = listed.FindIndex(s => s.LiveId == live);
                int songIndex = listed[showIndex].Songs.ToList().FindIndex(s => s.Segment.timeline == (string)reference["song"]["timeline"]);
                var listedSong = listed[showIndex].Songs[songIndex];
                if (!File.Exists(listedSong.AudioPath)) Assert.Inconclusive($"No {listedSong.AudioPath}: run uv run --with numpy python -I tools/make_live_audio.py {live}");
                yield return Pick(boot, showIndex, songIndex, listed[showIndex].Songs.Count);
                for (int i = 0; i < 9000 && !boot.Performing; i++) yield return null;
                Assert.IsTrue(boot.Performing, $"{live}: started");
                var show = boot.Concert(live);
                var song = show.Songs[songIndex];
                AudioSource source = null;
                for (float waited = 0; (source == null || !source.isPlaying || show.Preparing) && waited < 180; waited += Time.unscaledDeltaTime)
                {
                    yield return null;
                    if (!source) source = cam.GetComponent<AudioSource>(); // (a missing component is Unity's fake null)
                }
                Assert.IsNotNull(source, $"{live}: the song's audio");
                source.mute = true;
                Assert.AreEqual(48000, source.clip.frequency);
                Assert.AreEqual(song.Length, source.clip.length, 0.05f, $"{live}: the cut is the song's length");
                var refFile = Path.ChangeExtension(song.AudioPath, ".ref.f32");
                if (File.Exists(refFile))
                {
                    float ms = DecodeLag(source.clip, refFile);
                    Debug.Log($"CAMPUS hall1 audio {live} {song.Title}: Unity's decode lags the show's audio by {ms:F2} ms");
                    Assert.Less(Mathf.Abs(ms), 1000f / 15, $"{live}: the audio within one motion frame of the show's clock");
                }
                else Debug.LogWarning($"CAMPUS hall1 audio {live}: no {refFile}");
                for (int i = 0; i < 60; i++)
                {
                    yield return null;
                    if (i < 20) continue;
                    Assert.AreEqual((float)source.timeSamples / source.clip.frequency, boot.Performances.Seconds, 1 / 15f, $"{live}: the clock on the audio");
                    Assert.AreEqual(song.Start + boot.Performances.Seconds, show.ShowTime, 1e-3f, $"{live}: the motion on the clock");
                }
                boot.Performances.Leave();
                for (int i = 0; i < 9000 && (boot.Busy || boot.Place != "22"); i++) yield return null;
                yield return Frames(5);
                Assert.AreEqual("22", boot.Place, $"{live}: the December hall back");
                Assert.IsNull(cam.GetComponent<AudioSource>(), $"{live}: the audio gone");
                Assert.Less(Vector3.Distance(at, boot.Player.transform.position), 0.1f);
            }

            // A failure mid-song in another version: the error, the walk and the December hall back.
            var clock = new Clock();
            LiveShow.ClockForChecks = (c, s) => clock;
            yield return Pick(boot, 0, 0, 6);
            for (int i = 0; i < 9000 && !boot.Performing; i++) yield return null;
            Assert.AreEqual("19", boot.Place);
            var first = boot.Concert("fes-20231030");
            for (float waited = 0; first.Preparing && waited < 180; waited += Time.unscaledDeltaTime) yield return null;
            clock.seconds = 5;
            yield return Frames(3);
            clock.fail = new IOException("Playback stalled");
            yield return Frames(2);
            Assert.IsFalse(boot.Performing);
            StringAssert.Contains("Couldn’t play 103期10月度Fes×LIVE 第1部", boot.Performances.Error);
            for (int i = 0; i < 9000 && (boot.Busy || boot.Place != "22"); i++) yield return null;
            Assert.AreEqual("22", boot.Place, "the December hall back after a failure");
            Assert.IsFalse(boot.InConcertVersion);
            Assert.Less(Vector3.Distance(at, boot.Player.transform.position), 0.1f);
            Assert.IsTrue(boot.Follow.enabled);
            Assert.IsFalse(boot.Player.held);
            LiveShow.ClockForChecks = null;

            // Missing audio refuses to start, before the hall reloads: nothing of the walk changes.
            Directory.CreateDirectory(emptyAudio);
            LiveShow.AudioDirectoryForChecks = emptyAudio;
            for (int i = 0; i < 2000 && boot.Performances.Error != null; i++) yield return null; // (the failure's words gone)
            yield return Pick(boot, 1, 0, 3);
            Assert.IsFalse(boot.Performing);
            Assert.IsFalse(boot.Busy, "no reload");
            Assert.AreEqual("22", boot.Place);
            Assert.AreEqual(LiveShow.MusicMissing, boot.Performances.Error);
            yield return Frames(2);
            Assert.AreEqual(LiveShow.MusicMissing, boot.Hud.LoadingText);
            // and in its own version
            yield return Pick(boot, 2, 0, 5);
            Assert.IsFalse(boot.Performing);
            Assert.AreEqual(LiveShow.MusicMissing, boot.Performances.Error);
            Assert.IsTrue(boot.Follow.enabled);
            Assert.IsFalse(boot.Player.held);
            Assert.Less(Vector3.Distance(at, boot.Player.transform.position), 0.1f);
        }
        finally
        {
            LiveShow.ClockForChecks = null;
            LiveShow.AudioDirectoryForChecks = null;
        }
    }
}
