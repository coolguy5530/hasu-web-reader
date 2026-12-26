using UnityEngine;
using UnityEngine.UI;

namespace HasuCampus
{
    /// <summary>Rafting's HUD (MinigameHud, and): what's happening, and her stamina, the raft's balance and the branch.</summary>
    public sealed class RaftHud : MinigameHud
    {
        const float BarHeight = 220;
        readonly GameObject cueBox, bars;
        readonly Text cue;
        readonly Image stamina, balance, branch;

        public RaftHud(Camera cam) : base(cam, "Rafting HUD")
        {
            cueBox = Box("Cue", root.transform, Panel);
            Place(cueBox, new Vector2(0.5f, 1), new Vector2(0, -20), new Vector2(440, 72));
            cue = Text(cueBox, "Cue", 24, Color.white, TextAnchor.MiddleCenter, new Vector2(0.5f, 0.5f), Vector2.zero, new Vector2(420, 40), new Vector2(0.5f, 0.5f));
            bars = Box("Bars", root.transform, Panel);
            Place(bars, new Vector2(1, 0.5f), new Vector2(-40, 0), new Vector2(140, BarHeight + 46), new Vector2(1, 0.5f));
            stamina = Bar(0, "Stamina", "St", Good);
            balance = Bar(1, "Balance", "Ba", Bad);
            branch = Bar(2, "Branch", "Br", Fair);
        }

        Image Bar(int i, string name, string label, Color c)
        {
            var back = Box(name, bars.transform, new Color(1, 1, 1, 0.12f));
            Place(back, new Vector2(0, 0), new Vector2(16 + i * 42, 34), new Vector2(20, BarHeight), new Vector2(0, 0));
            var fill = Box("Fill", back.transform, c).GetComponent<Image>();
            var r = fill.rectTransform;
            r.anchorMin = Vector2.zero; r.anchorMax = new Vector2(1, 0);
            r.pivot = new Vector2(0.5f, 0);
            r.offsetMin = r.offsetMax = Vector2.zero;
            Text(bars, $"{name} label", 15, Soft, TextAnchor.MiddleCenter, new Vector2(0, 0), new Vector2(26 + i * 42, 8), new Vector2(40, 22), new Vector2(0.5f, 0)).text = label;
            return fill;
        }

        static void Fill(Image bar, float v) => bar.rectTransform.anchorMax = new Vector2(1, Mathf.Clamp01(v));

        public void Show(RaftRound r)
        {
            cueBox.SetActive(true);
            bars.SetActive(true);
            cue.text = r.phase == RaftRound.Phase.Capsized ? "Over she goes!" :
                       r.phase == RaftRound.Phase.Floating ? "Space! Climb back on" :
                       r.phase == RaftRound.Phase.Finished ? "Across!" :
                       $"{Mathf.Max(0, r.Left):F0} m to the far shore";
            cue.color = r.phase == RaftRound.Phase.Floating ? Fair : Color.white;
            Fill(stamina, r.stamina);
            Fill(balance, r.balance);
            Fill(branch, r.branch / 100);
            stamina.color = r.stamina < RaftRules.Tired ? Bad : Good;
            Stats($"Time {Clock(r.time)}   {r.speed:F1} m/s\nCapsized {r.capsizes}{(r.snapped ? "   ·   the branch snapped" : "")}");
        }

        /// <summary>A time as m:ss.s, its tenths counted first (so 59.97 s is 1:00.0, not 0:60.0).</summary>
        public static string Clock(float seconds)
        {
            int tenths = Mathf.FloorToInt(seconds * 10);
            return $"{tenths / 600}:{tenths % 600 / 10:00}.{tenths % 10}";
        }

        protected override void HideOwn()
        {
            cueBox.SetActive(false);
            bars.SetActive(false);
        }
    }
}
