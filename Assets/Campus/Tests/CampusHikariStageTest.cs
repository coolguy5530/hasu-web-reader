using System.Collections;
using System.IO;
using HasuCampus;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.TestTools;

public class CampusHikariStageTest : CampusPlayModeTest
{
    // Stage 38, 02_yagaistage. The camera looks across the terraces to the middle of the arc.
    static readonly Vector3 Centre = new Vector3(80.08465f, -9.88528f, 123.54494f);
    const float Yaw = 64;
    static Vector3 At(float x, float y, float z) => Centre + Quaternion.Euler(0, Yaw, 0) * new Vector3(x, y, z);

    static IEnumerator PressKey(CampusBootstrap boot, KeyCode target)
    {
        boot.KeyDown = key => key == target;
        yield return null;
        boot.KeyDown = key => false;
    }

    static void CheckBlossoms(HikariStage stage)
    {
        // Horizontal radii of the full meshes in Stage 33's FBX, rounded up. Include the
        // leaves, not just the planter collider. Both side walls end at or below z 2.38.
        int count = 0;
        foreach (var filter in stage.GetComponentsInChildren<MeshFilter>())
        {
            var mesh = filter.sharedMesh.name;
            if (mesh != "Sakura_L2" && mesh != "Sakura_R2") continue;
            count++;
            var p = filter.transform.localPosition;
            float spread = (mesh == "Sakura_L2" ? 1.51f : 1.48f) * filter.transform.localScale.x;
            Assert.Greater(new Vector2(p.x, p.z).magnitude - spread, 6.96f, "blossoms through the arc");
            Assert.Greater(p.z - spread, 2.38f, "blossoms through the side wall");
        }
        Assert.AreEqual(11, count, "missing blossom sprays on the bank");
    }

    static void AssertRestored(CampusBootstrap boot, Camera cam, HikariStage stage,
        Vector3 savedPos, float savedYaw, string savedCostume,
        bool savedFollowEnabled, float savedFollowYaw, float savedFollowPitch, float savedFollowDistance, float savedFov)
    {
        Assert.IsFalse(boot.Performing, "performance still active");
        Assert.IsFalse(boot.Player.held, "player walk lock not released");
        Assert.AreEqual(savedFollowEnabled, boot.Follow.enabled, "FollowCamera.enabled not restored");
        Assert.AreEqual(savedFollowYaw, boot.Follow.yaw, 0.01f, "FollowCamera.yaw not restored");
        Assert.AreEqual(savedFollowPitch, boot.Follow.pitch, 0.01f, "FollowCamera.pitch not restored");
        Assert.AreEqual(savedFollowDistance, boot.Follow.distance, 0.01f, "FollowCamera.distance not restored");
        Assert.AreEqual(savedFov, cam.fieldOfView, 0.01f, "camera FOV not restored");
        Assert.Less(Vector3.Distance(boot.Player.transform.position, savedPos), 0.02f, "player walk position drifted");
        Assert.Less(Mathf.Abs(Mathf.DeltaAngle(boot.Player.transform.eulerAngles.y, savedYaw)), 0.5f, "player facing drifted");
        Assert.AreEqual(savedCostume, boot.playerCostume, "player outfit changed");
        Assert.IsNull(stage.transform.Find("Hikari Flower Field"), "flower field left behind after exit");
        Assert.AreEqual(2, stage.GetComponentsInChildren<BoxCollider>().Length, "stage collider count changed");
    }

