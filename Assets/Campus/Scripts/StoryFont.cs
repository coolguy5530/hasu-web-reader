using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using TMPro;
using UnityEngine;
using UnityEngine.TextCore.LowLevel;
using UnityEngine.TextCore.Text;

namespace HasuCampus
{
    /// <summary>
    /// The game's own faces, loaded at run time from Local/fonts/ and never part of the project (game data):
    /// - the story's message window font, Klee One SemiBold, whole, as the APK ships it (tools/make_game_fonts.py: the
    ///   source Font of the game's `KleeOne-SemiBold SDF`); else hasu-web-reader's web cuts of it (the store's woff2 as
    ///   TTFs, tools/make_ui_assets.py: Unity's FreeType can't open woff2); else a Japanese system font. A UI Toolkit
    ///   dynamic SDF FontAsset (Load) for the HUD's Japanese, and a TextMeshPro one (Tmp) with the game's StoryUIWindow
    ///   outline material for the message window (#16).
    /// - the game's UI faces (tools/make_game_fonts.py; README, "The fonts", for which part takes which): Poppins Medium
    ///   for Latin, as the game's labels and buttons (`Poppins-Medium SDF`), falling back on Noto Sans JP Medium for
    ///   Japanese and symbols (`NotoSansJP-Medium SDF`, TMP Settings' default font asset in the game, which TextMeshPro
    ///   searches after a font's own fallbacks: Poppins has none). A UI Toolkit FontAsset (LoadUi) for the HUD and a
    ///   TextMeshPro one (UiTmp) for the message window's English, hint and buttons; Poppins Regular and Light
    ///   (LoadUiFace) and Noto Sans JP Medium itself (LoadJapaneseUi) for the HUD parts the game sets in them.
    /// What the message window's faces lack falls back (logged once a character: NoteFallback).
    /// </summary>
    public static class StoryFont
    {
        /// <summary>Klee One in Local/fonts/: the whole font from the APK, then the web cuts (message, novel).</summary>
        static readonly string[] KleeOne = { "KleeOne-SemiBold", "KleeOne-SemiBold-message", "KleeOne-SemiBold-novel" };
        /// <summary>The game's UI faces in Local/fonts/ (tools/make_game_fonts.py).</summary>
        const string UiMedium = "Poppins-Medium", JapaneseUi = "NotoSansJP-Medium";
        /// <summary>The game's other Latin UI faces, for LoadUiFace: its dates (the activity record's year and month) and its clock (the home header's).</summary>
        public const string UiRegular = "Poppins-Regular", UiLight = "Poppins-Light";
        /// <summary>UI Toolkit atlas: sampled at 56 pt with 6 px of padding on 4096² pages (~3,600 glyphs a page).</summary>
        const int Size = 56, Padding = 6, Atlas = 4096;
        /// <summary>UI Toolkit's UI face: sampled at 90 pt as before (the HUD's labels are 16-40 px), on 2048² pages.</summary>
        const int UiSize = 90, UiPadding = 9, UiAtlas = 2048;
        /// <summary>
        /// TMP atlas: 64 pt with 8 px of padding keeps the exact 1:8 ratio of the game's 32 pt / 4 px KleeOne-SemiBold SDF
        /// atlas, so UpdateShaderRatios puts _FaceDilate 0.2 + _OutlineWidth 0.2 at 0.05 em outside the glyph
        /// (src/characters/storyLine.ts).
        /// </summary>
        const int TmpSize = 64, TmpPadding = 8, TmpAtlas = 2048, UiTmpAtlas = 1024;
        const string MobileSdfShader = "TextMeshPro/Mobile/Distance Field";

