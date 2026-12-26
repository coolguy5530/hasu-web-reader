using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using UnityEngine;
using UnityEngine.UIElements;
using static HasuCampus.HudKit;

namespace HasuCampus
{
    /// <summary>
    /// What every minigame's HUD has (M10), in the game's rhythm-game look (HudKit; the user's pick, 2026-12-25), on the
    /// walk's UI Toolkit panel (CampusHud, under its menus): the score top left in the game's digits with the combo beside
    /// it and a line under it, a pill top right (the clock) with [Esc] Leave under it, the game's judgement word in the
    /// middle with its points and a cause, a callout in the game's speech bubble, the prompt at the foot (key caps first),
    /// a one-time tip over it, and the round's result card after the game's result screen (RESULT in its letters, the
    /// rank on its hexagon, a light panel, rows, two buttons). Each game adds its own (TeaHud, BoxHud, FishHud, RaftHud).
    /// The words follow the minigames' text guide (out/game-text/report.md): a key cap then a verb of 1-3 words, no
    /// warnings ahead, the game's judgements in caps.
    /// </summary>
    public abstract class MinigameHud
    {
        /// <summary>How long a judgement and a callout stay (s), and a tip.</summary>
        const float FlashTime = 1.6f, TipTime = 4.5f;
        const string TipKey = "campus.tip.";

        protected readonly VisualElement layer, play;
        readonly VisualElement corner;
        readonly VisualElement scorePill, combo, clockPill, clockIcon, leave, flash, flashWord, callout, hintRow, hint, tip, result, rows, buttons, rank;
        readonly HudText scoreLabel, scoreText, counter, clockText, flashPoints, flashCause, calloutText, tipText, rankLetter, resultLabel, resultScore, record;
        readonly Digits scoreDigits, comboDigits;
        readonly List<VisualElement> pulsing = new List<VisualElement>();
        float flashAt = -99, calloutUntil, tipUntil;
        string hintShown;
        /// <summary>Tips waiting for the one showing to go (a second within its time comes after it).</summary>
        readonly Queue<string> tipsWaiting = new Queue<string>();
        /// <summary>The tips seen, as far as this run knows (PlayerPrefs read once each).</summary>
        static readonly HashSet<string> tipsSeen = new HashSet<string>();

        /// <summary>What the result's buttons and [Esc] Leave do when clicked (the keys do the same: the game reads them).</summary>
        public System.Action Again, Back;

        /// <summary>The prompt as words (key caps in brackets: "Hold [Space] Reel in"), or null; for the tests.</summary>
        public string HintText { get; private set; }
        /// <summary>The judgement shown last, as words ("PERFECT +108 / 40 ml over"); for the tests.</summary>
        public string FlashText { get; private set; }
        public string CalloutText => callout.style.display == DisplayStyle.Flex ? calloutText.text : null;
        public string TipText => tip.style.display == DisplayStyle.Flex ? tipText.text : null;

