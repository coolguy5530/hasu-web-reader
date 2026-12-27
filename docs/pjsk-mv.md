# Project Sekai 3D MVs (`live.html?mv=`)

**On the site since 2026-12-27** (the user's go, `agents/sekai-mv-release`): the player at `live.html?mv=<id>` and its
song list, a view of the front page with no tab (`?tab=sekai`, `src/home/sekai.tsx`) that the footer's 「セカイにようこそ～」
stamp opens. It was on the beta from 2026-12-19 (slice `beta-slice/pjsk-mv`, retired with the release). The MV folders'
versions are a table of their own (`src/assetVersionsMv.ts`, registered by `src/mv/versions.ts`). The daily ingest runs
`main`'s code since 2026-12-27 (#639, below). The rest of this page is the history as it happened.

The plan, approved 2026-12-16, brings pjsk-hasu's MV player (Hasu members dancing Project Sekai's 3D MVs) into this
site as a "Project Sekai MVs" tab of the live archive. Its MV data comes from the game's own bundles, exported by us,
not from Cleista's exports (`assets.cleista.cc`), which pjsk-hasu streams. The section isn't linked until that export
exists. Phases: (1) exporter spike, (2) dance, camera, face, audio for every MV, (3) player port behind `?mv=`,
(4) stage and effects, (5) upload and launch, with new MVs ingested automatically from then on (below), (6) pjsk-hasu
redirected and archived. The work stays on its own branch (`pjsk-mv-spike`, PR #114 kept as a draft) until the user
says to merge. This page records what the
spike found (phase 1, 2026-12-16).

## Where the data is

- **Bundles**: `scripts/pjsk_fetch.py`. Names are listed from the JP mirror (`ls`, `--bucket sekai-jp-assets`), and
  bundles are fetched from the EN CDN (asset version 6.1.50.50 on 2026-12-16), de-obfuscated, into the main
  checkout's `data-inspect/pjsk/bundles/` (git-ignored). PJSK bundles carry no Unity version: UnityPy needs
  `FALLBACK_UNITY_VERSION = "2022.3.52f1"`.
- **Which MVs**: the JP mirror lists 245 under `live_pv/mv_data/`. The EN CDN serves 228. The other 17 answer 403
  (0550, 0586, 0610, 0630, 0631, 0641–0643, 0661, 0662, 0679–0682, 0705, 0706, 0728): newer songs, JP only for now.
  Since 2026-12-20 `pjsk_fetch.py get` asks the JP CDN for what EN refuses (`--region auto`, the default; JP app
  7.2.0, asset version 7.2.0.30, from Sekai-World's `sekai-master-db-diff` versions.json, the hash checked against the
  APK's own with `sssekai apphash`), and `master` adds the JP tables' rows for songs EN doesn't have (their vocal
  captions in English by type; titles stay Japanese, as EN has none). The 17 go through the same pipeline.
- **Per MV** (`<id>` = 4-digit music id):
  - `live_pv/mv_data/<id>`: `Sekai.Core.MusicVideoData`. Per position (`characterInfos`): `prefabType`,
    `isHeelOffset` / `defaultHeelOffset`, `motionInfo.motionType`, the props (`musicItemInfos`). Then `stageInfo`
    (stage id, penlight, decorations, lens flare / caustics / height fog / reflection switches), `cameraInfo`
    (sub camera), `postEffectInfo`, `cutinInfo`. The costume fields are empty: the player picks costumes.
  - `live_pv/timeline/<id>/{character,camera,stage,light,effect,penlight}`: Unity Timeline assets. For 0002 (ロキ,
    5 positions) they total 34.9 MB, almost all `character` (34.4 MB).
  - `music/long/<vocal assetbundleName>` (e.g. `0002_02`, the sekai version, from `musicVocals`): one CRI `.acb`
    (1.7 MB for 0002_02), still to decode.
- **Masterdata**: `pjsk_fetch.py master` (Sekai-World's EN mirror of the game's tables): `musics` 661 rows,
  `musicVocals` 1581 on 2026-12-16. MV 0002 has 3 vocal versions (original, sekai, another vocal).

## What the timelines hold (MV 0002)

- **Dances**: `motion_<id>_<pos>` and `motion_<id>_<pos>_male` (male-position variants), one per position. These are
  generic Transform clips at 60 fps (171 bindings, 120.05 s, about 6 MB each), not humanoid. Their 63 path hashes
  are CRC32 of paths under the body prefab's root `body`, all matching `Position/PositionOffset/Hip/…` in
  `live_pv/model/characterv2/body/<cc>/<nnnn>/<figure>` (e.g. `01/0001/ladies_m`; its bundle also holds `sit_body`,
  `guitar_body` and a `mdl_bdy_KEI_A_00` root).
- **Faces**: `face_<id>_<pos>`: 26 blendshape curves (SkinnedMeshRenderer, `BS_*`).
- **Props**: `prop_<id>_<pos>`: Transform clips for the `MusicItem<n>_0` tracks.
- **Camera** (`camera` bundle): `main_camera_<id>` (Transform), `camera_abjustment_<id>` and the post-effect clips
  (`post_effect`, `depth_of_field`, `flare`: MonoBehaviour curves), plus the game's own tracks (`SekaiDofTrack`,
  `LegacyBloomTrack`, `VignetteClip`, `IncidentLightClip`, `DirectionalBlurTrack`, `FadeOutTrack`, …).
- **Schedule**: each `Character<n>` / `Character<n>_Female` / `_Male` AnimationTrack's `m_Clips` gives `m_Start`,
  `m_ClipIn`, `m_TimeScale`, `m_Duration` and the extrapolation, readable with UnityPy's typetree. For 0002 that's one
  clip per track at 0 s, scale 1, 120.05 s, held after.

## The dances as humanoid poses (`tools/unity-retarget/Assets/Editor/MvBake.cs`)

Unity plays each dance clip on the game's `body` prefab: loaded from its bundle, generic, through a PlayableGraph,
with the Animator never culled and no controller. `HumanPoseHandler` then reads the humanoid pose from an Avatar
built on that body by `RetargetBake.BuildAvatar` (the cast swap's bone map and the game Avatars' settings: twist 1/0,
stretch 0.05). The output is per frame:
- 95 muscles (HumanTrait order), bodyPosition (per unit of humanScale) and bodyRotation, Unity axes. That's the shape
  the live viewer's `HumanoidSolver` already plays.
- The formation, stored apart: `Position`'s and `PositionOffset`'s local position and rotation, in the body's own
  units, with the pose read while both are at identity. Otherwise replaying the pose on another body's humanScale
  would move each member off her mark by her size.

```
MB_JOB=<job.json> <Unity 2022.3.62f2> -batchmode -nographics -quit -projectPath <copy of tools/unity-retarget> \
    -executeMethod MvBake.Run -logFile <log>
job: {"fps":30,"out":"<dir>","body":"<body bundle>","clipBundle":"<live_pv/timeline/<id>/character>","clips":["motion_0002_01",…]}
→ <clip>.bin: frames × 116 float32 (95 muscles, bodyPosition, bodyRotation, Position pos+rot, PositionOffset pos+rot);
  <clip>.json: fps, frames, length, humanScale, checks. Frame f is at f / fps (the last whole frame within the clip).
```

The bake fails rather than writing a partial MV when a requested clip isn't in the bundle, or when a clip leaves the
body at rest (no joint moves 5 cm).

Measured on MV 0002, 2026-12-16 (all five positions on `01/0001/ladies_m`, humanScale 0.574; 52 human bones):
- **Rest pose**: a T-pose (the left upper arm is level), so the Avatar's muscle zero is the usual one.
- **Formation**: five separate floor spots (`Position` starts at x −2.67…2.44, z −1.50…2.02, y 0). Each moves up to
  0.9 m during the song. `PositionOffset` stays 0 in the clips (the heel offset is applied elsewhere; open below).
- **Read/write** (the read pose written back through the same Avatar, joints every 10th frame): mean 0.20–0.38 mm,
  worst 3.7–5.7 mm, always a fingertip. This checks only that the pose encodes the body. It doesn't check playback
  (the moved check does that) or how the pose lands on a Hasu member (open below).
- **Size**: 3602 frames at 30 fps. The pose is 1.47 MB a position as float32 (0.76–1.21 MB gzipped). Muscles reach
  −3.5 to +1.8, past ±1, so an int16 encoding needs a scale of about 8192, not 16384. Muscles quantised that way
  gzip to about 0.57 MB a position. Cleista's JSON for the same dance is about 8 MB.
- Runs from the Claude session (no rendering): about 2 minutes for the five positions, including the editor start.
  Once the licensing client timed out at start-up (exit 199); the rerun worked.

## Which body the dances are baked on (phase 2, 2026-12-16)

- **The game's dancers are the player's deck.** `MusicVideoData.characterInfos` has no character. Only 46 songs have
  official "original members" (masterdata `musicDanceMembers`, e.g. 0002: Ichika, Saki, Honami, Shiho, Miku), which the
  deck screen can switch to (`ScreenLayerFreeLiveFinalConfirmation.originalDanceMember`). Otherwise whoever is in the
  deck dances each position, any figure. The game plays the same clip on any body and makes heights differ by
  scaling the whole model.
- **So the body doesn't change the pose.** The clips set every bone's local position (63 position curves) as well as
  its rotation, and every figure has the same skeleton (humanScale 0.574 on each). Baked on `ladies_ss`, `ladies_s`,
  `ladies_m`, `ladies_l` and `mens` (`body/{20,04,01,03,11}/0001/…`), MV 0002's poses agree to 6e-7 in muscles. Every MV
  is baked on one T-pose body (`01/0001/ladies_m`, `body` prefab), and every `motion_*` clip in the bundle is baked.
  That covers the `Gender` (`_male`) and `Unique` (per-character) `MotionType`s without reproducing the deck logic.
  The male and female clips do differ (MV 0002 position 2: mean 0.012, up to 0.54 in muscle units).
- **`prefabType`** (`Sekai.Core.ModelPrefabType`): 0 `body`, 1 `sit_body`, 2 `guitar_body`, the body bundle's three
  root prefabs (0002 has two guitar positions). For the pose it doesn't matter, as above. It says which positions
  sit or hold a guitar (props, phase 4).

## The camera (`Sekai.Core.PostEffectV2`, from the code)

`main_camera_<id>` animates two nodes of the `Camera/MainCamera_MV` rig, a prefab in the APK rather than the CDN, so
its names are known only as hashes:
- **`mainCam`**: position and rotation (Euler curves). The camera looks along its local +Z.
- **A parameter node** (hash 3283970054, real name unknown): parked at y = 100, with position.z and scale.x animated.
  `PostEffectV2.LateUpdate` (RVA 0x56393B8, 7.2.0 JP dump) reads it as its `parameterTransform`:
  - `fieldOfView = SekaiCameraAspect.CalculateVerticalFov(localPosition.z × 100)`. MV 0002 runs 16°–46°.
  - `focusDistance = localScale.x`, which feeds the depth of field. MV 0002 runs 0.18–17 m.
  - The sub camera reads its own `cameraParameter` the same way (`SubCamera.LateUpdate`, z × 100).
