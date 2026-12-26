using System;

namespace HasuCampus
{
    /// <summary>
    /// Rafting across 蓮ノ湖 (M10d, #40): the rules, with no Unity in them (EditMode tests check the numbers). Borrowed
    /// (docs/data-not-from-the-dump.md, the user's OK 2026-12-25) from suhasaraos/local-ai-agent-team-game (MIT:
    /// game/src/kayak/physics.js): a stroke on one side pushes the boat on and turns it away from that side, its thrust a
    /// half sine over half the stroke's cycle, 3.4 m/s² and 0.55 rad/s² at its height; stamina drained by strokes and
    /// regained in rest, the thrust weaker when it's low; water drag much stronger sideways than forwards. Written here
    /// from those rules, not ported code. Ours: the course (from the pier straight across to the far shore, as the
    /// story's crossing is, 104-ep1-part8), the balance (strokes on the same side, and forcing it when spent, tip the
    /// raft; it capsizes at full and she climbs back on with Space), the branch she paddles with (forced strokes wear
    /// it, and at none left it snaps: the stick that's left pushes less), the time limit and the ranks.
    /// </summary>
    public static class RaftRules
    {
        /// <summary>A stroke's cycle (cycles a second) and the share of it that pushes.</summary>
        public const float StrokeRate = 1.15f, PushShare = 0.5f;
        /// <summary>A stroke's thrust and turn at their height (m/s², rad/s²).</summary>
        public const float Thrust = 3.4f, Yaw = 0.55f;
        /// <summary>The thrust a stroke gives `phase` (0-1) through its cycle: a half sine while it pushes, then none.</summary>
        public static float Push(float phase) => phase < PushShare ? (float)Math.Sin(Math.PI * phase / PushShare) : 0;
        public static float StrokeTime => 1 / StrokeRate;

        /// <summary>Stamina (0-1): a stroke's cost, regained a second at rest, and below Tired the thrust is 55%.</summary>
        public const float StrokeCost = 0.06f, Rest = 0.11f, Tired = 0.2f, TiredThrust = 0.55f;

        /// <summary>The water's drag on the raft's speed forwards and sideways (m/s², by its speed v).</summary>
        public static float DragForward(float v) => -(0.30f * v + 0.10f * v * Math.Abs(v));
        public static float DragSideways(float v) => -(1.5f * v + 0.9f * v * Math.Abs(v));
        /// <summary>How the raft's turning slows: by this share a second (exp(-1.7 t)).</summary>
        public const float TurnDamping = 1.7f;

        /// <summary>Ours: the balance (0-1) a stroke on the same side as the last two costs, and a forced one (spent).</summary>
        public const float SameSide = 0.35f, Forced = 0.25f, Steady = 0.3f;
        /// <summary>Ours: how long she floats after capsizing (s), less for each press of Space as she climbs back.</summary>
        public const float Float = 2.5f, Climb = 0.4f;
        /// <summary>Ours: the branch's wear for a forced stroke (of 100), and what the snapped stick still pushes.</summary>
        public const float Wear = 20, Snapped = 0.65f;
        /// <summary>Ours: the time allowed (s), and the ranks by the time taken.</summary>
        public const float Limit = 180;

        public static string Rank(float time, bool finished) =>
            !finished ? "—" : time <= 60 ? "S" : time <= 80 ? "A" : time <= 110 ? "B" : "C";
    }

    /// <summary>
    /// A crossing, step by step (RaftParty plays it with the story's motions; tests play it directly). The raft's state
    /// is in the lake's plane: its distance across (forward from the start), how far off the line (right +), its heading
    /// (radians off straight across, right +), and its speeds. A/D strokes on the left or right side; Space climbs back on.
    /// </summary>
    public sealed class RaftRound
    {
        public enum Phase { Paddling, Capsized, Floating, Finished, Result }

        readonly float course, halfWidth, capsizeTime, lungeTime;

        public Phase phase { get; private set; } = Phase.Paddling;
        public float phaseTime { get; private set; }
        public float time { get; private set; }
        /// <summary>Across (m from the start) and off the line (m, right +), heading (rad, right +), speeds forward and sideways (m/s), turning (rad/s).</summary>
        public float across { get; private set; }
        public float off { get; private set; }
        public float heading { get; private set; }
        public float speed { get; private set; }
        public float sideways { get; private set; }
        public float turning { get; private set; }
        public float stamina { get; private set; } = 1;
        public float balance { get; private set; }
        public float branch { get; private set; } = 100;
        public bool snapped => branch <= 0;
        public int capsizes { get; private set; }
        public int strokes { get; private set; }
        /// <summary>The stroke under way: its side (-1 left, +1 right, 0 none) and how far through its cycle (0-1).</summary>
        public int strokeSide { get; private set; }
        public float strokePhase { get; private set; }
        public bool finished { get; private set; }
        public float Left => course - across;

