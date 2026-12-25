using System.Linq;
using HasuCampus;
using NUnit.Framework;

/// <summary>The tea's rules (TeaRules, TeaRound) by their numbers, as the borrowed rules give them (#37).</summary>
public class TeaRulesTest
{
    [Test]
    public void AccuracyAndGrades()
    {
        Assert.AreEqual(100, TeaRules.Accuracy(175, 175), 1e-4);
        Assert.AreEqual(92, TeaRules.Accuracy(195, 175), 1e-4); // ±20 ml is the edge of Perfect
        Assert.AreEqual(TeaRules.Grade.Perfect, TeaRules.Judge(TeaRules.Accuracy(195, 175)));
        Assert.AreEqual(TeaRules.Grade.Good, TeaRules.Judge(TeaRules.Accuracy(225, 175))); // ±50 ml, 80: customer.gd's pass
        Assert.AreEqual(TeaRules.Grade.Miss, TeaRules.Judge(TeaRules.Accuracy(230, 175)));
        Assert.AreEqual(0, TeaRules.Accuracy(1000, 0), 1e-4);
    }

    [Test]
    public void TipStreakScoreRank()
    {
        Assert.AreEqual(1, TeaRules.Tip(25, 25), 1e-4);
        Assert.AreEqual(1, TeaRules.Tip(17.5f, 25), 1e-4); // all of it for the first 30% of the wait
        Assert.AreEqual(0.5f, TeaRules.Tip(8.75f, 25), 1e-4);
        Assert.AreEqual(0.33f, TeaRules.Tip(0, 25), 1e-4);
        Assert.AreEqual(100, TeaRules.Score(TeaRules.Grade.Perfect, 1, 0));
        Assert.AreEqual(150, TeaRules.Score(TeaRules.Grade.Perfect, 1, 5));
        Assert.AreEqual(35, TeaRules.Score(TeaRules.Grade.Good, 0.5f, 0));
        Assert.AreEqual(0, TeaRules.Score(TeaRules.Grade.Spilled, 1, 3));
        Assert.AreEqual(3, TeaRules.Streak(TeaRules.Grade.Perfect, 2));
        Assert.AreEqual(2, TeaRules.Streak(TeaRules.Grade.Good, 2));
        Assert.AreEqual(0, TeaRules.Streak(TeaRules.Grade.Miss, 2));
        Assert.AreEqual(new[] { 25f, 25, 20, 20, 16, 16 }, new[] { 0, 1, 2, 3, 4, 5 }.Select(TeaRules.Patience));
        Assert.AreEqual("S", TeaRules.Rank(650));
        Assert.AreEqual("A", TeaRules.Rank(649));
        Assert.AreEqual("B", TeaRules.Rank(350));
        Assert.AreEqual("C", TeaRules.Rank(349));
    }

    const float Dt = 1 / 30f;

    /// <summary>Pour to a volume: Space held until the cup has it, then let go and wait out the finish.</summary>
    static void PourTo(TeaRound r, float ml)
    {
        r.Update(Dt, true, true, 0);
        while (r.phase == TeaRound.Phase.Pouring && r.volume + TeaRules.PourRate * Dt <= ml) r.Update(Dt, true, false, 0);
        r.Update(Dt, false, false, 0);
    }

    static void Wait(TeaRound r, TeaRound.Phase until)
    {
        for (int i = 0; i < 3000 && r.phase != until; i++) r.Update(Dt, false, false, 0);
        Assert.AreEqual(until, r.phase);
    }

    static void ServeTo(TeaRound r, int seat)
    {
        while (r.chosen != seat) r.Update(Dt, false, false, 1);
        r.Update(Dt, false, true, 0);
        Assert.AreEqual(TeaRound.Phase.Handing, r.phase);
    }

    [Test]
    public void PourTakesTheTiltThenFiftyAMillilitreSecond()
    {
        var r = new TeaRound(4, 1.6f, 5.3f, 1);
        r.Update(Dt, true, true, 0);
        Assert.AreEqual(TeaRound.Phase.Pouring, r.phase);
        for (int i = 0; i < 9; i++) r.Update(Dt, true, false, 0); // 0.33 s: still tilting
        Assert.AreEqual(0, r.volume, 1e-4);
        for (int i = 0; i < 31; i++) r.Update(Dt, true, false, 0); // 1.33 s in all: 1 s of pouring after the tilt
        Assert.AreEqual(TeaRules.PourRate * (40 * Dt - TeaRules.PourDelay), r.volume, 0.5f);
    }

    [Test]
    public void APerfectCupScoresAndTheNextOrderComes()
    {
        var r = new TeaRound(4, 1.6f, 5.3f, 7);
        var o = r.order;
        PourTo(r, o.Target);
        Assert.AreEqual(TeaRound.Phase.Finishing, r.phase);
        Wait(r, TeaRound.Phase.Serving);
        ServeTo(r, o.seat);
        Wait(r, TeaRound.Phase.Order);
        Assert.AreEqual(TeaRules.Grade.Perfect, r.lastGrade);
        Assert.AreEqual(100, r.score);
        Assert.AreEqual(1, r.streak);
        Assert.AreEqual(o.seat, r.servedSeat);
        Assert.AreEqual(1, r.orderIndex);
        Assert.AreNotEqual(o.seat, r.order.seat, "the next guest isn't the last");
    }

    [Test]
    public void OverflowSpillsAndTheWrongGuestScoresNothing()
    {
        var r = new TeaRound(4, 1.6f, 5.3f, 3);
        r.Update(Dt, true, true, 0);
        while (r.phase == TeaRound.Phase.Pouring) r.Update(Dt, true, false, 0);
        Assert.AreEqual(TeaRules.Cap, r.volume, 1e-3);
        Wait(r, TeaRound.Phase.Order);
        Assert.AreEqual(TeaRules.Grade.Spilled, r.lastGrade);
        Assert.AreEqual(-1, r.servedSeat);
        var o = r.order;
        PourTo(r, o.Target);
        Wait(r, TeaRound.Phase.Serving);
        ServeTo(r, (o.seat + 1) % 4);
        Wait(r, TeaRound.Phase.Order);
        Assert.AreEqual(TeaRules.Grade.WrongGuest, r.lastGrade);
        Assert.AreEqual(0, r.score);
    }

    [Test]
    public void WaitingTooLongLosesTheOrder()
    {
        var r = new TeaRound(2, 1.6f, 5.3f, 5);
        for (int i = 0; i < 25 * 30 + 2; i++) r.Update(Dt, false, false, 0);
        Assert.AreEqual(TeaRules.Grade.Late, r.lastGrade);
        Assert.AreEqual(1, r.orderIndex);
    }

    [Test]
    public void SixOrdersEndTheRound()
    {
        var r = new TeaRound(3, 1.6f, 5.3f, 11);
        for (int n = 0; n < TeaRules.Orders; n++)
        {
            var o = r.order;
            PourTo(r, o.Target);
            Wait(r, TeaRound.Phase.Serving);
            ServeTo(r, o.seat);
            for (int i = 0; i < 300 && r.phase == TeaRound.Phase.Handing; i++) r.Update(Dt, false, false, 0);
        }
        Assert.AreEqual(TeaRound.Phase.Result, r.phase);
        Assert.AreEqual(6, r.perfects);
        Assert.AreEqual(6, r.streak);
        // at most 100 × (1 + 1.1 + … + 1.5) = 750; the later guests' shorter patience trims their tips while she pours
        Assert.LessOrEqual(r.score, 750);
        Assert.Greater(r.score, 500);
    }
}
