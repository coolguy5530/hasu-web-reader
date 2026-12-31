import { dataUrl } from "../../remoteAssets";
import type { StageSet } from "../engine/data";
import { setEnglish } from "../english";
import type { GrandPrix, Library, StageGroup } from "../library";
import type { Lent } from "./decks";

/** The solo modes, by the game's names for them (its top's buttons: page/ModeMenu.tsx, which orders them as the game does) */
export const MODES = [
  { id: "standard", label: "Quest Live" },
  { id: "learning", label: "Learning Live" },
  { id: "dream", label: "Dream Live" },
  { id: "daily", label: "Daily Live" },
  { id: "grade", label: "Grade Quest" },
  { id: "challenge", label: "Grade Challenge" },
  // the personal Live Grand Prix (docs/grand-prix.md), as rehearsals until the Grand Prix service runs them
  { id: "grandprix", label: "Live Grand Prix" },
] as const;
export type Mode = (typeof MODES)[number]["id"];

const cache = new Map<string, Promise<unknown>>();
function json<T>(name: string): Promise<T> {
  let p = cache.get(name) as Promise<T> | undefined;
  if (!p) {
    p = fetch(dataUrl(`idol-stage/${name}.json`)).then((r) => {
      if (!r.ok) throw new Error(`${name}: ${r.status}`);
      return r.json() as Promise<T>;
    });
    // one that failed can be asked for again
    p.catch(() => cache.delete(name));
    cache.set(name, p);
  }
  return p;
}

export async function loadLibrary(): Promise<{ lib: Library; lent: Lent[] }> {
  const [cards, songs, sections, lent, english] = await Promise.all([
    json<Library["cards"]>("cards"), json<Library["songs"]>("songs"), json<Library["sections"]>("sections"), json<Lent[]>("rental"),
    // without the English the page still works, in Japanese
    json<Record<string, string>>("en").catch(() => ({})),
  ]);
  setEnglish(english);
  return { lib: { cards, songs, sections }, lent };
}
export const loadStages = (mode: Mode): Promise<StageGroup[]> =>
  mode === "grandprix" ? loadGrandPrix() : json<{ groups: StageGroup[] }>(`stages/${mode}`).then((d) => d.groups);

interface GrandPrixData { grandPrix: GrandPrix[]; dailyPoints: number[][]; sections: Library["sections"]["sections"]; lives: Library["sections"]["lives"] }
const joined = new WeakSet<object>();
/** The Grand Prix as groups of their twelve stages. Their sections and live stages are their file's own: put with the library's once
 *  (the same object loadLibrary has), the stages' section numbers moved past the library's */
async function loadGrandPrix(): Promise<StageGroup[]> {
  const [gp, sections] = await Promise.all([json<GrandPrixData>("grandprix"), json<Library["sections"]>("sections")]);
  if (!joined.has(gp)) {
    joined.add(gp);
    const at = sections.sections.length;
    sections.sections.push(...gp.sections);
    Object.assign(sections.lives, gp.lives);
    for (const g of gp.grandPrix) for (const s of g.series) for (const st of s.stages) st.sections = st.sections.map((i) => i + at);
  }
  return gp.grandPrix.map((g) => ({ id: g.id, name: g.name, term: g.term, grandPrix: g, stages: g.series.flatMap((s) => s.stages) }));
}
export const loadChart = (song: number) => json<StageSet["chart"]>(`chart/${song}`);
