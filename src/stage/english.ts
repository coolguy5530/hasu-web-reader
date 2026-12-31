/**
 * School Idol Stage's text in English (#528, docs/school-idol-stage.md, "English"): public/data/idol-stage/en.json, built from
 * the game's own Japanese by scripts/translate_stage_text.py and keyed by a hash of it, so anything the page or the live shows
 * is looked up by the Japanese it has. Loaded with the library (page/load.ts); until then, and for what it doesn't hold, the
 * Japanese stays.
 */

let table: Record<string, string> = {};

export function setEnglish(t: Record<string, string>): void {
  table = t;
}

/** FNV-1a (32 bits) over the UTF-16 code units, in base 36: key() in scripts/translate_stage_text.py */
function key(ja: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < ja.length; i++) h = Math.imul(h ^ ja.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(36);
}

/** The English of a text, a name or a screen's word the game shows in Japanese; undefined when there's none */
export const lookup = (ja: string): string | undefined => table[key(ja)];

/** The English of it, or the Japanese when there's none */
export const en = (ja: string): string => lookup(ja) ?? ja;

/** Whether a search's words are in the Japanese or its English */
export const matches = (ja: string, words: string): boolean => ja.toLowerCase().includes(words) || !!lookup(ja)?.toLowerCase().includes(words);