        /// <summary>
        /// Japanese system faces by file name (matched in NFC: macOS keeps the kana names in NFD). "Hiragino Sans W", not
        /// "Hiragino Sans", which would match the Simplified Chinese "Hiragino Sans GB" first.
        /// </summary>
        static readonly string[] JapaneseOsFonts =
        {
            "ヒラギノ角ゴシック W6", "Hiragino Sans W", "ヒラギノ角ゴ", "Hiragino Kaku Gothic",
            "NotoSansJP", "NotoSansCJK", "YuGothic", "Meiryo", "Arial Unicode",
        };
        /// <summary>
        /// Latin system faces for a machine without the game's fonts in Local/fonts/ (the Mac's HelveticaNeue.ttc opens as
        /// its Regular in TextMeshPro).
        /// </summary>
        static readonly string[] UiOsFonts =
        {
            "HelveticaNeue", "Helvetica", "SFNS", "Arial", "NotoSans", "DejaVuSans", "LiberationSans",
        };

        static FontAsset font, uiFont, jaUiFont;
        static bool uiFontTried, jaUiFontTried;
        /// <summary>LoadUiFace's faces by name (null: not in Local/fonts/, or it wouldn't open).</summary>
        static readonly Dictionary<string, FontAsset> uiFaces = new Dictionary<string, FontAsset>();
        /// <summary>Where the font came from (a path, or the system font's name).</summary>
        public static string Source { get; private set; }
        /// <summary>Where the HUD's UI Toolkit UI face came from (a path, or the system font's name), and its fallback.</summary>
        public static string UiSource { get; private set; }
        /// <summary>Where the TextMeshPro story font came from (a path, or the system font's name).</summary>
        public static string TmpSource { get; private set; }

        /// <summary>
        /// Whether TMP Essential Resources are imported (TMP Settings and the Mobile SDF shader); checked via
        /// Resources.Load so missing resources don't pop the editor importer window or throw in batch mode.
        /// </summary>
        public static bool TmpEssentialsReady =>
            Resources.Load<TMP_Settings>("TMP Settings") != null && Shader.Find(MobileSdfShader) != null;

        public static FontAsset Load()
        {
            if (font != null) return font;
            foreach (var path in LocalFonts)
            {
                font = FontAsset.CreateFontAsset(path, 0, Size, Padding, GlyphRenderMode.SDFAA, Atlas, Atlas);
                if (font != null) { Source = path; break; }
                Debug.Log($"[campus] font: couldn't open {path}");
            }
            // (Hiragino on a Mac: storyLine.ts's fallback faces)
            foreach (var (family, style) in new[] { ("Hiragino Sans", "W6"), ("Hiragino Kaku Gothic ProN", "W6"), ("Hiragino Sans", "W3") })
            {
                if (font != null) break;
                font = FontAsset.CreateFontAsset(family, style, Size);
                if (font != null) Source = $"{family} {style} (system)";
            }
            if (font != null) font.name = Path.GetFileNameWithoutExtension(Source);
            Debug.Log($"[campus] font: {Source ?? "none"}");
            return font;
        }

        /// <summary>
        /// The HUD's UI Toolkit face: the game's Poppins Medium (Local/fonts/), falling back on its Noto Sans JP Medium
        /// for Japanese and symbols; else Helvetica Neue Medium from the system; else the story font. Made once.
        /// </summary>
        public static FontAsset LoadUi()
        {
            if (uiFont != null || uiFontTried) return uiFont ?? Load();
            uiFontTried = true;
            var path = LocalFont(UiMedium);
            if (path != null && (uiFont = UiFromFile(path, UiMedium)) != null)
                UiSource = path;
            else if ((uiFont = FontAsset.CreateFontAsset("Helvetica Neue", "Medium", UiSize)) != null)
            {
                uiFont.name = "HelveticaNeue-Medium";
                UiSource = "Helvetica Neue Medium (system: " + (path != null ? $"couldn't open {path}" : $"no Local/fonts/{UiMedium}.ttf, tools/make_game_fonts.py") + ")";
            }
            if (uiFont != null) UiSource += FallBackOnJapanese(uiFont);
            Debug.Log($"[campus] ui font: {UiSource ?? "none (the story font)"}");
            return uiFont ?? Load();
        }

