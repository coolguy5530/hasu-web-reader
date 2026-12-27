using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using HasuCampus;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.SceneManagement;
using UnityEngine.TestTools;

/// <summary>
/// M4 (docs/campus-roadmap.md): the season / date picker (stage 38 stays December night while the halls and the story
/// sets take the season's version), the doors into the M4 places from #54's school hallway and dorm corridor, from the
/// campus and from the club room, the way back from each, the season changed inside a hall, and every scene and bundle
/// gone when she's back on the campus.
///   node tools/run_unity.mjs -runTests -testPlatform PlayMode -testFilter CampusPlacesTest \
///     -testResults "$PWD/out/places.xml" -logFile "$PWD/out/places.log"
/// </summary>
public class CampusPlacesTest : CampusPlayModeTest
{
    const string Izumi = "3d_costume_1006105101";

    static void Log(string s) => Debug.Log("PLACES " + s);

    static IEnumerator Wait(CampusBootstrap boot)
    {
        float waited = 0f;
        while ((boot.state == CampusBootstrap.State.Loading || boot.Busy) && waited < 600f)
        {
            yield return null;
            waited += Time.unscaledDeltaTime;
        }
        Assert.AreEqual(CampusBootstrap.State.Ready, boot.state, "place didn't reach Ready state");
    }

    static IEnumerator Frames(int n)
    {
        for (int i = 0; i < n; i++) yield return null;
    }

    /// <summary>
    /// Walk to a point with the stick, running or not (where something stops her, a step to the side for a moment);
    /// stops when `until` says so. Returns through `reached` whether it did.
    /// </summary>
    static IEnumerator WalkTo(CampusBootstrap boot, Vector3 goal, bool run, int frames, System.Func<bool> until, System.Action<bool> reached)
    {
        CampusBootstrap.VirtualRun = run;
        int aside = 0;
        var was = boot.Player.transform.position;
        bool done = until();
        for (int i = 0; i < frames && !done; i++)
        {
            var d = Quaternion.Euler(0, -boot.Follow.yaw, 0) * (goal - boot.Player.transform.position);
            var stick = new Vector2(d.x, d.z).normalized;
            if (aside > 0) { stick = new Vector2(stick.y, -stick.x); aside--; }
            CampusBootstrap.VirtualStick = stick;
            yield return null;
            done = until();
            if (i % 15 == 14)
            {
                if (Vector3.Distance(was, boot.Player.transform.position) < 0.3f) aside = 20;
                was = boot.Player.transform.position;
            }
        }
        CampusBootstrap.VirtualStick = Vector2.zero;
        CampusBootstrap.VirtualRun = false;
        reached(done);
    }

