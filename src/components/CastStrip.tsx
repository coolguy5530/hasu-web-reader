import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { RotateCcw, Shirt, X } from "lucide-react";
import type { PjskModelEntry } from "../engine/castSwap/castSwap";
import { castCharacter, loadPjskCatalog, resetCast, useCastState, type CastState } from "../castSwapStore";
import { CostumePickerDialog, MemberIcon, costumeName, thumbUrl, useCostumeCatalog } from "../live/CastEditor";
import { CAST_NAMES_EN } from "../live/memberColors";
import { MemberBadge } from "./MemberBadge";
import { characterOf, type CostumeCatalog } from "../live/wardrobe";
import type { DialogueTurn, ScenarioData } from "../types/scenario";
import { useStoryPreviewSource } from "../storyPreview";

/**
 * The story reader's cast editor: who plays each character in this part, the choreo viewer's costume picker
 * (CastEditor.tsx) for any member's costume or a Project SEKAI stand-in (castSwapStore.ts), and the X-Ray-style
 * strip it opens from (after Prime Video's X-Ray: who's in the scene, over the picture's side, in full screen too).
 */

/** A character of this part, as the cast editor lists her. */
export interface PartCharacter {
  characterId: number;
  name: string;
  /** The costumes the script dresses her in, in the order she wears them. */
  costumes: string[];
}

/** Everyone in a part, in order of first appearance, with the costumes the script gives her. */
export function partCharacters(scenario: ScenarioData | null): PartCharacter[] {
  const seen = new Map<number, PartCharacter>();
  for (const turn of scenario?.turns ?? []) {
    for (const c of Object.values(turn.stateBefore.characters)) {
      if (!c.characterId) continue;
      const entry = seen.get(c.characterId) ?? { characterId: c.characterId, name: c.nameEn || c.name, costumes: [] };
      if (!entry.costumes.includes(c.costumeId)) entry.costumes.push(c.costumeId);
      seen.set(c.characterId, entry);
    }
  }
  return [...seen.values()];
}

/** The PJSK models, once loaded (empty until then or without any). */
function usePjskModels(): PjskModelEntry[] {
  const [models, setModels] = useState<PjskModelEntry[]>([]);
  useEffect(() => {
    let live = true;
    loadPjskCatalog().then((m) => live && setModels(m));
    return () => {
      live = false;
    };
  }, []);
  return models;
}

/** What she's cast as, for her row: the picture, the name to show and a line under it. */
function castLook(c: PartCharacter, costumeNow: string, s: CastState, models: PjskModelEntry[], catalog: CostumeCatalog | null) {
  const pjsk = s.cast[String(c.characterId)];
  if (pjsk) {
    return { pjsk: true, thumb: null, who: models.find((m) => m.id === pjsk)?.name ?? pjsk, detail: "Project SEKAI", changed: true };
  }
  const o = s.wardrobe[String(c.characterId)];
  const outfit = o?.costume ?? costumeNow;
  const face = characterOf(o?.head ?? outfit);
  const entry = catalog?.costumes.find((x) => x.id === outfit);
  // the headshot is cropped from the picture of the costume whose head she shows
  const pictured = o?.head ? catalog?.costumes.find((x) => x.id === o.head) : entry;
  const other = face !== c.characterId && CAST_NAMES_EN[face];
  return {
    pjsk: false,
    thumb: pictured?.thumb ? thumbUrl(pictured.id) : null,
    who: other || c.name,
    detail: [entry && catalog ? costumeName(entry, catalog).name : null, o?.head && "another head & hair"].filter(Boolean).join(" · "),
    changed: !!o,
  };
}

