import { RadioRow, SectionLabel } from "../components/GamePopup";
import type { LimitedType } from "./catalog";
import { LIMITED } from "./listState";
import { PAGE_TEXT } from "./CardPage";
import { APS, LIST_TEXT, RARITIES, SOURCES, type Filters } from "./cardList";
import { STRINGS, type Lang } from "./strings";

/** The card lists' filter popup body (the game's FilterList*: rarity, style, mood, skill AP, limited type; plus how a
 * card was given out, and on cards.html "pulled"), shared by cards.html and collection.html. */
export function CardFilterRows({ draft, setDraft, lang, showOwn = false }: { draft: Filters; setDraft: (f: Filters) => void; lang: Lang; showOwn?: boolean }) {
  const t = LIST_TEXT[lang];
  const s = STRINGS[lang];
  return (
    <>
      <SectionLabel>{t.cardSection}</SectionLabel>
      <RadioRow label={t.rarity} value={draft.rarity} onChange={(rarity) => setDraft({ ...draft, rarity })} options={["", ...RARITIES].map((v) => ({ value: v, label: v || t.any }))} />
      <RadioRow label={t.style} value={draft.style} onChange={(style) => setDraft({ ...draft, style })} options={[0, 1, 2, 3, 4].map((v) => ({ value: v, label: v ? PAGE_TEXT[lang].styles[v] : t.any }))} />
      <RadioRow label={t.mood} value={draft.mood} onChange={(mood) => setDraft({ ...draft, mood })} options={[0, 1, 2, 3].map((v) => ({ value: v, label: v ? PAGE_TEXT[lang].moods[v] : t.any }))} />
      <RadioRow label={t.ap} value={draft.ap} onChange={(ap) => setDraft({ ...draft, ap })} options={APS.map((v) => ({ value: v, label: v ? (v === 8 ? "8+" : String(v)) : t.any }))} />
      <RadioRow
        label={t.limited}
        value={draft.limited}
        onChange={(limited) => setDraft({ ...draft, limited })}
        options={(["", ...LIMITED, "gp"] as (LimitedType | "")[]).map((v) => ({ value: v, label: v ? s.limiteds[v] : t.any }))}
      />
      <SectionLabel>{t.obtainSection}</SectionLabel>
      <RadioRow label={t.source} value={draft.source} onChange={(source) => setDraft({ ...draft, source })} options={SOURCES.map((v) => ({ value: v, label: t.sources[v] }))} />
      {showOwn && <RadioRow label={t.own} value={draft.own ? 1 : 0} onChange={(v) => setDraft({ ...draft, own: v === 1 })} options={[{ value: 0, label: t.any }, { value: 1, label: t.owned }]} />}
    </>
  );
}