        int lastSide, sameRun, pending;
        float floatLeft;

        /// <summary>A crossing `course` m long in a lane `halfWidth` m either side; capsizing and the finish take as long as their motions.</summary>
        public RaftRound(float course, float halfWidth, float capsizeTime, float lungeTime)
        {
            this.course = course;
            this.halfWidth = halfWidth;
            this.capsizeTime = capsizeTime;
            this.lungeTime = lungeTime;
        }

        void To(Phase p)
        {
            phase = p;
            phaseTime = 0;
        }

        /// <summary>One step: dt (s), a stroke asked for (-1 A, +1 D, 0 none), whether Space was just pressed.</summary>
        public void Update(float dt, int stroke, bool space)
        {
            phaseTime += dt;
            if (phase == Phase.Result) return;
            if (phase != Phase.Finished) time += dt;
            switch (phase)
            {
                case Phase.Paddling:
                    // (a stroke asked for while one is under way comes next, so quick A/D in turn isn't lost)
                    if (stroke != 0) pending = stroke;
                    if (pending != 0 && strokeSide == 0) { Stroke(pending); pending = 0; }
                    Move(dt);
                    if (balance >= 1) { Capsize(); break; }
                    if (across >= course) { finished = true; To(Phase.Finished); }
                    break;
                case Phase.Capsized:
                    Drift(dt);
                    if (phaseTime >= capsizeTime) { floatLeft = RaftRules.Float; To(Phase.Floating); }
                    break;
                case Phase.Floating:
                    if (space) floatLeft -= RaftRules.Climb;
                    floatLeft -= dt;
                    if (floatLeft <= 0) { balance = 0; To(Phase.Paddling); }
                    break;
                case Phase.Finished:
                    Drift(dt);
                    if (phaseTime >= lungeTime) To(Phase.Result);
                    break;
            }
            if (phase != Phase.Result && phase != Phase.Finished && time >= RaftRules.Limit) To(Phase.Result);
        }

        void Stroke(int side)
        {
            bool forced = stamina < RaftRules.Tired;
            sameRun = side == lastSide ? sameRun + 1 : 1;
            lastSide = side;
            if (sameRun >= 3) balance += RaftRules.SameSide;
            if (forced)
            {
                balance += RaftRules.Forced;
                if (!snapped) branch = Math.Max(0, branch - RaftRules.Wear);
            }
            stamina = Math.Max(0, stamina - RaftRules.StrokeCost);
            strokeSide = side;
            strokePhase = 0;
            strokes++;
        }

        void Move(float dt)
        {
            float push = 0;
            if (strokeSide != 0)
            {
                push = RaftRules.Push(strokePhase) * (stamina < RaftRules.Tired ? RaftRules.TiredThrust : 1) * (snapped ? RaftRules.Snapped : 1);
                // (a stroke on the right turns her left, and on the left right)
                turning += -strokeSide * RaftRules.Yaw * push * dt;
                strokePhase += RaftRules.StrokeRate * dt;
                if (strokePhase >= 1) { strokeSide = 0; strokePhase = 0; }
            }
            else stamina = Math.Min(1, stamina + RaftRules.Rest * dt);
            speed += (RaftRules.Thrust * push + RaftRules.DragForward(speed)) * dt;
            balance = Math.Max(0, balance - RaftRules.Steady * dt);
            Glide(dt);
        }

        /// <summary>The raft on through the water by its speeds, the drag slowing it, kept in its lane.</summary>
        void Glide(float dt)
        {
            sideways += RaftRules.DragSideways(sideways) * dt;
            turning *= (float)Math.Exp(-RaftRules.TurnDamping * dt);
            heading += turning * dt;
            float c = (float)Math.Cos(heading), s = (float)Math.Sin(heading);
            across += (speed * c - sideways * s) * dt;
            off += (speed * s + sideways * c) * dt;
            if (Math.Abs(off) > halfWidth)
            {
                // (against the bank: stopped across it, turned back towards the lane, and rocked while it's there)
                off = Math.Sign(off) * halfWidth;
                sideways = 0;
                speed *= 1 - Math.Min(1, 2 * dt);
                heading *= 1 - Math.Min(1, 3 * dt);
                balance += 0.6f * dt;
            }
        }

        void Drift(float dt)
        {
            speed += RaftRules.DragForward(speed) * dt;
            Glide(dt);
        }

        void Capsize()
        {
            capsizes++;
            speed = sideways = turning = 0;
            strokeSide = 0;
            sameRun = 0;
            pending = 0;
            To(Phase.Capsized);
        }
    }
}
