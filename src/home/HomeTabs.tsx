import { useCallback, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { assetUrl } from "../remoteAssets";

/**
 * The front page's tabs (beta): Lives, Story, 3D Viewer, Gacha and Project SEKAI, each switching the page below to its
 * section. The bar is laid out as the game's CommonTabButton strip on its ARCHIVES screen (level28's TabButtons): a foot
 * line under every tab, the chosen tab's in the game's tab blue (ui_common_tab_base_on, #7cb5fd), a line between tabs 100 of
 * the tab's 140 units tall, and each tab a line icon over a Poppins label, in the game's #65defc -> #938aff gradient when
 * chosen, as that screen's ui_idolmeet_tab_icon_*. The game's bar is white; this one takes the page's dark tokens (the
 * user, 2026-12-20, as with the Story row), the unchosen tabs in `muted` where the game's _gray twins are #9cacb4. The
 * icons are the game's own (scripts/export_home_tabs_ui.py).
 */

const UI = "/assets/live/ui/home";
const ALL_TABS = [
  { id: "lives", label: "Lives" },
  { id: "story", label: "Story" },
  // the character viewer (characters.html); the id stays "characters" so ?tab=characters links (and the icon) keep working
  { id: "characters", label: "3D Viewer" },
  { id: "gacha", label: "Gacha" },
  // Project SEKAI's MVs (the MV player, live.html?mv=); short so five fit across a 360 px phone
  { id: "sekai", label: "SEKAI", name: "Project SEKAI MVs" },
] as const;
export type HomeTab = (typeof ALL_TABS)[number]["id"];
/** The character viewer, the gacha and the MV player are on the beta only (docs/beta.md), and so are their tabs */
const HOME_TABS: readonly (typeof ALL_TABS)[number][] = __BETA__ ? ALL_TABS : ALL_TABS.filter((t) => t.id === "lives" || t.id === "story");

const isTab = (v: string | null): v is HomeTab => HOME_TABS.some((t) => t.id === v);

/**
 * The open tab, kept in the address (`?tab=`) so a shared link or a reload opens it; replaced, not pushed, so Back leaves
 * the page rather than stepping back through the tabs. Without `?tab=`: Lives, also for someone part-way through a part
 * (the user, 2026-12-20; Continue reading is on the Story tab).
 */
export function useHomeTab(): [HomeTab, (t: HomeTab) => void] {
  const [tab, setTabState] = useState<HomeTab>(() => {
    const asked = new URLSearchParams(location.search).get("tab");
    return isTab(asked) ? asked : "lives";
  });
  const setTab = useCallback((t: HomeTab) => {
    setTabState(t);
    const url = new URL(location.href);
    url.searchParams.set("tab", t);
    history.replaceState(history.state, "", url);
  }, []);
  return [tab, setTab];
}

export const tabId = (t: HomeTab) => `home-tab-${t}`;
export const panelId = (t: HomeTab) => `home-panel-${t}`;

export function HomeTabs({ tab, onChange, className, style }: { tab: HomeTab; onChange: (t: HomeTab) => void; className?: string; style?: CSSProperties }) {
  const list = useRef<HTMLDivElement>(null);
  // the arrow keys, Home and End move between the tabs and open the one they land on (WAI-ARIA tabs, automatic activation)
  const onKeyDown = (e: KeyboardEvent) => {
    const i = HOME_TABS.findIndex((t) => t.id === tab);
    const n = HOME_TABS.length;
    const to = { ArrowRight: (i + 1) % n, ArrowLeft: (i - 1 + n) % n, Home: 0, End: n - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    onChange(HOME_TABS[to].id);
    list.current?.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus();
  };
  return (
    // the bar across the screen, stuck to the top as the page scrolls (under a notch too), its foot line running on past
    // the tabs to the screen's edges
    <div
      className={`sticky top-0 z-30 border-b-2 border-line bg-ink/90 pt-[env(safe-area-inset-top)] backdrop-blur-md ${className ?? ""}`}
      style={style}
    >
      <div ref={list} role="tablist" aria-label="Sections" onKeyDown={onKeyDown} className="mx-auto flex max-w-5xl md:px-6">
        {HOME_TABS.map((t, i) => {
          const on = t.id === tab;
          const icon = assetUrl(`${UI}/tab_icon_${t.id}.png`);
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={tabId(t.id)}
              aria-selected={on}
              // only the open tab's panel is mounted
              aria-controls={on ? panelId(t.id) : undefined}
              aria-label={"name" in t ? t.name : undefined}
              tabIndex={on ? 0 : -1}
              onClick={() => onChange(t.id)}
              className="relative flex h-14 min-w-0 flex-1 flex-col items-center justify-center gap-1 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-game-accent"
            >
              {on ? (
                <img src={icon} alt="" draggable={false} className="h-[22px] w-7 object-contain" />
              ) : (
                // the _gray twin: the same icon's shape, here in `muted`
                <span
                  aria-hidden
                  className="h-[22px] w-7 bg-muted"
                  style={{ mask: `url(${icon}) center / contain no-repeat`, WebkitMask: `url(${icon}) center / contain no-repeat` }}
                />
              )}
              <span
                className={`font-poppins text-[10px] font-medium uppercase leading-none tracking-[0.02em] ${on ? "bg-game-grad bg-clip-text text-transparent" : "text-muted"}`}
              >
                {t.label}
              </span>
              {i < HOME_TABS.length - 1 && (
                // the line between two tabs, 100 of the tab's 140 units, centred
                <span aria-hidden className="absolute right-0 top-[14.3%] h-[71.4%] w-px bg-line" />
              )}
              {/* the chosen tab's foot, over the bar's */}
              {on && <span aria-hidden className="absolute inset-x-0 -bottom-0.5 h-0.5 bg-game-tab" />}
            </button>
          );
        })}
      </div>
    </div>
  );
}