    /// <summary>
    /// To the door that leads to `destination` and through it: put down 2.5 m short of it (on the side she's on), facing
    /// it, the rest on foot (put on it if something stands in the way), E.
    /// </summary>
    static IEnumerator ThroughDoor(CampusBootstrap boot, string destination, string prompt = null)
    {
        var door = boot.Doors.FirstOrDefault(d => d.destination == destination);
        Assert.IsNotNull(door, $"no door to '{destination}' in {boot.LogicalPlace} ({boot.Place})");
        // (from 2.5 m short of it on her side, or a step out from it, wherever there's floor at its height)
        var p = boot.Player.transform.position;
        var away = new Vector3(p.x - door.at.x, 0, p.z - door.at.z);
        if (away.magnitude > 2.5f)
        {
            var step = door.outside - door.at;
            var candidates = new List<Vector3> { door.at + away.normalized * 2.5f };
            if (step.sqrMagnitude > 0.01f) candidates.Add(door.outside + step.normalized * 1.5f);
            candidates.Add(door.at);
            foreach (var c in candidates)
            {
                if (!Physics.Raycast(c + Vector3.up * 1.5f, Vector3.down, out var hit, 3f, ~0, QueryTriggerInteraction.Ignore)
                    || Mathf.Abs(hit.point.y - door.at.y) > 0.6f) continue;
                var look = door.at - hit.point;
                float yaw = look.sqrMagnitude > 0.01f ? Quaternion.LookRotation(new Vector3(look.x, 0, look.z)).eulerAngles.y : boot.Player.transform.eulerAngles.y;
                boot.Player.PlaceAt(hit.point, yaw);
                boot.Follow.yaw = yaw;
                break;
            }
            yield return Frames(10);
        }
        bool reached = false;
        yield return WalkTo(boot, door.at, false, 150, () => boot.Destination == destination, r => reached = r);
        if (!reached)
        {
            Log($"walk to the door to {destination} stopped at {boot.Player.transform.position:F2}; put by it at {door.at:F2}");
            boot.Player.PlaceAt(door.at, boot.Player.transform.eulerAngles.y);
        }
        yield return Frames(20); // (time to read the prompt in the clip)
        Assert.AreEqual(CampusBootstrap.Act.IntoRoom, boot.Here, $"E by the door to '{destination}'");
        if (prompt != null) Assert.AreEqual(prompt, boot.Prompt);
        Log($"through the door to {destination} ({boot.Prompt}) at {door.at:F2} in {boot.LogicalPlace}");
        Assert.IsTrue(boot.Interact(), $"the door to '{destination}' didn't open");
        yield return null;
        yield return Wait(boot);
        Log($"now in {boot.LogicalPlace} ({boot.Place}) at {boot.Player.transform.position:F2}, {boot.Doors.Count} doors");
    }

    /// <summary>Out of a place by its way back (a white disc), to where it came from, by that place's door to it.</summary>
    static IEnumerator Back(CampusBootstrap boot, string to, string prompt)
    {
        var left = boot.LogicalPlace;
        yield return ThroughDoor(boot, to, prompt);
        Assert.AreEqual(to, boot.LogicalPlace);
        var door = boot.Doors.FirstOrDefault(d => d.destination == left);
        if (door != null)
            Assert.Less(Vector3.Distance(boot.Player.transform.position, door.outside), 0.3f, $"not back by the door to {left}");
    }

    static int CountActiveSnow(Scene scene) =>
        scene.GetRootGameObjects()
            .SelectMany(g => g.GetComponentsInChildren<Renderer>(true))
            .Count(r => r.gameObject.activeInHierarchy && r.enabled &&
                r.name.IndexOf("snow", System.StringComparison.OrdinalIgnoreCase) >= 0);

    static int CountStoryScenes()
    {
        int n = 0;
        for (int i = 0; i < SceneManager.sceneCount; i++)
            if (SceneManager.GetSceneAt(i).name.StartsWith("ppadv")) n++;
        return n;
    }

    RenderTexture ui;

    protected override IEnumerator TearDownMore()
    {
        if (ui) { ui.Release(); Object.Destroy(ui); }
        yield break;
    }

    static CampusBootstrap Boot()
    {
        var go = new GameObject("Campus");
        go.SetActive(false);
        var boot = go.AddComponent<CampusBootstrap>();
        boot.playerCostume = Izumi;
        boot.spawnMembers = false;
        go.SetActive(true);
        return boot;
    }

