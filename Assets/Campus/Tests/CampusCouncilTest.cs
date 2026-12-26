using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using HasuCampus;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.TestTools;

public class CampusCouncilTest : CampusPlayModeTest
{
    RenderTexture ui;

    protected override IEnumerator TearDownMore()
    {
        if (ui) { ui.Release(); Object.Destroy(ui); }
        yield break;
    }

    static IEnumerator Ready(CampusBootstrap boot, string id)
    {
        for (int i = 0; i < 27000 && boot.Busy; i++) yield return null;
        Assert.AreEqual(CampusBootstrap.State.Ready, boot.state);
        Assert.AreEqual(id, boot.Place);
        for (int i = 0; i < 15; i++) yield return null;
    }

    /// <summary>
    /// Move via the normal input and gait, including the blend to a stop. A walk (frames given) only has to get going,
    /// for a few steps towards a door or a wall; a run (RunTo) runs while far off and has to arrive.
    /// </summary>
    static IEnumerator Walk(CampusBootstrap boot, Vector3 goal, int frames, bool run = false)
    {
        var start = boot.Player.transform.position;
        Vector2 Left() => new Vector2(goal.x - boot.Player.transform.position.x, goal.z - boot.Player.transform.position.z);
        for (int i = 0; i < frames; i++)
        {
            var d = Left();
            if (d.magnitude < 0.11f) break;
            var local = Quaternion.Euler(0, -boot.Follow.yaw, 0) * new Vector3(d.x, 0, d.y);
            CampusBootstrap.VirtualStick = new Vector2(local.x, local.z).normalized;
            CampusBootstrap.VirtualRun = run && d.magnitude > 0.65f;
            yield return null;
        }
        CampusBootstrap.VirtualStick = Vector2.zero;
        CampusBootstrap.VirtualRun = false;
        for (int i = 0; i < 16; i++) yield return null;
        var end = boot.Player.transform.position;
        Debug.Log($"COUNCIL {(run ? "run" : "walk")} {start:F2} to {end:F2}, aiming at {goal:F2}, prompt {boot.Hud.PromptText}");
        if (run) Assert.Less(Left().magnitude, 0.33f, $"blocked on the way to {goal:F2} at {end:F2}");
        else Assert.Greater(Vector3.Distance(start, end), 0.25f);
    }

    static IEnumerator RunTo(CampusBootstrap boot, float x, float z) => Walk(boot, new Vector3(x, 0, z), 360, run: true);

    static IEnumerator Look(FollowCamera follow, float yaw, float pitch, int frames)
    {
        float from = follow.yaw, tilt = follow.pitch;
        for (int i = 1; i <= frames; i++)
        {
            float t = Mathf.SmoothStep(0, 1, i / (float)frames);
            follow.yaw = Mathf.LerpAngle(from, yaw, t);
            follow.pitch = Mathf.Lerp(tilt, pitch, t);
            yield return null;
        }
    }

    static IEnumerator Enter(CampusBootstrap boot, string label, string place)
    {
        Assert.AreEqual(label, boot.Hud.PromptText);
        Assert.IsTrue(boot.Interact());
        yield return Ready(boot, place);
    }

