/**
 * The story with the Project Sekai cast, a few parts at a time: for each part in story order
 * (starting at 103-ep1-part1), fetch its assets from the bucket, bake its motions onto the stand-ins
 * with Unity's humanoid retargeting (scripts/pjsk_bake_motions.py), render it with the fixed cast
 * (src/castPresets.ts) through scripts/render_story.ts, upload it to YouTube as unlisted with an
 * external uploader ($YOUTUBE_UPLOADER_DIR/scripts/youtube_upload.py), add it to the series playlist,
 * copy the new baked motions to the bucket
 * (`pjsk/3d/motions/`, for the site), and clean up. Run daily by launchd
 * (scripts/launchd/); safe to re-run: the manifest records what's done.
 *
 *   node --experimental-strip-types scripts/pjsk_series.ts [--max 6] [--only <slug>] [--no-upload] [--dry-run] [--keep]
 *
 * --max: uploads per run (YouTube's default API quota allows about 6 a day). --no-upload renders
 * only. --keep keeps the MP4 after uploading (otherwise ~600 MB a part).
 *
 * State: .inspect-tmp/pjsk-series/manifest.json. Needs gcloud (bucket access), uv, ffmpeg, a licensed
 * Unity 2022.3.62f2 (signed in to Unity Hub), the Hasu iOS bundles, and the uploader's YouTube OAuth files;
 * the playlist step needs `scripts/youtube_playlist.py auth` once.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CAST_PRESETS } from "../src/castPresets.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const STATE_DIR = join(ROOT, ".inspect-tmp/pjsk-series");
const MANIFEST = join(STATE_DIR, "manifest.json");
const RENDERS = join(ROOT, ".inspect-tmp/renders");
const BUCKET = process.env.HASU_ASSET_BUCKET ?? "gs://hasu-archive-assets";
// a checkout with scripts/youtube_upload.py and its OAuth files (scripts/client_secret.json, scripts/.youtube_token.json)
const UPLOADER = process.env.YOUTUBE_UPLOADER_DIR ?? "";
const START_SLUG = "103-ep1-part1";
const PLAYLIST_TITLE = "Link! Like! Love Live! activity records with the Project Sekai cast";
// the reader's default translation order (App.tsx DEFAULT_TRANSLATION_ORDER), as the render uses
const TRANSLATION_ORDER = ["en_riimuda", "en_idolst", "en_hasuko"];
const PRESET = CAST_PRESETS[0];
const MAX_ATTEMPTS = 3;
const PRIVACY = "unlisted"; // videos and the playlist (an unaudited API project may still lock uploads to private)
// bump when the render pipeline changes: a part rendered by an older one is rendered again
const RENDER_VERSION = "unity-retarget-4"; // 2: hand props in the stand-in's hand; 3: game Avatar twist, Unity hand frames; 4: main at #236 (openings, reverb, the movie, contact hand IK, hips 1:1)

const argv = process.argv.slice(2);
const opt = (name: string, def?: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : def;
};
const maxUploads = Number(opt("max", "6"));
const only = opt("only");
const noUpload = argv.includes("--no-upload");
const dryRun = argv.includes("--dry-run");
const keep = argv.includes("--keep");

interface TranslationSource { id: string; lang: string; attribution: string }
interface CatalogEntry {
  slug: string;
  term: string;
  month: string;
  seriesTitleEn: string;
  partTitleEn: string;
  descriptionEn: string;
  translationSources: TranslationSource[];
  castCharacters?: { characterId?: number; nameEn: string; name: string }[];
}
interface PartState {
  /** "replace": re-render and re-upload a part, then delete the video in `replaces` */
  status: "uploaded" | "rendered" | "failed" | "skipped" | "replace";
  replaces?: string;
  /** RENDER_VERSION of the MP4 a "rendered" part kept */
  renderVersion?: string;
  videoId?: string;
  title?: string;
  inPlaylist?: boolean;
  attempts?: number;
  reason?: string;
  at?: string;
}
interface Manifest { playlistId?: string; parts: Record<string, PartState> }

const log = (...a: unknown[]) => console.log(new Date().toISOString(), ...a);
const manifest: Manifest = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, "utf8")) : { parts: {} };
const save = () => {
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + "\n");
};

