import { useMemo } from "react";
import { uiLang, useUiLang } from "./lang";
import { lazyJson } from "./lazyJson";

/**
 * The character viewer's motion names in English (public/data/motion_names_en.json: machine translation, credited there;
 * docs/data-not-from-the-dump.md), keyed by the game's own description of the motion (3d/metadata/motions.json).
 * Fetched once, the first time the viewer shows a story motion in English.
 */
const file = lazyJson<{ names: Record<string, string> }>("motion_names_en.json", { names: {} });

/** A motion's name in the UI language, now: English where there's a translation (once fetched), else the game's own. */
export function motionName(description: string): string {
  return uiLang() === "en" ? (file.get()?.names[description] ?? description) : description;
}

/** motionName for a component, fetching the names while `want` in English. The function is a new one when the language
 * changes or the names arrive, so a memo that lists it recomputes. */
export function useMotionName(want = true): (description: string) => string {
  const en = useUiLang() === "en";
  const names = file.use(en && want)?.names;
  return useMemo(() => (d: string) => (en ? (names?.[d] ?? d) : d), [en, names]);
}
