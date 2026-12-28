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
/// The 2nd music hall's eight Fes×LIVE concerts (M17c, #66) through the real walk, from the local live store and audio:
/// - `EightConcertsStartAndLeave`: the hall in December's version (26) lists all eight; Start performance on the crowd's
///   front block; each concert from the picker, the four held on 26 there and the other four reloading the hall in their
///   own version first (D7: the season stays December) and the December hall back after; the hall's crowd showing,
///   playing 竜胆祭's and Bloom Garden Party's songs' own penlights (the other six have none of their own: its own colours);
///   the chip, the views and the walk given back each time; then the season picker
///   (March's 39, June's 35, December's 26 again). Pictures out/unity_hall2_*.png and the `hall2-montage` clip (the six
///   without song lighting).
/// - `RindouAndBloomAtTheirFixedTimes`: from October's hall (37), 竜胆祭's Hajimari no Hane Oto there and Bloom Garden
///   Party's Ima, Kako, Mirai no Sangenshoku reloading the hall in 39, on a fixed clock: every performer's hips, head,
///   elbows and wrists at the song's five fixed times against the browser's LiveStage (out/live-reference,
///   tools/live_reference.mjs: within 2 cm) and her limbs within 1°; the song's own lighting at the browser's sample times
///   (the venue's renderer values and the members' CharacterLighting values against tools/lighting_reference.mjs: none
///   differ; the moving lights are CampusHall2LightingTest's, without performers for the follow spots to follow); Bloom
///   Garden Party's broadcast switcher (On air: the song camera while it's on air, the fixed camera it cuts to after);
///   the frame time with its eleven performers; clips `hall2-rindou` and `hall2-bloom`.
/// - `AudioOnTheShowsClock`: a song of each concert as Unity decodes its own Ogg (tools/make_live_audio.py) against the
///   show's audio decoded by ffmpeg (within one motion frame), the session's clock on the audio's samples; a failure mid-song
///   in another version and missing audio (refused before the hall reloads), each giving back the walk and the season's hall.
///   [CAMPUS_HUD_SHOTS=1] node tools/run_unity.mjs -runTests -testPlatform PlayMode -testFilter "CampusHall2" \
///     -testResults "$PWD/out/hall2.xml" -logFile "$PWD/out/hall2.log"
/// </summary>
public class CampusHall2ConcertTest : CampusPlayModeTest
{
    sealed class Clock : IPerformanceTrack
    {
        public float seconds, length = 200;
        public Exception fail;
        public bool disposed;
        public (float position, float length) Read() => fail != null ? throw fail : (seconds, length);
        public void Dispose() => disposed = true;
    }

    static HallConcerts Hall => HallConcerts.Second;
    const string Rindou = "fes-20251031", Bloom = "fes-20260330";

