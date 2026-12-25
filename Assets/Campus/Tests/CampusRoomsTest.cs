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
/// The members' rooms and the wardrobe in play mode (docs/campus-roadmap.md M3), playing Izumi: into every room from the
/// campus and back, with pictures of each (from the stream camera's side, from straight above for picking the wardrobe
/// spots, and her in it); then in her own room (32) she walks to her clothes, opens the wardrobe, puts on another outfit
/// and walks and runs in it.
///   node tools/run_unity.mjs -runTests -testPlatform PlayMode -testFilter CampusRoomsTest \
///     -testResults "$PWD/out/rooms.xml" -logFile "$PWD/out/rooms.log"
/// </summary>
public class CampusRoomsTest
{
    const string Izumi = "3d_costume_1006105101";

    static void Log(string s) => Debug.Log("ROOMS " + s);

    /// <summary>
    /// The floor she can walk to from where she stands, on a 0.1 m grid over the room: a cell is open where a ray from
    /// just under the ceiling meets the floor, a rug or the tatami (not furniture, however tall) and her controller fits
    /// above it (radius 0.25 m + 0.03 m skin, from her 0.3 m step up to 1.5 m); then those joined to hers, four ways.
    /// Her own controller is off meanwhile, so it doesn't count.
    /// </summary>
    static List<Vector3> WalkableFrom(CampusMember her)
    {
        var body = her.GetComponent<CharacterController>();
        bool was = body != null && body.enabled;
        if (body != null) body.enabled = false;
        const float Step = 0.1f, R = 0.28f;
        int nx = 62, nz = 33;
        var open = new Vector3?[nx, nz];
        for (int i = 0; i < nx; i++)
            for (int k = 0; k < nz; k++)
            {
                var q = new Vector3(-2.3f + i * Step, 2.5f, -1.4f + k * Step);
                if (!Physics.Raycast(q, Vector3.down, out var hit, 3f, ~0, QueryTriggerInteraction.Ignore) || hit.normal.y < 0.7f || hit.point.y > 0.15f) continue;
                var f = hit.point;
                if (!Physics.CheckCapsule(f + Vector3.up * (0.3f + R), f + Vector3.up * (1.5f - R), R, ~0, QueryTriggerInteraction.Ignore)) open[i, k] = f;
            }
        if (body != null) body.enabled = was;
        // from the open cell nearest her
        var p = her.transform.position;
        (int, int)? start = null;
        float best = float.MaxValue;
        for (int i = 0; i < nx; i++)
            for (int k = 0; k < nz; k++)
                if (open[i, k] is Vector3 c && (c - p).sqrMagnitude < best) { best = (c - p).sqrMagnitude; start = (i, k); }
        var reached = new List<Vector3>();
        if (start == null) return reached;
        var seen = new bool[nx, nz];
        var todo = new Queue<(int, int)>();
        todo.Enqueue(start.Value);
        seen[start.Value.Item1, start.Value.Item2] = true;
        while (todo.Count > 0)
        {
            var (i, k) = todo.Dequeue();
            reached.Add(open[i, k].Value);
            foreach (var (a, b) in new[] { (i + 1, k), (i - 1, k), (i, k + 1), (i, k - 1) })
                if (a >= 0 && b >= 0 && a < nx && b < nz && !seen[a, b] && open[a, b] != null) { seen[a, b] = true; todo.Enqueue((a, b)); }
        }
        return reached;
    }

    /// <summary>
    /// The HUD's panel, drawn into this for the pictures and clips when CAMPUS_HUD_SHOTS=1: the prompt button is the HUD's,
    /// so without it the *_hint pictures show no prompt (the test checks its words, Hud.PromptText, either way).
    /// </summary>
    static RenderTexture ui;

    static void Write(RenderTexture rt, string name, bool hud = false)
    {
        var tex = CampusPictures.Read(rt, rt.width, rt.height);
        if (hud && CampusPictures.HudShots && ui != null) CampusPictures.DrawHud(tex, ui);
        Directory.CreateDirectory(BundleStore.OutDir);
        var path = Path.Combine(BundleStore.OutDir, name + ".png");
        File.WriteAllBytes(path, tex.EncodeToPNG());
        Object.Destroy(tex);
        Log("wrote " + path);
    }

