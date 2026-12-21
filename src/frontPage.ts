/**
 * What tells index.html's front page from its reader, and the front page's light mode, in one place: src/main.tsx and
 * src/home/theme.ts import these, and vite.config.ts writes them into index.html's inline theme script (`__HOME_THEME__`),
 * which runs before any module. No browser APIs here: vite.config.ts loads this file in Node.
 */

/** A reader link: any of these in the address opens the reader rather than the front page. */
export const READER_PARAMS = ["story", "script", "line", "menu", "resume", "cast"] as const;
/** Where the light-mode choice is kept (localStorage): "light", or nothing for dark. */
export const THEME_KEY = "home:theme";
/** The browser's bar (theme-color) in each mode: the page's `ink`. */
export const THEME_BAR = { dark: "#0b0e14", light: "#f7f8f8" } as const;