    [UnityTest, Timeout(1800000)]
    public IEnumerator WalkUpFromTerraces()
    {
        LogAssert.ignoreFailingMessages = true; // Missing scripts in the game bundles.
        Time.captureFramerate = 30;
        var cam = new GameObject("Main Camera") { tag = "MainCamera" }.AddComponent<Camera>();
        var boot = new GameObject("Campus").AddComponent<CampusBootstrap>();
        boot.spawnMembers = false;
        boot.hikariSilent = true; // Keep the Unity demo/test clip silent even if private audio exists locally.
        for (int i = 0; i < 27000 && boot.state == CampusBootstrap.State.Loading; i++) yield return null;
        Assert.AreEqual(CampusBootstrap.State.Ready, boot.state);
        boot.Follow.enabled = false;
        boot.Follow.yaw = Yaw;
        Assert.IsNotNull(boot.Hikari, "Rebuild campus_manifest.json for the Hikari stage");
        var stage = boot.Hikari;
        CheckBlossoms(stage);

        // Out of reach at the main gate start.
        Assert.IsFalse(stage.InReach(boot.Player.transform.position), "stage should not be in reach from the main gate");
        Assert.AreNotEqual(CampusBootstrap.Act.Hikari, boot.Here);

        cam.transform.position = At(-4, 4.5f, -13);
        cam.transform.LookAt(At(0, 1.1f, 0));
        Shot(cam, "unity_hikari", 1280, 720, image =>
        {
            int warm = 0, pink = 0, magenta = 0;
            foreach (var p in image.GetPixels32())
            {
                if (p.r > 190 && p.g > 150 && p.g > p.b + 15) warm++;
                if (p.r > 150 && p.r > p.g + 22 && p.b > p.g + 4 && p.g > 65) pink++;
                if (p.r > 240 && p.b > 240 && p.g < 20) magenta++;
            }
            Debug.Log($"CAMPUS hikari {warm} warm, {pink} blossoms, {magenta} magenta");
            Assert.Greater(warm, image.width * image.height / 20, "missing light on the stage");
            Assert.Greater(pink, image.width * image.height / 150, "missing blossoms");
            Assert.Less(magenta, 100, "error shader");
        });
        cam.transform.position = At(2, 5, 17);
        cam.transform.LookAt(At(0, 2, 6));
        Shot(cam, "unity_hikari_bank", 1280, 720);
        foreach (int side in new[] { -1, 1 })
        {
            cam.transform.position = At(5 * side, 1.5f, -2);
            cam.transform.LookAt(At(4 * side, 2, 4));
            Shot(cam, side < 0 ? "unity_hikari_left" : "unity_hikari_right", 1280, 720);
        }
        var clip = ClipRecorder.Begin("hikari", cam);
        for (int i = 0; i < 90; i++)
        {
            float t = Mathf.SmoothStep(0, 1, i / 89f);
            cam.transform.position = At(Mathf.Lerp(-4, 3, t), Mathf.Lerp(4.5f, 1.5f, t), Mathf.Lerp(-13, -8, t));
            cam.transform.LookAt(At(0, 1.1f, 0));
            yield return null;
        }
        Assert.AreEqual(90, Directory.GetFiles(clip.End(), "*.jpg").Length);

        foreach (int side in new[] { -1, 1 })
        {
            Assert.IsTrue(Physics.Raycast(At(5.15f * side, 2, 2.3f), Vector3.down, out var hit, 2));
            Assert.IsInstanceOf<BoxCollider>(hit.collider, "missing speaker collider");
        }
        Assert.IsTrue(Physics.Raycast(At(0, 3, -11.5f), Vector3.down, out var start, 4));
        boot.Player.PlaceAt(start.point, Yaw);
        Assert.IsTrue(stage.InReach(boot.Player.transform.position), "terraces should be in reach");
        CampusBootstrap.VirtualStick = Vector2.up;
        CampusBootstrap.VirtualRun = true;
        for (int i = 0; i < 300 && stage.transform.InverseTransformPoint(boot.Player.transform.position).z < -0.2f; i++)
            yield return null;
        CampusBootstrap.VirtualStick = Vector2.zero;
        for (int i = 0; i < 12; i++) yield return null;
        var feet = boot.Player.transform.position;
        Debug.Log($"CAMPUS hikari feet {feet:F2} centre {Centre:F2}");
        Assert.Less(Vector3.Distance(feet, Centre), 0.5f);
        Assert.AreEqual(Centre.y, feet.y, 0.05f);

        // M16: prompt in reach on the deck, blocked while the character menu is open.
        Assert.IsTrue(stage.InReach(feet));
        Assert.AreEqual(CampusBootstrap.Act.Hikari, boot.Here);
        Assert.AreEqual("Start performance", boot.Prompt);
        yield return null;
        Assert.AreEqual("Start performance", boot.Hud.PromptText);
        boot.Hud.ToggleMenu();
        yield return PressKey(boot, KeyCode.E);
        Assert.IsFalse(boot.Performing, "character menu should block E");
        boot.Hud.ToggleMenu();

        // Snapshot a custom camera + player state before starting the performance.
        boot.Follow.yaw = Yaw + 17f;
        boot.Follow.pitch = 14f;
        boot.Follow.distance = 4.1f;
        cam.fieldOfView = 47f;
        boot.Follow.enabled = true;
        yield return null;
        yield return null;
        var savedPos = boot.Player.transform.position;
        float savedYaw = boot.Player.transform.eulerAngles.y;
        string savedCostume = boot.playerCostume;
        bool savedFollowEnabled = boot.Follow.enabled;
        float savedFollowYaw = boot.Follow.yaw;
        float savedFollowPitch = boot.Follow.pitch;
        float savedFollowDistance = boot.Follow.distance;
        float savedFov = cam.fieldOfView;

        // 1) Full silent 3-phase performance (warm -> blue flower field -> gold spread) to natural TrackEnd.
        boot.hikariCues = new HikariPerformance.CueConfig
        {
            cueBlue = 1.5f,
            cueGold = 4.0f,
            duration = 7.0f,
            blueFade = 1.0f,
        };
        yield return PressKey(boot, KeyCode.E);
        Assert.IsTrue(boot.Performing, "E did not start performance");
        Assert.IsTrue(boot.Player.held, "player should be held during performance");
        Assert.IsFalse(boot.Follow.enabled, "FollowCamera should be disabled during performance");
        Assert.IsTrue(boot.Performance.IsSilent, "demo/test performance should stay silent");
        Assert.Greater(boot.Performance.FlowerCount, 100, "flower field did not populate amphitheater surfaces");
        Assert.AreEqual(CampusBootstrap.Act.None, boot.Here, "prompts should be blocked while performing");
        yield return null;
        Assert.IsTrue(boot.Hud.ExitButtonShown, "HUD exit button should appear during performance");

        // Verify menus/map are blocked while performing.
        boot.Hud.ToggleMenu();
        Assert.IsFalse(boot.Hud.MenuOpen, "character menu should not open during performance");
        boot.Hud.ToggleMap();
        Assert.IsFalse(boot.Hud.MapOpen, "full map should not open during performance");
        boot.ShowPlaces();
        Assert.IsFalse(boot.Menu.Open, "places menu should not open during performance");

        var showClip = ClipRecorder.Begin("hikari-show", cam);
        bool sawWarm = false, sawBlue = false, sawGold = false;
        bool tookBlueShot = false, tookGoldShot = false;
        CampusBootstrap.VirtualStick = Vector2.up; // Should be ignored while held.
        for (int i = 0; i < 360 && boot.Performing; i++)
        {
            var perf = boot.Performance;
            if (perf.Phase == HikariPerformance.ShowPhase.Warm) sawWarm = true;
            if (perf.Phase == HikariPerformance.ShowPhase.BlueField) sawBlue = true;
            if (perf.Phase == HikariPerformance.ShowPhase.GoldSpread) sawGold = true;
            Assert.Less(Vector3.Distance(boot.Player.transform.position, savedPos), 0.01f, "player moved while performing");

            if (!tookBlueShot && perf.Phase == HikariPerformance.ShowPhase.BlueField && perf.BlueBlend >= 0.95f)
            {
                tookBlueShot = true;
                Shot(cam, "unity_hikari_blue", 1280, 720, image =>
                {
                    int blue = 0, magenta = 0;
                    foreach (var p in image.GetPixels32())
                    {
                        if (p.b > 110 && p.b > p.r + 35 && p.b > p.g + 10) blue++;
                        if (p.r > 240 && p.b > 240 && p.g < 20) magenta++;
                    }
                    Debug.Log($"CAMPUS hikari blue {blue} blue, {magenta} magenta");
                    Assert.Greater(blue, image.width * image.height / 30, "missing blue flower field phase");
                    Assert.Less(magenta, 100, "error shader in blue phase");
                });
            }

            if (!tookGoldShot && perf.Phase == HikariPerformance.ShowPhase.GoldSpread && perf.GoldProgress >= 0.85f)
            {
                tookGoldShot = true;
                Shot(cam, "unity_hikari_gold", 1280, 720, image =>
                {
                    int gold = 0, magenta = 0;
                    foreach (var p in image.GetPixels32())
                    {
                        if (p.r > 165 && p.g > 115 && p.r > p.b + 40 && p.g > p.b + 20) gold++;
                        if (p.r > 240 && p.b > 240 && p.g < 20) magenta++;
                    }
                    Debug.Log($"CAMPUS hikari gold {gold} gold, {magenta} magenta");
                    Assert.Greater(gold, image.width * image.height / 25, "missing gold spread phase");
                    Assert.Less(magenta, 100, "error shader in gold phase");
                });
            }

            yield return null;
        }
        CampusBootstrap.VirtualStick = Vector2.zero;
        int showFrames = Directory.GetFiles(showClip.End(), "*.jpg").Length;
        Assert.GreaterOrEqual(showFrames, 150, "hikari-show clip too short");
        Assert.IsTrue(sawWarm && sawBlue && sawGold, $"missed performance phase (warm={sawWarm}, blue={sawBlue}, gold={sawGold})");
        Assert.IsTrue(tookBlueShot && tookGoldShot, "missing blue or gold phase verification shots");
        Assert.AreEqual(HikariPerformance.EndReason.TrackEnd, boot.Performance.LastEndReason);
        AssertRestored(boot, cam, stage, savedPos, savedYaw, savedCostume,
            savedFollowEnabled, savedFollowYaw, savedFollowPitch, savedFollowDistance, savedFov);
        yield return null;
        Assert.IsFalse(boot.Hud.ExitButtonShown, "HUD exit button stayed visible after track end");

        // Verify warm resting stage visuals are restored verbatim.
        boot.Follow.enabled = false;
        cam.transform.position = At(-4, 4.5f, -13);
        cam.transform.LookAt(At(0, 1.1f, 0));
        Shot(cam, "unity_hikari_restored", 1280, 720, image =>
        {
            int warm = 0, blue = 0, magenta = 0;
            foreach (var p in image.GetPixels32())
            {
                if (p.r > 190 && p.g > 150 && p.g > p.b + 15) warm++;
                if (p.b > 110 && p.b > p.r + 35 && p.b > p.g + 10) blue++;
                if (p.r > 240 && p.b > 240 && p.g < 20) magenta++;
            }
            Debug.Log($"CAMPUS hikari restored {warm} warm, {blue} blue, {magenta} magenta");
            Assert.Greater(warm, image.width * image.height / 20, "warm resting light not restored");
            Assert.Less(blue, warm / 2, "blue light leaked after restoration");
            Assert.Less(magenta, 100, "error shader after restoration");
        });
        boot.Follow.enabled = savedFollowEnabled;
        yield return null;

        // 2) Start via HUD button (Interact) and exit early with Esc during the blue flower field.
        Assert.IsTrue(boot.Interact(), "HUD Interact did not start performance");
        Assert.IsTrue(boot.Performing);
        for (int i = 0; i < 65 && boot.Performing; i++) yield return null;
        Assert.AreEqual(HikariPerformance.ShowPhase.BlueField, boot.Performance.Phase);
        yield return PressKey(boot, KeyCode.Escape);
        Assert.AreEqual(HikariPerformance.EndReason.UserExit, boot.Performance.LastEndReason);
        AssertRestored(boot, cam, stage, savedPos, savedYaw, savedCostume,
            savedFollowEnabled, savedFollowYaw, savedFollowPitch, savedFollowDistance, savedFov);

        // 3a) Failed audio load: missing file restores cleanly.
        boot.hikariAudioOverride = Path.Combine(BundleStore.OutDir, "missing_hikari_audio.wav");
        boot.Interact();
        for (int i = 0; i < 30 && boot.Performing; i++) yield return null;
        Assert.AreEqual(HikariPerformance.EndReason.LoadFailed, boot.Performance.LastEndReason);
        AssertRestored(boot, cam, stage, savedPos, savedYaw, savedCostume,
            savedFollowEnabled, savedFollowYaw, savedFollowPitch, savedFollowDistance, savedFov);

        // 3b) Failed audio load: corrupt file exercises UnityWebRequestMultimedia error path and restores cleanly.
        Directory.CreateDirectory(BundleStore.OutDir);
        var corruptAudio = Path.Combine(BundleStore.OutDir, "corrupt_hikari_test.wav");
        File.WriteAllText(corruptAudio, "not a valid wav file");
        try
        {
            boot.hikariAudioOverride = corruptAudio;
            boot.Interact();
            for (int i = 0; i < 120 && boot.Performing; i++) yield return null;
            Assert.AreEqual(HikariPerformance.EndReason.LoadFailed, boot.Performance.LastEndReason);
            AssertRestored(boot, cam, stage, savedPos, savedYaw, savedCostume,
                savedFollowEnabled, savedFollowYaw, savedFollowPitch, savedFollowDistance, savedFov);
        }
        finally
        {
            boot.hikariAudioOverride = null;
            if (File.Exists(corruptAudio)) File.Delete(corruptAudio);
        }

        // 4) Room round-trip while performing stops cleanly, unloads dressing, and restores on return.
        Assert.IsTrue(boot.Interact());
        Assert.IsTrue(boot.Performing);
        yield return boot.GoTo("06");
        Assert.IsFalse(boot.Performing, "room visit did not stop active performance");
        Assert.AreEqual("06", boot.Place);
        Assert.IsNull(boot.Hikari);
        Assert.IsTrue(stage == null, "dressing left behind");
        yield return boot.GoTo(CampusBootstrap.Campus);
        Assert.AreEqual(CampusBootstrap.Campus, boot.Place);
        Assert.IsNotNull(boot.Hikari);
        CheckBlossoms(boot.Hikari);
        Assert.AreEqual(2, boot.Hikari.GetComponentsInChildren<BoxCollider>().Length);
        Assert.Less(Vector3.Distance(boot.Player.transform.position, feet), 0.1f);
        Assert.AreEqual(savedCostume, boot.playerCostume);
        Assert.AreEqual(CampusBootstrap.Act.Hikari, boot.Here);
    }
}
