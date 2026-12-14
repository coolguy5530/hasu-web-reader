import {
  Archive, ArrowLeft, Atom, AudioWaveform, Binary, Box, BookA, BookOpen, Database, ExternalLink, FileSearch, Film, HardDrive,
  Heart, Languages, Layers, LayoutTemplate, Library, Music, Package, Palette, Radio, ScrollText, Server, Shirt, Sparkles,
  SquareTerminal, Users, Youtube, Zap, type LucideIcon,
} from "lucide-react";
import { CREDITS, FAN_DISCLAIMER, type Credit } from "./credits";

/**
 * The credits page (`?credits=1`): everyone the site draws on, from src/credits.ts, grouped, one card each with what
 * it gave this site and a link out. Icon tiles are lucide icons (no third-party logos are loaded).
 */
const ICONS: Record<string, LucideIcon> = {
  archive: Archive, atom: Atom, "audio-waveform": AudioWaveform, binary: Binary, box: Box, "book-a": BookA,
  "book-open": BookOpen, database: Database, "file-search": FileSearch, film: Film, "hard-drive": HardDrive, heart: Heart,
  languages: Languages, layers: Layers, "layout-template": LayoutTemplate, library: Library, music: Music, package: Package,
  palette: Palette, radio: Radio, "scroll-text": ScrollText, server: Server, shirt: Shirt, sparkles: Sparkles,
  "square-terminal": SquareTerminal, users: Users, youtube: Youtube, zap: Zap,
};

/** Each group's tile colour: the game's gradient ends for the data and translations, warmer for the rest. */
const ACCENTS: Record<string, string> = {
  "Original work": "#f9a8d4",
  "Game data": "#65defc",
  Translations: "#938aff",
  Inspiration: "#fcd34d",
  Tools: "#94a3b8",
};

export default function CreditsPage() {
  return (
    <div className="min-h-screen bg-[#0b0e14] text-slate-100 supports-[height:100dvh]:min-h-dvh">
      <div className="h-1 bg-gradient-to-r from-[#65defc] to-[#938aff]" />
      <header className="mx-auto max-w-3xl px-5 pb-6 pt-5">
        <a href={import.meta.env.BASE_URL} className="inline-flex items-center gap-1.5 text-sm text-slate-400 hover:text-white">
          <ArrowLeft size={15} /> Home
        </a>
        <h1 className="mt-4 text-3xl font-bold tracking-tight">Credits</h1>
        <p className="mt-1 text-sm text-slate-400">
          Hasunosora Archive · If <i>Link! Like! Love Live!</i> was so good, why isn’t there a <i>Link! Like! Love Live! 2</i>?
        </p>
      </header>

      <main className="mx-auto max-w-3xl space-y-9 px-5 pb-12">
        {CREDITS.map((group) => (
          <section key={group.title}>
            <h2 className="text-lg font-semibold">{group.title}</h2>
            <p className="mb-3 text-sm text-slate-400">{group.blurb}</p>
            <ul className="grid gap-3 sm:grid-cols-2">
              {group.items.map((c) => (
                <li key={c.name}>
                  <CreditCard credit={c} accent={ACCENTS[group.title] ?? "#94a3b8"} />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </main>

      <footer className="mx-auto max-w-3xl border-t border-slate-800 px-5 py-5 text-xs leading-relaxed text-slate-500">
        {FAN_DISCLAIMER}
      </footer>
    </div>
  );
}

function CreditCard({ credit: c, accent }: { credit: Credit; accent: string }) {
  const Icon = c.icon ? ICONS[c.icon] : undefined;
  const initials = c.name.replace(/[^A-Za-z0-9 ]/g, "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  const body = (
    <>
      <span
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ring-1 ring-inset"
        style={{ backgroundColor: `${accent}1f`, color: accent, ["--tw-ring-color" as string]: `${accent}55` }}
        aria-hidden="true"
      >
        {Icon ? <Icon size={20} /> : <span className="text-sm font-bold">{initials || "·"}</span>}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-start gap-1.5">
          {/* the name's link covers the card (after:), and the license's link sits above it */}
          {c.url ? (
            <a href={c.url} target="_blank" rel="noreferrer" className="font-medium leading-snug after:absolute after:inset-0 after:rounded-xl">
              {c.name}
            </a>
          ) : (
            <span className="font-medium leading-snug">{c.name}</span>
          )}
          {c.url && <ExternalLink size={13} className="mt-1 shrink-0 text-slate-500 group-hover:text-slate-300" aria-hidden="true" />}
        </span>
        {c.by && <span className="block text-xs text-slate-400">{c.by}</span>}
        <span className="mt-1 block text-sm leading-snug text-slate-300">{c.contribution}</span>
        {c.license && (
          <a href={c.license.url} target="_blank" rel="noreferrer" className="relative z-10 mt-1.5 inline-block rounded bg-slate-800 px-1.5 py-0.5 text-[11px] text-slate-400 hover:text-white">
            {c.license.label}
          </a>
        )}
      </span>
    </>
  );
  const box = "group relative flex h-full gap-3 rounded-xl bg-slate-900/70 p-3.5 ring-1 ring-slate-800";
  return <div className={c.url ? `${box} transition hover:bg-slate-900 hover:ring-slate-600` : box}>{body}</div>;
}
