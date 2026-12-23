# Hasunosora campus walk

The [Hasunosora Archive](https://github.com/coolguy5530/hasu-web-reader)'s campus walk: a small RPG on the game's own
campus. This repo holds its plans (`docs/campus-roadmap.md`: the milestones, who's on what, the decisions), its data
(`data/campus/`: the members you meet and their story lines, made by `tools/make_campus_npcs.py` from the story) and
the Unity version (the Unity project is this folder). The browser version is part of the site, in hasu-web-reader
(`src/campus/`, its `docs/campus.md`); it loads a copy of `data/campus/` (`tools/make_campus_npcs.py --site`, then a
PR there). The issues and the milestone "Campus walk" are here.

## The data

    HASU_WEB_READER=<an up-to-date hasu-web-reader worktree> uv run tools/make_campus_npcs.py [--site <that worktree>]

reads the story's compiled scenarios, its index and the story sets from a hasu-web-reader checkout (`HASU_WEB_READER`,
default the main checkout, which can lag: use a worktree off origin/main) and the asset store from the main checkout, and writes `data/campus/npcs.json` (each member's own lines
where she stands) and `npcs-<cid>.json` (real exchanges between you and her, for each of The Buds' eight as the
player: school scenes only, her own spot's places first). Moved here from hasu-web-reader on 2026-12-22.

# The Unity version

The [Hasunosora Archive](https://github.com/coolguy5530/hasu-web-reader)'s campus walk as a Unity 2022.3.62f2 project
(hasu-web-reader's `docs/campus.md`; this repo's `docs/campus-roadmap.md`, M12). It loads the game's own iOS
asset bundles at run time from a local dump: no game data is in this repo or in git.

It works next to a checkout of hasu-web-reader (`HASU_WEB_READER`, default `~/github/hasu-web-reader`), which holds the
game dump, the bundle index, the asset store and the Mac's heavy-job lock; the campus data is this repo's `data/campus/`
(`HASU_CAMPUS_DATA` points elsewhere). Moved here from hasu-web-reader's
`unity/CampusWalk` on 2026-12-22, with its history.

## Setting up

1. Unity **2022.3.62f2** (the version that loads the game's bundles; `.inspect-tmp/unity-2022.3.62f2/` has one).
2. **MagicaCloth 2** (Asset Store, paid; the game's cloth): import your own copy so it lands in `Assets/MagicaCloth2/`
   (git-ignored, never commit it). Without it the costumes load with their cloth as missing scripts.
3. From this repo's root, with hasu-web-reader's dump (`data-inspect/ios-full`) and bundle index (`.inspect-tmp/ios_index.jsonl`):
   - `uv run tools/make_manifest.py`: which bundles to load → `campus_manifest.json`
   - `uv run --with numpy --with brotli python -I tools/make_collision.py`: the campus's collision
     mesh from our stage 38 export → `Local/campus_collision.bin` (the game's own meshes are unreadable to scripts)
4. Open this folder in Unity, open `Assets/Campus/Campus.unity` (or menu **Campus ▸ Make the scene**), press Play.

**Controls**: WASD or the arrow keys (keys run, Shift walks), drag with a mouse button to turn the view, the wheel zooms.

## What's in it (2026-12-22)

- Stage 38 as the game ships it (its own shaders), on a collision mesh made from our export, two-sided.
- Kaho (`playerCostume` on the Campus object) walking and running on one stride each of the story's walk-out and
  run-out motions, looped (`CampusMember`): the clips bake their travel into the body, so each stride's hips travel is
  sampled once, taken back out every frame and used as her speed (0.70 m/s walking, 1.53 m/s running on Kaho), the
  hips within 0.06–0.11 m of her; the game's MagicaCloth on her uniform; a CharacterController (0.3 m steps) and a
  follow camera.
- The Buds' other members standing in their uniforms and standing motions at the browser's spots
  (`public/data/campus/npcs.json`), each on the nearest open floor.

Not yet: faces and blink, the helper bones and face bones (the game's scripts, missing here: to port from the
browser), talking, the minimap, building members near you only, the show's lighting (its timeline's own tracks don't
load). The sky dome draws with URP's Unlit and its own texture for now: its Shader Graph has no variant for this
project's renderer settings.

## Checking it

`Assets/Campus/Tests/CampusWalkTest.cs` drives her with a scripted stick and writes pictures to `out/`. Run Unity
through `tools/run_unity.mjs`: it waits for the Mac's heavy lock (`scripts/heavy_lock.mjs`: one heavy job at a time,
Unity or headless Chrome, across every session and agent), then runs this project in batch mode:

    node tools/run_unity.mjs -runTests -testPlatform PlayMode -testFilter CampusWalkTest \
      -testResults "$PWD/out/results.xml" -logFile "$PWD/out/unity.log"

(Absolute paths: Unity resolves a relative `-testResults` inside the project.)

A Unity project opens in one process at a time: working in another worktree, give it its own copy (its `Library/`
can be copied from here with `rsync -a` to skip the first import, and `Assets/MagicaCloth2/` copied too).

It prints `CAMPUS` lines: how far she went, the gaits' speeds, how far her hips get ahead of her, where the hedge
stopped her. Renders from a Claude session need the Metal shader cache warmed once (memory `unity-oracle`).
