import { useSyncExternalStore } from "react";

/**
 * The site's UI language (docs/standalone-app.md, phase 3: English by default, Japanese on request): the words of the
 * lists, menus and buttons, and whether a live's name shows in English. Story text and subtitles keep their own choice
 * (the reader's languages). Stored under the key the live list and the gacha page used for their EN / 日本語 switch, so
 * a choice made there carries over; until 2026-12-27 those defaulted to Japanese.
 */
export type UiLang = "en" | "ja";
const KEY = "live-browser:lang";

const subscribers = new Set<() => void>();
let current: UiLang = read();

function read(): UiLang {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(KEY) === "ja" ? "ja" : "en";
  } catch {
    return "en";
  }
}

export const uiLang = (): UiLang => current;

export function setUiLang(lang: UiLang): void {
  current = lang;
  try {
    localStorage.setItem(KEY, lang);
  } catch {
    // storage blocked or full: the choice lasts for this page
  }
  subscribers.forEach((f) => f());
}

function subscribe(f: () => void) {
  subscribers.add(f);
  return () => {
    subscribers.delete(f);
  };
}

if (typeof window !== "undefined") {
  // another tab of the site changed it
  window.addEventListener("storage", (e) => {
    if (e.key !== KEY) return;
    current = read();
    subscribers.forEach((f) => f());
  });
}

/** The UI language, kept current. */
export function useUiLang(): UiLang {
  return useSyncExternalStore(subscribe, uiLang, () => "en");
}
