import { dataUrl } from "../../remoteAssets";
import type { StageSet } from "../engine/data";
import { setEnglish } from "../english";
import type { Library, StageGroup } from "../library";
import type { Lent } from "./decks";

/** The solo modes, in the order the game's スクールアイドルステージ menu has them */
export const MODES = [
  { id: "standard", label: "Standard" },
  { id: "learning", label: "Learning" },
  { id: "dream", label: "Dream" },
  { id: "daily", label: "Daily" },
  { id: "grade", label: "Grade" },
  { id: "challenge", label: "Grade Challenge" },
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
export const loadStages = (mode: Mode) => json<{ groups: StageGroup[] }>(`stages/${mode}`).then((d) => d.groups);
export const loadChart = (song: number) => json<StageSet["chart"]>(`chart/${song}`);
