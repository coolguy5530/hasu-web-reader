# Follow-ups

Work the user asked for, or put off on purpose, that isn't on `main` yet. Collected from the sessions
of 2026-12-07 to 2026-12-14 and checked against `origin/main` (a368649, after #7) and the bucket on 2026-12-14.
Remove an item when its PR merges; add new ones with a date and a GitHub issue (CLAUDE.md, "Workflow"),
its number after the title. Items marked **(ask)** write to the bucket
or change GCP, so they need the user's go-ahead first (CLAUDE.md, "Workflow").

## In progress elsewhere (2026-12-14)

Other sessions have these. Check before starting something that overlaps.

- **School Idol Stage in the browser** (#490) (2026-12-23, `docs/school-idol-stage.md`): on `beta-slice/idol-stage`. Every effect, song, card and solo stage is
  in, with the cut-ins, special appeals, voices and the page (2026-12-24). Left: what `docs/school-idol-stage.md` lists under "What stands in".
- **The Live Grand Prix on the site** (#638) (2026-12-27, `docs/grand-prix.md`): personal Grand Prix on their anniversaries, Discord
  sign-in, server-replayed runs, daily leaderboards. Phases 0–5 done 2026-12-27 (research and approvals, data and assets, offline
  rehearsals, the run record and its replay, the service `hasu-gp`, the page's banner, runs and rankings); a preview runs on the beta
  until 2027-01-01, and the admin site's Grand Prix tab hides players. Left: the anniversaries' launch, from 2027-01-10.
- **Timed comments on lives, in the game's chat panel** (#1042) (2027-01-01, `docs/live-viewer.md`, "The game's chat"): you post
  a comment while watching and it scrolls into the sidebar chat for anyone who reaches that moment later, as the game's archive
  replayed its chat; mixed with the chat the archive kept. Phases 0 and 1 done 2027-01-01: the panel in the viewer on the beta
  (`beta-slice/timed-comments`) with the kept chat, the players' icons baked as the game draws them, emoji, gifts. Left:
  phase 2, a `hasu-comments` Worker with D1 for posting (Turnstile, rate limits) and the game's input box and emoji palette;
  phase 3, moderation in `hasu-admin`.
- **School Idol Stage: Unity's particle noise, not an approximation** (#1005) (2026-12-31): `src/live/particles.ts` approximates
  Unity's noise module (value noise, no damping); the routine could be recovered from the engine binary as its Slerp was. Approved
  as it is for now (data-not-from-the-dump).
- **School Idol Stage's screen-space UI particles ignore 3D rotation** (#625) (2026-12-26, from #621): `screen.ts` draws them
  turned about z only, while its world-placed ones tumble since #505 / #615.
- **School Idol Stage: where a tiled SpriteRenderer starts its tiles** (#676) (2026-12-27, from #673): `pictures.ts` `tiled()` repeats
  from the bottom left (Unity's manual), not measured in Unity; it may tile out from the centre. Shows only as the phase of the 4★
  special appeals' line. Needs a Unity render from Terminal.app.
- **Akiba Dome floor** (`fes-20250126`): the venue scene holds two venue sets,
  `Sc_bg030_AkibaDome` and `Sc_bg030_AkibaDome_AfterMC`, at the same place, so their floors z-fight. Which
  set shows when has to come from the game's code, not a guess (worktree `stage-floor`). The same session
  found the deployed site's asset downloads failing in the VS Code browser; that's open too.

## Choreo viewer (`live.html`)

- **MRS lives uploaded before 2026-12-31: the virtual camera's recorded fov** (#939) **(ask)** (2026-12-31, from the 13 MRS
  Fes×LIVEs' switcher): `mrs_export.py` reads `ReceiveFoV` since then; fes-20231228 (60°), fes-20240131 (80°), wm-20231231
  (38°) and the 2025 With×MEETS that cut to the virtual camera (41°) still have camera.json without `virtualFov`, so 40°.
  Re-run `--camera-only` on each and upload.
- **MRS Fes×LIVEs: the stream's cover stills in On air** (#940) (2026-12-31): the 13 lives' recordings state
  `SyncCoverImage` and the archive shows waiting and AFTER cards, but their index.json has no `covers`; rebuild them
  from the video as fes-20231228's and fes-20240131's were (`withmeets_tv_images.py --covers`).
- **105期OPENING: Izumi's and Ceras' outfits in the AFTER** (#941) (2026-12-31): at 4965.6 s the archive shows grey and
  black outfits, the viewer the costume their recording switches to at about 2897 s. Check the recording first.
- **UTJ SpringBone on WASM** (#748) (2026-12-29, after the MagicaCloth went to WASM): the 209 UTJ costumes still run
  `utjSpringBone.ts`; kekeer717's Hasu-Web-Reader-Rust ports it too (1.5× in their benchmark). Measured 2026-12-29
  (`cloth_ab.mjs perf`, fes-20241028-2 at 700 s, nine members on stage, all UTJ, phone class): the springs take 2.7 ms
  (p95 ~5) of a frame's 18.3 ms of CPU, so the port would save ~0.9 ms (~5%); MagicaCloth took 46% before #749.
- **On air: the switcher's LookAt camera** (#726) (2026-12-28, from the four Fes×LIVEs' new `camera.json`): `broadcastCamera.ts`
  holds the last pose while a LookAt camera (CameraType 11) is on air, so after a seek On air shows the default wide
  view where the broadcast has a close-up. 撫子祭 has 71 LookAt cuts, A Day in Summer Light 78, 竜胆祭 59, The Buds 13,
  BGP 6. Port it from the 5.1.0 dump like the Target camera.

- **Exports and screenshots leave out the cover still** (#400) (2026-12-22, from #399's review): a cover is a DOM image over
  the canvas, so MP4 export, screenshots and Photo Studio save the 3D stage under it (the 13 audio-only streams, and
  since #399 the On air view of any stream with covers). Draw the active cover into the captured frame.
- **My camera: camera work people script themselves** (#187) (2026-12-18): built, in the beta lane (`docs/beta.md`); its PR was closed (2026-12-19), so it lives only in `beta`. Redone the same day as an action list after a tester found the first controls confusing: KEY (linear, ease, hold), SWITCH, PUSH, ORBIT, recordings as keys; a panel, marks on the seek bar, a CSV instructions file, links (`docs/live-viewer.md`, "My camera"). Left for later: look-at shots, blends between shots, a push starting from the view on screen, undo.
- **Cry eyes** (#324) (2026-12-20, found checking #125): the game turns a member's cry eyes on from the stream
  (`ExpressionReceiver.cryEyeDataProp`, ALST RPC 2; `docs/alst-live-stream.md`): the highlight shader's `_CryTexture`
  and `_Cry_*` jitter (`docs/story-reader.md`, "Tears"). The viewer doesn't read RPC 2; check first whether any
  recording carries it (graduation lives), then read `CryEyeManager.SetupCryEyeAnimation` / `UpdateCryEye`.
- **Viewers' fixes for subtitle speakers** (2026-12-20, #301). The karaoke's fix flow (#113: ⚑ sheet, signer, admin
  review, `scripts/karaoke_fixes.py`) could take the With×MEETS and MC subtitles' speaker colours (`subs.json`), which
  have the same machine-made speaker errors. Once the karaoke flow is live (`docs/live-viewer.md`, "Fixes from viewers").

- **A grafted head's hair cloth misses the game's proxy topology** (2026-12-19, #282). The donor's cloth node is
  carried under the outfit's hips, so its proxy vertices miss the hair bones (which hang from the outfit's head) and
  the hair takes the fallback topology; on `main` since #198. Place the carried host by its relation to the hair
  (`docs/live-viewer.md`, Cast editor). `headGraft.ts` is shared with the story reader.
- **Head & hair graft: a donor's rigid hair pieces, and slots linked to looks** (2026-12-19, #273). `graftHead` drops
  every hair mesh of the outfit but takes only the donor's skinned ones, so a non-skinned hair piece outside the
  donor's `3d_face_*` would be lost (check first that one exists). And since #272 a slot follows the look whose
  materials it holds; storing the slot on its `GameMesh` (memberToon.ts) would make that exact by construction.
- **The first skip back on a shared link waits for the network** (2026-12-18). The audio element downloads from
  the link's `t` on, so the first ← behind `t` makes a range request, and the picture holds until the sound comes
  (`docs/live-viewer.md`, "After a seek or Play"): ~200 ms on a 10 Mbps / 150 ms link, 1.5 s in the user's
  recording. To fix it, get the audio before `t` downloaded too, e.g. fetch the byte range for `t − 30 s … t`
  from `audio.m4a`'s sample table so the HTTP cache has it (untested: whether Chrome's media loader reads
  from the HTTP cache for these ranges). Not tried yet.
- **Safari's audio clock after a seek or Play isn't measured** (2026-12-18). The fix for the "jumps twice" stutter
  ends the hold after a seek from Chrome's measured pattern (`docs/live-viewer.md`, "After a seek or Play"). Safari,
  every iOS browser and Firefox release once `currentTime` has moved 20 ms at a steady pace. A picture ahead of
  the audio waits for it there too, but none of this was measured in those engines. Playwright's WebKit is killed at launch on this Mac. To measure it, log `audio.currentTime` per frame on an
  iPhone or in the simulator's Safari after a skip and a Play, and see whether it also runs on, holds, then runs.

- **Calls (MIX), pass 2** (2026-12-19, beta only: `docs/live-viewer.md`, "Calls (MIX)"): the single-guide MIX songs
  (高卒 only: ノンフィクションヒーローショー, ハナムスビ, みらくりえーしょん, アイドゥーミー！, BLAST!!, 37.5℃のファンタジー,
  ブルウモーメント, Very! Very! COCO夏っ, ガランドFlash, バイタルサイン; 音質派 only: 夏めきペイン; hasu_mix only: AURORA
  FLOWER); the call-table songs (ハスソラコネクト's image tables: On your mark, Link to the FUTURE, 永遠のEuphoria, Yup!
  Yup! Yup!, Sparkly Spot, レディバグ); the English guide on r/LoveLive (u/oupas327, 2026-11-27, said to cover every
  song, unread); X image guides ("<song> mix" / "<song> コール表"); Dream Believers' fufu / fuwa calls; a beat grid
  once the rhythm charts decode. Testers' feedback on tiers and the phone layout (the row sits above one lyric row on a
  portrait phone's 16:9 stage).
- **Calls: syllables wipe in equal slices** (#691) (2026-12-27, beta only): the counted MIX times each syllable on
  MIXDEX's beat (#687, #689), but `mixCanvas.ts` gives a token's parts equal shares of its width, so the edge can stop
  inside a character (ミョーホントゥスケ: 4 parts over 9 characters). A per-token syllable split of the text would fix it.
- **Karaoke lines nobody has checked by ear** (#139) (2026-12-16; machine-checkable part done 2026-12-16: readings
  from the wiki's romaji, morae off the vocal stem's silences, `SONG_FIXES`; singers, Fanfare!!!'s skit, Natsumeki
  Pain's "Let's enjoy summer time!" and 浮世 from ZuraMaru's lyric videos 2026-12-17, singers for all 70
  lineup-matched performances 2026-12-18, Icy and its B.G.P. spoken part 2026-12-19; `docs/live-viewer.md`, "Fes×LIVE karaoke"). What only an ear can settle, with `live.html?live=<id>&t=<s>` (lyrics on with `K`): Retrofuture's
  切り拓く (fes-20250430 1830, fes-20251031 4500: ZuraMaru's video has the studio sing the whole line in the 4 s
  before the 6 s break, but the aligner still squeezes ひらく into its last 0.3 s; what does the live hold?);
  Fanfare!!!'s skit in fes-20241028, where all three react with their mouths open, so Rurino's 「ひーひめっち！…」
  (836 s) and Hime's 「ミラパのアクスタ…」 (844 s) show as the group; the "la la la" outros of Dream Believers and
  KEY of Like! (no lines by design); 69 lines with runs of 0.04 s morae in fast parts (BLAST!!, 37.5℃ no Fantasy,
  Do! Do! Do!: rap speed or misaligned?); 15 lines whose readings still differ from the wiki's romaji (2026-12-18; 21 more
  fixed by `READING_FIXES`, 3 by kana fixes: デュ, a split りゃ, っ before a pause): On your mark's いこう/いく, which the
  wiki romanizes yukou/yuku (which is sung?); 〇 and ✕ with no reading (Pleasure Feather, WAWO!); the wiki's own slips
  (Retrofuture's 讃頌, Sparkly Spot's shifted romaji lines); and long vowels and っ that make no audible difference.
  The 82 lines where `lip/` overrules ZuraMaru's video (the QC pages' "lip/ over video"; listed in #139). The 26
  performances no lineup-matched video covers stay `lip/`-only: the 2023 lives' songs ZuraMaru only has as 104th
  versions (KNOT, Identity, Do! Do! Do!, Trick & Cute and others; since 2026-12-22 the 103期's three Dream Believers
  and three On your mark, #396), Yup! Yup! Yup! and Legato (no video), Runway (a solo) and the 105th Natsumeki Pain
  (only ZuraMaru's 104th video, used for timing).

- **Stage 30's screen movies from the broadcast** (#141) (2026-12-16; `docs/live-viewer.md`, "Venue screens"). In the beta
  lane since 2026-12-20 (the user's call; the site shows them off): the circle and stairs for the exhibition's KEY of Like,
  ジョーショーキリュー, バアドケージ and MC and the play-off's AURORA FLOWER; the three besides ジョーショーキリュー and the MC are
  dark 61–81% of the song. To everyone: the user's go once testers have seen them (take `venueAt`'s `__BETA__` check out).
  Left: the other segments (checked camera coverage on 2026-12-19: Edelied 5%, ハナムスビ 2%, Dream Believers 2%; the play-off's opening
  and results have no members on stage and need hand anchors, `screen_recon.py anchor`), and the side walls (a patchwork).
  Finding the camera after a cut is the limit; the members' formations being off where the game carried them (next
  item) also weaken the members search. Work files in `<main checkout>/.inspect-tmp/screen-recon/` (shots, anchors,
  poses, keyframes, observations); `run_all.sh` there runs one server and one tracker at a time (the heavy lock).

- **Stage 30: members carried by the stage's lifts and gondolas** (#304) (2026-12-20, needs a decision). In the play-offs
  the game moves members with a timeline `CharacterMove` track onto `Animation_gimmick`'s gondolas and lifts; those
  timelines are in no dump, so the viewer keeps them where the recording puts them (`docs/live-viewer.md`, "Venue
  screens"). Off in the viewer: Dream Believers 1924–2094 s (gondolas out over the crowd), 2098–2110 s (the centre stage,
  ~26 m off), Edelied's raised platform (~2.7 m low). Fixes read off the video would be approved exceptions: the centre
  stage (the lift's pose is in the dump; the window from the video), Edelied's lift (the game's own `Naraku_main_*_up`
  clips, start times from the video), the gondolas (motion tracked from the video: invented, the biggest departure).
  KEY of Like ~500 s spacing differs too, unexplained. Evidence and scripts: `<main checkout>/.inspect-tmp/formation-check/`.

- **はじまりの羽音's lasers** (#146) (竜胆祭, `fes-20251031`, around 5925–5941 s): the user doesn't remember them
  being that intense (2026-12-14). Crowded moments looked washed out partly because the viewer had no
  crowd; compare again with `scripts/compare_archive.py` now that #7 adds it.
- **Back spots' floor pools too strong at the stage front (check)** (#142) (2026-12-15/16): in アイシイ's wide shot (1476.3–1480.2 s)
  the viewer floods the flowerbed foam and the front of the stage with spots 24–27's pools, where the archive's pool fades out
  over the flowerbed. Spots 24–27 stand on the back riser (y 0.3 m, z −6.9 m) and point horizontally at the audience
  (tilt −89.1°), so their pool volume is a horizontal cone reaching 12 m forward (`goboRangeMax`, to z ≈ 5.1; the foam is at
  z 1.2–4.7). Measured against the archive (`compare_archive.py --picture-lead 0.24`, front band rows 600–640 and mid floor rows
  470–500 at 720p): the mid floor (4–7 m from the spots) matches with the pools at full strength, the front (8–11.5 m) gets
  about half of what the viewer adds there (1477.5 s: archive adds (82, 77, 76), viewer (163, 164, 140)). With only these four
  pools' `_LightRange` set to 12 (= goboRangeMax) instead of the material's 30 the error over five frames drops from 401 to 148;
  scaling them uniformly gets 163 at best (0.45) and hurts the mid floor. So the game's pools fade with distance faster than the
  port, but the reason isn't found. Ruled out: `_ProjectionAngleDiscardEnable` (no decal material in stage 39 has the keyword,
  no code sets it), the half-resolution depth (`LowResolution.OverrideRenderTarget`, 0x4FA9FE8, copies the camera's depth
  buffer, foam included), `InternalSetGoboScale` (0x4FC2120, the same volume and `_GoboMin`/`_GoboMax` as the port), `_LightRange`
  (the scene material has 30; `UpdateDefaultOnlyValues` 0x4FAF3CC and `FixturePropertySetter` never set it; the program
  doesn't read `_Attenuation`), cue position offsets (FixtureProperty 700–703, no BGP cue sets them), the pool objects being
  inactive (they're active), the flower and foam render queues (AlphaTest/Geometry, before the pools). **The shader port is
  right** (2026-12-16, Unity oracle): `DecalOracleProbe` (`.inspect-tmp/unity-bundles/BundleProbe-decal/Assets/DecalOracle`,
  `run_decal.sh`, `.inspect-tmp/decal-oracle/compare.py`) loads 3d_stage_39 in 2022.3.62f2, puts spots 24/25's BeamDecal
  renderers at the viewer's world matrices with the viewer's material values at 1477.2 s, binds the camera depth as
  `_LowResolutionDepthTex` (full and half resolution) and draws them with the game's compiled program from the viewer's
  camera. The pool light (on − off) matches the viewer's band by band within ±20% (rows 480–660 at 720p, no extra fade toward
  the front); half-resolution depth changes nothing, the iOS variant is 0.8 vs 0.9. So the archive's weaker front comes from
  the inputs (these spots' cue state then: dimmer, colour, `global_GoboIntensity`, tilt) or from a pipeline step the probe
  leaves out (the low-resolution pass's scene copy and blend-back, MSAA). **Inputs checked** (2026-12-16): the global
  (−0.85 at 1477.58–1478.45 s) comes from ManualFixtureSequence alone (FixtureSequence's cues all have gobo 0), so any track
  order but "FixtureSequence last" gives the same; cue 34.0 gives spots 24–27 exactly the viewer's dimmer 1, colour
  (0, 0.135, 1), tilt −89.1°, zoom 50; the zoom → `_BaseMapFactor` rule matches `FixturePropertyLayer.SetBeamZoom`
  (0x4FC0154). The blend mode (609) was a suspect and is cleared (2026-12-16): spots 24/25 get it only from a "Stomp"-form effect
  in ManualFixtureSequence cues 25.0 C (1456.41 s), 49.0 C and 58.0 C (value 1, One/One; the fixture default is 2, DstColor), and
  the game keeps that 1 after the cue just as the viewer does: the effect reaches the setter (`AddEffectValue` → effect layer
  → `FixturePropertyLayer.FlushValue`, a delegate per property that `InitPropertySetters` registers for 609 on both layers),
  `InternalSetGoboSrcColorBlendMode` applies it (`Math.Round` → `Renderer.material.SetInt`), the setter's cache is a plain
  double buffer (`LateUpdate` 0x4FC3C30 ends with `PropertyCache.CopyFrom` and an index flip), and the only other writer of
  609, `Fixture.UpdateDefaultValues` (0x4FAED2C), runs from `Start`, `ApplyAllDefaultValues` and `ResetProgrammerValues`
  (called only by `FixtureCue.Prepare`, from `InitializeFixtureCueObjects` on a segment's first frame). Forcing DstColor on
  spots 24–27 does lower the front (1476.6–1478.4 s error 401 → 208), but scaling them by 0.45 (163) or `_LightRange` 12 (148)
  fits as well or better: the archive only says these four pools are about a third as strong at the stage front, not why.
  `ProcessFrame`'s two `Array.Clear`s are `List.Clear` on its cue/play lists; `InitializeFixtureCueObjects` runs once per
  segment (static `firstFrameHappened`).
  **The half-resolution pass is cleared too** (2026-12-16). `IgnoreAvatarDecal` (APK resources.assets path id 100592,
  decoded field by field): event 450, filter Opaque queue + layer 0 + LightMode `BeamDecal` (every stage-39 pool renderer is
  on layer 0 with queue 2451), scale 0.5, copy depth `Hidden/Inspix/CustomCopyDepth` (one `_CameraDepthTexture` sample →
  `gl_FragDepth`), `shouldUseRefTex`, blend-back `Unlit/One_One_Stencil` (Blend One One, `_LowResolutionTex − _RefTex`,
  stencil Equal 0); `OverrideRenderTarget` gives the half-size colour the camera's own (HDR) format, clears colour and
  depth, blits the camera colour into it and into the reference. Emulated in `DecalOracleProbe` (the game's decal program
  into a half-size copy of the frame, blend-back and bilinear upsample on the read-back): the front bands (rows 580–660)
  get exactly the full-resolution light (ratio 1.000), the nearer floor 3–14% more. Gobo culling (`FixtureRenderSettings`)
  doesn't apply: all 235 setters in 3d_stage_39 have `renderSettings` null (`IsGoboCulled` → false). So the game's whole pool
  path, fed the timeline data the viewer plays, gives the viewer's front: what makes the broadcast's front about a third as
  bright isn't in the timeline data or the pool rendering. Not checked: live-stream inputs in the ALST recording that could
  override cues, and the flowerbed's look in the broadcast client (foliage density, LOD).
  **Live inputs and the flowerbed, checked** (2026-12-16): no stream input touches the lights. The client's receivers
  (`AlstCameraman`, `CameraSwitchCommand`, `CharacterPose`, `Motion`, `LipSync`, `TimelineCommand`, …) have none for DMX,
  cues or a master, and `TimelineCommandPacket` is only `SetListId` + `StartTimeSec`, so the lights are the timeline's, on
  the clock the song cameras (which match cut for cut) run on. The flowerbed: the game's scene rendered in Unity from the
  viewer's camera has the same cards, foliage density and gypsophila as the viewer; no LODGroup or quality switch sits on
  the flowerbed, foam or seal (the scene's 36 LODGroups are elsewhere). Also verified: spots 24/25's pool nodes at rest match
  the scene (world (2.80, −39.32, −6.87), scale (1.39, 52, 1.39); the fixtures hang upside down on the back riser),
  `RangedFloat` is (value, min, length) so `SetBeamZoom`'s factor is 1.139, and `InternalSetColor` gives cone and pool the
  same (r, g, b, dim) with only the strobe fade on the dimmer (`LateUpdate`). Every frame with these spots lit fits the
  archive's front at about a third of the viewer's pool light, which a constant factor explains as well as a falloff; no
  such factor is in the 5.1.0 code or the dumped data. Untested: whether the broadcast (2026-03-30) ran older venue/timeline
  bundles or an older client than the 5.1.0 dump (no older bundles are at hand).
  Segment start (checked 2026-12-16): `InitializeFixtureCueObjects` (first frame only) → `FixtureCue.Prepare` for every cue →
  for each fixture in the cue's value entities (also `ClearLayersInitializedFlags`) and effect entities:
  `ResetProgrammerValues` (`InitAllProgrammerValues` + `UpdateDefaultValues(0x3FFFFFFF)` + `UpdateDefaultOnlyValues`) and
  `ClearFadeFromEffectCache`. The viewer's `SegmentPlayer.start` already does this (`resetSetter` + `prepare`), but for every
  fixture, where the game only touches fixtures some cue of the segment lists (empty entities count: most cues list all
  ~227; the exporter drops entities without data, so it'd need to export the lists). Left out per timeline: BGP only
  `MB_1` (inactive, not drawn); 竜胆祭 `HASU_*`/`truss_58` (inactive), `plants_85_185` and `Laser_23_623`/`Laser_24_624`
  (in 11 of 13 timelines). All of them are dark (dimmer 0) at every segment end of both lives, so keeping their state (the
  game) or resetting it (the viewer) looks the same; not ported. The other four lives weren't checked.
  Oracle notes: the viewer's world is Unity's with x negated (fitted on 7 fixture roots, 0.0000 m), and with three.js's and
  Unity's opposite handedness the camera frames line up unflipped; a new shader needs one Terminal.app run (the session
  can't write the Metal cache), the BeamDecal one is cached since.
  Also found: `export_live_stage.py` treats any material with `_AlphaClip` 1 as URP Lit (`_Cutoff`), but Shader Graph
  materials carry stale `_AlphaClip` too: the flowerbed (`Sc_bg039_Props_Flower`, `RS_LightBake_Add_Both_Flower`) is
  exported at 0.5 where its program clips at `_Threshold` 0.3 (little visible difference at 1478 s; needs a stage re-export).
  **Ruled out (2026-12-18)**: older bundles (the iOS dump's three versions of the 3d_stage_39 scene bundle differ only in
  `AudienceReferenceRoot.allPenlights`' order; each BGP timeline has one version) and an older client (the 5.0.1
  dump's signatures for `Fixture`, `FixtureCue`, `FixturePropertyLayer`, `LowResolution`, the post-FX and camera
  classes are 5.1.0's; 5.0.1 has no `.so`, so the bodies weren't compared). Texture sampling: the pools' gobo
  textures have no mips in the game, but sampling only mip 0 changes the 1477.5 s bands by under 0.3/255. Next lead,
  not tested: MSAA and alpha to coverage. The flowerbed's forward pass has `AlphaToMask` on (its DepthOnly pass
  off), and the live view renders with MSAA 2x. So in the game the flowerbed's coverage and the depth URP copies
  for the pools can differ from the viewer's alpha-tested single-sample depth (how URP 14's copy-depth resolves
  MSAA samples, and whether a depth prepass runs instead, is still to be read). The decal oracle took its depth from Unity's own render, so whether it ran with MSAA 2x and
  that pass decides whether it covered this.
- **Light pools under the members too dim (check)** (#143) (2026-12-15): in 竜胆祭 (`fes-20251031`) the archive shows bright
  floor pools where the viewer's are faint: under the member pairs in Dream Believers (707.6–710.7 s, spots 12–18,
  cue "8.0 break", `global_GoboIntensity` −0.82), and はじまりの羽音's tiled blue pools at 5895.8 s (washes 110–120,
  additive, held at dimmer 0.3–0.4 by ManualFixtureSequence effects over the FixtureSequence cue's 1.0). The bare floor
  matches the archive (5754.95 s, pools off: (19, 14, 11) vs (20, 15, 12)), so it's the pools. Checked and matching the
  game: the BeamDecal program (Metal, `TEXCOORD0.z` is 1), `PlayCues` as the only writer of the two globals (ids from
  `FixtureCue..cctor`), the half-resolution pass and its blend-back (`LowResolution.OverrideRenderTarget`,
  `Unlit/One_One_Stencil`: frame + pools − scene copy), gamma-space blending, `SetBeamZoom`, 609 via
  `Renderer.material.SetInt` (`Math.Round`), the dimmer through `Color32` (clamped to 0..1, so effect dimmers up to
  4.0 add nothing), `Prepare` touching only programmer values. **Track order, measured in Unity 2022.3.62f2** (Timeline
  1.7.7, `.inspect-tmp/unity-bundles/BundleProbe/Assets/Tests/ControlOrderProbe.cs`: the game's own
  3d_timeline_0050158371 prefab, played as `TimelineController.PlayTimeLine` does, `set_time` + `Play()` then
  `set_time` + `Evaluate()`): ManualFixtureSequence's director updates after FixtureSequence's on every frame (400 of
  400: playing, after a seek, after pause/resume), the order the viewer uses. Ruled out by rendering against the archive:
  playing FS last (it brightens these pools but floods the 680–710 s floor and the 5897 s beams), forcing the global to
  0, and the 24 washes whose `DecalRoot` the 5.1.0 scene stores inactive (`Wash_fr_1`–`12`, `Wash_55`–`60`,
  `HANAMITI_KABE_1`–`6`; no timeline or code activates it; drawn, they flood the floor). Not checked: whether the
  live's own client (2025-10) differed from the 5.1.0 dump in these cues or scenes.
  **Ruled out (2026-12-18)**: texture sampling (the game's DMX textures have no mips and some clamp; matching it changes
  these frames by 0.1/255 on average, `docs/live-viewer.md`, "Moving lights"); older data (the dump's three versions of
  the 3d_stage_37 scene bundle differ only in `AudienceReferenceRoot.allPenlights`' order, Dream Believers'
  timeline has one version, and the 5.0.1 client's `Fixture`, `FixtureCue`, `FixturePropertyLayer` and
  `LowResolution` signatures are 5.1.0's). The viewer's state at 708.5 s is what the code gives: FixtureSequence and
  ManualFixtureSequence both play "8.0 break", ManualFixtureSequence's sets the global to −0.82 (beam 3), spots
  12–15 at dimmer 0.5 and 17–18 at 1. `PlayCues` sets both globals even with no cue playing (0 then), so the
  last track always decides. The same frames show something else the viewer draws dark: the two dodecahedrons
  (`Densyoku2510/Densyoku_9`, `_10`, `RS_DensyokuLight_2510`), drawn with the 2508 program and no noise texture.
  #233 fixes that; it isn't the pools. Grid: `https://assets.hasu-archive.com/docs/media/issue143-ryudosai-708-5896.png`.
- **Yellow and orange penlights in wide shots (check)** (#144) (2026-12-15): with the colour data certain (BGP, its own
  clips), the close-ups match the broadcast (2300 s), but in wide shots the broadcast's yellow group is lighter: 2000 s
  (0.99, 0.99, 0.47) against the viewer's (0.84, 0.58, 0.16), 3200 s (0.99, 0.99, 0.45) against (1.0, 0.87, 0.27).
  Distant sticks are a few pixels wide: the emission texture's mip level or the bloom on small bright objects are
  the places to look. (The "too saturated" look reported after #56 was the 104th lives' colour data, fixed in #66:
  `docs/live-viewer.md`, "A venue's default isn't what the crowd showed".)
  **Ruled out (2026-12-18)**, measured on 1920×1080 captures (median RGB of the crowd band's hue 40–70° pixels with
  value > 0.55 and saturation > 0.25, rows 777–1080 of 1080): archive
  2000 s (0.99, 0.99, 0.42), viewer (1, 0.93, 0.27); 3200 s (0.99, 1, 0.44) against (1, 0.95, 0.27); close-up 2300 s
  (0.98, 0.94, 0.33) against (1, 0.95, 0.27). The broadcast's wide-shot yellow is Kosuzu's colour (1.498, 1.106,
  0.309) at the emission texture's peak (0.68 × 2), clipped; the viewer's sits at about 0.44.
  - Mips and sampling: the game's mips are brighter than three's from mip 6 on (`docs/live-viewer.md`, the crowd),
    but the game's own mip chain (Bilinear, nearest mip) or mip 0 only moves the median by 0.01 at most. The
    texture's orientation is right (flipped, the black handle ends up at the tips).
  - Geometry: the vertex program has no widening of distant sticks, all three LODs draw the same meshes, and the
    archive's stick coverage matches (pixels above value 0.5 / 0.7 / 0.9 in the 2000 s crowd band: 29.2k / 24.7k /
    19.2k against 28.8k / 22.6k / 18.2k), so the difference is colour, not size.
  - Video: x264 4:2:0 at CRF 0 / 23, and a 720p round trip, lift the viewer's blue to 0.28–0.30 only; BT.709 decoded
    as 601 changes it by 0.03 at most; the archive's I-frames (1998.0, 2001.0 s) measure the same as its P-frames.
  - Bloom: Screen-sized chains for screens 1280–5120 wide, iterations 4–7, intensity × 3 or × 6 and threshold 0.5
    all leave the blue at 0.25–0.33 (× 3 matches the archive's crowd-band mean, × 6 overshoots it). All four volume
    parameters are overridden in the data, `lowResolution` defaults to false, and none of BGP's 21 timelines has
    an `InspixBloomTrack`. The archive does glow more (`docs/live-viewer.md`, Bloom).
  - Older data: the iOS dump has three versions of the 3d_stage_39 scene bundle (and of 37), identical apart from
    `AudienceReferenceRoot.allPenlights`' order; one version of each BGP timeline. The 5.0.1 client dump's
    signatures for the audience, post-FX, camera and resolution classes are the same as 5.1.0's (5.0.1 has no
    `.so` to compare bodies).
  What's left is a whitish glow on the wide-shot sticks that bloom of their own colours doesn't give. Its source
  isn't in the dumped data or code. Figures: `https://assets.hasu-archive.com/docs/media/issue144-crowd-2000.png`,
  `…/issue144-flare-2300.png`.
- **The Buds' snow: Magica wind, colour tracks, ガランドフラッシュ's speed modifier** (#355, 2026-12-21; left from #147):
  `pt_Snow/Magica Wind Zone`'s tracks and the snow's `MagicaWindTargetParticle`, the snow's `_BaseColor` tracks, and
  `VelocityModule.speedModifier` (exported, not played; measure Unity's semantics first).
- **BGP Overture's FootShadowActivationTrack** (#356, 2026-12-21): left out by decision, as nothing of it shows (the
  Overture screen covers the stage while it acts; its Revert only reaches members who aren't drawn). Code on
  `agents/147-foot-shadow`.
- **Performance** (#140, closed 2026-12-18): N done (#254); the track-driven batches, H, J's program sharing measured
  and left out; J's split view gone, WebGPU not attempted. Left of `docs/choreo-viewer-performance.md`'s "Suggested
  order": I, smaller assets (#196). The largest phone cost is now the members' cloth (12 ms of a phone-class frame's
  37 ms of CPU at BGP 47:32); stepping it in workers is written up under H there and needs the user's go-ahead.
- **Lives with only video.** (#150) The broadcast camera is known for the recorded lives (switcher cuts and
  camera poses, checked against the video at Bloom Garden Party 2000 s), which makes fitting member poses
  to archive video a well-posed problem, with Bloom Garden Party (video, motion and camera) as the
  benchmark. Raised 2026-12-07; the next step was a render overlay of the camera in `LiveViewer`, then
  limb-level checks. What no dump has is in `docs/missing-archive-data.md`; asking on Discord for someone's
  old game cache (撫子祭's and A Day in Summer Light's stage timelines, the missing motion) was suggested and
  not decided.
- **Song cameras from the archive video** (#945) (2026-12-31, in progress: the user asked to keep iterating): the 15 MRS
  Fes×LIVEs, 撫子祭 and A Day in Summer Light hold the switcher's last shot through their songs. Being built on
  `agents/song-camera-mimic` (`scripts/compose_song_cameras.py`): the broadcast's cuts, and for each shot the library
  shot (竜胆祭, The Buds, Bloom Garden Party) that frames the members most like the broadcast, re-aimed and re-timed
  onto it. Checked on Bloom Garden Party's 愛し愛しても without its own shots, against its real song camera: the same
  members in frame 53% (a random library shot per cut: 31%), the same size 57% (38%); not good enough yet (the user,
  2026-12-31: wide shots turned into close-ups, the wrong member). Beta first once it is. The first approach, a pilot on Bloom Garden Party's
  愛し愛しても (first 78 s; `screen_recon.py track`, graded every 10th frame by `scripts/recon_camera_grade.py` against
  the viewer's own On air camera stepped frame by frame, which matched the broadcast in 5 of 6 sampled frames) solved
  15% of the graded frames: 4% within 2% of the frame width (38 px at 1080p) of the true camera, 7% within 5%, 4%
  further; the median error over all solved frames 47 px, and the "right" ones still visibly wider. The shot detector
  found 65 of the song's 80 cuts (35 false); the limit is finding the camera at each ~2 s shot's start. Not tried:
  keyframes from the live's own fixed cameras, a fit of the song cameras' rig per shot, per-member 2D keypoints.
- **Fisheye lens in Photo Studio** (#152) (raised 2026-12-16 with #62, which took the lens slider to 8–400 mm; not decided as a
  priority). 8 mm is a very wide rectilinear lens (`THREE.PerspectiveCamera`: straight lines stay straight, the edges
  stretch), not a fisheye (shapes kept, straight lines bow). three.js has no fisheye camera. A remap pass over a wide
  rectilinear render is cheap but only holds up to about 140°; a full 180° fisheye needs a cube-map render (six views) per
  frame, too heavy for phones. The suggested shape: a Fisheye option applied only to Save PNG, so playback pays nothing.
  Not something the game does, so a toy, not a fidelity fix.
- **Photo Studio: ideas from Cleista's viewers, in our own interface** (#151) (raised 2026-12-16; looked at pjsk.cleista.cc/3d
  and uma.cleista.cc that day, not built). Ours closely matches uma.cleista.cc's Photo Studio (`js/uma/photo-studio.js`:
  frame ratio, guides, light presets, bookmarks, before/after, the six-expression sheet), but Cleista puts more camera
  work around it:
  - **Shot sizes on the Subject** (pjsk Framing panel: Full body / Upper body / Face, centred, not on a third). Picking a
    Subject now frames her whole body, or everyone for All visible (`LiveStage.frameMembers`, uma's Focus button merged
    into the Subject menu); Upper body and Face would fit the box from the hips or the neck up instead. Re-picking the
    same Subject doesn't fire a change, so there's no way to re-frame her after orbiting away short of picking another.
    On a phone the open panel covers the top third of the frame (fold it to see her).
  - **Camera angles** relative to the member's facing: Front, three-quarter left / right, Side, Back, From above, From below.
  - **Lens**: named stops (14–300 mm), a line on what a short and a long lens do to a face, and "Keep the character the
    same size" (dolly zoom: move the camera as the lens changes).
  - **Gaze at another member** (uma `studio-gaze.js`: Scene default / Camera / any other character's head), beside our
    Look at camera / Look forward.
  - **Turnaround sheet** (front, three-quarter, side and back in one picture), **transparent background** PNG, and
    **Record** a loop or a full turn as a video or GIF.
  - **Costume button** next to Subject: opens the Members panel's `CostumePicker` for that member (Photo Studio hides the
    panel). It edits the same cast, so `?cast=` links carry it; greyed out for All visible; about half a day. A new
    costume is about 10 MB (ASTC) or 16 MB (plain) and the picker's preview loads it too; worn while paused, its cloth
    starts settled (`cloth.reset()`, as after a seek), so a still would want ~0.5 s of cloth run first; Reset / Before
    would leave the cast alone.

## Character viewer (`characters.html`)

- **What's left after v1** (#161) (v1 2026-12-16, redone 2026-12-17 in the game's look: one character, outfit, story
  motions with a play bar, expressions with face pictures, story backgrounds, shot / angle / lens, Save PNG with a
  see-through option, Copy link; `docs/live-viewer.md`, "Character viewer"). Several members on stage: phases 1–2
  built 2026-12-18 (faces bar, add / choose / remove, each her own outfit, motion, face and place); phase 3: links that
  carry the group, coming back to the scene left and saved scenes built 2026-12-18, each member on her own clock
  2026-12-19; line up, Everyone shot, lock places and lives danced by several (each her own part in the recording's
  formation, one audio) built 2026-12-21; a member who didn't perform in the live takes the first free part (the
  user's pick, 2026-12-21). Built 2026-12-21 too: members in each other's outfits (the Outfit window's "whose" filter),
  favourites and saved looks, undo / redo of the stage's states (not of the view), Save PNG with a line, a turnaround
  sheet, MP4 / GIF clips (a loop, a song stretch, a full turn), Keep her size for the lens; light presets (the game's
  story, concert and room lights), voice lines (her story lines, with the story's mouth flap) and Edit pose (an
  additive action on her mixer, TransformControls) on `agents/p2-161-pose`. Not built yet: framing to the picture's
  shape in Save. Left out of the voices: the card voices (`gacha/card-voice/`, on the gacha branch, no text in the
  masterdata) and the home and system voices (not exported); a voice line plays without the mouth flap while she
  dances a live. Edit pose has no fingers (the avatars map none) and, on a performance, the recorded helper bones
  don't follow a bend. #151
  (Photo Studio) shares the shot and angle ideas: whichever comes next should reuse `CharacterStage.frame`'s box.
- **Any motion on anyone, what's left** (#161; built 2026-12-17: story motions (no props: none is linked to a motion), Fes×LIVE / With×MEETS
  performances on any body with hand IK, moving and turning her; Fes×LIVE / With×MEETS tabs, a slider per song, a
  seamless switch of performer and the fan cam on 2026-12-17). The live's own stage behind a performance and its
  cameras (Stream: the broadcast's switcher; Song: the song's timeline camera) as a view were built on 2026-12-21
  (`agents/p2-161-stages`, docs/live-viewer.md "The live's stage", "Live camera"). Left: the venues' textures are
  WebP, decoded to plain RGBA on the GPU (no ASTC or smaller set for venues in the choreo viewer either), which is most
  of what the live's stage costs on a phone; a venue export with the game's ASTC textures (as the costumes have) would
  cut it. Props inferred for story motions from the scripts were removed on 2026-12-18 (the user's decision: only
  props the game's data names directly).
- **Concert stages 01 and 18's realtime probes reflect the members** (#480, 2026-12-23, from PR #479's review): a room's
  venue sits under the ground with the members, so `LiveVenue.probeRoot()` captures them too; give it a parent that
  follows the ground, as `LiveSetting.root` does.
- **The seated drape on the shortest skirt** (#483, 2026-12-23): `seatedDrape` on `3021102203` seated in
  `mot_00_20440` slides its front about 3 cm back toward the hips and its hem still creeps 3.3 mm a second after 10 s
  of the held pose (the game's 0.04 mm); nothing goes into the legs. No shape test separates it from the short skirts
  that drape well. `docs/live-viewer.md`, "Seated coats drape".
- **More 3D sets for the character viewer** (#161, after the With×MEETS rooms, 2026-12-18): the story's sets are in
  (77, 2026-12-20, `docs/live-viewer.md` "Rooms"), 152 since 2026-12-21 (with the open-floor search, seen from 270°);
  9 are left out for want of a room round her or for being pieces (222, 295, 123, retried 2026-12-21; 156, 117, 118,
  260, 232, 234). 31 (八重咲ステージ_with用) and the 17 concert stages are rooms since 2026-12-21 (still venues through
  `LiveVenue`, `agents/p2-161-stages`). Their tiles' thumbnails (18 new and 152's, rendered locally into
  `.inspect-tmp/stages/room_thumbs/` of that worktree) wait for the user's go-ahead to go to `3d/room_thumbs/`.
- **Front-page entry** (#161, 2026-12-18): the Members row on the 3D Viewer tab (`src/home/members.tsx`, docs/ui.md "Front
  page"), each select card opening the viewer on her (`?who=<letter>`). Her name under the card opens a menu of her
  outfits since 2026-12-21 (`src/home/memberOutfits.tsx`). Not done: opening her in a particular motion from there.

## Campus walk (beta: the three.js `campus.html` on every device, the Unity `campus-full.html` a link on computers; `docs/campus.md`)

Milestones and status: `docs/campus-roadmap.md` (GitHub milestone "Campus walk").

- **Play as anyone; talks become real exchanges with who you are** (#413) (2026-12-22, M2).
- **Members' rooms, and the wardrobe opens the costume changer** (#414) (2026-12-22, M3). Wardrobe spots **(ask)**.
- **Story chapters as quests with waypoints, chapter 1 first** (#415) (2026-12-22, M8, scoped).
- **Minigames from the story: tea, fishing, carrying boxes, rafting** (#416) (2026-12-22, M10). Each game's rules **(ask)**.
- **Scenes in place with the story's own cameras, no jump to the reader** (#420) (2026-12-22, M13). In the three.js
  port, item 33: part one (talks with you through each line's story shot, the turn kept clear, the blends: #851) is in
  (2026-12-30), part two (the depth of field and the pull-in: #867) and part three (members closing to the story's gap,
  then Watch for their chats: #870, #875).
- **A Unity version, after browser v1** (#419) (2026-12-22, M12; the browser stays the shared-link version).
- **The rhythm game on a stage, the live behind the notes** (#417) (2026-12-22, M11, flagship): decode the charts first.
- **Members make the story's motion on each line, and its expression** (#406) (2026-12-22): the motions are in
  `npcs.json`, not played; the story's EmotionData expressions aren't mapped onto the live face rig.
- **More places, a term picker, time of day** (#407) (2026-12-22, phase 2): doors into the story's own sets, the
  With×MEETS rooms, 102nd–105th rosters, day/evening/night/snow set versions. Door table **(ask)**.
- **A living campus** (#408) (2026-12-22, phase 3): members walking between spots on a navmesh on a day's schedule, two
  who meet playing a story exchange. Schedule **(ask)**.
  In the three.js port (hasu-campus `docs/three-js-port.md`, 2026-12-30) that's track A's item 6; the chats' staging is
  track B's item 9 part 2 (the Unity walk's `TalkStaging.BeginChat` / `ChatAt` / `HearChat` / `EndChat`: both members'
  motions and story faces on the chat's own clock, no tears, the heard chat's voice from its speaker and louder as you
  near). Part 1 (tears, blush, seated motions left out: #770) and part 2 (#846, 2026-12-30) are in.
- **The standing words in make_campus_npcs.py, and the motions not decided** (#925) (2026-12-31, left from #781): hasu-campus
  #207 matched `src/campus/standingWords.ts` as of #780; the site's words since, #878 (倒れ込, 倒れこ, 倒れる, ゴロゴロ, 膝枕,
  膝上) and #881 (転倒, 転ぶ, 転ん, 大の字, 上半身を起こ, 肩に頭を乗せ, 膝立ち, 膝をつ; Kosuzu's idol-step fall plays anyway,
  #898), go into `scripts/make_campus_npcs.py` (moved here from hasu-campus on 2026-12-31, #968, on the campus walk's
  slice), then `public/data/campus/` regenerated. With the generator here, hasu-campus #208's second half is simple: the
  generator writes the not-standing motion ids into `public/data/campus/` and `standingWords.ts` reads them. Not decided
  **(ask)**: 尻もち (04571, 04652, 07163), the plank (50220–50228), squats (しゃがみ), and motions that follow a left-out
  one (06831, 50226, 07333); none is cued in today's talks.
- **Performances on the campus** (#409) (2026-12-22, phase 4): The Buds in place on stage 38 is in (2026-12-30, the
  three.js port's items 10–14: #763, #772, #773, #776, #778), and the twenty hall and off-campus concerts (item 23:
  #819, #824, #826); left: With×MEETS streams in their rooms;
  other recordings on campus spots **(ask)** per case.
- **Venue figures left out** (#855) (2026-12-30, from #818): the scenes' own figures are drawn since #818, only those on
  `Mob001_AnimationController`. 104期OPENING!'s (04) two others (`Mob_Speaking`, `Mob_Woman001`) and the station plaza's
  (02) 13 passers-by (`Body_Mdl`, URP Lit, walking controllers) aren't: read their controllers (and root motion), export
  them as figures, check them against the broadcasts.
- **The follow camera in small rooms** (#798) (2026-12-30, from the port's item 20, PR #789): in a reference room's
  tight spot the wall behind her pulls the camera in to 0.4 m, into her hair (Kaho's room at its spawn). Port the Unity
  walk's room camera (`CampusBootstrap.Go`'s follow pitch per room, `Follow.castMask`) rather than tuning by eye.
- **Driving** (#411) (2026-12-22, scoped only): no drivable vehicle in the dump; a model from outside the game **(ask)**.
- **The Unity version at a Retina Mac's full window** (#703) (2026-12-27): `campus-full.html` renders at the screen's
  devicePixelRatio (2×), checked only at 1280 × 720, DPR 1; measure the frame rate, and cap it if it's poor. Since
  2026-12-31 the page is only kept to compare (#838), so this lapses with it.
- **Stop the Unity version after the overlap** (#838) (2026-12-31, #834): the three.js walk is the campus on every device;
  `campus-full.html` stays a link from it on computers for a while. Removing the page and R2's `campus-web/` is the
  user's call **(ask)** (hasu-campus is archived and its uploads stopped; `campus-web/` has been R2-only since #961).
- **The lake's trees and sky** (#900) (2026-12-31, #888): fishing and rafting draw 蓮ノ湖 from the reference's served
  outdoor scene but not its instanced trees (index.json's `trees`) or its sky (its program wants the viewer's cloud and
  streak pictures). Since #857 the campus draws its trees (`referenceFlora.ts`) and the lake loads by `ReferenceOutdoor.loadPick`,
  which leaves them out; its shadow programs now build for the lake's materials (three defines HAS_NORMAL itself).
- **Spring's petals and the reference's cherries in bloom all year** (#928) (2026-12-31, #857): while the reference's campus
  stands its 131 cherry trees stand in for the walk's blossom (29 on ours), so spring has no falling petals, and its
  cherries bloom in every month: petals from its trees, out of bloom outside spring, or as it is **(ask)**.
- **The streamed reference campus on real phones** (#929) (2026-12-31, #857): checked only in headless Chrome on an M5 Max
  (390 × 844 with touch: 219 draws and 0.99 M triangles at the gate road against stage 38's 151 and 0.55 M); the frame rate,
  GPU memory and the first frames after it comes in on an iPhone and an Android phone.
- **A ~275 ms stall every ~3.6 s in the three.js walk** (#835) (2026-12-31, found with the walk's diagnostics, #831): on
  the campus at the start, 274–284 ms frames come steadily with 3–5 ms of the page's own work in them, so the GPU or the
  browser takes the time. Seen in the VS Code browser on an M5 Max (desktop and 390×844 touch emulation); a Chrome
  trace should say what it is.
- **E on the field stage's thrust drops her under the deck** (#965) (2026-12-31, found with #948): the `curtain` act re-grounds
  whoever stands on the stage with `Ground.topUnder`, which misses the deck (y −14.58) and puts her on the field under it
  (−16.62); `floorsUnder` finds the deck at the same spot. The same before and after #948. The two differ twice:
  `topUnder` raycasts the parts' meshes directly (not through `cast()`'s per-part filter, so not the parts' `twoSided`)
  and keeps only normal y > 0.7, where `floorsUnder` takes |normal y|. Read the deck as Unity's Physics.Raycast does
  against the Unity walk's colliders, not by tuning the normal test.

- **Going down a flight, the follow camera hides her behind the floor she left** (#992) (2026-12-31, from #960, #990):
  the camera at her head's height sits just above that floor near the landing; teleport doors show it on the 2F
  hallway's own stairs. With #798's room camera (`CampusBootstrap.Go`'s follow pitch per room).

- **Sachi's line as a talk, and her skirt's seat, in the council room** (#909) (2026-12-30): she sits at the table
  (#903) without her line (the Unity walk's one-line resident talk, a view across the table) or a seat under her skirt
  (`SeatedCloth`).
- **The talk camera's "where you stand" checks** (#910) (2026-12-30): `talkCamera.ts` checks where you can stand with
  the camera's one-sided rule; the Unity walk's `WalkMask` sees both sides.

- **Far members' skirts when their cloth stops** (#1001) (2026-12-31, seen in the code while on #997): past the nearest
  level of detail `CampusMember.setLod` stops her cloth without `CostumeCloth.reset()` or a `pose()` each frame (the live
  viewer's and MV player's way), so her skirt keeps its last simulated shape and its RotationConstraints stop following
  her thighs. Fix as `liveCast.ts` does; check with a member walking away past 18 m.

- **In a member's room the follow camera drops into her hair (seamless)** (#1030) (2026-12-31, from #1024): 0.40–0.52 m
  in 8 of the 9 reference members' rooms when the line behind her leaves through a wall (3.4 m with `?seamless=0`).
  Likely `SuiteStream.cameraMay`: the dorm corridor's box holds every member's room, so behind a room's wall counts as
  the corridor and every surface stops the camera. Arriving by link is fine since #1024 (at the door, facing in).

- **The reference's festival floats over the story's courtyard** (#1064) (2027-01-01, left over from #1053, whose grass
  now stands on the story's sets): its urns by the walkway float 1.1 and 1.56 m, its stalls round the courtyard 0.13-0.33 m
  (one 1.6 m, over stage 38's courtyard ground the sets hide without covering). The stalls and urns could move, but their
  wares, arches and the urns' domes are in merged streamed meshes; moving the props alone pulled them apart. Needs the
  user's call: move the whole festival with the ground, or leave it as the reference placed it.
- **The reference's trees for its own courtyard stand in the air over the story's** (#1065) (2027-01-01, found on #1053):
  its placed trees on its courtyard copy's trunks (`court_main_tree_*`, which the walk doesn't draw) float 1.3-1.7 m over
  the story's courtyard, beside the story set's own trees. Leave them out as `court_*` is.
- **The reference's trees stand under the story gate set's grass, crowns at her chest** (#1080) (2027-01-02, found on
  #1059): at (12, −1.26, 30) its `forest` trees stand 0.87 m under the gate set's grass, so their crowns hang 1.2 m over
  her feet and the follow camera stands in them; the avenue's row stands 0.71 m under. Of 571 of its trees in the
  campus's middle, 236 stand over 0.3 m under the walk's floor, 141 over 0.3 m above it. Decide with #1065: stand them
  on what's drawn (as #1066 did for the grass) or leave out those the sets' own trees stand in for.
- **A patch of ground by the east bank drawn flat dark, unlit** (#1054) (2027-01-01, same audit): at (55.3, −2.83, −56.5)
  in the walk's space, below the bank with the railing. Which mesh it is, and why it's unlit, isn't known yet.

- **The camera outside a room sees past its side walls** (#1076) (2027-01-01, left over from #1056): in a room the camera
  goes out through the wall behind her (#798), so turned round in a small room it stands up to 2.6 m outside and the
  page's background shows past the side walls (the dorm and school stairs, the lesson room, the classroom corridor,
  Kozue's and Megumi's rooms). Changing the camera's rule in rooms is the user's call.
- **The classroom corridor has no side walls by the school stairs** (#1077) (2027-01-01, left over from #1056): its model
  has none along its last 3.3 m (x −1.9 to 2.4): open from floor to ceiling on the side away from the stairs, and a 0.9 m
  gap between its wall and the stairs room. The reference leaves both open; closing them would be composed walls (the
  user's OK).
- **The lakeside's pier isn't floor** (#1073) (2027-01-01, found checking #1058): its deck (the reference's
  `story-lakeside`, drawn) never comes into her floor, though `isFloor` would take it; she walks up to it on the bed and
  its posts stop her. The fishing game's pier is its own and works.
- **Thin cracks of the void along road edges and tree bases; gaps in the station's backdrop** (#1061) (2027-01-01, same
  tour): road edges at (−109.9, −21.03, 211), tree bases at (10, −0.89, 90), Kanazawa Station east plaza's backdrop.

## Story reader (`index.html`)

- **Project SEKAI picker pictures: nothing flags them out of date** (#895) (2026-12-31, from #893): `pjsk/thumb/` (26,
  `scripts/render_pjsk_thumbs.mjs`) isn't in `check_costume_thumbs.mjs`, so a model exported later has none (its tile keeps
  the plain card) and a change to the stand-ins' drawing doesn't flag them. Record them in that check, or at least check
  every `pjsk/models.json` id has one; the user's call.
- **Cast swap: constraint weights by true slerp** (#598) (2026-12-26, from #428): `sekaiRigDriver` blends each constraint
  by its weight with three's slerp (Airi's skirt AimConstraints, 0.25–0.7). Unity's `ConstraintJob::ComputeConstraints`
  (2022.3.62f2 editor binary) calls no `acosf` / `sinf`, so its blend is something else. Read it or measure it in
  Unity; change the approved port only if Unity disagrees.
- **Top mip levels upload during the opening** (#385) (2026-12-21; docs/story-reader.md "What ASTC costs the CPU"): with
  ASTC sets, props and backgrounds (#369, #377), 103-ep15-part1's line 1 voice came 1 s later than with `?astc=0` (6.6 vs
  5.6 s, CPU slowed 4×), its main thread busier and with more long tasks; 105-ep6-part5 showed no delay. Suspected: the
  `_mip0` / `_top256` upgrades start at the gate, one texture per frame. To check: hold the props' upgrade until the voice.
- **Memory within a part, and Safari reloads in the load reports** (after #211, 2026-12-17; docs/story-reader.md "Memory
  on phones"): a part change now frees the last part's models, but a part's own peak is its whole cast (105-ep6-part6:
  679 MB of JS, 509 MB of GPU textures in Chrome). About as much JS as GPU memory is three's decoded texture data, kept so a
  lost context can re-upload it; freeing it after upload needs the stage rebuilt on `webglcontextrestored`. Not checked on
  a real iPhone. How often tabs are killed is counted since 2026-12-18 (docs/monitoring.md, "Tab ends"). Five BGMs
  105-ep6-part5 names are missing from the bucket.
- **Crackly audio on an iPhone while a part loads** (#193) (2026-12-17; docs/story-reader.md "Slow networks"): the
  user hears everything (music too) crackle and chop on Chrome for iOS over slow cellular until the part has loaded. Not
  reproduced: Safari in the simulator renders it clean (0 dropouts in its own recording, even with the Mac's cores busy),
  and WebKit ignores `latencyHint`. Next: the user's screen recording with sound, and whether turning the 3D stage off
  makes it go away (load on the phone vs. the audio path).
- **The slow-link test for the BGM-first hold, on a phone** (#213) (2026-12-18; docs/story-reader.md "Slow networks"):
  `slowLink` (src/engine/slowLink.ts) reads the link's speed from the fastest same-origin file's first-to-last-byte time; the local
  link has no TCP slow start or loss, so whether a fast phone link with long round trips reads as slow (and pays about
  two round trips on line 1) isn't known. Check on a real iPhone (Safari's Resource Timing) on Wi-Fi and cellular.

- **105-ep5-part7's school gate, a shade off** (2026-12-18, after #131): with the paraffin on Ceras since #131 (the novel
  capture had drawn her without its mask), the recording's hair is still a little more golden ((92, 82, 78) against
  (95, 86, 83) under the novel overlay) and her white collar a little brighter ((88, 91, 84) against (70, 78, 65)).
  105-ep6-part2's 屋外夕方 matches within 3 levels, so it's specific to this scene; not looked into further.
- **Novel mode: no English for 102期** (#129) ("Novel mode" in `docs/story-reader.md`, #98, #128): no translation of *Shades
  of Stars* (`10250101`–`10250108`: Hasu-KO 404s, Idol Story and Riimuda don't cover it).
- **Fades on a portrait phone cover the subtitle band (ask)** (#130) (#112, 2026-12-17): the fade layer covers the whole stage.
  Since #194 (2026-12-17) a portrait phone's stage outside full screen is the 16:9 picture with no band under it, so only full
  screen's letterbox bars are covered, which is intended; #130 can likely be closed (the user's call). #124 (2026-12-17)
  doesn't change it: the subtitles stay over the fade layer, as the game's message is over its fades.
- **Subtitles stay up after the voice ends (the user's call, don't change without asking)** (#248) (2026-12-18,
  undoing #228's auto-mode hide): the game empties a voiced line's text when its voice ends (90% of voiced lines, a median 0.93 s before
  the next; "Message text" in `docs/story-reader.md`), so over a fade to black after a line the reader keeps text the
  game has cleared (#124). Hiding it blinked the subtitles out at almost every line in auto mode.
- **Checked only in emulators so far** (#120): the opening movie's audio unlock on a real iPhone (#92, headless Chrome only), and
  the CRI reverbs on Android Chrome (#115: desktop Chrome and the iPhone simulator matched).
- **Line snapshots after a manual read** (2026-12-18, after #132): a line's snapshot holds the build's (auto mode's) values
  for the camera and background, and read in order the reader keeps only the moves it carries or the line opens with
  (`carriedMove`). A field the line doesn't move (a background a `背景表示` killed mid-pan on the line before, read for
  longer than the script waits) still cuts to the build's value at the next line.
- **103 Episode 10 Part 6 line 21 vs its recording** (2026-12-16 audit): the 2023 recording shows Rurino full length in
  front of the hall set; the script's camera is a bust-up (−5.83) and no camera on that line gives the recorded framing,
  so the recording most likely used an older script. Nothing to change unless an older script turns up.
- **The club rooms' TV screen: near black, grey in the game** (#133) (2026-12-15; re-checked 2026-12-26: line 71's Kaho
  is fixed). 103-ep1-part5 line 35's dark area is `TV_screen` (`Sc_pp003_Screen`, URP Lit, base 0.086): the recording
  shows 148 grey, the reader 22 (story props' URP Lit drawn unlit), and URP Lit with level9's light, ambient and skybox
  reflection gives 55 (a local experiment through the lit port: `agents/story-133-urp-lit-props`, not shipped: it
  relights 64 props). Next: a Unity oracle render of the set lit as level9 is; the issue has the numbers.
- **Tears: per-costume model state** (#323) (2026-12-20, left over from #125; "Tears" in `docs/story-reader.md`): the game
  keeps a model per costume, and a hidden one's Animator may keep or reset its state; the reader keeps the cry levels
  per character.
- **Motions on a jump to a later line** start at `@l` when an earlier line started them (`motionStartFor`); the game
  seeks them to the line's message like line 1's (`OnSkipAnimationCorrector`, "Story motions" in `docs/story-reader.md`;
  line 1 does since #126, and Next before the line before has played out since #182), and a jump that keeps the same
  motion running restarts it at the snapshot pose since 2026-12-21. Jumps now restore immediately, including Prev
  and the slider (`SetMotionImmediately` with `isBackward`); the remaining gap is seeking earlier commands to the
  message time on later lines.
- **One costume pipeline.** (#121) `export_costume.py` is the one costume exporter (2026-12-16: it took
  `meshCategory`, the glTF alpha hints, sparse morphs and `_materials.json` from `export_live_costume.py`,
  which is gone), and the choreo viewer loads `3d/costume/` like the story reader; the 475 re-exports were
  uploaded on 2026-12-17 (1,892 files, 3.3 GiB gzipped, checked byte for byte). Left: a week after that
  deploy (browsers cache 7 days), delete `live/costume/` (4.73 GiB) and the 4 unused
  `*_Eye_highlightmain.png` in `3d/costume/` **(ask)**. The bucket's `_avatar.json` were carried over:
  today's `export_live_avatar.py` writes different ones (`twist`, finger-muscle axes), a change of its own.
- **Re-bake motions with Unity's centre-of-mass rule.** (#127) The story motions and the five 2023 lives
  (`mrs_smd.py`) were baked with the old midpoint rule (hips up to 3 mm off; `docs/story-reader.md`). The
  user agreed (2026-12-11) to fold this into the next motion export rather than re-export for it alone. The 488 mirrored
  motions re-exported on 2026-12-16 (`docs/story-reader.md`, "Motions") have it; the store's other 2,045 (of 2,533) don't yet.
- **Known gaps** (#134) in `docs/story-reader.md`: Tsukasa's extra Eye submesh, cloth for the 8 NPC costumes without a `live/cloth/` file (`export_live_cloth.py --ids`), and a
  fallback for Sachi's missing mini icon.
- **Project SEKAI cast** (#135) (`docs/pjsk-cast-swap.md`): the stage light's shadow colour/threshold, the
  Eyelash pass, helper bones; hand props stay on the hidden rig's hands in the live viewer (the story reader moves them since #49); two characters cast as
  the same model share one face-shadow state.
- **pjsk-hasu's vendored `cloth.ts`** (#160) needs a resync with `src/engine/cloth.ts` (moved from `src/live/` in #8)
  since #3; it has changed again in #19, #20 and #24.
- **Costume cloth, what's left after #136 (2026-12-23)** (#501) ("Costume cloth" in `docs/live-viewer.md`; Unity oracle
  captures of #136 in that worktree's `.inspect-tmp/b136/cap/out/`, older ones in `.inspect-tmp/cloth-seated/`, `cloth50/`,
  `seated-ridge/`):
  - Izumi's `3024105101` mantle seated (`mot_00_20911`) is 1.2 cm RMS off Unity with every constraint on, though each one
    alone pairs within 0.5 cm (collision the most, 0.43–0.50); in 慌てる 0.25 cm.
  - The PJSK cast swap's RotationConstraint in `castSwap.ts` (#21) could reuse the oracle-checked
    `RotationConstraints` in `cloth.ts`, which also handles unaffected axes and weights from the rest pose.

## Front page (`src/Home.tsx`)

- **Gacha animation: its see-through canvas makes glows darker than the game's?** (#437) (2026-12-22, from the three
  r187 upgrade): the canvas is transparent over a black page, so an additive glow over its empty parts shows about
  src·a³ (r170's AdditiveBlending alpha, kept) where the game's opaque frame shows src·a. Check against the footage; an
  opaque black canvas would match the game.
- **Calendar: a week view, a whole-期 overview, story chapters and events** (#275) (2026-12-19): the calendar page
  (`calendar.html`, docs/ui.md "Calendar") starts with a month view, as the user chose; the week and 期 views, the
  story's chapters, events and campaigns, and the home menu's launcher picture for the selected day are put off.
  Which of them and how is the user's call.
- **The 2023 club-room props left out** (#175) (2026-12-17; narrowed 2026-12-23 when #171 mapped 10, 16, 21, 114, 115,
  118 and 120 onto final prefabs, 114 at a position fitted to the broadcast, and 2026-12-25 when 112/113 became parts of
  077): 129 (wm-20240302, -0330; not identified) and 27. The game's own data for those ids would settle them. Ruled
  out: the final liveprops (1–106), the iOS dump and R2606002 iOS catalog (`3d_prop_` up to 106), the MEGA folder's
  other files, the 5.1.0 code (no remap). Leads: the Android catalog and bundle dump (`data-inspect/android-dl/`, never
  indexed), the 4.12.0/5.0.1 apps in MEGA `Apps/`, a 2023–early 2024 catalog or masterdata from the community (never
  the `llll-card` bucket).
- **Gacha collection: level and skill-level sorts need training** (#375) (2026-12-21): the collection (beta,
  `collection.html`) leaves out the game's level, skill-level and training-count sorts, because the simulator doesn't
  train cards and every card would tie. They'd need training in the save first (docs/card-viewer.md, "The collection").
- **The game's home screen and menu, on hold** (#155) (draft PR #95, branch `home-game-menu`, worktree
  `.claude/worktrees/home-game-menu`; 2026-12-16). The front page's first screen as the game's home: the wallpaper full
  screen, the game's footer (Back, MENU, Home) and the home menu MENU opens, with スクールアイドルコネクト (lives) and
  活動記録 (story). Built on #88, reviewed, CI green. The user doesn't like how it looks, so it isn't merged; ask what
  to change before picking it up again. An earlier version (a tab over the site's own page) was dropped too: the menu
  looked good, the tab looked out of place. What's done and reusable:
  - Everything read from the game, written up in the branch's `docs/ui.md`, "The game's home": the HeadFootCanvas
    prefab (Footer / CommonFooter, HomeMenu) from the APK's built-in `data.unity3d`, read with UnityPy and type trees
    generated from the game's `libil2cpp.so` (`TypeTreeGeneratorAPI`; pass assembly names without `.dll` and align
    `m_Enabled`, `.inspect-tmp/home-menu/tools/tree2.py`, full dump in `.inspect-tmp/home-menu/prefabs.txt`); the menu's
    open/close tweens disassembled (`HomeMenu.PlayOpenAnimation` 0x4B2AAF4, `PlayCloseAnimation` 0x4B2ADD4); the MENU
    button's ☰→✕ clips decoded (FooterMenuBtn_In / _Out).
  - `scripts/export_home_menu_ui.py` exports the footer and menu sprites. Four are new and only in the main checkout's
    `public/assets/live/ui/home/`, not the bucket: `ui_footer_bg`, `ui_footer_returnbtn`, `ui_footer_homebtn`,
    `ui_homemenu_contentwindow_kado60` **(ask)** before uploading.
  - Screenshots (phone, small phone, desktop): `docs/media/home-game-menu/` (docs media); landscape and interrupted
    close in `.inspect-tmp/home-menu/shots/`.
  - 2026-12-20: its MENU button, window, tweens and banners were ported into the beta's navigation (branch
    `agents/home-nav`, `src/home/HomeNav.tsx`, docs/ui.md "Navigation"): MENU in the phone's bottom bar and the wide
    header, the menu over the site's own page. Not the wallpaper home screen or the footer's Back/Home.
  - The branch also removes #88's wallpaper entrance and has two fixes worth keeping either way: the front page's clips
    load only once on screen (`src/home/clips.tsx`), and `HOME_UI` lives in one place.

## Repo and infrastructure

- **The campus port's shared code checked on main: its tests in CI, the thumbnails re-recorded for LiveCast** (#774)
  (2026-12-30): the shared slice's `ci.yml` and `data_cache/costume_thumbs.json` are older than main's, so the steps for
  `src/live/venueBatch.test.mjs` (#763) and `src/campus/*.test.mjs` (#773) and the record of the 474 thumbnails re-rendered
  through `liveCast.ts` (#772, 0 changed) were left out of the landings; add them, and rename `live-viewer.md`'s
  `LiveStage.stageRoot` / `placeItems` / `applyPose` to `LiveCast`'s, when that code reaches main. Meanwhile PRs to
  `beta` check the thumbnails' inputs against their base, not the record (#815, 2026-12-30).
- **Serve the assets from Cloudflare R2** (#753) (2026-12-29): switched 2026-12-30 08:40 UTC (`SIGNING_MODE=r2`;
  `docs/asset-server.md`, "Cloudflare R2"). Monitoring moved to Cloudflare's analytics (the admin's Overview, the hourly
  hasu-cf-watch and its alerts; `docs/monitoring.md`, "Cloudflare"). Left: re-check live load times around 2027-01-02 (the first day after the switch: live
  p50 4.1 → 6.1 s, p95 18 → 31 s, as returning visitors re-downloaded everything under the new domain, median 0.7 → 5–24 MB
  a visit, with the edge cache still filling; first bytes unchanged), and an iPhone Safari playback check. (The Cloud CDN
  was retired on 2026-12-31 with #755.)
- **Run the GCP drift check on a schedule** (#883) (2026-12-31, from #757) **(ask)**: `scripts/gcp_drift.py` runs only
  by hand, with someone's gcloud account (`docs/asset-server.md`, "GCP drift"). A daily Actions job like the Cloudflare
  plan needs a read-only service account (Viewer + Security Reviewer) reached by Workload Identity Federation from `main`:
  a GCP IAM change, the user's call.
- **Lock screen controls** (#737) (2026-12-28, from #735): the lock screen shows what's playing (`src/nowPlaying.ts`), but
  no Media Session action handlers or `playbackState` are set, so its play / pause is the browser's guess at an <audio>
  element. Check on an iPhone, then wire each viewer's play / pause (and seek / next) to it.
- **The standalone app** (#653) (2026-12-27, `docs/standalone-app.md`): the site as an installed PWA on phones and desktop,
  with the game's shell, full English, downloads on demand that play offline, and a beta app. Landed 2026-12-27: a real
  PWA (#654), downloads and offline (#655), beta and stable channels (#656), and the first parts of the game shell (#657:
  the title screen and Settings, beta only) and English (#658: the UI language, English live names, the audit; then
  #684: venues, the reader's places and BGM titles and 102期 Shades of Stars as credited machine translation, so the
  audit finds no Japanese on its ten screens). Left on #658: the generated masterdata table, the coverage report, and
  captions for the menu's 本日配信 badges (pictures with Japanese baked in). The rest of the shell (#657).
  Electron or an Android APK only later, in a separate repo.
- **Stage tab: names, not ids** (#579) (2026-12-26, from #543): the admin's Stage tab lists stages, songs and cards by the
  game's ids; the names are in the beta's `public/data/idol-stage/`, behind its sign-in (`docs/monitoring.md`, "Stage reports").

- **Python Unity runs on the heavy lock** (#610) (2026-12-26, from #600): `export_live_cloth.py`, `export_pjsk_avatars.py`
  and `unity_cloth_export/check_rotation_constraint.py` start Unity without `holdHeavyLock(…, { kind: "unity" })`, so
  they can run beside another Unity (CS2012) or an exclusive measurement, and the lock keeps no memory back for their
  growth (since 2026-12-28 it admits by memory). Launch Unity through a node wrapper like
  hasu-campus's `tools/run_unity.mjs`.
- **`story_capture.mjs` varies run to run** (#159) (2026-12-16): a line's motion starts at a slightly different moment each
  capture (105 Episode 4 Part 3 line 1's Kosuzu pose; 103 Episode 4 Part 2 line 24's えだまめ motion about 1 s off in one
  run, not in another), on `main` as on a branch. Compare a motion's timing over two or three captures before calling it
  a bug; holding the stage clock until the gate opens (above) may also fix it.
- **Old-history branches** in the main checkout (never push one: the local pre-push hook refuses them;
  port by cherry-picking onto `origin/main`): `live-player` (otaku mode, ported as `otaku-mode` on 2026-12-19;
  kept for reference), `vr-spike`, `wm-megumi-airi`, `hime-renders` (WIP render tools), `fes-subs` (above)
  and `pjsk-cast-swap-port` (the Project SEKAI story videos, below; its commits carry the old identity,
  so a port rewrites them). `live-export` was deleted on 2026-12-14: `src/live/videoExport.ts` replaced it.
- **Cloud CDN, after cutover (ask)** (2026-12-18): live since 01:15 UTC (`docs/asset-server.md`, "Cloud CDN"). Report
  the first 24 h (byte/request hit ratio, fill bytes, egress vs the $275.86 of Dec 8–16, 403s, signer 5xx), keeping
  in mind that day 1 starts cold and every returning viewer re-downloads once; judge the hit ratio on days 2–7. A week after a stable
  cutover, propose (don't do): removing the GCS signing path (unversioned requests still use it), tuning the $50 budget
  and the 500 GiB/day alert.
- **Beta for testers, then a wide release** (#206) (2026-12-17): decided and built, `docs/beta.md`: a standing `beta`
  branch served by `hasu-beta`, testers on the admin's Testers tab, an in-app feedback button into the admin's
  Feedback tab; a feature reaches `main` when the user says go and no blocker is open. Deployed 2026-12-17 behind
  Google sign-in; the character viewer (#161) and My camera (#187) are in it. 2026-12-18: per-tester invite links
  instead of Google sign-in (a friend's suggestion: no Google account or OAuth test user per tester, and Google
  blocks sign-in in the embedded webviews some chat apps open links in), #246, merged and deployed with the
  user's go-ahead.

## Project Sekai MVs (`live.html?mv=`; `docs/pjsk-mv.md`)

- **The MV section** is on the site since 2026-12-27 (the user's go): the player and its song list behind the front
  page's stamp, no tab. Left:
  - **The site header and phone menu in the player** (#642) (2026-12-27, from #641's review): `useSiteNav` as LiveViewer
    has it; the player still has only its Home link.
  - **Load reports for `?mv=`** (#643) (2026-12-27): only `?live=` starts one, so slow MV loads don't reach the admin.
  - pjsk-hasu is redirected and archived last (**ask** before pushing there).
- **Against the official videos (2026-12-21)**: all 147 MVs with a video compared; fixed on the branch and in beta the
  light controllers, light-shaft alpha, hidden dancers, smoke shaders, the camera's height adjustment, Euler rotation
  orders (upright guitars) and int fields (screens showing the dancers). Left, per the report in the main checkout's
  `.inspect-tmp/mv-compare/all-1220/REPORT.md`:
  - **Backdrops and set pieces** (#365) and **crowds, penlights, single effects** (#366): re-run 2026-12-25 on the 37 MVs
    they list. Most backdrops, the green panels, the extra set pieces, the screen content, the fire and the fireworks were
    fixed by earlier PRs. PR #578 (in beta-slice/pjsk-mv; the beta rebuild waits on beta-slice/gacha's conflict with main)
    adds the crowds' penlights (21 MVs), the decorations' lens flares (all 12 MVs since #575, PR #612) and Force over
    Lifetime (glow's rain). Left, each its own issue:
    - Particle Trails played since 2026-12-26 (#571, PR #606). Left: **Unity's particle randoms** (#607: worked out
      from the engine on 2026-12-26 and written up in docs/pjsk-mv.md, "The randoms"; a cone's in-cone random direction
      (PR #632) and gravity curves read at the system's time (PR #636) put Regulus's stars on the video's paths within
      small offsets; the full particle-for-particle port is left), **スイートマジック's
      streamers** at 86 s fewer and shorter than the video's (#608), and **trail leftovers** (#609: draw order against
      the particles, moving world-space trails evaluated each frame, ribbon edge cases).
    - **Particle Noise and Collision** (#572, 173 and 21 MVs; Unity's noise function isn't public: **ask** before a lookalike).
    - The light control groups' ColorTrack / IntensityTrack played since 2026-12-26 (#575, PR #612; the six held MVs'
      flares uploaded). Left: **Regulus's faint truss-light crosses at 12–18 s** don't show (#619: the flare drawing,
      the control values match those at 60 s, where they do).
    - **TextMeshPro text tracks** (#576: おこちゃま戦争's wall of lyrics).
    - **The penlight pattern-texture variant** (#573, Hello, Happy World! only).
    - **Same-named siblings share a stage node id** (#574). The effects exporter's side was fixed with #571 (2026-12-26:
      a repeated name gets `#2`, `#3` … in its id, clips bind the first; 458 particle systems in 36 MVs); the stage
      exporter's is left.
    - **Single-MV mismatches** (#577: Marshall Maximizer's hexagon wall, Tondemo Wonderz's screens, I'm Mine's hidden
      crowd, 好きなことだけでいいです's missing pan wall, STAGE OF SEKAI's fireworks, ルーマー's soft focus at 57.8 and
      116.7 s (and KILLER's hand at 49.4 s: foreground in front of the focus sharp in the videos; what's ruled out is on
      #577), small ones in KILLER and メリュー). 2026-12-26: エンヴィーベイビー's balloons fixed by particle curve wrap modes
      (PR #631; **the 77 MVs' re-exported effects wait for the bucket upload**, staged in
      `~/.cache/hasu-web-reader/mv-577/upload/`); 好きなことだけでいいです's giant props aren't a fault (the video has them too,
      other particles).
    - **Particle leftovers found with #577** (2026-12-26): a Speed Modifier curve applied as its value now instead of
      integrated with the velocity (#628, 72 systems in 17 MVs); Max Particle Size not applied (#629); 好きなことだけでいいです's
      camera rays drawn as wide wedges (#630).
  - **Lighting and post differences**: #367 closed 2026-12-25 (PR #565, in beta: the light components' prefab values, the
    game's depth of field; #566 closed 2026-12-26: the 3.0.0 data, not a fault, the upload predates the MV's remake). Left:
    - **私の恋はヘルファイア's see-through dancer** at 46 and 121 s (#567).
    - **Blur weaker than some uploads** (#568): the effects' own CoC target.
- **MV field audit** (#398, 2026-12-22): the exports checked field by field against the player (`docs/pjsk-mv.md`, "The
  field-by-field audit"). Fixed on the branch and in beta: fog, foreground blur, floor reflections (planar too),
  effect light and keywords, clip choice, post track types, int curves, CopyTransform and StageObjDrawCameraSelect
  (these two and the planar reflection checked against the game's code and the videos 2026-12-26, #602),
  material channels, texture-only shaders, particle modes (world-space ones on a moving binding too), Unity's built-in
  meshes, monitors, sprites, ShaderProperty and skinned meshes in effect prefabs, effects on the sub camera's rig. Left:
  - **Sitting and guitar bodies** for the Original tile's PJSK dancers (35 and 42 MVs): `sit_body` / `guitar_body`
    spring-bone settings (`docs/pjsk-mv.md`, "Sitting and guitar bodies"); low value while that tile wears base costumes.
  - **Stretched billboards' camera velocity** (6 systems in 0368): Unity's `Camera.velocity` needs frames a batchmode
    oracle doesn't run; measure it in a played scene, then play it.
  - **The dancers' light and character tracks** (2026-12-24): DirectionalLight shadow colour, threshold and HSV,
    specular colour, `CharacterPartsAmbientLightTrack` (28 MVs), `SpringBoneSlowTrack` (7), `WaterEyeTrack` (52):
    the game's values are for PJSK shading, not the Hasu toon. The user wants them mapped (2026-12-24): options being
    prototyped behind the dev flag `?charLight=` (uncommitted, in the `pjsk-mv-spike` worktree on 2026-12-25), compared
    with the official videos. Where no clip sets them, the fields hold the light prefabs' values (PR #565).
  - `MeshEnable_*` clips on the Character tracks (13 MVs): two objects the game builds at runtime, unknown
    (`docs/pjsk-mv.md`, "Hidden dancers and props").
    `scripts/check_mv_coverage.py` lists what's left and fails on a value nobody has checked; run it after each export.
- **Insert copies against the official videos** (#392, 2026-12-22): the copies and override tracks of 26 MVs play
  (`docs/pjsk-mv.md`, "Insert copies"); 0091 and 0277 match their videos, the other 24 have no official upload yet
  (mostly JP-only songs). Compare them when the videos are downloaded.

## Side quests (off `main`, CLAUDE.md "Workflow")

- **VR on Quest 3** (`vr-spike`, native Unity): a first APK runs a dancing member. Waiting on the user:
  Meta XR Core refuses Gamma colour space, so either emulate Gamma in the shaders or drop Meta's SDK.
- **SIFAS dances** (`sifas-motion`, draft PR #4): in the beta lane since 2026-12-19, never `main`;
  `live/sifas-so1060` re-exported and uploaded that day. Next candidates: eye/gaze tracks, Smile/Laugh and a venue.
- **Otaku mode** (`otaku-mode`, draft PR #267, ported from `live-player` on 2026-12-19): in the beta lane, never
  `main`. Its own follow-ups: per-song BPM (the crowd is on `main` since #7); its HUD still has the pre-redesign
  look (slate buttons, a teal selected view), not the site's #253 controls.
- **Project SEKAI story videos**: the user wants every story part rendered with the PJSK cast and
  uploaded unlisted, in batches they start by hand. The pipeline exists only on `pjsk-cast-swap-port`
  (worktree `pjsk-port`, last commit 2026-12-10): `scripts/pjsk_series.ts`, `render_story.ts`,
  `youtube_playlist.py`, `pjsk_bake_motions.py`, `tools/unity-retarget/`, and hand props in Unity's
  normalized hand frame. Keep that branch; it isn't superseded by the cast swap on `main`.
- **The Megumi practice clip** (2024-04-06 With×MEETS 「みらぱだって練習してるし！」, ド！ド！ド！): that stream is
  video only, so its dance has no motion. Open question from 2026-12-14: find the same choreography in a
  recorded stream or concert to drive it instead.

## Decided against or parked

Don't re-propose these without the user asking.

- **Server-side shared clips** (Discord video embeds of a clip recorded in the sharer's browser): built,
  then removed in favour of timestamped links and the local MP4 export (`docs/asset-server.md`, "Local
  capture & offline MP4 export").
- **Live capture recording** and its canvas-resize problem (the old `docs/choreo-viewer-followups.md`):
  the recorder is gone; the offline export renders at a fixed size.
- **Idol camera icons by story year**: the user said to leave the game's current face icons (2026-12-10).
- **"Hime Garden Party" sign** for the all-Hime render: dropped as too fiddly (2026-12-14); the attempt is
  on `hime-renders`.