    static void ReferenceView()
    {
        // Fit the two vanishing points, horizon and wall junction of 043 (CouncilInterior).
        // Its lens is outside the room. Clip away the two walls behind the story viewpoint.
        var still = new GameObject("043 viewpoint").AddComponent<Camera>();
        still.enabled = false;
        still.transform.SetPositionAndRotation(new Vector3(5.471f, 1.308f, -6.238f), Quaternion.Euler(0, -43.866f, 0));
        const float near = 5.7f, scale = near / 3282.4f;
        still.nearClipPlane = near;
        still.projectionMatrix = Matrix4x4.Frustum(-970 * scale, 970 * scale, -414 * scale, 686 * scale, near, 30);
        Shot(still, "unity_council_043", 1940, 1100, tex =>
        {
            var pixels = tex.GetPixels32();
            Assert.Less(pixels.Count(p => p.r > 240 && p.g < 22 && p.b > 240), pixels.Length / 500, "error shader");
            Assert.Greater(pixels.Count(p => p.r > 220 && p.g > 204 && p.b > 160), pixels.Length / 24, "dusk window");
            Assert.Greater(pixels.Count(p => p.r > p.b + 35 && p.r < 180), pixels.Length / 12, "wood panelling");
        });
        still.ResetProjectionMatrix();
        still.nearClipPlane = 0.03f;
        still.fieldOfView = 38;
        still.transform.position = new Vector3(-0.75f, 1.21f, 0.96f);
        still.transform.LookAt(new Vector3(-1.32f, 0.79f, 1.44f));
        Shot(still, "unity_council_table", 1280, 720);
        Object.Destroy(still.gameObject);
    }

