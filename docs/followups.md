# Follow-ups

Work the user asked for, or put off on purpose, that isn't on `main` yet. Collected from the sessions
of 2026-12-07 to 2026-12-14 and checked against `origin/main` (a368649, after #7) and the bucket on 2026-12-14.
Remove an item when its PR merges; add new ones with a date. Items marked **(ask)** write to the bucket
or change GCP, so they need the user's go-ahead first (CLAUDE.md, "Workflow").

## In progress elsewhere (2026-12-14)

Other sessions have these. Check before starting something that overlaps.

- **Akiba Dome floor** (`fes-20250126`): the venue scene holds two venue sets,
  `Sc_bg030_AkibaDome` and `Sc_bg030_AkibaDome_AfterMC`, at the same place, so their floors z-fight. Which
  set shows when has to come from the game's code, not a guess (worktree `stage-floor`). The same session
  found the deployed site's asset downloads failing in the VS Code browser; that's open too.

## Choreo viewer (`live.html`)

- **はじまりの羽音's lasers** (竜胆祭, `fes-20251031`, around 5925–5941 s): the user doesn't remember them
  being that intense (2026-12-14). Crowded moments looked washed out partly because the viewer had no
  crowd; compare again with `scripts/compare_archive.py` now that #7 adds it.
- **Upload the 61 MRS With×MEETS (2023-11 to 2025-05) (ask).** #2 added the batch and all 61 are exported
  in the shared `public/assets/live/wm-*` (2026-12-14), but the bucket and `src/assetVersions.ts` have only
  the 84 ALST streams. Before uploading, the user wants them checked in the VS Code browser, starting with
  綴理生誕祭's virtual-camera shot at 1600 s, then a broader look. Then upload, regenerate
  `src/assetVersions.ts` and deploy.
- **Bloom Garden Party subtitles** (`fes-20260330`). Transcribed up to `--until postprocess` with the
  concert profile; branch `fes-subs` (worktree `wm-subs`) also drops the sung lines. It's on the old
  history, so cherry-pick it onto `origin/main`. Left: the user runs the translate stage in Terminal (it
  can't run inside Claude Code; `docs/live-viewer.md`, "With×MEETS subtitles"), then `--redo subs
  --upload` **(ask)**. Not in the bucket yet (no `live/fes-20260330/subs.json`).
- **Data saver on mobile data**, decided 2026-12-08 and not built: phones on mobile data default to the
  lightest preset, with a one-time prompt where the connection type can't be read (iPhones), and a notice
  whenever the viewer switches by itself. The plan is in `docs/choreo-viewer-performance.md` section 3;
  the preset it calls Minimal is now Practice in the Quality menu.
- **Light pools under the members too dim (check)** (2026-12-15): in 竜胆祭's Dream Believers (`fes-20251031`,
  707.6–710.7 s, cue "8.0 break") spots 12–18 follow pairs of members and the archive shows bright pools there;
  the viewer draws them at about 15%, because the ManualFixtureSequence cue sets `global_GoboIntensity` to -0.82 and
  BeamDecal's program scales by (1 + it). Checked and matching the game's code: the shader (Metal), the intensity sum
  (`FixtureCue.PlayCues`), the half-resolution pass and its blend-back (`LowResolution.OverrideRenderTarget`,
  `Unlit/One_One_Stencil`: frame + pools − scene copy), the pools' uniforms in the viewer. Forcing the global to 0
  floods the whole floor, far past the archive. Not checked: running the timeline in Unity.
- **Game behaviour that isn't played yet** (from the recordings and timelines; details in
  `docs/live-viewer.md`): the switcher's zoom commands (`CameraSwitchCommandReceiver.ZoomCommand`) and
  `CharacterFocusableReceiver`; `BeamRootBoostTrack`; Densyoku/blinder renderers not on fixtures; the
  hall lives' activation tracks on venue objects (snow and cloud particles, the mirror ball, shadow
  walls); VLB clips blending where they overlap (157 pairs); `FootShadowActivationTrack` (one clip, in
  `3d_timeline_0031098391` at 99.5–164.2 s) and `FootShadowColorTrack` (no exporter: the viewer assumes the
  black every timeline in the dump has, which is also the Fes×LIVE shadow's own colour, `src/live/footShadow.ts`). Unported venue shaders are left out:
  `scripts/audit_live_shaders.py … --unported` lists them.
- **Performance**: the open rows of `docs/choreo-viewer-performance.md`'s "Suggested order" (scrub LOD,
  batching the track-driven venue renderers, H, I and the rest of J).
- **Lives with only video.** The broadcast camera is known for the recorded lives (switcher cuts and
  camera poses, checked against the video at Bloom Garden Party 2000 s), which makes fitting member poses
  to archive video a well-posed problem, with Bloom Garden Party (video, motion and camera) as the
  benchmark. Raised 2026-12-07; the next step was a render overlay of the camera in `LiveViewer`, then
  limb-level checks. What no dump has is in `docs/missing-archive-data.md`; asking on Discord for someone's
  old game cache (撫子祭's and A Day in Summer Light's stage timelines, the missing motion) was suggested and
  not decided.

## Story reader (`index.html`)

- **See-through outline edges** (2026-12-15): the game's outline edges write alpha below 1, which a three.js
  canvas (r170 always asks for alpha) shows as see-through specks. The live viewer's frame has no alpha now, like
  the game's B10G11R11 target (#30). The story reader (`StageCanvas`) draws the same toon and outline shaders on a
  default three.js canvas: check the story camera's target format in the game's code, then do the same.
- **One costume pipeline (ask).** Re-export every costume once through a single exporter and drop the
  story/live split: 467 costumes are in both `3d/costume/` (3.6 GB) and `live/costume/` (5.1 GB), and fixes
  kept landing in one exporter but not the other. About 5 GB to re-upload. The user said "let's do this
  tomorrow" on 2026-12-12; it hasn't started.
- **Re-bake motions with Unity's centre-of-mass rule.** The story motions and the five 2023 lives
  (`mrs_smd.py`) were baked with the old midpoint rule (hips up to 3 mm off; `docs/story-reader.md`). The
  user agreed (2026-12-11) to fold this into the next motion export rather than re-export for it alone.
- **Known gaps** in `docs/story-reader.md`: Tsukasa's extra Eye submesh, motions in an episode's opening
  fade-in, cloth for the 8 NPC costumes without a `live/cloth/` file (`export_live_cloth.py --ids`), a
  fallback for Sachi's missing mini icon, and the last 10 props still from hamproductions' files (replace
  them with raw-data exports, CLAUDE.md "Ground rules").
- **Project SEKAI cast** (`docs/pjsk-cast-swap.md`): the stage light's shadow colour/threshold, the
  Eyelash pass, helper bones; hand props stay on the hidden Hasu character's hands; two characters cast as
  the same model share one face-shadow state.
- **pjsk-hasu's vendored `cloth.ts`** needs a resync with `src/engine/cloth.ts` (moved from `src/live/` in #8)
  since #3; it has changed again in #19, #20 and #24.
- **Costume cloth, what's left after #24 (2026-12-15)** ("Costume cloth" in `docs/live-viewer.md`; the Unity
  oracle captures are in `.inspect-tmp/cloth-seated/`):
  - Seated thigh contact: bone-skirt chains still 1–1.5 cm off Unity seated (Ceras `3024105201` 0.62 cm
    RMS overall, Kaho `3027103108` 0.95). Port MagicaCloth's edge-mode collision (`SolverEdgeConstraint`:
    per-edge pushes averaged per particle, no point test); ours is still our own.
  - The first ~5 frames after a reset: a few cm off, up to 8 cm at one skirt hem (frame 15 of the seated
    captures), before it settles.
  - Custom skinning is ported for bone cloth only; two vertex-cloth (MeshCloth) skirts have it on too.
  - The PJSK cast swap's RotationConstraint in `castSwap.ts` (#21) could reuse the oracle-checked
    `RotationConstraints` in `cloth.ts`, which also handles unaffected axes and weights from the rest pose.

## Repo and infrastructure

- **Old-history branches** in the main checkout (never push one: the local pre-push hook refuses them;
  port by cherry-picking onto `origin/main`): `live-player` (otaku mode; drop the `devControl` dev hook
  before committing), `vr-spike`, `wm-megumi-airi`, `hime-renders` (WIP render tools), `fes-subs` (above)
  and `pjsk-cast-swap-port` (the Project SEKAI story videos, below; its commits carry the old identity,
  so a port rewrites them). `live-export` was deleted on 2026-12-14: `src/live/videoExport.ts` replaced it.
- **The old project after the move (ask)**: the site moved to project `hasu-archive` on 2026-12-15
  (`docs/asset-server.md`). Still in `future-name-201021`: `archive/` and `dump/` (557 GB, not moved:
  move, keep or drop), the old signer (keep it until its traffic is about zero, then delete), the old admin site,
  the budget alert (scoped to the old project; `hasu-archive` has none yet), and the `hasu-archive-mover`
  binding.
- **Leftovers of the removed clip sharing (ask)**, old project only: the signer's `share-test` tag still
  points at an old revision that serves the share routes, and the share alert policies and the
  `hasu_share_events` metric still exist (seen 2026-12-15).

## Side quests (off `main`, CLAUDE.md "Workflow")

- **VR on Quest 3** (`vr-spike`, native Unity): a first APK runs a dancing member. Waiting on the user:
  Meta XR Core refuses Gamma colour space, so either emulate Gamma in the shaders or drop Meta's SDK.
- **SIFAS dances**, draft PR #4, never merged: next candidates are eye/gaze tracks, Smile/Laugh and a venue.
- **Otaku mode** (`live-player`): port when the user asks. Its own follow-up: per-song BPM (the crowd is on
  `main` since #7).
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
