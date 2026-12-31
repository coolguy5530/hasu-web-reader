# hasu-web-reader — notes for agents

## What this is for

*Link! Like! Love Live!* (Hasunosora) is over. This site, **Hasunosora Archive**, lets people re-watch the game's story
(a bilingual 3D story reader, `index.html`), its streamed lives, Fes×LIVE and With×MEETS (a 3D
choreo viewer, `live.html`), the way the game showed them, and the cast in 3D (`characters.html`).

- **Faithful to the game, built only from the game's own data.** Assets, behaviour and numbers come
  from the dump and the game's code, not from eyeballing archive videos. If the data for something
  isn't in the dump, leave it out and say so (a badge, a note); don't invent it.
  Where versions exist in the dump, the archive video may pick between them; it never supplies a value unless the
  user approved that case. Every approved exception is a row in `docs/data-not-from-the-dump.md`: check it before
  "fixing" something that seems to break this rule. A new one needs the user's OK and its own row.
- **Shared links opened on phones come first.** Someone taps a link on their phone and it just
  works: loads fast, fits the screen, nothing off the edge.
- **YouTube is the reference for the player** (controls over the picture, tap to show/hide, double
  tap to skip, the play bar in one row). Cleista (`pjsk.cleista.cc`) is the reference for the
  story reader.
- **A mouse can't swipe.** A sideways-scrolling row that can run past its edge on a desktop needs paging arrows for
  a mouse (`EdgeArrows`) or to wrap / open out as a list there (`docs/ui.md`, "Direction").
- **UI copy reads like a person wrote it.** Short labels and icons; no long tooltips explaining
  internals.

## Ground rules

- **Never pull from or reference hamproductions' `llll-card` GCS bucket.** Missing assets are
  exported from the raw game data and uploaded to the R2 bucket (`uv run scripts/upload_assets.py`; since #755 the site's
  folders live only there, and `gs://hasu-archive-assets` keeps the private `archive/`, `dump/`, `tools/`).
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
  not custom solvers. Approved ports, each checked against Unity, so don't swap them back: Project Sekai's
  `utjSpringBone.ts`, `sekaiRigDriver`, `pjskHumanoid.ts`, `handIk.ts` and `contactIk.ts` (`docs/pjsk-cast-swap.md`),
  and the MagicaCloth 2 port in `src/engine/cloth.ts` with its Rust build in `rust/cloth-wasm` (`docs/live-viewer.md`, "Costume cloth"). Get C# and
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
  (`~/github/hasu-web-reader/public/assets/`, git-ignored, the bucket's layout) is the shared local store for every
  session and worktree; a worktree has none of its own, so read the main checkout's or symlink it. Look there before
  downloading, and save downloads there at the same path. Keep working files out of `/tmp`: macOS wipes it on restart.
  - The session's proxy is slow: for more than about 1 GB, ask the user to run `gcloud storage cp` in their Terminal.
  - Another agent may have re-exported a file: run `uv run scripts/check_store.py <prefix>… [--fix]` before trusting
    a copy for an export or a measurement (`docs/asset-server.md`, "Is the local store current?"). Fetch chunk folders
    with `check_store.py --fix`, never by syncing on MD5s (they can't match and all download again).
- **Share the Mac, and close what you open.** Every session shares this Mac's battery and CPU. Headless Chrome and
  Unity runs queue on `scripts/heavy_lock.mjs`, which starts as many as the free memory fits, one Unity at a time (a new script that starts
  Chrome calls `holdHeavyLock()`, with `{ kind: "exclusive" }` if it measures time or memory), and a hook refuses a
  second simulator. When a check is done, shut your simulator down and close VS Code browser tabs running a
  viewer (`docs/dev-environment.md`, "Sharing the Mac").
- **When a change is done:** open a PR, run `/code-review` on it and fix what it finds, wait for CI
  to pass, then merge it yourself (squash). Keep the branch (local and remote; no
  `gh pr merge --delete-branch`) and the worktree: a session whose branch is gone can't be reopened
  for follow-ups. The user cleans them up. Docs-only changes may go straight to `main`.
- **Log follow-ups as GitHub issues too** (since 2026-12-17): anything put off or left over goes in
  `docs/followups.md` (with a date) **and** an issue, its number after the entry's title. Labels: a priority
  (`P1` fix soon, hurts phone users or blocks work; `P2` should do; `P3` nice to have), an area (`story`,
  `live`, `character-viewer`, `front-page`, `infra`, `tooling`, `idol-stage`), a feature's own label where it has one (`grand-prix`: every
  Live Grand Prix issue and PR, since 2026-12-27), `bug` or `enhancement`, and `needs-decision` (the user's call,
  including bucket writes), `needs-check` (verify first) or `ready` (a fix is tested) where they apply.
  Close the issue when the work merges (`Fixes #N` in the PR) and remove the doc entry. Side quests stay
  out of issues. Issues are public: no secrets, signed URLs or game data in them.
- **Check a choreo viewer fix against the archive video** with `scripts/compare_archive.py`: the same
  times on `main` (the default, the deployed site) and on your branch (`--site` with a dev server), next
  to the broadcast. Pick times that show the issue and a few that already matched, so a fix doesn't
  break those. Put the grid in the PR (docs bucket, `scripts/upload_docs_media.sh`). The video checks
  the result; it isn't where behaviour comes from (still the dump and the game's code, above).
  `docs/dev-environment.md` has the details and what it can't show (cover stills, subtitles).
