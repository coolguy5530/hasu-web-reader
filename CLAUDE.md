# hasu-web-reader — notes for agents

## What this is for

*Link! Like! Love Live!* (Hasunosora) is over. This site, **Hasunosora Archive**, lets people re-watch the game's story
(a bilingual 3D story reader, `index.html`) and its streamed lives, Fes×LIVE and With×MEETS (a 3D
choreo viewer, `live.html`), the way the game showed them, and look at the cast in 3D (`characters.html`).

- **Faithful to the game, built only from the game's own data.** Assets, behaviour and numbers come
  from the dump and the game's code, not from eyeballing archive videos. If the data for something
  isn't in the dump, leave it out and say so (a badge, a note); don't invent it. (Exception, approved:
  which of stage 30's two stage dressings each segment shows, and when 蓮華祭's and 撫子祭's venue clips play on the
  hall's screen, whose timelines no dump has, are read off the archive video; `src/live/venueSets.ts`,
  `scripts/export_live_screens.py` BROADCAST, `docs/live-viewer.md`. Likewise which hall stage's timelines stand in
  for 103期3月度's missing ones (stage 38's, the warm house lights the video shows): the video picks between
  versions the dump has and never supplies a value; `docs/live-viewer.md`, "Show lighting". And the venue of a live
  whose archive details have none (`live_location_id` 0): the 2023 Fes×LIVEs (`mrs_export.py --stage`) and eight early
  With×MEETS (`STAGE_BY_EYE` in `scripts/withmeets_batch.py`), matched against the archive video. And the crowd
  atlas of the play-off arena (30) and the beach (36): their mob meshes draw with their own fbx materials' atlases,
  as the broadcast shows, not the one body material the final dump gives every venue (#45; `docs/live-viewer.md`,
  "Which texture"). And the 104th lives' penlight colours: the hall list's and BGP's values for each member, which
  the broadcasts measure as, not the play-off arena's own default list (#66; `docs/live-viewer.md`, "A venue's
  default isn't what the crowd showed"). And Sachi's penlight colour in 103期3月度, her graduation show: one entry at
  Izumi's value, the cyan the broadcast crowd shows (#70), and its 抱きしめる花びら finale (all green, read as a nod
  to Sachi, then all pink, read as sakura), timed from the broadcast (#75). And the Fes×LIVE karaoke lyrics, which
  the game never showed: words from Love
  Live! Wiki, timed by forced alignment on the live's own audio, singers from its `lip/` data and, where `lip/` can't tell,
  ZuraMaru's colour-coded lyric videos (credited; `scripts/karaoke_zuramaru.py`). And the choreo viewer's Calls (MIX)
  row (beta, 2026-12-19): what fan call guides for real lives place in each song, credited and labelled as such
  (`src/live/mixData.ts`). And the card pages' English card
  names and skill text, from kachagain's card list (credited) where it matches the game's numbers (`docs/card-viewer.md`).
  And members' faces in the concerts whose lighting no dump has: without their shadow step, as every
  `ShadowFather_Face` track the dump has sets them (`concertFaceShadow`; `docs/live-viewer.md`, "Concert faces"). And stage 30's screen movies, which no dump has, rebuilt
  from the broadcast's own pixels where it shows them (`scripts/screen_recon.py`; `docs/live-viewer.md`, "Venue screens").
  And a seated coat's front in the character viewer:
  the game's own springs (checked in Unity, 2026-12-21) leave it sticking out over the lap, which the game never framed,
  so there, while a thigh is raised, its long hanging spring chains (skirts, coats, hems, jackets, hoodies) aim to hang
  from the hips, collide along each bone and are softened, and a MagicaCloth vertex-cloth skirt's front (the game's
  leaves Sayaka's seated ライブ衣装01 panel in a ridge, checked in Unity 2026-12-22) loses its bending and angle limits and
  falls heavier onto the thighs, drawn on its cloth with a quarter of its pleats' relief (`seatedDrape`, character
  viewer only; `docs/live-viewer.md`, "Seated coats drape"). Every such case is listed in `docs/data-not-from-the-dump.md`.)
- **Shared links opened on phones come first.** Someone taps a link on their phone and it just
  works: loads fast, fits the screen, nothing off the edge.