    /// <summary>A picture from a camera of its own (no UI).</summary>
    static void Shot(Camera cam, string name)
    {
        var rt = new RenderTexture(1280, 720, 24);
        var was = cam.targetTexture; // (a clip may be recording it: ClipRecorder)
        cam.targetTexture = rt;
        cam.Render();
        cam.targetTexture = was;
        Write(rt, name);
        rt.Release();
    }

    /// <summary>
    /// A picture from the follow camera with the walk's UI: what it drew in a frame of its own into the texture (the
    /// canvas laid out for it first).
    /// </summary>
    static IEnumerator ShotWithUI(Camera cam, string name)
    {
        var rt = new RenderTexture(1280, 720, 24);
        var was = cam.targetTexture; // (a clip may be recording it: ClipRecorder)
        cam.targetTexture = rt;
        for (int i = 0; i < 3; i++) yield return null;
        cam.targetTexture = was;
        Write(rt, name, hud: true);
        rt.Release();
    }

    static IEnumerator Wait(CampusBootstrap boot)
    {
        float waited = 0;
        while ((boot.state == CampusBootstrap.State.Loading || boot.Busy) && waited < 600) { yield return null; waited += Time.unscaledDeltaTime; }
        Assert.AreEqual(CampusBootstrap.State.Ready, boot.state, "the place didn't load");
    }

    static IEnumerator Hold(Vector2 stick, bool run, float seconds, CampusMember p, string label)
    {
        CampusBootstrap.VirtualStick = stick;
        CampusBootstrap.VirtualRun = run;
        var from = p.transform.position;
        for (float t = 0; t < seconds; t += Time.deltaTime) yield return null;
        var moved = p.transform.position - from;
        Log($"{label}: moved {new Vector2(moved.x, moved.z).magnitude:F2} m in {seconds} s (to {p.transform.position:F2})");
        CampusBootstrap.VirtualStick = Vector2.zero;
    }

    /// <summary>Nothing left for the next test: the walk, its place, the cameras, the bundles.</summary>
    [UnityTearDown]
    public IEnumerator TearDown()
    {
        ClipRecorder.EndAll();
        CampusBootstrap.VirtualStick = null;
        if (ui != null) { ui.Release(); Object.Destroy(ui); ui = null; }
        foreach (var b in Object.FindObjectsOfType<CampusBootstrap>()) Object.Destroy(b.gameObject);
        foreach (var c in Object.FindObjectsOfType<Camera>()) Object.Destroy(c.gameObject);
        for (int i = 0; i < 5; i++) yield return null;
        BundleStore.UnloadAll();
        yield return Resources.UnloadUnusedAssets();
    }

