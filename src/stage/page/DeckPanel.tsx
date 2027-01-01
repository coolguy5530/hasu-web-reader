import { type CSSProperties, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronRight, Copy, Pencil, Plus, Star, Trash2, Wand2 } from "lucide-react";
import { FOCUS, FOCUS_INSET } from "../../components/readerFocus";
import { CAST_NAMES_EN } from "../../live/memberColors";
import { type DeckSlot, type Library, type LibraryCard, CLOSED, isFree, sideSlots } from "../library";
import { CardDetail, CardPicker } from "./CardPicker";
import { FRIEND } from "../engine/data";
import { type NamedDeck, fill } from "./decks";
import { CardFace, Sheet, Words, facesReady, figureUrl, loadFaces, rarityName } from "./parts";
import { PillView } from "../../components/LoadingPill";
import { en } from "../english";

const button = `flex h-10 items-center gap-1.5 rounded-md bg-surface px-3 text-xs text-muted hover:text-fg disabled:opacity-40 ${FOCUS}`;

/**
 * A member's place as the game's deck screens lay it out (DeckCharaView in DeckEditGridCell and QuestLiveStandbyGridCell, 262 × 400,
 * three to a row): the name at the top right (frameName: a 245 × 39 box 5 from the right, its middle 14 down; the picture is kept
 * to its own size against its right edge, so a name sits over the main card's column), the main card at the top right (CardMain: 10 from the right, 36
 * down, 148 wide), the side cards under it from the right (grid: 10 from the right and bottom, 108 wide, 8 apart), the main card's
 * figure (CharaImage: its bottom right corner 107 from the right and 154 up, charaImageScale 0.82). Our panel, names and cards.
 */
const CELL = { w: 262, h: 400 };
const NAME = { right: 5, middle: 14, w: 245, h: 39 };
const MAIN = { right: 10, top: 36, w: 148, h: 201 };
const SIDES = { right: 10, bottom: 10, w: 108, h: 146, gap: 8 };
const FIGURE = { right: 107, bottom: 154, scale: 0.82 };
/** a hold that opens a card's details (CardView.Awake 0x4A65818: OnHoldAsObservable(_buttonCard, 0.3)) */
const HOLD_SEC = 0.3;
/** how far a held pointer may move and still be a hold (px) */
const HOLD_SLOP = 10;

/**
 * A card's hold, as the game's long tap: a primary pointer kept down HOLD_SEC without moving calls `on` with the card. `swallow`
 * says whether a click ended that hold (a pointer's click after it; a keyboard's Enter or Space is never one), so it isn't a tap.
 */
function useHold(on: ((card: LibraryCard) => void) | undefined) {
  const held = useRef<{ timer: number; fired: boolean; x: number; y: number }>({ timer: 0, fired: false, x: 0, y: 0 });
  useEffect(() => () => clearTimeout(held.current.timer), []);
  const stop = () => clearTimeout(held.current.timer);
  const props = (c: LibraryCard | undefined) => (on && c ? {
    onPointerDown: (e: React.PointerEvent) => {
      stop();
      held.current = { fired: false, x: e.clientX, y: e.clientY, timer: 0 };
      if (e.button !== 0 || !e.isPrimary) return;
      held.current.timer = window.setTimeout(() => ((held.current.fired = true), on(c)), HOLD_SEC * 1000);
    },
    onPointerMove: (e: React.PointerEvent) => Math.hypot(e.clientX - held.current.x, e.clientY - held.current.y) > HOLD_SLOP && stop(),
    onPointerUp: stop,
    onPointerLeave: stop,
    onPointerCancel: stop,
    // a phone's own long-press menu (save image, select) would open over the details
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  } : {});
  const swallow = (e: React.MouseEvent) => {
    const was = held.current.fired;
    held.current.fired = false;
    return was && e.detail > 0;
  };
  return { props, swallow };
}
/** the first card drawn's mark (ImageAceMark: 36 across, its top right corner 5 past the card's) */
const ACE = { size: 36, out: 5 };
/**
 * The grid (QuestLiveStandbyGridView): columns 26 apart, rows 10 apart. Its viewport masks the figures at the grid's edges; here
 * there's room for the farthest they reach instead (measured from the pictures' own margins: 46 left of a cell, 64 above it), so
 * the first row's never cover the deck's buttons and the first column's stay on a phone's screen (its page has 1rem each side).
 * Rows are apart by the cells' top margin, which a grid item takes as a fraction of its cell's width.
 */