- **YouTube is the reference for the player** (controls over the picture, tap to show/hide, double
  tap to skip, the play bar in one row). Cleista (`pjsk.cleista.cc`) is the reference for the
  story reader.
- **UI copy reads like a person wrote it.** Short labels and icons; no long tooltips explaining
  internals.

## Ground rules

- **Never pull from or reference hamproductions' `llll-card` GCS bucket.** Missing assets are
  exported from the raw game data and uploaded to `gs://hasu-archive-assets`.
- **Never commit game data**: `public/assets/`, `data-inspect/`, `.inspect-tmp/`,
  `data_cache/jmdict/`, `docs/media/` are git-ignored. Images and videos for docs go to the public
  docs bucket (`scripts/upload_docs_media.sh`; link
  `https://storage.googleapis.com/hasu-archive-docs/docs/media/<file>`).
- **Never upload to Pixelcloud (`pxl.cl`)** for this project, not even for PR descriptions or
  comparisons: images go to the docs bucket above, or stay local and are shown by their file path.
- **Read the game's code before guessing a behaviour** (blend times, what a command argument means,
  packet layouts): grep `dump.cs` for the class and disassemble the method (`docs/game-data.md`).
  Don't brute-force it from data or tune it by eye. For what Unity itself does, Unity 2022.3.62f2
  loads the game's bundles.
- **Don't reinvent Unity, glTF or three.js.** Read the costume prefab's `MonoBehaviour`s
  (`3d_costume_<id>`, not just the `__*.fbx` bundles). Write glTF with `pygltflib` / `trimesh` (or AssetRipper,
  AssetStudioMod, headless Unity with glTFast / UniGLTF), not by extending `GlbBuilder`'s
  `struct.pack` writer. Keep bone animation inside `THREE.AnimationMixer`
  (`THREE.AnimationUtils.makeClipAdditive` for additive layers). Use `@pixiv/three-vrm-springbone`
  for spring bones and colliders and `@pixiv/three-vrm-animation` for full humanoid retargeting,
  not custom solvers. (Exception, approved: the cast swap's `utjSpringBone.ts` ports Project Sekai's own
  UTJ SpringBone, whose behaviour three-vrm doesn't reproduce, and its `sekaiRigDriver` runs the PJSK prefabs'
  ExtraBone and Unity constraint components exported from the game's bundles, and the live viewer poses PJSK stand-ins
  with its HumanoidSolver on their Unity-built Avatars (`src/live/pjskHumanoid.ts`) plus a port of Unity's hand IK
  (`handIk.ts`), both checked against Unity frame by frame, and the story reader's stand-ins keep their hands' contacts
  with that arm solve (`contactIk.ts`, 2026-12-15); `docs/pjsk-cast-swap.md`. Likewise the
  MagicaCloth 2 port in `src/engine/cloth.ts` (live viewer and story reader), which the user asked to match the game: vertex-cloth skirts
  and MagicaCloth's own constraints, checked against Unity running the game's cloth; `docs/live-viewer.md`.) Get C# and
  protobuf schemas from `dump.cs` (Il2CppDumper / AssetRipper) and
  decode with `protobuf` / `protoc --decode_raw`; don't guess schemas from hex dumps.
- **Check rendering in the real viewers** (VS Code browser, Chrome over CDP, phone emulators;
  `docs/dev-environment.md`), never with CPU renderers like `scripts/render_motion_preview.py`.
- **Validate against the raw data itself**, never against third-party exports.
- Python is uv: `uv run scripts/<name>.py`; `uv run python -I` for ad-hoc code that reads the dump
  (untrusted data).

## Workflow

- **Other agents run in this repo at the same time.** Work in your own worktree off an up-to-date
  `origin/main` (`git fetch` first); don't edit the main checkout. Run exporters from up-to-date
  code too: stale checkouts have overwritten good exports in the bucket before.
