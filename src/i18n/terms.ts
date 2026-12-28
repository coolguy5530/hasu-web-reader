import { uiLang, useUiLang } from "./lang";

/**
 * The school years the game counts its story by (102期, 103期 …: the club's generations) in the UI language: in English
 * "102nd Term", as the site's English names them elsewhere (the live names, src/i18n/liveNames.ts).
 */
export function termLabel(jp: string): string {
  if (uiLang() !== "en") return jp;
  return jp.replace(/(\d+)期/g, (_m, n: string) => `${n}${ordinal(Number(n))} Term`);
}

function ordinal(n: number): string {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  return teen ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th";
}

/** termLabel, for a component: it draws again when the language changes. */
export function useTermLabel(): (jp: string) => string {
  useUiLang();
  return termLabel;
}
