#!/usr/bin/env node
/**
 * Reference values from hasu-web-reader's own live viewer code for a concert's song lighting (M17b, issue #65):
 * out/live-reference/<live>-lighting.json, git-ignored like everything made from the game's data.
 *
 * It reads hasu-web-reader's src/live/{stageLighting,dmx,lightLookAt,segments,humanoid,avatarTwist,unityMath}.ts at a
 * git ref (default origin/main; read-only: `git show`, nothing is written there), copies them to a scratch folder with
 * their relative imports given a .ts extension, `three` taken from that checkout's node_modules and its
 * engine/gamePropMaterial and engine/roomBgMaterial stubbed (stageLighting.ts imports names from them that rendererValue
 * doesn't use), and runs
 * them under node (--experimental-transform-types) on the concert's exports (renderers.json, dmx.json + dmx/), at fixed
 * times of every timeline:
 * - venue: StageLighting.rendererValue for every renderer track's target and property (colour rgba or float);
 * - avatar: the values each avatar track hands to applyAvatar (colours, floats, vectors; null where no clip is in force),
 *   keyed by the track's name and its occurrence among the timeline's avatar tracks;
 * - dmx: DmxEngine.update, then each fixture's setter state [pan, tilt, dim, r, g, b, beam zoom, beam range, gobo alpha,
 *   roll angle] and the shader globals.
 * CampusBudsLightingTest plays the same timelines from the game's bundles in Unity and compares.
 *
 * Usage: node --experimental-transform-types tools/lighting_reference.mjs [live] [--ref origin/main]
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, existsSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const project = join(here, "..");
const args = process.argv.slice(2);
const refAt = args.indexOf("--ref");
const ref = refAt >= 0 ? args[refAt + 1] : "origin/main";
const live = args.find((a, i) => !a.startsWith("--") && (refAt < 0 || i !== refAt + 1)) ?? "fes-20251228";
const checkout = process.env.HASU_WEB_READER ?? join(homedir(), "github", "hasu-web-reader");
const store = process.env.HASU_ASSET_STORE ?? join(checkout, "public", "assets");
const base = join(store, "live", live);

// ------------------------------------------------------------------ the browser's modules, at the ref
const sha = execFileSync("git", ["-C", checkout, "rev-parse", ref], { encoding: "utf8" }).trim();
const scratch = join(tmpdir(), `hasu-campus-lighting-ref-${sha.slice(0, 12)}`);
mkdirSync(join(scratch, "live"), { recursive: true });
mkdirSync(join(scratch, "engine"), { recursive: true });
mkdirSync(join(scratch, "node_modules"), { recursive: true });
if (!existsSync(join(scratch, "node_modules", "three"))) symlinkSync(join(checkout, "node_modules", "three"), join(scratch, "node_modules", "three"));
writeFileSync(join(scratch, "package.json"), '{"type":"module"}');
writeFileSync(join(scratch, "engine", "gamePropMaterial.ts"), 'export const LIGHTBAKE_SHADER = "";\nexport function propSide() { return 0; }\n');
// (stageLighting.ts re-exports the room background's material from here; unused)
writeFileSync(join(scratch, "engine", "roomBgMaterial.ts"), 'export const ROOM_BG_SHADER = "";\nexport function createRoomBgMaterial() {}\nexport function isRoomBg() { return false; }\n');
for (const name of ["stageLighting", "dmx", "lightLookAt", "segments", "humanoid", "avatarTwist", "unityMath"]) {
  const src = execFileSync("git", ["-C", checkout, "show", `${sha}:src/live/${name}.ts`], { encoding: "utf8" });
  writeFileSync(join(scratch, "live", `${name}.ts`),
    src.replace(/from "(\.\.?\/[A-Za-z\/]+?)(\.ts)?"/g, 'from "$1.ts"'));
}
const load = (name) => import(pathToFileURL(join(scratch, "live", `${name}.ts`)).href);
const { StageLighting } = await load("stageLighting");
const { DmxEngine } = await load("dmx");

// ------------------------------------------------------------------ the concert
const index = JSON.parse(readFileSync(join(base, "index.json"), "utf8"));
const renderers = JSON.parse(readFileSync(join(base, "renderers.json"), "utf8"));
const dmx = JSON.parse(readFileSync(join(base, "dmx.json"), "utf8"));
const segments = index.timelines.map((t) => ({ start: t.start, timeline: t.timeline }));

// each timeline once: its first segment, and the times checked in it (seconds from its start)
const seen = new Set();
const checks = [];
for (let i = 0; i < index.timelines.length; i++) {
  const t = index.timelines[i];
  if (seen.has(t.timeline)) continue;
  seen.add(t.timeline);
  const length = (index.timelines[i + 1]?.start ?? index.duration) - t.start;
  const times = [...new Set([5, 20, 60, 100, 150, 200, length * 0.5].filter((s) => s < length - 0.5).map((s) => Math.round(s * 1000) / 1000))].sort((a, b) => a - b);
  checks.push({ timeline: t.timeline, kind: t.kind, start: t.start, length, times });
}

// venue renderer values (rendererValue reads only the tracks: no materials, no textures loaded)
const lighting = new StageLighting({ ...renderers, textures: {} }, segments, () => [], "", (track, values) => {
  avatarNow.push({ track, values });
});
let avatarNow = [];
const round = (x) => (typeof x === "number" ? Math.round(x * 1e6) / 1e6 : x);

// the DMX engine: timelines read from the store; no time budget (a jump plays all the way)
const engine = new DmxEngine(dmx, segments, async (path) => JSON.parse(readFileSync(join(base, path), "utf8")));
engine.budgetMs = 1e9;

const out = { live, ref: sha, timelines: [] };
for (const c of checks) {
  const tl = renderers.timelines[c.timeline];
  const tracks = tl?.tracks ?? [];
  const venue = tracks.filter((k) => k.kind === "renderer" && k.targets);
  // avatar tracks keyed by name and occurrence
  const occ = new Map();
  const avatarKeys = new Map();
  for (const k of tracks.filter((x) => x.kind === "avatar")) {
    const n = occ.get(k.name) ?? 0;
    occ.set(k.name, n + 1);
    avatarKeys.set(k, `${k.name}#${n}`);
  }
  const entry = { timeline: c.timeline, kind: c.kind, start: c.start, length: c.length, samples: [] };
  for (const s of c.times) {
    const T = c.start + s;
    const sample = { t: s, venue: [], avatar: {}, dmx: null };
    for (const k of venue) {
      for (const path of k.targets) {
        for (const prop of [...k.colors, ...k.floats]) {
          const v = lighting.rendererValue(path, prop, T);
          if (v !== null) sample.venue.push([path, prop, Array.isArray(v) ? v.map(round) : round(v)]);
        }
      }
    }
    // dedupe (a path and property listed by several tracks: rendererValue already gives the last in force)
    sample.venue = [...new Map(sample.venue.map((x) => [`${x[0]}|${x[1]}`, x])).values()];
    avatarNow = [];
    lighting.update(T);
    for (const { track, values } of avatarNow) {
      sample.avatar[avatarKeys.get(track)] = {
        colors: values.colors.map((v) => v && v.map(round)), floats: values.floats.map((v) => (v === null ? null : round(v))),
        vectors: values.vectors.map((v) => v && v.map(round)),
      };
    }
    for (let tries = 0; tries < 1000; tries++) {
      engine.update(T);
      if (engine.ready) break;
      await new Promise((r) => setTimeout(r, 0));
    }
    if (!engine.ready) throw new Error(`dmx not ready at ${c.timeline} ${s}`);
    const fixtures = {};
    for (const [id, f] of engine.fixtures) {
      const st = f.s;
      fixtures[id] = [st.pan, st.tilt, st.dim, st.r, st.g, st.b, st.beamScale[3], st.beamScale[4], st.goboAlpha, st.rollAngle].map(round);
    }
    sample.dmx = { sequences: !!dmx.timelines[c.timeline], beam: round(engine.beamIntensity), gobo: round(engine.goboIntensity), fixtures };
    entry.samples.push(sample);
  }
  out.timelines.push(entry);
  console.log(`${c.timeline} (${c.kind}): ${c.times.length} times, ${venue.length} venue tracks, ${avatarKeys.size} avatar tracks`);
}
const dir = join(project, "out", "live-reference");
mkdirSync(dir, { recursive: true });
const file = join(dir, `${live}-lighting.json`);
writeFileSync(file, JSON.stringify(out));
console.log(`${file}: ${out.timelines.length} timelines`);
