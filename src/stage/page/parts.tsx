import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { assetUrl } from "../../remoteAssets";
import { FOCUS } from "../../components/readerFocus";
import type { Library, LibraryCard, Song } from "../library";
import { SKILL_ICONS, frameName } from "../view/ui/cards";
import type { ScreenJson, TextDef } from "../view/ui/data";
import { number } from "../view/ui/digits";
import { layoutDigits, spriteChars } from "../view/ui/text";
import { lookup } from "../english";

const CARDS = "/assets/live/idol-stage/cards";
export const jacketUrl = (s: Song) => assetUrl(`${CARDS}/jacket/${s.jacket ?? s.id}.webp`);
export const artUrl = (card: number) => assetUrl(`${CARDS}/art/${card}.webp`);
/** a card's member cut out for the deck screens (export_stage_cards.py chara), by the card's series */
export const figureUrl = (series: number) => assetUrl(`${CARDS}/chara/${series}.webp`);
export const skillIconUrl = (icon: number) => assetUrl(`${SKILL_ICONS}/${icon}.webp`);
/** the game marks a skill's own numbers with $…$ and its colours with [..] */
export const plain = (text: string) => text.replaceAll("$", "").replace(/\[[^\]]*\]/g, "");

export const chip = (on: boolean) =>
  `flex h-10 shrink-0 items-center gap-1.5 rounded-md px-3 text-xs ${FOCUS} ${on ? "bg-action-gradient text-white" : "bg-surface text-muted hover:text-fg"}`;

export const RARITY: Record<number, string> = { 3: "R", 4: "SR", 5: "UR", 7: "LR", 8: "DR", 9: "BR", 93: "mR", 94: "mSR", 95: "mUR", 99: "mBR" };
export const rarityName = (c: LibraryCard) => RARITY[c.rarity] ?? "";
export const STYLES: Record<number, string> = { 1: "Performer", 2: "Mood Maker", 3: "Cheerleader", 4: "Trickstar" };
export const MOODS: Record<number, string> = { 1: "Happy", 2: "Neutral", 3: "Mellow" };

/** The game's Japanese in English (english.ts), or the Japanese in its font where there's none */
export function Words({ ja, className = "" }: { ja: string; className?: string }) {
  const english = lookup(ja);
  return <span className={`${english !== undefined ? "" : "font-jp "}${className}`} lang={english !== undefined ? undefined : "ja"}>{english ?? plain(ja)}</span>;
}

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
            <Words ja={at ? first : others.shift()!} />
          </li>
        );
      })}
    </ol>
  );
}

/** a sheet over the page: the whole screen on a phone, a panel in the middle of a wide one */
export function Sheet({ title, onClose, children, foot, wide = false }: { title: ReactNode; onClose: () => void; children: ReactNode; foot?: ReactNode; wide?: boolean }) {
  // Escape closes the topmost sheet wherever focus is (a tap or click on its text takes focus off its buttons)
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing) return;
      const open = document.querySelectorAll("[data-sheet]");
      if (open[open.length - 1] !== box.current) return;
      e.preventDefault();
      close.current();
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/60 md:items-center" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={box} data-sheet role="dialog" aria-modal="true" aria-label={typeof title === "string" ? title : undefined}
        className={`flex h-dvh w-full flex-col bg-ink text-fg md:h-[min(860px,92dvh)] md:rounded-lg md:border md:border-line ${wide ? "md:max-w-5xl" : "md:max-w-3xl"}`}>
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

type Sheet = Pick<ScreenJson, "sprites" | "digits" | "pages">;
let sheetLoad: Promise<Sheet> | null = null;
/** the sheet, once it's come */
let sheetHere: Sheet | null = null;
const loadSheet = () => sheetLoad ??= fetch(assetUrl(`${CARDS}/cards.json`)).then((r) => {
  if (!r.ok) throw new Error(`no card sheet: ${r.status}`);
  return r.json() as Promise<Sheet>;
}).then((s) => (sheetHere = s));

