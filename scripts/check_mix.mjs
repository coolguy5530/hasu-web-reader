// Checks the calls (src/live/mixData.ts) against every Fes×LIVE karaoke.json in a local asset store: every karaoke song
// has a state, every placement finds its lyric in every performance it applies to, gaps are long enough, rows have
// romaji with as many tokens as the kana, and every placement credits a source. Local only (CI has no karaoke data).
//   node --experimental-strip-types scripts/check_mix.mjs [path/to/public/assets/live]
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { MIX_DATA, MIX_SOURCES } from "../src/live/mixData.ts";
import { resolveSongMix, tokenCount } from "../src/live/mix.ts";

const root = process.argv[2] ?? join(process.env.HOME, "github/hasu-web-reader/public/assets/live");
const problems = [];
const note = (s) => problems.push(s);

for (const [slug, def] of Object.entries(MIX_DATA.defs)) {
  for (const row of [def.leadIn, ...def.rows].filter(Boolean)) {
    if (tokenCount(row) !== row.romaji.trim().split(/\s+/).length) note(`def ${slug}: tokens differ: ${row.ja} / ${row.romaji}`);
  }
}
for (const [id, sm] of Object.entries(MIX_DATA.songs)) {
  for (const p of sm.placements ?? []) {
    if (!p.sources.length) note(`${sm.titleJa} ${p.section}: no source`);
    for (const s of p.sources) if (!MIX_SOURCES[s]) note(`${sm.titleJa} ${p.section}: unknown source ${s}`);
    if (p.mix && !MIX_DATA.defs[p.mix]) note(`${sm.titleJa} ${p.section}: unknown mix ${p.mix}`);
    for (const row of [p.leadIn, ...(p.rows ?? [])].filter(Boolean)) {
      if (tokenCount(row) !== row.romaji.trim().split(/\s+/).length) note(`${sm.titleJa} ${p.section}: tokens differ: ${row.ja} / ${row.romaji}`);
    }
  }
  if (sm.state === "placements" && !sm.placements?.length) note(`${id} ${sm.titleJa}: placements state with none`);
}

// performances that stop partway (live, songId, which performance of it in that live): fes-20251031's first Dream
// Believers ends in verse 2 (docs/live-viewer.md, SONG_FIXES)
const PARTIAL = new Set(["fes-20251031 502 #1"]);

const seen = new Set();
let perfs = 0;
for (const live of readdirSync(root).filter((d) => d.startsWith("fes-")).sort()) {
  const f = join(root, live, "karaoke.json");
  if (!existsSync(f)) continue;
  const k = JSON.parse(readFileSync(f, "utf8"));
  const nth = new Map();
  for (const song of k.songs.sort((a, b) => a.start - b.start)) {
    song.lines.sort((a, b) => a.s - b.s);
    nth.set(song.songId, (nth.get(song.songId) ?? 0) + 1);
    perfs++;
    if (song.songId === undefined) {
      note(`${live} ${song.titleJa}: no songId`);
      continue;
    }
    seen.add(song.songId);
    const sm = MIX_DATA.songs[song.songId];
    if (!sm) {
      note(`${live} ${song.songId} ${song.titleJa}: no state in mixData.ts`);
      continue;
    }
    if (sm.state !== "placements" || (sm.version && !song.titleJa.includes(sm.version))) continue;
    // the viewer's two views, then everything (hardcore too: no view shows it, but keep it resolving)
    for (const [label, filter] of [["mix", { mix: true }], ["calls", { mix: false }], ["all", { mix: true, hardcore: true }]]) {
      const hardcore = label !== "mix";
      const misses = [];
      const res = resolveSongMix(MIX_DATA, song, filter, misses);
      if (!PARTIAL.has(`${live} ${song.songId} #${nth.get(song.songId)}`)) for (const p of misses) note(`${live} ${song.titleJa} ${p.section}${hardcore ? ` (${label})` : ""}: lyric not found`);
      for (const m of res) {
        const len = m.end - m.start;
        if (m.placement.layer === "mix" && len < 1.5) note(`${live} ${song.titleJa} ${m.placement.section} ${m.nameJa}: only ${len.toFixed(2)} s`);
        if (m.placement.layer === "call" && len < 0.6) note(`${live} ${song.titleJa} ${m.placement.section} ${m.nameJa}: only ${len.toFixed(2)} s`);
        if (len > 40) note(`${live} ${song.titleJa} ${m.placement.section} ${m.nameJa}: ${len.toFixed(1)} s, suspiciously long`);
      }
      if (!hardcore) {
        console.log(`${live} ${song.titleJa}`);
        for (const m of res) {
          const rows = m.rows.reduce((n, r) => n + tokenCount(r.row), 0);
          console.log(`  ${m.start.toFixed(2).padStart(8)}-${m.end.toFixed(2).padStart(8)} ${(m.end - m.start).toFixed(1).padStart(5)} s ${m.placement.section} ${m.nameJa} (${rows} tokens${m.leadIn ? ", lead-in" : ""})`);
        }
      }
    }
  }
}
console.log(`\n${perfs} performances, ${seen.size} songs`);
if (problems.length) {
  console.log(`\n${problems.length} problems:`);
  for (const p of problems) console.log(`  ${p}`);
  process.exit(1);
}
console.log("ok");
