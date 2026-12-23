# Campus walk in Unity (M12)

The campus walk (`docs/campus.md`, `docs/campus-roadmap.md` M12) as a Unity 2022.3.62f2 project. It loads the game's
own iOS asset bundles at run time from the local dump: no game data is in this folder or in git.

## Setting up

1. Unity **2022.3.62f2** (the version that loads the game's bundles; `.inspect-tmp/unity-2022.3.62f2/` has one).
2. **MagicaCloth 2** (Asset Store, paid; the game's cloth): import your own copy so it lands in `Assets/MagicaCloth2/`
   (git-ignored, never commit it). Without it the costumes load with their cloth as missing scripts.
3. From the repo root, with the main checkout's dump (`data-inspect/ios-full`) and bundle index (`.inspect-tmp/ios_index.jsonl`):
   - `uv run unity/CampusWalk/tools/make_manifest.py`: which bundles to load → `campus_manifest.json`
   - `uv run --with numpy --with brotli python -I unity/CampusWalk/tools/make_collision.py`: the campus's collision
     mesh from our stage 38 export → `Local/campus_collision.bin` (the game's own meshes are unreadable to scripts)
   - `uv run --with pillow --with fonttools --with brotli python -I unity/CampusWalk/tools/make_ui_assets.py`: the
     story's face icons as PNGs → `Local/charaicon/` (the store's are WebP, which Unity can't decode), and Klee One as
     a TTF → `Local/fonts/` (the store's is woff2, which Unity's FreeType can't open)
4. Open `unity/CampusWalk` in Unity, open `Assets/Campus/Campus.unity` (or menu **Campus ▸ Make the scene**), press Play.

**Controls**: WASD or the arrow keys (keys run, Shift walks), drag with a mouse button to turn the view, the wheel zooms.
Near a member, **E** (or the Talk button) talks to her; Space, Enter or a click for her next line, Esc or Bye to close.
**M** (or a click on the minimap) opens the whole map; **C** (or Characters) picks who you walk as.

## What's in it (2026-12-22)

- Stage 38 as the game ships it (its own shaders), on a collision mesh made from our export, two-sided.
- Kaho (`playerCostume` on the Campus object) walking and running on one stride each of the story's walk-out and
  run-out motions, looped (`CampusMember`): the clips bake their travel into the body, so each stride's hips travel is
  sampled once, taken back out every frame and used as her speed (0.70 m/s walking, 1.53 m/s running on Kaho), the
  hips within 0.06–0.11 m of her; the game's MagicaCloth on her uniform; a CharacterController (0.3 m steps) and a
  follow camera.
- The Buds' other members standing in their uniforms and standing motions at the browser's spots
  (`public/data/campus/npcs.json`), each on the nearest open floor, built when you come within 48 m of her spot and
  freed (her costume's bundles unloaded) past 70 m, one at a time (`campusStage.ts` NEAR and FAR; 32 and 48 m on
  phones).
- Talking (`CampusHud`, `CampusTalks`): within 2.4 m of a member, Talk; she turns to you and the camera looks at her
  over your shoulder (`TALK_VIEW`), and her next talk (kept in PlayerPrefs) shows in the story's message window:
  `[name]` over the line, white Klee One with a thin black outline, the reader's English under it, then "Read this
  scene" (the reader on the site at that line) and Bye. Walking as someone with a `public/data/campus/npcs-<cid>.json`,
  the talks come from it (exchanges between the two of you, each line's speaker named); else from `npcs.json`.
- The font: Klee One SemiBold, the game's (the store's `story/novel/KleeOne-SemiBold-message.woff2` as a TTF in
  `Local/fonts/`, opened at run time as a dynamic SDF font with UI Toolkit's `FontAsset.CreateFontAsset(path, …)`;
  never in the project); a Japanese system font (Hiragino) without it.
- The minimap (`CampusMap`): the campus drawn once from straight above (orthographic, the gate at the bottom, the
  browser's square), 90 m round her, her arrow, the members as the story's face icons in their colours.
- A character menu: walk as any of The Buds' eight in her series-1006 uniform; she takes your place, and whoever you
  were goes back to her spot.

Not yet: faces and blink, the helper bones and face bones (the game's scripts, missing here: to port from the
browser), touch controls, the show's lighting (its timeline's own tracks don't load). The message window can't set
the game's line spacing (−26: UI Toolkit 2022 has no line height), so two-line lines sit a little further apart. The sky dome draws with URP's Unlit and its own texture for now: its Shader Graph has no variant for this
project's renderer settings.

## Checking it

`Assets/Campus/Tests/CampusWalkTest.cs` drives her with a scripted stick and writes pictures to `out/`;
`CampusParityTest.cs` checks the minimap, a talk with Ginko (the prompt, her turning, the window, the camera back),
the character menu and walking as Sayaka, and members freed far away. With `CAMPUS_HUD_SHOTS=1` its pictures include
the HUD (its panel drawn into a texture): run that from Terminal.app, as the HUD's shaders (UI Toolkit's, the SDF text)
can't compile in a Claude session, and drawing them uncompiled crashed Metal. Run Unity
through `tools/run_unity.mjs`: it waits for the Mac's heavy lock (`scripts/heavy_lock.mjs`: one heavy job at a time,
Unity or headless Chrome, across every session and agent), then runs this project in batch mode:

    node unity/CampusWalk/tools/run_unity.mjs -runTests -testPlatform PlayMode -testFilter CampusWalkTest \
      -testResults out/results.xml -logFile unity/CampusWalk/out/unity.log

(`-testResults` is relative to the project, `-logFile` to where you are.)

A Unity project opens in one process at a time: working in another worktree, give it its own copy (its `Library/`
can be copied from here with `rsync -a` to skip the first import, and `Assets/MagicaCloth2/` copied too).

It prints `CAMPUS` lines: how far she went, the gaits' speeds, how far her hips get ahead of her, where the hedge
stopped her. Renders from a Claude session need the Metal shader cache warmed once (memory `unity-oracle`).
