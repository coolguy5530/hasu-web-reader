using System.Collections.Generic;
using UnityEngine;
using UnityEngine.UIElements;
using static HasuCampus.HudKit;

namespace HasuCampus
{
    /// <summary>
    /// Tea's HUD (MinigameHud, and): the order top middle on the plum pill (her face, her name in Japanese and English,
    /// the cup and how much, her patience as the game's ring, blue turning to the orange voltage ring as it runs low),
    /// and the cup right as the rhythm HUD's bar stood up: the tea rising in its own colour over the order's band
    /// (within 20 ml in the score gradient, within 50 ml dimmed), the ml under it while the readout's on.
    /// </summary>
    public sealed class TeaHud : MinigameHud
    {
        static readonly Color Tea = Hex("#c87a3a", 0.92f);
        const float BarHeight = 450;

        readonly VisualElement order, face, cup;
        readonly HudText ja, en, want, ml;
        readonly RingGauge patience;
        readonly Bar gauge;
        /// <summary>The guests' face icons, each loaded once (null for one without its PNG).</summary>
        readonly Dictionary<int, Texture2D> icons = new Dictionary<int, Texture2D>();
        int faceShown = -1;

        public TeaHud(CampusHud hud) : base(hud, "Tea HUD")
        {
            var row = Centred(play, 21);
            order = Pill(Hex("#4d313f", 0.78f), Pink, 135);
            order.style.width = 600;
            order.style.paddingLeft = 21;
            order.style.paddingRight = 24;
            Radius(order, 39);
            face = new VisualElement { pickingMode = PickingMode.Ignore };
            face.style.width = face.style.height = 105;
            face.style.flexShrink = 0;
            order.Add(face);
            var words = new VisualElement { pickingMode = PickingMode.Ignore };
            words.style.flexGrow = 1;
            words.style.marginLeft = 21;
            var names = new VisualElement { pickingMode = PickingMode.Ignore };
            names.style.flexDirection = FlexDirection.Row;
            names.style.alignItems = Align.FlexEnd;
            ja = Text("", 39, Shadow);
            names.Add(ja);
            en = Text("", 30, Shadow);
            en.style.marginLeft = 18;
            en.style.marginBottom = 3;
            names.Add(en);
            words.Add(names);
            want = Text("", 27, Shadow, ink: Hex("#ffd6ea"));
            want.style.unityTextAlign = TextAnchor.MiddleLeft;
            want.style.marginTop = 9;
            words.Add(want);
            order.Add(words);
            patience = new RingGauge(84);
            order.Add(patience);
            row.Add(order);

            cup = Box(play);
            cup.style.right = 72;
            cup.style.top = 300;
            cup.style.alignItems = Align.Center;
            gauge = new Bar();
            gauge.style.width = 39;
            gauge.style.height = BarHeight;
            gauge.fillColour = Tea;
            cup.Add(gauge);
            ml = Text("", 27, Shadow);
            ml.style.marginTop = 15;
            cup.Add(ml);
        }

        /// <summary>The order: who (her face from tools/make_ui_assets.py's icons; her names), how much, and her patience (0-1).</summary>
        public void ShowOrder(int cid, string nameJa, string nameEn, TeaRules.Tier tier, bool numbers, float patienceLeft)
        {
            Show(order, true);
            if (cid != faceShown)
            {
                faceShown = cid;
                if (!icons.TryGetValue(cid, out var icon)) icons[cid] = icon = CampusHud.Icon(cid);
                face.style.backgroundImage = icon != null ? new StyleBackground(icon) : new StyleBackground(StyleKeyword.None);
            }
            Set(ja, nameJa ?? "");
            Show(ja, nameJa != null);
            Set(en, nameEn);
            Set(want, numbers ? $"{TeaRules.Name(tier)} cup · {TeaRules.Target(tier):F0} ml" : $"{TeaRules.Name(tier)} cup");
            patience.Set(patienceLeft);
            patience.Ring(patienceLeft > 0.3f ? "ui_sc2_ingame_gage_ap" : "ui_sc2_ingame_gage_voltage");
        }

        /// <summary>The cup: the tea in it (ml), the order's bands, its ml or not, and faded past half or not.</summary>
        public void ShowGauge(float volume, float target, bool numbers, bool fadePastHalf)
        {
            Show(cup, true);
            gauge.zoneCentre = target / TeaRules.Cap;
            gauge.zoneWidth = 2 * TeaRules.PerfectWithin / TeaRules.Cap;
            gauge.bandCentre = gauge.zoneCentre;
            gauge.bandWidth = 2 * TeaRules.GoodWithin / TeaRules.Cap;
            gauge.fill = Mathf.Min(volume, TeaRules.Cap) / TeaRules.Cap;
            gauge.fadeAbove = fadePastHalf ? 0.5f : -1;
            gauge.Changed();
            Show(ml, numbers);
            if (numbers) Set(ml, $"{volume:F0} ml");
        }

        /// <summary>The score, the combo (her run of Perfects), the cup of the round, and the time left.</summary>
        public void ShowStats(TeaRound r)
        {
            Score(r.score, r.streak);
            Counter($"CUP {Mathf.Min(r.orderIndex + 1, TeaRules.Orders)} / {TeaRules.Orders}");
            Clock(Countdown(r.timeLeft));
        }

        public void ShowResult(TeaRound r, int best, bool newBest) =>
            ShowResult(TeaRules.Rank(r.score), "SCORE", Number(r.score), Number(best), newBest,
                Row.Judged("perfect", r.perfects), Row.Judged("good", r.goods), Row.Judged("miss", r.orderIndex - r.perfects - r.goods));

        protected override void HideOwn()
        {
            Show(order, false);
            Show(cup, false);
        }

        public override void Destroy()
        {
            foreach (var t in icons.Values) if (t != null) Object.Destroy(t);
            icons.Clear();
            base.Destroy();
        }
    }
}
