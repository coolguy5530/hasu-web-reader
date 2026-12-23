# Campus walk: roadmap

The campus walk's milestones and where each stands (the user asked for one place to track them, 2026-12-22). How it
works is in `docs/campus.md`; every milestone has a GitHub issue in the **Campus walk** milestone. Update a row's
status in the same change that moves it. **(ask)**: needs the user's go-ahead first (a new row in
`docs/data-not-from-the-dump.md`, or a bucket write).

| # | Milestone | Status | Issue |
| --- | --- | --- | --- |
| M1 | v1: the campus at night, walking and running, the members you meet, their story lines, minimap | in beta (2026-12-22, `agents/campus-walk`) | PR #418 |
| M2 | Play as anyone: a character menu; talks become real exchanges between you and her | planned | #413 |
| M3 | Rooms and wardrobe: each member's room to walk into; her wardrobe opens the costume changer | started in Unity 2026-12-22 (`campus-unity-rooms`): the eleven rooms as places, the wardrobe in rooms 12 and 32 **(ask: door, the other wardrobe spots)** | #414 |
| M4 | More places and seasons: doors into the story's interiors and the two music halls in their dated versions | planned **(ask: door table)** | #407 |
| M5 | Lines with their motions and expressions | planned | #406 |
| M6 | A living campus: members walking on a day's schedule | idea **(ask: schedule)** | #408 |
| M7 | Performances on the campus; The Buds' crowd | idea **(ask)** | #409, #410 |
| M8 | Story quests: the chapters as quests with waypoints, chapter 1 first | scoped | #415 |
| M10 | Minigames from the story: brewing tea, fishing, carrying boxes, rafting, where the story has them | idea **(ask: each game's rules)** | #416 |
| M11 | The rhythm game on a stage, the live behind the notes (flagship) | idea **(ask)**; charts to decode first | #417 |
| M13 | Scenes in place with the story's own cameras: roaming blends into the scene's shot, no jump to the reader | idea | #420 |
| M12 | A Unity version, after browser v1 (the browser stays the shared-link version) | started 2026-12-22: walking on stage 38 with the members standing (`campus-unity`, `unity/CampusWalk/`) | #419 |

## Who's on what (2026-12-22)

Started with the user's approval: each agent in a worktree of its own (`.claude/worktrees/<name>`, the branch of the same
name), Unity agents each with their own copy of the project, Unity runs queued on the Mac's heavy lock
(`unity/CampusWalk/tools/run_unity.mjs`). Each opens a draft PR against its base; the orchestrating session reviews
(`/code-review`) and merges, and keeps this table current.

| Workstream | Milestone | Who | Branch (base) | Status |
| --- | --- | --- | --- | --- |
| Faces, blink, helper bones and face bones ported to C# | M12 (groundwork for M5, M13) | Claude sub-session | `campus-unity-face` (`campus-unity`) | started |
| Talking, minimap, members built near you, a character menu | M1 parity, M2 UI | Claude sub-session | `campus-unity-parity` (`campus-unity`) | started |
| Members' rooms and the wardrobe's costume list | M3 | Claude sub-session | `campus-unity-rooms` (`campus-unity`) | draft PR, waiting on the door and wardrobe spots |
| Decode the rhythm-game charts | M11 step 1 | Antigravity agent | `rhythm-charts` (`main`) | started 2026-12-22 (Antigravity `6d631d9e`) |
| Per-character talks (real exchanges per pair), browser and data | M2 data | Antigravity agent | `campus-pair-talks` (`agents/campus-walk`) | started 2026-12-22 (Antigravity `db5d70ae`) |
| The game's sky shader in Unity (renderer settings) | M12 | Antigravity agent | `campus-unity-sky` (`campus-unity`) | started 2026-12-22 (Antigravity `78cc8302`) |

## Game-dev skills (2026-12-22)

