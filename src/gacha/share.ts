import { jstDate } from "../live/format";
import type { GachaBanner, GachaIndex } from "./catalog";

/**
 * Each banner's own address and link preview (#156, docs/gacha.md "Shared links"). The build writes gacha/<id>.html
 * per banner (vite.config.ts, sharePages): gacha.html with these as its title, description and og:image, since chat
 * apps' crawlers read the tags without running the page. The page reads the banner from that path as well as `?g=`.
 */

const SHARE_PATH = /\/gacha\/(\d+)\.html$/;

/** The banner in a share path (`…/gacha/<id>.html`), or null. */
export function bannerFromPath(pathname: string): number | null {
  return Number(SHARE_PATH.exec(pathname)?.[1]) || null;
}

/** The page's path for a banner (`<base>gacha/<id>.html`), or gacha.html with none. */
export function sharePath(base: string, g: number | null): string {
  return `${base}${g ? `gacha/${g}.html` : "gacha.html"}`;
}

/** "2025.12.10 – 2026.01.01", Japan time, as the page shows it (in Japanese: the description names cards in it). */
function period(b: GachaBanner): string {
  if (!b.start) return "開催期間不明";
  const start = jstDate(b.start);
  if (!b.end) return `${start} – 常設`;
  const end = jstDate(b.end);
  return `${start} – ${end.slice(0, 4) === start.slice(0, 4) ? end.slice(5) : end} (JST)`;
}

/**
 * The preview's text: the banner's title, then its period and featured cards, one line per card name as the card
 * pages write a card (`UR 百生吟子「乙女詞華集」`), the members of the cards that share a name together
 * (`UR 百生吟子・日野下花帆「乙女詞華集」`), in the game's order.
 */
export function bannerShareText(b: GachaBanner, index: GachaIndex): { title: string; description: string } {
  const lines: { r: string; name: string; who: string[] }[] = [];
  for (const series of b.featured) {
    const card = index.cards[series];
    if (!card) continue;
    const who = card.m.map((m) => (index.members[m] ?? "").replace(/\s+/g, "")).join("＆");
    const same = lines.find((l) => l.name === card.name && l.r === card.r);
    if (same) same.who.push(who);
    else lines.push({ r: card.r, name: card.name, who: [who] });
  }
  return {
    title: b.title,
    description: [period(b), ...lines.map((l) => `${l.r} ${l.who.join("・")}「${l.name}」`)].join("\n"),
  };
}

/**
 * A preview picture's size: 1200 × 630, or 830 × 1280 for a vertical card's (BR, mBR: its full art a portrait picture
 * stored a quarter turn round, CardViewer's isVertical) and a banner whose one featured card is one
 * (scripts/export_card_og.py, export_gacha_og.py; asked for 2026-12-19).
 */
export const VERTICAL_RARITIES = ["BR", "mBR"];
export function shareImageSize(rarities: string[]): [number, number] {
  return rarities.length === 1 && VERTICAL_RARITIES.includes(rarities[0]) ? [830, 1280] : [1200, 630];
}

/** For an HTML attribute (a newline kept as one, which Discord shows as a line break). */
export function escapeAttr(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/\n/g, "&#10;");
}