    [UnityTest, Timeout(3600000)]
    public IEnumerator PlacesAndSeasons()
    {
        LogAssert.ignoreFailingMessages = true;
        Time.captureFramerate = 30;
        var cam = new GameObject("Main Camera") { tag = "MainCamera" }.AddComponent<Camera>();
        var boot = Boot();
        yield return Wait(boot);
        int baselineBundles = BundleStore.LoadedCount;
        int snowBefore = CountActiveSnow(boot.PlaceScene);
        Log($"ready on stage 38: {baselineBundles} bundles, doors {string.Join(", ", boot.Doors.Select(d => $"{d.destination} {d.at:F2}"))}, {snowBefore} snow renderers");
        Assert.AreEqual(CampusBootstrap.Campus, boot.Place);
        int lake = CampusPlaces.CanVisit(FishParty.PlaceId) ? 2 : 0; // (the lake's discs only with Local/lake.bin)
        Assert.AreEqual(5 + lake, boot.ActiveDoors.Count, "the campus's M4 discs (and the lake's, M10c and M10d)");

        // 1. The season / date: stage 38 stays December night (its snow too); the halls' versions follow their concerts.
        Assert.AreEqual(CampusSeason.Season.WinterDec, boot.Season);
        Assert.AreEqual("22", CampusSeason.Resolve("ongakudou", CampusSeason.Season.WinterDec)); // 103期12月度 (2023-12-28)
        Assert.AreEqual("25", CampusSeason.Resolve("ongakudou", CampusSeason.Season.WinterFeb)); // 103期2月度 (2024-02-29)
        Assert.AreEqual("26", CampusSeason.Resolve("dainiongakudou", CampusSeason.Season.WinterDec));
        Assert.AreEqual("01", CampusSeason.Resolve("ongakudou", CampusSeason.Season.Spring));
        Assert.AreEqual("33", CampusSeason.Resolve("dainiongakudou", CampusSeason.Season.Spring));
        Assert.AreEqual("18", CampusSeason.Resolve("ongakudou", CampusSeason.Season.Autumn));
        Assert.AreEqual("37", CampusSeason.Resolve("dainiongakudou", CampusSeason.Season.Autumn));
        Assert.AreEqual("39", CampusSeason.Resolve("dainiongakudou", CampusSeason.Season.SpringMar));
        Assert.AreEqual("38", CampusSeason.Resolve("38", CampusSeason.Season.Spring));
        Assert.AreEqual(CampusHallway.Dorm, CampusSeason.Resolve(CampusHallway.Dorm, CampusSeason.Season.Spring), "#54's dorm corridor has one version");
        foreach (var s in new[] { CampusSeason.Season.Spring, CampusSeason.Season.Autumn, CampusSeason.Season.WinterDec })
        {
            boot.SetSeason(s);
            yield return null;
            Assert.AreEqual(CampusBootstrap.Campus, boot.Place, "stage 38 reloaded on a season change");
            Assert.AreEqual(snowBefore, CountActiveSnow(boot.PlaceScene), "stage 38's snow changed");
        }
        if (CampusPictures.HudShots) boot.Hud.Panel.targetTexture = ui = new RenderTexture(1280, 720, 24);
        boot.KeyDown = k => k == KeyCode.T;
        yield return null;
        boot.KeyDown = Input.GetKeyDown;
        Assert.IsTrue(boot.Menu.Open, "T didn't open the season / date");
        Assert.AreEqual(CampusSeason.All.Length, boot.Menu.Count);
        if (ui) yield return CampusPictures.ShotOverFrames(cam, "unity_m4_season_menu", 1280, 720, 3, ui);
        boot.Menu.Hide();
        boot.ShowPlaces();
        Assert.AreEqual(2 + CampusPlaces.Menu.Count(e => CampusPlaces.CanVisit(e.logicalId)) + CampusRooms.All.Length + CampusRooms.Story.Count(r => r.available()), boot.Menu.Count, "the places list");
        if (ui) yield return CampusPictures.ShotOverFrames(cam, "unity_m4_places_menu", 1280, 720, 3, ui);
        boot.Menu.Hide();
        var clip = ClipRecorder.Begin("m4-places", cam, ui, pause: () => boot.Busy);

        // 2. #54's school entrance, then the new doors in its 2F hallway: the hall, the classroom, the rooftop.
        yield return ThroughDoor(boot, CampusHallway.School, "Enter the school");
        Assert.AreEqual(CampusHallway.School, boot.Place);
        yield return Frames(15);
        CampusPictures.Shot(cam, "unity_m4_school_hallway", 1280, 720, ui);
        yield return ThroughDoor(boot, "school_hall", "Down to the hall");
        Assert.AreEqual("ppadv141_hall", boot.Place);
        yield return Frames(20);
        CampusPictures.Shot(cam, "unity_m4_school_hall", 1280, 720, ui);
        yield return Back(boot, CampusHallway.School, "Back to the school hall");
        yield return ThroughDoor(boot, "classroom", "Into the classroom");
        Assert.AreEqual("ppadv161_classroom", boot.Place);
        yield return Frames(15);
        CampusPictures.Shot(cam, "unity_m4_classroom", 1280, 720, ui);
        yield return Back(boot, CampusHallway.School, "Back to the school hall");
        yield return ThroughDoor(boot, "rooftop", "Up to the rooftop");
        Assert.AreEqual("ppadv169_rooftop_night", boot.Place);
        yield return Frames(15);
        CampusPictures.Shot(cam, "unity_m4_rooftop", 1280, 720, ui);
        yield return Back(boot, CampusHallway.School, "Back to the school hall");

        // 3. #54's dorm corridor: the new lounge and bath doors, and her own room's door, which goes back to the corridor.
        yield return boot.GoTo(CampusHallway.Dorm);
        yield return Wait(boot);
        Assert.AreEqual(CampusHallway.Dorm, boot.Place);
        yield return ThroughDoor(boot, "dorm_lounge", "To the lounge");
        Assert.AreEqual(CampusSeason.Resolve("dorm_lounge", boot.Season), boot.Place);
        yield return Frames(15);
        CampusPictures.Shot(cam, "unity_m4_dorm_lounge", 1280, 720, ui);
        yield return Back(boot, CampusHallway.Dorm, "Back to the dorm hall");
        yield return ThroughDoor(boot, "dorm_bath", "To the bath");
        Assert.AreEqual("ppadv111_bath", boot.Place);
        yield return Frames(15);
        yield return Back(boot, CampusHallway.Dorm, "Back to the dorm hall");

        // 4. The music halls. To the 1st hall's disc on foot, running across the courtyard from the story courtyard's disc
        // (19 m of open ground), then the season changed inside each hall.
        yield return boot.GoTo(CampusBootstrap.Campus);
        yield return Wait(boot);
        var court = boot.Doors.First(d => d.destination == CampusDoors.CourtyardDoor);
        var hall = boot.Doors.First(d => d.destination == CampusDoors.OngakudouDoor);
        float towards = Quaternion.LookRotation(hall.at - court.at).eulerAngles.y;
        boot.Player.PlaceAt(court.at, towards);
        boot.Follow.yaw = towards;
        yield return Frames(10);
        bool ran = false;
        var startRun = boot.Player.transform.position;
        yield return WalkTo(boot, hall.at, true, 900, () => boot.Destination == CampusDoors.OngakudouDoor, r => ran = r);
        Log($"ran from the courtyard's disc {startRun:F2} to the 1st hall's: {ran}, now at {boot.Player.transform.position:F2}");
        Assert.IsTrue(ran, "she didn't reach the 1st hall's disc on foot");
        yield return Frames(20);
        Assert.AreEqual("Into the 1st music hall", boot.Prompt);
        Assert.IsTrue(boot.Interact());
        yield return null;
        yield return Wait(boot);
        Assert.AreEqual("ongakudou", boot.LogicalPlace);
        Assert.AreEqual("22", boot.Place);
        yield return Frames(20);
        CampusPictures.Shot(cam, "unity_m4_ongakudou", 1280, 720, ui);
        boot.SetSeason(CampusSeason.Season.Autumn);
        yield return null;
        yield return Wait(boot);
        Assert.AreEqual("18", boot.Place, "October in the 1st hall should be its autumn version (18)");
        yield return Frames(15);
        yield return Back(boot, CampusBootstrap.Campus, "Back to the campus");

        yield return ThroughDoor(boot, CampusDoors.DainiDoor, "Into the 2nd music hall");
        Assert.AreEqual("37", boot.Place, "October in the 2nd hall should be 2510 (37)");
        yield return Frames(20);
        CampusPictures.Shot(cam, "unity_m4_dainiongakudou", 1280, 720, ui);
        boot.SetSeason(CampusSeason.Season.SpringMar);
        yield return null;
        yield return Wait(boot);
        Assert.AreEqual("39", boot.Place, "March in the 2nd hall should be 2603 (39)");
        yield return Frames(15);
        yield return Back(boot, CampusBootstrap.Campus, "Back to the campus");

        // 5. The club room and through it to the lesson room and the story's club room.
        yield return ThroughDoor(boot, CampusDoors.ClubDoor, "Into the club room");
        Assert.AreEqual("03", boot.Place);
        yield return Frames(15);
        CampusPictures.Shot(cam, "unity_m4_club", 1280, 720, ui);
        yield return ThroughDoor(boot, "07", "To the lesson room");
        yield return Back(boot, "03", "Back to the club room");
        yield return ThroughDoor(boot, "story_clubroom", "To the club room (story)");
        Assert.AreEqual("ppadv101_clubroom", boot.Place);
        yield return Frames(15);
        yield return Back(boot, "03", "Back to the club room");
        yield return Back(boot, CampusBootstrap.Campus, "Back to the campus");

        // 6. The story's gate and courtyard, in spring.
        boot.SetSeason(CampusSeason.Season.Spring);
        yield return ThroughDoor(boot, CampusDoors.GateDoor, "To the school gate (story)");
        Assert.AreEqual("ppadv164_schoolgate_spring", boot.Place);
        yield return Frames(20);
        CampusPictures.Shot(cam, "unity_m4_gate_spring", 1280, 720, ui);
        yield return Back(boot, CampusBootstrap.Campus, "Back to the campus");
        yield return ThroughDoor(boot, CampusDoors.CourtyardDoor, "To the courtyard (story)");
        Assert.AreEqual("ppadv139_courtyard", boot.Place);
        yield return Frames(15);
        yield return Back(boot, CampusBootstrap.Campus, "Back to the campus");
        yield return Frames(15);

        string clipDir = clip.End();
        Assert.Greater(Directory.GetFiles(clipDir, "*.jpg").Length, 0, "m4-places clip has no frames");

        // 7. Back on stage 38 with nothing left over.
        Assert.AreEqual(0, CountStoryScenes(), "a story set's scene left loaded");
        Assert.IsTrue(boot.PlaceScene.IsValid() && boot.PlaceScene.isLoaded);
        Log($"back on stage 38: {BundleStore.LoadedCount} bundles loaded (baseline {baselineBundles})");
        Assert.LessOrEqual(BundleStore.LoadedCount, baselineBundles + 2, "bundles left loaded across the places");
    }

