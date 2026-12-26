using System.Collections;
using HasuCampus;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.TestTools;

public class CampusFieldStageTest : CampusPlayModeTest
{
    CampusBootstrap boot;
    FieldStage stage;
    Vector3 Local => stage.transform.InverseTransformPoint(boot.Player.transform.position);

    // Approach, turn and climb with the ordinary movement loop and CharacterController.
    IEnumerator WalkTo(float x, float z)
    {
        for (int i = 0; i < 600; i++)
        {
            var d = new Vector2(x - Local.x, z - Local.z);
            if (d.magnitude < 0.13f) break;
            CampusBootstrap.VirtualStick = d.normalized;
            CampusBootstrap.VirtualRun = d.magnitude > 0.6f;
            yield return null;
        }
        CampusBootstrap.VirtualStick = Vector2.zero;
        for (int i = 0; i < 10; i++) yield return null;
        Debug.Log($"CAMPUS stage walked to {Local:F2}");
        Assert.Less(Vector2.Distance(new Vector2(x, z), new Vector2(Local.x, Local.z)), 0.3f);
    }

    IEnumerator PressE()
    {
        boot.KeyDown = key => key == KeyCode.E;
        yield return null;
        boot.KeyDown = key => false;
    }

    IEnumerator WaitFor(FieldStage.Set expected)
    {
        for (int i = 0; i < 100 && stage.Moving; i++) yield return null;
        Assert.IsFalse(stage.Moving);
        Assert.AreEqual(expected, stage.Current);
        yield return null;
    }

    void Picture(string name, Vector3 from, Vector3 to)
    {
        var cam = Camera.main;
        cam.transform.position = stage.transform.TransformPoint(from);
        cam.transform.LookAt(stage.transform.TransformPoint(to));
        Shot(cam, "unity_stage_" + name, 1600, 900, image =>
        {
            // Collision can work even when Metal draws no scenery. Look for the red deck
            // and wings, excluding the magenta error shader.
            int red = 0;
            foreach (var p in image.GetPixels32())
                if (p.r > 110 && p.g < 75 && p.b < 110) red++;
            Assert.Greater(red, image.width * image.height / 40, name + " has no visible stage");
        });
    }

    void Front(string name) => Picture(name, new Vector3(0, 6.5f, 33), new Vector3(0, 3.5f, 2));

    bool Blocked() => Physics.Raycast(stage.transform.TransformPoint(new Vector3(0, 1, 1.5f)),
        -stage.transform.forward, 2);

    [UnityTest, Timeout(1800000)]
    public IEnumerator WalkAndChangeSet()
    {
        // Game bundles have missing scripts in this project, as in CampusWalkTest.
        LogAssert.ignoreFailingMessages = true;
        Time.captureFramerate = 30;
        new GameObject("Main Camera") { tag = "MainCamera" }.AddComponent<Camera>();
        boot = new GameObject("Campus").AddComponent<CampusBootstrap>();
        boot.spawnMembers = false;
        for (int i = 0; i < 27000 && boot.state == CampusBootstrap.State.Loading; i++) yield return null;
        Assert.AreEqual(CampusBootstrap.State.Ready, boot.state);
        stage = boot.Stage;
        Assert.IsNotNull(stage, "Rebuild campus_manifest.json for the curtain and gerberas");
        boot.Follow.enabled = false;
        boot.Follow.yaw = stage.transform.eulerAngles.y;
        var start = stage.transform.TransformPoint(new Vector3(5.8f, -FieldStage.DeckHeight, 19.6f));
        Assert.IsTrue(Physics.Raycast(start + Vector3.up, Vector3.down, out var hit, 2));
        Assert.AreEqual(start.y, hit.point.y, 0.05f);
        boot.Player.PlaceAt(hit.point, boot.Follow.yaw + 180);
        Assert.IsFalse(stage.InReach(hit.point));
        yield return PressE();
        Assert.IsFalse(stage.Moving);
        Assert.IsFalse(boot.Performing, "between the curtain's reach and Hana Sakeba's audience (M18)");
        Assert.AreEqual(FieldStage.Set.Opening, stage.Current);

        yield return WalkTo(5.8f, 13.6f);
        Assert.IsTrue(stage.InReach(boot.Player.transform.position));
        boot.Hud.ToggleMenu();
        yield return PressE();
        Assert.IsFalse(stage.Moving, "the menu blocks E");
        boot.Hud.ToggleMenu();
        Assert.IsTrue(Blocked());
        Front("opening");
        Picture("field", new Vector3(-21, 19, 28), new Vector3(0, 2, 4));
        var panel = stage.transform.Find("Floral opening").gameObject;
        var joint = stage.GetComponentInChildren<SkinnedMeshRenderer>().bones[0];
        var opened = joint.position;
        yield return PressE();
        Assert.IsTrue(stage.Moving);
        for (int i = 0; i < 29; i++) yield return null;
        Assert.Greater(Vector3.Distance(joint.position, opened), 0.1f, "rig did not move");
        Assert.IsTrue(panel.activeSelf);
        yield return PressE(); // ignore an extra press while moving
        yield return WaitFor(FieldStage.Set.Closed);
        Assert.IsFalse(panel.activeSelf);
        Assert.IsTrue(Blocked());
        Front("closed");
        yield return PressE();
        yield return WaitFor(FieldStage.Set.Open);
        Assert.Less(Vector3.Distance(joint.position, opened), 0.01f);
        Assert.IsFalse(Blocked());
        Front("open");
        yield return PressE();
        yield return WaitFor(FieldStage.Set.Opening);
        Assert.IsTrue(panel.activeSelf);
        Assert.IsTrue(Blocked());
        Front("restored");

        yield return WalkTo(0, 13.6f);
        Assert.AreEqual(0, Local.y, 0.1f, "access steps");
        yield return WalkTo(0, 3);
        yield return PressE();
        yield return WaitFor(FieldStage.Set.Closed);
        yield return WalkTo(0, 0.9f);
        Assert.Less(Local.z, 1, "walk right up to the closed curtain");
        yield return PressE();
        yield return WaitFor(FieldStage.Set.Open);
        Picture("stairs", new Vector3(0, 2, 10), new Vector3(0, 3.2f, -3));
        yield return WalkTo(0, -7.4f);
        Assert.AreEqual(3.24f, Local.y, 0.1f, "top of the gold flight");
        for (int s = -1; s <= 1; s += 2)
        {
            var at = stage.transform.TransformPoint(new Vector3(s * 4, 3.75f, -7.5f));
            Assert.IsTrue(Physics.Raycast(at, s * stage.transform.right, 1), "open side of the landing");
        }
        yield return PressE();
        Assert.AreEqual(FieldStage.Set.Open, stage.Current, "player would be trapped behind the screen");
        // The places menu can take her away while she's on the stairs. She needs a way out on return.
        yield return boot.GoTo("06");
        Assert.AreEqual("06", boot.Place);
        Assert.IsNull(boot.Stage);
        yield return boot.GoTo(CampusBootstrap.Campus);
        stage = boot.Stage;
        Assert.IsNotNull(stage);
        Assert.AreEqual(FieldStage.Set.Open, stage.Current);
        Assert.IsFalse(Blocked());
    }
}
