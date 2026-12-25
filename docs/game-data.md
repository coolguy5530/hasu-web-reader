# The game's data and code

Where the raw game data comes from, how to open it, the ids it uses, and how to read the game's
own code. Everything here is git-ignored game data under `data-inspect/` and `.inspect-tmp/`;
never commit it. The bucket that stores and serves our exports is in `docs/asset-server.md`.

## Where assets come from

| Layer | What it is |
| --- | --- |
| Raw game data (`data-inspect/`) | Dumps of the game's asset server `assets.link-like-lovelive.app`: `llll-assets-ios.7z` (Unity asset bundles) and `llll-assets-raw.7z` (audio/text/video); the other dumps (`android`, `feslive`, `with_meets`, …) are in the bucket's `dump/` (`gs://hasu-archive-assets/dump/`). `ios-full/ios/` is fully extracted (49,007 bundles, hashed names like `ios/tq/tq374hp…`). |
| Bundle index (`.inspect-tmp/ios_index.jsonl`) | One JSON line per bundle: `file`, `cabs`, `deps`, `containers` (asset ids such as `mot_00_01060`), `types` (Unity object counts). Grep it to find which bundle holds an asset. |
| hamproductions' asset index | `data_cache/model_viewer_context.json` (asset id → `glbPath`, `textureDir`, `textures`, `textureMap`, `extraGlbs`, `metadata.characterName`). The build still takes costume GLB paths from it (our exports at those paths); no prop uses it since 2026-12-15, and every costume, motion and prop is our own export. Never fetch from their `llll-card` bucket. |
| Our store | `public/assets/` ⇄ `gs://hasu-archive-assets` (same layout; `docs/asset-server.md`). `scripts/update_store_manifest.sh` lists the bucket's voice clips, icons, motions and props into `data_cache/asset_store_manifest.txt` (committed), which the scenario build checks instead of the local cache; re-run it after uploading. |

**Where the dumps come from.** The community MEGA folder
`https://mega.nz/folder/ODpmFLjC#y0cayHNmpPBiUImPhQVR4w` has `Assets/` (the 7z dumps and
`archive/`; our older link `KSQ2GAjA` is this subfolder), `Metadata/` (resource catalogs, the API's
archive / gacha details, the 5.1.0 masterdata schema), `Captures/` (HAR files), `Apps/` (decrypted
IPAs/APKs for 4.12.0, 5.0.1 and 5.1.0) and `Patches/`. `.inspect-tmp/tools/mega/mega_folder.py
list|get` downloads single files. The metadata we use is in `data-inspect/mega-metadata/`.

## Ids

- **Script ids** `TTTEEEPP`: `10300101` = 103rd term, episode 001, part 01. URL/data-file slug
  `103-ep1-part1` (`src/storySlug.ts`, `slug_for_script_id` in `scripts/build_scenarios.py`).
- **Character ids**: 1031 Kaho, 1032 Sayaka, 1033 Rurino, 1021 Kozue, 1022 Tsuzuri, 1023 Megumi,
  1041 Ginko, 1042 Kosuzu, 1043 Hime, 1051 Izumi, 1052 Ceras, 1011 Sachi; NPCs use 9xxx
  (9009 = the dorm mother, 寮母).
- **Costume ids** `3d_costume_1001<charId><variant>`: `3d_costume_1001103101` = Kaho in the
  school uniform used in episode 1. Unity names: `SCSch011Kah` (body), `SCSch011Kah_Face_normal`.

## Working with the raw data

