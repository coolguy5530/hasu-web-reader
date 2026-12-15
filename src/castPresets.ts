/**
 * Fixed one-to-one PJSK casts (Hasu character id -> PJSK model id in `pjsk/models.json`), so every
 * part uses the same stand-ins. Plain data with no imports: the reader's cast panel
 * (castSwapStore.ts) and the batch renderer (scripts/pjsk_series.ts) both read it.
 *
 * The stand-ins stand at Project Sekai heights (castSwap.ts): at the replaced character's hip height the
 * PJSK head sat ~19 cm low (its torso is shorter), under the story cameras' framing; at the game's own
 * scale the head lands near where the Hasu head was (checked across 10300101).
 */
export interface CastPreset {
  name: string;
  cast: Record<string, string>;
}

export const CAST_PRESETS: CastPreset[] = [
  {
    name: "Hasu × Project Sekai",
    cast: {
      "1031": "05minori", // Kaho
      "1032": "06haruka", // Sayaka
      "1023": "07airi", // Megumi
      "1021": "08shizuku", // Kozue
      "1033": "14emu", // Rurino
      "1022": "17kanade", // Tsuzuri
      "1043": "15nene", // Hime
      "1041": "09kohane", // Ginko
      "1042": "02saki", // Kosuzu
      "1051": "18mafuyu", // Izumi
      "1052": "10an", // Ceras
      "1011": "25meiko", // Sachi
    },
  },
];
