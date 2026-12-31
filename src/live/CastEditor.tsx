import { useEffect, useMemo, useRef, useState, type SyntheticEvent } from "react";
import { Check, Loader2, RotateCcw, Shirt, Users, X } from "lucide-react";
import { assetUrl } from "../remoteAssets";
import { CAST_NAMES_EN, MEMBER_COLORS } from "./memberColors";
import { MemberBadge } from "../components/MemberBadge";
import { CostumePreview, type PreviewSource } from "./costumePreview";
import { isTouch } from "./touch";
import { CAST_ORDER, characterOf, loadCostumeCatalog, rigKey, type CastOverride, type CatalogCostume, type CostumeCatalog } from "./wardrobe";
import { costumeTitle } from "./costumeTitle";
import type { PjskModelEntry } from "../engine/castSwap/castSwap";

/**
 * The choreo viewer's cast controls, in each member row of the Members panel: a member menu (draw her
 * slot as another character) and a costume picker (a modal of thumbnails), both editing the slot's
 * CastOverride (wardrobe.ts). The story reader's cast editor opens the same picker (CostumePickerDialog;
 * src/components/CastStrip.tsx), with Project SEKAI stand-ins as another "character". The picker also chooses whose recorded motion drives the slot. Costumes
 * (named by their masterdata series) come from public/data/live_costumes.json; thumbnails from
 * live/costume-thumb/ (rendered by the viewer, scripts/costume_thumbs_driver.js), the stand-ins' from pjsk/thumb/
 * (scripts/render_pjsk_thumbs.mjs); costumes not exported for the viewer are listed but can't be worn.
 */

/** The costume catalog, loaded the first time `enabled` is true (null until then or on failure). */
export function useCostumeCatalog(enabled: boolean): CostumeCatalog | null {
  const [catalog, setCatalog] = useState<CostumeCatalog | null>(null);
  useEffect(() => {
    if (!enabled || catalog) return;
    let live = true;
    loadCostumeCatalog()
      .then((c) => live && setCatalog(c))
      .catch((e) => console.warn("[live] costume catalog:", e));
    return () => {
      live = false;
    };
  }, [enabled, catalog]);
  return catalog;
}

const CHARACTERS = CAST_ORDER;
const nameOf = (cid: number, fallback = `#${cid}`) => CAST_NAMES_EN[cid] ?? fallback;
export const thumbUrl = (id: string) => assetUrl(`/assets/live/costume-thumb/${id}.webp`);
/** A Project SEKAI model's picture (a model exported after the last render has none: its tile keeps the plain card). */
const pjskThumbUrl = (id: string) => assetUrl(`/assets/pjsk/thumb/${id}.webp`);
const hideBroken = (e: SyntheticEvent<HTMLImageElement>) => (e.currentTarget.style.display = "none");

/**
 * A member's badge in the cast editor. The game has symbols for the 11 members only; here Maika's and Aoi's (9012,
 * 9013) are made in the same style from the official site's (docs/data-not-from-the-dump.md); elsewhere their badge
 * is the plain circle.
 */
export function MemberIcon({ cid, size = 16 }: { cid: number; size?: number }) {
  const standIn = cid === 9012 || cid === 9013 ? assetUrl(`/assets/live/icons/icon_charasymbol_${cid}.png`) : undefined;
  return <MemberBadge characterId={cid} size={size} decorative src={standIn} />;
}

/**
 * A costume's name (costumeTitle: a live costume's song, else its masterdata series), with the line under it and the
 * hairstyle when the character has the series in several.
 */
export function costumeName(c: CatalogCostume, catalog: CostumeCatalog): { name: string; detail: string } {
  const { name, sub } = costumeTitle(c, catalog);
  const variants = catalog.costumes.filter((o) => o.characterId === c.characterId && o.seriesId === c.seriesId);
  const hair = variants.length > 1 ? `hairstyle ${variants.indexOf(c) + 1}` : "";
  return { name, detail: [sub, hair].filter(Boolean).join(" · ") };
}

/** Whose face her slot shows: a grafted head's, else the outfit's, else hers. */
const faceOf = (slot: number, o: CastOverride | undefined) => (o?.head ? characterOf(o.head) : o?.costume ? characterOf(o.costume) : slot);

/** The name of whoever her slot is drawn as when it isn't her, else null. */
export function standInName(slot: number, o: CastOverride | undefined): string | null {
  const who = faceOf(slot, o);
  return who === slot ? null : nameOf(who);
}

/** Her label: "Kaho", or "Kaho (replaced with Ginko)" when her slot is drawn as another character. */
export function castLabel(slot: number, name: string, o: CastOverride | undefined): string {
  const who = standInName(slot, o);
  return who === null ? name : `${name} (replaced with ${who})`;
}

/**
 * Her row's badge, with the stand-in's on its corner when her slot is drawn as another character (the words didn't
 * fit beside her name on a phone; the row's second line names her, and screen readers get standInName after her name).
 */