        /// <summary>
        /// Another of the game's Latin UI faces from Local/fonts/ (UiRegular, UiLight) as a UI Toolkit font, falling back
        /// on Noto Sans JP Medium as LoadUi's does; else LoadUi's face. Made once each.
        /// </summary>
        public static FontAsset LoadUiFace(string face)
        {
            if (uiFaces.TryGetValue(face, out var f)) return f ?? LoadUi();
            var path = LocalFont(face);
            if (path != null) f = UiFromFile(path, face);
            uiFaces[face] = f;
            Debug.Log($"[campus] ui font {face}: " + (f != null ? path + FallBackOnJapanese(f)
                : (path != null ? $"couldn't open {path}" : $"no Local/fonts/{face}.ttf (tools/make_game_fonts.py)") + $": {LoadUi()?.name ?? "none"} instead"));
            return f ?? LoadUi();
        }

        /// <summary>
        /// The game's Japanese UI face, Noto Sans JP Medium, as a UI Toolkit font (the HUD's Japanese under names and
        /// cards, and the fallback of LoadUi and LoadUiFace), or null without it. Its own fallback in the game, Poppins
        /// Medium, has nothing here it lacks, so it has none.
        /// </summary>
        public static FontAsset LoadJapaneseUi()
        {
            if (jaUiFont != null || jaUiFontTried) return jaUiFont;
            jaUiFontTried = true;
            var path = LocalFont(JapaneseUi);
            if (path != null) jaUiFont = UiFromFile(path, JapaneseUi);
            return jaUiFont;
        }

        /// <summary>A font file as one of the HUD's UI Toolkit faces (90 pt on 2048² pages), named, or null.</summary>
        static FontAsset UiFromFile(string path, string name)
        {
            var f = FontAsset.CreateFontAsset(path, 0, UiSize, UiPadding, GlyphRenderMode.SDFAA, UiAtlas, UiAtlas);
            if (f != null) f.name = name;
            return f;
        }

        /// <summary>
        /// Gives a Latin UI face the game's fallback, Noto Sans JP Medium (TMP Settings' default font asset: Poppins has no
        /// fallback of its own); what to add to its log line.
        /// </summary>
        static string FallBackOnJapanese(FontAsset f)
        {
            var ja = LoadJapaneseUi();
            if (ja == null) return "";
            f.fallbackFontAssetTable = new List<FontAsset> { ja };
            return $", falling back on {ja.name}";
        }

        static TMP_FontAsset tmp, uiTmp, jaUiTmp;
        static Material uiOutline;
        /// <summary>Whether Tmp and UiTmp have looked (so a machine without the faces doesn't scan its fonts again each call).</summary>
        static bool tmpTried, uiTmpTried, jaUiTmpTried;

        /// <summary>
        /// Klee One SemiBold (else a Japanese system font) as a dynamic TextMeshPro SDF font, on the game's StoryUIWindow
        /// outline material (KleeOne-SemiBold SDF_ADV: ApplyOutline); made once, like Load's. Null without TMP's essentials.
        /// The game's KleeOne-SemiBold SDF has no fallback; the whole font covers every line here (all of data/campus/,
        /// 2026-12-25), so its fallback, the game's Noto Sans JP Medium (else a Japanese system face), is only for a
        /// character it lacks, logged by NoteFallback.
        /// </summary>
        public static TMP_FontAsset Tmp()
        {
            if (tmp != null || tmpTried || !TmpEssentialsReady) return tmp;
            tmpTried = true;
            string source = null;
            foreach (var path in LocalFonts)
            {
                tmp = TmpFromFile(path, TmpAtlas);
                if (tmp != null) { source = path; break; }
                Debug.Log($"[campus] tmp font: couldn't open {path}");
            }
            bool local = tmp != null;
            if (tmp == null) tmp = TmpFromOs(JapaneseOsFonts, TmpAtlas, out source);
            if (tmp != null)
            {
                tmp.name = Path.GetFileNameWithoutExtension(source.Replace(" (system)", "")) + " SDF";
                ApplyOutline(tmp.material);
                TmpSource = source;
                // (TextMeshPro gives the fallback a copy of this material, outline and all, and its 64 pt / 8 px keep the
                // 0.05 em)
                var fallback = local ? JapaneseUiTmp() : null;
                if (fallback != null)
                {
                    tmp.fallbackFontAssetTable = new List<TMP_FontAsset> { fallback };
                    source += $", falling back on {fallback.name}";
                }
            }
            Debug.Log($"[campus] tmp font: {source ?? "none"}" + (tmp != null ? $", line height {tmp.faceInfo.lineHeight / tmp.faceInfo.pointSize:F3} em" : ""));
            return tmp;
        }