const catalog: CatalogEntry[] = JSON.parse(readFileSync(join(ROOT, "public/data/catalog.json"), "utf8")).episodes;
const modelsPath = join(ROOT, "public/assets/pjsk/models.json");
if (!existsSync(modelsPath)) await gcloudCp([["pjsk/models.json", modelsPath]]);
const models: { id: string; name: string }[] = JSON.parse(readFileSync(modelsPath, "utf8"));
const modelName = (id: string) => models.find((m) => m.id === id)?.name ?? id;

// ---------------------------------------------------------------- assets

function gcloudCp(pairs: [string, string][]) {
  // a few gcloud processes at a time (one call per file keeps the bucket layout)
  const queue = [...pairs];
  const failed: string[] = [];
  const run = (): Promise<void> => {
    const next = queue.shift();
    if (!next) return Promise.resolve();
    const [rel, dest] = next;
    mkdirSync(dirname(dest), { recursive: true });
    return new Promise<void>((res) => {
      const p = spawn("gcloud", ["storage", "cp", "-q", `${BUCKET}/${rel}`, dest], { stdio: "ignore" });
      p.on("close", (code) => {
        if (code !== 0) failed.push(rel);
        res();
      });
    }).then(run);
  };
  return Promise.all(Array.from({ length: 8 }, run)).then(() => failed);
}

/** Every /assets/ file the part's scenario references, plus its stand-ins' models. */
async function fetchAssets(slug: string, castModels: string[]): Promise<string[]> {
  const scenario = JSON.parse(readFileSync(join(ROOT, `public/data/scenarios/${slug}.json`), "utf8"));
  const rels = new Set<string>();
  const walk = (o: unknown) => {
    if (typeof o === "string") {
      const m = /^\/assets\/(.+\.[a-z0-9]+)$/i.exec(o);
      if (m) rels.add(decodeURIComponent(m[1]));
    } else if (Array.isArray(o)) o.forEach(walk);
    else if (o && typeof o === "object") Object.values(o).forEach(walk);
  };
  walk(scenario);
  for (const id of castModels) rels.add(`pjsk/3d/model/${id}/${id}.glb`);
  const missing = [...rels].filter((r) => !existsSync(join(ROOT, "public/assets", r)));
  if (missing.length) log(`${slug}: fetching ${missing.length} of ${rels.size} assets`);
  // parallel copies through a slow proxy fail now and then: retry those one at a time before
  // calling them missing from the bucket
  let failed = await gcloudCp(missing.map((r) => [r, join(ROOT, "public/assets", r)]));
  for (let attempt = 0; attempt < 2 && failed.length; attempt++) {
    const retry = failed;
    failed = [];
    for (const r of retry) failed.push(...(await gcloudCpOne(r, join(ROOT, "public/assets", r))));
  }
  return failed;
}

function gcloudCpOne(rel: string, dest: string): Promise<string[]> {
  mkdirSync(dirname(dest), { recursive: true });
  return new Promise((res) => {
    const p = spawn("gcloud", ["storage", "cp", "-q", `${BUCKET}/${rel}`, dest], { stdio: "ignore" });
    p.on("close", (code) => res(code === 0 ? [] : [rel]));
  });
}

// ---------------------------------------------------------------- dev server

async function startServer(): Promise<{ url: string; proc: ChildProcess }> {
  const port = 5300 + Math.floor(Math.random() * 400);
  const proc = spawn("npx", ["vite", "--port", String(port), "--strictPort", "--host", "127.0.0.1"], {
    cwd: ROOT,
    env: { ...process.env, NO_HMR: "1" },
    stdio: "ignore",
  });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    try {
      if ((await fetch(`${url}/render.html`)).ok) return { url, proc };
    } catch {
      // not up yet
    }
  }
  proc.kill();
  throw new Error("dev server didn't start");
}

// ---------------------------------------------------------------- metadata

function translationOf(e: CatalogEntry): TranslationSource | null {
  return (
    TRANSLATION_ORDER.map((id) => e.translationSources.find((s) => s.id === id)).find(Boolean) ??
    e.translationSources.find((s) => s.lang === "en") ??
    null
  );
}

function partNumber(slug: string): string {
  return /part(\d+)$/.exec(slug)?.[1] ?? "";
}

