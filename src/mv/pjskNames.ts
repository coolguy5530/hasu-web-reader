/**
 * Project SEKAI's characters by game character id, as its EN master data's gameCharacters names them (given name;
 * MEIKO and KAITO have no other): the vocal list's names for an mv.json packaged before its vocals carried `singers`
 * and `caption` (2026-12-20).
 */
export const PJSK_NAMES: Record<number, string> = {
  1: "Ichika", 2: "Saki", 3: "Honami", 4: "Shiho",
  5: "Minori", 6: "Haruka", 7: "Airi", 8: "Shizuku",
  9: "Kohane", 10: "An", 11: "Akito", 12: "Toya",
  13: "Tsukasa", 14: "Emu", 15: "Nene", 16: "Rui",
  17: "Kanade", 18: "Mafuyu", 19: "Ena", 20: "Mizuki",
  21: "Miku", 22: "Rin", 23: "Len", 24: "Luka", 25: "MEIKO", 26: "KAITO",
};

/** The game's music vocal types (musicVocals.musicVocalType), as its song select labels them. */
const VOCAL_TYPES: Record<string, string> = {
  original_song: "Original",
  sekai: "SEKAI",
  virtual_singer: "VIRTUAL SINGER",
  another_vocal: "Another vocal",
  april_fool_2022: "April Fools' 2022",
};

export const vocalTypeLabel = (type: string) => VOCAL_TYPES[type] ?? type.replace(/_/g, " ");
export const vocalSingers = (characters: number[]) => characters.map((c) => PJSK_NAMES[c] ?? `#${c}`).join(", ");
