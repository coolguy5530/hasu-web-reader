// node trailer/capture/wm_rooms_probe.mjs <outDir>: each With×MEETS room as a room, with its owner standing in it
import { launch, waitReady, SITE } from "./common.mjs";
const [out] = process.argv.slice(2);
// room id -> the member whose room it is (cast letter), else Kaho
const ROOMS = [["03", "d"], ["06", "d"], ["07", "d"], ["09", "e"], ["10", "b"], ["11", "a"], ["12", "c"], ["15", "f"], ["27", "g"], ["28", "i"], ["29", "h"], ["32", "j"], ["34", "k"]];
const { ctx, page } = await launch("wm-rooms-probe");
try {
  for (const [id, who] of ROOMS) {
    await page.goto(`${SITE}characters.html?who=${who}&room=${id}`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction((r) => window.__characterStage?.room?.id === r, id, { timeout: 90000 }).catch(() => {});
    await waitReady(page, { settle: 2000 });
    await page.screenshot({ path: `${out}/${id}.jpg`, quality: 55 });
    console.log(id);
  }
} finally {
  await ctx.close();
}
