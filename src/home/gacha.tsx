import { useEffect, useState } from "react";
import { assetUrl, dataUrl } from "../remoteAssets";
import { sharePath } from "../gacha/share";

/**
 * The game's gacha button as it was on this date in past years (#156, docs/gacha.md "The home menu's gacha button"):
 * the home menu's GachaButton showed one picture per period, launcher_<id> (the running gacha's title and a featured
 * card), from launcherbanners.tsv: of the rows running at the server time, the highest Id
 * (LauncherBannerImage.SetRecordOnTime). Here that rule runs on today's date and time of day (Japan time) in each year
 * the game was open (2024-01-20 to its close, 2026-06-30 12:00 JST), each picture opening its gacha in the simulator.
 */

interface LauncherJson {
  /** [id, image, start, end, gacha], UTC (scripts/build_gacha_catalog.py) */
  rows: [number, number, string, string, number][];
  titles: Record<string, string>;
}

const JST_MS = 9 * 3600e3;

/** The launcher the game showed at `t` (ms), or null: the running rows' highest Id. */
export function launcherAt(rows: LauncherJson["rows"], t: number): LauncherJson["rows"][number] | null {
  let best: LauncherJson["rows"][number] | null = null;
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

export function GachaOnThisDay({ base, linkClass, className }: { base: string; linkClass: string; className?: string }) {
  const [data, setData] = useState<LauncherJson | null>(null);
  useEffect(() => {
    let live = true;
    fetch(dataUrl("gacha_launcher.json"))
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => live && setData(d))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  const now = new Date();
  const shown = data
    ? sameMomentIn([2024, 2025, 2026], now)
        .filter(({ t }) => t < now.getTime())
        .map(({ year, t }) => ({ year, row: launcherAt(data.rows, t) }))
        .filter((x): x is { year: number; row: LauncherJson["rows"][number] } => !!x.row)
        .reverse()
    : [];
  return (
    <section className={className}>
      <h2 className="mb-3 text-lg font-medium">Gacha</h2>
      {shown.length > 0 && (
        <ul className="grid gap-x-8 gap-y-1 sm:grid-cols-2">
          {shown.map(({ year, row }) => {
            const title = data!.titles[String(row[4])] ?? "";
            return (
              <li key={year}>
                <a href={sharePath(base, row[4])} title={title} className="group block">
                  <span className="text-xs text-muted">This day in {year}</span>
                  {/* the 882 × 218 button with its 30 px glow on each side, as the game drew it */}
                  <img
                    src={assetUrl(`/assets/gacha/launcher/${row[1]}.webp`)}
                    alt={title}
                    width={942}
                    height={278}
                    loading="lazy"
                    className="-mx-[3.4%] block h-auto w-[106.8%] max-w-none transition group-hover:brightness-110"
                  />
                </a>
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex flex-wrap gap-x-5">
        <a href={`${base}gacha.html`} className={`inline-block py-2 text-sm ${linkClass}`}>
          Gacha simulator
        </a>
        <a href={`${base}cards.html`} className={`inline-block py-2 text-sm ${linkClass}`}>
          Every card
        </a>
      </div>
    </section>
  );
}
