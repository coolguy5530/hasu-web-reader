import { uiLang, useUiLang } from "./lang";
import { lazyJson } from "./lazyJson";

/**
 * The lives' names in English (public/data/live_names_en.json: machine translation, credited there and in the credits;
 * docs/data-not-from-the-dump.md), keyed by the game's Japanese name. Fetched once, the first time a page shows a name
 * in English.
 */
const file = lazyJson<{ names: Record<string, string> }>("live_names_en.json", { names: {} });

/** Fetch the English names (once; resolves at once when they're in). loadLiveIndex waits for them in English, so the
 * lists it feeds come up in English from the start. */
export const loadLiveNames = (): Promise<Record<string, string>> => file.load().then((j) => j.names);

/** A live's name in the UI language, now: English where there's a translation (once fetched), else the game's own. */
export function liveName(name: string): string {
  return uiLang() === "en" ? (file.get()?.names[name] ?? name) : name;
}

/** liveName, for a component: it draws again when the language changes or the English names arrive. */
export function useLiveName(): (name: string) => string {
  file.use(useUiLang() === "en");
  return liveName;
}

/** Whether a name shown is the game's Japanese (to mark it lang="ja"). */
export const isJapanese = (s: string) => /[぀-ヿ㐀-鿿＀-￯]/.test(s);
