/** Each member's colour (skeletons, plain look, minimap, the Fes×LIVE browser's filter). */
export const MEMBER_COLORS: Record<number, string> = {
  1021: "#68be8d", 1022: "#ba2636", 1023: "#e5a1c3",
  1031: "#f8b500", 1032: "#5383c3", 1033: "#e7609e",
  1041: "#a2d7dd", 1042: "#fad764", 1043: "#9d8de2",
  1051: "#1ebecd", 1052: "#f08a5d",
  // the 106th term, by their costumes' character ids (9012 = masterdata 1054, 9013 = 1055); the masterdata has
  // only a placeholder grey, these are the official site's member icons' (its Izumi icon is 1051's colour exactly)
  9012: "#ff9300", 9013: "#cfed7d",
  // Sachi (costumes filed under NPC 9007) is masterdata character 1011, Ogami Sachi, with this colour; Hiromi (9011)
  // is only a sub-character, with none: she takes the grey fallbacks
  9007: "#77805e",
};

/** Each member's name in English (the Fes×LIVE browser, the cast editor). */
export const MEMBER_NAMES_EN: Record<number, string> = {
  1021: "Kozue", 1022: "Tsuzuri", 1023: "Megumi", 1031: "Kaho", 1032: "Sayaka", 1033: "Rurino",
  1041: "Ginko", 1042: "Kosuzu", 1043: "Hime", 1051: "Izumi", 1052: "Ceras",
};

/**
 * Everyone the cast editor can put on stage: the members, then the 106th term, who joined after the last
 * recorded live (one costume each, the winter uniform, filed under NPC ids: 9012 Maika, 9013 Aoi), and two story
 * characters with 3D costumes: Sachi (9007, six) and Hiromi (9011, one).
 */
export const CAST_NAMES_EN: Record<number, string> = { ...MEMBER_NAMES_EN, 9012: "Maika", 9013: "Aoi", 9007: "Sachi", 9011: "Hiromi" };

/** The cast editor's order (CAST_NAMES_EN's keys would sort numerically, putting Sachi and Hiromi before the 106th term). */
export const CAST_ORDER: number[] = [...Object.keys(MEMBER_NAMES_EN).map(Number), 9012, 9013, 9007, 9011];