    /// <summary>The song each concert plays here (its timeline; a full stage where it can be).</summary>
    static readonly Dictionary<string, string> Picked = new Dictionary<string, string>
    {
        ["fes-20240328"] = "3d_timeline_1031016261",   // Dream Believers
        ["fes-20241028"] = "3d_timeline_0041119261",   // Now or Never
        ["fes-20241028-2"] = "3d_timeline_1031186261", // Link to the FUTURE (104th Ver.)
        ["fes-20250330"] = "3d_timeline_1041019261",   // Dream Believers (SAKURA Ver.)
        ["fes-20250430"] = "3d_timeline_0050048331",   // Dream Believers (105th Ver.)
        ["fes-20250629"] = "3d_timeline_0050082351",   // I My Mayday
        [Rindou] = "3d_timeline_0050158371",           // Hajimari no Hane Oto
        [Bloom] = "3d_timeline_0050259391",            // Ima, Kako, Mirai no Sangenshoku
    };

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
        for (float t0 = Time.realtimeSinceStartup; boot.state == CampusBootstrap.State.Loading && Time.realtimeSinceStartup - t0 < 900;) yield return null;
        Assert.AreEqual(CampusBootstrap.State.Ready, boot.state);
        done(boot);
    }

    static IEnumerator Frames(int n)
    {
        for (int i = 0; i < n; i++) yield return null;
    }

    /// <summary>Into the 2nd music hall (its version for the season), the hall's venue there.</summary>
    static IEnumerator IntoTheHall(CampusBootstrap boot, string version)
    {
        yield return boot.GoTo(Hall.Place);
        Assert.AreEqual(version, boot.Place, "the season's version of the hall");
        Assert.AreEqual(Hall.Place, boot.LogicalPlace);
        if (HallVenue(boot) == null) Assert.Inconclusive("No 2nd hall concerts: the local live store, the hall's crowd layout or stageCameras.json is missing");
    }

    static PerformanceVenues.Venue HallVenue(CampusBootstrap boot) =>
        boot.Performances.Venues.All.FirstOrDefault(v => v.Id == Hall.VenueId && v.Place == boot.Place);

    /// <summary>The hall's floor on the crowd's front block, a few rows from the stage.</summary>
    static Vector3 Floor(float z = 8)
    {
        Assert.IsTrue(Physics.Raycast(new Vector3(0, 2, z), Vector3.down, out var hit, 6, ~0, QueryTriggerInteraction.Ignore), $"the hall's floor at z {z}");
        return hit.point;
    }

    /// <summary>E at the venue, a concert from the list (all eight), then its song (a concert of one song starts at once).</summary>
    static IEnumerator Pick(CampusBootstrap boot, int show, int song, int songs)
    {
        boot.KeyDown = k => k == KeyCode.E;
        yield return null;
        boot.KeyDown = _ => false;
        Assert.IsTrue(boot.Menu.Open, "the concerts");
        Assert.AreEqual(Hall.Lives.Length, boot.Menu.Count, "all eight concerts in every version of the hall (D7)");
        yield return Frames(10);
        boot.Menu.Pick(show);
        if (songs == 1)
        {
            Assert.IsFalse(boot.Menu.Open, "one song: no song list");
            yield break;
        }
        Assert.IsTrue(boot.Menu.Open, "its songs");
        Assert.AreEqual(songs, boot.Menu.Count, "its songs only (D12)");
        yield return Frames(10);
        boot.Menu.Pick(song);
    }

    static (int show, int song, LiveShow listed) Find(CampusBootstrap boot, string live, string timeline)
    {
        var listed = HallVenue(boot).Shows.Cast<LiveShow>().ToList();
        int showIndex = listed.FindIndex(s => s.LiveId == live);
        Assert.GreaterOrEqual(showIndex, 0, $"{live} listed");
        int songIndex = listed[showIndex].Songs.ToList().FindIndex(s => s.Segment.timeline == timeline);
        Assert.GreaterOrEqual(songIndex, 0, $"{live}: {timeline} in its songs");
        return (showIndex, songIndex, listed[showIndex]);
    }

    static IEnumerator WaitPrepared(LiveShow show, string what)
    {
        for (float waited = 0; show.Preparing && waited < 240; waited += Time.unscaledDeltaTime) yield return null;
        Assert.IsFalse(show.Preparing, $"{what}: the performers loaded");
    }

    [UnityTest, Timeout(3600000)]
    public IEnumerator EightConcertsStartAndLeave()
    {
        LogAssert.ignoreFailingMessages = true; // Missing scripts in the game bundles.
        Time.captureFramerate = 30;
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
        bool lightingSetUp = DmxConsole.LoadForms(out _);
        try
        {
            Assert.AreEqual(CampusSeason.Season.WinterDec, boot.Season);
            yield return IntoTheHall(boot, "26");
            var venue = HallVenue(boot);
            var shows = venue.Shows.Cast<LiveShow>().ToList();
            CollectionAssert.AreEqual(Hall.Lives, shows.Select(s => s.LiveId), "the eight, in date order");
            CollectionAssert.AreEqual(new[] { "26", "26", "26", "26", "33", "35", "37", "39" }, shows.Select(s => s.Stage), "each on the hall's version it was held in");
            CollectionAssert.AreEqual(new[] { 6, 5, 1, 7, 6, 6, 8, 7 }, shows.Select(s => s.Songs.Count), "their songs");
            CollectionAssert.AreEqual(new[]
            {
                "103期3月度Fes×LIVE", "104期 Fes×LIVE AUTUMN LINKED CARNIVAL", "104期 Fes×LIVE AUTUMN LINKED CARNIVAL ～ラブライブ！地区予選エントリー～",
                "104期 Fes×LIVE -蓮華祭-", "105期OPENING！ Fes×LIVE", "105期 Fes×LIVE -撫子祭-", "105期 Fes×LIVE -竜胆祭-", "Bloom Garden Party Fes×LIVE STAGE",
            }, shows.Select(s => s.Title));
            Assert.IsTrue(shows.All(s => s.HasCrowd), "the hall's crowd at every concert");
            foreach (var s in shows.Take(6))
                Assert.IsTrue(s.Songs.All(x => x.Note == Hall.Note), $"{s.LiveId}: no song lighting or crowd tracks in the data (the browser's stand-ins aren't used)");
            if (lightingSetUp)
                foreach (var s in shows.Skip(6))
                    Assert.IsTrue(s.Songs.All(x => x.Note == null), $"{s.LiveId}: every song's own lighting set up");
            else Debug.LogWarning("CAMPUS hall2: no Local/dmx_forms.json, so 竜胆祭 and Bloom Garden Party play without their lighting");
            Assert.IsNull(shows[6].Broadcast, "竜胆祭 has no switcher in the data");
            Assert.IsNotNull(shows[7].Broadcast, "Bloom Garden Party's switcher (camera.json)");
            var dreams = shows[6].Songs.Where(x => x.Segment.timeline == "3d_timeline_0050048371").ToList();
            Assert.AreEqual(2, dreams.Count, "竜胆祭 sings Dream Believers twice");
            Assert.AreNotEqual(dreams[0].AudioPath, dreams[1].AudioPath, "each with its own cut of the show's audio");
            Assert.IsTrue(shows.All(s => s.Songs.All(x => !x.Recording.GapDuring(x.Start, x.End))), "no song falls in a gap of its recording");

            // The hall's crowd: 3d_stage_26's seats and the scene's seven rigs, hidden while she walks.
            var crowd = boot.Crowd;
            Assert.IsNotNull(crowd, "the hall's crowd");
            Assert.AreEqual("3d_stage_26", crowd.Stage);
            Assert.IsTrue(crowd.Available, "its layout and rigs");
            Assert.AreEqual(1819, crowd.SeatCount, "its four areas' seats");
            Assert.AreEqual(7, crowd.BaseCount, "its seven base rigs, found in the scene");
            Assert.IsFalse(crowd.Visible, "hidden while she walks");
            Debug.Log($"CAMPUS hall2 crowd: {crowd.SeatCount} seats, {crowd.BaseCount} rigs, areas {string.Join(",", crowd.AreaIds)}");

            // Out of reach where she comes in and at the back; in reach on the front block.
            Assert.IsFalse(venue.InReach(boot.Player.transform.position), $"where she comes in, {boot.Player.transform.position}");
            Assert.IsFalse(venue.InReach(new Vector3(0, 0.5f, 28)), "the hall's back rows");
            var stand = Floor();
            Assert.IsTrue(venue.InReach(stand), $"the front block {stand}");
            boot.Player.PlaceAt(Floor(15), 180);
            boot.Follow.yaw = 180;
            boot.Follow.pitch = 8;
            yield return Frames(20);
            Assert.IsNull(boot.Performances.VenueHere, "a few rows behind the front block: out of reach");

            // Before: the Arena camera's view of the hall, nothing on it and no crowd; the walk's, walking up to the front block.
            var arena = shows[0].Cameras[0];
            Assert.AreEqual("Arena", arena.name);
            var still = new GameObject("Arena (before)").AddComponent<Camera>();
            still.CopyFrom(cam);
            still.transform.SetPositionAndRotation(arena.position, Quaternion.Euler(arena.euler));
            still.fieldOfView = arena.fov;
            still.enabled = false;
            Shot(still, "unity_hall2_before", 1280, 720, t => CampusHallConcertTest.CheckPicture(t, "before"));
            var current = (LiveShow)null;
            var montage = ClipRecorder.Begin("hall2-montage", cam, ui,
                () => boot.Busy && !boot.Performing || current != null && (current.Preparing || Hall.Lit.Contains(current.LiveId)));
            yield return Frames(30);
            // onto the front block
            boot.Player.PlaceAt(Floor(9), 180);
            boot.Follow.yaw = 180;
            yield return Frames(30);
            Assert.AreEqual(Hall.VenueId, boot.Performances.VenueHere?.Id, "on the front block");
            Assert.AreEqual("Start performance", boot.Hud.PromptText);
            CampusPictures.Shot(cam, "unity_hall2_walk_before", 1280, 720, ui);
            var at = boot.Player.transform.position;
            float yaw = boot.Player.transform.eulerAngles.y;
            string outfit = boot.playerCostume;
            float lens = cam.fieldOfView;

            void CheckWalkBack(string when)
            {
                Assert.IsFalse(boot.Performing, when);
                Assert.AreEqual("26", boot.Place, $"{when}: the season's hall");
                Assert.AreEqual(CampusSeason.Season.WinterDec, boot.Season, $"{when}: the season unchanged");
                Assert.IsFalse(boot.InConcertVersion, when);
                Assert.Less(Vector3.Distance(at, boot.Player.transform.position), 0.1f, $"{when}: her spot");
                Assert.AreEqual(yaw, boot.Player.transform.eulerAngles.y, 1f, $"{when}: her facing");
                Assert.AreEqual(outfit, boot.playerCostume, $"{when}: her outfit");
                Assert.IsTrue(boot.Follow.enabled, when);
                Assert.IsFalse(boot.Player.held, when);
                Assert.AreEqual(lens, cam.fieldOfView, 0.01f, $"{when}: the lens");
                Assert.IsFalse(boot.Player.GetComponentsInChildren<Renderer>().Any(r => r.forceRenderingOff), $"{when}: she's shown");
                Assert.AreEqual(Hall.VenueId, boot.Performances.VenueHere?.Id, $"{when}: in reach again");
                Assert.IsTrue(boot.ActiveDoors.All(d => d.marker.activeSelf), $"{when}: the discs back");
                Assert.IsNotNull(boot.Crowd, when);
                Assert.AreEqual("3d_stage_26", boot.Crowd.Stage, $"{when}: the December hall's crowd");
                Assert.IsFalse(boot.Crowd.Visible, $"{when}: the crowd hidden again");
            }

            var summary = new List<string>();
            foreach (var live in Hall.Lives)
            {
                var (showIndex, songIndex, listedShow) = Find(boot, live, Picked[live]);
                string version = listedShow.Stage;
                bool reloads = version != boot.Place;
                bool lit = Hall.Lit.Contains(live);
                yield return Frames(15);
                yield return Pick(boot, showIndex, songIndex, listedShow.Songs.Count);
                for (int i = 0; i < 9000 && !boot.Performing; i++) yield return null;
                Assert.IsTrue(boot.Performing, $"{live}: started");
                Assert.AreEqual(version, boot.Place, $"{live}: in the hall's version it was held in");
                Assert.AreEqual(reloads, boot.InConcertVersion, $"{live}: reloaded for it");
                Assert.AreEqual(CampusSeason.Season.WinterDec, boot.Season, $"{live}: the season unchanged (D7)");
                var show = current = boot.Concert(live);
                Assert.AreSame(show, boot.Performances.Show);
                var song = show.Songs[songIndex];
                Assert.Less(Vector3.Distance(at, boot.Player.transform.position), 0.1f, $"{live}: she stands where she stood");
                Assert.IsFalse(boot.Player.GetComponentsInChildren<Renderer>().Any(r => r.forceRenderingOff), $"{live}: she watches as herself");
                yield return WaitPrepared(show, live);
                yield return Frames(2);
                Assert.AreEqual(song.Title, boot.Hud.ConcertTitle);
                Assert.IsTrue(boot.ActiveDoors.Count > 0 && boot.ActiveDoors.All(d => !d.marker.activeSelf), $"{live}: the walk's discs out of sight");
                Assert.AreEqual("Walk in the crowd", boot.Hud.ConcertWalk);
                // the hall's crowd for this version, shown while the song plays
                Assert.IsNotNull(boot.Crowd, $"{live}: the crowd");
                Assert.AreEqual("3d_stage_" + version, boot.Crowd.Stage, $"{live}: the crowd of its version");
                Assert.IsTrue(boot.Crowd.Available && boot.Crowd.PerformanceActive && boot.Crowd.Visible, $"{live}: the crowd shows");
                if (lit && lightingSetUp)
                {
                    Assert.IsNull(boot.Hud.ConcertNote, $"{live}: its own lighting: no chip");
                    Assert.IsNotNull(show.SongLighting, $"{live}: the song's timeline on the venue");
                    Assert.AreEqual(live == Bloom ? LiveShow.OnAirView : LiveShow.SongCameraView, boot.Hud.ConcertView, $"{live}: the game's cameras first");
                }
                else
                {
                    Assert.AreEqual(Hall.Note, boot.Hud.ConcertNote, $"{live}: the chip");
                    Assert.IsNull(show.SongLighting);
                    Assert.AreEqual("Arena", boot.Hud.ConcertView);
                    Assert.Less(Vector3.Distance(cam.transform.position, show.Cameras[0].position), 1e-3f, $"{live}: the Arena camera");
                }

                // A few seconds a minute in: the performers, the crowd's penlights and triggers from the song's own tracks.
                var colours = new HashSet<int>();
                int triggers = show.Audience?.TriggersFired ?? 0;
                for (int i = 0; i < 120; i++)
                {
                    clock.seconds = 60 + i / 30f;
                    yield return null;
                    if (show.Audience != null) colours.Add(show.Audience.PenlightColorCount);
                    if (i == 60) Shot(cam, $"unity_hall2_{live}", 1280, 720, t => CampusHallConcertTest.CheckPicture(t, live));
                }
                Assert.IsNotNull(show.Audience, $"{live}: its crowd tracks");
                var shown = show.Performers.Where(p => p.Shown).ToList();
                Assert.AreEqual(song.Performers.Length, show.Performers.Select(p => p.Cid).Distinct().Count(), $"{live}: its performers loaded (a costume change is another model)");
                Assert.Greater(shown.Count, 0, $"{live}: someone on stage");
                if (lit)
                {
                    Assert.Greater(show.Audience.Timelines, 0, $"{live}: its own crowd tracks");
                    Assert.Greater(colours.Max(), 0, $"{live}: the song's penlight colours on the crowd");
                }
                else
                {
                    // (no crowd tracks of its own: the stand-ins borrowed from 37 left out, the crowd in its own colours)
                    Assert.AreEqual(0, show.Audience.Timelines, $"{live}: no crowd tracks of its own");
                    Assert.AreEqual(0, colours.Max(), $"{live}: the crowd's own penlight colours");
                }
                Debug.Log($"CAMPUS hall2 {live} {song.Title}: {shown.Count} of {song.Performers.Length} on stage, penlights {string.Join("/", colours)} colours " +
                          $"(rate {show.Audience.PenlightRate:F2}), body {show.Audience.BodyColor?.ToString() ?? "the crowd's own"}, {show.Audience.TriggersFired - triggers} triggers; " +
                          $"crowd drew {boot.Crowd.DrawnLod0} near, {boot.Crowd.DrawnLod1} cards, {boot.Crowd.DrawnPenlights} penlights" +
                          (show.SongLighting != null ? $"; lights: {show.SongLighting.Lights.BeamsOn} beams, {show.SongLighting.Lights.PoolsOn} pools" : ""));
                summary.Add($"{live} ({version}{(reloads ? ", reloaded" : "")}) {song.Title}: {shown.Count} performers, {colours.Max()} penlight colours");

                // The Stand camera (the fixed views come after the song's own where it has them).
                int views = ((IPerformanceShow)show).Views.Count;
                for (int v = 0; v < views && boot.Performances.ViewName != "Stand"; v++)
                {
                    boot.KeyDown = k => k == KeyCode.V;
                    yield return null;
                    boot.KeyDown = _ => false;
                }
                for (int i = 0; i < 30; i++) { clock.seconds = 64 + i / 30f; yield return null; }
                Assert.AreEqual("Stand", boot.Performances.ViewName, $"{live}: the Stand camera");
                if (live == Hall.Lives[0])
                {
                    Shot(cam, "unity_hall2_stand", 1280, 720, t => CampusHallConcertTest.CheckPicture(t, "stand"));
                    // walking in the crowd and back
                    boot.KeyDown = k => k == KeyCode.G;
                    yield return null;
                    boot.KeyDown = _ => false;
                    Assert.IsTrue(boot.Performances.Walking);
                    for (int i = 0; i < 45; i++) { clock.seconds = 65 + i / 30f; yield return null; }
                    Shot(cam, "unity_hall2_in_the_crowd", 1280, 720, t => CampusHallConcertTest.CheckPicture(t, "in the crowd"));
                    Assert.AreEqual("Back to the view", boot.Hud.ConcertWalk);
                    boot.KeyDown = k => k == KeyCode.G;
                    yield return null;
                    boot.KeyDown = _ => false;
                    Assert.IsFalse(boot.Performances.Walking);
                }

                // Leave (Esc for the first, the bar's button for the others): the walk back, and the December hall.
                if (live == Hall.Lives[0])
                {
                    boot.KeyDown = k => k == KeyCode.Escape;
                    yield return null;
                    boot.KeyDown = _ => false;
                }
                else boot.Performances.Leave();
                Assert.IsTrue(clock.disposed, $"{live}: the clock closed");
                current = null;
                for (int i = 0; i < 9000 && (boot.Busy || boot.Place != "26"); i++) yield return null;
                yield return Frames(20);
                CheckWalkBack($"after {live}");
                Assert.AreEqual(0, show ? show.Performers.Count() : 0, $"{live}: the performers unloaded");
            }
            montage.End();
            CampusPictures.Shot(cam, "unity_hall2_walk_after", 1280, 720, ui);
            foreach (var line in summary) Debug.Log("CAMPUS hall2 " + line);

            // The season picker still works in the hall: March's 39, June's 35, then December's 26, each with all eight.
            foreach (var (season, version) in new[] { (CampusSeason.Season.SpringMar, "39"), (CampusSeason.Season.EarlySummer, "35"), (CampusSeason.Season.WinterDec, "26") })
            {
                boot.SetSeason(season);
                for (int i = 0; i < 9000 && (boot.Busy || boot.Place != version); i++) yield return null;
                yield return Frames(5);
                Assert.AreEqual(version, boot.Place, $"{season}: the hall's version");
                Assert.AreEqual(season, boot.Season);
                Assert.AreEqual(Hall.Lives.Length, HallVenue(boot)?.Shows.Count ?? 0, $"{season}: all eight listed");
                Assert.AreEqual("3d_stage_" + version, boot.Crowd?.Stage, $"{season}: its crowd");
            }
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

    static Vector3 V(JToken a) => new Vector3((float)a[0], (float)a[1], (float)a[2]);
    static Quaternion Q(JToken a) => new Quaternion((float)a[0], (float)a[1], (float)a[2], (float)a[3]);
    static bool Near(float a, float b, float abs, float rel = 1e-4f) => Mathf.Abs(a - b) <= abs + rel * Mathf.Abs(b);

    static readonly HumanBodyBones[] Joints = { HumanBodyBones.LeftLowerArm, HumanBodyBones.RightLowerArm, HumanBodyBones.LeftHand, HumanBodyBones.RightHand };
    static readonly HumanBodyBones[] Turned =
    {
        HumanBodyBones.LeftUpperArm, HumanBodyBones.LeftLowerArm, HumanBodyBones.RightUpperArm, HumanBodyBones.RightLowerArm,
        HumanBodyBones.LeftUpperLeg, HumanBodyBones.LeftLowerLeg, HumanBodyBones.RightUpperLeg, HumanBodyBones.RightLowerLeg,
    };

    [UnityTest, Timeout(3600000)]
    public IEnumerator RindouAndBloomAtTheirFixedTimes()
    {
        LogAssert.ignoreFailingMessages = true;
        Time.captureFramerate = 30;
        if (!DmxConsole.LoadForms(out var formsError)) Assert.Inconclusive(formsError);
        var refs = new[] { Rindou, Bloom }.ToDictionary(l => l, Reference);
        var lighting = new[] { Rindou, Bloom }.ToDictionary(l => l, CampusBudsLightingTest.Reference);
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
        var errors = new List<string>();
        var summary = new List<string>();
        try
        {
            boot.SetSeason(CampusSeason.Season.Autumn);
            yield return IntoTheHall(boot, "37");
            var stand = Floor();
            boot.Player.PlaceAt(stand, 180);
            boot.Follow.yaw = 180;
            yield return Frames(10);
            var at = boot.Player.transform.position;
            foreach (var live in new[] { Rindou, Bloom })
            {
                var reference = refs[live];
                string timeline = (string)reference["song"]["timeline"];
                Assert.AreEqual(Picked[live], timeline);
                var (showIndex, songIndex, listedShow) = Find(boot, live, timeline);
                string version = listedShow.Stage;
                // (the song's clips with their times as the browser's export rounds them, as CampusBudsLightingTest: set as
                // its timeline loads)
                TimelineLighting.RoundLikeTheBrowsersExport = true;
                yield return Pick(boot, showIndex, songIndex, listedShow.Songs.Count);
                for (int i = 0; i < 9000 && !boot.Performing; i++) yield return null;
                Assert.IsTrue(boot.Performing, $"{live}: started");
                Assert.AreEqual(version, boot.Place, $"{live}: in its version of the hall");
                Assert.AreEqual(version != "37", boot.InConcertVersion, $"{live}: reloaded only for Bloom Garden Party");
                var show = boot.Concert(live);
                var song = show.Songs[songIndex];
                yield return WaitPrepared(show, live);
                Assert.IsNotNull(show.SongLighting, $"{live}: the song's own timeline on the venue");
                Assert.IsNull(song.Note);
                yield return Frames(2);
                string firstView = live == Bloom ? LiveShow.OnAirView : LiveShow.SongCameraView;
                Assert.AreEqual(firstView, boot.Performances.ViewName, $"{live}: the game's cameras first");

                // The five fixed times against the browser's: hips, head, elbows and wrists, and the limbs' turn; a picture each
                float worst = 0, worstTurn = 0;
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
                        worst = Mathf.Max(worst, dh, dd, dj);
                        worstTurn = Mathf.Max(worstTurn, turn);
                        Debug.Log($"CAMPUS hall2 pose {live} {m.Value["name"]} at {t:F3}: hips {dh * 100:F2} cm, head {dd * 100:F2} cm, elbows and wrists {dj * 100:F2} cm, limbs turned {turn:F2}° from the browser's");
                        if (dh > 0.02f || dd > 0.02f || dj > 0.02f) errors.Add($"{live} {m.Value["name"]} {t:F2}: hips {dh * 100:F2}, head {dd * 100:F2}, joints {dj * 100:F2} cm");
                        if (turn > 1) errors.Add($"{live} {m.Value["name"]} {t:F2}: limbs {turn:F2}° from the browser's");
                    }
                    yield return null;
                    Shot(cam, $"unity_hall2_{live}_{t - song.Start:F0}s", 1280, 720, p => CampusHallConcertTest.CheckPicture(p, $"{live} at {t:F0}"));
                }
                Assert.AreEqual(refs[live]["members"].Count(), show.Performers.Select(p => p.Cid).Distinct().Count(), $"{live}: everyone the browser has on stage");
                Assert.Greater(checkedPoses, 0);

                // The song's own lighting at the browser's sample times: the venue's renderer values and the members' lighting.
                var tl = ((JArray)lighting[live]["timelines"]).Cast<JObject>().First(x => (string)x["timeline"] == timeline);
                Assert.AreEqual(song.Start, (float)tl["start"], 1e-3f, $"{live}: the lighting reference's segment");
                int venueChecks = 0, avatarChecks = 0, lightingMismatches = 0;
                try
                {
                    foreach (JObject sample in tl["samples"])
                    {
                        float t = (float)sample["t"];
                        clock.seconds = t;
                        yield return null;
                        var stage = show.SongLighting;
                        foreach (JArray v in sample["venue"])
                        {
                            string path = (string)v[0], prop = (string)v[1];
                            var mine = stage.Lighting.Value(path, prop, t);
                            venueChecks++;
                            Vector4 want = v[2] is JArray a ? new Vector4((float)a[0], (float)a[1], (float)a[2], (float)a[3]) : new Vector4((float)v[2], 0, 0, 0);
                            if (!mine.HasValue || !Near(mine.Value.x, want.x, 1e-4f) || !Near(mine.Value.y, want.y, 1e-4f) || !Near(mine.Value.z, want.z, 1e-4f) || !Near(mine.Value.w, want.w, 1e-4f))
                            {
                                lightingMismatches++;
                                errors.Add($"{live} lighting {t}: {path} {prop}: {mine} vs browser {want}");
                            }
                        }
                        var theirs = (JObject)sample["avatar"];
                        avatarChecks += theirs.Count;
                        foreach (var m in CampusBudsLightingTest.AvatarMismatches(stage.Lighting.AvatarValues(t), theirs))
                        {
                            lightingMismatches++;
                            errors.Add($"{live} lighting {t}: {m}");
                        }
                    }
                }
                finally { TimelineLighting.RoundLikeTheBrowsersExport = false; }
                Debug.Log($"CAMPUS hall2 lighting {live} {song.Title}: {venueChecks} venue values and {avatarChecks} avatar track values at {tl["samples"].Count()} times; {lightingMismatches} mismatches");

                // Bloom Garden Party's switcher: the song camera while it's on air, the fixed camera it cuts to at the end.
                if (live == Bloom)
                {
                    var broadcast = show.Broadcast;
                    float onTimeline = 100;
                    Assert.AreEqual(BroadcastCamera.Timeline, broadcast.Program(song.Start + onTimeline)?.type, "the song camera on air at 100 s");
                    clock.seconds = onTimeline;
                    yield return null;
                    var shot = show.SongLighting.CameraPose;
                    Assert.IsTrue(shot.HasValue, "a song camera shot");
                    Assert.Less(Vector3.Distance(shot.Value.position, cam.transform.position), 1e-3f, "On air shows the song camera");
                    float cut = song.End - 3 - song.Start;
                    var program = broadcast.Program(song.Start + cut);
                    Assert.AreEqual(BroadcastCamera.Fixed, program?.type, "a fixed camera on air at the song's end");
                    clock.seconds = cut;
                    yield return null;
                    var fixedPose = broadcast.PoseAt(song.Start + cut).Value;
                    Assert.Less(Vector3.Distance(fixedPose.position, cam.transform.position), 1e-3f, "On air shows the fixed camera");
                    Assert.AreEqual(fixedPose.fov, cam.fieldOfView, 1e-3f);
                    Shot(cam, "unity_hall2_bloom_onair_fixed", 1280, 720, p => CampusHallConcertTest.CheckPicture(p, "on air, fixed"));
                    Debug.Log($"CAMPUS hall2 on air: {broadcast.Switches} cuts; at {cut:F0} s fixed camera {program.Value.id} ({broadcast.FixedName(program.Value.id)})");
                    // then the song's own cameras, then Arena: V
                    boot.KeyDown = k => k == KeyCode.V;
                    yield return null;
                    boot.KeyDown = _ => false;
                    Assert.AreEqual(LiveShow.SongCameraView, boot.Performances.ViewName);
                }

                // The frame time while it plays (the performers, the crowd, the lights), then a clip of it a minute in.
                boot.KeyDown = _ => false;
                var times = new List<float>();
                float last = Time.realtimeSinceStartup;
                for (int i = 0; i < 150; i++)
                {
                    clock.seconds = 40 + i / 30f;
                    yield return null;
                    float now = Time.realtimeSinceStartup;
                    if (i >= 30) times.Add((now - last) * 1000);
                    last = now;
                }
                times.Sort();
                float mean = times.Average(), p95 = times[(int)(times.Count * 0.95f)];
                Debug.Log($"CAMPUS hall2 frame time {live} ({show.Performers.Count(p => p.Shown)} performers on stage, crowd {boot.Crowd.DrawnLod0} near / {boot.Crowd.DrawnLod1} cards): mean {mean:F1} ms, 95th percentile {p95:F1} ms");
                summary.Add($"{live} {song.Title}: {checkedPoses} poses, worst {worst * 100:F2} cm, limbs within {worstTurn:F2}°; lighting {venueChecks}+{avatarChecks} values, {lightingMismatches} mismatches; frame {mean:F1} ms mean, {p95:F1} ms p95");
                if (live == Bloom)
                {
                    // (back to On air for the clip)
                    for (int v = 0; v < 4 && boot.Performances.ViewName != LiveShow.OnAirView; v++)
                    {
                        boot.KeyDown = k => k == KeyCode.V;
                        yield return null;
                        boot.KeyDown = _ => false;
                    }
                }
                var clip = ClipRecorder.Begin(live == Rindou ? "hall2-rindou" : "hall2-bloom", cam, ui);
                for (int i = 0; i < 450; i++)
                {
                    clock.seconds = 60 + i / 30f;
                    yield return null;
                }
                clip.End();

                boot.Performances.Leave();
                for (int i = 0; i < 9000 && (boot.Busy || boot.Place != "37"); i++) yield return null;
                yield return Frames(10);
                Assert.AreEqual("37", boot.Place, $"after {live}: October's hall");
                Assert.AreEqual(CampusSeason.Season.Autumn, boot.Season);
                Assert.IsFalse(boot.InConcertVersion);
                Assert.Less(Vector3.Distance(at, boot.Player.transform.position), 0.1f, $"after {live}: her spot");
            }
            foreach (var line in summary) Debug.Log("CAMPUS hall2 " + line);
            Assert.IsEmpty(errors, $"against the browser's ({errors.Count}): {string.Join("; ", errors.Take(10))}");
        }
        finally
        {
            LiveShow.ClockForChecks = null;
            TimelineLighting.RoundLikeTheBrowsersExport = false;
            if (ui)
            {
                boot.Hud.Panel.targetTexture = null;
                ui.Release();
                Object.Destroy(ui);
            }
        }
    }

    [UnityTest, Timeout(2400000)]
    public IEnumerator AudioOnTheShowsClock()
    {
        LogAssert.ignoreFailingMessages = true;
        var cam = new GameObject("Main Camera") { tag = "MainCamera" }.AddComponent<Camera>();
        CampusBootstrap boot = null;
        yield return Boot(b => boot = b);
        yield return IntoTheHall(boot, "26");
        var stand = Floor();
        boot.Player.PlaceAt(stand, 180);
        yield return Frames(10);
        var at = boot.Player.transform.position;
        string emptyAudio = Path.Combine(BundleStore.OutDir, "hall2-no-audio");
        try
        {
            // One song a concert, each on its own Ogg: the four of 26 here, the rest reloading.
            foreach (var live in Hall.Lives)
            {
                var (showIndex, songIndex, listedShow) = Find(boot, live, Picked[live]);
                var listedSong = listedShow.Songs[songIndex];
                if (!File.Exists(listedSong.AudioPath)) Assert.Inconclusive($"No {listedSong.AudioPath}: run uv run --with numpy python -I tools/make_live_audio.py {live}");
                yield return Pick(boot, showIndex, songIndex, listedShow.Songs.Count);
                for (int i = 0; i < 9000 && !boot.Performing; i++) yield return null;
                Assert.IsTrue(boot.Performing, $"{live}: started");
                var show = boot.Concert(live);
                var song = show.Songs[songIndex];
                AudioSource source = null;
                for (float waited = 0; (source == null || !source.isPlaying || show.Preparing) && waited < 240; waited += Time.unscaledDeltaTime)
                {
                    yield return null;
                    if (!source) source = cam.GetComponent<AudioSource>(); // (a missing component is Unity's fake null)
                }
                Assert.IsNotNull(source, $"{live}: the song's audio");
                source.mute = true;
                Assert.AreEqual(48000, source.clip.frequency);
                Assert.AreEqual(song.Length, source.clip.length, 0.05f, $"{live}: the cut is the song's length");
                var refFile = Path.ChangeExtension(song.AudioPath, ".ref.f32");
                Assert.IsTrue(File.Exists(refFile), $"{live}: {refFile}");
                float ms = CampusHallConcertTest.DecodeLag(source.clip, refFile);
                Debug.Log($"CAMPUS hall2 audio {live} {song.Title}: Unity's decode lags the show's audio by {ms:F2} ms");
                Assert.Less(Mathf.Abs(ms), 1000f / 15, $"{live}: the audio within one motion frame of the show's clock");
                for (int i = 0; i < 60; i++)
                {
                    yield return null;
                    if (i < 20) continue;
                    Assert.AreEqual((float)source.timeSamples / source.clip.frequency, boot.Performances.Seconds, 1 / 15f, $"{live}: the clock on the audio");
                    Assert.AreEqual(song.Start + boot.Performances.Seconds, show.ShowTime, 1e-3f, $"{live}: the motion on the clock");
                }
                boot.Performances.Leave();
                for (int i = 0; i < 9000 && (boot.Busy || boot.Place != "26"); i++) yield return null;
                yield return Frames(5);
                Assert.AreEqual("26", boot.Place, $"{live}: the December hall back");
                Assert.IsNull(cam.GetComponent<AudioSource>(), $"{live}: the audio gone");
                Assert.Less(Vector3.Distance(at, boot.Player.transform.position), 0.1f);
            }

            // A failure mid-song in another version (105期OPENING！ on 33): the error, the walk and the December hall back.
            var clock = new Clock();
            LiveShow.ClockForChecks = (c, s) => clock;
            var (opening, openingSong, openingShow) = Find(boot, "fes-20250430", Picked["fes-20250430"]);
            yield return Pick(boot, opening, openingSong, openingShow.Songs.Count);
            for (int i = 0; i < 9000 && !boot.Performing; i++) yield return null;
            Assert.AreEqual("33", boot.Place);
            var first = boot.Concert("fes-20250430");
            yield return WaitPrepared(first, "fes-20250430");
            clock.seconds = 5;
            yield return Frames(3);
            clock.fail = new IOException("Playback stalled");
            yield return Frames(2);
            Assert.IsFalse(boot.Performing);
            StringAssert.Contains("Couldn’t play 105期OPENING！ Fes×LIVE", boot.Performances.Error);
            for (int i = 0; i < 9000 && (boot.Busy || boot.Place != "26"); i++) yield return null;
            Assert.AreEqual("26", boot.Place, "the December hall back after a failure");
            Assert.IsFalse(boot.InConcertVersion);
            Assert.Less(Vector3.Distance(at, boot.Player.transform.position), 0.1f);
            Assert.IsTrue(boot.Follow.enabled);
            Assert.IsFalse(boot.Player.held);
            Assert.IsFalse(boot.Crowd.Visible, "the crowd hidden again");
            LiveShow.ClockForChecks = null;

            // Missing audio refuses to start, before the hall reloads (竜胆祭 on 37): nothing of the walk changes; and in 26.
            Directory.CreateDirectory(emptyAudio);
            LiveShow.AudioDirectoryForChecks = emptyAudio;
            for (int i = 0; i < 2000 && boot.Performances.Error != null; i++) yield return null;
            var (rindou, rindouSong, rindouShow) = Find(boot, Rindou, Picked[Rindou]);
            yield return Pick(boot, rindou, rindouSong, rindouShow.Songs.Count);
            Assert.IsFalse(boot.Performing);
            Assert.IsFalse(boot.Busy, "no reload");
            Assert.AreEqual("26", boot.Place);
            Assert.AreEqual(LiveShow.MusicMissing, boot.Performances.Error);
            yield return Frames(2);
            Assert.AreEqual(LiveShow.MusicMissing, boot.Hud.LoadingText);
            var (march, marchSong, marchShow) = Find(boot, "fes-20240328", Picked["fes-20240328"]);
            yield return Pick(boot, march, marchSong, marchShow.Songs.Count);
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
