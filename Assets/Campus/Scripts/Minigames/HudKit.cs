using System.Collections.Generic;
using System.IO;
using UnityEngine;
using UnityEngine.UIElements;

namespace HasuCampus
{
    /// <summary>
    /// The minigames' HUD parts in UI Toolkit, after the game's rhythm-game HUD and result screen (the user's pick,
    /// 2026-12-25; out/game-ui/report.md): its sprites from tools/make_hud_assets.py's PNGs in Local/hud/ (game data,
    /// git-ignored), its colours (the plum pill with the pink ring, the dark bar track, the score gradient, the rank
    /// colours) and its face, FOT-RODIN Pro B and EB (Local/fonts/, tools/make_game_fonts.py --rodin), white with a
    /// coloured outline as its TextMeshPro materials draw it. The game has no keyboard prompts (it's a touch game): a key
    /// cap is its glossy square button with the key on it (composed: docs/data-not-from-the-dump.md).
    /// </summary>
    public static class HudKit
    {
        public static readonly Color Plum = Hex("#4d313f", 0.7f), Pink = Hex("#ff3a99"), Cyan = Hex("#1debc7"),
            Blue = Hex("#0084ff"), Orange = Hex("#ff574c"), Teal = Hex("#00bdb6"), Shadow = Hex("#2a1a24"),
            TrackOut = Hex("#4e444b"), TrackIn = Hex("#191418"), ScoreFrom = Hex("#47f4f2"), ScoreTo = Hex("#df5dfb"),
            PanelLight = Hex("#f6f6f6", 0.92f), Grey = Hex("#696365"), Lilac = Hex("#9b91ae"), Rule = Hex("#d9d6dc");
        /// <summary>The result screen's rank colours (the rank hexagon's fill): S, A, B, C, D.</summary>
        public static readonly Dictionary<string, Color> RankColours = new Dictionary<string, Color>
        {
            ["S"] = Hex("#b193cb"), ["A"] = Hex("#fd5b91"), ["B"] = Hex("#1ec4a7"), ["C"] = Hex("#36d7e1"), ["D"] = Hex("#8596d0"),
        };

        public static Color Hex(string s, float a = 1)
        {
            ColorUtility.TryParseHtmlString(s, out var c);
            c.a = a;
            return c;
        }

        static readonly Dictionary<string, Texture2D> Textures = new Dictionary<string, Texture2D>();
        static FontDefinition? rodin, rodinHeavy;

        /// <summary>A sprite of the game's UI from Local/hud/ (loaded once), or null without it.</summary>
        public static Texture2D Sprite(string name)
        {
            if (Textures.TryGetValue(name, out var t)) return t;
            var path = Path.Combine(Application.dataPath, "..", "Local", "hud", name + ".png");
            if (File.Exists(path))
            {
                t = new Texture2D(2, 2, TextureFormat.RGBA32, false) { name = name, wrapMode = TextureWrapMode.Clamp };
                if (!t.LoadImage(File.ReadAllBytes(path))) { Object.Destroy(t); t = null; }
            }
            else Debug.LogWarning($"[campus] no {path}: run tools/make_hud_assets.py");
            return Textures[name] = t;
        }

        static Dictionary<string, (int left, int bottom, int right, int top)> borders;

