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

export function NovelPage({ lines, revealedChars }: { lines: DialogueTurn[]; revealedChars: number }) {
  useEffect(loadNovelFont, []);
  return (
    <div className="novel-page" lang="ja">
      {lines.map((line, i) => {
        const newest = i === lines.length - 1;
        // the newest types out; the rest of it is laid out but unseen, so the lines don't re-wrap as it types
        // (AnimatableText keeps the whole text and raises each character's alpha)
        const shown = newest ? line.textJp.slice(0, revealedChars) : line.textJp;
        return (
          <p key={line.index} className={newest ? undefined : "is-old"}>
            {shown}
            {shown.length < line.textJp.length && <span className="novel-unseen">{line.textJp.slice(shown.length)}</span>}
          </p>
        );
      })}
    </div>
  );
}
