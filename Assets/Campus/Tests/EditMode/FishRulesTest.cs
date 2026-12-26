using HasuCampus;
using NUnit.Framework;

/// <summary>The fishing's rules (FishRules, FishRound) by their numbers, as the borrowed rules give them (#39).</summary>
public class FishRulesTest
{
    [Test]
    public void Numbers()
    {
        Assert.AreEqual(1.36f, FishRules.BiteWindow(1, 0), 1e-5);
        Assert.AreEqual(1.36f - 14 * 0.045f - 4 * 0.025f, FishRules.BiteWindow(15, 4), 1e-5);
        Assert.AreEqual(0.55f, FishRules.BiteWindow(40, 10), 1e-5);
        Assert.AreEqual(1f, FishRules.Combo(1), 1e-5);
        Assert.AreEqual(1.15f, FishRules.Combo(2), 1e-5);
        Assert.AreEqual(2.8f, FishRules.Combo(40), 1e-5);
        Assert.AreEqual(1, FishRules.Level(0, 0));
        Assert.AreEqual(2, FishRules.Level(3, 0));
        Assert.AreEqual(2, FishRules.Level(0, 1800));
        Assert.AreEqual(15, FishRules.Level(300, 0));
        var common = FishRules.Kinds[0].fish;
        Assert.AreEqual(0.32f, FishRules.SafeWidth(1, common), 1e-5); // (0.328, at its 0.32 cap)
        Assert.AreEqual(0.34f - 5 * 0.012f, FishRules.SafeWidth(5, common), 1e-5);
        Assert.AreEqual(0.12f, FishRules.SafeWidth(15, FishRules.Kinds[2].fish), 1e-5);
        Assert.AreEqual(0.32f - 0.028f - 0.008f, FishRules.CatchRate(1, common), 1e-5);
        for (double t = 0; t < 30; t += 0.37)
        {
            float c = FishRules.SafeCentre(t, 5, 2);
            Assert.That(c >= 0.26f && c <= 0.74f);
            float n = FishRules.Noise(t, t * 0.3);
            Assert.That(n >= 0 && n <= 1);
        }
        Assert.AreEqual("S", FishRules.Rank(2500));
        Assert.AreEqual("A", FishRules.Rank(1600));
        Assert.AreEqual("B", FishRules.Rank(900));
        Assert.AreEqual("C", FishRules.Rank(899));
    }

    const float Dt = 1 / 30f;

    static void Until(FishRound r, FishRound.Phase p, System.Func<bool> held = null)
    {
        for (int i = 0; i < 30 * 200 && r.phase != p && r.phase != FishRound.Phase.Result; i++)
            r.Update(Dt, held?.Invoke() ?? false, false);
    }

    /// <summary>Struck at the bite, then held below the zone's middle and let go above it, till it's landed or lost.</summary>
    static void Fight(FishRound r, System.Func<bool> held = null)
    {
        Until(r, FishRound.Phase.Bite);
        if (r.phase == FishRound.Phase.Result) return;
        r.Update(Dt, false, true);
        Assert.AreEqual(FishRound.Phase.Fight, r.phase);
        held ??= () => r.tension < r.safeCentre;
        for (int i = 0; i < 30 * 120 && r.phase == FishRound.Phase.Fight; i++) r.Update(Dt, held(), false);
    }

    [Test]
    public void KeepingTheLineInTheZoneLandsTheFish()
    {
        var r = new FishRound(2.9f, 3);
        int points = r.fish.points;
        Fight(r);
        Assert.AreEqual(FishRound.Phase.Landing, r.phase);
        Assert.AreEqual(1, r.caught);
        Assert.AreEqual(points, r.score); // (the first in a row: no combo yet)
        Until(r, FishRound.Phase.Waiting);
        Assert.AreEqual(FishRound.Phase.Waiting, r.phase);
    }

    [Test]
    public void PressingEarlyScaresItAndLateLosesIt()
    {
        var r = new FishRound(2.9f, 5);
        r.Update(Dt, true, true);
        Assert.AreEqual(FishRound.Phase.Lost, r.phase);
        Assert.AreEqual(FishRound.Loss.Scared, r.lastLoss);
        Until(r, FishRound.Phase.Waiting);
        Until(r, FishRound.Phase.Bite);
        Assert.Greater(r.nibbled, 0, "nibbles before the bite");
        Assert.LessOrEqual(r.nibbles, 4);
        Until(r, FishRound.Phase.Lost);
        Assert.AreEqual(FishRound.Loss.Late, r.lastLoss);
    }

    [Test]
    public void HoldingSnapsTheLineAndSlackLetsItGo()
    {
        var r = new FishRound(2.9f, 7);
        Fight(r, () => true);
        Assert.AreEqual(FishRound.Loss.Snapped, r.lastLoss);
        Until(r, FishRound.Phase.Waiting);
        Fight(r, () => false);
        Assert.AreEqual(FishRound.Loss.Escaped, r.lastLoss);
        Assert.AreEqual(0, r.combo);
    }

    [Test]
    public void TheSessionEndsAfterTwoMinutes()
    {
        var r = new FishRound(2.9f, 11);
        int fish = 0;
        while (r.phase != FishRound.Phase.Result && fish++ < 60)
        {
            Fight(r);
            Until(r, FishRound.Phase.Waiting);
        }
        Assert.AreEqual(FishRound.Phase.Result, r.phase);
        Assert.Greater(r.caught, 2);
        Assert.Greater(r.score, 0);
    }
}
