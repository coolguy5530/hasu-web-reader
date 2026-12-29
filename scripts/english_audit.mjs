// The English check (docs/standalone-app.md, phase 3; #658): opens the site's main screens with the UI in English and
// lists the Japanese text on them that isn't marked as an original shown beside its English (an element with lang="ja",
// or inside one). The story's Japanese lines and the game's own names in the bilingual places carry lang="ja"; anything
// else in Japanese is a word the English UI hasn't translated. Exits 1 when it finds any.
//
//   node scripts/english_audit.mjs <site base URL> [--only <screen>…]
//   e.g. node scripts/english_audit.mjs http://localhost:4173/hasu-web-reader/
import { chromium } from "playwright";
import { holdHeavyLock } from "./heavy_lock.mjs";

const args = process.argv.slice(2);
const base = (args.find((a) => /^https?:/.test(a)) ?? "http://localhost:4173/").replace(/\/?$/, "/");
const only = args.includes("--only") ? args.slice(args.indexOf("--only") + 1) : null;

/** the screens, each a URL, what to do before reading it and, if not a phone's, the window's size */
const SCREENS = [
  { name: "front page: Lives", url: "" },
  { name: "front page: Story", url: "?tab=story" },
  // the game's MENU is the wide screens' navigation; phones get the drawer
  {
    name: "front page: MENU",
    url: "",
    viewport: { width: 1280, height: 800 },
    act: async (page) => page.getByRole("button", { name: "Menu", exact: true }).first().click(),
  },
  { name: "archive list", url: "live.html" },
  { name: "live viewer", url: "live.html?live=wm-20250120&t=60" },
  { name: "story reader", url: "?story=103-ep1-part1&line=12" },
  // a part with only the machine translation (data_cache/mt_en)
  { name: "story reader: 102", url: "?story=102-ep501-part1&line=12" },
  { name: "reader menu", url: "?story=103-ep1-part1&menu=1" },
  { name: "gacha", url: "gacha.html" },
  { name: "cards", url: "cards.html" },
];

const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
// never hold the shared lock long: the whole check gets 10 minutes
setTimeout(() => {
  console.log("TIMEOUT");
  process.exit(2);
}, 10 * 60_000).unref();
await holdHeavyLock("english_audit.mjs", { kind: "browser" });
const browser = await chromium.launch({
  channel: process.env.CI ? undefined : "chrome",
  ...(proxy && !process.env.CI ? { proxy: { server: proxy, bypass: "localhost,127.0.0.1" } } : {}),
});
let found = 0;
for (const s of SCREENS) {
  if (only && !only.some((o) => s.name.includes(o))) continue;
  const context = await browser.newContext({ viewport: s.viewport ?? { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await context.addInitScript(() => localStorage.setItem("live-browser:lang", "en"));
  const page = await context.newPage();
  try {
    await page.goto(base + s.url, { waitUntil: "load", timeout: 60_000 });
    await page.waitForTimeout(6000);
    if (s.act) {
      await s.act(page);
      await page.waitForTimeout(2500);
    }
    const hits = await page.evaluate(() => {
      // Japanese letters (kana, kanji, 々, ー), not its punctuation: "Drive・Spade・Crazy" is an English title
      const CJK = /[ぁ-ゖァ-ヺー一-鿿㐀-䶿々]/;
      // a language's own name on its switch is written in that language
      const ALLOWED = new Set(["日本語"]);
      const out = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const text = n.textContent.trim();
        if (!text || !CJK.test(text) || ALLOWED.has(text)) continue;
        const el = n.parentElement;
        if (!el || el.closest('[lang="ja"], script, style, noscript, [aria-hidden="true"], .sr-only')) continue;
        const r = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        if (r.width === 0 || r.height === 0 || style.visibility === "hidden" || style.display === "none") continue;
        out.push(text.slice(0, 60));
      }
      return [...new Set(out)];
    });
    found += hits.length;
    console.log(`${hits.length ? "JA " : "ok "} ${s.name}${hits.length ? `: ${hits.length}` : ""}`);
    for (const h of hits.slice(0, 25)) console.log(`     ${h}`);
    if (hits.length > 25) console.log(`     … ${hits.length - 25} more`);
  } catch (e) {
    console.log(`ERR ${s.name}: ${String(e).split("\n")[0]}`);
    found++;
  } finally {
    await context.close();
  }
}
await browser.close();
process.exit(found ? 1 : 0);