/** the cards' sheet the live screen draws hands with (frames, AP digits: scripts/export_stage_cards.py); null until it's here */
export function useCardSheet(): Sheet | null {
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let live = true;
    let again = 0;
    const mine = loadSheet();
    // it didn't come (a dropped connection): ask again while there's a card to draw
    mine.then((s) => live && setSheet(s), () => {
      if (sheetLoad === mine) sheetLoad = null;
      if (live) again = window.setTimeout(() => setTries(tries + 1), 3000);
    });
    return () => {
      live = false;
      clearTimeout(again);
    };
  }, [tries]);
  return sheet;
}

/**
 * The pictures last loaded (or failed: CardFace copes with those), held: the page's own <img>s then find them in the document's
 * list of available images and draw at once, where a picture let go may be asked for again (a dev server's no-cache revalidates)
 */
let held = new Map<string, HTMLImageElement>();

/** the pictures CardFace shows for `cards`: their art, their skills' icons and the sheet's pages */
const faceUrls = (cards: LibraryCard[], lib: Library, sheet: Sheet | null) => new Set([
  ...cards.flatMap((c) => {
    const icon = c.skill ? lib.cards.skills[c.skill].icon : 0;
    return icon > 0 ? [artUrl(c.id), skillIconUrl(icon)] : [artUrl(c.id)];
  }),
  ...(sheet?.pages ?? []).map(([page]) => assetUrl(`${CARDS}/${page}.webp`)),
]);

/** whether every picture of these cards' faces is held (the sheet's pages too, so it has to have come), and the `extra` ones */
export const facesReady = (cards: LibraryCard[], lib: Library, extra: string[] = []) =>
  !!sheetHere && [...faceUrls(cards, lib, sheetHere), ...extra].every((u) => held.has(u));

/**
 * fetches and decodes every picture of these cards' faces and the `extra` ones, so they show at once; once all are in, holds them instead of the last
 * ones. `step` after each; `wanted` false (another deck picked meanwhile, the page left) stops it, holding nothing
 */
export async function loadFaces(cards: LibraryCard[], lib: Library, extra: string[], step: (done: number, of: number) => void, wanted: () => boolean): Promise<void> {
  const urls = [...new Set([...faceUrls(cards, lib, await loadSheet().catch(() => null)), ...extra])];
  const mine = new Map(urls.filter((u) => held.has(u)).map((u) => [u, held.get(u)!]));
  const left = urls.filter((u) => !mine.has(u));
  let done = urls.length - left.length;
  step(done, urls.length);
  // four at a time: they finish one after another on a slow connection (the bar moves, a stall shows), not all at the end
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let u = left.shift(); u !== undefined && wanted(); u = left.shift()) {
      const img = new Image();
      img.src = u;
      await img.decode().catch(() => {});
      mine.set(u, img);
      step(++done, urls.length);
    }
  }));
  if (wanted()) held = mine;
}

/** one of the sheet's pictures over `box` (fractions of the card), its packed part where it sits in the whole (DataUtility.GetPadding) */
export function SheetPicture({ sheet, name, box }: { sheet: Sheet; name: string; box: [x: number, y: number, w: number, h: number] }) {
  const sp = sheet.sprites[name];
  if (!sp) return null;
  const [page, pw, ph] = sheet.pages[sp.pg];
  const [x, y, w, h] = sp.xy;
  const pct = (v: number) => `${v * 100}%`;
  return (
    <span className="absolute" style={{ left: pct(box[0]), top: pct(box[1]), width: pct(box[2]), height: pct(box[3]) }}>
      <span className="absolute" style={{
        left: pct(sp.off[0] / sp.full[0]), top: pct((sp.full[1] - sp.off[1] - h) / sp.full[1]), width: pct(w / sp.full[0]), height: pct(h / sp.full[1]),
        backgroundImage: `url(${assetUrl(`${CARDS}/${page}.webp`)})`,
        backgroundSize: `${pct(pw / w)} ${pct(ph / h)}`,
        backgroundPosition: `${pw > w ? pct(x / (pw - w)) : 0} ${ph > h ? pct(y / (ph - h)) : 0}`,
      }} />
    </span>
  );
}