The user installed 27 skills from gamedev-skills/awesome-gamedev-agent-skills (Apache 2.0, at 2edd54a) for agents to
use, at user level (`~/.claude/skills/`; not in this repo): the Unity ones (written for Unity 6: we stay on 2022.3.62f2,
the version that loads the game's bundles), three.js (r187: the site is on r170), and the engine-neutral camera, AI,
dialogue, visual novel, RPG (quests), save, UI, input, audio, performance and game-docs skills. Where they help:
M6 `unity-navmesh` + `game-ai`; M5 and the gaits `unity-animation` (we use Playables: the game's clips bake their
travel); M13 `camera-systems`; M8 `dialogue-systems`, `visual-novel`, `rpg` (quests), `save-systems`; M11
`audio-design`; the UI work `game-ui-ux`, `input-systems`; phones `performance-optimization`; the browser
`threejs-*`, `web-game-playtest`. CLAUDE.md wins where they differ: data and behaviour from the game, not tuned by eye
or authored, and anything composed needs the user's OK. Left out: Godot, Unreal, Roblox and other engines, publishing,
and create-game-assets (generated art isn't the game's).

## M1: v1

Done on `agents/campus-walk`: stage 38 under The Buds' house lights, the player from behind with the walk and run
looped from story motions, collisions over 66,304 m² of campus, The Buds' eight performers placed by where the story has
them speak (123 talks), the story's message window, the minimap with the story's face icons, beta-only build, docs.
Reviewed (`/code-review`, 9 fixes), into `beta` for the testers.

## M2: play as anyone (#413)

A character menu (the Buds' eight, and the others with exported uniforms) swaps who you walk as (`?as=`) and who's on the
campus (everyone but you). What a member says changes with who you are: a talk becomes an exchange the story has between
the two of you, your character's line then her answer (a reply right after your line in a scene, the two speaking
alone). Counted 2026-12-22 over all 398 parts: every pair of The Buds' members has 39 at least (Izumi answering Rurino)
and up to 1,101 (Sayaka answering Kaho); at her zone's places first, then anywhere. `make_campus_npcs.py` writes talks
per (her, you) pair; ~8 × 7 × 20 talks, so the data splits per player character (`npcs-<cid>.json`, ~40 kB each).

## M3: rooms and wardrobe (#414)

Every member's room is in the dump as a whole 3D room, the With×MEETS rooms (livelocations 06 花帆, 09 さやか, 10 綴理,
11 梢, 12 慈, 15 瑠璃乃, 27 吟子, 28 姫芽, 29 小鈴, 32 泉, 34 セラス; `ROOMS` in `src/characters/room.ts`, already drawn by
the character viewer), and as the story's room sets (`ppadv201`–`295`). A door on the campus (the dorm; stage 38 has no
dorm, so the way in is a marker, composed) takes you into hers or anyone's; in your own, the wardrobe opens the costume
changer: the character viewer's Outfit list (`public/data/live_costumes.json`, every exported costume of hers), and you
walk on in what you picked (the walk and run play on any costume: all share the humanoid bones). Where the wardrobe is:
only Megumi's (12, `cloth_stand`) and Izumi's (32) rooms name their clothes; the rest picked by eye per room **(ask)**.

### In Unity (2026-12-22, branch `campus-unity-rooms`)

- Each room is its own place, loaded from the game's own scene (`3d_stage_NN.unity`): going in unloads stage 38's scene
  and every bundle only it uses (442 bundles loaded on the campus, about 240 in a room, one place at a time); a room
  loads in 0.1–1.0 s, the campus again in 3.3 s. Collision from our exports, as for the campus
  (`tools/make_collision.py`, one per place).
