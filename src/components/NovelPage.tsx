import { useEffect } from "react";
import { assetUrl } from "../remoteAssets";
import type { DialogueTurn } from "../types/scenario";

/**
 * The novel page (School.Story.NovelView, the client's resources.assets): the texts added since the last
 * [ノベルテキスト削除], one under another from the top left, the newest white and the earlier ones grey
 * (latestTextColor 1.0, oldTextColor 0.5 on the same white material), in Klee One SemiBold at 62 of the
 * 1080-unit canvas. Sizes and colours are in index.css (.novel-page); the view's black is StageCanvas's.
 */
const FONT_URL = "/assets/story/novel/KleeOne-SemiBold-novel.woff2"; // scripts/export_novel_font.py
let fontRequested = false;

function loadNovelFont() {
  if (fontRequested || typeof FontFace === "undefined") return;
  fontRequested = true;
  // fetched once a novel page shows (0.8 MB): the other parts never load it
  const face = new FontFace("Klee One Novel", `url(${assetUrl(FONT_URL)}) format("woff2")`, { weight: "600", display: "swap" });
  document.fonts.add(face);
  face.load().catch(() => {
    // the fallback face (Noto Sans JP) stays
  });
}

// TextMeshPro draws no quad for white space (TMP_CharacterInfo.isVisible false: char.IsWhiteSpace, zero-width space)
const INVISIBLE = /[\s\u200B]/;

/**
 * The newest text fading in, as NovelText.SetColorTween does (5.1.0 RVA 0x43EF3B8): a linear DOTween of the rate from
 * 0 to 1 over the text's display time, each step AnimatableText.UpdateAlpha (0x43EE634), which takes the n visible
 * characters in text order and sets the k-th one's alpha to clamp(rate * n - k, 0, 1): one after another, each over
 * its 1/n of the time. The whole text is laid out from the start, so the lines don't re-wrap as it comes in.
 */
function FadingText({ text, progress }: { text: string; progress: number }) {
  const chars = Array.from(text);
  const n = chars.filter((ch) => !INVISIBLE.test(ch)).length;
  let k = 0;
  return (
    <>
      {chars.map((ch, i) => {
        if (INVISIBLE.test(ch)) return ch;
        const alpha = Math.min(1, Math.max(0, progress * n - k++));
        return (
          <span key={i} style={{ opacity: alpha }}>
            {ch}
          </span>
        );
      })}
    </>
  );
}

/** `progress`: how far the newest text has come in, 0 to 1 (its rate) */
export function NovelPage({ lines, progress }: { lines: DialogueTurn[]; progress: number }) {
  useEffect(loadNovelFont, []);
  return (
    <div className="novel-page" lang="ja">
      {lines.map((line, i) => {
        const newest = i === lines.length - 1;
        return (
          <p key={line.index} className={newest ? undefined : "is-old"}>
            {newest && progress < 1 ? <FadingText text={line.textJp} progress={progress} /> : line.textJp}
          </p>
        );
      })}
    </div>
  );
}
