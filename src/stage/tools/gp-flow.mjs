// The Live Grand Prix end to end on this machine (docs/grand-prix.md): the service (services/gp/server.mjs) on a temporary folder with
// its local sign-in, the page in the installed Chrome, a counted run played (skipped to its end) and its result, then the rankings, with a
// picture at each step:
//   node --experimental-strip-types src/stage/tools/gp-flow.mjs <out dir> <width>x<height>
// OFFLINE=1 cuts the page's line to the service as the run ends: the run is kept (#672), then sent once the line is back.
import http from "node:http";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";
import { holdHeavyLock } from "../../../scripts/heavy_lock.mjs";
import { createApp, loadData } from "../../../services/gp/server.mjs";
import { createDirStore } from "../../../services/gp/store.mjs";

const [out, size] = process.argv.slice(2);
const [width, height] = size.split("x").map(Number);
mkdirSync(out, { recursive: true });
// (a Grand Prix opens at 10:00 JST on its first day, 6 h into the game day: the last game day whose 10:00 has passed)
const day = new Date(Date.now() - 6 * 3600_000 + 5 * 3600_000).toISOString().slice(0, 10);
const dir = mkdtempSync(join(tmpdir(), "gp-flow-"));
const origins = new Set();
const gp = http.createServer(createApp({
  store: createDirStore(dir), data: loadData(new URL("../../../public/data/idol-stage/", import.meta.url).pathname), secret: "local",
  clientId: "", preview: `803107@${day}`, devSignin: true, origins,
}));
await new Promise((r) => gp.listen(0, "127.0.0.1", r));
const GP = `http://127.0.0.1:${gp.address().port}`;
process.env.VITE_GP_URL = GP;

await holdHeavyLock();
const server = await createServer({ server: { port: 5294, host: "127.0.0.1", strictPort: false, hmr: false, watch: null }, logLevel: "error" });
await server.listen();
const site = server.resolvedUrls.local[0];
origins.add(new URL(site).origin);
const { token, user } = await (await fetch(`${GP}/auth/dev`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "Kaho" }) })).json();
const browser = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal", "--enable-gpu"] });
try {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.addInitScript(([t, u]) => (localStorage.setItem("stage-gp-token", t), localStorage.setItem("stage-gp-user", JSON.stringify(u))), [token, user]);
  page.on("console", (m) => m.type() === "error" && console.log("console:", m.text().slice(0, 400)));
  page.on("pageerror", (e) => console.log("page error:", e.message));
  page.on("response", async (r) => r.url().startsWith(GP) && r.request().method() === "POST" && console.log(r.status(), new URL(r.url()).pathname, (await r.text()).slice(0, 300)));
  const shot = (n) => page.screenshot({ path: join(out, `${n}.png`) });
  await page.goto(`${site}stage.html?mode=grandprix`);
  await page.getByText("Signed in as").waitFor({ timeout: 60_000 });
  await page.waitForLoadState("networkidle");
  await shot("1-banner");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.getByRole("button", { name: /Stage A-1|ステージA-1/ }).first().click();
  // the lent deck holds cards that came out after the Grand Prix (#686): copied without them and filled, as a player would
  const copy = page.getByRole("button", { name: "Copy without them" });
  await copy.or(page.getByRole("button", { name: "Rehearsal" })).first().waitFor({ timeout: 60_000 });
  if (await copy.isVisible()) {
    await copy.click();
    await page.getByRole("button", { name: "Fill" }).click();
    // Fill saves once the cards' pictures are in (#682)
    await page.waitForFunction(() => !document.body.innerText.includes("Each member needs a main card"), null, { timeout: 60_000 });
  }
  await page.getByRole("button", { name: "Rehearsal" }).waitFor({ timeout: 60_000 });
  await page.waitForLoadState("networkidle");
  await shot("2-setup");
  await page.getByRole("button", { name: "Play", exact: true }).last().click();
  await page.getByRole("dialog").waitFor();
  await shot("3-confirm");
  await page.getByRole("dialog").getByRole("button", { name: "Start", exact: true }).click();
  await page.waitForFunction(() => { const d = document.getElementById("stage")?.dataset; return d?.ready || d?.error; }, null, { timeout: 120_000 });
  await page.getByRole("button", { name: "Start" }).click();
  await page.waitForFunction(() => window.__stage?.now().phase === "playing", null, { timeout: 30_000 });
  await page.waitForTimeout(1500);
  if (process.env.OFFLINE) await page.route(`${GP}/run/finish`, (r) => r.abort("internetdisconnected"));
  await page.evaluate(() => window.__stage.play.skip());
  await page.waitForFunction(() => window.__stage?.now().phase === "result", null, { timeout: 120_000 });
  await page.waitForTimeout(4000);
  await shot("4-result");
  await page.goto(`${site}stage.html?mode=grandprix`);
  await page.getByText("Signed in as").waitFor({ timeout: 60_000 });
  if (process.env.OFFLINE) {
    await page.getByText("1 run will upload when you’re back online.").waitFor({ timeout: 30_000 });
    console.log("kept while offline: the banner says 1 run will upload");
    await shot("5-banner-offline");
    await page.unroute(`${GP}/run/finish`);
    await page.evaluate(() => dispatchEvent(new Event("online")));
    await page.getByText("1 run will upload when you’re back online.").waitFor({ state: "detached", timeout: 60_000 });
    console.log("back online: sent");
  }
  await page.waitForTimeout(1000);
  await shot("5-banner-after");
  await page.getByRole("button", { name: "Rankings" }).click();
  await page.getByRole("dialog").getByText("Kaho").first().waitFor({ timeout: 30_000 });
  await shot("6-ranking");
  await page.getByRole("dialog").getByRole("button", { name: /Stage A/ }).click();
  await page.waitForTimeout(800);
  await shot("7-ranking-stage");
} finally {
  await browser.close();
  await server.close();
  gp.close();
  rmSync(dir, { recursive: true, force: true });
}
