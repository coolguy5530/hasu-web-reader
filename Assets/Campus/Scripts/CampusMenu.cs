using System;
using System.Collections.Generic;
using System.Linq;
using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.SceneManagement;
using UnityEngine.UI;

namespace HasuCampus
{
    /// <summary>
    /// The walk's lists (the wardrobe's outfits, the places) and its one-line hint, drawn on a canvas in the camera's
    /// space (so a camera rendering to a texture, as the tests do, draws them too). A list sits on the right, leaving
    /// her in view; the arrow keys and Enter pick from it, a click does too, Esc closes it.
    /// </summary>
    public class CampusMenu
    {
        public struct Item
        {
            public string label, sub;
            public bool on;
            public Action pick;
        }

        static readonly Color Panel = new Color(0.07f, 0.08f, 0.12f, 0.86f);
        static readonly Color Row = new Color(1, 1, 1, 0.06f);
        static readonly Color Accent = new Color32(0x9d, 0xb8, 0xff, 0xff); // docs/ui.md's flat accent
        static readonly Color Soft = new Color(1, 1, 1, 0.62f);

        readonly GameObject root, panel;
        readonly RectTransform content;
        readonly ScrollRect scroll;
        readonly Text title, hint;
        readonly List<(Image bg, Item item)> rows = new List<(Image, Item)>();
        int selected;

        public bool Open => panel.activeSelf;

        static Font font;
        /// <summary>A font with Japanese: the Mac's own (Hiragino), else Unity's built-in.</summary>
        static Font Font => font != null ? font : font =
            Font.CreateDynamicFontFromOSFont(new[] { "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Arial Unicode MS" }, 24)
            ?? Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");

        public CampusMenu(Camera cam)
        {
            root = new GameObject("Campus menu");
            var canvas = root.AddComponent<Canvas>();
            canvas.renderMode = RenderMode.ScreenSpaceCamera;
            canvas.worldCamera = cam;
            canvas.planeDistance = cam.nearClipPlane + 0.05f;
            var scaler = root.AddComponent<CanvasScaler>();
            scaler.uiScaleMode = CanvasScaler.ScaleMode.ScaleWithScreenSize;
            scaler.referenceResolution = new Vector2(1280, 720);
            scaler.matchWidthOrHeight = 1;
            root.AddComponent<GraphicRaycaster>();
            if (UnityEngine.Object.FindObjectOfType<EventSystem>() == null)
            {
                var events = new GameObject("EventSystem", typeof(EventSystem), typeof(StandaloneInputModule));
                SceneManager.MoveGameObjectToScene(events, cam.gameObject.scene);
            }
            // in the camera's scene: the place's scene, active while it's loaded, goes with it
            SceneManager.MoveGameObjectToScene(root, cam.gameObject.scene);

            panel = Box("List", root.transform, Panel);
            var pr = (RectTransform)panel.transform;
            pr.anchorMin = new Vector2(1, 0); pr.anchorMax = new Vector2(1, 1);
            pr.pivot = new Vector2(1, 0.5f);
            pr.sizeDelta = new Vector2(440, -48);
            pr.anchoredPosition = new Vector2(-24, 0);
            title = Label("Title", panel.transform, 26, Color.white);
            var tr = title.rectTransform;
            tr.anchorMin = new Vector2(0, 1); tr.anchorMax = new Vector2(1, 1);
            tr.pivot = new Vector2(0.5f, 1);
            tr.sizeDelta = new Vector2(-40, 64);
            tr.anchoredPosition = new Vector2(0, -8);

            var view = new GameObject("View", typeof(RectTransform), typeof(RectMask2D));
            var vr = (RectTransform)view.transform;
            vr.SetParent(panel.transform, false);
            vr.anchorMin = Vector2.zero; vr.anchorMax = Vector2.one;
            vr.offsetMin = new Vector2(12, 12); vr.offsetMax = new Vector2(-12, -76);
            var list = new GameObject("Items", typeof(RectTransform));
            content = (RectTransform)list.transform;
            content.SetParent(vr, false);
            content.anchorMin = new Vector2(0, 1); content.anchorMax = new Vector2(1, 1);
            content.pivot = new Vector2(0.5f, 1);
            content.sizeDelta = Vector2.zero;
            var layout = list.AddComponent<VerticalLayoutGroup>();
            layout.spacing = 6;
            layout.childControlHeight = true; layout.childControlWidth = true;
            layout.childForceExpandHeight = false;
            list.AddComponent<ContentSizeFitter>().verticalFit = ContentSizeFitter.FitMode.PreferredSize;
            scroll = panel.AddComponent<ScrollRect>();
            scroll.viewport = vr;
            scroll.content = content;
            scroll.horizontal = false;
            scroll.movementType = ScrollRect.MovementType.Clamped;
            scroll.scrollSensitivity = 30;
            panel.SetActive(false);

            var hintBox = Box("Hint", root.transform, Panel);
            var hr = (RectTransform)hintBox.transform;
            hr.anchorMin = hr.anchorMax = new Vector2(0.5f, 0);
            hr.pivot = new Vector2(0.5f, 0);
            hr.sizeDelta = new Vector2(320, 52);
            hr.anchoredPosition = new Vector2(0, 40);
            hint = Label("Text", hintBox.transform, 24, Color.white);
            hint.alignment = TextAnchor.MiddleCenter;
            Fill(hint.rectTransform);
            hintBox.SetActive(false);
        }