    [UnityTest, Timeout(1800000)]
    public IEnumerator GateToCouncilAndBack()
    {
        LogAssert.ignoreFailingMessages = true; // Missing scripts on game prefabs.
        Time.captureFramerate = 30;
        var cam = new GameObject("Main Camera") { tag = "MainCamera" }.AddComponent<Camera>();
        var boot = new GameObject("Campus").AddComponent<CampusBootstrap>();
        boot.spawnMembers = false;
        CampusBootstrap.VirtualRun = false;
        yield return Ready(boot, CampusBootstrap.Campus);
        Assert.IsTrue(CouncilRoom.Available, "Rebuild campus_manifest.json and check 103-ep12-part7");
        Assert.IsTrue(boot.HasSky);
        Assert.IsNull(boot.SkyStandIn);
        Assert.AreEqual(2, boot.Entrances.Count, "rebuild the hallway collisions and manifest");
        Assert.IsNull(boot.Prompt, "there should be no room shortcut at spawn");
        if (CampusPictures.HudShots) boot.Hud.Panel.targetTexture = ui = new RenderTexture(1280, 720, 24);

        // Follow the road from spawn and go round the rope and speaker on the right of the stage.
        yield return RunTo(boot, -4.25f, 10.24f);
        yield return RunTo(boot, -10.25f, 10.24f);
        yield return RunTo(boot, -12.6f, 11.05f);
        yield return RunTo(boot, -12.6f, -6.97f);
        boot.Follow.yaw = 101;
        yield return RunTo(boot, -6.9f, -6.97f);
        var clip = ClipRecorder.Begin("council", cam, ui, pause: () => boot.Busy);
        yield return RunTo(boot, -1.55f, -6.97f);
        yield return Look(boot.Follow, 180, 6, 36);
        yield return RunTo(boot, -1.55f, -10.04f);
        Shot(cam, "unity_council_gate", 1280, 720);
        yield return Enter(boot, "Enter the school", CampusHallway.School);
        Assert.IsFalse(boot.AtDoor);
        Shot(cam, "unity_school_hall", 1280, 720);
        yield return RunTo(boot, 9.35f, -0.35f);
        yield return Look(boot.Follow, 15, 5, 40);
        yield return Walk(boot, new Vector3(10.9f, 0, 0.63f), 120);
        Shot(cam, "unity_school_council_door", 1280, 720);
        yield return Enter(boot, "Enter the council room", CouncilRoom.Id);
        Assert.IsFalse(boot.AtDoor);
        Assert.IsNull(boot.WardrobeBounds);
        Assert.IsFalse(CampusRooms.Council.OwnedBy(0));
        var room = Object.FindObjectOfType<CouncilRoom>();
        Assert.IsNotNull(room);
        Assert.AreEqual(4, room.GetComponentsInChildren<MeshRenderer>().Count(m => m.name == "semotare"));
        var seats = room.GetComponents<BoxCollider>().Where(c => Mathf.Approximately(c.size.y, 0.94f)).ToArray();
        Assert.AreEqual(4, seats.Length);
        foreach (var seat in seats)
            Assert.IsFalse(seats.Any(other => seat != other && seat.bounds.Intersects(other.bounds)), "chairs overlap");
        // Check clearance behind the occupied sides, including the pinch between the plant and the first chair.
        foreach (var (start, direction, length) in new[] {
            (new Vector3(-2.44f, 0, -2.4f), Vector3.forward, 5.1f),
            (new Vector3(-2.44f, 0, 2.7f), Vector3.right, 4.84f) })
            Assert.IsFalse(Physics.CapsuleCast(start + Vector3.up * 0.31f, start + Vector3.up * 1.4f,
                0.28f, direction, length), "blocked aisle");
        var tabletop = room.transform.Find("seitokaitable01").GetComponentsInChildren<MeshRenderer>().Max(r => r.bounds.max.y);
        Assert.AreEqual(0.73f, tabletop, 0.005f);
        foreach (var alias in new[] { "cookiebox01", "tablet01" })
        {
            var prop = room.transform.Find(alias);
            Assert.AreEqual(tabletop, prop.GetComponentsInChildren<MeshRenderer>().Min(r => r.bounds.min.y), 0.005f);
            Assert.IsTrue(Physics.Raycast(prop.position + Vector3.up, Vector3.down, out var hit, 1.1f));
            Assert.AreEqual(tabletop, hit.point.y, 0.005f);
        }
        Shot(cam, "unity_council_entry", 1280, 720);
        ReferenceView();
        yield return Walk(boot, new Vector3(0.8f, 0, -0.8f), 110);
        var feet = boot.Player.transform.position;
        Assert.AreEqual(0, feet.y, 0.05f);
        Assert.That(-feet.z, Is.InRange(1.76f, 1.94f), "the table should stop her");
        yield return Look(boot.Follow, -86, 1, 55);
        Shot(cam, "unity_council_windows", 1280, 720);
        yield return Look(boot.Follow, -23, 17, 75);
        Shot(cam, "unity_council_furniture", 1280, 720);
        yield return Look(boot.Follow, 98, 6, 110);
        Shot(cam, "unity_council_exit", 1280, 720);
        yield return Walk(boot, new Vector3(2.71f, 0, CouncilRoom.Entry.z), 110);
        yield return Enter(boot, "Back to the school hall", CampusHallway.School);
        Assert.IsTrue(room == null);
        Assert.AreEqual(CampusRooms.Council.GoLabel, boot.Prompt);
        yield return RunTo(boot, 8.6f, -0.25f);
        yield return RunTo(boot, -1.25f, -0.25f);
        yield return Enter(boot, "Back to the campus", CampusBootstrap.Campus);
        Assert.IsNull(boot.SkyStandIn);
        Assert.AreEqual("Enter the school", boot.Prompt);
        Shot(cam, "unity_council_return", 1280, 720);
        boot.ShowPlaces();
        Assert.AreEqual(2 + CampusPlaces.Menu.Count + CampusRooms.All.Length + 3, boot.Menu.Count); // the season, the campus, the M4 places, the rooms, the two halls and the council room
        boot.Menu.Select(boot.Menu.Count - 1);
        if (CampusPictures.HudShots)
            for (int i = 0; i < 48; i++) yield return null;
        boot.Menu.Pick(boot.Menu.Count - 1);
        yield return Ready(boot, CouncilRoom.Id);
        Assert.Greater(Directory.GetFiles(clip.End(), "*.jpg").Length, 300);
        Assert.IsFalse(boot.Menu.Open);
        // Turn away from the door with her back against it. The camera must stay inside the panels.
        yield return Walk(boot, new Vector3(3.5f, 0, CouncilRoom.Entry.z), 60);
        boot.Follow.yaw = -90;
        yield return null;
        yield return null;
        Assert.Less(cam.transform.position.x, 3.34f);
        // Stop the walk in the room, without taking the door. Its shared mesh must unload too.
        var chair = Object.FindObjectOfType<CouncilRoom>().transform.Find("seitokaichair01");
        var mesh = chair.GetComponentInChildren<MeshFilter>().sharedMesh;
        Assert.IsTrue(mesh != null);
        Object.Destroy(boot.gameObject);
        for (int i = 0; i < 60 && mesh != null; i++) yield return null;
        Assert.IsTrue(mesh == null, "council furniture still loaded after teardown");
    }

