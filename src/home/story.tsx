import { assetUrl } from "../remoteAssets";
import type { StoryIndexPart } from "../types/storyIndex";

/**
 * The front page's Story tab is Continue reading and the reader's own chapter menu (src/components/StorySelector.tsx,
 * its inline variant; src/Home.tsx). The game-screen carousel that was here (the 活動記録 screen at a phone's width,
 * 2026-12-18) went on 2026-12-20: the user found the tab ugly on its own and asked for the reader's menu, wide.
 */

/** A part's thumbnail (the game's 828x238 frame from it), or a placeholder where the index has none. */
export function PartThumb({ part, lazy = false, className }: { part: StoryIndexPart; lazy?: boolean; className: string }) {
  if (!part.thumbnail) return <span className={`block bg-line ${className}`} />;
  return <img src={assetUrl(part.thumbnail)} alt="" loading={lazy ? "lazy" : undefined} className={`bg-line object-cover ${className}`} />;
}