        protected MinigameHud(CampusHud hud, string name)
        {
            layer = Full(new VisualElement { name = name, pickingMode = PickingMode.Ignore });
            // (first, so the walk's own menus and lists draw over it)
            hud.Document.rootVisualElement.Insert(0, layer);
            play = Full(new VisualElement { pickingMode = PickingMode.Ignore });
            layer.Add(play);

            // the score, top left: SCORE in pink and the game's score digits on the plum pill, the combo beside it
            var top = Box(play);
            top.style.left = 36;
            top.style.top = 33;
            top.style.flexDirection = FlexDirection.Row;
            top.style.alignItems = Align.Center;
            scorePill = Pill(height: 87);
            scorePill.style.minWidth = 495;
            scorePill.style.paddingLeft = 33;
            scoreLabel = Text("SCORE", 27, Pink);
            scorePill.Add(scoreLabel);
            scoreDigits = new Digits("score", 45);
            scoreDigits.style.marginLeft = 30;
            scorePill.Add(scoreDigits);
            scoreText = Text("", 42, Pink);
            scoreText.style.marginLeft = 30;
            scoreText.style.display = DisplayStyle.None;
            scorePill.Add(scoreText);
            top.Add(scorePill);
            combo = new VisualElement { pickingMode = PickingMode.Ignore };
            combo.style.flexDirection = FlexDirection.Row;
            combo.style.alignItems = Align.FlexEnd;
            combo.style.marginLeft = 30;
            comboDigits = new Digits("combo", 66);
            combo.Add(comboDigits);
            var comboWord = Sprite("ui_sc2_ingame_combo") != null ? Image("ui_sc2_ingame_combo", 33) : Text("COMBO", 27, Teal, heavy: true);
            comboWord.style.marginLeft = 9;
            comboWord.style.marginBottom = 6;
            combo.Add(comboWord);
            combo.style.display = DisplayStyle.None;
            top.Add(combo);
            counter = Text("", 27, Shadow);
            counter.style.position = Position.Absolute;
            counter.style.left = 66;
            counter.style.top = 132;
            counter.style.unityTextAlign = TextAnchor.MiddleLeft;
            play.Add(counter);

            // the clock, top right (the cool-time pill's icon), and the way out under it
            var right = corner = Box(play);
            right.style.right = 36;
            right.style.top = 33;
            right.style.alignItems = Align.FlexEnd;
            clockPill = Pill(new Color(0, 0, 0, 0.3f), Cyan, 75);
            clockPill.style.paddingLeft = 24;
            clockPill.style.paddingRight = 30;
            clockIcon = Image("ui_sc2_ingame_cooltime_icon", 39);
            clockIcon.style.marginRight = 15;
            clockPill.Add(clockIcon);
            clockText = Text("", 36, Blue);
            clockPill.Add(clockText);
            clockPill.style.display = DisplayStyle.None;
            right.Add(clockPill);
            leave = new VisualElement();
            leave.RegisterCallback<ClickEvent>(e => { e.StopPropagation(); Back?.Invoke(); });
            leave.style.flexDirection = FlexDirection.Row;
            leave.style.alignItems = Align.Center;
            leave.style.marginTop = 15;
            leave.style.marginRight = 12;
            Prompt(leave, 27, Part.Key("Esc"), Part.Words("Leave"));
            right.Add(leave);

            // the judgement, the middle: the game's word (or ours in its style), the points, the cause
            flash = Centred(play, 270);
            flash.style.flexDirection = FlexDirection.Column;
            flash.style.alignItems = Align.Center;
            flashWord = new VisualElement { pickingMode = PickingMode.Ignore };
            flash.Add(flashWord);
            flashPoints = Text("", 60, Pink);
            flash.Add(flashPoints);
            flashCause = Text("", 33, Shadow);
            flashCause.style.marginTop = 6;
            flash.Add(flashCause);
            flash.style.display = DisplayStyle.None;

            // a callout: the game's speech bubble with the word on it
            var calloutRow = Centred(play, 210);
            callout = Image("bubble", 120);
            callout.style.justifyContent = Justify.Center;
            if (Sprite("bubble") == null)
            {
                // (without Local/hud: a blue pill in its place)
                callout.style.width = 343;
                callout.style.backgroundColor = Blue;
                Radius(callout, 50);
            }
            calloutText = Text("", 66, Blue, heavy: true);
            calloutText.style.marginBottom = 12; // (over its tail)
            callout.Add(calloutText);
            calloutRow.Add(callout);
            callout.style.display = DisplayStyle.None;

            // the tip, then the prompt, at the foot
            var tipRow = Centred(play, -1, bottom: 120);
            // (no box round either: the words on the scene with their outline, as the game's own in-play words are)
            tip = Across();
            tipText = Text("", 27, Shadow);
            tip.Add(tipText);
            tipRow.Add(tip);
            tip.style.display = DisplayStyle.None;
            hintRow = Centred(play, -1, bottom: 48);
            hint = Across();
            hintRow.Add(hint);
            hint.style.display = DisplayStyle.None;

            // the result: the screen dimmed, RESULT in the game's letters, the light panel, the buttons
            result = Full(new VisualElement { pickingMode = PickingMode.Ignore });
            result.style.backgroundColor = new Color(0, 0, 0, 0.43f);
            var title = Centred(result, 96);
            if (Sprite("Fx_ResultGradeLiveClear_R") == null) title.Add(Text("RESULT", 96, Pink, heavy: true));
            else foreach (char ch in "RESULT")
            {
                var l = Image($"Fx_ResultGradeLiveClear_{ch}", 105);
                l.style.marginLeft = l.style.marginRight = -4;
                title.Add(l);
            }
            var panelRow = Centred(result, 246);
            var panel = new VisualElement { pickingMode = PickingMode.Ignore };
            panel.style.width = 930;
            panel.style.flexDirection = FlexDirection.Row;
            panel.style.alignItems = Align.FlexStart;
            panel.style.paddingLeft = 54;
            panel.style.paddingRight = 60;
            panel.style.paddingTop = 54;
            panel.style.paddingBottom = 42;
            panel.style.backgroundColor = PanelLight;
            Radius(panel, 15);
            panel.style.borderTopWidth = 12;
            panel.style.borderTopColor = Pink;
            panelRow.Add(panel);
            rank = Image("ui_sc2_button_rank", 225);
            rank.style.justifyContent = Justify.Center;
            rank.style.marginRight = 54;
            rankLetter = Text("", 138, Color.white, heavy: true);
            rank.Add(rankLetter);
            panel.Add(rank);
            var column = new VisualElement { pickingMode = PickingMode.Ignore };
            column.style.flexGrow = 1;
            panel.Add(column);
            var scoreRow = new VisualElement { pickingMode = PickingMode.Ignore };
            scoreRow.style.flexDirection = FlexDirection.Row;
            scoreRow.style.alignItems = Align.Center;
            var label = Pill(Pink, Pink, 51);
            label.style.minWidth = 180;
            label.style.justifyContent = Justify.Center;
            resultLabel = Text("SCORE", 30);
            label.Add(resultLabel);
            scoreRow.Add(label);
            resultScore = Text("", 69, ink: Grey);
            resultScore.style.marginLeft = 30;
            scoreRow.Add(resultScore);
            column.Add(scoreRow);
            record = Text("", 33, heavy: true, ink: Pink);
            record.style.unityTextAlign = TextAnchor.MiddleLeft;
            record.style.marginTop = 21;
            record.style.marginBottom = 12;
            column.Add(record);
            rows = new VisualElement { pickingMode = PickingMode.Ignore };
            column.Add(rows);
            buttons = Centred(result, -1, bottom: 96);
            foreach (var (key, word) in new[] { ("Space", "Again"), ("Esc", "Back") })
            {
                var b = Pill(Color.white, Rule, 90);
                b.pickingMode = PickingMode.Position;
                bool again = key == "Space";
                b.RegisterCallback<ClickEvent>(e => { e.StopPropagation(); (again ? Again : Back)?.Invoke(); });
                b.style.minWidth = 300;
                b.style.paddingLeft = 27;
                b.style.marginLeft = b.style.marginRight = 22;
                var cap = KeyCap(key, 48);
                b.Add(cap);
                var w = Text(word, 33, ink: Grey);
                w.style.marginLeft = 18;
                b.Add(w);
                buttons.Add(b);
            }
            result.style.display = DisplayStyle.None;
            layer.Add(result);
        }