    [UnityTest, Timeout(1800000)]
    public IEnumerator DormEntranceAndAllElevenDoors()
    {
        LogAssert.ignoreFailingMessages = true;
        Time.captureFramerate = 30;
        var cam = new GameObject("Main Camera") { tag = "MainCamera" }.AddComponent<Camera>();
        var boot = new GameObject("Campus").AddComponent<CampusBootstrap>();
        boot.spawnMembers = false;
        yield return Ready(boot, CampusBootstrap.Campus);
        if (CampusPictures.HudShots) boot.Hud.Panel.targetTexture = ui = new RenderTexture(1280, 720, 24);
        boot.Player.PlaceAt(new Vector3(1.55f, -1.2f, -6.97f), 180);
        boot.Follow.yaw = 180;
        var clip = ClipRecorder.Begin("dorm", cam, ui, pause: () => boot.Busy);
        yield return RunTo(boot, 1.55f, -10.04f);
        yield return Enter(boot, "Enter the dorm", CampusHallway.Dorm);
        Shot(cam, "unity_dorm_hall", 1280, 720);
        Assert.IsFalse(boot.AtDoor);
        var doors = boot.Doors.Where(d => CampusRooms.Of(d.destination) != null).ToArray(); // (the members' doors: the lounge's and bath's are M4's)
        CollectionAssert.AreEquivalent(CampusRooms.All.Select(r => r.id), doors.Select(d => d.destination));
        foreach (var door in doors)
        {
            // Walk to each door from the previous one, with normal collision and no placement.
            var spot = door.outside;
            yield return RunTo(boot, spot.x, spot.z);
            var room = CampusRooms.Of(door.destination);
            Assert.AreEqual(room.GoLabel, boot.Hud.PromptText);
            if (room != boot.MyRoom) continue;
            yield return Enter(boot, room.GoLabel, room.id);
            Assert.IsTrue(boot.WardrobeBounds.HasValue);
            yield return Look(boot.Follow, 90, 7, 44);
            yield return Walk(boot, CampusBootstrap.RoomDoor, 96);
            yield return Enter(boot, "Back to the dorm hall", CampusHallway.Dorm);
            Assert.Less(Vector3.Distance(spot, boot.Player.transform.position), 0.1f);
            yield return Look(boot.Follow, 180, 6, 62);
        }
        yield return Look(boot.Follow, 0, 6, 66);
        yield return RunTo(boot, 0, 14);
        yield return RunTo(boot, 0, 30.9f);
        yield return Look(boot.Follow, 85, 8, 45);
        yield return Walk(boot, new Vector3(1.06f, 0, 31.15f), 90);
        Shot(cam, "unity_dorm_exit", 1280, 720);
        yield return Enter(boot, "Back to the campus", CampusBootstrap.Campus);
        Assert.AreEqual("Enter the dorm", boot.Prompt);
        Assert.IsNull(boot.SkyStandIn);
        Assert.Greater(Directory.GetFiles(clip.End(), "*.jpg").Length, 200);
    }

