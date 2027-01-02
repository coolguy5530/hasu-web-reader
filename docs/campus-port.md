# The campus walk in three.js: the port plan (M20)

(Moved here from hasu-campus's `docs/three-js-port.md` on 2026-12-31, as it stood at hasu-campus 5a1c54a, when hasu-campus
was wound down and archived (hasu-campus `docs/wind-down.md`). Written there, so "the Unity walk's" files are
hasu-campus's (`git -C ~/github/hasu-campus show origin/main:<path>`), `hasu-campus#N` is an issue or PR there and `#N`
this repo's. Each item's port is recorded in `docs/campus.md`; the milestones are in `docs/campus-roadmap.md`.)

The user decided on 2026-12-30 to move the campus walk from the Unity WebGL build to three.js on the site, porting the
Unity walk's systems that have no site equivalent into hasu-web-reader, and to leave Hikari's set out for now. The
reasons: iterating without the shared Unity lock and WebGL builds, the first load, phones, and the site already porting
much of the game (the toon material, cloth, faces, the concerts, the story's staging).

The work happens in **hasu-web-reader**, beside the code it reuses, from sessions started there (hasu-campus's CLAUDE.md:
it never changed the site). This plan, the roadmap's M20 row and the decisions below were kept there until 2026-12-31. The beta's computers play
the three.js walk since 2026-12-31, and hasu-campus's Unity web build was retired that day (M12w): its last build stays in
the bucket's `campus-web/` until a hasu-web-reader session removes it. The Unity walk itself, on hasu-campus's `origin/main`,
stays the port's reference.

It was mapped on 2026-12-30 from hasu-campus at 0855210 and the site's `beta` at 3bb10bee, reading both and the
reference viewer (hoo-knows' archive). Sizes are in PRs: **S** about 1, **M** 2–3, **L** 4–6. Paths without a repo
are the site's (`src/…`, `public/…`); Unity files are hasu-campus's `Assets/Campus/Scripts/`.

## What it adds up to

About 80–90 PRs: roughly 38 in phase 1, 30 in phase 2 and 23 in phase 3. That's well over the 2026-12-27 estimate of
20–30 (`docs/campus-roadmap.md`, "Three.js port or WebGL build"). Since then the Unity walk grew from 23,000 lines to
30,000, and the rehost of hoo-knows' archive (hasu-campus's CLAUDE.md, 2026-12-29) makes its places replace the Unity walk's rather
than be ported. Phase 1 needs no decisions and runs as five tracks side by side (members and the living campus; HUD and
talks; the shows; the minigames; start-up), so several hasu-web-reader sessions can work at once.

## Decisions for the user

These block the items that name them. Phase 1 doesn't wait on any of them.

**The user's answers (2026-12-30):**
- **D1: the reference wins**, but Kozue's and Megumi's rooms come back: the reference's dorm corridor gets two more
  room doors for them (which doors is a composed pick, with its row). The game-only places the reference has no door
  for are D1's open end; item 19 lists them for the user.
- **D2: yes**, the user has its owner's OK for the site to serve the reference's files.
- **D3: teleport doors first**; seamless later (item 26). Seamless doors came 2026-12-31 and are the default since
  (`?seamless=0` gives teleport doors; `docs/campus.md`).
- **D4: yes**, the day comes to the site's campus (item 29), reversing the site's "night of The Buds".
- **D5: the mirror's lake on the beta only**, so it can be shared privately; not on the public site.
- **D6: Noto Sans JP stands in for FOT-RODIN**, as the site already does (a row); the rhythm game's HUD sprites are
  game art and get served (an export script in hasu-web-reader).
- **D7: the port's rows go in the site's list**, in the PR that adds each piece; hasu-campus's list stays the
  Unity walk's record.
- **D8: yes**, both stay: the field stage (its mirror pieces on the beta only, as D5) and the council room (its door
  placed in the reference's school: a composed pick, with its row).

| # | Question | Why it matters |
| --- | --- | --- |
| D1 | Where the reference and the Unity walk disagree, which wins? CLAUDE.md says the reference, which leaves the game-only places without doors. | School entrance (Unity: two doors on the steps to the 2F hallway and the dorm corridor; reference: O1a/O1b to `school_foyer`, the dorm through O6 far west). Members' rooms (Unity: 11 With×MEETS rooms with Kozue and Megumi; reference: 9 `dorm_room_*`, neither of them). The music halls (the reference's own GLBs against the game's concert stages, which the hall concerts need). The game-only places: the school hall ppadv141, the bath, the rooftop, club rooms 07/24, ppadv101/131, the council room, the off-campus venues. |
| D2 | May the site serve the reference's files? | Its 33 rooms are 47.6 MB of GLBs, and its outdoor meshes are needed where stage 38 has no building (O6 dorm, O7 club building). CLAUDE.md keeps its files out of git and loading locally; serving them from the public bucket needs its owner's OK for that. Its repo has no LICENSE the API can find (404), so porting its viewer's JavaScript rests on the permission alone. |
| D3 | Seamless doors (rooms seen through doorways, the reference's `?seamless`) or teleport doors first? | Seamless is about twice the work (render targets, a phone memory budget). Teleport is the reference's own default. |
| D4 | Bring the day to the site's campus? | The site's `docs/campus.md` records "It's the night of The Buds" as a decision with the user (2026-12-22); `CampusDaylight` reverses it. |
| D5 | Which lake for fishing and rafting? | Unity's lake is the 蓮を散歩 mirror's (`Local/lake.bin`), never committed and not on the web. Options: a composed lake (a row and the user's OK), the story's lake pictures (`story_bg_image_199`, `512`), or local-only. |
| D6 | The HUD's font and sprites | FOT-RODIN is a commercial Fontworks font that can't be served (the site already stands Noto Sans JP in for it); the rhythm game's HUD sprites (key caps, `make_hud_assets.py`) aren't on the site. Stand-ins need the user's OK and updated rows. |
| D7 | Where do the walk's rows of `docs/data-not-from-the-dump.md` live once it runs on the site? | Rows 23, 33, 36, 55, 64–71, 74, 75, 81, 88 and the minigames' borrowed rows describe Unity; the browser versions need rows too. |
| D8 | Keep the field stage and the council room? | The field stage's only show is Hana Sakeba (skipped) and it's built from the mirror (can't be served). The council room is composed and the reference's school has no place for its door. |

## Phase 1: needs no decisions (about 38 PRs)

**Members and the living campus**
1. **The data to the site.** The site's `public/data/campus` dates from 2026-12-28; hasu-campus's is newer. A
   hasu-web-reader session runs `tools/make_campus_npcs.py --site` and types `meet` in `npcs.ts`. Note: `npcs.json`'s
   `at` is glTF space, `CampusSchedule`'s constants are Unity space (x negated). S.
2. **Gaits.** `src/campus/gait.ts` uses one-stride windows; port `CampusMember`'s `@l` loops (walk `mot_00_40420`, run
   `mot_00_01280`) with the sway and foot slide measured per stride, and its level of detail (cloth off past about 18 m,
   the rig every 2nd or 4th frame). S.
3. **Keeping members.** `campusStage.ts`'s `keepNpcs`/`buildNpc` use the same distances; add live slot positions, three
   builds at once and retries (`CampusBootstrap.KeepMembers`; the three at once and the retries were the web build's,
   removed 2026-12-31: read them at `dac1365`). S.
4. **The clock and schedule.** `CampusSchedule` (four 960 s slots, pairs per slot, `TargetFor`, `PlaceAt`) is pure logic:
   port it almost line for line, with a clock chip. S.
5. **Paths.** `CampusNavMesh` (radius 0.30, climb 0.30, voxel 0.25) becomes either recast-navigation-js built from
   `Ground`'s triangles (license and upkeep not confirmed yet: check first) or A* on a grid over `Ground.floorAt`/
   `clearance` with string-pulling. The collision `.bin` files aren't needed: `ground.ts` builds the same BVH from the
   site's own stage 38. M.
6. **The living campus.** `CampusLiving`: goals per slot, walking along path corners with stuck detection, members out
   of view moved along their paths, chats between two members (2.6 m, 45 s cooldown), the overheard-line chip. Build on
   `talkStaging.ts`, `member.ts`, `AudioMixer`. Walking first, then the chats (a talk mode between two members, its
   voice falling off with distance). L.

**HUD and talks**
7. **HUD shell and keys.** `CampusHud` (about 600 of its lines): the E prompt, chips (clock K, crowd B, overheard Q),
   door names, the Walk-as grid (C), loading and failure. Build on `CampusGame.tsx`, the Tailwind tokens and
   `docs/ui.md`; every key needs a tap. M.
8. **The message window.** `src/campus/Dialogue.tsx` has most of it; move it onto the game-unit CSS
   (`.game-subtitle-*`), add the host's Start / Not now offer (the E that opened a talk mustn't press Start). S.
9. **Talk extras.** `talkStaging.ts` lacks tears and blush (hasu-campus#128: `storyTears.ts`, `faceFlush.ts`), skipping seated and
   walking motions, and staged chats with positional voice. M.

**The shows** (the site's concerts in the walk)
10. **`LiveVenue.enableParts`.** The campus draws stage 38 as a `LiveVenue` with lighting only; a show needs its moving
    lights, screens, effects, crowd and props switched on in place. S.
11. **The performers out of `LiveStage`.** `LiveStage` owns its canvas, renderer, scene, camera and controls; pull the
    cast (recording, costume changes, faces, helper bones, props, cloth) out to take a host, as `LiveVenue` was in hasu-campus#161.
    The live viewer must look the same afterwards. The hardest item here. L.
12. **The performance session.** `PerformanceSession`, `PerformanceShow`, `PerformanceVenues`: venues by area, the walk
    locked and given back exactly (camera, her pose and outfit, the hidden walking performers), the show and song
    picker, Leave with a question, views, walking in the crowd. React picker and concert bar. M.
13. **The Buds on stage 38**, the first show: `LiveShow`/`BudsShow` on 10–12. Export The Buds' song cameras first
    (fes-20251228's index has none). Check: the shows' lighting writes global toon values that would also light her in
    the crowd (Unity lights only the performers). M.
14. **The roaming crowd.** Stage 38's crowd while walking (B, off by default and on phones), from `audience.ts`. S–M.

**The minigames**
15. **The frame and the rules.** A minigame place kind (keys, camera, best score, Esc), the scenario reader over the
    site's `stateBefore` snapshots (`src/types/scenario.ts`, `storyItems.ts`), and the four `*Rules.cs` (820 lines, no
    Unity in them) ported with their 479 lines of tests. `System.Random` doesn't replay in TypeScript: a seeded PRNG,
    and the seeded tests' expected values redone. M.
16. **The HUD kit** (`MinigameHud`, `HudKit`) in React: after D6 for its look, buildable before it. M.
17. **Tea** (M10a): every piece already served, no new places. M.

**Start-up**
18. **The walk's states and E.** `CampusStage.start` does M1; add loading/ready/failed/busy, the E dispatcher (talk >
    perform > door > exit > wardrobe), input layers (show > menu > map > minigame > walk), a start-at-place link. M.

## Phase 2: places (D1–D3 answered, about 30 PRs)

19. **The reference's layout in TypeScript.** `suite-layout.js` (`SUITES`, the portals O1–O9, `DORM_DOORS`,
    `STAIR_HANDOFFS`, `DOOR_SPECS`, `solveSuite`) has no dependencies; port it with one place table that merges it with
    the game places D1 keeps (`CampusPlaces`, `CampusSeason`'s version lookup). First fetch the six rooms and the viewer
    files the private backup lacks (`school_foyer`, `school_lobby`, `school_stair`, `club_1f`, `dorm_entrance`,
    `dorm_stair`; `suite-manager.js`, `portal-renderer.js`, `outdoor-portals.js`, `outdoor-stream.js`,
    `room-scheduler.js`, `scene/campus/`). S.
20. **Loading places.** A place state machine in `campusStage.ts` (it holds one stage now): `room.ts`'s
    `loadVenueRoom`/`loadStorySet`/`disposeRoom`, the reference's `glb-loader.js`, members freed and rebuilt, the
    arrival rules. One `Ground` per place; rooms drawn from inside need a back-face-blind sightline for the camera. M.
21. **Doors.** Teleport: `roomDoors` and the reference's transforms, with the HUD prompt. M.
22. **The kept game places**: halls' concert stages, venues, members' rooms with their wardrobes (`CampusRooms`; the
    spots chosen again if D1 takes the reference's rooms). S–M.
23. **Hall and off-campus concerts** (`HallConcerts`, 20 concerts in 9 places, a concert from another version reloading
    the hall in it). Check that the stage GLBs keep the audience figures (`Mob001…`) the start areas come from. M.
24. **Maps.** The minimap's click and M to Places (S); the Places map, `CampusAtlas` and floor plans drawn from
    `Ground` (L).
25. **Side lists.** One `CampusList` with keyboard moves; the wardrobe from `CharacterViewer`'s `OutfitPanel`; the
    month and hour pickers. M.
26. **Seamless doors** (if D3): `suite-manager.js`'s streaming and `clampMove`, `portal-renderer.js`,
    `outdoor-portals.js`, `room-scheduler.js`. L. Done 2026-12-31 (#936 … #1009), the default since.
27. **The story ground** (`CampusStoryGround`): in three.js, hide stage 38's nodes by name and build `Ground` from what
    shows; redo the gate set's triangle cut at run time. Check it against the reference's outdoor meshes. M.
28. **The council room** (D8: kept): about 600 lines of composed mesh, its door placed in the reference's school. M.
28b. **The field stage** (D8: kept): `FieldStage` and `BloomGardenPartyMirror` under the Bloom Garden Party switch, its
    mirror pieces on the beta only (D5). M.

## Phase 3 (about 23 PRs)

29. **The day** (D4): `CampusDaylight` on `stageLighting.ts` (per-material overrides, the recolouring in a shader, the
    venue's night track paused by day, the yard's dome, stage 33's cherry trees, petals); the months' dressing. L + S.
30. **Boxes** (M10b), after the dorm corridor is walkable. M.
31. **The hosts** (M10e): their lines as a table, the offer, coming back out in front of her. S.
32. **Fishing and rafting**: on the mirror's lake, served on the beta only (D5). M each, plus the lake.
33. **Talk cameras** (`TalkCamera`, 891 lines: each line's story shot blended in, the turn chosen to keep shots clear,
    hasu-campus#164's Watch for members' chats). Build on `storyDof.ts`; port the Unity `Story` class rather than lifting
    `StageCanvas.tsx`'s tweens. L + S.

## Not ported

- Hikari's set (`Hikari*`), Hana Sakeba (`HanaSakeba*`): skipped (the user, 2026-12-30); kept for later (the user, 2026-12-31): their
  issues are in this repo's Campus walk milestone, their branches `hasu-campus/<name>` (`docs/campus-roadmap.md`, M19).
- What a browser doesn't need: `WebBoot`, `WebFiles`, `WebProgress`, `WebLive`, `WebAudioTrack` (the web build's,
  removed 2026-12-31; at `dac1365`), `PerformanceAudio`,
  `StartUp`, `StoryFont`, `make_game_fonts.py`, `make_ui_assets.py`, the collision `.bin` files.
- Already on the site: the shows' lighting and timelines (`stageLighting.ts`, `dmx.ts`, `dmxRender.ts`,
  `timelineEffects.ts`, `venueScreens.ts`), their cameras (`timelineCamera.ts`, `onAirCamera.ts`), the crowd
  (`audience.ts`). Bloom Garden Party's `dmx.json` needs re-exporting (its 24 lasers are labelled "other").

## For each hasu-web-reader session

Start from this file and the Unity files an item names, read in hasu-campus (`~/github/hasu-campus`, archived). Port the game's
behaviour, not Unity's engine: what the game's data and code say, with hasu-campus's rows for what's composed. Record
each port in `docs/campus.md`, and move M20's row in `docs/campus-roadmap.md` when a phase lands.
