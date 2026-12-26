using System;

namespace HasuCampus
{
    /// <summary>
    /// Fishing at 蓮ノ湖's pier (M10c, #39): the rules, with no Unity in them (EditMode tests check the numbers). Borrowed
    /// (docs/data-not-from-the-dump.md, the user's OK 2026-12-25) from masafykun/sea-fishing (MIT: FishingGameManager.cs:
    /// the bite window, the line's tension kept in a drifting safe zone, snapping and slack, the catch's progress, the
    /// combo and the difficulty) and Animal Crossing (Nookipedia, "Catching fish": one to four nibbles, then the bite).
    /// Written here from those rules, not ported code. Ours: no cast (the story's rods come with their line out), three
    /// kinds of fish (common, uncommon, rare: their difficulty, pull and points), the fish's tug scaled as below, a
    /// session of 120 s, and the ranks.
    /// </summary>
    public static class FishRules
    {
        public const float Session = 120;
        /// <summary>The wait for a bite (s), shorter as the difficulty rises (to 78% at level 15).</summary>
        public const float MinWait = 1.8f, MaxWait = 5.2f;
        public static float WaitScale(int level) => 1 - 0.22f * Math.Min(level, 15) / 15f;
        /// <summary>How long a bite waits for the press (s): 1.36, less for a higher level and a harder fish, down to 0.55.</summary>
        public static float BiteWindow(int level, float fishDiff) => Math.Max(0.55f, Math.Min(1.36f, 1.36f - (level - 1) * 0.045f - fishDiff * 0.025f));
        /// <summary>The line snaps at this tension; below this it's slack.</summary>
        public const float Snap = 0.97f, Slack = 0.04f;

        public struct Fish
        {
            public string name;
            public float diff, strength;
            public int points;
        }

        /// <summary>Ours: the kinds of fish, how often they come (of 100), and what they're worth.</summary>
        public static readonly (Fish fish, int weight)[] Kinds =
        {
            (new Fish { name = "Common", diff = 0, strength = 1f, points = 120 }, 60),
            (new Fish { name = "Uncommon", diff = 2, strength = 1.5f, points = 260 }, 30),
            (new Fish { name = "Rare", diff = 4, strength = 2f, points = 450 }, 10),
        };

        /// <summary>The level: 1, a step for every 3 fish caught and every 1800 points, to 15.</summary>
        public static int Level(int caught, int score) => Math.Max(1, Math.Min(15, 1 + caught / 3 + score / 1800));

        /// <summary>The safe zone's middle and width at t s into the fight.</summary>
        public static float SafeCentre(double t, int level, float fishDiff) =>
            Clamp(0.53f + (float)Math.Sin(t * (0.55 + level * 0.055)) * 0.08f + (float)Math.Sin(t * 1.73 + fishDiff) * 0.025f, 0.26f, 0.74f);
        public static float SafeWidth(int level, Fish f) =>
            Clamp(0.34f - level * 0.012f - f.diff * 0.01f - (f.strength - 1) * 0.02f, 0.12f, 0.32f);

        /// <summary>How fast the tension rises while held and falls while not (per s).</summary>
        public static float Rise(int level, Fish f) => 0.32f + f.strength * 0.05f + level * 0.012f;
        public static float Fall(int level) => 0.24f + level * 0.011f;
        /// <summary>The fish's tug on the tension (per s) at t: a slow wander and a swing (ours: by 0.6 + 0.04 a level, and its pull).</summary>
        public static float Tug(double t, int level, Fish f) =>
            ((Noise(t * 0.9, f.diff * 0.37) - 0.5f) * 0.24f + (float)Math.Sin(t * (1.35 + f.diff * 0.21)) * 0.12f) * (0.6f + 0.04f * level) * f.strength;
        /// <summary>The catch's progress a second, by the fish and the level.</summary>
        public static float CatchRate(int level, Fish f) => Clamp(0.32f - f.strength * 0.028f - level * 0.008f, 0.10f, 0.30f);
        /// <summary>The escape meter's rise while the line is slack, and its fall otherwise (per s).</summary>
        public static float EscapeRise(int level) => 0.36f + level * 0.035f;
        public const float EscapeFall = 0.55f;
        /// <summary>The combo's multiplier: 15% more for each catch in a row after the first, to 12 of them (2.8 times).</summary>
        public static float Combo(int combo) => 1 + Math.Min(Math.Max(combo - 1, 0), 12) * 0.15f;

        public static string Rank(int score) => score >= 2500 ? "S" : score >= 1600 ? "A" : score >= 900 ? "B" : "C";

        static float Clamp(float x, float a, float b) => Math.Max(a, Math.Min(b, x));

        /// <summary>Smooth value noise, 0-1 (a stand-in for Unity's Perlin noise, which the rules can't call).</summary>
        public static float Noise(double x, double y)
        {
            int xi = (int)Math.Floor(x), yi = (int)Math.Floor(y);
            double fx = x - xi, fy = y - yi;
            double u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
            double a = Hash(xi, yi), b = Hash(xi + 1, yi), c = Hash(xi, yi + 1), d = Hash(xi + 1, yi + 1);
            return (float)(a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v);
        }

        static double Hash(int x, int y)
        {
            unchecked
            {
                uint h = (uint)(x * 374761393 + y * 668265263);
                h = (h ^ (h >> 13)) * 1274126177;
                return (h ^ (h >> 16)) / (double)uint.MaxValue;
            }
        }
    }