    [UnityTest, Timeout(1800000)]
    public IEnumerator SachiAtTheTable()
    {
        LogAssert.ignoreFailingMessages = true;
        Time.captureFramerate = 30;
        var cam = new GameObject("Main Camera") { tag = "MainCamera" }.AddComponent<Camera>();
        var boot = new GameObject("Campus").AddComponent<CampusBootstrap>();
        boot.spawnMembers = false;
        yield return Ready(boot, CampusBootstrap.Campus);
        Assert.IsNull(boot.SkyStandIn);
        yield return boot.GoTo(CouncilRoom.Id);
        yield return Ready(boot, CouncilRoom.Id);
        var room = Object.FindObjectOfType<CouncilRoom>();
        var visitor = room.Sachi;
        Assert.IsNotNull(visitor, "Run tools/make_manifest.py for Sachi");
        Assert.AreEqual(1011, visitor.data.cid);
        Assert.AreEqual("3d_costume_1001900701", visitor.member.Costume);
        Assert.IsNotNull(visitor.member.Face);
        // Her story costume's hair and skirt are UTJ SpringBone (#75): let them settle at its 30 Hz first.
        Assert.AreEqual(96, visitor.member.SpringBoneCount);
        var side = new GameObject("Council side camera").AddComponent<Camera>(); // (enabled: the recorder takes what it draws)
        side.fieldOfView = 43;
        side.transform.position = visitor.spot + new Vector3(1.4f, 0.9f, 0.3f);
        side.transform.LookAt(visitor.spot + Vector3.up * 0.75f);
        var settle = ClipRecorder.Begin("sachi-side", side); // (for the PR: her skirt and hair settle on entry)
        for (int i = 0; i < 60; i++) yield return null;
        settle.End();
        Object.Destroy(side.gameObject);
        var rig = visitor.member.Animator;
        // Jitter: each chain tip against its root bone (hips for the skirt, head for the hair), 60 frames held.
        var hipsT = rig.GetBoneTransform(HumanBodyBones.Hips);
        var headT = rig.GetBoneTransform(HumanBodyBones.Head);
        var tipT = rig.GetComponentsInChildren<Transform>().Where(jt => jt.name.EndsWith("_End") && (jt.name.Contains("Skirt") || jt.name.Contains("Hair"))).ToArray();
        float worstJerk = 0;
        IEnumerator Track(string jLabel)
        {
            var jTrack = tipT.Select(jt => new List<Vector3>()).ToArray();
            for (int jf = 0; jf < 60; jf++)
            {
                yield return null;
                for (int jk = 0; jk < tipT.Length; jk++)
                {
                    var jRoot = tipT[jk].name.Contains("Skirt") ? hipsT : headT;
                    jTrack[jk].Add(jRoot.InverseTransformPoint(tipT[jk].position));
                }
            }
            foreach (var jGroup in new[] { "Skirt", "Hair" })
            {
                var jRows = Enumerable.Range(0, tipT.Length).Where(jk => tipT[jk].name.Contains(jGroup)).Select(jk =>
                {
                    var jq = jTrack[jk];
                    float jSpeed = 0, jJerk = 0;
                    for (int ji = 1; ji < jq.Count - 1; ji++) { jSpeed += (jq[ji] - jq[ji - 1]).magnitude; jJerk += (jq[ji + 1] - 2 * jq[ji] + jq[ji - 1]).magnitude; }
                    return (name: tipT[jk].name, speed: jSpeed / (jq.Count - 2) * 1000, jerk: jJerk / (jq.Count - 2) * 1000);
                }).OrderByDescending(jr => jr.jerk).ToArray();
                worstJerk = Mathf.Max(worstJerk, jRows[0].jerk);
                Debug.Log($"SACHI jitter {jLabel} {jGroup}: mean speed {jRows.Average(jr => jr.speed):F2} mm/frame, mean jerk {jRows.Average(jr => jr.jerk):F2} mm/frame²; worst "
                    + string.Join(", ", jRows.Take(3).Select(jr => $"{jr.name} {jr.speed:F1}/{jr.jerk:F1}")));
            }
        }
        yield return Track("held");
        // (a held pose: her tips swing smoothly with her breathing, not back and forth a frame at a time, as one at the
        // seat panel's edge did at 37.7 mm/frame²; the rest stay under 0.2)
        Assert.Less(worstJerk, 2f, "a skirt or hair tip shakes");
        Vector3 Bone(HumanBodyBones bone) => rig.GetBoneTransform(bone).position;
        var hips = Bone(HumanBodyBones.Hips);
        Debug.Log($"SACHI seat {visitor.spot:F3} hips {hips:F3} head {Bone(HumanBodyBones.Head):F3} foot {Bone(HumanBodyBones.LeftFoot):F3} knee {Bone(HumanBodyBones.LeftLowerLeg):F3}");
        var still = new GameObject("Council table camera").AddComponent<Camera>();
        still.enabled = false;
        still.fieldOfView = 43;
        still.transform.position = visitor.spot + new Vector3(0.52f, 1.25f, -1.8f);
        still.transform.LookAt(visitor.spot + Vector3.up * 0.91f);
        Shot(still, "sachi_table", 1280, 720);
        still.transform.position = visitor.spot + new Vector3(1.4f, 0.9f, 0.3f);
        still.transform.LookAt(visitor.spot + Vector3.up * 0.75f);
        Shot(still, "sachi_seat", 1280, 720);
        still.transform.position = visitor.spot + new Vector3(1.3f, 0.22f, 0.5f);
        still.transform.LookAt(visitor.spot + Vector3.up * 0.3f);
        Shot(still, "sachi_under", 1280, 720);
        Object.Destroy(still.gameObject);
        // Her seated loop is the story's, the cushion is ours: she sits on it, not in it. Measure under her bottom,
        // the seat's back half, where her calves and shoes (tucked under its front) don't reach. Her skirt apart: its
        // springs stop at the seat's panel (#79), not hanging under the seat as the game's chair-less seat had them.
        float bottom = float.MaxValue, skirt = float.MaxValue;
        string lowest = null, skirtAt = null;
        var baked = new Mesh();
        var forward = Vector3.ProjectOnPlane(Bone(HumanBodyBones.LeftLowerLeg) - visitor.spot, Vector3.up).normalized; // to her knee
        var right = Vector3.Cross(Vector3.up, forward);
        foreach (var skin in visitor.member.GetComponentsInChildren<SkinnedMeshRenderer>())
        {
            if (!skin.enabled || skin.sharedMesh == null) continue;
            skin.BakeMesh(baked, true);
            foreach (var v in baked.vertices)
            {
                var d = skin.transform.TransformPoint(v) - visitor.spot;
                float ahead = Vector3.Dot(d, forward), aside = Vector3.Dot(d, right);
                if (ahead <= -0.2f || ahead >= 0.05f || Mathf.Abs(aside) >= 0.2f) continue;
                if (skin.name == "Skirt") { if (d.y < skirt) (skirt, skirtAt) = (d.y, $"{ahead:F2} ahead, {aside:F2} aside"); }
                else if (d.y > 0.3f && d.y < bottom) (bottom, lowest) = (d.y, $"{skin.name} {ahead:F2} ahead, {aside:F2} aside");
            }
        }
        Object.Destroy(baked);
        var backrest = room.transform.Find("seitokaichair01").GetComponentsInChildren<Renderer>()
            .Select(r => r.bounds).Aggregate((a, b) => { a.Encapsulate(b); return a; });
        Debug.Log($"SACHI skirt's lowest under her {skirt:F3} ({skirtAt}); lowest under her on the seat {bottom:F3} ({lowest}), cushion top {CouncilRoom.SeatTop:F3}, backrest {backrest.min.y:F3} to {backrest.max.y:F3}");
        Assert.That(CouncilRoom.SeatTop - bottom, Is.InRange(0f, 0.015f), "the cushion's top meets her seated loop");
        Assert.LessOrEqual(backrest.min.y, CouncilRoom.SeatTop, "no gap under the backrest");
        // Its angle limits keep it from folding flat on the seat; the seat's panel holds it inside the cushion (#79)
        Assert.Greater(skirt, CouncilRoom.SeatUnderside, "her skirt's back comes out under the seat");
        // Her skirt's front lies over her lap (#75): its chains' tips by her knees, not hanging at the hem (0.19 m) as
        // they did without the springs.
        var tips = rig.GetComponentsInChildren<Transform>().Where(t => t.name.Contains("SkirtFront") && t.name.EndsWith("_End")).ToArray();
        Debug.Log("SACHI skirt front tips " + string.Join(", ", tips.Select(t => $"{t.name} {t.position.y:F3}")));
        Assert.IsNotEmpty(tips);
        Assert.That(tips.Min(t => t.position.y), Is.GreaterThan(0.33f), "her skirt's front hangs through her thighs");
        Assert.Less(Mathf.Abs(hips.x - visitor.spot.x), 0.12f);
        Assert.Less(Mathf.Abs(hips.z - visitor.spot.z), 0.12f);
        Assert.That(hips.y, Is.InRange(0.40f, 0.68f));
        if (CampusPictures.HudShots) boot.Hud.Panel.targetTexture = ui = new RenderTexture(1280, 720, 24);
        var clip = ClipRecorder.Begin("sachi", cam, ui, pause: () => boot.Busy);
        yield return Look(boot.Follow, 0, 7, 55);
        yield return RunTo(boot, 2.13f, 2.43f);
        yield return Look(boot.Follow, -103, 8, 82);
        yield return Walk(boot, new Vector3(0.05f, 0, 2.41f), 140);
        Assert.AreSame(visitor, boot.Near);
        Assert.AreEqual("Talk to Sachi", boot.Hud.PromptText);
        Assert.IsTrue(boot.Interact());
        for (int i = 0; i < 85; i++) yield return null;
        Assert.AreSame(visitor, boot.Talking);
        StringAssert.EndsWith("?story=103-ep12-part7&line=53", boot.Hud.ReaderLink);
        boot.EndTalk();
        for (int i = 0; i < 15; i++) yield return null;
        clip.End();
        yield return boot.GoTo(CampusHallway.School);
        yield return Ready(boot, CampusHallway.School);
        Assert.IsTrue(visitor.member == null);
        Assert.IsNull(boot.Near);
        Assert.IsEmpty(boot.Members);
    }

