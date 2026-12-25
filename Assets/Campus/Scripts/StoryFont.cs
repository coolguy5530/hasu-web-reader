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
    /// The story's message window font, Klee One SemiBold from the game's APK (src/characters/storyLine.ts), loaded at run
    /// time and never part of the project: the store's woff2 cut (public/assets/story/novel/) as a TTF, made by
    /// tools/make_ui_assets.py in Local/fonts/ (Unity's FreeType can't open woff2: "Unable to load font face", 2026-12-22),
    /// else a Japanese system font. Loaded as a UI Toolkit dynamic SDF FontAsset (Load) for the rest of the HUD, and as a
    /// TextMeshPro dynamic SDF TMP_FontAsset (Tmp) with the game's StoryUIWindow outline material for the message
    /// window (#16).
    /// </summary>
    public static class StoryFont
    {
        const string Message = "KleeOne-SemiBold-message", Novel = "KleeOne-SemiBold-novel";
        /// <summary>UI Toolkit atlas: sampled at 56 pt with 6 px of padding on 4096² pages (~3,600 glyphs a page).</summary>
        const int Size = 56, Padding = 6, Atlas = 4096;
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
        /// The UI face cut out of the Mac's HelveticaNeue.ttc into Local/fonts/ by tools/make_ui_assets.py: TextMeshPro
        /// 3.0.7 opens only a collection's first face (Regular), and the HUD's UI Toolkit font is the Medium.
        /// </summary>
        const string UiMedium = "HelveticaNeue-Medium";
        static readonly string[] UiOsFonts =
        {
            "HelveticaNeue", "Helvetica", "SFNS", "Arial", "NotoSans", "DejaVuSans", "LiberationSans",
        };

        static FontAsset font;
        /// <summary>Where the font came from (a path, or the system font's name).</summary>
        public static string Source { get; private set; }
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

        static TMP_FontAsset tmp, uiTmp;
        static Material uiOutline;
        /// <summary>Whether Tmp and UiTmp have looked (so a machine without the faces doesn't scan its fonts again each call).</summary>
        static bool tmpTried, uiTmpTried;

        /// <summary>
        /// Klee One SemiBold (else a Japanese system font) as a dynamic TextMeshPro SDF font, on the game's StoryUIWindow
        /// outline material (KleeOne-SemiBold SDF_ADV: ApplyOutline); made once, like Load's. Null without TMP's essentials.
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
            bool cut = tmp != null;
            if (tmp == null) tmp = TmpFromOs(JapaneseOsFonts, TmpAtlas, out source);
            if (tmp != null)
            {
                tmp.name = Path.GetFileNameWithoutExtension(source) + " SDF";
                ApplyOutline(tmp.material);
                TmpSource = source;
                // (what Klee One's cut lacks from a Japanese system face, as storyLine.ts falls back; TextMeshPro gives
                // the fallback a copy of this material, outline and all, and its 64 pt / 8 px keep the 0.05 em)
                string fallbackSource = null;
                var fallback = cut ? TmpFromOs(JapaneseOsFonts, TmpAtlas, out fallbackSource) : null;
                if (fallback != null) tmp.fallbackFontAssetTable = new List<TMP_FontAsset> { fallback };
                if (fallbackSource != null) source += $", falling back on {fallbackSource}";
            }
            Debug.Log($"[campus] tmp font: {source ?? "none"}" + (tmp != null ? $", line height {tmp.faceInfo.lineHeight / tmp.faceInfo.pointSize:F3} em" : ""));
            return tmp;
        }

        /// <summary>
        /// The HUD's UI face as a TextMeshPro font for the message window's English, hint and buttons: Helvetica Neue
        /// Medium, as Build's UI Toolkit font, from Local/fonts/ (UiMedium); else the first UI system face (the Mac's
        /// HelveticaNeue.ttc opens as its Regular); else the story font. Made once.
        /// </summary>
        public static TMP_FontAsset UiTmp()
        {
            if (uiTmp != null || uiTmpTried || !TmpEssentialsReady) return uiTmp ?? Tmp();
            uiTmpTried = true;
            string source = null;
            var medium = Path.Combine(Application.dataPath, "..", "Local", "fonts", UiMedium + ".ttf");
            if (File.Exists(medium) && (uiTmp = TmpFromFile(medium, UiTmpAtlas)) != null) source = medium;
            if (uiTmp == null) uiTmp = TmpFromOs(UiOsFonts, UiTmpAtlas, out source);
            if (uiTmp != null) uiTmp.name = Path.GetFileNameWithoutExtension(source.Replace(" (system)", "")) + " SDF";
            Debug.Log($"[campus] tmp ui font: {source ?? "none (the story font)"}");
            return uiTmp ?? Tmp();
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

        /// <summary>Klee One's TTFs in Local/fonts/ that are there: the message cut, then the novel cut.</summary>
        static IEnumerable<string> LocalFonts
        {
            get
            {
                var local = Path.Combine(Application.dataPath, "..", "Local", "fonts");
                foreach (var name in new[] { Message, Novel })
                {
                    var path = Path.Combine(local, name + ".ttf");
                    if (File.Exists(path)) yield return path;
                }
            }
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
