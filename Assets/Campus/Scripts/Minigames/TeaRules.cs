using System;

namespace HasuCampus
{
    /// <summary>
    /// Tea in the club room (M10a, #37): the rules, with no Unity in them (EditMode tests check the numbers). The game
    /// has no minigames, so these are borrowed (docs/data-not-from-the-dump.md, the user's OK 2026-12-24): hold to pour
    /// into a 250 ml cup, overflow spills it, and the cup is scored by how near it is to the order, from
    /// JustKesha/coffee-shop-game (MIT: cup.gd, ingredient_pourable.gd, customer.gd); a patience clock that shrinks the
    /// tip, from LiteFeather1/pumpkin-cafe (MIT: Client.cs). Written here from those rules, not ported code. Our changes:
    /// one liquid poured to a target instead of the ingredients' ratios, the pour twice as fast (50 ml/s), the gauge
    /// telling less as the round goes on, and the round itself (six orders or two minutes).
    /// </summary>
    public static class TeaRules
    {
        /// <summary>The cup (ml), and the tilt before the tea comes and how fast it then pours (s, ml/s).</summary>
        public const float Cap = 250, PourDelay = 0.35f, PourRate = 50;
        /// <summary>A round: this many orders, or this long (s), whichever ends first.</summary>
        public const int Orders = 6;
        public const float RoundTime = 120;

        public enum Tier { Half, Standard, Full }
        public static float Target(Tier t) => t == Tier.Half ? 100 : t == Tier.Standard ? 175 : 225;
        public static string Name(Tier t) => t == Tier.Half ? "Half" : t == Tier.Standard ? "Standard" : "Full";

        public enum Grade { Perfect, Good, Miss, Spilled, Late, WrongGuest }

        /// <summary>How near the cup is to the order, 0-100 (cup.gd's similarity, on one liquid).</summary>
        public static float Accuracy(float volume, float target) =>
            Math.Max(0, Math.Min(100, 100 - Math.Abs(volume - target) / Cap * 100));

        /// <summary>A cup's grade by its accuracy: Perfect from 92 (±20 ml), Good from 80 (customer.gd's pass), else a miss.</summary>
        public static Grade Judge(float accuracy) => accuracy >= 92 ? Grade.Perfect : accuracy >= 80 ? Grade.Good : Grade.Miss;
        /// <summary>Those grades as ml either side of the order (8% and 20% of the cup): the gauge's bands.</summary>
        public const float PerfectWithin = Cap * 0.08f, GoodWithin = Cap * 0.2f;

        /// <summary>The points a grade is worth before the tip and the streak.</summary>
        public static int Base(Grade g) => g == Grade.Perfect ? 100 : g == Grade.Good ? 70 : 0;

        /// <summary>How long the guest waits (s): 25 for the first two orders, 20 for the next two, then 16.</summary>
        public static float Patience(int order) => order < 2 ? 25 : order < 4 ? 20 : 16;

        /// <summary>The tip, by the patience left (Client.cs): all of it for the first 30% of the wait, then down to a third.</summary>
        public static float Tip(float left, float max) => Math.Max(0.33f, Math.Min(1, left / (max * 0.7f)));

        /// <summary>A cup's score: its base by the tip, and 10% more for each cup in the streak before it.</summary>
        public static int Score(Grade g, float tip, int streak) => (int)Math.Round(Base(g) * tip * (1 + 0.1 * streak));

        /// <summary>The streak after a cup: a Perfect adds one, a Good keeps it, anything else ends it.</summary>
        public static int Streak(Grade g, int streak) => g == Grade.Perfect ? streak + 1 : g == Grade.Good ? streak : 0;

        public static string Rank(int score) => score >= 650 ? "S" : score >= 500 ? "A" : score >= 350 ? "B" : "C";

        /// <summary>What the gauge shows for an order: the millilitres (orders 1-2), and whether the fill fades past half (5-6).</summary>
        public static bool ShowsNumbers(int order) => order < 2;
        public static bool FadesPastHalf(int order) => order >= 4;
    }

    /// <summary>
    /// A round of tea, step by step (TeaParty plays it with the story's motions; tests play it directly): an order comes
    /// from a seated guest, she pours (Space held), finishes the pour, picks the guest to serve (A/D) and serves (Space).
    /// The finish and the serve take as long as the story's motions for them (mot_00_06191, mot_00_06201), given here.
    /// </summary>
    public sealed class TeaRound
    {
        public enum Phase { Order, Pouring, Finishing, Serving, Handing, Result }
        public struct Order
        {
            public int seat;
            public TeaRules.Tier tier;
            public float Target => TeaRules.Target(tier);
        }

        public readonly int seats;
        readonly float finishTime, handTime;
        readonly Random random;

