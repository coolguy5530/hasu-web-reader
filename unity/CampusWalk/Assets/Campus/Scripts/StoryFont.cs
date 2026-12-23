using System;
using System.IO;
using UnityEngine;
using UnityEngine.TextCore.LowLevel;
using UnityEngine.TextCore.Text;

namespace HasuCampus
{
    /// <summary>
    /// The story's message window font, Klee One SemiBold from the game's APK (src/characters/storyLine.ts), loaded at run
    /// time and never part of the project: the store's woff2 cut (public/assets/story/novel/, the main checkout's, or
    /// HASU_ASSET_STORE), else its TTF made by tools/make_ui_assets.py in Local/fonts/, else a Japanese system font. It's
    /// a dynamic SDF font asset (UI Toolkit's text engine reads it as the game's TextMeshPro reads its SDF font).
    /// </summary>
    public static class StoryFont
    {
        const string Message = "KleeOne-SemiBold-message", Novel = "KleeOne-SemiBold-novel";
        /// <summary>Sampled at 56 pt with 6 px of padding on 4096² pages: about 3,600 glyphs a page (a talk shows a few hundred).</summary>
        const int Size = 56, Padding = 6, Atlas = 4096;

        static FontAsset font;
        /// <summary>Where the font came from (a path, or the system font's name).</summary>
        public static string Source { get; private set; }

        public static string Store =>
            Environment.GetEnvironmentVariable("HASU_ASSET_STORE")
            ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Personal), "github", "hasu-web-reader", "public", "assets");

        public static FontAsset Load()
        {
            if (font != null) return font;
            var local = Path.Combine(Application.dataPath, "..", "Local", "fonts");
            foreach (var path in new[]
            {
                Path.Combine(Store, "story", "novel", Message + ".woff2"), Path.Combine(local, Message + ".ttf"),
                Path.Combine(Store, "story", "novel", Novel + ".woff2"), Path.Combine(local, Novel + ".ttf"),
            })
            {
                if (!File.Exists(path)) continue;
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
    }
}