export function CastBadge({ slot, override, dim }: { slot: number; override: CastOverride | undefined; dim: boolean }) {
  const who = faceOf(slot, override);
  return (
    // dimmed as one, so her badge doesn't show through the stand-in's
    <span aria-hidden className="relative mr-1.5 flex shrink-0" title={who === slot ? undefined : `Replaced with ${nameOf(who)}`} style={dim ? { opacity: 0.35 } : undefined}>
      <MemberBadge characterId={slot} decorative />
      {who !== slot && (
        // ringed in the page's colour so it reads as a separate badge over hers
        <span className="absolute -bottom-1 -right-1 flex rounded-full ring-2 ring-ink">
          <MemberIcon cid={who} size={11} />
        </span>
      )}
    </span>
  );
}

/** The row's second line: the costume she wears instead, and whose motion drives her. */
export function castDetail(slot: number, o: CastOverride | undefined, catalog: CostumeCatalog | null): string | null {
  if (!o) return null;
  const parts: string[] = [];
  const label = (id: string) => {
    const c = catalog?.costumes.find((x) => x.id === id);
    return c && catalog ? costumeName(c, catalog).name : id.replace("3d_costume_", "");
  };
  if (o.costume) {
    // her label doesn't name the stand-in (the row shows her as a badge), so this line does
    const owner = characterOf(o.costume);
    parts.push(`${owner !== slot ? `${nameOf(owner)}'s ` : ""}${label(o.costume)}`);
  }
  if (o.head) parts.push(`head & hair: ${nameOf(characterOf(o.head))}`);
  if (o.source !== undefined && o.source !== slot) parts.push(`dancing ${nameOf(o.source)}'s part`);
  return parts.join(" · ") || null;
}

/** A live id's date (fes-20251031-2 -> "20251031-2"), for ordering lives. */
const liveDate = (live: string) => live.slice(live.indexOf("-") + 1);

/**
 * The costume a character is switched into: her look in this live, else the one she wore in the latest
 * live, else any she can wear. null if none of hers is exported.
 */
function defaultCostume(catalog: CostumeCatalog, cid: number, liveId: string): string | null {
  const options = catalog.costumes.filter((c) => c.characterId === cid && c.exported);
  const latest = (c: CatalogCostume) => c.wornIn.map(liveDate).sort().pop() ?? "";
  const recent = [...options].filter((c) => c.wornIn.length).sort((a, b) => latest(b).localeCompare(latest(a)))[0];
  return (options.find((c) => c.wornIn.includes(liveId)) ?? recent ?? options[0])?.id ?? null;
}

/** Closes on Escape and on a pointer down outside `ref`. */
function useDismiss(open: boolean, ref: React.RefObject<HTMLElement | null>, close: () => void) {
  const closeRef = useRef(close); // the latest close, so the listeners aren't re-added on every render
  closeRef.current = close;
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && closeRef.current();
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      closeRef.current();
    };
    document.addEventListener("pointerdown", down);
    window.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", down);
      window.removeEventListener("keydown", key, true);
    };
  }, [open, ref]);
}

