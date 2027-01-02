# The campus walk (`campus.html`, `src/campus/`)

Its milestones (`docs/campus-roadmap.md`), the three.js port's plan (`docs/campus-port.md`), the open campus issues
(this repo's Campus walk milestone) and the members' data generator (`scripts/make_campus_npcs.py`, "Members you meet")
came back here on 2026-12-31 from [coolguy5530/hasu-campus](https://github.com/coolguy5530/hasu-campus) (they had moved
there on 2026-12-22), which keeps the Unity version, frozen and archived (its `docs/wind-down.md`).
This doc is the browser versions'. Since 2026-12-31 (the user's go, once the three.js port had the places, doors, rooms and all
twenty Fes×LIVE concerts) this three.js walk is the beta's campus on every device. From 2026-12-27 to then a computer
played the Unity version's WebGL build (`campus-full.html`), which stays for a while, linked from the walk on computers,
so testers can compare ("The Unity version", below).

A small RPG on the game's own campus (2026-12-22, the user's idea after seeing the unofficial 蓮を散歩,
hasunosora-campus.com): walk a member round the school at night, meet the other members, and read what the story has
them say there. In the beta lane only (`docs/beta.md`): only the beta build makes `campus.html`; a dev server serves
it either way.

Decided with the user on 2026-12-22:
- **The campus is stage 38** (学校前2512, The Buds' venue), the only connected campus in the dump. The story's own
  places are separate sets; stage 38 holds the school building with its bell tower (`kousya`, `kousya_bell`), the main
  gate (`seimon_gate`, `seimon_road`), the courtyard (`Ground_main_nakaniwa`), the cafeteria (`05_syokudo`), the gym
  (`04_taikukan`), the outdoor stage (`02_yagaistage`), the 2nd music hall (`07_dainiongakudou`), the club building's
  ground, the parking lot and the sports track, in three layers (near `Sc_bg038_Gakuen_all_00`, middle `tyuukei`, far
  `enkei`). The campus site's files were not used: no license, and its terrain, trees and baked lighting are its
  author's own work.
- **It's the night of The Buds** (picked over relighting it by day): the scene's lightmaps are baked for the show.
  Reversed on 2026-12-30 (hasu-campus's three.js port plan, D4: "the day comes to the site's campus"): the school day's
  clock lights it by day as the Unity walk does ("By day and through the year", below); Night is still this.
- **What members say is the story's own**, text only, with a link into the reader at that line.
- **You play a member, from behind**; the browser rather than a Unity build (Unity can't be a shared link). The Unity
  version's WebGL build joined the beta on 2026-12-27 for computers, and gave way to this walk on 2026-12-31 ("The Unity
  version" below).

## The campus and its light

`CampusStage.loadCampus` builds a `LiveVenue` from The Buds' own index (`fes-20251228`) with only its lighting tracks
and venue particles (snow, sky) on (`CAMPUS_PARTS`: no moving lights, screens, effects, crowd or props), held at 0 s of
its first timeline, `kyakuden_2512` (客電, the house lights, −364 to 645 s, before the show). LiveSetting's bloom draws
it. Why the show's lighting: the venue's materials alone (the character viewer's still concert stage) leave black
whatever only the show's lamps light (`RS_LightBake_Add`'s light channels `_A_Lightmap_R/G/B/A` are all 0 in the scene,
`_AlphaClip` 0, opaque), and the house lights are the only light the game gives the campus outside a song. Checked
against the archive video (`compare_archive.py fes-20251228 --times 120,400,640`, 2026-12-22): at 640 s the broadcast
shows the campus as the walk does, lit blue under stars; 120 and 400 s are the "まもなく開演" card. The road in from the gate
is dark where the crowd stood; since 2026-12-30 B (or the HUD's pill) stands the crowd there ("Shows", below).

## By day and through the year (`daylight.ts`, `daylightLook.ts`, `blossom.ts`; the port's item 29, since 2026-12-30)

The Unity walk's `CampusDaylight` ported (its rows in `docs/data-not-from-the-dump.md`: "The campus by day" and "The
months on the campus"). The game has no campus by day: stage 38 is its December night and the only 3D campus outdoors.

- **The hour** is the school day's clock (`CampusStage.schedule`, item 4: four 960 s slots, Morning at the start; the chip
  and K's time-of-day list set it). Morning, Lunch and After school are 蓮を散歩's morning, day and dusk (its viewer's
  three presets, as the Unity walk wrote them into its C#: `LIGHTS`); Night is the game's own, untouched.
- **The month** dresses it (`dressingOf`): December and February keep the game's snow (by day the trees green under
  their snow); the other months hide the snow (`snow_kousya`, `snow_seimon`, `Ground_main_Snow` and the snowfall, every
  venue particle system with a snow material) and green the trees and lawns.
- **How**: `CampusDaylight` sorts stage 38's renderers as the Unity walk's `Find` does, by name and material (static-batched
  ones by their export's `extras.renderer`, the others by node names, compared after GLTFLoader's sanitizing, which
  drops dots: `snow_kousya.001` is `snow_kousya001`). By day the venue's lighting tracks are held
  (`LiveVenue.lightingPaused`): The Buds' house lights set `_BaseColor` and `_BaseColor_intensity` on many of the same
  renderers, and the Unity walk never plays them (its night is the materials as stored). Each relit renderer's own copy
  of its material then gets its colour × the hour's tint, its intensity × the hour's exposure (× 1.35 where it has a baked
  map), and the day's shader code (`DAY_GLSL`, added to the lightbake shader by `patchLightbake` and to the far hills'
  basic material by `onBeforeCompile`): the baked map evened out (grey, 0.62 + 0.38 × (lum / its 90th percentile)^0.7;
  the percentile read once per map from the GPU at its own size, 512 or 1024 px, and kept) and the texture recoloured
  (the trees' atlas, the lawns' painted snow, the far hills' and the outfield's atlases). Nothing is copied: the Unity walk
  made a recoloured copy of each texture, which on phones would be a readback and an extra texture per look. The
  outfield's renderers are kept out of the venue's batches (`VenueHost.keepApart`): each takes a colour by its name.
  Hidden by day: the lamps' glow (`light_emission*`, `ground_light_plane`), the moon and its starry dome (`Sky_Moon`), and
  the drifting clouds and pale-light motes (venue particles, `LiveVenue.hideVenueFx`). The members' light (ChLight, which
  reaches only their layer 21, so the stage's `RS_LightBake_Ref` surfaces never see it) takes the sun's direction and
  colour.
- **Left out**: the Unity walk's ambient and fog colours (it never switches the scene from Skybox ambient at intensity 0,
  which ignores them; the site draws no fog). December's illumination strings (`Densyoku_2512`) need nothing: the walk
  draws no moving lights, so they show only during a show.
- **Shows** play on the game's own night: the look is the night's while the walk is held "performing", applied in the
  frame before the venue's update, so a show's timelines bind to the materials as the game has them.
- **The day's sky** (`CampusDaylight.loadSky`): the story's school yard set's dome (ppadv159, as Hana Sakeba's day has
  it), where stage 38's night dome is and as large (its bounds: the centre across, the bottom), its texture × the hour's
  colour (蓮を散歩's middle band of the sky against noon's), by day only.
- **Spring's blossom** (`blossom.ts`, `blossomLook.ts`): in April and March, at any hour, a cherry tree at each of
  蓮を散歩's 29 (brought from the reference's space by its 6.3 m shift, `toWalk`: so they stand in the gate road's beds and
  on the bank by the steps as there, #860; planted on the walk's ground: the lowest upward-facing surface under each,
  `Ground.groundUnder`; all 29 stand on stage 38), each a crown of seven of stage 33's dense sprays rooted together 3.6 m up (one standing and one hanging at
  1.7×, five leaning 80° out at 1.9×, each turned at random: a seeded mulberry32, as the Unity walk's System.Random(38)
  doesn't replay here), drawn as one `BatchedMesh` (203 sprays, 1.44 M vertices) with the sprays' own lightbake material
  (stage 33's bake, not relit, as the Unity walk draws it). Stage 04's own petal system (`live/stage-fx/3d_stage_04.json`,
  `pt_sakura_hanabira/Particle hanabira`: the brief said it wasn't in `3d_stage_04.glb`, and it isn't: it's a venue particle
  system) drifts down from each crown through `VenueEffects`: its sheet, sizes, lifetimes, spins and colour, from the Unity
  walk's emitters (a 2.2 m sphere, 2.5 a second, a slow fall, a little noise), its force, orbit and limit modules left out.
- **The two pieces** come from small files copied out of our exports (`scripts/make_campus_day.py` → `live/campus-day/`:
  `sky.glb`, 0.06 MB, and `sakura.glb`, 2.1 MB, instead of the 13 MB set and the 21 MB stage; the user, 2026-12-30).
- **With the story ground** (below): a laid courtyard's own day or evening sky stands in for the dome, and no cherry trees
  of ours stand under a laid set's own (the spring gate's).
- **With the reference's campus** ("The reference's buildings", below; since 2026-12-31, #857): while it stands, its own
  131 cherry trees (instanced, in bloom all year: it has no seasons) stand in for ours, 29 of which stand on ours (since
  #860, to the centimetre): none of ours nor their petals, as where a laid set's cherries stand
  (`CampusDaylight.referenceCampus`). A show steps it aside and ours come back.

## The story ground (`storyGround.ts`, `storyGroundLook.ts`; the port's item 27, since 2026-12-30)

The Unity walk's `CampusStoryGround` ported (its row in `docs/data-not-from-the-dump.md`: "The story's courtyard and gate
laid on the campus walk"): one campus, no separate story areas.

- **What's laid**: the story's courtyard (ppadv139 by day, its snowy 157 by day in December and February, 153 at After
  school, 154 at Night) and its gate (164 in spring, 165 the normal one; by day in December and February, and at night
  but in February's snow (166), the gate is stage 38's own: the story's December gate, 167, is stage 38's geometry).
  `versionsOf`, as the Unity walk's `VersionsOf` but for the snowy courtyard (2026-12-30: the green 139 stood beside stage
  38's December snow). The story has no snowy evening or night courtyard, so winter's After school and Night keep 153 and
  154 beside the snow.
- **Where**: the Unity walk's fitted frames (ICP on our exports of the same GLBs: hasu-campus's `make_collision.py`
  reads this repo's store), in glTF space (x mirrored, the turn reversed): the courtyard's root at (−35.532, −4.497,
  35.865) turned −77.351°, the gate's at (0.057, −1.268, 6.174). The sets load as the story reader loads them
  (`loadSetGltf`: ASTC and its half-size first on phones, the top mips after; `prepareRawProp`'s materials), once she's
  in (phones too, after the walk starts: the user, 2026-12-30; the loading screen waits up to 5 s for them, "The first
  look" below), and again when the clock or the month changes the
  versions (the old one goes once the new one is in).
- **The walk's copies** (`3d/ppadv-campus/<id>/`, scripts/make_campus_story_sets.py; 2026-12-31): the two sets model the
  same school front, each in detail around its own scenes and roughly beyond (the gate set has its own school where the
  courtyard's stands; the courtyard's grass runs on under the whole gate road), so each set's files are cut without what
  the walk never draws: `FRAMES`' `hide`, the gate sets' sky and the night courtyard's. Every variant (WebP, ASTC, the
  phones' lo pairs with their top levels renumbered) is cut the same way; what stays is byte for byte the story's. A
  gate set loses 59% of its triangles; a spring day (139 and 164, as the bucket serves them) downloads 56.2 → 42.7 MB on
  a phone (lo and top levels) and 45.1 → 25.6 MB on a desktop (part of that: the story's WebP GLBs are still gzip, the
  copies Brotli). Checked in headless Chrome against the full sets in the same views (identical but for the members
  and petals). The ground pieces stay whole: the walk cuts them where they lie on each other.
- **Stage 38 under them** is hidden by name (`UNDER_COURTYARD`, `UNDER_GATE`: whole pieces, as the game's meshes can't be
  cut), with the gate road's December dressing under a gate set and the night sky (its moon, clouds and snow: the venue
  particles under `pt_Snow` and `SkyEffectSet2512`) and far scenery under a day or evening courtyard, whose own sky dome
  is scaled 3× round the walk (the day's dome, "By day and through the year", steps aside for it). Each set hides its own
  pieces that are the other's (`FRAMES`' `hide`). The gate's also include `lamp` (2026-12-31, ours, not the Unity walk's):
  one mesh of the school front's lamps, steps and rails, which drew a second, wider flight over the courtyard's steps up to
  the school's door and a second pair of lamps on its lawn. Hides are shared with the day's (`hides.ts`): a renderer shows
  once neither holds it.
  The courtyard also takes (2026-12-30, seen from the walk) the school's dark see-through shadow cards
  (`SCHOOL_SHADOWS`: `Sc_bg038_kousyaShadow`, `Sc_bg038_PillarShadow`, beside the groups under `Sc_bg038_Gakuen_all_00`,
  not in them, so matched by name), which
  floated off the set's school as a ghost of the bell tower and the wings, and the gate road's snow along the school's
  front (`snow_seimon.002`, x −19 to 40, z 3 to 13, all on the courtyard's ground), mounds across the courtyard where
  stage 38's gate stays.
- **The gate's ground** lies over the courtyard's, up to 0.8 m above its banks and steps, so it's drawn from copies cut at
  run time (`cutPiece`, as `make_collision.py` cuts them ahead for the Unity walk): split to 1 m, then only the triangles
  with a corner off the courtyard's ground kept (its cover: the highest of its ground per 0.5 m cell), and paving also
  where it lies within 0.15 m of it; the pieces' own materials and vertex colours. Since 2026-12-30 (ours, not
  `make_collision.py`'s) the cover takes in the courtyard's steps too: `nakaniwa_objects`' faces facing up within 45° and
  no higher than 0.3 m over the ground's highest within 4 m (`STEPS`; the piece also holds the rails, lamps and benches,
  which stand higher). Without them the gate's road and grass lay over the steps to both wings, a flat beige sheet on the
  west ones; with the whole piece, its lamp heads cut 60 triangles out of the gate's ground by the gate.
- **The courtyard's grass over its road** (2026-12-30, ours): the grass's rounded edges shape the paths, over a coarser
  road strip, and the two lie level along the edges and ends (ppadv139: overlapping on 0.4% of the road, 41% of that
  within 2 mm, the road higher on 43% and the grass on 16%). The game's shader gives neither an offset (its passes:
  LEqual, `offsetFactor` and `offsetUnits` 0, both in Geometry; the iOS dump's `Ip0013/BG/unlit_lightmap_uv2_cull`), so
  there the depth buffer picked: the road's square ends and the grass's curves took turns from frame to frame by the
  school front. A nearer camera plane (0.3 m, as the story reader's) didn't stop it. `ground/grass` is drawn a little
  nearer (`GRASS_OFFSET`, polygonOffset factor −0.25, units −1) in every version, so the paths keep its curves. Units
  alone (−2) left the tearing; a factor of −1 grows to about 2 cm of height looking along the ground 20 m off and would
  hide the contact shadows (2 cm up); −0.25 (about 5 mm there) and −0.1 both held (headless Chrome, 2026-12-30).
  The gate sets' road and grass never lie level (ppadv165: where they overlap, the grass is 45 mm higher).
- **The gate's paving over the courtyard's grass** (2026-12-30, ours): the courtyard's grass runs on under the whole gate
  road, 0.8 mm under the spring gate's brick (ppadv164's lanes: −1.2630 against −1.2638 m), which `cutPiece` keeps
  there as paving on the courtyard's ground. `GRASS_OFFSET` drew that grass over the brick from a few metres off, so the
  lanes showed grass farther away, brick near her, and the two tore between. The courtyard's grass is cut from under the
  paving kept (`cutUnderPaving`: split to 0.5 m, the triangles whose corners all lie under it within `ON_IT` dropped,
  against the paving's exact triangles, `heightsOf`), so the lanes are the set's brick at every distance; a ring of at
  most 0.5 m stays at the paving's edges. A second, larger offset for the paving was tried first and dropped: it would
  pull every piece sharing those materials nearer and, past about 25 m, draw over the contact shadows.
- **The walk's ground** (`Ground`, now from several roots, a skip rule and a triangle drop) is built again from what shows:
  stage 38 without its pieces under the sets, the sets without their skies and their trees' leaves and snow (under
  `trees/` only the "Wood" trunks and the groves stay), and the gate's row of low bollards left out (z 10 to 11, |x| under
  6: a person passes between them). Everyone is put on its floor when it changes.
