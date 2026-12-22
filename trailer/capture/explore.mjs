// Layout survey: screenshots of the viewer and each of its windows at 1920x1080, to plan the takes.
// node trailer/capture/explore.mjs [query]
import { join } from "node:path";
import { mkdirSync } from "node:fs";
import { launch, open, OUT, sleep, waitReady } from "./common.mjs";

const dir = join(OUT, "explore");
mkdirSync(dir, { recursive: true });
const { ctx, page } = await launch("explore");
try {
  await open(page, process.argv[2] ?? "");
  await page.screenshot({ path: join(dir, "00-open.png") });
  for (const tab of ["Member", "Outfit", "Motion", "Face", "View", "Save"]) {
    const b = page.getByRole("navigation", { name: "Sections" }).last().getByRole("button", { name: tab });
    if (!(await b.count())) { console.log("no tab", tab); continue; }
    await b.click();
    await sleep(1500);
    await waitReady(page, { timeout: 20000 });
    await page.screenshot({ path: join(dir, `tab-${tab}.png`) });
    await b.click();
    await sleep(500);
  }
  console.log(await page.evaluate(() => [...document.querySelectorAll("nav[aria-label=Sections]")].map((n) => n.innerText.replace(/\n/g, "|"))));
} finally {
  await ctx.close();
}
