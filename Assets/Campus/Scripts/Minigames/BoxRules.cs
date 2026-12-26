using System;

namespace HasuCampus
{
    /// <summary>
    /// Carrying boxes into Kaho's room (M10b, #38): the rules, with no Unity in them (EditMode tests check the numbers).
    /// Borrowed (docs/data-not-from-the-dump.md, the user's OK 2026-12-25) from oli-broughton/open-stack-game (MIT:
    /// Stack.cs, BlockConfig.asset, DifficultyConfig.asset): a marker sweeps over the stack and one press sets the box
    /// down where it is; within 7.5% of the box's width is a perfect placement, and a run of perfect ones is rewarded.
    /// Written here from those rules, not ported code. Ours: rigid boxes that make the stack wobble instead of being cut,
    /// three lives, two stacks (single boxes left, double boxes right), fifteen boxes a round, and she stays where she
    /// stands (the story has no walk while carrying).
    /// </summary>
    public static class BoxRules
    {
        /// <summary>A round: this many boxes, this many lives.</summary>
        public const int Boxes = 15, Lives = 3;
        /// <summary>The marker's sweep there and back (s): 1.25 at first (BlockPingPongLoopTime), 0.04 less a box, down to 0.65.</summary>
        public static float Sweep(int placed, bool doubled) => Math.Max(0.65f, 1.25f - 0.04f * placed) / (doubled ? 1.15f : 1);
        /// <summary>How far the marker swings either side of the stack's middle (a share of the box's width).</summary>
        public const float Swing = 0.75f;

        /// <summary>Where the marker is (a share of the box's width, ±Swing) t s into its sweep.</summary>
        public static float MarkerAt(double t, float sweep)
        {
            double phase = t / sweep - Math.Floor(t / sweep);
            return (float)(Swing * (1 - 4 * Math.Abs(phase - 0.5)));
        }

        public enum Grade { Perfect, Good, Miss, Collapse, WrongStack }

        /// <summary>A placement's grade by how far off the middle it is (a share of the box's width).</summary>
        public static Grade Judge(float offset) =>
            Math.Abs(offset) <= 0.075f ? Grade.Perfect : Math.Abs(offset) <= 0.45f ? Grade.Good : Grade.Miss;

        /// <summary>The wobble a good (not perfect) placement adds to its stack, in percent: 40 a box's width off, half again for a double.</summary>
        public static float Wobble(float offset, bool doubled) => Math.Abs(offset) * 40 * (doubled ? 1.5f : 1);

        /// <summary>A box's points: 150 perfect, 100 good, half again for a double.</summary>
        public static int Points(Grade g, bool doubled) => (int)Math.Round((g == Grade.Perfect ? 150 : g == Grade.Good ? 100 : 0) * (doubled ? 1.5 : 1));

        /// <summary>The bonus for getting every box onto a stack.</summary>
        public const int ClearBonus = 200;

        public static string Rank(int score) => score >= 2400 ? "S" : score >= 1800 ? "A" : score >= 1200 ? "B" : "C";
    }

    /// <summary>
    /// A round of boxes, step by step (BoxParty plays it with the story's motions; tests play it directly): she lifts the
    /// next box (Space), holds it while the marker sweeps over the stack she faces (A/D picks the single or the double
    /// stack), and sets it down (Space). The lift and the setting down take as long as the motions do (given here). A
    /// stack that reaches its capacity (the room's height, given here) is carried further in and a fresh one starts in
    /// its place, its wobble gone (ours: the user, 2026-12-25).
    /// </summary>
    public sealed class BoxRound
    {
        public enum Phase { Ready, Lifting, Aiming, Placing, Result }

        readonly float liftTime, placeTime;
        readonly int[] capacity;
        readonly Random random;