    [UnityTest, Timeout(3600000)]
    public IEnumerator Rooms()
    {
        LogAssert.ignoreFailingMessages = true;
        Time.captureFramerate = 30;
        new GameObject("Main Camera") { tag = "MainCamera" }.AddComponent<Camera>();
        var go = new GameObject("Campus");
        go.SetActive(false);
        var boot = go.AddComponent<CampusBootstrap>();
        boot.playerCostume = Izumi;
        boot.spawnMembers = false;
        go.SetActive(true);
        yield return Wait(boot);
        var cam = Camera.main;
        if (CampusPictures.HudShots) boot.Hud.Panel.targetTexture = ui = new RenderTexture(1280, 720, 24);
        var onCampus = boot.Player.transform.position;
        Log($"ready after {Time.realtimeSinceStartup:F0} s, {BundleStore.LoadedCount} bundles loaded, her at {onCampus:F2}");

        var still = new GameObject("Still camera").AddComponent<Camera>();
        SceneManager.MoveGameObjectToScene(still.gameObject, cam.gameObject.scene); // not the campus's, which is unloaded
        still.enabled = false;
        still.nearClipPlane = 0.02f;
        foreach (var room in CampusRooms.All.OrderBy(r => r.id == "32"))
        {
            yield return boot.GoTo(room.id);
            yield return Wait(boot);
            Assert.AreEqual(room.id, boot.Place);
            for (int i = 0; i < 20; i++) yield return null;
            // the whole room from its open side, where the stream's camera is
            still.orthographic = false;
            still.fieldOfView = 70;
            still.farClipPlane = 50;
            still.transform.SetPositionAndRotation(new Vector3(0.74f, 1.45f, 2.4f), Quaternion.Euler(12, 180, 0));
            Shot(still, $"room_{room.id}_wide");
            // from straight above, below the ceiling: the back wall up, the open side down (for picking the wardrobe)
            still.orthographic = true;
            still.orthographicSize = 1.9f;
            still.farClipPlane = 3f;
            still.transform.SetPositionAndRotation(new Vector3(0.74f, 2.5f, 0.21f), Quaternion.LookRotation(Vector3.down, Vector3.back));
            Shot(still, $"room_{room.id}_top");
            Vector3 V(Vector3 p) => still.WorldToViewportPoint(p);
            Log($"top {room.id}: viewport of (0,0,0) {V(Vector3.zero):F3}, (1,0,0) {V(Vector3.right):F3}, (0,0,1) {V(Vector3.forward):F3}");
            yield return ShotWithUI(cam, $"room_{room.id}_her");
            // its wardrobe (named, or a spot picked with the user), whoever she is
            var w = CampusRooms.Wardrobe(room, boot.PlaceScene);
            Log($"wardrobe {room.id}: {(w is Bounds b ? $"{b.center:F2} size {b.size:F2}" : "none")}");
            Assert.IsTrue(w.HasValue, $"room {room.id} has no wardrobe");
            // somewhere she can walk to from where she comes in, near enough to open it
            var walk = WalkableFrom(boot.Player);
            var stand = walk.Where(q => CampusRooms.Reaches(room, w.Value, q)).OrderBy(q => w.Value.SqrDistance(q)).Cast<Vector3?>().FirstOrDefault();
            Log($"wardrobe {room.id}: {walk.Count} cells walkable from her; within its reach ({room.reach:F1} m) at {(stand is Vector3 q ? q.ToString("F2") : "none")}");
            Assert.IsTrue(stand.HasValue, $"she can't walk to room {room.id}'s wardrobe");
            // the door on the left wall, from the room's middle
            still.orthographic = false;
            still.fieldOfView = 60;
            still.farClipPlane = 50;
            still.transform.SetPositionAndRotation(new Vector3(-0.8f, 1.3f, 0.5f), Quaternion.Euler(5, 90, 0));
            Shot(still, $"room_{room.id}_door");
        }

        // her own room: to her clothes on the back wall (behind her as she comes in)
        Assert.AreEqual("32", boot.Place);
        Assert.IsTrue(boot.WardrobeBounds.HasValue, "Izumi's room has no wardrobe");
        Log($"wardrobe {boot.WardrobeBounds.Value.center:F2} size {boot.WardrobeBounds.Value.size:F2}; at it: {boot.AtWardrobe}");
        boot.Follow.yaw = 180;
        yield return Hold(new Vector2(0, 1), false, 1.6f, boot.Player, "walk to the wardrobe");
        Log($"at the wardrobe: {boot.AtWardrobe}");
        Assert.IsTrue(boot.AtWardrobe, "she didn't get to her wardrobe");
        boot.Follow.yaw = 200;
        boot.Follow.distance = 2.8f;
        for (int i = 0; i < 20; i++) yield return null;
        Assert.AreEqual("Open the wardrobe", boot.Hud.PromptText, "the prompt by her wardrobe");
        var clip = ClipRecorder.Begin("wardrobe", cam, ui); // (for the PR: CLAUDE.md)
        yield return ShotWithUI(cam, "wardrobe_hint");
        for (int i = 0; i < 30; i++) yield return null;
        boot.ShowWardrobe();
        int count = boot.Menu.Count;
        Log($"wardrobe: {count} outfits");
        Assert.Greater(count, 1);
        boot.Menu.Select(count / 2);
        yield return ShotWithUI(cam, "wardrobe_list");
        for (int i = 0; i < 30; i++) yield return null;
        var was = boot.Player;
        boot.Menu.Pick(count / 2);
        yield return null;
        yield return Wait(boot);
        Assert.AreNotEqual(Izumi, boot.playerCostume, "the outfit didn't change");
        Assert.IsTrue(was == null, "the old costume is still there");
        Log($"now wearing {boot.playerCostume}: walk {boot.Player.WalkSpeed:F2} m/s, run {boot.Player.RunSpeed:F2} m/s, {BundleStore.LoadedCount} bundles loaded");
        for (int i = 0; i < 20; i++) yield return null;
        yield return ShotWithUI(cam, "wardrobe_picked");
        boot.Menu.Hide();
        boot.Follow.yaw = 160;
        // (the camera looks at the back wall: back on the stick walks her towards it, the room's open side)
        yield return Hold(new Vector2(0, -1), false, 2.5f, boot.Player, "walk in it");
        yield return ShotWithUI(cam, "wardrobe_walk");
        yield return Hold(new Vector2(-1, 0), true, 1.5f, boot.Player, "run in it");
        yield return ShotWithUI(cam, "wardrobe_run");
        clip.End();
        yield return Hold(new Vector2(0, -1), true, 4f, boot.Player, "run at the front wall");
        Log($"her z after running at the front wall: {boot.Player.transform.position.z:F2} (the wall, drawn from inside only, at 1.8)");
        Assert.Less(boot.Player.transform.position.z, 1.8f, "she went through the room's front wall");

        // the places (P): a card for the campus and each room, the one she's in ticked
        boot.ShowPlaces();
        Assert.AreEqual(CampusRooms.All.Length + (CouncilRoom.Available ? 2 : 1), boot.Menu.Count, "the places list");
        yield return ShotWithUI(cam, "places");
        boot.Menu.Hide();

        // back out through the door, to the marker by the gate
        clip = ClipRecorder.Begin("door-marker", cam, ui, pause: () => boot.Busy); // (not the places loading)
        boot.Player.PlaceAt(CampusBootstrap.RoomDoor + Vector3.left * 0.3f, 90);
        boot.Follow.yaw = 90;
        for (int i = 0; i < 40; i++) yield return null; // (time to read the hint in the clip)
        Log($"by the door at {boot.Player.transform.position:F2}: {boot.AtDoor}");
        Assert.IsTrue(boot.AtDoor, "she isn't by the door");
        Assert.AreEqual("Back to the campus", boot.Hud.PromptText, "the prompt by the door");
        yield return ShotWithUI(cam, "door_hint");
        Assert.IsTrue(boot.Interact(), "the door didn't take her out");
        yield return null;
        yield return Wait(boot);
        Assert.AreEqual("38", boot.Place);
        var p = boot.Player.transform.position;
        Log($"back on the campus at {p:F2}, the marker at {boot.MarkerAt:F2} (her start {onCampus:F2}), {BundleStore.LoadedCount} bundles loaded");
        Assert.IsTrue(boot.AtMarker, "she isn't back by the marker");
        for (int i = 0; i < 3; i++) yield return null;
        // (into her room, unless a member stands near enough to talk to: talking comes first)
        Assert.AreEqual(boot.Near == null ? CampusBootstrap.Act.IntoRoom : CampusBootstrap.Act.Talk, boot.Here, "what E does by the marker");
        if (boot.Near == null) Assert.AreEqual("Go to Izumi's room", boot.Hud.PromptText, "the prompt by the marker");
        for (int i = 0; i < 50; i++) yield return null;
        yield return ShotWithUI(cam, "campus_marker");
        // and in again by the marker
        Assert.IsTrue(boot.Interact(), "the marker didn't take her in");
        yield return null;
        yield return Wait(boot);
        Assert.AreEqual("32", boot.Place, "the marker didn't take her to her own room");
        for (int i = 0; i < 30; i++) yield return null;
        clip.End();
        yield return boot.GoTo("38");
        yield return Wait(boot);
        Assert.AreEqual("38", boot.Place);
        for (int i = 0; i < 20; i++) yield return null;
        yield return ShotWithUI(cam, "campus_again");
        CampusBootstrap.VirtualStick = null;
    }
}
