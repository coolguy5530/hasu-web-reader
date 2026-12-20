// Split KTX2 files into their top mip levels and the rest, for scripts/export_astc_split.py (#196: a costume's first
// download without the top levels, which come after). Uses the ktx-parse that three.js ships, as ktx2_write.mjs.
//
//   node scripts/ktx2_split.mjs jobs.json
//
// Each job: { in, lo, top, maxSide? }. `lo` gets the same KTX2 from level k down, `top` levels 0..k-1's data as stored,
// largest first, concatenated (no supercompression: the files are uncompressed, the bucket compresses them), and
// `top`.json their byte lengths. k is 1 (half the width and height), or with `maxSide` as many as it takes for the
// larger side to be at most maxSide, keeping at least one level. A single-level file, or one already within maxSide, is
// copied to `lo` as is and gets no `top`.
import { readFileSync, writeFileSync } from "node:fs";
import { read, write, KHR_SUPERCOMPRESSION_NONE } from "../node_modules/three/examples/jsm/libs/ktx-parse.module.js";

for (const job of JSON.parse(readFileSync(process.argv[2], "utf8"))) {
  const src = readFileSync(job.in);
  const c = read(new Uint8Array(src.buffer, src.byteOffset, src.byteLength));
  if (c.supercompressionScheme !== KHR_SUPERCOMPRESSION_NONE) throw new Error(`${job.in}: supercompressed`);
  let k = 1;
  if (job.maxSide) {
    k = 0;
    while (k < c.levels.length - 1 && Math.max(c.pixelWidth >> k, c.pixelHeight >> k) > job.maxSide) k++;
  }
  if (c.levels.length < 2 || k === 0) {
    writeFileSync(job.lo, src);
    continue;
  }
  const top = c.levels.slice(0, k).map((l) => l.levelData);
  writeFileSync(job.top, Buffer.concat(top.map((d) => Buffer.from(d.buffer, d.byteOffset, d.byteLength))));
  writeFileSync(`${job.top}.json`, JSON.stringify(top.map((d) => d.byteLength)));
  c.levels = c.levels.slice(k);
  c.pixelWidth = Math.max(1, c.pixelWidth >> k);
  c.pixelHeight = Math.max(1, c.pixelHeight >> k);
  writeFileSync(job.lo, write(c));
}
