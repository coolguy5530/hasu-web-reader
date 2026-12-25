using UnityEngine;
using UnityEngine.SceneManagement;
using UnityEngine.UI;

namespace HasuCampus
{
    /// <summary>
    /// Tea's HUD: the order (who, how much, her patience), the cup's gauge, the score, a word for each cup, a one-line
    /// hint and the round's result. On a uGUI canvas in the camera's space, so the camera draws it into the PR clips
    /// without the UI Toolkit HUD's shots. Ours, not the game's (the game has no minigames).
    /// </summary>
    public sealed class TeaHud
    {
        static readonly Color Panel = new Color(0.07f, 0.08f, 0.12f, 0.86f);
        static readonly Color Accent = new Color32(0x9d, 0xb8, 0xff, 0xff);
        static readonly Color Soft = new Color(1, 1, 1, 0.62f);
        static readonly Color Tea = new Color32(0xc8, 0x7a, 0x3a, 0xff);
        static readonly Color PerfectBand = new Color(0.55f, 1f, 0.6f, 0.75f), GoodBand = new Color(1f, 0.92f, 0.5f, 0.4f);
        const float GaugeHeight = 300;

        readonly GameObject root, orderBox, gauge, resultBox;
        readonly Text guest, want, stats, hint, flash, gaugeLabel, rank, resultText;
        readonly RawImage face;
        readonly Image patience, fill, perfectBand, goodBand;
        float flashUntil;
        /// <summary>The guests' face icons, each loaded once (null for one without its PNG).</summary>
        readonly System.Collections.Generic.Dictionary<int, Texture2D> icons = new System.Collections.Generic.Dictionary<int, Texture2D>();

        public TeaHud(Camera cam)
        {
            root = new GameObject("Tea HUD");
            var canvas = root.AddComponent<Canvas>();
            canvas.renderMode = RenderMode.ScreenSpaceCamera;
            canvas.worldCamera = cam;
            canvas.planeDistance = cam.nearClipPlane + 0.05f;
            var scaler = root.AddComponent<CanvasScaler>();
            scaler.uiScaleMode = CanvasScaler.ScaleMode.ScaleWithScreenSize;
            scaler.referenceResolution = new Vector2(1280, 720);
            scaler.matchWidthOrHeight = 1;
            SceneManager.MoveGameObjectToScene(root, cam.gameObject.scene);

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

            // the score, top left (where the campus has its minimap)
            stats = Text(root, "Stats", 22, Color.white, TextAnchor.UpperLeft, new Vector2(0, 1), new Vector2(28, -24), new Vector2(360, 80));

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

            flash = Text(root, "Flash", 44, Color.white, TextAnchor.MiddleCenter, new Vector2(0.5f, 0.5f), new Vector2(0, 205), new Vector2(700, 60), new Vector2(0.5f, 0.5f));
            flash.gameObject.AddComponent<Outline>().effectColor = new Color(0, 0, 0, 0.8f);
            hint = Text(root, "Hint", 22, Color.white, TextAnchor.MiddleCenter, new Vector2(0.5f, 0), new Vector2(0, 34), new Vector2(900, 30), new Vector2(0.5f, 0));
            hint.gameObject.AddComponent<Outline>().effectColor = new Color(0, 0, 0, 0.8f);

            resultBox = Box("Result", root.transform, Panel);
            // (low, under the faces: the result's shot has her and Kozue across the middle)
            Place(resultBox, new Vector2(0.5f, 0), new Vector2(0, 36), new Vector2(520, 270), new Vector2(0.5f, 0));
            rank = Text(resultBox, "Rank", 88, Accent, TextAnchor.MiddleCenter, new Vector2(0.5f, 1), new Vector2(0, -14), new Vector2(440, 100), new Vector2(0.5f, 1));
            resultText = Text(resultBox, "Text", 22, Color.white, TextAnchor.UpperCenter, new Vector2(0.5f, 1), new Vector2(0, -120), new Vector2(480, 140), new Vector2(0.5f, 1));
            resultBox.SetActive(false);
        }

