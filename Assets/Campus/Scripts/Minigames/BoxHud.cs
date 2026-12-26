using UnityEngine;
using UnityEngine.UIElements;
using static HasuCampus.HudKit;

namespace HasuCampus
{
    /// <summary>
    /// The boxes' HUD (MinigameHud, and): the box in hand top middle on the plum pill (single or double, and the stack it
    /// goes on), the lives in the clock's place as pips, and each stack's wobble right as the rhythm HUD's bars, the
    /// orange cap at the top where it topples.
    /// </summary>
    public sealed class BoxHud : MinigameHud
    {
        const float BarHeight = 330;
        readonly VisualElement next, bars, pips;
        readonly HudText kind, where;
        readonly Bar[] wobble = new Bar[2];
        int livesShown = -1;

        public BoxHud(CampusHud hud) : base(hud, "Boxes HUD")
        {
            var row = Centred(play, 21);
            next = Pill(height: 96);
            next.style.paddingLeft = next.style.paddingRight = 42;
            kind = Text("", 36, Shadow);
            next.Add(kind);
            where = Text("", 27, Shadow, ink: Hex("#ffd6ea"));
            where.style.marginLeft = 24;
            next.Add(where);
            row.Add(next);

            // the lives, where the other games have their clock
            pips = Pill(new Color(0, 0, 0, 0.3f), Cyan, 75);
            pips.style.paddingLeft = pips.style.paddingRight = 27;
            InCorner(pips);

            bars = Box(play);
            bars.style.right = 60;
            bars.style.top = 300;
            bars.style.alignItems = Align.Center;
            bars.Add(Text("Wobble", 27, Shadow));
            var both = new VisualElement { pickingMode = PickingMode.Ignore };
            both.style.flexDirection = FlexDirection.Row;
            both.style.marginTop = 15;
            for (int i = 0; i < 2; i++)
            {
                var column = new VisualElement { pickingMode = PickingMode.Ignore };
                column.style.alignItems = Align.Center;
                column.style.marginLeft = column.style.marginRight = 15;
                wobble[i] = new Bar { cap = Orange };
                wobble[i].style.width = 39;
                wobble[i].style.height = BarHeight;
                column.Add(wobble[i]);
                var label = Text(i == 0 ? "L" : "R", 27, Shadow);
                label.style.marginTop = 12;
                column.Add(label);
                both.Add(column);
            }
            bars.Add(both);
        }

        public void ShowRound(BoxRound r)
        {
            Show(next, true);
            Show(bars, true);
            Set(kind, r.doubled ? "Double box" : "Single box");
            Set(where, r.doubled ? "Right stack" : "Left stack");
            for (int i = 0; i < 2; i++)
            {
                wobble[i].fill = Mathf.Clamp01(r.wobble[i] / 100);
                wobble[i].Changed();
            }
            if (r.lives != livesShown)
            {
                livesShown = r.lives;
                pips.Clear();
                pips.Add(Text("LIFE", 27, Blue));
                for (int i = 0; i < BoxRules.Lives; i++)
                {
                    var pip = new VisualElement { pickingMode = PickingMode.Ignore };
                    pip.style.width = pip.style.height = 27;
                    pip.style.marginLeft = i == 0 ? 18 : 9;
                    Radius(pip, 13.5f);
                    pip.style.backgroundColor = i < r.lives ? Pink : TrackIn;
                    Ring(pip, 3, i < r.lives ? Color.white : TrackOut);
                    pips.Add(pip);
                }
            }
            Score(r.score, r.perfectRun);
            Counter($"BOX {Mathf.Min(r.boxIndex + 1, BoxRules.Boxes)} / {BoxRules.Boxes}");
        }

        public void ShowResult(BoxRound r, int best, bool newBest)
        {
            int misses = r.boxIndex - r.perfects - r.goods;
            var lines = new System.Collections.Generic.List<Row> { Row.Judged("perfect", r.perfects), Row.Judged("good", r.goods), Row.Judged("miss", misses) };
            if (r.cleared) lines.Add(Row.Of("ALL IN", $"+{Number(BoxRules.ClearBonus)}"));
            ShowResult(BoxRules.Rank(r.score), "SCORE", Number(r.score), Number(best), newBest, lines.ToArray());
        }

        protected override void HideOwn()
        {
            Show(next, false);
            Show(bars, false);
        }
    }
}