    /// <summary>
    /// Every M4 place in Places, in every version the seasons pick, loads (not falling back to the campus), with her on
    /// its floor and its doors: a picture of each (out/unity_m4_place_&lt;asset&gt;.png), each campus disc from above
    /// (unity_m4_door_&lt;to&gt;.png), all of them on a map (unity_m4_doors_map.png), and the two halls' new doors.
    /// </summary>
    [UnityTest, Timeout(3600000)]
    public IEnumerator EveryPlaceLoads()
    {
        LogAssert.ignoreFailingMessages = true;
        var cam = new GameObject("Main Camera") { tag = "MainCamera" }.AddComponent<Camera>();
        var boot = Boot();
        yield return Wait(boot);
        Shot(cam, "unity_m4_place_38", 1280, 720);
        foreach (var d in boot.ActiveDoors)
        {
            Log($"campus door to {d.door.destination} at {d.door.at:F2}");
            cam.transform.position = d.door.at + new Vector3(0, 9, 7);
            cam.transform.LookAt(d.door.at);
            Shot(cam, $"unity_m4_door_{d.door.destination}", 1280, 720);
        }
        // all of them on a map: the campus from straight above, each disc a 6 m ball in its colour, the entrances white
        var balls = boot.ActiveDoors.Select(d => (at: d.door.at, material: d.material)).Concat(boot.Entrances.Select(e => (at: e.at, material: (Material)null))).Select(b =>
        {
            var ball = GameObject.CreatePrimitive(PrimitiveType.Sphere);
            ball.transform.position = b.at;
            ball.transform.localScale = Vector3.one * 6;
            if (b.material != null) ball.GetComponent<Renderer>().sharedMaterial = b.material;
            return ball;
        }).ToList();
        var top = new GameObject("Map camera").AddComponent<Camera>();
        top.orthographic = true;
        top.orthographicSize = 120;
        top.transform.SetPositionAndRotation(new Vector3(0, 150, 44), Quaternion.Euler(90, 0, 0));
        top.farClipPlane = 400;
        Shot(top, "unity_m4_doors_map", 1600, 1000);
        Object.Destroy(top.gameObject);
        foreach (var ball in balls) Object.Destroy(ball);

        var problems = new List<string>();
        foreach (var hallway in new[] { CampusHallway.School, CampusHallway.Dorm })
        {
            yield return boot.GoTo(hallway);
            yield return Wait(boot);
            Log($"{hallway}: doors " + string.Join(", ", boot.Doors.Select(d => $"{d.destination} {d.at:F2}")));
            foreach (var d in boot.ActiveDoors)
            {
                cam.transform.position = d.door.at + new Vector3(0, 2.2f, 0) - Quaternion.Euler(0, d.door.yaw, 0) * Vector3.forward * 2.5f;
                cam.transform.LookAt(d.door.at);
                Shot(cam, $"unity_m4_hall_door_{d.door.destination}", 1280, 720);
            }
        }
        var seen = new HashSet<string> { CampusBootstrap.Campus };
        // (the places whose data is here: the lake's need Local/lake.bin)
        foreach (var entry in CampusPlaces.Menu.Where(e => CampusPlaces.CanVisit(e.logicalId)))
            foreach (var info in CampusSeason.All)
            {
                var asset = CampusSeason.Resolve(entry.logicalId, info.season);
                if (!seen.Add(asset)) continue;
                boot.SetSeason(info.season); // (which loads the new version of where she is now, first)
                yield return Wait(boot);
                yield return boot.GoTo(entry.logicalId);
                yield return Wait(boot);
                if (boot.Place != asset) { problems.Add($"{entry.logicalId} in {info.label} didn't load"); continue; }
                yield return Frames(20);
                var feet = boot.Player.transform.position;
                bool floor = Physics.Raycast(feet + Vector3.up * 0.5f, Vector3.down, 1f, ~0, QueryTriggerInteraction.Ignore);
                Log($"{entry.logicalId} ({asset}, {info.label}): she's at {feet:F2}, on a floor: {floor}; doors " +
                    string.Join(", ", boot.Doors.Select(d => $"{d.destination} {d.at:F2}")));
                if (CampusPlaces.Of(asset)?.kind == CampusPlaces.PlaceKind.Minigame)
                {
                    // (a minigame holds her at its spot and is left with Esc: its game running is what to check)
                    if (boot.Game == null || !boot.Game.Running) problems.Add($"{asset}'s game didn't start");
                }
                else
                {
                    if (!floor) problems.Add($"no floor under her in {asset}");
                    if (!boot.Doors.Any()) problems.Add($"no way out of {asset}");
                }
                Shot(cam, $"unity_m4_place_{asset}", 1280, 720);
            }
        boot.SetSeason(CampusSeason.Default);
        yield return Wait(boot);
        yield return boot.GoTo(CampusBootstrap.Campus);
        yield return Wait(boot);
        Assert.AreEqual(CampusBootstrap.Campus, boot.Place);
        Assert.AreEqual(0, CountStoryScenes(), "a story set's scene left loaded");
        Assert.IsEmpty(problems, string.Join("; ", problems));
    }
}
