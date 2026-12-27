using System.Collections;
using System.IO;
using System.Linq;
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

    static void CheckBlossoms(HikariStage stage)
    {
        // Horizontal radii of the full meshes in Stage 33's FBX, rounded up. Include the
        // leaves, not just the planter collider. Both side walls end at or below z 2.38.
        // The leaning bushes reach over the wall's top edge on purpose, as the film's canopy does.
        int count = 0, fringe = 0;
        foreach (var filter in stage.GetComponentsInChildren<MeshFilter>())
        {
            if (filter.name == "Lean") { fringe++; continue; }
            var mesh = filter.sharedMesh.name;
            if (mesh != "Sakura_L2" && mesh != "Sakura_R2") continue;
            count++;
            var p = filter.transform.localPosition;
            float spread = (mesh == "Sakura_L2" ? 1.51f : 1.48f) * filter.transform.localScale.x;
            Assert.Greater(new Vector2(p.x, p.z).magnitude - spread, 6.96f, "blossoms through the arc");
            Assert.Greater(p.z - spread, 2.38f, "blossoms through the side wall");
        }
        Assert.Greater(count, 15, "missing blossom sprays on the bank");
        Assert.Greater(fringe, 12, "missing blossom over the wall's top");

        // The deeper canopy of shots 7-9 is down only during them, higher in 7 and lower in 8.
        var drop = stage.transform.Find("Canopy in shots 7-9");
        Assert.IsNotNull(drop, "missing the canopy of shots 7-9");
        Assert.IsFalse(drop.gameObject.activeSelf, "the canopy of shots 7-9 is down outside the show");
        int hung = 0;
        foreach (var filter in drop.GetComponentsInChildren<MeshFilter>(true))
            if (filter.name == "Hang") hung++;
        Assert.Greater(hung, 40, "missing hung blossom in shots 7-9");
        // Each shot shows its own share of the sprays: shot 7 opens gaps, wider once its lens
        // widens; shot 8 a fuller band.
        int Shown() => drop.GetComponentsInChildren<MeshFilter>().Count(filter => filter.name == "Hang");
        var clouds = Object.FindObjectsOfType<ParticleSystemRenderer>().Where(HikariStage.IsCloud).ToArray();
        Assert.IsNotEmpty(clouds, "stage 38's drifting clouds");
        var cloudsOn = clouds.Select(cloud => cloud.enabled).ToArray();
        var venue = GameObject.Find("02_yagaistage").GetComponent<MeshRenderer>();
        Texture Lightmap() { var block = new MaterialPropertyBlock(); venue.GetPropertyBlock(block); return block.GetTexture("_Default_LightMap"); }
        var walkLightmap = Lightmap();
        stage.ShowLook(true);
        Assert.AreNotEqual(walkLightmap, Lightmap(), "the show's lightmap");
        stage.Cue(HikariCamera.Seconds(378));
        Assert.IsTrue(drop.gameObject.activeSelf, "the canopy of shots 7-9 is up in shot 7");
        Assert.Greater(HikariStage.Lift(7), 0, "shot 7's canopy rides higher");
        Assert.AreEqual(HikariStage.Lift(7), drop.localPosition.y, 1e-4f);
        int early = Shown();
        // The walk's own fringe over the wall, which opens at shot 7's gaps once its lens widens.
        var walkFringe = stage.GetComponentsInChildren<MeshFilter>(true)
            .Where(filter => filter.name == "Lean" && !filter.transform.IsChildOf(drop)).Select(filter => filter.gameObject).ToArray();
        Assert.IsTrue(walkFringe.All(piece => piece.activeSelf), "the walk's fringe is whole at 378");
        stage.Cue(HikariCamera.Seconds(395));
        Assert.Less(Shown(), early, "shot 7's gaps widen with its lens");
        Assert.IsTrue(walkFringe.Any(piece => !piece.activeSelf), "shot 7's gaps open through the walk's fringe");
        stage.Cue(HikariCamera.Seconds(418));
        Assert.IsTrue(walkFringe.All(piece => piece.activeSelf), "the walk's fringe is whole in shot 8");
        Assert.Less(HikariStage.Lift(8), 0, "shot 8's canopy hangs lower");
        Assert.AreEqual(HikariStage.Lift(8), drop.localPosition.y, 1e-4f);
        Assert.Greater(Shown(), early, "shot 8's fuller band");
        stage.Cue(HikariCamera.Seconds(456));
        Assert.AreEqual(HikariStage.Lift(9), drop.localPosition.y, 1e-4f, "shot 9's canopy at its height");
        // The show's own look while it plays: whiter blossom, no drifting clouds; the walk's after.
        var spray = drop.GetComponentsInChildren<MeshRenderer>(true).First(r => r.name == "Hang");
        StringAssert.EndsWith("(show)", spray.sharedMaterial.name, "the show's blossom");
        var hills = stage.transform.Find("Hills (show)");
        Assert.IsNotNull(hills, "the show's hills (stage 38's model in the manifest)");
        Assert.IsTrue(hills.gameObject.activeSelf, "the show's hills behind the canopy");
        Assert.Greater(hills.GetComponent<MeshRenderer>().bounds.size.y, 5, "the show's hills stand up");
        var stars = stage.transform.Find("Stars (show)");
        Assert.IsNotNull(stars, "the show's stars");
        Assert.IsTrue(stars.gameObject.activeSelf, "the show's stars over the set");
        Assert.IsTrue(stage.GetComponentsInChildren<MeshRenderer>().Any(r => r.sharedMaterial.name.EndsWith("(show, crimson)")), "the show's crimson pockets");
        stage.Cue(HikariCamera.Seconds(290));
        Assert.IsFalse(hills.gameObject.activeSelf, "no hills in shot 5, out over the campus");
        Assert.IsFalse(stars.gameObject.activeSelf, "no composed stars in shot 5, out over the campus");
        stage.Cue(HikariCamera.Seconds(456));
        Assert.IsTrue(clouds.All(cloud => !cloud.enabled), "no clouds over the show");
        stage.Cue(-1);
        stage.ShowLook(false);
        Assert.IsFalse(drop.gameObject.activeSelf, "the canopy of shots 7-9 goes with the show");
        Assert.AreEqual(walkLightmap, Lightmap(), "the walk's lightmap after the show");
        StringAssert.DoesNotEndWith("(show)", spray.sharedMaterial.name, "the walk's blossom after the show");
        CollectionAssert.AreEqual(cloudsOn, clouds.Select(cloud => cloud.enabled).ToArray(), "the walk's clouds back after the show");
        Assert.IsFalse(hills.gameObject.activeSelf, "the show's hills go with it");
        Assert.IsFalse(stars.gameObject.activeSelf, "the show's stars go with it");
        Assert.IsTrue(walkFringe.All(piece => piece.activeSelf), "the walk's fringe is all back after the show");
    }

    [UnityTest, Timeout(1800000)]
    public IEnumerator WalkUpFromTerraces()
    {
        LogAssert.ignoreFailingMessages = true; // Missing scripts in the game bundles.
        Time.captureFramerate = 30;
        var cam = new GameObject("Main Camera") { tag = "MainCamera" }.AddComponent<Camera>();
        var boot = new GameObject("Campus").AddComponent<CampusBootstrap>();
        boot.spawnMembers = false;
        for (int i = 0; i < 27000 && boot.state == CampusBootstrap.State.Loading; i++) yield return null;
        Assert.AreEqual(CampusBootstrap.State.Ready, boot.state);
        boot.Follow.enabled = false;
        boot.Follow.yaw = Yaw;
        Assert.IsNotNull(boot.Hikari, "Rebuild campus_manifest.json for the Hikari stage");
        var stage = boot.Hikari;
        CheckBlossoms(stage);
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

        // The two speakers on their stands (-140 degrees at 5.7 m, +97 at 5.4 m from the audience side).
        foreach (var (x, z) in new[] { (-3.66f, 4.37f), (5.36f, 0.66f) })
        {
            Assert.IsTrue(Physics.Raycast(At(x, 2, z), Vector3.down, out var hit, 2));
            Assert.IsInstanceOf<BoxCollider>(hit.collider, "missing speaker collider");
        }
        Assert.IsTrue(Physics.Raycast(At(0, 3, -11.5f), Vector3.down, out var start, 4));
        boot.Player.PlaceAt(start.point, Yaw);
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
        yield return boot.GoTo("06");
        Assert.AreEqual("06", boot.Place);
        Assert.IsNull(boot.Hikari);
        Assert.IsTrue(stage == null, "dressing left behind");
        yield return boot.GoTo(CampusBootstrap.Campus);
        Assert.AreEqual(CampusBootstrap.Campus, boot.Place);
        Assert.IsNotNull(boot.Hikari);
        CheckBlossoms(boot.Hikari);
        Assert.AreEqual(2, boot.Hikari.GetComponentsInChildren<BoxCollider>().Length);
        Assert.Less(Vector3.Distance(boot.Player.transform.position, feet), 0.1f);
    }
}
