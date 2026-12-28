# Hasunosora campus walk

The [Hasunosora Archive](https://github.com/coolguy5530/hasu-web-reader)'s campus walk: a small RPG on the game's own
campus. This repo holds its plans (`docs/campus-roadmap.md`: the milestones, who's on what, the decisions), its data
(`data/campus/`: the members you meet and their story lines, made by `tools/make_campus_npcs.py` from the story) and
the Unity version (the Unity project is this folder). The browser version is part of the site, in hasu-web-reader
(`src/campus/`, its `docs/campus.md`); it loads a copy of `data/campus/`, which a session in hasu-web-reader copies over
(`tools/make_campus_npcs.py --site`, then a PR there). The issues and the milestone "Campus walk" are here.

## The data

    HASU_WEB_READER=<an up-to-date hasu-web-reader worktree> uv run tools/make_campus_npcs.py [--site <that worktree>]

reads the story's compiled scenarios, its index and the story sets from a hasu-web-reader checkout (`HASU_WEB_READER`,
default the main checkout, which can lag: use a worktree off origin/main) and the asset store from the main checkout, and writes `data/campus/npcs.json` (each member's own lines
where she stands) and `npcs-<cid>.json` (real exchanges between you and her, for each of The Buds' eight as the
player: school scenes only, her own spot's places first; each marked `at` the outdoor campus place it happens at in
the story, where it is one, and with `meet`, two of the pair's exchanges at each such place, for the Unity walk's
meetings). `--site` also copies them into that worktree's
`public/data/campus/` for the browser version: run it from a session in hasu-web-reader, not from here. Moved here
from hasu-web-reader on 2026-12-22.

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
   - `uv run tools/make_manifest.py` lists the bundles in `campus_manifest.json` for stage 38, eleven rooms,
     the members' exported costumes, motions, both outdoor sets, the council room, both halls, and M4's places: the
     music halls' dated versions, the With×MEETS club room, lesson room and studio, and fifteen story sets (about 540
     groups, 7 MB). Rerun all three setup commands after pulling a change that adds places.
   - `uv run --with numpy --with brotli python -I tools/make_collision.py`: each place's collision
     mesh from our exports of stage 38, the rooms, both halls and M4's places → `Local/collision_<id>.bin` (the game's own
     meshes are unreadable to scripts; missing GLBs in the local store are skipped with a warning)
   - `uv run --with pillow --with fonttools --with brotli python -I tools/make_ui_assets.py`: the
     story's face icons as PNGs → `Local/charaicon/`, the costume and place thumbnails for the wardrobe's and the
     places' cards as JPEGs → `Local/costume-thumb/`, `Local/room-thumb/` (the store's are WebP, which Unity can't decode), and the
     site's web cuts of Klee One as TTFs → `Local/fonts/` (the store's are woff2, which Unity's FreeType can't open;
     used only without the whole font, next). Run it again for the school hall, dorm hall and council room cards, and M4's places' cards.
     It also writes the tea's story background as a PNG → `Local/story_bg/`, its card, and its sound effects as Ogg
     Vorbis → `Local/sound/` (ffmpeg; the store's are WebM, which Unity can't play).
   - `python3 -I tools/make_lake.py`: the lake for the fishing, from the private backup of the 蓮を散歩 mirror
     (`~/.cache/hasu-campus/site-mirror-backup/`) → `Local/lake.bin` (never committed: not the game's, and not ours)
   - `uv run --with UnityPy==1.25.4 python -I tools/make_game_fonts.py`: the game's own fonts, whole, from the client
     APK (hasu-web-reader's `.inspect-tmp/llll-alfa/dl/*.apk`, or `--apk`) → `Local/fonts/`: Klee One SemiBold (the
     message window), Poppins Medium, Regular and Light and Noto Sans JP Medium (the HUD's UI faces); with `--rodin`
     also FOT-RODIN Pro B and EB (the game's rhythm-game face, the minigames' HUD's: "The fonts", below).
     FOT-RODIN Pro is a commercial Fontworks font, not open source like the others: like the bundles it stays in the
     git-ignored `Local/fonts/`, never committed and never uploaded, except drawn into a picture or a video.
   - `uv run --with UnityPy==1.25.4 python -I tools/make_hud_assets.py`: the minigames' HUD art, the game's own rhythm-game
     HUD and result screen from the client APK's built-in data (as `make_game_fonts.py`'s) → `Local/hud/`: its score and
     combo digits, its judgement words (PERFECT, GOOD, MISS), its ring gauges and clock icon, its rank hexagon, its RESULT
     letters, its speech bubble and its glossy square button (the key caps), with their nine-slice borders in
     `borders.json`. Never committed (game data), like the fonts.
   - `uv run --with numpy python -I tools/make_live_audio.py fes-20251228 fes-20231030 fes-20231030-2 fes-20231228 fes-20240229 fes-20240328 fes-20241028 fes-20241028-2 fes-20250330 fes-20250430 fes-20250629 fes-20251031 fes-20260330`:
     each song of The Buds after Snowmelt (M17a), of the 1st music hall's four concerts (M17d) and of the 2nd's eight
     (M17c) cut from the show's `audio.m4a` in the local live store into `~/.cache/hasu-campus/live/<live>/<timeline>.ogg`
     (a timeline a show sings twice, 竜胆祭's Dream Believers: `<timeline>_<its start's second>.ogg`; ffmpeg; never
     committed or uploaded), with a 20 s reference of each song's start decoded straight from the show's audio beside it
     (`.ref.f32`, for `CampusBudsTest`, `CampusHallConcertTest` and `CampusHall2ConcertTest`). Without a song's Ogg, that
     song refuses to start.
   - For the checks only: `node --experimental-transform-types tools/live_reference.mjs <live>` (once for each of the five
     above, and for fes-20251031 and fes-20260330) runs hasu-web-reader's own live viewer parsers and solver (its `src/live` at `origin/main`, read with
     `git show`, copied to a scratch folder) on the same chunks and writes what they give to
     `out/live-reference/<live>.json` (git-ignored), which `LiveChunksTest`, `CampusBudsTest`,
     `CampusHallConcertTest` and `CampusHall2ConcertTest` compare against.
   - `uv run --with UnityPy==1.25.4 python -I tools/make_dmx_forms.py`: the moving lights' waveforms (the game's
     `XmlExportedForms`, read from the client APK as `make_game_fonts.py` reads it) → `Local/dmx_forms.json` (never
     committed). Without it the concert's songs play on the venue's own materials and the bar's chip says so (M17b).
   - For the checks only: `node --experimental-transform-types tools/lighting_reference.mjs [live]` runs hasu-web-reader's
     own `stageLighting.ts`, `dmx.ts` and `lightLookAt.ts` (read with `git show`, as above) on the concert's exported
     lighting at fixed times of every timeline → `out/live-reference/<live>-lighting.json` (The Buds' by default; also
     fes-20251031 and fes-20260330), which `CampusBudsLightingTest`, `CampusHall2LightingTest` and
     `CampusHall2ConcertTest` compare against.
4. Open this folder in Unity, open `Assets/Campus/Campus.unity` (or menu **Campus ▸ Make the scene**), press Play.

**Controls**: WASD or the arrow keys (keys run, Shift walks), drag with a mouse button to turn the view, the wheel zooms.
Near a member, **E** (or the Talk button) talks to her; Space, Enter or a click for her next line, Esc or Bye to close.
**M** (or a click on the minimap) opens the whole map; **C** (or Characters) picks who you walk as; **B** (or the
Crowd pill on the campus) toggles The Buds' crowd on the gate road. **P**: the places (the season / date at the top,
the campus, M4's places in the season's version, the rooms and the halls). **T**: the season / date (which versions of
the music halls and the story's sets load; the campus stays December). **K** (or a click on the clock chip below the minimap): the time of day (the 48-minute
auto cycle, Morning / Lunch / After school / Night pinned, or pause/resume). In her own room, E by her wardrobe (or F
anywhere in it, for now): her outfits. In a list, the arrow keys and Enter, or a click; Esc closes it.

**Walking indoors**. From the main gate, follow the road and go around the right side of the concert stage.
Climb the steps behind it and face the school. Use **E** or click the prompt at the glass doors.

- **Right doors · School hall** — Walk along the hall to the door on the left marked 生徒会室, beside the noticeboard and desk.
- **Left doors · Dorm hall** — Follow the red carpet past the labelled doors to the eleven members' rooms.
- **Going back** — Step up to the room door and press **E**. Follow the hall to the stairs and press **E** again to get outside.
  **P** still offers direct travel, including both halls.
- **M4's doors** — Coloured discs on the floor: on the campus, the two music halls and the club room (on the lit
  campus's edge towards each building) and the story's gate and courtyard; in the school hall, the hall, the classroom and
  the rooftop; in the dorm hall, the lounge and the bath; in the club room, the lesson room, the studio and the story's
  club and lesson rooms. A white disc goes back.

Stage 38 has no dorm building. The [connections between the game's sets](docs/data-not-from-the-dump.md) are ours.

**Bloom Garden Party** is on the running track opposite the gym, on the left of the full map. Walk up to a runway
or onto the red deck. Press **E** to close the curtain, again to reveal the gold staircase, and
once more to restore the floral opening. The short steps beside each round end lead onto the deck. Come back in
front of the curtain to change sets. This stage is [an approved addition from the film](docs/data-not-from-the-dump.md).

**The minigames' HUD** is in the game's rhythm-game look (`HudKit`, `MinigameHud`; the user's pick): the plum score pill
with the game's digits and COMBO, the clock pill with [Esc] Leave, its judgement words, its ring gauges and bars, its
speech bubble, and its result screen (RESULT, the rank hexagon, the light panel, NEW RECORD!!), in FOT-RODIN Pro with
outlines. Prompts put the key first as a key cap ("Hold [Space] Reel in"), across the campus too ([E] Make tea); a
tip shows once, at the moment it's wanted. Run `tools/make_hud_assets.py` and `make_game_fonts.py --rodin` for it.

**Tea in the club room** (M10a): in the club room (its campus door, or P), the green disc "Make tea" on the right (or P,
"Tea in the club room"). Hold **Space** to pour, let go to stop in the order's bright band, **A/D** to pick who to serve,
**Space** to serve; six cups make a round, **Space** again or **Esc** back to the club room. Its club room, props,
motions, sounds, cameras and light are the story's (104-ep13-part11, where Kaho brews Kozue a cup); its rules are
[borrowed from two open-source games](docs/data-not-from-the-dump.md). Run `uv run tools/make_manifest.py` and
`tools/make_ui_assets.py` again for its bundles, its sky, its card and its sounds.

**Boxes into Kaho's room** (M10b): in the dorm corridor, the pink disc "Help Kaho move in" (or P). **Space** lifts the
next box, **A/D** picks the stack (single boxes left, doubles right), **Space** sets it down when the green marker is
on the stack's centre; fifteen boxes make a round, three misses end it, and a stack that reaches the ceiling is carried
further in. Kaho's room, its boxes, the motions and the sounds are the story's (104-ep1-part17, where Sayaka and
Rurino bring her boxes up); its rules are [borrowed from open-stack-game](docs/data-not-from-the-dump.md).

**Fishing at Lake Hasu** (M10c): the disc "Go fishing" past the far end of the outfield's track (or P). Wait for the
bite (the rod twitches at a nibble; a press before the bite scares the fish), press **Space** at BITE!, then hold
**Space** to reel in and let go to give line, keeping the line's marker in its bright band till the fish is in; two
minutes a session. The lake is from the
private backup of the 蓮を散歩 mirror (`python3 -I tools/make_lake.py` → `Local/lake.bin`; never committed), the rod,
the fish, the motions and the sounds are the story's (103-ep17-part5, 104-ep6-part4); its rules are
[borrowed](docs/data-not-from-the-dump.md).

**Rafting across Lake Hasu** (M10d): the disc "Raft across the lake" beside the fishing's (or P). **A** and **D**
paddle on the left and right: in turn she goes straight, on one side again and again she tips over (then **Space**
climbs back on), and paddling when spent wears the branch till it snaps. Cross to the far shore against the clock. The lake is the
fishing's; the raft, the branch, the motions and the sounds are the story's (104-ep1-part8); its rules are
[borrowed](docs/data-not-from-the-dump.md).

**Hikari no Naka de Hana Saite** is at the open-air theater in the lower left of the map. Walk down the
terraces towards the round deck. On the first terrace, front steps or deck, press **E** or click
**Start performance**. The camera follows the song from the terraces to overhead shots, pulls back through
the blue flowers and moves up among the floating pictures. Drag to turn or scroll to zoom. After you let go,
your adjustment eases away and the camera continues on cue. **Esc** or **Leave** restores the walk and its lens.
With a local `hikari-dance.bin`, the eight members appear in their series 3033 live costumes.
Without one you can still watch the stage and camera sequence. The game has no Hikari dance recording.
The camera follows [cuts and background motion](docs/campus-roadmap.md#m16--hikari-no-naka-de-hana-saite-music-and-lights-35-53)
from the supplied movie through the amphitheater and the light field. The floating frames that appear during
the gold wave have their own 3D sets. The ending follows the stars, 25 framed views and the sunrise lookout.

Put the 4:48 recording in `Local/hikari.ogg` (Ogg Vorbis) or `~/.cache/hasu-campus/hikari.ogg` to share it
across worktrees. The project copy takes precedence. A different edit may move the cues off the music.
Without the song the walk stays usable and the button explains what is missing.

Optional, for the supplied 1080p cut only, with ffmpeg on PATH:

    uv run --with numpy --with pillow python -I tools/hikari_credits.py /path/to/movie.mkv

This writes the monochrome credit lettering and end marks to `Local/hikari-credits/`. The camera centers
each framed view if those files are absent. The old `hikari-screens` movie clips are no longer used.

For the dancers, put the fitted track beside the song. Refit older tracks for the camera corrections,
planted feet and 1:25 turn. Rerun `uv run tools/make_manifest.py` to include
the eight LiveMic props. See [Reconstructing Hikari](tools/hikari/README.md) to fit a track from the
supplied movie. Keep the movie, the pose data and the soundtrack out of Git and public clips.

**Hana Sakeba Yume Kakeru** (M18, #86) is the movie's song on the field stage (M14). Stand on the field in front of the
runways' round ends and press **E** or **Start performance** (on the decks E still works the curtain). The camera
follows the song's 110 takes in the supplied movie (10:50.8 to 14:15.5): over the crowd, onto each unit at a runway's round
end, up over the middle runway, behind the stage out to the grandstand. The curtain closes over the floral panel and
parts on the staircase at the film's cue, 12:45, and the walk's set comes back afterwards. The sky is the day dome of the
story's school yard set (`ppadv159_schoolyard`) while it plays. Drag and scroll as at Hikari; **Esc** or **Leave**
returns to the walk. The game has no music, motion or MV for the song. The film's backup dancers and crowd are left out
([approved](docs/data-not-from-the-dump.md)). The eleven dance where the film has them, in their series 3033 outfits,
if a dance track fitted from the film is in `Local/hanasakeba-dance.bin` or `~/.cache/hasu-campus/`. Without it the
stage stays empty. See [Fitting a movie song's dance](tools/movie/README.md).
Put the song in `Local/hanasakeba.ogg` or `~/.cache/hasu-campus/hanasakeba.ogg`, and rerun
`uv run tools/make_manifest.py` for the sky. `tools/movie/wire.py` draws the stage's outline over a movie frame
through a take's camera, and `tools/movie/solve.py` fits a camera to marked points, without a Unity run. Keep the
movie and its frames out of Git and public clips.

**The Buds after Snowmelt** (M17a, #64) is on its own stage by the school steps, 105期 Fes×LIVE of 2025-12-28 played
from its recording. Walk up the gate road to the front block of the crowd's seats, right before the stage, and press
**E** or **Start performance**, then pick a song: Overture, Otome Anthology, Vital Sign, Garando Flash, Theater
Ikizama or Yuki Mau Sora to Nibyou no Eien. The members on stage are the recording's: their motion, helper bones,
faces, lips, costumes and microphones, at the places the game spawned them, to each song's own cut of the show's audio.
Their walking copies on the campus are hidden while it plays; she stays where she stands, one of the crowd, even in a
song her recorded self sings (playing as Kaho, there are two Kahos: one on stage, you in the crowd). The crowd
on the gate road shows and plays the show's own penlight colours and moves. Each song plays its own timeline from the
game's bundles on the stage (M17b, #65): the lighting of the venue and of the members, the moving lights with their
beams, floor pools and gobos, the follow spots on the singers, the snow, and the projection on the school building.
The view is the song's own cameras, as the game cut them, then (**V**) the game's Arena and Stand cameras, which a
drag turns and the wheel zooms, within the game's limits, and which stay where you leave them. **G** (or the bar's button) leaves the camera to walk among the crowd, and **G** again goes back;
the end of the song or **Esc** puts her back where she stood. **N** and **R** play the next song or this one again.
Run `tools/make_manifest.py` again for the concert's costumes, props and timelines, `tools/make_live_audio.py` for its
songs and `tools/make_dmx_forms.py` for its lights' waveforms.

How a song's timeline plays (`SongStage`): the prefab's directors run by hand at the song's time; Unity's own tracks
play natively (the sub-timelines, the camera rigs, gobos, snow and screens), the venue's tracks bound by name as the
game binds them. The game's own tracks (renderer, avatar, lighting console, follow spot, song camera and video tracks)
load as field-only stubs from `dump.cs` (`Assets/Campus/GameScripts/Timeline/`, `Dmx/`; they do nothing on their own,
so stage 38's fixtures stay as they were while you walk) and our code mixes them, ported from hasu-web-reader's viewer:
`TimelineLighting`, `DmxConsole` (the game's own BeamCylinder and BeamDecal shaders on its own fixtures), `LightAim`,
`SongCamera`, `SongScreens`, and `StageLightPasses` (the game renderer's passes for the beams, pools and member gobos,
which URP's own renderer doesn't draw). Left out: the paid Volumetric Light Beam variant (its moments play on the game's
cones) and the lens flares. Leave, Esc, the next song or a failure put every material, light, transform and object of
the venue back as it was.

**The 1st music hall's concerts** (M17d, #67): the four 103期 Fes×LIVEs held in the hall, each from its recording in
the version of the hall it was held in: 10月度 第1部 (2023-10-30, the Halloween hall, 19: Runway, Trick & Cute,
Identity, Take It Over, Sugao no Pixel, Dream Believers), 10月度 第2部 (the same day, the autumn hall, 18: Nonfiction
Hero Show, KNOT, Senpen Banka; its timelines name a stage 20 that isn't in the game, so 18, as the browser's viewer),
12月度 (2023-12-28, the projection-mapping hall, 22: On your mark, Identity, Sparkly Spot, Reflection in the mirror,
Link to the FUTURE) and 2月度 (2024-02-29, the winter hall, 25: Overture, Happy Shijou Shugi!, Pleasure Feather,
Colorfulness, Trick & Cute, Dream Believers). In any version of the hall, walk down off the stage onto the floor in
front of it, where the hall's own audience figures stand, and press **E** or **Start performance**: the list has all
four. One held in another version reloads the hall in that version (you stay where you stood, and the season / date
setting stays as it was), and the season's version comes back when the song ends or you leave. The views, **V**, **G**,
**N**, **R** and **Esc** are as at The Buds' stage. None of the four has song lighting or crowd tracks in the data, so
the hall keeps its own materials, its audience figures stand still, and the bar's chip says so. The 2023 recordings
carry each limb's twist as the game showed it; their performers are posed through their costume's Avatar rebuilt to keep
it (`LivePerformer.TwistKept`), as the browser's solver skips Unity's twist distribution for them (for these four it
changes nothing: their costumes keep 1, 0, 1, 0 and their forearms and shins carry no roll). Where a recording
has a gap the performers hold their last frame under "No recording here" (no song has one). Run
`tools/make_manifest.py` again for the concerts' costumes and props, and `tools/make_live_audio.py` for their songs.

**The 2nd music hall's concerts** (M17c, #66): the eight Fes×LIVEs held in 八重咲ステージ, each from its recording in
the version of the hall its index names: on 26, the undecorated hall, 103期3月度 (2024-03-28), AUTUMN LINKED CARNIVAL
第1部 and 第2部 (2024-10-28) and 蓮華祭 (2025-03-30); 105期OPENING！ (2025-04-30) on 33; 撫子祭 (2025-06-29) on 35; 竜胆祭
(2025-10-31) on 37; Bloom Garden Party (2026-03-30, eleven members; not the field stage of M14) on 39. In any version of
the hall, walk down to the floor right before the stage, the crowd's front block, and press **E** or **Start
performance**: the list has all eight, and one held in another version reloads the hall in it (you stay where you stood,
the season / date stays, and the season's version comes back after), as in the 1st hall. This also reaches stage 26's
four, which fall in months the season picker resolves to 39 and 37. While a song plays, the hall's own crowd
(`3d_stage_NN_audience.json`, the game's seven rigs and 1,819 seats) shows and plays the show's penlights, body colour
and moves. 竜胆祭 and Bloom Garden Party have their songs' own timelines in the game's bundles, so they play with their
own lighting, moving lights, the hall's laser fans, follow spots, effects and lyric screens, and their song cameras;
Bloom Garden Party's first view is the broadcast's own switcher (**On air**, its `camera.json`: the song cameras, and
the fixed cameras it cut to at each song's start and end), then the song cameras. The other six have no song lighting in
the data: the hall keeps its own materials and the bar's chip says so (the browser borrows partial stand-ins from other
hall stages for 3月度, ALC 第2部 and 撫子祭; they aren't used here). Run `tools/make_manifest.py` again for their
costumes, props and timelines and `tools/make_live_audio.py` for their songs. Inside the halls the campus's members
aren't loaded, so there are no walking copies to hide.

**Performances in general** (M17.0, #63): Hikari is the first show on a shared framework that M17's recorded
concerts plug into. A place registers its venues as it loads (`PerformanceVenues`: a place, a volume to stand in and
its shows; the campus registers Hikari's at the amphitheater) and drops them when it's unloaded. In reach of one, E
hands the walk to `PerformanceSession`: it locks the walk (the follow camera off, her held and hidden, the living
campus frozen), hides the show's performers among the members walking about and turns the crowd on where the show asks
(`CampusCrowd.SetPerformanceActive`), runs the song's track as the clock, lets the audience drag and scroll with the
ease back, and on the song's end, Leave, Esc or a failure gives back the camera's pose and lens, her, her outfit and
the members, after the show has taken down its song and unloaded what it loaded (`IPerformanceShow.End` and `Unload`).
A show (`IPerformanceShow`) brings its songs, its camera and what it draws, any views to switch (V) and whether the
audience may walk in its crowd (G; the session gives her the walk back and puts her where she stood on leaving). Where a venue has several shows or a show
several songs, the walk's menu picks first; such a show's bar gets **Replay** (R) and **Next song** (N). The bar's
title, subtitle and note chip ("No song lighting in the data") are the song's. `PerformanceAudio` plays a segment of a
file (from a start, for a length) and streams files over 8 MB (a concert's recording) instead of decoding them
whole. A show that loads as it starts says so (`Preparing`): the clock waits for it (up to two minutes, then it
fails). Hikari has one song and no crowd, so there's no picker and no Replay. With the local dance it prepares while the
eight load, as before, and its `End` takes down the dancers (their bundles and the character light) and then the field.
It hides no members: the eight's walking copies stay as they were, and hiding them (M17's D8) waits for the user.

## Building the Mac app

A macOS app to run and test locally, without Unity open (the user, 2026-12-26; hosting and sharing it come later).
After the setup above (all of it but `make_lake.py`, `--rodin` and the Hikari / Hana Sakeba files, which the app leaves
out), with the sandbox off as for any Unity run:

    node tools/build_mac.mjs
    open out/build/HasuCampus.app

`HasuCampus.BuildMac.Build` (also the menu **Campus ▸ Build the Mac app**) builds `Assets/Campus/Campus.unity` as a
Universal macOS player (Apple silicon and Intel, Mono) in `out/build/HasuCampus.app`. A player has only the shaders
something in the build uses, so it adds two kinds to Graphics settings' Always Included Shaders: the shaders the
scripts find by name, and the one Unity built-in shader the game's materials use, `Unlit/Texture` (227 materials).
Without it the dorm corridor's door frames and lamps drew magenta. `build_mac.mjs` first clears Bee's player-build
graph, since Bee otherwise keeps the Burst step's result from the last build.

`tools/package_mac.py` then copies the game data the walk reads into the app's `Contents/Resources/Data/StreamingAssets/`:
- the bundles, with a manifest naming them relative to it;
- `Local/` and `data/campus/`;
- the asset store's crowd, faces, props, emotions and live costumes' avatars;
- from the site: The Buds' recording, the scenes the minigames play, `live_costumes.json` and `stageCameras.json`;
- The Buds' songs, from `~/.cache/hasu-campus/live/`.

That's about 2.8 GB. A player reads only that copy and ignores `HASU_WEB_READER` and the other variables
(`HasuPaths.Packaged`).

The bundles are the game's iOS builds, and a macOS player refuses them: "created for another build target that is not
compatible with this platform. File's Build target is: 9". The editor doesn't check. So the app gets copies re-marked
StandaloneOSX, with the user's OK (2026-12-26):
- Each serialized file's target platform goes from 9 to 2. Everything else stays byte for byte: UnityPy re-reads
  every object unchanged.
- They're packed again with LZ4 and without the game's 2-byte prefix.
- Apple silicon draws their Metal shaders and ASTC textures as the editor does.

The copies are kept in `out/mac-bundles/` and redone only when their source changes (about 40 s for all 8,603). The dump
itself is never written. Everything else is cloned on APFS, so it takes no extra space.

**Santa** (this Mac's, in Lockdown mode, 2026-12-26) kills ad-hoc-signed binaries it has no rule for. It blocks two
of them:
- **The app's executable**. Unity re-signs its copy of the player template's `UnityPlayer` with the bundle sealed in,
  so that hash changes with every build. `package_mac.py` therefore puts the template's own binary back as the
  executable: the same code, signed on its own, SHA-256 `60a542bd…925d` for 2022.3.62f2. One approval of that hash
  covers every build. Until it's approved the app exits at once (137). Swapping it in and adding StreamingAssets
  after Unity signed the app breaks the bundle's seal (`codesign --verify --deep` fails). That doesn't matter here, as
  the app isn't quarantined. A copy for other Macs needs signing again (#114), which changes the hash.
- **Unity's own `MonoBleedingEdge/bin/mono`**, which Burst's AOT step runs. While mono is blocked, `build_mac.mjs`
  builds with `--burst-disable-compilation`, so MagicaCloth's jobs run as plain C#, which is slower.

Unity itself is allowed, by its team ID. `santactl fileinfo <path>` tells whether a binary will run.

The app is game data: it stays in the git-ignored `out/`, never committed or uploaded. Left out, and the packaging
fails if one gets in:
- the 蓮を散歩 mirror's lake (`lake.bin`), so fishing and rafting have no door or menu entry;
- the movies' songs, credits and the Hikari dance track (`hikari*`, `hanasakeba*`), so Hikari and Hana Sakeba say what's
  missing as they do without them in the editor;
- FOT-RODIN, so the minigames' HUD falls back to the game's other faces.

To check a build, `node tools/smoke_mac.mjs` waits for the heavy lock, then runs the app with `-campus-smoke <dir>`
(`CampusSmoke`) and none of the walk's variables set. It walks from the gate, goes to the dorm hall and back, and plays
eight seconds of Otome Anthology from the front block. It writes every frame of the screen, HUD included, as a JPEG at
30 fps, then quits. It exits 1, with `CAMPUS smoke failed` in `out/smoke.log`, in three cases:
- a step fails;
- the song's clock (its audio's) falls behind real time;
- a frame is more than 0.2% Unity's error magenta.

ffmpeg joins the frames into `out/smoke.mp4`. It also logs the cameras and the pipeline, and draws the main camera once
into a texture (`out/smoke-main-camera.jpg`), to tell a broken view from a broken way to the screen.

Two problems it caught (2026-12-26):
- **The HUD's panel cleared the screen**, wiping the 3D view: it cleared for the tests' HUD pictures. It now clears
  only while it draws into a texture.
- **A song timed out** when its performers took more than 30 s to load. `PerformanceAudio`'s deadline now starts at
  its first read.

Like the editor, the app needs its own Metal shader cache warmed from Terminal.app (it's kept per app), and again
after a build adds a shader. From a Claude session before that, it crashes or hangs on a shader not yet cached, with
`monolithic_metal.pcm … Operation not permitted` in the log.

## What's in it (2026-12-22)

- Stage 38 as the game ships it (its own shaders, the sky's included), drawn with the game's Fes×LIVE URP settings
  ("Renderer settings" below), on a collision mesh made from our export, two-sided.
- Kaho (`playerCostume` on the Campus object) walking and running on story motions' own loops (`CampusMember`, since
  2026-12-23): Kaho's 歩く (`mot_00_40420@l`, 105-ep12-part13, 2.73 s) and 走る (`mot_00_01280@l`, 1.53 s), two gait
  cycles each, which walk and run in place and close without a seam. Each is sampled once: its hips travel (none on
  these) is taken back out every frame, and how fast her planted foot slides back is her speed (0.58 m/s walking,
  2.87 m/s running on Kaho); her hips are kept over her from the pose itself, but for each gait's sway. The walk and run keep
  in step by their cycles, and she blends between standing, walking and running linearly over 0.4 s. After a change to
the motions (`MOTIONS` in `tools/make_manifest.py`), run `make_manifest.py` again. Before, the gaits
  were one stride each cut from the walk-out and run-out motions (the browser's `gait.ts`): their ends didn't meet,
  so each loop jumped back at its seam (the run's by 9 times a normal frame's pose change), the walk surged over her
  feet as its travel was taken out evenly, and the run went 1.53 m/s. The game's MagicaCloth on her uniform; a
  CharacterController (0.3 m steps) and a follow camera.
- The Buds' other members in their uniforms, starting at the browser's spots (`data/campus/npcs.json`) and walking
  between places on a 4-slot school day (M6, `CampusNavMesh`, `CampusSchedule`, `CampusLiving`; composed, approved,
  `docs/data-not-from-the-dump.md`). A NavMesh is built at run time from stage 38's collision mesh and the outdoor
  stages' colliders (`NavMeshBuilder.UpdateNavMeshDataAsync`, Unity's built-in AI module: no package), while the
  loading screen is up; it's taken down while she's in a room. The day runs 48 minutes: Morning, Lunch, After school and
  Night, 12 minutes each, as the longest trip between two slots' spots is 196 m on the NavMesh (338 s at the walk's
  0.58 m/s) and each slot gives at least as long again there. **K** or the clock chip under the minimap pins a slot or
  pauses it. Members near you walk to their next spot on the same story walk as you (`mot_00_40420@l`) with a
  CharacterController, at the walk's own speed on their body; those not built move along their paths at 0.58 m/s, so
  the minimap and building them near you follow them. One blocked twice near her spot (or four times anywhere) stops
  there until her next goal.
- Meetings: each slot pairs the members up at a campus place where the story has exchanges between the two of them.
  Two built members within 2.6 m stop, face each other and go through one of their exchanges from where they are (the
  background or 3D set its lines are at in the story: `data/campus/npcs-<cid>.json`'s `at` and `meet`, from
  `tools/make_campus_npcs.py`), else one of theirs from elsewhere at school (the log says which); a line every 3.2 s,
  then 45 s before either chats again, overheard in a chip at the bottom when you're within 10 m. Talking to either ends
  it, and the other walks on. The day waits while a show plays (members stop where they are; a show's performers
  can be hidden until it's over; Hikari hides none).
- Far members cost less: past 18 m (12 m on phones) their MagicaCloth is off and their helper bones and face shapes
  update every 2nd frame, every 4th past 35 m (each threshold with 1.5 m either way before it switches back; the face
  rig follows the body every frame). Members are built within 48 m and freed past 70 m, one at a time
  (`campusStage.ts` NEAR and FAR; 32 and 48 m on phones).
- Talking (`CampusHud`, `CampusTalks`): within 2.4 m of a member, Talk; she turns to you and the camera looks at her
  over your shoulder (`TALK_VIEW`), and her next talk (kept in PlayerPrefs) shows in the story's message window:
  `[name]` over the line, white Klee One with a thin black outline, the reader's English under it, then "Read this
  scene" (the reader on the site at that line) and Bye. Walking as someone with a `data/campus/npcs-<cid>.json`,
  the talks come from it (exchanges between the two of you, each line's speaker named); else from `npcs.json`.
- The fonts are the game's own, from the APK's built-in data (`resources.assets`, where each TextMeshPro font's
  source `Font` ships whole; `tools/make_game_fonts.py` → `Local/fonts/`, opened at run time as dynamic SDF fonts; never
  in the project). The message line and name: Klee One SemiBold, whole (the game's `KleeOne-SemiBold SDF`; without it
  the site's web cut of it, else Hiragino). The message window is TextMeshPro, as the game's (#16): a `1920 × 1080` `Expand` uGUI canvas
  on the camera, the line at 52 with the game's line spacing −26 (TextMeshPro's own units, as `StoryUIWindow`'s
  `Message` has it), and the game's `SDF_ADV` outline (face dilate 0.2, black outline 0.2: the white glyph at its
  true weight, the black 0.05 em outside it, as the game's 32 pt / 4 px atlas gives; ours samples 64 pt / 8 px, the
  same ratio). The rest of the HUD takes, part by part, the face the game sets its nearest part in (counted on
  2026-12-25 over the 5.1.0 APK's built-in data, `resources.assets` and the 65 scenes: the font asset of each of
  its 11,170 TextMeshPro and uGUI texts):
  - Poppins Medium (`Poppins-Medium SDF`) for the Latin labels and buttons: the message window's English, hint and
    buttons (as the story window's `AUTO`, `TEXT` and `OFF`), the prompt, the crowd pill, the menus' titles and Close,
    the map's and doors' labels, the English names (the `Member` scene's `CharaNameEngText`), the concert's title and
    time (the Fes×LIVE / With×MEETS archive player's `SeekTimeLabel`).
  - Noto Sans JP Medium (`NotoSansJP-Medium SDF`) for the Japanese under a name or a card, and the notes there:
    the walk-as tiles (`Member`'s `CharaNameText`), the places' and outfits' cards and the lists' rows (the activity
    record's `PartName`, `Member`'s `TxtCardName`). Klee One is kept for the story's own lines (the message window,
    the overheard lines).
  - Poppins Regular for the season / date picker's months (the activity record's `YearText` and `Month`) and Poppins
    Light for the clock chip (the home header's `HeaderClock`).
  - FOT-RODIN Pro B and EB (`FOT-RODINPRO-B SDF`, `-EB SDF`: 3,721 texts) is the face of the game's rhythm-game side
    only: the live HUD (`RhythmGameMain`'s `SCORE`, `VOLTAGE`), song select, decks, cards, training and grade lives,
    and their popups' OK / Cancel (`TPopupLearning…`, `TPopupConfirmDeck…`). The parts the walk is like (the home,
    the story, the activity record, `Member`, settings, the Fes×LIVE / With×MEETS player) have none of it (they are
    Noto Sans JP Medium and Poppins, which have 4,222 and 2,845 texts in all), so the walk itself doesn't use it.
    The minigames' HUD does, being after the rhythm game's (`make_game_fonts.py --rodin`): B for its labels and
    numbers, EB for its key caps, callouts and rank, white with the rhythm HUD's coloured outline outside the face
    (UI Toolkit's own outline straddles the glyph's edge, so `HudKit.HudText` draws the outlined copy under the face).

  The fallbacks are the game's: Poppins (any weight) and Rodin have none of their own and TMP Settings has no global
  list, so a character they lack comes from TMP Settings' default font asset, Noto Sans JP Medium, whose own table is
  [Poppins Medium]; the UI Toolkit faces here fall back on Noto Sans JP Medium the same way. Klee One falls back on
  Noto Sans JP Medium too, but the whole font has every character of `data/campus/` (2026-12-25), so the log names
  any character of the message window that falls back (`font: … has no U+…`). Without the game's fonts the UI
  Toolkit HUD takes Helvetica Neue Medium from the system (and the story's face for the Japanese: Klee One's web cut,
  else Hiragino), and the message window's
  English and buttons the first system UI face (the Mac's Helvetica Neue opens there as its Regular). The rest of the
  HUD is UI Toolkit (`FontAsset.CreateFontAsset(path, …)`). TextMeshPro's Essential
  Resources (its settings and SDF shaders, Unity's package content under the Unity Companion License, Liberation Sans
  under the OFL: no game data) are committed in `Assets/TextMesh Pro/`; **Campus ▸ Import TMP Essentials**
  (`-executeMethod HasuCampus.CampusSceneSetup.ImportTmpEssentials`) brings them back from the package if they go.
- The minimap (`CampusMap`): the campus drawn once from straight above (orthographic, the gate at the bottom, the
  browser's square), 90 m round her, her arrow, the members as the story's face icons in their colours.
- A character menu: walk as any of The Buds' eight in her series-1006 uniform; she takes your place, and whoever you
  were goes back to her spot.

- Faces, blink, helper bones and face bones (2026-12-22), the game's scripts that load missing here, ported from the
  browser's ports and run after the pose, before MagicaCloth (`CampusMember.LateUpdate`):
  - `Assets/Campus/GameScripts` is an assembly named `Core`, as the game's MonoScripts name it (the way MagicaCloth's
    `MagicaClothV2` binds), with the field layouts of the game's `FaceBonesCopier`, `SubBoneController`,
    `BonePairDefinitionMaster` and their types from dump.cs. The prefab's own serialized data binds to them: the face
    rig's bones, the 42 helper rules and their rest pose (on all eight uniforms it equals the bones' rest: 0.000°, 0.00 mm).
  - `SubBones` (`src/engine/subBoneController.ts`), `FaceBones` (`faceBonesCopier.ts`), `FaceRig` (`src/live/face.ts`:
    the normal expression), its data read at run time from the local store
    (`live/face/<costume>_face.json`, `AssetStore`); every shape it names is on the meshes (63 to 140 per member).
  - The helpers call Unity's own `Quaternion.SlerpUnclamped`, as the game's `TwistSubBone` does: for the rolls'
    negative magnifications it isn't a slerp, so the browser's rolls differ (#428).
  - The blink is the game's rule off a stream, as the browser has it since hasu-web-reader#460 (`storyBlink.ts`): story
    mode's, on each member's EmotionData (`3d/emotions/emotion_<name>.json`, from the local store): every
    `BlinkInterval` s (5 s for Kaho, 6 s Sayaka, 7 s Kozue, 8 s Tsuzuri), the eyelids close linearly, stay shut and snap
    open, on expressions that allow blinking. A live costume's own `AutoBlink` has no timer (it blinks only on a
    stream's switch packets).
  - A story costume's hair and skirt (Sachi's in the council room) are UTJ SpringBone, not MagicaCloth: the game ships
    UnityChan SpringBone 1.1 as `com.unity.animations.springbone`. `Assets/ThirdParty/UnityChanSpringBone` is that
    package's runtime (MIT, pinned, `THIRD_PARTY_NOTICES.md`) under the same assembly name, so the costume's springs
    and colliders bind to it. `CampusMember` steps it after her face, and its cloth LOD turns it off like MagicaCloth.
    The springs collide with her body only, as in the game. A seated member (`CampusMember.Sit`) also gets a seat
    under her skirt, our own addition (`SeatedCloth`, #88): a sphere topped at her body's lowest point under her, so
    Sachi's skirt stops inside the cushion instead of hanging under it. The skirt's own angle limits keep it from lying
    flat. Uniforms' MagicaCloth skirts don't get it yet.

- The members' rooms (M3, `CampusRooms`): the eleven With×MEETS rooms (livelocations 06 花帆 … 34 セラス), each its
  own place: going in unloads stage 38's scene and the bundles only it uses (and frees the members), coming out
  unloads the room and returns her to the hall. In a room she starts about a metre inside its front door, facing in
  (#58). The rooms are closed boxes drawn from inside, so a room has a second, one-sided collider that stops the
  camera only at faces looking at it, and a box at the front door so it doesn't look through the door's wall.
- Her wardrobe in her own room: Megumi's clothes stand (12, `cloth_stand`) and Izumi's clothes on her wall (32,
  `cloth`) are named in their scenes (the others below); within 0.8 m of it, E opens every exported costume of hers
  (hasu-web-reader's `public/data/live_costumes.json`, named as the character viewer's Outfit list names them), and she walks on in
  the one picked (the gaits are humanoid, so they play on any costume; their speeds are measured again on the new
  body), the old costume's bundles unloaded.

- **Student council room (生徒会室)**. The
  [room at warm dusk](docs/campus-roadmap.md#m4-more-places-and-seasons-4) uses the story's furniture
  and reads its layout from hasu-web-reader's `public/data/scenarios/103-ep12-part7.json`.
- A wardrobe in every room: Megumi's and Izumi's named in their scenes; the other nine spots picked by eye with the user
  (2026-12-23): by the clothes or clothes furniture Ginko's, Hime's, Kosuzu's, Tsuzuri's, Kozue's and Rurino's rooms show,
  and by the bed or shelves in Ceras's, Kaho's and Sayaka's, which show none.
- The Buds' crowd on the gate road (`CampusCrowd`, M7 #7): reads `live/crowd/3d_stage_38_audience.json` at run time from
  `AssetStore.Root` and clones Stage 38's 7 base character Animators with two URP instanced shaders
  (`HasuCampus/AudienceBody` and `HasuCampus/AudiencePenlight`). Kept off while roaming (and off by default on phones even
  during performances), zero colliders (walk-through), toggled with **B** or the top-right Crowd pill. Hooks for the
  Stage 38 performance (#34: `SetPerformanceActive`, `SetBodyColor`, `SetPenlightColors`, `TriggerAnimation`) are in
  place. `PerformanceSession` calls `SetPerformanceActive` for a show that asks for the crowd (none does yet: Hikari
  doesn't); the others wait for M17a, so the crowd plays its controller's default state in the venue's own colours.

Not yet: touch controls,
the show's lighting (its timeline's own tracks don't load).

## Renderer settings: the game's Fes×LIVE pipeline

The game draws stage 38 with its Fes×LIVE URP asset, `InspixLiveURPAsset`, so this project's asset and renderer
(`Assets/ProbeURP.asset`, `Assets/ProbeRenderer.asset`) are set to it and its renderer: `Assets/Campus/Editor/GameUrp.cs`
(menu **Campus ▸ Match the game's URP**, or `node tools/run_unity.mjs -quit -executeMethod HasuCampus.GameUrp.Apply`)
sets them and the global settings' rendering layers, and Unity writes the files, the derived `m_Prefilter*` fields
included. Why that asset (5.1.0 `dump.cs` and
`libil2cpp.so`):

- Stage 38 is the venue of one live, 105期 Fes×LIVE 〜The Buds after Snowmelt〜 (2025-12-28, `liveType` 1 in
  hasu-web-reader's `public/data/live_index.json`). The game loads a stage only in the live scene: every call of
  `LiveLocationsRecord.GetStageAssetAddress` is in `LiveSceneControllerLogic` (`FindLocationPaths`, `Initialize`,
  `LoadLocationAssets`), apart from `TimelineUtility.GetStageSceneName`, which only builds a name.
- `LiveSceneControllerLogic.<Initialize>d__12.MoveNext` (RVA 0x4F6ECD4) calls
  `InLiveSettingChanger.SwitchToLiveSceneSetting(param.InGameOption.schoolLive)` (0x4F5B8E0). That sets 30 fps and calls
  `ApplyURPSetting` with `"InspixLiveURPAsset"` when `schoolLive` is `SchoolLive.Fes` (1), else `"WithLiveURPAsset"`
  (string literals 8616 and 14804). `ApplyURPSetting` (0x4F5B994) `Resources.Load`s it into
  `QualitySettings.renderPipeline` (into `GraphicsSettings.renderPipelineAsset` if the quality level has none), and
  `OnDestroy` puts the old one back. Nothing else in the game sets a pipeline asset: both setters are called only there.
- `CameraManager.SetRenderPipelineDefault` (0x4F4E590) sets each live camera's renderer index to −1, the asset's
  default: renderer 0, `FesLiveURPData`.

`UniversalRP-HighQuality` (`globalgamemanagers.assets`, the asset `GraphicsSettings` and every quality level name) is
what the game draws with outside lives, not what's on screen with stage 38.

The assets are decoded from the APK's `assets/bin/Data/data.unity3d`. It has no type trees, so the fields are read in
`dump.cs` order, and every object reads to its last byte. `InspixLiveURPAsset` is `resources.assets` path id 100552;
its renderers are `FesLiveURPData` (100551) and `InspixLiveURPData_UI` (100553, the UI layer only). Compared with
`UniversalRP-HighQuality`, it has:
- depth and opaque textures on
- 3 shadow cascades over 20 m (split 1/3, border 0.0714), and no soft shadows
- additional lights per vertex (at most 2 per object), with no shadows
- dynamic batching on; mixed lighting and terrain holes off

Everything else is the same: HDR, MSAA 2×, the main light per pixel with 2048 shadows, light cookies, the SRP batcher,
light layers off. `FesLiveURPData`'s own settings are here too: forward, no depth priming, depth copied after opaques,
no transparent shadow receiving, and the default stencil state's pass operation Keep, as in all four of the game's
renderers. The global settings are the game's (`UniversalRenderPipelineGlobalSettings`, `globalgamemanagers.assets`
path id 8464): 8 rendering layers, `Light Layer default` and `Light Layer 1`–`7`.

What still differs from the game's renderer:
- **SH**: `m_ShEvalMode` is PerVertex here. The game's is Auto, which URP resolves to PerVertex where
  `SHADER_API_MOBILE` is defined (the game's iOS and Android builds) and to PerPixel on a Mac
  (`PlatformAutoDetect.ShAutoDetect`).
- **Renderer features**: `FesLiveURPData` has nine, all the game's own scripts (assembly `Core`), and none of them is
  here:
  - Four `Inspix.RenderPipeline.CustomRenderObjects`, which are URP's RenderObjects settings plus render-target,
    keyword and raster options. `Avatar` draws layer 21 (`InspixLiveAvatar`) after opaques with the passes
    `UniversalForward`, `Outline` and `SRPDefaultUnlit`. `AvatarStencil` and `AvatarOutlineStencil` (layer 21) and
    `StageStencil` (layer 25, `IgnoreBeamDecal`) write stencil 1 and 2 with raster and blend off.
  - Four `Inspix.RenderPipeline.LowResolutionRenderFeature`: `IgnoreAvatarDecal`, `AvatarOnlyDecal`,
    `IgnoreStageDecal` and `LowResolutionTransparent`. These draw the passes `BeamDecal`, `AvatarMaskedRender`,
    `MirrorBall`, `BeamCylinder` and `LensFlare` at a reduced resolution.
  - One `Inspix.PostProcessing.InspixPostFXRendererFeature`, `NewInspixBloomRenderPassFeature`: the bloom.

  This project has one URP RenderObjects instead, `Outline`. It draws the `Outline` pass on every layer after opaques.
  The game draws that pass only on layer 21, together with `UniversalForward` and `SRPDefaultUnlit`, and adds the
  stencil writes.
- **Layer masks**: the game's renderer draws layers 0, 5, 22 and 25 as opaque (0x2400021) and 0, 1, 5, 21, 22, 25 and
  26 as transparent (0x6600023). It leaves opaque layer 21 to its `Avatar` pass. Here both masks are every layer,
  since those passes aren't here.
- **Light layers**: off in both the game's asset and here. The 8 layer names come from the global settings, not from
  the asset.
- **Post-processing**: the game's bloom feature (above) isn't here.

**The sky**: `Sky_Moon/sky` (material `Sc_bg036_sky`) has the game's Unlit Shader Graph,
`Shader Graphs/RS_SkyDomeRepeat_MultiTex`; its material bundle ships one pass-0 variant, with no keywords. Sometimes
that shader can't be drawn here: it isn't supported, or one of its variants falls back to Unity's error shader (the log
says so when it's first drawn). Then `CampusBootstrap` gives the sky a stand-in, URP's Unlit with its own texture, and
logs a warning. A run from a Claude session sees this, because the Metal compiler can't write its cache there
(`monolithic_metal.pcm: Operation not permitted`) until `tools/warm_metal.mjs` has warmed it ("Checking it").

## Checking it

`Assets/Campus/Tests/CampusWalkTest.cs` drives her with a scripted stick and writes pictures to `out/`;
`CampusParityTest.cs` checks the minimap, a talk with Ginko (the prompt, her turning, the window, the camera back),
the character menu and walking as Sayaka, and members freed far away. With `CAMPUS_HUD_SHOTS=1` its pictures include
the HUD (its panel drawn into a texture, and the message window's TextMeshPro canvas drawn by the camera): run that
from Terminal.app, as the HUD's shaders (UI Toolkit's, the SDF text) can't compile in a Claude session, and drawing them
uncompiled crashed Metal. With it, the talk's picture is taken again without the message canvas
(`out/unity_talk_no_text.png`), and the Japanese line's box must differ by white glyphs and a black outline: a
TextMeshPro shader Metal couldn't compile (a cold cache: `tools/warm_metal.mjs`, below) draws nothing there and fails.
Without it the message window isn't drawn, and its check takes the window's laid-out height.
`CampusRoomsTest.cs` plays Izumi into every room and back (a wide view, a view from straight above and her in each),
then in her own room to her clothes, the wardrobe's list, another outfit, walking and running in it. Run Unity
through `tools/run_unity.mjs`: it waits for the Mac's heavy lock (`scripts/heavy_lock.mjs`: one heavy job at a time,
Unity or headless Chrome, across every session and agent), then runs this project in batch mode:

    node tools/run_unity.mjs -runTests -testPlatform PlayMode -testFilter CampusWalkTest \
      -testResults "$PWD/out/results.xml" -logFile "$PWD/out/unity.log"

(Absolute paths: Unity resolves a relative `-testResults` inside the project.)

**The Metal shader cache** (#90): a Unity run from a Claude session can only draw shaders Metal has already compiled.
The session runs inside the Meta launcher's Seatbelt sandbox (`META_3PAI_SANDBOX_RUNTIME=seatbelt`; the Bash tool's
sandbox switch doesn't lift it), every Unity it starts inherits it, and a sandboxed process can't issue the sandbox
extension Metal's compiler service needs for Unity's cache folder (the log says `sandbox_extension_issue_file failed …
com.apple.metalfe … Operation not permitted`, then `monolithic_metal.pcm … Operation not permitted` for each shader it
couldn't compile). There's no setting that moves the cache out of the way, so after a merge to main, a rebase or a new
bundle group the user warms it from Terminal.app:

    node tools/warm_metal.mjs [worktree…]

It runs the whole PlayMode suite with `CAMPUS_HUD_SHOTS=1` in each worktree given (default: its own checkout), through
`run_unity.mjs`, into `out/warm-metal.log` and `out/warm-metal.xml`, and prints the tests run and the shader compiles
that failed (0 from Terminal.app; it won't start inside a sandbox). `run_unity.mjs` counts those lines in every run's
log (its `-logFile`, else Unity's `Editor.log`) and says so when there are any, and `node tools/metal_cache.mjs out/unity.log` counts them in a log
already written: then the run's pictures aren't to be trusted, and a session stops and asks for the warm-up.

`CampusFieldStageTest` approaches on foot, sends E through the walk’s interaction handler, checks the curtain,
screen and barrier, climbs to the landing and visits a room. Its views are `out/unity_stage_*.png`.
`CampusHikariStageTest` records the `hikari` clip, checks the blossoms, lighting and speaker colliders, walks
from the terraces to the center of the deck and visits a room. Its pictures are `out/unity_hikari*.png`.
`CampusPerformanceTest` tests the audio sample clock separately and uses a fixed clock for the silent
`hikari-performance` clip, skipping between the opening, reveal, gold wave,
gallery, overhead turns, sunrise and return. It disables the private
lettering and renders the gallery from the miniature sets.
`CampusHanaSakebaTest` (M18) checks that the field in front of the runways starts Hana Sakeba and never overlaps the
curtain's reach, then plays the song on a fixed clock for the silent `hanasakeba` clip: the crowd's view, overhead above
the middle runway, the views out to the field, the curtain closing and parting on the staircase, the day sky, and Leave
giving the walk its set and sky back. With `HANASAKEBA_FILM=1` its `FilmFrames` draws every film frame of the song into
`out/clips/hanasakeba-film/`, to set beside the movie privately.
`CampusPerformanceSessionTest` (M17.0) drives `PerformanceSession` with a fake show and a fake walk, without game
data: out of reach, a menu or the map open, the show and song pickers, cancel while loading, failures giving everything
back, Esc, Replay, Next song, the members hidden and shown, the crowd hook, and `PerformanceAudio`'s segments and
streaming on a generated WAV (and on the private Ogg if it's there). Its `FakeShowOnTheWalk` runs a fake show through
the real walk: its venue by Ginko, the menu's song picker, Ginko hidden and back, the crowd's hook, the concert bar with
its note chip (`out/performance_note.png`) and the `performance-framework` clip.
`LiveChunksTest` (EditMode, M17a) reads The Buds' motion, helper-bone and lip chunks and expression packets and compares
every sample with what hasu-web-reader's own parsers give for the same chunks (`out/live-reference`, above): the frames
kept after the tracking restarts, the body, the 95 muscles, the helper bones, the mouth, the expression's crossfade and
blink, and the crowd's seeded shuffles. `CampusBudsTest` (M17a) plays Otome Anthology through the real walk: the venue on
the front block, the six songs in the picker, Kaho's and Ginko's hips and head at the song's five fixed times against
the browser's LiveStage (within 2 cm), faces and lips moving, microphones in hand, feet on the stage, the crowd's
penlights and triggers, the song camera by default (M17b) and its five fixed times (`unity_buds_songcam_*`, with the
Arena camera's view beside them, `unity_buds_arena_*`, for the browser's at the same times), a follow spot on Kaho and
Ginko, the Arena and Stand cameras and a drag that stays, walking in the crowd and back, Next song, Leave and Esc giving
back her spot, outfit and schedule and the venue bit for bit (`VenueState`); its pictures are `out/unity_buds_*.png`
(`unity_buds_before` is the Arena camera's view without the show) and its clips `buds-otome` and `buds-songs`.
`CampusBudsLightingTest` (M17b) plays The Buds' 13 song and MC timelines on stage 38 and compares, at fixed times of
each, the venue's renderer values, the members' lighting values and the 154 fixtures' states with hasu-web-reader's own
code (`out/live-reference`, above; clip times rounded as its export rounds them), checks the projection's video on the
screens' texture, takes a picture from each timeline's camera and the Arena's (`out/unity_m17b_*.png`) and checks the
venue bit for bit after each. Its `AudioOnTheShowsClock` checks Unity's decode of the
song's Ogg against the show's audio (within one motion frame), the session's clock on the audio's samples, a failure
mid-song, missing audio and Leave.
`CampusHallConcertTest` (M17d) plays the 1st music hall's four through the real walk from December's hall: the four in
every version's list, Start performance only on the floor in front of the stage, three of them reloading the hall in
their own version and the December hall back after (the season unchanged), one song of each on a fixed clock with every
performer's hips, head, elbows and wrists at five fixed times against the browser's LiveStage (within 2 cm) and her
arms' and legs' bones turned within 1° of its (the 2023 ones against Unity's twist distribution too), faces and lips
moving, feet on the stage, the Arena and Stand cameras, walking among the audience, and the walk given back each time;
pictures `out/unity_hall1_*.png` (`_twist_kept` / `_twist_distributed`: a forearm as posed and as the costume's own
Avatar would twist it) and a clip a concert (`hall1-<live>`). `GapsHoldThePose` holds the performers over 10月度 第1部's
gap under "No recording here" (`hall1-gap`); `AudioOnTheShowsClock` checks each concert's song's Ogg against the show's
audio, the clock, a failure mid-song in another version and missing audio (refused before the hall reloads).
`LiveChunksTest` reads the four's chunks against the browser's too, and checks their stages, gaps, twist setting and
2月度's re-packed muscles.
`CampusHall2ConcertTest` (M17c) plays the 2nd music hall's eight through the real walk from December's hall (26):
`EightConcertsStartAndLeave` checks all eight in the list, the crowd's layout and rigs, Start performance only on the
front block, each concert started from the picker (four reloading the hall in their own version, December's back after,
the season unchanged), the crowd shown with the song's penlights, the chip or the game's cameras, the Stand camera,
walking in the crowd, the walk given back each time, then the season picker in the hall (`out/unity_hall2_*.png`, the
`hall2-montage` clip of the six without song lighting); `RindouAndBloomAtTheirFixedTimes` plays 竜胆祭's Hajimari no
Hane Oto on 37 and Bloom Garden Party's Ima, Kako, Mirai no Sangenshoku (reloading into 39) on a fixed clock: every
performer's hips, head, elbows and wrists at five fixed times against the browser's LiveStage (within 2 cm) and her limbs
within 1°, the song's venue and member lighting at the browser's sample times (none may differ), On air's cuts, the
frame time with eleven on stage, and the clips `hall2-rindou` and `hall2-bloom`; `AudioOnTheShowsClock` checks a song of
each concert's Ogg against the show's audio, the clock, a failure mid-song in another version and missing audio.
`CampusHall2LightingTest` runs `CampusBudsLightingTest`'s comparison on 竜胆祭's 14 timelines (stage 37) and Bloom
Garden Party's 21 (stage 39), the fixtures' states included (`out/unity_hall2lit_*.png`).
`CampusCrowdTest` checks the default-off roaming state, toggles The Buds' crowd via `B`, verifies animated rigs,
records `out/unity_crowd_off.png`, `out/unity_crowd_on.png` and the 90-frame `crowd-off` and `crowd` clips (one path, before and after), walks straight through a
dense crowd cluster (zero colliders), checks the desktop/mobile performance truth table and verifies a room round-trip.
`CampusLivingTest` checks the NavMesh at the gate, the courtyard, the 2nd music hall and the gym, measures every trip of
the day on it (the slot must be at least twice the longest at 0.58 m/s), checks that a meeting's exchange comes from
where it is, the clock and the **K** picker, Ginko walking to lunch on her NavMesh path while Hime, not built, moves
along hers, Ginko meeting someone where the story has an exchange of theirs and that exchange with the overheard chip,
talking to Ginko ending it with her partner walking on, the LOD levels, and the NavMesh going in a room, coming back
and being freed with the walk. It writes `out/unity_m6_walking.png`, `out/unity_m6_meeting.png` and the `m6-living`
clip.
`CampusPlacesTest` (M4) goes through every new door: the school's entrance, then from its hall into the hall, the
classroom and the rooftop and back; the dorm hall's lounge and bath; a run across the courtyard to the 1st music hall's
disc, the season changed inside both halls (December's 22 becoming October's 18; October's 37 becoming March's 39); the
club room to the lesson room and the story's club room; the story's gate and courtyard. It records the `m4-places` clip
and checks stage 38 keeps its snow and every scene and bundle goes when she leaves. `EveryPlaceLoads` loads every M4
place in every version the seasons pick and checks she's on its floor with a way out: `out/unity_m4_place_<id>.png`,
the campus discs from above (`unity_m4_door_<to>.png`), the halls' new doors (`unity_m4_hall_door_<to>.png`) and all of
the campus's on a map (`unity_m4_doors_map.png`). The halls' shaders are new to the Metal cache: warm it (`tools/warm_metal.mjs`)
before trusting their pictures from a Claude session (magenta there is the cache, not the place).
`CampusTeaTest` (M10a) goes into the club room, to its "Make tea" disc, plays a round (a perfect cup and its guest
drinking, a spilled one, four more), checks the result and the best score (the user's own kept), and goes back to the
club room by the disc: the `tea` clip and `out/unity_tea_*.png`. The tea's rules have EditMode tests of their numbers
(`Tests/EditMode/TeaRulesTest.cs`: `-testPlatform EditMode`). `CampusBoxesTest` (M10b) goes to the dorm corridor's
disc, plays a round of boxes (a perfect one, one on the wrong stack, one off-centre, then perfect ones, a full stack
carried in) and goes back to the disc: the `boxes` clip and `out/unity_boxes_*.png`; `BoxRulesTest` checks its rules'
numbers. `CampusFishingTest` (M10c) goes from the campus's disc to the pier, lands a fish and plays out the session,
then goes back to the disc: the `fishing` clip and `out/unity_fishing_*.png`; `FishRulesTest` checks its rules. `CampusRaftingTest` (M10d) goes from the campus's disc onto the
lake, paddles, capsizes and climbs back on, crosses to the far shore and goes back to the disc: the `rafting` clip and
`out/unity_rafting_*.png`; `RaftRulesTest` checks its rules. Each checks its HUD's words as it goes (the prompts, the
judgements, the first tip, the result's rows: `MinigameHud.HintText`, `FlashText`, `TipText`, `ResultText`); the HUD
itself is in their pictures and clips with `CAMPUS_HUD_SHOTS=1`, as the walk's. Omit
`-testFilter CampusWalkTest` above to run all the play-mode tests together.

`CampusCouncilTest` walks from spawn around the stage to the glass doors, through the school hall to the
council room and back. It checks all eleven dorm door prompts, a visit to Kaho's room, the stair exits, direct
travel and failed scene cleanup. Set `CAMPUS_HUD_SHOTS=1` on the Unity run for the labels and prompts.
Run `uv run python -I tools/make_clip.py council dorm` to join the frames in `out/clips/`.

`CampusWalkTest` also checks the sky. The test fails if stage 38 has no sky dome, if the sky fell back to its stand-in, if more than
0.2% of any of its pictures is the error shader's magenta, or if one colour covers more than 95% of one (nothing
drawn). The sky is in `unity_ginko` and `unity_run_side`. When the run's own log shows that the Metal compiler couldn't write its cache, the test is
inconclusive instead. From a Claude session it stays inconclusive until `tools/warm_metal.mjs` has warmed the cache.

`CampusFaceTest` checks the faces and helper
bones: what bound per member, the blink's times, Kaho's face open, half-closed and closed, her run's @a at 1.5 s with the
helper bones driven and as the prefab has them (body, elbow, knee, shoulder), and every helper's local transform
(`out/unity_subbones.json`). Against the browser's in the same pose (characters.html, `window.__characterStage`): with
Unity's own input rotations, the browser's solver gives every helper within 0.026° but the left upper-arm rolls (#428);
the helpers differ more (median 0.5–0.9°, at most 4.9°) because the input bones do (0.6–4.9°: Unity's humanoid
retargeting against the browser's port of it).

`run_unity.mjs` gives each project its own `TMPDIR`: Unity compiles through Roslyn's shared compiler server, whose
socket is in `$TMPDIR` under one name for every Unity from this install, so a compile could go to a server another
session's Unity had started, in that session's sandbox, and fail to write this project's `Library` ("Access … denied").

**Clips for PRs** (CLAUDE.md: PRs show the change on video). `ClipRecorder` (in the tests) saves every frame a camera draws
between `Begin` and `End` as JPEGs in `out/clips/<name>/`, at the tests' 30 frames a second of game time, with the HUD
over them when `CAMPUS_HUD_SHOTS=1`. It leaves out frames the camera drew elsewhere, and any while its `pause` holds (a
place loading). `python3 tools/make_clip.py [name ...]` joins each into `out/clips/<name>.mp4` with ffmpeg. The tests
record `walk-run` (CampusWalkTest), `talk-ginko` (CampusParityTest), `wardrobe` and `dorm-door` (CampusRoomsTest),
`council` and `dorm` (CampusCouncilTest), `hikari` (CampusHikariStageTest), `hikari-performance` (CampusPerformanceTest),
`hanasakeba` (CampusHanaSakebaTest),
`performance-framework` (CampusPerformanceSessionTest),
`crowd-off` and `crowd` (CampusCrowdTest), `buds-otome` and `buds-songs` (CampusBudsTest), `hall1-<live>` and `hall1-gap` (CampusHallConcertTest), `hall2-montage`,
`hall2-rindou` and `hall2-bloom` (CampusHall2ConcertTest), `m6-living` (CampusLivingTest), `m4-places` (CampusPlacesTest),
`tea` (CampusTeaTest), `boxes` (CampusBoxesTest), `fishing` (CampusFishingTest) and `rafting` (CampusRaftingTest).
A new visible change records its own. Upload the MP4 to the docs bucket and link it in the PR, like the pictures.

A Unity project opens in one process at a time: working in another worktree, give it its own copy (its `Library/`
can be copied from here with `rsync -a` to skip the first import, and `Assets/MagicaCloth2/` copied too). If a batch
compile then fails with "Cannot open … `Library/Bee/artifacts/…/HasuCampus.dll` for writing … denied", delete the
copied `HasuCampus.*` there: files the editor wrote (with `com.apple.provenance`) could be read but not rewritten by
the batch run's compiler (2026-12-23).

It prints `CAMPUS` lines: how far she went, the gaits' speeds, how far her hips get ahead of her, how far her pose
moves per frame (a seam or a hard blend shows as a maximum well over the median: the run must stay under twice it),
where the hedge stopped her.
Renders from a Claude session need the Metal shader cache warmed (`tools/warm_metal.mjs`, above).