/** The picker for one story character, wearing what it confirms (castCharacter). */
export function StoryCastPicker({ character, catalog, models, onClose }: {
  character: PartCharacter;
  catalog: CostumeCatalog | null;
  models: PjskModelEntry[];
  onClose: () => void;
}) {
  const s = useCastState();
  const id = character.characterId;
  // poses her in 3D on the stage's renderer (storyPreview.ts); her costume's picture without a stage
  const preview = useStoryPreviewSource();
  // on the page, over the reader's sticky header (the stage is a stacking context of its own), or in the full-screen
  // element, the only thing shown then; above the CSS full screen's stage (z-1000) too
  return createPortal(
    <div className="relative z-[1100]">
      <CostumePickerDialog
        slot={id}
        name={character.name}
        override={s.wardrobe[String(id)]}
        members={[{ characterId: id, name: character.name }]}
        recorded={character.costumes}
        liveId=""
        catalog={catalog}
        stage={preview}
        story
        pjsk={{ models, current: s.cast[String(id)] ?? null, onWear: (m) => castCharacter(id, { pjsk: m }) }}
        onChange={(o) => castCharacter(id, { outfit: { costume: o.costume, head: o.head } })}
        onClose={onClose}
      />
    </div>,
    document.fullscreenElement ?? document.body
  );
}

/**
 * The X-Ray strip: down the left of the picture, on a shade that fades into it (no panel), the characters on screen
 * in this line with their costume pictures, then the rest of the part's cast. A tap opens the costume picker for her.
 */
export function CastStrip({ scenario, turn, onClose, onPickerChange }: {
  scenario: ScenarioData;
  turn: DialogueTurn;
  onClose: () => void;
  /** The picker opened or closed (the reader leaves the keys to it while it's open). */
  onPickerChange: (open: boolean) => void;
}) {
  const s = useCastState();
  const catalog = useCostumeCatalog(true);
  const models = usePjskModels();
  const everyone = useMemo(() => partCharacters(scenario), [scenario]);
  const [picking, setPicking] = useState<PartCharacter | null>(null);
  useEffect(() => onPickerChange(picking !== null), [picking, onPickerChange]);
  useEffect(() => () => onPickerChange(false), [onPickerChange]);

  const shown = Object.values(turn.stateBefore.characters).filter((c) => c.visible && c.characterId);
  const onScreen = everyone.filter((c) => shown.some((x) => x.characterId === c.characterId));
  const rest = everyone.filter((c) => !onScreen.includes(c));
  const costumeNow = (c: PartCharacter) => shown.find((x) => x.characterId === c.characterId)?.costumeId ?? c.costumes[0];
  const anyCast = Object.keys(s.cast).length + Object.keys(s.wardrobe).length > 0;

  const row = (c: PartCharacter, dim: boolean) => {
    const look = castLook(c, costumeNow(c), s, models, catalog);
    return (
      <li key={c.characterId}>
        <button
          type="button"
          onClick={() => setPicking(c)}
          className={`group flex w-full items-center gap-2.5 rounded-lg p-1 text-left transition hover:bg-white/10 focus-visible:bg-white/10 ${dim ? "opacity-60 hover:opacity-100" : ""}`}
          title={`Change who plays ${c.name}`}
        >
          <span
            className="relative aspect-[3/4] w-10 shrink-0 overflow-hidden rounded-md bg-slate-800/70 ring-1 ring-white/20 sm:w-12"
            style={look.pjsk ? { background: "linear-gradient(160deg, #7dd3fc66, #f0abfc44 60%, transparent)" } : undefined}
          >
            {look.thumb ? (
              // a headshot, as X-Ray shows the actors: the thumbnail's head and shoulders (its top ~40%: a full figure on 3:4)
              <img src={look.thumb} alt="" loading="lazy" className="h-full w-full origin-[50%_6.5%] scale-[2.6] object-cover transition duration-200 group-hover:scale-[2.75]" />
            ) : (
              <span className="flex h-full items-center justify-center text-white/40"><Shirt size={16} /></span>
            )}
            {look.changed && <span className="absolute right-0.5 top-0.5 h-2 w-2 rounded-full bg-action-gradient ring-2 ring-black/70" title="Re-cast" />}
          </span>
          <span className="min-w-0 flex-1 [text-shadow:0_1px_3px_rgba(0,0,0,0.9)]">
            <span className="flex items-center gap-1.5 truncate text-[13px] font-semibold text-white sm:text-sm">
              <MemberBadge characterId={c.characterId} decorative />
              <span className="truncate">{look.who}</span>
            </span>
            <span className="block truncate text-[11px] text-white/70 sm:text-xs">
              {look.who !== c.name ? `as ${c.name}` : look.detail || " "}
            </span>
          </span>
        </button>
      </li>
    );
  };

  return (
    <>
      <div
        role="region"
        aria-label="Cast"
        onClick={(e) => e.stopPropagation()}
        // the picture's left side, on a shade that fades into it: no panel, so the scene stays in view
        className="cast-strip absolute inset-y-0 left-0 z-[29] flex w-[min(17rem,60%)] flex-col bg-gradient-to-r from-black/80 via-black/45 to-transparent pb-2 pl-3 pr-8 pt-[3.25rem] sm:pb-3 sm:pt-16"
      >
        <div className="mb-1.5 flex items-center gap-2 pr-1">
          <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-white/80">In this scene</span>
          {anyCast && (
            <button type="button" onClick={resetCast} className="ml-auto rounded-full p-1 text-white/70 hover:bg-white/10 hover:text-white" aria-label="Everyone as in the story" title="Everyone as in the story">
              <RotateCcw size={13} />
            </button>
          )}
          <button type="button" onClick={onClose} className={`${anyCast ? "" : "ml-auto "}rounded-full p-1 text-white/70 hover:bg-white/10 hover:text-white`} aria-label="Close the cast list" title="Close (X)">
            <X size={14} />
          </button>
        </div>
        <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto overscroll-contain [scrollbar-width:none]">
          {onScreen.length === 0 && <li className="px-1 py-2 text-xs text-white/60">Nobody on screen in this line.</li>}
          {onScreen.map((c) => row(c, false))}
          {rest.length > 0 && (
            <li className="px-1 pb-0.5 pt-2.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-white/55">Also in this part</li>
          )}
          {rest.map((c) => row(c, true))}
        </ul>
      </div>
      {picking && <StoryCastPicker character={picking} catalog={catalog} models={models} onClose={() => setPicking(null)} />}
    </>
  );
}

