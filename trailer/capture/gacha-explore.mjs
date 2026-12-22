// Dump the gacha page's buttons (role, name, box) at a size, with a screenshot: for writing gacha-takes.mjs.
//   TRAILER_NAME=trailer156 node capture/gacha-explore.mjs <url path> <w> <h> <name> [dpr]
process.env.TRAILER_NAME ||= "trailer156";
const { launch, OUT, SITE, sleep } = await import("./common.mjs");
const { join } = await import("node:path");
const { writeFileSync } = await import("node:fs");
const [path, w, h, name, dpr] = process.argv.slice(2);
const { ctx, page } = await launch(`explore-${name}`, { width: +w, height: +h });
await page.goto(SITE + path, { waitUntil: "domcontentloaded" });
await sleep(7000);
const els = await page.evaluate(() => [...document.querySelectorAll("button,a,[role=button],[role=slider],input")].map((e) => {
  const b = e.getBoundingClientRect();
  return { tag: e.tagName, label: e.getAttribute("aria-label") || e.getAttribute("title") || (e.textContent || "").trim().slice(0, 30), x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) };
}).filter((e) => e.w > 0 && e.h > 0));
writeFileSync(join(OUT, "explore", `${name}.json`), JSON.stringify(els, null, 1));
await page.screenshot({ path: join(OUT, "explore", `${name}.png`) });
console.log(els.map((e) => `${e.tag} "${e.label}" @${e.x},${e.y} ${e.w}x${e.h}`).join("\n"));
await ctx.close();