        static Font font;
        /// <summary>A font with Japanese for uGUI: the Mac's own (Hiragino), else Unity's built-in.</summary>
        static Font Font => font != null ? font : font =
            Font.CreateDynamicFontFromOSFont(new[] { "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Arial Unicode MS" }, 24)
            ?? Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");

        static GameObject Box(string name, Transform parent, Color color)
        {
            var go = new GameObject(name, typeof(RectTransform), typeof(Image));
            go.transform.SetParent(parent, false);
            go.GetComponent<Image>().color = color;
            return go;
        }

        static Text Label(string name, Transform parent, int size, Color color)
        {
            var go = new GameObject(name, typeof(RectTransform), typeof(Text));
            go.transform.SetParent(parent, false);
            var t = go.GetComponent<Text>();
            t.font = Font;
            t.fontSize = size;
            t.color = color;
            t.verticalOverflow = VerticalWrapMode.Overflow;
            t.raycastTarget = false;
            return t;
        }

        Image Band(string name, Color c)
        {
            var b = Box(name, gauge.transform, c).GetComponent<Image>();
            var r = b.rectTransform;
            r.anchorMin = r.anchorMax = new Vector2(0.5f, 0);
            r.pivot = new Vector2(0.5f, 0);
            return b;
        }

        static void Place(GameObject go, Vector2 anchor, Vector2 at, Vector2 size, Vector2? pivot = null)
        {
            var r = (RectTransform)go.transform;
            r.anchorMin = r.anchorMax = anchor;
            r.pivot = pivot ?? new Vector2(0.5f, 1);
            r.sizeDelta = size;
            r.anchoredPosition = at;
        }

        static void Stretch(RectTransform r)
        {
            r.anchorMin = Vector2.zero; r.anchorMax = Vector2.one;
            r.offsetMin = r.offsetMax = Vector2.zero;
            r.pivot = new Vector2(0, 0.5f);
        }

        static Text Text(GameObject parent, string name, int size, Color c, TextAnchor align, Vector2 anchor, Vector2 at, Vector2 box, Vector2? pivot = null)
        {
            var t = Label(name, parent.transform, size, c);
            t.alignment = align;
            t.horizontalOverflow = HorizontalWrapMode.Wrap;
            Place(t.gameObject, anchor, at, box, pivot ?? new Vector2(anchor.x, 1));
            return t;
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

        public void HideGauge()
        {
            gauge.SetActive(false);
            gaugeLabel.gameObject.SetActive(false);
        }

        public void ShowStats(TeaRound r) =>
            stats.text = $"Score {r.score}   Streak {r.streak}\nCup {Mathf.Min(r.orderIndex + 1, TeaRules.Orders)} / {TeaRules.Orders}   " +
                $"{Mathf.FloorToInt(r.timeLeft / 60)}:{Mathf.FloorToInt(r.timeLeft % 60):D2}";

        public void Hint(string text) => hint.text = text;

        /// <summary>A word for the cup just graded, for a moment.</summary>
        public void Flash(string text, Color c)
        {
            flash.text = text;
            flash.color = c;
            flashUntil = Time.time + 1.6f;
        }

        public void Tick() => flash.gameObject.SetActive(Time.time < flashUntil);

        public void ShowResult(TeaRound r, int best, bool newBest)
        {
            orderBox.SetActive(false);
            HideGauge();
            resultBox.SetActive(true);
            rank.text = TeaRules.Rank(r.score);
            resultText.text = $"{r.score} points{(newBest ? "  ·  a new best!" : $"  ·  best {best}")}\n" +
                $"Perfect {r.perfects}   Good {r.goods}\n\nSpace: again   ·   Esc: back to the club room";
        }

        public void HideResult() => resultBox.SetActive(false);

        public bool ResultShown => resultBox.activeSelf;

        public void Destroy()
        {
            foreach (var t in icons.Values) if (t != null) Object.Destroy(t);
            icons.Clear();
            Object.Destroy(root);
        }

    }
}
