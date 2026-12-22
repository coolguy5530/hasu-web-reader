// The takes' pointer events (takes/<take>/input.json, from gacha-takes.mjs) as src/gacha/inputs.json for the
// trailer's touch indicator (Touch.tsx): per take, [t, kind, x, y] with t in seconds of its clip and x, y in the
// clip's pixels (a phone take's CSS px x2). Moves thinned to one per 25 ms; presses and releases all kept.
//   node capture/gacha-inputs.mjs
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

process.env.TRAILER_NAME ||= "trailer156";
const { OUT } = await import("./common.mjs");
const here = dirname(fileURLToPath(import.meta.url));
const out = {};
for (const take of readdirSync(join(OUT, "takes")).sort()) {
  const dir = join(OUT, "takes", take);
  if (!existsSync(join(dir, "input.json")) || !existsSync(join(dir, "take.json"))) continue;
  const info = JSON.parse(readFileSync(join(dir, "take.json"), "utf8"));
  // a desk take is placed in 1920 x 1080 whatever its capture size (a zoomed take's page sees 1920 x 1080 coordinates
  // too: common.mjs launch); a phone take in its 860 px (CSS px x2)
  const k = info.size[0] > info.size[1] ? 1 : info.size[0] / 430;
  const ev = [];
  let lastMove = -1;
  for (const e of JSON.parse(readFileSync(join(dir, "input.json"), "utf8"))) {
    const t = e.t - info.t0;
    if (e.type === "move" && t - lastMove < 0.025) continue;
    if (e.type === "move") lastMove = t;
    ev.push([+t.toFixed(3), e.type[0], Math.round(e.x * k), Math.round(e.y * k)]);
  }
  out[take] = ev;
  console.log(`${take}: ${ev.length} events, ${ev.filter((e) => e[1] === "d").length} presses`);
}
writeFileSync(join(here, "..", "src", "gacha", "inputs.json"), JSON.stringify(out));
