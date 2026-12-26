using System.Collections;
using System.Collections.Generic;
using System.Linq;
using HasuCampus;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.TestTools;

/// <summary>
/// Rafting across 蓮ノ湖 (M10d): the campus's "Raft across the lake" disc, the raft off the pier, a few strokes, a
/// capsize from paddling on one side and Space to climb back on, the crossing paddled out (left and right in turn,
/// resting when spent), the lunge at the far shore, the result, and back to the campus by the disc. Records the PR's clip.
/// </summary>
public class CampusRaftingTest : CampusPlayModeTest
{
    CampusBootstrap boot;
    RaftParty game;
    bool recording = true;
    const string BestKey = "campus.rafting.best";
    int? bestWas;

    [TearDown]
    public void RestoreBest()
    {
        if (bestWas is int b) PlayerPrefs.SetInt(BestKey, b);
        else PlayerPrefs.DeleteKey(BestKey);
        PlayerPrefs.Save();
    }



    /// <summary>Paddle for up to `seconds`: a stroke when the last is done, on `only`'s side or in turn, resting below `rest`.</summary>
    IEnumerator Paddle(float seconds, int only = 0, float rest = 0, System.Func<bool> until = null)
    {
        var r = game.Round;
        int side = 1;
        for (int i = 0; i < seconds * 30 && r.phase == RaftRound.Phase.Paddling && !(until?.Invoke() ?? false); i++)
        {
            if (r.strokeSide == 0 && r.stamina >= rest)
            {
                int s = only != 0 ? only : side;
                side = -side;
                yield return Press(s > 0 ? KeyCode.D : KeyCode.A);
            }
            else yield return null;
        }
    }

    void Picture(string name) => Drawn(Camera.main, "unity_rafting_" + name, HudShots(boot));

    [UnityTest, Timeout(1800000)]
    public IEnumerator CrossTheLake()
    {
        LogAssert.ignoreFailingMessages = true; // the game's bundles have missing scripts here
        Time.captureFramerate = 30;
        bestWas = PlayerPrefs.HasKey(BestKey) ? PlayerPrefs.GetInt(BestKey) : (int?)null;
        PlayerPrefs.DeleteKey(BestKey);
        ForgetTips(RaftParty.TipSides, RaftParty.TipBranch);
        new GameObject("Main Camera") { tag = "MainCamera" }.AddComponent<Camera>();
        boot = new GameObject("Campus").AddComponent<CampusBootstrap>();
        boot.spawnMembers = false;
        for (int i = 0; i < 27000 && boot.state == CampusBootstrap.State.Loading; i++) yield return null;
        Assert.AreEqual(CampusBootstrap.State.Ready, boot.state);

        var cam = Camera.main;
        var door = boot.Doors.FirstOrDefault(d => d.destination == RaftParty.PlaceId);
        Assert.IsNotNull(door, "a disc to the rafting on the campus");
        var clip = ClipRecorder.Begin("rafting", cam, HudShots(boot), () => boot.Busy || !recording);
        boot.Player.PlaceAt(door.outside, door.yaw + 180);
        boot.Follow.yaw = door.yaw + 180;
        for (int i = 0; i < 300 && boot.Destination != RaftParty.PlaceId; i++)
        {
            var to = door.at - boot.Player.transform.position;
            var stick = Quaternion.Euler(0, -boot.Follow.yaw, 0) * new Vector3(to.x, 0, to.z).normalized;
            CampusBootstrap.VirtualStick = new Vector2(stick.x, stick.z);
            CampusBootstrap.VirtualRun = false;
            yield return null;
        }
        CampusBootstrap.VirtualStick = Vector2.zero;
        for (int i = 0; i < 20; i++) yield return null;
        Assert.AreEqual(CampusBootstrap.Act.IntoRoom, boot.Here, "E by the rafting's disc");
        Assert.AreEqual("Raft across the lake", boot.Prompt);
        Assert.IsTrue(boot.Interact());
        yield return Until(() => boot.Place == RaftParty.PlaceId && !boot.Busy, 27000, "on the lake");
        game = boot.Game as RaftParty;
        Assert.IsNotNull(game);
        game.KeyDown = k => down.Contains(k);
        Assert.IsNotNull(game.Raft, "the raft on her foot");
        Assert.IsNotNull(game.Oar, "the branch in her hand");
        yield return null;
        Assert.AreEqual("[A] [D] Paddle", game.Hud.HintText);
        Picture("start");

        // a few strokes in turn, then on the right again and again: she tips over
        yield return Paddle(1);
        Assert.AreEqual("Switch sides each stroke", game.Hud.TipText, "the strokes' tip, once");
        yield return Paddle(5);
        Assert.Greater(game.Round.across, 2, "under way");
        Picture("paddling");
        yield return Paddle(10, only: 1);
        Assert.AreEqual(1, game.Round.capsizes, "over she went");
        Assert.AreEqual("CAPSIZED", game.Hud.FlashText);
        yield return Until(() => game.Round.phase == RaftRound.Phase.Floating, 300, "in the water");
        Assert.IsNull(game.Raft, "the raft gone while she floats");
        Assert.Less(boot.Player.transform.position.y, LakePlace.WaterY - 1, "in the water to her chest");
        for (int i = 0; i < 20; i++) yield return null;
        Assert.AreEqual("Tap [Space] fast  Climb on", game.Hud.HintText);
        Picture("floating");
        for (int i = 0; i < 300 && game.Round.phase == RaftRound.Phase.Floating; i++) yield return Press(KeyCode.Space);
        Assert.AreEqual(RaftRound.Phase.Paddling, game.Round.phase, "back on");
        Assert.IsNotNull(game.Raft);
        // the rest of the way, out of the clip but for the last stretch
        recording = false;
        yield return Paddle(RaftRules.Limit, rest: 0.35f, until: () => { if (game.Round.Left < 12) recording = true; return false; });
        recording = true;
        Assert.AreEqual(RaftRound.Phase.Finished, game.Round.phase, $"across: {game.Round.across:F0} of 130 m at {game.Round.time:F0} s");
        for (int i = 0; i < 15; i++) yield return null;
        Assert.AreEqual("Made it across!", game.Hud.FlashText);
        Picture("finish");
        yield return Until(() => game.Round.phase == RaftRound.Phase.Result, 300, "the result");
        Assert.IsTrue(game.Round.finished);
        Assert.AreEqual(Mathf.RoundToInt(game.Round.time * 100), PlayerPrefs.GetInt(BestKey));
        for (int i = 0; i < 60; i++) yield return null;
        StringAssert.Contains($"TIME {MinigameHud.Stopwatch(game.Round.time)}  NEW RECORD!!  CAPSIZED 1", game.Hud.ResultText);
        Picture("result");
        Debug.Log($"CAMPUS rafting: across in {game.Round.time:F1} s, rank {RaftRules.Rank(game.Round.time, true)}, capsized {game.Round.capsizes}, {game.Round.strokes} strokes");

        yield return Press(KeyCode.Escape);
        yield return Until(() => boot.Place == CampusBootstrap.Campus && !boot.Busy, 27000, "back on the campus");
        Assert.IsNull(boot.Game);
        door = boot.Doors.FirstOrDefault(d => d.destination == RaftParty.PlaceId);
        Assert.Less(Vector3.Distance(boot.Player.transform.position, door.outside), 0.5f, "back by the rafting's disc");
        for (int i = 0; i < 30; i++) yield return null;
        clip.End();
    }
}
