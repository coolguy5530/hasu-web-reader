import { useEffect, useState } from "react";
import { dataUrl } from "../remoteAssets";
import { uiLang, useUiLang } from "./lang";

/**
 * The lives' names in English (public/data/live_names_en.json: machine translation, credited there and in the credits;
 * docs/data-not-from-the-dump.md), keyed by the game's Japanese name. Fetched once, the first time a page shows a name
 * in English.
 */
let names: Record<string, string> | null = null;
let loading: Promise<Record<string, string>> | null = null;
const waiting = new Set<() => void>();

function load(): Promise<Record<string, string>> {
  loading ??= fetch(dataUrl("live_names_en.json"))
    .then((r) => (r.ok ? (r.json() as Promise<{ names: Record<string, string> }>) : { names: {} }))
    .then((j) => (names = j.names))
    .catch(() => (names = {}))
    .finally(() => waiting.forEach((f) => f()));
  return loading;
}

/** Fetch the English names (once; resolves at once when they're in). loadLiveIndex waits for them in English, so the
 * lists it feeds come up in English from the start. */
export const loadLiveNames = (): Promise<Record<string, string>> => (names ? Promise.resolve(names) : load());

/** A live's name in the UI language, now: English where there's a translation (once fetched), else the game's own. */
export function liveName(name: string): string {
  return uiLang() === "en" ? (names?.[name] ?? name) : name;
}

/** liveName, for a component: it draws again when the language changes or the English names arrive. */
export function useLiveName(): (name: string) => string {
  const lang = useUiLang();
  const [, bump] = useState(0);
  useEffect(() => {
    if (lang !== "en" || names) return;
    const f = () => bump((n) => n + 1);
    waiting.add(f);
    void load();
    return () => void waiting.delete(f);
  }, [lang]);
  return liveName;
}

/** Whether a name shown is the game's Japanese (to mark it lang="ja"). */
export const isJapanese = (s: string) => /[぀-ヿ㐀-鿿＀-￯]/.test(s);
