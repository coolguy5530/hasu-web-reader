import type { ReactNode } from "react";
import { X } from "lucide-react";
import { assetUrl } from "../../remoteAssets";
import { FOCUS } from "../../components/readerFocus";
import type { LibraryCard, Song } from "../library";

export const jacketUrl = (s: Song) => assetUrl(`/assets/live/idol-stage/cards/jacket/${s.jacket ?? s.id}.webp`);
export const artUrl = (card: number) => assetUrl(`/assets/live/idol-stage/cards/art/${card}.webp`);
export const skillIconUrl = (icon: number) => assetUrl(`/assets/live/idol-stage/cards/icon/${icon}.webp`);
/** the game marks a skill's own numbers with $…$ and its colours with [..] */
export const plain = (text: string) => text.replaceAll("$", "").replace(/\[[^\]]*\]/g, "");

export const chip = (on: boolean) =>
  `flex h-10 shrink-0 items-center gap-1.5 rounded-md px-3 text-xs ${FOCUS} ${on ? "bg-action-gradient text-white" : "bg-surface text-muted hover:text-fg"}`;

const RARITY: Record<number, string> = { 3: "R", 4: "SR", 5: "UR", 7: "LR", 8: "DR", 9: "BR", 93: "mR", 94: "mSR", 95: "mUR", 99: "mBR" };
export const rarityName = (c: LibraryCard) => RARITY[c.rarity] ?? "";
export const STYLES: Record<number, string> = { 1: "Performer", 2: "Mood Maker", 3: "Cheerleader", 4: "Trickstar" };
export const MOODS: Record<number, string> = { 1: "Happy", 2: "Neutral", 3: "Mellow" };

/** what each section does, in the order they're played: the stage's first is the fever's, and the others follow around it */
export function SectionList({ texts, fever }: { texts: string[]; fever: number }) {
  const [first, ...others] = texts;
  let n = 0;
  return (
    <ol>
      {texts.map((_, i) => {
        const at = i === fever - 1;
        return (
          <li key={i} className="flex gap-3 border-b border-line py-2 text-sm">
            <span className={`w-12 shrink-0 ${at ? "text-action" : "text-muted"}`}>{at ? "Fever" : ++n}</span>
            <span className="font-jp" lang="ja">{plain(at ? first : others.shift()!)}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** a sheet over the page: the whole screen on a phone, a panel in the middle of a wide one */
export function Sheet({ title, onClose, children, foot }: { title: ReactNode; onClose: () => void; children: ReactNode; foot?: ReactNode }) {
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/60 md:items-center" onClick={(e) => e.target === e.currentTarget && onClose()}
      onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={typeof title === "string" ? title : undefined}
        className="flex h-dvh w-full flex-col bg-ink text-fg md:h-[min(860px,92dvh)] md:max-w-3xl md:rounded-lg md:border md:border-line">
        <header className="flex items-center gap-2 border-b border-line pl-4 pr-1">
          <h2 className="min-w-0 flex-1 truncate py-3 text-base font-medium">{title}</h2>
          <button type="button" autoFocus onClick={onClose} aria-label="Close" className={`flex h-12 w-12 items-center justify-center rounded-md text-muted hover:text-fg ${FOCUS}`}>
            <X size={20} aria-hidden />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
        {foot && <footer className="border-t border-line px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-3">{foot}</footer>}
      </div>
    </div>
  );
}

/** a card as the game's hand shows it: its art, its AP and its rarity */
export function CardFace({ card, cost, label, dim = false, className = "" }: { card: LibraryCard; cost?: number; label?: string; dim?: boolean; className?: string }) {
  return (
    <span className={`relative block aspect-[17/24] overflow-hidden rounded-md bg-surface ${dim ? "opacity-40" : ""} ${className}`}>
      <img src={artUrl(card.id)} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />
      {cost !== undefined && (
        <span className="absolute left-1 top-1 min-w-5 rounded bg-black/70 px-1 text-center text-xs font-medium tabular-nums text-white">{cost}</span>
      )}
      <span className="absolute bottom-1 left-1 rounded bg-black/70 px-1 text-[10px] leading-4 text-white">{rarityName(card)}</span>
      {label && <span className="absolute inset-x-0 bottom-0 bg-black/70 py-0.5 text-center text-[10px] text-white">{label}</span>}
    </span>
  );
}
