using UnityEngine;
using UnityEngine.UI;

namespace HasuCampus
{
    /// <summary>The boxes' HUD (MinigameHud, and): the next box (single or double, which stack) and each stack's wobble.</summary>
    public sealed class BoxHud : MinigameHud
    {
        const float BarHeight = 220;
        readonly GameObject nextBox, bars;
        readonly Text next, where;
        readonly Image[] wobble = new Image[2];

        public BoxHud(Camera cam) : base(cam, "Boxes HUD")
        {
            nextBox = Box("Next", root.transform, Panel);
            Place(nextBox, new Vector2(0.5f, 1), new Vector2(0, -20), new Vector2(420, 84));
            next = Text(nextBox, "Box", 24, Color.white, TextAnchor.UpperCenter, new Vector2(0.5f, 1), new Vector2(0, -12), new Vector2(400, 30), new Vector2(0.5f, 1));
            where = Text(nextBox, "Where", 18, Soft, TextAnchor.UpperCenter, new Vector2(0.5f, 1), new Vector2(0, -46), new Vector2(400, 24), new Vector2(0.5f, 1));

            // each stack's wobble, right: left stack, right stack
            bars = Box("Wobble", root.transform, Panel);
            Place(bars, new Vector2(1, 0.5f), new Vector2(-40, 0), new Vector2(96, BarHeight + 46), new Vector2(1, 0.5f));
            for (int i = 0; i < 2; i++)
            {
                var back = Box($"Stack {i}", bars.transform, new Color(1, 1, 1, 0.12f));
                Place(back, new Vector2(0, 0), new Vector2(16 + i * 44, 34), new Vector2(20, BarHeight), new Vector2(0, 0));
                wobble[i] = Box("Wobble", back.transform, Fair).GetComponent<Image>();
                var r = wobble[i].rectTransform;
                r.anchorMin = Vector2.zero; r.anchorMax = new Vector2(1, 0);
                r.pivot = new Vector2(0.5f, 0);
                r.offsetMin = r.offsetMax = Vector2.zero;
                Text(bars, $"Label {i}", 16, Soft, TextAnchor.MiddleCenter, new Vector2(0, 0), new Vector2(26 + i * 44, 8), new Vector2(40, 22), new Vector2(0.5f, 0)).text = i == 0 ? "L" : "R";
            }
        }

        public void ShowRound(BoxRound r)
        {
            nextBox.SetActive(true);
            bars.SetActive(true);
            next.text = $"{(r.doubled ? "Double" : "Single")} box  ·  {Mathf.Min(r.boxIndex + 1, BoxRules.Boxes)} / {BoxRules.Boxes}";
            where.text = r.doubled ? "onto the right stack" : "onto the left stack";
            for (int i = 0; i < 2; i++)
            {
                float w = Mathf.Clamp01(r.wobble[i] / 100);
                var rt = wobble[i].rectTransform;
                rt.anchorMax = new Vector2(1, w);
                wobble[i].color = w < 0.5f ? Good : w < 0.8f ? Fair : Bad;
            }
            Stats($"Score {r.score}   Streak {r.perfectRun}\nLives {new string('●', r.lives)}{new string('○', BoxRules.Lives - r.lives)}");
        }

        protected override void HideOwn()
        {
            nextBox.SetActive(false);
            bars.SetActive(false);
        }
    }
}
