# Project Sekai 3D MVs (the planned `live.html?mv=` section)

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
- **Which MVs**: the JP mirror lists 245 under `live_pv/mv_data/`. The EN CDN serves 227. The other 18 answer 403,
  all ids 0550 and up (0550, 0586, 0610, 0630, 0631, 0641–0643, 0661, 0662, 0679–0682, 0705, 0706, 0728, …):
  newer songs, JP only for now. They'd need the JP CDN (other keys, not tried) or are left out with a note.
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

## Ingesting new MVs (a requirement, user 2026-12-16)

New MVs have to keep arriving on their own, as they do on Cleista: Project Sekai adds songs, and their 3D MVs,
every week or two. The export isn't a one-off batch. A recurring job:
- **Notices new data**: the EN asset version (Sekai-World's `versions.json`, which `pjsk_fetch.py` already reads)
  moves, or `live_pv/mv_data/` lists an id that `pjsk_mv_index.json` doesn't have. That includes the JP-only MVs (18 on
  2026-12-16) once they reach the EN CDN.
- **Exports only what's new or changed**: per MV, the bundle hashes it was exported from are recorded, so a re-issued
  bundle is exported again and everything else is skipped. The steps are the same as by hand: fetch, `MvBake.cs`, the
  camera, faces, audio and stage, then the checks (a clip that doesn't play fails the bake).
- **Publishes**: upload to `pjsk/mv/<id>/`, then `update_asset_versions.py`, `pjsk_mv_index.json` and a deploy, so the
  archive tab shows the new MV with no one touching it. This writes to the bucket unattended, so the user's go-ahead
  for the standing job comes first (CLAUDE.md, "Workflow").
- **Says when it fails**: an MV that fails is left out of the index, rather than shipped half-made, and reported (a
  GitHub issue, or the admin site's alerts, `docs/monitoring.md`).

Where it runs is open, to settle in phase 2. `MvBake` needs Unity 2022.3, which runs headless without rendering.
- A GitHub Actions schedule needs a Unity licence on the runner (GameCI-style activation) and fetches the bundles
  fresh each time.
- A daily job on this Mac (launchd) has Unity and the bundle cache already, but only runs while the Mac is on.

## Still open (phase 2)

- **Each position's own body**: the dancer's `figure` (and `_male` clips on male bodies), not one body for all.
  `prefabType` and the default dancers per vocal version (`musicVocals.characters`) still have to be tied to the
  game's code (`Sekai.Core.MusicVideoData` and the character loading in the PJSK dump, `~/.cache/sekai-re/`).
- **Heel offset** (`isHeelOffset`, `defaultHeelOffset`: 0.018–0.027 m): what the game applies it to (probably
  `PositionOffset`, which the clips leave at 0), and **the formation's scale**: what `Position`'s units are on a dancer of
  a given height.
- **Camera**: which bindings are FOV and the adjustment (`camera_abjustment` binds a MonoBehaviour); the camera
  rig's hierarchy, as the body's was for the dances.
- **Faces**: PJSK `BS_*` curves onto the Hasu face. pjsk-hasu's `faceTransfer.ts` is its own mapping, so it needs
  your OK as an exception, or a smaller one.
- **Audio**: decode the `.acb` (HCA) and check its lead-in against the timeline's 0 s.
- **Checks**: Unity (the clip on the PJSK body) against the viewer (the baked muscles on a Hasu member) at the same
  frames, and the official MV video side by side.