        /// <summary>A game's own pill top right, in the clock's place over [Esc] Leave (the boxes' lives).</summary>
        protected void InCorner(VisualElement e) => corner.Insert(0, e);

        static VisualElement Across()
        {
            var e = new VisualElement { pickingMode = PickingMode.Ignore };
            e.style.flexDirection = FlexDirection.Row;
            e.style.alignItems = Align.Center;
            return e;
        }

        static VisualElement Full(VisualElement e)
        {
            e.style.position = Position.Absolute;
            e.style.left = e.style.top = e.style.right = e.style.bottom = 0;
            return e;
        }

        /// <summary>An absolutely placed box in a parent (placed by the caller).</summary>
        protected static VisualElement Box(VisualElement parent)
        {
            var e = new VisualElement { pickingMode = PickingMode.Ignore };
            e.style.position = Position.Absolute;
            parent.Add(e);
            return e;
        }

        /// <summary>A row across the screen with its contents in the middle, at a top (or a bottom, top -1).</summary>
        protected static VisualElement Centred(VisualElement parent, float top, float bottom = -1)
        {
            var e = Box(parent);
            e.style.left = e.style.right = 0;
            if (top >= 0) e.style.top = top;
            if (bottom >= 0) e.style.bottom = bottom;
            e.style.flexDirection = FlexDirection.Row;
            e.style.justifyContent = Justify.Center;
            e.style.alignItems = Align.Center;
            return e;
        }

        protected static void Show(VisualElement e, bool on)
        {
            var d = on ? DisplayStyle.Flex : DisplayStyle.None;
            if (e.style.display != d) e.style.display = d;
        }

        protected static void Set(HudText l, string s)
        {
            if (l.text != s) l.text = s;
        }

        /// <summary>A number as the game writes it: 1,240.</summary>
        public static string Number(int n) => n.ToString("N0", CultureInfo.InvariantCulture);

        /// <summary>A time as m:ss.s, its tenths counted first (so 59.97 s is 1:00.0, not 0:60.0).</summary>
        public static string Stopwatch(float seconds)
        {
            int tenths = Mathf.FloorToInt(Mathf.Max(0, seconds) * 10);
            return $"{tenths / 600}:{tenths % 600 / 10:00}.{tenths % 10}";
        }

        /// <summary>A time left as m:ss, rounded up (so the last second shows 0:01 till it's gone).</summary>
        public static string Countdown(float seconds)
        {
            int s = Mathf.CeilToInt(Mathf.Max(0, seconds));
            return $"{s / 60}:{s % 60:00}";
        }

