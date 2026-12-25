using System;
using System.Collections.Generic;
using System.IO;
using UnityEngine;
using UnityEngine.UIElements;

namespace HasuCampus
{
    /// <summary>
    /// The walk's lists (the wardrobe's outfits, the places), drawn in the HUD's UI Toolkit panel as the site's character
    /// viewer draws its Outfit panel (hasu-web-reader's CharacterViewer.tsx): a grid of cards, each its picture (the
    /// costume's thumbnail, the room's), a tick on the one she's in, a chip (Hair 2) where there is one, and under it
    /// the name in English and in Japanese (the game's Japanese UI face, as its own cards: README, "The fonts"). Items without a picture are rows. A list stands on the
    /// right, leaving her in view (the outfit she's trying on); the arrow keys and Enter pick from it, a click does too,
    /// Esc or Close shuts it.
    /// </summary>
    public class CampusMenu
    {
        public struct Item
        {
            public string label, sub;
            public bool on;
            public Action pick;
            /// <summary>Its card's picture (Pictures.Costume, Pictures.Place), or null for a row.</summary>
            public Texture2D picture;
            /// <summary>A note on the picture's corner (the site's "Hair 2"), or null.</summary>
            public string chip;
        }

        /// <summary>The cards' size (reference px: the site's 150 px cards, 3:4) and how many to a line.</summary>
        const float CardW = 180, CardH = 240, Gap = 14;
        const int Columns = 3;
        /// <summary>The ring round the highlighted item and the one she's in (always this wide, clear when off).</summary>
        const float Ring = 4;
        /// <summary>The panel: the cards with their right margins, and its padding.</summary>
        const float Width = Columns * (CardW + Gap) + 48;
        static readonly Color RowColour = new Color(1, 1, 1, 0.08f), OnColour = new Color(1, 1, 1, 0.22f), Soft = new Color(1, 1, 1, 0.75f);
        /// <summary>docs/ui.md: the flat accent (the site's picked ring and tick), the grey under a name.</summary>
        static readonly Color Accent = new Color32(0x9d, 0xb8, 0xff, 0xff), Grey = new Color32(0x8a, 0x90, 0x9c, 0xff);

        readonly CampusHud hud;
        readonly VisualElement layer;
        readonly Label title;
        /// <summary>
        /// The window and what's in it, scrolled by moving it up (not a ScrollView: its layout comes from the default
        /// theme, which this panel runs without, so it neither clips nor keeps its children's size).
        /// </summary>
        readonly VisualElement viewport, content;
        float offset;
        readonly List<(VisualElement box, Item item)> rows = new List<(VisualElement, Item)>();
        int selected;
        bool grid;
        /// <summary>The highlight still to scroll into view, once the items have their layout.</summary>
        bool reveal;

        public bool Open => layer.style.display == DisplayStyle.Flex;

        public CampusMenu(CampusHud hud)
        {
            this.hud = hud;
            layer = new VisualElement();
            layer.style.position = Position.Absolute;
            layer.style.right = 32;
            layer.style.top = 112;
            layer.style.bottom = 150; // (above the prompt button)
            layer.style.width = Width;
            layer.style.paddingLeft = layer.style.paddingRight = 24;
            layer.style.paddingTop = layer.style.paddingBottom = 24;
            layer.style.backgroundColor = new Color(0, 0, 0, 0.6f);
            CampusHud.Radius(layer, 32);
            layer.RegisterCallback<ClickEvent>(e => e.StopPropagation()); // (a click on it is the list's, not the walk's)

            var head = new VisualElement();
            head.style.flexDirection = FlexDirection.Row;
            head.style.alignItems = Align.Center;
            head.style.justifyContent = Justify.SpaceBetween;
            head.style.marginBottom = 18;
            title = hud.Text("", 34, head);
            title.style.flexShrink = 1;
            title.style.unityTextAlign = TextAnchor.MiddleLeft;
            var close = CampusHud.Pill(null, CampusHud.Ink);
            close.style.backgroundColor = Color.white;
            close.style.minHeight = 52;
            close.style.paddingLeft = close.style.paddingRight = 24;
            CampusHud.Radius(close, 26);
            hud.Text("Close", 24, close);
            close.RegisterCallback<ClickEvent>(e => { e.StopPropagation(); Hide(); });
            head.Add(close);
            layer.Add(head);

            viewport = new VisualElement();
            viewport.style.flexGrow = 1;
            viewport.style.overflow = Overflow.Hidden;
            content = new VisualElement();
            content.style.position = Position.Absolute;
            content.style.left = content.style.right = content.style.top = 0;
            viewport.Add(content);
            viewport.RegisterCallback<WheelEvent>(e => { e.StopPropagation(); ScrollTo(offset + e.delta.y * 40); });
            layer.Add(viewport);
            layer.style.display = DisplayStyle.None;
            hud.Root.Add(layer);
        }