- **The courtyard's far trees step aside for the reference's campus** (#1059, the user 2027-01-01; `COURTYARD_FAR_TREES`):
  the courtyard sets' `trees/tree_far` is the story's backdrop, about 155 crossed cards (2.5 × 6.6 m, 664 triangles)
  standing on the ground in a ring out to about 130 m. On the campus they stood in the reference's car parks and along its
  walls, where it has trees of its own. She walked through a card and the follow camera stood inside it (a visual-fault
  tour at (−20, −1.26, 60) and (40, −1.26, 60): the picture all leaves). They're hidden while the reference's campus
  stands (`useGround`, `CampusStoryGround.showFarTrees`; the cameras' leaves made again) and come back when it steps aside
  for a show or isn't in. The gate sets' own `tree_far` was already left out. Ours: the Unity walk keeps them (it had no
  reference campus). Checked in headless Chrome (beta, local store, 960 × 600): the two spots show the reference's wall,
  car park and cars behind her. With the campus stepped aside the cards show again and the camera's leaves include them.
  The same tour's other spots weren't the camera's fault: at (12, −1.26, 30) the reference's trees stand 0.87 m under
  the gate set's grass, so their crowns hang at her chest (#1065, #1080); at (−230, −21.87, 270) a trunk 0.9 m behind
  her pulls the camera in front of it, as the Unity walk's sphere cast would for a collider; at (70, −2.02, 60) she was
  put on the reference's car park, 1.6 m under stage 38's kept ground.
- **Off the page** (since 2026-12-31, #964): the cuts and the floor's bounding volume tree took one frame of 283-317 ms
  as the story ground was laid (headless Chrome, M5 Max, the Mac to itself: about 140 ms of cutting and 160 of the tree).
  Now the pieces are gathered a mesh at a time (`referenceTasks.ts` slices), cut in the campus's worker
  (`storyGroundLook.ts` cutGrounds, run by `referenceJobs.ts` storyCuts), and the floor's two parts (the sets as they'll
  show, stage 38 but its pieces under them) gathered the same way with their trees built in the worker
  (`Ground.buildOffPage`), all before it shows. The longest frame round it is now 67-117 ms (the set's GLB parse, still on
  the page); the frames over 50 ms in the 12 s after the walk is ready add up to 217-384 ms, from 367-684. The floor is
  the same: 280,391 triangles either way, and the same floor at 2,000 points.
- **Shows** play on stage 38 as it was: the sets step aside (`shown`) while the walk is held "performing", and stage 38's
  ground comes back.
- **The day's trees** step aside where a laid set has cherries of its own (the spring gate's: its sakura materials' areas,
  grown 4 m round).
- **Checked against the reference** (D1; 2026-12-30, the campus from above with the reference's outdoor doors on it, and
  rays from the gate road): the laid courtyard's school stands where stage 38's does (the Unity walk's fit), and the
  roof-stairs door (O8) is on both schools' roof. That check took the reference's doors at its own coordinates, which
  are 1.28 m higher and 6.30 m further −z than the walk's ("The reference's buildings", below): in the walk's space
  O1a/O1b (x ±1.46, z −10.68) stand at the back of the school's front arcade, by its entrance wall (z −11.0 on stage 38),
  on the floor there (−0.77), not 6 m inside the building as the reference's own numbers put them.

## The first look (`CampusStage.keepFirstLook`, `lookFade.ts`; since 2026-12-31, #1014)

The campus the walk settles on is stage 38 with the story ground and the reference's campus ("The reference's
buildings") on it, and both load once she's in. Before #1014 each showed as it came in, so the campus changed look
three times in its first seconds: stage 38, then the story ground (on this Mac) or the reference's campus (a phone at
16 Mbit/s), then both. Through the story ground the first look showed stage 38's show stage at the school front:
rows of black squares across the set's school were its moving lights and blinders (`batch:Fixture`) on its truss, unlit
by day. The reference's campus hides them (among its 558).

- The first time on the campus, each is kept back once in (the story ground not `shown`, the reference's campus not
  `standsOn`, the walk's ground as it was) until the other is in too, or its load failed (its retry waits a minute),
  then both show in one frame.
- The loading screen (#1013: the background alone) waits for that up to 5 s past her being in (`FIRST_LOOK_HOLD_MS`;
  the user's choice, 2026-12-31, over holding however long it takes or not at all). After that the walk starts on stage
  38, and when both are in, a picture of the last frame laid over the canvas fades out over 0.8 s (`fadeFrom`).
- Measured 2026-12-31 in headless Chrome (desktop 1440 × 900 and 393 × 852 with touch, the dev server and the local
  store): the walk up at 1.8 s / 1.9 s before, with the settled look at 5.0 / 4.1 s; after, the walk up with it at
  about 3.9 / 3.0 s. A phone at 16 Mbit/s and 150 ms (`slow_network_serve.mjs`, a production build): before, the walk
  up at 18.6 s, the reference's campus at 29.4 s and the story ground at 40.1 s; after, the walk up at 19.9 s and the
  settled look faded in at 34.4 s (loaded before the members' costumes take the link). Holding until the end would have
  kept that phone on the loading screen about 34 s (the reference's 12.5 MB and the story ground's 15.9 MB after the
  walk's own 21.6 MB).

## Walking (`ground.ts`, `gait.ts`, `member.ts`)

- **Floor and walls**: one three-mesh-bvh tree over the venue's solid surfaces in world space, copied as the venue
  loads (before it batches), leaving out lights, beams, effects, sky, additive and see-through surfaces and the far base
  plane (y −23). She climbs 0.45 m and steps down 0.9 m; rays at knee and chest height (and 0.2 m either side) stop her
  0.25 m from a wall. A 1 m flood fill from the gate with those rules reached 66,304 m² in 424 ms (2026-12-22): the gate,
  the plaza before the stage, down the steps to the courtyard (y −4.5 to −6.7), the cafeteria and gym fronts (−7.2,
  −10.3), the outdoor stage (−9.9), the parking lot and 2nd music hall (1.0) and the track (−16.6). The hedge down the
  gate road (`seimon_bush`, low cross planes) is a wall. The story ground's trees are left out of it whole (`unwalked`):
  each `Wood` mesh is a tree's wood up into its crown, which would stop the follow camera dead under the branches and
  be floor for the members' paths (make_collision.py keeps them for the Unity walk). Their trunks stop her apart
  (#1038, 2027-01-01): the walk asks an occluder over the `Wood` meshes (`trunkOf`, `CampusStoryGround.trunks`) by the
  same rays (`clearanceOf`, the faces' fronts only, so she walks out of one she stands in), for her alone, as the
  reference's trunks below. Until then `gamePropMaterial` dropped the materials' names, so nothing told the wood apart.
- **Steps eased** (since 2026-12-30): the floor under her moves a stair at a time, in one frame, so the camera (aimed
  at her hips) jumped 19 cm a step on the School Stairs. Her stand still takes the floor's height (`moveTo`), but her
  costume eases onto it with Unity's `SmoothDamp` (0.1 s; `STEP_EASE_S` in `member.ts`), and the camera follows the
  eased hips. On the School Stairs (19 cm steps, headless Chrome, 2026-12-30) the camera's largest move in a frame went
  from 23 to 5.7 cm walking and from 27 to 10 cm running (the climb itself, no jumps). Her gaits are flat-ground loops,
  so her planted foot was already off its stair by up to a step (90% of frames within 19 cm in, 20 cm over); easing
  leaves that walking (median 0.2 cm, 90th percentile 18 cm in) and moves it from floating to sinking running (median
  19 cm over before, 10 cm in after: SmoothDamp trails a steady climb by its smooth time times the climb's speed). Her
  skirt and the camera hide her feet there. Being set down somewhere new (`placeAt`: doors, jumps, the debug teleport)
  doesn't ease. This is the walk's own, not the game's (it has no walk) or the Unity walk's (its follow camera doesn't
  ease).
- **Gaits** (since 2026-12-30, the port's item 2: the Unity walk's `CampusMember`): 5.1.0 has no looping 3D walk of its
  own (its only "Walk" is the grade live's 2D Spine track, `GradeLiveSceneView`), so the walk and run are story motions'
  own loops, which walk and run in place and close without a seam: each member's own walk (`walkOf`, since 2026-12-31,
  below; 歩く, `mot_00_40420@l`, Kaho's in 105-ep12-part13, 2.73 s, for those with none) and `mot_00_01280@l` (走る,
  1.53 s) for everyone. Each is sampled once on her body as it loads (120 times a second, her own mixer: `gait.ts`
  `measureStride`) for where her body is over the ground through it: the hips, plus how far the ground slides back under
  her planted foot (in a run's flight, at its median pace). From that come the heading it walks in, her speed (0.56 and
  2.82 m/s on Kaho; the Unity walk's 0.58 and 2.87) and her sway round her (less its straight line from its start to its
  end), and its gait cycles (the left foot passing the right: two in each). The two keep in step on one
  count of cycles at the rate of each by its share; standing, walking and running blend linearly over 0.4 s from one to
  another (an exponential blend moved 43% in the first frame), and each frame her costume is set back on her stand by
  where the blended pose put her hips, less standing's and the strides' sway (`keepOverFeet`), so she stays over her feet.
  Checked 2026-12-30 in headless Chrome on Kaho: her planted foot moves 0.02 m/s over the ground walking (median, at
  0.57 m/s) and 0.12 m/s running (at 2.87). Until then the walk was one 1.40 s stride of `mot_00_40004@a` (前に歩き出る長尺)
  at 6.77–8.17 s and the run one 0.70 s stride of `mot_00_40002@a` (前に走り出る) at 1.20–1.90 s, picked where their ends
  matched best, with a small jump at each seam (the Unity walk's run jumped by 9 times a normal step, 2026-12-23). Keys
  run (Shift walks); the joystick walks up to 60% of its push and runs beyond. The members you meet only walk (the Unity
  walk gives them no run).
- **Each member's own walk** (since 2026-12-31, the user's ask after Ceras's walk looked wrong in Kaho's 歩く, a bouncy
  walk with the back heel kicked high; browser only, the Unity walk keeps 歩く for all): a survey of every story motion's
  `@l` (2,533, forward kinematics on each motion's own skeleton) found seamless walk loops of their own for five:

  | Member | Loop | Where | On her body (2026-12-31) |
  |---|---|---|---|
  | Kaho | `mot_00_40420@l` 歩く, 2.73 s | 105-ep12-part13 | 0.56 m/s, planted foot 0.003 m/s over the ground |
  | Sayaka | `mot_00_40430@l` 歩く, 2.73 s (hands together in front) | 105-ep12-part13 | 0.55 m/s, 0.006 |
  | Rurino | `mot_00_40440@l` 歩く, 2.73 s | 105-ep12-part13 | 0.57 m/s, 0.003 |
  | Izumi | `mot_00_06878@l`, 1.40 s (no name in the dump) | 105-ep5 parts 4, 6 | 0.65 m/s, 0.000 |
  | Ceras | `mot_00_06877@l` 歩いたまま顔を正面に戻すセラス, 1.40 s | 105-ep5 parts 4, 6 | 0.54 m/s, 0.01 (2027-01-01, her knees bending: below) |

  Ceras and Izumi walk hand in hand there, so Ceras's left hand stays raised (20 cm) and out, Izumi's right a little:
  kept, the story's motion as it is (the user, 2026-12-31). Of their pairs, 06877 and 06878 face front; 06875 and 06876
  (looking at the other) turn the head 20°. Their loops walk turned from the body (−120° and −62°, as their stands are
  turned in the scene): `measureStride` finds the heading (and measures the rest along it) and `CampusMember.turned`
  turns the clip's hips onto her facing. Kozue, Tsuzuri, Megumi, Ginko, Kosuzu and Hime have no walk loop of their own
  and keep 歩く (the user's pick): Kozue, Tsuzuri and Megumi each have their own long walk-out (`mot_00_40290`–`40292`
  前に歩き出る長尺), Hime her 姫芽歩き (`mot_00_40130`), but a stride cut from those closes 1.5–3.3 cm of leg pose off
  (the walk-out stride used until 2026-12-30: 2.3 cm); Ginko's `mot_00_90300` 歩き入り holds one gait cycle, and Kosuzu
  has none. The survey's and checks' scripts are in the main checkout's `.inspect-tmp/ceras-walk/tools/`.
- **The planted foot** (2026-12-31): the planted foot is the one going back round her hips, along the axis the feet
  part along (the principal axis of the left foot round the right), forward the way the higher foot goes, not the
  lower foot; height only tells a run's flight (neither foot within 3 cm of the lowest). Measured over the ground, a
  loop's unevenness is in her sway, so `keepOverFeet` moves her forward and back on her stand by as much and the foot
  holds still; 走る on Kaho went from 2.87 to 2.82 m/s, her planted foot from 0.12 to 0.006 m/s.
  Ceras's floating feet (her left foot 3–7 cm up while planted, the right dragging low, 走る at 4.40 m/s: #1002) were
  her knees, not her body: her costume (`3d_costume_1006105201`, and 38 others) has no vertex weighted to its knee bones,
  so glTF leaves them out of the skin's joints, GLTFLoader makes them plain nodes and `retargetMotionClips` dropped their
  tracks: her knees never bent. Solved as the game does, 06877 keeps her lower toe at 2.3–3.0 cm all through. Since
  #1041 (2027-01-01) every node of her skeleton takes its track: walking, her planted foot moves 0.01 m/s and her feet
  sit at 2.4 cm as Kaho's do; 走る measures 2.85 m/s (Kaho 2.82).
- **Members far off** (the Unity walk's `CampusLiving.UpdateLod`, `CampusMember.SetLod`): within 18 m of you (12 on
  phones) a member's cloth and rig run every frame; to 35 m her cloth stops and her helper bones and live face draw every
  2nd frame, beyond every 4th (frames counted from her character id, so they don't all draw on one), with a band of
  1.5 m round each threshold so walking along one doesn't flip her cloth on and off; it starts over from her pose when
  it comes back. The face rig's copy of her body and a talk's story face run every frame. You're never thinned out.
  Left (#1001, seen 2026-12-31 in the code): with her cloth stopped, `setLod` calls neither `CostumeCloth.reset()` nor
  `pose()` each frame as the live viewer (`liveCast.ts`) and the MV player do, so her skirt stays where its last step left
  it and her RotationConstraints (the skirt groups turning with her thighs) don't follow her legs.
- **Members**: built as the character viewer builds them (`CostumeKit`, unshaded preset, helper bones, face bones, face
  rig with the auto blink, cloth). Everyone wears her winter uniform with loafers (`3d_costume_1006…`, series 1006; Kozue
  and Sayaka hairstyle 02, the only ones with loafers).

## Members you meet (`scripts/make_campus_npcs.py` → `public/data/campus/npcs.json`, `npcs-<cid>.json`)

The eight who performed The Buds (its `index.json` members), less whoever you play. Each part of the campus the story
also goes to is a zone, with the story places whose background notes or 3D sets name it:

| Zone | Stage 38 part | Story places |
| --- | --- | --- |
| 正門前 | `seimon_road`, `seimon_gate` | `story_bg_image_200` 学校_正門前_夜, `002`, `160`; `ppadv164`–`167` (schoolgate, `167` = 105期12月's event) |
| 校舎前 | `Ground_main` | `story_bg_image_522` 学校_校舎前の道 |
| 中庭 | `Ground_main_nakaniwa` | `story_bg_image_104`, `103`, `107`, `502`; `ppadv139`, `153`, `154`, `157` |
| 第二音楽堂前 | `07_dainiongakudou` | `story_bg_image_264` 第二音楽堂(八重咲ステージ)外観 |
| 体育館前 | `04_taikukan` | `story_bg_image_005` 学校_体育館_昼(校庭) |

A member stands in the zone where she has the most lines alone, two at most to a zone (2026-12-22: Kaho and Ginko at
the gate, Sayaka and Rurino in the courtyard, Kosuzu and Ceras in front of the school, Hime at the 2nd music hall, Izumi
at the gym), in her most common standing motion there. What she says depends on who you play (`?as=`):

- **Playing one of The Buds' eight** (`npcs-<cid>.json`, 177–199 kB each, gzip 38–42 kB on 2026-12-30, since 2026-12-28): each talk is a real exchange between you and
  her in one part at the same place — your line immediately followed by her reply (both speaking alone, `characterId`
  set), continuing up to 3 lines each way while they alternate — at her zone's places first, then anywhere else at school (school scenes only: the user, 2026-12-22),
  105th term first, at least 12 characters (less dots and marks), 20 kept per pair (up to 140 talks per player character;
  1,109 talks across all 8 files, all in school scenes (checked against each talk's first line), 269 at her spot; 16 to 20 per pair). Each line carries its speaker's
  `characterId`, so the message window shows `[花帆]` for yours and hers for her reply.
- **Anyone else** (fallback `npcs.json`): up to three of her own lines in a row in one part at her zone's places, no
  one else speaking between, at least 12 characters, lines of dots alone skipped; 105th term first, 20 kept each
  (123 talks, 96 kB).

Since 2026-12-28 (hasu-campus #50 and #124) the files also carry: a talk's `at`, the outdoor campus place its lines are
at in the story where it's one of `gate`, `front`, `courtyard`, `hall2`, `gym` or `cafeteria` (a place, not a zone: no
one stands at the cafeteria, and the Unity walk plays its exchanges outside it), and each member's `meet`, up to two of
the pair's exchanges at each such place (typed in `npcs.ts` since 2026-12-30, `CampusNpc.meet`, for the members' own
chats, the port's item 6: the Unity walk's `CampusTalks.LoadPairExchange`); a 5th element on a line,
each member's staging on it by `characterId` (`CampusCue` in `npcs.ts`: `m` motion, `s` 1 where it starts on the line,
else `t` how long it has run; `e` expression; `ev` her timed commands during the line, since hasu-campus #130 with the
story's lip flap commands `[t, "l", sec, interval]`; the full list is in the tool's `line_cues`); and (#130) a 6th, the
line's voice: the clip's id, or `[id, start, end]` in seconds for the part of a recording shared by several lines (end
null: to the clip's end), with `{}` as the 5th on a voiced line without cues. Every line is voiced: across the nine
files, 2,775 talk lines with 1,994 clips (3,447 lines and 2,117 clips counting the `meet` exchanges). About half of each
per-player file is these. Since 2026-12-29 (hasu-campus #128, #155) a cue can carry `bl` (blush, `[level, fade]`) and
`tr` (tears, `[store, flow, expressions]`), and its `ev` `[t, "bl", level, fade]` and `[t, "tr", store, flow]`: on
2026-12-30, 15 cues have a blush and 22 tears across the nine files, and no `ev` has either. The walk doesn't play them
yet (the port's item 9, `storyTears.ts`, `faceFlush.ts`): those lines show their expressions without the blush or tears.
A line also has a 7th, its story camera (`CampusShot`, in the story's space; not read yet: the port's talk cameras),
with the voice `null` where a shot follows a line without one.

`uv run scripts/make_campus_npcs.py`, in a worktree off an up-to-date `origin/beta`, makes them from that checkout's
scenarios, `story_index.json` and `src/characters/storySets.ts` and the asset store's The Buds `index.json` and
`3d/metadata/motions.json` (check them first: `uv run scripts/check_store.py live/fes-20251228 3d/metadata`), and
removes the `npcs*.json` files there it no longer makes; it refuses to run in the main checkout. Until 2026-12-31 the generator
was hasu-campus's `tools/make_campus_npcs.py`, whose `--site` copied its committed `data/campus/` here (last on
2026-12-30, from hasu-campus 3ba4411). It moved here unchanged but for its paths: on 2026-12-31, with the same inputs
(this repo's beta a8d18fc5, a store checked against R2), hasu-campus's copy at 5a1c54a and this one made the same nine
files byte for byte, which were also byte for byte hasu-campus's committed `data/campus/` and the ones here.
`src/campus/npcs.test.mjs` checks them against `npcs.ts`'s types.

### Talks as the story plays them (hasu-campus #129, 2026-12-28)

A talk plays each line as the Unity walk's `TalkStaging.cs` does (`docs/campus-roadmap.md`, M5 and M5b), with the reader's
own code (`src/campus/talkStaging.ts`):

- **Motions** (`storyMotion.ts` on each member's mixer, `CampusMember.act`): her and, in an exchange, you. A motion that
  starts on the line plays as its command does (playType's state, its breathing weight, a 即時再生 cut to its normalized
  time); one under way since an earlier line comes in where the game's skip seeks it (`t`), or at its `@l` where that
  isn't known. A line's timed commands run at their times from when it's shown; tapping on before they've run leaves them
  to the next line, whose snapshot has them done. A motion still loading starts when it's in (each is fetched as the talk
  starts, `3d/motions/<id>.glb`, retargeted to her). Motion sounds (`motionSe.ts`) aren't played, as in the Unity walk.
- **Faces** (`StoryEmotion`, `CampusMember.startStoryFace`): the story's for the talk only, from the face the live rig drew,
  for those with cues in it and whoever speaks a voiced line; each line's expression over its transition, the story's
  blink. No line has an `ec` (another EmotionData), so it's not read.
- **Voices** (`AudioMixer`, as the reader plays them): the line's clip (`story/voice/<id>.webm`), or its part of a shared
  recording, started from the tap or key that shows the line (a phone starts sound only then) and stopped at the next
  line or Bye. While it's audible (the reader's gate: AudioMixer's level over 0.08) the speaker's story face flaps its
  mouth (`voiceActive`, the game's `PlayABLip`). A line's [キャラ口パク開始] flaps without a voice and closes where the line
  is left before its end. The talk's voices are fetched as it starts.
- **Composed, approved 2026-12-28 for the browser too** (rows in `docs/data-not-from-the-dump.md`): after the talk both
  fade back to standing (or walking off) over the story's 0.5 s switch blend, from the pose on screen; the story face goes
  to NORMAL_TUUJO over its transition before the live rig draws again; a speaker the story keeps off screen (26 voiced
  lines) flaps with the lip data of the emotion her face is at (`StoryEmotion.takeLipOfTarget`).

Checked in headless Chrome (2026-12-28) on Kaho's first talk with Ginko: both in their lines' motions and story faces,
Kaho's and then Ginko's mouth flapping on their voices, Ginko's 2.0 s command starting `mot_00_00270`, and after Bye both
back on their gaits with the live face.

Each line keeps the reader's English, its story motion and the talk's starting line number (`?line=`); the stage puts
her on the open floor nearest her spot (`Ground.openSpotNear`) and builds her when you come within 48 m (32 on phones) of
where she is now (her body once built, else her spot), freeing her past 70 (48) unless you're talking to her; since
2026-12-30 (the port's item 3, the Unity walk's `CampusBootstrap.KeepMembers`, `keepMembers.ts`) the nearest first, three
at a time (one at a time left those nearby missing while each costume came in), and one whose costume doesn't load is
tried again 20 s later, three times in all, then left out for the walk (one that loads but has no standing motion isn't tried again); building pauses while you switch who you walk as. Checked 2026-12-30 in headless Chrome with five
members within 48 m: three builds at once, four of them in within 0.3 s, and Kosuzu's costume, blocked for its first 25 s,
failed, was tried again 20 s later and came in. The minimap is the campus drawn once from straight above, the members as
the story's little face icons (`charamini_icon_face_sd_<id>_01`) where each one is now, none for someone whose costume
didn't load (no pin till she's built).

Phones: not run on an iPhone. The choreo viewer already draws stage 38 with all eight members on phones (The Buds);
the walk draws the same venue with less of the show (no moving lights or screens; the crowd only when switched on) and at most the members within
32 m (two or three), so it asks less of the GPU than that page. Checked at 390 × 844 with touch in the VS Code browser
(2026-12-22): the minimap (132 px), Home, the joystick's corner, the Talk button and the message window (18.4 px Klee
One, 44 px buttons) all on screen.

## The school day (`schedule.ts`, `scheduleAnchors.ts`; the port's item 4, 2026-12-30)

The Unity walk's `CampusSchedule`, ported nearly line for line (composed, approved for the Unity walk on 2026-12-24 and 25:
a row in `docs/data-not-from-the-dump.md`). The game has no daily schedule for its members. A day is four slots of 16
minutes (960 s: the Unity walk's longest trip between two slots' spots was 274 m on its NavMesh, 472 s at the walk's
0.58 m/s, and a slot is at least twice that), shown as Morning 08:00–09:00, Lunch 12:00–13:00, After school 15:30–18:30
and Night 19:30–22:00. Each slot pairs the eight at a campus place where the two have exchanges in the story
(`npcs-<cid>.json` `meet`): Morning at the main gate and the school front, Lunch outside the cafeteria and in the
courtyard, After school the units at the school front, the 2nd music hall and the gym, Night by the dorm door, the gate and
the courtyard. `targetFor(cid, slot)` is where she goes, facing her partner; `placeAt(x, z)` the campus place a point is
at (within 12 m of one of its points).

- **Space**: `CampusSchedule`'s constants are the Unity walk's space, this stage's with x negated; each point and offset is
  mirrored (`schedule.test.mjs` checks Kaho's and Ginko's Morning spots against `npcs.json`'s gate spots).
- **Anchors** found as the campus loads (`scheduleAnchors.ts`): Lunch's, open floor 3.5 m outside stage 38's `05_syokudo`
  (one mesh, x −89 to −52, z −26 to 18) on the side nearest the courtyard (`FindCafeteriaFront`; NavMesh.SampleFloor's
  nearest walkable point within 8 m stood in for by the floors under each candidate, the nearest height first, then the
  open floor round it, with the NavMesh agent's 0.3 m of room); Night's, the school's dorm door's step on its stairs
  (`CampusHallway.Entrance`'s Dorm door, 1.18 m out), as it is (the living campus puts each one on the floor).
- **The clock** runs with the living campus (`living.ts`): on the campus, on the walk, in talks and under the map (not
  under a list, in a show, in a minigame or in a room), in the walk's own time (a frame counts at most 0.1 s). The HUD's
  clock chip shows it ("Morning  08:15", "· Pinned", "· Paused"); **K** or a tap opens the time-of-day list (the side
  lists' `lists/pickers.ts` `clockItems`, item 25: `CampusSchedule` is its `ClockModel`): the day on its own
  (64 min/day), a slot held, or the clock paused; a slot held or the day run again plans everyone's way again
  (`onReplan`; from a room, on the first frame back on the campus).

The Unity walk's `CampusNavMesh`: a navmesh over the campus that the members walk along (the living campus, item 6).
recast-navigation-js (npm `recast-navigation`, MIT; releases 2025-09-24 and 2026-10-30) is Recast and Detour compiled to
WebAssembly, the library family Unity's NavMesh is built on, so it was chosen over a grid A* of our own (the user, 2026-12-30).

- **Built from the campus's own floor**: `Ground`'s triangles (the same solid surfaces she walks on) whose extent overlaps
  the minimap's square and 5 m round it (the stage passes its `MAP`; recast's heightfield is that box: the far layer
  outside is low detail), with the Unity walk's agent: radius 0.30 m,
  height 1.5 m, climb 0.30 m, slope 45°, voxel 0.25 m (recast's cell 0.25 m wide and 0.125 m high: Unity's voxel height
  is half its size), tiles of 64. A mirrored node's triangles have their winding put back when `Ground` copies them
  (recast reads up from the winding; Ground's own rays see both sides). The collision `.bin` files the Unity walk builds
  from aren't needed.
- **In a worker** (`navmeshWorker.ts`, Vite's module worker: `worker.format "es"` in `vite.config.ts`, recast kept out of
  the pre-bundling as the library asks), sent back serialized and imported for the queries. Both threads load recast's
  separate-file build (`recast.ts`, `@recast-navigation/wasm/wasm`: one cached 340 kB `.wasm`, 132 kB gzipped), not its
  default one with the `.wasm` inlined as base64 (729 kB, and once per thread); an alias in `vite.config.ts` points
  recast's own fallback import at it, so the inlined one isn't built at all. Until it's in (or if it
  fails) a path is a straight line, as the Unity walk's without its NavMesh. 70,964 triangles in 0.6 s on this Mac
  (2026-12-30, Chrome, dev server and production build alike); only the campus page loads it.
- **Queries**: `sampleFloor(p, maxDist)` (NavMesh.SamplePosition: the nearest walkable point within it), and
  `findPath(from, to)` (TryFindPath: both ends put on the navmesh within 6 and 8 m, Detour's straight path through a
  corridor of up to 4,096 polygons (its default 256 can stop a trip across the campus short), corners closer than 5 cm
  merged).
- **Checked against the Unity walk** (2026-12-30, headless Chrome): every member's trip between two slots' spots
  (`schedule.ts`, 32 trips) finds a path; the longest is 207 m, where the Unity walk measured 196 m on stage 38 before it
  laid the story's courtyard on the campus (`CampusSchedule.LongestTripMetres`); four end 1–2.3 m short of a spot that
  stands nearer a wall than the agent's radius. `paths.test.mjs` builds a navmesh with these settings round a wall.

## The living campus (`living.ts`; the port's item 6, since 2026-12-30)

The Unity walk's `CampusLiving`: the members you meet go where the school day sends them (`schedule.ts`) along the
navmesh's paths (`paths.ts`), on the campus (not in a room), on the walk, in talks and under the map; under a list, in a
show or in a room they stand where they are, and the clock waits too (it's ticked with them now).

- **Goals**: at each slot (and when a slot is held, or the day let run again: the time-of-day list) each member's goal
  is her slot's target put on the navmesh (within 8 m; else open floor there), facing her partner, and her path there;
  until the navmesh is in (about a second) a straight line, and everyone's route is planned again once it is.
- **Built members** walk the path's corners (reached within 0.65 m, the goal within 0.75 m) on their own walk (the
  members you meet only walk: `loadGaits(false)`), the stage moving them against the walls as it moves her; every 2.5 s
  one that moved under 0.25 m is stuck: a new path, and after two tries near her spot (within 3.5 m) or four anywhere she
  stands rather than walk in place, till her next goal. The one you talk to stops and faces you, and goes on after the
  talk. Built, a member stands where she is now (her spot as the living campus moved it, on the floor there), facing her
  way.
- **Members out of reach** (not built) are moved along their paths at 0.58 m/s (Kaho's walk loop as the Unity walk
  measured it), so the minimap's faces and building follow where they are.
- Checked 2026-12-30 in headless Chrome, at Morning from the start: Ginko and Kosuzu already at their spots, the others
  on their way, built or not, about 0.6 m/s along their paths (Sayaka 7.9 m of her 104 m from the courtyard to the gate
  in 13 s, Hime out of reach 7.7 m), none stuck. `living.test.mjs` (straight lines, no navmesh) covers goals by slot, the
  walk while out of reach, corners, being stuck, talks and the clock.
- **The members' chats** (part two, `pairTalks.ts`; the Unity walk's `UpdatePairChats`, `LoadPairExchange`): two built
  members within 2.6 m of each other, neither talking to you nor cooling down, stop, face each other and play one of
  their exchanges: one the story has at the campus place they're at (`placeAt`: their `meet`, then their talks marked
  there), else one of their school exchanges from anywhere, each pool taken in turn; then 45 s before either chats again.
  A pair's exchanges are in either one's `npcs-<cid>.json` (the lower id's first): the player's own is in already, the
  others' (about 40 kB gzipped each) fetched once two built members come within 10 m of each other. Its lines move on
  as the reader's auto mode moves on (`lineSeconds`), and near you it's staged: its motions, faces and voice (below,
  "The members' staged chats"). Talked to mid-chat, the pair stops
  chatting and waits 15 s before chatting again; a new slot ends a chat where it is. The nearest chat within 10 m of you
  (on the walk, nothing open) shows its line on the HUD's overheard chip, `[セラス] 先輩。 / Senpai.`; watching one through
  the story's cameras (Q) is the port's talk cameras, phase 3.
- Checked 2026-12-30 in headless Chrome at Morning by the school front: Ceras walked there (about 26 m on her route) and
  met Kosuzu, a 4-line exchange the story has at the school front, its first line on the chip; `living.test.mjs` and
  `pairTalks.test.mjs` cover the meeting, the lines' pace, the cooldowns, being talked to, the overheard range and the
  pools.

## States, E and the keys (`walkState.ts`, since 2026-12-30)

The first piece of the move from the Unity build to this walk (`docs/campus-port.md`, item 18), ported
from `CampusBootstrap.cs` (`State`, `Busy`, `Here`/`Interact`, `CantGo`, `StartAt`, the order its `Update` hands out the
keys) and `CampusHud.cs` (the loading chip). `CampusStage.walk` holds it; the other parts of the port plug into it:

- **States**: `loading`, `ready`, `failed`, and busy while loading or while something holds it (`walk.hold("moving" |
  "switching" | "performing")` returns the function that lets go). Loading, moving, switching or failed shows the chip
  ("Loading…", or "Couldn't load the campus. Reload the page to try again.", the Unity web player's words); a show
  has its own bar instead.
- **E** (and the prompt's button) does the first act that's here, in `CampusBootstrap.Here`'s order: `talk`, `perform`,
  `curtain`, `door`, `exit`, `wardrobe`. Each part sets its own with `walk.setAct(act, { prompt, run })`; the button
  shows the first one's words. An act can give way to later ones that are here too (`yields`): a talk gives way to a
  door or the way out in its reach (hasu-campus #196: in the Unity walk Kozue stood 0.5 m from the club room's way out,
  and a host took E whenever she was nearer than the nearest door). Nothing happens while the walk is busy, not
  ready, or under a layer.
- **Who has the keys**, first to last: `show`, `menu`, `map`, `minigame`, `talk`, `walk`. `walk.openLayer(layer, keys?)`
  opens one (its keys, or none to take them for its own listeners) and returns the close; a key a layer uses doesn't
  do the page's default. Opening one over the walk lets go of the keys and joystick she was walking with. The talk's
  layer has the message window's keys (`CampusStage.talkKeys`, set by `Dialogue.tsx`, since item 8).
- **A link to a place**: `campus.html?place=<id>` (Unity's `-campus-start <id>`) goes there once the walk is first free.
  The ids are `places.ts`'s (the game's stages by number, as the Unity walk's). The campus, the reference's rooms (item
  20) and the minigames registered so far (tea) are the places she can go to until the game's places load (item 22); any
  other id is refused in the console ("no such place"), and she starts by the gate.

Checked in headless Chrome (2026-12-30, `campus.html?walk=three&place=school_foyer`; `?walk=three` kept a computer on this
walk until 2026-12-31 and does nothing now): ready with "Talk to Ginko" on the
button beside her; E opened the talk, and W then moved her 0 m; Esc gave the walk its keys back (W walked 1.3 m); a
`moving` hold showed the chip and emptied the button; the link's place was refused as no such place.

## Places (`suiteLayout.ts`, `places.ts`; the port's item 19, 2026-12-30)

The walk's places are the reference's (hasu-campus's CLAUDE.md: the walk is a rehost of hoo-knows' campus archive of
蓮を散歩): its outdoor campus, its buildings and rooms, and how they join. `suiteLayout.ts` is its viewer's
`suite-layout.js` (the `?seamless` preview, fetched 2026-12-30 into the private backup's `site/preview/transitions/`),
ported line for line: the rooms joined into four "suites" (the school, the club building, the dorm's ground floor, its
corridor upstairs; each door's two sides meeting in one space), the dorm stairs' hand-off between the last two,
the seven outdoor doors and how each maps the campus onto the room behind it, every room's ways out (`roomDoors`) and
every door's size (`DOOR_SPECS`). Its space is the site's: the 2nd hall's doors are at x ≈ 180.

| Outdoor door | Leads to |
| --- | --- |
| O1a, O1b | the school foyer (then the school's hall, the classroom corridor, a classroom, the stairs) |
| O2a | the music hall |
| O3_5 | the 2nd music hall (the 5th of its 18 front doors) |
| O6 | the dorm's entrance (then its lounge, its stairs, the corridor upstairs and nine members' rooms) |
| O7 | the club building's lobby (then the 2F hallway, the club room, the lesson room) |
| O8 | the school stairs, from the roof |

`places.ts` is the one place table, the reference's rooms (24, with their 9 other lights as versions of the same place:
`lounge_night` is `lounge_day`'s) and the game places the walk keeps, as the user decided on 2026-12-30 (rows in
`docs/data-not-from-the-dump.md`):

- **Kozue's and Megumi's rooms**, the story's sets of their rooms (`ppadv221_kozueroom`, `ppadv241_megumiroom`; until
  2026-12-30 the game's With×MEETS rooms, stages 11 and 12: item 4 of the leftovers, below), behind two more doors of
  the reference's dorm corridor (which two: item 22).
- **On the Places list only**, with no door: the hall (`ppadv141_hall`), the bath (`ppadv111_bath`), the studio (24),
  the 2nd hall's With×MEETS version (31) and the six off-campus Fes×LIVE venues (as the Unity walk had them).
- **Left out**, the reference's room standing in: the story's classroom, club room, lesson room, lounges and night
  rooftop, and With×MEETS's club room (03) and lesson room (07).
- **The minigames' places** (as the Unity walk's ids): tea's way out goes to the reference's club room, the boxes' to its
  dorm corridor; fishing and rafting are on the mirror's lake, the beta only (D5).
- The council room (kept, D8) comes with its own item (28); the field stage (28b) is in, "The field stage" below.

Versions: the reference's rooms load their default light for now (the clock and the day pick among them later, items
4 and 29), except the 2nd hall, in its Bloom Garden Party dressing under the walk's switch (on at the start, as the Unity
walk's). `hallStage` is the Unity walk's `CampusSeason.Resolve` for the halls' concert stages by month, for the hall
concerts (item 23). Tests: `node --experimental-strip-types --test src/campus/places.test.mjs` (every suite closes with
the backup's manifest, every room the table's, by the manifest's names).

### Loading places (`CampusStage.changePlace`, `referenceRoom.ts`; the port's item 20, 2026-12-30)

One place is loaded at a time, as in the Unity walk (`CampusBootstrap.Go`): going to another one holds the walk
`moving` (the chip), ends a talk, frees the members (they go with the campus, built again near her when she's back),
frees the place she's in (the campus's venue and its bloom's targets, or the room) and loads the next, with its own
floor (`Ground`). A place that doesn't load takes her back to the campus; a campus that doesn't load fails the walk.

- **The reference's rooms** come from `live/campus-mirror/interiors/` (the bucket, the beta's version list; its
  `manifest.json`, 33 GLBs and the 73 textures several rooms share in `shared/`, 52 MB; uploaded with the user's OK, D2),
  loaded with three's GLTFLoader and drawn as its `glb-loader.js` draws them: baked light from each material's
  `extras.lightmap` (on its own UV set, tiled and offset, at full strength or blended towards white), unlit where baked,
  Lambert elsewhere, additive glows, glass in the file's order. Each room is lit as its manifest's `lighting` says
  (`main.js` LIGHTING: a background colour, a hemisphere and an ambient light, for the few materials that aren't baked).
- **Arriving**: at a door's spot (item 21), else on the campus where she left it, else (a link, the Places list) in a
  room just inside its door facing in, else at the room's own spawn (its manifest's `spawn`, the eye less 1.62 m,
  `main.js` EYE, then settled on the floor). The manifest's poses are three.js camera yaws (0 looks −z), so the walk's
  facing is the yaw + π; the doors' headings (`out`, `inYaw`) already face the walk's way. The room's door (`roomEntry`,
  #1024, 2026-12-31) is the Unity walk's arrival in a room (`CampusBootstrap.Go`: `RoomEntry`, yaw −90, with the 6° of
  the camera below): the door arrival into it nearest its spawn (the reference's own, from the room next door or the
  campus), in the rooms where the camera rule below holds and whose doors all come from one place (the club room, the
  lesson room, the classrooms, the members' rooms). The spawn is the reference's first-person view and often looks across
  the room, so with the camera behind her it stood outside a corner: the club room's behind its glass cabinet, with the
  void past the side wall; the members' rooms (seamless) in her hair, 0.40 m, as the corridor's box holds them
  (`SuiteStream.cameraMay`). Now the camera in every one of these looks in through the open door from 3.4 m. The
  corridors, halls, lobbies and the music halls keep the spawn: the Unity walk has none of them as rooms, and their
  spawns look along them.
- **The camera indoors** (#798, 2026-12-30) is stopped only by what's drawn towards it (`Ground.sightline`'s
  `camerasSide`; `Ground` keeps each mesh's winding, a mirrored mesh's turned back, and a two-sided mesh stops it from
  either side), as the Unity walk's camera collider in rooms holds the faces' backs only (`CampusColliders.Load`
  forCamera): a room's wall behind her, drawn towards her, lets the camera out through it, and it looks in through the
  wall's back from its full distance, as a With×MEETS stream's camera stands outside the room's front wall. A room's
  glass stops it though (#1060, 2027-01-01: `Ground.ofRoom` keeps a room's see-through meshes, but its light shafts and
  shadows, for the camera alone): drawn from both sides, it would stand over her, and the camera let out through the club
  room's windows onto the 2F hallway saw her through their amber glass from 3.4 m, the void beside it; it now stops
  1.5 m behind her. Across the glazed rooms' floors (a 0.75 m grid, 8 headings) the glass stops it in 53 of 608 views in
  the club room, 69 of 1408 in the classroom, 0 to 3 elsewhere. Until then
  the rule was the other way round (walls from inside stopped it), and in a small room the wall half a metre behind her
  pulled the camera in to its least, 0.39 m, into her hair (Kaho's and Sayaka's rooms at their spawn; the lesson room
  0.67 m); now every room's is 3.38 m. A room's doors out onto the campus also stop it (the room side of its outdoor doors,
  `roomDoors`, each with its own heading and width), and a member's room's own door (`DORM_ROOM_DOOR`), as the Unity walk's box across a room's door (`CampusColliders.Load`, at
  `CampusBootstrap.RoomDoor`: 0.1 m thick just outside the door, 2.6 m high, the door's width and 0.15 m). Without
  it a camera behind her at a door left the room: past a member's room's door the narrow entrance passage's one-sided
  end wall showed the void, past the club building's glass front the porch's frame stood against the lens (the user,
  2026-12-31). Kozue's and Megumi's With×MEETS rooms had the box first (#872), every member's room with #876, the doors to
  the campus since. Not the doors along a corridor or between rooms: the camera's line sweeps across those with the walls
  beside them seen through from behind, and stopping at each would pull it in and out as she walks past. Arriving from the campus she's 1.1 m inside the door (the Unity walk's `RoomEntry`, its door's reach and 0.3 m;
  the reference's first-person viewer has 0.7), so the camera stopped at the door is 0.95 m behind her (the club
  building's lobby, the foyer, the dorm's entrance) rather than in her hair; the reference's doors between rooms already
  arrive 1.4 m in. The rule holds where the
  Unity walk's does (`forCamera`): the reference's rooms but the music halls, the members' rooms, the studio (24) and the
  story sets; on the campus, in the
  music halls, 31 and the off-campus venues every surface stops it (`camerasSideOnly`). The talk camera's checks follow
  `TalkCamera`'s casts: a shot's camera is blocked by what's drawn towards the head it looks at (its cast runs camera to
  head), its pull-in by what's drawn towards the camera (head to camera), each with the members' rooms' door. Arriving
  through a door or in a room (the reference's, or a member's) the camera looks down 6°, the Unity walk's there
  (`CampusBootstrap.Go`); elsewhere the walk's 10.3°. The Unity walk casts a 0.15 m sphere; the site keeps its ray,
  stopping 0.15 m short.
- **Members in the reference's rooms** are drawn in the site's default light for rooms (`unshaded`, the character
  viewer's); the campus's tracks set the campus's again when she's back. The minimap and the crowd's pill show on the
  campus only (`CampusHud.OnCampus`).
- `campus.html?place=<room>` starts in a room (a room's id, or one of its light versions': `?place=lounge_night`),
  loading only the room: the campus comes when she first goes out, coming out by the gate road (a shared link on a phone
  loads what it shows). Members met indoors get their campus spots then.
- **The camera indoors** counts a double-sided surface from both sides (`Ground` keeps the flag per vertex: the tree
  reorders triangles, not vertices). `Ground`'s skip list (lights, effects) is the campus venue's; rooms skip nothing.

### Doors (`doors.ts`; the port's item 21, 2026-12-30)

Teleport doors, the reference's own default (D3), with `?seamless=0` since seamless doors became the walk's default
(2026-12-31, item 26, below); on a phone the way out of a room onto the campus stays one. With teleport doors, E (or the
prompt's button) at a door goes to the place behind it (walkState.ts's `door` act, or `exit` for a way out onto the campus):

- **On the campus**, the reference's seven outdoor doors (`OUTDOOR_PORTALS`), each in reach within its manifest
  entrance's radius on the flat and 1.5 m up or down (`main.js` nearestWithin). She arrives inside, 1.1 m from the door
  plane (the Unity walk's `RoomEntry`; the reference's enterPose has 0.7, `outdoor-portals.js` ARRIVE_IN), facing in. Prompt: "Enter School Foyer".
- **In a room**, its manifest's portals: to the room behind each, at the portal's own `arrive` pose (the eye less 1.62 m,
  `main.js` EYE, then settled on the floor), or out onto the campus 1.2 m outside the door, facing out (exitPose,
  ARRIVE_OUT). Prompt: "Back to
  the campus" (the Unity walk's words) or "Enter 2F hallway". Every room door arrives inside its room's bounds
  (`doors.test.mjs`, against the backup's manifest).
- **Door names** over them are the manifest's labels in English (the HUD's names, 10 m on the campus, 8 m in a room).
- **In the walk's space**: the campus doors and her arrival outside them are the reference's less its shift (1.28 m
  down, 6.30 m +z: `referenceSpace.ts`, "The reference's buildings" below; until 2026-12-30 they kept the reference's
  numbers, 1.5-2.6 m over stage 38's ground and 6.3 m off). Each then stands on the floor within a step of it (a reference
  building's porch, the school's roof), else on the ground under it (`Ground.groundUnder` within 4 m: the ground, not a
  canopy). Coming out by a door where there's no floor yet (a reference building's porch), what's
  round it of the reference's campus is streamed in and its floor built before she arrives (`ReferenceOutdoor.ready`).
  The roof's door (O8) is on the school's roof and can't be walked to (Places reaches it, item 24; going out by
  it she comes out where she last left the campus). The music hall's (O2a) stands at the reference's own hall, drawn since
  2026-12-31. The 2nd hall's (O3_5) stands where the reference's 2nd hall does, which it moved (+20.2, +1.46, +25.9 m in its
  space, +20.2, +0.18, +32.2 in the walk's) against stage 38's: it couldn't be walked to on stage 38's hall (0.6 m short
  after the shift, 2026-12-30). Since 2026-12-31 the walk draws the reference's moved hall instead of stage 38's (D1: the
  reference wins; with its details and yard, which stand round it), so the door is at its doors: a 1 m flood fill with her
  step rules reaches it from the hall's car park, and in by it and out again she stands at its door, on its yard (y 1.05).

### The game's places (`CampusStage.loadGamePlace`; the port's item 22, part 1, 2026-12-30)

- **Kozue's and Megumi's rooms** (their story sets since item 4 of the leftovers, below; the game's With×MEETS rooms,
  stages 11 and 12, before) are behind the reference corridor's doors 24 and 10 (the user, 2026-12-30: Kozue between Kaho's 23 and Ginko's 25, Megumi beside Rurino's 11, units
  together as the reference has them; the corridor's Door mesh models all 33 doors 3.31 m apart, `doors.ts`
  GAME_ROOM_DOORS). The reference's own dorm rooms are the same shell with the door where the With×MEETS rooms have it
  (−3.77, 0.475; the Unity walk's `RoomDoor`, x mirrored, is 4 cm off), so their doors copy the reference's: in from the
  corridor as its door 21 or 7 puts her in its room, out as that room puts her back.
- **On the Places list only**: the hall and the bath (story sets, as the character viewer shows them: `loadStorySet`,
  arriving where their characters stand, facing as they do: +z, the set taken into her frame), the studio (24) and the 2nd hall's With×MEETS version (31) at the stage's
  origin facing +z (where the game's members stand, facing the stream's camera), and the six off-campus venues at the
  Unity walk's spots behind the audience (`places.ts` spawn; picked on each stage's floor, approved 2026-12-27).
- A stage is drawn still as the character viewer draws a room (`LiveSetting.makeVenue` without a live, its venue
  updated at 0) but in the stage's own space, where its concerts play (item 23): `loadVenueRoom` moves a concert stage's
  floor to the origin for the viewer's framing, which the walk doesn't. Members are in the site's light for rooms.
- **Wardrobes** (part 2; Unity's `CampusRooms`): in her own room F and the Wardrobe button open her wardrobe (the side
  list), and E by it ("Open the wardrobe", within 0.8 m of its footprint, Kosuzu's 1.2). The reference's
  nine rooms are the story's own-room sets (`Sc_bg006_Ownroom_Kah…`) laid out as the With×MEETS rooms, so the Unity
  walk's spots (picked by eye with the user, 2026-12-23), x mirrored, land by the same furniture; Sayaka's and Izumi's
  clothes are named in the reference (`SayB_cloth`, `ClothA`/`ClothB`), so theirs are those meshes (the user,
  2026-12-30); Kozue's and Megumi's are the Unity walk's own (Megumi's clothes stand, `cloth_stand` in her story set as in
  her With×MEETS room; Kozue's chest of drawers at her bed's foot, `wood_shelf` in her story set). As in Unity, only in her own room: someone walked as who has none (outside the eleven) has no wardrobe.
  Checked in headless Chrome: all eleven found; as Kaho, E by hers opened the list; in Sayaka's room, no
  button and F did nothing.

### The student council room (`councilRoom.ts`, `stageMesh.ts`; port item 28, part 1, 2026-12-30)

D8 kept it; the user picked its door on 2026-12-30: where the Unity walk has it. The reference's 2F hallway
(`hallway_2f`) is the story's own `ppadv148_schoolhouse_hallway2f`, the set the Unity walk's school hallway is, in the
same space (the same bounds and 73,394 faces; x mirrored from Unity's), so the council room's door is the Unity walk's:
the middle door of its south wall (`CampusHallway.CouncilDoor`, (10.915, 0, 1.60) in Unity's space, (−10.915, 0, 1.6)
here), with its 生徒会室 plaque beside it (a 0.16 × 0.435 m card cut from picture 053, 0.7 m along the wall, 1.64 m up),
in reach within 1.35 m (`CampusHallway.Door.Reach`), out 1.05 m into the hallway facing along it.

- **The room** is the Unity walk's `CouncilRoom.cs` and `CouncilInterior.cs` ported line for line (the game has no such
  room: hasu-campus's rows for it, M4 #33): a 7 × 7.5 × 2.8 m shell composed from story pictures 043, 044 and 053 (the
  panelling, the window bays with pleated lace and gathered curtains, the glazed cabinets with the awards and
  certificates, the ceiling with its air conditioner, strip lights, screen and projector, the braided plant, the
  sliding doors, a herringbone carpet with soft contact shadows drawn into a 768 px texture), built by `StageMesh`
  (ported: faces batched, coloured ones through a two-colour palette, patches of a picture) and drawn unlit from both
  sides, as the Unity walk's URP Unlit with no culling. Built in Unity's space under a group mirrored in x into the site's.
  The plant's 940 leaves are scattered by `System.Random(43)` as .NET's seeded generator runs it (Knuth's subtractive
  generator from the .NET reference source, `councilLayout.ts` dotnetRandom, checked against .NET's own first numbers),
  so they lie as the Unity walk's do. Built once a session and kept (its data, as the Unity walk keeps its
  `CouncilInterior` between visits).
- **The game's props** stand as 103-ep12-part7 shows them on 043 (its first turn on that background: the table, four
  chairs, the cookie box, the tablet; `loadStoryScene`, `StoryProps`, as the minigames load them), fitted as the Unity
  walk fits them (`CouncilRoom.Furnish`): turned so the table's two occupied sides face the cabinets and the windows,
  the whole table scaled to 0.73 m high (at the close-up's scale it's 1.16 m), the chairs' backs along the window's side
  at least 0.60 m apart and one at the end, each on a composed seat (cushion, column, five wheels), the cookie box and
  tablet kept together on the tabletop.
- **Its floor and walls** are the Unity walk's colliders (`Solid`: the floor, the ceiling, walls 0.56 m deep so the
  follow camera has room, the table's parts, the cabinets, the plant, each seat), as boxes never drawn that the place's
  `Ground` is built from; every surface stops the camera there (not a `camerasSideOnly` place). She comes in 0.87 m
  inside the sliding doors facing in (`CouncilInterior.Entry`); the way back is in reach where the Unity walk's is
  (`CouncilInterior.ByDoor`: within 0.6 m of the doors' face, along it their width and 9 cm; a door's `zone`). The
  measures are in `councilLayout.ts`, which the doors and the place read. The Unity walk also lights the room for its
  lit materials (a warm flat ambient and a low sun through the lace); the site draws the game's props in the story's own
  shaders and her in its light for rooms, as in every other room of the walk (its row), so those two lights aren't ported.
- On Places it's a node on School 2F behind its door (not drawn: the plan is the reference's rooms).
- **Sachi** (part 2, the Unity walk's #58, `CouncilRoom.SeatSachi`) sits at the table as 103-ep12-part7 has her on
  043: story character 1011 in her uniform (`3d_costume_1001900701`, costume character 9007) and seated loop
  (`mot_00_20911`, 着座通常待機脇締め), built as the walk's members are (`CampusMember`, the site's light for rooms), at
  chair 01's seat (the script's, hers: the seat's middle 0.256 m along the chair's +x, facing the table), her hips moved
  over the seat's middle (the story places the chair at its own shot's scale; the room's seats are fitted). Left for
  later: her line as a talk (the walk's talks are another session's), and her skirt's seat (`SeatedCloth`; the site's
  seated cloth isn't ported).

### The library venue's corner (hasu-campus #201; item 5 of the port's leftovers, 2026-12-30)

The Unity walk's void check (`CampusPlacesTest.EveryPlaceLoads`) found a gap in the prefectural library's stage
(`3d_stage_23`) that shows the void, from a corner the concert's cameras never see. The three.js walk reaches it too:
her floor flooded from where she arrives with the walk's own step rules (`clearance`, `floorAt`, 0.5 m apart) covers the
whole set (14,838 points, x ±37.5, z −36 to 35), and of 216 rays round each point at eye height (24 headings, 9 pitches
from −40° to +20°), 13 points meet nothing: at x 1 to 3.5, z 29.3 to 30.8 (Unity's (−2.5, 0, 29.8), x mirrored),
towards +x. They're on stairs behind and under the stepped seating that climb from the arena's floor (−1.28 m) at about
(1, 28.8) to a ledge at 0.4 m and on to 1.6 m, among dark untextured blocks: a backstage corner. She's kept off them:
`Place.keepOut` boxes (x, z in the place's space) that a step into is refused as against a wall (`moveMember`), here
x 0.25 to 4.75, z 28.55 to 35.5, the stairs' foot and all they lead to. Flooded again with it: 14,775 points, the corner
gone, one point at the set's far edge (x −35) with a single ray into nothing left: looked at, the set's dark surround,
nothing missing. From the open floor beside the stairs (x 5 to 6, z 28.8 to 29.3, facing +x) the follow camera sees the
blocks round the stairs, not the gap. Nothing puts her inside the box (she arrives at z 12.3, and a concert or a
restored walk gives back where she stood), so it's checked where she steps only. A collider rather than
closing the gap: the gap is the set's, and its cameras never look there.

### Seamless doors between a building's rooms (`suiteStream.ts`, `portals.ts`, `roomScheduler.ts`, `stairs.ts`, `outdoorDoors.ts`, `campusExits.ts`; port item 26, parts 1–4, 2026-12-31)

D3's later step, started with the user's go (2026-12-31): the reference's `?seamless` preview, its `suite-manager.js`,
`portal-renderer.js` and `room-scheduler.js` ported (its owner's permission, D2). The walk's default since 2026-12-31
(the user's go, once the campus's doors and the stairs had come and phones were checked, below); `?seamless=0` gives
teleport doors (before, it was behind `?seamless`).
- **On a phone** (390 × 844, headless Chrome, GPU memory, 2026-12-31; seamless against teleport doors): the dorm corridor
  74.0 MB against 129.8 (teleport doors load it alone at 1024 px), in Kaho's room 60.5; the club lobby 44.1 against 39.6,
  the 2F hallway up its stairs 64.2 against 75.5; the dorm's stairs 53.4 against 39.3 and the 2F corridor after the
  hand-off 74.1; on the campus before the school's doors 380.5 against 376.0 (the rooms behind its doors ahead, 20 MB at
  most), the foyer walked into 40.2 against 45.3 (the campus freed: out again by a teleport door).

- **Streaming**: in a room of one of the reference's buildings (its suites: the school, the club building with the 2F
  hallway, the dorm's two floors), the rooms behind its doors load beside it, as far as the memory budget goes, those
  first whose door she could be at soonest (`roomScheduler.ts`: seconds to the door at the reference's 4.5 m/s, 1.5 times
  as far for one not in view, a room that's here counted nearer; the reference's `share`), two at a time, a room wanted no
  longer kept till its memory's needed for another (the least wanted, then the least recently near, goes). E at a door
  that's still shut asks for its room at once (the reference's `openDoor`) instead of teleporting.
- **The budget** is the reference's (MEMORY_BUDGETS): on a phone (`isTouch`) 75 MB and every room's textures at most
  512 px, else 170 MB and 1024 px; 11 rooms. A room's cost is the reference's estimate from the manifest's measured texels
  (4 bytes a texel and a third more for mipmaps, plus 20 a triangle): the dorm corridor at 1024 px is 98 MB, more than a
  phone's whole budget, so the rooms next door start with 256 px textures and grow (512, 1024) as she nears them and
  there's room, the room she's in as large as it goes, and shrink when the memory's short (`sizeRoomTextures`: each
  picture drawn down from its full size, which three.js keeps, so nothing loads again; made off the frame with
  `createImageBitmap`, a canvas where it can't resize, and a room coming in is placed only once its pictures are small). Measured 2026-12-31: on a desktop
  the dorm corridor and all nine of its rooms at 256–512 px, 163 MB; on a phone (390 × 844) the corridor at 512 px and all
  nine, 73 MB (teleport doors load the corridor alone at 1024 px, 98 MB).
- **Doors open** once the rooms on both their sides are here: the open leaf swings in (0.7 s, the reference's prism
  leaves in the doors' measured sizes and colours, `DOOR_SPECS`), and the room behind is seen through the doorway from
  the first moment: each other room is drawn in a scene of its own, into one shared target (its longer side 512 px on a
  phone, 768 else) with the walk's camera, clipped 0.16 m behind its door plane (its own shut leaf and wall), framed by a
  reveal, and laid over the shut door modelled in the wall by a mark that samples it in screen space and takes the depth
  of a plane 0.2 m in front of the door (so people and the open leaf stand in front of it). Rooms that overlap in space
  never show in each other. The target holds colour as the canvas does (8-bit, encoded for the screen: three.js's
  materials encode theirs for it as for the canvas, an "XR" target as the story's post pass has, and the members' toon
  shaders and the campus's programs write screen colour themselves), and the mark decodes it once. Before 2026-12-31
  (#991) it was the sRGB format, which encoded what was already screen colour a second time: she was drawn paler in a
  doorway's picture than in the room, and the campus through a way out was washed out till its mark decoded it.
- **Walking through**: her floor and walls are every loaded room's own surfaces (`Ground`, placed where the suite puts
  each room, `place`), each counted only on its own side of its open doorways, and in an open doorway the walls (the
  shut leaf modelled there) don't stop her (`setAccept`), as the reference's `_support` and `clampMove` count its rooms.
  At the dorm's doors the corridor's floor ends at the door plane and the room's starts a few cm in: walking slowly
  (1 cm a frame) she stopped in between, at door 23, before 2026-12-31 (#1007). Every open doorway's threshold is
  bridged as the open stairs' are (below).
  She's in another room once she's 0.2 m past its door plane (past the shut leaf modelled in it), the smallest room whose
  own floor carries her, as the reference decides; then it's her place, with no loading: the room she's in stays at the
  origin as the walk keeps every room, so everything turns round onto the new one (her, the camera's yaw), and its doors,
  hosts, wardrobe and light are found as after a teleport.
- **Seen from behind her** (the reference is seen from her eyes): the room drawn is the one the camera is in, not
  necessarily hers. Walking through a door she's in the next room before the camera behind her is: the room the camera's
  still in stays drawn round it, and she's drawn into the doorway's picture of the next room with it, till the camera
  follows her through. The camera comes into another room only through an open doorway (its line to her crossing the
  opening 6 cm in from the jambs), never through a wall: a room that's here is drawn only through its doorways, so from
  outside it would be void (first seen in the dorm corridor, the camera backing out through the wall into Rurino's room).
  Which room a point is in is the smallest room whose box holds it, here or not: the dorm corridor's box holds all nine
  members' rooms.
- **Open leaves and the camera**: the dorm's doors swing 105° out into its corridor (`DORM_SWING`), across the line behind
  her at the next door: a leaf between her and the camera is hidden for that picture (`clearLeaves`), as a wall drawn
  towards her lets the camera through, and a member's room's door stops the camera only while it's shut.
- **Checked** in headless Chrome (2026-12-31): the 2F hallway's club room and lesson room streamed and their doors open
  with the rooms seen through them; into the lesson room through L12 and back, and into Kaho's room through door 23 and
  back out on a phone (390 × 844, its budget), step by step, the camera following through the doorway.
  While the camera's still in the room she's left, the next room's picture shows its other doors shut (their modelled
  leaves: only the doorway's own open leaf goes into the picture).
- **Her cloth through a doorway** (#938, 2026-12-31): the switch moves her into the next room's space with
  `CampusMember.rebase` (the turn and shift between the two rooms' spaces: where `toNew` puts the origin), which carries her cloth with her
  (`CostumeCloth.rebase`, main's #955) instead of starting it again from rest as `placeAt` did. Measured on a phone
  walking through door 23: her cloth particles move at most 28.9 mm in her own frame on the switch frame, against a
  median of 27.7 mm and a 95th percentile of 44.0 mm on the other frames; with `placeAt` that frame was 455 mm. No test
  here covers it (main's `tests_sim.rs` and `cloth_check.ts rebase` cover the cloth's part).
- **The open stairs** (part 2, 2026-12-31; `stairs.ts`): the club building's lobby up to the 2F hallway (P1) and the
  classroom corridor up the school stairs (U), the reference's passages, walked without a teleport. As its
  `suite-manager.js` has them: no mark, leaf or picture; the two rooms a flight joins are drawn together, in the stage's
  scene while the camera's in either (the doorways of both get their pictures), else in one side scene of their own; the
  room up or down the stairs of the room she's in must be here (it loads at once, before the rooms behind doors); a door
  of that room counts 2 s later for the loading order, and so does one more than 3.5 m above or below her. Neither room
  is fenced in at the flight (each counts all over its box), and what stands where the stairs lead on goes while the
  other room's here: the club lobby's `Club1F_StairwellCap` (a level slab at the hallway's floor over the stairwell)
  and the school stairs' `portal_U` (the corridor painted on its wall), hidden and left out of her floor, walls and the
  camera's sightline (only surfaces lying as the cap does: the floor at the painted way's foot still counts). The school
  stairs' floor and the corridor's don't meet (10 cm apart at z −2.35 to −2.45): where an open flight's (or doorway's, since
  #1007) rooms leave no floor across its threshold (probed along three lines across it, every 1 cm within 0.2 m of its
  plane and every 5 cm out to the reference's `_inThreshold` reach, 0.6 m each way, once while its two rooms stay the
  same), a strip of floor at the door's height bridges the floorless stretches reaching within 0.2 m of the plane (5 cm
  wider at a flight, 2 cm at a doorway), never drawn. The reference lets you stand anywhere in an
  open threshold; a strip only over the gap keeps a flight's own steps her floor (P1 is halfway up the club's lower
  flight, where a flat threshold would hold her over the steps). A room's lamps light the scene it's in
  only if it's the camera's room (or a side scene's first), since every room carries its own. The E prompt at P1 and
  U is gone while the flight is open (its sign stays). Checked 2026-12-31 on a phone-sized page (390 × 844): up both
  flights of the club stairs into the hallway and down again, and from the classroom corridor up to the rooftop door's
  porch (y 3.47) and back, switching rooms once each way. Seen and left: going down a flight, the follow camera behind
  her at her head's height sits just above the floor she left, which hides her body at the landing (the 2F hallway's
  own stairs, teleport doors, show the same; #992); by the school stairs the corridor's model ends (no walls along its
  last 3.3 m: "Where a room's model ends", below).
- **The dorm's stairs** (part 3, 2026-12-31; `stairs.ts`): its two floors are two suites (1F: the lounge, the entrance,
  the stairs room; 2F: the corridor and the members' rooms), joined by `STAIR_HANDOFFS`, the reference's stair hand-off.
  As its `suite-manager.js` has it: the room at the other end of the stairs, of the other suite, is a guest in the suite
  she's in, placed sharing the stairs room's own x, z and turn, 3.5 m up (the corridor over the stairs room) or down,
  and drawn with the room at the stairs as a flight's two rooms are. It's wanted by how soon she could be at the stairs'
  end, at once while she's in the stairwell or within 3.5 m of it from the corridor (and 2 s later from a room behind a
  door of the stairs room, as up a flight); it's never the room she's in by her floor, and it counts as floor only (the
  reference counts only floors in every room): the corridor's own model of the stairwell ends in a wall across the
  stairs room's L14 to the lounge, which stopped her there. On the stairs, in the hand-off
  zone (going up, the landing's half by the upper flight; going down, its half by the lower one; or a metre short of
  the other floor), with the room across here, the stream becomes the other suite's (`promote`): of the suite she's
  leaving only the room at its stairs stays, as the new one's guest, the rest are freed, and she's turned onto the room
  across's space (its own x and z: only 3.5 m up or down). The way back is armed again once she's left the zone and
  0.6 s has gone by. The stairs room's painting of the 2F corridor at its top (part of a larger mesh, every corner on
  x = −1.25 between y 3.4 and 6) is moved to the end of that mesh's index and left out of what's drawn while the corridor's
  here, and out of her walls (a standing cap). The E prompt at the stairs' ends (`L14_stair`) is gone while the room
  across is here; E while it isn't asks for it at once. Checked 2026-12-31 on a phone-sized page (390 × 844): from the
  stairs room's foot up to the corridor and along it, handed over on the landing; from the corridor down to the stairs'
  foot and on through L14 into the lounge, and back up. Seen and left: going down a flight the camera sits as on the
  open stairs (#992).
- **The campus's doors, walking in** (part 4, 2026-12-31; `outdoorDoors.ts`, `doorRamp.ts`): the reference's
  `outdoor-portals.js`. On the campus the rooms behind the doors she could be at soon load ahead, each in a scene of its
  own, as far as its budget goes (the reference's BUDGETS: on a phone 3 rooms and 20 MB with 256 px textures, else 60 MB,
  256 px first, then 512 px for the nearest), by the same urgency as the suites' (seconds to the door at 6.5 m/s, within
  60 m and 4 m of height), E at a shut one asking for its room at once. Then the door opens: its captured leaves swing
  1.48 rad inwards about the jamb farther from the doorway's middle (plain boxes where none were captured), its panel and
  pane go, and the room shows in the doorway. Unlike the reference, which carries its camera into the room's own space,
  the room stands on the campus where the door's transform puts it (`makeOutdoorRoomTransform`, the same for every door
  of a room), as the suites' rooms stand side by side: she's drawn into the doorway's picture from behind as between
  rooms, and her floor through the door is the room's own surfaces (behind its door plane only; the campus's there, and
  its walls in the doorway, don't count). She's in the room once the camera's followed her through the door, or once
  she's 1.1 m in (where a teleport door puts her; the stairs room behind the roof's door hasn't room for the camera to
  follow): it's her place then with no loading, the campus freed as a door frees it, she and the camera's yaw turned
  into the room's own space, her cloth carried (#958); back on the campus by a teleport door she comes out just outside
  that door. Her back to an open door on the campus, the camera behind her stops at its plane (a thin box just past it on
  the building's side, as a room's doors to the campus have), not going on into the building, where only the doorway's
  picture shows the room: before 2026-12-31 (#998) it stood 2.2 m in, in the void, 1.2 m out of the club building.
  - **The way up to a door** (the user's choice, 2026-12-31: an undrawn ramp; a row in `docs/data-not-from-the-dump.md`):
    most doors don't stand on the ground walked before them. Before the school's front doors the courtyard's story set
    lies 0.56 m under the reference's door (D1's story ground covers its porch, whose slab isn't her floor: only its
    threshold and its steps' treads are), before the music hall's the ground 0.83 m (measured 2026-12-31); teleport doors
    put their spot on whatever floor is there. So each open door's floor goes on out of its doorway (never drawn): flat at
    its height out to the last floor at that height (its porch's top tread), then a ramp past the last tread over the
    ground down to it, no steeper than 35° (`rampProfile`, probed every 5 cm out to 4 m along its middle, each time the
    campus's floor changes); a door with floor at its height just past its sill (0.35 m, the reference's) gets only that.
    The walls of the campus over that porch don't count either (before the school's doors the story set's own wall stands
    0.4 m out, not drawn there).
  - **Checked** 2026-12-31 on a phone-sized page (390 × 844, its budget): in through each of the seven doors from 3 m out
    (the 2nd hall's from 1.8 m: one of its front columns stands 2.6 m before door 5), the room seen through the doorway
    before, the place the room's after. The campus's console has "texture format and sampler type" WebGL errors with or
    without seamless doors (74 in 15 s at the start, before this part).
- **Walking out, on computers** (part 4, 2026-12-31; `campusExits.ts`, the stage's `CampusShelf`): the user's choice
  (2026-12-31) once measured: the campus takes about 420 MB on a phone-sized page against the rooms' 75 MB, so phones
  free it on the way in and go out by a teleport door, as before; computers (no touch) keep it and walk out.
  - **The campus kept**: walked in from the campus on a computer, its parts (stage 38's venue, the reference's buildings,
    the story ground, the field stage, the day, its floors and paths, the rooms behind its doors) go to a shelf instead of
    being freed: hidden, not stepped, the stage's own fields empty meanwhile (so everything of the stage treats the place as
    the room it is, as a minigame keeps the campus aside), the page's light back on the members and the reference's shadows
    off them (`uRefReachN` 0). It comes back at once on the way out (51 ms by a jump to the campus, against 594 ms loading
    it again on a phone's page, checked 2026-12-31); going anywhere else frees it as it would have been.
  - **The ways out** of the room she's in (and of the room she walks on into in its building) show the kept campus: each
    is a mark where the room's door out stands, the campus drawn into it by a camera carried out of the room by the way
    in's transform (`roomFrame`: `toTarget`, `turn`, the door plane on the campus as the clip, ported from the reference's
    `portal-renderer.js`), the room and everyone in it hidden meanwhile and she carried out with it (she may stand in the
    doorway), its leaves (plain boxes) open into the room, no E there.
  - **Walking out**: her floor goes on 0.6 m past the door plane, the room's modelled shut door doesn't count; 0.15 m out,
    in line with the doorway, she's on the campus (the camera's stopped at the door there anyway, #998): the campus is
    her place again, the room she left goes back behind its door as its loaded room (`OutdoorDoors.adopt`: the rest of its
    building freed), and she, her cloth and the camera's yaw are carried into the campus's space by the room's frame.
  - **Checked** 2026-12-31 on a desktop-sized page (1280 × 800): in and out by the school's front doors (the foyer with
    the courtyard in its doors, out down the ramp, the foyer seen back through the porch) and the club building's; on a
    phone-sized page the campus freed on the way in and no ways out, as before.
- **Where a room's model ends** (#1056, 2027-01-01): the reference's closures and blank doors, as its `suite-manager.js`
  adds them to a room as it loads (`dressSuiteRoom`, from `dressRoom` before the room's floor is built, so with or
  without seamless doors): plain walls where a model just ends (the classroom corridor's end with L5, open before, the
  page's background through it; the 2F hallway's stair shaft above the storey that isn't there), and a plain shut door
  where a room has none modelled (L5 on the corridor's side), which L5's picture covers once the lobby's here. She walks
  through L5 and is stopped by the wall beside it (checked 2027-01-01: through into the lobby; 0.25 m short of the wall
  1.2 m to its side). Left as they are, the reference's too: the corridor's model has no walls along its last 3.3 m by
  the school stairs (x −1.9 to 2.4): its side away from the stairs is open from floor to ceiling, and between its wall's
  end and the stairs room (x −1.9 to −1.0) a 0.9 m gap; the page's background shows through both, as in the reference's
  own preview. And in a room the follow camera goes out through the wall behind her (#798), so from there it sees past
  the room's side walls into nothing (the dorm stairs, the school stairs, the lesson room, the corridor, Kozue's and
  Megumi's rooms, turned round where she arrives).
- **Not yet** (item 26's next parts): Kozue's and Megumi's rooms (the game's, not in the suite), the reference's
  threshold strips.
  Tests: `src/campus/roomScheduler.test.mjs`, `src/campus/ground.test.mjs`, `src/campus/stairs.test.mjs`, `src/campus/doorRamp.test.mjs`, `src/campus/campusExits.test.mjs`.

### Rooms as their story sets (hasu-campus #206, #212; item 4 of the port's leftovers, 2026-12-30)

Where the game has a room both as a With×MEETS stream set (`3d_stage_NN`) and a story set (`ppadv…`), the walk has the
story set (the user, 2026-12-30): the stream sets leave out the sides their camera films from. Under D1 the club room,
the lesson room and nine members' rooms were already the reference's rooms, which are the story's sets; only Kozue's
and Megumi's (stages 11 and 12) were still stream sets. Now:

- **Kozue's room** is `ppadv221_kozueroom` (`ppadv223` is the same set, mesh for mesh; 224 is her chair alone) and
  **Megumi's** `ppadv241_megumiroom` (242 and 244 are it without her chair, `chair_main`; 243 the chair alone), compared
  piece by piece (#212's rule). Their bounds are the reference's dorm rooms' exactly (x −3.77 to 2.29, z −1.46 to 1.88):
  the reference's rooms are these story own-room sets. So each loads in its own space (`loadStorySet`'s `ownSpace`, not
  the character viewer's framing about her) and the doors, the arrival and the door's camera box stay where they were.
- Their ids stay `11` and `12` (links, `GAME_ROOM_DOORS`) and their names livelocations' (梢自室, 慈自室); their card
  pictures are the sets' room tiles. Their wardrobes are found by name in the set (`findWardrobe` now runs for story sets
  too): Megumi's `cloth_stand`, Kozue's `wood_shelf` (the chest of drawers at her bed's foot that the Unity walk picked in her
  With×MEETS room, the sweets on it), in reach as any wardrobe (0.8 m: no chair stands before it here, as in the
  With×MEETS room, where Unity gave it 1.1). A story set loads in its own frame only where its place says so (`ownSpace`).
- Arriving there looks down 6° (a member's room) and the camera rule is the story sets' (`camerasSideOnly`).
- Checked in the page: in from the corridor's doors 24 and 10 and back out (her spot just inside, the wardrobe found,
  the camera 1.25 m back framed by the doorway), and each wardrobe looked at.

### The reference's buildings (`referenceOutdoor.ts`, `referenceLook.ts`, `referenceData.ts`, `referenceStream.ts`, `referenceFlora.ts`, `referenceShadows.ts`, `referenceSpace.ts`, `packCodec.ts`; since 2026-12-31)

Stage 38 has no club building and no dorm, so the club building's door (O7) and the dorm's (O6) stood on bare ground.
The reference draws its own campus on stage 38's ground (D1: the reference wins), and so does the walk: first its club
building and dorm (#853), and since 2026-12-31 (#857) the whole of its outdoor scene, streamed by distance as its viewer
streams it.

- **Where from**: its `?seamless` preview's outdoor scene (`scene/campus/`: `index.json`, packs of models, placements
  and data pictures, and WebP pictures; the private backup's `site/preview/transitions/scene/campus/`), served from
  `live/campus-mirror/campus/` (the beta only, D2; its lake with it, D5), read as its viewer reads it, ported: its
  `pack-codec.js` (`packCodec.ts`), `campus-data.js` (`referenceData.ts`: a model there once for all who use it, its
  numbers and pixels gone from the page once on the GPU), `image-worker.js` (`referenceUnpack.ts`, run in workers by
  `referenceJobs.ts`: the packs unpacked and the leaf pictures' smaller versions made off the page's thread),
  `outdoor-stream.js` (`referenceStream.ts`), `campus.js` (`referenceOutdoor.ts`: makeMaterial, the models that are
  always there, the windows, the draw order; `referenceFlora.ts`: its trees, props, flower beds and placed rows) and
  `outdoor-optimize.js` (its grass blades, in `referenceFlora.ts`). 168 of its 289 files are read (24.6 MB), with the
  lake's: not its high quality's picture sizes, its third part of grass, its ground's heights, its sky, its copies of the
  story's sets (with the Bloom Garden Party switch off, nor its festival's). The bucket holds 200 of them (2026-12-31).
- **What** (`referenceLook.ts`): every outdoor mesh of its scene (the school's details, roof and bell tower, the chapel,
  gym, cafe and the halls' details, its terrain to ±1 km and its painted hills, its lake, streams and reeds, hedges, its
  26 kinds of tree in 4 levels, the cars, flower beds, every outdoor door's frame, leaves and window pane; the garden down
  the gate avenue, a hedge in its middle), but:
  - its Bloom Garden Party (the field stage on the track and its open set, the festival's stalls, wares, signs, banners,
    lanterns and arches, its lit hatches and fairy lights at night, and the flowers on the field stage): only with the
    walk's switch on (since 2026-12-31, #948: "The field stage" below, which adds the two sets it leaves out); the flowers
    on the festival's urns and stalls are in its flower beds either way, which mix them with the campus's;
  - its sky (the walk keeps its own day and night skies);
  - its copies of the story's courtyard and gate sets (`court_*`, `gate_*`): the walk lays the story's own by month and
    hour (the story ground, above; its gate frame is the reference's origin to 12 cm), and stage 38's pieces under them
    stay the story ground's to hide;
    its grass blades stand on the story's sets instead (#1053, `referenceLawn.ts`): their height and lawn map (`t56`) is
    the top of its ground with lawn where that's grass (84% of the texels to 1 cm over the courtyard and gate; over its
    copies' grass 95% lawn, 0.15% elsewhere), so on its copies, which lie up to 2.4 m off the story's sets (the courtyard
    turned 77°), 16,219 of 265,441 lawn samples stood over 6 cm in the air and 4,194 sank (audit 2027-01-01). While
    both are up, the map over the sets is made again the same way from what the walk draws there (the sets' `ground/`
    pieces and stage 38's ground round them; lawn where the sets' `ground/grass` is on top; none on stage 38's ground the
    sets hide where they don't reach), on the GPU and in the lawn the blades are chosen on: 847 float and 376 sink after,
    87 by over 20 cm in the walkable middle (was 10,663). Its festival (stalls, urns, their wares and arches, in streamed
    merged meshes) stays where it put it (#1064), and so do its trees on its courtyard copy's trunks (#1065);
  - of its 22 copies of stage 38's meshes (`campus_*`) all but its 2nd hall: stage 38's own are drawn (the game's, in the
    walk's light and seasons). Their tops are ours to the millimetre less the shift; 17 of them have an edge 0.52-0.6 m
    deeper where its terrain meets them (most with more triangles), and its `campus_Ground_outfield_grass_bank` is a piece of its own.
    Its 2nd hall it moved (+20.2, +0.18, +32.2 m in the walk's space), so its copy is drawn and stage 38's hidden ("Doors").
- **Stage 38 under it**: while it stands, stage 38's renderers it stands in for are hidden (`Hides`; 558 of them): every
  piece of its campus but the 19 ground pieces and the cafeteria the reference keeps, and the show's stage at the school's
  front (its moving lights, curtains and shadow walls). Left as they are: its night sky and the December dressing on the
  gate road (the day and the story ground hide them by the hour and month), the crowd, the story ground's pieces and the
  school's shadow cards. A show on the campus steps it all aside: stage 38 as it was, the reference hidden, none of its floor.
- **In the walk's space**: the reference draws stage 38 as glTF, x as ours, but 1.28 m higher and 6.30 m further −z than
  our export (`3d_stage_38.glb`, which the walk draws as it is): its own copies of stage 38's meshes
  (`campus_05_syokudo`, `campus_Ground_outfield_bukatutou`) have our bounds to the millimetre less that
  (`referenceSpace.test.mjs`; its outfield grass's top and extent too; its track is 0.68 m higher still and its 2nd hall
  moved, its own changes). The pieces hang under a group at the shift; the programs take positions as the reference's
  world, so the view is moved instead (`viewMatrix` looks into the reference's space from the camera's place in it,
  `modelMatrix` is its own placement, `cameraPosition` its), and their shading (its lamp map, fog, its touches by place,
  like the club facade's fill light) stays in its own space. The doors take the same shift ("Doors", above).
- **Its light**: its own programs (`ShaderMaterial`s, GLSL 3; the facades are coloured from per-vertex attributes and
  its noise, NOISE_TABLE as below its high quality) and its own moods, by the walk's hour: Morning, Lunch and After
  school are its morning (walking, its `dawnWalk` colours), day and dusk, as the walk's day already takes its presets;
  Night is its night (its lamp map). A show is Night. Its lens pass keeps only its tone curve (exposure, the soft
  shoulder, gamma), as the walk's picture holds gamma-space colour, kept to 1 so the walk's bloom leaves it; its AO,
  bloom, veil, grading and vignette aren't drawn. Its night is brighter than the game's, which lights stage 38 round it.
- **Its shadows** (`referenceShadows.ts`, since 2026-12-31, #858): its programs read two shadow maps (`uNear`, `uFar`,
  16-bit depth through a comparison) that its `pipeline.js` draws, and the walk draws them as it does below its high
  quality (its 'mid'; its preview's default 'low' draws only the far one, which at Lunch misses the dorm): the far map over
  the whole campus (−235..235 × −190..190 m, looking at (8, −6, 12) from 420 m up the sun), drawn when the hour changes,
  1024 px on phones and 2048 on computers; the near one (±38 m, 1024 px) round the camera, drawn again once it's 18 m
  from where it was. Each piece that casts is drawn with a depth-only copy of its material (`campus.js` makeMaterial:
  not see-through, writing depth; its small details, under 8 m in radius, cast none, as `outdoor-stream.js` has it); the
  programs keep FEW, its four taps before the other eight below its high quality. Its programs take positions in its own
  space and move them into the walk's, so the maps' cameras stand in the walk's space at its centres moved by the shift,
  and their matrices take its points (projection × view × the shift). Only its pieces cast into them. Checked in headless Chrome (2026-12-31) at the club building's porch, its eaves from
  above and the dorm's portico, at Lunch and After school, and at 390 × 844 with touch (both maps 1024 px): 51 pieces cast,
  through 14 depth programs; a pass took 0.1–0.2 ms on the page. Its far camera at its day is the one its index.json
  carries (`uFarM`, its day's far map) to 6e-16.
  Since its pieces stream (#857), the casters follow them: those that come are drawn over the far map as they come (its
  `pipeline.js` addFar) and the near one is drawn again when one of them stands in it (its refresh, castsNear); its trees
  and props are chosen for each map's camera before it's drawn (`campus.js` flora.choose: the far map takes every tree's
  third level, the near one its first three, no props too small or far left out), its details all shown for the far map.
  At After school round the courtyard (2026-12-31): 470 casters.
- **Its shadows on the campus and the members** (`referenceShade.ts`, since 2026-12-31, #887, the user's call: its light
  mixed into the game's): by day (not the walk's Night or a show's, the game's own; not in a minigame) what's left of
  stage 38 the day relights (mostly its ground, where the reference stands in for the rest) and the members read the same
  maps, as its programs do (its tap() with FEW, its shadowAt()). Stage 38's lightbake shader is unlit, so its colour is
  multiplied by what a shadow does in its `light()` on that normal (light(shadowed) / light(lit): the sun's share gone,
  the sky's cooled by (.71, .76, .91), the dusk's side light dropped), raised to 1 / 2.2 as its tone() does (the walk's
  picture is gamma); on the ground at Lunch that is (0.48, 0.55, 0.68). The members' toon shader reads URP's main light
  shadow (into the game's own first and second shade steps, by `_ReceiveShadowMappingAmount`; a light's shadow strength
  1, Unity's default), which the port had stubbed as lit: in the walk that lookup is the reference's maps. Only fragments
  in boxes on the ground where its shadows can fall look (its streamed pieces' spheres, an instanced one's placements,
  taken down the sun 2r + 10 m, boxed and joined to at most 4, each hour and as pieces come; its terrain left out: at
  After school over the west outfield and the dorm road it changed 0.5% and 0.2% of the picture, no edges). Stage 38 and
  the members still cast nothing into the maps.
- **Streaming** (`outdoor-stream.js`): a piece comes when she's within its range of its sphere and goes, with its GPU
  memory, once she's well past it; a heavy one shows its simplified version from afar. Its ranges are its quality's:
  phones take its 'mobile' (load 75 m, unload 105, details 48 and 72, in full within 30 m), computers its 'mid' (145 and
  190, details 95 and 130, in full within 55 m; its own default on computers is 'low', 95 and 130, details 58 and 84,
  drawn at 0.85 of the resolution, where the walk draws at full). At most 4 (phones) or 8 files at a time, what the
  camera sees first, then what isn't there at all, then the nearest. Its buildings are all details there: from beyond
  the detail range they aren't drawn (seen from 200 m away over the gate road, the gym and the chapel), as in its viewer. Small pieces are
  hidden under 6 px on the screen. Its trees are drawn to 200 m (phones) or 280, its props to 95 or 155.
- **Loading**: once she's in on the campus (phones too), as the story ground ("The first look"): its index, its 69 programs
  (compiled on stand-ins for every material, singly, as instances and coloured instances, and their depth copies), what's
  round her (on a computer 77 of its 272 streamed pieces, 382k triangles), everything that's always there, then their
  vertex data moved to the GPU a batch per task (its viewer skips that behind its loading screen; the walk's campus is up
  meanwhile) before it's added. Out of a door where there's no floor yet, what's round her spot comes first (`ready`; the
  streaming held there until the camera arrives). It goes with the campus (a room frees it; back out, its files come
  from the HTTP cache). In headless Chrome on this Mac (2026-12-31): putting it on the walk's ground took 17-72 ms; the
  first frames after it showed took up to 87 ms, and in two of five runs one frame of 567-867 ms came right after it,
  with 3 ms of it on the page (the GPU's: ANGLE's Metal builds its pipelines at a program's first draw, which compiling
  ahead doesn't; not seen on the beta before it, with the Mac shared with other sessions' captures); running round the
  campus no frame took over 50 ms. At the gate road with the field stage up: 395 draws and 2.9 M triangles, 0.42 M of
  them its streamed pieces (16.7 ms frames, 33 ms at the 95th percentile; then the stage was `bgp.glb`'s); without the
  festival, 219 draws and 0.99 M triangles at 390 × 844 with touch, against stage 38's 151 and 0.55 M (#929: real phones).
  With its own festival (#948): "The field stage" below.
- **Floor and paths**: each streamed piece that's floor (not see-through, written with depth, not drawn as instances;
  not `NOT_FLOOR`'s grass tufts, weeds, vines, the stage's blossom, reeds or water, under which she wades to her chest:
  past 1.15 m of the lake she stops as at a wall, the Unity walk's depth for floating, `lakeParts.ts` `tooDeep`; #1058,
  the user's pick 2027-01-01, as the reference walks its camera on the bed 3 m under its water) gets a `Ground`
  of its own when it first comes in full, built in a worker (its triangles in the walk's space and their tree, three-mesh-
  bvh's serialized) and kept until the piece goes; the doors' frames and leaves are walls. They're joined to the walk's
  ground (`Ground.join`: stage 38's without the pieces it hides, or the story ground's, whose stage 38 part is built again
  without them), so she climbs its steps, its walls stop her and the camera stays in front of them. The members' paths
  are built again over the joined floor 4 s after its last piece came or went, but no later than 30 s after the first and
  no sooner than 30 s after the last build, the floor's triangles copied a part at a time (`Ground.trianglesInSlices`),
  and everyone walking plans her way to the same goal again (chats and goals kept: `CampusLiving.reroute`); the doors'
  heights follow the floor, and whoever stands where a piece came in is put on its floor (no new spot sought then: a
  piece far off streams out from under one and back). The 2nd hall's eighteen doors, drawn as rows, are walls too.
- **Her floor is the ground that shows** (#1057, 2027-01-01): its terrain (`land`, `hill-*`) lies under most of stage 38's
  ground it keeps, 0.1-3 m down, and where it came out past an edge higher than her step she walked on under the ground
  drawn (at (160, −21.5, −90) only her head showed over a grass slope); in places stage 38's ground ran on under its hills
  and banks (drawn from both sides). So of its ground pieces (`IS_GROUND`) and the walk's own ground that shows (stage
  38's pieces it keeps, the story ground's sets while they're up, built off the page as one floor), a level surface with
  the other's 0.25-20 m over it isn't floor (`ReferenceOutdoor.groundCover`, `drawnOnTop` in ground.ts; a joined
  Ground joined again keeps its filter). Over the campus at 1 m, the floor she could reach (flood-filled from her
  spawn by her step, walls aside) under the other's ground went from 61,209 m² (51,504 of it one patch under the
  middle of the campus) to 72 m², single cells of its buildings' details; 497 m² she reached only from under the ground
  (pits of its terrain between stage 38's pieces) she no longer does. Where stage 38's ground ends over its terrain
  higher than her step, she stops at its foot. The members' paths still take the floor's triangles as they are.
- **Its trees' trunks stop her** (#1038, 2027-01-01): not in its floors (the trees are drawn as instances), so the walk
  asks them apart, by the same six rays as her walls (`clearanceOf`, fronts only), against the detailed level's `trunk` mesh of each
  tree near her (`OutdoorFlora.trunks`: the cameras' per-model BVHs, over the trunks alone). Her alone: the members'
  paths don't know them. Of the 17 trunk models, the first six (trees 0–5, `sakura` and `leaf`) start 0.30–0.38 of the
  tree's height up, about 2 m over where it stands: on the gate road, where they stand 0.74 m under her floor, their
  trunks begin over her chest, behind the story set's hedge and trunks. Left soft: the 663 `young` saplings (about
  1 m, trunk and leaves one mesh, 192 of them on her floor) and the trees with no detailed version (77 on her floor, all
  forest 180–210 m out).
- **Its cherry trees** stand in for the walk's spring blossom (above).
- **A minigame's place** (`ReferenceOutdoor.loadPick`, `OutdoorPick`): the lake for fishing (`minigames/lake/`) takes its
  pieces round the lake, its copies of stage 38's ground there too, streamed the same way round the minigame's camera,
  without its trees, props, grass, doors, floor or stage 38; their models keep their numbers in the page, for its rays.
- **Checked** in headless Chrome (2026-12-31): 1 m flood fills with her step rules reach O1a from the school's front
  (446 m²), O2a from the chapel's lawn (6,964 m²), O3_5 from the 2nd hall's car park (9,112 m²) and O6 from stage 38's
  outfield road at (−200, 170) (31,717 m²); run up the club building's steps from 9 m out she stands on its porch
  (y −13.43) and gets "Enter Club Building 1F Lobby"; a member's path from the club building's west side to its east
  goes round its front (z ≥ 98.3); walking at its front wall stops 7.78 m on; in by O3_5 and out again she stands on the
  2nd hall's yard; a show steps it aside and back (77 floors after, none during); the Bloom Garden Party switch loads it
  again without its field stage and festival, and with them (#948); the lake's fishing loads; with only the files read,
  computer and phone, nothing's missing.
- Not yet: its trees aren't among the leaves the follow and talk cameras keep in front of (#850's occluders: #927); while
  it stands spring's petals are gone with our cherry trees and its cherries bloom all year (#928); not checked on a
  real phone (#929).

### The field stage (`fieldStage.ts`, `referenceOutdoor.ts`, `scripts/make_campus_bgp.py`; the port's item 28b, 2026-12-31)

Under the Bloom Garden Party switch (on at the start), the 蓮を散歩 mirror's field stage stands on the running track and
its festival on the campus, as in the Unity walk (`FieldStage`, `BloomGardenPartyMirror`; hasu-campus #177, #186): not
the game's (the game has no outdoor Bloom Garden Party stage), kept by D8, served on the beta only (D5).

- **Where from** (since 2026-12-31, #948): the reference's own outdoor scene, the same files as its buildings ("The
  reference's buildings" above; `live/campus-mirror/campus/`, the archive's `scene/campus/` byte for byte): with the
  switch on, referenceOutdoor.ts takes its Bloom Garden Party pieces too (referenceLook.ts FESTIVAL: the stage, its open
  set, the festival, its stalls' props, the lit hatches and fairy lights) and the flowers on the stage, read, streamed
  and drawn with its viewer's code and programs like the rest of its campus: its phone pictures (512 px) and simplified
  meshes on a phone, the stalls as its crowds (detailed, simplified, simpler still), the details within its reaches
  (on a phone the stage's pieces come within 48 m and go past 72 m of their bounds), the lit hatches and fairy lights by
  its night mood, each piece's floor built in a worker. Of the stage's three sets it has only the open one
  (`live-sceneC`); the closed curtain (`live-sceneB`) and the opening set's picture (`live-theme`) are `never` there.
- **The two sets it leaves out** (fieldStage.ts): `live/campus-mirror/bgp/bgp-sets.glb` (3.2 MB), written by
  `make_campus_bgp.py` straight from the private backup of the mirror (`~/.cache/hasu-campus/site-mirror-backup`, its
  raw scene): hasu-campus's `tools/make_bgp.py` for these two pieces, moved here when hasu-campus was wound down
  (2026-12-31), the same selection and the site's colours by day baked into the vertices, in the walk's space by the
  reference's shift (REF_TO_WALK: hasu-campus #182's 1.28 m, #217's 6.30 m), positions 16-bit, the picture as lossless
  WebP. Checked against the file it replaced (cut from `bgp.glb`, hasu-campus's `Local/bgp.bin` converted, then moved
  +6.30 m in z): the same positions to 0.3 mm, normals, colours and triangles. Its UVs are glTF's: make_bgp.py wrote
  Unity's (the picture's top row at v 1), so until 2026-12-31 the opening set's picture stood upside down in the walk.
  Drawn as the Unity walk's `MirrorUnlit` draws them (the curtain's vertex colour, the picture lit by it), without its
  fog; the picture at 1024 px on a phone (TextureCapper: 3.3 MB on the GPU instead of 18 MB). `bgp.glb` (29.5 MB, the
  whole stage and festival from #914) isn't loaded any more.
- **Its sets**: the opening set's picture, the closed curtain, the open set's staircase and windows, one at a time. E on
  the thrust or the field in front of it, within 3 m of its edge (`walkState.ts` ACTS' `curtain`, after a talk and a
  show's start, before the doors): "Close the curtain", "Open the curtain", "Restore the opening set". The open set is
  the reference's: hidden, with its floor, while one of the other two is up (`ReferenceOutdoor.setFieldSet`; the stream
  keeps it hidden as it comes and goes, `OutdoorStream.setHidden`). The set is kept while she's elsewhere and while the
  switch is off.
- **When**: with the reference's campus (loaded once the walk is up on the campus, phones too). The switch turned loads
  the reference's campus again with or without its Bloom Garden Party, as the Unity walk reloads the campus for the
  switch (`CampusStage.keepOutdoor`, `dropOutdoor`): meanwhile stage 38's own buildings stand (0.5–0.7 s on this Mac,
  2.5–2.8 s with the CPU throttled 4×). The two sets load with the switch on. Every reload frees all the last one held
  (its instanced trees, props and stalls disposed too: `OutdoorFlora.dispose`; before 2026-12-31 each reload left ~15 MB
  of their buffers on the GPU, leaving the campus for a room too).
- **What it costs on a phone** (`scripts/campus_memory.mjs`: headless Chrome on this Mac, an iPhone's 390×844 at DPR 3 as
  a touch screen, so the walk's phone limits are on; the start spot, the clock pinned to Morning; the same page with the
  switch on and off three times, and a page that never loaded it; measured 2026-12-31):

  | switch on against off | `bgp.glb` (#914) | the reference's own (#948) |
  | --- | --- | --- |
  | JS heap + ArrayBuffers | +32 MB | +6–8 MB |
  | GPU | +91 MB (79 MB of its 8 pictures at full size) | +12 MB (+6 of textures, +6 of buffers) |
  | triangles a frame at the start spot | +1.41M (its 61 stalls, 16,384 each, one InstancedMesh culled as one: 1.0M) | +35k |
  | triangles a frame 40 m in front of the stage | — | +205k (416k → 622k) |
  | draw calls | +12 | +11–12 |
  | the longest long task as it loads (4× CPU) | 450–910 ms (its floor's BVH on the page's thread) | 280–310 ms |

  Turned off, the page comes back to the never-loaded page's numbers to the tenth of a MB (421.8 MB on the GPU) every
  round. GPU time on this Mac 40 m in front of the stage: 2.0 → 3.1–3.9 ms a frame (not a phone's GPU). Not checked on a
  real iPhone (Safari's memory limit, its GPU). hoo-knows' archive itself on the same page: 110–135 MB in all (#948).
  A harness that waits on the stage with Playwright's `waitForFunction(() => …field)` holds it through the returned
  handle (under "DevTools console" in a heap snapshot): wait on `!!…`.
- **Floor and paths**: the stage's floor is the reference's pieces' (built in a worker as each comes in full), the two
  sets' `Ground`s fieldStage.ts's, joined to the walk's (the set up now's only: E swaps it without planning the members'
  paths again, as the Unity walk's NavMesh kept the set it was built with); the paths are planned again when the stage
  comes or goes, and everyone is put on the floor under where they stood, looked for from 6 m above
  (`CampusBootstrap.Reground`; `onFieldStageBox`). The deck is at −14.58 along the stage's axis from 4 m behind the
  proscenium to 18 m out, over the field at −16.62, the same as `bgp.glb`'s (each at its own place). Pressing E while on
  the thrust puts her on the field under the deck (#965, the same with `bgp.glb`).
- **Checked** in headless Chrome (2026-12-31) on an iPhone-sized page against the walk with `bgp.glb`, each from 40 m in
  front of its stage: the three sets as E cycles them, the open set close up, the open set at Night; the reference's
  draws its medallion's "BLOOM GARDEN PARTY" (a blank disc before) and its carpet lighter (its programs, D1). E's prompts
  on the thrust, the switch off (no stage pieces, the reference's campus again in 0.5 s) and on again. Its one show,
  Hana Sakeba, stays skipped (the user, 2026-12-30).

## Minigames (`src/campus/minigames/`, since 2026-12-30)

The Unity walk's four minigames (hasu-campus M10: tea in the club room, carrying boxes into Kaho's room, fishing and
rafting on 蓮ノ湖), ported for the three.js walk as items 15–17 and 30–32 of `docs/campus-port.md`. The
game has none, so their rules are other games' (docs/data-not-from-the-dump.md, the four "minigame: its rules" rows,
approved by the user on 2026-12-24 and 25 for the Unity walk); their sets, props, motions, sounds and cameras are the
story's.

- **The rules** (`teaRules.ts`, `boxRules.ts`, `fishRules.ts`, `raftRules.ts`): the Unity walk's `*Rules.cs` line for
  line, each a round stepped by `update(dt, keys…)` with nothing of the page in it. `rules.test.mjs` is their four
  EditMode tests ported (`node --experimental-strip-types --test src/campus/minigames/rules.test.mjs`, 34 cases).
  The rounds draw from `SeededRandom` (mulberry32) where the Unity walk drew from `System.Random`, whose sequence
  doesn't replay here: a seed gives other orders, boxes and fish than Unity's, and the tests' seeded cases were redone
  (they check the same things; none needed new expected numbers but the generator's own pinned draws). C# did the sums
  in `float`, here they're doubles, and scores are rounded as C#'s Math.Round does, a half to the even number
  (`roundHalfEven`: a rare fish at combo 4 is 450 × 1.45 = 652.5, which is 652 in Unity's floats too).
- **The story's staging** (`storyScene.ts`, the Unity walk's `StoryScene`): a moment (a turn, seconds into it) is the
  turn's `stateBefore` with its intraEvents up to then applied (they carry the props, character, camera, light and
  background they leave; a turn, a motion or a character shown or hidden is applied by hand). When something happens
  (`motionAt`, `itemAt`, `soundAt`) is read from the line's events: a lead-in's are timed on its own clock, before
  the message, so only the time between two of them means anything (`leadIn`: 104-ep4-part1 sets its box down in its
  first turn's lead-in, the put at 4 s and its sound at 6.5). Checked against Tea's scene
  (104-ep13-part11, turn 4) in the tests: the set, the cup on the table, the five hand props, where Kaho pours and serves,
  the 2.5 s from the pour to its stream and from the serve to the cup's sound, the overview's shot and the night sky.
- **The frame** (`frame.ts`, the Unity walk's `CampusMinigame`): a minigame is a place entered by its id
  (`registerMinigame`; keys, best scores and coordinates in `frameParts.ts`); `MinigamePlace` builds it in a scene of
  its own with its own camera, moves her stand and shadow in and back, steps it with its keys (`MinigameKeys`: held and went-down-this-frame, from the keyboard or a HUD button's
  tap; off while a menu is open and on the frame it closes), leaves on Esc, and draws it instead of the campus. Unity
  took the walk's camera and gave it back; here the walk's is left alone. A game's `cleanup` frees its cast (the costume
  kit shares their textures) and the frame frees the rest of its scene with `disposeRoom`, also after a build that
  failed or was left behind. The best score is kept in localStorage (`campus.<game>.best`, Unity's PlayerPrefs keys; none
  kept is a best of 0, as Unity's). The story's coordinates go onto the page as the reader puts them
  (`storyPosition`, `storyYaw`: a member's yaw is π − ry, `placeAsStory`, `storyShot`).
- **The HUD** (`hud/`, the Unity walk's `MinigameHud` and `HudKit`): the game's rhythm-game HUD and result screen (the
  user's pick for the Unity walk, 2026-12-25; served here by D6). A game sets `HudStore` through the Unity class's own
  calls (`score`, `counter`, `clock`, `hint`, `judge`, `shout`, `callout`, `tip`, `showResult`), which tells React only of
  a change, and `MinigameHud.tsx` draws it with the game's own parts as its children: the score in the game's digits and
  the combo, the clock pill with Leave under it, the judgement word popping in and fading over 1.6 s, the speech-bubble
  callout, one-time tips (remembered in localStorage, `campus.tip.<id>`, a second waiting for the first), the prompt, and
  the result card (RESULT in the game's letters, the rank on its hexagon in the rank's colour, NEW RECORD!!, the rows,
  Again and Back). `hudKit.tsx` has the parts the games build theirs from: outlined text, the pills, the bar (zone,
  band, fill, marker, warning cap), the ring gauge filling clockwise, the digits.
  - **Sprites**: 40 of the rhythm game's (`scripts/make_campus_hud.py` from the APK's built-in data → the bucket's
    `live/campus-hud/` and `hud.json`, 205 KB, uploaded 2026-12-30; under `live/` because the signer serves that prefix,
    and on the beta's version table), the key caps' glossy button among them (the walk's `hud/KeyCap.tsx` draws it from
    `gacha/ui/`, which the bucket hasn't got on 2026-12-30, so it keeps its own copy). A sprite the manifest lacks is
    drawn as the Unity walk drew it without its sprites: in words and the HUD's colours. Rodin is Noto Sans JP 700 and
    800 (D6).
  - **Phones**: the Unity HUD is laid out at 1920 × 1080 and scaled to fit (ScaleWithScreenSize, Expand), which is 0.2
    on a phone held upright: here never under 0.44, where its smallest words are 12 px. Narrower than 1300 reference px,
    the result card fits the width and `--hud-top` moves a game's own top-middle parts (Tea's order), the judgement and
    the callout down under the score; on a 16:9 screen or narrower (under 2100) the combo goes under the score, clear of
    them. On a touch screen, which has no keys (the walk draws no caps there), a prompt's keys are white
    buttons with their words, at least 44 px: "Hold [Space] Pour" is Hold and a Pour button held down to pour, "[A] [D]
    Guest" is ‹ › and Guest; the result's buttons lose their caps. With a mouse a key cap is clicked to press its key.
  - Tests: `node --experimental-strip-types --test src/campus/minigames/hud/hud.test.mjs` (the store and the words).
- **Tea** (`tea/teaParty.ts`, `tea/TeaHud.tsx`; the Unity walk's `TeaParty`, `TeaHud`; port plan item 17): the club room
  as 104-ep13-part11's turn 4 leaves it (its set and props loaded as the reader loads them, `storyProps.ts`: ASTC where
  WebGL takes it, room.ts `loadSetGltf`), the story's night-sky picture behind it, the story's cameras and light (the
  toon shaders' light turned with each shot, the story's ambient probe, the world mirrored as the reader mirrors it:
  z), her at Kaho's spot with the teapot, swapped for the pouring one when the stream shows (0.35 s into the pour: the
  motion joined at the scene's 2.5 s less that), the pour's sound as an ambience bed (0.7 volume, 0.7 s in, 1 s out),
  the saucer to serve, the cup's sound 2.5 s into the serve, and the guest who gets the cup drinking it with Kozue's cup
  and saucer in her hands (the drink's length and a second), back to sitting after. The guests: Kozue and Ginko in
  their seats, then the two chairs across from them (whoever you aren't, in Kozue, Ginko, then The Buds' order), each in
  her campus uniform seated in `mot_00_20011`. Reached from its host, Kozue in the club room (item 31, below), the
  Places list or `campus.html?place=tea`; leaving puts her back where she was (in front of her host, if she offered it). On a screen narrower than 16:9 the frame draws a
  story game in a 16:9 band across the middle (`CampusMinigame.minAspect`, the reader's stage box: the scene's 10° shots
  were framed for it, and a phone held upright would see a sliver of them), the HUD in the black above and below. Her yaw follows Unity's (`Mathf.MoveTowardsAngle`
  at 240°/s, past her guest by the scene's 27°). The walk's own light and the live viewer's x mirror come back on leaving.
- **Boxes** (`boxes/boxParty.ts`, `boxes/BoxHud.tsx`, `boxes/boxParts.ts`; the Unity walk's `BoxParty`, `BoxHud`; port
  plan item 30, 2026-12-30): Kaho's room as 104-ep1-part17's first turn has it (the room, desk and chair, the five boxes
  already in it, her notes), Sayaka and Rurino holding boxes by the door (turn 9's places moved into turn 0's room, 0.3 m
  on; whoever you aren't), the story's light. She lifts each box (`mot_00_02160`; it comes into her hands 2.0 s in, where
  Kozue's lift in 103-ep1-part2 plays its sound), holds it (`04490`) while the marker sweeps, and sets it down (`02161`;
  2.5 s in, from 104-ep4-part1's lead-in), each with its sound. Singles are `ppadv320` at the scene's 0.65 (0.49 × 0.28
  × 0.36 m, 8 to a full stack), doubles `ppadv365` from 104-ep3-part8 at the same scale (0.55 × 0.56 × 0.45 m, 4). As
  the Unity walk's (composed there): where she stands, the stacks' feet (singles on her left, doubles on her right), the
  next box in the corner by the desk, the box held between her hands each frame (pushed out clear of her body, both
  arms bent onto its sides by a two-bone reach), a full stack sliding further into the room, a missed box tipping over
  and dropping to the floor. Unity also opened her fingers along the box: her costumes' avatars map no finger bones
  (none of the 467 served, 2026-12-30), so that found nothing there either and isn't ported.
  - **The camera** (hasu-campus #205): the Unity walk's was its follow camera behind her (28° down, 1.7 m from her head,
    45°), and the marker, sweeping 0.75 of a box's width either side of a stack's middle, passed behind her body on
    every box (on boxes 2 and 3 of a seeded round, hidden whole). Here it's in front of her, so the stacks stand between
    it and her: 7 m off, 40° down, from the bed's side turned 25° towards the door, 24° tall, looking half-way between
    the stacks and the one she's picked and up between the marker and the taller stack's top (`boxView`; the room's
    walls and ceiling aren't drawn from outside, as the story's own cameras look in through its back wall). Turned
    further, the door's leaf stands in front of the singles; less, the bird cage at the bed's foot hides the doubles;
    lower and nearer (the walk's 3.4 m), the props at the room's front fill the picture. A near-full singles stack
    (7 high) hides her but not the marker. It's framed for a phone held upright: on a screen narrower than 3:4 the frame
    draws it in a 3:4 band. The story's light turns with it, as the Unity walk turned it with its camera. A/D pick the
    stack on that side of the screen, and the HUD names stacks as the screen has them (singles are the right stack
    from here; Unity's "Left stack" was her left). `boxes.test.mjs` checks it: a ray from the camera to every marker
    the round can show (each height, across the sweep) against her body and the box she holds hits nothing, where the
    Unity walk's camera's does; and the sweep and both stacks' tops are inside a 3:4 picture.
  - The HUD: the box in hand and its stack on the plum pill, the lives as pips in the clock's place (`MinigameHud`'s
    `corner`), each stack's wobble as a bar with the orange cap. Reached from its host, Kaho by her door in the dorm
    corridor (item 31, below), the Places list or `campus.html?place=boxes`. Tests: `node --experimental-strip-types
    --test src/campus/minigames/boxes/boxes.test.mjs` (the staging, the camera).
- **The hosts** (`hosts.ts`, the Unity walk's `MinigameHosts` and `CampusBootstrap`'s host slots; port plan item 31,
  2026-12-31): a member by each minigame's way in asks you along: Kozue in the club room for the tea, Kaho beside her
  door in the dorm corridor for the boxes, Rurino and Kosuzu at the outfield track's far end for the fishing and the
  rafting (the Unity walk's spots by the lake, x mirrored: (−165, −16.6, −34.5) and (−159.5, −16.6, −33.0), 5.7 m apart;
  a host stands only for a minigame the walk has). Walking as the host, another takes her place (Kaho: Sayaka; Rurino: Hime;
  Kosuzu: Sayaka; Kozue has none, so walking as her nobody stands for the tea: the Places list still goes there). Each
  is a member of her own in her uniform and standing motion, built near her as the members are (keepMembers.ts, their
  builds counted together, one that didn't load tried again) and freed with her place, never one of the members met on
  the campus (the living campus and the minimap leave her be; a show's hiding of its performers hides her too);
  she faces where you come in and turns to you as you talk. Her lines are the Unity walk's, Japanese and English, with
  her EmotionData's expressions, unvoiced, in the message window: her three the first time in a walk (met once her
  last line shows), her one-line invitation after; the last line offers the minigame (Make tea, Help Kaho move in) or
  Not now. Out of a minigame she offered, you come back out in front of her, facing her (1.4 m, or the nearest open floor
  to it). Where they stand in the reference's rooms is ours (the Unity walk's were in its own rooms): out from a door
  towards the room's spawn, Kozue 2.8 m from the club room's door to the 2F hallway, Kaho 1.6 m from hers (door 23),
  then the nearest floor in a room level with that (within 0.1 m), 0.4 m clear (`Ground.openSpotNear`'s `level`: within a
  step, a chair's seat counted as floor), so each stands, and you come back out, clear of every door's reach. E goes to
  the nearest member with something to say (someone silent nearer doesn't hide a host). Checked in headless Chrome in
  both places, desktop and a phone held upright: E at the door with her in talking range goes through it, in front of
  her it talks; Start plays the minigame and Esc comes back out in front of her; the second talk is her invitation; as
  Kaho (the walk's default) Sayaka hosts the boxes. Tests: `node --experimental-strip-types --test
  src/campus/hosts.test.mjs src/campus/walkState.test.mjs`.
- **The lake** (`lake/lakePlace.ts`, `lake/lakeParts.ts`; the Unity walk's `LakePlace`; port plan item 32, 2026-12-31):
  the place the fishing and the rafting play on. The Unity walk built it from the 蓮を散歩 mirror's outdoor scene
  (`tools/make_lake.py` → `Local/lake.bin`, never on the web) and drew its meshes by their vertex colours under the
  site's day. Here it's the same reference's outdoor scene as the walk already serves it (`live/campus-mirror/campus/`,
  D2: a folder only the beta reads, so the lake is on the beta only, D5, and nothing new went up): every piece whose sphere
  touches the lake's region (make_lake.py's: x −310 to −95, z −265 to −40 in the reference's space), its copies of stage
  38's ground there (`campus_*`) too (the Unity walk left those to the campus round its lake; a minigame's scene here is
  its own), loaded by `ReferenceOutdoor.load`'s pick (referenceOutdoor.ts) and drawn with the reference's own
  programs in its day, without its shadow maps (`castShadows`' depth programs don't build for its `m121`, which defines
  `HAS_NORMAL` itself: #900): its water (its `m3` shader), streams, the lakeside's pier, its land, reed bank and pond
  garden, in
  the walk's space (referenceSpace.ts's shift); her feet on the pier by one ray down there (no floor built: she doesn't
  walk), and a build left before it's done stops its downloads (`CampusMinigame.abandon`). What's missing next to the Unity walk's: its trees (the reference
  viewer's instanced trees, index.json's `trees`, which the walk doesn't draw yet) and its sky (its program wants the
  viewer's cloud and streak pictures; behind the lake is the Unity walk's horizon colour, as there). The members are lit
  as the Unity walk lit them there: the reference's day sun (`dir`, 0.86/0.80/0.66) and its sky as the ambient, in the
  walk's own light space. The Unity walk's points on it come into the walk's space x mirrored, then shifted
  (`fromUnityLake`: the pier's end (185, −18.9, −104.5) is (−185, −20.18, −98.2)). Tests: `node
  --experimental-strip-types --test src/campus/minigames/lake/lake.test.mjs`.
- **Fishing** (`fishing/fishParty.ts`, `fishing/FishHud.tsx`; the Unity walk's `FishParty`, `FishHud`; port plan item 32,
  2026-12-31): from the lake's pier, the story's own fishing: the rod as Tsuzuri holds it with its line out, standing
  (`mot_00_04311`, `ppadv303` in her right hand at 103-ep17-part5's offsets); the bite's sound (`se_adv_loop_drown_0001`,
  looped while the bite lasts; a nibble plays it softly for 0.3 s and twitches the rod 5°) and Hime's snatch of the rod
  (`05270`, the rod in her left hand at 104-ep6-part4's turn 42); the catch's splash (`se_adv_waterrise_0001`), the fish
  on the line (`ppadv613_getfish` in her right hand), her look at it and holding it up (`05280`, then `05281` once the look
  has played). The rules are `FishRound`'s (borrowed: a row). As the Unity walk's (composed there): she stands at the
  pier's end facing out over the lake, and the camera is the walk's own behind her (14° down, 3.2 m from her head, 45°),
  drawn on the whole screen. The HUD: in the fight the line as the rhythm HUD's bar (the safe zone in the score
  gradient, the tension the white marker, the orange cap where it snaps) with the catch and the escape as the game's two
  rings, the bite as BITE! in the speech bubble, CAUGHT with the fish's kind or the loss (TOO SOON, TOO LATE, SNAPPED, GOT
  AWAY) in the judgements' place, the clock, CAUGHT n and Lv., and the result's CAUGHT and LEVEL. Reached from Rurino,
  the Places list or `campus.html?place=fishing`. Checked in headless Chrome: a round played by keys (Space at the bite,
  held while the line's tension was under the safe zone's middle): four fish in 60 s, combo and level rising, no page
  errors. Tests: `node --experimental-strip-types --test src/campus/minigames/fishing/fishing.test.mjs` (the staging).
- **Rafting** (`rafting/raftParty.ts`, `rafting/RaftHud.tsx`; the Unity walk's `RaftParty`, `RaftHud`; port plan item 32,
  2026-12-31): across the lake, the story's crossing (104-ep1-part8): the raft on her left foot and the wake from it
  (`ppadv328`, `ppadv337`, at Sayaka's offsets: the only raft the scene shows as an item), the branch she paddles with in
  her left hand (`ppadv329`; snapping into `ppadv331` with the wood's crack), her height over the water as the scene
  stands Kosuzu on the raft (0.465 m over its water prop, `ppadv339`, whose own mesh isn't used), the paddling loop
  (`mot_00_04320`), capsizing (`04321`) with the splash's sound into floating (`04330`, in the water, the raft gone) with
  the human-sized splash where she went in (turn 3's `ppadv346`, for 3 s) and surfacing with the rise's sound, the lunge at
  the finish (`04322`); each stroke plays the boat's sound at 0.8. The rules are `RaftRound`'s (borrowed: a row). As the
  Unity walk's (composed there): the course from just off the pier's end straight across (130 m, a lane 25 m either
  side), her feet 1.15 m under the water while she floats (her chest at the waterline), and the camera the walk's own
  behind the raft (16° down, 4.2 m from her head, 45°, turning after her at 90°/s). Both lake games' cameras pull in where
  a piece of the lake stands between them and her head (the walk's FollowCamera's cast, here one ray), and she's moved
  along the course without her cloth starting over (`CampusMember.standAt`). The HUD: TIME in the score's place, the
  metres left in the clock's, CAPSIZED n under the score, and right the stamina (its cyan gradient, Tired in orange below
  20%), the tilt (orange, its cap where it capsizes) and the branch's wear as the rhythm HUD's bars (`Bar`'s `fillFrom` and
  `fillTo`); the result is the crossing's time and its rank with CAPSIZED and BRANCH, or TIME UP with LEFT, CAPSIZED and
  the best, no rank; the best is the quickest crossing (hundredths of a second, `campus.rafting.best`). Reached from Kosuzu
  beside Rurino, the Places list or `campus.html?place=rafting`. Checked in headless Chrome: a crossing played by keys
  (strokes in turn, steering by the side, resting when tired; one run forcing same-side strokes to capsize, Space tapped
  fast to climb back on): across in 1:28.6 without capsizing, 1:52.5 with two, the branch worn to 20%; no page errors.
  Tests: `node --experimental-strip-types --test src/campus/minigames/rafting/rafting.test.mjs` (the staging).

## The HUD (`src/campus/hud/`; the three.js port's item 7, 2026-12-30)

`docs/campus-port.md` moves the Unity walk onto this page; item 7 is `CampusHud.cs`'s parts outside a
show, in `hud/CampusHud.tsx`. Every key is also a button, with the key first as a key cap (`hud/KeyCap.tsx`: School
Idol Stage's glossy button `ui_sukusute_btn_02_blue`, already served in `gacha/ui/` and nine-sliced 28/28/40/28 as 5.1.0
has it, the key in Noto Sans JP 800 standing in for Rodin EB; no caps on touch screens, which have no keys).

- **E, the prompt** (bottom right): what E does where she is, in its words (`walk.here()`, above; for now only "Talk to
  <name>"). The HUD's other keys come after the walk's moving and E (`CampusStage.hudKeys`), so only while nothing's
  open over the walk.
- **C, Characters** (top right, an icon alone under 375 px on touch screens): **Walk as**, The Buds' eight from the
  talks' data, her own tile ringed in her colour. A pick loads that member's talks (`npcs-<cid>.json`), builds her and
  puts her where you stood, facing your way (`CampusStage.walkAs`, as `CampusBootstrap.SwitchTo`); whoever you were is
  met on the campus again, and the link's `?as=` follows; the walk is held `switching` meanwhile. If she doesn't build
  you stay who you were, and the HUD says "Couldn't load <name>." for a few seconds. Open, it's the `menu` layer (C or
  Esc close it), so the walk under it stops.
- **K the clock, B the crowd, Q the overheard chat, door names**: drawn when given something to show (the schedule,
  the living campus's chats and the places' doors come with other items); B has the crowd since 2026-12-30 ("Shows"). Door names
  are `CampusHud.LateUpdate`'s: the nearest door, stair sign or host in view on each half of the screen within 10 m on
  the campus (8 m in a room; Unity compares 100 and 64 to the squared distance), 2.03 m over its floor, kept out of the
  screen's margins (`hud/doorNames.ts`, its tests `node --experimental-strip-types --test src/campus/hud/doorNames.test.mjs`).
  A place fills `CampusStage.signs`.
- **Loading and failure** in the middle of the screen: "Loading…" (`walk.loading`), and "Couldn't load the campus."
  with **Reload**.

Checked 2026-12-30 in headless Chrome at 1280 × 720 and with touch at 390 × 844 and 320 × 640: the prompt and E, two
door names put in for the check, C and its grid (W doesn't move her under it), Walk as Sayaka (Kaho met again, the link
`?as=3d_costume_1006103202`), E ignored while a slowed switch loads, a switch whose costume was refused ("Couldn't load
Ginko.", still Sayaka), E's talk hiding the prompt, a failed load's chip, nothing past a 320 px screen's edge.

## The message window (`Dialogue.tsx`; the port's item 8, 2026-12-30)

`CampusHud.cs`'s talk window on the reader's game look (`.game-subtitle-overlay`, its `--game-u` units of the story's
1920 × 1080 canvas, Expand), laid out as `BuildTalkWindow` lays it: a column across the foot over a shade (black 55%
up to nothing), 80 units over it and 34 under, 48 at the sides, 6 between; `[name]` 40, the line 52 with the game's −26
line spacing (`line-height` 1.188), the reader's English 28 in Poppins, at most 1500 wide; a foot 78 tall with
"2 / 5 · tap" (24) or, on the last line, the pills (66 tall, 26). The name stays over the line, as the Unity walk has
it (the game's window puts it under: approved 2026-12-22, a row in `docs/data-not-from-the-dump.md`). No minimum size for the text, as the
reader's game look (the user, 2026-12-29: 10.6 px on a 390 × 844 phone); the English, which the game hasn't (28
units would be 5.7 px there), and the hint are 12 px at least, and the pills keep the site's 44 px touch size.

- **Keys** come through the talk's layer (`walkState.ts`): Space, Enter or a tap for the next line; Esc ends it.
- **A host's offer** (`TalkOffer`; `CampusHud.Offer`, M10e): on her last line her Start pill (its words hers, e.g.
  "Raft across the lake") and **Not now**, in place of Read this scene and Bye. Enter or E take it, Esc or Not now
  don't; Space only reads on (held, it reads through), so it never starts anything, not even on a focused pill. The E
  that opened the talk can't be its Start (Unity's `shownFrame` guard): its keydown is handled before the window is up
  to take keys. Start ends the talk, then does what she offered. `CampusStage.offerFor` says what a member offers; nobody does until the hosts come (the port's item 31).

Checked 2026-12-30 in headless Chrome at 1280 × 720 and with touch at 390 × 844: a story talk with Ginko read through
with Space to Read this scene and Bye, Esc giving the walk its keys back; an offer put on her for the check, Space to
her last line not taking it and E taking it once; a one-line host's talk not taken by the E that opened it, then
taken by the next E; the phone's pills 44 px tall.

## Talk extras: tears, blush, standing (`talkTears.ts`, `standing.ts`; the port's item 9, 2026-12-30)

The rest of the Unity walk's `TalkStaging.cs` for talks with you (hasu-campus #128 and #127):

- **Tears** (`StoryTears`, the reader's port of the game's TearsHandler): whoever in the talk cries (a cue's `tr` with a
  store level, or a `tr` command) gets her `3d_tears_<cid>` prefab as the talk starts, on her body (its Spine_03, Neck
  and Head following hers), told her expressions and blinks by her story face. The talk's first line puts its levels on
  at once (restarted, as the reader's jump); later lines and their commands change them as the game's would. When the
  talk ends her tears stop (`stopCry`: the holds fade over 0.5 s, the flows run out) and the prefab goes 10 s later
  (the Unity walk's `TearsLinger`, the most it waits for them to run out). The members' chats won't cry (part two).
- **Blush** (`FaceFlush`, the game's FlushingController): each line's `bl` and `[顔紅潮操作]` commands animate
  `_SecondaryColor.a` on the face, which the game's own shaders don't draw, so nothing shows, as in the game; back to
  the material's own when the talk ends.
- **Seated, walking, running and lying motions aren't played** (`standing.ts`, its words in `standingWords.ts` and
  `standing.test.mjs`): a cued motion the game's motion list (`3d/metadata/motions.json`, fetched as the walk comes up,
  49 kB compressed) describes as seated, walking, running or lying. On the walk everyone stands, and a seated motion sat
  her on air. She stays in the motion she's in, or standing; her expression, voice, blush and tears go on. Until the
  list is in, every motion plays (as the Unity walk without its file). 732 of the list's 2,522 motions; in the site's
  talk files (2026-12-30) 1,361 of the 7,488 cued motions, in 397 of 1,530 talks.
  The words were the Unity walk's (着座, 歩, 走, 座る, 寝, 720 motions) until the user's change on 2026-12-30, for
  hasu-campus too: they missed 体育座り, 女の子座り and 座席に座って, and left out 25 gestures with a step (一歩近づいて抱き着く,
  一歩踏み出す…). Now seated is 着座, 座る, 座り, 座ったまま or に座って (not 座っている人に…, where someone else sits), walking 歩
  but not 一歩 or 二歩 (she stays standing, though 一歩後ろ待機 and the like leave her a step off her spot until the next
  motion), running 走 or 駆け, lying 寝, 仰向け or うつぶせ (none of the last three's new words is cued in today's talks).
  Then (hasu-campus #208, the user's OK 2026-12-30) falling or lying down, 倒れ込, 倒れこ (ゴールして倒れこむ), 倒れる,
  ゴロゴロ and 膝枕 (her head on someone's lap), and seated with something on her lap, 膝上: seven more motions (50330, 50331, 07220, 50305, 50231, 22420, 22523),
  none cued in today's talks. 膝に手を当ててかがむ (a crouch) and 机に倒れた人を心配する (someone else fell) still play.
  Then (the user, 2026-12-30) falls, 転倒, 転ぶ and 転ん (04321 twice, 07132, 50240, 07110–07112; not
  バランスを崩して転びそうになる, she only nearly falls), spread-eagle on the floor, 大の字 and 上半身を起こ (50232–50234),
  seated against the next one, 肩に頭を乗せ (07450), and kneeling, 膝立ち and 膝をつ (04441, 06830): thirteen more, none cued
  today. Kosuzu's 小鈴アイドルステップから転ぶ (90180, 90181, cued once each) plays anyway, by its ids (`PLAYED_ANYWAY`), as
  Sayaka's さやかアイドルステップから支える catches her in the same talk (the user: both play).

Both composed, approved for the Unity walk and the browser alike (rows in `docs/data-not-from-the-dump.md`), and the
members' chats left out the same way (below).

## The members' staged chats (`talkStaging.ts`, `chatVoice.ts`, `voiceData.ts`; the port's item 9, part two, 2026-12-30)

The Unity walk's `TalkStaging.BeginChat` / `ChatAt` / `ChatHolding` / `HearChat` / `EndChat` and `CampusLiving`'s
`UpdateChatStaging` and `LineSeconds` (hasu-campus #127): the members' own chats (the living campus, above) played as the
talks with you play their lines. `talkStaging.ts` has one `Stage` for a talk or a chat, as Unity's has; `living.ts` says
when (its `ChatStager`, which the stage gives it).

- **Staged near you**: a chat is staged (its motions loaded, both members' cues played, their story faces on) while its
  middle is within the near level of detail of you (`nearLod`: 18 m, 12 m on phones) and let go 1.5 m past it; further
  off both stand, as before. Staged partway through a line it picks the line up there: a motion that started on the line
  from that far in, one under way from its `t` plus that, its commands so far at once (a voiceless flap for what's left
  of it). A motion a quarter of a second late or less plays from its start (a seek skips a playType 0 motion's wait for
  the old one's `@o`, and its sounds: storyMotion.ts). No tears or blush in chats (the Unity walk's).
- **Its clock** is the living campus's (`chat.timer`, given to the stage each frame): a staged chat's waits at a line's
  start while its motions and, heard, its voice load, 5 s at most (`CHAT_HOLD_LIMIT_S`); once begun, a command's motion
  still loading doesn't hold it.
- **Its pace** (`lineSeconds`): the line's voice (its part of a shared recording), then 0.8 s (App.tsx's
  `autoPlayDelaySec`), or none where the next line goes on in the same recording; never before its last command has run;
  3.2 s where the voice's length isn't known. The lengths come from the voices' own files, their first 4 kB fetched (a
  range request) as a chat starts: a WebM's Duration and TimecodeScale (`webmSeconds`; ffmpeg writes its Info within
  the first 300 bytes; it matched ffprobe on 41 voices across the local store), as `CampusVoice.Seconds` reads an Ogg's
  last granule; a heard chat's decoded clip gives its length too. Until a length is in, the line's is 3.2 s, worked out
  again each frame.
- **Heard**: only the chat whose overheard chip shows (the nearest within 10 m, on the walk), as loud as 1 − your
  distance from the pair's middle / 10 m; the others silent (their voices aren't fetched for decoding), mouths still.
  Its voices are decoded on the mixer's context once it's heard (`loadVoiceClip`) and play on their own source
  (`ChatVoice`: a buffer source, its gain, a `PannerNode` at the speaker's head with no roll-off of its own) into the
  mixer's voice gain (`AudioMixer.voiceBus`), so the user's voice volume and mute apply; the listener is the camera.
  The speaker's mouth flaps while her voice is audible: the reader's gate (the RMS of the last 1024 samples as
  (dB + 48) / 30, over 0.08: `voiceLevel`) read from the decoded clip at the chat's own clock, as `CampusVoice.Level` does,
  rather than from the analyser, which is the talk's. A talk with you silences them (the chip goes).
- **Off the campus's clock** (a list, a show, a room, a minigame) the staged chats wait where they are, their voices
  stopped, and go on from where their clock is.
- **Closing to the story's gap** (#164's, the Unity walk's `CampusLiving.BeginApproach` / `Approach`; composed, a row):
  before a chat's first line, where the two stand more than 0.15 m (or her walk's stopping distance) farther apart than
  the story first stands them (each one's first pose in the exchange's shots, `storyGap`; at least 0.5 m), the one who
  was walking as they met (both or neither: the second) walks on toward the other till that gap, the other turned to
  her. Nothing is said, overheard or staged till she stands there; at most 4 s, or 1 s getting no nearer, before it
  starts where she is. So watching it through the story's cameras (Q, to come) needn't slide one of them metres to her
  story place. Checked 2026-12-30 in headless Chrome at Morning by the school front: Ceras closed 1.27–1.54 m to Kosuzu
  and Hime 1.62 m to Rurino, each to the story's 0.60 m in 2.6–2.9 s, then the chat staged from its first line.
- **Talked to mid-chat**, its staging ends before the talk's begins (`living.startTalk`, from `setTalking`), so the
  talk takes her from standing and her live face going back.
- Checked 2026-12-30 in headless Chrome (a `VITE_BETA=1` dev server on the local store), at Morning by the school front:
  Kosuzu and Ceras met for a 4-line exchange the story has there, staged from its first line 1.0 s in, both in their
  story motions with their faces (Kosuzu `mot_00_06711`, then `mot_00_00010` and `mot_00_00700`; Ceras `mot_00_01680`,
  then `mot_00_00050`), lines of 4.8, 3.1 and 6.2 s by their voices; walking Kaho in from 9.5 m to 2.5 m, the heard
  volume went from 0.05 to 0.75, each line's voice from its speaker, and the recorded voice bus about 23 dB louder
  (−50 to −27 dB). `living.test.mjs` covers the pace, the staging by distance, the hold, the heard volume and a talk
  ending it; `chatVoice.test.mjs` the WebM length and the gate.

## Talks through the story's cameras (`talkCamera.ts`, `occluders.ts`; the port's item 33, part one, 2026-12-30)

The Unity walk's `TalkCamera` (hasu-campus M13, #15, #164) for talks with you: the follow camera blends into each line's
story camera (the line's `line_shot`, its 7th field: `CampusShot` in `npcs.ts`; every line of every talk file has one) and
back to the follow camera after Bye. The camera's cuts, moves, turns and zooms are the game's: `StoryCamera` (TalkCamera's
`Story`) plays a shot as its message appears, then its commands with DOTween's eases (Linear where the command's easing
is 1, else OutQuad), a move the game seeks into from where it began, and the characters' turns (キャラ向き変更).

- **Placed on the campus by one rigid transform**: her first story pose onto where she stands, turned about y so the
  story's line from her to you points where you came from; where a line's camera at that turn wouldn't see a framed one
  of you (something solid between it and her head on the walk's ground, or within its 0.3 m near clip; or one of the
  occluders over her face) or your story place isn't floor beside her with nothing between you, the nearest of 15° steps
  that clears every line (else the one that clears most). Where she's never shown, the talk is placed on you; where
  neither of you is, or a line has no shot (a minigame host's lines), the walk's talk view plays.
- **You step to your story place** over the 1 s blend in (`CampusMember.standAt`: moved without starting her cloth over),
  turning to your story facing; where the story doesn't show you, to a spot 1.1 m from her outside every shot, nearest
  where you were. Positions stay where the talk's first line puts them; turns play in place. While the story's cameras
  hold the talk, she isn't turned to you by the living campus (`storyCamerasHold`).
- **The blends**: 1 s, smoothstep, swinging round the point between your heads (`arc`), the rotation by Unity's Slerp
  (`subBoneController.ts`), the FOV even in tan(FOV/2); Bye blends back to the follow camera behind you, facing her.
- **The follow camera and the leaves** (#850, 2026-12-30): the walk's own follow camera pulls in front of the cherry
  trees' crowns and the story ground's trees too (`CampusStage.foliage`: their occluders, a ray from her head to the
  camera, 0.15 m short as for the ground), not only the walk's ground: after a talk or a watch under the trees by the gate
  it had ended inside a crown, the picture all pink. Not stage 38's see-through set: it would hop in and out under the
  gate's light strings. The Unity walk's FollowCamera casts against colliders only (its trees have none). Checked in
  headless Chrome on the Ginko talk by the gate: the blend back ends in front of the crown, Kaho in view.
  - **The reference's trees too, and none too near her head** (#927, #1025, 2027-01-01): since #857 the campus draws
    the reference's own trees (`referenceFlora.ts`), which weren't among the occluders, so the camera stood in or behind
    their trunks and crowns (out of the fishing game by the lake, two trunks filling the picture). The reference's viewer
    has no follow camera (its camera is first person, at the eye), so this is the walk's own. And an occluder any of the
    five rays meets less than 0.4 m from her head (the 0.25 m nearest plus the 0.15 m short) is left, as the talk
    camera's `pullIn` leaves one too near her face: trees have no collider here, as in the Unity walk (the gate's cherry
    trees are one mesh, trunk and blossom, in a material that isn't `Wood`, so `unwalked` leaves the trunk out too), and
    with her against or in a trunk the pull-in had put the camera in it, the picture one flat orange. Checked in headless
    Chrome on 40 spots 1.2 to 5 m from a tree round the gate avenue and 40 round the 2nd music hall, four turns each (320
    views): pulled in front of a reference tree in 29, at the 0.25 m nearest (in a tree) in 1 against 14 before, further
    out in 13 (a tree at her head left); the lake's and The Buds' stage's cases as the issue
    saw them (the camera in front of the trunks; at (7.1, −1.26, 16.4), her head 0.13 m from a cherry trunk, under its
    crown instead of inside the trunk). During a song there nothing stood between her head and the camera: the trunk
    hiding the stage (stage 38's, the reference stepped aside) stands beside her, and the show's own views are the song's.
- **Occluders** (`occluders.ts`, the Unity walk's `CampusOccluders`): what the walk's ground leaves out that's drawn,
  seen by the story's cameras alone: stage 38's additive and see-through meshes (the light strings, glows; taken as the
  venue comes in, before it batches them), the story ground's leaves (`CampusStoryGround.occluders`: `unwalked` but not
  the skies), the cherry trees as they stand (`CampusBlossom.occluders`, a BatchedMesh's visible instances) and the
  reference's trees while its campus stands (`ReferenceOutdoor.treeOccluders`: the detailed model of each that has one,
  what's drawn within 30 m; each model's BVH built once in its own space, its numbers kept from before they went to the
  GPU, and each tree near the question brought into it by its placement: 0.02 to 0.07 ms a `before` and 1 to 4 µs a ray
  among the gate's trees on an M5 Max, so no tree is built again as she walks). Over a
  face, a ball of 0.12 m swept along the cone to the camera, as Unity's `Before` does (the gate's light strings are
  ribbons 7.6 cm wide that a ray to the face's middle slips past), each of its 8 pieces first tested by one ball round all
  of it. Stage 38's are as it loads, as the Unity walk's are one set per place: a see-through piece hidden
  later (under the story ground's sets, by the hour) still counts, which can only turn a talk further than it needed.
- **In Unity's space**: the story's shots are in it, and the module reckons as TalkCamera does; the walk's space is
  glTF's (x negated), converted at the stage's edge (`toUnity`, `cameraToThree`: a Unity camera looks down its +z, three's
  down its −z). Unity's rotations are three's YXZ Euler, number for number.
- **The depth of field** (part two): the story's (its `d` and depth-of-field commands, `StoryCamera`), drawn by the
  reader's `StoryDof` (URP's Bokeh pass) after the bloom: the frame goes into a target of its own (`LiveSetting.render`'s
  `into`; the bloom's scene pass keeps its depth then, `InspixBloom.useDepth`, a depth-stencil texture as StoryPost's: the
  toon materials use the stencil, and without it the multisampled depth didn't resolve, the frame black) and the blur over
  it onto the canvas. It fades
  with the blends as Unity's volume does: the story's values from URP's DepthOfField defaults (10 m, 50 mm, f/5.6) by its
  weight. The message window is the page's, over the canvas, so never blurred (in the game a canvas of its own). The
  frame's target goes when the talk camera lets go; the blur stays, its programs compiled (as the reader keeps it).
- **The pull-in** (part two, `pullIn`, composed: a row): where something still stands between the camera and a framed
  head (the walk's ground, another member's body, 1.5 m by 0.25 m as the Unity walk's CharacterController, or over the
  face an occluder far enough from it), the camera comes in front of it, 0.15 m short, along the line to her head, its
  FOV widened to keep her the size the story framed her.
- **Watch** (part three, #164's; `TalkCamera.watch`, `CampusStage.toggleWatch`; composed: rows): while a members' chat's
  overheard chip shows, **Q** or a tap on the chip (which names the key) blends the camera into the chat's story shots from
  the line it's on, placed as a talk with you is: the one of the two nearer you holds her place, the other steps to her
  story place over the blend (the closing walk, `living.ts`, has already brought them to the story's gap). Its lines move
  on with the chat's own clock (the reader's auto mode), its voice at full loudness, and it stays staged however far you
  are. You aren't in its story: the turn is the nearest that clears every line and keeps you out of every shot, else you
  step to the nearest spot within 4 m (rings 0.5 m apart, in a ring the one farthest from them) that's floor you can walk
  to, outside every shot, clear of them and of the way there. Q again or Esc blends back with you stepping back to where
  you stood; a list, the map, a place loading or leaving the campus blends back; walking blends back at once, where you
  are; its end blends back. The chip's Q is the HUD's (`CampusHud`: Q again now stops it too, as Esc does).
- Checked 2026-12-30 in headless Chrome at Morning by the school front, Kaho 4 m from Rurino and Hime's 4-line exchange:
  Q at its first line, Rurino held her place, Hime 0.31 m to her story place, turned 1° to keep you out of every shot, all
  4 lines clear; heard at full loudness, its lines on its own clock; Q again blended back (#850's tree crown at the end). The follow camera after a talk can end up inside the cherry trees, which its own pull-in doesn't see
  (#850).
- Checked 2026-12-30 in headless Chrome (a `VITE_BETA=1` dev server on the local store), Kaho talking to Ginko by the
  gate in April (105-ep9-part8, lines 9 and 10): the first turn's first shot stood in a cherry tree's crown, so the talk
  turned to 110° (you 2.34 m to your place), both lines clear; each line's framing matched the reader's at the same line
  (Kaho over Ginko's shoulder, then Ginko close with Kaho's hair at the edge). `talkCamera.test.mjs` covers Unity's
  Euler and the camera's conversion, the transform and the turn (a wall, an occluder), the story camera's moves, seeks,
  eases, zooms and turns, the blends, your place on and off the story, the pull-in and the depth of field's fade;
  `occluders.test.mjs` the swept face and batches; Watch: who holds, the other's step, you out of shot, the chat's clock,
  its end and the step back, walking off (`talkCamera.test.mjs`), the watched chat staged, heard and turned by the camera
  (`living.test.mjs`). Part two, the same talk: both lines with the reader's soft
  background and sharp faces; `scripts/smoke.mjs` (the live's bloom) unchanged.

## Shows (`performance.ts`, `shows.ts`, `hud/ConcertBar.tsx`; the port's items 10–14, since 2026-12-30)

The site's concerts watched where they stand on the walk, ported from the Unity walk's `PerformanceSession`,
`PerformanceShow` and `PerformanceVenues` (item 12) and its HUD's concert bar. `performance.ts` has no three.js or DOM
(`performance.test.mjs` ports hasu-campus's `CampusPerformanceSessionTest` against a fake show and walk);
`CampusShows` (`shows.ts`) runs it on the stage.

- **Venues** register on `CampusShows.session.venues`: a place, a reach (where she must stand) and its shows. E (the
  walk's `perform` act, after `talk`) starts a venue's show, or a picker first where it has several shows or the show
  several songs. The Buds' stage is the first venue (item 13).
- **The picker** (`hud/ShowPicker.tsx`, 2026-12-31, the user's pick of two mockups): a grid of the game's song jackets
  (`live/jacket/<JacketId>.webp`, the JacketId from `public/data/song_jackets.json` by the song's timeline, the table the
  front page's setlists are built from: `songJackets()` in `liveShow.ts`), numbered, the title, Japanese title and length
  under each; 3 across on a phone, 4 from 640 px. A song the table has no jacket for (the overtures, 竜胆祭's dance battle:
  9 of the 72 songs at the two halls and The Buds' stage) shows its title on the tile, as the front page does. A hall's
  concerts show as their songs' jackets, four in a square (their first where they have fewer), with the date and the count
  of songs; the 2023 concerts have no archive picture, so the jackets stand for every concert. The show's date and the
  songs' note (the same for all of a show's songs) are said once under the heading. Arrows or WASD move the highlight (a
  line of the grid up and down), Enter picks, Esc or Close closes (`CampusShows.bindPickerKeys` under the `menu` layer); a
  click or tap picks.
- **The walk locked and given back**: the session saves the walk (her place and facing, the follow camera's angle and
  distance, the camera's pose and lens) and holds it busy (`performing`: no talks or Walk as meanwhile); the show's
  performers' walking copies are hidden (`CampusStage.hideMembers`); the venue's crowd stays as the walk's toggle has
  it (off by default; the show's Crowd button, below). Leaving (the song's end, Leave, a failure) puts it back: the camera
  and lens always, her place only if she walked in the crowd. A failure's words show for 4 s.
- **Walking in the crowd**: a walkable show starts with her walking among the crowd (the follow camera and her steps,
  the joystick on touch screens); G (or the bar's button) goes to the show's camera and back. The show's own views
  cycle with V; there a drag turns the view and the wheel zooms, within the show's limits (`onViewInput`).
- **Keys**: a show has the walk's `show` layer: Esc asks "Leave the performance?" (Enter or Leave go; Esc, Stay or a
  tap round it play on), L the show's songs, B the crowd, R Replay, N Next song, V, G; while she walks in the crowd the movement keys go on to the walk.
- **The bar** (`ConcertBar`): the song's title, subtitle, clock and progress and its note chip at the top left, the
  buttons on the right (each with its key cap, none on touch screens); "Getting ready…" (or the show's own words) in the
  middle while it prepares. The walk's HUD and minimap are hidden meanwhile. **Songs** (L, where the show has more than
  one) opens the show's songs in the picker, the one playing marked; the one picked plays from its start without leaving
  the show (the user, 2026-12-30). **Crowd** (B, where the show has a crowd) switches the venue's crowd: the walk's own
  toggle, so it stays as left after the show (just "Crowd" on touch screens, its colour saying on or off).

- **The Buds after Snowmelt** (`liveShow.ts`, item 13; the Unity walk's `LiveShow` and `BudsShow`): fes-20251228's six
  songs (the index's song timelines: the English title, or the label's first word, "Overture"; under it the Japanese
  title, the concert and its date), started with **Start performance** (the Unity walk's words) from the gate road's
  front block of the crowd (`3d_stage_38_audience.json`'s area 0: its seats' footprint with their axis offsets and
  0.5 m round, within 2 m of their height; the blocks further down the road don't start it). The members are the
  recording's (`LiveCast`, liveCast.ts, item 11), each costume loaded once a show and freed when it's left; a song's
  performers (everyone the recording has on stage at any moment of it) have their walking copies hidden. Each song
  plays to its stretch of the concert's `audio.m4a` (the choreo viewer's `PlaybackClock`, the audio the clock: started
  in the tap or key that picked the song, held while the show prepares, then from the song's start). The campus's own
  venue plays the song's timeline in place (item 10: the moving lights, screens, effects, timeline props and crowd, on
  the show's clock, `CampusStage.showTime`); the views are On air (the broadcast's switcher, `camera.json`), Song camera
  (the song's own cameras, exported for this 2026-12-30: docs/live-viewer.md, "Timeline cameras"), then Arena and Stand
  (`stageCameras.json` 38: a drag within `rotateAngleLimit`, the wheel or a pinch within `fovRange`, kept where left).
  She stays one of the crowd as herself, even in a song her recorded self sings (the user, 2026-12-25).
- **The crowd on the road in from the gate** (item 14; the Unity walk's `CampusCrowd`): stage 38's own crowd
  (`3d_stage_38_audience.json`, audience.ts, the venue's `crowd` part), off by default; B or the HUD's pill (just
  "Crowd" on touch screens, its colour saying on or off, the Characters button an icon there, so the row fits beside the
  minimap at 390 px) shows it while walking, and the concert bar's Crowd during a show. Shows keep it off by default
  too (the user, 2026-12-30; until then a show turned it on on a computer, the Unity walk's
  `Visible = UserEnabled || (PerformanceActive && !IsMobile)`, 2026-12-24). She walks through it. It loads the first time it shows, and then stays loaded (hidden) for
  the visit. Outside a show it plays The Buds' house-lights stretch before the show (`kyakuden_2512` from the walk's 0 s, looped
  over 600 s), so it moves as it waits. Checked
  2026-12-30 in headless Chrome on a computer and at 390 × 844: off at the start, on with B (or the pill), off again; a
  show on a phone with the toggle off left it hidden.
- **Her light during a show**: the songs' lighting reaches only the cast. Its avatar tracks write the materials of the
  members a track names (the cast's rigs, `applyAvatarTrack`), and nothing in it writes the toon shaders' shared light
  (`toonGlobals`), so she keeps the walk's (ChLight, the "unshaded" preset). Checked 2026-12-30 at 26 s into Vital Sign:
  the shared light and her materials' `_KeyLightColor`, `_OverrideMainLightColor`, `_MainLightIntensity` and
  `_MainLightOffset` were as before the show, and after it.

Checked The Buds in headless Chrome (2026-12-30, the local store, a computer and 390 × 844 on a touch screen): the
prompt in the front block, the picker, Vital Sign walking in the crowd 26 s in, On air, Song camera, Arena and Stand,
and the walk given back (the venue's show parts off, the cast freed). Headless Chrome here doesn't advance audio, so
the check's harness ran the song's clock without sound (`PlaybackClock.playSilently`) once it had waited 5 s.

Checked the session in headless Chrome (2026-12-30) with a test show injected from devtools (two songs, Arena and Stand
views, walkable): the prompt, the picker, the bar walking in the crowd, the show's camera after G, Stand after V, Leave's
question, and the walk given back with the camera and lens as they were (to 1 mm and the same 45°), on a computer and
at 390 × 844 on a touch screen.

### Hall concerts (`halls.ts`, `hallConcerts.ts`; the port's item 23, since 2026-12-30)

The Unity walk's `HallConcerts` and `CampusBootstrap`'s `StartInHallVersion` / `BeginInVersion` / `VersionBack`. The halls
she walks into are the reference's rooms (D1), but their concerts were held on the game's concert stages, one version of
the hall each (the index's `stage`). So a song picked loads the concert's own stage in the room's stead
(`CampusStage.enterConcertStage`: the room freed, a `LiveVenue` made on the concert's index), the session begins there,
and when the song's over (its end, Leave, a failure) the room comes back once the walk is free (`leaveConcertStage`),
she where she stands. The Unity walk reloads its hall in a concert's version the same way when the concert was held in
another one (D7, the user's decision of 2026-12-25 on hasu-campus #85); here it happens for every concert, since the
walk's hall is none of the game's versions. While it loads the walk is held `moving` (the loading chip); the song's audio
is started in the tap or key that picked it (`LiveShow.primeTrack`), so a phone plays it once the stage is in.

- **One space**: the reference's halls are the game's own geometry (measured 2026-12-30; the 1st hall's in `halls.test.mjs`).
  `music_hall_2` is stage 26's space exactly (the organ's bounds match to the centimetre), `music_hall_2_bgp` stage 39's
  (the neon logo's). `music_hall` (and its autumn and lights versions) is the story's hall set `Sc_bg002_Hall01`, stage 01's
  hall 0.900 m further along z (its curtain at −7.7652 to 1.6094 against −8.6654 to 0.7094), so she moves 0.9 m back
  onto a 1st-hall concert's stage and forward again after (`Hall.shift`).
- **Its venue** registers with the place (`HallConcerts.keep`, each frame: its concerts' indexes fetched once a page, a
  hall whose concerts don't load tried again 30 s on), its concerts in date order, each only on a stage its hall has. The
  picker's title is the hall's name; each concert's line its title, then its date and the version it was held in
  (`STAGE_NAMES`, the Unity walk's `CampusPlaces` names from livelocations).
- **A concert's stage** (`concertParts`): its own particles (`venueFx`) and time-driven objects (`timed`); its song
  lighting only where its timelines are in the bundles (`Hall.lit`; with a song the moving lights, screens, effects and
  timeline props come on, `LiveShow`); the crowd as the walk shows it. A concert without them (`lit: false`) keeps the
  stage's own materials, offers no song cameras, and its songs carry the chip "No song lighting or crowd tracks in the
  data"; a song over a recording's gap shows "No recording here" meanwhile (the Unity walk's `NoteAt`).
- **The 1st music hall** (M17d): 103期10月度Fes×LIVE 第1部 (fes-20231030) on 19, 第2部 (fes-20231030-2) on 18, 103期12月度
  (fes-20231228) on 22, 103期2月度 (fes-20240229) on 25; none has song lighting or crowd tracks. **Start performance** is
  on the hall's floor where its stages' own audience figures (`audience_001_Lod3_OneAnimator`) stand, from the stage's
  edge to the Stand camera (`HallConcerts.FiguresReach`: the 205 of 436 in front of z 15.823, 0.5 m round, at their
  mean height): x −9.161 to 10.334, z 4.823 to 16.298 at y −1.484 in the stages' space, the same in 01, 18, 19, 22 and 25,
  fixed in `halls.ts` (the reference's room has no figures; the test measures it again from the local store), and 0.9 m
  on in the room. The stage GLBs keep the figures' nodes but only their penlights, not their bodies, so the figures the
  Unity walk leaves standing round her (D10) don't show here (#818).
- **The 2nd music hall** (M17c): 103期3月度 (fes-20240328), AUTUMN LINKED CARNIVAL 第1部 and 第2部 (fes-20241028, -2) and
  蓮華祭 (fes-20250330) on 26, 105期OPENING！ (fes-20250430) on 33, 撫子祭 (fes-20250629) on 35, 竜胆祭 (fes-20251031) on 37,
  Bloom Garden Party (fes-20260330) on 39. 竜胆祭 and Bloom Garden Party have their songs' timelines in the bundles: their
  own lighting, moving lights, screens, effects and timeline props, On air first, then the song cameras. Stage 39's 24
  laser fans stay dark in Bloom Garden Party, as in the game: every one of its cues sets their dimmer to 0 (3,010 cue
  entries, no effects or laser material tracks; 竜胆祭 lights stage 37's 135 times). Its `dmx.json` labels them `other`
  (an older export), which `dmx.ts` skips; a re-export with today's exporter labels them lasers
  and draws the same frames (checked 2026-12-30 at 17 moments, pixel for pixel), so it isn't uploaded (#823). The
  other six keep the stage's materials. **Start performance** is on the crowd's front block (`3d_stage_26_audience.json`'s
  area 0, its seats' footprint with their axis offsets and 0.5 m round: x −10.523 to 10.571, z 4.239 to 12.566, the same
  in all five versions' layouts), in either of the reference's rooms (the switch's Bloom Garden Party dressing or not:
  both are their stage's space, no shift). The hall's crowd shows while a song plays with the toggle on (the bar's
  Crowd, off by default). It plays only what the dump gives (`VenueHost.crowdFromDumpOnly`, as the Unity
  walk does: the user, 2026-12-25): the concert's own tracks and the operator's reactions over them, else the hall's own
  penlight colours; the exports' stand-ins (timelines copied from another live: 撫子祭's ten and ALC 第2部's three, all
  of theirs; penlights from the roster or a unit's singers; the stand-in clip over a reaction) are left out
  (`dumpOnlyAudience`), so only 竜胆祭's and Bloom Garden Party's crowds play tracks. The choreo viewer keeps them.
- **The off-campus venues** (M17e): each is the game's own stage, a place of its own (track E's, from the Places list,
  arriving at the Unity walk's spot behind the audience), so a song swaps the place's still stage for the concert's (no
  shift). Kanazawa Castle Park (21) 103期11月度 (fes-20231129), the prefectural library (23) 103期1月度 (fes-20240131), Mt.
  Utatsu (04) 104期OPENING！ (fes-20240429), Kanazawa Station east plaza (02) TWINKLE STAR FESTIVAL!! (fes-20240731), the
  dome (30) the play-off and its exhibition (fes-20250126, -2), Tokumitsu beach (36) A Day in Summer Light
  (fes-20250829); none has song lighting in the data (the dome's chip also says screens: its LED screens rebuilt from the
  broadcast are left out, D5). The four without a crowd layout start from the floor where the stage's own figures stand
  (`Mob001…`, read from the still stage as loaded: `CampusStage.figurePositions`, `figuresReach`), the dome from its
  crowd's centre block on the arena floor (area 2, `Arena_A3`: its area 0 is a side block lower down), the beach from its
  front block (area 0). The dome's and the beach's crowds show (with the toggle on) in their own colours: the dome's
  defaults are black and dark blue in all 16 areas, so in its own colours it hardly shows. Measured from the local
  store (`halls.test.mjs`): each reach lies across the centre line between the stage's front (z 0) and her arrival
  spot, within 2 m of its floor, so she walks on into it. A concert's line in the picker gives its date and the version
  it was held in, the version left out where it's the picker's own title (a venue, the undecorated 2nd hall).

Checked 2026-12-30 in headless Chrome (a `VITE_BETA=1` dev server on the local store, with the reference's backup as
`live/campus-mirror/`, which the bucket doesn't have yet): in the 1st hall at (0, 12) "Start performance", the picker's
four concerts with their versions, Runway (fes-20231030) on stage 19 a second after the pick, walking in the crowd and on
the Arena and Stand cameras (the Arena view as the choreo viewer draws it at 76.3 s), and on Leave the room back with
her at (0, 12), the venue in reach again. The 2nd hall the same way from (0, 8) in its Bloom Garden Party dressing:
EdelinieN on 39 (On air, Song camera), 竜胆祭's Dream Believers on 37, and 3月度's Overture on 26 (Arena; it has no crowd tracks of
its own, so its crowd stood in the hall's colours: no derived penlights, no stand-in clip), each leaving the room back
with her at (0, 8). Each venue from inside its reach: the castle park at (0, 12), the library (0, 8), Mt. Utatsu and the
station plaza (0, 12), the dome's exhibition (KEY of Like!) at (0, 30), the beach at (0, 8); each concert on its stage
1–2 s after the pick (the local store), the still stage back after it with her where she stood.

## Side lists: the wardrobe, the month, the time of day (`lists/`; the port's item 25, 2026-12-30)

The Unity walk's `CampusMenu` as one component, `lists/CampusList.tsx`: a panel on the right leaving her in view (on a
phone the lower part of the screen, across it), its items cards where they have pictures and rows where they don't.
Open, it's the walk's `menu` layer: the arrows or WASD move the highlight (a card, or a line of three cards up and down;
a row), Enter picks, Esc or Close closes, and the highlight is kept scrolled into view. The highlighted card is ringed in
white and the one that's on in the accent; the highlighted row is in the game's gradient, the one that's on ringed in
white. The cards are the character viewer's own (`characters/OutfitCard.tsx`, shared since #782: the thumbnail, a tick,
"Hair 2" on a hairstyle that isn't her usual one, the names).

- **The wardrobe** (F, or the Wardrobe button; `lists/wardrobe.ts`, Unity's `ShowWardrobe`): every outfit of hers the
  site can build (the catalog's `exported`), series then hairstyle, named as the viewer names them; a pick puts it on her
  where she stands (`CampusStage.wear`, the walk held "switching"), the link's `?as=` follows, and the list stays open
  on the outfit she's in now. It opens in her own room only, as Unity's (`CampusRooms`; since item 22: F and the button
  there, and E by her wardrobe, "The game's places" above).
- **The month** (T, or Places' Season / Date button; `season.ts`, Unity's `CampusSeason` and `CampusDaylight.DressingOf`,
  its months places.ts's `Season`; `lists/pickers.ts`): April (the start, since 2026-12-30: the user;
  December before), June, October, Halloween, December, February, March, each with what it shows, and the Bloom Garden Party switch under them (on at the start); not changed while the
  walk is busy. `CampusStage.calendar` holds it, for the halls' versions (places.ts `hallStage`, the hall concerts: item
  23) and the day's dressing (item 29: `dressingOf`, read each frame since 2026-12-30: "By day and through the year");
  Places' picture shows it the next time it opens.
- **The time of day** (K, or the HUD's clock chip; `clockItems`, Unity's `ShowClock`): auto cycle, a slot pinned
  (Morning, Lunch, After school, Night), pause or resume; each pick closes it. It reads the `ClockModel` on `CampusStage.clock`: the school
  day's schedule (item 4, `schedule.ts`).

Tests: `node --experimental-strip-types --test src/campus/season.test.mjs` (the months' notes, nights and dressing, both
lists' items and picks; the halls' stages by month are places.test.mjs's).

## Places, the map (`places/`; the port's item 24, part 1, 2026-12-30)

The Unity walk's `CampusAtlas` (Places as an MMO's world map), on track E's place table (`places.ts`, item 19). M, P or a
tap on the minimap opens it (in place of the minimap's enlarged whole map, which is gone); it's the walk's `map` layer.
A row the mouse moves onto is picked without scrolling the list (the rows would move under it), as Unity's.

- **The campus's sheet** (`places/campusSheet.ts`): the campus from straight above over the Unity walk's area (x −185 to
  75, z −55 to 110 in the site's space; its −75 to 185 mirrored) widened to take in every one of the reference's outdoor
  doors (x −365 to 200, z −55 to 245: the 2nd hall's at x 183, the club building's at z 100, the dorm's far west at x −349,
  z 231), 3 px a metre (`CampusStage.renderArea`, the minimap's render in more detail; the minimap's filter on it). A node at each of the
  reference's outdoor doors (`OUTDOOR_PORTALS`), one a place they lead to (the foyer's two doors one node between them;
  the school stairs' on the roof), coloured as the Unity walk's discs by kind (school, dorm, club, music hall: `atlas.ts`
  `KIND_COLOURS`, `CampusDoors.ColorFor`); her arrow and the members' faces where they are while she's on the campus (as the
  minimap has them, built or not). A door's place is ringed only where she's in it; the building she's somewhere in is
  its own sheet's node, with part 2. Drawn each time the map opens, as the campus is then (the clock's hour and the month
  dress it, item 29), after it's on screen (not in the tap: a phone would wait on the GPU).
- **The list beside it**: the place picked (its card's picture where it has a room tile, its names, what a pick does),
  then every place: the doors' places, the 2nd hall's With×MEETS version (31) after the 2nd hall, the six off-campus
  Fes×LIVE venues, and under "Elsewhere" the Places list's own places (the hall, the bath, the studio) and the rooms inside
  buildings that have no sheet of their own yet (Unity's "a building without its map"). The venues' concert dates come
  with the hall concerts (item 23).
- **Layout and keys** (`atlas.ts`, tested): nodes too close are pushed apart with a line back to their spot, each name
  placed beside its node where it covers least, away from the map's middle first; W/S or the arrows up and down move
  through the list, A/D or left and right to the nearest node that way (across counting once, up and down twice), Enter
  goes, Esc closes (from a building's sheet, back to the campus's first), M closes, T the month. A place she can't go to
  yet (`CampusStage.canGoTo`: the campus and the minigames until item 20 loads rooms) says "Not open yet" and a pick does
  nothing.
- **On a phone held upright** (hasu-campus #209, 2026-12-30): fitted whole, the campus's sheet was 358 × 190 px at
  390 × 844, under half the height left for it, and its names covered each other ("Music Hall" under "2nd Music Hall").
  Unity's layout was already ported, and no layout fits seven names in that strip, so where a sheet fitted whole would
  fill less than 60% of its frame's height it's drawn to the frame's height instead (at most 5 times as wide: 358 ×
  408 there, about 2.3 times) and pans sideways (`fitSheet`, `panTo`): it opens on her arrow (else the place picked), a
  pick by the keys brings its node into view, and a mouse gets paging arrows (`EdgeArrows`). A phone on its side and a
  desktop fit the campus whole, as before. (The cap was 2.5 until the floor plans: the dorm's 2nd floor, 4.3 times as
  wide as it's high, needs 4.9 to fill a phone's frame, and at 2.5 its eleven faces covered each other.)
- **The buildings' floors** (part 2, 2026-12-30; `places/floors.ts`): a sheet for each floor of the reference's
  buildings, as Unity's hall maps (`CampusAtlas.Build`, `CampusFloorPlan`) but on its suites (D1): **School 1F** (the
  foyer, the lobby, the classroom corridor, the stairs, the classroom), **School 2F** (the 2F hallway, the club room,
  the lesson room, and the club building's lobby the stairs come up from, a floor below: a node, not drawn),
  **Dormitory 1F** (entrance, lounge, stairs) and **Dormitory 2F** (the corridor and the members' rooms). Each room is
  where its suite puts it (`solveSuite`) and a node at its middle (its bounds' in the manifest), a member's room her
  face named by her first name; Kozue's and Megumi's (the game's rooms) a node behind their doors 24 and 10 where a
  reference dorm room would stand, not drawn; each dormitory floor a node at its stairs' end (`STAIR_HANDOFFS`) that
  opens the other. On the campus, a door into one of these buildings (the foyer's into School 1F, the club building's
  into School 2F, the dorm's into Dormitory 1F) opens its floor instead of going there, ringed while she's on it or a
  floor its stairs lead to (the dorm's door while she's upstairs); the roof's door still goes to the school's stairs
  (one door a floor); their rooms leave "Elsewhere". Opened in one of their rooms, Places starts on her floor with
  her arrow (her place in its building's space; none from the club building's lobby, a floor below School 2F). Unity's club room had a sheet because its discs were there; the
  reference's club room has one door, so it's a node on School 2F.
  - **The pictures** (`live/campus-mirror/plans/`, the user, 2026-12-30): drawn by `scripts/make_campus_plans.py`
    (`uv run --with trimesh python -I scripts/make_campus_plans.py --out <dir>`) from the reference's room GLBs as
    `CampusFloorPlan` draws a hall from its collision mesh: from above, faces looking up within 0.35 m of the room's
    floor filled (#dce1ec), faces looking sideways from under 1.5 m to over 0.4 m above it as lines (#3a435a), glass
    and baked shadows left out, the rooms placed through `floors.ts` (node runs it, so the site and the pictures agree),
    cropped to the floor and a metre round it, 48 px a metre (the dorm's 2nd floor, 72 m long, 33.5 at the 2400 px cap).
    Lossless WebP, 3–10 KB each, 37 KB with `plans.json` (each picture's top and where it lies, `FloorPlan`). The rooms
    would be 4.8 MB of GLBs for the school's 2nd floor and about 15 MB for the dorm's to draw them on the page instead.
    Fetched with the manifest the first time Places opens; without them, the buildings' rooms are listed under
    "Elsewhere" as before.

Tests: `node --experimental-strip-types --test src/campus/places/atlas.test.mjs src/campus/places/campusSheet.test.mjs
src/campus/places/floors.test.mjs`.

## Story quests (`src/campus/quests/`; M8, #969 (hasu-campus #11), since 2026-12-30)

A quest is a story part, Chapter 1 first (103期 April, five parts, 737 turns), played as Kaho. J or the Quests button
lists its parts and a part's steps; the tracker under the clock chip shows the step and what to do.

- **Steps** (`model.ts`, #799): each run of turns at one place, from the scenario's `stateBefore` (its visible 3D story
  set, else its 2D background), mapped onto the place table (`SET_TO_PLACE`, `BG_TO_PLACE`): a reference room, a
  Places-list place, or the campus at one of its spots (gate, front, gym…). A background no place matches is a 2D step.
  Short cutaways (1–3 turns between two runs at the same place) fold back into it (#805, the user, 2026-12-30): 74 runs,
  45 steps. Progress is kept in localStorage (`progress.ts`, `campus.quests.v1`).
- **Starting a part** (#805) switches to Kaho, April and Lunch (the user, 2026-12-30). Labels are the place table's names
  and the campus data's zone names for the spots (`questUi.ts` `SPOT_NAMES`); the scenario's background notes are
  writers' notes and aren't shown.
- **2D steps** (`QuestSceneWindow.tsx`, #805) play where she is: the story's picture behind the game's message window, with
  the lines' voices.
- **The way there** (`route.ts`, `useQuestWaypoint.ts`, `waypointMarker.ts`; M8 PR 3, 2026-12-30): over the walk's own
  doors (`campusDoors`, `roomDoorsIn`: no second place model), fewest doors first, the next door to take from where she
  is, its place named on the tracker ("Next: Club Building 1F Lobby"). On the campus a spot's point is the school day's
  first point for it (`SPOT_POINTS`, schedule.ts), reached within 6 m (`SPOT_REACH`). A marker stands at the door or spot,
  a column of light, a ring and a diamond drawn over everything in the walk's pink, and a pin on the minimap, held at its
  edge pointing the way when it's off the map (both composed: their row in docs/data-not-from-the-dump.md, the user,
  2026-12-30). No door leads to the hall or the bath (the Places list only, the user, 2026-12-30), nor anywhere from them
  or a stage: there the tracker's Go there goes straight to the step's place, as the Places list does. In the place (at the spot) the
  tracker says You're here. Looked at four times a second while she walks; hidden in a talk, a list, Places, a minigame
  or a show, and while she moves between places.
- **Scenes in place** (`sceneLines.ts`, `sceneFrame.ts`, `sceneStage.ts`; M8 PR 4, 2026-12-30): where a step plays on a 3D
  story set that the place is, arriving offers **[E] Start scene** (the `scene` act, after a talk, giving way to a door
  as a talk does; the tracker's Start scene too) and the scene plays there, in the message window over the walk:
  - **Its lines** are made from the scenario as the campus talks are made offline: `sceneLines.ts` is
    `scripts/make_campus_npcs.py`'s `line_cues`, `line_voice`, `line_shot` and `motion_times`, rule for rule (checked: all 3,230
    talk lines in the eight `npcs-<cid>.json` come out the same), for the step's whole cast.
  - **Its frame** is exact: the step's own set transform taken out, the place's placing of the set put in. The reference's
    club room, lesson room and Kaho's room are the story's sets 101, 131 and 201 in their own frames (their bounds the
    manifest's to the mm, 2026-12-30: `ROOM_SETS`); the hall and the bath are placed as `loadStorySet` places them.
    Every cast pose of Chapter 1's room scenes lands inside its room on its floor (the story puts some seated roots up
    to 0.25 m under it). One the story keeps shown but parked off stage (`[1000, 1000, 1000]`) isn't there.
  - **Its cast** are built for it, each in her costume in the step (the 103rd term's: Kozue, Kaho and Sayaka in their
    1001 uniforms, practice wear, room wear), played by the talk staging (`TalkStaging.beginScene`: motions, faces,
    voices, blush, tears), every motion, seated ones too (the set's chairs are where the story has them). You, and the
    members walking there and the minigames' hosts, step out of it while it plays; after it you stand where the story
    last had Kaho (on the floor there), else where you were.
  - **Its camera** is the story's (`StoryCamera`, talkCamera.ts) through the frame, blended in from the follow camera and
    back out over 1 s as a talk's; its depth of field. On a page narrower than 16:9 (a phone held upright) the lens is
    widened to keep the shot's whole width (`fitWidth`), more of the room above and below.
  - Checked in the page against the Story Reader at the same lines (club room lines 1, 4, 11; lesson room 1, 4, 13):
    the same shots, poses, expressions, costumes and sets; the light is the walk's (its rooms' row).
  - **Not played yet**: moves during a line ([キャラ移動]: the next line puts them where its snapshot has them), the
    story's fades, stills, BGM and sound effects, gaze, hand props, a costume change within a step (none in Chapter 1's
    set scenes), the story's own light.
- **Scenes on a 2D picture, placed** (`scenePlace.ts`; M8 PR 5, the user, 2026-12-30: "play those", by the talks' placing
  rule): a 3D step the story plays in front of a 2D picture (Chapter 1's 25, 272 turns) has no frame, so it's placed
  where you stand when you start it, as a talk is placed on the campus (talkCamera.ts): Kaho's first story place (else
  the first of the cast shown) on your feet, the scene first turned to keep your facing, then the nearest of 15° steps
  where every line's camera sees every framed head with nothing solid or drawn in the way and isn't in a wall, and
  everyone's places are floor clear of yours (else the turn that clears most). Each of the cast stands on the walk's
  floor there; only standing motions play, as in talks (standing.ts: the walk's furniture isn't the picture's). The
  rest is the set scenes': the cast in their costumes, the staging, the story's camera through the placing.
  - **Seated lines** (the user, 2026-12-31: "stand, shot on her face"; 96 of the 249 shown lines, the classroom's all,
    the club room's 着席 picture's 17 of 24): she stands and the line's shot is lifted by how much lower the seated motion
    has her hips (`CampusMember.hipsDrop`: its loop's first frame sampled on her before the scene's motions play, against
    standing's), the speaker's where she's seated, else the most of those shown seated (`lineLifts`).
  - **A line the story shows no one on** (only the picture as someone comes in) shows that picture behind the window.
  - The 9 steps the story shows no one in at all play as the story's picture where you've arrived (the 2D window, its
    voices), as a 2D step does.
  - Checked on the page in the classroom, the club room, a corridor, the music hall, by the gym and at the gate (all
    lines clear but the club room's 2 of 41, whose 8 m shots the room can't hold, and 1 of the gate's 11).

Tests: `node --test src/campus/quests/quests.test.mjs src/campus/quests/route.test.mjs src/campus/quests/scene.test.mjs`
(route's door paths and the room scenes' poses against the reference's manifest in the private backup, skipped without
it).

## Debug mode and diagnostics (`src/campus/debug/`, since 2026-12-31)

The three.js walk's equivalent of the choreo viewer's diagnostics (`?debug=1`, G), plus a debug mode like a game's. The
full campus (Unity) has none of it.

- **The log** (`campusLog.ts`): every `[campus]` console line (a place that didn't load, a member who didn't stand), every
  warning and error, uncaught errors, and the walk's events: places left and reached (with how long the load took),
  members built (ms) and freed, who she walks as, talks, minigames, the day's slot, the free camera, teleports, hitches.
  It's kept in memory only (the last 400 lines) and shown in the panel. `window.__campusLog()` returns it as text.
- **Frame phases** (`framePhases.ts`): each frame's main-thread work split the way `CampusStage.tick` runs it: `walk`
  (her step, the living campus, members built and freed), `members` (animation, faces, cloth, the talk's staging),
  `venue` (camera, daylight, the venue's lighting and crowd, the debug views) and `draw` (issuing the draw calls; the
  GPU's own time shows only in the frame interval). It feeds perfInfo.ts's frame stats, so the hints match the choreo
  viewer's. A frame over 100 ms is logged as a hitch with its phases, at most one every 2 s. The renderer's counters are
  reset at each frame's start (`info.autoReset` off), so draw calls and triangles cover the bloom's passes too.
  The VS Code browser throttles a background tab to about 1 fps, so it logs ~1000 ms hitches there that a visible tab
  doesn't have.
- **The diagnostics panel** (G; the overlay's Performance; on its own with `?debug=1` on a computer): hints, device,
  frames, a bar of the phases (median and 95th percentile), two minutes of graphs (frames drawn, frame time, the walk's
  JS, estimated texture memory, JS heap, draw calls, triangles, members drawn), the stage's counters
  (`CampusStage.diagnostics()`), the log (with Problems only), crash reports, Copy report and Copy log. On touch screens
  it's a sheet along the bottom. `window.__campusReport()` returns the report.
- **Crash reports**: the choreo viewer's `CrashGuard` (live/diagnostics.ts) under its own `campus` keys, with the walk's
  counters in each heartbeat and its log lines as the last actions. A visit that died on screen is logged at the next
  load and listed in the panel. The beta's tab-end reports (src/beta/early.ts) still go to the admin as before.
- **The debug mode** (` or F3, or `?debug=1`; on Macs F3 is Mission Control, so `): an overlay of the numbers a game's
  debug screen shows (fps and frame time with the phases, draws, triangles, textures, programs, the canvas, place and
  walk state, position and floor, facing and camera, the day and the clock's speed, members built and their LODs, the
  nearest member, the walk's floor and the members' navmesh). A phone gets five lines of it and the panel closed. Its
  tools are buttons (with key caps on a computer):
  - **V free camera**: flies from where the camera is (WASD or the stick; E or Space up, Q down; Shift slow; a drag turns
    it; the wheel or a pinch moves it along its view). She stands where she is. Not in a minigame or while a show has the
    camera (`CampusStage.setFreeCam`).
  - **X put her here** (free camera only): where the view's middle meets the walk's floor, the nearest open spot to it
    (`teleportToView`, `Ground.hit`).
  - **H collision**: the walk's `Ground` drawn over the scene, floor green (level enough to stand on, `LEVEL`), walls
    orange (`debugViews.ts`; the same geometry, not a copy).
  - **N paths**: each member's path still to walk, in her colour, and a cross at her goal (`living.ts` agents), seen through
    walls.
  - **[ and ] the clock**: the school day at ×1, ×10, ×60 or ×240 (`CampusSchedule.rate`).
  - **U hide HUD**: only the 3D view (a Show HUD button on touch screens).
  Leaving the debug mode turns the free camera, the views and the clock's speed back off.

## Driving (scoped 2026-12-22, not started: #974, hasu-campus#8 until 2026-12-31)

Asked for "like GTA". No drivable vehicle is in the dump: the story's buses and shinkansen are views out of their
windows (`ppadv028_buswindow` and its dusk/snow versions, `ppadv366_shinkansenwindow`), the one vehicle model is
stage 02's shinkansen (金沢駅東広場, on its rails, `3d_stage_02_timed`), and the story has a raft (`ppadv328_raft`).
Stage 38 has roads round the campus and a parking lot (`Ground_outfield_road*`, `…_tyusyajo`) but the far layer
(`enkei`) is low detail and ends about 395 m out. So a car or a bike would come from outside the game, the strongest
departure on the site (the user's call). The rest is library work: a ray-cast vehicle (Rapier's
`DynamicRayCastVehicleController` or cannon-es's `RaycastVehicle`) on the same floor mesh, a chase camera, the driver in
one of the story's seated motions (着座), and on phones the joystick to steer with pedal buttons.

## The Unity version (`campus-full.html`, `src/campus/full/main.ts`, since 2026-12-27)

hasu-campus's Unity version, built for WebGL (its milestone M12w, Unity 2022.3.62f2), played in the beta from the bucket's
`campus-web/` (docs/asset-server.md, "The campus walk's web build", which also says how it's versioned, purged and
withdrawn). The user's go on 2026-12-27. Built only with `VITE_BETA=1`, like `campus.html`; a link Home at the top.

- **Kept beside the three.js walk for a while** (since 2026-12-31). From 2026-12-27 it was the beta's campus on a
  computer (the front page's Walk the campus opened it, and `campus.html` sent computers to it); on 2026-12-31 the user
  switched computers to the three.js walk and asked to keep this page for an overlap, so testers can compare. Stopping
  it (the page, `campus-web/` in the bucket, hasu-campus's `web_sync_auto`) is a later step the user decides. Now the
  front page links `campus.html` on every device, and the walk's top-right corner has a small **Unity version** link on
  a computer (in windows 768 px wide and up: the row would reach the minimap below that). One test decides what a computer is (`src/campus/device.ts`, `runsUnityCampus`): anything that isn't a
  touch screen (`pointer: coarse`), an iPhone or iPad (`isIOS`: an iPad's Safari says it's a Mac, told by its touch
  points even with a keyboard's trackpad) or an Android user agent. `campus-full.html` sends the others to
  `campus.html`: phones are out of the WebGL build's scope (memory, and its textures are ASTC). Its card links back
  ("Back to the campus walk"). Tested only in Chrome on Apple silicon.
- **The switch was checked** on 2026-12-31 on the deployed beta before it, in headless Chrome at 1440 × 900
  (`campus.html?walk=three`): Places → Music Hall loaded the reference's `music_hall` (the 1st hall's 4 of 4 concerts
  registered); E → 103期10月度Fes×LIVE 第1部 → Runway swapped in that concert's own stage and the hall came back after
  Leave; the campus's Club Building 1F Lobby door loaded `club_1f` from `live/campus-mirror/` on R2 (its
  `interiors/manifest.json`: 33 rooms). No `[campus]` warning or error. Pictures: the
  [concert](https://storage.googleapis.com/hasu-archive-docs/docs/media/campus-three-default-beta-concert.jpg), the
  [club building](https://storage.googleapis.com/hasu-archive-docs/docs/media/campus-three-default-beta-club.jpg), and
  after the switch the front page's
  [link](https://storage.googleapis.com/hasu-archive-docs/docs/media/campus-three-default-home-link.jpg) and the
  [walk](https://storage.googleapis.com/hasu-archive-docs/docs/media/campus-three-default-walk.jpg) at 1440 × 900.
- **On cellular data or a slow connection** (2026-12-27, the user's ask) it asks first: when `navigator.connection` says
  `type` is `cellular`, `effectiveType` is `slow-2g`, `2g` or `3g`, or `saveData` is on, the page shows "a large download
  … Wi-Fi is recommended" with **Load anyway** and a link Home, and fetches nothing (not even the
  signatures) until Load anyway is pressed or the connection's `change` event says it no longer applies. The Network
  Information API is Chrome's only: Safari and Firefox have none, so there the page starts as before, with its size
  note on screen. Desktop Chrome doesn't give `type` either, so on a computer it's `effectiveType` (a phone's hotspot on
  a good signal reads as `4g` and isn't caught) or Data Saver that brings it up. Checked 2026-12-28 in headless Chrome
  with `Network.emulateNetworkConditions`: `cellular3g` at 400 ms RTT reads as `effectiveType` `3g` (and no `type`, on a
  Mac): the warning, and no `campus-web/` or signer request in 15 s, until Load anyway; `wifi` unthrottled (`4g`) starts
  at once ([picture](https://storage.googleapis.com/hasu-archive-docs/docs/media/campus-full-cellular-warning.jpg)).
- **Loading.** The page asks the signer for its prefix signatures (`GET /sign-prefixes`, the browser keeps the answer an
  hour) and the pointer (below) for the build, sets `window.hasuAssetQuery` to `v=<build id>&<the campus-web/ signature>`,
  and loads Unity's loader,
  data, framework and wasm (14 MB) from `<cdn>/<folder>Build/` with that query; the player appends it to every
  StreamingAssets URL (hasu-campus's `HasuPaths.Url`), so each file is one CDN request. Then the player fetches
  `files.json` and its start-up files (209 MB in the first build, 99 MB since 2026-12-28, gzipped on the wire) and the bundles of the place it starts in, and logs
  `[campus] loading N% of M MB` every 5% (players from 2026-12-28 on), then its progress through the walk's start,
  `[campus] starting N% · <step>` (0–99, only up; hasu-campus #145; its steps "Downloading the campus" (stage 38's 226
  bundles), "Opening the campus", "Dressing the stages", "Loading the walk's motions", "Loading <who you play>" and
  "Laying out the members' paths"), then `[campus] ready, walking as …`. The page watches
  the console for those (and for a crash: out of memory, `RuntimeError`, `Aborted(`, or the player's own
  `[campus] web files: N failed`, which say "Couldn't load the campus. Reload the page to try again."). Its bar has three
  stages, sized roughly by how long each takes (`STAGES` in `src/campus/full/main.ts`): the player's 14 MB 0–10%, the
  start-up files 10–40% ("Downloading the start-up files… 53% of 99 MB"), the walk's start 40–100% (the step, and the whole
  bar's percent so a step never seems to restart: "Loading Kaho… 88%"; it fills from wherever the bar was at its first
  line). It only moves forward, and no stage fills while work remains: on 2026-12-27 and 28 testers
  took a full bar for stuck (the old bar sat full at "Loading the campus…", then at "Starting the walk…" for about a
  minute). Between the files and the first start line it says "Opening the campus…"; a player that sends no start line in
  15 s (one from before #145) gets "Starting the walk (up to a minute)…" and the bar creeping through that stage, never to
  its end. When no line has come for 10 s it says "Still working… 23 s" and the bar pulses;
  after 3 minutes, "This is taking longer than usual. If nothing changes, reload to try again." (a player from before
  #145 is silent through the whole start, so on a slow line this can come up while it's still downloading). The overlay stays until ready. Without a signature for `campus-web/` (prefix signing off, the
  signer's rollback) it loads every file through the signer, a round trip each.
- **One folder per build** (since 2026-12-28, hasu-campus #151): each build is uploaded to its own
  `campus-web/<build id>/`, never written again once it's up. The signature is still the signer's one for `campus-web/`
  (it covers every subfolder; looking one up by the build's folder finds none and would send all ~12.8k files through
  the signer). A new build is then never mixed with the one the beta plays, which crashed the beta once (2026-12-28, an
  in-place upload).
- **The pointer** (since 2026-12-29, hasu-campus #165): `campus-web/current.json`
  (`{ "folder": "campus-web/2516986dd42f/", "build": "2516986dd42f", "at": … }`) names the build the beta plays.
  hasu-campus's `web_sync.mjs --upload` rewrites it only after a new folder passes its check through the CDN, and `--point
  <build id>` rolls back, so a campus release needs nothing from hasu-web-reader: no constant, no version regenerated,
  no deploy. The page fetches it through the signer (`cache: "no-store"`), not the CDN, whose `FORCE_CACHE_ALL` would keep
  it a week: unversioned, the signer redirects to the bucket itself, where the object's `Cache-Control: no-store` holds.
  `build` must be 12 hex digits and `folder` `campus-web/<build>/`; if the pointer can't be read (or the signer can't be
  reached) the page says "Couldn't load the campus. Reload the page to try again." and logs why. No fallback folder: one
  would need keeping in step again. The build's id is every file's version (`v=<build>`), since its folder never changes.
  `const POINTER = "campus-web/current.json";` in `src/campus/full/main.ts` stays one declaration: `web_sync.mjs` reads
  it on `beta` as the sign that the page follows the pointer, reads the pointer for the folder the beta plays, and never
  uploads into that one. Checked 2026-12-29 in headless Chrome from a `VITE_BETA=1` dev server: ready in about 20 s, the
  pointer 200 from the signer, 223 of the build's files 200 straight from the CDN under `campus-web/2516986dd42f/`.
- **The concerts** (since 2026-12-28, hasu-campus #142): the player streams the twenty Fes×LIVE concerts from the live
  viewer's own `live/` files (each concert's `index.json`, recordings, `audio.m4a`, `live/screen/<clip>.mp4`), asking the
  page for each URL through `window.hasuAssetUrl(path)`. The page answers with a direct CDN link on the `live/` prefix
  signature and the directory's version from `src/assetVersions.ts` (the signer's link when there's no signature or no
  version; `""` for anything outside `live/`). The `index.json` fetches (all twenty on each visit) go direct too, unlike
  the site's `assetUrl`, which keeps them on the signer to count live-viewer opens (docs/monitoring.md): the walk's
  visits aren't opens. Without `hasuAssetUrl` the player offers no concerts.
- **Checked** 2026-12-27 in headless Chrome (this Mac, ANGLE on Metal, 1280 × 720) against the real CDN, the page from a
  `VITE_BETA=1` dev server on localhost, with hasu-campus's `tools/web_walk_shots.mjs`'s steps: ready 87 s after opening
  with the CDN cold, 45 s once it had the files (a new browser profile both times); all 230 of the build's requests went
  straight to the CDN with `v` and the prefix signature, none through the signer; no console errors. The start
  ([picture](https://storage.googleapis.com/hasu-archive-docs/docs/media/campus-full-start.jpg)) and 5 s with W held
  ([video](https://storage.googleapis.com/hasu-archive-docs/docs/media/campus-full-walk.mp4)).

## Not done yet

The crowd, NPCs walking (phase 3), performances on the campus (phase 4), driving (hasu-campus #3–#8); the members' own
chats on the walk (hasu-campus #127), blush and tears in talks (#128); story-mode blink outside talks (the walk keeps the
old schedule). The three.js port (`docs/campus-port.md`) brings most of these over from the Unity walk.
