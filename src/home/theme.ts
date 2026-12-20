import { useCallback, useState } from "react";

/**
 * The front page's light mode (docs/ui.md "Light mode"): the game's own light UI colours, which the page's colour tokens
 * take under data-theme="light" on its <html> (src/index.css). Dark stays the default and every other page's look. The
 * choice is kept in localStorage; index.html's inline script reads it and sets the attribute before the first paint
 * (only on the front page: not with a reader link or the credits, the same test as src/main.tsx), so the page doesn't
 * flash dark. Keep THEME_KEY and the colours below in step with that script.
 */
export const THEME_KEY = "home:theme";
/** The browser's bar (theme-color) in each mode: the page's `ink`. */
const BAR = { dark: "#0b0e14", light: "#f7f8f8" };

const isLight = () => document.documentElement.dataset.theme === "light";

export function useHomeTheme(): [boolean, () => void] {
  const [light, setLight] = useState(isLight);
  const toggle = useCallback(() => {
    const next = !isLight();
    const root = document.documentElement;
    if (next) root.dataset.theme = "light";
    else delete root.dataset.theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", next ? BAR.light : BAR.dark);
    try {
      if (next) localStorage.setItem(THEME_KEY, "light");
      else localStorage.removeItem(THEME_KEY);
    } catch {
      // storage blocked: the choice lasts for this visit
    }
    setLight(next);
  }, []);
  return [light, toggle];
}
