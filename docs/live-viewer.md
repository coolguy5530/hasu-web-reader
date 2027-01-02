# The live viewer (Fes×LIVE and With×MEETS)

How the choreo viewer (`live.html`, `src/live/`) replays the game's streamed lives from their motion
recordings: which lives exist, the ALST and MRS recording formats, With×MEETS and its subtitles, the
cameras, the venues and their lighting, the archive list and the cast editor. The costume models and
the humanoid maths it shares with the story reader are in `docs/story-reader.md`; how the files are
stored and served is in `docs/asset-server.md`. Most RVAs here are the 5.1.0 client's, but not all
of them say so: grep both `dump.cs` files for an RVA before disassembling it (`docs/game-data.md`).

## Which lives we have

**Fes×LIVE coverage (2026-12-08).** The archive list (`get_archive_list`, live_type 1; gam0454's
`serverdata.db`, chocoie's `archive.json`) has 29 Fes×LIVEs, 26 of them concerts (the 3 Fes×ReC
screenings aren't). Members' motion was live mocap, so choreography exists only in the stream
recordings: the show timelines (`3d_timeline_*`) hold stage and camera clips, no humanoid clips.
- **Motion.** ALST (2025-05-29 on) and the older Monobit MRS (`.iarc` index + `.ias` segments, 2023-10
  to 2025-05, mostly community captures credited to `yyflll` / `case`); `assets.chocoie.com/archive`
  (Localify's replay source) serves 89 ALST and 76 MRS recordings. `archive/alst/` in the bucket has
  the five ALST concerts: Bloom Garden Party (from the MEGA copy) and 撫子祭, A Day in Summer Light,
  竜胆祭 and The Buds after Snowmelt (mirrored from chocoie with `.inspect-tmp/tools/fetch_alst.py`,
  every playlist segment checked). 20 concerts are in the viewer (`live/fes-<yyyymmdd>[-2]/`,
  `public/data/live_index.json`): those 5 with `alst_export.py` (motion, `--faces`, `--subbones`,
  `--items`) and all 15 MRS-era ones with `mrs_export.py` (see "MRS recordings" below; the 2023 ones
  use another motion packet). chocoie's copies of 2023-10-30 第1部 and 第2部 miss segments, shown as red
  gaps on the timeline. The six 2023-05 to 09 concerts have no recording anywhere we know of.
- **Run the live exporters from an up-to-date `origin/main`** (a worktree if the main checkout has
  others' uncommitted work): a pass from a stale checkout wrote costumes without `extras.unity` /
  `meshCategory` / tangents (flat shading, no member lighting; #26) and motion in world metres instead
  of avatar-root-relative / humanScale (#23), and had to be redone.
- **ASTC costumes.** The game's costume textures are ASTC 6×6 (Unity format 50, full mips, no
  streaming): ~22 MB of GPU memory per costume, against 100–200 MB for our PNG/WebP decoded to RGBA.
  `export_astc.py` writes `<id>_astc.glb` beside each `<id>.glb` with that data passed through as
  KTX2 (rows bottom-up as Unity stores them; the shaders compile with `UNITY_TEXTURE_ROWS` and fetch
  at the Unity UV), and the choreo viewer and the story reader load it where WebGL has ASTC. Its split
  (`export_astc_split.py`, #196) goes first: `<id>_astc_lo.glb` without the textures' top mip level, which the choreo
  viewer puts back from `<id>_astc_mip0.glb` once no costume is loading (`deferredMip0.ts`; the same frame as the
  whole `_astc.glb` then, checked pixel for pixel), members on stage first. On a slow connection it takes
  `<id>_astc_lo256.glb` (textures cut to 256 px) and `<id>_astc_top256.glb` instead (docs/choreo-viewer-performance.md,
  "Smaller, faster assets"). A costume unloaded while its top levels download aborts the download, and an offline render
  (Export MP4, `live_capture.mjs`) waits for the top levels of the costumes on stage (`timedReady`). `export_costume.py`
  writes all five after each costume (`--no-astc` skips them); upload them with the `.glb` (docs/asset-server.md).
- **Venue.** The archive details' `live_location_id` is the stage number (`3d_stage_<n>`, names in
  masterdata `livelocations`), exported with `export_live_stage.py` and set as `index.json` `stage`:
  BGP 39, The Buds 38, 竜胆祭 37, A Day in Summer Light 36, 撫子祭 35, 105期OPENING 33, the 2025-01
  play-offs 30, AUTUMN LINKED CARNIVAL and 蓮華祭 26, TWINKLE STAR 2. Scene names are zero-padded
  (`3d_stage_02`). The 2023 to 2024-04 concerts have location id 0; their venues were matched by eye
  (archive video frames against the exported scenes; names from masterdata `livelocations`) and set
  with `mrs_export.py --stage`: 10月度 第1部 19 (Halloween), 第2部 18 (autumn decoration), 11月度 21
  (金沢城公園), 12月度 22 (projection mapping), 1月度 23 (石川県立図書館, the "Special Thanks LIVE!" banner),
  2月度 25 (winter decoration), 3月度 26 (八重咲ステージ), 104期OPENING 04 (卯辰山公園). **The stage timelines'
  ids name the venue too** (`<program><stage><variant>`, below): they agree with every venue from the data and
  every eye match but three. On 2026-12-15 12月度 moved from 01 to 22 and 3月度 from 22 to 26, the stages their
  timeline ids name; the archive agrees (12月度: the blue projection-mapping stage with the organ pipes; 3月度:
  the wooden organ hall), and the eye matches had been the least certain (dark frames). 第2部's ids name stage
  20, which isn't in `livelocations` or the dump, so it stays 18. Stages
  35, 37, 38 and 39 have identical character lighting and bloom (ChLight white ×1 at euler
  (45, 180, 0), the same `m_AmbientProbe` (unused, see Member shading), InspixBloomVolume 4 / 1 / 1.5 / 0.75, the values
  `memberToon.ts` `LIVE_LIGHTING` and `bloom.ts` `VENUE_BLOOM` use; `.inspect-tmp/tools/venue_lighting.py`
  reads them); only 36 (beach) differs, ChLight at 42.3° and an ambient about 1% brighter.
- **Show lighting.** Each concert's record lists its timelines (`timeline_ids` / gam0454's
  `archive_fes_live_timelines`: one per song, MC and other segment, e.g. BGP 21 for 7 songs). The
  final catalog kept them only for the last three concerts, so only 竜胆祭 (14/14), The Buds (13/13)
  and BGP (21/21) have all their timelines (`export_live_lighting.py` / `export_live_dmx.py`); every earlier 3D
  concert has 0 of them. Stand-ins (below) give 撫子祭, AUTUMN LINKED CARNIVAL 第2部 and 103期3月度
  `renderers.json` / `dmx.json` too (6 concerts as of 2026-12-15); the other 14 play with the venue unlit per song.
  Unlit, the hall's stage floor (26/35–39: `RS_LightBake_Ref`, lit only by the `_BaseColor` its timelines set)
  draws black; other venues' floors use their materials' own values (stage 18's is white, below). wm-20241128's
  floor (3d_stage_31, the hall's With×MEETS copy: the same floor material, RenderSettings and ChLight as 26, its
  probe `Reflection Probe_MC` ×1) draws black too, where the broadcast shows lit brown wood (#535). That is the dump's
  answer: Unity 2022.3 renders the game's own scene from the stream's fixed camera with the floor at (9, 6, 4)/255,
  as the viewer does (2026-12-25, `StageFloorRenderTest`), and nothing in the data lights it. The catalog has no
  `3d_timeline_*31*` (hall timelines exist only for 37–39), the MRS recording (`yyflll/20241128`, all 230
  segments) sends no CommandPacket, so no timeline starts, and stage 31's 138 beam decals and its lasers are
  stored disabled. ChLight on every layer or the ambient probe at intensity 1 wash it white or bluish white, not
  brown, so neither of those is the missing piece. Stand-ins don't fit either (tried 2026-12-25 at the user's request,
  as a fallback played for the whole stream, lighting and DMX, against the broadcast at 300 and 900 s): the house
  lights `0031049371` / `0031049391` turn the whole hall dark blue, the MCs `0031036371` / `0031036391` dim it to a
  grey brown, and under all four the floor stays near-black, where the broadcast shows the hall at its materials' own
  values with the floor lit. Stage 38's versions can't reach this floor (their floor track targets
  `Sc_bg038_Gakuen_all_00/…/stage_floor`, which stage 31 lacks). So in this stream the floor is drawn as the plain
  lightbake output instead, unlit like the hall's walls: wood texture × vertex colour × `_Default_LightMap`, without the
  light layers (its `_A_Lightmap_R` is white with no texture, which washes it out white) (`venueDressing.ts`
  PLAIN_BY_ARCHIVE, the user's approved exception, 2026-12-25). It comes out about 1.7× brighter and yellower than
  the broadcast beside the desk ((222, 160, 93) against (127, 82, 56)/255; about 1.4× toward the back), kept so rather
  than darkened by a factor read off the video (the user's pick).
  Timeline ids are `<7-digit program><2-digit stage><variant>` (`0031036 35 1` = talk program 31036 on
  stage 35) and stages 26/35/37/38/39 are one hall (same scene paths and fixture ids, bar a few props), so
  both exporters take `--stand-in-stages 37,39,38`: a missing timeline is read from the same program and
  variant made for another hall stage (`standIn` in renderers.json, `standIns` in dmx.json). 撫子祭 gets
  10 of its 17 that way (the talk/transition ones, the Overture from BGP, 37.5℃のファンタジー and BLAST!!
  from 竜胆祭); 十六夜セレーネ, アイマイメーデー, アイドゥーミー！ and talk variants 5–8 exist for no
  stage. Stand-ins are approximate: about 3% of the cue entries land on fixtures stage 35 lacks (23% for
  stage 38's Overture, hence 39 first; the DMX exporter prints the share), renderer tracks for the source
  stage's own props are dead and stage 35's own props get none, and a talk is matched by variant number,
  not length. AUTUMN LINKED CARNIVAL 第2部 (stage 26; 14% of its cue entries miss) gets its three MCs.
  103期3月度 (stage 26 since 2026-12-15) gets its two talk programs with `--stand-in-stages 38,39,37
  --fallback 3d_timeline_0031049381`: of the three hall versions only The Buds' (38) gives the warm house
  lights on the wood the archive shows (37's and 39's light it blue), though 29% of its cue entries land on
  fixtures stage 26 lacks (37 first: 14%). The archive picked between stand-ins here; the values are still the
  dump's (an approved exception, CLAUDE.md). The 14 concerts without lighting files (on 音楽堂 stages 18, 19, 22,
  25; 金沢城公園 21; 図書館 23; 卯辰山 04; 金沢駅東 02; the ドーム 30; the hall stages 26 (第1部, 蓮華祭) and 33; the
  beach 36) draw their venue with the materials' own values: stage 18's floor (`RS_LightBake_Ref`, `_BaseColor`
  white, no texture) comes out white where the archive shows it dark under the songs' lights. The viewer says so
  under the 3D stage switch ("Song lighting for this live isn't in the game data": `LiveStage.lightingMissing`,
  set when a live lists timelines and its renderers.json is a 404, so not for With×MEETS rooms), and in the
  note shown when a live opens (below).
  A Day in Summer Light (beach, 36) has no stand-in. Segments still without data use `--fallback
  3d_timeline_0031049371` (both exporters): the hall's pre-show house lights, venue only (the members keep
  their default lighting), named as `fallback` in renderers.json / dmx.json; the stage floor's look comes
  mostly from the DMX washes' floor pools, so a lighting-only fallback leaves it black. Setlist
  labels: from the timelines (`live_setlist.py`) where they exist, else from the archive details'
  `chapters` (song timelines are the `0050…`, `0031098…` (Overture) and `2031…` ids, a few seconds
  after each chapter starts). `mrs_export.py set_kinds` reads a timeline's 7-digit program
  (`3d_timeline_<program><stage><variant>`, livemusic.tsv): its 13 programs that aren't songs or overtures (31016 暗転,
  31036 MC, 31049 客電, …; `TALK_TIMELINES`) are talk, a program from 1000000 up is a song's (1031016
  DreamBelievers(103期), 3031016 On your mark(103期); until 2026-12-22 these were read as 31016 and left out of five
  103期 setlists). A song's chapter with only 暗転 under it is a song too: 103期10月度 第1部's Dream Believers and
  103期3月度's On your mark ran 暗転 while they played (On your mark's starts 6 s before its chapter, in the dark). Then `live_song_titles.py` gives the song timelines their official titles
  (`titleEn` / `titleJa` from a song database, `song-info.json`), which the viewer's setlist shows.
- **Missing-data note.** When a live opens, a dismissible card in the notice stack (`dataNotes` in
  LiveViewer.tsx; the lines dismissed are kept per live in localStorage, so one learnt later, such as the
  lighting once the 3D stage is turned on, still shows) says what it's missing from the game data: no song
  lighting (`lightingMissing`); some segments on stand-in or fallback lighting (`LiveStage.lightingPartial`:
  a timeline in `index.timelines` missing from renderers.json's or with a `standIn`); nobody in 3D (`members: []`,
  the audio-only With×MEETS). Motion `gaps` (with members) get their own box instead, placed like Twitch's
  muted-audio notice on a VOD (centred near the picture's bottom): "Motion for portions of this live is missing from
  the archive." Since 2026-12-25 it looks like the missing-data card (⚠, rounded, small ×, 280 px wide at most); it
  had Twitch's square black box, which looked out of place stacked with the card (the user). It's lifted over the controls drawn on the picture (by
  `subLift`, as the subtitles are) and joins the notices at the top while subtitles are on. On a phone it shows only
  while the controls are faded (fading with them), as their play and skip buttons leave no room for it, so not
  before playback starts. The card waits for the venue and its lighting (`stageReady`),
  so it doesn't grow a line later. `build_live_index.py` writes the same four as `viewer.notes` (`unlit`,
  `partlyLit`, `motionGaps`, `noAvatars`) and the archive list adds a warning icon to the "3D" badge, with
  a line in its tooltip for each (with `--local` a live isn't marked `unlit`: the local store may just lack its
  renderers.json). As of 2026-12-16: 14 Fes×LIVE `unlit`, 3 `partlyLit` (103期3月度, ALC
  第2部, 撫子祭), 4 with `motionGaps`, 13 `noAvatars`. Lip sync isn't a separate case: every stream with 3D
  members has lip chunks for each of them.
- **BGP extras.** The viewer doesn't read `lighting/` (the older per-timeline format), `live/cloth/` or
  `beats.json` / `keyposes.json` (no committed producer; rhythm-game chart beats, then key poses), but keep
  them: about 20 MB, and older branches read `lighting/`.
- **BGP's clock.** The 2026-11-27 export put everything on record time + 1 s (a `videoDelay` 1.0 note), and
  `items.json` / `camera.json` from a later `--items` run had to be moved 1 s by hand to match (otherwise
  Izumi's encore mic went missing: `placeItems` gives a prop to the costume worn when it spawned). Since
  2026-12-14 the whole live is one export at `--video-offset -1.27` (Audio sync below), `videoDelay` is gone,
  and every file is on that clock. Don't rerun `--items` or `--index-only` alone with another offset: rerun
  the whole export.

## Live-stream motion packets (`alst`, `Inspix.CharacterMotion`)

- The wire schema is in `dump.cs` (`Alst.Protocol.DataPack` / `DataFrame`, ~line 1637280):
  `DataPack.Frames = 16`; `DataFrame` oneof `InstantiateObject = 128` (`ObjectId 8`,
  `OwnerId 9`, `PrefabName 10`, `InitData 11`), `UpdateObject = 129` (`ObjectId 8`,
  `Method 9` = the `[RpcId(n)]` of the `AlstromeriaComponent` field, `Payload 10`),
  `DestroyObject = 130`. Write a `.proto` from it and use `protobuf`; don't extend the
  schema-less parser in the choreo-study worktree.
- `MotionReceiver.MotionData` (RpcId 1) is a 550-byte `MotionPacketAndTime`: a 542-byte
  `MotionPacket` (body position long @0, body rotation long @8, 95 muscles int16 @16,
  16 sub-bone position longs @206, 26 sub-bone rotation longs @334) + `double TimeSec` @542.
- `MotionDataPacking`: muscles `short = value × 1000`. Positions × 1000 (mm), truncated.
  **Rotations are not quaternions**: `Quaternion → eulerAngles` (degrees, `[0, 360)`),
  × 2000, rounded half-to-even. They decode through `Quaternion.Euler` (Unity's ZXY order).
- `PackingLong` packs `acc = (acc << bits[i]) | v[i]` for i = 0…n−1, so **element 0 (x) is in
  the highest bits and the last element (z) in the lowest**. A negative entry in `bits` means
  signed: the stored value is `v + (2^(n−1) − 1)`, and decoding subtracts `2^(n−1) − 1` (not
  `2^(n−1)`). The bit widths themselves (`positionBits`/`rotationBits`) come from the
  metadata blobs and aren't extracted yet. choreo-study's empirical (22, 20, 22) / 3 × 20 match
  the field sizes. **But its `alst_decode.py` reads fields low→high as x, y, z, which this
  layout says is z, y, x, and its position offset is 1 mm off.** Check it against a segment.
- The remote side applies packets with `HumanPoseHandler.SetHumanPose` (`MotionController`),
  i.e. the same muscle space our `HumanoidBaker` solves. Sub-bones are written straight to the
  `SubBoneReference.moveSubBones` / `rotateSubBones` transforms.
- **Tracking-restart frames.** When a performer's tracking restarts between songs, the stream has a few
  seconds without frames, then (usually two) frames with an identity body rotation and a default pose,
  at (0, 1, 0) and at (root x, 1, 0) (撫子祭: 17 frames over 8 restarts, 竜胆祭 21); the helper-bone
  data has them too (92% identity rotations). ALST stores the rotation exactly, MRS up to 3e-6 off
  (103期10-12月度: 38 frames), so the test allows 1e-4. Interpolated they made members glide to the
  origin and back. The viewer drops them (`motion.ts` `dropResetFrames`, `subbones.ts`
  `dropResetSubFrames`), as do `alst_export.py` (`drop_reset_frames`, used by both exporters before
  writing and counting).
- **Gaps and teleports aren't blended.** The viewer holds the earlier frame and snaps to the next across a
  gap over 0.5 s (`MAX_BLEND_GAP`) or a root step faster than 8 per second in packet units (body
  position ÷ humanScale, about metres; `MAX_BLEND_SPEED`), and the helper bones follow (`Sample.blend`).
  Teleports: while tracking is paused the stream repeats the last
  packet bit for bit (竜胆祭: Kosuzu from 1413 s to 2036.4 s, then 6.1 m away on the next frame; 315 such
  freezes over 0.5 s in the 20 Fes×LIVEs), members land on a parked pose (fes-20241028-2 at 2073 s), and
  tracking glitches for a few seconds (撫子祭 5298–5309 s, 竜胆祭's last 7 s). Real dancing peaks around
  4 m/s (the clean lives' 99.99th percentile is 3–4). The game interpolates with no cap on gap or
  distance (`MotionReceiver.Update` → `TimeSortedCollection.Search`, 0x6A321B8: past/future and their
  rate; `GetLerpData`, 0x453941C: lerp/slerp), so the broadcast zipped too; the snap is the viewer's choice.
- **Stage placement is in the stream, not the video.** The packet's body position is
  `HumanPose.bodyPosition`: relative to the avatar root and divided by the avatar's
  `humanScale` (not world metres; raw x is about -100/scale). Each `3d_costume_*` spawn carries
  a MemoryPack `CharacterModelInitialData` (CharacterId, CostumeId, Vector3 Position, Quaternion
  Rotation): the root, (100, 0, 0) / identity for every member in fes-20260330. So
  stage = root + rotation × (packet position × humanScale) (`LiveStage.stageRoot`;
  `alst_export.py` writes costumes[].root / rootRotation into index.json).
  That gives the even MC lines the video shows with no fitted parameters. Anchors could move via
  `PositionController.SetPosition/UpdateAnchor`, but its only callers are `PositionReceiver`
  (`CharacterPositionCommunicator`, spawned but never updated in the ALST recordings; one MRS stream sets it, below) and
  `Inspix.Timeline.Avatar.CharacterMoveMixerBehaviour` (no bundle uses a CharacterMove track).
  Read from the 5.1.0 `libil2cpp.so` (in `.inspect-tmp/llll-alfa/`) with an Il2CppDumper run on its
  own metadata; its file offset = RVA - 0x4000, unlike 5.0.1's `dump.cs`.
- **Hips through the nodes above them.** The solved hips are in the costume root's space (the Animator's): `writePose` (`src/live/writePose.ts`, called by `LiveStage.applyPose`) places them through
  the rest transform of the nodes above them, which it leaves alone, as Unity does. Of the 475 live costumes only
  Tsuzuri's 3月度 `3d_costume_3018102201` has those nodes off the origin (Reference (0, -0.849, 0.056) under Model
  (0, 0.849, -0.056), cancelling); the viewer used to zero Reference alone and drew her 0.85 m up (fixed
  2026-12-15).
- **Hand props (mics, fans) are in the stream too.** Each one is a `CharacterItemManipulator`
  spawn whose InitData (9-byte header, `u8, i32 count`, then `(u8 rpc, i32 len, value)`) holds
  `ItemManipulator`'s SyncProperties: RpcId 0 CharacterId, 1 ItemId (i32), 2 IsVisible (bool, also
  sent as updates). Props are destroyed and respawned at every costume change, and a member can
  hold two at once (mic in the left hand, うちわ in the right in A Day in Summer Light's encore).
  `alst_export.py` writes `items.json` (a full export, or `--items` alone). The props are `3d_item_<ItemId:D9>` prefabs
  (`export_live_items.py` → `live/item/`, with the masterdata `liveitems` records in
  `data_cache/live_items.json`: label, `bindBone` as a HumanBodyBones value, pose id).
  `ItemManipulator.CreateItemObject` instantiates the prefab under the manipulator, keeping the
  prefab root's grip offset, and `ItemSyncTransform` copies the bone's world position and rotation
  (not scale) onto the manipulator (`LiveStage.placeItems`). `CharacterPoseReceiver` also sends a
  grip pose id (e.g. 10011042 "L_Mic持ち"), but the `3d_pose_*` AvatarPoseSettings aren't in either
  final catalog, and the captured finger muscles already close round the mic.

## MRS recordings (Fes×LIVE before 2025-05-29, `mrs_export.py`)

Lives before ALST were recorded with Monobit MRS (`archive/mrs/<rec>/<name>.iarc` + 10 s
`segment_*.ias`, mirrored from `assets.chocoie.com` with `.inspect-tmp/tools/fetch_mrs.py`).
The MRS-era communicator code isn't in the 5.x dumps, so the payloads were read from the data;
the formats are in `scripts/mrs_export.py`'s docstring. In short:
- Timeline records `u32 ms | u8 type | u8 | u16 size`: 11 RPC (MrsFoundation object[] + a
  `{0: send time}` option), 12 CommandPacket (the 102-byte one carries the stage timeline id that
  starts: the setlist), 13 spawn, 14 destroy, 18 program audio (Opus).
- The members' streams are ALST's in other wrappers: `ReceiveMotion(byte[542])` is the same
  MotionPacket (no trailing time); `ReceiveLipSync` 6 bytes 0–100; `ReceiveExpression` 4 bytes
  NextId, LastId, Weight×100, IsSwitchControl; visibility is `UpdateAvatarVisibility` on
  VisibleCommunicator (`ReceiveVisible` belongs to FootShadowManipulator); costume spawn params
  end with the avatar root as Quaternion (0x73) + Vector3 (0x71), like CharacterModelInitialData.
- Time base: each RPC's send time maps to the timeline clock by a constant; the archive video
  runs 0.7–0.8 s behind it (drifting) in 蓮華祭. `scripts/mrs_audio_sync.py` measures it by
  cross-correlating the recording's MusicBroadcaster audio with the video's audio every 600 s and
  prints `--sync` for the exporter.
- **2023 recordings (103期 10月度 to 1月度) use another motion packet**: `SyncMotionData(byte[668])` (672 with a Jaw word, below) on
  each costume object, carrying Transform local rotations (packed quaternions in Unity's humanoid bone
  order, plus the `subbone_gate4` rotation helpers) and the hips position rather than muscles.
  `scripts/mrs_smd.py` inverts them through each costume's Avatar, so run the exporter with
  `--avatars <costume dir>` after exporting those costumes; its docstring has the layout and checks.
  Two 2023 Tsuzuri costumes were recorded as if their rig differed from the final dump's (no 2023
  copy survives to confirm; likely older versions of the costumes; every other 2023 costume matches):
  - 第1部 (`3d_costume_3011102205`): shoulders and upper legs (the float-quaternion bones) about 180°
    from the rest pose, a half-turn about (1, 0, ∓1) (bone X and Z swapped), so she did the splits.
    `Converter._float_frames` applies the half-turn on the left when a float bone's median offset from
    rest is over 120°.
  - 12月度 after the costume change (`3d_costume_3013102206`): 672-byte packets with a Jaw word (the
    packed list is HumanBodyBones order over the Avatar's bones; the final Avatar has no jaw). The
    exporter took only 668-byte packets, so she had no motion after the change; word 18 is now dropped.
  Their lip-sync and expressions are CommandPackets (object[6] / object[4] / object[3], first value the
  communicator's object id << 16 as a u32). An expression comes two ways: the operator's slider, object[4] {NextId,
  LastId, Weight 0–100}, a ramp of packets over about 0.2 s, and the button, object[3] {NextId, LastId}, the switch
  packet (below, "The 2023 format's switch packet").
- **Expression ids are `expressionData` slot indices** (`ExpressionSettings.GetExpressionKey` indexes
  the array), and some slots in use until mid-2024 are disabled (`空欄`) in the 5.1.0 costumes, with a
  placeholder key: Tsuzuri 3 (20–30 min per live, 2023-11 to 2024-07; `wink-r`, blink off), Kaho 6
  (`panic`, a copy of her slot 5), Sayaka 11 (`normal-close`, blink off), Ginko 11 (`smile`). No older
  ExpressionSettings survive. The viewer draws Tsuzuri's 3 as `expression_laugh` (the one clip her
  controller has that no slot uses; it matches her face in the archive video) and the others as the
  normal face, blinking like the face drawn (`RETIRED_SLOTS` in `src/live/face.ts`).
- **Switch packets: the expression's fade and the blinks** (5.1.0, `src/live/faceTiming.ts` `expressionAt` / `switchBlink`,
  read 2026-12-22). `ExpressionReceiver` hands each `ExpressionData` to `ExpressionManager.UpdateExpression` (RVA
  0x453B8F4). With `IsSwitchControl` set (its Weight is always 0) it restarts `AutoExpression`, a 0.11 s tween of the
  cross-fade weight from 0 to 1, whatever the packet's weight. If `ShouldBlink` (0x453BB50: `GetAbleBlink` of next AND
  last) holds, it also restarts `AutoBlink`. Without the flag it cross-fades by the packet's weight
  (`CrossFadeExpression`). `AutoBlink.SetupDoTween` (0x453B730) builds `Sequence().Append(close).Append(open)`, then
  `Pause()` and `SetAutoKill(false)`: two `DOTween.To`s, to 1 and back to 0, 0.1 s each, with no `SetEase`. The game's
  `DOTweenSettings` (APK `resources.assets`, path id 100570) leaves `defaultEaseType` at 6 = OutQuad. The blink goes
  through `BlinkController.CrossFadeBlink` and the cross-fade through `ExpressionController.CrossFadeExpression`, each
  via an `AnimationCurve.EaseInOut(0, 0, 1, 1)` (a smoothstep) into the face's blend tree (next gets curve(w), last
  1 − curve(w)). AutoBlink has no timer: **a live costume blinks only on a switch packet**, and the operators blink a
  member by sending the expression she already has again. In fes-20260330, 2528 of the 6766 switch packets repeat the
  previous packet; their gaps are irregular (5th / 50th / 95th percentile 1.5 / 3.9 / 9.8 s). `alst_export.py`'s
  `write_faces` dropped them as duplicates until 2026-12-22. On 2026-12-23 (#457) the 143 recordings whose exports carry
  the flag (every Fes×LIVE from fes-20240229 on and the With×MEETS with members: 15 + 128, 76 ALST and 67 MRS) were
  re-exported from their raw recordings and their `expressions.json` uploaded: each differed from the bucket's only by
  the repeats (74,426 of their 224,888 switch packets). Checked against the archive video: in that live's long MC (1880–2800 s), 57 of 73
  eye closures measured in the video (iris pixels per frame) sit on a blinkable switch 0.33 ± 0.04 s earlier (the
  archive's picture lead), against 8–16 at wrong leads. Ten of the 57 are repeat packets. Before 2026-12-22 the viewer
  drew the last expression after every switch (weight 0), one switch behind, and blinked on a schedule of its own.
  `MotionType.SyncTime` (`InGameOption`) would buffer the packets and lerp them every frame (`MrsReceiveDataBuffer`,
  `GetLerpData` keeps the earlier packet's ids and flag), which would restart both tweens every frame while a switch is
  the earlier packet. The archive video shows clean blinks, so the viewer plays each packet once.
  - **Packets from before the video** (#467, 2026-12-23). `mrs_export.py` puts each member's last packet from more than
    1 s before the video at 0, as the state the video opens on. Until 2026-12-23 it kept that packet's switch flag, so
    the viewer faded and blinked at 0: 85 entries in 50 MRS recordings in the bucket, all at exactly 0. The exporter
    now writes it as a plain state (weight 1, no flag), and `faceTiming.ts` takes any packet at exactly 0 as that
    state (no fade, no blink, no weight ramp from it), so the bucket's files weren't re-uploaded. Packets in the last
    second before the video keep their times (ALST keeps every packet before 0): by the game's rule, one in the last
    0.2 s is still blinking at 0.
  - **The 2023 format's switch packet** (#458, 2026-12-23). The recordings up to 2024-01-31 (fes-20231030 to
    fes-20240131, wm-20231102 to wm-20231231) have no IsSwitchControl; they send a switch as its own CommandPacket on
    the ExpressionCommunicator, object[3] {u32 id << 16, i32 NextId, i32 LastId} (header
    `1a000000020000008101c00300000089`, 103 bytes), which `mrs_export.py` didn't decode until then, so these lives
    neither blinked nor showed the button's expression changes. All 9 recordings carry it (590–4323 each). Its LastId is
    the previous switch's NextId (3890 of 3949 in fes-20231129; before the show an operator steps through every slot,
    (1,0), (2,1) … (0,11)), and 66–75% per recording re-send the expression she has (fes-20231129: 2661 of 4022), like
    ALST's repeats. The 2023 client isn't in
    any dump, so `mrs_export.py` writes it as what it carries in 5.1.0, a switch packet (weight 0). Checked against the
    archive videos (iris pixels per frame, frame strips): in wm-20231102's AFTER close-ups all 15 eye closures (Rurino
    12, Kaho 3) come 0.06–0.13 s after one of her switches, where chance would put one in that window about 3% of the
    time (her switches come every 3 s or so); in fes-20231129's MC close-up all 6 of Kozue's visible switches have a
    closure 0.13–0.17 s before them: that live's expression packets sit late on its video (below, "The 2023 expression
    packets sit late on the video"; Kaho's 388.37 s closure is one: her switch to slot 1 at 388.60 s, a blink over her
    smile, so it looks like `^^`).
    `mrs_export.py --faces-only` rewrites a live's expressions.json on its index's stored clock without the full
    export's `--sync` / `--avatars` (it matches the full export: fes-20240229's file is #466's re-upload row for row,
    but for the state at 0, which it writes as #467 does). Both keep a switch and a slider step that share a record
    time (the 2023 CommandPackets have no send time; 146 in the 9 recordings) 1 ms apart, the later one second. The 9 lives'
    `expressions.json` were re-exported with it and uploaded on 2026-12-23 (the user's OK): each is the bucket's old file plus
    its switch rows, 581–4298 of the 590–4323 (those from more than 1 s before the video only set the state at 0, written
    as #467 writes it, so the files differ there too).
  - **The 2023 expression packets sit late on the video** (#468, measured 2026-12-24 with `scripts/live_blink_sync.py`).
    The members' eyes shut before their switches in the archive videos, by a different amount per live, while their
    lips (also CommandPackets on the same record clock) measure in sync ("Audio sync", below): the operators' expression
    packets reached the recorder late. `mrs_export.py` moves the 2023 expression packets (slider and switch) earlier by
    `EXPR_DELAY` (recorded in index.json `clock.exprDelay` by a full export); the lips and the body keep their clocks.
    Lateness on the video (the game shuts the eyes 0.1 s after a switch, so late = 0.1 s − the closure's delay):

    | Live | Packets late | How measured |
    | --- | --- | --- |
    | fes-20231030 | 0.235 s at 300 s, rising to 0.419 s at 3900 s (pairs) | whole live, 600 s windows (Sayaka's opening close-up: 50 of 54 at 0.233) |
    | fes-20231030-2 | 0.22 s | Kozue's close-ups at 75–115 and 870–895 s: 0.217 both |
    | fes-20231129 | 0.31 s at 420 s, 0.233 s at 2650 s, 0.30 s at 3530 s (pairs) | close-ups: four members 0.30–0.333 at 386–475 s, Kozue 0.233 (6 of 7) at 2636–2662 s, Kozue and Rurino 0.30 at 3509–3564 s |
    | fes-20231228 | 0.406 s at 300 s, 0.444 s at 900 s, 0.467 s at 1170 s (pairs) | windows, then Kaho's close-up at 1162–1181 s (7 of 7) |
    | fes-20240131 | 0.375 s at 300 s, rising to 0.436 s (pairs) | whole live, every window trusted |
    | wm-20231102 | on time (0.01 windows, 0.03–0.07 close-ups) | not shifted |
    | wm-20231116 | unmeasured: too few clean closures (group shots; red decorations against Tsuzuri's eyes) | not shifted |
    | wm-20231130 | 0.23 s | the AFTER close-ups: Kaho 0.233, Sayaka 0.20, Rurino 0.233, Kozue 0.267 |
    | wm-20231231 | 0.234 s at 300 s, 0.183 s at 900 s (pairs) | windows |

    Re-exported with the delays, the windows measure 0.00 ± 0.04 s but for a few where the most common delay is a cluster
    of false closures (under a third agreeing, Fes×LIVE songs). fes-20231228 and fes-20240131 are the two lives whose
    bodies run 0.30 s late too (`--body-delay`, "The 2023 SyncMotionData body"). The 2023 With×MEETS lips sit 0.07–0.09 s
    behind their audio (`live_lip_sync.py`, 2026-12-24), about the 0.08 s past which a live is re-synced; not changed.
    The 7 shifted lives' `expressions.json` were re-exported with `--faces-only` and uploaded on 2026-12-24 (the user's OK):
    each is the bucket's file with every packet moved earlier by its live's delay at that time (a constant, or interpolated
    between the pairs), rows otherwise identical. `--faces-only` leaves index.json as it was, so their `clock` has no
    `exprDelay`: `EXPR_DELAY` in `mrs_export.py` is the record of what they use.
- **103期2月度 packs muscles as (value + 1) × 10000** instead of value × 1000 (every other MRS
  recording, even 3月度, uses ALST's packing). `mrs_export.py` spots it by the raw median (≈10000 at
  rest instead of ≈0) and re-packs; decoded the plain way the members fold over with their legs up.
- Some archive videos start minutes into the recording (about 9 min for the 2023 lives); the exporter
  drops what was recorded before the video, and `mrs_audio_sync.py` searches ±15 min when needed.
  Segments missing from the mirror become index.json `gaps`, drawn red on the timeline.
- These lives have no timeline bundles: `--details <archive details JSON>` labels the setlist from
  the chapters (a song timeline starts a few seconds after its chapter) and sets `stage` from
  `live_location_id`. No lighting.

## Audio sync (`scripts/live_lip_sync.py`)

The viewer's clock is `audio.m4a` (the archive video's audio); the motion, faces, props, visibility and the stage
timelines all come from the recording on one clock, placed on video time by the exporter. Matching the recording's
own program audio to the video (`mrs_audio_sync.py`, `alst_audio_sync.py`) isn't enough: the broadcast showed the
members a little after its audio. `scripts/live_lip_sync.py` measures the result directly: it cross-correlates the
members' summed lip-sync opening (`lip/`) with the audio's loudness in 5-minute windows (positive lag: the sound comes
after the mouths, the motion is early) and reads only the local store (CLAUDE.md, "Work from local copies").

Measured 2026-12-14 over all 20 concerts:

| Lives | Lag before | Fix |
| --- | --- | --- |
| 撫子祭, A Day in Summer Light, 竜胆祭 (ALST, exported at `--video-offset 0`) | 0.79, 0.72, 0.67 s, steady | re-exported, `--video-offset` −0.79 / −0.72 / −0.67 |
| The Buds after Snowmelt (ALST) | at offset 0: 0.2 s to 1297 s, 0.5–0.6 s through the later songs, 0.33 s after 3711 s (steps in the video, below) | first `--video-offset -0.55` (−0.35 s left in the first two songs, −0.2 s in the last MCs), then pairs: −0.01 s (−0.02 to +0.02) |
| Bloom Garden Party (ALST; its earlier export was already 1.0 s later than offset 0, `videoDelay` 1.0) | 0.27 s (0.20–0.32) | `--video-offset -1.27` |
| 蓮華祭, 105期OPENING (MRS, `--sync` from `mrs_audio_sync.py`) | 0.28, 0.31 s, steady | `--sync` pairs + 0.28 / + 0.31 |
| 103期12月度, 104期OPENING (MRS) | 0.15 s, steady | `--sync` pairs + 0.15: −0.01, 0.00 s |
| 103期1月度 (MRS) | 0.11 s (one song, ミルク at 900–1200 s, near 0) | pairs + 0.11: −0.01 s (that song −0.13; the program audio shows no step there, so it's the lip data) |
| AUTUMN LINKED CARNIVAL 第1部, 第2部 (MRS) | 0.08, 0.08 s, steady | pairs + 0.085 / + 0.09: −0.01, −0.01 s |
| 決勝大会プレーオフ, its エキシビション (MRS) | 0.09 (0.06–0.12), 0.12 s (−0.28 to 0.18): their `--sync` ramped across steps in the video | new `--sync` from 60 s `mrs_audio_sync.py` probes, steps placed with 1–8 s probes, + 0.13 / + 0.15: −0.01, −0.01 s |
| 6 MRS concerts, 2023-10 to 2024-07 | −0.04 to +0.04 s | in sync |

After the re-exports every concert measures 0.00 ± 0.03 s in 5-minute windows, but for 103期1月度's ミルク (−0.13 s,
900–1200 s; see the table). The With×MEETS streams (offsets
measured with `alst_audio_sync.py`) aren't checked yet. Run it as `uv run --with av scripts/live_lip_sync.py <live>...`
(PyAV for `mrs_audio_sync.py`'s audio helpers it reuses); `--window 60` shows where a lag changes.

**The 2023 SyncMotionData body (103期 10月度 to 1月度).** In these recordings the lip-sync comes in its own
CommandPackets, timed apart from the body, so lining up the lips says nothing about the body. Measured against the
archive video (2026-12-14), 103期12月度's body was 0.3–0.45 s late after the re-sync above (Kozue's clap and head turn at
330–332 s), and in the songs (`scripts/live_beat_sync.py`) the members' movement landed 0.31–0.36 s after the music's beats in 12月度 and 1月度, against
−0.08 to +0.2 s (typically +0.05) in the ReceiveMotion and ALST concerts (cross-correlating summed muscle speed with
the audio's onset strength per song). 10月度 第1部 / 第2部 and 11月度 sit at about +0.1 s, in that range, so it's
per live, not the format. `mrs_export.py --body-delay 0.30` moves only the body earlier (stored as index.json
`clock.bodyDelay`, reused by a later export of the same folder; `BODY_DELAY` in the script records the measured values for a fresh folder; costume start times move with the body, the duration keeps the lips' end): 12月度 and 1月度 now land at +0.01 to +0.06 s, and
Kozue's clap matches the video within 0.1 s. The 2023 With×MEETS streams have no songs to measure this way.

**Steps in the archive video.** Some archive videos' audio jumps against the recording a few times (dropped or
repeated audio in the capture): the recording's own program audio (`alst_audio_sync.py` / `mrs_audio_sync.py` with
short `--window`s and `--probes` a few seconds apart) moves by the same amount at the same moment as the lip lag, so
it's the video, not the motion. The Buds after Snowmelt (record time − video time): −0.14 s to 1296 s, −0.42 to −0.48 s
to 3698 s, −0.68 s to 3710 s, −0.24 s after. 決勝大会プレーオフ (video − timeline): 0.58–0.64 s to 1236 s, 0.88 s after;
its エキシビション 0.81 s to 989 s, 0.37–0.40 s to 1117 s, 0.61–0.69 s after. The lip lag on top of the program audio
is steady within a live (0.07–0.10 s for The Buds, 0.13 and 0.15 s for the two play-off lives), so the fix is the
program audio's pairs plus that constant. `alst_export.py --video-offset=<spec>` takes `record_s:offset` pairs for
this (linear between pairs, held outside them, video time kept moving forward, a step's two pairs a second or so
apart; `videoOffset` in index.json is then the list; write it with `=`, as a spec can start with a minus). Without
`--video-offset` it takes the out dir's stored `videoOffset`, so a partial pass (`--faces`, `--subbones`, `--items`,
`--index-only`) stays on the export's clock. `mrs_export.py --sync` already took pairs (extrapolated from the end
pairs, so put a pair on each side of a step). The stored `clock.sync` / `videoOffset` record what each export used.

To re-export a live with a correction: stage it in a fresh folder holding the bucket's current `index.json`, run the
exporter(s) with the corrected offset (ALST: the full export, `--faces`, `--subbones`; MRS: one run with its
`--details`, the index's `stage` as `--stage` for the 2023 to 2024-04 lives, and `--avatars` for 2023's SyncMotionData,
a folder of each costume's `_avatar.json` and `.glb`, of which only the JSON chunk is read), and measure the staged
folder with `--lip-dir`. A re-export also brings in exporter fixes made since the live was last exported (the
2026-12-14 MRS runs dropped the tracking-restart frames, and the two 2023 lives got #108's foot twist on y, muscles
27/35). The exporters carry the setlist labels and song titles
over from the old index (`alst_export.carry_timeline_notes`: same timeline id and start, else the same id in order, as
the shift moves every start). Upload `motion/`, `lip/`, `sub/`, `index.json`, `items.json`, `expressions.json`, and
`camera.json` / `props.json` where the index has `camera` / `props` (Bloom Garden Party's camera.json was missed at
first, putting its On air cuts 0.27 s ahead). A fresh ALST export also writes keys and files the live may not have
shown before (`covers`, a `camera.json` for the other four ALST concerts): the 2026-12-14 run kept each index's key
set and left those out. On 2026-12-28 the four (撫子祭, A Day in Summer Light, 竜胆祭, The Buds) got their switcher
(the user's go): an `--items` pass on each index's stored clock, of whose output only `camera.json` and the index's
`camera` / `cameras` were taken (its `items.json`, reactions and foot shadows came out as the bucket's; `covers` is
still left out). Lighting, effects and the song cameras are timed from each segment's start, so they follow
`index.json`. The five concerts' `audienceReactions` (the crowd's operator reactions, "The crowd" below) were added
the same way on 2026-12-14: an `--items` pass, of whose output only that key went into each index (and
`mrs_export.py --reactions-only` for the seven MRS concerts since 2024-07-31).

**The timelines follow the music (`timelineShift`).** The client plays the motion, the timelines and the music on one
clock (`SyncTimeManager.CurrentSyncTime`, its `DEFAULT_DELAY_SEC` 1.0; `MotionReceiver.Update` subtracts a static
`MotionOnlyDelaySec` that no code ever sets, so 0: its class pointer is loaded only inside `Update`), but the archive's
audio doesn't carry them together: the music runs about 0.23 s behind the picture, the voices 0.04–0.15 s behind the
music. A `videoOffset` from the lips puts the motion on the voices; on that clock the stage timelines (lights,
effects, song cameras) and the broadcast camera (`camera.json`) sounded late against the music, so the ALST
concerts' timelines play earlier by the music's lead over the voices: `alst_export.py --timeline-shift` (stored as
index.json `timelineShift`, kept by later passes like `videoOffset`), measured with `alst_audio_sync.py --index`
(per probe, the program audio's offset against the export's clock). 2026-12-14:

| Live | Export clock (lips) | Program audio | `timelineShift` |
| --- | --- | --- | --- |
| 撫子祭 | −0.79 | −0.72 to −0.75 | 0.05 |
| A Day in Summer Light | −0.72 | −0.66 to −0.71 | 0.04 |
| 竜胆祭 | −0.67 | −0.50 to −0.58 | 0.15 |
| The Buds after Snowmelt | pairs | 0.08–0.13 above the pairs at every probe, steps included | 0.09 |
| Bloom Garden Party | −1.27 | −1.13 to −1.21 | 0.08 |

Re-exported with `--index-only --timeline-shift` (the run also wrote `camera`, `cameras`, `covers` and a `camera.json`
for the four lives without one; only the shifted timeline starts and `timelineShift` were taken into each index, and
Bloom Garden Party's `camera.json`, every row 0.08 s earlier). The MRS concerts have no timeline data to shift.
`--timeline-shift` belongs to the `videoOffset` it was measured against: the exporter refuses to reuse a stored
shift with a new `--video-offset`, and refuses a new shift on an `--items` pass (which writes `camera.json` but not
the timeline starts). The switcher's cuts are commands on the same client clock as the timelines, so all of
`camera.json` moves with them. What the split costs: song cameras' base points and the follow spots read the
members' bones `timelineShift` seconds (≤ 0.15) earlier in the dance than the game did, small next to their
SmoothDamp times (0.25–0.9 s).

Against the archive's picture the viewer now runs behind by the music's lag: `scripts/live_picture_lead.py` pairs the
video's shot cuts with the song cameras' (frame-difference peaks; 50–110 cuts a song) and finds the timelines 0.24 s
late in 竜胆祭 and 0.23 s in Bloom Garden Party in every song measured (0.38 and 0.32 s before the shift), the motion
later by `timelineShift` (on Bloom Garden Party's fixed-camera MCs the video's frame-to-frame change and the muscles'
speed peak 0.30–0.33 s apart, the same as its cuts were before the shift). Matching the picture would put the
mouths 0.3–0.4 s ahead of the voices, so the viewer stays on the audio and `compare_archive.py --picture-lead` takes
the video frame earlier instead.

### After a seek or Play (`src/live/clock.ts`)

The picture holds after a seek or Play until the audio really plays. Chrome doesn't say when that is. Measured
2026-12-18 (Bloom Garden Party 47:32, headless system Chrome on a Mac with audio output on, `audio.currentTime` read
every frame), it fires `seeking`, `seeked`, `canplay` and `playing` within a millisecond of a seek (readyState 4).
`currentTime` then runs on by one output buffer, holds there while the output starts, and only then runs, in all 25
traces:

| Output | Buffer's run | Then holds | Real start after the key |
|---|---|---|---|
| Built-in speakers (default buffer) | 17–20 ms | 49–67 ms | 95–115 ms |
| `--audio-buffer-size=8192` (a high-latency output) | 155–170 ms, sometimes a 14 ms step and ~90 ms more | 180–270 ms | 460–590 ms |

The viewer used to end the hold on those events. With the large buffer that ran the picture 240–290 ms ahead of
the sound, and `sync()` then snapped it back 260–290 ms in one frame, after every skip and every Play: the "jumps
twice" the user saw. With the default buffer it eased back 5–40 ms over a few frames. Early in the day the default
output gave 150–225 ms leads and steps of −43, −27, −17, −8 ms, so the output device sets how bad it gets.

Now `sync()` ends the hold off `currentTime`. In Chromium, after a seek or Play, that's once the audio, having fallen
40 ms (`STALL_MS`) behind the wall clock since it first moved, is 20 ms (`RESUME_S`) past that point and moving at half
the playback rate or more. The lag is counted from the audio's own progress, so slow frames during the buffer's run
don't count as a pause. With no such pause, the hold ends after 300 ms of movement. A hold for a stall mid-play
(`waiting`) doesn't restart the output: it ends at the first steady 20 ms. A jump during a hold (more than 0.1 s off
where steady playback could have taken it) is taken as the audio's real position, because Chrome can drop the seek
`play()` makes after a pause and play on from where it was. In a hidden tab, where animation frames stop, the old
events end the hold. A picture up to 1 s ahead of the audio waits for it instead of stepping back; beyond that it
snaps (the audio was moved from outside, e.g. a lock-screen scrub).

Measured the same way after the change, over ±5 s skips, Play after 1–30 s pauses and skips back past the start point,
the picture was ahead of the audio by 0 ms and stepped back 0 times in every case. It started 119–206 ms after the key
with the default buffer, 520–660 ms with the large one, and 45–628 ms with the CPU slowed 4× (two default-buffer skips
fell back to the 300 ms rule there). Steady playback is unchanged: 300 frames, none still or backwards, 9 ms behind the
audio, as on `main`. [Video, before and after](https://assets.hasu-archive.com/docs/media/seek-stutter-before-after.mp4)
(the large buffer, 48:20). Safari, iOS browsers and Firefox weren't measured (Playwright's WebKit is killed at launch
on this Mac): there the hold ends once `currentTime` has moved 20 ms at a steady pace. `--mute-audio` runs can't show
any of this: muted, the audio's clock runs at once.

On a link opened at `t` the audio before `t` hasn't been downloaded, so the first skip back past `t` waits for a range
request. Before the change that held the picture ~200 ms on a 10 Mbps / 150 ms link, against ~15 ms for a skip into
audio already played; the user's recording shows 1.5 s (`docs/followups.md`).

**A reload keeps the position** (the user, 2026-12-19): the viewer keeps where playback is in the page's history entry
(`history.state.livePosition`, every 2 s on a timer, when the page is hidden and on `pagehide`; the timer runs on in a
background tab, where a phone plays the audio on and can kill the page without a `pagehide`), and a reload, Back or
Forward (or Safari restoring a killed tab) starts there instead of at the link's `t`. A fresh open, a shared link or an
edited address is a new entry, so it starts at `t`; each history entry and each tab keeps its own place. A position at
the live's end isn't restored (no reopening on the end screen). wardrobe.ts's own replaceState keeps the state. Checked
in headless Chrome: opened at 37:16, skipped to 37:36, reloaded at 37:36, home then Back at 37:36; the same link in a
new tab at 37:16.

## With×MEETS (`withmeets_batch.py`)

The With×MEETS streams (archive list `live_type` 2, 369 of them) were broadcast like the concerts,
so their recordings decode the same way: 84 ALST (2025-05-29 to 2026-03-28, every stream from then
on) and 61 MRS (2023-11 to 2025-05); the other 224 have only their video. ALST recordings are 50 to
190 MB, a live folder about 100 MB (`live/wm-<yyyymmdd>[-n]/`, the recording folder's JST date).
`scripts/withmeets_batch.py <archive names | --all [--mrs]>` mirrors no recording itself (fetch with
`.inspect-tmp/tools/fetch_alst.py`, giving it an archive list filtered to With×MEETS: a few names
repeat across the list; MRS ones with `fetch_mrs.py`, run with `/usr/bin/python3` and without `-I`, which
drops the tools folder from the import path) and, per stream, remuxes `audio.m4a` from the HLS audio in
the community MEGA dump (`archive/hls/<dir>/mux-a-*.m4s`, `.inspect-tmp/tools/mega/mega_folder.py`; the
bucket's copy came from there, and reading it from the bucket costs egress), measures the video offset,
exports the stream and then the rooms, props and costumes it uses. Since 2026-12-14 it takes the MRS
streams too (below).
- **MRS With×MEETS (2023-11 to 2025-05-19, 61 streams: 8 `case` and 30 `yyflll` community captures,
  23 under the official path).** The recordings carry the same room objects as ALST's, in MRS encoding
  (`mrs_export.py`, tags `0x8d` string, `0x71` Vector3, `0x73` Quaternion): `Prefabs/Camera/FixedCamera`
  spawn params `[name, position, euler, bool, fov, Index]` (index.json `cameras`),
  `Prefabs/ScenePropManipulator` `[propId]` (props.json; below), `FootShadowManipulator` `[characterId]` with `ReceiveVisible` changes (`footShadow`), and two scene-level
  RPCs whose latest value is also buffered at the start of every segment: `SyncDynamicCamera` (byte[18]:
  u8 camera type, i32 id; the switcher, camera.json `switch`, e.g. 2024-12-14 cuts from fixed camera 9 to the
  AFTER's camera 10) and `SyncCoverImage` (the still's name, `covers`). The switcher's moving cameras are in
  camera.json while they're on air: the cameraman (type 4, `Prefabs/Camera/Cameraman` ReceivePacket `[position,
  rotation, fov, bool]` at 30 Hz) and the virtual camera (type 3), in one of two forms: `Prefabs/Camera/VirtualCamera`'s
  ReceivePacket, same layout (wm-20231102, wm-20231116), or `VirtualCameraContainer.ReceiveTransform`, ALST's packed
  position and rotation longs (wm-20231231 and the 2025 streams), with its fov as `ReceiveFoV` (a byte, vertical
  degrees: ALST's `Fov` SyncProperty), one value buffered at every segment's start and never changed. Until
  2026-12-31 the exporter missed it and the viewer used its 40° default: right for 103期2月度, 3月度 and 104期OPENING,
  but the recordings say 60° (103期11月度, 12月度), 80° (1月度), 35° (the play-off's exhibition, 105期OPENING), 38°
  (wm-20231231) and 41° (the 2025 With×MEETS that cut to it). 11 of the 61 With×MEETS cut to the virtual camera. `mrs_export.py --camera-only` rewrites only camera.json and the index's `cameras` / `camera` on
  the index's stored clock (2026-12-28; it gave wm-20231116's, wm-20231231's, wm-20250310's and wm-20250510's files byte
  for byte; since it reads `ReceiveFoV`, wm-20231231's and wm-20250310's gain their `virtualFov`, #939). It was written for fes-20231228 and fes-20240131: their index said `camera: true` (fes-20240131 also
  `props: 1`) but neither file was in the bucket, so On air fetched a 404 and held the view. Both now have them (28
  and 133 switcher changes; fes-20240131's props.json from `--room-only`, its one prop hidden throughout).
  The other 13 MRS Fes×LIVEs' recordings carry the switcher too (every segment buffers `SyncDynamicCamera`), but
  their exports had no camera.json, so on 2026-12-31 the same `--camera-only` run gave them theirs (7 to 201
  switcher changes, 3 to 18 fixed cameras; 6 of them cut to the virtual camera). The switcher sits on Timeline
  (the song's camera) for 35–58% of 11 of them, 62% of the play-off's exhibition and 97% of the play-off, and none of
  these lives' song timelines are in the dump. There On air shows the switcher's last fixed, virtual, cameraman or
  Target shot before the cut (`OnAirCamera.heldShot`, the same after a seek or a shared link as in playback; 撫子祭 and
  A Day in Summer Light too), and the viewer's note says "Song cameras aren't in the game data." once On air is picked;
  the rest is the recording's own fixed, Target and virtual cameras.
  Motion is 30 fps from the ReceiveMotion streams (2024 on); the four 2023 SyncMotionData ones send
  about 18–20 samples a second (index.json fps 15 or 29). The video offset comes from `mrs_audio_sync.py --search 900` (2024-12-14: video − timeline =
  −539.56 s, against `unixtime_live_rec_started` − `live_start_time` = 539.44 s); `live_lip_sync.py` then checks
  each export and the batch re-exports once with the measured lag added past 0.08 s (not for the four 2023
  SyncMotionData streams, whose lips are timed apart from the body). 14 of the 61 are upright (`--portrait`).
  In the viewer since 2026-12-15, checked against the archive video (positions, poses, the fixed, cameraman and
  virtual cameras at 6 streams). The recordings up to 2024-05-02 have no FootShadowManipulator: each member's shadow is
  a `3d_footshadow_radiotower` (spawn params [characterId]; no dump has the prefab, so the viewer draws the With×MEETS
  metaball shadow) switched by `ReceiveFootShadowActive`, buffered on in the init lists and sent off once in the last
  seconds, so the shadows are on throughout, as the video shows. Until 2026-12-24 the exporter knew neither the prefab
  nor the buffered switch: wm-20240302, -0330, -0427 and -0502 had no shadows (#447), and the 2023 ones were on only by
  a fallback. **Members' placement**: `CharacterPositionCommunicator` (`PositionReceiver`, spawn params [characterId])
  `ReceivePosition` (Vector3) goes to `PositionController.SetPosition` (5.1.0 RVA 0x4FCFE6C), which sets an anchor's
  world position; `Initialize` (0x4FCF888) has the avatar follow it by a `ParentConstraint` whose translation offset is
  her starting position, so her root is the spawn root ((100, 0, 0)) plus the value. Only wm-20241207 sends any, in the
  init lists for the whole stream (Ginko −0.3, Kosuzu 0, Hime +0.35 along x, a few cm down); without them Ginko and
  Hime stood 0.3 m too far out, cut off by the frame (#447). `mrs_export.py` adds it to index.json `costumes[].root`,
  also with `--room-only`. Eight streams from 2023-11 to 2024-05 have no venue in their details (`live_location_id` 0), matched
  by eye against the archive video (`STAGE_BY_EYE` in `withmeets_batch.py`; approved, CLAUDE.md): seven are the club
  room (stage 03) and 2024-04-27's interview is Ginko's room (stage 27). Six of the club-room ones (wm-20231102 to
  wm-20240330) spawn props from an older numbering, below (Room props). **The room's state is in each segment's init
  lists** (`u16 object id | u32 name length | name | u32 data length | data`, data an object[]), not only in the
  timeline: a prop's `Move` (Vector3), `Rotate` (Quaternion), `SwitchVisible` (bool) and `ShowTvScreen` (the picture's
  file name, "" for none), and a hand item's `ReceiveItemVisible` (bool). Until 2026-12-22 `mrs_export.py` read none of
  them, so props stood at their prefab pose, never moved or went away, boards and TVs were blank (27 streams name 37
  pictures this way, #394) and items the stream had hidden were worn (wm-20250113's Santa hat over Sayaka's party
  cone, wm-20240302's Santa hat and antlers on Kaho, wm-20241107's microphone; #445). Measured against the archive
  video at 4 streams (#443): wm-20250510's tablet angled in the corner, wm-20241123's chair behind the member,
  wm-20250501's desk and laptop gone from 1352 s, wm-20250116's layout changes. A prop's destroy now sets its `until`.
  `mrs_export.py --room-only` rewrites props.json (and index.json `props`) and items.json from a recording on the
  index's stored clock, nothing else. The archive list's cast
  (`characters`, from the details) can differ from who is in 3D: wm-20231102 lists Megumi, whom the recording doesn't
  have, and wm-20250206 leaves out Ceras, who is there as a guest from 700 s.
- **The archive video starts about 540 s into the recording.** The recording starts when the room
  opens (the archive list's `live_start_time`); the video when the stream went on air, the details'
  `unixtime_live_rec_started` (whole seconds; 535 to 540 s later for every With×MEETS, about 0 for the
  concerts). `scripts/alst_audio_sync.py` measures it from the recording's program audio
  (MusicBroadcaster updates: `07 00 11`, u16 sequence, `01 00`, u32 48000, u16 2, 4 bytes, f64 send
  time, u32 length, a 20 ms Opus frame), 0.0 to 0.6 s past `unixtime_live_rec_started` in the pilots;
  `alst_export.py --video-offset` shifts every output and drops what was recorded before the video.
  Without it the motion is 9 minutes off (checked against the video: the dance in Edel Noteの練習配信
  at 680 to 720 s). The video ends about 2 minutes before the recording.
- **Venues are rooms** (`livelocations`: 3 部室, 6/41 花帆, 7 レッスンルーム, 9/40 さやか, 10 綴理, 11 梢,
  12 慈, 15 瑠璃乃, 24 撮影スタジオ, 27 吟子, 28 姫芽, 29 小鈴, 31 八重咲ステージ_with用, 32 泉, 34 セラス;
  `live_location_id` 0 for most early streams). Every one is in the iOS dump as
  `Assets/.../Live/3d/Scenes/3d_stage_NN.unity` (06 and 41 have no `_svc` shader-variant bundle, the
  others do). Their materials use `Ip0013/BG/unlit_lightmap_uv2_cull` (every room material enables
  `_IGNOREDIRECTIONALLIGHT_ON`, whose forward program is `base × _TintBaseColor × clamp(_LightMap(uv2) ×
  _TintLightMapColor + 1 - _LightMapBlend) × _EmissiveIntensity`; the lightmap is the material's own
  texture, the scenes have no Unity lightmaps; `createRoomBgMaterial` in `src/engine/roomBgMaterial.ts`, shared with the
  story's sets),
  URP Unlit and Unity's built-in `Unlit/Texture` (`unity_builtin_extra` 10752 in the APK's
  `data.unity3d`: the texture alone). ChLight is the concerts' (white ×1 at (45, 180, 0), culling
  mask everything) and the ambient probe within 1%, but **rooms have no bloom volume**:
  `export_live_stage.py` writes `scenes[0].extras.bloom` (the InspixBloomVolume values, or `false`;
  pygltflib drops `null`) and the viewer renders without bloom then. The concert presets put the
  camera outside a room's walls: in a room (a venue under 20 m across) the front view is the stream's
  fixed camera and the others stay inside the room's bounds.
- **Room props**: `Prefabs/ScenePropManipulator` (5.1.0 dump.cs `ScenePropManipulator`):
  SyncProperties 0 propId (masterdata `liveprops`; the prefab `3d_prop_<id:03>`), 1 WorldPosition, 2
  WorldRotation, 3 IsVisible, 4 AnimationTrigger, re-sent every segment. `CreatePropFromMasterId`
  (RVA 0x502382C) instantiates the prefab at its own world pose, only if the venue lists the prop
  (`LiveLocationsMasterExtension.PropsIdsArray`, `livelocations` column 3); the position/rotation
  handlers set the prop's world transform. Most props never move (an MRS stream's moves are in its init lists, above). `alst_export.py` writes
  `props.json` (and `index.json` `props` = their count); props are exported with
  `export_costume.py 3d_prop_NNN --out public/assets/live/prop` (`src/live/props.ts`). RpcId 10 on the
  whiteboard carries an image name (`<hash>.jpg`, what was drawn on it); not available.
  - The viewer applies the venue check too (`venueHasProp`; the check is `PropsIdsArray(venue).Contains(propId)`, else
    return null). Of the 141 With×MEETS streams with props (2026-12-17), only six fail it, the 2023-11 to 2024-03
    club-room ones whose details have no venue (wm-20231102, -1116, -1130, -1231, wm-20240302, -0330). They spawn
    112–115, 118, 120 and 129, which the final masterdata's liveprops (ids 1–106), the iOS dump and the R2606002
    catalogs (`3d_prop_` up to 106) don't have, and 21/27, which stage 03 doesn't list. The ids come from an older
    numbering. Since the exporter reads the init lists (2026-12-23) each recorded Move is exactly a final prefab's own
    pose (Unity world): 10 at (1.17, 2.06, -1.25) is 005, the wall monitor (it shows a photo); 16 at (1.0, 0, 1.64) is
    007, the desk; 21 at (1.07, 0.885, 1.52), rotation too, is 010, the laptop on it; 120 at (0, 0, -0.9) is the
    whiteboard (003 and 004 share that pose; 004, the one every later stream draws its pictures on, has the star sticker
    the broadcast shows); 118 sits within 0.1 m of 006, Hyakumansan on the left shelf. 114/115 are wm-20231102's Halloween
    balloons and garland, 079 (`Sc_pp096_Halloween_bloom`) and 078 (`Sc_pp097_Halloween_flag`): the garland is still up
    at 1892 s, so 114, taken away at 1586 s, is the balloons. 114 has no recorded Move, and 079 at its own pose stands
    among the members' feet where the broadcast has the balloons at the front of the room; at the user's ask
    (2026-12-23) its root is placed at (−0.05, 0, 2.6), fitted to the broadcast: the balloons projected through the
    cameraman camera on air at 678 s (one pose for the whole stream) against the frame's orange and purple pixels in its
    bottom 180 rows, IoU 0.59 against 0 at the prefab's pose (`OLD_CLUB_ROOM_POSES`). With the user's go-ahead (2026-12-23, #171;
    docs/data-not-from-the-dump.md) `mrs_export.py` writes those final ids (`OLD_CLUB_ROOM_PROPS`; the old id is kept
    as `was`) for a recording that spawns any id above 106, and the venue check then passes them. 112/113 are
    wm-20231116's red floor balloons and red bunting for Tsuzuri's birthday, parts of 077 (`Sc_pp136_Tsu_birthday`), which
    also has the later HAPPY BIRTHDAY letter balloons: at the user's OK (2026-12-25, #175) the rows get `parts`
    (`OLD_CLUB_ROOM_PARTS`) and the viewer draws only those subtrees, 112 `Him_balloon` (the balloons and hearts, texture
    `Sc_pp094_Tsu_bloom`) and 113 `Him_flag` (the bunting). 113 has no Move and 077's bunting matches the broadcast where
    it stands. 112's Move (0.536, 0.018, 3.018) placed as 077's root put the balloons 1 m behind the broadcast's; as the
    part's own origin (its height in 077 is 0.02 m, the Move's 0.018: the old prefab was probably the balloons alone,
    pp094) they peek in along the frame's bottom edge as on air (630 s; gone at 1748 s, as the recording hides 112 from
    1347 s). Still out: 129 (in the two 2024-03 streams; not identified) and 27. wm-20231102's board picture isn't
    rebuilt: that stream never cuts to a fixed camera (VirtualCamera only).
- **Room dressing the recordings don't spawn** (2026-12-24, #444; `src/live/venueDressing.ts`, rows in
  docs/data-not-from-the-dump.md). Three rooms showed more in their broadcasts than the final data draws. Kozue's room
  (3d_stage_11) has `Shelf_Objects` (flowers, a cookie package, a ribbon above the curtain) inactive, the only inactive
  subtree in any room, and no component refers to it; both streams there show it, so `export_live_stage.py
  --keep-inactive Shelf_Objects` keeps it (extras.active false, hidden by the viewer) and the viewer shows it in those two.
  Sayaka's room in 2024 (wm-20241102, -1121) spawns no shelf prop, while every stream there from 2025-05 spawns 082 or 083:
  the shelves' contents moved from the room into those props, and the 2024 broadcasts show 083's (its avocado and eggplant
  without the cardigans 083 puts on them), drawn for those two. The ema on the club room's back pillar (2024-12-30 to
  2025-02-06) is in no bundle (the room's `itemA_B` variant is the same picture): rebuilt from the archive video, its quad
  where rays from the fixed cameras through its pixels meet the pillar's face (z −1.25, 1.40–1.61 m up, about 13 × 8 cm
  plus the string), its picture the per-pixel median of 302 frames of five streams warped onto that quad, cut out to the
  plaque's outline and string (`live/recon/recon_ema_clubroom.glb`, one unlit quad; `scripts/recon_ema.py` ray / picture /
  glb).
- **Cameras** (`camera.json`, the viewer's "On air" view, key 6; `src/live/broadcastCamera.ts`):
  `Prefabs/Camera/FixedCamera` InitData is a MemoryPack `CreatedFixedCameraInitialParam` after a 20-byte
  SyncProperty header (name, position, euler, viewSize = vertical fov, bool, Index; `index.json` `cameras`).
  The name is a MemoryPack UTF-8 string: `~byteCount`, then the UTF-16 char count, then the bytes. Read the
  length from the first field: the second only equals it for ASCII names, and Bloom Garden Party's Japanese
  ones (`八重咲_MC_…`) decoded 902 garbage cameras until that was fixed (24 real ones, Index 10–33).
  `SwitchReceiver` sends a 36-byte `SwitcherPacket` (program camera type and id first; `CameraType` 1
  Fixed, 2 Target, 3 Virtual, 4 CameraMan, 10 Timeline, 11 LookAt), `Prefabs/Camera/Cameraman` a 36-byte
  `MoveHandyCameraPacket` at 30 Hz, `VirtualCameraContainer` RpcId 0 a `VirtualCameraSyncParameter`
  (position and rotation longs in the motion packets' packing, SyncTime) and RpcId 1 the fov byte. In the
  With×MEETS the switcher stays on the room's fixed camera (Index 9, or 8 and 3 and 0 in a few rooms) except
  for a few cuts to the virtual camera (百生吟子生誕祭 at 1465.9 s: matches the video); the Cameraman moves
  only before the video starts. Where the archive video shows other framings (zooms, the mirrored dance
  practice) they were edited outside the game and aren't in the recording. Protobuf drops a field equal to
  its default, so an update to RpcId 0 has no Method field: pair payloads with `fields.get(9) or [0] * n`.
- **Foot shadows** (`src/live/footShadow.ts`): `FootShadowManipulator` (RpcId 1 a `FootShadowActivateCommand`,
  bool + double; `index.json` `members[].footShadow`) creates one of two shadows by `InGameOption.schoolLive`
  (`CreateFootShadow`, 5.1.0 RVA 0x4FD78DC): Resources prefab `3d_prefab_crossshadow` (`CrossShadow`) in a Fes×LIVE,
  `3d_prefab_metaballshadow` (`MetaballShadow`) in a With×MEETS. `InitShadowColor` gives it black in a Fes×LIVE and
  the manipulator's own (0.21, 0.21, 0.35) in a With×MEETS. Both prefabs are in the 5.1.0 APK's `resources.assets`
  (`.inspect-tmp/llll-alfa/dl/L4-5.1.0-localify-patched.apk`, `assets/bin/Data/data.unity3d`; components without
  type trees, read in dump.cs field order):
  - `CrossShadow` (path id 123496): two flat Unity Quads scaled to quadScale 2 m, each kept at its foot/toes
    midpoint at the root's height + 0.001, drawn with URP's `Sprite-Lit-Default` (its UniversalForward pass:
    texture × `_Color`, alpha-blended, Cull Off, queue Transparent): `3d_texture_crossshadow`, a soft four-lobed
    cross in alpha (at most 75/255), in black. So a concert's shadows are faint, and a bright light pool on the floor
    shows through them. `scripts/export_live_shadow.py` writes the texture to `live/shadow/`. Until 2026-12-15 the
    viewer drew the concerts with the metaball shadow (blue, then black, pools around the members).
  - `MetaballShadow` (path id 109931; shader `Inspix/InGame/Character/MetaBallShadow`, its GLES3 text): metaballs at
    the hips and each foot/toes midpoint on a 3 m quad, `alpha = max(min(Σ _Scale / |Δuv|², clamp) - cutoff, 0) ×
    darkness` (cutoff 0.25, clamp 1.6, darkness 0.5), alpha-blended. `UpdateMaterial` passes `_Scale = scale /
    quadScale` (0.015 / 3; before 2026-12-15 the viewer used 0.015: blobs 1.7× too wide).
  The concerts' timelines set the colour too: each of the 48 timelines with a Root director in the dump (2026-12-15)
  has a `FootShadowColorTrack`, a single black clip over the whole timeline, the same black as `InitShadowColor`'s
  (no exporter reads the track). The one `FootShadowActivationTrack` (BGP's Overture, 3d_timeline_0031098391) isn't played, by decision
  (2026-12-21, #356): its clips switch Ceras' and Izumi's shadows off 604.97–704.5 s while the Overture screen covers
  the stage, and its Revert post-playback (`SetVisible(true)` for all 11, 723.07 s) only reaches members who aren't drawn.
- **Whiteboard / TV pictures and covers**: `AlstTvScreenReceiver.JoinedImageFileName` (RpcId 10 on a prop's
  object; `props.json` `images`) and `CoverImageReceiver`'s `CoverImageCommand` (`index.json` `covers`: the
  full-screen stills that replace the 3D view: waiting screens, title cards, slides, the AFTER card) name
  hashed files on the asset server's `wiht_fes_images/` (`TextureDownloader.GetWithFesImageDownloadUrl`, the
  client's spelling), which no mirror kept. `scripts/withmeets_tv_images.py` recovers them from the archive
  video: the screen's corners projected through the fixed camera land on the board within a few pixels, so
  frames are warped back and median-combined with the members masked out (`live/tv/<name>.webp`); covers are
  the whole frame (`--covers`, `live/cover/<name>.webp`). Where members sit in front of a board the whole time the
  video never shows that part, and the median keeps a faint ghost of them (wm-20250129, wm-20250220, wm-20250403,
  wm-20250423; 2026-12-22): Telea inpainting of every pixel the member boxes (0.8 × 1.8 m) cover in all frames was
  tried and dropped, since the boxes are generous (55–100% of those boards) and it wiped pictures that read fine. The
  2023 club-room streams' pictures are on the mapped whiteboard (004) and wall monitor (005), Room props above.
  The viewer shows both ("The stream's still images").
  A stream with nobody in 3D (`audioOnly`: 13 streams) shows its covers in place of the stage; a stream with
  members shows them only in the On air view, as the broadcast replaced the 3D view with them there (stand-by
  cards during outfit changes and breaks, slides of past lives; the user's call, 2026-12-22, #395), and keeps the
  room in the free views. While the stream shows a card in the On air view, a **Hide cards** / **Show cards** toggle
  sits on the stage: hiding keeps the On air camera, for every live, remembered on the device (`live-viewer:cards`,
  also the View panel's **Cards**; 2026-12-22, the user's ask); not in a stream with nobody in 3D, which has
  nothing else to show. A cover whose file is missing is hidden
  there, leaving the stage, and while a loaded one
  is up the render loop draws nothing under it (chunks keep prefetching). The rule follows the On air view, so the two
  Fes×LIVEs that name covers (fes-20231228, fes-20240131: the waiting card for the first 61 s and the ending card,
  plus stills at 2458–2640 s in fes-20240131) show them there too. Exports and screenshots read the canvas and
  don't include a cover (#400). A data audit of all
  145 streams' references against the bucket (2026-12-22) found 17 covers of 8 MRS streams never rebuilt (why
  wasn't established): the 「しばしまたれよ。」 stand-by card in 5 streams, its おきがえちゅう variant, and 15 slides
  of three Fes×LIVE look-back streams, 23 moments in all; rebuilt and uploaded (#397).
- **Hand items**: With×MEETS use their own `3d_item_*` (三角帽, 黒猫カチューシャ, うさ耳, スマホ, ...);
  `export_live_items.py` merges into `live/item/items.json`, so seed it with the bucket's copy first.
- `withmeets_batch.py --reindex` reruns `alst_export.py --index-only` on finished lives (index.json,
  props.json, items.json, camera.json in ~5 s each), keeping the measured video offset and the chunks.
- **Some streams have no 3D member**: 朗読するよ！ (2025-10-16) shows a still image the whole time
  (`CoverImageReceiver`; no costume, no MotionCommunicator). They export with `members: []` (room,
  props, audio, chapters) and the viewer says so.
- Chapters: `alst_export.py --details` writes the archive details' `chapters` (本編開始, With×MEETS AFTER
  開場 / 開演; `extra` = the AFTER), which the viewer lists in place of the setlist. The AFTER is in
  the recordings.
- **Unrecorded streams rebuilt from another recording** (`scripts/live_clip_transfer.py`): cuts a stretch of
  a recorded live's motion and helper-bone chunks for chosen members, maps it onto another stream's clock
  (`--anchors` practice:source pairs, piecewise linear) and writes a live folder with a room, costumes, a
  template room's cameras and props, faces (`--faces`: expression slot changes, lip-sync from the audio) and
  the stream's audio. First use (2026-12-14, local only): 「みらぱだって練習してるし！」 (2024-04-06, no recording
  survives) at 551–561 s, Rurino and Megumi rehearsing 「ド！ド！ド！」, from 103期11月度 Fes×LIVE's performance
  (`fes-20231129`, 1188–1203 s; the practice runs about 8% slower). The script's docstring has the full
  command. The practice camera was solved from the members' feet and heads and the whiteboard's base:
  (−0.075, 1.44, 3.66), 5.25° down, fov 27.1.

## With×MEETS subtitles (`withmeets_subs.py`, `src/live/LiveSubtitles.tsx`)

Nothing in the game data or archive is a transcript (the details' `timelines` is viewer chat; the HLS
has no subtitle rendition), so the subtitles are machine-made: `scripts/withmeets_subs.py <ids | --all>`
drives a separate subtitling CLI (`SUBTITLER_DIR` / `SUBTITLER_CMD`, profiles `hasu/base` + `hasu/withmeets`) per stream and
writes `live/<id>/subs.json` (`{version, source, cues: [{s, e, c, ja, en, r?}]}`, archive-video seconds
= audio time, `c` character id, `r` a backchannel) plus `index.json` `subs`. Work files are in
`.inspect-tmp/withmeets-subs/<id>/` (report.html is the subtitler's QC page). The viewer draws the cues over
the picture (`src/live/LiveSubtitles.tsx`: the CC button in the play bar, C key; English / 日本語 / both,
side by side in a wide frame; at most 3 cues at once, 2 in English + 日本語 in a narrow frame (2 everywhere until
2026-12-16 dropped one of three members greeting together; 3 or more are up for 37 s of the 44 h), a backchannel hidden while another member's line is up). Subtitles start on in a With×MEETS and off in a concert, each remembered separately on the device
(since 2026-12-15; the CC button or C turns them on). The speaker is a colour, not a label, in the default style, YouTube's (text in her colour on a dark
box), and in the outlined one (the subtitler's: white text outlined in her colour); a third style, "Names",
puts her name before the line. All 84 ALST streams were done 2026-12-10, and Bloom Garden Party
(`fes-20260330`, concert profile, 476 cues) on 2026-12-15. The 61 MRS streams (in the viewer since 2026-12-15) got
theirs on 2026-12-21: 23 transcribed by Gemini before the API key's prepaid credit ran out, 38 by Whisper (below);
the same day 46 ALST streams with chunks the check flagged were redone (107 `subs.json`, 50,118 cues).
- **Transcription**: Gemini 3.8 Flash (`--gemini-model`), $0.32 per audio hour on the Gemini API's paid
  tier (December 2026 promo; 44 h for $14). The free tier allows 20 requests a day per model (a stream is
  about 30), so it can't do a batch. A cost guard prices each stream from the tokens Gemini reports
  (`costs.jsonl`) and stops this run past 1.5× the estimate or `--budget`. gemini-4-carbon matched Flash on speech
  (0.80 similarity per 30 s, names as often right) at 2.6× the price.
- **Flash invents dialogue over music**: on the waiting screen (0 to 50 s) and the break before AFTER it
  wrote cast-flavoured talk nobody spoke (wrong honorifics, a sign-off as AFTER began, a story-like
  souvenir scene). Silero VAD drops lines whose surrounding 20 s hold under 15% speech: 10% of all lines,
  every checked block in silence with the members' lip sync at 0. Songs (karaoke streams) are skipped
  by Gemini itself; a couple of lyric lines get through. **Concerts** (`--profile hasu/feslive`, e.g.
  Bloom Garden Party, transcribed 2026-12-10 with gemini-3.8-flash): Gemini wrote misheard lyrics in all
  seven songs, so with that profile lines inside the index's song `timelines` are dropped (85 in BGP;
  `speakers.json` `song_examples`). The index has no end times, so a song runs until the next timeline:
  talk after a song with no talk timeline of its own (e.g. the 2025-01 play-offs) would be dropped too.
  Gemini also invented whole With×MEETS-style MCs over the pre-show music and the dark transitions (客電,
  `*todark`, `dark`: Silero 0.00 and no lip sync, as nobody is on stage), which the VAD guard drops
  (372 lines; BGP keeps 474 transcript lines, all in the MCs, which become 476 cues after formatting).
- **Flash also invents dialogue over speech** (the `check` stage, 2026-12-20): wm-20251218's chunk 2/29
  (59–119 s) is a minute nobody spoke ("今日、なんと12月14日!" on a 12-18 stream, colds, 始まりました 46 s
  early) while the members introduce themselves; the same audio and prompt sent again came back right,
  so it's a failed request, not the audio. The VAD guard can't catch it (there is speech). The check
  transcribes the VAD's speech again with SenseVoice (sherpa-onnx `sense-voice-zh-en-ja-ko-yue-int8-2024-07-17`,
  CPU, ~40 s per stream; the 2025-09-09 build is a Cantonese fine-tune) and scores each Gemini chunk
  (`run.log`'s chunk plan, 60 s where it has none, e.g. chunks a resumed run loaded from checkpoints) by the
  share of its text, in kana, that SenseVoice has too (speech runs over 15 s are decoded in 15 s pieces). Over the
  84 ALST streams (2,316 chunks with 20+ kana; measured while runs over 15 s were cut to their first 15 s, 8% of
  the speech; on wm-20251218 real chunks score up to 0.1 higher since, the made-up one the same): real talk 0.36–0.95, made-up chunks 0.00–0.24, about 9 of
  them over speech, almost all a stream's opening minute (60–120 s, after the opening music) or a long
  stretch of laughter, plus ~30 short greetings or sign-offs over music. Songs, chants and tongue
  twisters also score 0.20–0.28 (SenseVoice garbles singing), so a chunk under `CHECK_MIN` (0.3: 78
  of 2,345 chunks in 47 ALST streams and 25 of 583 in 16 of the Gemini-transcribed MRS streams, rescored
  2026-12-21 with whole runs) is transcribed again (`retry/`, up to 2 times): kept if a retry passes, or
  repeats the first try both ways at 0.6+ (a retry that hears next to nothing passes too; made-up talk differs each time: wm-20251218's waiting music
  gave three conversations in three tries), else replaced by SenseVoice's lines, or dropped where it
  heard none (`check.json`; `transcript_gemini.json` keeps the first transcript). `--audit` only scores.
  With no Gemini credit (2026-12-21), `--retry-source whisper` uses Whisper's lines for the flagged chunks
  (`withmeets_whisper.py --flagged`, rerun for a stream when the audit flags chunks it didn't cover; corrected
  like the full transcripts, `corrections_flagged.json`: 19 of 360 lines changed, 2 dropped) instead of a new
  Gemini try, once. When Whisper fails too, Gemini's lines stay only if repetitive (`CHECK_REPETITIVE`: kana
  compressed 3.5× or more by zlib; songs, chants, tongue twisters and laughs measured 4.5–32, made-up talk
  2.3–2.8), else SenseVoice's. Of 100 flagged chunks in 69 streams: 54 dropped (Gemini's lines over music where
  Whisper heard nothing), 41 Whisper's lines (e.g. wm-20260321's made-up "解散" bit became Izumi's real
  greeting), 3 kept (wm-20251201's Happy Birthday, a chant, a laugh), 2 SenseVoice's (wm-20260124's made-up talk
  over laughter; also wm-20260207's real AFTER chant, at 1.5 too varied to keep).
  gemini-transcribe-1 (Google's speech-to-text model, $0.18/h, tried 2026-12-20 on wm-20251218) made
  nothing up and scored higher, but merges overlapping lines (one 12 s line for two speakers and their
  うんうん) and mishears names; its `custom_vocabulary` with the profile's 210 terms swapped members' full
  names (乙宗梢 for 安養寺姫芽, 村野さやか for 徒町小鈴) where no vocabulary got them right, and 8 terms
  of the stream's own cast got every name right.
- **Whisper, the free transcriber** (`--asr whisper`, 2026-12-21): `scripts/withmeets_whisper.py` runs mlx Whisper
  large-v3 over the VAD's speech regions (up to 28 s each, each on its own, the stream's cast and title as the
  prompt) to `transcript_whisper.json`; with `--gpu` from a terminal a 29-minute stream takes 5.5 minutes (Metal
  can't build its shaders inside the Claude Code sandbox; CPU is ~1.2× real time). On wm-20251218 it made nothing up
  over speech and scored higher than Flash per chunk (median 0.79 vs 0.69) but caught less of the speech (0.82 vs
  0.90 of SenseVoice's text) and wrote its usual inventions: over the 38 MRS streams 166 stock sign-offs
  (ご視聴ありがとうございました), 248 lines under avg logprob -1 (English fragments, garbage), 52 likely no speech,
  3 echoes of its prompt, 61 loops (フフフフ…). Reading the transcript drops a suspect line unless SenseVoice
  heard half of it within 2 s and cuts loops to 4 repeats (14,438 of 14,907 lines kept). Then
  `corrections.json` per stream, written by Claude subagents reading the lines with the stream's cast and the
  profile's terms (`.inspect-tmp/withmeets-subs/correction-brief.md`): names and terms written by sound
  (勝ち町 → 徒町, 銀子 → 吟子, 明日の空 → 蓮ノ空, ホリデーホリデー → Holiday∞Holiday), slips the next lines settle
  (ゴミを買え → 語尾を変え), and leftover inventions dropped; text only, never timing. 1,356 lines changed (9.4%)
  and 131 dropped over the 38 streams; the self-introductions they renamed (藤島慈, 乙宗梢) match the speaker
  lip sync gave each line. Gemini, where there's credit, is still better: it hears the audio with the cast
  as context and misses less.
- **Speakers: Gemini's labels are poor** (about 60% consistent with the voices). Per line, the first of:
  the recording's lip sync (`lip/` chunks, from each member's voice) when one member clearly leads; a voice
  classifier (sherpa-onnx CAM++ + ERes2NetV2, the models the subtitler uses) trained on the
  stream's lip-settled lines (99% right on held-out ones at p ≥ 0.7); the lip leader by a smaller margin;
  Gemini. Over the 71 streams with avatars: lip 79%, voice 6%, loose lip 7%, Gemini 8%. Two Gemini habits
  had to be undone first: it nests interjections inside the speaker's long line (one voice can't say two
  things at once, so a decided overlapping speaker is excluded), and returns a line said in unison once per
  voice (kept once). Each member's mouth activity is scaled by her own 90th percentile, floored at 0.1:
  without the floor a member who barely moves her mouth had her noise amplified into speech (wm-20260301,
  wm-20250626). To fix speakers after translating, redo only the lip stage (`--redo lip --until lip`,
  then `--redo subs`): `write_subs` takes cue speakers from a lip stage newer than `formatted.json`.
- **Streams with no 3D member** (13) have no lip sync: solo streams take the one member; the others use a
  voice bank, the lip-settled lines of every other stream (`--voice-bank` rebuilds it; 96% right
  leave-one-stream-out, 98% with 2 members, 92% with 4 or more).
- **Translation**: the subtitler's claude-cli provider (Opus). It can't run inside a Claude Code session (the
  `claude` wrapper's sandbox-exec doesn't nest): run the translate stage from a terminal (`--jobs 3`).
  The local Qwen4-35B (Ollama) translated as well on most lines but slipped on self-reference (徒町 as
  "having Kosuzu around") and is about 6× slower.
- **Split lines**: the subtitler splits a long line into parts (`cue-N-1`, `cue-N-2`, `cue-N-2-1` …) with the English
  divided but the Japanese left whole in the first part, or in none (then only the parts' `words` hold it). 393
  of 44,415 cues had `ja: ""` (e.g. `fes-20260330` at 1915.7 s: the Japanese for 0.8 s, then nothing for 4.3 s);
  since 2026-12-16 `write_subs` gives an empty part the Japanese of the part before it, or the line's `words`. The 76
  `subs.json` that changed (`fes-20260330` and 75 With×MEETS streams; 393 empty `ja` → 0) were uploaded the same day.
- **This Mac**: uv's managed Python 3.12 gets SIGKILLed; use
  `UV_PYTHON=/usr/local/fbcode/platform010/Python3.12.framework/Versions/3.12/bin/python3.12`.

## Fes×LIVE karaoke (`karaoke_lyrics.py`, `karaoke_align.py`, `src/live/LiveKaraoke.tsx`)

The game never showed lyrics on its lives: these are outside the game, approved by the user on 2026-12-16
(`docs/data-not-from-the-dump.md`). Each live's `karaoke.json` (named by `index.json` `karaoke`, separate from the
MC `subs.json`) holds its songs' lines, each mora with a start and length on the `audio.m4a` clock.
- **Words** (`scripts/karaoke_lyrics.py --live <id>`): Kanji and Romaji tabs from Love Live! Wiki
  (`love-live.fandom.com/api.php`; the longest `<tabber>`, not the Game Size one), cached per `songId` in
  `data_cache/lyrics/<songId>.json` (git-ignored). Ateji readings from `{{Ruby Text|夢|ドリーム}}` and `生命(いのち)`,
  furigana and Hepburn romaji split into morae with fugashi/pykakasi; punctuation kept out of the timed morae
  (`pre`/`post`), and ASCII in romaji mode. Where a kanji word's or a number's dictionary reading disagrees with the
  wiki's romaji line, the reading comes from the romaji, only if the whole line's romaji then matches (UniDic read 私
  わたくし in all 79 runs, 78 of them sung わたし, 明日 あす, 海月 かいげつ for くらげ, and gave 360° or 1回 no reading;
  a run starting with っ, as in 笑って, also lost its doubled consonant. 632 of 2,966 lines disagreed on 2026-12-16,
  39 after, mostly wiki typos and 月・火・水…).
  `--rebuild` redoes the cached songs from their cached wiki lines without fetching.
- **Timing and singers** (`scripts/karaoke_align.py <id>`; `uv run --group karaoke`): per song timeline, the audio
  slice (ffmpeg output seek), Demucs `htdemucs` vocals, then CTC forced alignment with
  `NextFire/mms-300m-ForcedAligner-karaoke-ja-Latn`, kept off instrumental breaks and cheering by a silence prior
  from the live's 30 Hz `lip/` mouths. The same `lip/` data names the singers (with ZuraMaru's videos, below, where
  it can't tell): one member is a solo, 2–4 a unit,
  5 or more the group (`[]`); a hand-off within a line splits it at a clause boundary rather than colouring part of
  a line. Morae are kept off the vocal stem's silences (40 dB under its 95th percentile for 0.2 s or more), and a
  line the alignment scatters over a gap (its tail thrown into a later outro or the next phrase) is aligned again on
  its own inside its stretch of singing. Lead-in 0.40 s, lead-out 0.35 s, gaps under 0.50 s linked. Writes
  `karaoke.json`, adds the key to `index.json`, and a QC page at `.inspect-tmp/karaoke/<id>/report.html` (lines whose
  timing disagrees with `lip/`, or with morae on a silent vocal stem). About 40 s a song on this Mac's MPS. Not
  hand-checked line by line (`source.verified: false`).
- **Performances the lyrics don't fit** (`SONG_FIXES` in `karaoke_align.py`, checked 2026-12-16 against the vocal
  stem, `lip/` and the aligner model's own greedy transcription of the stem): which wiki lines a performance sings, and
  windows that hold a line where it's sung. Dream Believers and KEY of Like! end on about 25 s of "la la la… na na na"
  the wiki doesn't list, so their last lines are pinned before it ("Dream Believers I believe!" comes right after the
  last chorus line in all ten performances, not 27 s later; the 103期 three, timed 2026-12-22 once #393 put them in
  the setlist, as in the others); 103期3月度's On your mark sings its second 僕は僕を信じたい through by 845.0 s, where
  the aligner had thrown the last い 6 s later; 竜胆祭's first Dream Believers (fes-20251031, 661 s)
  stops at 801 s in verse 2 (the music, vocals and `lip/` all end; it's sung again in full at 3341 s). Lines the
  wiki leaves out go in too (`insert`): Fanfare!!!'s spoken skit in fes-20241028 (824–848 s), seven lines as ZuraMaru
  transcribes them (below), which the aligner's transcription of the live also hears. Natsumeki Pain's three
  "Let's enjoy summer time!" in fes-20250829 are held where ZuraMaru's video puts them (2581.3–2583.9 s, on their own
  4 s after 私たちの夏だ, 2646.8–2649.4 s and 2754.0–2756.0 s, voices no member's mouth shows). The Japanese model
  can't time that quiet English line (it crushed two of them into 0.5 s of a 1.4–1.5 s voice), so `spread` lays each
  mora over the vocal stem's voice inside the window (its longest voiced run, between the neighbouring
  lines), by its CTC tokens; with too little voice there, or no vocal stem, the aligner's timing stays. 浮世 in On your mark is sung
  うきよ, not the wiki's (and ZuraMaru's) "Ikiyo" (`ROMAJI_FIXES` in `karaoke_lyrics.py`). Where the dictionary's
  reading isn't what's sung and another difference in the line keeps the wiki's romaji from replacing it,
  `READING_FIXES` gives the word its sung kana (21 lines in 10 songs, checked by ear 2026-12-18: 月・火・水・木 げつ・か・すい・もく,
  何百回 なんびゃっかい, 一等賞 いっとうしょう, 永遠 とわ in Hanamusubi, 1+1=100 いちたすいちわひゃく…).
- **Singers from ZuraMaru's lyric videos** (`scripts/karaoke_zuramaru.py`, `karaoke_zuramaru.json`, #139, 2026-12-17/18):
  ZuraMaru (youtube.com/@ZuraMaru_5) makes colour-coded lyric videos that write each member's name over their portrait
  while they sing, so a video says who sings when on the studio recording's clock, hand-offs inside a line included.
  63 videos were captured in the VS Code browser (`karaoke_zuramaru_capture.js`: the browser has no AAC/Opus decoder,
  so the player gets a SourceBuffer that swallows the audio and the picture plays silently; a frame every 0.5 s; one
  run of the browser tool lasted about 70 minutes on 2026-12-18, so about 11 videos to a run). A
  name is read from the edge energy of the band the names sit in, over the slot's usual (0.95–1.4 without a name,
  1.25–5 with one; Otsu's threshold per slot, under 1% of frames near it). One offset puts a video on a live's clock,
  the one that best correlates its names with the members' `lip/` mouths (0.52–0.88 for the 72 performances with a video,
  71 for singers and Natsumeki Pain's for timing, each at least 0.15 over the best offset more than 3 s away, saved
  as `rival`; a song can start a minute into its timeline after an MC, so the search runs from
  30 s before to 150 s after its start). `karaoke_align.py` then takes a line's (or clause's) singers from the video
  unless `lip/` clearly disagrees: a named member's mouth stays shut (under 0.12 of their usual opening) or one the
  video doesn't name opens theirs wide (0.5 or more); between those `lip/` can't tell (a member mouthing someone
  else's line, every mouth around 0.2 in a group song). Only where the video's lineup is the performance's: the 104th
  Natsumeki Pain's parts went to other members in the 105th version (fes-20250829), so that video gives only timing.
  The videos were picked per performance by lineup (2026-12-18; Icy added 2026-12-19, which ZuraMaru titles "Icy", not
  the wiki's "Aishii"; the others were searched again by their Japanese titles then, with no more found): 71 performances of 59 songs in 18 lives use one; the rest of the 97 (91, and since 2026-12-22 the 103期's three Dream
  Believers and three On your mark) have none whose lineup is theirs (the 2023 lives' songs ZuraMaru only has as 104th
  versions, Dream Believers, On your mark, KNOT, Identity, Do! Do! Do! and others; Yup! Yup!
  Yup! and Legato have no video; Runway is a solo). Icy's B.G.P. version (fes-20260330) speaks a different dialogue
  from the original's, the only one the wiki has; its seven lines are ZuraMaru's (`SONG_FIXES`). Since 2026-12-19
  `yt-dlp` downloads the videos (with the keychain's certificates, `SSL_CERT_FILE`, for the session's proxy) and
  `karaoke_zuramaru.py frames` takes a frame every 0.5 s from the download, instead of the browser capture. Of those 70
  performances' 3,309 lines, 336 changed singers (88 on 2026-12-17, 243 on 2026-12-18, Icy's 5 on 2026-12-19, besides
  its new spoken lines; Mira-Creation's quick exchanges most, 30 of 69, pairs `lip/` couldn't split). `lip/` overrules
  the video on 82 lines; the QC page flags them
  ("lip/ over video"), as in Fanfare!!!'s skit, where all three react with their mouths open.
  The 2024-04-29 and 2025-01-26 Dream Believers match the 104th Ver. video best, 2025-03-30's (SAKURA Ver.) the
  Sakura Vers. one (0.846 against 0.750). A song that took singers from a video names it (`singersVideo` in
  `karaoke.json`), and the file's `source.singers` credits ZuraMaru when any song does. The lineup check compares the
  video's members with the members who sing the performance (mouths open 5% of the song or more; the end of an MC
  inside the slice opens one 0.2–1% of it).
- **Hand fixes** (`scripts/karaoke_ass.py`): export a song to Aegisub `.ass` (`\kf` morae, karaskel `#` furigana,
  one style per member) and import the edited timings and singers back.
- **Fixes from viewers** (#113, 2026-12-19; for everyone since 2026-12-20, after a day in the beta: `KARAOKE_FIXES_ON`
  in `src/live/KaraokeFixSheet.tsx` is on wherever there's a signer to send to). Decided with the user that day: the signer and a private bucket, anonymous with an
  optional note, reviewed on the admin site, applied by a script that uploads only after the user's OK for each batch. Live in the beta since
  2026-12-20 (the user's OK): `gs://hasu-archive-fixes` made, signer `00016-spr`, hasu-admin `00009-kgd`, the log
  exclusion widened, beta `b90080aa`.
  - *Sending one.* With the lyrics on, ⚑ beside the play bar's ♪ pauses and opens a sheet on the line just sung (it
    also lists the two before it, and the next when it's already up). **Timing** nudges the whole line earlier or later
    in 0.1 s steps (3 s at most), and Play hears it with the nudge; **Singer** picks members of that live, or Everyone.
    The karaoke draws the draft while the sheet is open (`applyKaraokeFixes`, `src/live/karaokeFix.ts`); nobody else
    sees it. A note (200 characters) is optional. Send posts it to the signer's `POST /karaoke-fix`
    (`services/asset-signer/karaokeFix.mjs`; a GitHub issue link is offered if the signer can't be reached).
  - *What a fix is.* Its line by start and text (unique in every karaoke.json on 2026-12-19: 4,356 lines in 20 files),
    and what the line should be, not how far off it was: `to`, when its first mora starts, or `c`, its singers. So it
    can be applied twice and still means the same after a re-alignment. The signer checks it against the live's
    own `karaoke.json` and `index.json` members (read from the asset bucket, cached 10 minutes), refuses a timing fix
    that would move a line past the same words sung again ("Just do it" comes three times in 5 s in fes-20240429's
    Identity), and stores the line as it really is, with which time those words come in the song (`n`).
  - *Abuse.* Origin check, 2 KB bodies, 20 an hour per sender and 500 a day per instance (in memory; senders are HMACs
    of the IP with a per-process salt, never logged or stored), no note longer than 200 characters, and nothing changes
    without review. Cloud Run's request lines for the route are kept out of the logs like the load reports'
    (`services/monitoring/setup.sh`). The note shows only on the private admin site, never in the repo. Pages on
    localhost get a 403 from the real signer (a dev server's `.env.local` points at it), so test sends don't reach the
    queue; a local signer with `FIXES_LOCAL_DIR` takes them.
  - *Reviewing* (hasu-admin's **Karaoke** tab, `docs/monitoring.md`): reports grouped by line, each with **Preview**,
    which opens the viewer a few seconds before the line with the fix applied (`live.html?live=…&t=…&kfix=<s>:t<to>` or
    `<s>:c<id>.<id>`; a "Fix preview" pill says so), the time adjustable before **Accept** (within 3 s and short of the same
    words sung again, which the report carries as `prevSame` / `nextSame`), **Reject** and **Reopen**. Accepting one marks
    the other new reports of the same kind on that line `merged`; reopening it puts them back to review.
  - *Applying* (`scripts/karaoke_fixes.py`): `pull` brings `scripts/karaoke_fixes.json` (the committed log: line,
    change, report id, date; nothing from the sender) in step with the reviews: accepted reports in, re-reviewed ones
    updated, reopened or rejected ones out (applied ones stay); `apply` downloads each live's
    `karaoke.json` fresh from the bucket into `public/assets/` and applies the log (lines found by song, text and `n`;
    a fixed line keeps the report ids in `fx`); after the user's OK, `upload --yes` sends them with
    `upload_assets.py` (new `src/assetVersions.ts`) and marks applied only the reports whose fix is in the file (a
    skipped one stays accepted, and `apply` says why); `pr`, on a branch of your own, commits the log and the versions
    and lists that upload's fixes. The fix shows once that PR deploys. `karaoke_align.py` applies the log again after re-timing a song. The
    viewer's preview and the script apply a fix the same way (`scripts/karaoke_fixes_cases.json`, tested in CI by both).
  - *Trying it locally* (2026-12-19's round trip): a worktree `public/assets` whose folders link to the main store except
    the live's own `karaoke.json` (a copy), then `PORT=8099 KARAOKE_LOCAL_ASSETS=$PWD/public/assets FIXES_LOCAL_DIR=<dir>
    node services/asset-signer/server.mjs`, the admin with the same `FIXES_LOCAL_DIR` and
    `KARAOKE_PREVIEW_URL=http://localhost:5173/` (`docs/monitoring.md`, "Local run"), and `VITE_ASSET_BASE_URL=
    VITE_KARAOKE_FIX_URL=http://localhost:8099/karaoke-fix npx vite`; then `pull --from-dir <dir>`,
    `apply --assets public/assets`, `upload --assets public/assets --from-dir <dir>` (marks them, uploads nothing). Never
    `vite build` with that linked `public/assets`.
- **Drawing** (`src/live/karaokeCanvas.ts`, also used by MP4 export): one 2D canvas, two pre-rendered bitmaps per
  line as K-STAGE (`utau.link/karaoke`) does: unsung white with a dark border, sung in the singer's colour (amber
  for units and the group) with a white border, every stroke drawn before every fill so thick borders never cover a
  neighbouring letter; the sung bitmap is revealed by one clip rect per row (base text, furigana). Two rows
  alternate as on DAM/JOYSOUND (the next line dimmed in the other row when it starts within 3.5 s; one row on a
  stage under 280 px tall); each line starts with its singers' `icon_charasymbol_<id>.webp`
  (`scripts/export_live_charasymbols.py` → `live/ui/symbol/`, also in every member badge, `src/components/MemberBadge.tsx`). Drawn from the viewer's
  rAF loop, no React render per frame. Off by default; `K`, the play bar's ♪, or View → Lyrics (Kana with furigana /
  Romaji / Off) turns them on, and the choice is remembered.

## Calls (MIX) over the karaoke (`src/live/mix.ts`, `src/live/mixData.ts`; beta only, 2026-12-19)

The audience MIX, 口上 and calls fans shout at real lives, shown over the Fes×LIVE karaoke songs as a call guide to
practise with. The placements come from fan guides written for **real lives**, not from these broadcasts (in-game
virtual lives, whose audience is the game's): the UI says "From fan guides for real lives", never that this audience
did it. View → Calls: Off (default) / Calls (what's shouted during the singing: placements on the `call` layer) /
Calls + MIX (also the chants in the instrumental gaps, the `mix` layer, with their lead-ins and previews), remembered as
`live-viewer:mix-mode` (the first beta's "on" / "all" read as Calls + MIX); works with lyrics off. The user picked these
two over a tier choice (Calls / All calls) on 2026-12-19: tiers confused.

- **Sources** (`MIX_SOURCES`, linked in the View panel; downloaded 2026-12-19): hasu_mix's notes on Dream Believers,
  ド！ド！ド！ and 全方位キュン♡ (interwoven with lyric cues: the best anchors); 高卒's 蓮ノ空 mix一覧 (27 songs, one
  fan's list, updated 2026-05-12); 音質派's post (2025-02-15, pre-105期, the most hardcore); lovelivecall (track and
  cast calls only, no MIX: the "mainstream" tier); ハスソラコネクト (コールなし / 裏打ちのみ lists). MIXDEX
  (hamproductions) is credited for the codex shape (paired kana/romaji rows) and, since 2026-12-27, for the counted
  MIX's syllable timing (可変3連, and within the hand-counted words below): every hit on the beat its `rhythm.json` measures (`mixdex/app/src/data/rhythm.json` in
  hamproductions/vibe-code-creations, from ten recordings; the user asked for it). The repo has no licence; nothing
  else of it is copied.
  English names and romaji follow the **Wota Database** (Midnight Aerie, Ashes, Dracil; tinyurl.com/WotaDatabase; the
  user's pick, 2026-12-19) where it has the chant: Standard MIX "Taigā! Faiyā! … Jyā-Jyā!", Japanese MIX "Tora! Hi!
  Jinzō! Seni! …", Variable MIX (Myōhontusuke Plaza), World Chaos MIX "Wā! … Shoushuusha!", Triple Variable MIX,
  Gachikoi / Bismarck Koujou, Hogwarts MIX, Japanese Derivative MIX, Spanish MIX's words. Chants it doesn't have are
  written in its style (macrons, "!" after each word); a space inside a word becomes a hyphen, since a row's kana and
  romaji must have the same number of tokens.
- **Tiers.** mainstream: what call guides that skip MIX keep (ズッキュン/バッキュン, Dream Believers' la-la and
  interlude claps); established: the standard MIX and 口上 forms a guide places (スタンダード, 日本語, 混沌, ビスマルク,
  ガチ恋…); hardcore, kept in the data but in neither view since 2026-12-19 (`MixFilter.hardcore`): joke MIX (総武快速 and 半蔵門線, 富士急, パン; ド！ド！ド！'s
  Hogwarts MIX stays established: two guides place it, and so does its ラスサビ2 可変3連MIX, which 音質派 says not to do:
  the user wanted it shown, 2026-12-27), and single-guide calls a mainstream
  guide calls disputed (Dream Believers' オーイング, オレモー). A `slot` holds alternatives: the highest tier allowed
  wins, then the first listed.
- **Left out entirely**, not even in the data: vulgar chants (several みらくらぱーく！ spots, the マン毛エターナル
  tails), and chants naming real people (菅叶和mix in Dream Believers' interlude, パンmix's 松たか子 row). A comment
  in mixData.ts marks each spot. Dream Believers' fufu / fuwa / 大高コール (hasu_mix only, 賛否両論 per lovelivecall)
  aren't in yet.
- **States.** Every songId in a karaoke.json has one (70 songs, 91 performances as of 2026-12-19): `placements` (6
  songs: Dream Believers ×7 performances, ド！ド！ド！, 全方位キュン♡, アイデンティティ 104期NEW only (its 103期
  version has claps only), ファンファーレ！！！, ハッピー至上主義！), `no-call` (14: a "Just listen" note for 6 s at the
  song's start), `ura-only` (9: "Claps only"), `unknown` (41: nothing shown; 18 of them have a single guide or image
  call tables, docs/followups.md).
- **Timing.** Guides place chants by section and lyric, so each placement names a lyric cue (a few words, never a
  line) and is resolved per performance against karaoke.json: `gapAfter` the nth sung line containing a cue, `intro`,
  `outro`, `from`/`to` points (a line or a word in it: start, end, last syllable, next line), `at` a point with a
  `dur`, or `word` (every sung ズッキュン). Gaps come from the sung morae (first `m.t` to last `m.t + m.d`): a line's
  `s`/`e` often runs on into the next line (gap 0.00 in Dream Believers SAKURA, where the morae give the 11.4 s 1in
  gap, about 8 bars at 168 BPM). Placements sharing a gap play in order (a fixed `dur` first, the rest by token count,
  later ones saying their lead-in inside the gap, never past its end). A short call (stretched to 0.9 s or given a `dur`)
  stops where the next placement starts. **Counted in beats** (the user, 2026-12-19): スタンダード, 日本語 and アイヌ語
  ゼンキョウ carry beats per token, and so do their lead-ins: うりゃおい×4 two bars, five claps a bar, しゃー行くぞ a
  bar, then the MIX's 16 beats (20 with ファイボ ワイパー), ending as the next sung line starts (its first syllable taken as
  the bar line). In those 16 the words fall on beats 2 and 4 (the row's `rest: 1`, then each word said in a beat and a
  beat's rest: parts `[1, -1]`) and the last word starts on the last
  bar's 2nd beat with its second half held to the verse (ジャー|ジャー, 化|繊: parts `[1, 2]`, drawn as a wipe path); its
  lead-in takes the 16 beats before, over the end of the line before if need be (never over another placement), and
  the gap's other placements fit before that. After the last line it's counted forward (lead-in from the first beat
  after the line). 混沌MIX is counted too, back from the end of its window over the 落ちサビ: わ！×6 two beats each on
  the downbeats (three bars) and ワールドカオス the 4th; 諸行 木暮 時雨 神楽 a beat each on beats 2 and 4 (parts
  `[1, -1]`: a negative part is a rest); 金剛山 翔襲叉 from the next bar's 2nd beat, a beat a syllable, しゃ two; then
  黒雲 無常 世界混沌 over the last two bars, 世界混沌's せ a half-beat pickup into the last (かい, こん a beat, とん
  two). The short version (ド！ド！ド！, アイデンティティ) stops after 翔襲叉: 8 bars against 10. 可変3連MIX
  (ド！ド！ド！'s ラスサビ2, 2026-12-27) is counted back from 突破じゃい over the 16 bars before it (フレフレ私たちへ
  comes in about two beats after the first): eight rows of two bars, a part per syllable on MIXDEX's beat, its gaps
  as rests. **Against MIXDEX** (2026-12-27, its measured スタンダード, 日本語, アイヌ語ゼンキョウ and 混沌): every word
  counted above starts on MIXDEX's beat but one, アイヌ語's ミョーホントゥスケ, which takes the whole last bar (from its
  1st beat, not its 2nd). The syllables within now follow MIXDEX too (タイ|ガー swung, ガー on the beat's last quarter;
  こ|ぐ|れ a quarter beat apart; a word sounds ~0.7 beat and rests till the next), and so do the lead-in's claps (on 1,
  2, 2&, 3, 4, not five even) and しゃー (from 1, held) 行くぞ (from 3). Kept: the last word held to the verse (MIXDEX's
  化繊 ends at 14.7), the 20-beat スタンダード with ファイボ ワイパー (MIXDEX's one recording adds 8 beats, ジャージャー
  held: 40 with the lead-in in 全方位キュン♡'s 38.5-beat gap) and the 8-bar short 混沌 (MIXDEX's short version is
  written, not measured). `~/.cache/hasu-web-reader/mix-tools/mixdex_beats.py` converts. The tempo is the song's `bpm`, from the game's rhythm-game charts (`rhythmgame_chart_<musicId>_<n>`:
  after the usual decryption a raw-deflate JSON with `Bpms` / `Beats` / `Offset` / `Notes`, `ChartResolver.ToBuildData`
  0x4AF1984); songs with no chart in the final catalog, from their heart score (`musicscore_<musicId>.csv`: in every
  charted song checked, one heart every 4 beats from beat 8). As of 2026-12-19: Dream Believers 162 (chart 105101),
  ド！ド！ド！ 197, 全方位キュン♡ 190, アイデンティティ 104期NEW 202 (chart 204101), ハッピー至上主義！ 173 (chart 103119);
  ファンファーレ！！！ changes tempo (168, then 220 from 5.7 s) and has no counted chant. Only the tempo is used: a grid
  from the karaoke's song start (where each chart's single 4/4 entry at 0 would put it) isn't on the music. Dream
  Believers' 1in verse falls at grid beat 69.47 / 99.17 / 69.96 / 69.04 / 70.33 across its performances (every position
  in the bar, half a beat off in fes-20240429), though 1in and 2in agree within each one; snapping to it put the MIX on
  the off-beats there (the user, 2026-12-19). So a counted chant is counted from the line it leads into, at its bar
  line: its first syllable, or a `gapAfter`'s `barLine` (a word of that line and beats from it). Dream Believers' bar
  line is 4 beats before 舞 / 出 (by ear, the user, 2026-12-19: on the first syllable it came in a little early, on 舞 a
  bar late). Its first syllables' alignment wanders (むねに sits 4.7–5.0 beats before 舞 in most performances, 1.4 in
  SAKURA's 2in), 舞's doesn't: from it the 1in and 2in MIX end 232 beats (58 bars) apart in all seven performances. The
  other songs' bar lines aren't checked yet (one performance each, nothing to compare). Other rows wipe
  evenly (their tokens one share each).
  A lone uncounted chant's lead-in shows in the 3.2 s before it (inside its window when the previous placement leaves
  under 1.2 s, as 全方位キュン♡'s ending after its I love you), and the next MIX is previewed (dimmed, with its name)
  up to 7 s ahead. Outro chants carry a `dur` (12–24 s): a song's `end` can run on into the MC (162 s after Dream
  Believers in `fes-20250126-2`), and an outro can name a line it needs (`after`), so a performance cut short gets none.
  Times follow the song's `offset` as the lyrics do. The timing is only as good as the karaoke's alignment, which nobody has checked by
  ear (ファンファーレ！！！'s first line stretches 盛り上 over 6 s, so its 倍速 MIX get under 2 s).
- **Drawing** (`src/live/mixCanvas.ts`, also burned into an MP4 export with "Burn calls"): one row above the lyric
  rows, rendered once into two bitmaps (unsung, sung) as the lyrics are (at their place when lyrics are off), Noto Sans JP 600, a chip with the chant's name, dark outline and white
  fill, wiped in the game's cyan `#65defc` (violet `#938aff` for hardcore). Romaji follows the lyrics' mode (the last
  one picked when lyrics are off). The sr-only mirror reads the chant before the lyric.
- **Checking.** `node --experimental-strip-types --test src/live/mix.test.mjs` (CI) tests the engine on a synthetic
  song and the data's shape; `node --experimental-strip-types scripts/check_mix.mjs [live dir]` (local: CI has no
  karaoke data) resolves every placement in every performance of the main checkout's store, prints the windows and
  fails on a missing state, a lyric not found, a MIX window under 1.5 s, kana/romaji token counts that differ or a
  missing source, and on a call window under 0.6 s. `fes-20251031`'s first Dream Believers stops in verse 2
  (`SONG_FIXES`): its later placements and its outro (`after: "いつでも夢見"`) never resolve, and check_mix expects
  that.
- **Adding a song**: read the guide, write placements with cues from the song's karaoke lines (all its performances:
  check_mix lists them), put the source in `MIX_SOURCES`, run check_mix and look at it in the viewer.

## The game's chat, and timed comments (#1042; beta)

The plan (agreed with the user 2027-01-01): comments pinned to a moment in a live, posted by anyone with a name and shown
to everyone who watches that moment later, in the game's own chat panel, mixed with the chat the game's archive kept.
Phase 0 (what the game's data and code say about the panel, below) and phase 1 (the panel in the viewer with the kept chat,
"In the viewer") were done 2027-01-01; posting (a Cloudflare Worker with D1) and moderation are next. The panel is on the
beta (`beta-slice/timed-comments`: `src/live/chat/`, `scripts/export_chat.py`).

**Where it is.** Not in a bundle: the live UI is built into the APK's `data.unity3d`, in `sharedassets14.assets`, which
`FesLobby` (level 14) and `FesLive` (level 15, only a `LiveSystemSceneView` of its own) share. Its classes are in
`School.LiveMain` (`ChatLogPresenter`, `ChatCommentNodeView`, `ChatGiftNodeView`, `ChatMessageCardNodeView`,
`ChatCommentInputView`, `ArchiveChatLogPresenter`, …). Dumped with `.inspect-tmp/home-story-terms/game-ui/tree.py
data.unity3d sharedassets14.assets …` (3,733 nodes, `.inspect-tmp/timed-comments/sa14.json`); `find_chat.py`,
`show.py` and `layout.py` there find and print the chat's nodes. A MonoBehaviour's `m_Script` must be resolved through its
file's externals: looking every pathID up in `globalgamemanagers.assets` names the wrong classes and misses these.

**Where the chat sits.** The canvas is 1920×1080 (`CanvasScaler`, Expand). Each case has its own parent, and
`ChatViewChangeParentPresenter` moves the one `ChatView` between them:

| Live / device | Parent | Layout |
| --- | --- | --- |
| landscape / landscape | `MenuSize` → `TimelineArea` | a column 711 wide on the right, full height |
| landscape / portrait | `TImelineMenuArea` | on a 1080×1920 safe area: header 200, the picture 608 (16:9), the chat the rest, footer 238 |
| portrait / portrait | `MenuSize` → `TimelineArea` | the bottom 1050 |

So a phone held upright gets the chat under the picture in the game too. `ChatView` (vertical layout): a 165 header
space, the log (flexible), the input row. The log is a scroll view with a node pool per row type (10 each) and a
round scroll-to-end button (60, `#646464`, sprite `jump_02`) 60 in from the bottom right.

**The rows** (sizes in canvas units):
- **Comment** (`ChatCommentNodeView`): at least 36 high, padding 10, inset 15 each side. The name (Noto Sans JP Medium
  26, white) and the body (Noto Sans JP Regular 26) on one text: the body starts with the name in a transparent
  `<color=#00000000>`, so the body follows the name and wraps under it. Background a rounded rectangle (radius 35),
  clear by default; the record's colours override.
- **Gift** (`ChatGiftNodeView`): 100 high, a rounded rectangle (radius 20, `#382195` at 90%, the record's colour
  overriding), the player's icon (70) at the left, the name (Noto Sans JP Medium 24), the points (Poppins Light 25, bold,
  "13,000" and "pt"), and the gift's item icon (90, `icon_item_<id>`) at the right with its count pill ("x999", Poppins 20,
  a gradient) and a sparkle (`purmoe_school_gift_log_highpoint_normal_0`, animated). Two off outlines (white 90%, radius
  16; `#382195`, radius 20) are for the highlighted tiers.
- **Message card** (`ChatMessageCardNodeView`): as the gift's frame, `#1fd7c4` at 80%, the icon, the name and a body
  (Regular 26), padding 30.

**The input row** (`Horizon`, spacing 10): the emoji button (80), the text field (`#505050`, radius 50), the message
card and gift buttons (80 each); the emoji palette (436 high) opens below it. The text field allows 2,000 characters
(`TMP_InputField.m_CharacterLimit`, the emoji codes included); the longest kept comment is 592.

**Emoji** are written in a message as `:name:` (`:face_kozue_normal:`, `:suki:`), the name from `emojis.tsv` (95 emoji
in the 9 categories of `emojicategory.tsv`, four of the categories membership-only); `ChatCommentDisplayBodyBuilder` swaps them for
sprites. The sprites are the bundles `sc_emoji_sprite` (a TMP sprite asset) and `sc_emoji_atlas` (95 sprites of 120 × 120).
In a line each is drawn as TMP draws a sprite asset with no face info of its own (`m_PointSize` 0): as high as the text
font's ascent line (Noto Sans JP's SDF asset: point size 40, ascent 46.4, line height 57.92) × the glyph's scale 1.5, its
advance 132/120 of that and 30/120 of it under the baseline; at the chat's 26 that's 45 units, about 1.74 em (TMP 3's
rule, from its source, not disassembled here). The comment text's `lineSpacing` is 44 (`ChatCommentNodeView.SetRecord`,
0x4493F20: `0x42300000`), hundredths of an em added to the font's line height; a comment row is its text's preferred height
plus `padding`, and `ChatLogListViewHandler.AlignNodes` (0x44960E4) puts the rows 20 apart from 20 down.

**The log** (`ChatLogModel`) keeps the last **20** records: `FesLiveModelsFactory` and `FesConnectModelsFactory` both build
it with `logMaxCount` 20 (`CreateGlobalTimelineChatLogModel`, 5.1.0 RVAs 0x44F2BE0 and 0x44F04F0, `mov w1, #0x14` before
the constructor). It drops records whose timeline id it has seen and hands new ones to the view in batches every 0.3 s
(`DEFAULT_PUBLISH_INTERVAL`).

**The archive replayed its chat on the video's clock.** In an archive (FesConnect, WithConnect, WithStation) the polling
models (`FesConnectPollingModel(archiveId, timelineUnixTime)`, `SetPlayPosition(playTimeSecond)`) asked the server for the
chat around the play position (`GetFesTimelineData`), and `ArchiveChatLogPresenter` (its `Initialize` callback, 0x3F0CBCC)
restarts each polling model and clears the four logs (timeline, comments, gifts, message cards) on an event that carries a
time, most likely a seek (the subscription isn't traced). So timed comments are how the game's archive worked. That server
is gone. What survives is what the archive details (`data-inspect/mega-metadata/archives/`, `with_station/`) kept in
`timelines`: 4,710 records in 403 streams (about 12 each, at most 44, none in 49), 3,976 gifts and 734 comments. A record:
`type` (`comment`, `gift`), `timeline_id` (a ULID), `submit_time` (UTC, to place it on the video with the details'
`unixtime_live_rec_started`), `user_name`, `user_icon_parts_info`, `display_user_icon`, `name_color`, `text_color` and
`background_color` (`#RRGGBBAA`: comments `#00000000`; gifts by tier `#E5982F`, `#F8E443`, `#66E6AF`, `#E25D77`,
`#8DF6FF`), `animation` (`icon_normal_twinkle` 2,222, `icon_strong_twinkle` 286, `gift_box_falling` 215); a comment
`body` and `sender_type` `player`; a gift `item_id` (54 items), `amount` and `gift_pt`. Every kept record falls in the first
second of its video (submit time − `unixtime_live_rec_started`, 0.0 to 0.97 s; the details' `current_play_time_second` is 0):
the first page the server sent at play position 0. `GetFesTimelineDataRequest` sends `archives_id`, `play_time_second`
(whole seconds) and `timeline_unixtime`; the response is `timelines` and a `polling_interval` the server chose. So after a
seek the game's log started empty and filled from the new position: nothing from before it.

**A player's icon** (`ProfileCustomPreset` with `EditType` Icon, the record's `user_icon_parts_info`, sometimes JSON
encoded twice) is parts laid out on a canvas. The compact keys are `BaseCustomDataToServer` (`A` the edit type, `B` the
parts) and `CustomDataToServer`, read into `StickerCustomItemData`: `A` the `DecorationType` (0 Sticker, 1 Card, 2 Data,
3 Etc, 4 Effect, 5 Shape, 6 IconFrame), `B` its name, `H` the id, `I` the master id, `J` a movie, `K` deleted, `L` locked,
`D` the layer, `E` the anchor position, `F` the size, `G` the rotation (each `ConvertVector`, 0x4D5965C: the numbers / 10),
`M` the colour, `N` the outline colour, `O` the outline thickness.
- The canvas is 580 × 580 (`GameDefine.GetPresetScale(Icon)`: 5.1.0's tables at 0x1b00430 / 0x1b001b0 give 702 × 966 for a
  card, 580 × 580 for icons, 648 × 930 for the home). `rectBase` (`PresetBase`) is sized to it and scaled to the icon's 70
  (`UpdateRectBaseWidth`); `rectContent` (`Content`) is 12 in from its edge, a white circle whose `Mask` shows its graphic.
- Each part is the prefab `ProfileDecorationDispOnly` (`resources.assets`: a root and an `Image`): the root at `E` from the
  centre (y up) turned `G.z` degrees (set as `eulerAngles`), the image `F` across (`RefreshCustomPrefab`, 0x4D5779C), in
  `LayerId` order; a deleted one isn't shown (`UpdateIsDisp`), a Data one has its image off.
- Its picture (`ProfileDecoration.GetImageSprite`'s branch for Icon and CircleIcon, by the master id `I`):
  `icon_prof_sticker_{I:D8}`, `icon_prof_card_{I:D8}`, `icon_prof_etc_{I:D8}`, `icon_prof_effect_{I:D3}`,
  `icon_prof_shape_{I:D3}`, `icon_prof_icon_frame_{I:D7}` (the card and home edit types use the full pictures instead:
  `image_sticker_{D8}`, `shape_sticker_{D3}`, the card's full art).
- An effect and a shape take `M` as their colour (`ProfileDecorationSetter.SetCustomColor`, 0x4D4797C: `(type & ~1) == 4`;
  not an Etc). A shape whose `ShapeStickerRecord.OutlineGenerateType` isn't 3 (100: 1, 108: 2) then gets `UI/SDFOutline`
  (`SetShapeOutline`): `_SDFTex` its picture's SDF, `_OutlineColor` `N`, `_OutlineWidth` its `OutlineThickness` (`O` /
  1,000,000, the constructor at 0x4D589CC; the property's range is 0–0.45) and, for an `icon_prof` texture, `_EdgeSoftness`
  0.04 (`ProfileDecoration`'s static property ids). The SDF is `RuntimeSDFGenerator.GetSDFAsync(texture, 10)` (64 for the
  full shape pictures; `UiSdfCacheManager.BakeAllShapes`), the compute shader `CommonUI/SDFCompute` (`resources.assets`,
  its GLES3 kernels readable in the LZ4 blob): seeds are the pixels with alpha > 0.5 and the rest, jump flooding finds
  each pixel's nearest of both, and the value is (distance to the nearest outside − to the nearest inside) / 20 + 0.5,
  so 0.5 is the picture's own edge. The fragment program (GLES3 source in the shader's blob): `fw` = |d/dx| + |d/dy| of
  the SDF + the edge softness; with an outline (width > 0.001) the sprite × colour shows past 0.5 + width
  (smoothstep over ±`fw`), the outline colour between 0.5 and there, nothing outside; without one the sprite × colour with
  its alpha cut at 0.5. So a shape's outline lies inside its edge, and a colour with alpha 0 leaves only the ring.
- An IconFrame part isn't drawn among the parts: its picture replaces the ring `ImageFlame` (`ui_profile_icon_frame_x160`,
  the canvas's size otherwise), reaching `IconFramePadding` (92) past the canvas on every side (`SetIconFrameImage`).
- 5.1.0 ships one frame, 5000061 (「Chapter SS Rank」, Chapter 1's), as a placeholder: its bundle holds only
  `icon_prof_icon_frame_5000061@dummy`, a grey badge reading "Rank SS Frame", which is what its address loads.
- In the chat the viewer shows: 1,509 icons (1,800 records with one) from 959 pictures (538 cards, 371 stickers, 36 Etc, 6
  frames, 6 effects, 2 shapes), all in the bundles; no movies, 11 deleted parts; only effects and shapes have colours, and
  only 3 shapes an outline.

### In the viewer (`src/live/chat/`, `scripts/export_chat.py`; beta)

`export_chat.py` writes `live/chat/` (uploaded 2027-01-01, the user's OK): `<live id>.json` for the 153 lives in the viewer
with kept chat (1,999 records; each the details' fields with `t`, seconds on the video, and `icon`, its picture's key),
`ui/` (the panel's 36 sprites from the built-in data), `emoji.webp` + `emoji.json` (the 95 in 64 px cells, 202 KB),
`gift/` (the 54 items' icons and their rarity frames, `ItemsRecord.Rarity`) and `icon/` (each player's icon baked as
above: the white circle, the parts, the ring or frame, 128 px for the canvas, the picture 764 canvas units square so a
frame fits; a shape through the same jump flood and fragment program, in numpy, at the size it's drawn).

The Chat button in the viewer's header shows or hides the panel, closed until you open it (remembered on the device,
the user's call 2027-01-01). Sized in canvas units (`--u`, CSS pixels per unit, as the game's CanvasScaler fits its canvas):
a landscape live's column 711 wide over the picture's right side (the camera row and the View button move left of it
while it's open), an upright live's over the bottom 1050 of its 1080 × 1920 picture, and on an upright phone under the
picture and its controls (the 1080-wide canvas across the screen). Its header is the chat category tab and the close
button, then タイムライン / コメント / ギフト (メッセージカード left out: none kept), each its own log of the last 20 on the
viewer's clock (`ChatLog`: a jump of more than 2 s, or back, clears them and they fill from there). A gift's sparkle plays
`GIftPointAnimatedClipNormal` / `Strong` (`sharedassets14.assets`): a PPtr curve swaps its ten frames at 0, 0.117, 0.233,
0.35, 0.467, 0.583, 0.7, 0.8, 0.9 and 1.0 s (Strong: 0, 0.117, 0.217, 0.333, 0.45, 0.55, 0.667, 0.783, 0.883, 1.0) and it
loops at 1.017 s, as CSS keyframes that hold each frame until the next.

## Timeline cameras (`export_live_timeline_camera.py`, `src/live/timelineCamera.ts`)

While a song plays the switcher is usually on CameraType 10 (Timeline): the song's own camera work, the
`<Song>Cam` sub-timeline its Root timeline starts. The viewer's On air view plays it
(`OnAirCamera` in `src/live/onAirCamera.ts`, out of LiveStage since 2026-12-21 so the character viewer plays it too; a
live with `timelineCameras` but no `camera.json` follows the song cameras too).
Matches the Bloom Garden Party archive video shot for shot (close-ups, look-at and wide shots of Dream
Believers). From the 5.1.0 code (`Inspix.Timeline.ActiveCameraTrack` / `ActiveCameraClip` /
`ActiveCameraMixerBehaviour` / `LiveCameraTrackCore`):
- **Rigs**: one per AnimationTrack, `Cam_X / Cam_Move / Cam_RotY / Cam_RotX / Cam_PosZ / Cam_Offset (180°) /
  Cam_Rot / Cam`, plus `Aim_Cam_X / Aim_Cam_Move`. Clips animate local positions, local euler angles
  (generic binding attribute 4) and the Camera's `field of view` (not a physical camera:
  `m_projectionMatrixMode` 1). Binding paths are CRC32s of the path relative to `Cam_X`.
  The rig's camera is `ActiveCameraClip.get_ActivateCamera`'s `GetComponentInChildren<Camera>(true)` on it: the first
  Camera depth first in the hierarchy's order (`m_Children`). Otome Anthology's `Cam_Crane01` (The Buds,
  `3d_timeline_0050162381`) also has a Camera at the end of its `Aim_Cam_Crane01` chain (never animated, 8 m out
  at floor height), which the bundle lists before `Cam_Move`. The exporter took the first node named `Cam`,
  so until 2026-12-30 its ten shots looked out from the crowd's feet at 0 m (on air 849.6–856.1 s and eight
  more). The exporter now writes the Camera's path (`camera`); files exported before that have none, and the
  viewer takes the first `Cam` outside an `Aim_` chain. That was the only such rig in the three lives with song
  cameras (checked 2026-12-30).
- **ActiveCameraTrack** clips name the rig on air (`activeCameraBindableField`) and set its root
  (AnimationRoot = `Cam_X`) to a base point in world space every LateUpdate, position only: the
  weighted mean of `trackingPoints` (character id, HumanBodyBones, weight; normalized over the members
  found; none = the world origin; `useComplexBasePoint` false = always the origin), `ignoreHeight` → y = 0.
  `Vector3.SmoothDamp(smoothTimeSec)` per clip with `Time.deltaTime`, snapped at clip start and on every
  frame a tracked member is missing; `shouldUpdateTracePoint` 0 freezes it at clip start.
- **Look-at** (`trackingMode` 1): the aim root follows the base point, the camera keeps its offset from
  its root as if the root were at the origin and turns to `Aim_Cam_Move` (LookRotation, world up).
- **Overlaps**: same rig, both base-point → the root lerps between the two base points by clip1's
  weight; same rig, both look-at with the same aims → the aim lerps; anything else the game
  cross-dissolves two render cameras (`AlphaBlendCamera`), which the viewer cuts at the halfway point.
  Gaps hold the last clip. Base points are stateful (SmoothDamp); a seek snaps them, so a damped shot
  (`smoothTimeSec` up to 10 s) only matches the broadcast when played in from its clip start.
- **A tracked member still loading** (a link or seek into a shot) is missing, and the game's snap-while-missing
  puts the point at the origin for one member. In the game the members are loaded when a clip starts; here
  the camera file can arrive before the motion. So a point taken without every bone stays pending and is
  taken again until it has them all, and a clip that keeps its point (`shouldUpdateTracePoint` 0) joined
  after its start takes it at its start, as the aimed lights do (`lightLookAt.trace`). A member the
  recording has off stage at a clip's start is pending the same way, where the game would damp in from the
  partial point. Before 2026-12-13 the viewer damped from the origin (paused, dt 0, it never moved): BGP at
  2900 s showed Kaho's legs for her face, 4100 s the member nearest the centre for Tsuzuri, depending on
  whether the motion or the camera file loaded first (`scripts/compare_archive.py`).
- **Loading**: while On air, `OnAirCamera.prefetch` (from `LiveStage.needsUpdate`, every frame) asks for the song
  camera files of the timeline playing and the next one within 30 s, whichever camera the switcher shows, and
  `timedReady` (Export MP4, the headless captures) waits for the one the switcher is on (`OnAirCamera.loaded`).
  Before 2026-12-30 (#913) only the song camera's own pose asked for its file, so a song the switcher cut to after a
  fixed camera held the last view until the file came: an export of The Buds at 1054.0–1056.0 s (fixed camera 12 cut
  to Vital Sign's camera at 1054.848 s) held the fixed view five frames past the cut at 30 fps.
- Exported per song to `<live>/camera/<timeline>.json` (constant channels as one frame; 0.5–1.7 MB each),
  listed in `index.json` `timelineCameras`. Bloom Garden Party has them (and `camera.json`, from
  `alst_export.py --items`; its index only gained `camera` / `cameras` / `timelineCameras`, the original
  is in `.inspect-tmp/live-backups/`). 竜胆祭 has them too (exported 2026-12-10: 7 songs, Dream Believers
  `3d_timeline_0050048371`, 13 rigs; its `camera.json` since 2026-12-28, before which On air followed the song cameras
  only). The Buds after Snowmelt (fes-20251228) has them since 2026-12-30 (the campus walk's show, hasu-campus's port
  item 13): the overture and its five songs, 9–13 rigs each, 557 kB–1.3 MB (its talks, house lights and `dark_2512` at
  3215 s have no camera timeline); before, its `camera.json`'s Timeline cuts held the last view (on a cold load, the
  viewer's own front view). Checked with `compare_archive.py` on air at 870, 1150, 1350, 1600, 2650 and (an MC)
  1800 s: 1150–2650 s match the broadcast shot for shot; 870 s (Otome Anthology) is a damped shot on Ginko joined cold
  (the capture seeks in), as above.

## Idol camera and the broadcast's Target camera (`src/live/idolCamera.ts`)

The viewer's fan cam is the game's idol camera, and On air plays the switcher's Target shots (5.1.0 code):
- **Player idol camera** (`LiveCameraType` 4, `IdolTargetingCamera`: `IdolFrontCraneCamera` +
  `FesLiveManualTargetFieldOfView` on `Inspix2DCamera`, whose parent `AudienceRoot` is turned 180° about y).
  The tracked point is the member's Head bone (no offset). Every FixedUpdate (0.02 s): the camera's angles to
  the head, measured in its own frame (so it settles about halfway) and clamped to pitch ±30° / yaw ±90°, are
  SmoothDamped (0.25 s) into `localRotation = gapRot · Euler(-pitch, yaw, 0)`; the position is
  `SmoothDamp(head, 0.25) + gapVec + (0, 0, 5)` (5 m audience-side, world); `fov = 2·atan(boundSize /
  distance)` (`boundSize` 1, so 22.6° at 5 m). Pan (`gapRot`, ≤ 90°), track (`gapVec`, ≤ 2 m) and zoom
  (`boundSize` 0.1–3) are the player's; a target change snaps back. Not focusable (off stage, or hips outside
  `focusCameraAreaLimit` x ±5 / z ±10) → the arena view (0, 0.856, 6.223), euler (2, 180, 0), fov 41.781.
  Values from `FesLiveIdolCameraSetting` "IdolCamera" (APK sharedassets14) and `3d_cameraparam_35…39`.
  The viewer maps the gestures to drag / right-drag / wheel (game sensitivities, tuned for phone pixels).
- **Broadcast Target camera** (switcher CameraType 2, id = characterId × 100 + index; `Inspix.TargetCamera`:
  `CraneCamera` + `ManualTargetFieldOfView`): position `SmoothDamp(head, 0.25) + (0, 0, 2.3)`, fixed
  rotation Euler(0, 180, 0), fov SmoothDamped (1 s, LateUpdate) to `2·atan(0.3 / distance)`. Matches
  Bloom Garden Party's Kaho shots (3948 s, 4286 s) frame for frame. The game runs it continuously; the
  viewer starts it settled when it comes on air. Nothing to play from the switcher's zoom commands
  (`CameraSwitchCommandReceiver.ZoomCommand`, RpcId 1) or `CharacterFocusableReceiver` (checked 2026-12-21, #147): no
  recording on hand sends a ZoomCommand (the five hall Fes×LIVE ALSTs, about 45 With×MEETS ALSTs, 27 MRS archives), and
  `isFocusable` is true in every CharacterFocusableCommunicator spawn and never updated.
- **The free camera** (the presets and dragging the view; the viewer's own, not the game's) is three.js
  `OrbitControls` with damping, so it glides on after a drag. View > Camera glide turns that off (saved on the
  device, `live-viewer:glide`), so the view stops where you let go, for lining up a screenshot (#43,
  2026-12-15). The fan cam's own easing (above) is the game's and stays either way.

## My camera: your own camera work (`src/live/myCamera.ts`, `MyCameraPanel.tsx`; #187, beta)

The View menu's **My camera** (its fifth cell, after Focus; or the 9 key) plays camera work someone made for a live
(the user's decisions, 2026-12-18; in the beta lane first, `docs/beta.md`). It is not a second camera system: the work
is compiled into the song cameras' own shape (`TimelineCameraJson`, above: rigs animated by clips, and ActiveCameraTrack
clips that put a rig on air) and played by the same `TimelineCameraPlayer` the On air view uses, with video time as
its timeline time. So playback, the file and the MP4 render (`videoExport.ts` films whatever `LiveStage.update` shows)
each handle one kind of thing.

The first version (the same day) had a separate 60-second strip over the seek bar, tap-twice and drag gestures and
"moves" with durations; a tester found it confusing. It was redone as an **action list**, the way the game's camera
switcher and a video editor's keyframes work (and Minecraft's Replay Mod, MMD's camera keys, Cinemachine and
Sequencer shot lists): one camera with values (position, angles, fov) and actions that set them at times.

**Actions** (sorted by time; seconds with decimals):

| action | what it does | how it compiles |
| --- | --- | --- |
| `KEY` | sets the camera's values at a time; between two keys they interpolate as the earlier key says: **linear** (the default, a plain lerp), **ease** (3k² − 2k³, Timeline's default mix curve) or **hold** (stay, then jump at the next key: a cut). Angles go the shortest way (each key's euler unwrapped to the nearest turn of the one before). | keys in a row make a run: an animated rig (`Cam_Move/Cam`'s position, euler and `field of view`) with one clip per segment, a linear segment its two ends (the player interpolates between frames as the key does), an eased one baked at 30 fps (the song cameras' clip rate; at most 600 frames), under one ActiveCameraTrack clip, `trackingMode` 0 with `useComplexBasePoint` false (root at the world origin). A hold ends its run at that key: the game holds a clip past its end, so the camera stays, and the next run comes on at its first key. The work's first run is on air from 0 s, so its first key holds before it. |
| `SWITCH` | puts the camera on one of the venue's fixed cameras (it jumps there and stays) | a run of one key with the camera's pose and fov |
| `PUSH` | push in / pull back on a member from one shot size to another over a duration | the song cameras' `Cam_X` chain round her base point: `trackingPoints` [(member, Head, 1)], `useComplexBasePoint` true, `ignoreHeight` false (her head followed up and down), `smoothTimeSec` 0.25, `shouldUpdateTracePoint` true; `Cam_Move` y, `Cam_RotX` and `Cam` fov eased from one shot's to the other's; `Cam_PosZ` 5.5 m, `Cam_Offset` 180° |
| `ORBIT` | N° round a member over a duration | as `PUSH`; `Cam_RotY` eased from 0° (the audience side) to N° (positive: clockwise seen from above); the shot's `Cam_Move` y, `Cam_RotX` and fov |

A recording is `KEY` actions: the samples simplified into linear keys that share a group (`r1`, `r2`, …), shown as one
row ("Recorded, 82 keys, 0:21:17.0–0:21:25.4") that opens to its keys and is moved, re-timed or deleted as one. A
key or shot added inside a recording splits it: the part after goes on as a group of its own. The new
action wins where they meet: a key or switch replaces another at the same moment and cuts a push or orbit it lands in
short there; a push, orbit or recording removes the keys and switches inside its span and trims the shots it overlaps
(the part before stays, else the part after). Between and after clips the last one holds, as in the game; before the
first action there is no camera work unless it's a key or switch (above), so the free camera stays where it is.

The song timelines set the shots' numbers. Over fes-20260330's and fes-20251031's 14 timelines (1,672 rig clips,
counted 2026-12-18), 80% have `Cam_Move` y 0.8–1.4 m above the floor (median 1.2), `Cam_RotX` −3.5° to 7.6° (median
0.8°; positive puts the camera below the pivot, looking up) and 8–44° of fov; their near cameras (fes-20260330
`EdelNote_2603Camera/Cam_Near_*`) sit at `Cam_PosZ` 5.5–5.76 m. Most single-member clips (418) track the hips at a fixed
height (`ignoreHeight`), but those go no tighter than 8.6° in 90% of cases (median 14°); the face-tight ones track
higher and follow the height: 15 look at the Head (median 8.2°, 10% under 3.5°), 53 the Neck (median 19°). So a push or
orbit tracks her **Head bone, following its height**, as those clips and the game's fan cam do, with the fan cam's
0.25 s follow (`IdolCamera` `followSpeed`). A shot is the frame's height at 5.5 m (fov = 2·atan(h / 2 / 5.5)), the pivot's
height above her Head bone (`Cam_Move` y, the frame's centre) and `Cam_RotX`: Face 0.77 m (8.0°), +0.13 m, 2°; Bust
1.1 m, −0.09 m, 3°; Full 2.3 m, −0.44 m, 0°; Wide 5 m, −0.29 m, −4°. The heights keep the framing of the first version's
floor-based numbers for a member whose head stands at 1.29 m (Ceras's median in fes-20250629); Izumi's stands at 1.44 m,
which a fixed height framed 14 cm low. The first version tracked the hips at a fixed height with Face at 0.45 m (4.7°,
tighter than 99.3% of the timelines' frames): a tester saw Ceras's face drop out of a push-in, and in the tight part of
that push (fes-20250629, 1251 s) her head went past the frame's edge in 25 of 150 frames; with the head followed and
Face at 8°, 0 of 150, and 0 over five push-ins and an orbit across the song (`.inspect-tmp/my-camera/push-track*.mjs`).
An earlier try tracked her Head with `Cam_RotX` 7° (the near cameras' value) and a Full shot put the camera at the
crowd's height on fes-20250629's hall stage, behind their penlights. The fixed cameras are the venue's Arena and
Stand views at their default framing (`stageCameras.json`) and the stream's own created fixed cameras (`index.json`
`cameras`), where the live has them. A new shot picks the member nearest the stage's centre line among those the game's
cameras could focus (`IsFocusableChecker`, `LiveStage.focusableMembers`); in fes-20250629 the members not singing wait
in the wings at x ±6.7 m, still drawn. What the game's clips have that My camera doesn't use: look-at tracking
(`trackingMode` 1), several tracking points, overlapping clips (blends, and the cross-dissolve the viewer already cuts
at halfway).

**Controls.** A panel lists the actions in time order, each row an instruction in plain words with its time
("0:20:49.0  Key · linear", "0:20:59.0  Push in on Ceras, Full → Bust, 4 s", "0:21:05.0  Switch to Stand"): a tap on
the row jumps there, Edit opens its fields (its time in seconds, "Move to here" for the playhead; a key's
interpolation and "Use this view"; a shot's member, shots, turn, camera, length), Delete removes it, all 44 px targets.
At the top, **Add key** (the view on screen at the playhead) and **Add shot** (push in, pull back, orbit, switch);
under them "Record: fly the camera while it plays", and a menu with Save file, Load file and Clear all. To frame a key:
pause and drag the view; it's then the visitor's ("Your view." in the panel) until the clock moves, when the camera
goes back to the work. A first-use line ("Pause, frame the shot, Add key. Add another later and it moves between
them.") shows until dismissed (`live-viewer:mycam-hint`) or the first key is added. The panel is the sidebar's first
section (beside the picture on wide screens, under it on phones); in full screen it lies over the picture's right side,
under the camera row and above the controls, fading with them while it plays, and a "My camera" chip in the camera row
puts it away. On the seek bar (and in full screen) keys show as diamonds, switches as squares and pushes and orbits as
spans at least 3 px wide, lined up with the live's time; marks closer than 9 px at the bar's width merge into one with a
count. While the playhead is in a song the bar spans just that song (its start at the left edge, its end at the
right; added 2026-12-18 at the user's request), so keys a second apart sit clearly apart and a tap or drag seeks within
the song; a drag keeps the range it started with, so it doesn't change under the finger at the song's end. Playback
into the next song moves the zoom with it. Between songs (an MC, the waiting) the bar is the whole live: a gap's own span
would be a stretch with nothing to place, and the whole live shows where the songs are. A chip at the bar's left end
says which (♪ and the song's title, or Whole live; icons only under 430 px wide) and switches; the choice is kept for the
session (`sessionStorage` `live-viewer:mycam-zoom`). Other views keep the whole-live bar, and the time readout stays in
live time (`myCamera.ts` `barRange`, `barFrac`, `barTime`). The MP4 export dialog offers the work's span as a range.

**Recording.** Record starts playback and hands the view to the free camera (drag, pinch, wheel); every drawn frame at
least 1/30 s after the last is a sample (position, euler unwrapped to stay continuous, fov). Stop, a seek, the loop's
wrap or a gap over 5 s ends it (a stall on a slow phone, or the clock settling a few milliseconds back as the audio
starts, doesn't). The samples are simplified
(Ramer–Douglas–Peucker against linear interpolation: 5 mm, 0.1°, 0.1° of fov, and a key kept at least every 90° of
turn, since keys go the shortest way) and become the group's keys.

**File** (Save file / Load file): a CSV of the actions, one per line, human-readable and editable in a text editor or a
spreadsheet. Version 2 (2026-12-18):

```
# hasu-my-camera 2, live fes-20250629
time,action,a,b,c,d,e,f,g,h,i
1249,KEY,0,1.4,12,1.909,180,0,32,linear,
1251,KEY,-1.0495,1.6693,11.7877,7.069,159.359,0,32,ease,
1259,PUSH,ceras,full,bust,4
1262,ORBIT,ceras,90,bust,6
1270,SWITCH,arena
1277,KEY,-0.4181,1.8335,11.9241,10.244,171.859,0,32,linear,r1
```

| action | a | b | c | d | e | f | g | h | i |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `KEY` | x | y | z | angle x | angle y | angle z | fov | `linear`, `ease` or `hold` (blank: linear) | group (blank: none) |
| `PUSH` | member | from shot | to shot | seconds | | | | | |
| `ORBIT` | member | degrees (+ clockwise from above) | shot | seconds | | | | | |
| `SWITCH` | `arena`, `stand` or `f<index>` | | | | | | | | |

Positions are metres in Unity world space, angles Unity euler degrees (ZXY), fov vertical degrees; shots `face`,
`bust`, `full`, `wide`. A member is her English given name in any case (as written: `ceras`) or her character id.
Commas, tabs or semicolons separate; the header, blank lines and `#` comments are skipped. A line that can't be read is
left out and reported with its number and why ("1 line left out (line 4: unknown action "FLY")"); the rest loads,
in time order, as if added one by one (a file saved from the panel loads back as it was). A
`#` line naming a newer version is refused. Load also takes the version 1 JSON files of the first version (zoom → PUSH,
cut → SWITCH, a recorded path → its keys, linear and grouped). The current work is kept per live on the device
(`localStorage` `live-viewer:<live>:mycam`, the same CSV with member ids; the version 1 JSON a first-version build kept
still loads).

**Links.** The Share button's link carries the actions (`mycam=`) and `view=mycam`; the keys go in only when there are
at most 8 (a recording stays file-only, and the Share box says so). `mycam` is `2` then one `_`-separated item per
action, fields `.`-separated, numbers in base 36, times in centiseconds, positions in centimetres, angles, an orbit's
degrees and fov in tenths of a degree, shots as 0–3 (Face, Bust, Full, Wide): `k.<time>.<x>.<y>.<z>.<ax>.<ay>.<az>.<fov>[.e|.h]` (ease,
hold), `p.<start>.<duration>.<member>.<from><to>`, `o.<start>.<duration>.<member>.<degrees>.<shot>`,
`s.<time>.<a | s | f<index>>`; four keys and a push came to 134 characters. Version 1 links (`z.` zoom, `c.` cut) still
open. Opening one selects My camera with those actions and takes `mycam` out of the address bar; they become the
visitor's work for that live, unless they already have some, which the link's replace only once they edit them.

**Checked** (2026-12-18, headless Chrome on Metal against the local store, fes-20250629 at 1249–1285 s): three keys
added by framing and Add key, played back gliding; ease and hold set from the panel, a hold followed by a key (the
camera stays, then jumps); a push and a switch added with Add shot; edit, delete and Move to here from the panel; a
recording as a group of keys; save (CSV), reload, clear, load, and a hand-edited CSV with a bad line; a share link with
its keys opened in a fresh profile; an MP4 render through the keys and the push (`__liveExport`); layouts at
1280×800, 390×844, 320×568 and 844×390 in full screen. Not compared with any archive video: no broadcast has these
shots.

## Eyes on the camera (Photo Studio gaze, `src/live/eyeLookAt.ts`)

Photo Studio's Gaze "Look at camera" is the game's `Inspix.CharacterAttention.CharacterEyeController` aimed at
the free camera (#57, 2026-12-15; before that it assumed +Z forward, so with the camera in front its yaw sat
at the ±0.35 rad clamp and the eyes looked to one side). The live timelines from 2025-10 on drive it through a `CharacterAttentionTrack`
(`__<song>_<yymm>effect_copied_*.playable`, 15 timelines); the recordings' own eye rotations are "Recorded".
- **Axes.** A Unity `AimConstraint` per eye on a dummy under the eye's parent (`<Chr>XxA_LEyeEmo` / `REyeEmo`,
  at the eye's centre): aim +Y, up −X against the parent's −X, rotation about X and Z only. Every bone from the
  hips to the eyes rests at identity on the game's rigs (checked on 2023–2026 costumes), so +Y is where the face
  looks, −X up, +Z her left; the eyes rest at identity, and the clamped dummy rotation becomes the eye's.
- **Limits.** The dummy's eulerAngles x (pan, + = her left) and z (tilt, + = up), wrapped to ±180°, clamped,
  y dropped. `SetEyeAngleLimit(inner, outer, upper, lower)`: right eye x ∈ [−outer, inner], left eye x ∈
  [−inner, outer], z ∈ [−lower, upper]. Per character (degrees, the same in all 15 timelines; `EYE_LIMITS`):
  Kozue 6/6/5/4, Tsuzuri 6/7/5/5, Megumi 6/8/7/3, Kaho 6/6/9/2, Sayaka 7/8/8/4, Rurino 7/7/8/3, Ginko
  11/12/11/8, Kosuzu 14/15/11/6, Hime 10/10/4/8, Izumi 13/15/6/10, Ceras 14/15/12/8. A character without
  limits keeps her eyes at rest (the game's zero default): of the cast editor's choices, the 106th term (9012,
  9013), Sachi (9007) and Hiromi (9011), who never performed in a recorded live.
- **Behind her.** With the target less than sin 2.5° (`ForwardThreshold` 0.04361) in front of the face (from
  between the eye parents along the Head's +Y), the game eases the eyes back to rest; so does the viewer.
- **Easing.** The game eases towards the clamped rotation each frame (the clip's `dumpingValue`; ×15/s when
  coming back from behind, ×10/s going to rest). A Photo Studio still shows where that settles, so the viewer
  applies it at once.

## Live venue and its lighting (`export_live_stage.py`, `export_live_lighting.py`, `export_live_dmx.py`)

- **Code** (2026-12-21): the venue's loading and per-frame step are `src/live/liveVenue.ts` (`LiveVenue`: the stage GLB
  and its material conversion, probes, lighting tracks, moving lights, screens, timeline props and effects, the venue's
  own particles, the crowd, the With×MEETS props, the stage dressings and activations), moved out of LiveStage whole so
  the character viewer can draw a venue as the choreo viewer does. LiveStage passes it its renderer, scene, cameras,
  warm-up, avatar tracks, member meshes and bone lookups, and draws through it; the choreo viewer's frames were
  pixel-identical before and after (fes-20260330 at 800, 1450 and 4100 s and wm-20241128 at 700 and 1200 s, on air with
  the 3D stage). `release()` frees a venue whole (model, textures, probe cubes, the moving lights' targets, the
  lighting's textures, screens, crowd, and every material its conversions made, with the texture clones they hold:
  some are on no object by then, renderers batched away or a timeline prop switched off) for a stage that stays (the
  character viewer's). Venues have no ASTC or reduced texture set (WebP only, decoded to RGBA), unlike the costumes.
- **Loading bar** (2026-12-24): turning the 3D stage on after the first load (data saver, Practice, `?stage=0`) shows a
  pill at the top middle of the stage with the venue GLB's download in MB ("Loading the room", its pulsing dots, the
  bar and "4.5 / 13.3 MB"; then "Setting up the room" once the download is done and it's parsed and warmed). `src/engine/glbDownload.ts` streams the
  GLB through `src/engine/download.ts` (the gacha's downloads use it too), which reads the total from the GLB header's
  length (bytes 8–11), and lists the downloads under way (`glbDownloads`, which the viewer reads: no LiveStage.ts
  change, so the costume thumbnails' inputs stay the same). `Content-Length` can't be used: the bucket's GLBs are
  Brotli-encoded (#196), so the body counts decoded bytes, and a kept copy (`assetCache.ts`) has no length. The pill is
  `src/components/LoadingPill.tsx`'s dark look (the gacha's is its light one). Since 2026-12-24 a venue download that's
  let go of stops: the live left (LiveVenue.dispose) or the stage hidden before the GLB is in (Practice, the data
  saver's answer during the first load, or while it's parsed); a hidden one starts over when the stage is shown again. Costumes loading (cast changes) show the same pill with a sliding bar: they
  come from several files and report no progress. On a phone's stage it sits between the camera buttons and the play
  controls (y 97–123 of a 390×844 screen); there, and in full screen on a narrow stage, the status pills (speed,
  Following, Show cards…) share that row, so while any is up the bar joins them, shorter ("Loading room", no MB).

- **Venue**: `scripts/export_live_stage.py 3d_stage_39` exports the scene bundle
  (`Assets/.../Live/3d/Scenes/3d_stage_39.unity`) to `live/stage/<stage>.glb`: node pids =
  Transform path ids (what `<stage>_fixtures.json` uses), TEXCOORD_0/1/2 + COLOR_0, static-batched
  renderers cut out of their combined mesh into `<name> (batched)` nodes with `extras.renderer`,
  LOD 1+ skipped, disabled renderers flagged, blending read from the shader's forward-pass `m_State`,
  every material property in `extras.unity`. (The first `3d_stage_39.glb` came from an uncommitted
  exporter; `--compare` checks a new export against it.) Textures are embedded as lossless WebP (`EXT_texture_webp`, as
  the props; `scripts/glb_webp_textures.py`, which the exporter runs on its output and which checks every texture's
  pixels against the PNG): the same pixels 36% smaller. The 35 venues were converted on 2026-12-21 (826 textures, all
  8-bit RGBA without colour or gamma chunks; 543 → 352 MB over the wire, stage 39 24.4 → 15.3 MB). The reflection probes'
  faces stay images loaded by index (`loadImageSource`), whatever their format. `EXT_texture_webp` is required (no PNG
  fallback); a 16-bit PNG or one with gAMA/iCCP/sRGB/cHRM would stay PNG. `export_live_timed.py` converts its timed props'
  GLB the same way. Checked in iPhone Safari (iOS 27 simulator): stage 39's and 23's 94 textures uploaded to WebGL from
  an `<img>` as three does, PNG against WebP, 297.7 MB of pixels read back in both colour-conversion modes, 0 bytes differ
  (5.86 M partly transparent pixels among them).
- **Two stage dressings in one scene** (`src/live/venueSets.ts`). `3d_stage_30` (the dome: 決勝大会プレーオフ
  and its エキシビション) holds `Sc_bg030_AkibaDome` (the show) and `Sc_bg030_AkibaDome_AfterMC` (the post-show
  talk: bare truss, metal stairs, flight cases, a plain floor), both active in the prefab with only a Transform.
  Drawn together, their coplanar floors z-fought (both at y = 0, 2026-12-14). The game switches scene objects
  with timeline ActivationTracks bound by scene path (`TimelineBinder.UnityObjectTrackBinder`; other venues'
  timelines switch `ShadowWall_2512`, `MirrorBall`, `Sc_bg026_Hall_2/monita` this way); no code, scene component,
  Animator clip, masterdata row or recording command touches these two. No dump has a stage-30 timeline, so
  which set a segment shows comes from the archive video (an exception the user approved, 2026-12-14): the show set at every checked song, MC and results
  frame of both lives, the After set in the エキシビション's "Fes×LIVE AFTER 開場" (`3d_timeline_0031039304`,
  2420 s; the switch itself is behind the "まもなく開演" card). `Animation_gimmick` (the show set's lifts,
  gondolas and roof) occupies the After pieces' places and goes with the show set: the video's AFTER floor
  is plain, but whether the game hid or lowered it isn't in the data.
- **Venue screens** (`scripts/export_live_screens.py`, `src/live/venueScreens.ts`; 2026-12-15). A segment's
  timeline plays a clip with `Inspix.Timeline.VideoPlayableTrack` (in its "<song>Screen" sub-timeline): the track's
  `videoClip` on the venue's `VideoPlayer` (`videoPlayerReference.objectName`), which renders (m_RenderMode 2) into
  a 1280 × 720 RenderTexture (`2503RenderTexture_Screen` on 37, `2512…` on 38, `2603…` on 39). No venue material
  samples it: the screens are MeshRenderers in the **timeline prefab** (Root/UniqueRoot) whose material does,
  竜胆祭's lyric folding screens (`Movie/Sc_bg037_Screen/Byoubu`, `lyric0BIG`), The Buds' projection on the school
  building (`2512_Screen*/Sc_bg038_WindowDisplay*`, switched per beat by ActivationTracks), BGP's Overture screen
  (`Movie/Screen_Center`). `VideoPlayableMixerBehaviour` (5.1.0; ProcessFrame 0x5007B4C, HoldMovie 0x50080F0,
  clearVideoTexture 0x5008088): at the first frame it sets the clip, clears the RenderTexture to black (0, 0, 0, 1)
  and prepares; with no clip weight it pauses; inside a clip it plays from the clip's time, and when the timeline
  time jumps 0.2 s or more from the last frame it stops, seeks and plays; at the clip's end (`loopPointReached`,
  not looping) it seeks to `(long)length` and pauses, so the frame at the clip's length in whole seconds stays up
  for the rest of the segment. Shaders, from their Metal programs: `Shader Graphs/RS_LyricAdd` (37, 38) = base ×
  `_BaseColor` × sRGB(`_EmitionMapColor`) × emission, alpha from `_Default_LightMap` (unassigned: white), blended
  SrcAlpha One without depth writes (both maps are the video, so it's squared; the `_Dot*`, `_Posterrize` properties
  are leftovers it doesn't read); `RS_YaezakiDisplay` (39) = lerp(`_MainTex`, `_StopMovieTex`, `_MovieSwitch`) ×
  `_ScreenAOTex` × sRGB(`_DisplayOverlayColor`) × `_ScreenDotAlphaTexture`(uv × 32, 16) × `_MovieAlpha` +
  `_RefColor`, opaque. Both pass uv0 through untransformed. The 13 clips (`live/screen/`, H.264 Main 1280 × 720,
  30 fps, no audio, 5 to 49 MB, 259 MB in all) are stream-copied with `+faststart`: 竜胆祭's 7 lyric videos
  (2510Lyric), The Buds' 5 projection-mapping videos (2512ProjectionMap), BGP's Overture. BGP's EdelinieN timeline
  plays 竜胆祭's `RC2510_Retrofuture_lyric` but has no screen for it (left out). The viewer plays a muted `<video>`
  per clip as a `THREE.VideoTexture`, re-seeking past 0.2 s of drift, and offline MP4 export waits for each frame's
  seek (`LiveVenue.screensReady`). No render-texture (camera feed) track is in any of the three lives' timelines.
  Stage 30's `VideoPlayer` has no clip or URL and writes to `__2501rendertexture_screen`, which none of its 709
  materials samples. Its active `Sc_bg030_AkibaDome/.../Display` meshes show placeholders (URP Unlit
  `Main_display_test_02_2`, near black; `TX_LoveLive!_logo_test`). The real LED screens are `OffScreen_2501`
  (`__screen_2501.fbx`), inactive in the scene with its 12 children active: the back wall's circle (`Screen_Cycle`,
  23 × 23 m), side walls, stairs, the two front cubes, an overhead ring (`Screen_Center`), the stand ribbons and three
  gondola panels, each 0.15–0.9 m in front of a placeholder, all with `Sc_bg030_OFFscreen`. Its shader,
  `Shader Graphs/RS_DomeDisplay` (Metal program, 2026-12-16): lerp(`_MainTex`, `_StopMovieTex`, `_MovieSwitch`) ×
  `_ScreenAOTex` × overlay(`_ScreenDotAlphaTexture`(uv × 100, 50) × `_MovieAlpha`, sRGB(`_DisplayOverlayColor`)) +
  `_ReRrangeTex`(uv1) × `_RefColor`, opaque, Cull Back; overlay(a, b) = a ≤ 0.5 ? 2ab : 1 − 2(1 − a)(1 − b). Its
  `_MainTex` is its own black 32 × 32 `Sc_bg030_OffScreen`, so it draws only the reflection term: AUTUMN LINKED
  CARNIVAL's `LTF2410_Display02` on uv1 × `_RefColor` (0.034, 0.061, 0.099), navy, lightest at the top of the circle.
  `Sc_bg030_displayAO` is laid out like the screens' uv0 (the 1280 × 720 movie spread over all 12). The broadcasts'
  dark walls (2025-01-26 playoff 1352 s, exhibition 300 and 620 s) show that look: down the circle's middle (12, 19, 47)
  at the top to (0, 7, 21), against the viewer's (6, 11, 17) to 0 (stand view, 620 s) and the placeholder's 1–3. The
  rest of the broadcast's navy lift is in its whole frame (pillars too), so it's the house light, not the screen. So
  the viewer shows `OffScreen_2501` (SCENE_SCREENS in `export_live_screens.py`: screens.json `"venue"`, written once,
  `"source": "broadcast"`; the user's go-ahead 2026-12-16) as part of the venue, with the show set (`venueSets.ts`), so
  not in the AFTER set's `3d_timeline_0031039304`, whose broadcast is backstage with no screens. Before the first
  segment the broadcast shows the まもなく開演 card, so whether the game had them on then can't be seen. In the broadcast's songs, opening (the
  schools' names) and results (the プレーオフ logo, 審査中) the screens play movies, a different one per song even
  where four songs share `3d_timeline_0031019302`; none survives. Where the broadcast lets it, the viewer plays them
  rebuilt from the archive video instead (`scripts/screen_recon.py`; the user's go-ahead 2026-12-16 for both stills and
  every frame, 2026-12-20 for shipping the circle and stairs only). Since 2026-12-20 that's the exhibition's
  KEY of Like, ジョーショーキリュー, バアドケージ and MC and the play-off's AURORA FLOWER (`recon-fes-20250126-2-00.mp4`, `-01`,
  `-02`, `-04`, `recon-fes-20250126-02.mp4` in `live/screen/`, screens.json venue `clips` by live time, on the materials'
  `_MainTex`; `venueScreens.ts` plays them like the timelines' clips), **in the beta lane only** (the user, 2026-12-20:
  `venueAt` gives none outside `__BETA__` and dev servers, so the site shows the screens off); elsewhere, off. The three
  songs besides ジョーショーキリュー are thin: their circle and stairs are dark 61% (KEY of Like), 81% (バアドケージ) and 79%
  (AURORA FLOWER) of the song, against 48% for ジョーショーキリュー and none in the MC (sampled every 2 s). How:
  - **The broadcast camera, every frame.** No MRS camera and no song timeline, so it's solved against the stage. A
    render server over the viewer (`scripts/recon_render_server.mjs` + `recon_render_page.js`; colour, screen-uv,
    depth and members-only passes, the members' joints at a time) gives the 3D. Within a shot, LoFTR (kornia, outdoor)
    matches each frame to a reference frame whose depth is rendered once, then PnP with the focal (~0.5 s a frame,
    stable through 30 s shots and lighting changes). A shot's first camera comes from a hand-picked anchor (panel
    corners, `anchor`), the neighbouring shot's edge frame across the cut, a solved keyframe, or the members: rembg's
    isnet-anime silhouettes against capsules at the recorded joints (a sweep around the group and each member), then
    against the viewer's own render of them, polished by LoFTR against the viewer's frame. Every tracked shot must pass
    an outline check (at 3 frames: ≥ 80% of the members' rendered outline on their silhouettes, ≥ 60% of silhouette on
    outline, 2 px tolerance; hand-checked right cameras 0.85–1.00, wrong ones 0.48–0.63), or hold an anchor. Without
    it, cross-cut matches chained wrong cameras through whole songs (KEY of Like "solved" 100%, every spot check off).
    What doesn't work: the broadcast against plain viewer renders (lighting too different), keyframes across cuts
    (rarely the same camera), the screens' silhouette alone (ambiguous). Checked coverage on 2026-12-19: MC 76%,
    ジョーショーキリュー 36%, KEY of Like 20%, AURORA FLOWER 18%, バアドケージ 16%, the rest under 6%; the play-off's
    opening and results (no members) need anchors.
  - **Onto the movie.** Each solved frame's texels (the screens' uv0 rasterized from screens.json, 3D per texel) are
    projected into the 1080p frame; a texel counts where the render's uv pass (the stage without the members) shows that
    same texel there, 6 render pixels clear of anything in front, and off the members as the frame itself shows them
    (rembg's isnet-anime cut-out, grown 8 px; `members_cut`, ~0.7 s a frame). Masking by the viewer's members instead painted the
    real ones onto the screen where the recorded formation differs from the broadcast's (バアドケージ 1062.6 s) and cut
    holes where the viewer had one; the cut-out changed 0.4–12% of the lit pixels (2026-12-20). Behind the members the
    broadcast never shows the screen, so in close-ups their shapes stay dark unless another frame within the hold saw
    it. The shader's shading is divided out (AO × the dot mask's mean overlay, 0.79 / 0.91
    / 0.99 per channel, less the reflection), so the viewer's RS_DomeDisplay puts the broadcast's look back. Gaps take
    the nearest frame in time that saw the texel, held at most 3 s either way, then off (`compose --max-hold`); longer
    and stale content showed over the broadcast's dark stretches (870 s). The MC is held for the whole talk
    (`--max-hold 600`): its screen shows one still LoveLive! scene throughout (1501, 1666, 1760 s), and the close-ups
    that fill the talk hide the circle, so with 3 s it was dark most of the time (lit at 4 of 12 sampled moments; held, 76% of
    the circle and stairs at all 12, 2026-12-20).
  - **Circle and stairs only** (`compose --panels Screen_Cycle,Stairs`): the side walls came out a patchwork (slightly
    off cameras, held content, truss and lights the broadcast shows in front of them). Seams remain where content from
    different moments meets.
  The members' positions differ from the broadcast where the game carried them (Dream Believers' gondolas 1924–2094 s
  and the centre stage 2098–2110 s, Edelied's raised platform): a timeline `CharacterMove` track (5.1.0
  `CharacterMoveMixerBehaviour.ProcessFrame` → `MoveCharacters` 0x5011844 → `PositionController.UpdateAnchor` 0x4FCFD00 /
  `SetPosition` 0x4FCFE6C) ties each member's anchor to a scene object (`Animation_gimmick`'s gondolas, `Naraku_center`
  at z 27.09, `Naraku_main_big` / `_small`), and stage 30's song timelines (e.g. `3d_timeline_1041019301`, named in the
  recording) are in no dump; the recording has no other position data (one root, (100, 0, 0), per costume; the
  `CharacterPositionCommunicator`s never receive an RPC; checked 2026-12-20). That also weakens the members search there.
  Stage 30 (2501) has
  no screen playable, clip or `.usm` in any dump (iOS index, the R2606002 raw catalog; `raw-cri` is ACB/AWB only), and
  masterdata `livemovies` has only seven `RC2410_*` rows (AUTUMN LINKED CARNIVAL's per-song movies, FFR/LTF/PRF/
  TKK/MKM/MC/OVT), none of them in a bundle. The timelines' renderer tracks also drive the screen materials (The
  Buds' `_BaseColor` / `_EmitionMapColor` fades, BGP's `_DisplayOverlayColor`, `_RefColor`, `_MovieSwitch`,
  `_StopMovieTex`): the viewer applies them through `StageLighting.rendererValue` / `rendererTexture`.
  **Broadcast-timed screens** (an exception the user approved, 2026-12-15; `BROADCAST` in export_live_screens.py,
  `"source": "broadcast"` in screens.json): stages 26 and 35 keep a default clip on their VideoPlayer
  (`RC2503_Overture` 150 s, `RC2506_Gardenparty` 40 s; playOnAwake off) and no dump has the timelines that played
  them (蓮華祭 17, AUTUMN LINKED CARNIVAL 9 + 7, 撫子祭 28; none in the iOS or Android index). The hall's movie screen
  is `Sc_bg026_Hall_2/monita/Screen_Base/Screen` (10.9 × 6.1 m at z −7.0), inactive in the scenes and stored flown up
  at y 15–21 m; BGP's Overture timeline has the same screen lowered (`Screen_Center`, y 1.0–7.1 m), the only lowered
  one in the dump, so that mesh and material are used. Timing from the archive video, each clip starting with its
  segment (within the archive's ~0.3 s picture lead): 蓮華祭's Overture `3d_timeline_0041019261` (604.69 s) shows
  RC2503_Overture until it has faded to black at 118.2 s (the broadcast's screen is gone by 730 s, the organ showing
  where it hung); 撫子祭's MC3 `3d_timeline_0031036356` (3525.68 s) shows the Bloom Garden Party announcement
  (clip 5.5 s white→sky = broadcast 3531 s, 20 s flowers + title = 3546 s), holding its last frame to the segment's end
  (3778.57 s; gone at 3780 s). Over the held frame the broadcast shows hand-drawn stars, notes, flowers and
  hearts drifting across the screen (seen at 3690–3710 s): they aren't in `RC2506_Gardenparty` (sky, flowers and the
  title only), and no asset named for 2506 is such art (the 2506 assets are the hall's confetti, gobo, neon star
  lights, hall model and this clip), so they came with the missing MC3 timeline and the viewer leaves them out
  (checked 2026-12-15).
- **Venue activations** (`src/live/venueActivations.ts`; renderers.json `activations`, export_live_lighting.py;
  2026-12-15). The timelines' ActivationTracks on venue objects, bound by name (the track name is the scene path).
  Timeline 1.7.7 (`ActivationTrack.cs`, `ActivationMixerPlayable.cs`): while its sub-timeline plays the object is
  active only inside the clips (`SetActive(hasInput)`); a track without clips still gets a mixer
  (`CanCompileClips: !hasClips || ...`), so its object is off throughout (export_live_dmx.py dropped those as
  "no effect" until 2026-12-15; no fixture in the five lives had one); when the timeline stops, `m_PostPlaybackState`
  0 Active, 1 Inactive, 2 Revert, 3 LeaveAsIs. Venue-bound activations (2026-12-15): BGP
  `Curtain_Yaezaki/Sc_bg038_ShadowWall` (21 timelines), `Sc_bg026_Hall_2/monita` (3), `Sc_bg039_props/Densyoku_Flower`
  (3, clipless: the venue's neon flowers are off while the timeline's own `Root/UniqueRoot/Densyoku_2603_merge` plays;
  they drew as dark-blue outlines over the Overture screen before); 竜胆祭 `MirrorBall` (1, clipless) and 11 lasers
  (dmx.json's too); The Buds `SkyEffectSet2512/FX_Cloud/cloud_top` (13, 8 clipless), `FireWorks_2508` (6, clipless,
  LeaveAsIs), `ShadowWall_2512` (5), 20 `pt_Snow/...` systems; 撫子祭 4 (stand-ins). Static-batched renderers are
  switched by their renderer path, and the venue particle systems (stage-fx, matched below the scene root, whose
  name their paths leave out) stop and restart from the moment they're switched on. Objects the scene stores
  inactive (2026-12-15): `monita` comes with the timeline props (below), the per-song `pt_Snow` systems with the venue
  particles (`inactive`, below), each starting off until a track switches it on. `FireWorks_2508` is never shown:
  all six tracks on it are clipless (off) with LeaveAsIs, and the scene stores it inactive, so no segment of The Buds
  turns it on (as the broadcast agrees).
- **Timeline props** (`src/live/timelineProps.ts`; `timeline-props.json` + `.glb`, export_live_timeline_props.py;
  2026-12-15). Plain meshes the timeline prefabs carry under `Root/UniqueRoot` besides screens and effects. In the
  5.1.0 dump only BGP's neon flowers, `Densyoku_2603_merge` (URP Unlit, opaque, `_BaseMap` × `_BaseColor`; 13,893
  vertices), in 3d_timeline_0031049391, _0031049392 and _0031098391, where they stand in for the venue's. Their colour
  is the RendererTrack "Wire_Densyoku (1)" (dark blue, 0.198/0.204/0.435, the whole segment) and their height an
  AnimationTrack on their Animator (generic binding path 0, attribute 1 = `m_LocalPosition`): 3.5 m up through the two
  pre-show segments; in the Overture eased from 5 m to 3.5 m over 104.8 s, then down to their place by 111 s, as the
  screen goes (BGP 704/707/715 s match the archive: high and faint behind the screen, then in place over the organ).
  Drawn with the venue's material conversion (prepareVenue); the renderer tracks reach the props' materials through
  StageLighting's `materialsAt` (TimelineProps.materialsAt, then `rebind()` once they load).
  竜胆祭's mirror ball (BLAST!!, 3d_timeline_0050092371, 2026-12-15; the venue's own `MirrorBall` is held off by a clipless
  track): `MirrorBall_anm` comes down from 7.2 m to 4.2 m over the segment's first 5 s (its wire `Ball_Wirer`
  stretching up to the ceiling: scale y 10 → -1150), spins once (-360° about y) from 157.4 s to 194.5 s and goes back
  up. Its RS_LightBake_Ref ball reflects its own custom probe (`Reflection Probe_MirrorBall`, cubemap
  `Sc_bg0023_Reflection Probe-reflectionHDR_MirrorBall`, box 0.15 m) at the intensity a track sets (0.001, 1.5 while
  it hangs, 8 for the dots), and the "MirrorBall" renderer track colours it. For those 37 s `GameObject_Wall_A` spins
  five `Inspix/InGame/Light/MirrorBallDecal` boxes around it that throw the dots on the hall: BeamDecal's program
  (scene position from the depth, the dot texture tiled 3 × 3.5 over the box's cone cross-section, `_LightRange`
  falloff) with a strobe its vertex stage passes and without `_IS_ANDROID`'s dimming, their `_Color` fading in and
  out (0.688, 0.819, 1; alpha 0 → 1 → 0 over ~30 s). The game draws them with the "IgnoreStageDecal"
  `LowResolutionRenderFeature` (APK `resources.assets` MonoBehaviour 100437: LightMode MirrorBall, event 450, scale
  0.5, stencil NotEqual 2, which nothing in the hall writes), so unlike the pools they land on the members too; Blend
  DstAlpha One into a target without alpha is One One. The viewer draws them at renderOrder 4500 with the
  DmxRenderer's depth, the receivers' and the members' (`adoptDecals`; createMirrorBallDecalMaterial). 竜胆祭
  4300/4312 s match the archive: dots across the stage floor and the curtain (main had none). Transform curves
  (position, rotation, scale), material colour curves and probe-intensity curves are general (TimelineProps); a
  clip overlap takes the later clip where Timeline blends.
  The same file carries the venue objects the scene stores inactive that a name-bound ActivationTrack switches on
  (`"venue": true`, a group of the object's renderers by scene path; 2026-12-15): the hall's screen frame
  `Sc_bg026_Hall_2/monita` (2 renderers drawn, `Screen_Base` and `Screen`, RS_LightBake_Add with the truss material;
  `Screen_Movie` is inactive too and no track turns it on). It's shown while renderers.json's activations have it on
  (venueActivations.ts from its inactive scene state, so the state carries across segments; StageLighting finds props'
  materials per timeline, and skips a fallback timeline's tracks on prefab objects). BGP's three segments keep it on; a name-bound
  AnimationTrack holds its localPosition y at -14 m (under the stage; the scene stores -13) until the Overture raises it
  to 0 between 104.8 s and 114.8 s, as the flowers come down and the Overture screen goes (BGP 712/715 s match the
  archive: the frame rising above the organ). Its renderer tracks ("Screen": `_BaseColor`, `_A_Lightmap_A` and their
  intensities; "Ach_LM") colour it. Stand-in timelines bring no props: BGP's Overture standing in for 撫子祭's would
  draw stage 39's flowers over 撫子祭's banners, which the broadcast doesn't show (756-764 s).
- **Lightbake shading** (all `RS_LightBake_*` variants): `base(uv0) × _BaseColor ×
  _BaseColor_intensity × clamp(vertexColour + _VertexColor) × _Default_LightMap(uv1) + Σ_c
  _A_Lightmap(uv2).c × _A_Lightmap_c_Intensity × _A_Lightmap_c` (c = R, G, B, A light layers).
  That is the output of `RS_LightBake_Add*`. `RS_LightBake_Ref` (stage floor) and `RS_FlowerSeal`
  use it as the **albedo** of URP Lit instead: the reflection probe (custom cubemaps,
  `scenes[0].extras.reflectionProbes`) plus `ChLight` where its culling mask has the renderer's layer
  (URP's `unity_LightData.z`, read by the forward program). **The scene has no other Light** (ChLight
  is its only `Light`, and no code creates one): the light pools on the floor are the fixtures'
  `BeamDecal` projector meshes drawn over it (see "Moving lights" below), not additional lights.
  Every lightbake shader defaults an unassigned `_Default_LightMap` or `_A_Lightmap` to **white**
  (the hall's stage floor and flower seal have no `_A_Lightmap`; RS_LightMap_Unlit* and
  `_Add_Both_Simple` have no layers at all), so the viewer routes them by shader name.
- **The plain-named `RS_LightBake_Add` and `RS_LightBake_Add_Both` clip and cull by their programs** (2026-12-25,
  #422). These two (no `Shader Graphs/` prefix; the 65 programs on stages 23, 26, 30, 31, 33 and 35-39 and story sets
  142, 167 and 168, 5.1.0 iOS bundles) discard at `_Base_color.a < _Threshold` (0.5 everywhere, the shader default)
  in every forward program although the pass is AlphaToMask Off and the materials' `_AlphaClip` is 0, and cull by
  a constant, Back (`_Add`) or Off (`_Add_Both`), whatever `_Cull` the material keeps. `export_live_stage.py` read
  programs for a discard only behind AlphaToMask On and took the culling from `_Cull`, so these exported opaque
  (and `_Add_Both` one-sided): 38's gate hedge (`prop/bush`, `Sc_bg038_gakuen_prop`, the texture
  `Sc_bg038_gakuen_alpha_bc` 64% below 0.5) drew as black cards, and its snow, 30's fence and pipe chairs, 33's
  sakura, 37's flowers and 39's BGP logo lost their cut-out edges. Unity 2022.3 draws the hedge as rounded bushes
  (`.inspect-tmp/unity-bundles/out-campus/campus_gate.png`). `stageLighting.ts` (`PLAIN_ADD_SHADER`) takes both from
  the shader name, so the exports in the bucket needn't change; the exporter now writes them the same way (a scratch
  re-export of 38 changed only these materials' alpha mode). With MSAA the program moves the edge by half the alpha's
  screen gradient (`_AlphaToMaskAvailable`), left out as for the other clipping graphs.
- **Stage 39's flower seal** (`Sc_bg039_Props_Seal`, `RS_FlowerSeal_2603`: flower stickers over the stage floor,
  transparent, the URP Lit variant above) takes its alpha from `_Base` alone, not `× _BaseColor.a`, discards only
  below 1e-4, and reads metallic and smoothness both from `_Mask.r` (uv1) × `_Metallic` / `_Smoothness` (its forward
  program, 5.1.0 iOS bundles). Every BGP timeline sets its `_BaseColor` alpha to 0 (HDR blues up to 80 in the rgb) and the
  songs swap `_Mask` (`Sc_bg039_Seal_Mask_01`–`14`, soft spots). Until 2026-12-15 the viewer multiplied by that alpha
  and ignored the swaps, so the seal never showed: the archive's blue flowers on the floor (BGP 1478–1486 s) were missing.
  It reflects `Reflection Probe_Seal` (cubemap `Sc_bg0037_ReflectionProbe_Byoubu`, grey; the timelines hold it at 0.5–1.9,
  0.001–1.9 in EdelinieN), not `_LIVE` (a flat orange cube the MCs set to 4.0): until 2026-12-15 the viewer gave it `_LIVE`,
  and in the MCs (BGP 2000 s, 3300 s) the floor showed a hot orange speckle where the archive's is smooth brown. Drawn
  alone with a white probe, the viewer's seal matches Unity's render of the game's shader to 0.0001 in mean RGB; with
  its own cube it comes out 14% darker (0.0267 against 0.0309; Unity's GGX mips against the viewer's box filter).
- **Main light per stage** (`scenes[0].extras.mainLight`, node `extras.layer`): ChLight's culling mask
  is layer 21 (the members) on 02, 04, 19, 21-23, 25, 26, 30, 33, 35, 37-39 (the halls among them), and **every layer**
  on 01, 03, 06, 07, 09, 15, 18, 27-29, 32, 34, 36, 40, 41 (most rooms, the beach). There it lights
  the URP Lit floors: the beach floor (A Day in Summer Light, no timelines) drew black without it.
  ChLight casts no shadows anywhere. Not applied: the ambient term (vertex SH × diffuse): the
  scenes save `m_AmbientIntensity` 0 or 1 but a probe that doesn't follow it (≈0.17 on most, 0 on
  02/04/07), and which one the player uses isn't in the data; and `_NormalMap`.
- **Reflections** (`scenes[0].extras.reflectionProbes` / `skyboxReflection`; `stageLighting.ts`
  `probeFor`, `RealtimeProbe`): URP's forward programs sample one cube, `unity_SpecCube0` (no
  `_REFLECTION_PROBE_BLENDING` variant), decoded with `DecodeHDREnvironment` and `unity_SpecCube0_HDR`:
  rgb × x × lerp(1, a, w), by the cubemap's `m_LightmapFormat` in this gamma-space project (2026-12-15; before,
  the viewer read the texels as stored): 5 RGBMEncoded → (5, 1), the baked "reflectionHDR" probes (ASTC; their
  alpha, ~0.07–0.12, holds the scale, so they read about 3× too bright: 3d_stage_30's floor glared white-blue and
  竜胆祭's mirror ball was a white disc); 7 DoubleLDR → (2, 0), the generated skybox reflections (RGB24, read at half
  before); 0 → as stored (3d_stage_39's probes). The viewer decodes each cube once at load into a half-float cube
  (`decodeProbeCube`, three's axes, mips filtered from the decoded values; 8-bit and clamped at 1 without half-float
  targets). The export writes the values on each probe and the skybox reflection (`decode`, export_live_stage.py
  `cube_decode`); for the GLBs from before, `live/stage/probe-decode.json` (scripts/export_probe_decode.py: stage →
  cubemap → decode, 36 stages). Unity's own mips are GGX-convolved; the viewer's are a box filter. Per renderer: the first of `Renderer.GetClosestReflectionProbes`,
  which is the one the shader samples without blending (Unity 2022.3.62f2, rendered 2026-12-15: a URP Lit
  quad shows the first listed probe even at weight 0, and 39's seal with its two probes made white or black
  in turn shows only the first). Unity's order isn't one rule we could pin down, but only 5 reflecting renderers
  in the 37 stage scenes sit in two probes; `UNITY_PROBES` holds Unity's pick for them (38's three building
  pieces: `_Glass`; 39's seal: `_Seal`, a 0.1 × 0.005 × 0.1 m box overlapping it by 0.2 mm, before `_LIVE`),
  and `probeFor` handles the rest (all in one probe, or none): of the probes whose boxes its bounds touch, the
  highest `m_Importance`, then the most overlap; where none touch, the scene's **generated skybox
  reflection** (`RenderSettings.m_GeneratedSkyboxReflection`, a 128 px cubemap Unity bakes from its
  `Default-Skybox`: RGB24 on 01 and 39, ASTC on 18; × `m_ReflectionIntensity`). 02 and 04 have no skybox
  material and no generated reflection (`skyboxReflection: false`): black, taken to be the engine's
  default cube (no reflecting renderer there falls outside a probe anyway). Probe modes: custom
  (2) and baked (0) carry their cubemap; **realtime** (1: stages 01 and 18, `Reflection Probe`, 10 m box)
  is re-rendered by the engine **every frame** (`m_RefreshMode` 1), 16 px, from its transform, clip
  0.3–50 m, cleared to grey (0.64), static objects only. The viewer renders it with a CubeCamera into two
  targets in turn; the static flags it would filter on are stripped from player builds, so it draws every
  venue renderer (not the members). Its stale `m_CustomBakedTexture` (`Hall01_ReflectionProbe`) is
  unused. Without a reflection (exports before 2026-12-10 on 01/18) a Ref floor fell back to its plain
  albedo, which is why ChLight didn't reach 01/18's floors in #104.
- **Unported shaders are left out**, not drawn as a flat texture (`LiveVenue.prepareVenue`; the
  diagnostics list them as "venue parts not drawn"). `uv run python -I scripts/audit_live_shaders.py
  <dir with stage/ prop/ item/> --unported` lists what still needs a port. As of 2026-12-25, on venues: URP Lit on
  Izumi's floor (a variant the port below doesn't cover) and on characters' rigs (below), and URP Particles/Unlit
  without a base map or blended other than by alpha; where it's additive (stage 30's and the beach's) it counts as a
  show light.
- **URP Lit on venues** (`stageLighting.ts` URP_LIT_SHADER, 2026-12-25, #354): Izumi's clothes-rack cords (32), the lesson
  room's shadow (07), 01/18's front tables (under the stage's front edge), 23's mirror-ball wire and 31's fire stand go
  through the lightbake material's PBR branch (the lighting the URP Lit variants feed their albedo to): albedo
  `_BaseMap` × `_BaseColor`, `_Metallic` and `_Smoothness` as set, none of the lightbake inputs (light layers,
  `_Default_LightMap`, `_MetallicMap`, vertex colour: a material can keep them from an earlier shader), `_Surface` 1
  blended with `_ZWrite`'s depth writes. Lit with or without a reflection probe (none: no reflection). Only the variant
  these use (`urpLitPorted`): the metallic workflow, no emission colour, `_BaseMap` untiled; none has a
  `_MetallicGlossMap`, `_BumpMap`, `_OcclusionMap`, `_Blend` other than alpha or `_AlphaClip`. Izumi's floor
  (`Sc_bg021_Ownroom_Floor`) is the specular workflow with an emission colour (its `_EMISSION` keyword isn't exported) and
  never shows in a broadcast to check against, so it stays out. The halls' `powa_Floor` / `*_PowaFloor` have URP Lit too
  but start with their renderers disabled. 金沢's background people's hair (02) and the halls' penlight holders (26, 33,
  35, 37) stay out: they hang off characters' bones (an ancestor `…Hips`) whose skinned bodies the stage export leaves
  out (its report's "skinned meshes (not exported)"), so drawn they float at the bind pose with nothing under them
  (`LiveVenue` onRig; every other mesh on a rig is a penlight or has no material, hidden anyway). Before, all of these
  were left out: the broadcast's black cords on Izumi's rack (wm-20250417, -0519) were missing. Items' glasses lenses and
  props still draw URP Lit flat.
- **Plain unlit venue shaders** (`stageLighting.ts` createVenueUnlitMaterial, 2026-12-20): `Effect/RS_Cutout` (104期OPENING's
  far cherry trees) = `_MainTexture`(uv0) × `_BaseColor` × vertex colour, discarded below alpha 0.5 (AlphaToMask without
  MSAA); `RS_Cutout_AddMap` adds sRGB(`_LightColor`) × `_LightTexture`(uv1), black on its one material (the export
  doesn't carry that texture, so another colour would leave it out). URP `Particles/Unlit` on plain meshes (金沢's
  shadow walls, the With×MEETS rooms' glass, 12's trophy) = `_BaseMap`(uv0; its `_ST` unused) × `_BaseColor` × vertex
  colour, alpha only with `_Surface` 1, blending, depth writes and culling from the material. None of these meshes has
  a COLOR channel, and Unity feeds a missing one as white: the Unity oracle (2022.3.62f2, the game's shaders from the
  viewer's camera) draws stage 04's trees and stage 02's walls as the viewer does (|Δ| 2.2 and 0.6/255, the same
  pixels covered). `Shader Graphs/RS_VertexWind` (金沢's tanzaku) = sRGB(`_BaseColor`) × `_MainTexture` × (`_EmitionMap` ×
  `_EmissionPower` × (`_BaseColor.a` + (0.725, 0.739, 0.8))² × vertex colour), opaque; its vertex stage sways by gradient
  noise × `_Wind_Strength` × uv2.y like RS_VertexWind_Alpha's, but the tanzaku meshes have no TEXCOORD2, so they hang
  still (the oracle draws them at rest: 99.8% of the pixels shared, |Δ| 2.1/255).
- **Painted shadows** (`RS_Shadow_Alpha`, `stageLighting.ts` createShadowAlphaMaterial, 2026-12-20; left out as unported
  before): The Buds' curtain, pillar and school-building shadows (`Sc_bg038_CurtainShadow/curtain_L/R`,
  `Sc_bg038_PillarShadow`, `Sc_bg038_kousyaShadow`) and BGP's curtain shadows (`Sc_bg039_CurtainShadow`). From the
  forward program (5.1.0 iOS bundle): unlit, `_BaseMap`(uv0) × `_BaseColor`, the colour × `_Multiply` (2 on all
  three materials); its m_State is Blend SrcAlpha OneMinusSrcAlpha, ZWrite Off, Cull Back whatever the materials'
  leftover `_SrcBlend` / `_ZWrite` say, render queue 2999 / 3000 (the materials' `m_CustomRenderQueue`). The Buds' renderer tracks set `_BaseColor` in all 13 timelines (and
  `_BaseColor_intensity`, which the program doesn't read); BGP's have none. Drawn with the transparents, so after the
  DMX pools, as the game's BeforeRenderingTransparents pools come before its transparent queue.
- **The light fixtures' bodies** (`RS_Fixture2504`: the moving heads' `Base`, the blinders' `BlinderX8_Tilt`, the
  Densyoku spheres' shells on stage 33; 8 to 522 renderers on stages 33 and 35–39; `stageLighting.ts`
  createFixtureHousingMaterial, 2026-12-20). `export_live_stage.py` listed the shader with the additive show lights, so
  the viewer hid them as lights at rest; its forward pass is opaque (One Zero, ZWrite On, Cull Back), unlit:
  `_BaseColor` × `_Texture2D`(uv0) + sRGB(`_RimColor`) × (1 − saturate(N·V))^`_FresnelPower` (dark grey-blue
  bodies, 0.118 on stage 38's material, with a faint blue rim). Exports from before 2026-12-20 still flag it additive;
  the viewer goes by the shader. The Buds' timelines set the material's `_BaseColor` through one blinder
  (`Mole_SUS_5_305`, a shared-material track: every body on the stage follows it once renderers.json has the `shared`
  flag). The bodies under a head's pan / tilt transforms move with the cues, so the DMX renderer draws them in its
  per-frame occluder depth rather than the receivers' (redrawn only when the view changes): pools don't land on a
  moving head's own body, which the game's would.
- **竜胆祭's gold folding screens** (`Byoubu_L1/L2/R1/R2` on 3d_stage_37, `RS_Kirakira_Byoubu_2510`; `stageLighting.ts`
  BYOUBU, 2026-12-20; before that they were left out as unported, so the live had no back wall). From the forward
  program (5.1.0 iOS bundle, variant _MAIN_LIGHT_SHADOWS + _ADDITIONAL_LIGHTS): the lightbake inputs, but combined by
  Shader Graph's Overlay (base = the `_A_Lightmap` layers, blend = `_Base` × `_BaseColor` × `_BaseColor_intensity` ×
  `_Default_LightMap`, no vertex colour) instead of added, as the albedo of URP Lit, metallic setup: metallic =
  saturate(band × (`_Mask` + 0.8) × `_Metallic`), smoothness = saturate(band × (`_Mask` + 0.6) × `_Smoothness`),
  band = sRGB(saturate((v − 0.245) × 992.955)) (0 on the bottom strip of the uv layout), and a normal from
  `_NormalMap` sampled as stored (the graph doesn't unpack it): (xy × `_NormalScale`, 1 + saturate(`_NormalScale`)(z −
  1)). The meshes have no TANGENT channel, so Unity's default (1, 0, 0, 1) frames it (as the beach's sea). Lit like
  the stage floor: no ambient in the hall and ChLight only on layer 21, so what shows is their own probe's reflection
  (`Sc_bg037_props/Reflection Probe_Byoubu`, intensity 8, the only probe box they touch; no track animates it) tinted
  by the albedo, which the renderer tracks in all 14 timelines set (`_BaseColor`, `_A_Lightmap_G`). Despite the name nothing sparkles: `_CellDensity` and `_AngleOffset` are on the
  material but not in the program. Checked against Unity 2022.3.62f2 rendering the game's shader alone from the
  viewer's camera with the viewer's track values (竜胆祭 720 and 4620 s): the same panels and the same hot reflection on
  one of them (Probe_Byoubu's bright patch at intensity 8), the viewer about 6% darker on average (|Δ| 5–7/255).
- **The beach's sea, its reflection and the moons** (`stageLighting.ts` `createOceanMaterial`,
  `createUnlitGraphMaterial`): `RS_Ocean` builds its normal from the tangent frame alone (tangent-space z
  dropped) and `Kaigan_Sea` has no tangents. A mesh without them gets **TANGENT (1, 0, 0, 1)** (and NORMAL
  (0, 0, 1)), measured on Metal in Unity 2022.3.62f2 (the game's version) and 6000.7 with a probe shader
  (a quad without tangents drawn into a float target through a CommandBuffer; `GL` + `DrawMeshNow` draws
  nothing in 2022.3 batch mode). Running 2022.3 here: install it with the Unity CLI (`~/.unity/bin/unity
  install 2022.3.62f2 -d .inspect-tmp/unity-2022.3.62f2`; `/Applications` needs admin), get Santa approval
  for its ad-hoc-signed tools (`Tools/netcorerun/netcorerun`, `Tools/UnityShaderCompiler`,
  `Tools/ilpp/Unity.ILPP.Runner/Unity.ILPP.Runner`, `Tools/ilpp/Unity.ILPP.Trigger/Unity.ILPP.Trigger`;
  `internalfb.com/intern/appvote/<sha256>?origin=santa&uuid=<IOPlatformUUID>`), and launch it from
  Terminal.app: launched from the agent session its Package Manager is killed and macOS's Metal compiler
  can't write its module cache (`com.apple.metalfe`: Operation not permitted), so no shader builds. `RS_VertexWind_Alpha`
  and `RS_Glow` (Shader Graph unlit) have an alpha-to-mask branch, but URP 14 sets
  `_AlphaToMaskAvailable` only in the opaque pass (`DrawObjectsPass`: MSAA > 1 and opaque) and both sit in
  the transparent queue (3000, 2952), so their alpha is the texture's. (The live view does render with
  MSAA: `AlphaBlendCamera`'s ctor, 5.1.0 RVA 0x4F3CF08, takes its render textures' sample count from the
  URP asset's `m_MSAA`, field 0x5C.) Unity's `_TimeParameters.x` is the playback time (`venueClock`).
- **Bloom** (`src/live/bloom.ts`): the venue scene's only volume is a global `Volume` with
  `GlobalVolumeProfile2504` holding one `Inspix.PostProcessing.InspixBloomVolume` (iteration 4,
  threshold 1, intensity 1.5, tempTexRes 0.75; lowResolution not overridden, so the ctor default
  false; ctor RVA 0x4FAB8F4: defaults 5 / 0.5 / 0 / 0.6, threshold clamped to [0, 1]). No timeline
  has an InspixBloomTrack. It isn't URP's Bloom: `InspixPostFXRendererFeature` (on Fes live's
  renderer `FesLiveURPData`, pass event 500 = AfterRenderingTransparents) runs
  `InspixPostFXRenderPass.Execute` (0x4FAB00C) for cameras with `CameraInspixPostFXSetting` enabled,
  `Render` (0x4FAB1C0) skips intensity <= 0, `ApplyBloom` (0x4FAB2C4): copy the camera target
  (`_SourceTex`), pass 0 into (int)(0.75 × Screen) / 2, pass 1 for each further iteration (halving,
  stopping before a side < 4), pass 2 from the smallest target back onto the camera target. The chain is
  sized from `Screen.width/height` (the device's screen), not the camera target; only `lowResolution`
  (default false) sizes it from the target. The target itself is the live quality's size
  (`SchoolResolution..cctor` 0x4419E84: Low 640×360, Middle 1280×720, High 1920×1080; the archive videos are
  1920×1080). The archive glows more than the viewer: BGP's crowd band (rows 864–1080 of 1080) averages (0.124,
  0.092, 0.101) at 2000 s against the viewer's (0.095, 0.069, 0.074) (bloom off: (0.081, 0.060, 0.062)), with
  wider halos round the sticks, and the floor flare at 2300 s is saturated white out to about 85 px against
  under 10 px (lens flare or bloom, not separated). No setting tried (screen 1280–5120 wide, iteration 4–7,
  intensity × 1–6, threshold 0.5) gives both that glow and #144's stick colours (2026-12-18). The
  temp targets are `GetTemporaryRT(id, w, h, 0, Bilinear)` = default LDR format, 8-bit. Shader
  `Inspix/InGame/PostProcessing/Bloom` (`InspixBloomMaterial`, `resources.assets` in the 5.1.0 APK's `data.unity3d`, `.inspect-tmp/llll-alfa/dl/`): pass 0 =
  average of 4 bilinear taps at (±1, ±1) source texels × max(b - threshold, 0) / max(b, 1e-5),
  b = max(r, g, b) (hard threshold, no knee); pass 1 = the same taps; pass 2 = source + intensity ×
  4 taps at (±0.5, ±0.5) of the smallest target; pass 3 = debug. **HDR**: the Fes live view
  (`School.LiveMain.DynamicCamera` → `Inspix.AlphaBlendCamera` ctor 0x4F3CF08) renders into
  `B10G11R11_UFloatPack32` render textures and URP takes the camera target format from the target
  texture, so values above 1 survive (the URP asset `InspixLiveURPAsset`, chosen for Fes by
  `InLiveSettingChanger.SwitchToLiveSceneSetting`, also has HDR on, 32-bit precision, MSAA 2x;
  `CameraManager.AddCamera` sets every live camera's `allowHDR` to `isActiveAntialias`, which nothing
  sets, but that doesn't apply to a camera with a target texture). URP post is on for live cameras
  but has no overrides (LDR grading: clamp + neutral LUT), and `Hidden/AlphaBlend` clamps the RTs
  for display: no tone mapping. The reader renders into a half-float target only while the venue is
  shown (the plain floor has no venue scene, hence no volume: the stack's intensity is 0).
  **NaN / Inf texels** (#149, 2026-12-18): the float scene target keeps them (the 8-bit canvas stores them as 0 or 1),
  so the bloom's prefilter and combine read the scene target through `finiteColor` (`src/engine/shaders/finiteColor.ts`), which works like URP's Stop NaN (`StopNaN.shader`,
  URP 14.0.12: a texel with a NaN or ±Inf channel turns black; `Common.hlsl`'s `IsNaN` / `IsInf` bit tests), as the
  story's depth of field does. The game has no such guard on its bloom: the Inspix pass runs at
  AfterRenderingTransparents, before URP's post where Stop NaN would be (whether a live camera turns it on wasn't
  found: `set_stopNaN` has no direct callers in 5.1.0). Measured headless (ANGLE/Metal, R11F_G11F_B10F, 2× MSAA,
  fes-20260330 at 992×606): 0 non-finite or negative texels over 1,440 frames (6 times × 240), and 0 over 960
  frames with `?pjsk=` stand-ins for all 11 members on stage (the counter does catch texels written in on purpose,
  NaN included). The guard changed no pixel over 180 frames; the bloom's passes took 0.057 / 0.058 ms with / without
  it at 992×606 and 0.472 / 0.472 ms at 3264×1932 (timer queries), within noise. The texels written in showed what it
  guards against there: an unguarded +Inf texel drew a white pixel (black with the guard), a NaN one black either
  way, and neither bloomed, since the prefilter's weight turns Inf into NaN and the 8-bit targets stored NaN as 0.
  GL leaves NaN → UNorm undefined, so another driver could store 1 and bloom it into a blob.
- **Per-segment lighting**: each 3d_timeline's Root timeline starts sub-timelines through
  ControlTracks (BG, CharacterLighting, Effect, Pinspot, FixtureSequence, ...). `RendererTrack`s
  (BG) set the venue's `_BaseColor`/`_A_Lightmap_*` (and swap `_A_Lightmap` textures) per
  renderer: the hall's house light runs at ~0.1-0.2 in songs and dark MCs, and the layers carry the
  coloured washes. `AvatarRendererTrack`s set member material values (`_MainLightIntensity` stays
  1.0 on face/body). Mixing (`RendererMixerBehaviour`, `IntegratedRendererClip.FindActiveClips`):
  first two clips containing t, w = EaseInOut(0,1,1,0)((t - b.start)/(a.end - b.start)), value =
  a·w + b·(1-w), w > 0.99 / < 0.01 snap; no clip -> the material's own value.
  **Shared tracks**: `RendererTrack.useOriginalMaterial` (renderers.json `"shared"`) makes
  `RendererTrackCore.RegisterBoundMaterialIndex` (5.1.0 0x4FF636C) write to the renderer's shared material
  (`GetOrDefaultSharedMaterialByIndex`), so every renderer using that material follows; without it the track gives
  its targets their own copy (`SetSharedMaterialByIndex`). BGP's Flower and LM_Flower tracks name one of the 29
  flowerbed renderers (`Sc_bg039_Flower/C01`, all on `Sc_bg039_Props_Flower`), and the viewer lit only that one
  until 2026-12-15: the other 28 kept the material's dim own values, so under the blue washes the flowerbed read
  as dark blue where the archive's is pale (1478 s, 2000 s). 87 of BGP's 935 renderer tracks are shared (also
  `Wire_Densyoku`, 11 string-light wires on one material, and `Light` on a `dammy_light_` that isn't in the scene),
  17 of 竜胆祭's (its `den` neon), 13 of The Buds' (`Light` only), none in the other three lives.
  An `IntegratedRendererClip`'s sub-clips (`StartSec` / `EndSec`) are in the timeline's own time, not the
  clip's: they tile [m_Start, m_Start + m_Duration] exactly in every integrated clip of the 2026-03 timelines.
  Until 2026-12-12 the exporter added the clip start again; venue BG tracks start at 0, but the mid-song ones
  (EdelinieN's wall colours, 竜胆祭's and 撫子祭's folding screens, every CharaGobo colour) played at twice their
  times and lost what fell past the clip.
  Plain `AnimationTrack`s in BG set the reflection probes' `m_IntensityMultiplier` per segment (bound
  by name: the track name is the probe's scene path). The hall floor shows nothing but `Reflection
  Probe_LIVE`, which the scene stores at 0.7 and the timelines set from 0.2 (dark transitions) to 4.0
  (BGP's MCs), each segment blending in from the last over its first second; `_Seal`, `_MirrorBall`
  and `_Mark` too, and 4 clips fade within themselves. Their weights follow Timeline 1.7.7's own source
  (`RuntimeClip.EvaluateAt`, `TimelineClip.EvaluateMixIn/Out`, `Extrapolation.CalculateExtrapolationTimes`,
  `WeightUtility.NormalizeMixer`; in a 2022.3 project's `Library/PackageCache/com.unity.timeline@1.7.7`),
  and what the clamped total leaves goes to the probe's own value. They write to the probe's `users`
  (whatever "Reflections" above gives each renderer; Unity 2022.3's `Renderer.GetClosestReflectionProbes`
  agrees for 3d_stage_39: both stage_floor renderers get `_LIVE` at weight 1). Tracks on the timeline
  prefab's own objects (`Root/UniqueRoot/MirrorBall_anm/...`) aren't venue probes and are skipped.
  `export_live_lighting.py <live dir>` writes all of it to `renderers.json` (+ swapped textures);
  `src/live/stageLighting.ts` applies it.
- **Track order** (2026-12-28). Where two tracks of one timeline set the same property on the same material, the
  later one wins: the mixers hand their values to `RendererTrackCore.RegisterFrame*Value` (0x4FF7D24 for colours),
  which stores them with `Dictionary.set_Item` keyed by (material, property) and flushes once a frame, and they run
  in the graph's output order, `TimelineAsset.GetOutputTracks` (Timeline 1.7.7: the root tracks first, then each
  root's children, `AddSubTracksRecursive`; less groups and `isSubTrack` children, those of their parent's own
  type). The exporter wrote a group's tracks where the group sat until then; it now writes them in Unity's order,
  and `stageLighting.ts` applies a timeline's tracks in file order. Between timelines (the Root timeline, then each
  ControlTrack's sub-timeline, each on its own director) the file keeps that order too, which isn't checked against
  the game: the directors' evaluation order decides there. Across the
  six lives with `renderers.json` that changed one value: Bloom Garden Party's MC `3d_timeline_0031036392` has two
  `MatcapColor` avatar tracks (Cloth, and Cloth + Skin) for the whole segment, and Cloth now takes
  (0.40, 0.42, 0.50, 0.70) instead of (0.28, 0.32, 0.45, 1.0) after 0.17 s. The Buds' file only reordered tracks
  with equal values (`ShadowFather_Body` / `_Hair`), so it wasn't re-uploaded; 撫子祭, 竜胆祭, 103期3月度 and
  fes-20241028-2 don't change order (a re-export of those from today's exporter differs in content: they predate
  later exporter changes).
- **Member shading** (`src/live/memberToon.ts`): the live costumes use the very same shader objects
  as the story ones (`MELPOT/Toon/UberToonShader` from the same bundle, `Character/ToonShader_
  CharacterEye`, `..._CharacterHighlight`, `Highlight_Distortion` on the inactive EyeLens), so the
  viewer runs `gameToonMaterial.ts`'s converted programs (outline pass, stencil, render queues) when
  the GLB has `extras.unity` (`export_costume.py` writes it, plus tangents, node `rootBone`,
  `active`/`rendererEnabled` and `meshCategory`); older GLBs fall back to MeshToon. The costumes are the
  story reader's (`3d/costume/`; one export for both viewers since #121, which retired
  `export_live_costume.py` and its `live/costume/` copies). The face rig stays beside the body as in the
  prefab, and `LiveStage` runs FaceBonesCopier with the pairs the GLB records (`faceBonesCopier`); a
  cast's grafted head puts the donor's face rig where the outfit's was. The live world
  is x-mirrored (`setUnityWorldMirror("x")`; the story's is z-mirrored), which matters for the light
  direction and `_MainLightOffset`. Lighting: `LiveSceneControllerLogic.LoadLocationAssets` loads
  the stage scene with `AddSceneViewAsync(name, active: true)`, so its RenderSettings apply. Main
  light = `ChLight`, the scene's only Light: directional, (1, 1, 1) × 1, world rotation (45, 180, 0)
  (from the audience side, 45° up), culling mask layer 21, never rotated by code. Ambient: none.
  The toon shader reads only SHA.w, as a floor `max(sRGB(SH), 0.1)` under the light colour, so it's
  what's left when tracks dim the key light, and the broadcast shows that floor at the shader's 0.1:
  members whose key light is dimmed go almost black (Bloom Garden Party 2887 s: the 102nd/103rd
  members at 0.03 next to the lit 104th/105th; 3042 s: everyone but Sayaka at (0.09, 0.1, 0.2);
  竜胆祭 5928 s at 0.17). The reason: the venues have Skybox ambient at `m_AmbientIntensity` 0, and
  in Skybox mode Unity multiplies the stored probe by the intensity at run time. Measured in 2022.3
  (`.inspect-tmp/unity-bundles/BundleProbe/Assets/Tests/AmbientProbeTest.cs`): with 3d_stage_39 loaded
  additively and made active, as the game does, `RenderSettings.ambientProbe` and the per-object probe
  (`LightProbes.GetInterpolatedProbe`, what feeds `unity_SHA*` without scene light probes) are 0, and
  setting the intensity to 1 brings back exactly the stored `m_AmbientProbe` (SHA.w = (0.155, 0.192,
  0.265), sRGB 0.43–0.55; a Custom-mode probe ignores the intensity). The client never changes it: the
  RenderSettings ambient setters are stripped from the build, and `Renderer.set_lightProbeUsage` is only
  called by VLB and Spine renderers (`LightProbes` not at all), so members take the ambient probe. The
  viewer used the stored probe until 2026-12-13 (#139), lighting dimmed members to about half.
- **Concert faces** (2026-12-19, the user's go-ahead): every `ShadowFather_Face` / `ShadowFather_Face_unit` track in the
  dump (82 over the 6 lives with `renderers.json`, read that day) sets `_1stShadowFather` 0, `_2ndShadowFather` 0 and
  `_1stShadowStep` −1 on the Face slots (category 0) for its whole segment, so a face's own shadow step (−0.8 on the
  costumes' materials) never shows in a concert. `concertFaceShadow` (memberToon.ts) sets those on a concert's
  members (a live that lists timelines) when their model is built (`buildModel`: stage rigs and the costume picker's
  previews), so the 14 concerts without lighting files, segments a
  partial one lacks, and the plain floor view (where tracks don't apply) look as the rest; where a track exists it
  writes the same values. An inference for the lives the dump lacks, approved on seeing it: without it, Kozue in Trick &
  Cute (fes-20231030, 905–907 s, arms raised over a tipped-back head) had a hard painted shadow across her mouth and
  under her bangs ([before and after](https://assets.hasu-archive.com/docs/media/live-concert-face-shadow-2026-12-19.png);
  the broadcast has the curtain closed there, and no close-ups once it opens). Body,
  skin and hair tracks vary by song and aren't inferred. With×MEETS rooms (no timelines) keep the materials' values.
- **Avatar tracks** (CharacterLighting): `AvatarRendererTrack.useAvatarPartsSelector` picks either
  every material slot of the character's renderers in `modelPartCategoryIndexes`
  (`Inspix.CharacterMeshCategory` 0 Face, 1 Hair, 2 Cloth, 3 Skin, 4 Eye, from the prefab's
  `CharacterMeshReference`; `AvatarModelsMaterialSlotResolver` takes `Range(0, materials)`), or
  `materialRefDataArray` (mesh name + slots; fes-20260330 uses it only for `Eye` slot 0, the
  highlight, `_MainLightIntensity` 1.5-2.5). `textureStPropertyNames` are vectors applied with
  `Material.SetVector` (`RendererTrackCore.FlushAllValues`), blended like colours: `_MainLightOffset`
  (added to the light direction; body (0, 1..5, 0)). Songs set `_OverrideMainLightColor` 1 with a
  dim `_KeyLightColor` × `_MainLightIntensity` (1.0 on face/hair/cloth/skin), so members sit near
  the ambient floor (there are no additional lights, and the DMX floor pools never land on members). `_MainLightOffsetMode`
  is keyword-backed and only changes the float. Tracks apply only with the 3D stage shown; the
  plain floor view keeps the materials' own values under ChLight. The eye highlight
  (`Character/ToonShader_CharacterHighlight`, `createGameHighlightMaterial`) runs its own converted
  program and takes the tracks too: its light is `_KeyLightColor` × `_MainLightIntensity` under
  `_OverrideMainLightColor` (else ChLight's colour divided by its brightest channel), floored like the
  body's, so a dimmed member's glints go dim with her (3042 s: Kaho's at (0.09, 0.1, 0.2) × 1.5) and a lit
  one's stay white (Sayaka's at 0.93 × 1.5: the program doesn't clamp, so above 1 they bloom in the venue's
  half-float target, as in the game's). Its UV shimmers (value noise over `_TimeParameters`,
  scale up to 5% and a turn up to 0.02 rad), on the show's clock (`setToonTime` in `LiveStage.update`).
- **Moving lights** (`Inspix.Dmx`, a lighting console; `scripts/export_live_dmx.py <live dir>` ->
  `dmx.json` + `dmx/<timeline>.json` + `dmx/*.webp` (lossless; PNG before 2026-12-21); `src/live/dmx.ts` plays, `dmxRender.ts` draws;
  `node --experimental-strip-types scripts/check_live_dmx.mjs <live dir> [--cue] [--selftest] <t>...` checks
  the playback without a browser, including which fixtures show their volumetric beam; CI imports the modules
  it runs under strip-types, which needs every relative import in them to name its `.ts` file). The old `live/<live>/lighting/` files came from an uncommitted exporter
  and aren't used. RVAs below are the 5.1.0 `libil2cpp.so`:
  - Scene: one `Fixture` per light (`fixtureId`; every `FixtureProperty`'s default as a `RangedFloat`
    {normalized value, min, length}: real value = min + value × length; gobo/beam texture lists) with a
    `BasePropertySetter`. 162 moving heads (Spot/Wash/set) have a `FixturePropertySetter` with
    pan/tilt transforms, a `BeamCylinder` cone and a `BeamDecal` floor pool (93 of them through
    `CompoundFixturePropertySetter` together with a `VlbFixturePropertySetter`, a VolumetricLightBeam
    variant that `VolumetricLightBeamSwitchingTrack` clips swap in; the compound setter turns its own
    pan/tilt transforms, at once (`SetPan` 0x4FADA04), and its inner `FixturePropertySetter` has none:
    exports before 2026-12-09 read them from the inner one, so those 93 never moved); 41 Densyoku/Mole lights drive
    their mesh's `_BaseColor`; 24 lasers use `Noriben/noribenLaserLightSc` (see Lasers below). HASU, MB, truss, the 16
    `demsyoku` and Baloon fixtures sit on inactive objects (not in the GLB, not drawn by the game; on stages 35, 37 and 39
    no timeline track switches `Fixtures/demsyoku`, `Fixtures/Baloon` or `Fixtures/MB` on, checked 2026-12-20).
  - `FixtureProperty` codes: 101 Dim; 201 Pan, 202 Tilt, 203 Roll (degrees); 301-303 Color R/G/B;
    401 BeamZoom (cone angle, degrees), 402 BeamRange (m), 403 SourceDiameterWS, 404/405 ShaperX/Y;
    501 BeamBaseTexture, 502 StrobeSwitch, 503 StrobeSpeed, 504 BeamRotateSpeed, 505 BeamFresnel,
    506 BeamZoomAtten, 507 BeamRangeAtten, 508 BeamMesh, 509-511 RootBoost power/range/atten;
    601 Gobo2BaseTexture (gobo wheel index), 602 GoboZoom, 603/604 GoboRangeMin/Max, 605
    GoboAttenuation, 606 GoboBaseMapFactor, 607 GoboAlphaCoefficient, 608 Gobo1BaseTexture, 609
    GoboSrcColorBlendMode (the pool's `_SrcBlend`; a BlendMode field, range 0..10, not a RangedFloat); 701-703 transform offsets. Layer index =
    category × 11 + code % 100 - 12 (`FixturePropertyLayer.GetIndex`). Values are real units, clamped
    to the fixture's range (`FixturePropertyLayer.SetValue`, 0x4FBF524).
  - Playback: each segment's `FixtureSequence` and `ManualFixtureSequence` sub-timelines have a
    `FixtureSequenceTrack` (bound GameObject = the `FixtureCue`s, in `GetComponentsInChildren`
    order); clip `cueIndex` is 1-based into that list. `FixtureSequenceMixerBehaviour.ProcessFrame`
    (0x4FCBA28) takes clips with Timeline input weight > 0.001 (EaseInOut blends/eases), time =
    `syncEffectTime` + clip time, `WeightData.Create` (0x4FB69B8; fadePosition/Color/Focus give
    category weights time/fade, individualFade per fixture+property, individualDelay), marks the earlier
    of two clips as fading out, and calls `FixtureCue.PlayCues` (0x4FB1850): value layers (weight from
    `WeightData.GetWeight` 0x4FB2BB0; `Fixture.AddProgrammerValue` 0x4FB0254: programmer value =
    lerp(current value, cue value, w), so values persist across cues and frames; a fading-in cue snaps
    non-dim properties of fixtures that were dark in the previous cue), flush, effect layers
    (`EffectLayerData.GetValue` 0x4FB29DC: phase = time/60 × BPM speed × speedScale, direction,
    phase offset, width, then a Form curve remapped low..high; effect value = programmer value + (v -
    programmer) × w), flush, and the shader globals `global_BeamIntensity`/`global_GoboIntensity` = Σ
    cue intensity × clip weight. Both tracks run every frame; in fes-20260330 FixtureSequence carries the
    value layers and ManualFixtureSequence the intensities plus more effects, so the viewer evaluates
    them in Root track order (FS, then MFS: the globals end up from MFS). That order was measured in Unity 2022.3.62f2 (`ControlOrderProbe.cs`, the game's own 3d_timeline_0050158371: MFS's director updates after FS's on every frame; docs/followups.md). `FixtureCue.Prepare` (0x4FB243C) resets the
    programmer values at a segment's first frame; `FixtureCue.Stop` at graph stop flushes effect
    properties back to programmer values; the fixtures otherwise keep their state into the next
    segment.
  - Forms (waveforms: Sin, Pwm, Chase, colour chases...): `Inspix.XmlExportedForms`, loaded with
    `Resources.Load` from `scriptableobjects/xmlexporteddata/xmlexportedformdata` in the APK's
    `data.unity3d` (not in the bundles; read without a type tree, fields in dump.cs order).
  - Setter (`FixturePropertySetter`; in play mode it caches values and applies them in `LateUpdate`,
    0x4FC3C30): pan/tilt `localRotation = AngleAxis(angle, localRotation × axis)` (all rest rotations
    are about the axis); strobe multiplies dim by `1 + clamp01(switch)(0.5 cos(12π t speed) - 0.5)`,
    zeroed below 0.9; `_BaseColor` (cone) / `_Color` (pool) = (r, g, b, dim) through Color32 (clamped to
    0..1, quantized); renderers enabled while dim > minimumDim (pool also needs goboAlpha > 0); cone
    transform scale (D shaperX, range, D shaperY) with D = 2 tan(zoom/2) range + sourceDiameter,
    `_SourceDiameter` = sourceDiameter / D; the pool volume spans goboRangeMin..Max along the beam
    (`InternalSetGoboScale` 0x4FC2120); `_BaseScroll` integrates rotateSpeed × 0.3 per frame; zoom also
    sets `_BaseMapFactor` of the pool = remap(1 - zoom01) into goboBaseMapFactor's range. Gobo index =
    floor(clamp01((v - min)/length) × count) (`GetArrayIndex` 0x4FC26F8).
  - Shaders (Metal programs in the shader bundles, extracted from the LZ4 `compressedBlob`):
    `BeamCylinder` (cone mesh y -1..0, source end scaled by `_SourceDiameter`, fresnel, root boost,
    range/zoom attenuation; Blend OneMinusDstColor One, Cull Front, ZWrite off); `BeamDecal` (a
    projector box y -1..0: scene position from `_LowResolutionDepthTex`, gobo texture over a cone cross
    section, distance falloff by `_LightRange`/`_NearAtten`; Blend [_SrcBlend] One with _SrcBlend 1 or
    2 = DstColor, ZTest off, Cull Front; the `_IS_ANDROID` variant this client enables multiplies by 0.9
    for additive blends). The game draws the pools with the "IgnoreAvatarDecal"
    `LowResolutionRenderFeature` (APK `resources.assets`: passTag BeamDecal, BeforeRenderingTransparents,
    scale 0.5, blended back bilinearly with stencil Equal 0), so they never land on the members, and
    renderers on layer 25 (`CoreLayerDefine.IgnoreBeamDecal`: chairs, seat floor, stage edge, speakers;
    `dmx.json` `ignoreDecal`) don't get them; the viewer gets the same result from the draw order
    (receivers, pools, then members and layer 25) with a full-resolution depth pass of the receivers
    (camera layers, redrawn only when the view changes; pools depth-tested GreaterEqual against it).
    `RS_DensyokuLight_2508` (sRGB(_BaseColor) × texture × intensity × dim, overlay
    with a world-space noise texture; Blend SrcAlpha One). Every Densyoku version is its own Shader Graph
    program (read 2026-12-18; until then the viewer drew them all with 2508's, which left the texture-less
    ones black and the rest without their noise): `RS_DensyokuLight_2510` (竜胆祭's two dodecahedrons,
    `Densyoku2510/Densyoku_9`/`_10`) is sRGB(_BaseColor) × texture × intensity × dim;
    `RS_DensyokuSphereLight_2603` the same × 0.7, Cull Off; `RS_DensyokuLight_2506` (the bulbs and star
    outlines of stages 35, 37 and 39, Cull Off; `_Intensity` 0.75 on the eight stage-35 lights the viewer draws, 20
    on the `Baloon`/`demsyoku` ones it has no mesh for) has no texture: a = sRGB × (1 − (1 − N·V)^0.51)
    × intensity, colour = a + dim × (3 sRGB + a − 1); the first `RS_DensyokuLight` (hall 26's hanging tubes)
    is sRGB × (1 − (1 − N·V)^0.15) × intensity × the red of three texels of `Light_Emit2504` gathered
    round the uv (r, g, b from the left-top, right-top and right-bottom ones), alpha = the first × dim.
    Checked on 撫子祭 (1600 s: the white star outline over the banners, which main drew black) and 竜胆祭
    (708.5, 710, 5895.8 s: the dodecahedrons glow as in the broadcast); hall 26's tubes now glow (103期3月度 500, 1500 s)
    but weren't compared with a broadcast (its MRS-era lives have no stream camera to line a shot up with). The cones and pools are the scene's first
    content above 1 in the half-float bloom target, so they bloom like the game's (OneMinusDstColor
    and DstColor blends are unclamped on float targets there too).
  - Texture sampling (read 2026-12-18): almost every DMX texture has no mip chain in the game (`m_MipCount`
    1, filter Bilinear: 51 of 55 in 3d_stage_39, all the `Gobo*`, `RS_BeamTextures_*` and beam maps in
    3d_stage_37; only the lens flares and `molelight2508` have mips), and 3d_stage_37's `carallon_gobos_*`,
    `Misc_*-beam2` and `BeamWhite` clamp (wrap 1). The viewer loads them with three's defaults (generated
    mips, trilinear, repeat). Matching the game (mip 0 only) moved BGP's 1477.5 s floor bands by under
    0.3/255 and 竜胆祭's 708.5–5895.8 s frames by 0.1/255 on average (only cone and gobo edges, up to 8.7k
    pixels changing by more than 8/255), so it isn't the pool brightness of #142/#143. Not ported:
    `export_live_dmx.py` writes no mip count, filter or wrap yet (it needs that and a re-export).
  - Follow spots (`LightLookAtTrack`, `dmx/<timeline>.json` `lookAts`, `src/live/lightLookAt.ts`):
    each track (named after the fixture's scene path, bound by name at run time) turns one light onto a
    member's `HumanBodyBones` bone, or the weighted mean of several, over the cues' pan/tilt. The point
    is taken when a clip starts and kept, or SmoothDamped (0.3 s) for `IsFollowing` clips; pan =
    −atan2(x, z), tilt = atan2(√(x²+z²), −y) in the setter's frame, Slerped from the cue's direction
    while a lone clip's weight is under 0.99. 179 clips in BGP (spots on the singer in songs, and
    whole-MC follow spots on the talkers); every live with `dmx.json` but fes-20241028-2 (talks only) has
    some. Details and RVAs in
    lightLookAt.ts.
  - `scripts/live_track_coverage.py <live dir>` lists the Timeline track types a live's timelines use and
    which exporter reads each: run it when porting a new part of the show (LightLookAtTrack sat unread
    until a spot visibly missed its member). It goes by track type, so a type read for one use passes
    for every use: BGP's `AnimationTrack`s also animate `Sc_bg026_Hall_2/monita`, which nothing reads.
  - Lens flares (`dmx.json` fixtures' `flare`, drawn in `dmxRender.ts`): each moving head's
    `LensFlareSetting` (under its tilt transform) has an `Inspix.MimicLensFlareByBeamCylinder` that
    instantiates the `MelpotLensFlare` prefab (APK `resources.assets`: a Quad with `LensFlareMaterial`,
    shader `Unlit/LensFlareShader`; textures `LensFLare015` on the spots, `LensFLare017` on the washes)
    at `lensFlarePosition`. `ApplyBsParamToLensFlare` (0x4F5C204) shows it while the beam renderer is on
    and the beam colour's alpha (the dim) is above 0, with that colour as `_BaseColor`; `CorrectionScale`
    (0x4F5C2B4) sizes the quad: `minLimit`, growing to a + 0.5 + a² from a = 0.5 (at most 2.5), but held
    at `minLimit` after a jump in a of more than 0.45 until a falls under 0.5. The shader is a
    camera-facing quad, colour × 3.35 × alpha × the fraction of 9×9 depth samples (radius 0.115 m)
    the light is in front of; the game draws it at half resolution and screen-blends it onto the frame
    (`LowResolutionTransparent`), the viewer at full resolution with the same blend. The occlusion test
    reads `_CameraDepthTexture`, which holds the members: `FesLiveURPData`'s "Avatar" RenderObjects feature
    (layer 21, opaque queue) draws them at AfterRenderingOpaques, before URP copies the depth at
    AfterRenderingSkybox, and `LowResolutionTransparent` runs at AfterRenderingTransparents. The viewer
    gets that as the nearer of two depth passes: the pools' (venue receivers, redrawn when the view
    changes) and the occluders' (`OCCLUDER_LAYER`: members, their props and the layer-25 renderers,
    double-sided with no cutouts, redrawn every frame while a flare or VLB shows).
  - Volumetric beams (`VolumetricLightBeamSwitchingTrack`; `dmx.json` fixtures' `vlbBeam`, `dmx/<timeline>.json`
    `vlb`, `dmx/vlb_noise3d.bin`; drawn in `dmxRender.ts`): the 93 compound heads also carry a Tech Salad VLB 2.2.3
    `VolumetricLightBeamSD`, a soft volumetric cone with 3D noise that, unlike the `BeamCylinder`, also lights
    the frame from inside: a camera within a cone gets its inside faces over the whole view (`_AlphaInside`).
    While a clip has weight (`VolumetricLightBeamSwitchingMixerBehaviour.ProcessFrame`, 0x4FCD018) its
    `targetFixtureIds` switch (`VolumetricLightBeamSwitcher.ActivateVolumetricBeam`, 0x4FCA2E8: the
    `defaultBeam` GameObject with the cone goes inactive, the VLB active) and `VlbFixturePropertySetter.SetVlbParam`
    (0x4FC89F4) puts the clip's intensities, blending, glare, falloff start, noise and attenuation on the beam;
    the fixture gives the colour (alpha = dim), spot angle (zoom × 0.75), falloff end (range), fresnel power
    ((1 - beamFresnel) × 10) and cone start radius, unless the clip overrides them. The setter writes the
    material properties itself (`Update*IfNeeded`), the shader is `Hidden/VLB_SD_URP_Default` (APK
    resources.assets #908, the single-pass `VLB_NOISE_3D` + `VLB_DEPTH_BLEND` + `VLB_ALPHA_AS_BLACK` program,
    ported from its GLES3 text), the mesh VLB's shared double-sided cone (`VLBConfigOverride`: 10 sides, 4
    segments; Cull Front) and the camera term `_CameraParams` (`GetInsideBeamFactorFromObjectSpacePos`,
    0x4E71994) is worked out per view. 今、過去、未来の三原色's 3081.5–3088.9 s clip on washes 116/119/123/124
    (`intensityInside` 3) and 146–150 is the pink veil over the whole broadcast frame there. Overlapping clips
    blend (`dmx.ts` vlbMix, 2026-12-20; the later one won before): ProcessFrame folds the clips with Timeline weight ≥
    0.001 in track order, `Blend(this, other)` (0x4F8D6A4 / 0x4F8D6C8) giving numbers w₁·a + w₂·b (not normalized),
    modes and flags from the heavier clip (the first on a tie), an overridable value the weighted sum where both
    override, the overriding one's where one does, the first's where neither. The blend it returns has weight −1, so
    a third clip would change nothing (no instant in the dump has three). The weights are Timeline's: where two clips partly overlap,
    the later blends in and the earlier out over the overlap with the default EaseInOut (all 156 such pairs in the
    four lives; no VLB clip has an ease or a custom curve); the 5 pairs that start together have no blend, so both
    weigh 1 and their intensities add. The depth blend
    reads `_CameraDepthTexture` too, so it uses the flares' two depth passes (members included).
  - Lasers (`dmx.json` fixtures of kind `laser`, `textures3d`, `dmx/Laser3Dtex2510.bin`; drawn in `dmxRender.ts`):
    the hall stages (26, 35, 37, 39) have 24 (601–624; 601 sits on an inactive object), but only 竜胆祭's
    はじまりの羽音 (`3d_timeline_0050158371`) lights them. Bloom Garden Party's, 撫子祭's and fes-20241028-2's
    `dmx.json` (exported before lasers were drawn) still list theirs as `other`: every cue entry on them sets the
    dimmer to 0 (3010, 2904 and 22 entries) and no effect or track touches them, so re-exporting (checked 2026-12-28)
    would draw nothing and only cost a 256 KB noise texture and 24 materials; left as they are (the user, 2026-12-28; #823,
    which asked for Bloom Garden Party's, closed 2026-12-30: its 21 timelines' 3,010 entries on them all set the dimmer to 0). Each is a `FixturePropertySetter` whose beam renderer is a
    `LaserLightQuad` (Unity's Quad lying in x-z, z 0..1, scaled 50 under the tilt transform: a 50 m canvas from
    the head) with no beam transform, so the cues only reach it through pan/tilt, `_Zoom` (= the beam zoom in
    degrees, `InternalSetBeamScale` 0x4FC1EF8) and `_BaseColor` = (r, g, b, dim) through Color32 (`SetColor`
    0x4FC4EBC). The fan is drawn by `Noriben/noribenLaserLightSc`'s fragment program (Blend One One, ZWrite Off,
    Cull Off; the Metal program converted line by line): beam coordinate x = 2(u - 0.5) / (1 - v), so the beams
    meet at v = 1, the head; a beam wherever frac(x × `_Beams`) = 0.5, its brightness 0.1 × `_Beams` × dim /
    the distance from it, capped at `_Soft`; the fan's edges at ±zoom × `_ZoomRate` / 90; then × 0.2 / (1 - v),
    × v^2.2 × (1 - `_Transparency`), a 3D noise at the world position (`Laser3Dtex2510`, 64³ ASTC 6×6 slices,
    grey, exported as one 8-bit channel), `pow(_Contrast)`, × `_Brightness`, clamped at `_BrightnessClamp`. So a fan is a lined
    sheet, brightest near the head. Checked against the broadcast: at 5925–5930 s only 623 and 624 are on (white,
    zoom 25) and their fan, line spacing and noise match the archive frame; at 5940 s fans tilted 92–97° lie
    just above the stage floor and run through the audience at waist height (stripes on the floor in the
    broadcast, on the empty seat floor in the viewer, which has no crowd).
  - The song timeline acts on the lasers' objects too, by name (`Inspix.TimelineBinding.TimelineBinder`: a track
    named after a venue path is bound to it at run time). はじまりの羽音's BG sub-timeline has `ActivationTrack`s on
    the `BeamRoot`s of 602, 605–607, 610, 612, 615 and 619–622: active only inside their clips (0–191.17 and
    205.03–295.23 s, 605/607 only the second), so at 5939–5953 s video those fans are off whatever the cues say
    (the cue lights all 21 there; drawn, they washed the frame blue), and `AnimationTrack`s on the
    `LaserLightQuad`s of 603, 609, 612 and 615 that set their material for the whole song (`_Beams` 32/22,
    `_Contrast` 0.6, `_Soft` 20/40, `_Transparency` 0.8/0.85, `_Brightness` 1.5 against the material's 35, 1.6,
    55, 0.93, 0.4; a 2.1 s clip at 144.23 s fades `_Brightness`). The binding attribute is CRC32 of the property
    name in its low 28 bits. `export_live_dmx.py` writes them as the timeline's `activations` (the fixture parts
    under the switched object: `part_paths`) and `materials`; `DmxEngine.inactiveParts` / `materialFloats` give
    them per frame and `dmxRender.ts` hides the parts and sets the floats over the material's own. After it the
    5940–5951 s close-ups match the broadcast's teal and thin lines (`compare_archive.py --picture-lead 0.24`).
    Of the five hall lives only はじまりの羽音 has tracks on fixtures; every one has activation tracks on other venue
    objects (snow and cloud particles, the mirror ball, shadow walls), played as venue activations (below).
  - `BeamRootBoostTrack` (`dmx/<timeline>.json` `rootBoost`, `dmx.ts` SegmentPlayer.rootBoost, 2026-12-20): one in the
    dump, The Buds' Vital Sign (`3d_timeline_0050182381`, targetIds 39–83 and 101–118). BeamRootBoostMixerBehaviour
    (ProcessFrame 0x4FCA4F8, SetValues 0x4FCA728) sums each clip's rootBoostPower / Range / AttenPower × its weight
    over the clips with weight > 0 and puts the sums on the fixtures as programmer values of 509–511 at weight 1,
    flushed; OnGraphStart and OnGraphStop set the fixtures' defaults (SetDefaultValues 0x4FCA488). Vital Sign's 13
    clips tile the song: power 5 (most heads' own default, 0.5 of 0..10) with six ~1.1 s drops to 0 (12.9, 15.2,
    81.5, 83.9, 184.3, 186.7 s), range 0.25, atten 2.5; the six heads whose default power is 8 get 5 for the song.
  - Not played yet: the audience penlights (`AudiencePenlightTrack`). (The "Densyoku/blinder renderers not on fixtures" listed
    here before were the fixtures' bodies, `RS_Fixture2504`, drawn since #336.)
- **Time-driven objects (`Inspix.TimedAsset`).** Only `3d_stage_02` (金沢駅東広場, 104期 TWINKLE STAR
  FESTIVAL!!, `fes-20240731`) has any, out of every stage and With×MEETS room: two fountain
  `DigitalClock`s (hour % 12 and minutes, each digit a ParticleSystem emitting from its digit mesh) and
  two `PlayableDirectorTimedTrigger` Shinkansen timelines (`_toucyaku`, an arrival, at 19:54:30,
  20:00:30, 22:22:30 and 22:31:30; `_syuppatu`, a departure, at 20:47:30). They run on the time the stream sends
  (`DateTimeReceiver` → `DateTimeProvider`; `AtelierDateTimeProvider` is editor tooling with
  `useDummyTime` off). In MRS recordings that's a 1 Hz `ReceiveTime` RPC (byte[4]: day, hour, minute,
  second, JST), the broadcast's own clock. `scripts/live_datetime.py` fits it to the video as index.json
  `dateTime` (`epochMsAtVideo0`, `utcOffsetMinutes`). `scripts/export_live_timed.py` writes
  `live/stage/3d_stage_02_timed.json` (digit sample points, slot matrices, particle values, train curves
  and trigger times; the clip asset's own position offset is folded into the curves), `_timed.glb` (the
  train) and `_timed_pt_funsui_ClockWater.webp` (the digits' particle texture, a 4×4 flipbook of water
  splashes). `src/live/timedAssets.ts` draws each digit's particles as additive point sprites with the
  flipbook, start colour and colour over lifetime, and shows each train while the wall clock is inside a
  trigger window. No other live has `dateTime` yet; ALST recordings send the time as a 16-byte
  `DateTimeConvert` (ticks + SyncTime), not decoded.
- **3d_stage_02's own shaders.** The fountain, plaza floor and roof lattice use
  `RS_LightMap_Unlit(CutOut)`, which `stageLighting.ts` renders with the lightbake material but with
  their own middle factor: Shader Graph converts `_DefaultLightMap_Color` (HDR, 1.98 here) to sRGB
  (1.35) and multiplies by the vertex colour; treating it like `RS_LightBake_*` blew the clock face out
  to white. The station dome's glass is `RS_Glass` (`createGlassMaterial`): lit like URP Lit plus its
  reflection probe at mip 0 × `_ReflectionStrength`, alpha `_GlassColor.a` (0.35). No light reaches it
  in the venue, so it's the `DomeReflection Probe`'s reflection at 35%, the probe chosen per renderer by
  box overlap (`probeFor`). The basic-material fallback drew it opaque (its texture's alpha is 1), which
  hid the Shinkansen platform from every audience-side camera.

## Timeline particle effects (`export_live_effects.py`, `src/live/particles.ts`, `timelineEffects.ts`)

Confetti, ribbons, sparks and floor gobos are Unity ParticleSystems (Shuriken) inside each 3d_timeline prefab
(`Root/UniqueRoot/Effect/...`), switched on by `ActivationTrack`s in the Effect or BG sub-timeline. As of
2026-12-12, 9 timelines in the iOS dump have them, 62 systems in all (52 that draw): BGP's 今、過去、未来の三原色 (sakura paper
cannons and rain, 195.8-229.7 s), Dream Believers (silver ribbons and sakura, 245.8-320.9 s), 不思議と君と
ライブラリー and トモダチになれる場所 (floor gobos); 竜胆祭's Dream Believers (kamifubuki), BLAST!! (23 note
fireworks under a 0.75 scale, and the mirror-ball reflections), Retrofuture, 37.5℃ (floor gobos) and
はじまりの羽音 (feathers); 撫子祭 gets 37.5℃ and BLAST!! as stand-ins (`--stand-in-stages 37,39,38`). The
Buds' timelines have none; the beach's timelines aren't in the dump, so its `FireWorks_2508` never plays.
- **Playback**: an active ParticleSystem with playOnAwake starts when its GameObject is enabled and loses its
  particles when disabled, so each system plays from the start of each window in which it and every ancestor
  are active (an ancestor without a track keeps its prefab state; the exporter intersects the windows and merges
  back-to-back clips, which Timeline's ActivationMixer plays without a restart), and only with playOnAwake, its
  own or a parent system's. The
  prefab sits at the world origin. Dream Believers 2603 also switches on `dummy`, the same ribbons 73 m off to
  the side for its first 75 s (the game pre-warming them); it's exported as it is. Systems are simulated at a
  fixed 1/60 s from their window start with a seeded generator, so a moment looks the same however it's
  reached; after a seek they catch up in 6 ms slices, hidden until there. They draw with the 3D stage, not in
  Practice, after the members (URP's transparent pass follows the character pass).
- **Unity's rules, measured, not guessed**: the Unity oracle (`.inspect-tmp/unity-bundles`, editor scripts
  `ParticleUnits`, `ParticleShapes`, `ParticleBake`, `ParticleProbe`, `ParticleBakeReal`) ran single-particle
  tests, shape samples, `ParticleSystemRenderer.BakeMesh` and the real systems with
  `ParticleSystem.Simulate`. What it showed (2022.3.62f2):
  - a step ages first (dead at age >= lifetime), then velocity += (gravity + force) dt, then position +=
    velocity dt (semi-implicit Euler); `Simulate` splits steps over `Time.maximumParticleDeltaTime` (0.03 s);
  - the speed limit acts on the total velocity (own + over-lifetime, orbital included), keeps its direction,
    shrinks the excess by (1 - dampen)^(30 dt) and writes back total - animated; drag takes drag ×
    π(size/2)² × speed² × dt off the speed with both multipliers on (new systems' default);
  - orbital velocity turns the position about the orbital offset (the offset is the centre) before the move,
    and counts as velocity for the limit, so a limited particle barely orbits (without that, the 三原色
    cannons' 14 m streamers drifted 19 m); radial points away from the same centre;
  - rate and burst particles are born at their exact times ([t0, t1) per step) and advanced by the rest of
    the step; looping systems repeat their bursts every cycle;
  - shapes: cone r = R √lerp(1 - thickness, 1, u) with the direction leaning out in proportion, the shape's
    scale applied to the direction too (the feathers' flattened cone fans out to 24°, not 0.8°); cone volume
    uniform along the normalized direction; sphere r = R ∛lerp((1 - t)³, 1, u); box uniform, along +z;
  - texture sheets: frame = floor(frac(startFrame + frameOverTime(frac(age × cycles))) × frames), row 0 at the
    top; a random row uses the same value over its columns;
  - quads: billboards in the camera plane turned clockwise by the rotation; stretched from the particle back
    along the velocity for size y × lengthScale + speed × velocityScale, size x wide, across the motion as it
    looks on screen; horizontal / vertical billboards at size / √2; meshes turned counter-clockwise (the
    opposite sign); separate-axis size curves give the Dream Believers ribbons their own length.
  `scripts/check_live_particles.mjs` compares the port with the oracle's dumps (counts, mean position, spread
  and speed over several runs: all 10 effects agree, e.g. the 三原色 cannons within 0.25 m over 12 runs) and,
  with `--bake`, every render mode's quad with BakeMesh (within 0.5 mm, every sheet frame right).
- **Material**: every one uses `Universal Render Pipeline/Particles/Unlit`: texture × `_BaseColor` × particle
  colour, `_Cutoff` with `_ALPHATEST_ON`, plus `_EmissionMap` × `_EmissionColor` (the ribbons' colour is about
  24 on their own highlight map, `silver_ribbon_sequenceEmit`, so only the glints bloom; drawn with the base map
  instead, they glared solid white), alpha or additive blending as the material's `_SrcBlend` / `_DstBlend` say.
  The exporter reports material features the viewer doesn't do (premultiplied or multiplied colour, other colour
  modes, opaque surfaces) and renderer pivot / flip; none of the 62 use them.
- **Light patterns on the members** (`src/live/avatarGobos.ts`): `Inspix/InGame/Light/AvatarMaskedRender` decal
  boxes under the Effect objects, exported as `projectors` (11 at BGP in 6 songs, e.g. 三原色's soft spot
  `CharaGobo_Maru` at 139.7-150.9 s and its rotating tiled V strokes `CharaGobo_Hana001` at 195.8-226.7 s;
  13 at The Buds in 5 timelines; none at 竜胆祭). Their `_Color` and `_BaseScroll` come from RendererTracks already in
  `renderers.json` (`StageLighting.rendererValue`); global_GoboIntensity from the moving lights (0 with them off);
  placed by the exact prefab world matrix (some parents scale non-uniformly under a rotation); up to 2 at once
  (The Buds overlaps two). The game draws them with the `AvatarOnlyDecal` render feature (APK resources.assets:
  LowResolutionRenderFeature, LightMode AvatarMaskedRender, event 450, scale 1, depth from a copy) only where
  stencil == 1, which `AvatarStencil` writes on every visible member pixel (layer 21 redrawn with
  `Custom/StencilOnlyPass`: ZTest LessEqual, no colour or depth, stencil 1 Replace; the members' own materials
  write 255 / 202 or nothing); `IgnoreAvatarDecal` (the DMX pools) is the same with Equal 0. The viewer gives
  each member mesh (not the outline twins, which AvatarStencil's passes skip) a second pass evaluating the
  decal's fragment program at its own surface. The program (Metal, `_FracUVEnable` variant) is BeamDecal's
  projection with its own colour blend; with `_AlphaCoefficient` -1.72 its output is negative and the blend
  (SrcColor, One) adds its square, so it brightens the members, as the archive shows (stripes on Kaho at
  3084 s); that needs the intermediate target to keep the sign, which isn't verified. In 3014 s's archive frame
  the "flowers on the members" are a camera cross-dissolve with the floor's DMX pools, not a projection.
- **Size limits, 3D rotation and prewarm, measured** (#505, 2026-12-26; a batchmode Unity 2022.3.62f2 project of
  its own, `~/.cache/hasu-web-reader/i505/ParticleOracle`, `Assets/Editor/Oracle.cs` tests `i505_*`, the particle
  oracle of docs/pjsk-mv.md with them added; `i505/tools/check505.mjs` replays its outputs through particles.ts):
  - Min / Max Particle Size are a fraction of the view's *width* (the camera's aspect: checked at 450 × 800,
    1000 × 800, 1600 × 900 and a bare aspect of 2) at the particle's *depth* along the camera's forward axis (one at
    (6, 0, 8) is limited as one 8 ahead, not 10): the viewer had taken the height and the distance, so in 16:9 it
    capped fes-20251031's confetti and fes-20260330's tapes (Max 0.1) at 0.56 of what Unity allows. Horizontal and
    vertical billboards are then drawn at size / √2, stretched ones are limited across and keep their length, and
    mesh particles aren't limited at all (so the clouds' Min Size 0.1 changes nothing).
  - A 3D start rotation (startRotationX / Y, exported as `rotationX` / `rotationY` since 2026-12-26) places a mesh
    particle as the alignment's axes × the system's scale on each axis × Euler(x, y, z) × its size, in every alignment
    (View, World, Local) and scaling mode; a view billboard turns in the camera's frame by Euler(x, y, −z) (measured
    with Shape scaling and a uniform scale). Rotation over Lifetime with separate axes adds each axis's spin to its
    Euler angle, and does so without a 3D start rotation too: the x and y angles start at 0 and the billboard turns
    by Euler(x, y, −z) as above, a mesh as above with x and y from 0 (#615, 2026-12-26: View and Local, uniform and
    non-uniform scales; off by up to a whole unit drawn about z only; with separate axes off it stays about z), which tumbles fes-20251031's `DownKamifubuki` confetti (up to ±360° a second on x and y), 3 of
    the gacha's billboards and 146 of School Idol Stage's effects (114 meshes, 32 billboards; beta). Other billboards
    (horizontal, vertical, not view-aligned) still turn about z only; the exporter lists them as unported. In the lives: the clouds of 3d_stage_04, 21 and 38 (`cloud_Side` up to ±10° on x and any heading on
    y, turning 0.15–0.5° a second; 21's and 38's `cloud_top` any heading) and 04's sakura petals (any angle on every
    axis, tumbling at up to 720° a second on each), which had all been turned about z only.
  - Prewarm plays as many whole cycles as the longest-lived particle needs (duration 5, lifetime 12, 4 a second
    starts with 48 particles, the oldest 11.8 s old; 2 s cycles of 6 s particles leave three bursts' worth): the
    viewer had played one cycle, so The Buds' snow (5 s cycles, lifetimes up to 12–15 s), 04's petals and fes-20250629's and
    fes-20251031's mirror-ball glints started at a third to a half of their density. With a lifetime between two
    constants Unity keeps more alive than independent uniform picks would (10–15 s at 4 a second: 51–54 after 20 s of
    play, 55–58 after a prewarm, against 50; its age bins stay full to 12 s), with or without the prewarm: its random
    stream, which the viewer doesn't reproduce.
- **Approximate**: Unity's random streams aren't reproduced, only their distributions. Not ported: sub-emitters,
  noise, collision, trails (none of the 62 use them; the exporter lists any enabled module it doesn't port).

## Venue particles (`export_live_effects.py --venue`, `timelineEffects.ts` `VenueEffects`)

Besides what the timelines switch on, a venue scene has ParticleSystems that run from the moment it loads
(active in the scene, renderer enabled, playOnAwake), through the whole live: the hall's and the other concert
venues' drifting pale-light motes (`VFX_pale_light_*/Syuriken_pale_light_mesh`, 200 soft coloured discs), the
sky's clouds (3d_stage_04, 21, 38), The Buds' snow (38), 104期OPENING's sakura petals (04), and 金沢駅東広場's
fountain splashes and star shine (02). As of 2026-12-13, 17 of the 34 venues the lives use have some; the
With×MEETS rooms have none. They're exported per venue to `live/stage-fx/<stage>.json` (textures in
`<stage>/`: same-named textures differ between venues) and drawn with the timeline effects' code (particles.ts,
the same draw), only with the 3D stage shown and not in Practice. Left out: systems under a TimedAsset (02's
clock colons: `export_live_timed.py` draws the clock), and a MeshRenderer-shape emitter that is static-batched
(its MeshFilter would be the scene's combined mesh; none in the dump is).
- **Stored inactive** (2026-12-15): systems under an object the scene stores inactive are exported too, with
  `inactive` (the paths of those objects). They start off, and play only while a timeline's ActivationTrack has every
  one of those objects on (venueActivations.ts, from an inactive start), from the moment it's switched on. The Buds'
  23 per-song snow systems under `pt_Snow` (`Overture/O_Snow_*`, `Garand/G_Snow*`, `Yukimau/*`): e.g. 雪舞う空と二秒の
  永遠's `Y_Snow_stage1` snows from 77 s to 87.8 s into the song (150 flakes of 3.5–6 cm at 2620 s).
- **The snow's module tracks** (renderers.json `particles`, export_live_lighting.py; `stageLighting.ts` particleValues,
  `particles.ts` SimMods; 2026-12-20). Each of The Buds' 13 timelines has an AnimationTrack on `pt_Snow/Particle Snow`
  (the always-on snow, stored at 37.6 flakes/s, lifetime 10–15 s, gravity 0.01–0.08) setting ParticleSystem module
  values (typeID 198; the binding attribute is CRC32 of the property path, e.g. `EmissionModule.rateOverTime.scalar`,
  `.minScalar` the lower of two random constants): emission 20/s in the MCs and pre-show, 20–50/s in most songs, up
  to 100/s in 雪舞う空と二秒の永遠 and 344/s in ガランドフラッシュ, 0 for stretches of Vital Sign; lifetime 7–12 s and
  gravity 0.2–0.4 almost everywhere; noise strength 0.6 (0.3 in parts of two songs); ガランドフラッシュ also moves the
  emitter (`ShapeModule.m_Position` x/y) and sets `VelocityModule.speedModifier` 1–1.5, which the viewer doesn't
  port (left at 1). The system's 500-particle cap holds it at 500 above about 50/s. The viewer sets the values on the
  simulation every step; since its state depends on the last lifetime of them, after a seek the snow is played in
  from 15 s before (every flake shown was born in that time), not carried on as a prewarmed system. Not ported:
  `pt_Snow/Magica Wind Zone`'s tracks (`main`, `directionAngleX/Y`) and the snow's `MagicaWindTargetParticle`
  (MagicaCloth's wind on particles; its one track binding, a 0.5 on the snow object, is unread), and the snow's
  colour tracks (`_BaseColor`).
- **Playback**: they loop for the length of the live, so a moment isn't replayed from the start: a looping
  system runs from a loop boundary at least one particle lifetime (plus start delay) before the moment, steps on
  from there while playing and starts over after a seek (back, or ahead by more than a lifetime once caught up;
  catching up keeps its progress across frames). A prewarmed one (the clouds, the snow), whose Play already fills
  a whole lifetime and so looks the same at any time, plays that prewarm from the venue's load on, a few ms a frame
  (those switched on first, drawn as they fill in; those off with the time left, so they're ready when a song
  switches them on), and then just carries on after a seek or a switch; a one-shot plays once from the live's
  start. (Played at once, The Buds' prewarms took 1.8 s of a Mac's main thread at load, 2026-12-26.)
- **What the Unity 2022.3 oracle measured** (`BundleProbe` `VenueParticleProbe`, `Simulate(30 s)` on the real
  scenes, 2026-12-13): a MeshRenderer emission shape (shape 13, Triangle placement) takes the mesh's own vertices
  as positions in the particle system's space, with the shape's offset: the renderer's transform isn't applied
  (3d_stage_39's motes span the floor mesh's local bounds round the system, y -4.9 to 6.8, not the renderer's
  spot 5.5 m up and 21 m back; 38's sit at y 0.0, the mesh's -1.24 plus the 1.2 offset). With Use Mesh Colors and
  no vertex colours the start colour is multiplied by the renderer material's `_Color` (or `_TintColor`): the
  floor material's 0.5 grey halves the motes' gradient colours (the oracle's start colours never pass 128). A
  mesh from Unity's built-in resources (3d_stage_36's floor is the default Plane, path id 10209) is in no bundle:
  the exporter generates the Plane and Quad. The viewer then matches the oracle's particle counts, positions,
  sizes (0.48-1.13 on a 1.12 m disc), colours and age spread.
- **Added to particles.ts for these**: the MeshRenderer shape (Triangle placement: a point uniform over the
  surface, along the triangle's normal; material index and normal offset aren't ported and are reported), the
  Donut shape, and the Noise module. The noise is an approximation (smooth value noise as a positional drift, not
  Unity's own; no damping, quality or per-axis remap), reported as unported: only the snow uses it.

## The crowd (`export_live_audience.py`, `src/live/audience.ts`)

The concert venues' audience: the game's `Inspix.Audience.IndirectRendering` crowd, drawn with the 3D stage. The
View panel's Advanced > Crowd switch turns it off (on in Game and Balanced, off in Light and Practice; saved with the
rest of the quality). RVAs are 5.1.0.
- **Venue data** (`export_live_audience.py 3d_stage_NN` → `live/crowd/<stage>_audience.{glb,json}` + textures):
  each `AudienceRenderingAreaManager` (one per seating area; 3–4 in the halls, 16 in the play-off arena's
  25,683 seats) holds its `VenueData` area (seats: position, euler, base character), the base characters
  (`AudienceReference`: an Animator, an LOD0 skinned mesh, an LOD1 card, the left and right penlight meshes) and
  `AudienceConfigData` (LOD materials and screen sizes, penlight materials). The 7 base characters share one
  AnimatorController (20 states, each a looping clip reached from AnyState by the trigger of its name). The seat
  matrix is `TRS(seat position + a random point in axisOffsetRange, Euler(seat rotation), 1)`
  (`SetupAudienceInstances`, 0x5020014). The full euler matters in the play-off arena (3d_stage_30): all 25,683 seats
  lean back about 2.3° (x ≈ 357.6°); 51 seats of the 1,819-seat halls (26, 33, 35, 37, 39) tilt by under 0.2°, and
  36 and 38 are level. The JSON writes x and z after the base index only where either isn't 0 (exports before
  2026-12-14 have y only).
- **The scenes' own figures** (#818, 2026-12-30; `export_live_audience.py 3d_stage_NN --figures` →
  `live/crowd/<stage>_figures.{glb,json}` + two textures, 67–78 kB GLBs): the venues without a crowd manager have
  audience figures as plain scene objects instead: the 1st music hall's 436 under `audience_All` (01, 18, 19, 22, 25),
  11月度's 331 (21), 1月度's 501 (23), 104期OPENING!'s and the station plaza's 350 (04, 02, `UT_audience_All`). Each is
  an Animator on `Mob001_AnimationController` (04 and 02: `_15FPS`; 8 looping states, default **Wait**, a 2.97 s clip)
  over one skinned body (`audience_001`, URP Unlit: its texture × `_BaseColor` 0.2, alpha clip 0.5) and two penlight
  MeshRenderers under the hands (`Effect/rs_penlight`, opaque: the graph's linear-to-sRGB of `_Color` × the shader's own
  `AudiencePenlight_Emit`; green in the 1st hall, white at 21, 23, 04 and 02, whose materials keep the white default).
  `AudienceReferenceRoot` lists them for the timelines' audience tracks, but no timeline in the dump has those for
  these venues, so every Animator plays Wait from the scene's start, all in step, and the materials keep their own
  values. The stage GLBs had only the penlights, under the scene's unposed (T-pose) hands, drawn as a white additive
  material. `audience.ts` draws them as a crowd with `figures: true`: one base (the first figure, its root at the
  origin), a seat per figure (its world position, euler and, at 04 and 02, where 14 are 0.947–1.1, a uniform scale),
  LOD0 only (as the stage export), the penlights placed where they hang under the animated hands, and the stage GLB's
  penlights hidden (`hide`). The Crowd switch turns them off with the rest. `liveVenue.ts` loads them for a stage
  whose GLB has `Audience_Penlight_have_L`. Left out: 04's two other animated figures (`Mob_Speaking`, `Mob_Woman001`)
  and 02's 13 passers-by (`Body_Mdl`, walking controllers) (#855). The 2023 broadcasts of the 1st hall's concerts show a
  fuller crowd with members' colours (12月度 at 960 and 1050 s), which the dump doesn't have.
- **Which texture** (#45, checked 2026-12-15): the 5.1.0 code draws every base with copies of the config's two LOD
  materials (`InstantiateLODMaterials` 0x501C518: `new Material(lodData[i].material)`; `SetMaterialBuffers`
  0x5020D90 and `RenderLOD0`/`RenderLOD1` set buffers only, never a texture), and the dump has one pair of them
  (`__custom_rendermeshindirect.mat`, `…lod1.mat`), both on the `Hasu01_Audience` atlas, which every venue uses.
  The hall venues' meshes (`Hasu01_Audience_A`–`J`: 26, 33, 35, 37, 39, 38) are UV-mapped to that atlas. The
  play-off arena's (30: `AK_audience_A`–`I`, seven meshes under roots all named `audience_001_Lod3_OneAnimator`) are
  mapped to `AK_Audience_Selection` (a 3×3 grid of nine outfits), and the beach's (36: `TM_audience_A`–`G`) to
  `TK_audience` (summer clothes). Their fbx materials point to those atlases. On `Hasu01_Audience` they came out as
  skin and faces on backs and torsos. The broadcasts show the meshes' own atlases: the play-off's close crowd at
  1303–1319 s wears green jackets, which only `AK_Audience_Selection` has (the beach's brightened frames fit
  `TK_audience`'s light summer clothes, but are too compressed to be sure). By the 5.1.0 code and the final data, a
  final client replaying those two archives would draw them swapped (not seen: the client can't be run here). The
  user approved drawing them as broadcast (2026-12-15; CLAUDE.md). So the bundles live then must have
  given those venues their own body materials, and the final dump doesn't have them. The exporter marks a base
  `ownTexture` where its LOD0 renderer's own material has another texture than the body material (only 30 and 36;
  the halls' own materials are `Hasu01_audience` or texture-less `Lit`; it prints a note when it does), and the
  viewer draws that base's body and card with their meshes' own GLB material maps (the GLB already carries those
  atlases, 86–110 kB as WEBP, so no second download).
  The per-seat `_TextureIndicesBuffer` is `Random.Range(0, 16)` (`GetRandomTextureIndex` 0x50213C0,
  `TextureGridSize` 4) but changes nothing at `_GridSize` (1, 1) (below).
- **Drawing**: every frame each base's skinned mesh is baked (`RenderLOD0`) and drawn at every LOD0 seat; LOD1
  seats draw the card (cutout); farther seats only their penlights. `AudienceCullingAndLODComputeShader` (Metal
  source in its bundle) culls a ±0.5 × ±1.8 × ±0.5 m box per seat against both cameras' frustums and picks LOD0
  when `1.6 / (2 × _FoVScale × distance)` reaches `lodData[0]`. The viewer bakes on the CPU (about 500 vertices
  per base) and culls when the camera moves or its projection changes (a resize, a phone turning; 0.2–0.6 ms a
  frame, the arena included), before the bake, so a base whose first seat reaches LOD0 is baked that frame.
- **Penlights**: `Custom/IndirectUnlit/AudiencePenlight{Left,Right}` draws `seat matrix × _PenlightRelativeMatrix
  × vertex`. `CalculateRelativeMatrix` (0x501D34C) builds that matrix from the **hand bone** the skinned mesh's
  bones name `RightHand` / `LeftHand` (`FindHandBoneReference`, 0x5020A50; the string literals read from
  global-metadata): `TRS(P⁻¹·hand − P⁻¹·character, (P⁻¹·hand rot)(P⁻¹·character rot)⁻¹, 1)` with P the
  character's parent. The penlight objects under the hands, with their own offsets, play no part: using them
  pointed every stick sideways and hid them behind the heads. The colour is a hash of the seat index (its place
  among its area's seats of its base) + the hand's salt into the area's colour list (the clip's, or the venue's
  default; at most 20) × the emission texture × 2. The salt is the only difference between the two
  programs: `AudiencePenlightLeft` 0xc8a (3210), `AudiencePenlightRight` 0x4d2 (1234), and
  `RenderPenlightMeshIndirect(isRightHand)` (0x501D784) draws `rightPenlightMesh` with `PenlightRightMaterial`, so a
  seat's two sticks pick independently (two colours on most seats; the viewer gave both hands 0xc8a until #56).
  hash × length is rounded to half precision before it becomes the index (Metal `half2(...)`, then `uint`).
  Every entry gets the same share whatever its weight: `SetNextPenlightColorIfNeeded` (0x501F6BC) resizes a
  `NativeList<Color>` to the list's length, copies each `ColorWithWeight`'s colour (offset 0x10; the weight at 0x20
  is never read) and hands `ToArray()` to `PenlightColorsBufferData.SetValue` (re-checked 2026-12-18, #145). The
  weights only feed `AudiencePenlightClip.GetColor` (0x4FE4DFC, its `LotteryWithWeight`), which
  `AudiencePenlightMixerBehaviour.ProcessFrame` (0x4FE5348; the call at 0x4FE54C4) uses to pick a shared material
  for each `MeshRenderer` penlight it registered (`RegisterAudience`), not for the indirect crowd. So a live's mix is
  its list: a member listed once has one entry's share.
  The vertex program is the plain seat × relative-matrix transform (no widening of distant sticks), and every
  `audienceLods` entry names the same two penlight meshes. The emission texture (`AudiencePenlight_Emit`, 256²,
  ASTC 6×6) has 9 mips, filter Bilinear (nearest mip), and is flagged sRGB, so Unity filtered its mips in linear
  space: the brightest row of mips 6 / 7 / 8 is 0.467 / 0.333 / 0.318 where three's own mips of the PNG give 0.377
  / 0.277 / 0.226. On a 1920×1080 BGP wide shot that changes nothing measurable: the game's mips or sampling only
  mip 0 move the yellow sticks' median by 0.01 at most (2026-12-18, #144).
- **Colour changes** are seat by seat. `AudiencePenlightMixerBehaviour.ProcessFrame` (0x4FE5348) hands the current
  clip's colours (per area in area mode, the clip's own for areas it doesn't list) and `clamp01(clip time /
  (transitionFrameNoiseScale / 60))` to `UpdatePenlightColorWithTransition` (0x501EAB4); a new list makes the
  list it was heading for the one being left (`SetNextPenlightColorIfNeeded`, 0x501F6BC; lists compared by
  reference) and sets `_TransitionRate` to rate³. The shader shows the new list once `_TransitionRate` passes a
  hash of the seat index. The managers last as long as the venue, so a segment starts from the colours the last
  one left (`AudienceTimeline.penlightAt`). The Overture's cues (26–60 frames each) are where it shows.
- **Whose colours** (#46, 2026-12-15): every list is one colour per member. A venue's default holds the club as
  it was when the venue was made, and a song's clips pick its singers' colours from the same set (竜胆祭's
  ダンスバトル: Sayaka and Kosuzu; BGP's unit MCs: three each). The dump has two defaults, the same in every version
  of every scene: the 104th's nine (the play-off arena, 30: blue, red, orange, green, magenta, white, light blue,
  yellow, violet; its colours not what the broadcasts show, below) and the 105th's eight (the halls 26, 33, 35, 37–39 and the beach 36). The hall 26 was first used
  for 103期3月度 (2024-03-28), then AUTUMN LINKED CARNIVAL and 蓮華祭 (104th), so its 105th default was wrong
  for all three. `export_live_audience.py --live` takes the club at the live's date from masterdata
  `characters.tsv` (members, column 13, whose window, columns 11–12, holds it) and, when the venue's default is
  another roster's, writes `audience.json` `penlights`, the list every area uses where no clip plays (`Audience`'s
  last argument). A list it puts together takes each member's colour from one table (`member_colours_map`): the
  hall list's (Sayaka, Kaho, Rurino, Ginko, Kosuzu, Hime, Ceras, Izumi), else BGP's full eleven
  (`3d_timeline_0031016391`'s first clip, the only list with the 102nd in it: Tsuzuri, Kozue, Megumi). The 104th's
  is stage 30's order with those colours (stage 30's own colours aren't what the broadcasts show:
  `UNSHOWN_DEFAULTS`, below); the 103rd's (Kozue, Tsuzuri, Megumi, Kaho, Sayaka, Rurino; no list in the dump) the
  black entry and the six in BGP's order. It also drops a stand-in's penlight clips there (they come from 105th lives: AUTUMN
  第2部's three MCs).
- **A venue's default isn't what the crowd showed** (measured 2026-12-15, median RGB of the stick pixels in the
  broadcast against the viewer's): stage 30's list has dim blue and green entries (Sayaka (0, 0.05, 0.55), Kozue
  (0, 0.30, 0.05), Ginko (0, 0.18, 0.47); yellow and violet nearly without their third channel), and the 104th
  broadcasts measured (蓮華祭 1495, 1510 s; the play-off on stage 30 itself, 2000 s) don't show them. 蓮華祭 MC1 (1510 s): green (0.14, 1.0, 0.49), light blue
  (0.38, 0.98, 0.91), yellow (0.96, 0.91, 0.32), violet (0.44, 0.25, 0.88), blue (0.06, 0.29, 0.90); the play-off's
  Dream Believers (2000 s): green (0.09, 1.0, 0.43), yellow (0.96, 0.92, 0.29), violet (0.47, 0.29, 0.87). The
  shader gives colour × emission texture (a gradient along the stick, 0.04 to 0.78) × 2, clipped; at a mid-stick 0.8
  the hall list's and BGP's values for those members come out near the medians (Kozue (0, 1, 0.40), Ginko (0.27,
  0.94, 1), Hime (0.41, 0.28, 1), Kosuzu (1, 0.88, 0.25), Sayaka (0, 0.30, 1)) and stage 30's at no brightness
  (Kozue (0, 0.24, 0.04), Ginko (0, 0.14, 0.38), Hime (0.07, 0, 1)). As in the three concerts with timelines, the
  segments played their own clips, so the default wasn't what showed. With the colour data certain (BGP, its own clips), the viewer's sticks match the broadcast
  within a few hundredths (2300 s: blue (0.22, 0.40, 1.0) against (0.24, 0.42, 0.95), magenta (1.0, 0.20, 0.96) against
  (0.91, 0.22, 0.80); the broadcast's floors sit higher from video compression and bloom).
- **Sachi's colour in 103期3月度** (2026-12-15, approved by the user): the live is Sachi's graduation show (the story's
  103期 episode 18: she builds the hall, stage 26, for 蓮華祭), and its broadcast crowd holds a cyan (median RGB 0.13,
  1.0, 0.96) that no colour of the six members gives, in every section where the crowd is lit (before the show 60 s,
  the Overture 70 s, ツバサ・ラ・リベルテ 1015 s, 抱きしめる花びら 1620 s, Legato 2235 s): about 16% of the sticks
  counted, one entry among seven. The dump has no colour for her (`characters.tsv` 1011 is `#77805e`, a grey olive;
  no `penlight_sachi` stamp; the archive keeps 3 chat messages). `LIVE_EXTRA_PENLIGHTS` adds her after the six at
  Izumi's value (0.15, 1.50, 1.23), the dump colour that reproduces the cyan (mid-stick (0.12, 1.0, 0.98)), to the
  live's list and every whole-roster clip (a song the whole roster sings takes the whole list: here every segment).
  #145 (2026-12-18) found the 103rd-era broadcasts show Sayaka's sticks this cyan (below); the entry stays by the
  user's call. In the viewer it gets 9.1% of the sticks, against the broadcast's ~16%.
- **Sayaka's blue in 103期3月度 is commoner than in the broadcast** (#145, 2026-12-18, left as is by the user's call):
  the broadcast crowd shows about 2% blue sticks; in the viewer Sayaka's entry gets 18.6%. The seven entries get
  18.6 / 13.7 / 13.3 / 16.7 / 16.1 / 12.6 / 9.1% (Sayaka first, Sachi last), computed with the viewer's port of the
  Metal hash (not checked in Unity): the index restarts for each area and base, so stage 26's 1,819 seats have only
  101 distinct indexes (28 groups of 17–101 seats), and the low ones repeat in every group; with about 200 draws
  (two hands) a spread of ±3–5 points around 1/7 is expected. The game's code
  gives every entry the same share (above), so only the list could differ, and the 103rd's lists (2023-24) are in no
  source. The 103rd-era broadcasts show Sayaka's sticks cyan, not blue: in the songs she sings with one other member
  the crowd splits about half and half between cyan and the other singer's colour (KNOT, `fes-20231129` 1040 s: 15
  cyan (median (0.17, 0.89, 0.92)), 27 red (Tsuzuri), 2 blue; 青とシャボン, `fes-20240131` 780 s: 37 cyan (0.21, 0.92,
  0.95), 36 red, 9 blue or violet with stage light), while BGP's own clips, which list her blue, show blue sticks
  (`fes-20260330` 1880–3300 s). Read that way the cyan above would be hers, not Sachi's. The user decided Sayaka keeps
  her colour (the dump's blue: the hall list (0, 0.38, 2.0), BGP's, her `penlight_sayaka` stamp (0.19, 0.49, 0.85))
  in every live, so the list stays as above.
- **抱きしめる花びら's finale in 103期3月度** (2026-12-15, approved by the user): the broadcast crowd turns all green,
  then all pink, near the song's end, one-colour clips like The Buds' 雪舞う空 white section (looked at: multicoloured
  at 1621 s, about a quarter green at 1622.5 s, mostly green at 1623.5 s, all green by 1625 s, median (0.22, 0.88,
  0.44), Kozue's colour; about half pink at 1643 s, mostly pink at 1644 s, median (0.93, 0.22, 0.95), Rurino's; no
  crowd in shot 1639.5–1642.5 s or 1661–1667 s; back, all pink, at 1669–1671 s, checked every 2 s on
  2026-12-18; the song ends at 1676 s). `LIVE_EXTRA_CLIPS` adds them to the
  song's derived clips: Kozue's colour from 1620.5 s and Rurino's from 1640.5 s, 200-frame changes (by rate³: 22% /
  73% / 100% green at 1622.5 / 1623.5 / 1625 s, 42% / 100% pink at 1643 / 1644 s), the second until the song ends. In the viewer:
  1630 s 95% green, 1652 s 97% pink (`compare_archive.py --view stand`). The green reads as a nod to Sachi (the
  user, 2026-12-18): the song is the one the second-years made for her graduation, and she has no penlight colour in
  the game data (`characters.tsv`'s `#77805e` is a grey olive; no stamp). The clip keeps Kozue's value, which
  the green measures as. The pink after
  it reads as sakura (the user, 2026-12-18: the song's petals, at her graduation). It stays Rurino's value, which is
  what the broadcast shows: a vivid magenta-pink, not a pale cherry-blossom pink. Measured per stick (2026-12-18):
  the finale's 215 sticks at 1645–1671 s have median (0.91, 0.27, 0.92), hue 298–300°. Rurino's own sticks measure
  the same in the broadcasts: in ミルク (`fes-20240131`, Megumi and Rurino) (0.88, 0.24, 0.89), and in this live's
  mixed crowd (抱きしめる花びら before the finale, Legato) (0.90, 0.17–0.25, 0.92), both at hue 295–300°. No other
  stick colour sits there. In the viewer her value comes out at (1.0, 0.16, 0.90), hue 303–307°: a few degrees off and
  more saturated, as every stick is next to the compressed, bloomed video. Whose colours the game's clips meant is
  in no data, and no section of the song turns the crowd cyan (checked every 2 s, 1373–1676 s, #145). The per-section colours of the 103rd and 104th lives (each MC's and
  song's own clips; 蓮華祭 2300 s: green, teal and pink only) are in no source we have (checked 2026-12-15): their
  timelines (103期3月度's 8 ids) aren't in the iOS dump (both snapshots), the iOS or Android R2606002 catalogs (67–68
  timelines, the last three concerts) or the MEGA folder (no older catalogs; the 4.12.0–5.1.0 apps carry no
  timelines); the MRS recording has no crowd RPCs (motion, lips, expressions, cameras, items, audio only); and only
  the two MC programs survive for other hall stages, in 105th versions.
- **Songs' colours where no clip survives** (2026-12-15, approved by the user; `docs/data-not-from-the-dump.md`): every
  segment of the three concerts with timelines starts its own clip at 0 s, a song with its singers' colours (the
  live's whole list filtered, in its order) and an MC with the whole list; 40 of their 48 first clips are exactly that.
  The 8 others are BGP's own: its Overture lights the guest graduates, and its unit MCs and opening declaration use
  programs whose cast is all 11. 蓮華祭's broadcast shows it: ユメワズライ (Cerise Bouquet) ends with only orange,
  green and light blue sticks (1495 s), MC1 switches back over its first seconds (1503 s mostly Cerise, 1510 s the
  whole set). The singers are in masterdata `livemusic.tsv`, keyed by the timeline's program id (column 0;
  `3d_timeline_<7-digit program><stage><variant>`, e.g. `0031623261` = 31623 ユメワズライ, 1021/1031/1041; column 6 the
  cast). So `export_live_audience.py --live` writes `audience.json` `derivedPenlight`: for each timeline the dump lacks
  (and no same-roster stand-in gives clips for), one clip at its start, its singers' colours when the segment is a song
  and they're all in the live's roster, else the whole list (talk programs like MC(6人) and 暗転(6人) are cast with the
  103rd's six even in 105th lives, and 105期OPENING's Overture(104期) the 104th's nine: reuses, so the whole list);
  `transitionFrameNoiseScale` the surviving clips' typical 150 frames for songs (median) and 200 for talk (24 of 28).
  `AudienceTimeline.penlightAt` uses it where a timeline has no clips of its own; the timeline files stay the dump's.
  As of 2026-12-15: 9 lives (103期3月度, AUTUMN 第1部/第2部, the play-offs, 蓮華祭, 105期OPENING, 撫子祭's 7 missing,
  A Day in Summer Light), 73 timelines, 17 of them by their singers (the unit songs; a song the whole roster sings
  takes the whole list). Checked on 蓮華祭 (`compare_archive.py --view
  stand`; with #66's colours): 全方位キュン magenta, near-white and violet (850 s: violet (0.35, 0.23, 0.98) against
  the broadcast's (0.45, 0.25, 0.88), magenta (1.0, 0.13, 0.76) against (0.89, 0.09, 0.86)), ユメワズライ Cerise only
  (1495 s: green (0, 1, 0.36), light blue (0.27, 0.91, 1) against (0.10, 0.99, 0.43), (0.36, 1, 0.91)), MC1 the
  whole set (1512 s).
  Not reproduced: changes inside a song (ダンスバトル's solo parts, 雪舞う空's white, the Overtures' cue sequences)
  and each segment's own transition length.
- **Timeline tracks** (`export_live_audience.py --live <dir>` → `<live>/audience.json` + `audience/<tl>.json`;
  stand-ins as for the lighting): `AudienceBodyColorTrack` sets the bodies' colour (0.149 in songs),
  `AudiencePenlightTrack` the colour lists (one, or per area), `AudienceAnimationTrack` the triggers.
  `AudienceAnimationMixerBehaviour.ProcessFrame` (0x4FE38D0): each new clip shuffles the 7 animators and the
  lottery values 0..6; the animator in slot i fires once (i + 1) / 7 of `transitionFrameNoiseScale` frames (at
  60 fps) have passed, drawing its trigger at probability lottery[i] / 7 against the cumulative weights; those
  still waiting when the next clip starts never fire. Every AnyState transition has `m_CanTransitionToSelf` on and
  a fixed duration (all 8 venues, checked 2026-12-14), so a trigger for the state a base is already in crossfades
  the old playthrough into a fresh one (a second action of the clip in the viewer). Each segment starts from the
  default state: when a segment's timeline stops, the mixer disables and re-enables the animators
  (`OnBehaviourPause` 0x4FE3ECC / `OnPlayableDestroy` 0x4FE40C4, `Behaviour.set_enabled`), and their
  `m_KeepAnimatorStateOnDisable` is off, so Unity resets them (unlike the penlight colours, which the managers keep).
- **The operator's reactions**: `Prefabs/AudienceReaction/AudienceReactionReceiver` (RpcId 0: u8 PatternId, 7
  bytes padding, f64 SentTime on the packet clock; respawned with its last command every segment) → index.json
  `audienceReactions` [[t, pattern]] (`alst_export.py`, full export or `--items`; at SentTime, on the timelines'
  clock). `InterruptReactionPattern` (static ctor 0x4F74AF4) has one pattern, 0 = trigger `Welcome` at speed 1
  over 15 frames. `AudienceAnimationInterpreter` (0x4F74708 …) makes it replace the timeline's clip until 2 s
  after SentTime; a command arriving during an interrupt is ignored, and the timeline's clip counts as new again
  afterwards. The operators send one every ~2 s through most MCs (271–925 per concert), which is why the archive's
  MC crowd holds its penlights up while the timelines only say `Wait`. The MRS recordings have them too, from
  2024-07-31 on, as `ReceiveAudienceReaction(byte[1] PatternId)` in record type 10 (`mrs_export.py`, or
  `--reactions-only` on an existing index): 7–720 per concert in the seven since then, none before. Those lives
  have no timeline bundles, so the viewer lets the reactions interrupt a stand-in clip (`STAND_IN_CLIP`: the MC
  timelines' Wait over 90 frames) in any segment they fall in.
- **Checked** against the archive with `compare_archive.py`: 竜胆祭 (songs) and Bloom Garden Party's MCs match
  (crowd placement, raised penlights), and 蓮華祭's MC (MRS reactions). Not ported: look-at (off in every hall),
  and what the missing timelines did with the crowd in lives without audience tracks (they keep the controller's
  default `Wait` between reactions). The crowd's three shaders (`AudienceBody`, `_Cutout`, `AudiencePenlight*`) are
  opaque in the game (Blend One Zero, ZWrite On, read from the bundles' pass state 2026-12-15) and write the
  texture's alpha, which the game's opaque screen never shows; the body atlas's alpha is 0 on about 16% of its
  texels (the same 1024² atlas in all 8 venues' body material; the own atlases of 30 and 36, above, have 5–8%). three.js (r170, still in r187) asks for an alpha canvas whatever its `alpha`
  option says, so those parts of the bodies let the page show through (white in captures; 55,465 see-through
  pixels in a 1280×720 frame of the arena). The game never sees it, though: its Fes view renders into
  `B10G11R11_UFloatPack32` (the bloom notes above), a format with no alpha, so the alpha is dropped and blending that reads
  the destination alpha gets 1. The viewer's frame has none either: `LiveStage` makes its WebGL context with
  `alpha: false`, and the bloom renders the scene into `R11F_G11F_B10F` (the same format) where the driver can
  with the same MSAA. Elsewhere it stays RGBA16F, which keeps the alpha: still opaque on the canvas, but blending
  that reads the destination alpha sees the shaders' values there (2026-12-15; #26 had the shaders write 1, #30
  replaced it). The body shader's per-seat atlas cell (`_TextureIndicesBuffer`, Range(0, 16))
  divides the UVs by `_GridSize`, which every venue's material leaves at (1, 1) and no code sets, so the cell
  offsets are whole numbers and change nothing.

## Otaku mode: the player at the front row (`src/live/player/`, beta only)

The choreo viewer's player character ("otaku mode", the Player (otaku mode) checkbox / O key, off on each visit) is a
side quest in the beta lane (`docs/beta.md`) since 2026-12-19, not on `main`. It's ported from
idol-live-house-simulator.ai.studio by @sofran_YR15 ([announcement](https://x.com/sofran_YR15/status/2130621981020295626);
credited under Inspiration in `src/credits.ts` and in the player's help panel). Its source isn't published: the
host serves only the Vite `dist/` (no source map; `package.json`: React 19, three 0.187, Tailwind). The player is built from three.js
primitives in code, so "its model" means its builder functions, not a file.
- **Local mirror** (was in `/tmp/idol-live-house/` on 2026-12-11; keep a new one in the main checkout's
  `.inspect-tmp/idol-live-house/`, since macOS empties `/tmp`): `index.html`, `assets/index-AxFp6_Mg.js` (+ `.css`),
  `package.json`, and `index.pretty.js` (the bundle through `node_modules/.bin/esbuild --loader=js` with
  `\uXXXX` decoded). Refetch a missing file with one `curl -s --max-time 30 -A "Mozilla/5.0 Chrome/158"`.
  Grep `index.pretty.js` first and read line ranges: it's 23,000 lines, mostly three.js.
- **Module map** (minified names, `index.pretty.js` lines): `ne` colours and `I` venue constants (8183),
  `le` the HUD (8194–8251), `gd` the Web Audio SFX (21970–22071), `wd` the 光害 fan (22170), `Td` blob
  shadow (22193), `Od` the otaku rig (22266), `kd` first-person arms (22323), `Vd` the engine (22455–22943:
  key handlers, `startJump`…`toggleSubAction`, `updatePlayer` with the pose table at 22702, `updateCamera`
  at 22887). Port: `rig.ts` (`Od`/`kd`/`wd`/`Td`), `state.ts` (the engine's state machine and pose, no
  three.js: `scripts/check_live_player.mjs` steps it headlessly against the site's jump heights, 跳びポ arc,
  UO cycle and clap tempo), `player.ts` (pose onto the rig, penlight glow, camera), `placement.ts` (front
  row from rays down the venue's centre line; ceiling for 跳びポ), `sfx.ts`, `PlayerHud.tsx`.
- **Keys** stay off the viewer's playback ones (Space, ← →, R): jump is J (the site's Space), the arms Q / E
  (its J / L), roll X; the site's C H A B P U T V (and K for 光害) take the viewer's keys while the player is
  on. On a phone (outside full screen) the controls sit under the stage's box (`PlayerHud part="controls"`; the
  phone's transport is drawn over the stage's bottom), since over the stage they covered all of it. The beach
  (stage 36) stands behind its rope barrier (`OVERRIDES`).
- **Unreachable on the site**: its 光害 (`kougai`) play mode (the port makes it a toggle, K), the BGM
  sequencer and mute toggle (silent), crowd bump reactions and NPC jumps (the player is pinned in place),
  walking around (despite its description).

## Up next at a live's end (`src/live/LiveViewer.tsx`)

In a live's last 20 s: the live's next part where it was held in several (live_index.json `slots`: "Up next 第2部"), and,
since 2026-12-20, the story part that came right after the live when it's a Fes×LIVE in the story's timeline (its part
thumbnail; 103期10月度 第1部 → ED1, 第2部 → ED2). Over the picture beside the sidebar and in full screen, else the sidebar's
first rows under it. The story's rule and what's left out: `docs/story-reader.md`, "The Fes×LIVEs in the timeline, and Up
next".

## Live archive list (`Tecotec.SchoolConnectArchiveList*`, `src/live/LiveBrowser.tsx`)

The choreo viewer's live browser (`live.html` without `?live=`, or its header's Archive button)
copies the game's archive tab. RVAs are **5.1.0** (`data-inspect/client-dump-5.1.0/`):
- `SchoolIdolMeetUI` (スクールアイドルコネクト) tabs → screens (`OnTabChanged` 0x40B5BF4, jump table at
  0x1b02180): 0 MyPage, 1 SeasonList, 2 **ArchiveList**, 3 WithStationList, 4 MusicVideoList,
  5 RankingList.
- `SchoolConnectArchiveListView`: a `LoopListView2` whose row 0 is `archiveHeaderNode` (filter, sort,
  order toggle; `RowCount` 0x406CE58 = rows + 1), then `LiveArchiveRowItem`s of two `LiveArchiveItem`s.
  `get_archive_list` pages 16 at a time (`ArchiveLimitCount`); a cell click goes straight to
  `LiveSceneHelper.OutGameToLiveAsync` (`EnterToLiveScene` 0x406E184).
- Cell (`LiveArchiveItem.UpdateVisual` 0x406B454, model ctor 0x406BB50, built in `AddRowItems`
  0x406C248 from `LiveInfo`): thumbnail (`thumbnail_image_url`, 480×270 JPEGs with the date drawn in;
  `SetRecordDay` 0x406B85C sets the day text to "" even though it's given `LiveEndTime`), name
  (`TextAutoScroll`: ctor defaults wait 3 s, scroll 10 s, gap 50), playing time
  (`SchoolText.ToTimeSpanString` 0x441A0BC: `hh\:mm\:ss` from an hour, else `mm\:ss`), With Star
  icons (`SetWithStar`: icon i on when i < the player's `earned_star_count`) and the アフター icon
  (`GetAfterType` 0x406BCFC: None for Fes×LIVE, `live_type` 1; else None without an AFTER, CanWatchAfter
  or CanNotWatchAfter by the player's admission).
- The two アフター filter rows are `FilterAfterExist` (an AFTER or not: `has_extra`) and
  `FilterAfterAdmission` (the player's own admission). The browser has the first only (`hasAfter`).
- `ArchiveFilterPopup`: live type (指定なし / With×MEETS / Fes×LIVE), the two アフター rows (only
  interactable for With×MEETS, `UpdateAfterFilterInteractables` 0x4066D10) and per character
  指定なし / 出演 / 非出演 (`FilterCharacterCasting`); `ArchiveSortPopup`: the response's
  `sortable_fields` (日付順 = `live_start_time`, With Starの数 = `star_count`) plus an asc/desc toggle.
  Defaults: `live_start_time`, descending (`SaveDataStorage` ctor 0x3F37A18; the HAR captures'
  requests agree). Filter state persists (`SaveStorageFilteringState`).
- The UI isn't in the asset bundles (`ios_index.jsonl`) or the resource catalog
  (`mega-metadata/R2606002_ios.zip` `manifest.sqlite`); it ships in the APK's `data.unity3d` (no type
  trees on the script MonoBehaviours: walk the GameObject/Transform tree and read PPtrs and strings
  from the raw data). The screen is scene `level28` (`Canvas/SafeArea/SchoolIdolMeetUI`, tabs
  MYPAGE / ARCHIVES / With×STATION / MUSIC VIDEO / RANKING), its sprites (`ui_idolmeet_tab_icon_*`,
  `gauge_on/off` stars) in `sharedassets28`; `ArchiveFilterPopup` / `ArchiveSortPopup` are prefabs in
  `resources.assets`, drawn with procedural rounded rects and gradients rather than sprites. Read the
  colours from the raw Graphic data (`m_Color` right after `m_Material`; `GradientColor` = 4 colours):
  every gradient runs #65defc → #938aff (filter button while a filter is set, popup header with
  `title_deco_01`'s white diamonds, OK, the radio buttons' 25 px dot inside a #e7e9ea ring), section
  labels are #73a1ff pills, text #5e6c75 on a white card (r 40). Member rows are text only. The
  browser keeps its dark theme but uses that gradient, pills and radio style; its data rows (3D viewer,
  motion, video: 指定なし / あり / なし) are its own.
- **Fes×LIVE and With×MEETS share the ARCHIVES tab**, mixed, and a cell has no type marker. The only
  split is the popup's `LiveTypeFilterItem` "LIVE種類": 指定なし / With×MEETS / Fes×LIVE, in that order.
  The browser's All / With×MEETS / Fes×LIVE tabs above the list are the viewer's own, setting the same
  value (with 29 concerts among 369 streams, the popup alone buried them).

`scripts/build_live_index.py` writes `public/data/live_index.json` (committed) from the archive list
(`.inspect-tmp/llll-alfa/chocoie/archive.json`), the archive details (characters, venue) and the
exported lives in the bucket (matched by `index.json` `liveStart` = `live_start_time`), and converts
the thumbnails (MEGA `Assets/llll-assets-feslive.7z` and `llll-assets-with_meets.7z`: all but 2 of
the 369 With×MEETS ones, plus 4 `cover_image`s; the asset server no longer serves them) to
`live/thumbnails/<uuid>.webp`. Re-run it after exporting a live; archives without an export are listed
locked.

**One Fes×LIVE, several lives** (`slots` in `live_index.json`). Three concerts were held as two lives
the same evening, each with its own archive, recording and video and no id linking them: 2024-10-28
(AUTUMN LINKED CARNIVAL / ～地区予選エントリー～) and 2025-01-26 (決勝大会プレーオフ / エキシビション), whose
descriptions open "今回のFes×LIVEは2枠ありますが、どちらに参加いただいても1つのFes×LIVEプライズを…", and
103期10月度 (第1部 / 第2部, by name). The game lists them as separate cells, and so does the browser; the
viewer lists a live's parts in the sidebar and offers the next part over the stage in a part's last 20 s
(under the picture on phones), as the プレーオフ's own end card sent viewers on ("この後、… Exhibition
開演！ ※Fes×LIVEロビーへ移動し、開場をお待ちください。").

## Front page clips (`render_home_clips.mjs`, `build_home_clips.py`)

The front page plays short silent clips of the viewer itself, at moments picked by hand in
`scripts/home_clips/moments.json` (`{id, live, t, dur, view?, quote?}`; `quote` = `[start, end]`, the subtitle
cues of a With×MEETS that start in it). They are renders of the game's own data, like the viewer, not the archive
video (which the site doesn't serve). Before a Fes×LIVE moment goes in, `compare_archive.py` should show the viewer
already matching the broadcast there. With×MEETS subtitles are machine-made (speakers can be wrong: 徒町小鈴生誕祭
credits Izumi with 「徒町小鈴です！」 at 54 s), so a quote is checked against the stream before it's used.

- `node scripts/render_home_clips.mjs --site <url>` opens `live.html?live=…&stage=1&view=…&t=…` per moment in
  headless Chrome (`scripts/headless_live.mjs`, shared with `live_capture.mjs`) and renders it through
  `window.__liveExport`: the Export dialog's offline render (`videoExport.ts`), H.264 at 1280×720 (720×1280 for
  a With×MEETS streamed upright, `index.json` `portrait`; 銀子生誕祭 2025-10-20, for one, was landscape). ffmpeg then scales it to 960×540
  (540×960) at x264 CRF 32 with `+faststart`, and cwebp writes the first frame as the poster. 2026-12-16: about
  10 s a clip on the M5 Max; a lit Bloom Garden Party shot is 1.85 MB at CRF 27 and 0.97 MB at CRF 32.
  `--site` needs a build with `__liveExport` (a dev server of this code).
- `stage=1` matters: a fresh browser profile starts with the venue off (it's a download of its own), and the
  stage turns it on from an effect after it exists, so until then `stageReady` reads true; `openLiveAt` waits for
  `showStage` when the link asks for the venue.
- Rendering from the local store: some files there are still gzip-encoded as the bucket stores them (gcloud
  saved them as-is; e.g. `live/stage/3d_stage_39.glb` began `1f 8b` on 2026-12-16), and a plain static server
  sends those bytes raw, so the venue's GLB fails to parse and the viewer draws the members on black. Serve
  the store with `Content-Encoding: gzip` for such files (or through the signer).
- `uv run scripts/build_home_clips.py` writes `public/data/home_clips.json`: per moment the archive's name and
  start, the song playing (its timeline's titles), the members on stage (their `visibility` tracks), the live's
  setlist and length (for the page's setlist ribbon) and the quote's cues. It reads each live's files from the
  bucket (`--local`: the local store).
- The clips go to `live/clips/` (docs/asset-server.md), under the signer's existing `live/` prefix.
- Only the hand-picked moments get clips. A clip per With×MEETS (128 more, with a line per stream chosen by a lip
  test) was tried on 2026-12-17 and dropped the same day: pre-rendered clips go stale whenever a costume or a room is
  re-exported, so the front page's anniversary spot shows the archive thumbnail instead.

## Cast editor: any costume or character for a member (`src/live/wardrobe.ts`, `CastEditor.tsx`)

Each Members row has a member menu (draw her slot as another character) and a costume picker (a modal
of thumbnails, plus whose recorded motion drives the slot; `CostumePickerDialog` is shared with the story reader's cast
editor since 2026-12-17, docs/story-reader.md "Cast editor"). On a phone on its side (under 520 px tall in landscape, `sideways:`)
the picker keeps the desktop's preview-beside-grid layout inside the safe area, the characters in one scrolling row and
every button 44 px (#209; checked at 844×390, 932×430 and 667×375 with iPhone insets). `LiveStage.setCast` applies them; the URL
carries them in one compact `?cast=` (`wardrobe.ts` has the codec: a token per member in index.json order,
e.g. `319g1` = series 3019, Ginko, variant 01; `@e` = Sayaka's motion; 11 swaps fit in ~65 characters), so
Share links keep the cast. Hidden members ride along in `?hide=` (their letters, `?hide=f` = Rurino;
`parseHidden` / `writeHidden`): a link with it overrides the live's saved Show/hide choice for that visit
(the saved one stays stored until the visitor toggles a member), and the address bar then follows the
toggles. `?stage=1` / `?stage=0` (the 3D venue switched on or off by hand, T or the checkbox; without it the
venue follows the visitor's quality, as it does on the sharer's side) and `?view=` (`back`/`left`/`right`/`top`,
`onair`, `arena`, `stand`; front is the default; left out while following a member or on the fan cam) set that
visit's choice, so a link opens the way it was filmed; preview-clip links keep all four (the share request
takes `stage` / `view` from the viewer's state; the signer's `clipUrl`). A cast costume that can't load falls
back to the recorded one. What makes it
work, and the traps:
- **Any avatar takes any recording.** Every live costume's avatar has the same humanoid bones and the
  same 16/26 sub-bone order (checked across characters), so the muscles drive any costume. A cast
  costume replaces every recorded period (`Member.worn`, keeping each period's spawn root), so every
  `costumeEntryAt` caller (loading, lowMemory sweep, shadows) follows it.
- **Placement:** height scales by the worn avatar's humanScale (feet on the floor), ground position by
  the recorded costume's, so a taller body keeps the recorded formation instead of spreading ~11%.
  Another character's body keeps its own helper-bone offsets (only the packet's rotations apply).
- **Expressions don't carry over by index**: each character has her own ExpressionSettings list (Kaho
  20, Kozue 31, Hime 25 with `-02` keys, Kaho's `laught` typo), so `expressionRemap` maps the source's
  indices onto the worn face by key, label, key words, then the normal face. A disabled slot maps as the
  face her own rig draws for it (`face.ts` `RETIRED_SLOTS`); FaceRig looks slots up by `index`.
- **Slot reassign** (`source`): the source's muscles, rotation, face, lips and props, at the slot's own
  ground position (its position track).
- **Head & hair** (`head`, the picker's second tab; token `+<code>`, e.g. `309k1+301d1` = Ceras's
  training wear with Kaho's head): a viewer composite with no game equivalent (the game only swaps whole
  costumes). The rig key is `outfit+head` (`rigKey` / `outfitOf` / `faceOf`). `CostumeKit.graftHead`
  drops the outfit's `3d_face_*` subtree and hair meshes (material slot category 1 or `Hair*`), then
  moves the donor's face rig and `Hair_*` meshes in. Only bones the recording drives (the avatar's
  humanoid nodes and sub-bones) map to the outfit's by prefix swap; every other bone the hair is
  weighted to stays the donor's, re-parented under its nearest driven ancestor at its rest offset from
  it. Don't map hair bones by name: `SP_BackHair_01` exists on Kaho and Ginko at different offsets and
  parents. The hair skins are rebuilt with the donor's bind inverses, the rest of the donor is freed
  (`freeParts`), and a head that fails to load or graft leaves the outfit with its own. The
  FaceBonesCopier pairs are the donor's face bones with the outfit's body bones. Placement and
  humanScale follow the outfit body; the face JSON and expression remap follow the head
  (`Rig.faceCostume`). Anything baked into the outfit's `Cos` mesh (hats, hair ornaments modelled on the
  costume) stays, and nothing of the donor's `Cos` comes along. The scene-graph part is
  `src/engine/headGraft.ts` since 2026-12-18 (#198), shared with the story reader (docs/story-reader.md "Cast
  editor"); LiveStage keeps the looks and avatar-track slots.
  - **The face rig takes the outfit body's neck and head lengths** (since 2026-12-18). The copier turns the face
    rig's neck and head as the body's but left their offsets the donor's, so the face sat on the donor's neck
    while the hair hung from the outfit's head: measured face-to-body head gaps of 2.8 mm (Kozue's head on
    Kaho's uniform) to 14.7 mm (Ginko's head on Ceras's uniform), where the bangs covered Ginko's brows. With the
    outfit body's offsets the gap is 0 and face and hair sit as on the donor.
  - **The donor's hair cloth** (since 2026-12-18): before, the rig built only the outfit's cloth, so its own
    (dropped) hair bones were simulated and the grafted hair hung stiff. `HeadGraft.cloth` builds the outfit's
    cloth without the parts on bones only its dropped hair was weighted to, plus the donor's parts on the hair it
    brought (MagicaCloth bone cloths by their roots, UTJ springs by bone; no costume has a mesh cloth on its hair),
    with only the colliders those use. The donor's cloth nodes and colliders that aren't on the hair (the
    `Extension_MagicaCloth_*` nodes under the hips, head and shoulder colliders) are grafted onto the outfit at
    their rest offsets from the nearest driven bone, like the hair; the file's paths resolve against the donor as
    loaded (`buildCostumePathResolver` before anything moves), so names both costumes share don't collide.
  - **The head's material slots go with its meshes** (since 2026-12-19), matched by the materials they hold. The
    Eye renderer has two materials (highlight, iris), so it loads as primitives `Eye_1`/`Eye_2` under the slot's
    node `Eye`, and matching by mesh name kept the outfit's eye slots and left the head's out: the timelines'
    avatar tracks lit the dropped eyes, and the grafted eyes drew under a white key light at intensity 1 inside a
    blue-lit face (アイシイ at Bloom Garden Party 1480 s: `_KeyLightColor` (0.46, 0.81, 1), `_OverrideMainLightColor` 1, the
    highlight's `_MainLightIntensity` 1.8 never arrived). Ceras's blue eyes read yellow-green and pink on Tsuzuri's
    outfit. With the slots matched, the grafted eyes' uniforms equal those of the head's own costume in the same slot.
  - **She stands at the head's height** (since 2026-12-19, user's ask). Before, a grafted head rode on the outfit
    owner's body: Ceras's head (humanScale 0.870) on Tsuzuri's outfit (0.978) stood 12% too tall, Hiromi's (0.975)
    on Sayaka's (0.900) 8% too short. With s = head ÷ outfit humanScale (`bodyScale`, `graftBodyScale`), `buildModel`
    runs `scaleGraftedBody` (`src/engine/headGraft.ts`, shared with the story reader since 2026-12-20: story-reader.md
    "Cast editor"), which scales the outfit's hips bone by s (the hips are placed in the root's space, so the recorded positions don't move), the
    body's Head bone and each grafted hair run hung from another scaled bone (`HeadGraft.hairTops`) back by the
    inverse (head and hair at their own size), and the face rig's neck and head offsets by s (the copier puts the face
    rig at UpperChest at its own scale, so the face meets the scaled neck). Each scaled node carries the factor in
    `userData.bodyScale`. `loadRig` poses the rig with a solver on `scaleBody(av, s)` (rest offsets below the hips
    times s, those under the Head as they are, humanScale times s, kept in `humanScales` under the worn key), so the
    pose, centre of mass, `boneWorld` (the timeline cameras' Target, aimed lights) and `jointBox` match the drawn body;
    a head that doesn't graft leaves body and solver unscaled. MagicaCloth runs each cloth at the product of the
    `bodyScale` tags above its chain's root (a mesh cloth's host): 1 for every other costume, whose thumbnails stay
    byte-identical (reading the bones' world scales instead nudged every costume's cloth: native skeletons carry
    non-unit scales). UTJ springs need nothing (their lengths are measured on the built model). BGP 1425 s, head bone
    heights, solver and drawn body alike: Ceras 1.296 m (her own body 1.308 m, unscaled 1.457 m), Hiromi 1.473 m (own
    1.459 m, unscaled 1.359 m): the rest is the outfit body's build. The broadcast's fixed shots were framed for the
    original performer, so a shorter one sits lower in them. Since 2026-12-20 `scaleGraftedBody` also scales the hips'
    rest position (applyPose sets it every frame) and measures the rest hips height again, which the picker's preview
    retargets its story pose by (`restHipsHeight`, now in `src/engine/hipsHeight.ts`; `retargetMotionClips`); before, the
    preview's hips stayed at the outfit's height over legs scaled by s, by the arithmetic 10 cm off the floor for Ceras
    on Tsuzuri's outfit (0.90 m × 0.11; not looked at in the picker). The story reader's stage, which retargets the same
    way, measured the scaled body's ankles on the floor.
  - **A grafted head's hair cloth misses the game's proxy topology** (found 2026-12-19, on `main` since #198, scaled or
    not): the donor's `Extension_MagicaCloth_*` node is carried under the outfit's hips at its rest offset from the
    donor's, so its proxy vertices land centimetres from the hair bones, which hang from the outfit's head (Ceras's
    head on Tsuzuri's outfit: BackHairLR 0/8, FrontHair 0/6, BackHairC 0/4 matched) and the cloth takes the
    fallback topology. Follow-up #282.
- **Catalog:** `scripts/build_live_costume_catalog.py` → `public/data/live_costumes.json` (committed):
  every costume model in masterdata (`costumemodels.tsv`, 473), which the viewer can load, where each was
  worn, plus `EXTRA_COSTUMES`: story costumes the table omits. Those are the 106th term's winter uniforms,
  filed under NPC ids (`3d_costume_1001901201` Maika = 9012, `1001901301` Aoi = 9013; masterdata characters
  1054/1055). They joined after the last recorded live, so they appear only as cast picks (`CAST_NAMES_EN`,
  `?cast=` letters `l`/`m`). The game's `charasymbol` atlas has symbols for the 11 members only (and a
  `mob` one), so `live/icons/icon_charasymbol_9012/9013.png` are made
  from the official site's member icons (`lovelive-anime.jp/hasunosora/shared/img/member/12_icon.png`, 13;
  fetched with the site as Referer, else 403) in the game's style: the white symbol at 0.95 scale on an 80 px
  disk of the icon's colour, which reproduces Izumi's game symbol from the site's 11. Those colours (Maika
  `#ff9300`, Aoi `#cfed7d`) are their member colours; the site's Izumi is exactly 1051's. Their prefabs carry every component a member's does (ExpressionSettings, SubBoneReference, the
  same sub-bone order). Since 2026-12-19 two story characters are picks too (`?cast=` letters `n`/`o`): Sachi (NPC
  9007, masterdata character 1011 Ogami Sachi, colour `#77805e`; six costumes: winter and summer uniforms, gym
  clothes, school coat, uniform without armband, autumn casual) and Hiromi (9011, a sub-character only, no colour:
  the grey fallbacks; one costume, spring casual). `costumemodels.tsv` lists their costumes, so they need no
  `EXTRA_COSTUMES` row, only what makes them loadable: avatars (`export_live_avatar.py`), cloth (Hiromi's
  MagicaCloth through Unity and the topology probe, Sachi's UTJ springs from the prefabs), and faces. Their prefabs
  have no ExpressionSettings and the bundles no expression controller for them, so `scripts/compose_live_face.py`
  makes the face JSON from their story EmotionData (docs/data-not-from-the-dump.md). No charasymbol: their badges
  are plain circles. Labels are the masterdata series names ("Live costume 01"), except live costumes: nothing in
  the data gives a costume its own title or song, so the user named each live costume's song (2026-12-25, #549;
  `SERIES_SONG`, per unit where the units have their own designs, and Live costume 27 after its event, Fes×ReC：LIVE
  ～Road to Bloom～, shown as "Road to Bloom"), and the label is the song with its Japanese title and the series
  under it (`src/live/costumeTitle.ts`, not `wardrobe.ts`: that's a thumbnail input). They were matched with each
  song's trained card art (a song's cards show its costume), not with the songs a live shows them in: a recording
  keeps a costume on for a whole block, so unit costumes appear in other songs (docs/data-not-from-the-dump.md). Re-run after exporting costumes, lives or thumbnails.
- **Thumbnails** (`live/costume-thumb/<id>.webp`, their own folder so they don't re-version the
  costume folders): rendered by the viewer itself, `scripts/costume_thumbs_driver.js` in the page
  (each costume on one slot at a standing MC moment, fes-20251031 t=900, venue off) POSTing to
  `scripts/costume_thumbs_receiver.py`; `scripts/render_costume_thumbs.mjs --site <dev server> --ids …` runs the
  driver in headless Chrome (all 467 in 17 minutes on 2026-12-18 against a local dev server serving the local
  store, `VITE_ASSET_BASE_URL` unset; renders are byte-identical run to run). Upload with
  `uv run scripts/upload_assets.py live/costume-thumb` (unchanged files aren't sent again). The driver hides the foot shadow (a dark blob without the floor), pins the Game quality
  step (so the page's automatic quality or data saver can't change them) and plays the 2 s before t so the cloth has
  settled (update(t) alone steps it by 0 s: unsimulated, long sleeves sticking out behind her).
  They're pictures of the viewer at the time. The 467 were rendered 2026-12-09 to 12-11; `3d_costume_3018102201`
  again on 2026-12-15 after the hips fix above (it showed her 0.85 m up, #52). On 2026-12-18 (#148) a re-render of all
  467 differed visibly from 34 (`scripts/diff_costume_thumbs.py`'s thresholds below): capes, drapes and sleeves
  hanging elsewhere (the old pictures predate the MagicaCloth port of 2026-12-14), `2007102201`'s overskirt opaque
  instead of see-through. The other 433 differ only below the thresholds (a slight smile and lighter face shading at
  900 s, the figure half a pixel lower, hems a pixel or two over), so they count as matching. The 34 were uploaded on 2026-12-18 (the
  old ones are in the bucket's `tools/backups/live/costume-thumb-2026-12-18-before-issue148/`). On 2026-12-26 (#428's
  Unity Slerp in `subBoneController.ts`, and #274: `render_costume_thumbs.mjs` on `headless_live.mjs`'s `launchChrome()`,
  so the heavy-browser lock and a DevTools pipe) all 474 were re-rendered (about 8 minutes once the lock came round) and
  none changed: mean difference 2.3/255 (max 5.6), redrawn at most 1.8% (in patches 0.38%), the outline a pixel over and
  a hem or two, so nothing was uploaded. The helper-bone change can't show here anyway: fes-20251031 carries the game's
  own helper values, which the viewer applies instead of solving them. `launchChrome()` then moved to its own
  `scripts/headless_chrome.mjs` (re-exported by `headless_live.mjs`), so editing `openLiveAt`'s waits doesn't flag the
  thumbnails while Chrome's start does. That move, and picking Slerp's branch in float32, were recorded on the same
  comparison without another re-render: neither can change a picture.
- **Keeping thumbnails current** (#148): `scripts/check_costume_thumbs.mjs` runs in CI. It can't render (no GPU),
  so it checks the inputs instead: `data_cache/costume_thumbs.json` records each picture's MD5 and, for the
  pictures that matched a re-render, the inputs they were checked with: a hash of each code file a thumbnail is
  drawn by (`LiveStage.ts` and the modules it imports, followed automatically so a new import counts, minus a
  listed set that can't reach a thumbnail: the venue, camera modes, the stand-ins; plus the driver, its runner and
  three's version; `--files` lists them) and the asset folders it reads (`src/assetVersions.ts`: the costume's
  `3d/costume/<id>/`, `live/cloth`, `live/face`, the hand item and fes-20251031's top folder and motion, lip and
  sub chunks). CI fails when a PR changes an input of a checked picture, and when the recorded MD5s aren't the
  bucket's (it recomputes `live/costume-thumb`'s version from them, as `update_asset_versions.py` does). Pictures
  known to differ from a re-render but not uploaded yet only warn. On PRs to `beta` (since 2026-12-30) the code and
  asset inputs are compared with the PR's base instead of the record (`--against <base checkout>`; the bucket check is
  the same): the record is of main's code, and beta's slices change the live stage (campus port track C: `LiveStage.ts`,
  a new `liveCast.ts`, #772; its 474 re-renders matched the bucket's but weren't recorded, #774), so every PR to `beta`
  failed it whatever it changed (61 of the 70 failed CI runs from 12-28 to 12-30 failed at this step). When it fails:
  1. Re-render into a folder of your own, not the store: `uv run scripts/costume_thumbs_receiver.py --out <dir>`,
     a dev server on the local store, `node scripts/render_costume_thumbs.mjs --site <dev server>` (all of them
     for a code change, `--ids` for costumes re-exported).
  2. `uv run --with pillow --with numpy python -I scripts/diff_costume_thumbs.py --new <dir> --out <report dir>`:
     what changed and a before/after sheet. A pixel counts as redrawn when nothing within 1 px of it in the other
     picture is within 48/255; changed means more than 0.4% of the picture redrawn in patches (redrawn pixels whose
     3×3 neighbours are too) or 2% at all, set by eye on the 2026-12-18 re-render: above it a cape, a drape or a coat
     hem visibly hangs elsewhere; below it a hair strand or a hem a few pixels over, seen only side by side.
  3. `node scripts/check_costume_thumbs.mjs --record <report dir>/report.json`: the ones that matched are recorded
     with today's inputs, the changed ones as stale (CI warns about them).
  4. Upload the changed ones (bucket write: ask first), regenerate `src/assetVersions.ts`, copy them into the store,
     and record again: the uploaded pictures then count as checked.
  Each picture is keyed on whole folders: re-uploading every cloth JSON (a new `live/cloth` version) flags all 467,
  and so does any new file in `live/fes-20251031/` (karaoke, effects). A folder whose version changed with the same content may have its recorded
  version updated by hand, once that's shown: on 2026-12-20 the chunks were re-uploaded gzip-encoded (#302) and fes-20251031's
  motion, lip and sub versions were updated after their recorded versions were recomputed from the raw chunks' MD5s, which
  matched the store's files, and the new objects checked to be those files gzipped (`gzip_live_chunks.py`). Likewise a folder that
  changed only in files a thumbnail never reads: on 2026-12-21 fes-20251031's `dmx.json`, `renderers.json` and `screens.json` were
  rewritten to the venue textures' WebP names, and thumbnails draw without the venue (`stage=0`, `setStage(false)`; those three
  load only once a venue is in, LiveStage.ts), so `live/fes-20251031`'s recorded version was updated. Again on
  2026-12-28 (#727): its new `camera.json` and the index's added `camera` / `cameras` (nothing else in it changed) feed
  only On air, which the driver never turns on, and the front view of a With×MEETS room with its venue shown. Likewise code that can't change a picture: on 2026-12-21 (#369) `deferredMip0.ts` gained a function only the story reader calls and `gamePropMaterial.ts` an argument the live viewer never passes; four thumbnails re-rendered with them matched the bucket's (0 changed), and the two files' recorded hashes were updated. Likewise on 2026-12-28 (#690): `deferredMip0.ts` stopped counting the download worker's own 404 for a costume's top levels as missing (a header only downloaded pages' responses carry), importing that header from `src/downloads/format.ts`; four re-rendered (Kaho, Kozue, Hime, Ceras costumes) matched the bucket's (0 changed), and the hashes were updated, with `format.ts` added. On 2026-12-31 (#1026) `deferredMip0.ts`'s `loGlbUrls` left out the lo GLBs the bucket doesn't have (`assetPaths.ts` `notInBucket`, none of them a costume's); four re-rendered (Kaho, Kozue, Hime, Ceras costumes) matched the bucket's (0 changed), and its hash was updated. On 2026-12-22 (the manifest's 2026-12-23, UTC) three r170 → r187 (a new three version is an input) re-rendered all 474: 473 matched the bucket's; `3019104301` crossed the patch threshold (0.41%) on cloth settling half a pixel apart, which main's own re-render already shows below it (a 31-costume sample on main against the branch: 10 byte-identical, the rest at most 31/255 in speckles), so it was recorded stale, then uploaded at the user's word (#440; the old one is in the bucket's `tools/backups/live/costume-thumb-2026-12-22-before-440/`). On 2026-12-22 the switch-packet blinks and fades (`face.ts`, `LiveStage.ts`) left the thumbnails' face as it was: at fes-20251031 900 s Kaho holds slot 0 (next = last, since a switch at 787.9 s) with no blink under either rule; four re-rendered (Kaho, Kozue, Hime, Ceras costumes) matched the bucket's (0 changed), and `face.ts`'s and `LiveStage.ts`'s hashes were updated, with `faceTiming.ts` (the timing rules moved out of `face.ts`) added. On 2026-12-23 (#457) fes-20251031's re-exported
  `expressions.json` (repeated switch packets kept) gave `live/fes-20251031` a new version; at 900 s every member's newest
  packet is still 58 s or more earlier with the same expressions in both files (no blink, no fade), so the recorded
  version was updated. Later that day (#467) `faceTiming.ts` stopped fading and blinking on a switch at exactly 0 s;
  fes-20251031 (ALST) has none, so its recorded hash was updated. On 2026-12-23 (#458) a comment in `faceTiming.ts`: four
  re-rendered (Kozue, Kaho, Ginko, Hime costumes) matched the bucket's, and its hash was updated. On 2026-12-25 (#464,
  character viewer re-release) `cloth.ts`, `utjSpringBone.ts`, `headGraft.ts`, `sceneGraph.ts`, `seatedDrape.ts` and
  `costumeKit.ts` gained character-viewer-only options (`seatedDrape` and `share`, both off by default and never passed
  by `LiveStage`), so their recorded hashes were updated. On 2026-12-27 (#641, the MV player's release) `castLetters.ts`
  gained `characterOf` and the catalog loader moved from `wardrobe.ts` to `costumeCatalog.ts` (re-exported, the same
  code); four re-rendered (Kaho, Kozue, Hime, Ceras costumes) matched the bucket's (0 changed), and the three files'
  hashes were recorded. A change outside the hashed files that still
  reaches the picture (a new shader chunk imported only through a skipped module, say) isn't caught. On 2026-12-29 the MagicaCloth went to the WASM solver (`clothWasm.ts`, `cloth.ts`; `headless_chrome.mjs` gained `onEvent`): all 474 re-rendered with it matched the bucket's (0 changed) and were recorded. On 2026-12-30 (#913) `LiveStage.ts`'s `timedReady` and `needsUpdate` gained the on-air camera's
  files, which only On air reads: four re-rendered (`3d_costume_1001102101`, `2003103204`, `3013103308`, `3033105204`)
  matched the bucket's (0 changed), and its hash was updated. On 2026-12-31 (#938) the cloth solvers gained `rebase`,
  which nothing calls while drawing (`cloth.ts`, `clothWasm.ts`, `utjSpringBone.ts`, `headGraft.ts`; the WASM module
  gained `cloth_rebase`, and its output was otherwise bit-identical to the old one's over 110 swaying frames on 13
  MagicaCloth costumes). Four re-rendered (`3d_costume_1001102101`, `3021102106`, `3027104307`, `1005103209`) matched
  the bucket's (0 changed), and the four files' hashes were updated.
- **Preview** (`src/live/costumePreview.ts`), modelled on Project Sekai's costume screen as its code shows it.
  `ScreenLayerLiveCostumeSelect` and `UIParts3DCharacterViewer` were read from the 7.1.1 client's Il2Cpp dump
  (that build moved the metadata XOR key to `0x1F3223C`); the Hasu client
  has no such screen. A click previews, and Wear or a double-click applies. Sekai's behaviour, ported:
  - **One signature pose per character, looped.** Sekai has one `costume_setting` motion per character unit
    (masterdata gameCharacterUnit3dMotions). Ours are the poses a story scene lines the nine 102nd–104th term
    members up in (`mot_00_90170`–`90178`), from the standalone motion of the same `<name>汎用N` pose where
    there is one: the lineup's own @a is the whole 12 s scene, and Kosuzu's @l there has broken hips. Kaho's
    「片手をグッとする」 exists only in the lineup, so she starts in its @l. Izumi and Ceras use shared 立ち汎用
    poses. The map is `SIGNATURE`.
  - **Costume changes don't restart the pose.** `PlayMotionCore` (RVA `0x640A740`) with `forceUpdate: false`
    keeps a playing motion. The new costume comes in at the same moment of the pose, and the old one stays up
    until it's ready.
  - **A flat silhouette behind her, offset** (the viewer's `shadowTexture` / `shadowColor`): a second pass with
    an opaque `overrideMaterial` pre-mixed with the backdrop. Object-space binds skip materials without
    `uObjectToWorld` for this.
  - **Drag to turn; wheel or pinch to zoom** towards her face, between limits.
  - **One renderer.** `LiveStage.lendRenderer` moves the stage's canvas into the picker, and the stage stops
    drawing until release. A costume already on stage is cloned (`cloneRig`: shared geometry and textures; its
    own skeleton, materials and object-space binds, recorded per mesh by `bindObjectSpace`), so it needs no
    download or upload. Anything else is built by `CostumeKit.buildModel` like a stage rig.
  - **No cloth in the preview: hair and skirts at rest.** A clone takes the stage cloth's rest pose
    (`CostumeCloth.restPose`: bone cloths, UTJ springs, rotation constraints) and a cloth skirt's original
    geometry (`clothRestGeometry`), as a built model and the story reader's preview are. Before 2026-12-19 it kept
    the stage's last cloth step: a costume picked mid-dance stood with its strands and train flung out (PR #286).
  - **The grid has one tile per series**, its hairstyles (catalog `hair` = masterdata 髪型) in a balloon, like
    Sekai's colours. The hairstyle numbers are per character (Sayaka's usual is 09), so a tile is tagged only
    when its hairstyle isn't her most common one.

## Costume cloth (`export_live_cloth.py`, `src/engine/cloth.ts`)

Hair, ribbons and skirts move with each costume's own secondary physics (in the story reader too, `docs/story-reader.md`): UTJ SpringBone for 203 costumes, MagicaCloth 2
for 264 (`live/cloth/<costume>_cloth.json`, docs/asset-server.md). The MagicaCloth side is our own solver, written to
MagicaCloth's structure and parameter meanings (read from the MagicaCloth2 2.18.5 package in BundleProbe; none of its code
is copied: it's a paid asset and this repo is public) and checked against Unity running the game's own cloth.
Since 2026-12-29 it runs as WebAssembly: kekeer717's Rust port of this solver (`rust/cloth-wasm`, from their
Hasu-Web-Reader-Rust, the cloth part only), about 2.5× faster (`docs/choreo-viewer-performance.md`, "The cloth on
WASM"). `fetchCostumeClothJson` fetches it (113 KB gzipped) with a MagicaCloth costume's JSON and `createCostumeCloth`
builds the cloth on it once it's there (`src/engine/clothWasm.ts`); without WebAssembly, if the fetch fails, or with
`?cloth=ts` it builds the TS solver in `cloth.ts`, which stays the reference. A change to the solver goes into both:
the TS, then the Rust, each checked against Unity with `scripts/cloth_check.ts oracle` (`CLOTH_WASM=src/engine/clothWasm.wasm`
runs the WASM one; 2026-12-29, the four 50 Hz captures in `.inspect-tmp/cloth50/out50`: skirt vertices the same to
0.01 cm, SP bones 0.01–0.10 cm RMS from Unity against the TS solver's 0.01–0.14), and with each other in the viewer with
`scripts/cloth_ab.mjs frames` and `scripts/cloth_ab_compare.py` (a few edge pixels on hair and hems a frame). This Mac can't run cargo (Santa blocks rustup): CI's
"Cloth WASM" job builds `src/engine/clothWasm.wasm` from the source, uploads it as an artifact
(`gh run download <run> -n clothWasm.wasm -D src/engine`) and fails while the committed file isn't that build.
- **Structure** (`PbdParticleSystem.frame` / `step`): per frame, the share of the body's motion the cloth shouldn't feel is
  taken out (1 − world inertia, more past the move / rotation speed limits; `movementInertiaSmoothing`, 0.5 on every
  costume, means only the body's smoothed velocity is felt, which delays and softens the first swing). Then fixed 50 Hz
  steps (at most 5 a frame: the game's `Inspix.MagicaCloth.MagicaClothCalculate.SetSimulationSettings`, called from
  `StoryModelSpaceManager.Init` and `InLiveSettingChanger.SwitchToLiveSceneSetting`; MagicaCloth's own default, which
  the reader ran at until 2026-12-17, is 90 Hz and 3) interpolate the animated pose and the cloth's center (its fixed particles, turned like them),
  carry particles with the center by local / depth inertia, damp, add gravity and solve once each, in order: tether,
  distance, angle (restoration and limit, three passes down the chains), triangle bending, collision, distance, motion.
  Velocity comes from the constrained move; what's shown is the last step extrapolated to the frame time. The pose the
  costume was built in (before any motion) is the cloth's initial pose, which its center turns from and
  `gravityFalloff` compares against, as MagicaCloth takes the pose it built the cloth in; a frame with no time
  (`update(0)` after a small step back) carries the cloth rigidly with its center. After a reset, both the velocity
  and the share of the simulation shown ramp in over `stabilizationTime` (0.1 s), the velocity weighted twice per step
  as in MagicaCloth.
- **A rigid move of the world** (`CostumeCloth.rebase`, #938, 2026-12-31): the campus walk's seamless doorways move her
  into the next room's space between two frames, a turn about the vertical and a shift. `rebase(rot, move)` moves
  everything a cloth remembers in world space by the same motion, so it goes on as it was instead of starting from rest:
  in the TS solver, the WASM one (`cloth_rebase`; a module built before it resets) and the UTJ spring bones.
  `scripts/cloth_check.ts rebase` checks it on real costumes. All 24 of a sample (13 MagicaCloth, 11 UTJ) stay close to
  an unmoved copy for the first 5 frames: within 0.03° and 0.012 mm on the TS solver (float32 rounding 14 m out) and
  within 0.002° on the WASM one (doubles). Moved without a rebase, they're 28–62° and up to 21 cm off. On the TS solver,
  a contact later in the swing can turn that rounding into 3–5° (3 of the 24), as it does for a copy that stood there
  from the start.
- **Seeks and links** (`LiveStage.update`, #538): the cloth steps with the clock. A jump (over 0.25 s ahead, or back) or
  a drag of the play bar (scrub LOD, #167) resets it to the frame's animated pose: the game's reset state, which the game
  itself never shows, since it never seeks. In play the reset stays (the cloth settles as it plays on). Landing paused (a
  `t=` link, a seek or a drag's end while paused, a costume first drawn) runs it through the motion's 2 s before the
  landing (`PREROLL_S`), one 50 Hz step per pose (`CLOTH_STEP_S`), so the frame shows it as playing leaves it: Kaho
  `1001103101`'s back hair in wm-20250313 at 2034 s hangs behind her collar instead of through it (Unity, played in:
  0.04 cm RMS at 2034 s, above). The run waits for the motion chunk 2 s back, is spread over frames (at most 10 ms of it
  a frame) and is dropped when play starts, the time moves or a drag begins. The members this frame's camera sees run
  first, the biggest on screen first (since 2026-12-25, #555): the last frame drawn stays up only until they're done, and
  the rest run on over the next frames without drawing any (they aren't in the picture), each one left out of a frame
  drawn while her run is under way (she's posed at an earlier time then; turned to, she holds the frame too). The view
  doesn't move while the frame is held: an orbit then shows once it's drawn. A frame drawn outside it, a resize or a
  screenshot, finishes every run at once.
  A drag's end runs it once the drag has been still 200 ms. Its cost (2026-12-25, wm-20250313 at 2034 s, three members,
  300 steps, headless Chrome on this Mac): 0.19 s of work over 0.31 s at 1×; at a 4× CPU throttle (`live_perf.mjs`'s
  mid-range phone) 0.77 s over 1.2 s, about 2.6 ms a member a step, no frame over 16 ms. Members in view first (#555), fes-20260330 at 1615 s
  (three members, one in view, the camera data not loaded): the first frame drawn after 0.23 s and all settled after
  1.03 s at 4× (0.09 and 0.16 s at 1×). A wide shot of nine members still holds till all nine are done: about 3.5 s at
  4× by the 2.6 ms a member a step above (not measured). `clothSettling()` reads true meanwhile: `openLiveAt` waits for it
  as a late piece and `live_capture.mjs` before drawing. The costume thumbnails' driver draws every frame as playing, so
  its own 2 s run-up at 60 fps is unchanged.
- **Parameter scales that matter**: damping is applied at 20% per step and angle restoration at 20% per pass
  (`ClothSerializeData.GetClothParameters`, `AngleConstraint`); the tether stops compression past `tether.compression`
  and stretch past 3%; distance links average per particle, mass `1 + 5·(1 − depth)²` (fixed 50), horizontal links at half
  stiffness; collider pushes stay in the velocity, as in MagicaCloth (see below). Before these,
  damping was 5× too strong and the cloth hung dead after a move. The max distance and backstop (MotionConstraint) move a
  particle only by `motion.stiffness` of the way (under 1 on 682 of the 1,655 cloths that use either; 0.013 on Izumi's
  `3024105101` mantle) and 95% of that move is kept out of the velocity; ours applied it all and kept it in the velocity
  until 2026-12-23 (#136): Sayaka `3001103209`'s SP bones in `mot_00_01280` 1.49 → 0.44 cm RMS off Unity, `mot_00_20880`
  0.45 → 0.09, in 慌てる 0.29 → 0.14; Ceras `3024105201` seated 0.24 → 0.14.
- **Simulation power**: at a rate under its 90 Hz default MagicaCloth makes up for the longer steps
  (`TimeManager.FrameUpdate`, t = 90 / 50 = 1.8): damping × t^0.3, distance and triangle-bending stiffness × t^0.5,
  angle restoration × t^1.8, each clamped to 1. Checked against Unity running the game's cloth at 50 Hz
  (`ClothMotionOracleProbe` sets the game's timing; `HASU_ORACLE_HZ=90 HASU_ORACLE_STEPS=3` gives the old one), 2026-12-17:
  SP bones / skirt vertices, cm RMS (a bone-cloth skirt's vertices aren't comparable, below):

  | capture | `main` before (90 Hz) vs the game | now vs the game | before vs Unity at 90 Hz |
  |---|---|---|---|
  | `1002102201` seated (`mot_00_20911`) | 0.12 / 1.72 | 0.07 / 0.63 | 0.06 / 0.66 |
  | Hime `1002104301` seated | 0.44 / 0.87 | 0.03 / 0.47 | 0.03 / 0.89 |
  | Sayaka `3001103209` in 慌てる (`mot_00_06660`) | 1.22 / 0.56 | 0.29 / 0.09 | 0.19 / 0.16 |
  | Ceras `3024105201` in 慌てる | 0.48 | 0.11 | 0.08 |
  | Ceras `3024105201` seated | 0.98 | 0.24 | 0.62 |

  Getting there took more than the rate: at 50 Hz one 60 fps frame in six runs no step, and MagicaCloth then keeps
  every history at the last frame that stepped (`frameOldTime` = that frame's `frameUpdateTime`, the base pose, the
  center, each team's collider poses, still shifted with the world inertia; the inertia smoothing is measured only on
  stepping frames; time past the step cap comes off `time`). A bone cloth with no step yet after a reset still shows its
  base pose, which custom skinning moves off the bones' rest (Ceras's back skirt hung through the seat for that frame).
  Sayaka's hair is still 0.4 cm off in the action against 0.2 at 90 Hz.
- **Cost** (#116, 2026-12-17): 105-ep5-part2 line 1 has eight costumes on stage, ~2,500 particles. A headless bench
  (`cloth.update` on those eight costumes, 240 frames) went from 14 to 8.3 ms a frame at 60 fps and from 23 to 13.6 ms at
  30 fps, where the old 90 Hz ran 3 steps a frame and 50 Hz runs 1.67 (under 12.5 fps the game's cap of 5 runs more than
  the old cap of 3 did). Some of that keeps every particle bit for bit
  (checked by hashing every particle and skirt vertex each frame): the skirt's skin joints and weights, the distance
  links' rest lengths and the masses are read once rather than per link. Edge collisions test only colliders whose box
  meets the edge's (MagicaCloth's own AABB test). Off-screen costumes aren't skipped, as in the game: every cloth's
  camera culling is `AnimatorLinkage` (91 of 91 in 41 sampled costumes), which follows the nearest parent Animator, and
  `Inspix.AvatarSettings.Start` sets the body and face Animators to `AlwaysAnimate` (culling off), including the 9 of 24
  sampled bodies the prefab has at `CullUpdateTransforms`.
- **UTJ SpringBone oracle** (2026-12-21): the game's springs are `Unity.Animations.SpringBones` in assembly
  `com.unity.animations.springbone`, upstream UnityChanSpringBone release/1.2 (MIT) plus fields the 5.1.0 build adds
  (`springType`, `index`, `enabledJobSystem`, `jobColliders`, `PrioritizePhysics`, `explicitlyChild`; the job path is off on
  the costumes read). Its `UpdateDynamics` (0x4E24178) steps once a LateUpdate by 1/`simulationFrameRate`,
  `SatisfyConstraintsAndComputeRotation` (0x4E2202C) runs length limits, ground, collision, then angle limits unless
  `PrioritizePhysics`, and `ApplyAngleLimits` uses the negated pivot axes, all as upstream and our port. A local Unity
  copy (`.inspect-tmp/unity-bundles/BundleProbe-utjspring`, the package embedded with those fields, test
  `scripts/unity_cloth_export/UtjSpringOracleProbe.cs`) binds the game's prefabs (Megumi's School coat: 84 SpringBones, 31 colliders, 100 pivots, 5
  RotationConstraints) and plays a story motion: seated (`mot_00_20911`, 60 and 30 fps alike) the coat's front tips land
  within 1 cm of ours. The upstream source (MIT) lives in that local copy only, not in this repo.
- **The game's topology** (`proxy` in each cloth's JSON): `scripts/unity_cloth_export/ClothTopologyProbe.cs` dumps what
  MagicaCloth builds from the prebuilt data: proxy vertices, fixed / simulated, parents, depths (path length to the
  nearest fixed ancestor over the cloth's longest), roots, base lines, distance links and triangle-bending pairs.
  It takes many costumes per Unity process (bundles stay loaded between them; all 264 in three parallel runs), and
  `export_live_cloth.py --topology-dir` merges the dumps in. Three cloths get no proxy (MagicaCloth never builds them:
  a hairpin on `1001102113`, two fringe pieces on `2024102311`) and keep the `connectionMode` path below.
  MeshCloth simulates the proxy vertices (Izumi's `3001105101` skirt: 121, not the 213 painted selection points);
  BoneCloth matches them to bones by rest position (all within 2 mm; a skirt's `RC_*` root and the `SP_*_01` on top of
  it land on one particle, which their fixed one pins). Bending rests are negated: our space is Unity's
  with x negated, which flips every cross product, as MagicaCloth's negative-scale sign does.
- **Bones are written like MagicaCloth's** post-simulation line update: a simulated child takes its parent's rotation
  turned onto where it is, each bone turns towards its children by `rotationalInterpolation` (`rootRotation` at a fixed
  root), and simulated bones also get their position, so they sit on their particles. Fixed bones get only their
  rotation, as MagicaCloth writes fixed transforms' world rotation.
- **`connectionMode` is `RenderSetupData.BoneConnectionMode`** (5.1.0 dump.cs): 0 Line, 1 AutomaticMesh, 2
  SequentialLoopMesh, 3 SequentialNonLoopMesh (used where a cloth has no proxy block). AutomaticMesh orders the roots
  nearest-first and closes the ring when the last root is as close to the first as the rest are to each other.
- **No costume uses self or mutual collision**: `selfCollisionConstraint.selfMode` and `syncMode` are 0 on all 2,168
  MagicaCloth components. Layers stay apart in the game through their shape, not by colliding, so a sleeve with no
  colliders (Ceras's cuffs) can dip into her skirt there too.
- **MeshCloth skirts drive several render vertices per particle**. Each vertex follows the particles within 1.6× its
  4th-nearest distance, weighted `(1 - (d/R)²)³` and carried by each particle's rotation (shape matching over its
  neighbours); a nearest-3 set creased the skirt in vertical lines where it switched (竜胆祭 Dream Believers, 60:05).
- **A collider contact is resolved on the side the particle came from** (its step-start position against the collider's
  previous step pose; colliders are interpolated across the steps like the base pose, and their previous pose moves with
  each cloth's world-inertia shift, as MagicaCloth's ColliderManager does per team), so a kick lifts the skirt over
  the thigh as in the broadcast (撫子祭 30:59) instead of pushing particles that crossed the leg's axis out the back.
- **The constraints aim at the step's basic pose, not the skinned pose** (MagicaCloth's `stepBasicPosition`,
  SimulationManagerNormal's step basic posture job; `PbdParticleSystem.buildStepBasicPose`). Below an
  `animationPoseRatio` of 0.99, each base line is rebuilt every step from its fixed root, with every moving particle at
  its initial pose in its parent's frame (the rest shape, turned with the root), then blended towards the animated pose
  by the ratio (0.3 on most skirts), line by line as MagicaCloth walks them. Tether and angle use it; the distance
  constraint (its rest lengths blend by the same ratio) and the motion constraint (backstop, max distance) keep the
  animated pose, as MagicaCloth passes them `basePosArray`. Without it a seated skirt was held to its skinned
  pose, stretched along the thighs (the plain skirt's edges stretch about 50% there), and the game's hangs down at the
  back: 4.5–7.1 cm RMS off Unity on three seated captures, 0.6–0.9 with it. Hair is unaffected (SP bones aren't animated,
  so the two poses agree).
- **The backstop pushes along the proxy's own normal** (where the cloth has one), which is MagicaCloth's in one of three
  ways (checked 2026-12-23 against the base rotations MagicaCloth holds, `baseRot` in the motion captures: 0° off on every
  cloth of all 22 captures, against up to 164° before):
  - a cloth MagicaCloth builds at run time with normal alignment (`normalAlignment` in the JSON; `alignmentMode` 2 on 161 of
    the 201 mesh cloths and on 680 bone cloths, mostly from the hips, the cloth's own transform where none is set; 1, the
    proxy's box centre, on 6): each vertex normal points away from that centre (`VirtualMesh.ProxyNormalAdjustment`);
  - a prebuilt mesh cloth (60): the normals MagicaCloth baked into its `__magicaprebuild_*` data (`proxy.nor`,
    `localNormals`), whatever the setting says now (Kaho's `1001103101` skirt says 2 but its normals aren't radial);
  - otherwise the sum of each proxy vertex's triangle normals, the triangles already turned to the convex side by
    MagicaCloth's `OptimizeTriangleDirection` (the exported `tri` is that build; negated for our mirrored space), as
    `Proxy_CalcVertexNormalTangentFromTriangleJob` makes them (a prebuilt bone cloth: its vertex frames, below).
  Until 2026-12-23 every cloth took the triangle sums (the alignment setting was thought to be 0 on skirts; it was read on
  only a few). Seated skirts, skirt vertices RMS off Unity: Kozue `2023102112` 2.95 → 0.83 cm, Kozue `3001102102` 1.97 →
  0.80, Ginko `2007104101` 0.52 → 0.25; Tsuzuri `3019102201`'s bone skirt ends on the seat 3.15 → 0.43 cm; Hime `1002104301`'s Hem (all
  SP bones) 1.59 → 0.04. Before the triangle sums the nearest render vertex's normal sat on a skirt's inner lining for
  most particles (Tsuzuri's `1002102201`: 142 of 180 facing in), and the backstop then pinned the skirt to the body.
- **A mesh-cloth particle's turn comes from its orthonormalized skin matrix**: the blend of its bones' matrices is no
  rotation where they disagree (a seated skirt between hips and thighs), and `setFromRotationMatrix` on it gave a turn
  that depended on which way the character faced. Seated skirts fluttered 5–20 cm per 100 ms in the story reader (its
  characters face about 180°), and not at all at the origin.
- **Oracle**: `scripts/unity_cloth_export/ClothOracleProbe.cs` records the game's cloth in Unity under a scripted motion
  (rest, hip sway + head yaw + leg kick, hip turn, settle). MagicaCloth writes bones before its `OnPostSimulation` event
  and restores them at the next EarlyUpdate, so a LateUpdate reader sees the plain animated pose (the first oracle did,
  for every bone). Run one costume per Unity process: MagicaCloth doesn't come back after
  `AssetBundle.UnloadAllAssetBundles`. `scripts/cloth_check.ts oracle <costume> <capture> [--no-sim]` reports the RMS
  error per phase (`CLOTH_DIR` points it at unuploaded cloth JSONs). On the seven captured costumes (2026-12-14) bones are
  1.6–2.3 cm and MeshCloth skirt vertices 1.3–2.2 cm RMS off Unity, against 3.3–5.7 / 4.6–8.5 for the first port and
  2.5–5 for no simulation at all. Not ported yet: proxy-less cloths' normals, wind, springs, local speed limits (unused
  by these costumes), and MagicaCloth's proxy-to-render mapping (our kernel above). Known differences measured and left
  (2026-12-23): MagicaCloth moves each collider's previous-step pose part way to its current one by `1 − localInertia`
  (`ColliderManager.SimulationStartStep`; 25 colliding cloths have local inertia under 1), ours doesn't: no change on
  the captures that have such cloths (Ginko `2007104101`, `2014104103`, Hime `1002104301`, all seated). MagicaCloth
  doesn't scale the backstop or max distance by the cloth's scale, ours does (the same at scale 1). It samples curves
  at 16 points, the export keeps 9 (about 0.1 cm in a 10 cm radius).
- **Gravity falloff starts from gravity turned by the cloth component's world rotation.** MagicaCloth builds its starting
  center frame from the proxy's local (component-space) normals (InertiaConstraint `initLocalGravityDirection`) but the
  running one from world rotations times their local inverses (TeamManager `centerWorldRot`, `vertexBindPoseRotations`
  = the inverse local rotation), which include the component's own world rotation. Every costume's `Extension_*` nodes
  are turned (0.5, −0.5, −0.5, 0.5) in Unity, a turn that lays gravity flat in that frame, so MagicaCloth starts every cloth at
  `gravityDot` 0.5 (logged from its team data: all 8 cloths on Hime `1002104301`, all 12 on Ceras `3024105201`), not
  1: a hair chain with `gravityFalloff` 0.6 gets 70% gravity at rest, not 40%. Ours took gravity itself, so hair hung too
  light against its angle restoration (Hime's back hair and ribbons 2–3 cm off Unity seated).
- **Point-mode collisions (mode 1) resolve like MagicaCloth's `SolverPointConstraint`**: every collider's push is measured
  from the same position, from the collider's previous step pose (a capsule's closest point carried by its turn since) to
  a contact plane at its current pose, and their average applied, scaled by the averaged normal's length (at most 1).
  Contacts within one particle radius set friction `1 − distance / radius`, and the push stays in the velocity. Ours pushed
  collider after collider and took the push out of the velocity: hair resting on several colliders sat too far out.
- **Edge-mode collisions (mode 2, skirts) resolve like MagicaCloth's `SolverEdgeConstraint` / `SumEdgeConstraint`**
  (since 2026-12-17; before, our own point test plus mass-weighted edge pushes, which swayed Hime's seated skirt at 50 Hz):
  no point test; per proxy edge, each collider whose box (its previous and current step pose, each end grown by its
  radius) meets the edge's takes the contact direction from the closest points to its previous step pose (a tapered
  capsule's axis moved out by its radii and measured again), puts the contact plane at its current pose and pushes the
  ends by their share, `(1 − s, s) / ((1 − s)² + s²)`; an edge averages its colliders' pushes (scaled by the averaged
  normal's length), a particle its edges'. The push stays in the velocity. Edges within their mean radius of a collider
  set the contact normal, but friction only when touching: MagicaCloth computes `1 − distance / radius`, and its
  `InterlockUtility.Max` casts that to int before scaling it (`(int)value * ToFixed`), so anything under 1 is 0. Measured
  in Unity: Sayaka's skirt with its friction 0.2 or 0 differs by 0.07 cm; ours with fractional friction sat 1.5 cm off.
- **Motion oracle**: `scripts/unity_cloth_export/ClothMotionOracleProbe.cs` plays one of the game's own motions on the
  costume in Unity (Unity's Animator retargets it onto the costume's Avatar; manifest from `make_probe_manifest.py
  <out.json> <outDir> <costume> <motion>`, costume group first) and records, per frame, the animated pose MagicaCloth
  simulated from (every non-SP node, in `OnPreSimulation`), the SP bones, every 5th skirt vertex and the skirt's proxy
  particles (MagicaCloth's base and simulated positions, in its own particle order: match them to ours by rest position).
  `HASU_ORACLE_BREATHING=0.2` adds the story's additive breathing layer; `HASU_ORACLE_ABLATE=restore,limit,bend,collide,friction,
  backstop,gravity` switches constraints off on one cloth (`HASU_ORACLE_ABLATE_TARGET`, default the skirt), paired with
  `cloth_check.ts`'s `ORACLE_ABLATE`: switching the same constraint off on both sides found the step basic pose, the
  falloff reference and the point collisions when reading the formulas didn't. It also logs each cloth's `gravityDot` /
  `gravityRatio`. `cloth_check.ts oracle` replays the recorded pose (helper bones stay at rest there, a missing script in
  Unity, so both solvers see the same body). Results (2026-12-15), RMS off Unity:
  - Seated (`mot_00_20911` / `20910`, held pose): skirt vertices 0.6–0.9 cm (Tsuzuri `1002102201` 0.66, Kaho `1001103101`
    0.58, Hime `1002104301` 0.90); SP bones 0.02–0.12 cm (Hime's 1.39 before the falloff and collision fixes).
  - Sayaka `3001103209` in 慌てる (`mot_00_06660`): SP bones 0.26 cm (0.88 before); her back hair 0.01 cm in the loop.
  - Sayaka `3001103209` seated (2026-12-22, 50 Hz, after a report that her long skirt's white front panel "bumps up"
    before the knees in `mot_00_20940`): it is the game's own drape. Skirt vertices 0.63 cm RMS off Unity in
    `mot_00_20940` and in `mot_00_20911`; the character viewer's own skirt, read from the page after playing, 0.79 cm
    (3.0 cm at most), and 1.1 cm (3.6 at most) after jumps to five times on the play bar. Unity's vertices drawn over
    the viewer's trace the same raised panel. The highest point of the skirt over the front half of each thigh sits
    14.6 / 14.8 cm above the thigh bone in Unity and 14.1 / 14.6 in ours; the costume's skinned seated pose puts it at
    18.0 / 17.3, and the cloth (animationPoseRatio 0.3) only brings it down that far. Nothing changed in the solver.
  - The seven scripted captures above, on current cloth files (#19's numbers were measured on a local copy from before the
    topology export): bones 1.3–2.0 cm (1.5–2.3 before); MeshCloth skirts unchanged.
  - Mesh-connected bone-cloth skirts (`connectionMode` 1; below): Ceras `3024105201` seated 0.62 cm (5.99 before),
    in 慌てる 0.08 cm (0.26); Kaho `3027103108` seated 0.95 cm (7.61), all at 90 Hz. At the game's 50 Hz with
    MagicaCloth's edge collisions (2026-12-17, above): Ceras seated 0.24 cm, in 慌てる 0.11 cm. Kaho `3027103108` seated at 50 Hz
    (captured 2026-12-23): 0.25 cm; both 0.14 / 0.25 cm after the backstop fixes above.
  - The frames just after a reset (2026-12-23, #136): with the 90 Hz solver they were a few cm off, up to 8.1 cm at Ceras
    `3024105201`'s back skirt (`SP_BSkirt01_End`, 5 frames after it); at 50 Hz (#116) they are 0.00–0.25 cm RMS, worst
    1.5 cm, no more than later on every capture (Kaho `1001103101` seated recaptured at 50 Hz: skirt 0.44–0.68 cm in them).
  - A cloth on `ClothUpdateMode.Unscaled` (3 in the game: Tsuzuri's WaistRibbon02 on `3019102201`, `3019103202`,
    `3019104201`) runs on `Time.unscaledDeltaTime`, the wall clock in the probe (its `captureFramerate` fixes only game time),
    so it stepped every ~4 frames there and looked 15 cm off ours. The probe runs such cloths on game time since
    2026-12-23, as the game does at timeScale 1: those ribbons 0.6 cm off ours. `AnimatorLinkage` (62 cloths) follows the
    Animator's clock, game time in the probe.
  - A mesh cloth's particles can be several cm off Unity's while its vertices match (Sayaka `3001103209` seated: particles
    3.3 cm RMS, vertices 0.63): they slide along the surface. Compare a mesh cloth by its vertices.
  - A live stream's own motion (2026-12-25, #446): with `HASU_ORACLE_POSES=<poses.json>` (and a manifest of the costume
    alone) the probe poses the costume with a member's recorded HumanPose (`HumanPoseHandler.SetHumanPose`, the Animator
    off) instead of a clip; `uv run python -I scripts/unity_cloth_export/live_stream_poses.py <live dir> <character id> <t0>
    <t1> <out.json>` samples the motion chunks at 60 fps as `motion.ts` does. Kaho `1001103101` in
    wm-20250313, 2014–2036 s: SP bones 0.40 cm RMS over the 22 s (worst 14.4 cm, 0.35 s after the reset), 0.04 cm at
    2034 s (0.2 at most); skirt vertices 0.31 cm. Reset on the 2034 s pose instead, ours is Unity's to 0.00 cm, and in
    Unity the back-hair tips then sit 6–10 cm from where they hang played in: the "red shard" under her chin in a capture
    seeked straight to 2034 s was that unsimulated back hair, which the viewer showed after a paused seek until #538 (seeks and links, above).
  - Unity's skirt vertices of a bone-cloth skirt are not its result: the capture bakes them at the start of the next
    frame, after MagicaCloth has put the bones back to their initial local poses (our restored pose matches them to
    0.00 cm), so `cloth_check` flags them.
- **Custom skinning** (`customSkinning` in a cloth's JSON, `CustomSkinningSettings.skinningBones`; 227 cloths, the bone
  skirts and sleeves): a moving particle's base pose follows up to four of the listed body bones (thighs, shins, spine)
  instead of its own bone, with MagicaCloth's V2 weights (`VirtualMesh.CreateCustomSkinning`, the version the game's
  build has: the four nearest bones by rest distance, each less 60% of the nearest's, squared and inverted, normalized,
  under 0.1% dropped; they match Unity's proxy weights). The base pose is where a reset puts the particles, what the
  backstop and max distance measure from and what a cloth fades from: before, a seated skirt's base hung straight down
  from the hips while the game's lay on the thighs, 13–57 cm apart.
  Two mesh cloths have it on too (since 2026-12-23, #136; `VirtualMesh.ConvertProxyMesh` runs it on any proxy): Ginko's
  `2014104103` skirt (thighs, shins, hips, spine) and Izumi's `3024105101` mantle (`SP_Mant01_01`). A custom-skinned
  particle's base pose then isn't where the mesh's own skin puts the render vertices near it, so it carries them by their
  offset in the build pose, turned with it, as MagicaCloth's render mapping carries a vertex by its offset from the proxy
  vertex. Ginko's seated skirt (`mot_00_20911`): particles 6.70 → 0.52 cm RMS off Unity, skirt vertices 5.75 → 0.78; the
  mantle's base pose 1.2 → 0.00 cm off MagicaCloth's at most, its particles in 慌てる 1.44 → 0.25 cm (with the backstop
  fixes above). Seated, the mantle is still 1.2 cm off with every constraint on, though each one alone pairs within 0.5 cm.
- **A chain whose root particle moves keeps its root bone animated** (`SimulationPostProxyMeshUpdateLocalTransform`
  computes no local pose for a particle without a proxy parent), and every simulated bone's local pose comes from its
  parent's *particle* (shown position, line-pass rotation), so a moving root's children are written under its
  animated bone. The display prediction
  clamps a particle to its root's vmesh position, which for a moving root is its shown position, not its animated one
  (`SimulationCalcDisplayPosition`). Five bone cloths' prebuilt proxies have chain roots that move (2026-12-15: the
  `FootRbn` ankle ribbons of Hime, Ginko and Izumi's live costume 26, `3030104302` / `3030104105` / `3030105105`;
  Hime's `3029104302` `Ribbon`; Kaho's `3027103108` `warmer`). The foot ribbons' particles fall away under gravity in
  Unity as in ours, but MagicaCloth's bones stay on the ankle at rest length. Ours wrote the fallen root's position and clamped the
  tip to the animated ankle, stretching the ribbon up to 1.3 m (#67). Hime `3030104302` in 慌てる (`mot_00_06660`),
  RMS off Unity: SP bones 11.39 → 1.28 cm, the foot ribbons 54 → 6.5 cm (what is left is the 6.6 cm ribbon pointing
  another way: Unity's falling pair lies sideways, ours hangs). Every other capture is unchanged. `cloth_check.ts`
  only compared hair, skirt, tie and ribbon bones by name, so `*Rbn`, sleeves and headwear were never checked;
  `ORACLE_SP_ALL=1` compares every SP bone.
- **A prebuilt bone cloth's vertex frames and post-simulation rotations** (`proxy.v2t`, `nadj`, `uv`, `vtri`, read by
  `export_live_cloth.py` from the cloth's `PreBuildScriptableObject` in the `__magicaprebuild_*` bundle; 829 cloths):
  MagicaCloth works on proxy vertex frames, its bone's rotation times `vertexToTransformRotation`'s inverse. The base
  rotation (the backstop's direction, the custom-skinned frame) is the vertex frame. After the line pass, every vertex on
  a triangle takes its rotation from the triangles (`SimulationPostProxyMeshUpdateTriangle` / `TriangleSum`): the sum of
  its triangles' normals and UV tangents (flip flags per vertex), `LookRotation(normal × tangent, normal)`, times the
  normal adjustment and vertex-to-transform rotations. A prebuilt bone proxy's UVs aren't zero, so the tangents only make
  sense from that data. Without it the skirt bones were 20–37° off the game's while sitting on the right positions.
- **The backstop direction is the base rotation's `normalAxis`** (MotionConstraint): the vertex frame's axis for a
  prebuilt cloth, else the aligned normal (above), else the triangle-normal estimate on a mesh-connected one, else the
  bone's axis. Ours was a horizontal
  radial direction from the cloth's host; ribbons were up to 3 cm off. Particles with `Flag_InvalidMotion` (proxy attr
  `0x08`, e.g. Ceras's back skirt layer) get no backstop or max distance.
- **Unity RotationConstraints** (`rotationConstraints` in the JSON, read from the prefab; 863 on 169 costumes): skirt
  groups (`RC_*`) turning part way with the thighs, a few hair and drape nodes. Unity's constraint is native code;
  `scripts/unity_cloth_export/RotationConstraintOracle.cs` had Unity evaluate 600 random setups and
  `check_rotation_constraint.py` checks the model `RotationConstraints` in cloth.ts runs: the sources' world rotations
  summed by normalized weight (signs aligned), times `Euler(offset)`, into the parent's space, lerped (normalized) from
  `Euler(rest)` by the weight; axes it doesn't affect keep the node's current Euler angles. Exact for one or two sources
  with every axis; with some left alone, Unity sometimes reads the other Euler solution at large angles, which the game's
  skirt groups don't reach. They run after the animation and before the cloth reads its pose, every frame even with the
  cloth switched off.

## Character viewer (`characters.html`, `src/characters/`)

A page of its own (#161, 2026-12-16) for one character outside a story or a live: pick her and an outfit, play
one of the game's story motions, choose her expression and a story background, frame the shot, save a picture or
copy a link. Linked from the front page's 3D Viewer tab (demo and Members row). Tried by the beta's testers from 2026-12-17
(#206), released to the site on 2026-12-21 (the user, ahead of its trailer), taken back off it the same night (#388,
"there's still a lot of bugs we have to fix"), and re-released to the main site on 2026-12-25 (#464) with the
beta-slice fixes (seated drape, shared GLBs, LiveVenue rooms, shots following dancers, gapless stage switches, and the
3D Viewer front-page tab).

- **Look** (redone 2026-12-17 after the user found the first one "vibe coded" and asked for Cleista's fun and the
  game's own pictures): the page wears the member shown. The game's sprites (`live/ui/chara/`,
  `scripts/export_character_ui.py`): her member select card `image_chara_face_<id>050` (the 105th term's, the game's
  last roster; for the 102nd term, who graduated, their 104th term's `040`, the uniform art the official site's member
  pages show, rather than their graduation art: user's pick, 2026-12-17) for the Member picker, grouped under the unit logos
  `image_unit_logo_<unit>`, and her name plate `learning_member_name_<id>` in the header (none for Maika and Aoi: their
  name on their colour). Her member colour marks her (the name plate, the panels' title bar, the soft fill behind the
  outfit and face pictures: CSS `--mc`, `--mc-soft`). The controls wear the game's own buttons since 2026-12-18 (the user
  found three stacked full-width bars in her colour ugly and asked for the game's buttons and colours; values read from
  the 5.1.0 APK's prefabs and sprites, `.inspect-tmp/game-buttons/notes.md`; Tailwind `game-*`): tabs for switching
  whole lists (Story / Lives; `ui_common_tab_base_on`, `#73a1ff` label over a `#7cb5fd` line; the unpicked label is
  our soft text, the game's `#d3d4d4` being too faint to read), blue pills for filters (`ui_common_btn_blue_on/off`:
  `#73a1ff` with white, `#f0f8ff` with `#73a1ff`), the settings popup's toggle for View's settings (`#5d6c75` picked, on
  a `#f7f8f8` strip), and the `#65defc`→`#938aff` gradient for the two main actions (play, Save). The game has no 3D
  viewer, Photo Studio or costume/motion picker screen to copy (5.1.0's code and scenes). The sections are light round-cornered windows over the stage, as the
  game's menus are; on a phone a sheet above the tabs, on a wide screen a window beside a rail of tabs.
- **Background**: a story background (`story/backgrounds/`) behind her, on a plane riding on the camera so it stays
  put while the view turns, filling the frame at any lens (as the story draws its 3D characters over a still). The
  picker shows the 24 the scripts show most and, on "All 470", every one (all 470 are in the scripts), most shown
  first (`src/characters/backgrounds.ts`); its tiles are 256 x 144 thumbnails (`story/backgrounds/thumbs/`, about 5 KB
  each against about 260 KB, `scripts/make_background_thumbs.py`, 2026-12-18). A chapter list above them (2026-12-19,
  the user's ask) narrows them to one story chapter's, part by part in the order each part first shows them: the
  chapters and parts from `public/data/story_index.json`, each part's backgrounds from
  `public/data/story_backgrounds.json` (the same script, over the scenarios' `bgId`; 398 parts, 17 KB, loaded with the
  View window). She opens in front of
  `story_bg_image_015` (the club room's door, 7188 lines). **Your picture** (2026-12-19, a tester's ask for fan works):
  a picture of one's own as the background, picked from the device, shrunk to 1920 px on its long side as a JPEG and
  kept in that browser's localStorage (about 0.3–0.6 MB of its 5 MB), so a reload and the saved scenes keep it; it's
  never uploaded. Links say `bg=own`, which opens on the default background where there's no picture of one's own
  (`src/characters/ownPicture.ts`).
- **Unshaded members** (2026-12-18, the user's pick): the character viewer draws members without the toon shader's
  shadow steps (`_1stShadowStep` and `_2ndShadowStep` −1, their `ShadowFather`s 0, set when a costume is built:
  `shadeMaterials` in `src/characters/lightPresets.ts`, "none"), so they're lit all over at any light angle. Since
  2026-12-21 it's the default of View → Light, which also offers the game's own lights ("Light presets", below). Why: in Trick & Cute (fes-20231030, song 1) Kozue
  holds the mic over her head and her face's own shadow step (−0.8) drew a hard painted shadow across her mouth and
  under her bangs; the live viewer shows it too. Checked that day: face shapes, the face material, the face skeleton
  and `_SphericalNormalCorrect` (0 on faces) were all as in a story pose; the band followed the key light's angle to
  her head; the broadcast has the curtain closed there. Every timeline in the 6 lives with lighting in the dump
  (23 songs, 42 talks) has a `ShadowFather_Face` track setting the faces' `_1stShadowStep` −1 and `_1stShadowFather`
  0 for the whole segment, which removes it; fes-20231030 is among the 14 without lighting. Offered the face's step
  alone or no shading at all, the user chose none. The live viewer and the story reader keep the game's shading.
- **Seated coats drape** (2026-12-21, the user's call, an approved exception: `docs/data-not-from-the-dump.md`): a tester
  saw Megumi's School coat (`3d_costume_1007102301`) seated with its front standing out straight from her lap over her
  knees. That is the game's: its front chains (UTJ SpringBone) have stiffness 200–800 below the first joint, which keeps
  each bone in line with its parent against gravity 10, z limits from 0 (they may only bend away from the body), and
  thigh capsules of radius 0.12 and height 0.5 that reach about 10 cm past the knee; the RotationConstraints turn the
  chains' roots half way with the thighs. Unity running the game's own SpringBone (below, "UTJ SpringBone oracle") puts
  the centre front tip 0.584 m high and 0.574 m ahead, ours 0.594 / 0.575, her knee at 0.455 / 0.334; no story camera
  frames a seated coat's lap (26 lines checked against the recordings: 103-ep14-part5/6/7, 103-ep16-part2,
  104-ep10-part4). The character viewer builds its cloth with `seatedDrape` (`createUtjSpringBonesFromJson`; the story
  reader and the live viewer keep the game's). It drapes the chains that would lie on a seated lap, picked by shape, not
  name: spring chains that hang down at rest, start above the knees and collide with a thigh or shin collider (skirts,
  and the coats, hems, jackets and hoodies that hang from the spine: `_SP_*Coat*`, `*Hem*`, `*Jacket*`, `*Hoodie*`,
  `*Trenchcoat*`), back chains included (on Megumi's seated School coat the back tip moves under 7 mm: it hangs behind
  the seat either way, with no seat collider in the game or here). As the thigh on a chain's side comes up (on past 75°
  off its rest direction in the model's frame, off under 60°, eased over 0.4 s of simulated time; seated thighs are about
  84°, a run's knee drive about 45°: measured in the hips' frame, which a run pitches forward, it passed 65° and moved the
  coat 6 cm), its bones aim their spring at their rest direction in the hips' frame at a fifth of the game's stiffness
  (at full stiffness a 1/30 s step covers 10–40% of the way to that aim, which runs through the legs, so a contact letting
  go for a step dropped the tip into the leg and the next threw it out: Megumi's seated right front snapped 5–8 cm every
  second or so with her body still; softened, it moves under 1 mm a step), lose their z limits below the chain's first
  joint (the y limits stay: without them the centre panel slid 22 cm sideways), keep their whole length out of their
  colliders (collideSegment, with three changes for draped bones: the pushes of every collider touched averaged from the
  same tip, as MagicaCloth's point constraint does, and the velocity stopped on contact, as UTJ's own tip response does
  with these managers' friction 1 and bounce 0, or the centre front's last bone, drag 0.1, went 3 cm into a knee and
  back every step; and contacts in the first 30% of the bone left to its parent's far end, or a contact moving off the
  head cleared 3 cm at once each loop), and see their thigh capsules end at the knee joint. Seated, every draped bone of
  Megumi's coat then moves under 6 mm a step (1/30 s), following her. A restart (a jump, the play bar scrubbed) lays the tips along the draped aim, so a
  scrubbed seated coat stays draped. The centre front tip then sits at 0.460 / 0.514. Standing, walking, running, a dance
  and a jump are the game's springs exactly (0 bone change).
  Before/after pictures: `.inspect-tmp/coat-cloth/fix/` and `motion/` (scrub, stand-up).
  - **MagicaCloth skirts** (2026-12-22, the same exception, extended at the user's ask): Sayaka's ライブ衣装01
    (`3d_costume_3001103209`) seated (`mot_00_20940`) showed its striped front panel standing up in a ridge over the
    thighs before the knees. That is the game's too: Unity running the game's MagicaCloth at 50 Hz puts the skirt within
    0.63 cm RMS of ours (Costume cloth, motion oracle). A vertex cloth (MeshCloth) built with `seatedDrape`
    (`setUpMagicaDrape` in `cloth.ts`) drapes its particles that would lie on a seated lap, picked by shape and place:
    the cloth collides with a thigh or shin collider, its fixed particles are above the knees and below the neck (not
    long hair) and its moving ones hang below their roots at rest, their front down onto the thighs (its lowest a tenth
    of the way from the hips to the knees or more, `DRAPE_HEM`: not a top whose hem ends at the hips, below) and round
    both legs (a trouser leg or a hanging belt end follows its leg); the moving particles ahead of the hips at rest,
    from the knees up to half way from the hips to the waist (a coat's chest and a long skirt's hem below the knees keep
    the game's), take the thigh on their side
    (either, down the middle), with the UTJ drape's thresholds and easing (`seatedDrape.ts`, shared with it). A
    draped particle loses its bending, its angle limit and the tether's limit on coming nearer its root, keeps a fifth of
    its angle restoration and feels five times its cloth's gravity (0.2 on Sayaka's skirt: too light to lay the panel
    down). Each was measured by switching it alone, on Sayaka's skirt over the thighs (median / 90th percentile of the
    render vertices' distance from the leg colliders): the game's 5.0 / 7.3 cm, draped 3.0 / 4.6; keeping the bending
    (even at 20%), the limit (opened to 90°) or the tether's compression left 3.8–5.3 / 6.7–8.5; restoration at 0, 20% or
    50%: 3.0 / 2.9 / 3.7 median; gravity × 3 / 5 / 10: p90 5.2 / 4.5 / 4.6. Aiming at the rest shape instead of the
    game's basic pose, rest lengths for the distance links and no backstop each moved it under 0.1 cm, so they stay the
    game's. The skirt can't reach over her knees: standing it ends 8 cm above them, and seated its front reaches the knee
    either way (z 0.31 m, knee 0.34). Seated, it holds still (0.01 mm in 3 s of the held pose) and no vertex goes into a
    leg collider (deepest 1 mm); standing (`mot_00_00010`), running (`01280`), a jump (`04560`), a dance (`07060`) and 慌てる (`06660`)
    give the same skirt bit for bit; standing up (`20880`) moves a vertex at most 2.5 cm in a frame (2.2 without it), and
    standing again it is within 1.3 cm of the game's skirt. Other
    seated vertex-cloth skirts: Tsuzuri `1002102201` (median 3.9 cm, p90 7.4 → 7.0), Sayaka's `3001102102` (8.6 → 7.7),
    Hime `1002104301` (already on her thighs), the long `2007104101` and `2023102112` (within 0.5 cm). **The drawn
    skirt over draped particles** (2026-12-22, a tester's report of a bump on Tsuzuri's `3001102201` seated in
    `mot_00_20440`: the white striped front panel stood off her lap like a lid). The particles lay on the thighs (median
    10.1 cm from the thigh bones, the collider's 8 plus the cloth's 2), and no collider, the backstop, angle restoration
    or 50× gravity moved the panel: it was the drawing. A vertex is drawn as each of its particles plus its offset from
    it in the animated pose, turned with the particle (as MagicaCloth draws it); those offsets are long (8 cm median, up
    to 19), seated the skin bends them up along the thighs, and where the lap bends the cloth the particles either side
    turn apart. Pinned to its particles' weighted middle the panel lay flat, but its pleat layers met and showed through
    each other. So a draped vertex (by its particles' drape weights) goes to its particles' middle plus its relief in the
    build pose: its offset from that middle less what its particles' vertices share (the standing skirt's curve, by
    which every offset pointed out, up to 5.8 cm), turned as its particles have turned from the build pose
    (`MeshClothSim.captureBuildPose`, a second rotation fit for draped particles). Kept whole, that relief still stood
    the panel up (its layers sit several centimetres over the skirt under them); the user picked a quarter of it
    (`DRAPE_RELIEF`) from renders at 1, ½, ¼ and 0
    ([sheet](https://assets.hasu-archive.com/docs/media/skirt-pleats-relief.jpg)). With nothing draped
    the drawing takes the game's path unchanged (Tsuzuri standing: 0 of 810,000 pixels differ). Before and after,
    Tsuzuri's link and Sayaka's `3001103209` seated:
    [sheet](https://assets.hasu-archive.com/docs/media/skirt-pleats-before-after.jpg). Bone
    cloth isn't draped: laid down, a bone skirt's skin between its chains cut into the thighs (`3019102201` seated: render
    vertices inside a leg collider 159 → 257, up to 8 cm deep; Ceras `3024105201` 0 → 37), and `3019102201`'s skirt
    already collides by its links (MagicaCloth's edge mode, between chains too), so no setting is left to keep that skin
    out. Pictures: `.inspect-tmp/seated-ridge/` (main checkout).
    - **What else the test takes** (2026-12-23, #403): of the 176 costumes with MagicaCloth vertex cloth, it took 168
      cloths: 164 skirts (`Skirt`, `Skirt_mesh`), a hoodie and four cloths whose front ends at the hips: the cardigan of
      `2014104103` (its lowest moving particle ahead of the hips 5% of the way from the hips to the knees), the shirt
      tails of `2004104305` (just above the hips) and `2007901101` (well above), and the `Skirt` of `3026105101`, a
      tailcoat's short front flaps over trousers with long tails behind (above). The mantle (`3024105101`) never was:
      none of its moving particles is ahead of the hips between the knees and the lap. Each was rendered seated
      (`mot_00_20940`, `mot_00_20440`, held at 5 s) with the drape on and off (dev `?drape=0`) and measured on its own
      leg colliders. Draped, the cardigan's front stood out flat over the lap like a lid
      ([sheet](https://assets.hasu-archive.com/docs/media/drape403-cardigan.jpg)); `2004104305`'s shirt
      moved at most 3.4 cm (clearance over the thighs median 1.1 → 1.2 cm) and `2007901101`'s not at all; the tailcoat's
      front flaps lifted off the lap (up to 5.7 cm; vertices inside a leg collider 13 → 20). So a cloth's front has to
      reach a tenth of the way down the thighs (`DRAPE_HEM`); the shortest skirt's reaches 13% (`3021102203`). Its
      lowest particle overall wouldn't do: the tailcoat's tails hang far lower than its front. The hoodie (`2014104302`,
      a long open one hanging at her sides) keeps the drape: it moves under 2.2 cm, nothing over the thighs, and it
      holds still after 10 s of the held pose (in the first 3 s it settled 1.4 mm in a second, the game's 0.01). Short
      skirts, by the same renders (vertices inside a leg collider, game's → draped): `3015104101` 91 → 0, `3021103205`
      26 → 0 (`mot_00_20940`), `2014104103` 85 → 0 (`mot_00_20440`: the game's front panel lay 9–10 cm under the thigh
      line, draped it lies on them, 0.3 cm median off, so the layer under it shows; still after 10 s, though it took
      over 3 s to settle), `2023102311` and `2024102311` about 90 either way (the game's skirt already in the legs), the
      rest 0 → 0 and nearer the thighs. The shortest, `3021102203`, slides its front about 3 cm back toward the hips in
      `mot_00_20440` and its hem still creeps 3.3 mm a second after 10 s held (at most 1.3 mm a step; the game's 0.04
      mm): #483. Leaving out the four changes nothing else: the other 164 cloths' vertices are bit for bit as before
      (Unity's seated `mot_00_20940` capture replayed), and Tsuzuri's `3001102201` and Sayaka's `3001103209` seated in
      both motions and all six costumes standing (`mot_00_00010`) render the same pixels as before. Tools and sheets:
      `~/.cache/hasu-web-reader/drape403/` (`lap403.mjs` renders and measures in the viewer, `scan.ts` lists what the
      test takes, `eqv.ts` compares two builds).
- **Rooms** (View → Room, 2026-12-18 at the user's ask): the With×MEETS rooms in 3D around the members instead of a
  picture, the masterdata's livelocations names (`部室`, `梢自室`, `撮影スタジオ`…), the 14 with a room-shader export
  (`live/stage/3d_stage_NN.glb`, 2–18 MB, loaded when picked, under 0.7 s from the local store in headless Chrome on
  2026-12-23, about 0.3 s more than the copy took; the same memory, 89 MB of textures for 34). Since 2026-12-23 (#386)
  each is drawn by the choreo viewer's own venue code, as the concert stages below are (`LiveVenue` as a still venue,
  `loadVenueRoom` in `src/characters/room.ts`; before, room.ts had a copy of `prepareVenue`'s room rules, which left out
  the `URP Particles/Unlit` glass, trophies and stands of rooms 12, 27, 28 and 29 that the choreo viewer draws), and they
  sit on the floor's group, in the game's space where members stand at the origin, lit as the live viewer lights members
  in them (ChLight white ×1 at (45, 180, 0)). **A change of place shows nothing blank** (2026-12-24, #506, the user: a
  stage switched mid-song cut through a blank second): what shows (the picture, a room, the live's stage) stays until
  what replaces it is ready, and the two swap in one frame (`CharacterStage.settlePlace`); 0 blank frames in 839 through
  picture → the live's stage → Tsuzumi Gate → Kaho's room → picture. Held at most 8 s (a live with no stage, a load that
  never ends), and not on touch devices, where two rooms at once (50–413 MB each) risk Safari reloading the tab: the old
  one goes first there, as before. A picture or None leaves the room (the picture comes back), the Floor
  controls hide while one is on, see-through Save leaves it out, links carry `room=NN`.
  **The concert stages and 31** (2026-12-21, #161's remaining work): 31 (八重咲ステージ_with用, the With×MEETS
  version of the concert stage, among the With×MEETS rooms) and the 17 Fes×LIVE venues with an export (`CONCERT_STAGES`
  in room.ts, the masterdata's names: 01 音楽堂ライブステージ … 39 八重咲ステージ2603; 13, 14 and 16 have none), in
  their own "Fes×LIVE stages" tiles. Their surfaces are the concerts' lightbake shader, so each is drawn by the choreo
  viewer's own venue code (`LiveVenue`, src/live/liveVenue.ts, `loadConcertStage`) as a still venue: the model with its
  materials, reflection probes and bloom, in its materials' own values (the lighting a venue has with no show's timeline
  on it, which the choreo viewer shows for a concert whose timelines no dump has), without moving lights, screens,
  effects or crowd (no live, no tracks). Her feet go on the floor at the stage's middle, where the recordings spawn the
  members, or the nearest open floor the front camera sees her whole on (`floorSpot`, worked out on the model as it
  comes in, before its renderers are batched).
  **The story's sets** (2026-12-19/20, the user's ask: the scripts' `adv_` sets are 3D rooms): 77 of the story props
  numbered 100–299 that the scripts show with `prop_show` (`3d/ppadv/`), less loose furniture, in tiles by kind
  under the With×MEETS rooms (Club, School, Members' homes, Out and about; `src/characters/storySets.ts`, made by
  `scripts/make_story_sets.py`). Every room's tile is a picture of it (2026-12-20, the user's ask: like the 2D
  backgrounds' tiles), rendered in the viewer from the front without her, over light grey, cropped to the room
  (`3d/room_thumbs/`, `scripts/render_room_thumbs.mjs`). Each is drawn as the story reader draws it (`prepareRawProp`, the sets' lightbake
  through `src/engine/storyPropLighting.ts`, shared with StageCanvas), at its most common `prop_show` transform,
  placed about her: she stands where the story's characters stand while it's shown (the median of their
  positions), facing as they mostly do (180°), so the story's camera side is the viewer's front. For 4 sets that put
  her behind a shelf, under the ground or off the floor (110, 153, 168, 236) the median of the characters seen at each
  dialogue line is used instead. Her feet then go on the set's floor (2026-12-20, the user's report that the club
  room's floor was over hers): the characters' heights vary from set to set (the club rooms' sit 0–25 cm under its
  floor, the dorm corridors' and Sayaka's room 212's up to 30 cm over it), so `loadStorySet` moves the set up or down
  to the upward surface straight under or over her spot nearest her feet, within 31 cm (further off it's a chair
  or a bed: Kaho's chair 42 cm up). Where there's no floor that close (8 sets: she stood outside Sayaka's (213) and
  Ceras's (290) rooms' open fronts, 1 m over Megumi's carpet on a glass table (242), over Rurino's bed (252, no neon),
  over the bath's water (111), 4 m over the hall's floor (141), in mid-air in the dorm corridor close-ups (194, 197))
  she goes to the nearest open floor within 4 m (`openFloor`): on a 25 cm grid, each spot's lowest level surface with
  1.7 m clear over it, the height most spots have taken as the floor, the spots at it with their neighbours at it
  too, nearest first. She also moves there where the front camera wouldn't see her whole from the story's spot (the
  user's question, 2026-12-20, whether other sets started oddly: from the front she was 0% visible behind the hall's
  (158) curtain wing, 21% behind the Ishikawa library's glass railing (168), about 68% behind a counter in Kaho's,
  Sayaka's and Megumi's rooms (201, 212, 241), 78–81% behind the club rooms' tables): the first open spot where at
  least 95% of 7 x 32 rays from where a full shot puts the camera (4.5 m in front and 1.2 m up on a desktop window,
  10 m and 1.5 m on a phone: both have to pass) to points over the middle of her body, ending 2 cm short of it, meet
  nothing (they meet walls as the renderer draws them, so a wall seen from behind doesn't count), else the
  nearest open spot. The rays run on bounding volume trees (`three-mesh-bvh`, built for the search and freed after):
  without them the search took the hall 10 s. Measured 2026-12-20 on the 77 sets and the 14 With×MEETS rooms, by
  her pixels in the starting view (painted flat, with and without the room): at least 90% of her shows in all 91 at
  desktop and phone sizes, 95% in 88 and 89 (Rurino's room, 251, had stood her inside a cabinet's footprint, its front
  12 cm before her middle, until the rays ran that far); the floor at her feet in all 77; each set loading under 0.5 s
  (local store). Measured again 2026-12-21 on 113 rooms (the 77 sets and the four left-out ones tried, the 15 With×MEETS rooms with
  31, the 17 concert stages; `.inspect-tmp/story-sets/occlusion.mjs` and `floors.mjs`, 1280 x 800 and 390 x 720): at least 90%
  of her shows in all but 123 at phone size (87%, left out), at least 95% in 111 at desktop size and 109 at phone size;
  the floor at her feet in every room (the concert stages' at the stage's middle, 0 cm); the concert stages loading in
  0.24–0.59 s from the local store (stage 30 the slowest), the story sets under 0.2 s. A concert stage as a room costs
  (room 26, `.inspect-tmp/stages/mem.mjs`, the probe of `scripts/viewer_room_memory.mjs` on `agents/beta-tab-ends`)
  134 MB more at phone size (390 x 844 at 3x: GPU 147 MB, textures 137 MB, all but 13 MB uncompressed RGBA) and about
  235 MB more on a 2x desktop with its bloom (GPU 249 MB, textures 156 MB), all of it given back when it goes. The user's word on the spots (2026-12-20): anywhere inside
  the room is fine as long as the floor is right. A set can start from another side of her (`view`,
  `VIEW_TURN` in the generator: the set turned about her): 110 by 135°, where from the story's side a glazed partition
  of the club room's wall stood between the front camera and her (the user's ask, 2026-12-20); its spot isn't moved
  for the view. 152 (a school corridor) came back on 2026-12-21 with the open-floor search, seen from 270° round her
  (`VIEW_TURN`: from the story's side nothing stood behind her, from 270° the corridor's doors and windows do; picked
  from renders of it turned every 90°); it renames 151 "Corridor · 151". Left out: 222 (Kozue's villa: floor at her
  feet and seen whole, but a few pieces of wall in a void from every side), 295 (Izumi's room: no open floor within
  4 m of any spot) and 123 (the Mizukawa corridor without its door: 87% of her seen at phone size), retried
  2026-12-21; 156 (no character is ever in it), 117, 118 and 260 (a few loose pieces the story
  shows with another set), and 232 and 234 (a few wall pieces of Tsuzuri's house, no floor anywhere).
  Picked from renders of every set in the viewer (`.inspect-tmp/story-sets/`), not the archive video. Links carry
  `room=<prop number>_<name>` (`room=139_courtyard`).
  **Textures in ASTC** (2026-12-21, after the #165 session's measurements of the user's out-of-memory crash: a room
  was +50–413 MB of GPU memory, all uncompressed textures): `loadStorySet` loads a set as the story reader loads its
  props (PR #369): where WebGL takes ASTC, `<id>_astc_lo.glb` (`_astc_lo256` on a slow link) then `_astc.glb`, the plain
  `.glb` on a 404 (the four lightbake-shader sets have none), the materials told of the ASTC version's bottom-up rows,
  and the textures' top levels fetched once the room is shown (`upgradeDeferredMip0`, then `catchUpDeferredMip0` into
  the material copies; stopped if the room goes first). Story backgrounds likewise take the game's ASTC copy
  (`story/backgrounds/astc/<id>.ktx2`, PR #377; one level, 0.95 MB on the GPU against 11.4 MB for the WebP with mip
  levels) unless the link is slow, the WebP where it's missing. Measured 2026-12-21 (desktop Chrome, the GPU's
  textures with a room on, against the plain sets' figures on the beta that day): 139_courtyard +53 MB (+413),
  101_clubroom +25 MB (+211), 104_clubroom +22 MB (+195), 201_kahoroom +15 MB; 168_ishikawalibrary (no ASTC) +172 MB;
  rooms still freed to the start. Placement unchanged: the floor at her feet in all 78 sets, at least 90% of her seen
  in all 110 rooms.
- **Floor** (View, 2026-12-18 at the user's ask, to stand members on a background picture's floor: a staircase, a
  picture shot from above): Height (±2 m), Tilt forward and Tilt sideways (±30°) move the floor and all that stands on
  it, members, shadows, ring, handle and grid, as one group (`CharacterStage.setFloor`, its `ground`); the picture and
  the lights stay. That's a camera match by eye: tilting the floor is the picture's camera looking down at another
  angle than ours. Shots are worked out in the floor's frame (a level floor's view), so a refit (a resize, another
  member chosen) keeps the floor's setting showing rather than following her down; places, drags and the handles work
  in its frame too. The grid shows for 1.5 s after the floor moves. Links carry it as `fl=height,pitch,roll`. Checked
  the same day: Cleista's viewer has no floor height or tilt (show the floor, a grid floor, a floor shadow), Unity's
  scene grid moves to the selection and switches plane but doesn't tilt freely, and Blender's viewport floor stays at
  zero, photos being matched with the camera instead (the fSpy add-on).
  **Match the picture** (Floor, with a picture on; 2026-12-19 at the user's ask): fSpy's way. Two blue and two orange
  lines over the picture (the controls hide meanwhile, and the overlay keeps drags off the view): laid along two sets of
  the picture's floor lines at right angles, each pair meets at a vanishing point, which the camera's own projection
  (its view offset included) turns into a floor direction; the two span the floor, whose normal is the tilt
  (`CharacterStage.matchPicture`), and their being square fixes the lens (bisected, 5°–150°; "Set the lens too",
  on by default). Applied live as a line moves (not before the first move), Cancel puts the floor and lens back.
  The height stays (lines can't say how far the floor is): the Height slider or a drag sets where she stands. The
  tilt limit went to ±60° for it. Checked against a known floor: lines projected from a tilted floor give its pitch,
  roll and lens back to 0.01° (three cases, desktop and phone layouts). None leaves a flat dark shade of her colour. A see-through PNG leaves it out.
- **Reports and crashes** (2026-12-20, the user's ask): `src/characters/viewerReport.ts` sends one `viewer-report` per
  visit to the signer (docs/monitoring.md, "Viewer reports"; the admin site's Viewer tab), the first time the page is
  hidden or closed: background picks by kind (story picture, room, transparent, none, your picture; the viewer's own
  picks, not a link's), your-picture uploads, and failures (an app background or a room that didn't load, your picture
  that didn't open or didn't fit in the browser's storage, saved scenes that didn't read back or save). Unlike the
  load reports it goes out from the beta too. A crash in the page shows "Something went wrong" and Reload
  (`CrashScreen` in `main.tsx`) instead of a blank page, and sends a report at once with the error's message (URLs
  taken out). Added after the user's report of a blank page after picking a picture of their own in Mac Chrome, which
  didn't reproduce in headless Chrome (a 12 MP JPEG and an 8000 x 6000 PNG, with and without a room, desktop and
  phone sizes, the beta build's code on): the next one comes back with its error. **The cause, found 2026-12-21 from
  the user's screen recording:** a click on the "Your picture" / "Another picture" tile focuses its visually hidden file
  input, and the browser scrolls the boxes round a focused element to show it, the viewer's outer box too: it was
  `fixed inset-0 overflow-hidden`, which the user can't scroll but the browser can. With the View window scrolled far
  down, the input sat ~2,500 px below, so the whole viewer went off the screen the moment the file dialog opened,
  leaving the empty page (the DOM, the 3D view and the beta tab all still there). Headless runs never showed it: they
  handed the file to the input without clicking the tile. Fixed by making the outer box `overflow-clip` (a clipped box
  can't be scrolled at all) and the tile `relative` (its input inside it); checked by clicking the tile (the outer box
  stays at 0 with the dialog open and after a 48 MP photo is picked) and in a visible Chrome with the real macOS file
  dialog (black before the fix, the viewer after). Also since 2026-12-21 (#320, after the
  #165 session measured rooms at 195–413 MB of GPU memory each and found no leak) the viewer also handles the browser
  taking the 3D view away (`webglcontextlost`: the GPU out of memory, or its process gone, which in Mac Chrome blanks
  the stage): "The 3D view stopped. The browser may be short of memory." and Reload over the stage, and a report at
  once as a crash ("WebGL context lost", the JS heap where Chrome gives it, whether a room or her own picture was on).
  Your picture is decoded straight to its kept size (its size read from the file's header first, then one
  `createImageBitmap` to 1920 px on the long side, never larger), where it was decoded whole first: a 48 MP phone photo
  was ~190 MB of pixels at once. Checked 2026-12-21: a 12 MP and a 48 MP JPEG and an 8000 x 6000 PNG kept at
  1920 x 1440 (0.10, 0.15, 0.29 s), an 800 x 600 one kept as it is; the context lost (WEBGL_lose_context) showed the
  message and sent "WebGL context lost, heap 94 MB, own picture on".
  It keeps that message when the context comes back (the user, 2026-12-22, #436), though three could draw it again. The
  choreo viewer instead draws again by itself on `webglcontextrestored` (#436): three rebuilds its programs and textures,
  and LiveStage asks for a frame (a paused view drew only on a change: black until a play, scrub or resize) and has the
  venue redraw what it drew once and keeps: the decoded probe cubes (from their kept face images), the realtime probes and
  the pools' depth. A texture cap (`textureCap.ts`) while the context is lost leaves the texture at full size, as its
  read-back would be zeros. Checked 2026-12-22 with WEBGL_lose_context, paused, at fes-20251031 700 s, fes-20260330 2900 s,
  fes-20240731 680 s and fes-20250629 1500 s (1–3 decoded probe cubes each): the frame after restoring matches the one
  before to 0.001% of pixels. The story reader came back by itself.
- **Costumes** are the choreo viewer's (`3d/costume/` since #176, `live_costumes.json`), built by `src/live/costumeKit.ts`,
  which LiveStage uses for its rigs too (moved out of LiveStage in the same change): game looks, the face rig, the
  grafted head of a `+` link, cloth, ASTC where the GPU takes it, textures capped at 512 px on touch screens. One
  costume kept on a phone, three elsewhere (as the costume picker's preview). A grafted head's body stands at the head's height, as in
  the choreo viewer (2026-12-20, the user's ask: the same in every viewer; "She stands at the head's height" above):
  `CostumeKit.bodyScale` into `buildModel`, a performance's solver on `scaleBody(av, s)`, and the model's
  `restHipsHeight` times s so `retargetMotionClips` lifts or lowers a story motion's hips with the body. Standing
  motion: Ceras's head on Tsuzuri's outfit 1.296 m (her own 1.308 m, before 1.457 m), Hiromi's on Sayaka's 1.464 m (own
  1.451 m, before 1.351 m), feet 6 to 9 cm as each body's own; a performance (fes-20260330, 40 s) Hiromi's head 1.161 m
  against her own 1.146 m.
  **Anyone's outfit** (2026-12-21, part of #161's remaining work): the Outfit window's "whose" filter (the Motion
  window's dropdown of members, without All) lists another member's outfits, and picking one puts it on with the chosen
  member's own head and hair: the choreo viewer's cast editor's Head & hair the other way round (there the outfit
  stays and the head is picked; here the member is her head, so the page's colour, name plate and face pictures stay
  hers). The head is the costume her face comes from now (`faceOf` of what she wears, so the hairstyle of the last of
  her own outfits she wore), and the worn key is `rigKey(outfit, head)`, a link's `c=101a1+301d1`; one of her own
  outfits is worn whole. Another member's tiles carry that member's badge. Her build stays the outfit owner's, and
  anything modelled onto the outfit (hats, ornaments) comes with it.
- **Motions** are the 2522 story motions in `3d/metadata/motions.json` (`mot_00_*` 2090, `mot_01_*` 411,
  `mot_02_*` 21; 29 have no name there and show their id), most used first, filtered to the ones the story gives
  her. In English their names are `public/data/motion_names_en.json` (since 2026-12-30, the user's call: all 1,929
  distinct names, machine translation, credited; `src/i18n/motionNames.ts`), and the search matches the English or the
  game's Japanese; the member filter and the play bar's dancer read by given name. Each row has a thumbnail, the motion as a loop (2026-12-18, the user's pick over stills): 12 frames a second of
  it (8 to 36; 8 in all looked laggy) in one strip (`3d/motion_thumbs/`, `scripts/render_motion_thumbs.mjs`), rendered in the viewer on the member whose
  motion it is (the name's prefix, else Kaho if she uses it, else the first of the cast who does) in the outfit the
  viewer gives her, from the hips up (a whole body was too small at 48×60 px to read a gesture), following her across
  the floor (framed round the whole walk, a walker was tiny), the cloth stepped on frame to frame, over white, blink off. The list slides the strip a frame a step over the motion's length, held to 1–4 s; reduced
  motion shows its first frame. Rendering took about 0.5 s a motion with the store's files on this Mac; live previews
  were ruled out (a page of 120 rows would fetch about 90 MB of motions). Each character opens on her own
  `<name>汎用` pose the scripts use most (Kaho 30011 花帆汎用2, 748 lines;
  Izumi, Ceras, Maika and Aoi have none and get the costume picker's shared `立ち汎用` poses). They play as a script's
  playType 2 does (`storyMotion.ts`): @a once, then @l on repeat, with the breathing layer at the costume picker's
  weight (0.5). The standing poses' @a is 0.6-1.3 s (the move into the pose) and their @l 0.3 s (the pose held): the
  game keeps a held pose alive with the breathing layer (2.47 s) and the blink, so the play bar's clock is @a then
  one breath (or the @l if longer), and Repeat goes round that. The first version's clock was @a plus one @l: Kaho's
  costume-picker pose (90171, started in its @l) ran 0.3 s. `storyMotionClock` (storyMotion.ts) pauses the actions and
  sets their time from the clock each frame, all inside the AnimationMixer.
- **No props with a story motion**: no game file links a motion to a prop (a script attaches props with its own
  commands, [キャラ小物直接表示] / [キャラ小物表示], and plays motions separately), so a story motion plays with
  nothing in her hands. A version that inferred them from how often the scripts held each prop during each motion
  (`build_motion_items.py`, `motion_items.json`) was removed on 2026-12-18 at the user's decision: only props the
  game's data names directly are shown (a performance's `items.json`).
- **The live's stage** (View → Room → "The live's stage", 2026-12-21, #161's remaining work; shown while a performance
  plays): the live's own venue behind the members dancing it, drawn by the choreo viewer's own code (`LiveVenue`,
  moved out of LiveStage for it: the stage GLB and its materials, the timelines' lighting, moving lights, screens, timeline
  props and effects, the venue's own particles, the crowd and its penlights, bloom), stepped at the song's video time
  (`src/characters/liveSetting.ts`). The members keep the viewer's unshaded look: the timelines' avatar tracks
  (CharacterLighting) tint them as in the choreo viewer, less the shadow-step values. Phones get the choreo viewer's
  phone quality (Light: no moving lights, bloom or crowd), computers its Game. It replaces the room (one is freed before
  the other loads: a room's and a venue's textures are never both held) and the picture waits; the venue is freed whole
  (`LiveVenue.release`: model, textures, probe cubes, the moving lights' targets, the lighting's textures, screens, crowd,
  bloom targets, the toon light globals put back) when it's turned off, another live comes on or the performance ends
  (the room choice then goes back to the picture). Its venue is in the stage's own space, which is the floor's while
  the dancers stand in the recording's formation from the stage's middle: with it on, everyone dancing does
  (`Performance.centred`, their stands at the origin), even one dancing alone. Links say `room=live` (the picture while
  no performance plays). Measured 2026-12-21 (fes-20260330, 3d_stage_39, Kozue dancing Aishii, local store; the probe
  of `scripts/viewer_room_memory.mjs`): in, lit and batched 0.7 s at phone size and 0.8 s on a desktop window; at phone
  size (390 x 844 at 3x, Light) it adds 229 MB (GPU 215 MB, textures 207 MB, all but 13 MB plain RGBA from the venue's
  WebP), on a 2x desktop (Game, bloom) 435 MB (GPU 402 MB, textures 309 MB); 60 frames a second playing in headless
  Chrome on this Mac either way. Turned off it gives it all back: three cycles on and off end where they began.
- **Live camera** (View, while a performance of a live with one plays; 2026-12-21): Stream is the broadcast's own camera,
  as the choreo viewer's On air plays it (`OnAirCamera`, src/live/onAirCamera.ts, moved out of LiveStage for it: the
  switcher's fixed, virtual and cameraman cameras, its Timeline cuts to the song's camera, its Target shots following a
  member), Song the song's own timeline camera alone (the lives with `timelineCameras`: fes-20251031, fes-20260330, and
  fes-20251228 since 2026-12-30);
  With×MEETS and all 20 Fes×LIVEs have Stream (camera.json: the five ALST concerts and fes-20231228 and fes-20240131
  since 2026-12-28, the other 13 MRS concerts since 2026-12-31).
  The song cameras' base points and the Target shots read the
  bones of whoever dances the parts they track (`Performance.boneAt` away from the playhead), so with the same members
  dancing they frame as the stream does; a part no one dances is missing to them (the game's missing-member fallback).
  As with the live's stage, the dancers stand in the formation from the stage's middle. Orbiting is off meanwhile; a
  shot, an angle, the lens, the fan cam or a view of one's own leaves it, and so does the performance's end. Links
  say `lc=stream` or `lc=song`.
- **Lives** (Motion → Lives, then Fes×LIVE or With×MEETS): any live of that kind with a recording (`live_index.json`'s
  `viewer`, newest first, hers first), then whose part and which song (or a With×MEETS chapter, `src/live/setlist.ts`,
  the choreo viewer's setlist). Each song has its own slider: on the one playing it scrubs, on another it starts that
  song from where it's let go. Picking another member while a song plays carries on from the same moment without a
  pause: the live's motion, lip and helper-bone chunks are shared by every performer of it (one `LiveData` per live in
  `performance.ts`), so only her avatar and face are new. Until those (and the live's expression and prop tracks, and
  the models of the props she holds then) are in, she holds the last performer's frame, props and all, and the next
  performer comes on whole: before 2026-12-17 she danced for about 0.6 s without her own avatar (no hand IK, the wrong
  ground scale) and then popped (an 18 cm jump of the right hand with a 600 ms avatar fetch). A live's chunks and
  tracks are let go of (`releaseLive`, downloads aborted) once the stage is on another live or a story motion; a
  failed `expressions.json` / `items.json` fetch isn't kept (a 404 is: the live has none), so the next performance
  of the live asks again. A performer with no frame at the playhead (off stage, or not in that song or chapter) isn't
  drawn, as the game doesn't draw her, with a note; one who isn't there when the song begins dances round where she
  comes on. `src/characters/performance.ts` poses the shown costume from that member's recording with the choreo
  viewer's own pieces: the motion, lip and helper-bone chunks, the humanoid solver (`writePose`), the expression track
  (`expressionRemap` onto another character's face), the recording's blinks (its switch packets, as the choreo viewer plays them: `switchBlink`) and the hand props the stream spawned
  (items.json, ItemSyncTransform's world-position-and-rotation hold). Placed as LiveStage.stageRoot places her (the
  spawn's root rotation, the height by the shown body, the ground by the recorded one), less where she stood when the
  song began. On another character's body her arms take Unity's humanoid hand IK onto the performer's own hand goals
  (`handIk.ts`, as the Project Sekai stand-ins do): the muscles alone put a narrower body's hands closer together, and
  hands that met (clasped, on the hips) part. Story motions don't need it: their retargeting lands every member's hands
  within about 1 cm of the game's own per-character solve (`retargetMotionClips`). The live's `audio.m4a` is the clock
  (the stage follows `currentTime`; the play bar moves, pauses, loops and speeds it); a browser that won't play sound
  before a tap counts frames silently and plays from the next tap. While a preset shot is on, the view slides across
  the floor after her hips; the Face section's expressions wait (her face is the recording's). The play bar's fan cam
  is the game's own player idol camera on her (`src/live/idolCamera.ts`, `IdolTargetingCamera`, dragged, pinched or
  wheeled round her as in the choreo viewer), its picture fitted into the part of the stage the panels leave open (a view offset, so a
  phone's open panel doesn't hide her; refitted as a panel opens or closes, paused too). The game's camera works in
  the stage's world (`IdolFrontCraneCamera.FollowTarget`, 5.1.0 RVA 0x4425664: `position` = the SmoothDamped head +
  the player's track `gapVector` + `defaultWorldPositionFromIdol`, which the class constructor sets to
  `Vector3.forward × 5`; `localRotation` under AudienceRoot's 180° from the head's angles in its own frame,
  `CalculateDefaultLocalRotation`), so it doesn't turn when she does. Here that world is her stand: the camera runs
  in the frame of where she was moved and turned to and is carried out with it, so it stays 5 m out along her
  turned +z (measured 2026-12-17: head to camera (0, 0, 5) m in her frame after moves of up to 7 m and turns of
  90°; before, a 90° turn put it at her side, and 7 m out it lost her). The focus area and the arena view are the
  live's stage: her stand's frame plus where the song's start put her (`Performance.stageOffset`: the spawn's root
  and her first position, as `LiveStage.stageRoot` places her). Off it (hips beyond ±5 m x or ±10 m z, the game's
  `focusCameraAreaLimit`) the camera waits at the arena view, as the game's does: in KNOT (fes-20231129) Kozue sits
  out at the side, about 6.7 m from the centre, and the fan cam on her shows the arena view without her. While it's on, the View panel shows no shot or angle; a shot, an angle or the lens leaves it. Links: `live`, `song` (its place in the setlist from 0), `by` (the
  performer's `cast` letter) and `fan=1`.
- **Several members on stage** (phases 1 and 2 of the user's ask, 2026-12-18, after Cleista's "On stage" bar, read from
  its `cast.js` / `cast-ui.js` / `page.js`, and Unity's and Blender's list-plus-selection): under the header, a face per
  member (her select card's, in a circle; the chosen one ringed in the game's gradient, with × to take her off) and +
  ("Add member +" while she's alone, the user's wording), which opens the Member window as "Add a member" (Esc, another tab or + again stops). She comes on 0.7 m right of the
  rightmost member (Cleista: 0.62 m), in her latest live's outfit, her own standing pose, smiling. Tap a member on the
  stage to choose her (with Move on, dragging one chooses and moves her). Every window, the keys and the ring / lift
  handle / floor grid act on the chosen one; the page keeps the others' outfit, motion, expression and blink and swaps
  them in when one is chosen (her motion goes on, not restarted). The stage (`characterStage.ts`) holds an `Actor` per
  member (her models, what drives her, her stand, shadow, expression and her own motion clock); play / pause, speed,
  camera, background and controls are shared. **Members in the same outfit share its GLB** (#387, 2026-12-23, PR #475 on `agents/p2-161`, in
  the beta): `CostumeKit`'s `share` (the character viewer only) loads each costume GLB once, keeps it at rest undrawn,
  and gives every model a copy (`copyOf`: SkeletonUtils clone, materials copied with the same textures, object space
  rebound, skeletons shared within the copy as in the GLB); cloth, face rig and pose are each model's. The GLB is freed
  with the last model holding it, a grafted head's donor GLB with it. Measured in Chrome (Metal, ASTC), Kozue's
  3001102102 twice: GPU textures 69 → 46 (the second member's 9 bone textures and her shadow remain), costume textures
  30.2 → 18.2 MB, geometries 22 → 14, JS heap 146 → 102 MB, the second member ready in 37 ms against 58 ms from a
  local server; one changing outfit (with phones' one kept model) or leaving disposed none of the other's 21
  textures and 10 geometries. **Each member's motion runs on its own clock** (2026-12-19, the user's
  ask): a motion starts from its beginning when it's picked, whatever the others are at, loops on its own length,
  and the play bar shows and scrubs the chosen member's (a performance's clock is its song's). A motion, a song or a saved look picked while paused plays
  (2026-12-21, the user: so it's seen whole); a link or a saved scene opened paused stays paused, and a dancer's part
  switched mid-song keeps the pause. With Repeat off each
  one holds at her end and the stage pauses when all have; play then starts again whoever is at her end. Each one's
  blink runs on her own clock. At most 3 members on touch screens, 6 elsewhere (Cleista:
  2 / 4 / 6 by its graphics setting); no height scaling (the game's models are at their own heights). Links carry the
  group (`w`, `si`, below; 2026-12-18).
  **Line up, everyone in a shot, lock places** (phase 3, 2026-12-21): View → Where they stand → Line up puts every
  member in a row across the floor in the bar's order, 0.7 m apart (the spacing a new member comes on at), centred on
  the stage's middle, all facing the camera's front, each at the height she was lifted to (`lineUpPlaces`,
  `src/characters/group.ts`); it waits while several dance a live (the live places them). Shot → Everyone (with others
  on the stage) fits all of them as Full body fits one: each member's full-body box from `shotBox`, joined as the view
  sees them (`groupBox`: lowest foot to highest head, leftmost edge to rightmost across the view, the camera backed off
  by how far the nearest stands in front of the middle), the angle from the way they face on the whole, refitted when
  someone comes on, goes or lines up, and following the middle of their hips while they dance; links say `v=all`.
  Checked at 1280 x 800 and 390 x 720 with three members (one lifted 0.5 m): every member's body box inside the part of
  the stage the controls leave open (desktop, window closed: x 306–877 of 1180, y 169–703 of 147–732). Lock places
  (a checkbox there; links `lk=1`) stops drags, the arrow keys, Q / E, Page Up / Down, the rings and the handles from
  moving anyone: a click still chooses a member (without turning Move on), the view still turns, the move button over
  the stage shows a lock and says how to unlock, and Back to centre and Line up wait. Checked: places unchanged to the
  millimetre after keys and a drag on her, the camera turned by the same drag.
  **Lives danced by several** (phase 4, 2026-12-21): a song picked in Motion → Lives is danced by everyone on the
  stage, each her own recorded part where she performed in that live, else a part no one else dances (in the
  recording's member order; with none left she keeps her story motion), all on the song's one audio and clock (the
  play bar and a seek move them together). Whose part sets the chosen member's: whoever danced it takes hers, from
  where the song is (a chip marks the parts others dance). A member who picks a story motion leaves the live alone,
  standing where she was dancing, turned as she was, while the others dance on, and the play bar shows her motion's
  name, length and clock while she's chosen (2026-12-21, the user; the song's audio and the live's stage go on by the
  dancers' clock); one added mid-song comes on in her
  own part (or a free one) at the song's clock; the last one out ends it. Each is a `Performance` of her own sharing
  the live's chunks (releaseLive waits until no member dances it), so members in someone else's costume dance with
  hand IK as one alone does. With two or more dancing, each stands where her recording puts her on the live's stage,
  as `LiveStage.stageRoot` places members (the spawn root plus her body position times the recorded body's ground
  scale; `Performance.centred`): the stage's origin goes on their shared stand, which starts at the stage's middle
  (or the stand of one already in the formation), so the members keep the broadcast's formation; one dancing alone
  still dances round her own spot. Checked 2026-12-21 against the choreo viewer itself on fes-20240429's first song
  with Kaho, Sayaka and Rurino: their hips within 2–7 cm of `LiveStage.positionAt` for the same members at 12, 31.4 and
  75 s (the body position against the hips bone), the formation 4.3 m wide with Rurino 3.4 m back at 12 s; clocks equal
  after a seek; Izumi, who isn't in that live, added mid-song took Kozue's part on her own body. Links write a dancing
  member's `w` motion as `@` and her part's letter (`w=301d1~@d`), and `live` and `song` without `by` when the chosen
  member doesn't dance it; a link, the scene come back to and a saved scene bring the same parts, places and clock back
  (checked with a 4-member scene). Which part a member who didn't perform takes is ours (docs/data-not-from-the-dump.md).
- **Keyboard shortcuts** (added 2026-12-18 at the user's ask, as the choreo viewer has them): ? or the keyboard button
  among the stage's buttons (not on touch screens) opens the choreo viewer's `ShortcutsDialog` with the character
  viewer's keys (`SHORTCUTS` in `CharacterViewer.tsx`, its key handler the source of truth, and undo's in
  `sceneHistory.ts`) and mouse gestures.
- **Where she stands** (the move button on the stage, as Cleista's viewer has it; View keeps Back to centre and the
  floor grid, its Move her button and Height slider removed at the user's ask on 2026-12-18; read from its `cast-keys.js` / `cast-pointer.js`
  on 2026-12-17): the arrow keys step her across the floor as the camera sees it (5 cm, Shift 25 cm) and Q / E turn
  her (5°, Shift 15°); with Move on, dragging her moves her and dragging the ring at her feet turns her (other drags
  still turn the view). That works with Move off too wherever her feet are on the screen (added 2026-12-18 at the user's
  ask; Cleista's viewer, its `stage.js` read that day, does it only with more than one on the stage, but the user
  expected it alone too): a tap on another member chooses her where a drag on her still turns the view, and a close
  shot, which she fills, keeps its drags for turning the view. A click on any member (pressed and let go within 8 px,
  the chosen one too, in any shot) chooses her and turns Move on (2026-12-20, the user's ask); a press on her with
  Move off moves her only once it has gone 8 px, so a click doesn't nudge her. The ring shows with Move on only (the user's call, the
  same day: it had shown whenever she could be dragged), so turning her by the ring is Move's; Move also adds the handle
  and the floor grid, and moves her in any shot. A drag from a low camera runs on a plane tilted up to 30°, so it doesn't fly to the horizon.
  She can be lifted off the floor, 0–3 m (added 2026-12-18 at the user's ask, to sit her on something or line her up
  with a background; Cleista's viewer has no height: its `cast.js` `cleanPlace` keeps x, z and yaw only, checked the
  same day): Page Up / Page Down (5 cm, Shift 25 cm) or, with Move on, the lift handle, a round
  knob with up and down chevrons on a rod standing on a disc on the floor beside her (the camera's right of her, 0.6 m out, pulled
  in to stay on a phone's screen, 40 px on screen, and along its rod to stay between 90 px from the top and 120 px from
  the bottom (or the turning ring's radius above the play bar and tabs, if that's more); a mouse gets an up-and-down cursor over it). At the rod's foot a second knob, four arrows, slides her
  over the floor as dragging her does (added 2026-12-18 at the user's ask, for when she's hard to grab: a close shot,
  behind someone; Unity's and Blender's move gizmos have the same, a handle for the floor's plane beside the axis arrows,
  where Cleista only drags the body); it climbs the rod where the floor is off the bottom of the screen, with the lift
  knob kept 72 px above it. Round it a turning ring (added 2026-12-20 at the user's ask: lifted onto a staircase with
  the camera level with her feet, the floor ring went edge-on and couldn't be caught): it faces the camera, so it's
  always a full circle (96 px across, caught 32–56 px from the knob's middle), and a drag round it turns her by the
  angle it sweeps on screen round the knob, clockwise on screen turning her clockwise as seen from above. That's the
  view-facing rotate ring Unity's and Blender's gizmos have and Blender's R, which measures the turn on screen round
  the pivot (from memory: the docs couldn't be read that day; Cleista, read in its `cast-pointer.js`, only has the
  floor ring, its camera mostly looking down and its people never lifted). Checked at phone size with her lifted 1 m:
  a quarter turn round it turned her −90.0° without moving her, and the knob inside still slides her. The 72 px leave
  room for the ring under the lift knob, and a mouse gets a four-way cursor (on her too, and a flat looped arrow over the ring, the
  level loop of Lucide's `rotate-3d` icon, the user's pick over Material's "360", as an SVG cursor since CSS has no
  turning one; added 2026-12-18 at the user's ask). The rod keeps clear of what covers the stage's right
  (the rail, an open window) and comes in over her where outside the ring would be off the screen. A chevron fades where she can't go on (down at the floor, the
  user's pick after a day of letting her sink below it; up at 3 m). With Move on the floor shows as a grid of 50 cm
  squares round her, fading out by 3 m (white lines edged in dark), which stays on the floor when she's lifted; View's "Floor grid while moving her" turns it off (asked for the same
  day; kept in localStorage `characters:floor-grid`). The ring
  goes with her feet; her shadow stays on the floor, fainter the higher she is. Links carry it as `at=x,z,yaw`, with a 4th
  value, her height, when she's lifted.
- **Cloth** steps with the clock. After a jump (scrub, a new costume or motion) it's reset and run through the
  motion's 0.6 s before the new time at 60 Hz, so a paused frame shows it hanging as if it had been playing; while
  the play bar is dragged it only resets, and the run-up waits until the drag has been still 200 ms (as LiveStage's
  scrub LOD, #167).
- **Face**: the face rig's own expressions (the game's Japanese labels, the key in words beside them), each shown as
  a picture of her face rendered from the costume on stage (`CharacterStage.renderFaces`: front on, eyes open, drawn
  in one go on the stage's canvas when the Face section opens), her blink on the motion's clock (so a paused frame doesn't blink): story mode's, every
  `BlinkInterval` of her EmotionData (`src/live/storyBlink.ts`; docs/story-reader.md "Expressions, blinking, lip-sync"),
  where the expression allows it (`ableBlink`), since the game blinks a live costume only on a stream's switch packets
  (since 2026-12-22; before, a made-up schedule). The costume picker's preview does the same. The mouth stays at rest.
- **Light presets** (View → Light, 2026-12-21, part of #161's remaining work; `src/characters/lightPresets.ts`): Photo
  Studio has no light presets (`src/live/photo.ts` is picture shapes and the lens), so they're the lights the game
  itself puts on the members, through the toon shader's own shadow steps (each material's stored `_1stShadowStep`,
  `_2ndShadowStep` and their `ShadowFather`s, kept on the material when a preset first touches it, put back when it's
  lit) and `setToonLighting`, the same globals the story reader and the live viewer set. **Unshaded** stays the
  default (above). **Story**: the story scene's light (level9 `StoryScene.directionalLight`: white, intensity 1,
  rotation (0, 0, 0), from the camera's side) with the story scene's ambient probe, as StageCanvas's `STORY_LIGHTING`;
  (0, 0, 0) is also the scripts' most common `[ライト回転]` (850 of the 2,131 in the compiled scenarios, counted
  2026-12-21). **Side light**: `[ライト回転]` (0, 90, 0), the commonest side one (41; (0, 270, 0) 35). **Backlit**:
  (0, 180, 0), the scripts' second most common (229). **Concert**: a venue's `ChLight` (white, intensity 1, world
  (45, 180, 0), no ambient: `LIVE_LIGHTING`) with the faces as every concert timeline in the dump sets them
  (`concertFaceShadow`'s values: the face's own step off) and the shading elsewhere. **Room**: the same ChLight, as
  the live viewer lights members in a With×MEETS room, with the shading on the faces too (a room has no timelines, so
  nothing takes the face's step away). The viewer's world is the live viewer's (Unity's mirrored in x, she faces +z
  and the front camera looks back at her), while the story's camera looks along +z at characters facing it, so a
  story rotation turns 180° about y to light her from the same side (`storyLight`). The light is the toon shaders'
  global, so the story sets around her (lit through `storyPropLighting` by the same light) follow it, as they follow
  `[ライト回転]` in the story reader. `[ライト光源色変更]`'s colours are left out: the scripts use it 6 times (a warm
  (1, 0.926, 0.882) in 104期 Episode 13, a 0.6 grey once). Links say `li=story` (`side`, `back`, `concert`, `room`).
  Checked 2026-12-21 in the viewer (headless Chrome, Metal, Kaho's live costume 01): each preset puts the materials'
  own steps back (her costume's `_1stShadowStep` 0.3, her brows' 0.062 / ShadowFather 0.227 / `_2ndShadowStep` 0.5),
  Unshaded and Concert take them away (all, or the Face slots' only), and the pictures show the side and back light's
  shadow colour on the side away from the light.
- **Voice lines** (Face → Voice, 2026-12-21; `src/characters/voiceLines.ts`, `LightVoicePose.tsx`): her story lines
  with their voices, in the story's order, the Japanese, the reader's English and the part's name, a search over all
  three, 80 rows at first and More; a tap plays one, another tap stops it, and one line plays at a time (another
  member chosen stops it). The lines are `public/data/story_lines/<characterId>.json` (`scripts/make_story_lines.py`,
  shared with Save's "With a line"), which since this change also carry each line's voice: the clip's id less
  `vo_adv_` and, where the clip holds several lines (`voiceTotalParts` > 1), the line's stretch of it (12 files,
  5.8 MB, Kaho's 1.09 MB, 331 kB gzipped). Every one of the 32,249 voices the lines name is in the bucket's
  `story/voice/` except 2 (`vo_adv_10400603_0200_m1043_01@hime`, `vo_adv_10500608_0759_m1041_01@ginko`, not in the
  bucket either: those lines are listed without a voice and left out of the list); nothing needed uploading. Maika
  and Aoi aren't in the story, so they have none. Played through Web Audio (fetched, decoded, a buffer source), as
  the story reader plays its voices. Her mouth moves as story mode moves it (`Tecotec.EmotionHandler.PlayABLip`,
  docs/story-reader.md "Expressions, blinking, lip-sync"): while the voice is audible, every `LipInterval` (0.125 s)
  the `LipVowel` shape (`Face_.Mouth_A` for most) is set to a random entry of `LipWeights` (never the same twice
  running) over her expression's mouth, and it goes back 0.2 s after the last flap; her `Base` LipABData from
  `3d/emotions/emotion_<name>.json` (Kaho [0, 40, 70]), "audible" being the reader's own gate (the voice's RMS
  over 0.08, StageCanvas `VOICE_AUDIBLE_LEVEL`). The live costumes' faces have the same blend shapes, so the flap
  goes on top of the live face rig's expression. While she dances a live the voice plays without the flap (her face
  is the recording's). Checked 2026-12-21 (390 x 720, headless Chrome): Kaho's list showed 6,609 lines, 80 rows; a
  tap on the first played it and `Face_.Mouth_A` took 0, 0.4 and 0.7 over 2 s. Left out: the card voices (`gacha/card-voice/`, on the gacha branch; the masterdata has no text
  for them) and the game's home and system voices (not exported).
- **Edit pose** (the bone button over the stage, 2026-12-21; `src/characters/poseEdit.ts`): bend her joints by hand
  on top of what she plays. Dots on her joints (the avatars' humanoid bones: head, neck, upper chest, chest, spine,
  hips, shoulders, arms, elbows, hands, legs, knees, feet; the avatars map no fingers), the picked one bigger, bent
  ones in the accent colour; tap or click one, or pick it in the window's list, and three's `TransformControls`
  rotate gizmo (as Unity's and Blender's) sits on it in its own axes (1.5× on touch screens). The window also has the
  picked joint's turn about its X, Y and Z as sliders (the gizmo's red, green and blue), Reset joint and Reset pose.
  While it's open a press on the stage never grabs a member (a dot picks, the rings turn, the rest turns the view)
  and taps don't hide the controls. A bend is a rotation in the joint's own frame after the motion's: an additive
  action on her AnimationMixer (`PoseLayer`: one QuaternionKeyframeTrack per bent joint holding the bend, as
  `makeClipAdditive`'s output holds a delta), so the mixer writes motion × bend and a story motion goes on playing
  under the bends. A performance is written by the humanoid solver outside the mixer, so the action is stopped before
  the solver and started after it, which makes the mixer take the solver's pose as the one it bends (an action that
  starts saves its bones' values: `saveOriginalState`). The gizmo's turn (world) goes onto the joint conjugated by
  its parent's world rotation, so a mirrored parent stays right. Bends are per member and stay on whatever outfit
  she wears; undo, saved scenes and links keep them, only the bent joints: `po=hd10,0,-5_ra0,0,45` (a code per joint,
  degrees, one decimal at most; a `w` member's as its 7th field). Checked 2026-12-21 in the viewer (headless Chrome,
  Metal, 1280 x 800 and 390 x 720): a 30° gizmo turn about four axes on the right arm, the head, the left knee and the
  hips left the joint's world rotation within 0.07° of the gizmo's; with a story motion playing, the bent head's
  rotation was the motion's times the bend within 0.04° at five moments; a performance (fes-20231030, Kaho's part) with
  `po=hd0,30,0` turned the head 30.00° from the solver's pose and came back to the same rotation (0.03°) after the
  bend was taken off and put on again; a click 5 px from the left knee's dot picked it; a slider set the arm's X; the
  link opened with the same four bends.
- **View**: Full body / Upper body / Face fit a box measured from her bones (feet or the floor to the top of the
  head or a raised hand; hips up; neck up), in the part of the stage the header, window, rail, play bar and tabs
  leave open. Angles are relative to the way her shoulders face; ¾ right and Side put the camera to the viewer's
  right. A shot or angle picked (and Reset view) swings the camera round to it over 0.6 s, eased in and out, as
  Cleista's framing buttons do (2026-12-22, the user's ask; `CharacterStage.frame`'s `glide`): the angle round her the
  short way, the distance and target eased between, and it lands where the cut would; a press on the stage stops it
  where it is, and reduced motion cuts. On a dancing performer the glide's two ends follow her as it goes (2026-12-24,
  #506): before, it eased to a stop where she had been (0.04 m/s) and the follow then pulled it on at 0.1–0.3 m/s, a
  bounce. The lens slider is Photo Studio's (`src/live/photo.ts`). With others on the stage, Everyone fits all of them
  (above, "Several members on stage"). **Keep her size** (on by default, 2026-12-21,
  `CharacterStage.setLens`; localStorage `characters:keep-size`): the lens dollies the camera along its line to the
  view's target so distance × tan(half the field of view) stays, a dolly zoom: she stays the same size and only the
  perspective changes. On by default because a scroll or pinch already zooms (it moves the camera in and out), so a lens
  that also zoomed did the same thing twice, and because a shot's fit (frame: distance as 1 / tan) already gave that
  distance on any refit (a resize, another member), so a zoomed lens jumped back on the next refit. Off, the lens
  zooms as before. Matching the picture's floor sets the lens without moving the camera, and a long lens can take the
  camera past the orbit's 30 m (a phone's full shot at 200 mm is 36 m out; up to 80 m, the far plane's 100), so in a
  room the camera can end up outside its walls. Measured 2026-12-21 (1280 x 800, a still pose): her height on screen
  484 px at 31 mm, 486 at 85 mm, 477 at 14 mm, 487 at 200 mm, 483 at 35 mm; with it off, 85 mm made her 1173 px.
- **Big pictures are drawn in tiles** (captureStagePng, `camera.setViewOffset` per tile, past 4,096 px with the
  supersampling): the backdrop keeps the placement it has on screen while they're drawn (`renderOnce`'s `tile`), where it
  was fitted to each tile and so drawn again in every one, side by side (the user's report, 2026-12-21; reproduced by
  capping the tile size at 1,024 px, fixed the same way).
- **Save PNG** is `captureStagePng` (the choreo viewer's), see-through when View → Background is **Transparent**
  (2026-12-20, the user's ask, after a tester asked for transparent screenshots: a background choice, not a Save
  option; the stage then shows a checkerboard, 10 px squares, instead of its colour; links say `bg=transparent`): each tile drawn over black
  and over white and the alpha worked out from the difference (the canvas has no alpha, as LiveStage's, because
  the game's opaque shaders write alpha that isn't coverage).
- **With a line** (Save, 2026-12-21; #161, the idea from AkaakuHub/llll-view, whose look isn't used): a story line and
  the speaker's name drawn over the saved (or copied) picture as the game's story shows them, typed or picked from her
  own lines in the story. Everything is the game's message window, read that day from the 5.1.0 APK's built-in data
  (`assets/bin/Data/data.unity3d`, resources.assets, with UnityPy and the IL2CPP type trees, as "Game UI scenes"):
  `StoryLandscape`'s `UI` canvas scales a 1920 x 1080 reference (Scale With Screen Size, Expand); `StoryUIWindow`'s
  `Message` (across the window, 315 high, 75 up; 52, line spacing -26, centred, bottom aligned over a 65.51 bottom
  margin) and `Name` (1920 x 140, 15 up; 40, centred) are TextMeshPro in `KleeOne-SemiBold SDF` with **no window art
  behind them**, white on the `KleeOne-SemiBold SDF_ADV` material (face dilate 0.2, a black outline 0.2, no underlay);
  their `UITextSetupper`s are ManualSetting, so the prefab's values stand. `StoryUIWindow.SetMessage` (RVA 0x416E9F8)
  writes the name as `"[" + name + "]"` (its two string literals, read through the .so's relocations into
  global-metadata.dat). Klee One's face info (the font asset, 32 pt, 4 px padding): line height 1.448 em, ascender 1.16,
  descender 0.288. Through TextMeshPro's SDF shader the dilate and the outline's inner half cancel, so the white is the
  glyph itself and the black reaches 0.16 of the field's range outside it; taking the range as 2 × the gradient scale
  (`UpdateShaderRatios` sizes `_ScaleRatioA` so a sum of 1 reaches the 4 px padding), 1.6 atlas px, 0.05 em (2.6 px at
  52). Lines break at any wide character and between words, with the game's own `LineBreaking Following / Leading
  Characters` TextAssets (resources.assets). `src/characters/storyLine.ts` draws it (stroke, then fill); the window
  sits at the picture's foot, scaled by min(width / 1920, height / 1080), so on a picture that isn't 16:9 it's ours
  (the game's portrait mode has no message window, `docs/data-not-from-the-dump.md`); the window offers "use 16:9".
  Checked against 103 Ep10 Part 1's recording (line 20, 720p): the line's baseline and the name's within about 5 px
  of the game's at that size, the outline's weight alike (a first try at 0.8 atlas px drew it visibly thinner).
  The font is Klee One SemiBold from the APK (`scripts/export_novel_font.py --cut message`: the dialogue's and speaker
  names' characters, the novel texts', JIS X 0208 rows 1–47 and ASCII, 3,688 characters, 1.41 MB, loaded only when
  the option is on), falling back to the novel page's cut (which lacks 617 of the dialogue's 2,121 characters, 帆 and
  瑠璃乃 among them, so 6,293 of 37,887 lines would mix in another face) and then the system's Japanese face. The
  message cut is in the bucket since 2026-12-21 (`story/novel/KleeOne-SemiBold-message.woff2`, uploaded with the user's
  go-ahead). Her lines: `public/data/story_lines/<characterId>.json`
  (`scripts/make_story_lines.py`, from the scenarios: every dialogue line she speaks alone, in the story's order, with
  the reader's English where there is one; 12 files, 5.8 MB with the voices ("Voice lines"), Kaho's 6,609 lines 1.09 MB, 331 kB gzipped; Maika and
  Aoi have none), searchable, in Japanese or English (her English given name with it). The line shows over the stage
  where the picture will be while Save is open, and as a small picture in the window on a phone (the window covers
  the stage's foot, where the line goes).
- **Turnaround** (Save, 2026-12-21; `src/characters/turnaround.ts`, `CharacterStage.renderTurnaround`): the chosen
  member from the front, ¾ (45°), the side, ¾ behind and the back, side by side on white (see-through with Background →
  Transparent), each view level, full body, from one distance so she's the same size in all five, through a 100 mm
  lens (our choice: near flat, as sheets are drawn; the game has no such view). The others on the stage, the picture
  and the room are left out; her pose is the stage's at that moment. Each view is drawn over black and over white
  (unmatte, as see-through PNGs), the rows she fills in any view kept and each view's own columns, 5% margin, 7% gaps.
  Size 1× / 2× / 4× sets her height: 720 / 1440 / 2880 px (2×: a 3,399 x 1,548 sheet, 2.2 MB).
- **Video** (Save, 2026-12-21; `src/characters/recordClip.ts`): Her motion (a story motion's loop: from the end of its
  @a for one @l or breath, the part Repeat goes round, so it loops seamlessly) or, during a performance, The song (5, 10
  or 20 s from the playhead, with its sound); or A turn (the camera once round her in 6 s about the floor's up through
  her hips, her motion going on if the stage plays). MP4 goes through the choreo viewer's offline export
  (`exportLiveVideo`, whose stage type is now `VideoExportStage`: the character stage's `beginClip` / `clipFrame` /
  `endClip` stand in, posing each frame and stepping the cloth by 1/30 s, with the live's audio decoded and muxed as
  there) at 30 fps H.264, its short side 1080 px (long side at most 1920), the bitrate the export's High or less to
  stay under its Discord 20 MB. GIF is encoded here with gifenc (MIT, 1.0.3; a palette per frame, no dither) at 20 fps,
  short side 360 px. Both are of the picture's shape and drawn as Save draws (no ring, handles or grid); a see-through
  background records the stage's plain colour. The stage is paused meanwhile (the live's audio with it) and its
  clocks, camera and cloth put back after. Measured 2026-12-21 in headless Chrome on this Mac (Kaho's 花帆汎用2, 1280 x
  800): the loop 2.47 s, 74 frames, 1728 x 1080, 3.6 MB in 0.6 s; the turn 6 s, 8.5 MB MP4 in 0.9 s and 8.9 MB GIF
  (576 x 360, 120 frames) in 4.5 s; fes-20231129's second song from 30 s, 5 s with AAC (-17.7 dB mean), 7.3 MB; at
  phone size (390 x 844) the same as 888 x 1920 MP4s and 296 x 640 GIFs.
- **Links**: `?c=<costume code>[+<head code>]&m=<motion without mot_>&i=0&x=<expression>&bg=<number or none>`, kept
  in the address bar; Copy link adds `t`/`p` (paused there), `s`, `r=0`, `b=0` and the view: `v`/`a` (the shot and
  angle, fitted again to the screen that opens the link, so a desktop's Full body is a phone's too), or `cam`
  (target, camera, fov) once the view was moved by hand. With others on the stage each has a `w=c~m~x~at~flags~t` (her
  costume, motion, expression and place; flags `i` for i=0 and `b` for b=0; `t` her own clock, written with `p=1` as
  `t` is), in the order of the bar of faces, and `si`
  says where the chosen member, whom the other parameters are about, comes among them; the address bar keeps them too.
  Old links (one member) read as before. A member dancing the link's live has `@` and her part's letter for her `w`
  motion (since 2026-12-21: before, a link with `live` dropped every `w`); `live` and `song` without `by` say the
  others dance it and the chosen member doesn't; `lk=1` locks places; `v=all` is the Everyone shot.
  `src/characters/link.ts`.
- **Coming back, and saved scenes** (2026-12-18, the user's idea; with the group links, on one format): a scene is a
  full link's query string. The page keeps it in the browser (`localStorage` `characters:last`) whenever it's hidden
  or left (`visibilitychange`, `pagehide`: a phone may close a hidden tab), and `characters.html` opened with no link
  comes back to it (a link, or the front page's `who=`, opens what it names). Save → Scenes: Save scene keeps it under
  who's on the stage (`梢・花帆`), with a 160 x 120 picture of what the controls leave open (`CharacterStage.thumbnail`,
  drawn as Save draws, no ring or handles), up to 40 (`characters:scenes`); rename, delete, and a tap opens one as its
  link. New scene starts over with Kaho alone and forgets the scene left (saved ones stay). Cleista's viewer keeps its
  settings and "Saved views" (the camera and lens only) in the browser but not who's on the stage, read in its
  `page.js` the same day. `src/characters/scenes.ts`. `open=outfit` (any window's id) opens the page on that window and
  is taken out of the address bar (the front page's "All her outfits").
- **Favourites and looks** (2026-12-21, #161): a star on the outfit, motion, background and room tiles (over a tile's
  top left corner, shown with a mouse on hover or once starred, always on a touch screen; a motion row's at its end),
  in the game's accent `#73a1ff` rather than gold (amber is the site's warning colour, docs/ui.md). The Outfit and
  Motion windows get a Favourites filter beside "whose" (the starred ones, anyone's, newest first: another member's
  outfit goes on with her head as above), and View shows the starred backgrounds and rooms together over Room. A
  **look** is one member's outfit (with a grafted head), expression and story motion: Save look in the Outfit window
  keeps what the chosen member has on, and a tap on its tile puts it on her again (leaving a performance; the motion
  carries on where it's the same). Both live in localStorage next to the saved scenes (`src/characters/favourites.ts`):
  `characters:favourites` holds ids only (about 30 bytes each, at most 200 of a kind), `characters:looks` up to 30
  looks of about 150 bytes, with no picture (a look's tile is the outfit's own thumbnail, `live/costume-thumb/`, and
  the member's badge), where a saved scene with its picture is about 10 KB. Measured 2026-12-21 after a check run: one
  starred outfit, motion, background and room took 108 bytes, one look 174.
- **Undo and redo** (2026-12-21, #161): Ctrl/⌘+Z and Shift+Ctrl/⌘+Z (Ctrl+Y too), or the two round buttons that show
  once there's something to undo (in the top row with a mouse; under it on a touch screen, where the row is full).
  Based on the link, not on operations (`src/characters/sceneHistory.ts`): a state is the link's description of the
  stage (`LinkState`: each member's outfit, motion, expression, blink and place, background, room, floor, a
  performance) with the stage's id for each member; the page takes one when the stage has been the same for a 350 ms
  tick with nothing held down (a drag or a slider is one step) and her costume isn't loading, and undo puts an earlier
  one back where it differs: members it lacks come back on (a new stage id, which every state then takes), members
  it hasn't go off, each one's outfit, motion, face and place are set where they differ (a motion that's the same goes
  on playing), and the chosen member is the one chosen when that state was last on. Not part of a state: the clock,
  speed and repeat, the view (it moves on every drag) and which member is chosen (choosing isn't an edit). Up to 100
  states, for the visit only (a reload or a saved scene starts a new list). Checked 2026-12-21 in headless Chrome at
  1280 x 800 and 390 x 720: an outfit, a grafted outfit and a look undone and redone, a member removed and put back (in
  her outfit, at 0.7 m), her add undone and redone, a 1.5 m move by the arrow keys undone to her place before.
- Units and full names come from the masterdata (`units.tsv`, `unitcharacters.tsv`, `characters.tsv`) in
  `src/characters/cast.ts`.

## SIFAS dances in the viewer (`sifas_export.py`, experimental, beta only)

`scripts/sifas_export.py <music id> public/assets/live/sifas-so<id>` turns a SIFAS (School Idol Festival ALL
STARS) MV into a live folder that Hasu costumes perform (motion chunks, the MV's camera work as `camera.json`
for the On air view, the MV's lip-sync as lip/ chunks, an empty sub/ chunk, `audio.m4a`; no venue, eyes or
expressions). `--members` picks who dances which
part (centre first). A side quest: it's in the beta lane (`docs/beta.md`), not on `main`. Since 2026-12-19
`live/sifas-so1060` is in the bucket so testers can open `live.html?live=sifas-so1060` (the user's call; before
that SIFAS data stayed local, since the signer serves `live/` to anyone). Nothing on `main` links to it. The
sources and every format detail are in the script's docstring:
- Data: archive.org `ll-sifas-cdn-data` (decrypted JP masterdata, 51 MB: `masterdata.db`, `asset_a_ja.db`) and
  `love-live-all-stars` (the CDN packs one by one; a song's are ~25 MB). Cache in `.inspect-tmp/sifas/`. Never
  the 20 GB asset tars without asking.
- The member clips are **Transform curves on a generic rig, not humanoid muscle clips** (an earlier note said
  otherwise), so they're retargeted by world rotation onto each costume's Avatar and solved to muscles with
  `mrs_smd.HumanPoseSolver`. The formation is each skeleton's `Move` node, in metres.
- The MV's main timeline (`m_live_3d_asset.timeline`) holds one camera clip per shot (position, euler, fov; the
  camera looks down the animated object's **-z**) and a `Member<n>` group per position whose LipSync track's
  clips are `MemberLipSyncClip {index, weight}` (index 1-5 A/I/U/E/O, 6 N closed, 13 E2, 7/8 Smile/Laugh). The
  live costumes' face rigs play them (no expressions.json: the normal face). Eye, gaze and cheek aren't read yet. Some
  stretches have the legs keyed only every 0.82 s while members travel (1:26-1:31 in so1060: they glide); the
  MV's close-up shots there keep the legs out of frame.
- Song audio is a plain CRI ACB/AWB inside a metapack (no encryption, no HCA key).