        /// <summary>The score in the game's digits, and the combo beside it (from 2).</summary>
        public void Score(int score, int comboCount)
        {
            Show(scoreDigits, true);
            Show(scoreText, false);
            Set(scoreLabel, "SCORE");
            scoreDigits.Set(Number(score));
            Show(combo, comboCount >= 2);
            if (comboCount >= 2) comboDigits.Set(comboCount.ToString(CultureInfo.InvariantCulture));
        }

        /// <summary>The score pill with a label and a value in words (the rafting's TIME 1:03.2: the digits have no colon).</summary>
        public void Score(string label, string value)
        {
            Show(scoreDigits, false);
            Show(scoreText, true);
            Show(combo, false);
            Set(scoreLabel, label);
            Set(scoreText, value);
        }

        /// <summary>The line under the score ("CUP 2 / 6"), or none.</summary>
        public void Counter(string s) => Set(counter, s ?? "");

        /// <summary>The pill top right: a time with the clock's icon, or words without (icon false), or hidden (null).</summary>
        public void Clock(string s, bool icon = true)
        {
            Show(clockPill, s != null);
            if (s == null) return;
            Show(clockIcon, icon);
            Set(clockText, s);
        }

        /// <summary>The prompt at the foot, key caps first as written; none hides it. Built again only when it changes.</summary>
        public void Hint(params Part[] parts)
        {
            string text = parts.Length == 0 ? null : string.Join(" ", parts.Select(p => p.key != null ? $"[{p.key}]" : p.words ?? ""));
            // (a key that starts or stops pulsing is a change too)
            string shown = text == null ? null : text + string.Concat(parts.Select(p => p.pulse ? "~" : "."));
            if (shown == hintShown) return;
            hintShown = shown;
            HintText = text;
            Show(hint, text != null);
            pulsing.Clear();
            if (text == null) { hint.Clear(); return; }
            Prompt(hint, 33, parts);
            for (int i = 0; i < parts.Length; i++) if (parts[i].pulse) pulsing.Add(hint[i]);
        }

        /// <summary>A judgement in the game's own word (its hantei sprite: perfect, great, good, bad, miss), points and a cause.</summary>
        public void Judge(string hantei, int points, string cause = null)
        {
            flashWord.Clear();
            string sprite = $"ui_sc2_ingame_hantei_{hantei}";
            flashWord.Add(Sprite(sprite) != null ? Image(sprite, 117) : Text(hantei.ToUpperInvariant(), 90, Pink, heavy: true));
            Flashed(hantei.ToUpperInvariant(), points, cause);
        }

        /// <summary>A word of ours in the judgements' place (CAUGHT, SNAPPED), in Rodin EB with an outline, points (0 none) and a cause.</summary>
        public void Shout(string word, Color outline, int points = 0, string cause = null)
        {
            flashWord.Clear();
            flashWord.Add(Text(word, 90, outline, heavy: true));
            Flashed(word, points, cause);
        }

        void Flashed(string word, int points, string cause)
        {
            Set(flashPoints, points > 0 ? $"+{Number(points)}" : "");
            Show(flashPoints, points > 0);
            Set(flashCause, cause ?? "");
            Show(flashCause, cause != null);
            FlashText = word + (points > 0 ? $" +{points}" : "") + (cause != null ? $" / {cause}" : "");
            flashAt = Time.time;
            Show(flash, true);
        }

        /// <summary>A callout in the speech bubble (BITE!) for a while.</summary>
        public void Callout(string word, float seconds = FlashTime)
        {
            Set(calloutText, word);
            Show(callout, true);
            calloutUntil = Time.time + seconds;
        }

        public void HideCallout() => Show(callout, false);

        /// <summary>A tip shown once ever (remembered in PlayerPrefs under its id), at the moment it's wanted.</summary>
        public void Tip(string id, string text)
        {
            if (!tipsSeen.Add(id) || PlayerPrefs.GetInt(TipKey + id, 0) == 1) return;
            PlayerPrefs.SetInt(TipKey + id, 1);
            PlayerPrefs.Save();
            if (Time.time < tipUntil) tipsWaiting.Enqueue(text);
            else ShowTip(text);
        }

        void ShowTip(string text)
        {
            Set(tipText, text);
            Show(tip, true);
            tipUntil = Time.time + TipTime;
        }

        /// <summary>A tip's PlayerPrefs key (the tests keep the user's own as it was).</summary>
        public static string TipPref(string id) => TipKey + id;

