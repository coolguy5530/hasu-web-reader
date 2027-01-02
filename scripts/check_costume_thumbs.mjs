#!/usr/bin/env node
// Are the cast editor's costume thumbnails (live/costume-thumb/) still what the viewer draws? CI has no GPU to render
// them, so this checks what went into them instead: data_cache/costume_thumbs.json records each picture's MD5 and,
// for the ones last checked against a re-render, the inputs they were checked with: the code a thumbnail is drawn
// by (LiveStage.ts and what it imports, the driver; per file) and the asset folders it reads (src/assetVersions.ts:
// the costume's 3d/costume/<id>/, and the cloth, face, hand item and motion of the moment it's posed at).
//   node scripts/check_costume_thumbs.mjs            CI: fails when a change touches the inputs of a checked picture
//   node scripts/check_costume_thumbs.mjs --record <report.json>   after re-rendering and comparing
//                                                     (scripts/diff_costume_thumbs.py), and after uploading
//   node scripts/check_costume_thumbs.mjs --against <dir>   CI on PRs to beta: fails when the change touches an input
//                                                     that differs from <dir>'s (a checkout of the PR's base), not the
//                                                     record's: the record is of main's code, and beta's slices change it
//   node scripts/check_costume_thumbs.mjs --files    the code files it hashes
// It also fails when the recorded MD5s aren't the bucket's pictures (live/costume-thumb's version in
// src/assetVersions.ts is a hash of their names and MD5s, scripts/update_asset_versions.py): re-record after an
// upload. Pictures known to differ from a re-render (not uploaded yet) only warn. docs/live-viewer.md, "Thumbnails".
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, normalize, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const MANIFEST = join(ROOT, "data_cache/costume_thumbs.json");
const FOLDER = "live/costume-thumb";
// the code: LiveStage.ts and everything it imports (followed, so a new module counts until it's listed below), the
// driver and its runner. Not followed: modules that can't reach a thumbnail, which is one member on the plain backdrop
// (the venue never loads: stage=0, setStage(false)) at a camera the driver places, wearing a costume, not a stand-in.
const ENTRIES = ["src/live/LiveStage.ts", "scripts/costume_thumbs_driver.js", "scripts/render_costume_thumbs.mjs"];
const SKIP = {
  "src/assetVersions.ts": "asset versions: the folders below are checked one by one",
  // the venue and what comes with it
  "src/live/audience.ts": "venue", "src/live/avatarGobos.ts": "venue", "src/live/bloom.ts": "venue",
  "src/live/dmx.ts": "venue", "src/live/dmxRender.ts": "venue", "src/live/particles.ts": "venue",
  "src/live/props.ts": "venue", "src/live/stageLighting.ts": "venue", "src/live/timedAssets.ts": "venue",
  "src/live/timelineEffects.ts": "venue", "src/live/timelineProps.ts": "venue", "src/live/venueActivations.ts": "venue",
  "src/live/venueBatch.ts": "venue", "src/live/venueScreens.ts": "venue", "src/live/venueSets.ts": "venue",
  "src/live/liveVenue.ts": "venue",
  // camera modes (the driver sets the camera itself)
  "src/live/broadcastCamera.ts": "camera", "src/live/fixedCamera.ts": "camera", "src/live/idolCamera.ts": "camera",
  "src/live/timelineCamera.ts": "camera", "src/live/myCamera.ts": "camera", "src/live/onAirCamera.ts": "camera",
  // the player (otaku mode, beta only): never built in a thumbnail (setPlayer is only called by the viewer)
  "src/live/player/player.ts": "the player", "src/live/player/placement.ts": "the player", "src/live/player/rig.ts": "the player",
  "src/live/player/sfx.ts": "the player", "src/live/player/state.ts": "the player",
  // the Project SEKAI stand-ins
  "src/castSwapStore.ts": "stand-ins", "src/engine/castSwap/castSwap.ts": "stand-ins", "src/live/pjskHumanoid.ts": "stand-ins",
  // nothing drawn
  "src/assetCache.ts": "storage", "src/downloads/format.ts": "storage (downloads' keys and header names)",
  "src/live/chunkCache.ts": "loading", "src/engine/perfInfo.ts": "diagnostics",
  "src/engine/gpuWarmup.ts": "shader warm-up", "src/live/touch.ts": "input", "src/live/costumePreview.ts": "the preview dialog",
  "src/live/memberColors.ts": "the skeleton drawn before a model loads",
  "src/remoteAssets.ts": "where files come from", "src/assetPaths.ts": "where files come from",
  "scripts/heavy_lock.mjs": "the run's turn on the Mac",
};
// the moment: costume_thumbs_driver.js's defaults (Kaho's slot in 竜胆祭 at 900 s, holding item 1171031)
const ASSETS = ["live/fes-20251031", "live/fes-20251031/motion", "live/fes-20251031/sub", "live/fes-20251031/lip",
  "live/cloth", "live/face", "live/item", "live/item/3d_item_001171031"];