/** The settings' cast section: each character of the part, her look, and the picker. */
export function CastPanel({ scenario, onPickerChange }: {
  scenario: ScenarioData | null;
  /** The picker opened or closed (the reader leaves the keys to it while it's open). */
  onPickerChange: (open: boolean) => void;
}) {
  const s = useCastState();
  const everyone = useMemo(() => partCharacters(scenario), [scenario]);
  const [picking, setPicking] = useState<PartCharacter | null>(null);
  useEffect(() => onPickerChange(picking !== null), [picking, onPickerChange]);
  useEffect(() => () => onPickerChange(false), [onPickerChange]);
  const catalog = useCostumeCatalog(everyone.length > 0);
  const models = usePjskModels();
  if (!everyone.length) return null;
  const anyCast = Object.keys(s.cast).length + Object.keys(s.wardrobe).length > 0;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3">
        <span className="text-slate-400">Cast</span>
        <span className="text-xs text-slate-500">any member's costume, or a Project SEKAI character (X on the stage)</span>
        {anyCast && (
          <button type="button" onClick={resetCast} className="ml-auto text-xs text-slate-400 hover:text-white">
            Reset cast
          </button>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {everyone.map((c) => {
          const look = castLook(c, c.costumes[0], s, models, catalog);
          return (
            <button
              key={c.characterId}
              type="button"
              onClick={() => setPicking(c)}
              className={`flex items-center gap-2 rounded-full py-1 pl-1 pr-3 ring-1 transition ${look.changed ? "bg-action/10 ring-action/60" : "bg-[#111b2a] ring-slate-700/80 hover:ring-slate-500"}`}
              title={`Change who plays ${c.name}`}
            >
              {CAST_NAMES_EN[c.characterId] ? (
                <MemberIcon cid={c.characterId} size={22} />
              ) : (
                <span className="m-1 h-3.5 w-3.5 rounded-full bg-slate-500" />
              )}
              <span className="text-slate-100">{c.name}</span>
              {look.changed && <span className="text-xs text-action/80">{look.who !== c.name ? `as ${look.who}` : look.detail}</span>}
            </button>
          );
        })}
      </div>
      {picking && <StoryCastPicker character={picking} catalog={catalog} models={models} onClose={() => setPicking(null)} />}
    </div>
  );
}
