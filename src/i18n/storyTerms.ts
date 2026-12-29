import { useUiLang } from "./lang";
import { lazyJson } from "./lazyJson";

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
const file = lazyJson<Terms>("story_terms_en.json", { backgrounds: {}, bgm: {}, venues: {} });

export interface StoryTerms {
  /** a background's English (the transcript's English column shows it in either UI language), else its Japanese */
  background: (jp: string) => string;
  /** a BGM title in the UI language */
  bgm: (jp: string) => string;
  /** a live's venue in the UI language */
  venue: (jp: string) => string;
}

/** The terms, for a component: it draws again once they're in and when the language changes. */
export function useStoryTerms(): StoryTerms {
  const en = useUiLang() === "en";
  const terms = file.use();
  return {
    background: (jp) => terms?.backgrounds[jp] ?? jp,
    bgm: (jp) => (en ? (terms?.bgm[jp] ?? jp) : jp),
    venue: (jp) => (en ? (terms?.venues[jp] ?? jp) : jp),
  };
}