- All eleven rooms are one shell, 6.1 × 3.3 m (x −2.29 to 3.77, z −1.46 to 1.88 in Unity), a closed box whose walls are
  drawn from inside only, with its own door on the left wall (x ≈ 2.9, z ≈ 0.4). The stream camera stands outside the
  front wall (z 1.8–2.6 in 06–15, a long lens at z 9.0 in 27–34) looking at the member at the origin. She comes in
  there, facing it; the follow camera stops only at faces that look at it (a room's second, one-sided collider), so it
  sits outside the front wall as the stream's does.
- The wardrobe opens within 0.8 m of the named object: Megumi's clothes stand (12, `cloth_stand`, by the right wall)
  and Izumi's clothes on her back wall (32, `cloth`, right behind where she stands). Its list is the character viewer's
  Outfit list for her (exported costumes, series then hairstyle, the series' names; 30 for Izumi); picking one loads
  it by costume id from the bundle manifest (every exported costume of the eleven members: 465), she walks on in it at
  the gaits' speeds measured on the new body (Izumi's swimsuit, `2014105104`: 0.79 m/s walking, 1.71 running), and
  the old costume's bundles go.
- Until the way in is settled, M lists the places (the campus and the rooms); F opens her wardrobe anywhere in her own
  room while its spot isn't picked.
- Renders from the Claude session come out partly drawn: a shader the Mac's Metal cache hasn't compiled yet draws
  nothing or magenta (the Metal compiler can't write its cache from the session), and which rooms drew changed from run
  to run. One run of `CampusRoomsTest` from Terminal.app warms it.

## M4: more places and seasons (#407)

The campus outside is one season: stage 38 is December (The Buds, snow; its snow meshes `snow_kousya*`,
`Ground_main_Snow`, `snow_seimon` are separate, so a no-snow version is possible but still at night, composed). What the
game does date by season is inside the campus's buildings: the music hall (`03_ongakudou`) is 音楽堂ライブステージ in the
dump (01, autumn 18, Halloween 19, projection mapping 22, winter 25), the 2nd music hall (`07_dainiongakudou`) is
八重咲ステージ (26, 2504 = 2025-04, 2506, 2510, 2603), and the story's outdoor sets come in versions (the gate: spring
`ppadv164`, normal `165`, snowy night `166`, 105期12月's event `167`; the courtyard: day `139`, evening `153`, night
`154`, snow `157`). So: doors into the halls pick their version by a season setting, and the story's gate and courtyard
sets can stand in for the campus by day (separate places, their own lighting). Door table **(ask)**.

## M8: story quests (#415)

Re-enacting the story's chapters as quests, chapter 1 (103期 April, five parts, 737 turns) first. A quest is a part;
its steps come from the scenario: each run of dialogue at one place is a step. "Go to" steps put a waypoint on the
minimap and a marker in the world at the campus spot or door for that place, with its name from the story's own
background note (部室, 正門前). Arriving plays the scene: best by handing the turn range to the story reader's own
playback (camera, motions, expressions, voices, already exact), the walk being what joins the scenes.

Chapter 1's places, in order: the bus, the gate (`story_bg_image_002`), the dorm entrance, the classroom; the storeroom,
the club building's corridor, the hall (`ppadv141`), Kaho's room (`ppadv201`); the gate again, the dorm bath
(`ppadv111`), the skating rink in town; the club room (`story_bg_image_016`), the corridor, the lesson room
(`ppadv131`), Kaho's room; the classroom corridor, the club room (`ppadv101`), the rooftop, the music hall's stage wing.
About half are 3D sets the walk can take you into (M3/M4); the bus, the classroom, the rooftop and town are 2D
backgrounds only, so those steps show the story's own picture (as the reader does), with no walking. Two mismatches to
settle **(ask)**: chapter 1 is a spring day in the 103rd term (Kozue, Tsuzuri, Megumi, Sachi), the campus is The Buds'
December night of the 105th; so quests want M4's daytime sets, and the cast in the story's own costumes (each turn's
`costumeId`). You play Kaho, as chapter 1 does.

## Not on the list: driving (#411)

Taken off the milestones on 2026-12-22 (the user: not a priority); the scope stays here and on #411.

`docs/campus.md`, "Driving": no drivable vehicle in the dump (buses and the shinkansen only as window views; stage 02's
shinkansen on rails; a raft). A car or bike from outside the game is the user's call; the rest is a library's ray-cast
vehicle on the same floor mesh, a chase camera and a seated story motion for the driver.

## M10: minigames from the story (#416)

Asked 2026-12-22: small games at the places the story has them happen, with its own props. Tea in the club room
(`ppadv733_kozue_teapot`, `737_teacup_saucer`, `005_japaneseteacup`; the club room set `ppadv101` or With×MEETS room 03),
fishing (`ppadv302`/`303`, Rurino's and Tsuzuri's rods; `025_fish`, `613_getfish`), carrying boxes (cardboard `066`,
`320`, `365`, `765`), rafting (`ppadv328_raft`, `330_paddle`, `329_woodstick`, water surfaces `339`, `606`). Stage 38 has
no lake (its far layer `enkei` is mountains, trees and street lights; 蓮ノ湖 is in the story's 2D backgrounds
`story_bg_image_199`, `512`, `169`), so the lake games are their own places built from the story's raft and fishing
scenes. The story shows these happening but has no rules for them: each game's rules are ours **(ask)**, a row each.

## M11: the rhythm game (#417)

Asked 2026-12-22 as the flagship: walk onto a stage (the gate's The Buds stage, the music halls' stages with M4) and
play the game's own rhythm game to a song, its Fes×LIVE performance or an MV behind the notes. First the charts: they're
in the dump as rhythm-game `.bytes`, still scrambled after the AES step (`docs/game-data.md`, "resource_type 192"), so
decoding them from the game's code (`dump.cs`) comes before anything. Then the game's own note look, judgement windows
and options (its UI prefabs, `RhythmGameOptionSlider`), the song from the lives' `audio.m4a` (or the game's song files),
the performance by the choreo viewer's engine, and touch latency measured on phones.

## M12: a Unity version (#419)