/** The member menu: who her slot is drawn as (the recorded motion on that character's body). */
export function MemberMenu({ slot, override, catalog, liveId, onOpen, onChange }: {
  slot: number;
  override: CastOverride | undefined;
  catalog: CostumeCatalog | null;
  liveId: string;
  /** The menu opened (load the catalog: picking a member picks one of their costumes). */
  onOpen: () => void;
  onChange: (o: CastOverride) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(open, ref, () => setOpen(false));
  const current = override?.head ? characterOf(override.head) : override?.costume ? characterOf(override.costume) : slot;
  const pick = (cid: number) => {
    setOpen(false);
    // a whole member: her recorded costumes, or one of the other's, without a grafted head
    if (cid === slot) return onChange({ ...override, costume: undefined, head: undefined });
    const costume = catalog && defaultCostume(catalog, cid, liveId);
    if (costume) onChange({ ...override, costume, head: undefined });
  };
  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => {
          onOpen();
          setOpen((o) => !o);
        }}
        className={`touch:p-2.5 ${open || current !== slot ? "text-action" : "text-slate-400 hover:text-white"}`}
        title="Replace her with another member (her motion on their body)"
      >
        <Users size={14} />
      </button>
      {open && (
        // opening rightwards from the button (it's in the left half of a phone's row; leftwards it ran off the
        // screen's edge), and scrolling when the screen is too short for every member
        <div className="absolute left-0 top-full z-30 mt-1 max-h-[min(30rem,60dvh)] w-max min-w-[8rem] overflow-y-auto rounded-md border border-slate-700 bg-slate-950 py-1 text-sm shadow-xl">
          {CHARACTERS.map((cid) => (
            <button
              key={cid}
              disabled={cid !== slot && (!catalog || !defaultCostume(catalog, cid, liveId))}
              title={cid !== slot && catalog && !defaultCostume(catalog, cid, liveId) ? "None of her costumes is exported for the viewer yet" : undefined}
              onClick={() => pick(cid)}
              className="flex w-full items-center gap-2 px-3 py-1 text-left hover:bg-slate-800 disabled:opacity-40 touch:py-2"
            >
              <MemberIcon cid={cid} />
              <span className="flex-1 whitespace-nowrap">{nameOf(cid)}</span>
              {/* the tick keeps its place on every row, so the menu is as wide as its longest name and no wider */}
              <Check size={13} className={cid === current ? "text-action" : "invisible"} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** A Project Sekai stand-in to offer in the picker (the story reader's PJSK cast, castSwapStore.ts). */
export interface PjskChoice {
  models: PjskModelEntry[];
  /** The model standing in for her now, or null. */
  current: string | null;
  /** Wear a stand-in (null: none; the reader then keeps whatever onChange sets). */
  onWear: (id: string) => void;
}

/** The picker's words for "as recorded", the badge on what she wore here, and the captions under it. */
export interface PickerWords {
  asRecorded: string;
  here: string;
  one: string;
  many: (n: number) => string;
}

/** The grid's "character" for the Project Sekai stand-ins (no Hasu character id is 0). */
const PJSK = 0;

interface PickerProps {
  slot: number;
  name: string;
  override: CastOverride | undefined;
  /** The performers whose motion can drive her (the choreo viewer's live; the story has only her). */
  members: { characterId: number; name: string }[];
  /** The costumes her slot wears in the recording (the story: in this part's script). */
  recorded: string[];
  liveId: string;
  catalog: CostumeCatalog | null;
  /** Builds the preview's models (LiveStage, the story's stage); without it the preview is the costume's picture. */
  stage: PreviewSource | null;
  onChange: (o: CastOverride) => void;
  /** The story reader: its words ("in this story"), no motion choice. */
  story?: boolean;
  /** Other words than the live's or the story's (the Project Sekai MV player: "Default", "this MV"). */
  words?: PickerWords;
  /** Project Sekai stand-ins, as another "character" in the grid (the story reader). */
  pjsk?: PjskChoice;
  /** The Head & hair tab (default on): off where the slot can't carry a grafted head (the Project Sekai MV's cast). */
  heads?: boolean;
}

/**
 * The costume button and its modal (CostumePickerDialog). The picker also chooses whose recorded motion drives the
 * slot.
 */
export function CostumePicker({ onOpen, ...props }: PickerProps & {
  /** The picker opened (load the catalog). */
  onOpen: () => void;
}) {
  const [open, setOpen] = useState<{ recordedNow: string | null } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const { costume, head } = props.override ?? {};
  return (
    <>
      <button
        ref={triggerRef}
        onClick={() => {
          onOpen();
          setOpen({ recordedNow: props.stage?.recordedCostume?.(props.slot) ?? null });
        }}
        className={`touch:p-2.5 ${costume || head ? "text-action" : "text-slate-400 hover:text-white"}`}
        title="Costume, head & hair, and whose motion she dances"
      >
        <Shirt size={14} />
      </button>
      {open && (
        <CostumePickerDialog
          {...props}
          recordedNow={open.recordedNow}
          onClose={() => {
            setOpen(null);
            triggerRef.current?.focus(); // keyboard focus back on her row, not the top of the page
          }}
        />
      )}
    </>
  );
}

/**
 * The costume picker, laid out like a game's dress-up screen: the picked costume posing in a preview on the left, a
 * thumbnail grid of the shown character's costumes on the right (a tile per series, its hairstyles in a balloon), the
 * characters as chips over it. A click previews, Wear (or a double-click) puts it on her and closes; the motion source
 * applies at once. Picking another character's costume draws her slot as that character.
 */
export function CostumePickerDialog({
  slot, name, override, members, recorded, recordedNow = null, liveId, catalog, stage, onChange, onClose,
  story = false, pjsk, words: wordsProp, heads = true,
}: PickerProps & {
  /** The costume her slot wears at the moment (LiveStage.recordedCostume), for the preview. */
  recordedNow?: string | null;
  onClose: () => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  useDismiss(true, panelRef, onClose);
  const costume = override?.costume;
  const head = override?.head;
  /** What the preview shows: picked in the grid, worn once confirmed (Wear, or a double-click). */
  const [draft, setDraft] = useState<{ costume?: string; head?: string; pjsk?: string }>(() => ({
    costume, head, pjsk: pjsk?.current ?? undefined,
  }));
  /** Which part the grid picks: the outfit, or the costume whose head and hair she wears. */
  const [tab, setTab] = useState<"outfit" | "head">("outfit");
  const whoseIs = (id: string | undefined) => (id ? characterOf(id) : slot);
  /** Whose costumes the grid lists: set on opening and on switching tabs, then by the chips. */
  const [character, setCharacter] = useState(() => (pjsk?.current ? PJSK : whoseIs(costume)));
  const picked = tab === "head" ? draft.head : draft.costume;
  const worn = tab === "head" ? head : costume;
  const outfit = draft.costume ?? recordedNow ?? recorded[0] ?? null;
  const previewKey = outfit ? rigKey(outfit, draft.head) : null;
  const differs = (d: typeof draft) =>
    (d.costume ?? null) !== (costume ?? null) || (d.head ?? null) !== (head ?? null) || (d.pjsk ?? null) !== (pjsk?.current ?? null);
  const changed = differs(draft);
  const herLabel = pjsk?.current ? `${name} (replaced with ${pjsk.models.find((m) => m.id === pjsk.current)?.name ?? pjsk.current})` : castLabel(slot, name, override);
  const words: PickerWords = wordsProp ?? (story
    ? { asRecorded: "As in the story", here: "this story", one: "What she wears here", many: (n: number) => `Her ${n} costumes, changing when she does` }
    : { asRecorded: "As recorded", here: "this live", one: "What she wore", many: (n: number) => `Her ${n} costumes, changing when she did` });

  /**
   * Her costumes, one tile per series with its hairstyles inside (Project Sekai keeps a costume's colours on one
   * tile and opens a balloon to choose; here the series' variants are its hairstyles): what she can wear first.
   */
  const groups = useMemo(() => {
    const out = (catalog?.costumes ?? []).filter((c) => c.characterId === character);
    out.sort((a, b) => Number(b.exported) - Number(a.exported) || a.seriesId - b.seriesId || a.hair - b.hair);
    const bySeries = new Map<number, CatalogCostume[]>();
    for (const c of out) bySeries.set(c.seriesId, [...(bySeries.get(c.seriesId) ?? []), c]);
    return [...bySeries.values()].map((g) => g.sort((a, b) => a.hair - b.hair));
  }, [catalog, character]);
  /**
   * Her usual hairstyle: the masterdata hairstyle (髪型) most of her costumes have. The numbers are per character
   * (Sayaka's usual is 09), so a tile is tagged with its hairstyle only when it isn't this one.
   */
  const usualHair = useMemo(() => {
    const count = new Map<number, number>();
    for (const g of groups) for (const c of g) count.set(c.hair, (count.get(c.hair) ?? 0) + 1);
    return [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 1;
  }, [groups]);
  /** The series whose hairstyle balloon is open. */
  const [balloon, setBalloon] = useState<number | null>(null);
  useEffect(() => setBalloon(null), [character, tab]);
  const tileRefs = useRef(new Map<number, HTMLButtonElement>());
  /** The shown character's chip, scrolled into view when she changes (not on every render: the row scrolls by hand too). */
  const chipRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    chipRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" }); // braces: Chrome's returns a promise
  }, [character]);

  /** The draft with `id` picked on the current tab (a Hasu costume puts any stand-in away). */
  const withPick = (d: typeof draft, id: string | undefined) =>
    tab === "head" ? { ...d, head: id, pjsk: undefined } : { ...d, costume: id, pjsk: undefined };
  const pick = (id: string | undefined) => setDraft((d) => withPick(d, id));
  const pickPjsk = (id: string) => setDraft({ pjsk: id });
  const wear = (d = draft) => {
    if (differs(d)) {
      if (d.pjsk && pjsk) pjsk.onWear(d.pjsk);
      else onChange({ ...override, costume: d.costume, head: d.head });
    }
    onClose();
  };
  const draftLabel = (() => {
    if (draft.pjsk) return pjsk?.models.find((m) => m.id === draft.pjsk)?.name ?? draft.pjsk;
    const id = tab === "head" ? draft.head : draft.costume;
    const c = id ? catalog?.costumes.find((x) => x.id === id) : null;
    if (c && catalog) return `${characterOf(c.id) !== slot ? `${nameOf(characterOf(c.id))}'s ` : ""}${costumeName(c, catalog).name}`;
    return tab === "head" ? "The outfit's own" : words.asRecorded;
  })();
  const showHeads = heads && character !== PJSK;
  const card = "group relative flex flex-col overflow-hidden rounded-lg text-left ring-1 transition duration-150";
  const on = "ring-2 ring-action shadow-[0_0_0_4px_var(--tw-shadow-color)] shadow-action/15";
  const off = "ring-white/10 hover:ring-white/40";
  // A phone on its side (`sideways:`, under 520 px tall and wider than tall) gets the desktop's layout, the preview beside the grid (#209):
  // the whole screen inside the notch and home indicator, the bars and the characters one 44 px row each, every
  // button a 44 px target, and smaller tiles, so the grid shows more than a row.
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 backdrop-blur-sm sideways:pb-[max(0.25rem,env(safe-area-inset-bottom))] sideways:pl-[max(0.5rem,env(safe-area-inset-left))] sideways:pr-[max(0.5rem,env(safe-area-inset-right))] sideways:pt-[max(0.25rem,env(safe-area-inset-top))]"
      // inside the story's stage (in full screen it's the only thing shown): its clicks mustn't advance the story
      onClick={(e) => e.stopPropagation()}
    >
      <div ref={panelRef} role="dialog" aria-modal="true" aria-label="Costume picker" className="flex h-[min(52rem,100%)] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-white/10 bg-slate-950/95 text-slate-200 shadow-2xl">
        <div className="flex items-center gap-2.5 border-b border-white/10 px-4 py-2.5 sideways:py-0">
          {character === PJSK ? <Shirt size={16} className="text-action" /> : <MemberIcon cid={whoseIs(draft.head ?? draft.costume)} size={20} />}
          <div className="min-w-0 flex-1 truncate font-medium">{herLabel}<span className="text-slate-400">: {tab === "head" ? "head & hair" : "costume"}</span></div>
          {showHeads && (
            <div className="flex rounded-full bg-white/5 p-0.5 text-xs ring-1 ring-white/10 sideways:p-0">
              {(["outfit", "head"] as const).map((k) => (
                <button
                  key={k}
                  onClick={() => {
                    setTab(k);
                    setCharacter(whoseIs(k === "head" ? draft.head : draft.costume));
                  }}
                  className={`rounded-full px-3 py-1 transition sideways:min-h-11 ${tab === k ? "bg-white text-slate-950" : "text-slate-400 hover:text-white"}`}
                  title={k === "head" ? "Wear another costume's head and hair on her outfit (a viewer-made combination; the game never mixes them)" : "The outfit she wears"}
                >
                  {k === "head" ? "Head & hair" : "Outfit"}
                </button>
              ))}
            </div>
          )}
          <button onClick={onClose} className="rounded-full p-1 text-slate-400 hover:bg-white/10 hover:text-white sideways:-mr-3 sideways:p-3.5" title="Close without changing (Esc)">
            <X size={18} />
          </button>
        </div>
        <div className="flex min-h-0 flex-1 flex-col md:flex-row sideways:flex-row">
          {(() => {
            const still = (overlay: boolean) => (
              <StillPreview
                catalog={catalog} outfit={outfit} head={draft.head} overlay={overlay}
                pjsk={draft.pjsk ? pjsk?.models.find((m) => m.id === draft.pjsk) ?? null : null}
              />
            );
            // a stand-in's card covers the 3D pane rather than replacing it: it keeps the renderer and its models
            return stage && previewKey ? (
              <CostumePreviewPane stage={stage} worn={previewKey} tint={MEMBER_COLORS[characterOf(draft.head ?? outfit!)]}>
                {draft.pjsk && still(true)}
              </CostumePreviewPane>
            ) : (
              still(false)
            );
          })()}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div className="flex gap-1.5 overflow-x-auto border-b border-white/10 px-3 py-2 text-xs sm:flex-wrap sm:px-4 sideways:flex-nowrap sideways:px-2 sideways:py-0.5">
              {CHARACTERS.map((cid) => (
                <button
                  key={cid}
                  ref={cid === character ? chipRef : undefined}
                  onClick={() => setCharacter(cid)}
                  className={`flex shrink-0 items-center gap-1.5 rounded-full py-1 pl-1 pr-2.5 transition sideways:min-h-11 ${cid === character ? "bg-white/10 text-white" : "text-slate-400 hover:bg-white/5 hover:text-white"}`}
                  // her colour around the chip that's showing
                  style={cid === character ? { boxShadow: `inset 0 0 0 1.5px ${MEMBER_COLORS[cid] ?? "#94a3b8"}` } : undefined}
                >
                  <MemberIcon cid={cid} />
                  {nameOf(cid)}
                  {cid === slot && <span className="text-[10px] text-slate-500">(her)</span>}
                </button>
              ))}
              {pjsk && pjsk.models.length > 0 && tab === "outfit" && (
                <button
                  ref={character === PJSK ? chipRef : undefined}
                  onClick={() => setCharacter(PJSK)}
                  className={`flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 transition sideways:min-h-11 ${character === PJSK ? "bg-white/10 text-white ring-1 ring-sky-300/70" : "text-slate-400 hover:bg-white/5 hover:text-white"}`}
                  title="A Project SEKAI character in her place"
                >
                  <span className="h-3 w-3 rounded-full bg-gradient-to-br from-sky-300 via-fuchsia-300 to-amber-200" />
                  Project SEKAI
                </button>
              )}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4 sideways:p-2">
              {!catalog && character !== PJSK && <div className="text-sm text-slate-500">Loading costumes…</div>}
              <div
                // three narrower columns on a phone, so a few rows fit under the preview
                className="relative grid grid-cols-3 gap-2 sm:grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] sm:gap-3 sideways:grid-cols-[repeat(auto-fill,minmax(6rem,1fr))] sideways:gap-2"
                onPointerDown={(e) => {
                  const el = e.target as HTMLElement;
                  if (!el.closest("[data-balloon]") && !el.closest("[data-tile]")) setBalloon(null);
                }}
              >
                {character === PJSK && pjsk?.models.map((m) => {
                  const selected = draft.pjsk === m.id;
                  return (
                    <button
                      key={m.id}
                      onClick={() => pickPjsk(m.id)}
                      onDoubleClick={() => wear({ pjsk: m.id })}
                      title={`${m.name}\nDouble-click to wear`}
                      className={`${card} ${selected ? on : off}`}
                    >
                      <div className="relative aspect-[3/4] w-full overflow-hidden bg-slate-900 bg-gradient-to-br from-sky-300/25 via-fuchsia-300/10 to-transparent">
                        <img src={pjskThumbUrl(m.id)} alt="" loading="lazy" onError={hideBroken} className="h-full w-full object-cover transition duration-200 group-hover:scale-[1.04]" />
                        {pjsk.current === m.id && <span className="absolute right-1 top-1 rounded bg-action-gradient px-1 text-[10px] font-medium uppercase tracking-wide text-white">wearing</span>}
                        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/50 to-transparent px-2 pb-1.5 pt-6">
                          <div className="truncate text-xs font-medium text-white">{m.name}</div>
                        </div>
                      </div>
                    </button>
                  );
                })}
                {catalog && character !== PJSK && (tab === "head" || character === slot) && (
                  <button
                    onClick={() => pick(undefined)}
                    onDoubleClick={() => wear(withPick(draft, undefined))}
                    className={`${card} items-center justify-center border border-dashed border-white/15 p-3 sideways:p-2 ${!picked && !draft.pjsk ? `bg-action/10 ${on}` : `bg-white/[0.03] ${off}`}`}
                  >
                    <RotateCcw size={18} className="mb-2 text-slate-400" />
                    <span className="text-center text-sm font-medium">{tab === "head" ? "The outfit's own" : words.asRecorded}</span>
                    <span className="mt-1 text-center text-[11px] text-slate-400">
                      {tab === "head" ? "The head and hair that come with the outfit" : recorded.length > 1 ? words.many(recorded.length) : words.one}
                    </span>
                  </button>
                )}
                {catalog && character !== PJSK && groups.map((group) => {
                  const series = group[0].seriesId;
                  const wearable = group.filter((c) => c.exported);
                  const c = group.find((x) => x.id === picked) ?? group.find((x) => x.id === worn) ?? wearable[0] ?? group[0];
                  const { name: label, sub } = costumeTitle(c, catalog);
                  const selected = group.some((x) => x.id === picked);
                  const here = group.some((x) => recorded.includes(x.id) || x.wornIn.includes(liveId));
                  return (
                    <button
                      key={series}
                      ref={(el) => (el ? tileRefs.current.set(series, el) : tileRefs.current.delete(series))}
                      data-tile
                      disabled={!c.exported}
                      onClick={() => {
                        pick(c.id);
                        setBalloon(wearable.length > 1 && balloon !== series ? series : null);
                      }}
                      onDoubleClick={() => wear(withPick(draft, c.id))}
                      title={`${c.nameJa} (${c.id})${c.wornIn.length ? `\nWorn in: ${c.wornIn.map((l) => catalog.lives[l] ?? l).join(", ")}` : ""}\nDouble-click to wear`}
                      className={`${card} ${selected ? on : c.exported ? off : "cursor-not-allowed ring-white/5"}`}
                    >
                      <div className="relative aspect-[3/4] w-full overflow-hidden bg-[#1c2230]">
                        {c.thumb ? (
                          <img src={thumbUrl(c.id)} alt="" loading="lazy" className={`h-full w-full object-cover transition duration-200 ${c.exported ? "group-hover:scale-[1.04]" : "opacity-30 grayscale"}`} />
                        ) : (
                          <div className="flex h-full items-center justify-center text-slate-700"><Shirt size={36} /></div>
                        )}
                        {!c.exported && (
                          <span className="absolute inset-x-0 top-1/2 text-center text-[10px] uppercase tracking-wide text-slate-500">not exported</span>
                        )}
                        {c.exported && here && (
                          // a phone's narrow tile has room for one top badge: "wearing" wins
                          <span className={`absolute left-1 top-1 rounded bg-slate-950/80 px-1 text-[10px] uppercase tracking-wide text-slate-300 ${group.some((x) => x.id === worn) ? "hidden sm:inline" : ""}`}>{words.here}</span>
                        )}
                        {group.some((x) => x.id === worn) && (
                          <span className="absolute right-1 top-1 rounded bg-action-gradient px-1 text-[10px] font-medium uppercase tracking-wide text-white">wearing</span>
                        )}
                        {/* the name over the picture's foot, on a shade */}
                        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/50 to-transparent px-2 pb-1.5 pt-6">
                          <div className={`truncate text-xs font-medium ${c.exported ? "text-white" : "text-slate-500"}`}>{label}</div>
                          {sub && <div className="hidden truncate text-[10px] text-slate-400 sm:block" title={sub}>{sub}</div>}
                          {(c.hair !== usualHair || wearable.length > 1) && (
                            <div className="mt-0.5 flex flex-wrap gap-1">
                              {c.hair !== usualHair && (
                                // neutral, so it isn't taken for the periwinkle "wearing" badge on the same card
                                <span className="whitespace-nowrap rounded bg-black/70 px-1 text-[10px] font-medium text-white ring-1 ring-inset ring-white/30" title="Not her usual hairstyle (masterdata 髪型)">
                                  <span className="hidden sm:inline">Hairstyle</span><span className="sm:hidden">Hair</span> {c.hair}
                                </span>
                              )}
                              {wearable.length > 1 && (
                                <span className="whitespace-nowrap rounded bg-white/15 px-1 text-[10px] text-slate-100">{wearable.length}<span className="hidden sm:inline"> hairstyles</span> ▾</span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
                {catalog && character !== PJSK && balloon !== null && (() => {
                  const group = groups.find((g) => g[0].seriesId === balloon);
                  const tile = tileRefs.current.get(balloon);
                  if (!group || !tile) return null;
                  return (
                    <div
                      data-balloon
                      className="absolute z-10 flex max-w-full gap-2 overflow-x-auto rounded-xl bg-slate-800/95 p-2 shadow-xl ring-1 ring-white/15 backdrop-blur"
                      style={{
                        top: tile.offsetTop + tile.offsetHeight + 6,
                        // under the tile, kept inside the grid (each choice is w-20 plus the gap; a long row scrolls)
                        left: Math.max(0, Math.min(tile.offsetLeft, ((tile.offsetParent as HTMLElement | null)?.clientWidth ?? 0) - (group.length * 88 + 16))),
                      }}
                    >
                      {group.map((v) => (
                        <button
                          key={v.id}
                          disabled={!v.exported}
                          onClick={() => {
                            pick(v.id);
                            setBalloon(null);
                          }}
                          onDoubleClick={() => wear(withPick(draft, v.id))}
                          title={`${v.nameJa} (${v.id})`}
                          className={`flex w-20 shrink-0 flex-col overflow-hidden rounded-md ring-1 ${v.id === picked ? "ring-2 ring-action" : v.exported ? "ring-white/10 hover:ring-white/40" : "cursor-not-allowed opacity-40 ring-white/5"}`}
                        >
                          <div className="aspect-[3/4] w-full bg-[#1c2230]">
                            {v.thumb && <img src={thumbUrl(v.id)} alt="" className="h-full w-full object-cover" />}
                          </div>
                          <span className="bg-slate-900 py-0.5 text-center text-[10px]">Hairstyle {v.hair}</span>
                        </button>
                      ))}
                    </div>
                  );
                })()}
              </div>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2 border-t border-white/10 px-3 py-2.5 text-xs sm:flex-wrap sm:gap-3 sm:px-4 sideways:flex-nowrap sideways:gap-2 sideways:py-1">
          {/* one row on a phone: the label shrinks, the motion select loses its caption */}
          <div className="flex min-w-0 flex-1 items-center overflow-hidden rounded-full bg-white/5 ring-1 ring-white/10 sm:flex-none sideways:flex-1">
            <span className="hidden bg-action/20 px-2.5 py-1 font-medium text-action sm:inline">{draft.pjsk ? "Project SEKAI" : tab === "head" ? "Head & hair" : "Costume"}</span>
            <span className="truncate px-2.5 py-1">{draftLabel}</span>
          </div>
          {members.length > 1 && (
            <label className="flex items-center gap-2" title="Whose recorded performance drives her slot: their dance, face and props, in her place on stage">
              <span className="hidden sm:inline sideways:hidden">Motion</span>
              <select
                value={override?.source ?? slot}
                onChange={(e) => onChange({ ...override, source: Number(e.target.value) })}
                aria-label="Motion"
                className="max-w-[8.5rem] rounded bg-slate-900 px-1 py-0.5 text-slate-200 ring-1 ring-slate-700 touch:py-2 sm:max-w-none sideways:min-h-11"
              >
                {members.map((m) => (
                  <option key={m.characterId} value={m.characterId}>
                    {m.characterId === slot ? "Her own" : `${nameOf(m.characterId, m.name)}'s part, in her place`}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="hidden flex-1 sm:block sideways:hidden" />
          {(override || pjsk?.current) && (
            <button
              onClick={() => {
                onChange({});
                setDraft({});
              }}
              className="flex shrink-0 items-center justify-center gap-1 text-slate-400 hover:text-white touch:p-2 sideways:min-h-11 sideways:min-w-11"
              title="Reset her"
              aria-label="Reset her"
            >
              <RotateCcw size={12} /> <span className="hidden sm:inline sideways:hidden">Reset her</span>
            </button>
          )}
          <button
            onClick={() => wear()}
            className="shrink-0 rounded-full bg-action-gradient px-5 py-1.5 font-medium text-white hover:brightness-110 sideways:min-h-11"
            title={changed ? "Wear what the preview shows" : "Close"}
          >
            {changed ? "Wear" : "Done"}
          </button>
        </div>
      </div>
    </div>
  );
}

/** The preview's place: over the grid on a phone, beside it from md up and on a phone on its side. */
const PREVIEW_PANE = "relative h-52 shrink-0 border-b sm:h-64 md:h-auto md:w-[36%] md:border-b-0 md:border-r sideways:h-auto sideways:w-[36%] sideways:border-b-0 sideways:border-r";

/**
 * The picker's preview without a 3D one: a Project SEKAI stand-in's picture (pjsk/thumb/, over the 3D pane, `overlay`), or, with no
 * stage to build models with, the outfit's picture (live/costume-thumb/, the grid's) with the head's beside it when
 * another's is grafted on.
 */
function StillPreview({ catalog, outfit, head, pjsk, overlay }: {
  catalog: CostumeCatalog | null;
  outfit: string | null;
  head: string | undefined;
  pjsk: PjskModelEntry | null;
  overlay: boolean;
}) {
  const has = (id: string | null | undefined) => !!id && !!catalog?.costumes.find((c) => c.id === id)?.thumb;
  const tint = pjsk ? "#7dd3fc" : MEMBER_COLORS[characterOf(head ?? outfit ?? "")] ?? "#64748b";
  // the stand-in whose picture failed to load (none rendered yet): its name alone
  const [noPicture, setNoPicture] = useState<string | null>(null);
  // its own dark ground faded into the preview's at the sides and foot
  const fade = "h-full max-h-full object-contain [mask-image:linear-gradient(to_right,transparent,black_22%,black_78%,transparent),linear-gradient(to_bottom,black_85%,transparent)] [mask-composite:intersect]";
  return (
    <div
      className={`flex items-center justify-center overflow-hidden ${overlay ? "absolute inset-0 z-10 bg-slate-950" : `${PREVIEW_PANE} border-white/10`}`}
      style={{ backgroundImage: `radial-gradient(ellipse at 50% 60%, ${tint}40, transparent 70%)` }}
    >
      {pjsk && noPicture !== pjsk.id ? (
        <>
          <img key={pjsk.id} src={pjskThumbUrl(pjsk.id)} alt="" onError={() => setNoPicture(pjsk.id)} className={fade} />
          <div className="absolute inset-x-0 bottom-2 text-center text-xs text-slate-300">{pjsk.name}</div>
        </>
      ) : pjsk ? (
        <div className="text-center">
          <div className="text-xl font-medium text-white">{pjsk.name}</div>
          <div className="mt-1 text-xs text-slate-400">Project SEKAI</div>
        </div>
      ) : has(outfit) ? (
        <img key={outfit} src={thumbUrl(outfit!)} alt="" className={fade} />
      ) : (
        <Shirt size={48} className="text-slate-700" />
      )}
      {!pjsk && head && has(head) && (
        <figure className="absolute bottom-3 right-3 w-16 overflow-hidden rounded-md ring-1 ring-white/20">
          <img src={thumbUrl(head)} alt="" className="aspect-[3/4] w-full object-cover object-top" />
          <figcaption className="bg-black/70 py-0.5 text-center text-[9px] text-slate-300">head & hair</figcaption>
        </figure>
      )}
    </div>
  );
}

/**
 * The picker's preview (costumePreview.ts): the picked costume standing in her character's poses, on a soft
 * glow of the shown character's colour. Drag to turn her.
 */
function CostumePreviewPane({ stage, worn, tint, children }: {
  stage: PreviewSource;
  worn: string;
  tint: string | undefined;
  /** Drawn over the pane (a stand-in's card). */
  children?: React.ReactNode;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<CostumePreview | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  useEffect(() => {
    const preview = new CostumePreview(boxRef.current!, stage);
    preview.onStatus = setStatus;
    previewRef.current = preview;
    return () => {
      preview.dispose();
      previewRef.current = null;
    };
  }, [stage]);
  useEffect(() => {
    void previewRef.current?.show(worn);
  }, [worn, stage]);
  useEffect(() => previewRef.current?.setTint(tint), [tint, stage]);
  return (
    <div className={`${PREVIEW_PANE} overflow-hidden border-slate-800`}>
      <div ref={boxRef} className="absolute inset-0" />
      {status !== "ready" && (
        <div className="pointer-events-none absolute inset-x-0 top-3 flex justify-center">
          <span className="flex items-center gap-1.5 rounded-full bg-slate-950/80 px-2.5 py-1 text-[11px] text-slate-300">
            {status === "loading" ? <><Loader2 size={12} className="animate-spin" /> Loading costume…</> : "Couldn't load this costume"}
          </span>
        </div>
      )}
      <div className="pointer-events-none absolute bottom-2 right-3 text-[10px] text-slate-500">{isTouch() ? "Swipe" : "Drag"} to turn</div>
      {children}
    </div>
  );
}
