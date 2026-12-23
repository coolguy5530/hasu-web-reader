# Campus walk in Unity (M12)

The campus walk (`docs/campus.md`, `docs/campus-roadmap.md` M12) as a Unity 2022.3.62f2 project. It loads the game's
own iOS asset bundles at run time from the local dump: no game data is in this folder or in git.

## Setting up

1. Unity **2022.3.62f2** (the version that loads the game's bundles; `.inspect-tmp/unity-2022.3.62f2/` has one).
2. **MagicaCloth 2** (Asset Store, paid; the game's cloth): import your own copy so it lands in `Assets/MagicaCloth2/`
   (git-ignored, never commit it). Without it the costumes load with their cloth as missing scripts.
3. From the repo root, with the main checkout's dump (`data-inspect/ios-full`) and bundle index (`.inspect-tmp/ios_index.jsonl`):
   - `uv run unity/CampusWalk/tools/make_manifest.py`: which bundles to load → `campus_manifest.json` (stage 38, the
     eleven rooms, every exported costume of the members: 486 assets, 7 MB)
   - `uv run --with numpy --with brotli python -I unity/CampusWalk/tools/make_collision.py`: each place's collision
     mesh from our exports of stage 38 and the rooms → `Local/collision_NN.bin` (the game's own meshes are unreadable to
     scripts)
4. Open `unity/CampusWalk` in Unity, open `Assets/Campus/Campus.unity` (or menu **Campus ▸ Make the scene**), press Play.

**Controls**: WASD or the arrow keys (keys run, Shift walks), drag with a mouse button to turn the view, the wheel zooms.
M: the places (the campus and the rooms). In her own room, E by her wardrobe (or F anywhere in it, for now): her
outfits. In a list, the arrow keys and Enter, or a click; Esc closes it.

## What's in it (2026-12-22)

- Stage 38 as the game ships it (its own shaders), on a collision mesh made from our export, two-sided.
- Kaho (`playerCostume` on the Campus object) walking and running on one stride each of the story's walk-out and
  run-out motions, looped (`CampusMember`): the clips bake their travel into the body, so each stride's hips travel is
  sampled once, taken back out every frame and used as her speed (0.70 m/s walking, 1.53 m/s running on Kaho), the
  hips within 0.06–0.11 m of her; the game's MagicaCloth on her uniform; a CharacterController (0.3 m steps) and a
  follow camera.
- The Buds' other members standing in their uniforms and standing motions at the browser's spots
  (`public/data/campus/npcs.json`), each on the nearest open floor.

- The members' rooms (M3, `CampusRooms`): the eleven With×MEETS rooms (livelocations 06 花帆 … 34 セラス), each its
  own place: going in unloads stage 38's scene and the bundles only it uses (and hides the members), coming out
  unloads the room and puts her back where she left the campus. In a room she starts where the member stands in its
  streams (the origin, facing the stream's camera), the camera on that side: the rooms are closed boxes drawn from
  inside, so a room has a second, one-sided collider that stops the camera only at faces looking at it, leaving it
  outside the front wall as the stream's camera is.
- Her wardrobe in her own room: Megumi's clothes stand (12, `cloth_stand`) and Izumi's clothes on her wall (32,
  `cloth`), the only rooms that name their clothes; within 0.8 m of it, E opens every exported costume of hers
  (`public/data/live_costumes.json`, named as the character viewer's Outfit list names them), and she walks on in
  the one picked (the gaits are humanoid, so they play on any costume; their speeds are measured again on the new
  body), the old costume's bundles unloaded.

Not yet: the way into a room from the campus (stage 38 has no dorm: a door or marker, composed, to be settled with the
user; the places list stands in), the other nine rooms' wardrobe spots (to be picked with the user), faces and blink, the helper bones and face bones (the game's scripts, missing here: to port from the
browser), talking, the minimap, building members near you only, the show's lighting (its timeline's own tracks don't
load). The sky dome draws with URP's Unlit and its own texture for now: its Shader Graph has no variant for this
project's renderer settings.

## Checking it

`Assets/Campus/Tests/CampusWalkTest.cs` drives her with a scripted stick and writes pictures to `out/`;
`CampusRoomsTest.cs` plays Izumi into every room and back (a wide view, a view from straight above and her in each),
then in her own room to her clothes, the wardrobe's list, another outfit, walking and running in it. Run Unity
through `tools/run_unity.mjs`: it waits for the Mac's heavy lock (`scripts/heavy_lock.mjs`: one heavy job at a time,
Unity or headless Chrome, across every session and agent), then runs this project in batch mode:

    node unity/CampusWalk/tools/run_unity.mjs -runTests -testPlatform PlayMode -testFilter CampusWalkTest \
      -testResults unity/CampusWalk/out/results.xml -logFile unity/CampusWalk/out/unity.log

Compiles go through one shared Roslyn server per user (`VBCSCompiler`, from whichever Unity started it): if another
session's Unity started it, its sandbox may not reach this worktree, and the compile fails with `error CS2012 … Access to
the path … Library/Bee/… is denied` (2026-12-22). So `run_unity.mjs`, once it holds the lock, waits for a running
server to exit (it stops after about 10 minutes idle); don't kill another session's process.

A Unity project opens in one process at a time: working in another worktree, give it its own copy (its `Library/`
can be copied from here with `rsync -a` to skip the first import, and `Assets/MagicaCloth2/` copied too).

It prints `CAMPUS` lines: how far she went, the gaits' speeds, how far her hips get ahead of her, where the hedge
stopped her. Renders from a Claude session need the Metal shader cache warmed once (memory `unity-oracle`).