        public Phase phase { get; private set; } = Phase.Order;
        /// <summary>How long the round has been in this phase (s).</summary>
        public float phaseTime { get; private set; }
        public Order order { get; private set; }
        /// <summary>Which order this is (0-based), the tea in the cup (ml), the guest chosen to serve.</summary>
        public int orderIndex { get; private set; }
        public float volume { get; private set; }
        public int chosen { get; private set; }
        public float patience { get; private set; }
        public float patienceMax { get; private set; }
        public float timeLeft { get; private set; } = TeaRules.RoundTime;
        public int score { get; private set; }
        public int streak { get; private set; }
        public int perfects { get; private set; }
        public int goods { get; private set; }
        /// <summary>The last cup's grade and points (null before the first).</summary>
        public TeaRules.Grade? lastGrade { get; private set; }
        public int lastPoints { get; private set; }
        /// <summary>How far the last cup was off its order (ml, + over), for a miss's cause.</summary>
        public float lastOff { get; private set; }
        /// <summary>The guest the last cup went to (whoever drinks it), or -1.</summary>
        public int servedSeat { get; private set; } = -1;
        /// <summary>Counts up each time a cup is graded (the view's cue to show it).</summary>
        public int graded { get; private set; }

        TeaRules.Grade? pending;

        public TeaRound(int seats, float finishTime, float handTime, int seed)
        {
            if (seats < 1) throw new ArgumentException("no one to serve");
            this.seats = seats;
            this.finishTime = finishTime;
            this.handTime = handTime;
            random = new Random(seed);
            NextOrder(-1);
        }

        void NextOrder(int lastSeat)
        {
            int seat = random.Next(seats);
            if (seats > 1 && seat == lastSeat) seat = (seat + 1 + random.Next(seats - 1)) % seats;
            order = new Order { seat = seat, tier = (TeaRules.Tier)random.Next(3) };
            patienceMax = patience = TeaRules.Patience(orderIndex);
            volume = 0;
            chosen = 0;
            pending = null;
            To(Phase.Order);
        }

        void To(Phase p)
        {
            phase = p;
            phaseTime = 0;
        }

        /// <summary>
        /// One step: dt (s), whether Space is held and was just pressed, and a turn of the guest picked (-1, 0, +1: A/D).
        /// </summary>
        public void Update(float dt, bool held, bool pressed, int turn)
        {
            if (phase == Phase.Result) return;
            phaseTime += dt;
            if (phase != Phase.Handing) timeLeft = Math.Max(0, timeLeft - dt);
            if (phase != Phase.Handing) patience = Math.Max(0, patience - dt);
            switch (phase)
            {
                case Phase.Order:
                    if (patience <= 0) { Grade(TeaRules.Grade.Late, -1); break; }
                    if (pressed) To(Phase.Pouring);
                    break;
                case Phase.Pouring:
                    if (phaseTime > TeaRules.PourDelay) volume += TeaRules.PourRate * Math.Min(dt, phaseTime - TeaRules.PourDelay);
                    if (volume > TeaRules.Cap) { volume = TeaRules.Cap; pending = TeaRules.Grade.Spilled; To(Phase.Finishing); }
                    else if (!held) To(Phase.Finishing);
                    break;
                case Phase.Finishing:
                    if (phaseTime < finishTime) break;
                    if (pending == TeaRules.Grade.Spilled) Grade(TeaRules.Grade.Spilled, -1);
                    else if (patience <= 0) Grade(TeaRules.Grade.Late, -1);
                    else To(Phase.Serving);
                    break;
                case Phase.Serving:
                    if (patience <= 0) { Grade(TeaRules.Grade.Late, -1); break; }
                    if (turn != 0) chosen = ((chosen + turn) % seats + seats) % seats;
                    if (pressed) To(Phase.Handing);
                    break;
                case Phase.Handing:
                    if (phaseTime < handTime) break;
                    var g = chosen != order.seat ? TeaRules.Grade.WrongGuest : TeaRules.Judge(TeaRules.Accuracy(volume, order.Target));
                    Grade(g, chosen);
                    break;
            }
            if (phase != Phase.Result && phase != Phase.Handing && timeLeft <= 0) To(Phase.Result);
        }

        void Grade(TeaRules.Grade g, int seat)
        {
            float tip = TeaRules.Tip(patience, patienceMax);
            lastPoints = TeaRules.Score(g, tip, streak);
            score += lastPoints;
            streak = TeaRules.Streak(g, streak);
            if (g == TeaRules.Grade.Perfect) perfects++;
            if (g == TeaRules.Grade.Good) goods++;
            lastGrade = g;
            lastOff = volume - order.Target;
            servedSeat = seat;
            graded++;
            int last = order.seat;
            orderIndex++;
            if (orderIndex >= TeaRules.Orders || timeLeft <= 0) To(Phase.Result);
            else NextOrder(last);
        }
    }
}
