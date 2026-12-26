using System.Collections;
using System.Collections.Generic;
using System.Linq;
using HasuCampus;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.TestTools;

/// <summary>
/// Fishing at 蓮ノ湖 (M10c): the campus's "Go fishing" disc, the lake from the 蓮を散歩 mirror's backup, a fish
/// caught (struck at the bite, the line kept in the green), the rest of the session played out, the result, and back to
/// the campus by the disc. Records the PR's clip.
/// </summary>
public class CampusFishingTest : CampusPlayModeTest
{
    CampusBootstrap boot;
    FishParty game;
    bool space, recording = true;
    const string BestKey = "campus.fishing.best";
    int? bestWas;

    [TearDown]
    public void RestoreBest()
    {
        if (bestWas is int b) PlayerPrefs.SetInt(BestKey, b);
        else PlayerPrefs.DeleteKey(BestKey);
        PlayerPrefs.Save();
        FishParty.FixedSeed = null;
    }



    /// <summary>One fish: wait for the bite, strike, and keep the line in the green (hold below its middle) till it's landed or lost.</summary>
    IEnumerator OneFish(string picture = null)
    {
        var r = game.Round;
        if (r.phase == FishRound.Phase.Waiting) Assert.IsNull(game.Hud.HintText, "no prompt while she waits");
        yield return Until(() => r.phase == FishRound.Phase.Bite || r.phase == FishRound.Phase.Result, 30 * 30, "a bite");
        if (r.phase == FishRound.Phase.Result) yield break;
        Assert.AreEqual("[Space] Hook", game.Hud.HintText);
        Assert.AreEqual("BITE!", game.Hud.CalloutText);
        if (picture != null) Picture(picture + "_bite");
        yield return Press(KeyCode.Space);
        Assert.AreEqual(FishRound.Phase.Fight, r.phase, "struck");
        bool pictured = false;
        while (r.phase == FishRound.Phase.Fight)
        {
            space = r.tension < r.safeCentre;
            if (r.phaseTime > 0.1f) Assert.AreEqual("Hold [Space] Reel in", game.Hud.HintText);
            if (picture != null && !pictured && r.progress > 0.4f) { pictured = true; Picture(picture); }
            yield return null;
        }
        space = false;
    }

    void Picture(string name) => Drawn(Camera.main, "unity_fishing_" + name, HudShots(boot));

    [UnityTest, Timeout(1800000)]
    public IEnumerator FishASession()
    {
        LogAssert.ignoreFailingMessages = true; // the game's bundles have missing scripts here
        Time.captureFramerate = 30;
        FishParty.FixedSeed = 2512;
        bestWas = PlayerPrefs.HasKey(BestKey) ? PlayerPrefs.GetInt(BestKey) : (int?)null;
        PlayerPrefs.DeleteKey(BestKey);
        ForgetTips(FishParty.TipWait, FishParty.TipLine);
        new GameObject("Main Camera") { tag = "MainCamera" }.AddComponent<Camera>();
        boot = new GameObject("Campus").AddComponent<CampusBootstrap>();
        boot.spawnMembers = false;
        for (int i = 0; i < 27000 && boot.state == CampusBootstrap.State.Loading; i++) yield return null;
        Assert.AreEqual(CampusBootstrap.State.Ready, boot.state);

        // up to the campus's disc for the lake, and E
        var cam = Camera.main;
        var door = boot.Doors.FirstOrDefault(d => d.destination == FishParty.PlaceId);
        Assert.IsNotNull(door, "a disc to the fishing on the campus");
        cam.transform.position = door.at + new Vector3(0, 6, -6);
        cam.transform.LookAt(door.at);
        boot.Follow.enabled = false;
        Shot(cam, "unity_fishing_disc", 1280, 720);
        boot.Follow.enabled = true;
        var clip = ClipRecorder.Begin("fishing", cam, HudShots(boot), () => boot.Busy || !recording);
        boot.Player.PlaceAt(door.outside, door.yaw + 180);
        boot.Follow.yaw = door.yaw + 180;
        for (int i = 0; i < 300 && boot.Destination != FishParty.PlaceId; i++)
        {
            var to = door.at - boot.Player.transform.position;
            var stick = Quaternion.Euler(0, -boot.Follow.yaw, 0) * new Vector3(to.x, 0, to.z).normalized;
            CampusBootstrap.VirtualStick = new Vector2(stick.x, stick.z);
            CampusBootstrap.VirtualRun = false;
            yield return null;
        }
        CampusBootstrap.VirtualStick = Vector2.zero;
        for (int i = 0; i < 20; i++) yield return null;
        Assert.AreEqual(CampusBootstrap.Act.IntoRoom, boot.Here, "E by the fishing's disc");
        Assert.AreEqual("Go fishing", boot.Prompt);
        Assert.IsTrue(boot.Interact());
        yield return Until(() => boot.Place == FishParty.PlaceId && !boot.Busy, 27000, "at the lake");
        game = boot.Game as FishParty;
        Assert.IsNotNull(game);
        game.KeyHeld = k => k == KeyCode.Space && space;
        game.KeyDown = k => down.Contains(k);
        Assert.Less(Mathf.Abs(boot.Player.transform.position.y - (-18.9f)), 0.3f, "on the pier's deck");
        Assert.IsNotNull(game.Rod, "her rod");
        yield return null;
        Assert.AreEqual("Wait for the bite", game.Hud.TipText, "the wait's tip, once");
        Picture("pier");

        // a fish, struck and played in
        yield return OneFish("fight");
        Assert.AreEqual(FishRound.Phase.Landing, game.Round.phase, "landed");
        Assert.AreEqual(1, game.Round.caught);
        Assert.IsNotNull(game.Catch, "the fish on her line");
        StringAssert.StartsWith("CAUGHT +", game.Hud.FlashText);
        for (int i = 0; i < 40; i++) yield return null;
        Picture("catch");
        // the rest of the session, out of the clip but for its end
        recording = false;
        while (game.Round.phase != FishRound.Phase.Result)
        {
            if (game.Round.timeLeft < 8) recording = true;
            yield return OneFish();
            yield return null;
        }
        recording = true;
        Assert.Greater(game.Round.caught, 2);
        Assert.AreEqual(game.Round.score, PlayerPrefs.GetInt(BestKey));
        for (int i = 0; i < 75; i++) yield return null;
        StringAssert.Contains($"SCORE {MinigameHud.Number(game.Round.score)}  NEW RECORD!!  CAUGHT {game.Round.caught}", game.Hud.ResultText);
        Picture("result");
        Debug.Log($"CAMPUS fishing: {game.Round.score} points, rank {FishRules.Rank(game.Round.score)}, {game.Round.caught} caught");

        // Esc: back to the campus, by the disc
        yield return Press(KeyCode.Escape);
        yield return Until(() => boot.Place == CampusBootstrap.Campus && !boot.Busy, 27000, "back on the campus");
        Assert.IsNull(boot.Game);
        door = boot.Doors.FirstOrDefault(d => d.destination == FishParty.PlaceId);
        Assert.Less(Vector3.Distance(boot.Player.transform.position, door.outside), 0.5f, "back by the fishing's disc");
        for (int i = 0; i < 30; i++) yield return null;
        clip.End();
    }
}
