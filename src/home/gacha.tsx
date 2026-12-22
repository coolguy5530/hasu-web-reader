import { assetUrl } from "../remoteAssets";
import { sharePath } from "../gacha/share";
import { launchersOnThisDay, useLaunchers } from "../gacha/onThisDay";

/** The game's gacha button as it was on this date in past years (src/gacha/onThisDay.ts), each picture opening its gacha in the simulator. */
export function GachaOnThisDay({ base, linkClass, className }: { base: string; linkClass: string; className?: string }) {
  const data = useLaunchers();
  const shown = data ? launchersOnThisDay(data, new Date()) : [];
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
