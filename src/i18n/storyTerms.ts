import { useEffect, useState } from "react";
import { dataUrl } from "../remoteAssets";
import { uiLang } from "./lang";

/**
 * English for the story's background names and Japanese BGM titles, as the reader shows them, and the lives' venues
 * (public/data/story_terms_en.json: machine translation, credited; docs/data-not-from-the-dump.md). Fetched once, the
 * first time a page asks.
 */
interface Terms {
  backgrounds: Record<string, string>;
  bgm: Record<string, string>;
  venues: Record<string, string>;
}
let terms: Terms | null = null;
let loading: Promise<Terms> | null = null;
const waiting = new Set<() => void>();

function load(): Promise<Terms> {
  loading ??= fetch(dataUrl("story_terms_en.json"))
    .then((r) => (r.ok ? (r.json() as Promise<Terms>) : { backgrounds: {}, bgm: {}, venues: {} }))
    .catch(() => ({ backgrounds: {}, bgm: {}, venues: {} }))
    .then((t) => (terms = t))
    .finally(() => waiting.forEach((f) => f()));
  return loading;
}

export interface StoryTerms {
  /** a background's English (the transcript's English column shows it in either UI language), else its Japanese */
  background: (jp: string) => string;
  /** a BGM title in the UI language */
  bgm: (jp: string) => string;
  /** a live's venue in the UI language */
  venue: (jp: string) => string;
}

/** The terms, for a component: it draws again once they're in. */
export function useStoryTerms(): StoryTerms {
  const [, bump] = useState(0);
  useEffect(() => {
    if (terms) return;
    const f = () => bump((n) => n + 1);
    waiting.add(f);
    void load();
    return () => void waiting.delete(f);
  }, []);
  const en = uiLang() === "en";
  return {
    background: (jp) => terms?.backgrounds[jp] ?? jp,
    bgm: (jp) => (en ? (terms?.bgm[jp] ?? jp) : jp),
    venue: (jp) => (en ? (terms?.venues[jp] ?? jp) : jp),
  };
}
