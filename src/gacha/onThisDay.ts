import { useEffect, useState } from "react";
import { dataUrl } from "../remoteAssets";

/**
 * The game's gacha button as it was on this date in past years (#156, docs/gacha.md "The home menu's gacha button"):
 * the home menu's GachaButton showed one picture per period, launcher_<id> (the running gacha's title and a featured
 * card), from launcherbanners.tsv: of the rows running at the server time, the highest Id
 * (LauncherBannerImage.SetRecordOnTime). Here that rule runs on today's date and time of day (Japan time) in each year
 * the game was open (2024-01-20 to its close, 2026-06-30 12:00 JST). The gacha page's This day section and the front
 * page's menu share it.
 */

export interface LauncherJson {
  /** [id, image, start, end, gacha], UTC (scripts/build_gacha_catalog.py) */
  rows: [number, number, string, string, number][];
  titles: Record<string, string>;
}

export type LauncherRow = LauncherJson["rows"][number];

const JST_MS = 9 * 3600e3;

/** The launcher the game showed at `t` (ms), or null: the running rows' highest Id. */
export function launcherAt(rows: LauncherRow[], t: number): LauncherRow | null {
  let best: LauncherRow | null = null;
  for (const r of rows) if (Date.parse(r[2]) <= t && t <= Date.parse(r[3]) && (!best || r[0] > best[0])) best = r;
  return best;
}

/** This moment's Japan-time date and clock in each earlier year (none for 29 February in a year without one). */
export function sameMomentIn(years: number[], now: Date): { year: number; t: number }[] {
  const j = new Date(now.getTime() + JST_MS);
  const [m, d, rest] = [j.getUTCMonth(), j.getUTCDate(), j.getTime() % 86400e3];
  return years
    .map((year) => ({ year, day: new Date(Date.UTC(year, m, d)) }))
    .filter(({ day }) => day.getUTCDate() === d)
    .map(({ year, day }) => ({ year, t: day.getTime() + rest - JST_MS }));
}

/** The game's years, 2024-01-20 to 2026-06-30 */
const YEARS = [2024, 2025, 2026];

/** This moment in each earlier year the game was open, latest first, with the launcher it showed then. */
export function launchersOnThisDay(data: LauncherJson, now: Date): { year: number; row: LauncherRow }[] {
  return sameMomentIn(YEARS, now)
    .filter(({ t }) => t < now.getTime())
    .map(({ year, t }) => ({ year, row: launcherAt(data.rows, t) }))
    .filter((x): x is { year: number; row: LauncherRow } => !!x.row)
    .reverse();
}

let launcherJson: Promise<LauncherJson | null> | null = null;
/** gacha_launcher.json, fetched once for the page. */
export function loadLaunchers(): Promise<LauncherJson | null> {
  launcherJson ??= fetch(dataUrl("gacha_launcher.json"))
    .then((r) => (r.ok ? (r.json() as Promise<LauncherJson>) : Promise.reject(new Error(`HTTP ${r.status}`))))
    .catch(() => {
      // a failure isn't kept: the next call tries again
      launcherJson = null;
      return null;
    });
  return launcherJson;
}

/** gacha_launcher.json for a component: undefined while it loads, null where it didn't. */
export function useLaunchers(): LauncherJson | null | undefined {
  const [data, setData] = useState<LauncherJson | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void loadLaunchers().then((d) => live && setData(d));
    return () => {
      live = false;
    };
  }, []);
  return data;
}