        /// <summary>Show a list: its title, its items (the one that's on marked and picked first).</summary>
        public void Show(string heading, IList<Item> items)
        {
            // (detached first: Destroy waits for the frame's end, and the new rows are laid out now)
            foreach (var c in content.Cast<Transform>().ToList()) { c.SetParent(null, false); UnityEngine.Object.Destroy(c.gameObject); }
            rows.Clear();
            title.text = heading;
            selected = 0;
            for (int i = 0; i < items.Count; i++)
            {
                var item = items[i];
                var row = Box($"Item {i}", content, Row);
                var bg = row.GetComponent<Image>();
                var le = row.AddComponent<LayoutElement>();
                le.preferredHeight = item.sub == null ? 48 : 64;
                var button = row.AddComponent<Button>();
                button.transition = Selectable.Transition.None;
                int at = i;
                button.onClick.AddListener(() => { selected = at; Paint(); item.pick?.Invoke(); });
                var label = Label("Label", row.transform, 22, item.on ? Accent : Color.white);
                label.text = (item.on ? "✓ " : "") + item.label;
                var lr = label.rectTransform;
                lr.anchorMin = new Vector2(0, 1); lr.anchorMax = new Vector2(1, 1);
                lr.pivot = new Vector2(0, 1);
                lr.sizeDelta = new Vector2(-28, 30);
                lr.anchoredPosition = new Vector2(14, item.sub == null ? -9 : -6);
                if (item.sub != null)
                {
                    var sub = Label("Sub", row.transform, 16, Soft);
                    sub.text = item.sub;
                    var sr = sub.rectTransform;
                    sr.anchorMin = new Vector2(0, 0); sr.anchorMax = new Vector2(1, 0);
                    sr.pivot = new Vector2(0, 0);
                    sr.sizeDelta = new Vector2(-28, 24);
                    sr.anchoredPosition = new Vector2(14, 6);
                }
                if (item.on) selected = i;
                rows.Add((bg, item));
            }
            panel.SetActive(true);
            Paint();
        }

        public void Hide() => panel.SetActive(false);

        public void Destroy() => UnityEngine.Object.Destroy(root);

        /// <summary>The one-line hint at the bottom (null hides it).</summary>
        public void Hint(string text)
        {
            hint.transform.parent.gameObject.SetActive(text != null);
            if (text != null) hint.text = text;
        }

        /// <summary>The keys while a list is open: up and down move, Enter picks, Esc closes.</summary>
        public void Keys()
        {
            if (!Open || rows.Count == 0) return;
            if (Input.GetKeyDown(KeyCode.Escape)) { Hide(); return; }
            int d = (Input.GetKeyDown(KeyCode.DownArrow) || Input.GetKeyDown(KeyCode.S) ? 1 : 0)
                  - (Input.GetKeyDown(KeyCode.UpArrow) || Input.GetKeyDown(KeyCode.W) ? 1 : 0);
            if (d != 0) Select(selected + d);
            if (Input.GetKeyDown(KeyCode.Return) || Input.GetKeyDown(KeyCode.KeypadEnter)) Pick(selected);
        }

        public int Count => rows.Count;

        /// <summary>Move the highlight to an item, scrolled into view.</summary>
        public void Select(int i)
        {
            selected = Mathf.Clamp(i, 0, rows.Count - 1);
            Paint();
        }

        public void Pick(int i)
        {
            Select(i);
            rows[selected].item.pick?.Invoke();
        }

        void Paint()
        {
            for (int i = 0; i < rows.Count; i++) rows[i].bg.color = i == selected ? new Color(Accent.r, Accent.g, Accent.b, 0.28f) : Row;
            Canvas.ForceUpdateCanvases();
            float h = content.rect.height, view = ((RectTransform)scroll.viewport).rect.height;
            if (h <= view || rows.Count == 0) return;
            var r = (RectTransform)rows[selected].bg.transform;
            float top = -r.anchoredPosition.y - r.rect.height * (1 - r.pivot.y);
            float y = Mathf.Clamp(content.anchoredPosition.y, top + r.rect.height - view, top);
            scroll.verticalNormalizedPosition = 1 - Mathf.Clamp01(y / (h - view));
        }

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
            t.horizontalOverflow = HorizontalWrapMode.Overflow;
            t.verticalOverflow = VerticalWrapMode.Overflow;
            t.raycastTarget = false;
            return t;
        }

        static void Fill(RectTransform r)
        {
            r.anchorMin = Vector2.zero; r.anchorMax = Vector2.one;
            r.offsetMin = r.offsetMax = Vector2.zero;
        }
    }
}