function metadata(e: CatalogEntry, cast: [string, string][]) {
  const termShort = /^(\d+(?:st|nd|rd|th))/.exec(e.term)?.[1];
  const head = `Hasunosora ${termShort ? termShort + " Term " : ""}`;
  const tail = ` Part ${partNumber(e.slug)} (Project Sekai cast) [EN/JP]`;
  let series = e.seriesTitleEn || e.slug;
  if ((head + series + tail).length > 100) series = series.slice(0, 100 - head.length - tail.length - 1).trimEnd() + "…";
  const title = head + series + tail;
  const tr = translationOf(e);
  const castLine = cast.map(([hasu, model]) => `${modelName(model)} as ${hasu}`).join(", ");
  const clean = (s: string) => s.replace(/[<>]/g, ""); // YouTube rejects angle brackets
  const description = clean(
    [
      `${e.seriesTitleEn} — ${e.partTitleEn}`,
      `Link! Like! Love Live! activity record, ${e.term || "bonus"}${e.month ? ", " + e.month : ""}.`,
      "",
      `The Hasunosora Girls' High School School Idol Club's story replayed in a 3D web story reader, with the cast swapped for Project Sekai models${castLine ? ": " + castLine : ""}. Same story, voices, cameras and motions as the game.`,
      ...(e.descriptionEn ? ["", e.descriptionEn] : []),
      "",
      "Rendered frame by frame from the reader (hasu-web-reader), with the reader's side-by-side English/Japanese subtitles.",
      "",
      "Credits:",
      "- Story, voices, music and stage: Link! Like! Love Live! (© Project Lovelive! Hasunosora)",
      "- Character models: Project Sekai: Colorful Stage! feat. Hatsune Miku (© SEGA / © Colorful Palette / © Crypton Future Media)",
      ...(tr ? [`- English translation: ${tr.attribution}`] : []),
      "",
      "Fan-made, non-commercial.",
    ].join("\n")
  );
  return { title, description };
}

// ---------------------------------------------------------------- YouTube

function upload(mp4: string, title: string, description: string): { videoId?: string; quota?: boolean; error?: string } {
  if (!UPLOADER) return { error: "set YOUTUBE_UPLOADER_DIR to the uploader's checkout" };
  // the uploader rewrites its token after a refresh; work on private copies (some sandboxes can't
  // write into the uploader checkout) and put the refreshed token back when allowed
  const tmp = mkdtempSync(join(tmpdir(), "pjsk-yt-"));
  const secrets = join(UPLOADER, "scripts/client_secret.json");
  const token = join(UPLOADER, "scripts/.youtube_token.json");
  copyFileSync(secrets, join(tmp, "client_secret.json"));
  copyFileSync(token, join(tmp, "token.json"));
  const r = spawnSync(
    "uv",
    ["run", "--script", "scripts/youtube_upload.py", "--video", mp4, "--title", title, "--description", description, "--privacy", PRIVACY, "--yes", "--no-browser",
      "--client-secrets", join(tmp, "client_secret.json"), "--token", join(tmp, "token.json")],
    { cwd: UPLOADER, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }
  );
  try {
    copyFileSync(join(tmp, "token.json"), token);
  } catch {
    // read-only here; the old token's refresh token still works
  }
  rmSync(tmp, { recursive: true, force: true });
  const out = `${r.stdout}\n${r.stderr}`;
  const id = /Video ID\s*:\s*(\S+)/.exec(out)?.[1];
  if (id) return { videoId: id };
  return { quota: /quotaExceeded|uploadLimitExceeded/.test(out), error: out.trim().split("\n").slice(-3).join(" | ") };
}

function playlist(args: string[]): string | null {
  const r = spawnSync("uv", ["run", "--script", join(ROOT, "scripts/youtube_playlist.py"), ...args], { encoding: "utf8" });
  if (r.status !== 0) {
    log(`playlist ${args[0]} failed: ${(r.stderr || r.stdout).trim().split("\n").pop()}`);
    return null;
  }
  return r.stdout.trim().split("\n").pop() ?? "";
}