- **`CalculateVerticalFov`** (0x560FDF8): when the screen is narrower than `TargetAspect` = 16/9 (0x3fe38e39, from
  the class's static constructor), `CameraAspectUtility.CalculateFOV` keeps the horizontal FOV:
  `h = 2·atan(tan(v/2)·16/9)`, then `v' = 2·atan(tan(h/2)/aspect)`. On wider screens the FOV is used as is. A phone in
  portrait sees the same width of stage as the game shows at 16:9.
- **Sampling without the rig**: `tools/unity-retarget/Assets/Editor/MvSample.cs` plays a clip onto direct children
  whose names have the binding's CRC32 (`scripts/pjsk_forge_names.py`, solved exactly since CRC32 is linear). Unity
  evaluates the curves, at 60 fps for the camera (MV 0002: 7204 frames).
- **Height adjustment** (`camera_adjustment_<id>` → `Sekai.Core.CameraAdjustment` on the rig's root; in 232 of the
  245 MVs, 2026-12-21, on the main camera's track and in 10 on the sub camera's). The clip animates `m_Enabled`,
  `defaultHeight` (the original dancer's height, changing shot by shot: 1.58 m where 0340 frames Character0),
  `targetLerp`, and the int fields `target` / `secondTarget` (`Character0`–`4`, or −1 none; attribute hashes = CRC32 of
  the field names). Int curves are the streamed clip's last `discreteCurveCount` curves, each key's value an int32 in
  its last word (`curve_channels` in `export_pjsk_mv_stage.py`; before 2026-12-21 every int field's track came out
  empty). `LateUpdate` (0x561C3C0)
  sets the rig node's local y to `lerp(offset(target), offset(secondTarget), clamp01(targetLerp))`, where
  `GetHeightOffset` (0x561C46C) gives
  `offset(i) = height[i] · (heelOffset[i] + 0.883) − defaultHeight · (defaultHeelOffset[i] + 0.883)`.
  0.883 is `ADJUSTMENT_HEIGHT`, read from the binary. `secondDefaultHeight` replaces `defaultHeight` for the second
  target when it's set. `i` goes through `MusicVideoModel`'s character override map. `SetupCameraUtility.SetupCameraOffset`
  fills the arrays per position:
  - `height` is `CharacterModel.Height`;
  - `heelOffset` is `CharacterModel.HeelOffset`;
  - `defaultHeelOffset` is the MV's `CharacterInfo.defaultHeelOffset`.

  So the camera follows how much higher or lower the targeted dancer's reference point (0.883 of her height, plus her
  heel) sits than the one the MV was authored for. `SetCharacterHeight` (0x561C36C) also resets `target` and
  `secondTarget` to −1 and `targetLerp` to 0, so only the clip sets them.
  - **In the player** (2026-12-21, `CameraAdjustment` in `src/mv/mvCamera.ts`): the tracks are stage.json's
    `cameraAdjustment` (the stage exporter reads the camera timeline for them; MvSample samples the rig's child, so the
    root's offset is added on top). A member's height is her rest head height ÷ 0.833 (every PJSK Avatar's head bone
    at one-unit height), so a shot framed for a PJSK face keeps hers in frame; her heel offset is the position's
    default (our costumes have no `HeelOffset`). While the component is off the rig keeps its last height. Checked on
    12 MVs against the official videos (`.inspect-tmp/mv-compare/fix3/`): close-ups that cut off the forehead or chin
    (0052, 0069, 0095, 0098, 0300, 0324, 0340, 0367, 0383, 0402, 0472, 0490) now frame the face; where one is still off
    the camera mostly sits a little high (0383 row 3, 0098 row 1 by a lot).
- **Character height** (`ModelUtility.CreateCharacterModel` → `CharacterModel.Setup`, 0x5622710): `Height` is
  `MasterGameCharacter.height × 0.01` (cm to m, e.g. Ichika 1.61), times the call's `heightRate`. `Setup` scales the
  whole model by it, so the model is one unit tall. **The formation does not scale with it**, though: `Position` is
  in metres. The official ROKI video shows it (2026-12-18, "Checked against the official video" below): scaled by
  height, the outer dancers fell outside the wide shots and the close-ups missed their faces; unscaled, both match.
  Where in the hierarchy `Setup`'s scale lands, below `Position`, wasn't traced. The muscles and bodyPosition are per
  humanScale, so `HumanoidSolver` puts her hips at her own scale.

## Audio (MV 0002)

- `music/long/<vocal>` holds one TextAsset, `<vocal>.acb` (raw bytes start `@UTF`; 1,708,032 bytes for `0002_02`),
  whose HCA stream vgmstream decodes with its built-in Project Sekai key. Use the repo's wasm build
  (`scripts/vgmstream_wasm.cjs`, `.inspect-tmp/tools/vgmstream-wasm/` in the main checkout), as `export_bgm.py` does.
  `0002_02`: 44.1 kHz stereo, 117 kbps, 116.000 s; the cue lists `0002_02` and `0002_02_VR`.
- **Sync**: the MV timeline's 0 s is the audio file's 0 s. Cross-correlating the five face clips' summed
  `BS_mouth.mouth_{a,i,u,e,o}` (the lip sync baked into them) with the audio's 300–3400 Hz envelope at 60 Hz peaks at
  lag 0 ± 1 frame (r = 0.36). The mouths start at 8.7 s, just before `musics.fillerSec` (8.989 s for 0002): the
  song's lead-in. The timeline runs 4 s past the audio's end (120.07 s against 116.0 s).

## Faces (MV 0002)

- `face_<id>_<pos>` animates 26 of the face mesh's blendshapes (`Face` under the `face` prefab of
  `live_pv/model/characterv2/face/<cc>/<nnnn>`, 59 `BS_*` shapes): `BS_look.*`, `BS_mouth.*` (with the vowels' lip
  sync), `BS_eye.*` (blinks, expressions), `BS_eyeblow.*`. `MvSample.cs` samples them on the game's face, 0–100 per
  shape at 60 fps.
- On a Hasu face they go through pjsk-hasu's `faceTransfer.ts` mapping, ported as it is (user, 2026-12-16).
- **Scope of the rules**: the PJSK integration isn't part of either game, so CLAUDE.md's "read the game's code, port its
  behaviour, don't invent" doesn't bind this section (user, 2026-12-16). Hand-made mappings like this are fine. The
  game's code is still the best source where it has an answer, as for the camera above. The MV data itself still
  comes from our own export of the game's bundles, not Cleista's (a separate decision).

## The full export (2026-12-16)

`scripts/pjsk_mv_export.py --all` over the 228 MVs on the EN CDN finished with none failing. It wrote 4.1 GB to the
intermediate store (`.inspect-tmp/pjsk-mv/export/` in the main checkout; float32 and JSON, before packaging):
1257 dance clips, 994 face clips and 603 vocal versions. It took about an hour, 5–6 minutes per batch of 20 MVs
(the Unity bake, the Unity samples, the vocals). The bundles took 5.4 GB (1962 fetched; MV 0324 has no `penlight`
timeline on the EN CDN, a 403).
- **170 song MVs.** Positions: 1 (7 MVs), 2 (3), 3 (14), 4 (7), 5 (122), 6 (9), 10 (7), and 26 (one: 0585
  ペンタトニック, every character). Every song MV has a title and at least one vocal.
- **52 cut-ins** (ids `1xxxxx`): one dancer, one dance, no vocals, named `<song>_<character>`
  (`悔やむと書いてミライ_ミク`, `トワイライトライト_奏`). The id is 100000 + parent × 10 + n (103842 → MV 0384). Most also
  have `cutinInfo.ParentId`, and 33 parents list theirs in `cutinInfo.ChildIds`. 15 have ParentId 0, but their name
  still matches the parent's `MusicVideoData.name` (`ステラ_咲希` → 0064). They play inside their parent MV (the
  game's `another3dmvCutIns`), so the archive list doesn't show them on their own.
- **6 more cut-ins** (`2048xx`, `Henceforth_単体カットイン_01`–`06`), the same kind for Henceforth.
- **When they play** (2026-12-21): the parent's `live_pv/timeline/<mv>/cutin` bundle, in 33 MVs (the 32 that list
  children, and 0484 Henceforth), not fetched before. Its CutInTrack's CutInClips (Sekai.Core.Live: `cutinIndex`,
  entry and exit transition colour and fade in / out durations; `CutInFlags` turns each on for a player owning the card
  of the master's `another3dmvCutIns` row, cutInNo = index + 1) give the windows: 0384's four at 18.8, 42.0, 49.5 and
  55.6 s (6–7.5 s each, white fades of 0.5–1 s), 0060's one at 56.0 s (12 s), 0368's six from 102.3 s, 0484's six with
  hard cuts (fades of 0 s; Henceforth's aren't in another3dmvCutIns). Cut-in n is MV 100000 + mv × 10 + n (200000 + … for
  Henceforth's). The cut-ins' own timelines run on the song's clock, their dance starting a little before the window
  (0384's 0.7–4.4 s before: the game simulates a cut-in 2 s off screen, `CutInClip.OFF_SCREEN_SIMULATE_DURATION`).
  `pjsk_mv_package.py` writes the windows as mv.json `cutins` (`--cutins-only` rewrites just that, from `--bundles`); the
  ingest fetches each new MV's cut-in timeline and the another3dmvCutIns table.
- **Played** (2026-12-21, `MvStage`'s cut-in scenes): every cut-in plays (the game shows only those whose card the player
  owns; here all, with a Cut-ins switch in the View settings, the user's call). Its scene is a second `MvStage` on the
  cut-in's MV (its stage, effects, post, camera and one dancer) drawing with the player's renderer, loaded 12 s before its
  window and let go 3 s after. In the window the cut-in is drawn instead of the MV, through its fades (CutInClip,
  disassembled: `ContainsWithTransition` spans start − entry in to end + exit out: the entry colour rises over `in` up to
  the start and falls over `out` after, the exit's round the end), a full-screen quad drawn last. The cut-in dances
  unseen for its last 2 s before showing and the MV for its last 2 s before coming back (`ContainsCutInOffScreenSimulate`,
  `ContainsMainOffScreenSimulate`), so cloth has settled. Who dances it: the cast member at the MV position whose dancer
  is the cut-in's (the same gameCharacterUnits id), else the first one cast (the user, 2026-12-21). A free camera goes
  along (the user, 2026-12-22): as the cut-in starts, the MV stage's world is mapped onto the cut-in's once (her stand-in's
  place on the floor and facing onto the cut-in dancer's: `CutInScene.freeMap`), and each frame the user's camera is drawn
  through it with its own field of view, so the angle, height and zoom around her carry over; orbiting in the cut-in moves
  the MV's camera too, so coming back is seamless. The fades show in both modes. (No precedent was found for this in other
  viewers: free viewports in Unity/Unreal stay put across shots, spectator and replay cameras keep their offset to a
  followed subject, which is what this does; the web search was unavailable, so that comes unsourced.) A cut-in whose scene hasn't loaded when its window comes (a seek into it) is skipped until it has. Checked on
  0384's first (18.8–25.9 s): the white fade, the cut-in's own set and back (`.inspect-tmp/pjsk-mv/cutin-0384/sheet.jpg`).
- **3 layers, not dances**: `motion_0060_03_scale`, `motion_0074_03_scale`, `motion_0116_03_scale`. Each is on a
  second `Character1` track over that position's dance, scaling bones (no joint moves 5 cm). They're flagged in their
  MV's `mv.json` (`motions.<clip>.still`) for the player to apply as bone scales.
- **Spare clips**: a few `motion_*` clips are on no track (11 across all MVs), and MV 0110 has `main_camera_0110ori`
  beside the `main_camera_0110` its Timeline plays. The player plays only what the Timeline schedules (`tracks` in
  `mv.json`).

## The site's format (`pjsk-mv/1`, `scripts/pjsk_mv_package.py`)

The packager reads the export and writes the bucket's layout under `pjsk/mv/<id>/`, into the main checkout's
`public/assets/` (the shared local store):
- `mv.json`: the positions (`prefabType`, heel offset, `motionType`) and the dancers' tracks (a Character track's motion
  or face clips, with start, clipIn, timeScale, duration and extrapolation; `variant` female or male for
  `Character<n>_Female` / `_Male`). It also has each clip's frames and fps (`still` marks a layer), the camera track and
  clips, the vocals, and cut-in parents and children.
- `motion/<clip>.bin`: 30 fps. First every frame's 21 float32 (bodyPosition per humanScale, bodyRotation, `Position`
  pos + rot, `PositionOffset` pos + rot), then every frame's 95 int16 muscles × 1/8192. Unity axes.
- `face/<clip>.bin`: 60 fps, one uint8 per listed shape (only shapes that ever move), weight × 2.55.
- `camera/<clip>.bin`: 60 fps, 9 float32: mainCam position and rotation, the vertical FOV at 16:9 (parameter z × 100)
  and the focus distance (parameter scale.x). Unity axes.
- `vocal/<ab>.m4a`.

MV 0002 is 14 MB on disk. A viewer fetches about 7 MB: one vocal (2 MB), and one dance (0.94 MB) and face clip per
position.

## The player (`live.html?mv=<id>`, `src/mv/`; phase 3, not linked yet)

- `MvViewer.tsx`: the page, laid out and driven like the Fes×LIVE viewer (user, 2026-12-20: "unify the UI … UX too
  including hotkeys and controls"). The two share `live/playerChrome.tsx` (breakpoints, safe-area insets, skip buttons
  and their flash, the double tap, the speed slider, full screen, the controls' auto-hide), `stageTaps.ts`, `ShareButton` (`param="mv"`) and
  `ShortcutsDialog`. Wide screens: header, the stage beside a side panel, the play bar along the bottom; phones: the
  controls over the picture (play and the skips in its middle, time … gear, full screen in one row, the scrub bar on
  its bottom edge), fading while it plays. A tap shows or hides them, a double tap on a side third skips 5 s. Keys as
  the live viewer's: Space, ← / → (Shift: 1 s), `,` / `.` frames, `[` / `]` and Z (hold) speed, A / B / L / C loop,
  M mirror (a flipped canvas, which leaves the post effects and sub-camera feeds alone), H Hide UI, `?`, 1–5 the free
  camera's presets (`MvStage.setPreset`, around the stage's middle), 6 the MV's own camera (the live viewer's 6 is the
  stream's), F stop following, T the 3D stage, R export, G diagnostics. The side panel lists the dancers
  (`DancersPanel.tsx`: the site's costume picker with the words "Default" and "this MV", and each row's eye, solo and
  follow), the vocals (the game's caption and every singer, from musicVocals, packaged since 2026-12-20;
  `pjsk_mv_package.py --vocals-only` rewrites them; a vocal's `characters` holds game characters only: 168 vocal
  credits are outside characters (GUMI, IA, flower, …) whose ids overlap the game's, and 0019's original (flower, id 3)
  used to cast Honami's pair), View (3D stage, effects, post effects, skirt & hair motion, camera glide, resolution,
  frame rate; all kept in `mv-viewer:settings` with speed, volume, mute and mirror), and the live viewer's last section
  (keyboard shortcuts, touch gestures, Reload latest files, Performance & diagnostics: `MvDiagnostics.tsx`, the live
  panel's device line, hints, graphs and crash list with the MV's own counts). Also as the live viewer: the first
  load's gate (a bar of the parts loaded: clips, each dancer, stage, effects; `MvStage.onProgress`), the header's
  dancer count, Screenshot and Export MP4 (`live/captureStage.ts`: the narrow stage both take), the crash guard and
  its note, "Loading audio" and the offer to play without it, the position kept across a reload, the Hide UI hint, the
  look-around tip, "Up next" (the next MV in `pjsk_mv_index.json`, the last 15 s, with its jacket from `pjsk/jacket/`;
  its X turns it off, View's Up next back on) and a note for what isn't played
  (cut-ins). The header's MVs button opens the MV list over the player (`MvBrowser.tsx`, as the live viewer's Archive;
  the list itself, `MvList.tsx`, is the front page's Project SEKAI tab's), not the front page. Positions that
  never dance on screen stay empty (`cast.ts`'s `dancingPositions`; before 2026-12-22 Ruma's (0601) second five were
  dressed and stood where their model loaded; they're insert copies, which now dance where the MV puts them: "Insert
  copies"). Faces get the concerts' face shadow
  (`memberToon.ts`'s `concertFaceShadow`, the live viewer's #277): under an MV's stage light Needle's (0063) faces drew
  a hard painted shadow. Hair and skirt cloth (2026-12-20): the costume's MagicaCloth runs as in the live viewer; the
  same costume swings alike in both (Hime's 3033104303 back hair 47 cm on an MV dancer, 57 cm in fes-20260330; Rurino's
  43 / 32 cm). The default MV costumes (3001…) have short or stiff hair cloth (Sayaka's front hair 2.3 cm, Tsuzuri's
  2.5 cm), which is the game's. **Audit against the live viewer (2026-12-20, user: "make sure we really have absolutely everything that
  we can right now")**: not ported yet, and why: Photo Studio and the camera dial with the fan cam (both need LiveStage's
  members, photo lighting and gaze, and the idol camera), automatic quality steps (no quality presets here yet), the
  data saver (it switches to Practice mode, which has no MV equivalent). Not possible: lyrics and subtitles (the game
  ships no lyrics or transcripts for its MVs), the setlist, parts and the archive's segment marks (an MV is one song).
  Checked 2026-12-20 with `.inspect-tmp/pjsk-mv/tools/ui_behaviour.mjs` (23 key and tap checks, desktop and a 390 × 844
  touch phone, and the live viewer's full screen and skip flash), `ui_audit.mjs` (16 checks of the above, an MP4
  export included) and `ui_shots.mjs` (next to a Fes×LIVE). Links are
  `?mv=<id>&vocal=<ab>&cast=<code>.<code>…&t=<s>`. The `<audio>` element is the clock. Past the song's end (the
  timeline runs on: 0002's camera to 126.6 s) and where the vocal can't play (the VS Code browser has no AAC), the
  clock runs on wall time, so the MV plays silently rather than not at all.
- `MvStage.ts`: each position plays its Character track's dance, the female variant (Hasu members), with the layers
  (`still`) left out, through the member's own Avatar (`HumanoidSolver`, `live/humanoidPose.ts`'s `applyHumanoidPose`,
  shared with `LiveStage`). Her hips go where the formation puts them, in metres, not scaled by her height. In
  Unity space, hips = P + R_P·(O + R_O·(bodyPosition·s)), rotation R_P·R_O·bodyRotation, where s is her humanScale,
  P/R_P is `Position` and O/R_O is `PositionOffset`.
- `mvCamera.ts`: the camera as in "The camera". Frames that jump (0.5 m, 20°, 5° of FOV) hold the earlier frame instead
  of being blended across the cut. On a 390 × 844 phone in portrait, the vertical FOV widens to 98.8° (from the
  clip's, at 16:9), so the stage's width stays what the game shows.
- `hasuPerformer.ts`, `faceTransfer.ts`: pjsk-hasu's, with costumes from `3d/costume/` and faces through its mapping.
  The character light (`setLight`) waits for the stage's light tracks; dancers are neutral until phase 4.
- `cast.ts`: the default cast is the vocal's singers through the cast swap's pairs, read the other way round, then
  the next members not yet cast, each in her most-worn stage costume.
- **MVs 0212 (星空のメロディー) and 0325 (豚になってyeahyeah) film through the sub camera** (2026-12-19: with the stage
  shown, the player keeps the parked main camera, which looks at a "練習日" practice board whose screen shows the sub
  camera, as the official 0212 video does, `.inspect-tmp/pjsk-mv/spot/0212b/grid.jpg`; without the stage it follows the
  sub camera as below). Their `main_camera` clip
  is one constant frame: `mainCam` parked 27 m off, below the floor, turned 90°, with no parameter node. The stage
  presumably shows the sub camera on a screen in front of it. Their `sub_camera_<id>` clip films the dance over the
  whole song, laid out like the main camera's: `subCam`'s position and Euler rotation, and a parameter node's position
  and scale (`SubCamera.cameraParameter`: FOV = z × 100, `SubCamera.LateUpdate`). It also animates the `SubCamera`
  component's `activeTarget` and `useCameraParam` (and in 0325 the Camera's near and far clip planes; names from the
  attribute hashes = CRC32 of the field names). The export samples `sub_camera_` clips too; the package has the
  SubCamera track as `camera.subTrack`, and the player follows it wherever the main camera's clip is a single frame.
  Renders at 40–45 s (2026-12-18) frame the dancers by the clip's own rotation, so `activeTarget`'s `LookAt` (at a
  `target` set in the prefab, which isn't in the bundles) isn't applied. For a main camera clip without a parameter
  node, the packager writes NaN for the FOV and focus, and the player falls back to the rig prefab's own parameter
  node (`CamParam` at z 0.5: 50°; "The game's camera rigs"). MVs exported before 2026-12-18 have no sub camera samples; it matters only where the main camera is parked
  (these two).
- Not yet: the camera's height adjustment (`CameraAdjustment`, whose clip animates MonoBehaviour fields
  the export doesn't sample yet); cut-ins inside their parent MV; heel offsets.
- Checked on 2026-12-18: all five of MV 0002's positions dance, with faces and cloth, under the MV camera and in free
  view; the costume picker's preview and Wear; a phone at 390 × 844 (headless Chrome, as the VS Code browser drops the
  size override); and the official video (below).

## The stage (phase 4, `scripts/export_pjsk_mv_stage.py`)

The exporter writes `pjsk/mv/<id>/stage/` in the shape pjsk-hasu's stage player reads (`pjsk-3d-stage/1`, ported as
`src/mv/stage/`), built from the game's bundles. Cleista's exports aren't used.
- **Run:** `uv run --group pjsk --with pygltflib --with lz4 python -I scripts/export_pjsk_mv_stage.py --bundles
  <data-inspect/pjsk/bundles> --mv 474 --out <public/assets/pjsk/mv/0474/stage>`. It stops if the stage or decoration
  bundles aren't fetched (`pjsk_fetch.py get live_pv/model/stage/<id> …`).
- **Prefabs** (`MusicVideoData`):
  - `stageInfo.id` gives the stage, `live_pv/model/stage/<id>`; its root is `stage`, as the bundle also holds `stage_vr`.
  - `stageDecorationInfos` give the decorations, `live_pv/model/stage_decoration/<id>`, with the root `decoration`.
  - The camera decoration is `live_pv/model/camera_decoration/<mv>`, when `cameraInfo.hasCameraDecoration`.
  - `stage_override_texture/<mv>` replaces textures by name, on the base stage only (and on
    `stageInfo.additionalStageDecorationInfos`, which no MV in our data has), not on the `stageDecorationInfos`
    decorations: `StageNode.OnLoad` (7.2.0, `0x52A0464`) calls `OverrideStageTextures` on `LoadBaseStage`'s stage and on
    the additional decorations, when `stageInfo.overrideTexture`. Until 2026-12-22 the exporter replaced them everywhere,
    which put stage 16's night-hall atlas on Henceforth's sea and sky dome; 170 MVs have both override textures and
    decorations and were re-exported. The camera decoration still takes them (not checked in the game's code).
  - Each prefab goes under a node named after the timeline track that's bound to it: `Stage`, `StageDecoration<n>`,
    `CameraDecoration`.
- **Timelines** (`live_pv/timeline/<mv>/stage` and `/light`, 2026-12-18): each AnimationTrack's clips go to
  `tracks` / `lightTracks`, one entry per clip and property.
  - Each entry has the TimelineClip's schedule (start, duration, clipIn, timeScale, extrapolation modes and windows,
    ease and blend) and the AnimationClip's curves.
  - The curves are the streamed clip's own cubic segments, so they aren't resampled. The leading −FLT_MAX key is
    dropped, and a flat segment is written as null.
  - Axes: positions negate x and quaternions negate y and z. Euler curves stay in Unity degrees with `eulerOrder` the
    binding's `customType`, which for an Euler binding is its curves' `RotationOrder` (0 XYZ … 4 ZXY, first axis applied
    first). Most stage and light clips are 4 (ZXY, Quaternion.Euler's); the props' clips (29,178 bindings) and 747
    bindings in 18 MVs' stage clips are 0 (XYZ, FBX-authored). Until 2026-12-21 every Euler curve was written as 4: Unity
    sampling 0383's prop clips (MvSample) matched XYZ within 0.04°, while ZXY was off by up to 179°, which stood the
    guitars upright with their necks through the players' faces. The effects exporter's `euler_q_unity` takes the order
    too (0600, 0601, 0661, 0728 have XYZ effect clips).
  - KILLER's tracks: clips 94–108 s long, laid 180.8 s long on the timeline and held after their end.
- **What the bindings resolve to:**
  - A stage binding's path is the CRC32 of the GameObject's path under the prefab's root. Every path in 0474 and 0002
    resolves.
  - `m_IsActive` gives `active`; Transform attributes 1–4 give position, quaternion (Euler too) and scale; a
    renderer's `m_Enabled` gives `rendererEnabled`.
  - A material property (`CRC32(name) & 0x0FFFFFFF | component << 28`) is matched against the renderer's materials
    and gives `material.<name>.<channel>`.
  - Light tracks target the track's own name. Their components' fields are named from the game's code (`LIGHT_FIELDS`,
    7.2.0 dump: `SekaiAmbientLight`, `SekaiDirectionalLight`, `SekaiCharacterAmbientLight`, `SekaiCharacterRimLight`,
    `SekaiCharacterDirectionalLight`). All 30 attribute hashes in KILLER's light timeline resolve.
- **Sizes:** KILLER has 207 tracks and 139 light tracks (stage.json 0.7 MB). ROKI has 2,200 tracks (3.1 MB, 134 KB
  gzipped, which is how the bucket serves JSON).
- **Camera decoration scale:** `CameraDecoration.LateUpdate` (RVA 0x64D9E44) sets the root's `localScale` every frame
  to Distance (0.15) × tan(fov / 2) of the FOV at 16:9 (`SekaiCameraAspect.CalculateInvertVerticalFov`), replacing the
  prefab's own: 0015's letterbox root is 0.01 in the prefab, and kept, its bars sat small in the middle of the frame;
  replaced, they're the official video's black bands at the top and bottom (`.inspect-tmp/pjsk-mv/spot/0015b/`).
- **Camera decoration:** the bundle holds the prefab, `decoration` (the container's `decoration.prefab`, on the
  game's `Sekai/Live/CameraProp/*` shaders), and its FBX's import (`stage_21_0474_Cinema`, on URP Lit placeholder
  materials whose `_BaseMap` is a 64 × 64 black square from `camera_decoration/0036`); the exporter takes `decoration`,
  as for the stage decorations. Material names repeat (`#2` is appended to keep them apart, since the player matches
  materials by name). CameraProp/Transparent's pass has `ZTest` 0 (Disabled: no depth test) and `ZWrite` off, so its
  cards draw over the opaque `camera_def` backdrop in render-queue order.
- **Checked** against the official KILLER video (2026-12-19, `.inspect-tmp/pjsk-mv/align0474/v3/grid.jpg`; video time
  = timeline time − 7.00 s by the sekai vocal's loudness, r = 0.983): the pink "準備中…" intro card (0–10.8 s, where
  `Cinema21_07`'s track turns the backdrop off) and the "ご視聴ありがとうございました！" end card from 102.9 s match. The camera
  matches shot for shot at 63.5–66.5 s and 79–81 s; at 80 s it frames lower (no CameraAdjustment yet).
- **The sub camera's target** (`LiveMonitorManager.CreateSubCameraRenderTexture`, RVA 0x562AAE8):
  `cameraInfo.subCameraCustomWidth` × `Height` for SubCameraResolution Custom (1), else 256 × 128 (Default, 99 of the
  143 MVs with a sub camera setting; most of the 35 with a SubCamera track use a custom 1536 × 768). The package writes
  it as `camera.subTarget`; the monitors center-crop the feed to 16:9 by rows or by columns.
- **Monitors** (2026-12-19): stage.json `monitors` lists each `LiveMonitor` component (8 in KILLER) with its node, its
  settings as serialized (`imageType` 0 the main camera's picture, 1 the sub camera's, 2 its own texture as a sheet;
  brightness, fade, colours, intensity), the renderer's material slots on a Monitor shader, and the indices of the
  tracks that animate its fields (KILLER's `main_monitor_01`: `brightness`).
  `imageType` is an int field: its constant and dense curves hold the int's bits, so until 2026-12-21 it read as ~0
  and most screens showed the main camera's picture (live feeds and ghost copies of the dancers in 0160, 0169, 0178,
  0213, 0225, 0253, 0195, 0174, 0141, 0036, 0489) where the official videos show the MV's own artwork. A monitor set to
  the sub camera in an MV without a sub camera clip shows the main camera's picture (ours, a stand-in). A sheet (imageType 2)
  draws one frame across the screen whatever the material's own `_MainTex` tiling: `LiveMonitor.UpdateTilingOffset`
  (0x5629874) sets `_MainTex_ST` to (1, 1, 0, 0) for the sheet and main-camera types every update, and the Monitor
  program cuts the frame with `_SheetValue` (1 / tileX, 1 / tileY, frames, fps) before applying it. Until 2026-12-25 the
  player multiplied the frame by the material's tiling, so Wah Wah World's big screen (tiled 7 × 3.5) showed a mosaic of
  frames; 0341, Blue Planet [0357], 0402 and 0409 have slightly tiled sheets too. (0070 and 0071,
  once listed here, have one: `sub_Camera_0070` / `_0071`, missed by a case-sensitive name match until 2026-12-22;
  "Clips picked by what they drive".)
- **The sub camera's picture** (`MvStage.renderSubFeed`): while a monitor shows it on screen (`wantsSubFeed`), the sub
  camera renders into the game's target at its clip's own FOV, before the main pass, and holds
  its last frame while it's off, with the rig prefab's clear colour and near / far planes ("The game's camera rigs").
  The monitors on the main camera get the previous finished frame (`copyMainFeed`).
  - The rig is `SubCamera / subCam / {Camera, CamParam, target}` (prefab: all at the identity but `CamParam` z 0.35;
    `SubCamera.target` is that `target`, `activeTarget` and `useCameraParam` off). The 37 MVs with a sub camera clip
    animate every combination (2026-12-19 survey): the root, `subCam` and `subCam/Camera` transforms, `target`,
    `CamParam`, the Camera's `field of view`, `m_Enabled` and `m_IsActive`, SubCamera's `activeTarget` and
    `useCameraParam`, CameraAdjustment on the root. `SubCamera.LateUpdate` (RVA 0x561D194): with `activeTarget` the
    Camera's transform does `LookAt(target)`; with `useCameraParam` the FOV is `CamParam.localPosition.z × 100`;
    otherwise the Camera's own. `pjsk_mv_export.py` (export version 3) reads the components' fields from the clip
    itself (`camera_fields`, `UA.decode_clip` at MvSample's 60 fps frames); `pjsk_mv_package.py`'s `sub_camera`
    composes root · subCam · Camera from the sampled local transforms (the prefab's rest where a node isn't animated),
    turns to the target where `activeTarget` is on (not where `target` sits on the camera, as in 0212, 0325, 0498, 0540
    and 103980–103983, which never move it: `Transform.LookAt` leaves a zero view vector alone), and writes the FOV,
    the focus (`CamParam`'s scale.x under `useCameraParam`) and the runs of frames the camera is off (`off`).
    CameraAdjustment on the sub camera isn't applied. 35 packaged MVs have a SubCamera track.
    `subCam`'s own rest pose (the rig prefab's) is the identity: KILLER's sub camera sits at x = 50 m
    (glTF), looking along −z, through the whole song.
  - All 228 MVs were re-exported at version 3 on 2026-12-19.
- **Checked** against the official ROKI video (2026-12-18, `.inspect-tmp/pjsk-mv/stage4b/0002/grid.jpg`, 6 times):
  the room, its light and the animated floating ロックンロール text match at every time.
- **Skinned meshes** (2026-12-19): a SkinnedMeshRenderer is a skinned glTF mesh whose joints are the prefab's own nodes
  (the GameObjects the timeline moves), with Unity's bind poses mirrored into glTF axes and four influences per vertex;
  its timeline bindings (typeID 137: `m_Enabled`, material properties) resolve like a MeshRenderer's. KILLER's
  `stage_model_C_02` / `C_03` (atlas `tex_BG_C_stage_02`) are the "#more" heart frame behind the dancers and the big
  pink-and-yellow heart that sweeps past the camera at 95 s, both missing before
  (`.inspect-tmp/pjsk-mv/align0474/v7/grid.jpg`).
- **Renderer base class** (typeID 25): a binding on `Renderer` rather than `MeshRenderer` / `SkinnedMeshRenderer`
  resolves to whichever the GameObject has (0475's "Now Loading" and "Guitar Solo" signs, 0550, 0641, 0662, 0681;
  left out before 2026-12-21, so those signs never switched off).
- **Light controllers** (2026-12-21, `MvStageExporter.controllers` → stage.json `controllers`, played by
  `src/mv/stage/controllers.ts`): each `ShaderProperty` (color, intensity, autoDisableRenderer), `ShaderPropertyGroup`
  (properties, color, intensity, overrideColor, overrideIntensity) and `LookAtAxis` (axis) with its serialized fields;
  161 of 245 stages have them (7,519 ShaderProperty, 1,642 groups, 3,035 LookAtAxis). The player already read them
  (pjsk-hasu had them from Cleista), but the exporter didn't write them, so every spotlight and beam they drive drew
  at its material's white, full intensity: the commonest fault of the 147-MV comparison (0287's white "lasers", the
  white shafts of 0282, 0340, 0345, 0490). `ShaderProperty.OnUpdate` (0x56194AC) sets its renderer's material
  `_Color` = color × intensity and `enabled` = !autoDisableRenderer || alpha × intensity > .01, only when the colour,
  intensity or its transform's up changed (`IsUpdate`, 0x56196E4). A clip that animates the node's own `_Color` wins
  over it (Unity writes an animated material property through the renderer's property block): 0091's spotlights
  have a white controller and a coloured clip.
- **Brightness/Add** premultiplies its texture's alpha, on the stage as in the effects: 0344's light shafts are an
  orange texture whose alpha is the shaft, a solid panel without it.
- **`--keep-textures`** reuses the texture files an earlier export of the MV wrote: stage.json and stage.glb only, 1.4 s
  an MV instead of minutes (used for the controller and camera-adjustment re-export of all 245 stages, 2026-12-21).
- **Not yet:**
  - Water caustics (live_pv/model/water_caustics/<mv>, not fetched). (Lens flares and penlights since 2026-12-25:
    "Lens flares" and "Penlights" below.)
  - (The light components' own values were here until 2026-12-25: they're in the app's Resources, next section.)

## The light components' own values (2026-12-25)

A light field holds its component's own value wherever no clip of its track plays, and in an MV without the track
(32 MVs have no GlobalSettings track, 19 animate no rim `range`, 73 no `isUseShadowColor`). The player had guessed
those values (no fog, rim range 9 and emission 1, outlines only where a track drives them). The game doesn't build the
components in code or take them from a bundle: `SetupLightUtility.SetupAndBindLights` calls `GraphicsUtility.Create*`,
which is `Resources.Load<GameObject>` of a prefab (`GraphicsUtility.LoadObject`, 0x561AE4C; path from its static
strings). The prefabs are in the 7.2.0 APK's asset pack (`globalgamemanagers`' ResourceManager lists them;
`~/.cache/sekai-re/scratch/apkdata/pack/assets/bin/Data/<guid>`), their MonoBehaviours read as raw bytes against the
dump's field offsets (no type trees):

| Prefab (Resources path) | Values |
| --- | --- |
| `core/common/sekaiglobalsettings` | fogColor (1, 1, 1, 1), fogStart 1, fogEnd 300, intensity 1 |
| `core/common/light/sekaiambientlight` | ambientColor (0.503, 0.503, 0.503, 1), intensity 1, glowIntensity 1 |
| `core/common/light/sekaicharacterambientlight` | ambientColor (0.5, 0.5, 0.5, 1), intensity 1, specularColor white, outlineColor (0, 0, 0, 1), outlineBlending 0.5 |
| `core/common/light/sekaicharacterrimlight` | rimColor white, range 1, edgeSmoothness 0.001, emission 0, directionMode 0, rimDirectionVector (−1, 0, 0), lightInfluence 1, isUseShadowColor off, shadowRimColor (0, 0, 0, 1), shadowSharpness 0.5; rotation identity |
| `core/common/light/sekaidirectionallight` | SekaiDirectionalLight: shadowColor white, shadowThreshold 0.40625; SekaiCharacterDirectionalLight: everything 0 / off but saturation, value and contrast 0.5 |

`SekaiGlobalSettings.ResetFog` (no fog) runs only from `StageManager.Reset` (virtual lives), so an MV without a fog
clip gets a white fog from 1 to 300 m; no MV switches GlobalSettings off (2026-12-25). The player keeps these as
`LIGHT_PREFABS` (`stage/MvEnvironment.ts`) under its tracks, and every dancer gets the outline and rim components (the
game loads one per character). Seen on 0237 君の夜をくれ (no range track): the broad cyan rim the guessed range 9 drew is
the thin one range 1 gives (the rim's exponent is 10 − range).

## Depth of field (2026-12-25)

`src/mv/stage/sekaiDof.ts` draws the game's own `Hidden/Sekai/V2/SekaiDepthOfField` passes, replacing a 12-tap disc
from Cleista (12 px at most). The CoC was already the game's: `PostEffectV2.ApplySekaiDoF` (0x56391E8) sets
`_CoCParams` = (focus, f × focalLength / (aperture × (focus − f))), f in metres, and every program writes
clamp(that × (1 − focus / z), −1, 1) packed (coc + 1) / 2 to its second target (the toon base pass, the stage and
effect programs). What differed is the blur: `SekaiPostProcessPass.UpdateSekaiDof` (0xAF01374), on the targets
`AllocSekaiDofHandle` (0xAEFF274) makes:
1. "Alpha CoC": the frame with the CoC in its alpha, full size, RGBA8 (the player computes the CoC from the depth where
   the next passes read it instead: the same values, without a full-size target).
2. "MidDownSampleMRT" to the post size (`Setup`, 0xAEEF23C: 256 px tall, the width rounded half to even, the bloom's):
   the colour the average of the centre and four diagonal taps one post texel out, the background's CoC (coc) and the
   foreground's (−coc) apart, each the most of the four, clamped to 0–1 by the 8-bit targets.
3. `Blur` (0xAF044C8): down then across, five taps `_Offsets` = 1.75 / (2 × post height) apart (and that ÷ aspect
   across): even weights for the background (its CoC the centre's), 1 / .75 / .5 (÷ 3.5) for the foreground, whose CoC
   never drops below its unblurred one.
4. "Downsample With Coc Conserve" to half the post size (the CoC the most of the taps), blurred again at the same UV
   spacing (the call reuses the mid size's arguments).
5. "Dof Apply Source Bg Fg": the frame mixed toward the half-size background blur by max(coc, 0), then toward the
   foreground blur by min(max(−coc, its blurred CoC × 1.15), 1); with `disableForeBokeh` "Dof Apply Source Bg" only.

`UpdateSekaiDof` also copies the blurred mid-size frame to `m_BlurHandle`, and `Render` (0xAF008AC) runs the box blur
(`UpdateBlur`) only while the saturation blur is on and the depth of field off: with both on, `UpdateSaturationBlur`
(0xAF01CC0) takes its soft copy from the depth of field's blur, which the player now does too. The type-1 mix
(`SATURATION_BLUR_V2`: max(c, a + b − ab), a = c² × satAlpha, b = soft² × satAlpha) is the game's, checked against the
UberPost Final variants (2026-12-25).
A tiled screenshot leaves the depth of field out, as it does the bloom (`MvPost.noBloom`): each tile would blur at its own
size.

## Height fog (2026-12-24)

- **Its own bundle:** `live_pv/model/height_fog/<mv>` (AssetBundleNames.GetLiveHeightFogPath), loaded by
  `MVDataLoader.LoadHeightFog` (0x56145D4) when `stageInfo.enableHeightFog`: 29 MVs (0423, 0441, 0442, 0471, 0473, 0474,
  0478, 0484, 0489, 0500, 0539, 0550, 0560, 0571, 0572, 0586, 0597, 0600, 0610, 0643, 0706, 0728, 104740,
  204840–204845); 0570 has a bundle but the flag off. Not in the stage bundles, so it was never fetched before.
  `pjsk_mv_ingest.py` fetches it with the stage now.
- **The volume:** one `HeightFog` GameObject, a MeshRenderer on Unity's built-in Cube (path id 10202) and a
  `HeightFogController`, put under the MV's root with its local transform. The controller makes its material from
  `Hidden/Sekai/Live/HeightFog` (in the APK's asset pack, not a bundle) and, unless `lockPositionAndScale`, puts the
  box on the camera at scale 1 every LateUpdate. Only 0423 locks it (25 × 4 × 41 m at (0, 1.7, 2)).
- **The track:** the stage timeline's `HeightFogTrack` in 24 of them (0474, 0539, 0550, 0597 and 104740 have none, and
  their controllers' intensity is 0, so no fog). `HeightFogMixerBehaviour`: no clip with weight above 0 sets the
  intensity to 0; the strongest clip sets every field but the noise (the controller's header says noise can't be
  changed from the timeline), its `axisMode` too (0423 switches between x, y and z). Each `Reference*Blend` is
  `BlendBase.CalcBlend` over the clip's span, `Mathf.Lerp` clamped. No clip has ease or blend; no controller uses the
  day / night preset blend (`fogMode` 1) or `useDirectParams`.
- **The player** (`src/mv/stage/heightFog.ts`, first ported from Cleista's) matches the game's shader line for line:
  the world position from the depth, the height bend past `distanceEnd`, the distance and noise terms, the colour
  towards `_SekaiShadowColor` facing along the light, back faces with ZTest Always and alpha blending, and the
  controller's uniforms (`_HeightParams` = heightStart, heightEnd, farDistanceHeight, farDistanceOffset;
  `_NoiseParams.w` = 1 / noiseScale; `_FogAxisOption` the axis). The exporter writes `heightFog` in stage.json: the
  controller's fields, the cube in glTF axes, the transform, the render queue and the clips as serialized.
- **Not the same:** the player draws the fog over the whole frame after the scene, where the game draws it at its
  render queue (3001 or 3107), so effects drawn after it in the game get fogged here.

## Penlights (2026-12-25, `scripts/export_pjsk_mv_penlight.py`, `src/mv/stage/penlights.ts`)

The crowds the 2026-12-21 comparison missed (#366: 0001, 0010, 0070, 0073, 0077, 0121, 0140, 0235, 0366, 0368, 0498) are
the MVs whose `stageInfo.penlightInfo.id` isn't 1000: 21 MVs (also 0057, 0071, 0089, 0110, 0112, 0287, 0536, 0550, 0610,
0728). The stands themselves are stage meshes; what fills them is one mesh of penlights.
- **The bundle:** `live_pv/model/penlight/<id>` (AssetBundleNames.GetLivePenlightModelName, 7.2.0 JP;
  StageFactory.CreatePenlight 0x56148E0 instantiates its `penlight.prefab` under the MV's root). Not in the stage's
  dependencies, so never fetched before; 1000's prefab is empty. `pjsk_mv_ingest.py` fetches and exports it now.
- **The prefab:** a root with a MeshRenderer on `Sekai/Live/Brightness/FixedPenlight` (shader/live; opaque, depth written,
  queue Geometry+1) and a `PenlightParameter`, and 16 children: `Color_00`–`07` (PenlightColor: weight, colour) and
  `Anim_00`–`07` (PenlightAnimationKey: weight, arm and hand pitch and roll, yaw offset, elbow, centre, lengths,
  randomness), each with an Animator and no controller, for the timeline. The mesh is every stick of the crowd at once:
  2,000 to 20,000 sticks of 11, 24 or 25 vertices; each vertex's normal is its offset from the stick's pivot (the
  program takes position − normal as the pivot); one random vertex colour per stick: x the swing's jitter, y its rank
  against the view threshold (shown while `_ViewThreshold` ≥ y > 0), z its colour slot, w its animation slot (× 128).
- **PenlightParameter.Update** (0x52A4DD4, disassembled), every frame: each key into a Matrix4x4 (AnimKeyToMatrix,
  0x52A5244: columns (armPitch, yawOffset, armLength, armRandomness.x), (armRoll, elbow.y, handLength, armRandomness.y),
  (handPitch, elbow.z, centre.x, handRandomness.x), (handRoll, yawRandomness, centre.y, handRandomness.y), the pitches
  and rolls × ROTATION_MULTIPLIER 1.7, elbow.x unused) into `_AnimationKey[8]`; `_ColorArray[128]` slot i gets the colour
  key whose running share of the weights first reaches i / 128 (rgb), and likewise the animation key, as index / 255
  (a); then `_ViewThreshold`, `_ConsolidationRateY`, `_Intensity` (bloomIntensity) and `_BloomSat`. The static constructor
  (0x52A58A8) gives the counts (8, 8), 1.7 and 128.
- **The timeline:** `live_pv/timeline/<mv>/penlight` is AnimationTracks (and their override tracks) on those GameObjects:
  PenlightNode.OnLoad (0x529FE2C) binds every Transform under the prefab by name. A track plays only where its GameObject
  has an Animator: the keys always, the root only in some MVs (0001's `penlight` track, view-0.3 for the first 11 s, has
  none, so it does nothing; tracks named after nothing, `Bloom` and `Anim_02 (1)`, are unbound). Through the root's
  Animator a clip also moves the root (0368's prefab root sits 0.19 m down), switches its renderer (0610 shows its
  penlights only at 60.4–71.0 s and 81.8–86.2 s) and reaches the children by path.
- **The export:** the template once (offsets, uvs, triangles) and per stick its pivot (3 float32) and colour (4 bytes):
  every stick of each of the 21 meshes has the same template (checked 2026-12-25), and the positions rebuild to within
  2 µm (float32 rounding at 48 m). 0001's 220,000 vertices are 0.32 MB this way (10 MB as a mesh). penlight.json has the
  keys, the parameter, the material, the root's transform and the timeline's tracks; penlight.bin is stored
  gzip-encoded like the other MV data (`glb_brotli.is_mv_bin`).
- **The player:** the template instanced per stick, the game's vertex program carried over line for line in Unity's object
  space and mirrored into glTF's at the end, its fragment (texture rgb × a + slot colour × `_LightMask`, the fog, the
  bloom source × `_Intensity` saturated by `_BloomSat`); `update(t)` plays the tracks onto the keys (layered in track
  order) and fills the arrays as Update does. Loaded only where `penlightInfo.id` isn't 1000; under the stage's root, so
  it hides with the stage. `?penlightOverride=<url>` (dev only) loads a re-export.
- **Not played:** the `_USE_PATTERN_TEXTURE` variant (only 0536's penlights use it; drawn with the base program; #573), the
  root's PenlightParameter `enabled` (0610 switches it with the renderer), a key's GameObject's `active` (Update reads the
  component either way).
- **The root track's position is absolute** (measured in Unity 2022.3.62f2 with Timeline 1.7.7, 2026-12-25: an Animator
  without controller or Avatar at y −0.19, a clip moving its own root from −5.7 to −5.85 with `m_RemoveStartOffset` on or
  off, ApplyTransformOffsets): the root goes to −5.7 … −5.85, the rest position replaced, no start offset removed.
  I'm Mine [0368]'s stage is a raised platform and its official video shows the crowd on the floor 5.8 m below, as its
  root track puts it.
- **Checked** (2026-12-25) against the official videos of the 11 crowd MVs of #366 at six times each: in 10 the penlights
  fill the stands where the official ones do, with their colours (Tell Your World's cyan arena, Wah Wah World's and Near's
  mixed colours); Happy Synthesizer's near sticks look sharper and dimmer than the official's, whose foreground is blurred
  by depth of field (#367). In I'm Mine they load, in view, at −5.85 m, and none of their fragments reaches the frame
  (a flat-colour program changes no pixel): something our stage draws covers the floor below the platform there
  (#577).

## Lens flares (2026-12-25, `MvStageExporter.lens_flares`)

The player had pjsk-hasu's lens flares (`lensFlares.ts`, after Cleista's), but no export wrote `lensFlares`. The game's
flares are `LensFlareSettings` components (Sekai.Rendering, TypeDefIndex 26446) in the MVs' own stage decorations, none on
a base stage: 237 in the `decoration` prefabs of 12 of the 14 song MVs with `stageInfo.enableLensFlare` (0127 10, 0211 8,
0366 21, 0368 29, 0404 19, 0405 33, 0422 33, 0423 32, 0424 32, 0442 36, 0471 6, 0550 20; 2026-12-25). 0441's and 0473's
one flare is in a `DummyDataForLensFlareAsset` prefab the MV doesn't load, and the 9 cut-ins with the switch on have no
decoration of their own. Each draws ProFlare elements (sprite rects of the one
`MegaAtlas`, live_pv/model/sekai_lens_flare/presets/mega_presets/mega_atlas, a dependency of those decorations) and its
GameObject carries the ShaderProperty that tints it (`SetControlGroupParams(color, intensity)`, 0xAEE0F8C). The stage
exporter writes them as stage.json `lensFlares`: `settings` (the node, the serialized fields as `defaults`, the
`elements`, `controlBinding` the node's ShaderProperty), `atlases` (the texture, each element's UV rect). Their timeline
fields (globalScale, globalBrightness, globalTintColor) were among the stage tracks already. A node id is the GameObject's
path, so same-named siblings share one (0366's and 0368's 17 `White Star_edit_01` flares under `Cross_Light`): a flare on
one of them carries `nodeIndex`, which of them in the glTF's order, and the player takes that node (the stage's other
lookups still see the last; #574). The LensFlareManager's limits (its prefab isn't in the CDN's bundles) stay the player's 48
flares × 32 elements.
- **Their control groups** (2026-12-26, #575): in 0423, 0424, 0471 and 0550 the flares' ShaderProperties are members of
  control groups that the stage timeline's ColorTrack / IntensityTrack colour and switch ("Light control groups" below).
  Until those were played, the exporter wrote these MVs' `lensFlares` with `enabled: false` and `held` saying why, and
  the bucket's stage.json of all six (0404 and 0422 too) had no flares at all (Regulus at 18 s: none of the official's
  warm crosses on the truss lights). It still holds an MV's flares back, with `held`, where a bound group's clips use
  something the player doesn't play (none in 7.2.0).
- **Checked** (2026-12-25) on Tondemo Wonderz [0127], IF [0211], NEO [0366], MOTTO!!! [0405] and Suresure [0442] against
  their official videos at six times each: the flares come and go with the official's (NEO's crosses on the truss lights
  at 103.6 s); no flare where the official has none.

## Light control groups (2026-12-26, #575; `MvStageExporter.control_group_bindings`, `control_group_tracks`)

The stage timeline's ColorTrack, IntensityTrack, MetaColorTrack and MetaIntensityTrack (Sekai.Timeline.Common
.ShaderProperty, 7.2.0 TypeDefIndex 11338–11357) are a light sequencer over a `ControlGroupBase`: a
ShaderPropertyControlGroup (`groupTargets`, GameObjects whose ShaderProperty is member k) or a
ShaderPropertyMetaControlGroup (GameObjects whose ShaderPropertyControlGroup is sub-group j; index k is member k of every
sub-group, up to the smallest). Port of the disassembly (RVAs in `controllers.ts`'s `controlGroupTrack`):
- **Binding:** StageNode.OnLoad calls `BindControlGroup` (0x52A1608) on the base stage, then on each decoration:
  `GetComponentsInChildren<ControlGroupBase>()` with no includeInactive, each put in the timeline's binding dictionary
  under its GameObject's name, which the tracks are bound by. So a group on a GameObject inactive at load binds nothing.
- **A frame** (`ShaderPropertyControlGroupMixerBehaviourBase.ProcessFrame`): the clips with start ≤ t < end, in clip
  order. None: the track's default onto every member if `isApplyDefault`, else nothing (the members keep the last
  frame's values). Each playing clip: its default onto every member if its `isApplyDefault`; the sequence time
  fmod(t − start, duration); the range's indexes (DefaultRange: All, Serial / interval single or repeating, custom
  lists, offset by an index and moving over time); the process's value per index (FloatProcess: a constant or an
  AnimationCurve; ColorProcess: a colour or a Gradient, at fmodf(moving offset + arranged offset + offset + 1, 1), 1 −
  that when `isInverse`), × the clip's weight, summed per index; then onto those members by the first playing clip's
  layer type (Override sets the ShaderProperty's `color` / `intensity` field, Multiple multiplies it, Add adds).
- **What the MVs use** (all 58 clips of 7.2.0, 2026-12-26): one sequence a clip (duration 1), Override, range All with
  no offsets, a constant intensity, a constant colour (10) or a gradient (4, offset 0, so its first key), no ease, blend or
  default. The player plays those (and the layer types, defaults and weights); the exporter marks a clip with anything
  else `unplayed` (a *SequenceClip's list, other ranges, curves, arranged or moving offsets) and the report lists it;
  the player leaves such a clip out. Gradients are written as serialized and read with the effects' `gradientAt` (Blend,
  Fixed, PerceptualBlend). A track left holding is applied before one playing now, so a member shows the last write.
  Same-named members share one stage id (#574): only 0404's group, which binds nothing, has any (2026-12-26).
- **Bound and played:** Regulus [0423] (`Cross_Light_A`, 29 flares: black, then warm from 5.1 s and cyan from 130.6 s;
  `Cross_Light_B`, 3 flares: cyan; intensity 0.5 / 0.8 in steps, 0 at 80.9–101.5 s, 0.3 after), 0424 and 0641
  (`Cross_Light`: grey (0.40, 0.39, 0.39) at 1), 0471 (`Base_FlareLight_L` / `_R`: off, then warm white at 1 from
  69.65 s; R's intensity is −20.73 before), 0550 (`CrossLight_A`: white at 0.27).
- **Bound to nothing:** 0404's tracks and 0422's (`Base_A_FlareLight` is inactive at load; 0422's tracks are named "Color
  Track" and "Intensity Track"), 0423's `Cross_Light_C` (no such group), and 0484's and 0404's tracks without clips.
  0404's and 0422's flares take their ShaderProperties' own values.
- **Order:** the player applies them after the members' own tracks and before the ShaderPropertyGroups. No member of a
  control group has colour or intensity tracks of its own or sits in a ShaderPropertyGroup in 7.2.0, so the order
  Unity runs them in doesn't show.
- **Checked** (2026-12-26) against the official videos of 0404, 0422, Regulus, 0424 and 0471 (`scripts/compare_mv.py`, the
  re-exports served from a dev server): Regulus's crosses on the truss lights at 39 and 60 s and 0424's dimmed ones at
  95 s now show as the official's; 0404, 0422 and 0471 show none in either at the times checked, and NEO's are unchanged.
  Not the same: Regulus at 12–18 s, where the official has faint crosses on a few top-row lights and ours draws its 28
  flares with nothing visible (the control values there are the ones that show at 60 s; the flare drawing, not these
  tracks).

## Hidden dancers and props (2026-12-21)

- **`CharacterMeshOffTrack`** (in 75 of 245 MVs' character timelines): the game binds `Character{n}_MeshOff` by its name
  (string literals of the 7.2.0 client) and hides that dancer while a clip plays (`CharacterMeshOffMixerBehaviour`).
  Every clip in the MVs (1,414, 2026-12-21) has `state` AllHide (the enum also has BodyHide, FaceHide, HairHide).
  `pjsk_mv_package.py` writes the spans as mv.json `meshOff` (`--mesh-off-only` rewrites just that); MvStage hides her
  and her props then. 0323's solo at 93 s and 0490's one dancer at 20 s match the official videos.
- **The props' `MusicItem<n>_<k>_MV` tracks** play `MeshEnable_<mv>_<nn>_<kk>` clips on the same prop (its `item/Item`
  GameObject's `m_IsActive` and SkinnedMeshRenderer `m_Enabled`), switched off with its dancer;
  `export_pjsk_mv_items.py` resolves them as the prop's own (they were skipped before).
- **Not played:** `AccessoryActiveTrack` (27 MVs: a PJSK costume's head accessories), `MeshEnable_<mv>_<nn>` on
  `Character<n>_MV`, `CharacterShadowTrack`, `CharacterReflectionOffTrack`, `CharacterHeightOverrideTrack`,
  `CharacterHeelOffsetOffTrack`.
- **`MeshEnable_*` on the Character tracks** (13 MVs, 89 clips; checked 2026-12-24): every clip binds the same two
  paths (crc32 379418216 and 4172224014: `m_Enabled` of a MeshRenderer, typeID 23, or `m_IsActive`; 0630 four), and
  every dancer of an MV switches at the same moments (0500 off until 41.57 s, on to 81.2, on 99.3–111.4; 0680 off
  66.7–74.6 s; 0583 off 46.8–58.4 s). MeshRenderers, so not the skinned body. Neither path is any sub-path of a
  PJSK body (`03/0001/ladies_l`, 0500's own `19/9001/ladies_m`) or face bundle, nor any string literal of the 7.2.0
  client: they're objects the game builds under the character at runtime, so what they show is unknown. Left out.
- **`m_Loop`** (AnimationPlayableAsset.LoopMode: 0 the clip's own setting, 1 on, 2 off): one clip pair sets it,
  0682 あなたしか見えないの's insert copy 5 (`motion_0682_05_insB` / `face_0682_05_insB` at 105.38 s, a 1.63 s asset
  played for 13.23 s). `pjsk_mv_export.py` records it, the packager writes `loop: true` and `schedule.ts` wraps the
  clip time within the asset (it froze for 12.8 s before). No packaged AnimationClip sets `m_LoopTime`, so the rest
  hold.

## Insert copies (2026-12-22)

26 MVs (0091, 0277, 0550, 0570, 0572, 0583, 0585, 0586, 0597, 0601, 0610, 0621, 0630, 0631, 0641, 0642, 0643, 0661,
0662, 0679–0682, 0705, 0706, 0728; exactly the ones with `isInsertCharacter` entries) have more `characterInfos` than
dancers: copies of the dancers that dance in other places of the stage, tens to hundreds of metres from the main one,
and the camera goes there. Without them, 0681 星に一番近い場所 filmed an empty house front at 34.8 s, and 0091 at 41 and
54 s and 0277 at 27, 33 and 61 s were empty where the official videos have a dancer (`.inspect-tmp/mv-empty/` of the
`agents/mv-empty-shots` worktree: before and after grids). From the 7.2.0 code:
- **The models:** `CharacterNode.SetupAndBindCharacter` (RVA 0x529E384) makes one per entry. Model i plays the tracks
  named `Character<i>`, or `Character<i − main count>_insert` for an insert copy (`GetMainCharacterCount` counts the
  entries without `isInsertCharacter`), and is drawn unless `isLoadInActive` (`UpdateMeshView(!isLoadInActive)`).
- **`CharacterOverrideTrack`** (`_characterIndex`, `_isInsertCharacter`, `_formationId`; clips `characterIndex`,
  `characterPosition`, `hideCharacter`): `CharacterOverrideMixerBehaviour.ProcessFrame` (0x569DE44) hides the model in
  its formation slot every frame. While a clip plays (`GetClip`, 0x569E2C4: the first in the track's clip list whose span
  holds the time) it binds the track's `Character<n>` or `Character<n>_insert` tracks (and their SpringBoneSlow,
  WaterEye, MeshOff, HeelOffsetOff, HeightOverride, DrawCameraSelect and parts-light tracks: `BindCharacter`, 0x569E444)
  to model `characterIndex`, sets its root's world position to `characterPosition` (`CharacterModel.UpdatePosition` =
  `transform.position`) and draws it unless `hideCharacter`; with none it binds the formation's own model back
  (`Initialize`: `GetCharacter(_formationId)`). Unity builds no mixer for a muted track or one without clips, so those
  do nothing (0277's five main tracks have no clips; 0091's three muted copies stay hidden by `isLoadInActive`).
- **Where they go:** 0681's copies stand at x = −34.7, −46, +100, −175 and −200 m (Unity), and its camera is there at
  30–61 s, 65–75 s, 115 s and 120–139 s; 0277's insert dance clips carry them there through their own `Position` curve
  instead (x −150 to +600). In 0681 the band itself is hidden between its own override clips (26.7–79 s).
- **MeshOff loses to them:** a `CharacterMeshOffTrack` hides its dancer only as a clip starts or ends
  (`CharacterMeshOffMixerBehaviour.Enable/DisableProcess` → `CharacterModel.UpdateMeshViewTimeline`, 0x56258E4, which
  acts on a change of state only), while the overrides set every frame. 0277's copies have `Character<n>_MeshOff_insert`
  clips over the whole song and dance wherever an override shows them, as the official video has them.
- **Props stay put:** a prop is under the node's root, not its dancer (`SetupAndBindMusicItem` passes
  `NodeBase.Transform`), and `BindCharacter` doesn't rebind item tracks, so an override's move leaves it where it was.
- **The package:** `pjsk_mv_package.py` writes `insertTracks` (the `Character<n>_insert` tracks, apart from `tracks` so
  an older player can't take them for a position's), `overrides` (the tracks Unity plays, clips in their own order,
  positions in glTF axes) and each position's `insert` / `loadInactive`; `meshOff` is keyed by track (`n`, `n_insert`).
  `--characters-only` rewrites just those (the 26 were, 2026-12-22, from the bucket's copies). `pjsk_mv_export.py`'s
  `timeline` records the override fields; older exports are read from the bundle (`--bundles`). The copies' dances and
  faces were in the export and package already (every `motion_*` clip is baked).
- **The player** (`src/mv/bindings.ts`, `MvStage`): each frame every model gets its track, its place and whether it's
  drawn, as above; a model the MV doesn't draw isn't posed (its cloth resets when she comes back). A copy of a character
  a main position has (0681's three extra Honamis) wears that position's costume, cloned (`clonePerformer`: the geometry
  and textures shared, nothing downloaded), isn't cast or listed, and is hidden and followed with her. A copy of a
  character no main position has (0585 Pentatonic's twenty) is cast on her own: past the eleven members the default cast
  brings them round again, each in her next costume. A costume not on screen within 20 s of where playback starts loads
  when it gets that close (`MvStage.ensure`; the export waits on `readyAt`, `mv_frames.mjs` and `render_mv.mjs` on
  `whenDressed`), and the copies' clips load after the gate. Effects on `Character<n>_insert` go to whoever plays that
  track; the camera adjustment's targets go through the formation slots (the game's character override map).
- **Not checked against a video:** 24 of the 26 have no official upload among the 148; 0681's last shot (131–139 s, a
  book on a desk from above) has Honami's copy just out of frame.

## Props (`scripts/export_pjsk_mv_items.py`, `src/mv/stage/MusicItems.ts`, 2026-12-20)

- **Which props:** `MusicVideoData.characterInfos[n].musicItemInfos[k].id` names position n's k-th prop, the prefab
  `live_pv/model/music_item/<id>` (48 on the CDN: guitars, a bass, drums, a keyboard, mics, chairs …; e.g. 0063
  needLe: items 2, 5, 4, 3, 1). A prefab's root `item` holds `Position/PositionOffset/OffsetValue/Root/<parts>`.
- **Their motion:** the character timeline's AnimationTracks `MusicItem<n>_<k>` (clips `prop_<mv>_<nn>`), bound to the
  prefab root like the stage's tracks: they move the prop's Position and PositionOffset (the dancer's formation) and
  its parts (a guitar's Guitar and Pick, the drums' cymbals and sticks).
- **Their size:** `MusicItemModel.SetScaleAdjust(height)` (RVA 0x562E31C) sets the `Position` node's localScale to
  one × height: the original dancer's height in metres (her gameCharacters height, cm × 0.01; the prop meshes are made
  for the game's one-unit body, a guitar 0.59 tall). `SetPositionAdjust(offset)` (the heel) isn't applied. No direct
  caller of `Setup` turned up in the binary (cross-references at 0x3000000–0xB000000); pjsk-hasu (from Cleista)
  documents the same height scale.
- **The export:** the stage's own format (`items/stage.json` + `stage.glb` + `tex/`), one root per prop named after its
  track, plus `items` (binding, position, item id, character id, height); loaded by `loadMvEnvironment` as a second
  environment. The props draw with `Sekai/Live/Character/Toon`, whose main pass the stage exporter doesn't pick out:
  the props exporter sets depth write from the material's `_ZWrite`, depth test on and back faces culled (without
  depth a guitar went behind her skirt), and the player ignores those shaders' vertex colours (masks, not a tint: a
  blue guitar came out green). Drawn unlit like the stage, not with the toon shader.
- **Contact** (ported from pjsk-hasu, after uma.cleista.cc): a held part (by node name: Guitar, Pick, the sticks, mic,
  flag, hat …) authored within 0.35 m of a PJSK hand moves rigidly from that hand onto the member's, turned by the
  hand's own turn; a guitar anchors on the fretting hand, turns up to 12° towards her strumming hand, and is pushed
  (up to 9 cm) out of her chest; its body becomes two capsule colliders for her cloth. The PJSK hands come from a
  reference skeleton per position: her character's Avatar (`pjsk/3d/model/<id>/<id>_avatar.json`, the game's one-unit
  body) scaled to her height, posed by the same muscles and formation (MvStage `referenceRig`). On 0063 at 20 s its
  hands land 1–4 cm from a Hasu member's. Not ported: pjsk-hasu's arm IK onto the strings.
- **Checked** 2026-12-20 on 0063 against the official video at 20, 38, 55, 72 and 96 s: the guitar, drums, keyboard
  and bass where the video has them, her picking hand on the strings at 20 s (`.inspect-tmp/pjsk-mv/spot/0063-props/`).

## The game's camera rigs (2026-12-19)

The MV camera rigs are prefabs in the app's own data, not the CDN: the XAPK's `UnityDataAssetPack.apk`
(`assets/bin/Data/<guid>`, 7,117 serialized files; range-read from apkpure's mirror with sekai-re's `remotezip.py`, into
`~/.cache/sekai-re/scratch/apkdata/`). `4cab2a8e…` is `MainCamera_MV`, `e2f2c987…` is `SubCamera`:
- `MainCamera_MV/mainCam/Camera`: FOV 50, near 0.1, far 500, cleared to black; `mainCam/CamParam` at z 0.5 (so 50° where
  a clip has no parameter node).
- `SubCamera/subCam/Camera`: FOV 30, near 0.01, far 1000, cleared to (0.7294, 0.8667, 1, 1) (clear flags 3, solid
  colour; `SubCamera.Setup` keeps it as `defaultBackgroundColor`); `subCam` and `Camera` at the identity, `CamParam` at
  z 0.35, `target` at the origin. pjsk-hasu's clear colour was this one.
- The same pack holds the MV post shaders (`Hidden/Sekai/V2/UberPost`, `Hidden/SekaiRP/PostEffect/BloomLegacy`,
  `Sekai/Live/MeshFlarePara`, `Hidden/CP/PostEffect/DepthOfField`, `Hidden/Sekai/PostEffect/DownSample-Prefilter`);
  the base APK's `globalgamemanagers.assets` has URP's stock UberPost and `Hidden/AfterPostProcess/FadeOutBlend`.

## The field-by-field audit (2026-12-22)

Mirror wrap modes had been exported but drawn as Repeat for three days, unnoticed: the player came from pjsk-hasu,
which read Cleista's exports, and nothing checked that every value our data holds is handled. So every key path of
the five exports, with its values across the 245 MVs, was listed (`.inspect-tmp/mv-audit/inventory.py`) and checked
against the code that reads it, both ways: values the player mishandles, and Unity settings the exporters never write.
Fixed from it, in this order (each from the game's programs or code, checked against the official videos):

- **Fog and the show's dimming** (`SekaiGlobalSettings`, 212 MVs; `LIGHT_FIELDS`). Its `Update` (RVA 0x56176B8) sets
  `_SekaiFogColor`, `_SekaiFogFactor` = (end / (end − start), 1 / (end − start)) when start < end, else (1, 0), and the
  all-light intensity each frame; without a clip the prefab's white fog from 1 to 300 m and 1 ("The light components' own values"; `ResetFog`'s no fog is for virtual lives only). The programs fog by
  saturate(x − y · depth) per vertex (depth = (clip z + near) / (near + far) · far; we take the view depth, the same less
  the near plane) and mix toward the fog by (1 − that) × the fog colour's alpha (up to 1.2) after the light, before the
  brightness target. Toward the fog colour: the lit stage, ColorMap, smoke, monitor and penlight shaders and the
  characters' and props' toon passes; toward fog colour × alpha × max(r, g, b) (a glow fades out rather than going
  grey): every other effect and stage shader; the particle Uber / Mesh shaders only with `APPLY_FOG`; camera props
  never (`fogKind`). The exporter files the track under `GlobalSettings` whatever it's called (one MV names it
  `SekaiGlobalSettings`). 168 MVs reach visible fog (シャルル: grey from 5–10 m to 30–60 m; チルドレンレコード's orange haze).
- **Foreground blur** (211 MVs): `disableForeBokeh` is a bool the tracks hold false throughout; the player had taken
  "the track has a value" for true.
- **Floor reflections** (177 MVs' LightMap-Reflection floors). From the renderer data and code
  (`.inspect-tmp/mv-reflection/`): the character shaders' `Reflection` pass (LightMode `SekaiReflection`, the `Opaque
  Reflection` feature after the opaque characters) draws body, face and hair again with world y mirrored about 0 in the
  vertex program (normals and light unmirrored), Cull Front, opaque; the floor (queue 2999, SrcAlpha / OneMinusSrcAlpha,
  ZWrite) is drawn over it later with alpha = `_SubTex.a` (third UV set × `_SubTex_ST`), no stencil. Ours: hasuPerformer's
  `reflectionOf` (a mirror copy per toon mesh sharing her geometry, skeleton, weights and uniforms, its clip position ×
  P·V·S·V⁻¹·P⁻¹ before the fog), the floor's alpha from `_SubTex` (`alphaMap`, channel 2). `CharacterReflectionOffTrack`
  (`Character{n}_ReflectionOff(_insert)`, 128) and `CharacterReflectionOffAllTrack` (`ReflectionOff_All`, 93) as mv.json
  `reflectionOff` spans. Not yet: leaving out accessories / eyelashes / highlights (a Hasu costume isn't split that way).
- **Planar floor reflections** (2026-12-22; `stageInfo.enablePlanarReflection`, 10 MVs: Henceforth [0484], ルーマー
  [0490], 失敗作少女 [0510], 征け [0600], Henceforth's cut-ins 204840–204845; `src/mv/stage/planarReflection.ts`).
  From the 7.2.0 code (`.inspect-tmp/mv-reflection/`, `.inspect-tmp/mv-planar/*.s`): StageNode.OnLoad turns the global
  `_USE_PLANAR_REFLECTION` on, so every LightMap-Reflection material draws that program, and enables PlanarReflectionPass.
  - **The pass** (PlanarReflectionFeature / Pass, TypeDefIndex 26481 / 26483): a 1024² R8G8B8A8, point-filtered, clamped
    target (SetPass 0xAEEDE44) cleared to (0, 0, 0, 0) before the opaques (Configure 0xAEEE264, event 250); Execute
    (0xAEEE2AC) draws the PlanarReflection's meshes with Sekai/Live/DrawStencil (no colour, ZWrite off, stencil 1 Replace)
    under the camera's own view, then the camera's view × CalculateReflectionMatrix(plane through the component's
    position, normal its up; planeOffset and clipPlaneOffset 0) with an oblique projection clipped 0.1 m below the plane
    (CameraSpacePlane, the float at 0x1FAE67C), and every `ReflectionCaster` pass: Character-Caster (Character/Toon-v3),
    MusicItem-Caster (Character/Toon: the props), LightMap-Caster (Stage/LightMap only) and Monitor-Caster
    (Brightness/Monitor), all ZWrite on, Cull Front, stencil Equal 1 (the shader bundles' pass states). No effects, no
    other stage shader, not the floor. `_CharacterReflectionOff` is unused by the caster programs, so the ReflectionOff
    tracks don't touch it (征け's ReflectionOff_All spans its colour-blend clip).
  - **PlanarReflection** (11375): Start (0x5193460) collects GetComponentsInChildren<Renderer>()'s meshes and sets their
    material to queue 2999; Update (0x5193748) hands the pass its transform and meshes. One per MV, on the sea / water
    decoration (0484, 0510, 0600); ルーマー's stages have none, so its pass stops before drawing and the floors read the
    cleared target (its floor's `_Smoothness` is 0: unchanged).
  - **The floor program** (GLES3 `Sekai_Live_Stage_LightMap-Reflection__pass___USE_PLANAR_REFLECTION`): the lit floor
    (2 × tex × lightmap, overlay ambient, light, fog), then the target at its screen position pushed by water noise
    (screen uv × `_NoiseTex_ST` scrolled by `_MoveSpeed` × `_WaterSurfaceTime`, or polar uv round the object + `_CenterPos`)
    × `_DistortionPower` × `_ReflectionMode` × .1, faded by 1 / dFdy(camera distance) over `_DistortionDistance`, mixed
    in by `_Smoothness`, then × saturate(n·`_LightDir` × .5 + `_Brightness` + .5) where `_ReflectionMode` is on (the
    normal from noise taps or `_SecondaryNormalTex`); caustics (the `_USE_OVERLAY_FLIPBOOK` variant) added after. Its read
    is y = 1.5 − ½·y_ndc, past the clamped target's edge; the official video shows the mirror image at the floor's own
    position (2 − that), which is what's read (docs/data-not-from-the-dump.md).
  - **The water track** (WaterSurfaceTrack in the effect timeline, 0484: 10 clips, 0510: 5, 0600: 6):
    WaterSurfaceMixerBehaviour.ProcessWaterSurface (0x56BB96C) sets the controller's material instance (OnEnable
    0x519384C: its own renderer only) from the clip playing now, unmixed: `_WaterSurfaceTime` the director time, each
    field's Reference*Blend; no clip, nothing set (the last values and the scroll time hold). Exported as stage.json
    `waterSurface` (per frame at 30 fps); the colour blend (CharacterReflectionColorBlendTrack, 0484: 3 clips of
    Multiplication 0.75, 0600: 1 of Normal) as `reflectionColorBlend`: CharacterModel.UpdateReflectionColorBlend
    (0x5625984) gives the caster Normal = the colour, SrcAlpha / OneMinusSrcAlpha; Additive = colour × a, One / One;
    Multiplication = lerp(1, colour, a), DstColor / Zero, each zeroing the stencil where it draws. Henceforth's sea
    reflections are the sky through them, as the official video shows.
  - **Ours:** three's Reflector camera maths (a proper mirrored camera, its picture turned left to right, read at 1 − x),
    the casters on a layer of their own with their own materials, back faces culled and the stencil test on for the pass;
    the dancers' toon meshes (as `reflectionOf`'s, with the rim off: the Character-Caster program has none), the
    colour blend as a flat material; tangents from uv0 (the export drops the meshes' own). A stage exported before
    2026-12-22 (no `planarReflection` key, which the exporter now always writes) keeps the opaque floor until re-exported:
    0484, 0490, 0510, 0600 and 204840–204845 need it.
  - **Checked** against the official Henceforth video at 95.5, 100, 106, 117 and 123 s (`.inspect-tmp/mv-planar/frames/
    0484_official_before_after.jpg`): sky, dancers and props mirrored in the sea, the dancers as darker sky. Seen there
    with the sea decoration's own textures (the override textures were put on it by mistake until 2026-12-22, see
    "Prefabs" above); the thin dark line at the horizon was the floor's .01 read going up the screen past the mirror's stencil, gone with
    `_ProjectionParams.x` −1 (Unity's flipped projection; 2026-12-22): it wasn't stage 16's hall, whose meshes hidden
    left it in place. 0490 and Readysteady [0054] render unchanged (pixel diff 0).
  - **No quality gate in the game** (checked 2026-12-26, #398): `PlanarReflectionFeature.AddRenderPasses` (0xAEEDFFC)
    enqueues the pass whenever `EnablePlanarReflection` is set, and `StageNode.OnLoad` sets it from the MV's flag alone.
    The app has one quality level and one pipeline asset (`globalgamemanagers`' QualitySettings: "Sekal" (sic), the
    GraphicsSettings asset), and `MainCamera.Setup`'s `RenderingQuality` only goes to `PostEffectV2.Setup`, so every
    device draws it, at the fixed 1024². The only other readers of the flag are unnamed lambdas (0x73B7B28, 0x73B7C18)
    that skip the characters' mirrored `Reflection` passes while it's set: the planar pass replaces them rather than
    adding to them, as here. The player does the same: the 10 MVs draw it on every device, the target 1024² whatever
    the View resolution, which costs one more draw of the dancers, props and LightMap/Monitor stage meshes per camera.
    `enablePlanarReflectionSorting` (`PlanarReflectionPass.EnableObjectTransparentSorting`) is off in every MV
    (`check_mv_coverage.py` flags one that sets it).
- **CopyTransform and StageObjDrawCameraSelect** (2026-12-22, `export_pjsk_mv_stage.py`'s `components` and
  `camera_select_controllers`, `MvEnvironment`; checked against the game's code 2026-12-26, #398):
  - **CopyTransform** (TypeDefIndex 15802; 83 under the `decoration` roots the game loads, in 24 decorations, 30 MVs
    with Henceforth's cut-ins; the bundles' 8 others are on spare root prefabs beside `decoration`): `Start` is `Setup`
    (0x56951D0), which takes the serialized `target` if set, else `GameObject.Find(parentNodeName)`, and marks itself
    initialized only when it found one; `LateUpdate` (0x56952D0) then calls `SetPositionAndRotation(target.position,
    target.rotation)` every frame, scale untouched (and does nothing while uninitialized). None has a serialized `target`
    (survey of the stage, decoration and camera decoration bundles; the exporter writes `target` if one ever is, and
    `check_mv_coverage.py` flags it); of the 89 in the stage.json files, 83 follow `mainCam`, one `subCam` (posed once the
    sub camera is), two the stage node `ChessBG` (0307), and three have an empty name, so they never initialize and stay
    put, which the player matches by skipping them. Henceforth's (0484) is on a node itself named `mainCam` (its sky
    dome), so `GameObject.Find` could return the node itself; the official video has the sky behind the dancers from
    every angle, which only following the camera rig's gives, as the player does. The `CopyTransform.enabled` track
    (`m_Enabled`) switches the copy off; the node stays where it was last put.
  - **StageObjDrawCameraSelectController** (TypeDefIndex 15911; 29 in 6 MVs' decorations): no fields, no `Update`; only
    the mixer (`StageObjDrawCameraSelectMixerBehaviour.ProcessFrame`, 0x56A9EEC) calls `SetLayer` (0x56A9C04 →
    `ObjectDisplayCameraLayerUtility.SetLayer`, children too): the `DisplayCameraLayerKinds` (0 MV camera only, 1 sub
    camera only, 2 both) of the clip `PlayableUtil.GetCurrentClipIndex` (0xB081C88) picks, the input with the largest
    weight above 0 (the first of equals; the player's default policy), and Both when every weight is 0. The i-th controller of a decoration binds to the stage timeline's
    `StageObjDrawCameraSelectTrack<i>`; 21 tracks in 6 MVs, all bound (0091, 0586, 0662, 0680, 0705, 0728). The 8
    controllers no track binds (in 0586, 0662, 0680, 0705, and 0705's camera decoration `clock`) are never set, so their
    nodes keep their own layers, which the player draws by. 0662's curtain effect clips animate a controller's
    `m_Enabled`, which changes nothing (the class has no messages to run).
  - **Checked** against the official videos (2026-12-26, `compare_mv.py`; grids
    [0268](https://storage.googleapis.com/hasu-archive-docs/docs/media/mv398/0268-copytransform.jpg),
    [0474](https://storage.googleapis.com/hasu-archive-docs/docs/media/mv398/0474-copytransform.jpg),
    [0091](https://storage.googleapis.com/hasu-archive-docs/docs/media/mv398/0091-camera-select.jpg)): ノンブレス・オブリージュ's
    息が詰まる speech balloons and KILLER's clover and pixel backdrops (with its ガンバレ! card) sit in front of the camera as
    the video has them, and ドラマツルギー's main monitor (MV camera only) shows behind the band. 0402, and 0484 / 0490 for the
    planar reflection, match too; 0002 and 0054 are unchanged.
- **Effect light and keywords.** Every Default, Brightness, Particle and Specular effect program multiplies glow ×
  all-light into rgba (the player had it on the Brightness shaders' rgb only); the stage's Default / Particle / camera-prop
  Add materials likewise, Stage/Texture and Stage/ColorMap rgb × all-light. The exporters now write each material's
  `keywords` (`m_ValidKeywords`), which Particle/Uber-Transparent and -Brightness switch on: `BRIGHTNESS` (colour ×
  `_Intensity` × .5 into the bloom target, 162 materials), `SOFT` (the floor fade saturate(world y · `_Soft.w` +
  `_Soft.z`), on rgb when `_BlendMode` is 1, else alpha; Soft-Transparent the same), `COLORMAP` (the vertex colour
  looked up in `_ColorTex` at the particle colour's red and green, × `_Color`) and `APPLY_FOG`. Uber-Brightness
  premultiplies alpha, as Brightness/Add.
- **Post tracks whose type isn't a field index** (`export_pjsk_mv_post.py`). `PostEffectTrackBase.m_ParamType` names one
  of a clip's fields for most classes, but not for three (7.2.0 dump): IncidentLight's is which of three lights
  (`IncidentLightOrder`) and ChromaticAberration's a mode (FullScreen: `_offsetRGB`; Lateral: `_scaleRGB`), each driving
  all its fields; ScreenDistortion's Texture type covers `useNoiseTexture`, `noiseTexture`, `noiseTextureScale` and
  `noiseUVScrollSpeed`. Read as indices, the incident light lost its colour and length (it never drew, 76 MVs), the
  fringe kept one channel's offset, and the noise distortion went to the neutral grey. Now all fields, the type as
  `paramType`, the noise textures as `distortionTextures` (9 MVs). The player draws one incident light: no MV has two
  orders at once (DRD's only one is Order_3; 2026-12-22).
- **Clips picked by what they drive.** The game binds the camera timeline's tracks by name (`CameraNodeBase.BindTimeline`:
  each `PlayableBinding.streamName` looked up in `TimelineBindingObject`, which `SetupSubCameraObject` fills with the sub
  camera's own name), so the sub camera's clip is the Transform clip on the `SubCamera` track: 22 MVs name it
  `sub_Camera_*`, 告白 and 星に一番近い場所 `Sub_camera_*`, ヴィラン another MV's number; ハッピーシンセサイザ's sits on
  "Animation Track", which the game never binds, and 失敗作少女's and ロストアンブレラ's on no track. (The old prefix match
  had also taken the `sub_camera_adjustment_*` clips, which drive the CameraAdjustment component, for camera clips in 6
  MVs.) Faces are the clips animating the `Face` mesh's blend shapes (customType 20): CRASH THE PARTY's are `facial_*`.
  Clip names are typed by hand and drift (`sub_Camera_` common until 2025, `CharacterEye_` → `eye_` / `eyeLight_`).
  `pjsk_mv_export.py --sample-only` re-samples cameras and faces without re-baking the dances.
- **Int curves in binding order.** Unity 2022's streamed discrete (int) curves come right after the streamed float
  curves, before the dense and constant ones (`isIntCurve` on their bindings); `curve_channels` and
  `unity_assets.decode_clip` had put them last, so every constant channel after them was read off by their count:
  9 MVs' monitor `imageType` held float bits, 15 MVs' CameraAdjustment targets NaNs or 1.0's bits.

Still open from the audit: `docs/followups.md` ("MV field audit", #398). `scripts/check_mv_coverage.py` keeps it from
happening again: for the enum-like fields (shaders, keywords, wrap modes, light and stage track properties, post
classes, prefab types, clip extrapolation) it lists every value present as handled, a known gap, or NEW, failing on
NEW, and adds up the exporters' report notes across all MVs (a field dropped in 213 MVs shows as one line).

## Textures (2026-12-19)

- **Names that differ only in case** (2026-12-22): In Case You're Gonna Jump's stage has `tex_spotlight` and
  `tex_SpotLight`, and Flyer!'s cut-in's effects `c_white_01` and `c_White_01`. macOS's file system took them for one file,
  so one overwrote the other and the bucket had a single file; the other texture's URL answered 404 and, as the player
  awaited every texture, the whole stage failed to load (the MV played on the empty floor). The exporters now make names
  unique without regard to case (`tex_SpotLight_2`), and the player leaves a texture that won't load out instead of the
  stage. Those two were the only cases in the 245 stages, effects and props (survey 2026-12-22).
- **Wrap modes** (2026-12-22): the textures' own `m_TextureSettings` wrap (Unity's TextureWrapMode: 0 Repeat, 1 Clamp,
  2 Mirror, 3 MirrorOnce, which WebGL lacks: drawn mirrored). The effects exporter wrote them from the start, but the
  player only honoured Clamp, so Mirror drew as Repeat: 142 effect materials in 59 MVs tile a quarter of a shape 2 × 2
  and mirror it into the whole (`star_kr_quat`, Polar Star's opening cross flare; the quarter rings `cir_07_rap` and
  `rev_cir`; `Lens flare_03`), and repeated they came out as four copies of the quarter in a square, with streaks where
  the tiles met. The stage exporter now writes them too, only where they aren't Repeat (`sampler`): in the stage,
  decoration, camera decoration and override bundles 43 textures clamp (most of them light beams, `tex_beam`,
  `tex_spotlight`) and one mirrors (ラズベリー＊モンスター's camera decoration `vinet`), of 3,899 (survey 2026-12-22).

The stage's textures are WebP (quality 92 with libwebp's `exact`, which keeps the colour under transparent texels
that bilinear filtering at cut-out edges samples; lossless for data textures: colour strips, alpha maps, masks), and
the stage's ASTC 6×6 textures (Unity format 50: 279 of 284 in the first 40 stage bundles; a few ETC2) also as KTX2 of
the game's raw blocks, every mip level (export_astc.py's `astc_levels` and `ktx2_write.mjs`; rows bottom-up as Unity
stores them, which the player's texture transform takes: t = v·s + o instead of 1 − (v·s + o)). The player loads the
KTX2 where the GPU has ASTC (`astcSupported()`, as the costumes; `?astc=0` turns it off) and the WebP elsewhere.
Effect textures and the mesh flares are WebP only (MvEffects samples top-down images).
- **Filtering (2026-12-24):** 397 of 400 sampled stage textures have no mip levels in the game (`m_MipCount` 1). The
  KTX2 path samples them as stored; the WebP path made mips and drew distant ones softer. Both exporters now write
  `mipCount: 1` for those and the filter mode where it's Point (`sampler.m_FilterMode` 0: 18 effect textures), and the
  player samples them so (`unityFiltering`).
- KILLER: 9.5 MB of PNG became 2.8 MB of WebP; the KTX2s are 23.7 MB raw, 4.1 MB gzipped (the upload script now
  gzips `.ktx2`), and take about a tenth of an RGBA texture's GPU memory (what runs iPhones out of memory). Visible
  colour (alpha-weighted) is 35 dB or better against the PNGs, median 48 dB; alpha is exact. Both paths render the
  same (`.inspect-tmp/pjsk-mv/texcmp/render/grid.jpg`, 220 of 221 texture slots compressed on the KTX2 path).

## The effects (`scripts/export_pjsk_mv_effects.py`, 2026-12-19)

`pjsk/mv/<id>/effects/` in the shape the ported effect player reads (`pjsk-3d-effects/1`, `src/mv/stage/MvEffects.ts`),
from the effect timeline bundle (`live_pv/timeline/<mv>/effect`), whose prefabs are in the bundle itself.
- **Run:** `uv run --group pjsk --with pygltflib --with lz4 python -I scripts/export_pjsk_mv_effects.py --bundles
  <bundles> --mv 474 --out <public/assets/pjsk/mv/0474/effects>`.
- **Entries:** each `LiveEffectClip` of a `LiveEffectTrack` (`template`: `parentNodeName`, `prefab`, `clip`) with its
  TimelineClip schedule. The binding is the track's name: `Live Effect Track (n)` puts the prefab at the stage's root,
  `StageDecoration0` under the named node, `MainCamera` on the camera, `Character<n>` on a dancer's bone (not shown: the
  dancers are Hasu members). Clips under a muted group stay muted (KILLER's `debug_bloom`).
- **Prefabs:** their GameObjects in `effects.glb` (MeshRenderers' meshes, the particles' render meshes); each particle
  system is its `ParticleSystem` typetree as Unity serializes it, trimmed to the modules the player plays (Initial,
  Shape, Emission, Size, Rotation, Velocity, Colour, UV; Clamp Velocity and Sub-emitters apart) and each curve to what
  its mode reads. Systems that turn on another module are counted in the report (KILLER: Noise on 10, Inherit Velocity
  on 6).
- **Seeds:** `LiveEffectBehaviour.OnPlayableCreate` (RVA 0x4C22460, 7.2.0 dump) plays, stops and sets `randomSeed = 0`
  on every system of the prefab, so `seedPolicy` is `liveEffectReset` (the player's seed 0), as pjsk-hasu had it.
- **Animations:** the clip's paths are relative to the prefab's Animator (KILLER's `eff_0474_gr` has it on the child
  `root`), sampled at 30 fps; a channel that never changes is one value.
- **Renderers on while playing:** `LiveEffectBehaviour.OnPlayableCreate` collects the prefab's renderers
  (`GetComponentsInChildren<Renderer>`) and `PlayParticle` (RVA 0x4C21DDC) activates the object and calls
  `set_enabled(true)` on each, so a renderer off in the prefab draws while its clip plays (0431's roses: all four
  systems of `eff_0431_07a_haruka` are off in the prefab). The exporter writes every renderer enabled.
- **On a dancer** (`Character<n>` tracks; 308 clips in about 40 MVs, 2026-12-19 survey): `parentNodeName` is a PJSK body
  node: bones (`Hip` 56, `Head` 31, `Waist`, `Chest_const`, fingers), attach points (`Right_Hand_Attach`,
  `Left_Toe/CharacterCrossShadow` 92, 0539's ripples) and the formation (`Position`, `PositionOffset`). MvStage puts
  the effect at the Hasu member's humanoid bone (RetargetBake.cs's table; fingers and attach points on the hand, the
  cross shadow on the toe), turned by her bone's change from her rest pose on top of the PJSK node's rest rotation
  (the ladies_m body: the spine bones lie along −x, turned −90° about z), and scaled by her rest hip height / 0.592
  (CharacterModel.Setup scales the one-unit PJSK body by the dancer's height below PositionOffset, so a bone's effects
  grow with her; the formation stays in metres). `Position` / `PositionOffset` are the formation's frames that pose()
  computes. Checked on 0431 (video = timeline − 9.00 s): the roses on each dancer's Hip at 10 s and 16.8 s land near
  the official ones (`.inspect-tmp/pjsk-mv/align0431/v3/grid.jpg`), a little low.
- **KILLER:** 37 entries (5 muted), 17 prefabs, 272 particle systems; effects.json 5 MB, 90 KB gzipped.
  `eff_0474_moni` builds the equaliser, hearts and chat bubbles at the sub camera (x = 50 m), so `main_monitor_01` shows
  them at 50 s and 95 s as the official video does (`.inspect-tmp/pjsk-mv/align0474/v5/grid.jpg`).
- **Force over Lifetime** (2026-12-25; 405 systems in 29 MVs: glow [0339]'s rain falls by it alone, start speed and
  gravity 0, so without it the drops stood still and, as zero-length stretched billboards, didn't show): the force
  integrated twice over the age, life² ∫∫ of the curve over the normalised age, a world-space force mapped into the
  simulation space like Velocity over Lifetime's. Measured in the particle oracle (Unity 2022.3.62f2): constants, curves
  and two constants, local and world, on a turned and scaled system, all within Unity's own step error (½ F dt t: 0.008 m
  at 1 s, 1 m/s²); a world force on a local system moves it by the scale divided out, as the velocity does. Not played:
  `randomizePerFrame` (a new random each frame), and with Limit Velocity the force isn't limited (it's added outside the
  limited steps, as gravity and Velocity over Lifetime are).
- **Particle trails** (2026-12-26, #571; 1,444 systems in 54 MVs, the effect bundles alone: Teo [0610] 248, 0551 210,
  Pentatonic [0585] 196, 0621 173, Stella [0064] 104, 0041 96; 1,423 per particle, 21 ribbons; 29 on a renderer set to
  None, which draws only the trails). The exporter keeps the `TrailModule` and names the renderer's second material
  (`trailMaterial`, which the trails draw with); `MvEffects` builds one strip per particle each frame. Measured in the
  particle oracle (`BakeTrailsMesh` with a camera, 60 Hz steps; `TrailOracle.cs` in the oracle project's copy
  `~/.cache/hasu-web-reader/i571/ParticleOracle`):
  - *Points:* one at each 60 Hz step after the birth (none at the birth itself; a 30 fps step is split in two, so the
    same), every step with `minVertexDistance` 0, else the first and then each step farther than that from the last
    point kept; plus the head, at the particle. A point stays while its age *at the step before* is under the trail's
    lifetime (one point more than "age < lifetime"), and that lifetime is the lifetime curve at the particle's age at
    the step before too (for every point, not at the point's drop: a curve from 0.5 to 0.1 over a 2 s life left 38
    points at 1.0 s, 37 with the curve at the age now) × the particle's lifetime, × its size now with
    `sizeAffectsLifetime`.
  - *Width:* across the trail in the view plane (Unity's cross(segment, camera forward): perpendicular to the camera's
    forward, not to the ray to the point), at a join along the mean of the two segments' normals, widened by 1 / cos of
    half the turn up to 3×; × the particle's size now (√(x · y) with a 3D size) with `sizeAffectsWidth`, × width over
    trail, × the cube root of the system's scale volume (a (2, 1, 1) scale makes a 0.4 trail 0.504 wide; Shape scaling
    none). The +1 side (v's top) is cross(towards the head, forward).
  - *Along it:* u from 0 at the head (a ribbon: at its oldest particle); stretch the distance fraction × textureScale.x,
    tile the distance × textureScale.x (not the width), distribute per segment the point's index fraction, repeat per
    segment its index; v = ½ ± ½ textureScale.y. Width and colour over trail read the distance fraction, or the index
    fraction in the per-segment modes.
  - *Colour:* colour over trail (along it) × colour over lifetime (at the particle's age now, the whole trail) × the
    particle's colour now with `inheritParticleColor`.
  - *Space:* a local trail moves with its system (its points in the simulation space), a `worldSpace` one stays where
    each point was dropped (the system's simulation space at that step, as world-space particles keep their birth's),
    a world-space system's follows the particle's world path. With `dieWithParticles` off (353 systems) the trail
    outlives its particle, the points expiring by the last lifetime; `ratio` gives a trail to that share of the
    particles (ours by our own per-particle random, as the rest).
  - *Ribbons:* the living particles oldest first, joined, in turn into `ribbonCount` ribbons; each point its own
    particle's colour (× colour over lifetime at its own age) and size. A ribbon's sharp turns (the oracle's cone
    spray) didn't all follow the miter rule (some joins at 1×); not looked into further, the game's ribbons run along
    an emitter's path.
  - *Not measured:* whether Unity draws a renderer's trails under or over its particles (ours: under), the trail's
    `generateLightingData` (41 systems; no lit trail shader), `attachRibbonsToTransform` (2), ribbons split per parent
    particle beyond the one ribbon sub-emitter (0368).
  Cost: a point is the particle evaluated at its step, kept per particle from frame to frame (only the new steps are
  evaluated as the page plays; a seek recomputes, the same points), the strips rebuilt each frame, width and colour
  over trail read from 1,024-step tables. At the busiest trail moments (this Mac, update + render a frame, without →
  with trails): Teo [0610] 77–79 s 12.1 → 16.8 ms (39k trail triangles, 10 s trails at 0.05 m spacing; the build
  2.4 ms of it), Pentatonic [0585] 55–57 s 19.7 → 21.3, 0551 108–110 s 9.7 → 10.1, 0621 124–126 s 11.7 → 11.9, Stella
  110–112 s 1.7 → 3.3 (one draw per system showing trails: +26 to +69).
  Checked against the official videos (`scripts/compare_mv.py`): Stella's six shooting stars (28–31 s) cross the sky
  where and as the video's do, tapering at both ends. Regulus [0423]'s stars (99–104 s) fly a random direction
  (`randomDirectionAmount` 1): the game's seed 0 gives Unity's one, ours the player's own random, and they miss the
  2 m of sky its camera shows. スイートマジック [0041]'s streamers at 86 s are fewer and shorter than the video's.
- **Same-named siblings** (2026-12-26, with #571): the exporter named a node by its path, so siblings of one name
  shared an id and every system on them sat at the last one (458 particle systems in 36 MVs: Stella's six shooting
  stars flew from one place; 0057 82, 0127 72, KILLER's monitor dots 28). A repeated name now gets `#2`, `#3` … in its
  id; a clip's path still binds the first of them, as Unity's lookup by path does.
- **Modules not played** (survey of all 228 MVs, 22,661 particle systems, 2026-12-19): Noise on 4,047 (1,087 with
  strength above 0.3, in 86 MVs: 0489, 0585, 0457 the most), Trails 1,078 (played since 2026-12-26), Collision 565, Force over Lifetime 256,
  Inherit Velocity 53 (26 in world space; Unity applies none in local space). KILLER's are mild: Noise 0.05 with
  damping at frequency 0.5 (a centimetre or two of drift over a 1 s life), Inherit Velocity only in local space.
- **Smoke shaders** (2026-12-21; `Sekai/Live/Default/ColorMap-Smoke` in `shader/extend_live`, `ColorMap-Add-Smoke` in
  `shader/live`; 52 MVs): the GLES program multiplies `_MainTex` (uv 0 × its ST), `_ColorTex` (uv 1) and `_SubTex`
  (uv 0 × its ST, scrolled by `_PerformanceElapsedTime × _MoveVector.xy × .05`), then the vertex colour and the glow and
  all-light intensities, rgb × the vertex alpha. An unset slot is the shader's default, white. The player drew them as
  white quads before (0345's window light at 40 s). Ours read `_ColorTex` from uv 0 (the meshes carry one uv set).
  Programs dumped with `.inspect-tmp/pjsk-mv/tools/dump_shader.py` into `.inspect-tmp/pjsk-mv/shaders/`.
- **Unity's particle behaviours, measured** (2026-12-22, the field audit's leftovers, #398). A batchmode Unity
  2022.3.62f2 project of its own (`.inspect-tmp/mv-particles/ParticleOracle`, no game bundles: ParticleSystems built
  in an editor script, `ParticleSystem.Simulate` in 60 Hz steps, `GetParticles` and `ParticleSystemRenderer.BakeMesh`
  read back; `Assets/Editor/Oracle.cs`, outputs in `out/`, about a minute a run) answered what the player had guessed:
  - *Limit Velocity* (4,164 systems): the speed over the limit keeps (1 − dampen)^(30 dt) of its excess per step
    (frame-rate independent, normalised to 30 fps; the player had taken 1 − dampen per 60 Hz frame, twice as strong);
    Separate Axes limits each axis the same way (17 systems, flos, 告白; the module had been dropped). Drag is a
    deceleration, not a fraction: drag · dt off the speed each step, clamped at 0, × π (size / 2)² of the particle's
    largest axis with Multiply by Size (on in 915 of the systems with drag) and × speed² with Multiply by Velocity (the
    player had divided the speed by 1 + drag · speed · dt).
  - *Randomize Rotation* flips the Rotation over Lifetime spin with the start rotation (226 systems).
  - *A start delay between two constants* (126 systems, all in 告白): the game sets randomSeed 0 before playing, and
    with seed 0 Unity lands 58.5 % of the way from min to max, whatever the range (the player had taken the midpoint).
  - *PerceptualBlend gradients* (81 systems, 5 MVs): blended in Oklab between the keys' linear colours, the keys
    being sRGB (red → blue is (0.549, 0.325, 0.635) halfway, white → black 0.389).
  - *Arc and edge modes* (the Shape module's MultiModeParameter): Loop runs at speed × 360° a second round the arc
    (speed × 1 unit a second along an edge's radius) from the system's start, not restarting with its loops; Ping-Pong
    goes back and forth; Burst Spread spaces a burst evenly (n − 1 gaps, n round a full circle); a spread snaps every
    mode, Random too, down to a multiple of spread × range. Spheres, hemispheres, cones, donuts and circles take the
    arc (the player had honoured Burst Spread on circles only: 628 spheres, 56 cones, 30 donuts, 37 hemispheres in
    Burst Spread, about 100 cone / donut / circle systems in Loop or Ping-Pong, 12 edges); boxes and rectangles have
    no arc, their modes do nothing. A sphere's arc goes round Z, and a hemisphere is the +Z half (the player had put
    the poles on Y: 345 hemispheres pointed the wrong way).
  - *Align to Direction* (87 systems, 10 MVs): the start direction (the shape's, in the system's own space even when
    it simulates in world space) becomes Euler x = asin(−dy), y = atan2(dx, −dz) on top of the start rotation. Unity
    turns a view-aligned billboard by its full 3D rotation (the quad tilts in the camera's frame: Euler (x, y, −z));
    the player had used z only, so the 1,638 view billboards with a 3D start rotation now tilt as well.
  - *Velocity over Lifetime in world space* (178 systems, 8 MVs): the world vector, × the system's scale
    component-wise, mapped into the simulation space (a world velocity (1, 0.5, 0) under a scale of (2, 1, 0.5)
    moves a particle (2, 0.5, 0) a second).
  - *Sub-emitter properties*: Inherit Rotation adds the parent's rotation at the trigger to the child's (22 systems);
    Inherit Lifetime multiplies the child's lifetime by the parent's remaining lifetime in seconds (24; a Death
    sub-emitter inheriting it emits nothing, none being left); Inherit Duration changed nothing in any run (18). A
    Birth sub-emitter's bursts fire in its first cycle only, and a looping one's rate holds its curve's value at 0 (174
    links with a rate curve); a Death sub-emitter emits its first burst's count once (the data's 178 Death children
    have one burst at 0, as the player has them).
  - *Render modes and alignments* (`BakeMesh` with a camera: the vertices Unity draws). A mesh particle's vertices are
    its mesh + the pivot (x, y, −z), × its size, turned by its rotation, × the system's scale on those axes, then
    turned by the alignment's frame: View the camera's rotation (1,581 systems, 124 MVs, had drawn in the system's
    space), World none (701), Local the system's (the only one the player had), Facing looking from the camera at the
    particle with the camera's up (16), Velocity looking along the world velocity with world up (39, About me). A
    view billboard turns in the camera's frame by Euler (x, y, −z). A velocity-aligned billboard lies across its
    world velocity, the frame's up being world Z, turned clockwise (6 systems, フューエル). Horizontal and vertical
    billboards put their corners on a circle of radius size / 2 (so the quad is size / √2 a side), turned clockwise:
    the player had turned horizontal ones the other way and drawn vertical ones √2 too big, unturned and facing the
    camera's position (Unity faces its plane: the camera's right flattened onto the ground). Their pivot moves the quad
    by size × (x cos(45° + θ), y sin(45° + θ)) on its own axes, unturned, and z × size along the normal (up for a
    horizontal one, towards the camera for a vertical one): ももいろの鍵's 37 light pillars with pivot y 0.5 now stand on
    the floor (38 vertical, 33 horizontal systems with a pivot). A stretched billboard (1,612 systems, drawn as view
    billboards until now) has its head edge through the particle and its tail size · lengthScale + speed ·
    velocityScale back along the velocity in 3D, size wide across the velocity's direction on screen, u running head
    → tail; its pivot moves it x × size across and y × size · lengthScale along; rotation doesn't turn it. The
    player takes each particle's velocity by evaluating it again 1/240 s earlier. Not played: the camera velocity
    scale (44 systems at 2: the camera's own motion would have to be known), freeform stretching (not exported).
  - *The randoms* (2026-12-26, #607; the 2022.3.62f2 editor binary, arm64 with symbols, disassembled with
    `llvm-objdump`, and `RngOracle.cs` in `~/.cache/hasu-web-reader/i571/ParticleOracle`; every rule below matched the
    oracle bit for bit). The generator is `RandN`, four Xorshift128 lanes: `RandN::SetSeed` (0x1008da5c4) seeds lane i
    like `Rand(seed + 367·i)` (x = s′, then y, z, w each the one before × 1812433253 + 1). A draw is t = x ^ (x << 11),
    w = w ^ (w >> 19) ^ t ^ (t >> 8); a float is (w & 0x7FFFFF) / 8388607. `ParticleSystem::ResetSeeds` (0x10145b908)
    gives the initial, shape, collision, force and lights modules their own copies, seeded alike (a fresh seed first
    with the auto seed on), and seeds a scalar `Rand` for system-level randoms (the start delay's 58.5 % at seed 0 is
    its first draw, 0.5841). `InitialModule::Start`: particle j takes lane j mod 4, and each group of four uses five
    draws, in order the particle's `randomSeed`, start lifetime, size, rotation and colour (a 3D size or rotation adds
    two each), drawn whether or not the value is random (96 of 96 seeds and values matched). Start speed is hashed per
    particle in `ParticleSystem::StartVelocity`: the first draw of `Rand(randomSeed + 0x96AA4DE3)` (32 of 32 matched).
    The shapes draw from the shape module's copy. `EmitterStoreData` (0x10264ac88) then lerps the direction towards a
    random unit vector (φ = 2π r₁, z = 2r₂ − 1) by `randomDirectionAmount`, then towards the normalised position by
    `sphericalDirectionAmount`, then adds a random unit vector × `randomPositionAmount` to the position. A cone is the
    exception (`StartCone`, 0x102645568, passes 0 there): its random direction lerps the base offset towards a second
    random point on the base (angle 2π r × the arc, radius √(1 − 0.999 r)), so it stays inside the cone (the oracle's
    1° cones at amount 1 kept within 0.84° of the axis). The player now does all of it (407 cone systems in 25 MVs had flown
    anywhere: Regulus [0423]'s shooting stars, Teo's, 0621's fireworks; the spherize lerp had come before the random
    one in 405 systems; the position offset had reused the direction's random vector, scattered through a ball). The player's per-particle randoms are still its own hash: matching Unity's particle for
    particle needs each shape's draw order, the over-lifetime modules' hash constants and how part-filled groups and
    rates advance the lanes (`out/rng.json` holds the measurements).
  - *A gravity-modifier curve* (2026-12-26, #607; 132 systems in 22 MVs, Regulus [0423]'s 19 among them) is read at
    the system's normalised time on every step, not at the particle's birth or age (`GravityOracle.cs`: Regulus's curve,
    0 at the start, 0.529 at 2.7 %, 0 at the end, on a 5.5 s system; particles born at 0 and 1 s, living 2 and 5.5 s,
    fell by the curve at the system's time to within Unity's first-frame step, 0.04–0.25 m after up to 18 m). The
    player had read it once at the birth, so every Regulus star, whose curves start at 0, flew flat; now their fall is
    ∫ from birth to now of (now − τ) · modifier(τ / duration), over the loops (a stopped system's time holds at its end),
    and they descend across the constellation as in the official video (100–101 s).
  - *Sort mode* (174 systems; 96 youngest in front, the order the player writes them in anyway): by distance and by
    depth draw back to front, oldest in front draws the youngest first.
  - *Rate over Distance* (544 systems, 11 MVs; 414 emit only by distance): Unity counts the emitter's world distance
    (the system's scale doesn't change the count), local-space systems too, and a Birth sub-emitter counts its
    parent particle's (a parent at 3 m/s with a child at 4 per metre leaves a child every 0.25 m, born as the parent
    passes there; 372 systems, supernova's and Fire◎Flower's firework trails). The player walks the parent particle's
    path every 1/60 s of its age and puts a child at each multiple of 1 / rate; an own emitter's path is the one its
    prefab's animation gives it (a moving binding's share isn't known statelessly, so 0621 東京サマーセッション's camera-
    and stage-bound ones still emit by time only). Those fireworks are sub-emitters of sub-emitters (the rocket's death
    starts 20 sparks, each spark's flight starts its trail): sub-emitters now chain to any depth (they had played the
    middle system as if it started on its own at the clip's start). supernova's firework prefabs still don't show at
    93–106 s: they sit 170–220 m to the side (+x) while the camera looks down −z, where the official video has them
    behind the dancers (not yet looked into). Cost: a firework moment (supernova at 99 s, about 6,000 trail particles)
    takes the page's update + render from 11 to 14 ms on this Mac, with Limit Velocity's 60 Hz steps carried over from
    the frame before per particle (a pure function of the particle, so a seek just recomputes) and the trail children
    started on their parent's sampled path.
  - *World-space simulation* (2,059 systems; 623 of them in 19 MVs moved by their prefab's animation): Unity keeps a
    particle where it was born. The player evaluates the prefab's animation at the particle's birth (the emitter's
    simulation space then, the binding as now) and maps the start point and the start-velocity travel from there into
    now's simulation space (Velocity over Lifetime and gravity stay as now has them, as Unity applies them each frame);
    a still emitter's particles are unchanged. 熱風's ribbon emitters (A001–A005) now leave their sparkles along the
    path where the official video draws its trails (`.inspect-tmp/mv-particles/off/0489/grid.png`). The binding's own
    motion too, since 2026-12-22 (1,479 systems on a dancer's bone in 31 MVs, about 300 on cameras and stage nodes):
    MvStage hands the effects the bindings at any earlier song time (`PastBindings`): the MV camera and the sub camera
    posed from their clips then, a stage node from the stage's tracks (`MvEnvironment.nodeWorldAt`; CopyTransform and
    LookAt left out), a dancer's anchor from her body posed then (`poseBody`, the humanoid solve and formation only),
    sampled at 30 Hz per anchor, interpolated, her pose now put back after (`anchorAt`). Stateless: a seek gives the
    same particles as playing up to the time. Under the free camera, a MainCamera-bound system's past isn't known (taken
    as now). A particle's song time is its clip time's from now's on a straight line (a held or looped clip's
    extrapolation bends it), and a Character track's dancer is the one playing it now (one an override handed it to
    since is taken as hers then too). 0252 DREAM PLACE's fingertip stars at 46 s now rise and spread above the dancers as in its official video.
  - *Curve wrap modes* (2026-12-26, #577; the particle oracle's `Oracle577.cs` in
    `~/.cache/hasu-web-reader/mv-577/ParticleOracle`): a particle curve whose keys stop short of 0 or 1 wraps past them
    by its own `m_PreInfinity` / `m_PostInfinity` (serialized 0 PingPong, 1 Repeat, 2 Clamp, 3 Default, which clamps; a
    WrapMode written by the editor, read back), over the keys' span: a size curve 0 → 1 over 0–0.25 set to Repeat goes
    0.4, 0.8, 0.2, 0.6 at 1, 2, 3, 4 s of a 10 s life. Velocity over Lifetime wraps the same way. In the bundles, 4,200
    curves of enabled modules in 77 MVs have a wrap that takes effect, nearly all Repeat (Size over Lifetime 3,300,
    Velocity 350, Rotation 340, the sheet's frame over time 224 in 6 MVs, Emission rate 13, start rotation 3); only 0,
    1 and 2 occur. The exports had dropped the fields, so they clamped. エンヴィーベイビー's [0402] four
    balloons (one mesh particle each, 60 s, Velocity y 0.01 × a 0.10-long curve set to Repeat × Speed Modifier 1000)
    sank 5 m through the floor by 133 s instead of bobbing round their animated nodes, so the official video's red
    balloons at 129–134 s were missing; with the wrap the player's balloon is within 2 cm of Unity's at 6, 20 and 36 s
    and they're where the video has them. The exporter writes the two fields where they aren't Clamp, `curveAt` wraps,
    and the integrals' tables take 32 steps to the shortest wrapped period (STEPS at least, 4,096 at most; the
    integrated curves' shortest is Velocity's 0.045 of a life, 711 steps; the emission rate's 64-step table already has
    46 steps to its shortest, 0.72). Measured on
    the way: Speed Modifier multiplies Velocity over Lifetime's x / y / z as well as the start speed (y 0.01 × 1000 moves
    100 m in 10 s), and a modifier curve is integrated with the velocity (∫ v · m, a modifier 0 → 2 over 10 s with
    y 1 moves 0.62 m in 2.5 s), where the player multiplies by the modifier now (72 systems in 17 MVs; #628). And the
    6-argument `Keyframe` constructor makes a key weighted (Both), so an oracle copying a curve's weights must set
    `weightedMode` back: the game's keys are None (Unity then follows plain Hermite, within 3·10⁻⁴).
- **Unity's built-in meshes** (2026-12-22): prefabs reference Unity's own Cube (path id 10202) and Plane (10209) in
  `Library/unity default resources`, which ships with the engine (the APK carries it), not in a bundle. The exporters
  couldn't resolve them and left the renderers out: 気まぐれメルシィ [0281]'s cyan cube particles at 11 s, 0585's 865
  cubes, 0521's 101, 熱風's 95, 征け's 63; 1,311 cubes, 239 planes and 75 particle systems in 47 MVs (stage and effect
  prefabs). `load_env` (export_pjsk_mv_stage.py) loads the game's own copy (the 7.2.0 APK's data,
  `~/.cache/sekai-re/scratch/apkdata/`), else a Unity 2022.3 editor's (byte-identical exports, 2026-12-22), and stops
  the export without either.
- **Monitors inside effect prefabs** (2026-12-22): 12 MVs' effect prefabs carry `LiveMonitor` screens. The effects
  exporter writes them on their node (`monitor`: imageType, controls); the player hands their meshes to the stage
  (`MvEnvironment.adoptMonitors`), which feeds them like its own (the main or sub camera's picture, or the sheet), and
  makes the sub camera's target when one shows it. supernova [0457]'s fireworks are laid out 106–1,111 m along +x and
  filmed by its sub camera (at x 200, looking down −z) onto two such screens behind the dancers; over the sky card
  below they show as in the official video (93–106 s). An effect clip's LiveMonitor fields (0662's
  `bg_black`: brightness, fade, fadeColor) go into the adopted monitor's controls each frame; the imageTypes a clip
  switches one to are added to its feeds.
- **Components in effect prefabs, and their clips' fields** (2026-12-23): the effects exporter reads `ShaderProperty`
  (0509, お気に召すまま) and `LiveMonitor` on prefab nodes, and their clips' MonoBehaviour bindings (typeID 114, by the
  class's field CRC32s and `m_Enabled`) as `component` channels: 125 in 0509 (its `eff_0509_mb_*` lights blink with
  their intensity), 14 in 0662. ShaderProperty.OnUpdate (7.2.0, `0x56194AC`): every material of its node's Renderer
  gets `SetColor(COLOR_ID, color × intensity)` (alpha too) and `SetVector(Y_AXIS_ID, transform.up)`; with
  autoDisableRenderer the renderer is on only while alpha × intensity > 0.01 (rodata `0x1FAEA00`), set after the
  animation. The player applies the colour before the clip's own `_Color` (a renderer property block, which wins) and
  the switch after. Also read since 2026-12-23 (the survey's counts included the stage bundles the effects depend on; the effect
  prefabs' own are smaller):
  - **LookAtAxis** (0662's 24 candle flames, 0509, 0571, 0621): turned to the camera about its axis each frame, the
    stage's rule (`controllers.ts`'s `aimLookAt`, now shared). The game's `UpdateCamera` (`0x562B0C4`, at each
    camera's render) aims at the rendering camera unless `RenderConfig.lookAtTargetCamera` is set, then only at that
    one; who sets it wasn't traced, and both the stage and the effects aim at the MV camera.
  - **EffectDrawCameraSelectController** (0662, 0680, 0681, 0705, 0728): which camera draws it,
    `ObjectDisplayCameraLayerUtility.SetLayer` (`0x56A9A58`): 0 `LayerID.MainCamera`, 1 `SubCamera`, 2 `LiveMV`
    (both), children too. Its `Update` changes the layer only once `_displayCameraLayerKind` differs from its value at
    `Start`, so until a clip changes it the instance keeps `LiveEffectBehaviour`'s `LiveMV`. `MvEffects.cameraPass`
    hides it from the other camera's pass. 0662's clips switch effects to "MV camera only" and back: the sub camera's
    screens lose them, the main picture doesn't change.
  - **ParticleShaderSettings** (98 systems in 10 MVs): its `UpdateMode` (`0x564A834`) turns on custom data stream 1 =
    1 (Additive) or 0 (AlphaBlend), which `Sekai/Particles/Additive+AlphaBlend` reads as `uv0.z` (alpha kept only
    where ≤ .5, so Additive adds). Played, but every one sits on a system drawn with `Default/Transparent`,
    `Brightness/Transparent`, `Brightness/Add` or `Specular/Transparent`, none of which reads the stream: no visible
    change in any MV (2026-12-23).
  - **BrightnessMaterial** (0001's 24 systems): its `Update` (`0x56BCF78`) puts `intensity` and `mainTexST` in the
    renderer's property block as `_Intensity` and `_MainTex_ST` (the clip's own material channels go on top). Three
    of 0001's have 0.1 where their material has 2.0: their bloom 20× dimmer at 111–119 s.
  - Clip bindings to `SekaiCharacterEye` (107), `CameraAdjustment` (5) and `SekaiCharacterRimLight` (1) target classes
    no effect prefab carries: Unity skips them, nothing to play.
  - Stretched billboards' camera velocity (`m_CameraVelocityScale`, 6 systems in 0368, 2.0): Unity takes it from
    `Camera.velocity`, the camera's movement between rendered frames, which a batchmode oracle doesn't advance; not
    measured, so not played.
- **Shaders drawn texture-only or approximately, settled** (2026-12-24):
  - **`ColorMap-Mask-Distortion`** (shader/live, read now that `pjsk_shader_to_glsl.py` cuts a program's text at its
    first non-text byte: this one has binary right after it). Colour pass: `_MaskTex` on uv0 pushed by
    (`_MaskDistortionTex` − uv) × amount, × `_NoiseTex` (uv2) pushed by `_NoiseDistortionTex` × amount, both scrolled by
    time × .05 × their speeds, × `_Intensity` × vertex colour × `_MainColor`, the soft floor fade, glow × all-light and
    the scaled fog. The particles' renderers stream only position, normal, colour and uv0, so their uv1–uv3 read 0. 0478
    フューエル's fire, white cards before, now burns as in its official video (65–90 s); also 0682, 0728, 102670,
    104780 (0538's and 0597's renderers are render mode None). Its `DistortedUvBuffer` pass adds (noise × mask).x ×
    `_EffectDistortionIntensity` (xy) and the colour pass's alpha weight (z) into a buffer that
    `Hidden/Sekai/Live/ApplyDistortion` (the APK's asset pack) reads: the frame offset by 2·xy × .01 where z ≥ .001,
    before the post (the bloom's source not moved). Only where `stageInfo.enableEffectDistortion`: 0538, 0597, 0728;
    of those only 0728's water draws. The player: a twin of each draw on layer 30 (`DISTORTION_LAYER`), added into a
    half-float target the frame's size through the MV camera after the scene pass, each fragment behind the scene's
    depth dropped (`DistortedUvBufferPass`: `renderPassEvent` 500, AfterRenderingTransparents, set in its constructor
    0xAEE9360; `OnCameraSetup` 0xAEE94F4 binds the camera's depth target, so the buffer is the camera's size), the
    offset in the post's grade pass on the frame reads. 0728 at 10 s keeps 8,297 of about 40,000 water pixels; at 120 s
    none, every one 4.2e-4 (window depth) behind a surface drawn after it (2026-12-24; no official video to check).
  - **`Sekai/RankLive/UI/AlphaClip`** (0471, 103685): a UI shader, alpha × (object position inside `_ClipRect`), a
    global only the UI sets and zero for an effect: drawn nowhere. 0471 ULTRA C's white cards at 65 s are gone, as in
    its official video.
  - **`Mobile/Particles/Multiply`** (0110, 8 systems): mix(white, texture × vertex colour, their alpha), Zero / SrcColor.
  - **`Standard`** (5 MVs' `Plane_colli`) and the game's copy **`Sandbox/Standard`** (the `lambert1` material on 0001's,
    0076's and 0077's stages): their passes are ForwardBase/ForwardAdd/Deferred, which URP never draws (the error
    shader only in development builds): the stage hides them; the effects' all sit on inactive collision planes.
  - **`Unlit/Texture`** and **`Unlit/Transparent Cutout`** (0621's stage): texture only, the latter with `_Cutoff`:
    drawn exactly.
  - **URP `Particles/Unlit`** (48 MVs): every use is Unity's default particle material (white, alpha blend, multiply
    colour mode, no soft particles, fading or distortion): texture × vertex colour, drawn exactly.
  - **`Particles/Standard Unlit`** (0213): the shipped pass has fixed One / Zero, not Unity's source's property-bound
    blend; its sparkles at 147–152 s match the official video as drawn.
- **Depth of field and effects** (2026-12-24): the effect programs write the depth-of-field CoC target as CoC × `_ZWrite`
  (Default/Transparent, Mask-Distortion …); the Particle/Uber shaders only with `CALC_DEPTH`, else 0. Every
  `CALC_DEPTH` material (83, 36 MVs) has `_ZWrite` on, and no depth-writing Uber material lacks it, so the player's
  depth of field, which reads the depth buffer, blurs each as the game does. Also: `unity_builtin_extra` loads with the
  built-in meshes (0123's hearts' `Mobile/Particles/Alpha Blended`, path id 10721), and `shader/unlit` is fetched
  (0681's jewels' `Sekai/Unlit/TextureColor`: texture × `_Color`, opaque).
- **Sitting and guitar bodies** (2026-12-24): a position's `prefabType` (ModelPrefabType: 0 Default, 1 Sit, 2 Guitar;
  35 and 42 MVs) makes `CharacterModelUtility.CreateCharacterModelPartsGroup` (`0x5282BB0`) load `sit_body` or
  `guitar_body` instead of `body` from the same PJSK body bundle. Ichika's (`characterv2/body/01/0001/ladies_m`):
  the same mesh and bones; the seated one turns some skirt and accessory SekaiSpringBones off and changes their
  colliders, the guitar one gives the skirt other sphere colliders and a smaller radius (clear of the instrument), and
  both add Unity CapsuleColliders on the legs and torso. The pose is the clip's either way. It matters only for the
  Original tile's PJSK dancers (the Hasu stand-ins have no such variants; their cloth simulates against their own
  pose), which wear each character's base costume anyway; not exported (52 more GLBs, or the variants' collider nodes
  mapped onto the base GLB).
- **Skinned meshes in effect prefabs** (2026-12-23): 104 in 9 MVs had been left out. All are boneless (Unity draws the
  mesh at its own node): exported as meshes, their blend shapes as glTF morph targets (each channel's last frame at
  Unity's full weight; positions only), the renderer's weights as `morphWeights`, the clips' `blendShape.<name>`
  bindings (typeID 137) as `morph` channels (weight / full weight). The effect mesh shader takes three's morph and
  skinning chunks. 0610's 54 gold lines now sweep across the field at 56 and 73 s; お気に召すまま's `main_moni10` /
  `11` are monitors (adopted as above), its yellow screen at 110 s as in the official video; 征け's 24 pillars grow
  only under the final fade. A skinned mesh with bones is exported with them (MvStageExporter.skinned), without blend
  shapes (none in the MVs).
- **Effects on the sub camera's rig** (2026-12-22): a clip bound to `SubCamera` (its `Camera` or `subCam` node, 33 clips
  in 11 MVs) goes on the posed sub camera (posed before the effects each frame, `MvStage.poseSubCamera`); they had
  been left out. `LiveEffectBehaviour.OnPlayableCreate` puts every instance on one effect layer
  (`GameObjectUtility.ChangeLayer`, children too), so the main camera draws them as well, as ours does.
- **SpriteRenderers** (2026-12-22): only supernova's effect prefabs have any (2): exported as a quad of the sprite's rect
  / pixels per unit round its pivot, with Unity's Sprites/Default (texture × the renderer's colour, rgb × alpha, One /
  OneMinusSrcAlpha, both sides) and its sorting order: the dark sky card (0.05, 0.06, 0.09) 0.1 m before the sub
  camera, sorting order −1, under the fireworks.
- **Not yet:** the effect timeline's own AnimationTrack (KILLER's `ground_EF` group plays `ani_eff_0474_gr` on a
  track as well as in its LiveEffectClip) and the modules above.

## The post effects (`scripts/export_pjsk_mv_post.py`, 2026-12-19)

`pjsk/mv/<id>/stage/post.json` (`pjsk-mv-post/1`) for pjsk-hasu's post player (`src/mv/stage/MvPost.ts`,
`postBlur.ts`, ported as they are), from the camera timeline's post tracks (MeshFlarePara, LegacyBloom, LightOverlay,
SaturationBlur, Saturation, Lut, FadeOut, SekaiDof, DirectionalBlur, Vignette, Solarization …).
- **Run:** `uv run --group pjsk python -I scripts/export_pjsk_mv_post.py --bundles <bundles> --mv 474 --out
  <public/assets/pjsk/mv/0474/stage>` (needs `live_pv/model/mesh_flare_para/textures/<mv>` for the flares).
- **One parameter per track:** a post track drives only the parameter its `PostEffectTrackBase.m_ParamType` names (the
  class's `<X>ParamType` enum, in the clip's field order; DirectionalBlur's two types are the `directionalBlur*` and
  `radialBlur*` fields, Vignette's one type and MeshFlarePara's none drive all). Writing every field from every track
  let a Scatter track's unused intensity override the Intensity track's (KILLER at 80 s: 0.05 for 0.07) and a focal
  length of 0 override 60 mm.
- **Values:** each clip parameter is a `Sekai.Timeline.Common` type. A `BlendBase<T>` is `CalcBlend` (RVA 0xA034CDC,
  7.2.0 dump): `blendType` 0 (Const) gives `beginValue`; 1 (Blend) maps the song time to 0–1 over the clip
  (`RuntimeBeginTimeStamp` to `RuntimeEndTimeStamp`, the clip's start and end), through `blendCurve`
  (`AnimationCurve.Evaluate`, 0 for a curve without keys) and lerps to `endValue`. A `ParamBase<T>` is its `param`.
  Written per frame at 30 fps, null where no clip plays, with the clips' weights; the player keeps its defaults between
  clips (pjsk-hasu's, e.g. bloom intensity .5).
- **LUTs:** the `LutClip`s' `Texture3D`s as raw files, front and back by the playing clips: 16³ RGBA8, or in 10 MVs
  (0344, 0357, 0402, 0410, 0422, 0424, 0442, 0451, 0484, 2048) 32³ RGBA16F half floats (graphics format 48, 262,144
  bytes). `MvPost.ts` tells them apart by size and samples each at its own texel centres; until 2026-12-20 it read the
  half floats as bytes at 16³, and those MVs' grading came out garbled (the official-video spot check, below).
- **Mesh flares:** `MeshFlareParaTrack._meshFlareParaOrder` (0–2) picks the slot; the textures are
  `MeshFlareParaTexData._texture2Ds` from `live_pv/model/mesh_flare_para/textures/<mv>` (KILLER: `common_texture` in all
  three).
- **The shaders, checked against the game's** (2026-12-19, GLES3 from the app's asset pack, "The game's camera rigs";
  dumps in `.inspect-tmp/pjsk-mv/shaders/`): `Hidden/Sekai/V2/UberPost`'s Final pass has MvPost's grade formula for
  formula: bloom `src + b − mode·src·b`, the overlay (2co / 1 − 2(1 − c)(1 − o)) along the bright–dark axis in
  aspect-scaled screen space, the incident light, the saturation blur's mix then a clamp, the saturation matrix
  (.701 / .299 / .587 / .413 / .114 / .886), solarization, the LUT lookup (c · 15/16 + .5/16, front then back, both from
  the pre-LUT colour), the fade before the props, the vignette. The one difference, a clamp right after the bloom that
  the game doesn't have, is gone. `SaturationBlur` applies the same saturation matrix (MvPost's luma mix is it to
  within .001). `Hidden/SekaiRP/PostEffect/BloomLegacy`'s blur is postBlur's 7 taps (0.65 / .204, 2.43 / .198,
  4.37 / .098) and its ConbineURP pass doubles, the gains' 2×.
- **The dancers in the bloom:** the game's toon program writes its bloom source (SV_Target2) as the lit colour × the
  costume's `_ValueTex.g` plus the rim × `_SekaiRimLightFactor.y`, which `SekaiCharacterRimLight.Update` (RVA
  0x5616A60) fills with the rim light's `emission` (the vector is range, emission, edgeSmoothness,
  GammaToLinear(lightInfluence)). Our dancers write the rim × emission (hasuPerformer.ts, `sekaiBright`); Hasu costumes
  have no `_ValueTex` mask, so the lit-colour part is left out. KILLER's emission rises to 2.0 at 79–81 s, where the
  official video glows.
- **KILLER:** 41 tracks, 3 LUTs. The frames take on the official video's pastel haze and soft background
  (`.inspect-tmp/pjsk-mv/align0474/v9/grid.jpg`), with the dancers' rim glowing at 79–80 s; the official's softer
  glow over the whole outfit is the costume mask's part.

## Rendering an MV (`scripts/render_mv.mjs`)

An MP4 of any packaged MV, as the player draws it:

```
node scripts/render_mv.mjs --mv 474 [--vocal sekai|<assetbundle>] [--cast <token>] [--from 30 --to 40] \
    [--size 1280x720] [--fps 30] [--crf 18] [--no-audio] [--site <url>] [--out <file.mp4>]
```

- **How:** headless system Chrome (Playwright, `CHROME` overrides the path) loads `live.html?mv=` and makes the stage
  itself exactly `--size` (it adds the header's and play bar's height to the window). It then steps
  `window.__mvStage` frame by frame at exact times and pipes JPEGs to ffmpeg, which muxes the vocal. ffmpeg is bounded
  by `-t` and `-fs`. Frames don't depend on the machine's speed: KILLER, 111 s at 1280 × 720 / 30 fps, took 42 s on
  this Mac (2026-12-18).
- **Server:** without `--site` it starts its own dev server (Vite, local assets) from the checkout and stops it after.
  So the MV must be packaged in `public/assets/pjsk/mv/<id>/`; in a worktree, symlink the main checkout's
  `public/assets` first. Run it with the sandbox off.
- **Defaults:** the player's vocal (the unit's) and cast, the whole timeline. The output is
  `.inspect-tmp/pjsk-mv/renders/<id>-<vocal>[-<from>-<to>].mp4`.
- **Same as the player:** the stage as far as phase 4 has got ("The stage").

## Checked against the official video (MV 0002, 2026-12-18)

- **The video:** ROKI's official 3D MV, `PD8PHqWuSUI` (プロジェクトセカイ channel, uploaded about 2021; 1920 × 1080,
  60 fps, 114.5 s). YouTube walls yt-dlp and the VS Code browser from the session ("Sign in to confirm you're not a
  bot"), so the user downloaded it into the main checkout's `.inspect-tmp/pjsk-mv/official/`.
- **Offset:** video time = timeline time − 3.12 s. The video's audio against `0002_02.m4a` (the sekai version), as 100 Hz
  loudness envelopes, peaks at −3.10 s (r = 0.82); the waveform at 20–40 s puts it at −3.121 s.
- **The grid:** 8 times from 15 to 106 s, official, ours with the formation scaled by height, and ours unscaled
  (`.inspect-tmp/pjsk-mv/compare-0002-unscaled/grid3.png`; ours from headless Chrome,
  `.inspect-tmp/pjsk-mv/tools/mv_frames.mjs`).
  - **Formation:** unscaled matches. The wide shots (15, 64 s) have all five in the official layout: the front
    corners, the drummer (position 2, `prefabType` 1, sitting) back left, the keyboard back centre, position 0 front
    centre. Scaled by height (about 1.5×), the front corners fell out of the frame.
  - **Camera:** the close-ups (25, 38, 52, 106 s) frame position 0's face as the official ones frame Ichika's
    (position 0 in `musicDanceMembers`). Scaled, they landed on a jaw or the hair. The framing and timing of the cuts
    match.
  - **Not compared yet:** the stage, instruments, lighting and post effects (phase 4), and the official cast versus
    ours.
- The upload predates later MV updates in the game. The camera and dance agree with today's bundles here; other MVs'
  uploads may not.

## Comparing with the official videos (`scripts/compare_mv.py`, 2026-12-20)

The MV counterpart of `compare_archive.py` (dev-environment.md, "The MV player next to the official videos"): the
official video's frame on the left, the player's on the right, at the same timeline times, in
`.inspect-tmp/mv-compare/<id>/grid.png` (each pair also as `<t>_official.png` / `<t>_ours.png`, the numbers in
`info.json`).

```
uv run --with pygltflib --with numpy --with pillow python -I scripts/compare_mv.py 0474 \
    (--times 30,41.5 | --auto 6) [--vocal <ab>|sekai] [--offset -7.0] [--site http://127.0.0.1:5330/] [--params "cast=…"]
```

- **The videos:** the 148 official uploads the user downloaded (2026-12-20) into the main checkout's
  `.inspect-tmp/pjsk-mv/official/<id>_<youtube id>.mp4`, listed in `videos.tsv` (0002's is `PD8PHqWuSUI.mp4`). They're
  the reference picture only; never upload them.
- **The offset**, video time = timeline time + offset, comes from the audio: the MV's vocals against the video's, as
  10 ms loudness envelopes. All of an MV's vocals share the backing track, so over the whole song they all match at
  0.92–0.99; six 20 s windows tell them apart (the video's own vocal 0.85–0.99 on average, the next best 0.03–0.28 lower),
  and the best one is the vocal the player is rendered with (and so the default cast). In 24 MVs checked on 2026-12-20
  the video played the `sekai` vocal in 20; 0054's played `vs_0054_01`, and 0001, 0153 and 0325 have one vocal. Offsets
  ran from −9.9 s (0226) to +0.03 s (0181). **19 of the 24 uploads run 57–72 ms a minute slow** against the game's
  audio (about 0.1 %: 0.1 s by a song's end; 0423, 0431, 0450, 0473 and 0474 don't), so the script fits
  offset(t) = a + b·t through the windows and takes each frame at its own offset. 0002's "−3.12 s" below is that line
  at about 20 s.
- **The player's frames:** `scripts/mv_frames.mjs` (headless system Chrome, the heavy lock) loads `live.html?mv=` on a
  dev server, waits for the loading gate to go, makes the stage itself `--size` (the header, play bar and side panel
  added to the window: on a wide window the side panel takes 288 px, so sizing only the height gives a 992 × 720 stage
  whose frames come out squeezed) and steps `window.__mvStage` from `--preroll` (0.5 s) before each time. `--eval`
  runs JavaScript in the page first, for an ablation (`window.__mvStage.showPost = false`, `showEffects = false`).
- **First spot check (2026-12-20, 24 MVs, 6 times each; grids and per-MV notes in the main checkout's
  `.inspect-tmp/mv-compare/`; short notes in `dev/notes.md`).** The dance, the camera's cuts and framing and the stage's layout matched
  in all 24 (one cut in 0450 0.1 s later than the video's). Off, most common first: instruments and hand props are
  missing (0002, 0063, 0226, 0423, 0141's paper plane); hands that touch the face in the video stop short of it
  (0474, 0423, 0088, 0366: at the chin instead of the cheek, lips or eye); crowds and penlights are missing (0001,
  0010, 0366); **the 10 MVs with 32³ LUTs (0344, 0357, 0402, 0410, 0422, 0424, 0442, 0451, 0484, 2048) store them as
  RGBA half floats (8 bytes a texel, 262,144 bytes), which `MvPost.ts` uploads as RGBA8**, so their colour grading
  comes out as garish banding (0402 throughout, 0410 from 60 s; with post effects off both look right); backgrounds
  missing or wrong (0450's starry sky white, 0212's sunset behind the practice board black, 0366's white floor dark,
  0410's hexagon wall black); 0287's stage throws laser beams the video doesn't have (they stay with the effects
  off); single effects missing (0423's shooting star, 0307's wall of lyrics, 0153's wireframe notes, 0474's
  sparkles); 0063's faces shade in white blotches (post effects off too).

## Ingesting new MVs (a requirement, user 2026-12-16; built 2026-12-20)

New MVs have to keep arriving on their own, as they do on Cleista: Project Sekai adds songs, and their 3D MVs,
every week or two. The export isn't a one-off batch. A recurring job (updated 2026-12-20 for what exists now):
- **Notices new data**: the EN or JP asset version (Sekai-World's `versions.json`, both mirrors) moves, or the JP
  mirror's `live_pv/mv_data/` lists an id that `pjsk_mv_index.json` doesn't have. JP first: a song reaches the JP CDN
  weeks or months before EN, and `pjsk_fetch.py` falls back to JP for what EN refuses.
- **Exports only what's new or changed**: per MV, the bundle hashes it was exported from are recorded (mv.json
  `sources`), so a re-issued bundle (an EN release of a JP-only MV, too) is exported again and everything else is
  skipped. The steps, as by hand: `pjsk_fetch.py master` (merged EN + JP), `get` the MV's bundles, `pjsk_mv_export.py`
  (Unity: `MvBake`, the camera, faces, audio), `pjsk_mv_package.py`, `export_pjsk_mv_{stage,effects,post,items}.py`,
  `export_pjsk_jackets.py`, `build_pjsk_mv_index.py`; then the checks (a clip that doesn't play fails the bake;
  `compare_mv.py` where an official video exists).
- **Publishes**: `upload_assets_gcs.sh` for the MV's folders (which also runs `update_asset_versions.py`), the index,
  and a deploy, so the archive shows the new MV with no one touching it. This
  writes to the bucket unattended, so the user's go-ahead for the standing job comes first (CLAUDE.md, "Workflow").
- **Says when it fails**: an MV that fails is left out of the index, rather than shipped half-made, and reported (a
  GitHub issue, or the admin site's alerts, `docs/monitoring.md`).

**Built** (user, 2026-12-20: a daily job on this Mac): `scripts/pjsk_mv_ingest.py`, run by the launchd agent
`scripts/launchd/com.hasu-web-reader.mv-ingest.plist` (daily at 04:30; a run the Mac slept through starts on waking),
installed with `scripts/launchd/install_mv_ingest.sh`. It runs from its own detached worktree
(`.claude/worktrees/mv-ingest`), updates it to `origin/main` (`origin/pjsk-mv-spike` until 2026-12-27, #639) and restarts
on that code, `npm ci`s when the lockfile moved, then the steps above; one run at a time. **Version tables**: an upload
regenerates `src/assetVersions*.ts` in that worktree; after a run that uploaded MVs, the ingest commits them on its detached
HEAD and opens (or force-pushes) a pull request to `main` from `ingest/mv-versions`, for a person to merge, so a re-exported
MV isn't served from caches under its old version. Each run first puts the tables back: the 2026-12-21 publish left them
modified, and every run from 2026-12-22 to 12-27 stopped at the checkout (12-24 and 12-25 at `git fetch`, the proxy), so
nothing was ingested in that week. The PATH launchd gives it is set in the plist (launchd runs no shell profile). State (earlier failures, the last 60 runs):
`~/Library/Application Support/hasu-web-reader/mv-ingest.json`; logs: `~/Library/Logs/hasu-web-reader/`; a macOS
notification when an MV arrives or fails. The MV list lives in the bucket (`pjsk/mv/index.json`, uploaded
`no-cache`; the signer's redirect is cached 15 min), read by the player (`src/mv/mvIndex.ts`) and the front page's
Project SEKAI tab, the site's copy as the fallback, so new MVs need no deploy. Without `--publish` it stops before the
bucket (a dry run). **EN releases of JP-only MVs:** `pjsk_fetch.py` records each bundle it takes from the JP CDN
(`bundles/.jp-sourced.json`; 238 on 2026-12-20, the 17 MVs' less the 23 shared ones EN already had); each run asks EN
for every JP-sourced MV's data bundle (`--recheck-jp`), and one EN serves has all its bundles swapped for EN's and goes
through every step again (`pjsk_mv_export.py --force`), its title then EN's (checked 2026-12-20 by marking 0002: found
on EN, re-exported in 10.5 min, unmarked). Not covered: an EN bundle re-issued in place (the CDN's index needs a game
login, so there's no hash to compare); compare_mv.py checks (they need the shared browser). GitHub Actions was the other option: no purchase (Unity Personal
through GameCI; Actions minutes free on this public repo), but the Unity login and a bucket-write key in GitHub secrets
and the bundles fetched every run.

## Still open (phase 2)

- **Heel offset** (`isHeelOffset`, `defaultHeelOffset`: 0.018–0.027 m): what the game applies it to (probably
  `PositionOffset`, which the clips leave at 0), and **the formation's scale**: what `Position`'s units are on a dancer of
  a given height.
- **Hasu heights and heels for the camera adjustment**: each member's height in metres (from her game data) and a
  heel offset. Hasu costumes have no `HeelOffset` like PJSK's; 0 unless her costume data says otherwise.
- **Audio encoding** for the site (Opus or AAC, as the lives' `audio.m4a`), and the vocal versions per MV
  (`musicVocals`: 0002 has original, sekai and another vocal; which one an MV plays by default).
- **Checks**: Unity (the clip on the PJSK body) against the viewer (the baked muscles on a Hasu member) at the same
  frames, and the official MV video side by side.
