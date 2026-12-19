// Split KTX2 files into their top mip level and the rest, for scripts/export_astc_split.py (#196: a costume's first
// download without the top levels, which come after). Uses the ktx-parse that three.js ships, as ktx2_write.mjs.
//
//   node scripts/ktx2_split.mjs jobs.json
//
// Each job: { in, lo, top }. `lo` gets the same KTX2 from level 1 down (half the width and height, one level fewer);
// `top` gets level 0's data as stored (no supercompression: the files are uncompressed, the bucket compresses them).
// A single-level file is copied to `lo` as is and gets no `top`.
import { readFileSync, writeFileSync } from "node:fs";
import { read, write, KHR_SUPERCOMPRESSION_NONE } from "../node_modules/three/examples/jsm/libs/ktx-parse.module.js";

for (const job of JSON.parse(readFileSync(process.argv[2], "utf8"))) {
  const src = readFileSync(job.in);
  const c = read(new Uint8Array(src.buffer, src.byteOffset, src.byteLength));
  if (c.supercompressionScheme !== KHR_SUPERCOMPRESSION_NONE) throw new Error(`${job.in}: supercompressed`);
  if (c.levels.length < 2) {
    writeFileSync(job.lo, src);
    continue;
  }
  writeFileSync(job.top, c.levels[0].levelData);
  c.levels = c.levels.slice(1);
  c.pixelWidth = Math.max(1, c.pixelWidth >> 1);
  c.pixelHeight = Math.max(1, c.pixelHeight >> 1);
  writeFileSync(job.lo, write(c));
}
