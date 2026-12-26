using UnityEngine;
using UnityEngine.UI;

namespace HasuCampus
{
    /// <summary>
    /// Fishing's HUD (MinigameHud, and): what's happening on the line (waiting, a nibble, the bite), and in the fight the
    /// line's tension with its safe zone, the catch's progress and the escape meter.
    /// </summary>
    public sealed class FishHud : MinigameHud
    {
        const float BarHeight = 300;
        static readonly Color Zone = new Color(0.55f, 1f, 0.6f, 0.45f), Line = Color.white;
        readonly GameObject cueBox, fight;
        readonly Text cue, fishName;
        readonly Image zone, mark, progress, escape;

        public FishHud(Camera cam) : base(cam, "Fishing HUD")
        {
            cueBox = Box("Cue", root.transform, Panel);
            Place(cueBox, new Vector2(0.5f, 1), new Vector2(0, -20), new Vector2(420, 72));
            cue = Text(cueBox, "Cue", 26, Color.white, TextAnchor.MiddleCenter, new Vector2(0.5f, 0.5f), Vector2.zero, new Vector2(400, 40), new Vector2(0.5f, 0.5f));

            // the fight, right: the tension (the safe zone green, the line's mark white), then the catch and the escape
            fight = Box("Fight", root.transform, Panel);
            Place(fight, new Vector2(1, 0.5f), new Vector2(-40, 0), new Vector2(120, BarHeight + 64), new Vector2(1, 0.5f));
            var tension = Box("Tension", fight.transform, new Color(1, 1, 1, 0.1f));
            Place(tension, new Vector2(0, 0), new Vector2(14, 40), new Vector2(36, BarHeight), new Vector2(0, 0));
            zone = Box("Safe zone", tension.transform, Zone).GetComponent<Image>();
            Bar(zone.rectTransform);
            mark = Box("Line", tension.transform, Line).GetComponent<Image>();
            Bar(mark.rectTransform);
            progress = Meter("Catch", 58, Good);
            escape = Meter("Escape", 86, Bad);
            fishName = Text(fight, "Fish", 16, Soft, TextAnchor.MiddleCenter, new Vector2(0.5f, 0), new Vector2(0, 10), new Vector2(110, 22), new Vector2(0.5f, 0));
        }

        static void Bar(RectTransform r)
        {
            r.anchorMin = new Vector2(0, 0); r.anchorMax = new Vector2(1, 0);
            r.pivot = new Vector2(0.5f, 0.5f);
        }

        Image Meter(string name, float x, Color c)
        {
            var back = Box(name, fight.transform, new Color(1, 1, 1, 0.1f));
            Place(back, new Vector2(0, 0), new Vector2(x, 40), new Vector2(18, BarHeight), new Vector2(0, 0));
            var fill = Box("Fill", back.transform, c).GetComponent<Image>();
            var r = fill.rectTransform;
            r.anchorMin = Vector2.zero; r.anchorMax = new Vector2(1, 0);
            r.pivot = new Vector2(0.5f, 0);
            r.offsetMin = r.offsetMax = Vector2.zero;
            return fill;
        }

        static void At(Image bar, float centre, float height)
        {
            var r = bar.rectTransform;
            r.anchoredPosition = new Vector2(0, centre * BarHeight);
            r.sizeDelta = new Vector2(0, height * BarHeight);
        }

        public void Show(FishRound r)
        {
            cueBox.SetActive(true);
            cue.text = r.phase == FishRound.Phase.Waiting ? (r.nibbled > 0 ? string.Concat(System.Linq.Enumerable.Repeat("nibble… ", r.nibbled)).TrimEnd() : "Waiting for a bite…") :
                       r.phase == FishRound.Phase.Bite ? "A bite! Space!" :
                       r.phase == FishRound.Phase.Fight ? "Keep the line in the green" :
                       r.phase == FishRound.Phase.Landing ? $"Caught! {Article(r.fish.name)} {r.fish.name.ToLowerInvariant()} fish" : "It got away…";
            cue.color = r.phase == FishRound.Phase.Bite ? Fair : Color.white;
            bool fighting = r.phase == FishRound.Phase.Fight;
            fight.SetActive(fighting);
            if (fighting)
            {
                At(zone, r.safeCentre, r.safeWidth);
                At(mark, r.tension, 0.012f);
                bool inZone = Mathf.Abs(r.tension - r.safeCentre) <= r.safeWidth / 2;
                mark.color = r.tension >= 0.85f ? Bad : inZone ? Color.white : Fair;
                progress.rectTransform.anchorMax = new Vector2(1, Mathf.Clamp01(r.progress));
                escape.rectTransform.anchorMax = new Vector2(1, Mathf.Clamp01(r.escape));
                fishName.text = r.fish.name;
            }
            Stats($"Score {r.score}   Combo {r.combo}\nCaught {r.caught}   Level {r.level}   {Mathf.FloorToInt(r.timeLeft / 60)}:{Mathf.FloorToInt(r.timeLeft % 60):D2}");
        }

        static string Article(string word) => "AEIOUaeiou".IndexOf(word[0]) >= 0 ? "An" : "A";

        protected override void HideOwn()
        {
            cueBox.SetActive(false);
            fight.SetActive(false);
        }
    }
}
