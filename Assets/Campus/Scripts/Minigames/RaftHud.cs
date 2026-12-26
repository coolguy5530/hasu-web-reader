using UnityEngine;
using UnityEngine.UIElements;
using static HasuCampus.HudKit;

namespace HasuCampus
{
    /// <summary>
    /// Rafting's HUD (MinigameHud, and): the time in the score's place (TIME 1:03.2), the way left to the far shore in
    /// the clock's, and right the rhythm HUD's bars for her stamina (the cyan gradient; Tired under it below 20%), the
    /// raft's tilt (orange: it capsizes at the top) and the branch's wear.
    /// </summary>
    public sealed class RaftHud : MinigameHud
    {
        const float BarHeight = 330;
        static readonly Color StaminaFrom = Hex("#1debc7"), StaminaTo = Hex("#76f0e0"), TiltFrom = Hex("#ffa43a"), TiltTo = Hex("#ff574c");
        readonly VisualElement bars;
        readonly Bar stamina, tilt, branch;
        readonly HudText staminaLabel;

        public RaftHud(CampusHud hud) : base(hud, "Rafting HUD")
        {
            bars = Box(play);
            bars.style.right = 48;
            bars.style.top = 270;
            bars.style.flexDirection = FlexDirection.Row;
            stamina = Column("Stamina", out staminaLabel);
            stamina.fillFrom = StaminaFrom;
            stamina.fillTo = StaminaTo;
            tilt = Column("Tilt", out _);
            tilt.fillFrom = TiltFrom;
            tilt.fillTo = TiltTo;
            tilt.cap = Orange;
            branch = Column("Branch", out _);
        }

        Bar Column(string name, out HudText label)
        {
            var column = new VisualElement { pickingMode = PickingMode.Ignore };
            column.style.alignItems = Align.Center;
            column.style.width = 105;
            var bar = new Bar();
            bar.style.width = 39;
            bar.style.height = BarHeight;
            column.Add(bar);
            label = Text(name, 24, Shadow);
            label.style.marginTop = 12;
            column.Add(label);
            bars.Add(column);
            return bar;
        }

        static void Fill(Bar bar, float v)
        {
            bar.fill = Mathf.Clamp01(v);
            bar.Changed();
        }

        public void Show(RaftRound r)
        {
            Show(bars, true);
            Fill(stamina, r.stamina);
            Fill(tilt, r.balance);
            Fill(branch, r.branch / 100);
            Set(staminaLabel, r.stamina < RaftRules.Tired ? "Tired" : "Stamina");
            staminaLabel.Outline(r.stamina < RaftRules.Tired ? Orange : Shadow);
            Score("TIME", Stopwatch(r.time));
            Clock($"{Mathf.Max(0, r.Left):F0} m", icon: false);
            Counter(r.capsizes > 0 ? $"CAPSIZED {r.capsizes}" : null);
        }

        /// <summary>The result: the crossing's time (or TIME UP, no rank), the best time, and how it went.</summary>
        public void ShowResult(RaftRound r, int bestHundredths, bool newBest)
        {
            string best = bestHundredths == int.MaxValue ? null : Stopwatch(bestHundredths / 100f);
            if (r.finished)
                ShowResult(RaftRules.Rank(r.time, true), "TIME", Stopwatch(r.time), best, newBest,
                    Row.Of("CAPSIZED", Number(r.capsizes)), Row.Of("BRANCH", r.snapped ? "Snapped" : $"{Mathf.CeilToInt(r.branch)}%"));
            else
            {
                var lines = new System.Collections.Generic.List<Row> { Row.Of("LEFT", $"{Mathf.Max(0, r.Left):F0} m"), Row.Of("CAPSIZED", Number(r.capsizes)) };
                if (best != null) lines.Add(Row.Of("BEST", best));
                ShowResult(null, "TIME", Stopwatch(r.time), "TIME UP", Orange, lines.ToArray());
            }
        }

        protected override void HideOwn() => Show(bars, false);
    }
}