        /// <summary>
        /// The HUD's UI face as a TextMeshPro font for the message window's English, hint and buttons: the game's Poppins
        /// Medium from Local/fonts/, falling back on its Noto Sans JP Medium; else the first UI system face; else the
        /// story font. Made once.
        /// </summary>
        public static TMP_FontAsset UiTmp()
        {
            if (uiTmp != null || uiTmpTried || !TmpEssentialsReady) return uiTmp ?? Tmp();
            uiTmpTried = true;
            string source = null;
            var path = LocalFont(UiMedium);
            if (path != null && (uiTmp = TmpFromFile(path, UiTmpAtlas)) != null) source = path;
            if (uiTmp == null) uiTmp = TmpFromOs(UiOsFonts, UiTmpAtlas, out source);
            if (uiTmp != null)
            {
                uiTmp.name = Path.GetFileNameWithoutExtension(source.Replace(" (system)", "")) + " SDF";
                var fallback = JapaneseUiTmp();
                if (fallback != null)
                {
                    uiTmp.fallbackFontAssetTable = new List<TMP_FontAsset> { fallback };
                    source += $", falling back on {fallback.name}";
                }
            }
            Debug.Log($"[campus] tmp ui font: {source ?? "none (the story font)"}");
            return uiTmp ?? Tmp();
        }

        /// <summary>
        /// The game's Japanese UI face, Noto Sans JP Medium from Local/fonts/, as a TextMeshPro font (the fallback of Tmp
        /// and UiTmp); else a Japanese system face; null without either. Made once and shared.
        /// </summary>
        static TMP_FontAsset JapaneseUiTmp()
        {
            if (jaUiTmp != null || jaUiTmpTried) return jaUiTmp;
            jaUiTmpTried = true;
            string source = null;
            var path = LocalFont(JapaneseUi);
            if (path != null && (jaUiTmp = TmpFromFile(path, TmpAtlas)) != null) source = path;
            if (jaUiTmp == null) jaUiTmp = TmpFromOs(JapaneseOsFonts, TmpAtlas, out source);
            if (jaUiTmp != null) jaUiTmp.name = Path.GetFileNameWithoutExtension(source.Replace(" (system)", "")) + " SDF";
            return jaUiTmp;
        }

        static readonly HashSet<(int, char)> noted = new HashSet<(int, char)>();

        /// <summary>
        /// Logs, once a character, what of this text the font itself lacks and its fallback draws instead (adding what it
        /// has to its dynamic atlas, as drawing would). The Basic Multilingual Plane only: TextMeshPro 3.0.7's
        /// HasCharacter takes a char (nothing in data/campus/ is outside it, 2026-12-25).
        /// </summary>
        public static void NoteFallback(TMP_FontAsset f, string text)
        {
            if (f == null || string.IsNullOrEmpty(text)) return;
            foreach (var c in text)
            {
                if (char.IsControl(c) || char.IsWhiteSpace(c) || char.IsSurrogate(c)) continue;
                var key = (f.GetInstanceID(), c);
                if (noted.Contains(key) || f.HasCharacter(c, false, true)) continue;
                noted.Add(key);
                var by = f.fallbackFontAssetTable?.Find(x => x != null && x.HasCharacter(c, false, true));
                Debug.Log($"[campus] font: {f.name} has no U+{(int)c:X4} '{c}': " + (by != null ? $"drawn in {by.name}" : "in no fallback either"));
            }
        }

