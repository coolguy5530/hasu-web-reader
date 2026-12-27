// The live's menu and lists, tapped as a player would, with a picture of each:
//   node src/stage/tools/menu.mjs <out dir> <width>x<height> [the page's query] [JS on the live before the special appeals' list]
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";
import { holdHeavyLock } from "../../../scripts/heavy_lock.mjs";

const [out, size, query, more] = process.argv.slice(2);
const [width, height] = size.split("x").map(Number);
mkdirSync(out, { recursive: true });
await holdHeavyLock();
const server = await createServer({ server: { port: 5293, host: "127.0.0.1", strictPort: false, hmr: false, watch: null }, logLevel: "error" });
await server.listen();
const browser = await chromium.launch({ channel: "chrome", proxy: process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: "localhost,127.0.0.1" } : undefined, args: ["--use-angle=metal", "--enable-gpu", "--mute-audio"] });
try {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 });
  page.on("console", (m) => m.type() === "error" && console.log("console:", m.text().slice(0, 600)));
  page.on("pageerror", (e) => console.log("page error:", e.stack?.slice(0, 900)));
  await page.goto(`${server.resolvedUrls.local[0]}stage.html?${query || "mode=standard&group=1050101&stage=105010101"}`);
  await page.getByRole("button", { name: "Play" }).waitFor({ timeout: 60_000 });
  // a support card, picked from the page
  await page.getByRole("button", { name: /^Support card/ }).click();
  await page.getByRole("dialog").locator("li button").nth(3).click();
  await page.getByRole("button", { name: "Use this card" }).click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(out, "0-setup.png"), fullPage: true });
  await page.getByRole("button", { name: "Play" }).click();
  await page.waitForFunction(() => { const d = document.getElementById("stage")?.dataset; return d?.ready || d?.error; }, null, { timeout: 180_000 });
  await page.getByRole("button", { name: "Start" }).click();
  await page.waitForFunction(() => window.__stage.now().phase === "playing", null, { timeout: 30_000 });
  await page.waitForTimeout(6000);
  let n = 1;
  const shot = async (name, wait = 350) => (await page.waitForTimeout(wait), page.screenshot({ path: join(out, `${n++}-${name}.png`) }));
  /** where a node is on the page */
  const at = (which, path) => page.evaluate(([w, p]) => {
    const { view } = window.__stage;
    const screen = w === "live" ? view.ui : view.popups[w].screen;
    const node = screen.nodes.find((x) => x.path.endsWith(p) && x.activeInTree) ?? null;
    if (!node) return null;
    const r = view.canvas.getBoundingClientRect();
    const [px, py] = node.pivot;
    const x = node.m[4] + (0.5 - px) * node.width * node.m[0];
    const y = node.m[5] + (0.5 - py) * node.height * node.m[3];
    return [r.left + (x / view.canvasSize.width + 0.5) * r.width, r.top + (0.5 - y / view.canvasSize.height) * r.height];
  }, [which, path]);
  const tap = async (which, path) => {
    const p = await at(which, path);
    if (!p) return console.log(`no ${path} on ${which}`);
    await page.mouse.click(...p);
  };
  const now = () => page.evaluate(() => ({ ...window.__stage.now(), auto: window.__stage.play.live.auto, cards: window.__stage.play.live.allCards.length }));
  console.log("start", JSON.stringify(await now()));
  await tap("live", "ButtonDeck");
  await shot("discards", 120);
  await shot("discards");
  await page.mouse.move(width / 2, height / 2);
  await page.mouse.down();
  await page.mouse.move(width / 2, height / 2 - 260, { steps: 8 });
  await page.mouse.up();
  await shot("scrolled", 900);
  await page.mouse.click(width * 0.4, height * 0.36); // a card
  await shot("card", 700);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  await tap("menu", "QuestLiveMenuDeckTop/ButtonCancel");
  await shot("menu", 500);
  await tap("menu", "SettingsButton");
  await shot("settings", 500);
  await tap("settings", "SetAutoHeartControl/ButtonMin");
  await shot("fifty", 300);
  console.log("set", JSON.stringify(await now()));
  await tap("settings", "Root/ButtonClose");
  await page.waitForTimeout(400);
  const held = (await now()).t;
  await tap("menu", "CloseButton");
  await page.waitForTimeout(600);
  console.log("held at", held, "then", JSON.stringify(await now()));
  if (more) {
    await page.evaluate((w) => new Function("live", w)(window.__stage.play.live), more);
    await page.waitForTimeout(300);
    await tap("live", "SpecialAppealButton/Root");
    await shot("appeals", 400);
    await page.mouse.click(width * 0.2, height * 0.56);
    await shot("chosen", 400);
  }
  await page.waitForTimeout(400);
  console.log("end", JSON.stringify(await now()));
} catch (e) {
  console.log(String(e));
}
await browser.close();
await server.close();
process.exit(0);