**Python tooling is uv.** `pyproject.toml` pins `UnityPy==1.25.4` and numpy (the `data`
group adds `wordfreq` for rebuilding `data_cache/wordfreq_ja.json`). Run scripts with
`uv run scripts/<name>.py …`, and use `uv run python -I` for ad-hoc code that reads the dump
(it's untrusted data). `npm run build-scenarios` / `cache-assets` already go through uv.

**Opening bundles.** The iOS bundles start with a 2-byte prefix (`AB 00`) before the
`UnityFS` signature, so UnityPy can't open the files as they are: strip the prefix and load the bytes
(`BundleIndex.load_env` in `scripts/unity_assets.py`). Find the bundle for an asset id with the
index (`containers`); rebuild the index with
`uv run scripts/build_bundle_index.py .inspect-tmp/ios_index.jsonl data-inspect/ios-full/ios`.
Clips and Avatars are self-contained; meshes and materials reference other bundles through
`deps` (CAB names, `BundleIndex.by_cab`). `read_typetree()` gives plain dicts.

**Story scripts.** The game loads a part as the raw file `story_main_{0:D8}.txt`. The full scripts
(all 398 parts, every stage command) come from `story_main_txt.zip`, sent to the user directly;
unzip it to `data-inspect/story_main_txt/`. A copy is in the bucket (`gs://hasu-archive-assets/dump/story_main_txt.zip`).
`scripts/build_scenarios.py` and the exporters (`export_motions`, `export_voices`, `export_item_sockets`, `export_stills`,
`export_story_movies`, `export_novel_font`, `voice_durations`, `cache_episode_assets`) read them from
`data-inspect/story_main_txt/`, as `utf-8-sig`: 227 of the 398 start with a byte-order mark, and read as plain `utf-8`
the command on line 1 was dropped (until 2026-12-16: 66 opening `暗転_イン`, 5 `キャラ表示`, 4 `BGM再生`, 3 `SE再生`,
1 `ブラックアウト_イン`; 19 more parts open with `スナップショット設定`/`解除`, which the build doesn't handle yet). In `llll-assets-raw.7z`
they are among the encrypted raw files (below).

**Decoding raw assets (Hailstorm).** `llll-assets-raw.7z` (`raw/xx/<26 base32 chars>`) is named
and keyed by the resource catalog, which the 7z dumps don't include. The decrypted R2606002 catalog
(client 5.1.0) is in the MEGA folder's `Metadata/Versions/{iOS,Android}/` as `manifest.sqlite`;
we use `data-inspect/mega-metadata/ios/R2606002/manifest.sqlite`. Its
`record(label, type, resource_type, priority, size, checksum, seed)` table covers every raw file.
Verified on 2026-12-07 against the 5.1.0 code: all 5,603 raw records match a dump file of the same
size, and `story_main_10400703.txt` decodes byte-identical to `story_main_txt.zip`. The decoder
(`uv run --group data --with lz4 python -I .inspect-tmp/tools/hailstorm/hailstorm.py <manifest.sqlite> <label> <in> <out>`)
and its notes are in `.inspect-tmp/tools/hailstorm/`.
- File name (`Catalog.Entry.GetRealName`, 5.1.0 RVA 0x4E4AF1C) = lowercase unpadded base32 of
  `MD5(BE64 checksum ‖ BE64 crc64(label) ‖ LEB128 size)`. `HashLib.Crc64` is CRC-64/ECMA
  (poly `0x42F0E1EBA9EA3693`, MSB-first, init 0, no xorout) over the low byte of each UTF-16 char.
  The SQLite stores `checksum`/`seed` as signed int64.
- `resource_type` 128 (CRI `.acb/.awb/.usm`, `.mp4`) is stored plain, which is why
  `extract_cri_banks.py` works without the catalog.
- `resource_type` 192 (`EncodedBin0File`: `.txt/.tsv/.csv/.bytes`; `AssetDecoder.DecodeRaw`):
  `SHA-256(blob64 ‖ BE64 (seed & 0x7fff…) ‖ BE64 crc64(label) ‖ BE32 crc32("raw") ‖ LEB128 size)`.
  Bytes 0–15 are the AES-128 key and 16–31 the IV; decrypt with AES-CBC/PKCS7, then decompress an
  LZ4 frame. `blob64` is a `<PrivateImplementationDetails>` `FieldRVA` array: 5.1.0
  `global-metadata.dat` field-default entry 5121 (it's in `hailstorm.py`). Masterdata `.tsv`
  decode to a binary table format, and rhythm-game `.bytes` charts carry one more raw-deflate layer
  (below). The beta's Calls (MIX) overlay takes its tempos from them (`docs/live-viewer.md`, "Calls (MIX)").

**Rhythm-game charts (`scripts/decode_charts.py`).** Verified 2026-12-22 against client 5.1.0 (`dump.cs` /
`libil2cpp.so`) and the R2606002 catalog (617 `.bytes` records: 154 songs × 4 difficulties +
`rhythmgame_chart_system_preview.bytes`).
- **Naming (`RhythmGameAddresses.Chart.Address`, RVA `0x4996E04`)**:
  `rhythmgame_chart_{musicsId}_{difficulty:D2}.bytes` (`MusicScoreDifficulty`: `01` Normal, `02` Hard,
  `03` Expert, `04` Master). `musicsId` is the 6-digit id in `musics.tsv` (distinct from a live
  `index.json`'s `songId`, e.g. 雪舞う空と二秒の永遠 is `songId` 859 in `fes-20251228` and `musicsId`
  `405129`).
- **Decompression (`ChartResolver..ctor` `0x4AF19E4` → `ToBuildData` `0x4AF1984` → `DeflateCompressor.Decompress` `0x4C3E52C`)**:
  after `AssetDecoder.DecodeRaw` (Hailstorm `resource_type` 192: AES-128-CBC/PKCS7 + LZ4 frame),
  the payload is raw RFC 1951 deflate (`System.IO.Compression.DeflateStream`, Python
  `zlib.decompress(payload, -15)`) encoding a UTF-8 JSON string parsed by
  `JsonUtility.FromJson<ChartBuildData>` (`0x56FB3B4`).
- **JSON layout**:
  - Top-level keys: `Notes`, `Bpms` (`[{Bpm, Time}]`; 44 charts have BPM changes), plus authoring
    fields `Beats` (`[{Numerator, Denominator, Time}]`; 37 charts have non-4/4 meters) and `Offset`
    (non-zero on 8 charts: `-0.01` or `+0.05`, already baked into `just`/`holds`/`Bpms[].Time` and
    ignored by `ChartBuildData` at runtime).
  - `ChartNoteUnit` (`OnAfterDeserialize`, `0x4999A74`): `Uid` (`ushort`), `just` (string → `float`
    seconds), `holds` (`string[]` → `float[]` tick/end seconds; empty on non-Hold notes), and `Flags`
    (`ulong` bitfield, 28 bits used; bits 28–63 are 0 across all 388,183 raw segments).
  - `Flags` bit layout (`NoteFlagsResolver..ctor`, `0x4990570`):
    bits 0–3 `Type` (`NoteTypes`: `0` Single, `1` Hold, `2` Flick, `3` Trace),
    bits 4–9 `R1Raw`, bits 10–15 `R2Raw`, bits 16–21 `L1Raw`, bits 22–27 `L2Raw`.
    The playfield has 60 sub-lanes `0..59` left-to-right (`SlopeResolver.Inject`, `0x4C31028`, pivot
    `29.5`, `RhythmGameConsts.Mirror(x) = 59 - x`). `L1..R1` is the start span (`L1Raw < R1Raw` on
    all 388,183 notes, width `R1 - L1 + 1`); `L2..R2` is the end span on Hold notes (`0` otherwise).
  - **Hold/slide chains and combo count** (`ChartResolver.Prepare` `0x4AF11A4`, `RhythmGameConsts.IsCombine`
    `0x4996FAC`, `GetHolds` `0x49970CC`, `ChartResolver.Inject` `0x4AF0CF8`): consecutive Hold
    segments (`next.Uid > prev.Uid`, `prev.L2Raw == next.L1Raw`, `prev.R2Raw == next.R1Raw`,
    `|prev.holds[-1] - next.just| < 0.0001f`) link via `Prev`/`Next` (15,964 chains across the 617
    charts, up to 314 segments long). The chain head's `Holds` is regenerated in `float32` every half
    beat (`30 / bpm` s) from `head.Just` to `tail.Holds[-1]`, dropping the last mid-tick if
    `trunc(|end - tick| × 10000) <= 1`. `AllNoteSize` sums `1 + len(Holds)` over notes with `Prev == null`.
- **Checks (2026-12-22)**:
  - All 617/617 charts decode with `uv run --group data python -I scripts/decode_charts.py --all --write-index`
    (writes to git-ignored `.inspect-tmp/charts/` by default; uploaded 2026-12-22 to
    `gs://hasu-archive-assets/live/charts/`, 619 JSON files, 7.7 MiB gzipped); all 616/616 song charts
    match `musicscores.tsv`'s `NormalMaxCombo`–`MasterMaxCombo` exactly (0 mismatches).
  - Audio check on 雪舞う空と二秒の永遠 (`405129`, BPM 130, 120.00 s; Normal 193 / Hard 460 / Expert 628 /
    Master 981 combo): against the game's own `bgm_live_40512901.acb` (stream `…_bpm130`, audio BPM
    129.9), at 0 ms offset note times have 2.72–3.42× baseline onset energy and 14.2–14.7 ms median
    distance to the nearest onset peak (80.3–85.8% within 50 ms). Against
    `public/assets/live/fes-20251228/audio.m4a` (`start = 2536.96 s`, live BPM 130.4), onset-envelope
    cross-correlation locks all six 20 s chunks of `bgm_live_40512901.acb` at `+5.857 s` (`±10 ms`,
    i.e. `2542.82 s` in `audio.m4a` after the stage intro), where all 4 difficulties score 2.19–2.62×
    baseline with 14.0–18.0 ms median onset distance (79.8–87.5% within 50 ms). All 5 songs in
    `fes-20251228` match live audio BPM within 0.4 BPM (`405117` 140 vs 139.7, `405118` 203 vs 203.0,
    `405120` 172 vs 171.6, `405123` 171 vs 171.0, `405129` 130 vs 130.4).
  - **Fes×LIVE alignment (`scripts/align_charts.py`, `live/charts/alignments.json`)**: checked across all
    20 Fes×LIVE concerts (97 performances: 74 have a rhythm-game chart; 23 performances of 21 titles have
    none in the dump, and not only older songs: 月夜見海月, AURORA FLOWER, COMPASS and いつでも、いつまでも are
    2024–2025 songs, and 365 Days isn't in `musics.tsv` at all). All 74/74 align cleanly with zero mismatches (`0` mismatch): **34 `full`** (the game track is
    an unbroken opening segment of the full-size live performance, 48-band spectral cosine similarity
    0.74–0.92; e.g. `fes-20251228` 雪舞う空と二秒の永遠 `405129`, シアター生き様 `405123`, バイタルサイン
    `405118`) and **40 `split`** (the game track skips verse 2 / bridge and splices straight to the outro,
    so `alignments.json` gives two segments `[0..spliceChartSec]` at `audioOffsetSec` and
    `[spliceChartSec..chartEndSec]` at `outroAudioOffsetSec`; the splice is found to one 20 ms spectrum
    frame (since 2026-12-23; before, to the whole second), e.g. Dream Believers `105101` splices at
    99.20–99.32 s with `+177.8 s` skipped in all 9 of its performances). Median note-to-onset distance across all 74 aligned
    performances is ~4.6 ms (range 3.2–20.2 ms, onset enrichment 1.62–3.28× baseline).
  - **24 of the 74 use another version's chart** (`titleMatch: "version_variant"`): the dump charts only
    104期-and-later versions, so a performance titled without its version (20: 17 from October 2023 to March 2024,
    the 103期 year, and Dream Believers three times in 2025–26), `夏めきペイン（105期Ver.）` (405111 has no chart) or `Dream Believers（SAKURA Ver.）` (104119, none) gets the
    charted version of the same song (the title without its bracket, `bare_title`). A stand-in:
    `docs/data-not-from-the-dump.md`.

## The game's code (`data-inspect/client-dump-5.1.0/`)

**`dump.cs` and `libil2cpp.so` must come from the same build**; RVAs differ between versions.

| Path | What it is |
| --- | --- |
| `client-dump-5.1.0/dump.cs` (66 MB) | Il2CppDumper output for client 5.1.0 (the last version): every C# class, field (with offsets), enum, constant and method signature, with each method's `RVA`. No method bodies. |
| `client-dump-5.1.0/libil2cpp.so` (161 MB) | The matching compiled ARM64 game code. Method bodies live here at the RVA from `dump.cs`. |
| `client-dump/dump.cs`, `stringliteral.json` | The older Android **5.0.1** dump, with no matching `.so` (the `hasu-archive-mover` VM it came from is gone). **RVAs in the story sections of `docs/story-reader.md` are 5.0.1's** unless marked 5.1.0: find the method by name in the 5.1.0 `dump.cs` before disassembling. |

The 5.1.0 `global-metadata.dat` (string literals, field default / `FieldRVA` data) is in
`.inspect-tmp/llll-alfa/re/assets/bin/Data/Managed/Metadata/`. The 5.1.0 APK itself (its
`assets/bin/Data/data.unity3d` holds the built-in Unity data: story scene, URP assets,
PlayerSettings, `resources.assets`) is `.inspect-tmp/llll-alfa/dl/L4-5.1.0-localify-patched.apk`. Its `assets/Sound/` holds the CRI ACF (`acf/School_Sound.acf`: the DSP buses, their effects and the story's bus snapshots, read by `scripts/export_bus_snapshots.py`) and the title screen's banks; `lib/arm64-v8a/libcri_ware_unity.so` is CRI's native runtime (stripped; its DSPs, e.g. `CRIWARE/Reverb`, `CRIWARE/I3DL2Reverb`, live there). It runs on the arm64 `LLLL_alfa` emulator inside a small app that stands in for Unity (`scripts/capture_cri_reverb.py`, `scripts/cri_reverb/`: the plugin's `CRIWARE<hash>` entry points are named by the C# externs in `dump.cs`, e.g. `CriAtomPlugin.CRIWAREA0136359` = criAtomUnity_Initialize; CRI's public C API is exported by name), which is how the story's reverbs were recorded (`docs/story-reader.md`, "Bus snapshots") and how the SE cues' wave choice, volume and pitch were measured (`scripts/capture_cri_cues.py`, the harness's "cue" mode: "Motion sound effects" there).
Script MonoBehaviours there have no type trees: find them by the raw header (GameObject, enabled,
Script PPtr, name) and decode fields in `dump.cs` order.

How to read a method: find it in `dump.cs` (`grep -n "class CharaMotionCommand" …`), take its
RVA, and disassemble that range with
`/usr/bin/objdump -d --start-address=0x… --stop-address=0x… data-inspect/client-dump-5.1.0/libil2cpp.so`.
`.inspect-tmp/tools/hailstorm/dis.py <dump.cs> <libil2cpp.so> <rva>` does the same and names the
`bl` targets. Float literals are `mov w8, #0x…` / `fmov` immediates or loads from `.rodata` (read
them with `struct.unpack('<f')`; the first PT_LOAD, read-only data, maps file offset = VA; the code
segment's file offset is VA − 0x4000). Static fields are reached through `[class + 0xb8]` + the field
offset from `dump.cs`. A global the code loads through `adrp`/`ldr` and passes to
`il2cpp_codegen_initialize_runtime_metadata` is a metadata slot: `slots.py` follows its relocation to
an encoded token (type 5 = string literal, 7 = `FieldRVA`) and `meta.py` reads the literal from
`global-metadata.dat`. To name a slot without decoding it, run Il2CppDumper (`.inspect-tmp/tools/il2cppdumper`, `config.json`
`"GenerateStruct": true`; `DOTNET_ROLL_FORWARD=Major ~/.dotnet/dotnet Il2CppDumper.dll <libil2cpp.so> <global-metadata.dat> <out>`,
about a minute): its `script.json` lists every global the slots point to (`ScriptMetadata`: `string_TypeInfo`,
`ScriptMetadataMethod`: `MasterdataBase<StyleMoviesRecord>.GetRecord()`, `ScriptString`: the literal) and every method's address
(`ScriptMethod`, for naming `bl` targets in shared generic code), checked 2026-12-24 for the card gallery's BGM (#515). Namespaces: `Tecotec.*` = story (ADV) engine, `Inspix.*` = live/3D
characters, `Alst.Protocol` = live-stream protobuf schema, `School.*` = another set of story
commands.

For engine behaviour that isn't in the game's code (what Unity does by default), Unity 2022.3.62f2
(the bundles' version) loads the game's bundles directly; probes live in `.inspect-tmp/unity-bundles/`.