        /// <summary>
        /// A sprite's nine-slice border in pixels, from Local/hud/borders.json (tools/make_hud_assets.py: the Sprite's
        /// m_Border, left, bottom, right, top); the key cap's as 5.1.0 has it (28, 40, 28, 28 of 60 × 72) without it.
        /// </summary>
        static (int left, int bottom, int right, int top) Border(string name)
        {
            if (borders == null)
            {
                borders = new Dictionary<string, (int, int, int, int)>();
                var path = Path.Combine(Application.dataPath, "..", "Local", "hud", "borders.json");
                if (File.Exists(path))
                    foreach (System.Text.RegularExpressions.Match m in System.Text.RegularExpressions.Regex.Matches(File.ReadAllText(path),
                                 @"""([^""]+)"":\s*\[\s*(\d+),\s*(\d+),\s*(\d+),\s*(\d+)\s*\]"))
                        borders[m.Groups[1].Value] = (int.Parse(m.Groups[2].Value), int.Parse(m.Groups[3].Value), int.Parse(m.Groups[4].Value), int.Parse(m.Groups[5].Value));
            }
            return borders.TryGetValue(name, out var b) ? b : (28, 40, 28, 28);
        }

        /// <summary>FOT-RODIN Pro B and EB, the rhythm game's face (Poppins Medium without them).</summary>
        public static FontDefinition Rodin => rodin ??= FontDefinition.FromSDFFont(StoryFont.LoadUiFace("FOT-RODINPRO-B"));
        public static FontDefinition RodinHeavy => rodinHeavy ??= FontDefinition.FromSDFFont(StoryFont.LoadUiFace("FOT-RODINPRO-EB"));

        /// <summary>A Rodin label, white with the game's coloured outline (or plain in `ink` without one).</summary>
        public static HudText Text(string s, float size, Color? outline = null, bool heavy = false, Color? ink = null) =>
            new HudText(s, size, heavy, ink ?? Color.white, outline);

        /// <summary>
        /// The HUD's text: Rodin, white or in its ink, and with an outline outside it as the game's TextMeshPro materials
        /// draw theirs (the face dilated 0.3, the outline 0.4 past it). UI Toolkit's outline straddles the glyph's edge and
        /// thins the face, so an outlined one is the text twice: the outlined copy (in the layout, in the outline's colour)
        /// and the face laid over it, whole. (Its own element: a Label with children stops measuring its text.) The font,
        /// size, colour and alignment are set here and inherited by both.
        /// </summary>
        public sealed class HudText : VisualElement
        {
            readonly Label back, face;

            public HudText(string s, float size, bool heavy, Color ink, Color? outline)
            {
                pickingMode = PickingMode.Ignore;
                style.unityFontDefinition = heavy ? RodinHeavy : Rodin;
                style.fontSize = size;
                style.color = ink;
                style.unityTextAlign = TextAnchor.MiddleCenter;
                style.whiteSpace = WhiteSpace.NoWrap;
                style.flexShrink = 0;
                back = Bare(s);
                Add(back);
                if (outline is Color o)
                {
                    // (20% of its size across the glyph's edge, so 10% shows outside the face: as far as the font's SDF
                    // padding reaches, 9 px of its 90-pt samples)
                    back.style.unityTextOutlineWidth = Mathf.Max(2, size * 0.2f);
                    Outline(o);
                    face = Bare(s);
                    face.style.position = Position.Absolute;
                    face.style.left = face.style.top = face.style.right = face.style.bottom = 0;
                    Add(face);
                }
            }

            static Label Bare(string s)
            {
                var l = new Label(s) { pickingMode = PickingMode.Ignore };
                l.style.marginLeft = l.style.marginRight = l.style.marginTop = l.style.marginBottom = 0;
                l.style.paddingLeft = l.style.paddingRight = l.style.paddingTop = l.style.paddingBottom = 0;
                return l;
            }

            public string text
            {
                get => back.text;
                set
                {
                    if (back.text == value) return;
                    back.text = value;
                    if (face != null) face.text = value;
                }
            }

            /// <summary>Its outline's colour, changed (an outlined one).</summary>
            public void Outline(Color c) => back.style.color = back.style.unityTextOutlineColor = c;
        }

        /// <summary>An element showing a sprite at a height (its width by its aspect), tinted or not.</summary>
        public static VisualElement Image(string sprite, float height, Color? tint = null)
        {
            var e = new VisualElement { pickingMode = PickingMode.Ignore };
            var t = Sprite(sprite);
            e.style.height = height;
            e.style.width = t != null ? height * t.width / t.height : height;
            e.style.flexShrink = 0;
            if (t != null) e.style.backgroundImage = new StyleBackground(t);
            if (tint is Color c) e.style.unityBackgroundImageTintColor = c;
            return e;
        }

        public static void Radius(VisualElement e, float r) =>
            e.style.borderTopLeftRadius = e.style.borderTopRightRadius = e.style.borderBottomLeftRadius = e.style.borderBottomRightRadius = r;

        public static void Ring(VisualElement e, float w, Color c)
        {
            e.style.borderLeftWidth = e.style.borderRightWidth = e.style.borderTopWidth = e.style.borderBottomWidth = w;
            e.style.borderLeftColor = e.style.borderRightColor = e.style.borderTopColor = e.style.borderBottomColor = c;
        }

        /// <summary>The rhythm HUD's pill: a fill and a ring (the plum with the pink ring by default), a row inside.</summary>
        public static VisualElement Pill(Color? fill = null, Color? ring = null, float height = 58)
        {
            var p = new VisualElement { pickingMode = PickingMode.Ignore };
            p.style.flexDirection = FlexDirection.Row;
            p.style.alignItems = Align.Center;
            p.style.height = height;
            p.style.paddingLeft = p.style.paddingRight = height * 0.4f;
            p.style.backgroundColor = fill ?? Plum;
            Radius(p, height / 2);
            Ring(p, 3, ring ?? Pink);
            return p;
        }

        /// <summary>A key cap: the game's glossy square button, sliced, with the key on it in Rodin EB.</summary>
        public static VisualElement KeyCap(string key, float height = 40)
        {
            var cap = new VisualElement { pickingMode = PickingMode.Ignore };
            var t = Sprite("ui_sukusute_btn_02_blue");
            cap.style.height = height;
            cap.style.minWidth = height;
            // (the key inside the button's inner ring, which runs 12 px in from its edges, on its raised face: the face is
            // its top 59 of 72 px, the darker base under it, so the ring's middle is 0.08 of the height above the cap's)
            cap.style.paddingLeft = cap.style.paddingRight = height * 0.36f;
            cap.style.paddingBottom = height * 0.16f;
            cap.style.justifyContent = Justify.Center;
            cap.style.alignItems = Align.Center;
            cap.style.flexShrink = 0;
            if (t != null)
            {
                cap.style.backgroundImage = new StyleBackground(t);
                // (its nine-slice border, scaled with the cap)
                var b = Border("ui_sukusute_btn_02_blue");
                cap.style.unitySliceLeft = b.left;
                cap.style.unitySliceBottom = b.bottom;
                cap.style.unitySliceRight = b.right;
                cap.style.unitySliceTop = b.top;
                float k = height / t.height;
                cap.style.unitySliceScale = k;
            }
            else
            {
                cap.style.backgroundColor = Blue;
                Radius(cap, height * 0.25f);
            }
            cap.Add(Text(key, height * 0.38f, Blue, heavy: true));
            return cap;
        }

        /// <summary>A prompt's part: a key cap or words.</summary>
        public struct Part
        {
            public string key, words;
            /// <summary>Whether its key cap pulses (a key to tap fast).</summary>
            public bool pulse;
            public static Part Key(string k, bool pulse = false) => new Part { key = k, pulse = pulse };
            public static Part Words(string w) => new Part { words = w };
            /// <summary>A wider space between two prompts on one line ("[A] [D] Stack   [Space] Set down").</summary>
            public static Part Gap => new Part();
        }

        /// <summary>Fill a row with prompt parts: key caps and Rodin words (white, a dark outline), glyph first as written.</summary>
        public static void Prompt(VisualElement row, float size, params Part[] parts)
        {
            row.Clear();
            for (int i = 0; i < parts.Length; i++)
            {
                var e = parts[i].key != null ? KeyCap(parts[i].key, size * 1.6f) :
                        parts[i].words != null ? Text(parts[i].words, size, Shadow) : new VisualElement { pickingMode = PickingMode.Ignore };
                if (parts[i].key == null && parts[i].words == null) e.style.width = size;
                if (i > 0) e.style.marginLeft = size * 0.5f;
                row.Add(e);
            }
        }

        /// <summary>A number in the game's digit sprites: "score" (pink; a comma for ',') or "combo" (cyan).</summary>
        public sealed class Digits : VisualElement
        {
            readonly string kind;
            readonly float height;
            string shown;

            public Digits(string kind, float height)
            {
                this.kind = kind;
                this.height = height;
                pickingMode = PickingMode.Ignore;
                style.flexDirection = FlexDirection.Row;
                style.alignItems = Align.Center;
            }

            public void Set(string s)
            {
                if (s == shown) return;
                shown = s;
                Clear();
                foreach (char ch in s)
                {
                    string name = ch == ',' ? $"ui_sc2_ingame_num_{kind}_10" : char.IsDigit(ch) ? $"ui_sc2_ingame_num_{kind}_{ch}" : null;
                    if (name == null) continue;
                    // (without Local/hud: the number in Rodin, in the digits' colour)
                    if (Sprite(name) == null) { Add(Text(ch.ToString(), height * 0.9f, kind == "combo" ? Teal : Pink, heavy: true)); continue; }
                    var d = Image(name, ch == ',' ? height * 0.9f : height);
                    d.style.marginLeft = -height * 0.06f;
                    Add(d);
                }
            }
        }

        /// <summary>
        /// The rhythm HUD's bar: the dark track (#4e444b, #191418 inside, 16 px across at its size), and in it a zone in the
        /// score gradient (a band round it the same, dimmed), a fill from the bottom (or the left, lying down) in the
        /// gradient or a colour of its own (faint past `fadeAbove`), a white marker, and a cap at the far end in a warning
        /// colour.
        /// </summary>
        public sealed class Bar : VisualElement
        {
            public bool vertical = true;
            public float zoneCentre = -1, zoneWidth, bandCentre = -1, bandWidth, fill = -1, fadeAbove = -1, marker = -1;
            public Color fillFrom = ScoreFrom, fillTo = ScoreTo;
            public Color? fillColour, cap;

            public Bar()
            {
                pickingMode = PickingMode.Ignore;
                generateVisualContent += Draw;
            }

            (float, float, float, float, float, float, float, Color?, Color?) drawn;

            /// <summary>Drawn again if anything moved since it was last.</summary>
            public void Changed()
            {
                var now = (zoneCentre, zoneWidth, bandCentre, bandWidth, fill, fadeAbove, marker, fillColour, cap);
                if (now.Equals(drawn)) return;
                drawn = now;
                MarkDirtyRepaint();
            }

            void Draw(MeshGenerationContext ctx)
            {
                var r = contentRect;
                if (r.width <= 0 || r.height <= 0) return;
                var p = ctx.painter2D;
                Round(p, r, Mathf.Min(r.width, r.height) / 2, TrackOut);
                var inner = new Rect(r.x + 4, r.y + 4, r.width - 8, r.height - 8);
                Round(p, inner, Mathf.Min(inner.width, inner.height) / 2, TrackIn);
                float len = vertical ? inner.height : inner.width;
                Rect Span(float a, float b, float narrow = 2) // a, b: 0-1 from the start (bottom or left)
                {
                    a = Mathf.Clamp01(a); b = Mathf.Clamp01(b);
                    return vertical ? new Rect(inner.x + narrow, inner.yMax - len * b, inner.width - 2 * narrow, len * (b - a))
                                    : new Rect(inner.x + len * a, inner.y + narrow, len * (b - a), inner.height - 2 * narrow);
                }
                if (cap is Color c) Gradient(p, Span(0.96f, 1), c, c);
                if (bandCentre >= 0) Gradient(p, Span(bandCentre - bandWidth / 2, bandCentre + bandWidth / 2), Faded(fillFrom, 0.35f), Faded(fillTo, 0.35f));
                if (zoneCentre >= 0) Gradient(p, Span(zoneCentre - zoneWidth / 2, zoneCentre + zoneWidth / 2), fillFrom, fillTo);
                if (fill > 0)
                {
                    // (a fill of its own colour goes over the zones, narrower, so they show either side of it)
                    float narrow = fillColour != null ? Mathf.Min(inner.width, inner.height) * 0.3f : 2;
                    var from = fillColour ?? fillFrom;
                    var to = fillColour ?? fillTo;
                    float solid = fadeAbove >= 0 ? Mathf.Min(fill, fadeAbove) : fill;
                    Gradient(p, Span(0, solid, narrow), from, to);
                    if (fill > solid) Gradient(p, Span(solid, fill, narrow), Faded(from, 0.08f), Faded(to, 0.08f));
                }
                if (marker >= 0)
                {
                    var m = vertical ? new Rect(r.x - 6, inner.yMax - len * Mathf.Clamp01(marker) - 3, r.width + 12, 6)
                                     : new Rect(inner.x + len * Mathf.Clamp01(marker) - 3, r.y - 6, 6, r.height + 12);
                    Round(p, m, 3, Color.white);
                }
            }

            static Color Faded(Color c, float a) => new Color(c.r, c.g, c.b, c.a * a);

            /// <summary>A span in strips from one colour to the other (along the bar).</summary>
            void Gradient(Painter2D p, Rect s, Color a, Color b)
            {
                if (s.width <= 0 || s.height <= 0) return;
                const int n = 12;
                for (int i = 0; i < n; i++)
                {
                    float t0 = i / (float)n, t1 = (i + 1) / (float)n;
                    var strip = vertical ? new Rect(s.x, s.yMax - s.height * t1, s.width, s.height / n + 0.5f)
                                         : new Rect(s.x + s.width * t0, s.y, s.width / n + 0.5f, s.height);
                    p.fillColor = Color.Lerp(a, b, (t0 + t1) / 2);
                    p.BeginPath();
                    p.MoveTo(new Vector2(strip.xMin, strip.yMin)); p.LineTo(new Vector2(strip.xMax, strip.yMin));
                    p.LineTo(new Vector2(strip.xMax, strip.yMax)); p.LineTo(new Vector2(strip.xMin, strip.yMax));
                    p.ClosePath();
                    p.Fill();
                }
            }
        }

        /// <summary>A rounded rectangle, filled.</summary>
        public static void Round(Painter2D p, Rect r, float radius, Color c)
        {
            radius = Mathf.Min(radius, r.width / 2, r.height / 2);
            p.fillColor = c;
            p.BeginPath();
            p.MoveTo(new Vector2(r.xMin + radius, r.yMin));
            p.ArcTo(new Vector2(r.xMax, r.yMin), new Vector2(r.xMax, r.yMax), radius);
            p.ArcTo(new Vector2(r.xMax, r.yMax), new Vector2(r.xMin, r.yMax), radius);
            p.ArcTo(new Vector2(r.xMin, r.yMax), new Vector2(r.xMin, r.yMin), radius);
            p.ArcTo(new Vector2(r.xMin, r.yMin), new Vector2(r.xMax, r.yMin), radius);
            p.ClosePath();
            p.Fill();
        }

        /// <summary>
        /// The rhythm HUD's ring gauge: its dark base (ui_sc2_ingame_gage_base_02, 94 px) with the ring itself on it (the
        /// blue AP ring ui_sc2_ingame_gage_ap or the orange voltage ring ui_sc2_ingame_gage_voltage, 90 px: its band 16 px
        /// wide, 29 to 45 px out), and the part of the ring not yet filled painted over in the base's own dark (#191418),
        /// so it fills clockwise from the top.
        /// </summary>
        public sealed class RingGauge : VisualElement
        {
            static readonly Color Empty = Hex("#191418");
            readonly VisualElement ring, cover;
            float fraction = -1;
            string shown;

            public RingGauge(float size, string sprite = "ui_sc2_ingame_gage_ap")
            {
                pickingMode = PickingMode.Ignore;
                style.width = style.height = size;
                style.flexShrink = 0;
                var b = Sprite("ui_sc2_ingame_gage_base_02");
                if (b != null) style.backgroundImage = new StyleBackground(b);
                float inset = size * 2 / 94f;
                ring = new VisualElement { pickingMode = PickingMode.Ignore };
                ring.style.position = Position.Absolute;
                ring.style.left = ring.style.top = ring.style.right = ring.style.bottom = inset;
                Add(ring);
                cover = new VisualElement { pickingMode = PickingMode.Ignore };
                cover.style.position = Position.Absolute;
                cover.style.left = cover.style.top = cover.style.right = cover.style.bottom = inset;
                cover.generateVisualContent += Draw;
                Add(cover);
                Ring(sprite);
            }

            /// <summary>Which of the game's rings it shows (the voltage ring for a warning).</summary>
            public void Ring(string sprite)
            {
                if (sprite == shown) return;
                shown = sprite;
                var t = Sprite(sprite);
                ring.style.backgroundImage = t != null ? new StyleBackground(t) : new StyleBackground(StyleKeyword.None);
            }

            public void Set(float f)
            {
                f = Mathf.Clamp01(f);
                if (Mathf.Abs(f - fraction) < 0.002f) return;
                fraction = f;
                cover.MarkDirtyRepaint();
            }

            void Draw(MeshGenerationContext ctx)
            {
                var r = cover.contentRect;
                if (fraction >= 1 || r.width <= 0) return;
                var p = ctx.painter2D;
                p.strokeColor = Empty;
                p.lineWidth = r.width * 17 / 90f; // (its 16-px band and a pixel over its soft edges)
                p.lineCap = LineCap.Butt;
                p.BeginPath();
                p.Arc(r.center, r.width * 37 / 90f, Angle.Degrees(-90 + 360 * Mathf.Max(fraction, 0)), Angle.Degrees(270));
                p.Stroke();
            }
        }
    }
}
