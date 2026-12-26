using System.Collections;
using System.Collections.Generic;
using System.Linq;
using HasuCampus;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.TestTools;

/// <summary>
/// Boxes into Kaho's room (M10b): the dorm corridor's "Help Kaho move in" disc, Kaho's room built from 104-ep1-part17,
/// a round played through (a perfect box, one on the wrong stack, one off-centre, then perfect ones to the end), the
/// result, and back to the corridor. Records the PR's clip.
/// </summary>
public class CampusBoxesTest : CampusPlayModeTest
{
    CampusBootstrap boot;
    BoxParty game;
    readonly HashSet<KeyCode> down = new HashSet<KeyCode>();
    bool recording = true;
    const string BestKey = "campus.boxes.best";
    int? bestWas;

    [TearDown]
    public void RestoreBest()
    {
        if (bestWas is int b) PlayerPrefs.SetInt(BestKey, b);
        else PlayerPrefs.DeleteKey(BestKey);
        PlayerPrefs.Save();
        BoxParty.FixedSeed = null;
    }

    IEnumerator Press(KeyCode k)
    {
        down.Add(k);
        yield return null;
        down.Remove(k);
    }

    IEnumerator Until(System.Func<bool> done, int frames, string what)
    {
        for (int i = 0; i < frames && !done(); i++) yield return null;
        Assert.IsTrue(done(), what);
    }

    /// <summary>
    /// One box: lift it, face a stack (its own unless told), and set it down when the marker will be within 0.04 of `at`
    /// on the frame that reads the press (the next one, 1/30 s on).
    /// </summary>
    IEnumerator Box(float at, int stack = -1)
    {
        var r = game.Round;
        yield return Until(() => r.phase == BoxRound.Phase.Ready, 600, "the next box");
        int graded = r.graded;
        yield return Press(KeyCode.Space);
        yield return Until(() => r.phase == BoxRound.Phase.Aiming, 600, "lifted");
        Assert.IsNotNull(game.InHand, "the box in her hands");
        if (stack < 0) stack = r.doubled ? 1 : 0;
        yield return Press(stack == 1 ? KeyCode.D : KeyCode.A);
        for (int i = 0; i < 300; i++)
        {
            if (Mathf.Abs(BoxRules.MarkerAt(r.aimClock + 1 / 30f, r.sweep) - at) < 0.04f) break;
            yield return null;
        }
        yield return Press(KeyCode.Space);
        Assert.AreEqual(BoxRound.Phase.Placing, r.phase);
        yield return Until(() => r.graded != graded, 600, "set down");
    }

    void Picture(string name) => Shot(Camera.main, "unity_boxes_" + name, 1280, 720, image =>
    {
        int lit = 0, magenta = 0;
        foreach (var p in image.GetPixels32())
        {
            if (p.r + p.g + p.b > 90) lit++;
            if (p.r > 200 && p.g < 60 && p.b > 200) magenta++;
        }
        Assert.Greater(lit, image.width * image.height / 5, name + " is mostly dark");
        Assert.Less(magenta, image.width * image.height / 20, name + " draws the error shader");
    });

