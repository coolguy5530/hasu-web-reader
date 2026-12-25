using System.Collections;
using System.Collections.Generic;
using HasuCampus;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.TestTools;

/// <summary>
/// Tea in the club room (M10a): the club room's "Make tea" disc, the tea's place built from 104-ep13-part11, a round
/// played through (a perfect cup, a spilled one, four more), the result, and back to the club room. Records the PR's clip.
/// </summary>
public class CampusTeaTest : CampusPlayModeTest
{
    CampusBootstrap boot;
    TeaParty tea;
    bool space;
    readonly HashSet<KeyCode> down = new HashSet<KeyCode>();
    bool recording = true;
    const string BestKey = "campus.tea.best";
    int? bestWas;

    /// <summary>The user's own best score, back as it was (the round writes the test's).</summary>
    [TearDown]
    public void RestoreBest()
    {
        if (bestWas is int b) PlayerPrefs.SetInt(BestKey, b);
        else PlayerPrefs.DeleteKey(BestKey);
        PlayerPrefs.Save();
        TeaParty.FixedSeed = null;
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

    /// <summary>One cup: pour to `ml` (or till it spills), serve the guest in `seat` (the order's if -1).</summary>
    IEnumerator Cup(float ml, int seat = -1, string picture = null)
    {
        var r = tea.Round;
        yield return Until(() => r.phase == TeaRound.Phase.Order, 900, "an order");
        int graded = r.graded;
        var o = r.order;
        space = true;
        yield return Press(KeyCode.Space);
        bool pictured = false;
        while (r.phase == TeaRound.Phase.Pouring && r.volume + TeaRules.PourRate / 30f <= ml)
        {
            if (picture != null && !pictured && r.volume > 60) { pictured = true; Picture(picture); }
            yield return null;
        }
        space = false;
        yield return Until(() => r.phase != TeaRound.Phase.Finishing && r.phase != TeaRound.Phase.Pouring, 300, "the pour finished");
        if (r.graded != graded) yield break; // (spilled)
        Assert.AreEqual(TeaRound.Phase.Serving, r.phase);
        Assert.AreEqual(1, tea.InHand.Count, "the saucer in her hand");
        if (seat < 0) seat = o.seat;
        for (int i = 0; i < 8 && r.chosen != seat; i++) yield return Press(KeyCode.D);
        yield return Press(KeyCode.Space);
        Assert.AreEqual(TeaRound.Phase.Handing, r.phase);
        yield return Until(() => r.graded != graded, 400, "the cup served");
    }

    void Picture(string name) => Shot(Camera.main, "unity_tea_" + name, 1280, 720, image =>
    {
        // something drawn: not the cleared black of an empty set or Unity's magenta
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
        TeaParty.FixedSeed = 2412;
        bestWas = PlayerPrefs.HasKey(BestKey) ? PlayerPrefs.GetInt(BestKey) : (int?)null;
        PlayerPrefs.DeleteKey(BestKey);
        new GameObject("Main Camera") { tag = "MainCamera" }.AddComponent<Camera>();
        boot = new GameObject("Campus").AddComponent<CampusBootstrap>();
        boot.spawnMembers = false;
        for (int i = 0; i < 27000 && boot.state == CampusBootstrap.State.Loading; i++) yield return null;
        Assert.AreEqual(CampusBootstrap.State.Ready, boot.state);

        // into the club room (03), as M4's campus door leads, then up to its "Make tea" disc and E
        yield return boot.GoTo("03");
        yield return Until(() => boot.Place == "03" && !boot.Busy, 27000, "into the club room");
        var cam = Camera.main;
        var clip = ClipRecorder.Begin("tea", cam, null, () => boot.Busy || !recording);
        var door = System.Linq.Enumerable.FirstOrDefault(boot.Doors, d => d.destination == TeaParty.PlaceId);
        Assert.IsNotNull(door, "a disc to the tea in the club room");
        var to = door.at - boot.Player.transform.position;
        boot.Follow.yaw = boot.Player.transform.eulerAngles.y;
        for (int i = 0; i < 300 && boot.Destination != TeaParty.PlaceId; i++)
        {
            to = door.at - boot.Player.transform.position;
            var stick = Quaternion.Euler(0, -boot.Follow.yaw, 0) * new Vector3(to.x, 0, to.z).normalized;
            CampusBootstrap.VirtualStick = new Vector2(stick.x, stick.z);
            CampusBootstrap.VirtualRun = false;
            yield return null;
        }
        CampusBootstrap.VirtualStick = Vector2.zero;
        for (int i = 0; i < 20; i++) yield return null; // (time to read the prompt in the clip)
        Assert.AreEqual(CampusBootstrap.Act.IntoRoom, boot.Here, "E by the tea's disc");
        Assert.AreEqual("Make tea", boot.Prompt);
        Assert.IsTrue(boot.Interact());
        yield return Until(() => boot.Place == TeaParty.PlaceId && !boot.Busy, 27000, "at the tea");
        tea = boot.Tea;
        Assert.IsNotNull(tea);
        tea.KeyHeld = k => k == KeyCode.Space && space;
        tea.KeyDown = k => down.Contains(k);
        CollectionAssert.AreEqual(new[] { 1021, 1041, 1032, 1033 }, tea.SeatCids, "Kozue, Ginko, then The Buds");
        Assert.AreEqual(4, tea.Round.seats);
        Assert.IsFalse(boot.Follow.enabled, "the story's camera");
        Assert.AreEqual(10, cam.fieldOfView, 0.01f);
        Assert.AreEqual(1, tea.InHand.Count, "the teapot in her hand");
        // she stands over where she is (she came in walking)
        var hips = boot.Player.Animator.GetBoneTransform(HumanBodyBones.Hips).position;
        Assert.Less(Vector2.Distance(new Vector2(hips.x, hips.z), new Vector2(boot.Player.transform.position.x, boot.Player.transform.position.z)), 0.3f, $"her body over her: hips {hips:F2}, she {boot.Player.transform.position:F2}, costume {boot.Player.Animator.transform.localPosition:F2}");
        yield return null;
        Picture("overview");

        // a perfect cup, and the guest drinks it
        var o = tea.Round.order;
        yield return Cup(o.Target, -1, "pour");
        Assert.AreEqual(TeaRules.Grade.Perfect, tea.Round.lastGrade);
        Assert.AreEqual(100, tea.Round.score);
        Assert.IsTrue(tea.Seated[o.seat].Acting, "she drinks");
        for (int i = 0; i < 60; i++) yield return null;
        // a spilled one
        yield return Cup(9999);
        Assert.AreEqual(TeaRules.Grade.Spilled, tea.Round.lastGrade);
        Assert.AreEqual(0, tea.Round.streak);
        // four more, left out of the clip
        recording = false;
        for (int n = 0; n < 4; n++)
        {
            if (n == 3) recording = true;
            yield return Cup(tea.Round.order.Target);
            Assert.AreEqual(TeaRules.Grade.Perfect, tea.Round.lastGrade);
        }
        Assert.AreEqual(TeaRound.Phase.Result, tea.Round.phase);
        Assert.AreEqual(5, tea.Round.perfects);
        Assert.AreEqual(tea.Round.score, PlayerPrefs.GetInt(BestKey));
        for (int i = 0; i < 75; i++) yield return null;
        Picture("result");
        Debug.Log($"CAMPUS tea: {tea.Round.score} points, rank {TeaRules.Rank(tea.Round.score)}");

        // Esc: back to the club room, by the tea's disc
        yield return Press(KeyCode.Escape);
        yield return Until(() => boot.Place == "03" && !boot.Busy, 27000, "back in the club room");
        Assert.IsNull(boot.Tea);
        Assert.IsTrue(boot.Follow.enabled);
        Assert.AreEqual(45, cam.fieldOfView, 0.01f);
        door = System.Linq.Enumerable.FirstOrDefault(boot.Doors, d => d.destination == TeaParty.PlaceId);
        Assert.Less(Vector3.Distance(boot.Player.transform.position, door.outside), 0.5f, "back by the tea's disc");
        Assert.IsFalse(boot.Player.held);
        for (int i = 0; i < 30; i++) yield return null;
        clip.End();
        TeaParty.FixedSeed = null;
    }
}