- **Side quests stay off `main`**, on their own branches: VR/Quest, SIFAS motion, the otaku-mode live player, the
  campus walk. SIFAS motion, otaku mode and the campus walk are slices of the beta (`docs/beta.md`), never `main`. (The
  Project Sekai cast swap is on `main`, and so is the Project Sekai MV player since 2026-12-27, the user's go: no tab,
  the front page's stamp opens its song list.)
- **Beta features go to testers first** (since 2026-12-17, `docs/beta.md`): the `beta` branch is rebuilt, never
  committed to: `main` plus the slice branches `beta-slice/<name>` (`services/beta/rebuild.sh`, since 2026-12-23). Make a
  beta change on a branch off `beta`, open its PR with base `beta`, and land it with `services/beta/land.sh <PR>`
  (not GitHub's merge), which puts each file in its slice and rebuilds. A feature reaches `main` when the user says go
  and the admin's Feedback tab has no open blocker.
- **After writing to the bucket** (upload only what changed):
  - Regenerate and commit `src/assetVersions.ts` and `src/assetVersionsBeta.ts` (the beta lane's folders), then deploy,
    or Cloudflare and browsers keep the old files for up to 7 days. `upload_assets.py` / `update_store_manifest.sh`
    regenerate them; after a write with `scripts/r2.py`, run `uv run scripts/update_asset_versions.py`.
  - Put everything you upload into the local store too, at the same path. `upload_assets.py` does it from a
    worktree; after an export written elsewhere, copy the files yourself.
- **Keep the docs current in the same change**: `docs/asset-server.md` when bucket folders, the
  signer's config/IAM, the upload scripts or `src/remoteAssets.ts` change (a hook reminds you);
  `docs/monitoring.md` when the signer's log events or the admin site change; the topic doc below
  for what you learned about the game. Record facts with numbers and dates, not "always"/"never".

## How much to check

- **Test what you changed, once; run the full suite once, before the PR.** Don't re-run passing tests, benchmark, or
  compare old and new unless the user asks or a rule above calls for it (the archive video for a choreo viewer fix,
  the real viewers for rendering, Unity or the raw data for ported behaviour).
- **One `/code-review` per PR.** After fixing its findings, re-check what the fixes touched; don't start another round.
- **Match the checking to the risk.** Copy and docs need little. Exporters, bucket writes, phone loading and bugs that
  are hard to reproduce get as much as they need.
- **Do what was asked.** Other work worth doing goes to the follow-ups (above), not into this change.
- **Think for yourself about what other agents say.** Verify a review finding or another session's objection before
  acting on it, and carry on if it's wrong. The rules here and the user's word still stand.
- Before something slow, say in a sentence what you're running and why.

## Where to read more

- `docs/game-data.md`: the raw dumps, opening bundles, ids, decoding raw assets, the game's code
  (5.1.0 Il2Cpp dump) and how to disassemble a method.
- `docs/story-reader.md`: costumes, motions, expressions, materials and shaders, audio, story
  script commands, the scenario build, translations, bookmarks, Cleista, known gaps.
- `docs/live-viewer.md`: which lives exist, ALST and MRS recordings, With×MEETS and subtitles,
  cameras, venues, lighting and moving lights, the crowd, the archive list, the cast editor, the character viewer.
- `docs/school-idol-stage.md`: the card game being rebuilt for the beta (`src/stage/`, on `beta-slice/idol-stage`): its
  rules, effects, data and how to read its code.
- `docs/grand-prix.md`: the Live Grand Prix on School Idol Stage (#638): what the dump holds of it, and the rules the game kept
  on its server, reconstructed for the user's approval.
- `docs/asset-server.md`: the bucket, the `hasu-asset-signer` service, uploading, asset versions
  and caching, local capture & offline MP4 export.
- `docs/pjsk-cast-swap.md`: Project SEKAI models standing in for the Hasu cast (the reader's cast setting
  and `?cast=` links, the live viewer's `?pjsk=`): fetching and exporting the models, retargeting, the game's
  helper bones and constraints, the PJSK shaders, spring bones.
- `docs/gacha.md`: the gacha simulator (beta): banners and rates, the game's top screen and result, the pull
  animation played from the game's timelines, its sound and loading.
- `docs/pjsk-mv.md`: the Project Sekai MV player (`live.html?mv=<id>`, opened from the front page's stamp): the game's
  MV bundles, what they hold, and baking the dances into humanoid poses in Unity (`MvBake.cs`).
- `docs/card-viewer.md`: the card pages (`cards.html`, `card/<series>.html`): stats by the game's level formula, both
  skill sets, voices, link previews, kachagain's English skill text.
- `docs/monitoring.md`: the private `hasu-admin` site and Cloud Monitoring alerts.
- `docs/campus.md` (on `beta-slice/campus-walk`, a side quest): the campus walk: stage 38 as a walkable campus at
  night, the gaits looped from story motions, the members met and their story lines by place; `docs/campus-roadmap.md`
  its milestones and `docs/campus-port.md` the plan for porting hasu-campus's Unity walk to three.js (both back from
  the archived hasu-campus since 2026-12-31).
- `docs/beta.md`: the beta lane: the `beta` branch, the `hasu-beta` service and its sign-in, testers, the feedback
  button and reports, deploying, trying it locally.
- `docs/ui.md`: the site's look (colour tokens, what was wrong with the old one, the front page's layout and why).
- `docs/dev-environment.md`: running the app, browser and phone checks on this Mac, and the choreo viewer
  next to the archive video (`scripts/compare_archive.py`).
- `docs/followups.md`: work asked for or put off that isn't on `main` yet, each with its GitHub issue; check
  it (and the open issues) before starting something new, and keep both current.
- `docs/standalone-app.md`: the site as an installable app (#653): the PWA and its service worker, downloads on demand
  and offline use, the beta app, the game shell, full English; the plan by phase.
- `docs/data-not-from-the-dump.md`: every place the site shows something the dump doesn't give directly (stand-ins,
  archive-picked versions, composed lists), with whether it's approved; add a row whenever you add one.
- `docs/choreo-viewer-performance.md` (measured optimizations), `docs/missing-archive-data.md` (what no
  dump has), `docs/unity-crash-course.md` (Unity concepts for newcomers), `docs/alst-live-stream.md` (how the
  game streams its lives: the ALST packets, prefabs and every networked component).

Code comments that cite "CLAUDE.md, <section>" mean the section of that name in these docs.