- **Work from local copies of the bucket; download a file once.** The main checkout's `public/assets/`
  (`~/github/hasu-web-reader/public/assets/`, git-ignored, the bucket's layout) is the shared local store
  for every session and worktree (a worktree has no `public/assets/` of its own: read the main checkout's,
  or symlink it). Look there before downloading a live's audio, motion or lip chunks, a costume or a
  stage, and save what you do download there at the same path, not in `/tmp` (macOS wipes it on restart:
  on 2026-12-13 that lost every render and working file of a day's session). Downloads through the
  session's proxy crawl (2026-12-13: one 40 MB `audio.m4a` took 27 minutes), so for more than about
  1 GB ask the user to run `gcloud storage cp` / `rsync` in their own Terminal (46 MiB/s). A local copy
  can go stale when another agent re-exports: check it with `uv run scripts/check_store.py <prefix>… [--fix]` before
  trusting it for an export or a measurement (no downloads: MD5s, gzip trailers, local Brotli; `docs/asset-server.md`, "Is
  the local store current?"), and `cp` chunk folders down, never `rsync` (it can't match them and fetches them all).
- **One heavy thing at a time, and close what you open.** Every session shares this Mac's battery (2026-12-19: ~55 W
  drawn on a 60 W charger, so it ran down and the CPU throttled). Headless Chrome runs take turns, first come first served (`scripts/heavy_lock.mjs`;
  a new script that starts Chrome calls `holdHeavyLock()`), a hook refuses a second simulator, and when a check is done
  shut your simulator down and close VS Code browser tabs running a viewer. A launchd reaper (`scripts/reap_idle.sh`)
  stops orphaned headless Chrome and simulators unused for 2 h; simctl and idb calls mark one in use
  (`docs/dev-environment.md`, "One heavy thing at a time").
- **When a change is done:** open a PR, run `/code-review` on it and fix what it finds, wait for CI
  to pass, then merge it yourself (squash). Keep the branch (local and remote; no
  `gh pr merge --delete-branch`) and the worktree: a session whose branch is gone can't be reopened
  for follow-ups (2026-12-15). The user cleans them up. Docs-only changes may go straight to `main`.
- **Log follow-ups as GitHub issues too** (since 2026-12-17): anything put off or left over goes in
  `docs/followups.md` (with a date) **and** an issue, its number after the entry's title. Labels: a priority
  (`P1` fix soon, hurts phone users or blocks work; `P2` should do; `P3` nice to have), an area (`story`,
  `live`, `front-page`, `infra`, `tooling`), `bug` or `enhancement`, and `needs-decision` (the user's call,
  including bucket writes), `needs-check` (verify first) or `ready` (a fix is tested) where they apply.
  Close the issue when the work merges (`Fixes #N` in the PR) and remove the doc entry. Side quests stay
  out of issues. Issues are public: no secrets, signed URLs or game data in them.
- **Check a choreo viewer fix against the archive video** with `scripts/compare_archive.py`: the same
  times on `main` (the default, the deployed site) and on your branch (`--site` with a dev server), next
  to the broadcast. Pick times that show the issue and a few that already matched, so a fix doesn't
  break those. Put the grid in the PR (docs bucket, `scripts/upload_docs_media.sh`). The video checks
  the result; it isn't where behaviour comes from (still the dump and the game's code, above).
  `docs/dev-environment.md` has the details and what it can't show (cover stills, subtitles).
- **Side quests stay off `main`**, on their own branches: VR/Quest, SIFAS motion, the otaku-mode
  live player, Project Sekai videos. (The Project Sekai cast swap was merged into the reader on
  2026-12-13 at the user's request: `docs/pjsk-cast-swap.md`. The Project Sekai 3D MV section, pjsk-hasu merged
  in, is planned for `main` (user, 2026-12-16), on MV data we export from the game's bundles, never Cleista's
  exports: `docs/pjsk-mv.md`; in the beta lane since 2026-12-19.) SIFAS motion and otaku mode are in the beta
  lane since 2026-12-19 (user's call; `docs/beta.md`): their branches merge into `beta`, never `main`.
- **Beta features go to testers first** (since 2026-12-17, `docs/beta.md`): a feature the user puts in beta is merged
  into the `beta` branch, not `main`, and deployed with `services/beta/deploy-site.sh`; its PR to `main` waits until
  the user says go and the admin's Feedback tab has no open blocker.
- **After writing to the bucket**, regenerate and commit `src/assetVersions.ts` (and `src/assetVersionsBeta.ts`, the beta
  lane's folders)
  (`upload_assets_gcs.sh` / `update_store_manifest.sh` do it; a direct `gcloud storage cp` doesn't:
  run `uv run scripts/update_asset_versions.py`) and deploy, or the CDN and browsers keep the old files for
  up to 7 days. Upload only what changed. **Everything you upload also goes into the local store** (the main
  checkout's `public/assets/`, same path): `upload_assets_gcs.sh` copies it there when run from a worktree;
  after a direct `gcloud storage cp` or an export written somewhere else, copy the files there yourself.
  Don't leave your own uploads to be downloaded back later: that egress is the user's bill (2026-12-16:
  worktree exports never copied back left the store 18,909 files (13.5 GB) short of the bucket and 2,985
  files (4.6 GB) out of date).
- **Keep the docs current in the same change**: `docs/asset-server.md` when bucket folders, the
  signer's config/IAM, the upload scripts or `src/remoteAssets.ts` change (a hook reminds you);
  `docs/monitoring.md` when the signer's log events or the admin site change; the topic doc below
  for what you learned about the game. Record facts with numbers and dates, not "always"/"never".

## Where to read more

- `docs/game-data.md`: the raw dumps, opening bundles, ids, decoding raw assets, the game's code
  (5.1.0 Il2Cpp dump) and how to disassemble a method.
- `docs/story-reader.md`: costumes, motions, expressions, materials and shaders, audio, story
  script commands, the scenario build, translations, bookmarks, Cleista, known gaps.
- `docs/live-viewer.md`: which lives exist, ALST and MRS recordings, With×MEETS and subtitles,
  cameras, venues, lighting and moving lights, the crowd, the archive list, the cast editor, the character viewer.
- `docs/asset-server.md`: the bucket, the `hasu-asset-signer` service, uploading, asset versions
  and caching, local capture & offline MP4 export.
- `docs/pjsk-cast-swap.md`: Project SEKAI models standing in for the Hasu cast (the reader's cast setting
  and `?cast=` links, the live viewer's `?pjsk=`): fetching and exporting the models, retargeting, the game's
  helper bones and constraints, the PJSK shaders, spring bones.
- `docs/gacha.md`: the gacha simulator (beta): banners and rates, the game's top screen and result, the pull
  animation played from the game's timelines, its sound and loading.
- `docs/pjsk-mv.md`: the planned Project Sekai 3D MV section (pjsk-hasu merged in): the game's MV bundles,
  what they hold, and baking the dances into humanoid poses in Unity (`MvBake.cs`).
- `docs/card-viewer.md`: the card pages (`cards.html`, `card/<series>.html`): stats by the game's level formula, both
  skill sets, voices, link previews, kachagain's English skill text.
- `docs/monitoring.md`: the private `hasu-admin` site and Cloud Monitoring alerts.
- `docs/campus.md`: the campus walk (beta): stage 38 as a walkable campus at night, the gaits looped from story
  motions, the members met and their story lines by place; `docs/campus-roadmap.md` its milestones.
- `docs/beta.md`: the beta lane: the `beta` branch, the `hasu-beta` service and its sign-in, testers, the feedback
  button and reports, deploying, trying it locally.
- `docs/ui.md`: the site's look (colour tokens, what was wrong with the old one, the front page's layout and why).
- `docs/dev-environment.md`: running the app, browser and phone checks on this Mac, and the choreo viewer
  next to the archive video (`scripts/compare_archive.py`).
- `docs/followups.md`: work asked for or put off that isn't on `main` yet, each with its GitHub issue; check
  it (and the open issues) before starting something new, and keep both current.
- `docs/data-not-from-the-dump.md`: every place the site shows something the dump doesn't give directly (stand-ins,
  archive-picked versions, composed lists), with whether it's approved; add a row whenever you add one.
- `docs/choreo-viewer-performance.md` (measured optimizations), `docs/missing-archive-data.md` (what no
  dump has), `docs/unity-crash-course.md` (Unity concepts for newcomers), `docs/alst-live-stream.md` (how the
  game streams its lives: the ALST packets, prefabs and every networked component).

Code comments that cite "CLAUDE.md, <section>" mean the section of that name in these docs.