        /// <summary>UiTmp's material with the story's outline (the English under the line, as the old window outlined it).</summary>
        public static Material UiOutline()
        {
            if (uiOutline != null) return uiOutline;
            var f = UiTmp();
            if (f == null || f.material == null) return null;
            uiOutline = new Material(f.material) { name = f.name + " Outline" };
            ApplyOutline(uiOutline);
            return uiOutline;
        }

        /// <summary>
        /// The game's StoryUIWindow SDF outline (KleeOne-SemiBold SDF_ADV, src/characters/storyLine.ts): white face,
        /// black outline, no underlay; face dilate 0.2 and outline 0.2 cancel on the inside so the white glyph keeps its
        /// true weight and the black outline sits 0.05 em outside (with the 1:8 padding-to-size ratio).
        /// </summary>
        public static void ApplyOutline(Material mat)
        {
            if (mat == null) return;
            ShaderUtilities.GetShaderPropertyIDs();
            mat.EnableKeyword(ShaderUtilities.Keyword_Outline);
            mat.DisableKeyword(ShaderUtilities.Keyword_Underlay);
            mat.SetColor(ShaderUtilities.ID_FaceColor, Color.white);
            mat.SetFloat(ShaderUtilities.ID_FaceDilate, 0.2f);
            mat.SetColor(ShaderUtilities.ID_OutlineColor, Color.black);
            mat.SetFloat(ShaderUtilities.ID_OutlineWidth, 0.2f);
            mat.SetFloat(ShaderUtilities.ID_OutlineSoftness, 0f);
            ShaderUtilities.UpdateShaderRatios(mat);
        }

        /// <summary>Klee One's TTFs in Local/fonts/ that are there: the whole font, then the message cut, then the novel cut.</summary>
        static IEnumerable<string> LocalFonts
        {
            get
            {
                foreach (var name in KleeOne)
                    if (LocalFont(name) is string path) yield return path;
            }
        }

        /// <summary>Local/fonts/&lt;name&gt;.ttf if it's there, else null.</summary>
        static string LocalFont(string name)
        {
            var path = Path.Combine(Application.dataPath, "..", "Local", "fonts", name + ".ttf");
            return File.Exists(path) ? path : null;
        }

        /// <summary>
        /// A font file as a dynamic TMP font (TMP 3.0.7 only takes a Font: new Font(path) opens the file, as Unity's
        /// Font.GetPathsToOSFonts example does). The Font stays alive with the asset, which draws new glyphs from it.
        /// </summary>
        static TMP_FontAsset TmpFromFile(string path, int atlas)
        {
            var src = new Font(path);
            var asset = TMP_FontAsset.CreateFontAsset(src, TmpSize, TmpPadding, GlyphRenderMode.SDFAA, atlas, atlas, TMPro.AtlasPopulationMode.Dynamic, true);
            if (asset == null) UnityEngine.Object.Destroy(src);
            return asset;
        }

        /// <summary>The first system font whose file name holds one of these, in order, as a dynamic TMP font.</summary>
        static TMP_FontAsset TmpFromOs(string[] preferred, int atlas, out string source)
        {
            source = null;
            var paths = Font.GetPathsToOSFonts() ?? new string[0];
            // (in NFC both sides: macOS's file names are NFD, so "ヒラギノ" in a C# literal never matches them otherwise)
            var names = Array.ConvertAll(paths, p => Path.GetFileName(p).Normalize(NormalizationForm.FormC));
            foreach (var needle in preferred)
                for (int i = 0; i < paths.Length; i++)
                {
                    var path = paths[i];
                    if (names[i].IndexOf(needle.Normalize(NormalizationForm.FormC), StringComparison.OrdinalIgnoreCase) < 0) continue;
                    var asset = TmpFromFile(path, atlas);
                    if (asset == null) continue;
                    source = $"{Path.GetFileNameWithoutExtension(path)} (system)";
                    return asset;
                }
            return null;
        }
    }
}