/**
 * The CardView prefab in QuestLiveCardButton (168 × 228): art and frame fill it, the skill icon and the AP (TextSkillCost, a
 * TextMeshPro text of sprite digits) sit in its top left corner, as anchors.
 */
const VIEW = [168, 228] as const;
const ICON = [-0.0052, 0.6765, 0.21875, 0.8394] as const;
const COST = [0, 0.827273, 0.245444, 1] as const;
const COST_TEXT: TextDef = {
  s: "", digits: null, c: [1, 1, 1, 1], font: "Poppins-Regular SDF", size: 36, ha: 32, va: 4096, auto: [4, 72], st: 0,
  cs: -54, ws: 0, ls: 0, wrap: 1, ov: 0, mg: [0, -4, 0, -4], tint: 0, face: [32, 1, 48, 33.599998, -11.2, 23, 0, 0], mat: null, matc: null,
};

/** a card as the game's hand shows it (hand.ts showCard): its art, its frame (which shows its rarity and style), its skill's icon and its AP */
export function CardFace({ card, lib, cost, label, dim = false, className = "" }: { card: LibraryCard; lib: Library; cost?: number; label?: string; dim?: boolean; className?: string }) {
  const sheet = useCardSheet();
  const icon = card.skill ? lib.cards.skills[card.skill].icon : 0;
  const [missing, setMissing] = useState(0);
  const digits = useMemo(() => {
    if (!sheet || cost === undefined) return [];
    const w = (COST[2] - COST[0]) * VIEW[0];
    const h = (COST[3] - COST[1]) * VIEW[1];
    // CardDatasRecord.GetCardViewSpriteAssetAddress: the digits' colour is the card's mood
    const set = sheet.digits[`spriteasset_card_view_num_card_ap_${card.mood}`];
    const chars = set ? spriteChars(number(cost), set.chars) : null;
    // the text's pivot is its top left corner, the card's top left
    return (chars ? layoutDigits(COST_TEXT, chars, w, h, [0, 1]).glyphs : [])
      .map((g) => ({ sp: g.sp, box: [g.x / VIEW[0], -(g.y + g.h) / VIEW[1], g.w / VIEW[0], g.h / VIEW[1]] as [number, number, number, number] }));
  }, [sheet, cost, card.mood]);
  return (
    <span className={`relative block aspect-[168/228] overflow-hidden bg-surface ${dim ? "opacity-40" : ""} ${className}`}>
      <img src={artUrl(card.id)} alt="" loading="lazy" decoding="async" className="h-full w-full" />
      {sheet && <SheetPicture sheet={sheet} name={frameName(card, lib.cards)} box={[0, 0, 1, 1]} />}
      {/* 33 skills name an icon the game has no picture for; they show none */}
      {icon > 0 && icon !== missing && (
        <img src={skillIconUrl(icon)} alt="" loading="lazy" decoding="async" onError={() => setMissing(icon)} className="absolute"
          style={{ left: `${ICON[0] * 100}%`, top: `${(1 - ICON[3]) * 100}%`, width: `${(ICON[2] - ICON[0]) * 100}%`, height: `${(ICON[3] - ICON[1]) * 100}%` }} />
      )}
      {sheet && digits.map((g, i) => <SheetPicture key={i} sheet={sheet} name={g.sp} box={g.box} />)}
      {label && <span className="absolute inset-x-0 bottom-0 bg-black/70 py-0.5 text-center text-[10px] text-white">{label}</span>}
    </span>
  );
}