        public Phase phase { get; private set; } = Phase.Ready;
        public float phaseTime { get; private set; }
        /// <summary>Which box this is (0-based), and whether it's a double.</summary>
        public int boxIndex { get; private set; }
        public bool doubled { get; private set; }
        /// <summary>The stack she faces: 0 the singles' (left), 1 the doubles' (right).</summary>
        public int stack { get; private set; }
        /// <summary>The marker now, and where the box went (shares of its width).</summary>
        public float marker { get; private set; }
        public float placedAt { get; private set; }
        public int lives { get; private set; } = BoxRules.Lives;
        public int score { get; private set; }
        public int perfectRun { get; private set; }
        public int perfects { get; private set; }
        public int goods { get; private set; }
        /// <summary>Each stack's boxes and wobble (percent), the boxes on stacks in all, and the stacks carried in.</summary>
        public readonly int[] height = new int[2];
        public int placed { get; private set; }
        public int carried { get; private set; }
        public readonly float[] wobble = new float[2];
        public BoxRules.Grade? lastGrade { get; private set; }
        public int lastPoints { get; private set; }
        /// <summary>The stack the last box went to (or fell from).</summary>
        public int lastStack { get; private set; }
        /// <summary>Counts up each time a box is graded (the view's cue to show it).</summary>
        public int graded { get; private set; }
        public bool cleared { get; private set; }

        float aimTime;
        /// <summary>How long she's aimed this box (s), and the marker's sweep for it: where the marker will be is MarkerAt(of them).</summary>
        public float aimClock => aimTime;
        public float sweep => BoxRules.Sweep(placed, doubled);

        public BoxRound(float liftTime, float placeTime, int seed, int singles = int.MaxValue, int doubles = int.MaxValue)
        {
            this.liftTime = liftTime;
            this.placeTime = placeTime;
            capacity = new[] { singles, doubles };
            random = new Random(seed);
            doubled = random.Next(2) == 1;
        }


        void To(Phase p)
        {
            phase = p;
            phaseTime = 0;
        }

        /// <summary>One step: dt (s), whether Space was just pressed, and a turn to the other stack (-1, 0, +1: A/D).</summary>
        public void Update(float dt, bool pressed, int turn)
        {
            if (phase == Phase.Result) return;
            phaseTime += dt;
            switch (phase)
            {
                case Phase.Ready:
                    if (pressed) To(Phase.Lifting);
                    break;
                case Phase.Lifting:
                    if (phaseTime >= liftTime) { aimTime = 0; To(Phase.Aiming); }
                    break;
                case Phase.Aiming:
                    if (turn != 0) stack = turn > 0 ? 1 : 0;
                    aimTime += dt;
                    marker = BoxRules.MarkerAt(aimTime, sweep);
                    if (pressed) { placedAt = marker; To(Phase.Placing); }
                    break;
                case Phase.Placing:
                    if (phaseTime >= placeTime) Grade();
                    break;
            }
        }

        void Grade()
        {
            int s = stack;
            var g = s != (doubled ? 1 : 0) ? BoxRules.Grade.WrongStack : BoxRules.Judge(placedAt);
            if (g == BoxRules.Grade.Good)
            {
                wobble[s] += BoxRules.Wobble(placedAt, doubled);
                if (wobble[s] >= 100) g = BoxRules.Grade.Collapse;
            }
            if (g == BoxRules.Grade.Perfect)
            {
                perfectRun++;
                perfects++;
                // (open-stack-game regrows the block at 4 and 8 perfect in a row; a rigid box steadies its stack instead)
                if (perfectRun == 4 || perfectRun == 8) wobble[s] = Math.Max(0, wobble[s] - 25);
            }
            else perfectRun = 0;
            if (g == BoxRules.Grade.Good) goods++;
            bool kept = g == BoxRules.Grade.Perfect || g == BoxRules.Grade.Good;
            if (kept)
            {
                height[s]++;
                placed++;
                if (height[s] >= capacity[s])
                {
                    // (full to the ceiling: carried further in, and a fresh stack begins)
                    height[s] = 0;
                    wobble[s] = 0;
                    carried++;
                }
            }
            else
            {
                lives--;
                // (a toppled stack loses its top and settles at 30%; a miss or the wrong stack leaves it as shaky as it was,
                // and at least 30%: open-stack-game's reset, which mustn't make a miss a way to steady a stack)
                wobble[s] = g == BoxRules.Grade.Collapse ? 30 : Math.Max(wobble[s], 30);
            }
            lastPoints = BoxRules.Points(g, doubled);
            score += lastPoints;
            lastGrade = g;
            lastStack = s;
            graded++;
            boxIndex++;
            if (lives <= 0 || boxIndex >= BoxRules.Boxes)
            {
                cleared = lives > 0 && placed == BoxRules.Boxes;
                if (cleared) score += BoxRules.ClearBonus;
                To(Phase.Result);
                return;
            }
            doubled = random.Next(2) == 1;
            To(Phase.Ready);
        }
    }
}