    [UnityTest, Timeout(1800000)]
    public IEnumerator PlayARound()
    {
        LogAssert.ignoreFailingMessages = true; // the game's bundles have missing scripts here
        Time.captureFramerate = 30;
        BoxParty.FixedSeed = 1225;
        bestWas = PlayerPrefs.HasKey(BestKey) ? PlayerPrefs.GetInt(BestKey) : (int?)null;
        PlayerPrefs.DeleteKey(BestKey);
        new GameObject("Main Camera") { tag = "MainCamera" }.AddComponent<Camera>();
        boot = new GameObject("Campus").AddComponent<CampusBootstrap>();
        boot.spawnMembers = false;
        for (int i = 0; i < 27000 && boot.state == CampusBootstrap.State.Loading; i++) yield return null;
        Assert.AreEqual(CampusBootstrap.State.Ready, boot.state);

        // into the dorm corridor, then up to its "Help Kaho move in" disc and E
        yield return boot.GoTo(CampusHallway.Dorm);
        yield return Until(() => boot.LogicalPlace == CampusHallway.Dorm && !boot.Busy, 27000, "into the dorm corridor");
        var cam = Camera.main;
        var clip = ClipRecorder.Begin("boxes", cam, null, () => boot.Busy || !recording);
        var door = boot.Doors.FirstOrDefault(d => d.destination == BoxParty.PlaceId);
        Assert.IsNotNull(door, "a disc to the boxes in the dorm corridor");
        boot.Player.PlaceAt(door.outside, door.yaw + 180);
        boot.Follow.yaw = door.yaw + 180;
        for (int i = 0; i < 300 && boot.Destination != BoxParty.PlaceId; i++)
        {
            var to = door.at - boot.Player.transform.position;
            var stick = Quaternion.Euler(0, -boot.Follow.yaw, 0) * new Vector3(to.x, 0, to.z).normalized;
            CampusBootstrap.VirtualStick = new Vector2(stick.x, stick.z);
            CampusBootstrap.VirtualRun = false;
            yield return null;
        }
        CampusBootstrap.VirtualStick = Vector2.zero;
        for (int i = 0; i < 20; i++) yield return null; // (time to read the prompt in the clip)
        Assert.AreEqual(CampusBootstrap.Act.IntoRoom, boot.Here, "E by the boxes' disc");
        Assert.AreEqual("Help Kaho move in", boot.Prompt);
        Assert.IsTrue(boot.Interact());
        yield return Until(() => boot.Place == BoxParty.PlaceId && !boot.Busy, 27000, "at the boxes");
        game = boot.Boxes;
        Assert.IsNotNull(game);
        game.KeyDown = k => down.Contains(k);
        var hips = boot.Player.Animator.GetBoneTransform(HumanBodyBones.Hips).position;
        Assert.Less(Vector2.Distance(new Vector2(hips.x, hips.z), new Vector2(boot.Player.transform.position.x, boot.Player.transform.position.z)), 0.3f, "her body over her");
        yield return null;
        Picture("start");

        // a perfect box
        bool firstDouble = game.Round.doubled;
        yield return Box(0);
        Assert.AreEqual(BoxRules.Grade.Perfect, game.Round.lastGrade);
        Assert.AreEqual(1, game.Stack(firstDouble ? 1 : 0).Count, "on its stack");
        // one on the wrong stack
        int wrong = game.Round.doubled ? 0 : 1;
        yield return Box(0, wrong);
        Assert.AreEqual(BoxRules.Grade.WrongStack, game.Round.lastGrade);
        Assert.AreEqual(BoxRules.Lives - 1, game.Round.lives);
        // one off-centre
        yield return Box(0.3f);
        Assert.AreEqual(BoxRules.Grade.Good, game.Round.lastGrade);
        for (int i = 0; i < 45; i++) yield return null;
        Picture("stacks");
        // perfect ones to the end, left out of the clip but for the last
        recording = false;
        while (game.Round.phase != BoxRound.Phase.Result)
        {
            if (game.Round.boxIndex == BoxRules.Boxes - 1) recording = true;
            yield return Box(0);
            Assert.AreEqual(BoxRules.Grade.Perfect, game.Round.lastGrade);
        }
        recording = true;
        Assert.AreEqual(BoxRules.Boxes - 1, game.Round.placed);
        Assert.GreaterOrEqual(game.Round.carried, 1, "a stack carried in");
        Assert.AreEqual(BoxRules.Lives - 1, game.Round.lives);
        Assert.IsFalse(game.Round.cleared, "one box fell");
        Assert.AreEqual(game.Round.score, PlayerPrefs.GetInt(BestKey));
        for (int i = 0; i < 75; i++) yield return null;
        Picture("result");
        Debug.Log($"CAMPUS boxes: {game.Round.score} points, rank {BoxRules.Rank(game.Round.score)}, stacks {game.Round.height[0]} and {game.Round.height[1]}, {game.Round.carried} carried in");

        // Esc: back to the corridor, by the disc
        yield return Press(KeyCode.Escape);
        yield return Until(() => boot.LogicalPlace == CampusHallway.Dorm && !boot.Busy, 27000, "back in the corridor");
        Assert.IsNull(boot.Game);
        Assert.IsFalse(boot.Player.held);
        door = boot.Doors.FirstOrDefault(d => d.destination == BoxParty.PlaceId);
        Assert.Less(Vector3.Distance(boot.Player.transform.position, door.outside), 0.5f, "back by the boxes' disc");
        for (int i = 0; i < 30; i++) yield return null;
        clip.End();
    }
}