const sha = (buf) => createHash("sha256").update(buf).digest("hex").slice(0, 12);
const md5 = (buf) => createHash("md5").update(buf).digest("base64");

function versions(root = ROOT) {
  const out = {};
  for (const m of readFileSync(join(root, "src/assetVersions.ts"), "utf8").matchAll(/^\s*"([^"]+)": "([^"]+)",$/gm)) out[m[1]] = m[2];
  return out;
}

/** The code files a thumbnail goes through, and each one's hash. */
function codeFiles(root = ROOT) {
  const seen = new Map();
  const todo = [...ENTRIES];
  // value imports only: `import type` and `export type` are erased
  const imports = /(?:^|\n)\s*(?:import|export)\s+(?!type\s)(?:[^"';]*?\sfrom\s*)?["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;
  while (todo.length) {
    const f = todo.pop();
    if (seen.has(f) || f in SKIP) continue;
    const src = readFileSync(join(root, f));
    seen.set(f, sha(src));
    for (const m of src.toString("utf8").matchAll(imports)) {
      const spec = m[1] ?? m[2];
      if (!spec.startsWith(".")) continue; // packages: three's version is added below
      const base = normalize(join(dirname(f), spec.replace(/\?.*$/, "")));
      // as Vite resolves them, `./x.js` naming x.ts included
      const hit = [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, `${base}.mjs`, join(base, "index.ts"), base.replace(/\.js$/, ".ts"), base.replace(/\.js$/, ".tsx")]
        .find((p) => existsSync(join(root, p)) && statSync(join(root, p)).isFile());
      if (!hit) throw new Error(`${f}: can't resolve ${spec}`);
      todo.push(hit);
    }
  }
  // three.js renders them: its version, as package-lock.json pins it
  const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"));
  seen.set("three", lock.packages["node_modules/three"].version);
  return Object.fromEntries([...seen].sort(([a], [b]) => a.localeCompare(b)));
}

function inputs(v, root = ROOT) {
  return { code: codeFiles(root), assets: Object.fromEntries(ASSETS.map((a) => [a, v[a] ?? null])) };
}

/** live/costume-thumb's version as update_asset_versions.py computes it from the bucket. */
function folderVersion(thumbs) {
  const lines = Object.entries(thumbs).map(([id, t]) => `${id}.webp\t${t.md5}`).sort();
  return createHash("sha1").update(lines.join("\n")).digest("hex").slice(0, 8);
}

function diffKeys(was = {}, now = {}) {
  return [...new Set([...Object.keys(was), ...Object.keys(now)])].filter((k) => was[k] !== now[k]).sort()
    .map((k) => (k in was ? (k in now ? `${k} (changed)` : `${k} (no longer used)`) : `${k} (new)`));
}

function store() {
  const local = join(ROOT, "public/assets", FOLDER);
  if (existsSync(local)) return local;
  // a worktree: the main checkout's (CLAUDE.md, "Workflow")
  const main = execFileSync("git", ["-C", ROOT, "worktree", "list", "--porcelain"], { encoding: "utf8" }).split("\n")[0].replace(/^worktree /, "");
  return join(main, "public/assets", FOLDER);
}

function record(reportPath) {
  const v = versions();
  const now = inputs(v);
  const old = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, "utf8")) : { thumbs: {} };
  const sameGlobal = JSON.stringify(old.inputs ?? null) === JSON.stringify(now);
  const report = JSON.parse(readFileSync(reportPath, "utf8")).thumbs;
  const day = new Date().toISOString().slice(0, 10);
  const dir = store();
  const thumbs = {};
  const unchecked = [];
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".webp")).sort()) {
    const id = f.slice(0, -5);
    const have = md5(readFileSync(join(dir, f)));
    const costume = v[`3d/costume/${id}`] ?? null;
    const r = report[id];
    const prev = old.thumbs[id];
    if (r && !r.differs && r.oldMd5 === have) thumbs[id] = { md5: have, costume, checked: day };
    else if (r && r.newMd5 === have) thumbs[id] = { md5: have, costume, checked: day }; // the re-render, uploaded
    else if (r) thumbs[id] = { md5: have, stale: `differs from a re-render on ${day}` };
    else if (prev?.checked && prev.md5 === have && sameGlobal && prev.costume === costume) thumbs[id] = prev;
    else if (prev?.checked) unchecked.push(id); // its inputs or picture changed and nothing re-rendered it
    else thumbs[id] = { md5: have, stale: prev?.stale ?? `not compared with a re-render (${day})` };
  }
  if (unchecked.length) {
    // recording them as stale would only warn: a change would pass CI without the re-render it calls for
    throw new Error(`${unchecked.length} checked thumbnails changed inputs (or pictures) and aren't in the report: re-render and `
      + `compare them too (${unchecked.slice(0, 10).join(", ")}${unchecked.length > 10 ? ", …" : ""})`);
  }
  const manifest = {
    about: "scripts/check_costume_thumbs.mjs: each live/costume-thumb picture's MD5 and, if it matched a re-render, the inputs it was checked with",
    inputs: now,
    thumbs,
  };
  writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 1)}\n`);
  const stale = Object.values(thumbs).filter((t) => t.stale).length;
  console.log(`${Object.keys(thumbs).length} thumbnails recorded, ${stale} stale -> ${relative(ROOT, MANIFEST)}`);
  if (folderVersion(thumbs) !== v[FOLDER]) {
    console.log(`note: these aren't the bucket's pictures yet (${FOLDER} ${folderVersion(thumbs)}, src/assetVersions.ts ${v[FOLDER]}): `
      + "upload them, regenerate src/assetVersions.ts and record again");
  }
}

/** `against`: a checkout whose inputs stand in for the recorded ones (the PR's base), or null for the record's. */
function check(against) {
  const gh = !!process.env.GITHUB_ACTIONS;
  const errors = [];
  const warnings = [];
  if (!existsSync(MANIFEST)) errors.push(`no ${relative(ROOT, MANIFEST)}: run --record`);
  else {
    const v = versions();
    const m = JSON.parse(readFileSync(MANIFEST, "utf8"));
    const now = inputs(v);
    if (folderVersion(m.thumbs) !== v[FOLDER]) {
      errors.push(`the recorded pictures aren't the bucket's (${FOLDER} is ${v[FOLDER]} in src/assetVersions.ts, the record makes `
        + `${folderVersion(m.thumbs)}): after uploading thumbnails, record them (--record with the comparison's report)`);
    }
    const checked = Object.entries(m.thumbs).filter(([, t]) => t.checked);
    const baseV = against && versions(against);
    const was = against ? inputs(baseV, against) : m.inputs;
    const changed = [...diffKeys(was?.code, now.code), ...diffKeys(was?.assets, now.assets)];
    if (changed.length && checked.length) {
      errors.push((against ? `this changes what ${checked.length} checked thumbnails are drawn from: ${changed.join(", ")}. `
        : `${checked.length} thumbnails were checked with other inputs than these: ${changed.join(", ")}. `)
        + "Re-render them, compare with the bucket's and record the result (docs/live-viewer.md, \"Keeping thumbnails current\")");
    } else {
      const costumeWas = (id, t) => (against ? baseV[`3d/costume/${id}`] ?? null : t.costume);
      const moved = checked.filter(([id, t]) => costumeWas(id, t) !== (v[`3d/costume/${id}`] ?? null)).map(([id]) => id);
      if (moved.length) {
        errors.push(`${moved.length} costume(s) changed since their thumbnails were checked (3d/costume/<id>): ${moved.join(", ")}. `
          + "Re-render them (--ids), compare and record");
      }
    }
    const stale = Object.entries(m.thumbs).filter(([, t]) => t.stale);
    if (stale.length) {
      warnings.push(`${stale.length} thumbnails differ from what the viewer draws now (re-rendered, not uploaded: ask): `
        + stale.map(([id]) => id.replace("3d_costume_", "")).join(", "));
    }
    const catalog = JSON.parse(readFileSync(join(ROOT, "public/data/live_costumes.json"), "utf8")).costumes;
    const missing = catalog.filter((c) => c.exported && !m.thumbs[c.id]).map((c) => c.id);
    if (missing.length) warnings.push(`${missing.length} exported costumes have no thumbnail: ${missing.join(", ")}`);
  }
  for (const w of warnings) console.log(gh ? `::warning title=Costume thumbnails::${w}` : `warning: ${w}`);
  for (const e of errors) console.log(gh ? `::error title=Costume thumbnails::${e}` : `error: ${e}`);
  if (gh && process.env.GITHUB_STEP_SUMMARY && (errors.length || warnings.length)) {
    writeFileSync(process.env.GITHUB_STEP_SUMMARY, `### Costume thumbnails\n\n${[...errors, ...warnings].map((x) => `- ${x}`).join("\n")}\n`, { flag: "a" });
  }
  if (!errors.length) console.log(`costume thumbnails: inputs unchanged${warnings.length ? " (see warnings)" : ""}`);
  process.exit(errors.length ? 1 : 0);
}

const arg = process.argv[2];
if (arg === "--files") console.log(Object.keys(codeFiles()).join("\n"));
else if (arg === "--record") {
  if (!process.argv[3]) throw new Error("--record <report.json from scripts/diff_costume_thumbs.py>");
  record(process.argv[3]);
} else if (arg === "--against") {
  if (!process.argv[3]) throw new Error("--against <a checkout of the PR's base>");
  check(process.argv[3]);
} else if (arg) throw new Error(`unknown argument ${arg}`);
else check(null);