    [UnityTest, Timeout(1800000)]
    public IEnumerator FailedBuildReturnsToCampus()
    {
        LogAssert.ignoreFailingMessages = true;
        var boot = new GameObject("Campus").AddComponent<CampusBootstrap>();
        boot.spawnMembers = false;
        yield return Ready(boot, CampusBootstrap.Campus);
        GameObject partial = null;
        AssetBundle bundle = null;
        bool acquired = false;
        // Fail after one real load without changing the user's manifest or scenario.
        IEnumerator Interrupted(CampusRooms.StoryRoom.Built ready)
        {
            partial = new GameObject("Unfinished room");
            partial.AddComponent<BoxCollider>();
            yield return BundleStore.LoadGroup("story_bg_image_043", b => bundle = b, boot.PlaceScene);
            acquired = bundle != null;
            yield return BundleStore.LoadGroup("missing-group", b => Assert.IsNull(b), boot.PlaceScene);
        }
        var normal = CampusRooms.Council.build;
        try
        {
            CampusRooms.Council.build = Interrupted;
            yield return boot.GoTo(CouncilRoom.Id);
            yield return Ready(boot, CampusBootstrap.Campus);
            Assert.IsTrue(acquired);
            Assert.IsTrue(partial == null);
            Assert.IsTrue(bundle == null);
            Assert.IsFalse(boot.Player.held);
        }
        finally { CampusRooms.Council.build = normal; }
    }
}
