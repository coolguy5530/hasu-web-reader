using System.Collections;
using System.IO;
using System.Linq;
using HasuCampus;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.TestTools;

public class CampusCouncilTest : CampusPlayModeTest
{
    RenderTexture ui;

    [UnityTearDown]
    public IEnumerator ReleasePanel()
    {
        ClipRecorder.EndAll();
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

    // Move via the normal input and gait, including the blend to a stop.
    static IEnumerator Walk(CampusBootstrap boot, Vector3 goal, int frames)
    {
        var start = boot.Player.transform.position;
        for (int i = 0; i < frames; i++)
        {
            var d = Quaternion.Euler(0, -boot.Follow.yaw, 0) * (goal - boot.Player.transform.position);
            if (new Vector2(d.x, d.z).magnitude < 0.14f) break;
            CampusBootstrap.VirtualStick = new Vector2(d.x, d.z).normalized;
            yield return null;
        }
        CampusBootstrap.VirtualStick = Vector2.zero;
        for (int i = 0; i < 16; i++) yield return null;
        var end = boot.Player.transform.position;
        Debug.Log($"COUNCIL walk {start:F2} to {end:F2}, aiming at {goal:F2}");
        Assert.Greater(Vector3.Distance(start, end), 0.25f);
    }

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
        Assert.Greater(Vector3.Distance(boot.MarkerAt, boot.MarkerFor(CampusRooms.Council)), 1.8f);
        if (CampusPictures.HudShots) boot.Hud.Panel.targetTexture = ui = new RenderTexture(1280, 720, 24);
        var clip = ClipRecorder.Begin("council", cam, ui, pause: () => boot.Busy);
        yield return Walk(boot, boot.MarkerFor(CampusRooms.Council), 180);
        Assert.AreEqual(CampusBootstrap.Act.IntoRoom, boot.Here);
        Assert.AreEqual("Go to Student council room", boot.Hud.PromptText);
        Shot(cam, "unity_council_gate", 1280, 720);
        Assert.IsTrue(boot.Interact());
        yield return Ready(boot, CouncilRoom.Id);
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
        Assert.AreEqual("Back to the campus", boot.Hud.PromptText);
        Assert.IsTrue(boot.Interact());
        yield return Ready(boot, CampusBootstrap.Campus);
        Assert.IsTrue(room == null);
        Assert.IsNull(boot.SkyStandIn);
        Assert.AreEqual(CampusBootstrap.Act.IntoRoom, boot.Here);
        Assert.Less(Vector3.Distance(boot.MarkerFor(CampusRooms.Council), boot.Player.transform.position), 0.1f);
        Shot(cam, "unity_council_return", 1280, 720);
        boot.ShowPlaces();
        Assert.AreEqual(CampusRooms.All.Length + 2, boot.Menu.Count);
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
        IEnumerator Interrupted(System.Action ready)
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
