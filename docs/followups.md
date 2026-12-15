# Follow-ups

Work the user asked for, or put off on purpose, that isn't on `main` yet. Collected from the sessions
of 2026-12-07 to 2026-12-14 and checked against `origin/main` (06027a4) and the bucket on 2026-12-14.
Remove an item when its PR merges; add new ones with a date. Items marked **(ask)** write to the bucket
or change GCP, so they need the user's go-ahead first (CLAUDE.md, "Workflow").

## In progress elsewhere (2026-12-14)

Other sessions have these. Check before starting something that overlaps.

- **Live crowd**, PR #7 (branch `live-crowd`): the venues' audience, penlights and the operator's
  reactions. Still to port, from the user: penlight colours fade instead of switching at once, and the
  operator reactions in the recordings from before May 2025 haven't been checked. The same branch has
  the check of はじまりの羽音's lasers (竜胆祭, `fes-20251031`) against the archive: the user doesn't remember
  them being that intense.
- **Story reader cloth audit**: 15 to 20 random story lines checked for skirts that fold, jump or clip
  since #8 (worktree `cloth-audit`).
- **Akiba Dome floor** (`fes-20250126`): the venue scene holds two venue sets,
  `Sc_bg030_AkibaDome` and `Sc_bg030_AkibaDome_AfterMC`, at the same place, so their floors z-fight. Which
  set shows when has to come from the game's code, not a guess (worktree `stage-floor`). The same session
  found the deployed site's asset downloads failing in the VS Code browser; that's open too.

## Choreo viewer (`live.html`)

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
- **Game behaviour that isn't played yet** (from the recordings and timelines; details in
  `docs/live-viewer.md`): the switcher's zoom commands (`CameraSwitchCommandReceiver.ZoomCommand`) and
  `CharacterFocusableReceiver`; `BeamRootBoostTrack`; Densyoku/blinder renderers not on fixtures; the
  hall lives' activation tracks on venue objects (snow and cloud particles, the mirror ball, shadow
  walls); VLB clips blending where they overlap (157 pairs). Unported venue shaders are left out:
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
- **pjsk-hasu's vendored `cloth.ts`** needs a resync with `src/live/cloth.ts` since #3 and #8.

## Repo and infrastructure

- **Old-history branches** in the main checkout (never push one: the local pre-push hook refuses them;
  port by cherry-picking onto `origin/main`): `live-player` (otaku mode; drop the `devControl` dev hook
  before committing), `vr-spike`, `wm-megumi-airi`, `hime-renders` (WIP render tools), `fes-subs` (above),
  `live-export` and `pjsk-cast-swap-port`. The last two look superseded (`src/live/videoExport.ts` does
  frame-by-frame export; the cast swap is on `main`): confirm with the user and delete them.
- **Separate GCP project (ask)**, waiting until about 2027-01-13: deleted projects count against the
  project quota until they're purged 30 days later. Then copy the served prefixes (decide on `archive/`,
  `dump/` and `tools/` at cutover), and the user creates the new OAuth client in the console. Don't create
  or delete GCP projects before then.
- **Leftovers of the removed clip sharing (ask)**: the signer's `share-test` tag still points at an old
  revision that serves the share routes, and the share alert policies and the `hasu_share_events` metric
  still exist (seen 2026-12-14).

## Side quests (off `main`, CLAUDE.md "Workflow")

- **VR on Quest 3** (`vr-spike`, native Unity): a first APK runs a dancing member. Waiting on the user:
  Meta XR Core refuses Gamma colour space, so either emulate Gamma in the shaders or drop Meta's SDK.
- **SIFAS dances**, draft PR #4, never merged: next candidates are eye/gaze tracks, Smile/Laugh and a venue.
- **Otaku mode** (`live-player`): port when the user asks. Its own follow-ups: per-song BPM; a crowd may
  come from PR #7 instead of `YA_audience_All_LOD`.
- **Project SEKAI story videos**: the user wants every story part rendered with the PJSK cast and
  uploaded unlisted, in batches they start by hand.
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
