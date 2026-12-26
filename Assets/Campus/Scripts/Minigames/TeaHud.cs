using System.Collections.Generic;
using UnityEngine;
using UnityEngine.UI;

namespace HasuCampus
{
    /// <summary>Tea's HUD (MinigameHud, and): the order (who, how much, her patience) and the cup's gauge.</summary>
    public sealed class TeaHud : MinigameHud
    {
        static readonly Color Tea = new Color32(0xc8, 0x7a, 0x3a, 0xff);
        static readonly Color PerfectBand = new Color(0.55f, 1f, 0.6f, 0.75f), GoodBand = new Color(1f, 0.92f, 0.5f, 0.4f);
        const float GaugeHeight = 300;

        readonly GameObject orderBox, gauge;
        readonly Text guest, want, gaugeLabel;
        readonly RawImage face;
        readonly Image patience, fill, perfectBand, goodBand;
        /// <summary>The guests' face icons, each loaded once (null for one without its PNG).</summary>
        readonly Dictionary<int, Texture2D> icons = new Dictionary<int, Texture2D>();

        public TeaHud(Camera cam) : base(cam, "Tea HUD")
        {
            // the order, top middle: her face, "Tea for her", how much, her patience under it
            orderBox = Box("Order", root.transform, Panel);
            Place(orderBox, new Vector2(0.5f, 1), new Vector2(0, -20), new Vector2(460, 104));
            var faceGo = new GameObject("Face", typeof(RectTransform), typeof(RawImage));
            faceGo.transform.SetParent(orderBox.transform, false);
            face = faceGo.GetComponent<RawImage>();
            Place(faceGo, new Vector2(0, 0.5f), new Vector2(16, 6), new Vector2(72, 72), new Vector2(0, 0.5f));
            guest = Text(orderBox, "Guest", 24, Color.white, TextAnchor.UpperLeft, new Vector2(0, 1), new Vector2(104, -12), new Vector2(340, 30));
            want = Text(orderBox, "Want", 18, Soft, TextAnchor.UpperLeft, new Vector2(0, 1), new Vector2(104, -44), new Vector2(340, 24));
            var bar = Box("Patience bar", orderBox.transform, new Color(1, 1, 1, 0.12f));
            Place(bar, new Vector2(0, 0), new Vector2(104, 14), new Vector2(336, 10), new Vector2(0, 0));
            patience = Box("Patience", bar.transform, Accent).GetComponent<Image>();
            Stretch(patience.rectTransform);

            // the cup's gauge, right: the tea rising, the order's bands (Perfect within ±20 ml, Good ±50)
            gauge = Box("Gauge", root.transform, Panel);
            Place(gauge, new Vector2(1, 0.5f), new Vector2(-40, 0), new Vector2(56, GaugeHeight + 16), new Vector2(1, 0.5f));
            goodBand = Band("Good", GoodBand);
            perfectBand = Band("Perfect", PerfectBand);
            fill = Box("Tea", gauge.transform, Tea).GetComponent<Image>();
            var fr = fill.rectTransform;
            fr.anchorMin = fr.anchorMax = new Vector2(0.5f, 0);
            fr.pivot = new Vector2(0.5f, 0);
            fr.anchoredPosition = new Vector2(0, 8);
            gaugeLabel = Text(root, "Gauge label", 18, Color.white, TextAnchor.MiddleCenter, new Vector2(1, 0.5f), new Vector2(-12, -GaugeHeight / 2 - 30), new Vector2(110, 26), new Vector2(1, 0.5f));
        }

        Image Band(string name, Color c)
        {
            var b = Box(name, gauge.transform, c).GetComponent<Image>();
            var r = b.rectTransform;
            r.anchorMin = r.anchorMax = new Vector2(0.5f, 0);
            r.pivot = new Vector2(0.5f, 0);
            return b;
        }

        /// <summary>The order: who (her face from tools/make_ui_assets.py's icons), how much, and her patience (0-1).</summary>
        public void ShowOrder(int cid, string name, TeaRules.Tier tier, bool numbers, float patienceLeft)
        {
            orderBox.SetActive(true);
            guest.text = $"Tea for {name}";
            want.text = numbers ? $"{TeaRules.Name(tier)} · {TeaRules.Target(tier):F0} ml" : TeaRules.Name(tier);
            if (!icons.TryGetValue(cid, out var icon)) icons[cid] = icon = CampusHud.Icon(cid);
            face.texture = icon;
            face.color = face.texture != null ? Color.white : Color.clear;
            patience.rectTransform.anchorMax = new Vector2(Mathf.Clamp01(patienceLeft), 1);
            patience.color = patienceLeft > 0.3f ? Accent : new Color(1f, 0.45f, 0.45f);
        }

        /// <summary>The gauge: the tea in the cup (ml), the order's bands, its numbers or not, and faded past half or not.</summary>
        public void ShowGauge(float volume, float target, bool numbers, bool fadePastHalf)
        {
            gauge.SetActive(true);
            float k = GaugeHeight / TeaRules.Cap;
            Band(goodBand, target - 50, target + 50, k);
            Band(perfectBand, target - 20, target + 20, k);
            fill.rectTransform.sizeDelta = new Vector2(36, Mathf.Min(volume, TeaRules.Cap) * k);
            fill.color = fadePastHalf && volume > TeaRules.Cap / 2 ? new Color(Tea.r, Tea.g, Tea.b, 0.08f) : Tea;
            gaugeLabel.gameObject.SetActive(numbers);
            gaugeLabel.text = $"{volume:F0} ml";
        }

        static void Band(Image b, float from, float to, float k)
        {
            from = Mathf.Clamp(from, 0, TeaRules.Cap);
            to = Mathf.Clamp(to, 0, TeaRules.Cap);
            b.rectTransform.anchoredPosition = new Vector2(0, 8 + from * k);
            b.rectTransform.sizeDelta = new Vector2(48, (to - from) * k);
        }

        public void ShowStats(TeaRound r) =>
            Stats($"Score {r.score}   Streak {r.streak}\nCup {Mathf.Min(r.orderIndex + 1, TeaRules.Orders)} / {TeaRules.Orders}   " +
                $"{Mathf.FloorToInt(r.timeLeft / 60)}:{Mathf.FloorToInt(r.timeLeft % 60):D2}");

        public void ShowResult(TeaRound r, int best, bool newBest) =>
            ShowResult(TeaRules.Rank(r.score), r.score, best, newBest, $"Perfect {r.perfects}   Good {r.goods}", "the club room");

        protected override void HideOwn()
        {
            orderBox.SetActive(false);
            gauge.SetActive(false);
            gaugeLabel.gameObject.SetActive(false);
        }

        public override void Destroy()
        {
            foreach (var t in icons.Values) if (t != null) Object.Destroy(t);
            icons.Clear();
            base.Destroy();
        }
    }
}