        /// <summary>
        /// Show a list: its title, its items (the one that's on marked and highlighted first), their names in labelFont
        /// (else the UI's).
        /// </summary>
        public void Show(string heading, IList<Item> items, FontDefinition? labelFont = null)
        {
            // (the same list again, as after a change of clothes: it stays where it was, no jump to the top and back)
            bool refresh = Open && heading == title.text;
            content.Clear();
            rows.Clear();
            if (!refresh) ScrollTo(0);
            title.text = heading;
            selected = 0;
            grid = false;
            foreach (var item in items) grid |= item.picture != null;
            content.style.flexDirection = grid ? FlexDirection.Row : FlexDirection.Column;
            content.style.flexWrap = grid ? Wrap.Wrap : Wrap.NoWrap;
            for (int i = 0; i < items.Count; i++)
            {
                var item = items[i];
                var box = grid ? Card(item, labelFont) : Row(item, labelFont);
                int at = i;
                box.RegisterCallback<ClickEvent>(e => { e.StopPropagation(); Pick(at); });
                if (item.on) selected = i;
                content.Add(box);
                rows.Add((box, item));
            }
            layer.style.display = DisplayStyle.Flex;
            Paint();
        }

        /// <summary>A card, as the site's outfit cards: the picture (3:4), its tick and chip, the names on white under it.</summary>
        VisualElement Card(Item item, FontDefinition? labelFont)
        {
            var card = new VisualElement();
            card.style.flexShrink = 0;
            card.style.width = CardW;
            card.style.marginRight = card.style.marginBottom = Gap;
            card.style.overflow = Overflow.Hidden;
            card.style.backgroundColor = Color.white;
            CampusHud.Radius(card, 14);
            CampusHud.Border(card, Ring, Color.clear); // (its ring's room kept, so ringing one doesn't move the rest)
            var pic = new VisualElement { pickingMode = PickingMode.Ignore };
            pic.style.width = CardW;
            pic.style.height = CardH;
            pic.style.backgroundColor = (Color)new Color32(0xf0, 0xf2, 0xf5, 0xff);
            if (item.picture != null)
            {
                pic.style.backgroundImage = new StyleBackground(item.picture);
                pic.style.unityBackgroundScaleMode = ScaleMode.ScaleAndCrop;
            }
            if (item.on)
            {
                var tick = new VisualElement { pickingMode = PickingMode.Ignore };
                tick.style.position = Position.Absolute;
                tick.style.right = tick.style.top = 10;
                tick.style.width = tick.style.height = 36;
                tick.style.backgroundColor = Accent;
                tick.style.alignItems = Align.Center;
                tick.style.justifyContent = Justify.Center;
                CampusHud.Radius(tick, 18);
                hud.Text("✓", 22, tick);
                pic.Add(tick);
            }
            if (item.chip != null)
            {
                var chip = new VisualElement { pickingMode = PickingMode.Ignore };
                chip.style.position = Position.Absolute;
                chip.style.left = chip.style.bottom = 10;
                chip.style.paddingLeft = chip.style.paddingRight = 8;
                chip.style.backgroundColor = new Color(1, 1, 1, 0.9f);
                CampusHud.Radius(chip, 6);
                var t = hud.Text(item.chip, 17, chip);
                t.style.color = CampusHud.Ink;
                pic.Add(chip);
            }
            card.Add(pic);
            var foot = new VisualElement { pickingMode = PickingMode.Ignore };
            // (8, not 12: Poppins Medium sets a name ~7% wider than Helvetica Neue did, so 156 px holds about what 148 px
            // did: "Kosuzu's room" whole; "Megumi's room" and "Season / Date: Dec" were cut before too)
            foot.style.paddingLeft = foot.style.paddingRight = 8;
            foot.style.paddingTop = foot.style.paddingBottom = 9;
            var en = OneLine(hud.Text(item.label, 21, foot, labelFont));
            en.style.color = CampusHud.Ink;
            if (item.sub != null)
            {
                var ja = OneLine(hud.Text(item.sub, 16, foot, hud.JapaneseUiFontDef));
                ja.style.color = Grey;
                ja.style.marginTop = 2;
            }
            card.Add(foot);
            return card;
        }

        /// <summary>A row for an item without a picture: its name, and under it the Japanese.</summary>
        VisualElement Row(Item item, FontDefinition? labelFont)
        {
            var row = new VisualElement();
            row.style.flexShrink = 0;
            row.style.marginBottom = 12;
            row.style.paddingLeft = row.style.paddingRight = 24;
            row.style.paddingTop = row.style.paddingBottom = item.sub == null ? 16 : 12;
            CampusHud.Radius(row, 24);
            CampusHud.Border(row, Ring, Color.clear);
            var label = hud.Text((item.on ? "✓  " : "") + item.label, 28, row, labelFont);
            label.style.unityTextAlign = TextAnchor.MiddleLeft;
            var under = item.chip == null ? item.sub : item.sub == null ? item.chip : $"{item.sub}  ·  {item.chip}";
            if (under != null)
            {
                var sub = hud.Text(under, 22, row, hud.JapaneseUiFontDef);
                sub.style.unityTextAlign = TextAnchor.MiddleLeft;
                sub.style.color = Soft;
                sub.style.marginTop = 4;
            }
            return row;
        }

