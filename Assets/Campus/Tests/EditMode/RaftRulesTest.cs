using HasuCampus;
using NUnit.Framework;

/// <summary>Rafting's rules (RaftRules, RaftRound) by their numbers, as the borrowed rules give them (#40).</summary>
public class RaftRulesTest
{
    const float Dt = 1 / 30f;

    [Test]
    public void StrokeAndDrag()
    {
        Assert.AreEqual(0, RaftRules.Push(0), 1e-5);
        Assert.AreEqual(1, RaftRules.Push(0.25f), 1e-5); // (its height halfway through the push)
        Assert.AreEqual(0, RaftRules.Push(0.6f), 1e-5); // (the recovery pushes nothing)
        Assert.AreEqual(-(0.30f * 2 + 0.10f * 4), RaftRules.DragForward(2), 1e-5);
        Assert.AreEqual(-(1.5f * 2 + 0.9f * 4), RaftRules.DragSideways(2), 1e-5);
        Assert.Less(RaftRules.DragSideways(1), RaftRules.DragForward(1), "stronger sideways");
        Assert.AreEqual("S", RaftRules.Rank(60, true));
        Assert.AreEqual("A", RaftRules.Rank(80, true));
        Assert.AreEqual("B", RaftRules.Rank(110, true));
        Assert.AreEqual("C", RaftRules.Rank(111, true));
        Assert.AreEqual("—", RaftRules.Rank(30, false));
    }

    /// <summary>Paddle: a stroke whenever the last is done, alternating sides (or the side given), for up to `seconds`.</summary>
    static void Paddle(RaftRound r, float seconds, int only = 0, System.Func<bool> until = null, float rest = 0)
    {
        int side = 1;
        for (float t = 0; t < seconds && r.phase == RaftRound.Phase.Paddling && !(until?.Invoke() ?? false); t += Dt)
        {
            int stroke = 0;
            // (a stroke when the last is done, unless she's resting till her stamina is back above `rest`)
            if (r.strokeSide == 0 && r.stamina >= rest) { stroke = only != 0 ? only : side; side = -side; }
            r.Update(Dt, stroke, false);
        }
    }

    [Test]
    public void AlternatingStrokesCrossTheLake()
    {
        var r = new RaftRound(130, 25, 3.6f, 2.5f);
        Paddle(r, 200, rest: 0.35f);
        Assert.AreEqual(RaftRound.Phase.Finished, r.phase);
        Assert.IsTrue(r.finished);
        Assert.AreEqual(0, r.capsizes);
        Assert.Less(System.Math.Abs(r.off), 10, "straight on: the strokes' turns cancel");
        Assert.Less(r.time, RaftRules.Limit);
        for (int i = 0; i < 300 && r.phase != RaftRound.Phase.Result; i++) r.Update(Dt, 0, false);
        Assert.AreEqual(RaftRound.Phase.Result, r.phase);
    }

    [Test]
    public void StrokesOnOneSideTipHerOverAndSpaceGetsHerBack()
    {
        var r = new RaftRound(130, 25, 3.6f, 2.5f);
        Paddle(r, 20, only: 1);
        Assert.AreEqual(RaftRound.Phase.Capsized, r.phase);
        Assert.AreEqual(1, r.capsizes);
        Assert.AreEqual(0, r.speed, 1e-5);
        for (int i = 0; i < 300 && r.phase == RaftRound.Phase.Capsized; i++) r.Update(Dt, 0, false);
        Assert.AreEqual(RaftRound.Phase.Floating, r.phase);
        float t0 = r.time;
        for (int i = 0; i < 300 && r.phase == RaftRound.Phase.Floating; i++) r.Update(Dt, 0, i % 3 == 0);
        Assert.AreEqual(RaftRound.Phase.Paddling, r.phase);
        Assert.Less(r.time - t0, RaftRules.Float, "Space shortens the climb");
        Assert.AreEqual(0, r.balance, 1e-5);
    }

    [Test]
    public void ForcedStrokesWearTheBranchUntilItSnaps()
    {
        var r = new RaftRound(1000, 25, 3.6f, 2.5f);
        Paddle(r, 60, until: () => r.snapped);
        Assert.IsTrue(r.snapped, $"stamina {r.stamina:F2}, branch {r.branch}, {r.capsizes} capsized");
        Assert.Less(r.stamina, RaftRules.Tired);
    }

    [Test]
    public void TimeRunsOut()
    {
        var r = new RaftRound(130, 25, 3.6f, 2.5f);
        for (int i = 0; i < (RaftRules.Limit + 1) * 30 && r.phase != RaftRound.Phase.Result; i++) r.Update(Dt, 0, false);
        Assert.AreEqual(RaftRound.Phase.Result, r.phase);
        Assert.IsFalse(r.finished);
    }
}
