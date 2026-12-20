/**
 * Character ids in letter order: a = 1021 Kozue … k = 1052 Ceras, l = 9012 Maika, m = 9013 Aoi, n = 9007 Sachi,
 * o = 9011 Hiromi. Written out
 * (not CAST_NAMES_EN's keys, which sort numerically) so a new character can only be appended: shared links
 * keep their letters. Its own module, with no imports, so the front page can write a member's link without loading
 * the wardrobe (wardrobe.ts re-exports these).
 */
export const LETTERS = [1021, 1022, 1023, 1031, 1032, 1033, 1041, 1042, 1043, 1051, 1052, 9012, 9013, 9007, 9011];
/** A character's letter (a Kozue … o Hiromi), as the `cast` codes write her, and back. */
export const letterOf = (cid: number) => (LETTERS.indexOf(cid) >= 0 ? String.fromCharCode(97 + LETTERS.indexOf(cid)) : null);
export const cidOf = (letter: string) => LETTERS[letter.charCodeAt(0) - 97];