function syncPlaylist() {
  if (noUpload || dryRun) return;
  if (!manifest.playlistId) {
    const id = playlist(["create", "--privacy", PRIVACY, "--title", PLAYLIST_TITLE, "--description", "Every part of the activity records, replayed in the hasu-web-reader with Project Sekai models."]);
    if (!id) return;
    manifest.playlistId = id;
    save();
    log(`created playlist ${id}`);
  }
  // in story order, anything uploaded but not yet in the playlist, at its place among those that are
  // (a re-uploaded part goes back where it was)
  for (const e of order) {
    const st = manifest.parts[e.slug];
    if (st?.status !== "uploaded" || st.inPlaylist || !st.videoId) continue;
    const position = order.slice(0, order.indexOf(e)).filter((x) => manifest.parts[x.slug]?.inPlaylist).length;
    if (playlist(["add", "--playlist", manifest.playlistId, "--video", st.videoId, "--position", String(position)]) === null) return;
    st.inPlaylist = true;
    save();
  }
}

// ---------------------------------------------------------------- main

const start = Math.max(0, catalog.findIndex((e) => e.slug === START_SLUG));
const order = [...catalog.slice(start), ...catalog.slice(0, start)];
const todo = order.filter((e) => {
  if (only) return e.slug === only;
  const st = manifest.parts[e.slug];
  return (
    !st ||
    st.status === "replace" ||
    (st.status === "failed" && (st.attempts ?? 0) < MAX_ATTEMPTS) ||
    (st.status === "rendered" && !noUpload)
  );
});
log(`${todo.length} parts to do; up to ${maxUploads} uploads this run${noUpload ? " (no upload)" : ""}${dryRun ? " (dry run)" : ""}`);