        /// <summary>Every tip shown again (the tests' clips, which show them).</summary>
        public static void ForgetTips(params string[] ids)
        {
            foreach (var id in ids)
            {
                PlayerPrefs.DeleteKey(TipKey + id);
                tipsSeen.Remove(id);
            }
        }

        /// <summary>Each frame: the judgement popping in and fading, the callout and tip timing out, a pulsing key cap.</summary>
        public void Tick()
        {
            float t = Time.time - flashAt;
            if (t < FlashTime)
            {
                float pop = t < 0.12f ? Mathf.Lerp(1.3f, 1, t / 0.12f) : 1;
                flash.style.scale = new Scale(new Vector3(pop, pop, 1));
                flash.style.opacity = t > FlashTime - 0.3f ? (FlashTime - t) / 0.3f : 1;
            }
            Show(flash, t < FlashTime);
            if (Time.time >= calloutUntil) Show(callout, false);
            if (Time.time >= tipUntil)
            {
                if (tipsWaiting.Count > 0) ShowTip(tipsWaiting.Dequeue());
                else Show(tip, false);
            }
            float s = 1 + 0.14f * Mathf.Abs(Mathf.Sin(Time.time * Mathf.PI * 3));
            foreach (var e in pulsing) e.style.scale = new Scale(new Vector3(s, s, 1));
        }

        /// <summary>A row of the result: the game's judgement word (hantei) or a label of ours, and its value.</summary>
        public struct Row
        {
            public string hantei, label, value;
            public static Row Judged(string hantei, int n) => new Row { hantei = hantei, value = Number(n) };
            public static Row Of(string label, string value) => new Row { label = label, value = value };
        }

        /// <summary>
        /// The result card: the rank (null for none: the hexagon hidden), the score's label and value, the best (null for
        /// none yet) or NEW RECORD!!, and its rows; the keys [Space] Again and [Esc] Back under it.
        /// </summary>
        public void ShowResult(string grade, string label, string score, string best, bool newBest, params Row[] lines) =>
            ShowResult(grade, label, score, newBest ? "NEW RECORD!!" : best != null ? $"BEST  {best}" : "", newBest ? Pink : Lilac, lines);

        /// <summary>The result card with a line of its own under the score (TIME UP), in a colour.</summary>
        public void ShowResult(string grade, string label, string score, string note, Color noteColour, params Row[] lines)
        {
            HideOwn();
            Show(play, false);
            Show(result, true);
            Show(rank, grade != null);
            if (grade != null)
            {
                var c = RankColours.TryGetValue(grade, out var k) ? k : RankColours["C"];
                rank.style.unityBackgroundImageTintColor = c;
                rankLetter.text = grade;
                // (S's colour runs violet to cyan in the game: its cyan end as the letter's edge)
                rankLetter.Outline(grade == "S" ? Hex("#60e4de") : Color.Lerp(c, Color.black, 0.25f));
            }
            resultLabel.text = label;
            resultScore.text = score;
            record.text = note;
            record.style.color = noteColour;
            rows.Clear();
            var words = new List<string> { grade, $"{label} {score}", record.text };
            foreach (var line in lines)
            {
                words.Add($"{line.label ?? line.hantei.ToUpperInvariant()} {line.value}");
                var r = new VisualElement { pickingMode = PickingMode.Ignore };
                r.style.flexDirection = FlexDirection.Row;
                r.style.alignItems = Align.Center;
                r.style.justifyContent = Justify.SpaceBetween;
                r.style.height = 72;
                r.style.borderBottomWidth = 1.5f;
                r.style.borderBottomColor = Rule;
                string sprite = line.hantei != null ? $"ui_sc2_ingame_hantei_{line.hantei}" : null;
                r.Add(sprite != null && Sprite(sprite) != null ? Image(sprite, 48)
                    : (VisualElement)Text(line.label ?? line.hantei.ToUpperInvariant(), 33, heavy: true, ink: Lilac));
                r.Add(Text(line.value, 45, ink: Grey));
                rows.Add(r);
            }
            ResultText = string.Join("  ", words.Where(w => !string.IsNullOrEmpty(w)));
        }

        /// <summary>The result as words, for the tests: "A  SCORE 518  NEW RECORD!!  PERFECT 5  GOOD 0  MISS 1".</summary>
        public string ResultText { get; private set; }

        public void HideResult()
        {
            ResultText = null;
            Show(result, false);
            Show(play, true);
        }

        public bool ResultShown => result.style.display == DisplayStyle.Flex;

        /// <summary>The game's own parts hidden (for the result).</summary>
        protected virtual void HideOwn() { }

        public virtual void Destroy() => layer.RemoveFromHierarchy();
    }
}
