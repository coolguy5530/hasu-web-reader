using HasuCampus;
using NUnit.Framework;

/// <summary>The boxes' rules (BoxRules, BoxRound) by their numbers, as the borrowed rules give them (#38).</summary>
public class BoxRulesTest
{
    [Test]
    public void SweepMarkerAndGrades()
    {
        Assert.AreEqual(1.25f, BoxRules.Sweep(0, false), 1e-5);
        Assert.AreEqual(1.25f - 0.04f * 5, BoxRules.Sweep(5, false), 1e-5);
        Assert.AreEqual(0.65f, BoxRules.Sweep(40, false), 1e-5); // its floor
        Assert.AreEqual(1.25f / 1.15f, BoxRules.Sweep(0, true), 1e-5); // a double's is quicker
        Assert.AreEqual(-BoxRules.Swing, BoxRules.MarkerAt(0, 1), 1e-5);
        Assert.AreEqual(BoxRules.Swing, BoxRules.MarkerAt(0.5, 1), 1e-5);
        Assert.AreEqual(0, BoxRules.MarkerAt(0.25, 1), 1e-5);
        Assert.AreEqual(BoxRules.Grade.Perfect, BoxRules.Judge(0.075f));
        Assert.AreEqual(BoxRules.Grade.Good, BoxRules.Judge(-0.2f));
        Assert.AreEqual(BoxRules.Grade.Good, BoxRules.Judge(0.45f));
        Assert.AreEqual(BoxRules.Grade.Miss, BoxRules.Judge(0.46f));
    }

    [Test]
    public void PointsWobbleRank()
    {
        Assert.AreEqual(150, BoxRules.Points(BoxRules.Grade.Perfect, false));
        Assert.AreEqual(225, BoxRules.Points(BoxRules.Grade.Perfect, true));
        Assert.AreEqual(100, BoxRules.Points(BoxRules.Grade.Good, false));
        Assert.AreEqual(0, BoxRules.Points(BoxRules.Grade.WrongStack, true));
        Assert.AreEqual(10, BoxRules.Wobble(0.25f, false), 1e-4);
        Assert.AreEqual(15, BoxRules.Wobble(-0.25f, true), 1e-4);
        Assert.AreEqual("S", BoxRules.Rank(2400));
        Assert.AreEqual("A", BoxRules.Rank(2399));
        Assert.AreEqual("B", BoxRules.Rank(1200));
        Assert.AreEqual("C", BoxRules.Rank(1199));
    }

    const float Dt = 1 / 30f;

    /// <summary>One box: lift it, face a stack (its own unless told), wait for the marker to be near `at`, set it down.</summary>
    static void Box(BoxRound r, float at, int stack = -1)
    {
        r.Update(Dt, true, 0);
        for (int i = 0; i < 600 && r.phase == BoxRound.Phase.Lifting; i++) r.Update(Dt, false, 0);
        Assert.AreEqual(BoxRound.Phase.Aiming, r.phase);
        if (stack < 0) stack = r.doubled ? 1 : 0;
        r.Update(Dt, false, stack == 1 ? 1 : -1);
        // (finer steps while aiming: at 30 a second the marker moves up to 0.08 of a box between frames)
        for (int i = 0; i < 2400 && System.Math.Abs(r.marker - at) > 0.03f; i++) r.Update(1 / 240f, false, 0);
        r.Update(1 / 240f, true, 0);
        Assert.AreEqual(BoxRound.Phase.Placing, r.phase);
        for (int i = 0; i < 600 && r.phase == BoxRound.Phase.Placing; i++) r.Update(Dt, false, 0);
    }

    [Test]
    public void APerfectBoxStacksAndScores()
    {
        var r = new BoxRound(2.4f, 2.5f, 7);
        bool doubled = r.doubled;
        Box(r, 0);
        Assert.AreEqual(BoxRules.Grade.Perfect, r.lastGrade);
        Assert.AreEqual(doubled ? 225 : 150, r.score);
        Assert.AreEqual(1, r.height[doubled ? 1 : 0]);
        Assert.AreEqual(1, r.perfectRun);
        Assert.AreEqual(BoxRound.Phase.Ready, r.phase);
    }

    [Test]
    public void OffCentreWobblesAndTheWrongStackCostsALife()
    {
        var r = new BoxRound(2.4f, 2.5f, 3);
        int s = r.doubled ? 1 : 0;
        bool doubled = r.doubled;
        Box(r, 0.3f);
        Assert.AreEqual(BoxRules.Grade.Good, r.lastGrade);
        Assert.AreEqual(BoxRules.Wobble(r.placedAt, doubled), r.wobble[s], 1e-3);
        Assert.AreEqual(0, r.perfectRun);
        int wrong = r.doubled ? 0 : 1;
        Box(r, 0, wrong);
        Assert.AreEqual(BoxRules.Grade.WrongStack, r.lastGrade);
        Assert.AreEqual(BoxRules.Lives - 1, r.lives);
        Assert.AreEqual(30, r.wobble[wrong], 1e-4);
    }

    [Test]
    public void AMissLeavesAShakyStackShaky()
    {
        var r = new BoxRound(2.4f, 2.5f, 17);
        // off-centre boxes, each on its own stack, until one stack is over 30% (0.4 off adds 16, 24 for a double)
        int s = -1;
        for (int n = 0; n < 6 && s < 0; n++)
        {
            Box(r, 0.4f);
            if (r.wobble[r.lastStack] > 30) s = r.lastStack;
        }
        Assert.GreaterOrEqual(s, 0, "a stack over 30%");
        float before = r.wobble[s];
        Box(r, BoxRules.Swing, s); // (a miss on it, or the wrong stack: neither steadies it)
        Assert.That(r.lastGrade == BoxRules.Grade.Miss || r.lastGrade == BoxRules.Grade.WrongStack);
        Assert.AreEqual(before, r.wobble[s], 1e-3, "a miss doesn't steady it");
    }

    [Test]
    public void ThreeMissesEndTheRound()
    {
        var r = new BoxRound(2.4f, 2.5f, 5);
        for (int n = 0; n < 3; n++) Box(r, BoxRules.Swing);
        Assert.AreEqual(BoxRound.Phase.Result, r.phase);
        Assert.AreEqual(0, r.lives);
        Assert.AreEqual(3, r.boxIndex);
        Assert.IsFalse(r.cleared);
    }

    [Test]
    public void AFullStackIsCarriedIn()
    {
        var r = new BoxRound(2.4f, 2.5f, 13, singles: 2, doubles: 2);
        for (int n = 0; n < 5; n++) Box(r, 0.3f); // (off-centre: each adds wobble, which carrying the stack in takes away)
        Assert.AreEqual(5, r.placed);
        Assert.GreaterOrEqual(r.carried, 1);
        Assert.Less(r.height[0], 2);
        Assert.Less(r.height[1], 2);
        Assert.AreEqual(BoxRules.Lives, r.lives);
    }

    [Test]
    public void FifteenPerfectBoxesClearTheRound()
    {
        var r = new BoxRound(2.4f, 2.5f, 11);
        int expected = 0;
        for (int n = 0; n < BoxRules.Boxes; n++)
        {
            expected += BoxRules.Points(BoxRules.Grade.Perfect, r.doubled);
            Box(r, 0);
        }
        Assert.AreEqual(BoxRound.Phase.Result, r.phase);
        Assert.IsTrue(r.cleared);
        Assert.AreEqual(BoxRules.Boxes, r.placed);
        Assert.AreEqual(expected + BoxRules.ClearBonus, r.score);
        Assert.AreEqual("S", BoxRules.Rank(r.score));
    }
}