let server: { url: string; proc: ChildProcess } | null = null;
let bakeStarted = Date.now();
let uploads = 0;
syncPlaylist();
try {
  for (const e of todo) {
    if (uploads >= maxUploads) break;
    const st: PartState = manifest.parts[e.slug] ?? { status: "failed", attempts: 0 };
    if (!e.translationSources.some((s) => s.lang === "en")) {
      manifest.parts[e.slug] = { status: "skipped", reason: "no English translation", at: new Date().toISOString() };
      save();
      log(`${e.slug}: skipped (no English translation)`);
      continue;
    }
    // the part's characters (id -> English name) from its scenario, as the cast swap keys them
    const people = new Map<string, string>();
    const scenario = JSON.parse(readFileSync(join(ROOT, `public/data/scenarios/${e.slug}.json`), "utf8"));
    for (const t of scenario.turns) {
      for (const c of Object.values(t.stateBefore.characters) as { characterId: number; nameEn?: string; name: string }[]) {
        if (!people.has(String(c.characterId))) people.set(String(c.characterId), c.nameEn || c.name);
      }
    }
    const mapped = [...people].filter(([id]) => PRESET.cast[id]);
    const cast = mapped.map(([id, name]) => [name, PRESET.cast[id]] as [string, string]);
    const castArg = mapped.map(([id]) => `${id}:${PRESET.cast[id]}`).join(",");
    const { title, description } = metadata(e, cast);
    if (dryRun) {
      log(`${e.slug}: would render --cast ${castArg || "(none)"}\n  ${title}`);
      uploads++;
      continue;
    }

    let mp4 = st.status === "rendered" && st.renderVersion === RENDER_VERSION ? join(RENDERS, `${e.slug}.mp4`) : "";
    if (!mp4 || !existsSync(mp4)) {
      const failed = await fetchAssets(e.slug, mapped.map(([id]) => PRESET.cast[id]));
      if (failed.length) log(`${e.slug}: ${failed.length} assets not in the bucket (first: ${failed[0]})`);
      if (mapped.length) {
        log(`${e.slug}: baking motions`);
        bakeStarted = Date.now();
        const b = spawnSync("uv", ["run", "--script", "scripts/pjsk_bake_motions.py", "--parts", e.slug], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
        if (b.status !== 0) {
          manifest.parts[e.slug] = { status: "failed", attempts: (st.attempts ?? 0) + 1, reason: `bake: ${(b.stderr || b.stdout).trim().split("\n").slice(-2).join(" | ").slice(0, 400)}`, at: new Date().toISOString() };
          save();
          log(`${e.slug}: bake failed: ${manifest.parts[e.slug].reason}`);
          continue;
        }
        log(`${e.slug}: ${b.stdout.trim().split("\n").pop()}`);
      }
      server ??= await startServer();
      log(`${e.slug}: rendering (${castArg || "original cast"})`);
      const r = spawnSync(
        "node",
        ["--experimental-strip-types", "scripts/render_story.ts", e.slug, "--cast", castArg, "--url", server.url, "--out", RENDERS],
        { cwd: ROOT, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }
      );
      const out = `${r.stdout}\n${r.stderr}`;
      const made = /(\S+\.mp4) \(/.exec(out)?.[1];
      if (r.status !== 0 || !made) {
        manifest.parts[e.slug] = { status: "failed", attempts: (st.attempts ?? 0) + 1, reason: out.trim().split("\n").filter((l) => !/^\s+at /.test(l)).slice(-2).join(" | ").slice(0, 400), at: new Date().toISOString() };
        save();
        log(`${e.slug}: render failed: ${manifest.parts[e.slug].reason}`);
        continue;
      }
      // a stable name for the part; drop the intermediate stage files
      const tag = made.slice(0, -".mp4".length);
      mp4 = join(RENDERS, `${e.slug}.mp4`);
      spawnSync("mv", [made, mp4]);
      for (const p of [`${tag}.h264`, `${tag}.wav`, `${tag}_subs`]) rmSync(p, { recursive: true, force: true });
      manifest.parts[e.slug] = { status: "rendered", renderVersion: RENDER_VERSION, title, replaces: st.replaces, at: new Date().toISOString() };
      save();
      log(`${e.slug}: rendered ${mp4}`);
    }
    if (noUpload) continue;

    // a dropped connection (e.g. SSLEOFError through a proxy) fails the whole resumable upload; it
    // creates no video, so retry a couple of times before leaving the part for the next run
    let res = upload(mp4, title, description);
    for (let attempt = 2; !res.videoId && !res.quota && attempt <= 3; attempt++) {
      log(`${e.slug}: upload attempt ${attempt - 1} failed (${res.error?.slice(-120)}); retrying in 30 s`);
      await new Promise((r) => setTimeout(r, 30_000));
      res = upload(mp4, title, description);
    }
    if (!res.videoId) {
      log(`${e.slug}: upload failed${res.quota ? " (quota): stopping for today" : ""}: ${res.error}`);
      if (res.quota) break;
      continue;
    }
    const replaced = manifest.parts[e.slug]?.replaces ?? st.replaces;
    manifest.parts[e.slug] = { status: "uploaded", videoId: res.videoId, title, at: new Date().toISOString() };
    save();
    uploads++;
    log(`${e.slug}: uploaded https://youtu.be/${res.videoId}`);
    if (!keep) rmSync(mp4, { force: true });
    syncPlaylist();
    // the new video is up and in the playlist: delete the one it replaces (removes it from the playlist too)
    if (replaced && replaced !== res.videoId) {
      const del = playlist(["delete-video", "--video", replaced]);
      log(`${e.slug}: ${del === null ? "couldn't delete" : "deleted"} the old video ${replaced}`);
    }
    // the site loads the same baked motions from the bucket (dev-key prefix pjsk/): copy what this
    // run's bake wrote (new or re-baked by a newer BAKE_VERSION), with the model's hands.json / bake.json
    for (const [id] of mapped) {
      const model = PRESET.cast[id];
      const dir = join(ROOT, "public/assets/pjsk/3d/motions", model);
      if (!existsSync(dir)) continue;
      const files = readdirSync(dir)
        .filter((f) => f.endsWith(".json") || (f.endsWith(".glb") && statSync(join(dir, f)).mtimeMs >= bakeStarted))
        .map((f) => join(dir, f));
      if (!files.length) continue;
      const up = spawnSync("gcloud", ["storage", "cp", "-q", "-Z", "--cache-control=public, max-age=604800", ...files, `${BUCKET}/pjsk/3d/motions/${model}/`], { encoding: "utf8" });
      if (up.status !== 0) log(`${e.slug}: motion upload for ${model} failed: ${up.stderr.trim().split("\n").pop()}`);
    }
  }
} finally {
  server?.proc.kill();
}
log(`done: ${uploads} uploaded`);
