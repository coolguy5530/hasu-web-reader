// node trailer/capture/stages_probe.mjs <outDir>: Kaho on each Fes×LIVE stage as a room (no live): which are lit
import { launch, sleep, waitReady, SITE } from "./common.mjs";
const [out] = process.argv.slice(2);
const IDS = ["01", "02", "04", "18", "19", "21", "22", "23", "25", "26", "30", "33"];
const { ctx, page } = await launch("stages-probe");
try {
  for (const id of IDS) {
    await page.goto(`${SITE}characters.html?room=${id}`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !!window.__characterStage?.room, null, { timeout: 90000 }).catch(() => {});
    await waitReady(page, { settle: 2500 });
    await page.screenshot({ path: `${out}/${id}.jpg`, quality: 55 });
    console.log(id);
  }
} finally {
  await ctx.close();
}