    /// <summary>
    /// A session at the pier, step by step (FishParty plays it with the story's motions; tests play it directly): she
    /// waits with her rod out while a fish nibbles, presses when it bites, then holds and lets go of Space to keep the
    /// line's tension in the safe zone until it's landed; landing it takes as long as the story's motions do (given).
    /// </summary>
    public sealed class FishRound
    {
        public enum Phase { Waiting, Bite, Fight, Landing, Lost, Result }
        public enum Loss { None, Scared, Late, Snapped, Escaped }
        const float LostTime = 1.2f;

        readonly float landTime;
        readonly Random random;

        public Phase phase { get; private set; } = Phase.Waiting;
        public float phaseTime { get; private set; }
        public float timeLeft { get; private set; } = FishRules.Session;
        public FishRules.Fish fish { get; private set; }
        public int level => FishRules.Level(caught, score);
        /// <summary>In the fight: the tension, the safe zone, the catch's progress and the escape meter (all 0-1).</summary>
        public float tension { get; private set; }
        public float safeCentre { get; private set; }
        public float safeWidth { get; private set; }
        public float progress { get; private set; }
        public float escape { get; private set; }
        /// <summary>The nibbles to come before the bite, and how many have come (the view's cue for each).</summary>
        public int nibbles { get; private set; }
        public int nibbled { get; private set; }
        public float biteWindow { get; private set; }
        public int score { get; private set; }
        public int caught { get; private set; }
        public int combo { get; private set; }
        public int lastPoints { get; private set; }
        public Loss lastLoss { get; private set; }
        /// <summary>Counts up each time a fish is landed or lost (the view's cue).</summary>
        public int ended { get; private set; }

        float wait, nibbleEvery;

        public FishRound(float landTime, int seed)
        {
            this.landTime = landTime;
            random = new Random(seed);
            NextFish();
        }

        float Between(float a, float b) => a + (float)random.NextDouble() * (b - a);

        void NextFish()
        {
            int roll = random.Next(100), sum = 0;
            fish = FishRules.Kinds[0].fish;
            foreach (var (f, w) in FishRules.Kinds) { sum += w; if (roll < sum) { fish = f; break; } }
            wait = Between(FishRules.MinWait, FishRules.MaxWait) * FishRules.WaitScale(level);
            nibbles = 1 + random.Next(4);
            nibbleEvery = wait / (nibbles + 1);
            nibbled = 0;
            To(Phase.Waiting);
        }

        void To(Phase p)
        {
            phase = p;
            phaseTime = 0;
        }

        /// <summary>One step: dt (s), whether Space is held and was just pressed.</summary>
        public void Update(float dt, bool held, bool pressed)
        {
            if (phase == Phase.Result) return;
            phaseTime += dt;
            if (phase != Phase.Landing) timeLeft = Math.Max(0, timeLeft - dt);
            switch (phase)
            {
                case Phase.Waiting:
                    if (pressed) { Lose(Loss.Scared); break; }
                    while (nibbled < nibbles && phaseTime >= nibbleEvery * (nibbled + 1)) nibbled++;
                    if (phaseTime >= wait)
                    {
                        biteWindow = FishRules.BiteWindow(level, fish.diff);
                        To(Phase.Bite);
                    }
                    break;
                case Phase.Bite:
                    if (pressed)
                    {
                        tension = 0.45f;
                        progress = escape = 0;
                        To(Phase.Fight);
                    }
                    else if (phaseTime >= biteWindow) Lose(Loss.Late);
                    break;
                case Phase.Fight:
                    Fight(dt, held);
                    break;
                case Phase.Landing:
                    if (phaseTime >= landTime) NextOrEnd();
                    break;
                case Phase.Lost:
                    if (phaseTime >= LostTime) NextOrEnd();
                    break;
            }
            if (timeLeft <= 0 && phase != Phase.Landing && phase != Phase.Result) To(Phase.Result);
        }

        void Fight(float dt, bool held)
        {
            int lv = level;
            safeCentre = FishRules.SafeCentre(phaseTime, lv, fish.diff);
            safeWidth = FishRules.SafeWidth(lv, fish);
            tension += (held ? FishRules.Rise(lv, fish) : -FishRules.Fall(lv)) * dt + FishRules.Tug(phaseTime, lv, fish) * dt;
            tension = Math.Max(0, Math.Min(1, tension));
            if (tension >= FishRules.Snap) { Lose(Loss.Snapped); return; }
            escape = tension <= FishRules.Slack ? escape + FishRules.EscapeRise(lv) * dt : Math.Max(0, escape - FishRules.EscapeFall * dt);
            if (escape >= 1) { Lose(Loss.Escaped); return; }
            bool inZone = Math.Abs(tension - safeCentre) <= safeWidth / 2;
            float rate = FishRules.CatchRate(lv, fish);
            progress += (held ? (inZone ? rate : 0.25f * rate) : -0.08f * rate) * dt;
            progress = Math.Max(0, progress);
            if (progress >= 1)
            {
                progress = 1;
                combo++;
                caught++;
                lastPoints = (int)Math.Round(fish.points * FishRules.Combo(combo));
                score += lastPoints;
                lastLoss = Loss.None;
                ended++;
                To(Phase.Landing);
            }
        }

        void Lose(Loss why)
        {
            combo = 0;
            lastPoints = 0;
            lastLoss = why;
            ended++;
            To(Phase.Lost);
        }

        void NextOrEnd()
        {
            if (timeLeft <= 0) To(Phase.Result);
            else NextFish();
        }
    }
}
