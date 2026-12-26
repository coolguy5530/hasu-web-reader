using UnityEngine;
using UnityEngine.UIElements;
using static HasuCampus.HudKit;

namespace HasuCampus
{
    /// <summary>
    /// Fishing's HUD (MinigameHud, and): in the fight, the line right as the rhythm HUD's bar (its safe zone in the score
    /// gradient, the line's tension the white marker, the orange cap where it snaps) and beside it the catch and the
    /// escape as the game's two rings (blue AP, orange voltage). The bite is a callout in the speech bubble.
    /// </summary>
    public sealed class FishHud : MinigameHud
    {
        const float BarHeight = 450;
        readonly VisualElement fight;
        readonly Bar line;
        readonly RingGauge progress, escape;

        public FishHud(CampusHud hud) : base(hud, "Fishing HUD")
        {
            fight = Box(play);
            fight.style.right = 54;
            fight.style.top = 255;
            fight.style.flexDirection = FlexDirection.Row;
            fight.style.alignItems = Align.FlexStart;
            var rings = new VisualElement { pickingMode = PickingMode.Ignore };
            rings.style.alignItems = Align.Center;
            rings.style.marginTop = 60;
            rings.style.marginRight = 42;
            progress = new RingGauge(96, "ui_sc2_ingame_gage_ap");
            rings.Add(progress);
            rings.Add(Caption("Catch"));
            escape = new RingGauge(96, "ui_sc2_ingame_gage_voltage");
            escape.style.marginTop = 39;
            rings.Add(escape);
            rings.Add(Caption("Escape"));
            fight.Add(rings);
            var column = new VisualElement { pickingMode = PickingMode.Ignore };
            column.style.alignItems = Align.Center;
            line = new Bar { cap = Orange };
            line.style.width = 39;
            line.style.height = BarHeight;
            column.Add(line);
            column.Add(Caption("Line"));
            fight.Add(column);
            fight.style.display = DisplayStyle.None;
        }

        static HudText Caption(string s)
        {
            var l = Text(s, 24, Shadow);
            l.style.marginTop = 12;
            return l;
        }

        public void Show(FishRound r)
        {
            bool fighting = r.phase == FishRound.Phase.Fight;
            Show(fight, fighting);
            if (fighting)
            {
                line.zoneCentre = r.safeCentre;
                line.zoneWidth = r.safeWidth;
                line.marker = r.tension;
                line.Changed();
                progress.Set(r.progress);
                escape.Set(r.escape);
            }
            Score(r.score, r.combo);
            Counter($"CAUGHT {r.caught}   Lv.{r.level}");
            Clock(Countdown(r.timeLeft));
        }

        public void ShowResult(FishRound r, int best, bool newBest) =>
            ShowResult(FishRules.Rank(r.score), "SCORE", Number(r.score), Number(best), newBest,
                Row.Of("CAUGHT", Number(r.caught)), Row.Of("LEVEL", $"Lv.{r.level}"));

        protected override void HideOwn() => Show(fight, false);
    }
}