const GRID = { across: 26, down: 10, left: 46, up: 64 };
/** the whole row: three cells and two gaps */
const ROW = 3 * CELL.w + 2 * GRID.across;
const pct = (v: number) => `${v * 100}%`;

/** the cut-out of a main card's member (`image_deck_frame_chara_<series>`); a card without one shows none */
function Figure({ series }: { series: number }) {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return (
    <img src={figureUrl(series)} alt="" draggable={false} decoding="async" className={`pointer-events-none absolute max-w-none select-none ${size ? "" : "invisible"}`}
      onLoad={(e) => setSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} onError={() => setFailed(true)}
      style={size ? { right: pct(FIGURE.right / CELL.w), bottom: pct(FIGURE.bottom / CELL.h), width: pct((size.w * FIGURE.scale) / CELL.w), height: pct((size.h * FIGURE.scale) / CELL.h) } : undefined} />
  );
}

/**
 * The deck's members as the game's deck screens lay them out (above). `onTap` a card or an empty place; `chosen` is the card the
 * ace popup has picked (DeckCharaView's ImageChoice), and an empty place can't be tapped there.
 */
function DeckGrid({ lib, byId, term, slots, ace, chosen, disabled = false, className = "", onTap, onHold }: {
  lib: Library;
  byId: Map<number, LibraryCard>;
  term: number;
  slots: DeckSlot[];
  ace: number;
  chosen?: number;
  disabled?: boolean;
  className?: string;
  onTap: (chara: number, place: 1 | 2 | 3, id: number) => void;
  /** a card held down HOLD_SEC (the game's long tap); the tap that ends it doesn't count */
  onHold?: (card: LibraryCard) => void;
}) {
  const hold = useHold(onHold);
  const places = lib.cards.places[term].map((p) => p[1]).filter((c) => c !== CLOSED);
  const slot = (chara: number): DeckSlot => slots.find((s) => s[0] === chara) ?? [chara, 0, 0, 0];
  const picking = chosen !== undefined;
  return (
    <ul className={`grid grid-cols-3 ${className}`}
      style={{ columnGap: pct(GRID.across / ROW), paddingTop: pct(GRID.up / ROW), paddingLeft: `max(0px, calc(${pct(GRID.left / ROW)} - 1rem))` }}>
      {places.map((chara, k) => {
        const [, main, ...sides] = slot(chara);
        const n = sideSlots(term, chara);
        const name = isFree(chara) ? "Free slot" : CAST_NAMES_EN[chara];
        const figure = byId.get(main)?.series;
        const face = (id: number, place: 1 | 2 | 3, [w, h]: [number, number], style: CSSProperties) => {
          const c = byId.get(id);
          const ap = c?.skill ? lib.cards.skills[c.skill].cost : undefined;
          const isAce = !!c && id === ace;
          const picked = picking && !!c && id === chosen;
          return (
            <button disabled={disabled || (picking && !c)} key={place} type="button" {...hold.props(c)} aria-pressed={picking && c ? picked : undefined}
              onClick={(e) => !hold.swallow(e) && onTap(chara, place, id)}
              className={`absolute block select-none rounded-md [-webkit-touch-callout:none] ${picked ? "outline outline-[3px] outline-offset-0 outline-action" : ""} ${FOCUS_INSET}`} style={{ ...style, width: pct(w / CELL.w) }}
              aria-label={`${name}, ${place === 1 ? "main card" : "side card"}: ${c ? `${en(c.name)}, ${rarityName(c)}${ap !== undefined ? `, ${ap} AP` : ""}${isAce ? ", first card drawn" : ""}` : "empty"}`}>
              {c ? <CardFace card={c} lib={lib} cost={ap} />
                : <span className="flex aspect-[168/228] items-center justify-center rounded-md border border-dashed border-line text-muted">{!picking && <Plus size={16} aria-hidden />}</span>}
              {isAce && (
                <span className="absolute flex aspect-square items-center justify-center rounded-full bg-action text-ink"
                  style={{ width: pct(ACE.size / w), right: pct(-ACE.out / w), top: pct(-ACE.out / h) }}>
                  <Star size="60%" fill="currentColor" aria-hidden />
                </span>
              )}
            </button>
          );
        };
        return (
          <li key={chara} className="relative aspect-[262/400] rounded-lg bg-surface" style={k >= 3 ? { marginTop: pct(GRID.down / CELL.w) } : undefined}>
            {/* the member's figure for their main card, left of it (CharaImage: the sprite's rect × charaImageScale). Nothing in
                the cell masks it, so it reaches past the panel's left and top edges as in the game: up to 46 and 64 of its 262 × 400 */}
            {figure !== undefined && <Figure key={figure} series={figure} />}
            {/* right-aligned in frameName's box, as the game's name picture sits; leading-none: the box is 13 px tall in a 320 px
                phone's cell */}
            <p className="absolute flex items-center justify-end text-[11px] leading-none text-fg sm:text-xs"
              style={{ top: pct((NAME.middle - NAME.h / 2) / CELL.h), height: pct(NAME.h / CELL.h), right: pct(NAME.right / CELL.w), width: pct(NAME.w / CELL.w) }}>
              <span className="truncate">{name}</span>
            </p>
            {!isFree(chara) && face(main, 1, [MAIN.w, MAIN.h], { right: pct(MAIN.right / CELL.w), top: pct(MAIN.top / CELL.h) })}
            {/* the side cards in a row under it, from the right (grid: UpperRight); a free slot has only them */}
            {Array.from({ length: n }, (_, i) => face(sides[i] ?? 0, (2 + i) as 2 | 3, [SIDES.w, SIDES.h], {
              right: pct((SIDES.right + (n - 1 - i) * (SIDES.w + SIDES.gap)) / CELL.w), bottom: pct(SIDES.bottom / CELL.h),
            }))}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The first card drawn, as the game sets it (TPopupAceCard): the deck's grid, a tap picks a card (OnGridCellCardTap; an empty place
 * does nothing), and the button sets it, or clears it when the card picked is the one set already (UpdateOkButton: 決定 / 解除). A card
 * held down opens its details over the popup (OnGridCellCardLongTap).
 */
function AcePicker({ lib, byId, term, slots, ace, onSet, onClose }: {
  lib: Library;
  byId: Map<number, LibraryCard>;
  term: number;
  slots: DeckSlot[];
  ace: number;
  onSet: (id: number) => void;
  onClose: () => void;
}) {
  const [chosen, setChosen] = useState(ace);
  const [reading, setReading] = useState<LibraryCard | null>(null);
  // where focus goes back to when the details close: the card held, or the Details button
  const back = useRef<HTMLElement | null>(null);
  const read = (c: LibraryCard | undefined) => {
    if (!c) return;
    back.current = document.activeElement as HTMLElement | null;
    setReading(c);
  };
  const clears = chosen !== 0 && chosen === ace;
  return (
    <>
    <Sheet title="First card drawn" onClose={onClose} foot={(
      <div className="flex gap-2">
        {/* the details without a hold (a keyboard, a screen reader): the card picked */}
        <button type="button" disabled={!chosen} onClick={() => read(byId.get(chosen))} className={`h-11 rounded-md bg-surface px-4 text-sm text-muted hover:text-fg disabled:opacity-40 ${FOCUS}`}>Details</button>
        <button type="button" onClick={onClose} className={`h-11 flex-1 rounded-md bg-surface px-4 text-sm text-muted hover:text-fg ${FOCUS}`}>Cancel</button>
        <button type="button" disabled={!chosen} onClick={() => onSet(clears ? 0 : chosen)}
          className={`h-11 flex-1 rounded-md bg-action-gradient px-4 text-sm font-medium text-white disabled:opacity-40 ${FOCUS}`}>{clears ? "Clear" : "Set"}</button>
      </div>
    )}>
      <div className="px-4 pb-4">
        <p className="pt-3 text-sm text-muted">Drawn first whenever a live starts.</p>
        {/* narrower than the sheet, so two rows of a deck fit on a laptop's screen */}
        <DeckGrid className="mx-auto max-w-md" lib={lib} byId={byId} term={term} slots={slots} ace={ace} chosen={chosen} onTap={(_, __, id) => id && setChosen(id)}
          onHold={read} />
      </div>
    </Sheet>
    {reading && (
      <Sheet title={en(reading.name)} onClose={() => (setReading(null), requestAnimationFrame(() => back.current?.focus()))}>
        {/* opened under a finger still down: its own long-press menu and selection stay off too */}
        <div className="select-none p-4 [-webkit-touch-callout:none]" onContextMenu={(e) => e.preventDefault()}><CardDetail lib={lib} card={reading} /></div>
      </Sheet>
    )}
    </>
  );
}

/** what the LIVE準備 window (SetupWindow) shows of the deck, in its own places */
export interface DeckParts {
  deckName: ReactNode;
  deckCount: string;
  onRename?: () => void;
  onDeckList: () => void;
  onPrev?: () => void;
  onNext?: () => void;
  deck: ReactNode;
}

/**
 * The deck: which one, its members' cards, and changing them (a lent deck becomes a copy first). With `frame`, the LIVE準備 window
 * draws it: the name, the list, ‹ › and the grid go to it, and the rest (the decks' list and their buttons, the first card drawn)
 * to a sheet its list button opens, as the game's DeckListPopup does. Without it, the page's own layout (the setup's other look):
 * the list, renaming, Copy / Fill / Delete, the grid, the first card drawn and the support card, one under another.
 */
export function DeckPanel({ lib, term, from, decks, saved, deck, support = 0, onSupport, onChoose, onSave, onDelete, onLoading, frame }: {
  lib: Library;
  /** a Live Grand Prix's start: Fill takes only the cards the game had then */
  from?: string;
  term: number;
  decks: NamedDeck[];
  /** how many decks the player has made, which names the next ("My deck N"): `decks` is only the best deck on its tab */
  saved: number;
  deck: NamedDeck;
  /** the page's own layout: the card a friend lends, by id (0 none), and choosing it (the window's setup asks on its own page) */
  support?: number;
  onSupport?: (id: number) => void;
  onChoose: (id: string) => void;
  onSave: (d: NamedDeck) => void;
  onDelete: (id: string) => void;
  /** a deck's cards are on their way: it isn't the one on show yet, so it can't be played */
  onLoading: (loading: boolean) => void;
  frame?: (parts: DeckParts) => ReactNode;
}) {
  const [lending, setLending] = useState(false);
  const [listing, setListing] = useState(false);
  const [open, setOpen] = useState<{ chara: number; place: 1 | 2 | 3 } | null>(null);
  const [pickingAce, setPickingAce] = useState(false);
  // the popup gone, focus goes back to the row that opened it
  const aceButton = useRef<HTMLButtonElement>(null);
  const closeAce = () => (setPickingAce(false), requestAnimationFrame(() => aceButton.current?.focus()));
  /** the name being typed, while renaming */
  const [naming, setNaming] = useState<string | null>(null);
  // the page's layout renames in place. Escape leaves the old name: the field's blur as it goes mustn't save it
  const keepName = useRef(false);
  // after Enter or Escape the field goes: focus goes back to the rename button, not to the page
  const renameButton = useRef<HTMLButtonElement>(null);
  const backToButton = useRef(false);
  useEffect(() => {
    if (naming === null && backToButton.current) renameButton.current?.focus();
    backToButton.current = false;
  }, [naming]);
  const byId = useMemo(() => new Map(lib.cards.cards.map((c) => [c.id, c])), [lib]);
  // a deck picked or filled, while its cards' pictures come: the old one stays until they're all here, so the new one shows
  // at once; `id` is the deck the list shows meanwhile. The deck's buttons and its cards wait too, as they'd change the old one
  const [coming, setComing] = useState<{ id: string; pct: number } | null>(null);
  const asked = useRef<object | null>(null);
  const stalled = useRef(0);
  const cancel = () => {
    asked.current = null;
    clearTimeout(stalled.current);
    setComing(null);
  };
  // (the old deck changed meanwhile, or another song's decks came, or the page went: that one's kept)
  useEffect(() => cancel, [term, deck]);
  useEffect(() => onLoading(coming !== null), [coming !== null]);
  const whenShown = (slots: DeckSlot[], id: string, then: () => void) => {
    // the cards on show already have their pictures
    const shown = new Set(deck.slots.flatMap((s) => s.slice(1)));
    const cards = slots.flatMap((s) => s.slice(1)).filter((c) => !shown.has(c)).map((c) => byId.get(c)).filter((c) => c !== undefined);
    // and the main cards' figures
    const figures = new Set(deck.slots.map((s) => byId.get(s[1])?.series));
    const extra = slots.map((s) => byId.get(s[1])?.series).filter((f): f is number => f !== undefined && !figures.has(f)).map(figureUrl);
    cancel();
    if ((!cards.length && !extra.length) || facesReady(cards, lib, extra)) return then();
    const ticket = {};
    asked.current = ticket;
    setComing({ id, pct: 0 });
    const go = () => {
      if (asked.current !== ticket) return;
      cancel();
      then();
    };
    // a slow connection is waited for while pictures keep coming; one where none has come for 15 s doesn't keep the deck from changing
    stalled.current = window.setTimeout(go, 15_000);
    void loadFaces(cards, lib, extra, (done, of) => {
      if (asked.current !== ticket) return;
      clearTimeout(stalled.current);
      stalled.current = window.setTimeout(go, 15_000);
      setComing({ id, pct: of ? Math.round((done / of) * 100) : 0 });
    }, () => asked.current === ticket).then(go);
  };
  // (the one on show again: what was coming is dropped)
  const choose = (id: string) => (id === deck.id ? cancel() : whenShown(decks.find((d) => d.id === id)?.slots ?? [], id, () => onChoose(id)));
  const places = lib.cards.places[term].map((p) => p[1]).filter((c) => c !== CLOSED);
  const slot = (chara: number): DeckSlot => deck.slots.find((s) => s[0] === chara) ?? [chara, 0, 0, 0];
  const ace = byId.get(deck.ace);

  const mine = (slots: DeckSlot[], ace = deck.ace): NamedDeck => {
    const kept = slots.some((s) => s.slice(1).includes(ace)) ? ace : 0;
    if (!deck.lent) return { ...deck, slots, ace: kept };
    return { id: `mine-${Date.now().toString(36)}`, name: `My deck ${saved + 1}`, term, ace: kept, slots, lent: false };
  };
  const rename = () => {
    const name = naming?.trim();
    if (name && name !== deck.name && !keepName.current) onSave({ ...deck, name });
    keepName.current = false;
    setNaming(null);
  };
  const put = (chara: number, place: 1 | 2 | 3, id: number) => {
    const series = byId.get(id)?.series;
    // a card is in a deck once: from wherever it was, it moves
    const slots = places.map((c): DeckSlot => {
      const s = [...slot(c)] as DeckSlot;
      for (const i of [1, 2, 3] as const) if (series && byId.get(s[i])?.series === series) s[i] = 0;
      if (c === chara) s[place] = id;
      return s;
    });
    onSave(mine(slots));
    setOpen(null);
  };

  const grid = (
    <div className="relative">
      <PillView shown={coming !== null} label="Loading cards" pct={coming?.pct ?? 0} tone="dark" className="absolute left-1/2 top-8 z-10 -translate-x-1/2" />
      <DeckGrid lib={lib} byId={byId} term={term} slots={deck.slots} ace={deck.ace} disabled={!!coming} className={`transition-opacity ${coming ? "opacity-50" : ""}`}
        onTap={(chara, place) => setOpen({ chara, place })} />
    </div>
  );
  const copy = () => onSave({ ...mine(places.map(slot)), id: `mine-${Date.now().toString(36)}`, name: `My deck ${saved + 1}`, lent: false });
  const fillIt = () => {
    const filled = mine(fill(lib, deck, from));
    whenShown(filled.slots, deck.id, () => onSave(filled));
  };
  const aceRow = (
    <button type="button" ref={aceButton} disabled={!!coming} onClick={() => setPickingAce(true)}
      className={`mt-4 flex h-11 w-full items-center gap-2 rounded-md bg-surface px-3 text-left text-xs text-muted hover:text-fg disabled:opacity-40 ${FOCUS}`}>
      <Star size={14} aria-hidden className="shrink-0" /> First card drawn
      <span className="min-w-0 flex-1 truncate text-right text-sm text-fg">{ace ? <><Words ja={ace.name} /> ({CAST_NAMES_EN[ace.chara]})</> : "Not set"}</span>
      <ChevronRight size={16} aria-hidden className="shrink-0" />
    </button>
  );
  const pickers = (
    <>
      {pickingAce && (
        <AcePicker lib={lib} byId={byId} term={term} slots={deck.slots} ace={deck.ace} onClose={closeAce}
          onSet={(id) => (onSave(mine(places.map(slot), id)), closeAce())} />
      )}
      {lending && onSupport && (
        <CardPicker lib={lib} deck={{ ...deck, slots: [...deck.slots, [FRIEND, 0, support, 0]] }} chara={FRIEND} place={2} onClose={() => setLending(false)}
          onPick={(c) => (onSupport(c?.id ?? 0), setLending(false))} />
      )}
      {open && (
        <CardPicker lib={lib} deck={deck} chara={open.chara} place={open.place} onClose={() => setOpen(null)}
          onPick={(c, place) => put(open.chara, place, c?.id ?? 0)} />
      )}
    </>
  );

  if (!frame) {
    const lent = byId.get(support);
    return (
      <section aria-label="Deck">
        <div className="flex flex-wrap items-center gap-2">
          {naming !== null ? (
            <form className="flex min-w-[14rem] flex-1 gap-2" onSubmit={(e) => (e.preventDefault(), (backToButton.current = true), rename())}>
              <input value={naming} onChange={(e) => setNaming(e.target.value.slice(0, 40))} aria-label="Deck name" autoFocus onFocus={(e) => e.target.select()}
                onKeyDown={(e) => e.key === "Escape" && !e.nativeEvent.isComposing && ((keepName.current = true), (backToButton.current = true), setNaming(null))} onBlur={rename}
                className={`h-11 min-w-0 flex-1 rounded-md border border-action bg-transparent px-3 font-jp text-sm ${FOCUS}`} />
              <button type="submit" aria-label="Save name" className={button}><Check size={14} aria-hidden /></button>
            </form>
          ) : (
            <div className="flex min-w-[14rem] flex-1 gap-2">
              <label className="min-w-0 flex-1">
                <span className="sr-only">Deck</span>
                <select value={coming?.id ?? deck.id} onChange={(e) => choose(e.target.value)} className={`h-11 w-full rounded-md border border-line bg-surface px-3 font-jp text-sm ${FOCUS}`}>
                  {decks.map((d) => <option key={d.id} value={d.id}>{en(d.name)}</option>)}
                </select>
              </label>
              {!deck.lent && (
                <button disabled={!!coming} ref={renameButton} type="button" className={button} aria-label={`Rename ${deck.name}`} title="Rename" onClick={() => ((keepName.current = false), setNaming(deck.name))}><Pencil size={14} aria-hidden /></button>
              )}
            </div>
          )}
          <button disabled={!!coming} type="button" className={button} onClick={copy}><Copy size={14} aria-hidden /> Copy</button>
          <button disabled={!!coming} type="button" className={button} onClick={fillIt}><Wand2 size={14} aria-hidden /> Fill</button>
          {!deck.lent && (
            <button disabled={!!coming} type="button" className={button} aria-label={`Delete ${deck.name}`} onClick={() => confirm(`Delete ${deck.name}?`) && onDelete(deck.id)}><Trash2 size={14} aria-hidden /></button>
          )}
        </div>
        <div className="mt-3">{grid}</div>
        {aceRow}
        {onSupport && (
          <div className="mt-4 flex items-center gap-3 border-t border-line pt-4">
            <button type="button" onClick={() => setLending(true)} aria-label={`Support card: ${lent ? en(lent.name) : "none"}`} className={`block w-[68px] shrink-0 rounded-md ${FOCUS}`}>
              {lent ? <CardFace card={lent} lib={lib} cost={lent.skill ? lib.cards.skills[lent.skill].cost : undefined} />
                : <span className="flex aspect-[168/228] items-center justify-center rounded-md border border-dashed border-line text-muted"><Plus size={16} aria-hidden /></span>}
            </button>
            <div className="min-w-0 text-xs text-muted">
              <p className="text-sm font-medium text-fg">Support card</p>
              <p className="truncate">{lent ? <><Words ja={lent.name} /> ({CAST_NAMES_EN[lent.chara]})</> : "One more card for the deck, from any member"}</p>
            </div>
          </div>
        )}
        {pickers}
      </section>
    );
  }
  const at = decks.findIndex((d) => d.id === (coming?.id ?? deck.id));
  const step = (k: number) => () => choose(decks[(at + k + decks.length) % decks.length].id);
  return (
    <>
      {frame({
        deckName: en(deck.name), deckCount: `${at + 1}/${decks.length}`, deck: grid,
        onRename: deck.lent || coming ? undefined : () => ((keepName.current = false), setNaming(deck.name)),
        onDeckList: () => setListing(true), onPrev: decks.length > 1 && !coming ? step(-1) : undefined, onNext: decks.length > 1 && !coming ? step(1) : undefined,
      })}
      {naming !== null && (
        <Sheet title="Deck name" onClose={() => setNaming(null)}>
          <form className="flex gap-2 p-4" onSubmit={(e) => (e.preventDefault(), rename())}>
            <input value={naming} onChange={(e) => setNaming(e.target.value.slice(0, 40))} aria-label="Deck name" autoFocus onFocus={(e) => e.target.select()}
              className={`h-11 min-w-0 flex-1 rounded-md border border-action bg-transparent px-3 font-jp text-sm ${FOCUS}`} />
            <button type="submit" aria-label="Save name" className={button}><Check size={14} aria-hidden /></button>
          </form>
        </Sheet>
      )}
      {listing && (
        <Sheet title="Decks" onClose={() => setListing(false)}>
          <div className="p-4">
            <ul className="divide-y divide-line">
              {decks.map((d) => (
                <li key={d.id}>
                  <button type="button" onClick={() => (choose(d.id), setListing(false))} aria-current={d.id === deck.id || undefined}
                    className={`flex h-12 w-full items-center gap-2 text-left text-sm ${d.id === deck.id ? "text-action" : ""} ${FOCUS}`}>
                    {d.id === deck.id && <Check size={16} aria-hidden />}<span className="min-w-0 flex-1 truncate font-jp">{en(d.name)}</span>
                  </button>
                </li>
              ))}
            </ul>
            <div className="mt-4 flex flex-wrap gap-2">
              <button disabled={!!coming} type="button" className={button} onClick={copy}><Copy size={14} aria-hidden /> Copy</button>
              <button disabled={!!coming} type="button" className={button} onClick={fillIt}><Wand2 size={14} aria-hidden /> Fill</button>
              {!deck.lent && (
                <button disabled={!!coming} type="button" className={button} aria-label={`Delete ${deck.name}`} onClick={() => confirm(`Delete ${deck.name}?`) && (onDelete(deck.id), setListing(false))}><Trash2 size={14} aria-hidden /></button>
              )}
            </div>
            {aceRow}
          </div>
        </Sheet>
      )}
      {pickers}
    </>
  );
}
