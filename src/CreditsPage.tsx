import { ArrowLeft, ExternalLink } from "lucide-react";
import { CREDITS, FAN_DISCLAIMER, type Credit } from "./credits";
import { useSiteNav } from "./home/HomeNav";

/**
 * The credits page (`?credits=1`): everyone the site draws on, from src/credits.ts, grouped. Each group is a list like
 * the front page's concerts, not a grid of cards: the name and who made it, then what it gave this site, with a link
 * out (the whole row is the link) and the license where there is one. docs/ui.md, "Credits page".
 */
const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action";
/** A group's heading id ("Game data" → "credits-game-data"), for its section's aria-labelledby. */
const groupId = (title: string) => `credits-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;

export default function CreditsPage() {
  const nav = useSiteNav(null);
  return (
    <div className="min-h-screen bg-ink text-fg supports-[height:100dvh]:min-h-dvh">
      {nav.header}
      <header className="mx-auto max-w-3xl px-5 pb-8 pt-3 md:pt-6">
        {nav.wide ? (
          <a
            href={import.meta.env.BASE_URL}
            className={`-ml-2 inline-flex min-h-11 items-center gap-1.5 rounded-md px-2 text-sm text-muted hover:text-fg ${FOCUS}`}
          >
            <ArrowLeft size={15} aria-hidden="true" /> Home
          </a>
        ) : (
          nav.mobileMenuButton({
            size: 18,
            className: `-ml-2 inline-flex min-h-11 items-center gap-1.5 rounded-md px-2 text-sm text-muted hover:text-fg ${FOCUS}`,
            children: <span>Menu</span>,
          })
        )}
        <h1 className="mt-3 text-2xl font-medium tracking-tight md:text-3xl">Credits</h1>
        <p className="mt-1 text-sm text-muted">
          Hasunosora Archive · If <i>Link! Like! Love Live!</i> was so good, why isn’t there a <i>Link! Like! Love Live! 2</i>?
        </p>
      </header>

      <main className="mx-auto max-w-3xl space-y-10 px-5 pb-12">
        {CREDITS.map((group) => (
          <section key={group.title} aria-labelledby={groupId(group.title)}>
            <h2 id={groupId(group.title)} className="text-lg font-medium">
              {group.title}
            </h2>
            <p className="mt-0.5 text-sm text-muted">{group.blurb}</p>
            <ul className="mt-3 divide-y divide-line border-y border-line">
              {group.items.map((c) => (
                <li key={c.name}>
                  <CreditRow credit={c} />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </main>

      <footer className="mx-auto max-w-3xl border-t border-line px-5 py-5 text-xs leading-relaxed text-muted">{FAN_DISCLAIMER}</footer>
      {nav.menu}
    </div>
  );
}

/** One row: on a phone the name over what it gave; from sm up the name and its maker on the left, the rest beside. */
function CreditRow({ credit: c }: { credit: Credit }) {
  return (
    <div className="group relative grid gap-x-6 gap-y-1 py-3 sm:grid-cols-[13rem_minmax(0,1fr)]">
      <div className="min-w-0">
        {c.url ? (
          // the name's link covers the row, a little wider so its focus ring clears the text (after:, which carries the
          // ring); hovering it anywhere underlines the name. The license's link sits above it
          <a
            href={c.url}
            target="_blank"
            rel="noreferrer"
            className="font-medium leading-snug underline-offset-4 after:absolute after:inset-y-0 after:-inset-x-2 after:rounded-md hover:underline focus-visible:outline-none focus-visible:after:outline focus-visible:after:outline-2 focus-visible:after:outline-action"
          >
            {c.name}
            {/* a non-breaking space ties the icon to the name's last word, so it never wraps onto a line alone */}
            {" "}
            <ExternalLink size={12} className="inline-block align-baseline text-muted" aria-hidden="true" />
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        ) : (
          <span className="font-medium leading-snug">{c.name}</span>
        )}
        {c.by && <span className="block text-xs text-muted">{c.by}</span>}
      </div>
      <div className="min-w-0 text-sm leading-snug text-muted">
        {c.contribution}
        {c.license && (
          <>
            {" "}
            <a
              href={c.license.url}
              target="_blank"
              rel="noreferrer"
              className={`relative z-10 whitespace-nowrap rounded text-fg underline decoration-line underline-offset-4 hover:decoration-fg ${FOCUS}`}
            >
              {c.license.label}
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          </>
        )}
      </div>
    </div>
  );
}