The user's pick on 2026-12-22, after v1: "Ship browser v1, then Unity". A Unity 2022.3.62f2 project on its own branch,
from a copy of BundleProbe (`.inspect-tmp/unity-bundles/BundleProbe`, memory `unity-oracle`: every game bundle loads,
the venue and character shaders run on Mac Metal, MagicaCloth 2 is imported), alongside the Quest 3 side quest's native
Unity app. What carries over: `npcs.json`, the zones and spots, the gait windows, the roadmap. What doesn't: the game's
own scripts load as missing scripts (faces and blink, helper bones, the lighting timelines that light this campus), so
they're ported to C# from the browser's ports. Where Unity helps most: M6 (NavMesh), M10 and M11 (input
and physics), and the game's own shading and cloth. Renders from a Claude session need the user to warm the Metal
cache once from Terminal.app. The browser stays the version a shared link opens.

## M13: scenes in place with the story's cameras (#420)

Asked 2026-12-22: "Read this scene" is a jump out of the game; instead roaming should blend into the story's own shot.
Every story turn's `stateBefore` holds the story camera (`camera.position`, `rotation`, `fov`, e.g. fov 10 at
(−3.45, 0.3, −5.6) in 105-ep12-part9) and each character's `position` and `rotation` in the same space (the story stage's,
with the set placed by its prop_show). So a talk: the two of you placed as the scene has you relative to each other,
about her campus spot (one rigid transform taking her story position and facing to her spot), the follow camera blended
over about a second into the turn's story camera through that transform, the scene's turns played with its camera cuts
(and motions and expressions, M5), then back to the follow camera. Quest scenes (M8) play the same way. To check: the
story's long lenses see past the members into whatever stands behind them on the campus (the story set had a wall or a
backdrop there), and objects between camera and members that the set didn't have.

### The Unity check (2026-12-22)

A play-mode probe on a copy of BundleProbe (`.inspect-tmp/unity-bundles/BundleProbe-campus`,
`Assets/Tests/CampusFeasibilityProbe.cs`, `campus_manifest.json`; 194 s a run, rendered from the Claude session with the
Metal cache warm) loaded what a Unity campus starts from:

- **Stage 38** (226 bundles): loads in 0.7 s warm, 809 renderers, all 17 shaders supported on Metal. Drawn with nothing
  running, it looks more like the game than our browser port: the gate road's hedges are bushes (the browser draws them
  as black panels: #422), the trees' illuminations glow, the building isn't tinted. 1,108 missing scripts (the game's
  lighting, fixture and crowd components), no colliders (MeshColliders to add), no PlayableDirector.
- **The Buds' house-lights timeline** (`3d_timeline_0031049381`, a prefab of 10 directors): Unity's own tracks load
  (Control, Animation, Activation, Audio, Marker), the game's don't: FixtureSequence and ManualFixtureSequence keep 0
  tracks, CharacterLighting's 2 drive nothing. So the show's lighting would need the browser's port again, in C#.
- **Kaho's winter uniform** (88 bundles): MagicaCloth binds for real (7 cloths, 15 capsule and 2 sphere colliders); the
  avatar and every story motion clip are humanoid, so Unity's Animator retargets any motion onto any body; 34 missing
  scripts (faces and blink, helper bones, face bones), so faces are frozen and helper bones at rest until ported.
- **Where it can run**: the dumped iOS bundles' shaders are Metal, so a build that loads them runs on Mac (checked) and
  iPhone/iPad; Android and Quest would need the Android dump (`data-inspect/android-dl/llll-assets-android.7z`, 18 GB,
  not tried). Not a web link either way.

So for building the game (cloth, retargeting, physics, NavMesh, input for minigames and the rhythm game, and the
game's own look) Unity is easier; for a link that opens on a phone, the browser stays.

### First step (2026-12-22, branch `campus-unity`, `unity/CampusWalk/README.md`)

Kaho walks and runs on stage 38 in Unity, the members stand at the browser's spots. Learned on the way:
- The game's meshes are unreadable to scripts (91 on stage 38) and the scene has no colliders, so the collision mesh
  comes from our GLB export (`tools/make_collision.py`), two-sided (PhysX meets a triangle's front only; the hedge is
  crossed single planes).
- A costume prefab's Animator with the humanoid avatar is on a child, not the root.
- The story's clips bake their travel into the body's pose (no root motion), as the browser found: each stride's hips
  travel is sampled by evaluating the graph, taken back out each frame and used as her speed: 0.70 m/s walking (the
  browser measured 0.70) and 1.53 m/s running on Kaho, hips within 0.06–0.11 m.
- A 0.45 m step (the browser's) let her climb onto the 0.5 m hedge: 0.3 m.
- The sky dome's Shader Graph has no variant for our renderer settings (magenta): URP Unlit with its own texture for
  now; matching the game's URP settings is a follow-up.
