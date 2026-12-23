/**
 * Character ids in letter order: a = 1021 Kozue … k = 1052 Ceras, l = 9012 Maika, m = 9013 Aoi, n = 9007 Sachi,
 * o = 9011 Hiromi. Written out
 * (not CAST_NAMES_EN's keys, which sort numerically) so a new character can only be appended: shared links
 * keep their letters. Its own module, with no imports, so the front page can write a member's link without loading
 * the wardrobe (wardrobe.ts re-exports these, and the costume codes below).
 */
export const LETTERS = [1021, 1022, 1023, 1031, 1032, 1033, 1041, 1042, 1043, 1051, 1052, 9012, 9013, 9007, 9011];
/** A character's letter (a Kozue … o Hiromi), as the `cast` codes write her, and back. */
export const letterOf = (cid: number) => (LETTERS.indexOf(cid) >= 0 ? String.fromCharCode(97 + LETTERS.indexOf(cid)) : null);
export const cidOf = (letter: string) => LETTERS[letter.charCodeAt(0) - 97];

const COSTUME = "3d_costume_";
const CODE_RE = new RegExp(`^(\\d)(\\d\\d)([a-${String.fromCharCode(96 + LETTERS.length)}])(\\d{1,2})$`);

/**
 * A costume id's URL code (wardrobe.ts has the format): the series' first and last two digits, the character's letter
 * and the variant, 3d_costume_3019104101 -> 319g1; any other id whole after "!". Here, with the letters, so the front
 * page can link an outfit without loading the wardrobe.
 */
export function costumeCode(costume: string): string {
  const d = costume.slice(COSTUME.length);
  const letter = letterOf(Number(d.slice(4, 8)));
  return d[1] === "0" && letter ? `${d[0]}${d.slice(2, 4)}${letter}${Number(d.slice(8))}` : `!${d}`;
}

/** The character a costume belongs to: `3d_costume_<series 4><character 4><variant 2>` (wardrobe.ts re-exports it). */
export function characterOf(costume: string): number {
  return Number(costume.slice(COSTUME.length + 4, COSTUME.length + 8));
}

/** The costume id of a URL code, or null if it isn't one. */
export function costumeFromCode(code: string): string | null {
  const m = CODE_RE.exec(code);
  if (m) return `${COSTUME}${m[1]}0${m[2]}${cidOf(m[3])}${m[4].padStart(2, "0")}`;
  const whole = /^!(\d{10})$/.exec(code);
  return whole ? COSTUME + whole[1] : null;
}