        /// <summary>One line, cut with an ellipsis (the site's truncate).</summary>
        static Label OneLine(Label l)
        {
            l.style.unityTextAlign = TextAnchor.MiddleLeft;
            l.style.whiteSpace = WhiteSpace.NoWrap;
            l.style.overflow = Overflow.Hidden;
            l.style.textOverflow = TextOverflow.Ellipsis;
            return l;
        }

        public void Hide() => layer.style.display = DisplayStyle.None;

        public void Destroy() => layer.RemoveFromHierarchy();

        /// <summary>The keys while a list is open: the arrows (or WASD) move, Enter picks, Esc closes.</summary>
        public void Keys()
        {
            if (!Open || rows.Count == 0) return;
            // (items just made have no size until the panel's next layout: the highlight is shown once they do)
            if (reveal) Reveal();
            if (Input.GetKeyDown(KeyCode.Escape)) { Hide(); return; }
            int line = grid ? Columns : 1;
            int d = (Input.GetKeyDown(KeyCode.DownArrow) || Input.GetKeyDown(KeyCode.S) ? line : 0)
                  - (Input.GetKeyDown(KeyCode.UpArrow) || Input.GetKeyDown(KeyCode.W) ? line : 0);
            if (grid)
                d += (Input.GetKeyDown(KeyCode.RightArrow) || Input.GetKeyDown(KeyCode.D) ? 1 : 0)
                   - (Input.GetKeyDown(KeyCode.LeftArrow) || Input.GetKeyDown(KeyCode.A) ? 1 : 0);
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

        /// <summary>
        /// Cards: the highlighted one ringed in white, the one she's in in the accent. Rows: the highlighted one in the
        /// site's gradient, the one that's on ringed in white.
        /// </summary>
        void Paint()
        {
            for (int i = 0; i < rows.Count; i++)
            {
                var (box, item) = rows[i];
                bool hi = i == selected;
                if (grid) CampusHud.Border(box, Ring, hi ? Color.white : item.on ? Accent : Color.clear);
                else
                {
                    box.style.backgroundImage = hi ? new StyleBackground(hud.ButtonGradient) : new StyleBackground(StyleKeyword.None);
                    box.style.backgroundColor = hi ? Color.clear : item.on ? OnColour : RowColour;
                    CampusHud.Border(box, Ring, item.on ? Color.white : Color.clear);
                }
            }
            reveal = true;
            Reveal();
        }

        /// <summary>Scroll so the highlighted item is wholly in the window (no further), once it has its layout.</summary>
        void Reveal()
        {
            if (rows.Count == 0) { reveal = false; return; }
            var box = rows[selected].box;
            float view = viewport.layout.height, top = box.layout.y, h = box.layout.height;
            // (not laid out yet, sizes NaN or 0, where NaN fails every comparison: Keys tries again next frame)
            if (!(view > 0) || !(h > 0) || float.IsNaN(top)) return;
            reveal = false;
            if (top < offset) ScrollTo(top);
            else if (top + h > offset + view) ScrollTo(top + h - view);
        }

        /// <summary>Scroll to an offset (px from the top), within what there is to scroll.</summary>
        void ScrollTo(float y)
        {
            float extra = content.layout.height - viewport.layout.height;
            offset = Mathf.Clamp(y, 0, float.IsNaN(extra) ? 0 : Mathf.Max(0, extra));
            content.style.top = -offset;
        }

        /// <summary>
        /// The cards' pictures, from tools/make_ui_assets.py's JPEGs in Local/ (the store's are WebP, which Unity can't
        /// decode): the costumes' thumbnails (the character viewer's) and the places'. Loaded once each; null without one.
        /// </summary>
        public static class Pictures
        {
            static readonly Dictionary<string, Texture2D> Loaded = new Dictionary<string, Texture2D>();

            public static Texture2D Costume(string id) => Cached(Path.Combine("costume-thumb", id + ".jpg"));
            public static Texture2D Place(string id) => Cached(Path.Combine("room-thumb", id + ".jpg"));

            static Texture2D Cached(string rel) => Loaded.TryGetValue(rel, out var t) ? t : Loaded[rel] = Local(rel, TextureFormat.RGB24);

            /// <summary>
            /// A picture from Local/ (tools/make_ui_assets.py), on the GPU only (no CPU copy kept), or null (logged) without
            /// one or if it won't decode.
            /// </summary>
            public static Texture2D Local(string rel, TextureFormat format)
            {
                var path = Path.Combine(Application.dataPath, "..", "Local", rel);
                if (!File.Exists(path)) { Debug.LogWarning($"[campus] no {path}: run tools/make_ui_assets.py"); return null; }
                var t = new Texture2D(2, 2, format, false) { name = Path.GetFileName(rel) };
                if (t.LoadImage(File.ReadAllBytes(path), markNonReadable: true)) return t;
                UnityEngine.Object.Destroy(t);
                return null;
            }
        }
    }
}
