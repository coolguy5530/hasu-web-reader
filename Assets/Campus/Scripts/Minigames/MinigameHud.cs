using UnityEngine;
using UnityEngine.SceneManagement;
using UnityEngine.UI;

namespace HasuCampus
{
    /// <summary>
    /// What every minigame's HUD has (M10): the score line top left, a word for each go in the middle, a one-line hint at
    /// the foot and the round's result card; each game adds its own (TeaHud, BoxHud). On a uGUI canvas in the camera's
    /// space, so the camera draws it into the PR clips without the UI Toolkit HUD's shots (#70 moves it there). Ours, not
    /// the game's (the game has no minigames).
    /// </summary>
    public abstract class MinigameHud
    {
        protected static readonly Color Panel = new Color(0.07f, 0.08f, 0.12f, 0.86f);
        protected static readonly Color Accent = new Color32(0x9d, 0xb8, 0xff, 0xff);
        protected static readonly Color Soft = new Color(1, 1, 1, 0.62f);
        public static readonly Color Good = new Color(0.6f, 1f, 0.65f), Fair = new Color(1f, 0.93f, 0.55f), Bad = new Color(1f, 0.6f, 0.6f);

        protected readonly GameObject root;
        readonly GameObject resultBox;
        readonly Text stats, hint, flash, rank, resultText;
        float flashUntil;

        protected MinigameHud(Camera cam, string name)
        {
            root = new GameObject(name);
            var canvas = root.AddComponent<Canvas>();
            canvas.renderMode = RenderMode.ScreenSpaceCamera;
            canvas.worldCamera = cam;
            canvas.planeDistance = cam.nearClipPlane + 0.05f;
            var scaler = root.AddComponent<CanvasScaler>();
            scaler.uiScaleMode = CanvasScaler.ScaleMode.ScaleWithScreenSize;
            scaler.referenceResolution = new Vector2(1280, 720);
            scaler.matchWidthOrHeight = 1;
            SceneManager.MoveGameObjectToScene(root, cam.gameObject.scene);

            // the score, top left (where the campus has its minimap)
            stats = Text(root, "Stats", 22, Color.white, TextAnchor.UpperLeft, new Vector2(0, 1), new Vector2(28, -24), new Vector2(420, 80));
            flash = Text(root, "Flash", 44, Color.white, TextAnchor.MiddleCenter, new Vector2(0.5f, 0.5f), new Vector2(0, 205), new Vector2(700, 60), new Vector2(0.5f, 0.5f));
            flash.gameObject.AddComponent<Outline>().effectColor = new Color(0, 0, 0, 0.8f);
            hint = Text(root, "Hint", 22, Color.white, TextAnchor.MiddleCenter, new Vector2(0.5f, 0), new Vector2(0, 34), new Vector2(900, 30), new Vector2(0.5f, 0));
            hint.gameObject.AddComponent<Outline>().effectColor = new Color(0, 0, 0, 0.8f);
            resultBox = Box("Result", root.transform, Panel);
            // (low, under the faces of whoever the result's shot has)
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

        protected static GameObject Box(string name, Transform parent, Color color)
        {
            var go = new GameObject(name, typeof(RectTransform), typeof(Image));
            go.transform.SetParent(parent, false);
            go.GetComponent<Image>().color = color;
            return go;
        }

        protected static void Place(GameObject go, Vector2 anchor, Vector2 at, Vector2 size, Vector2? pivot = null)
        {
            var r = (RectTransform)go.transform;
            r.anchorMin = r.anchorMax = anchor;
            r.pivot = pivot ?? new Vector2(0.5f, 1);
            r.sizeDelta = size;
            r.anchoredPosition = at;
        }

        protected static void Stretch(RectTransform r)
        {
            r.anchorMin = Vector2.zero; r.anchorMax = Vector2.one;
            r.offsetMin = r.offsetMax = Vector2.zero;
            r.pivot = new Vector2(0, 0.5f);
        }

        protected static Text Text(GameObject parent, string name, int size, Color c, TextAnchor align, Vector2 anchor, Vector2 at, Vector2 box, Vector2? pivot = null)
        {
            var go = new GameObject(name, typeof(RectTransform), typeof(Text));
            go.transform.SetParent(parent.transform, false);
            var t = go.GetComponent<Text>();
            t.font = Font;
            t.fontSize = size;
            t.color = c;
            t.alignment = align;
            t.horizontalOverflow = HorizontalWrapMode.Wrap;
            t.verticalOverflow = VerticalWrapMode.Overflow;
            t.raycastTarget = false;
            Place(go, anchor, at, box, pivot ?? new Vector2(anchor.x, 1));
            return t;
        }

        public void Stats(string text) => stats.text = text;

        public void Hint(string text) => hint.text = text;

        /// <summary>A word for the go just graded, for a moment.</summary>
        public void Flash(string text, Color c)
        {
            flash.text = text;
            flash.color = c;
            flashUntil = Time.time + 1.6f;
        }

        public void Tick() => flash.gameObject.SetActive(Time.time < flashUntil);

        /// <summary>The result: its rank, its score and best (in `unit`), a line of its own, and the keys (Esc back to `back`).</summary>
        public void ShowResult(string grade, int score, int best, bool newBest, string line, string back, string unit = "points") =>
            ShowResult(grade, $"{score} {unit}", $"{best} {unit}", newBest, line, back);

        /// <summary>The result with its score and best as text (best null for none yet).</summary>
        public void ShowResult(string grade, string score, string best, bool newBest, string line, string back)
        {
            HideOwn();
            resultBox.SetActive(true);
            rank.text = grade;
            resultText.text = $"{score}{(newBest ? "  ·  a new best!" : best != null ? $"  ·  best {best}" : "")}\n{line}\n\nSpace: again   ·   Esc: back to {back}";
        }

        public void HideResult() => resultBox.SetActive(false);

        public bool ResultShown => resultBox.activeSelf;

        /// <summary>The game's own parts hidden (for the result).</summary>
        protected virtual void HideOwn() { }

        public virtual void Destroy() => Object.Destroy(root);
    }
}
