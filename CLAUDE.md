# hasu-campus: notes for agents

The Hasunosora Archive's campus walk: its plans, its data and the Unity version (the browser version is in the site). The project it belongs to is
[hasu-web-reader](https://github.com/coolguy5530/hasu-web-reader): read its `CLAUDE.md` (in the checkout at
`~/github/hasu-web-reader`) first. Its ground rules apply here in full, above all:

- **Faithful to the game, built only from the game's own data and code.** Read the game's code before guessing (its
  `dump.cs` and `docs/game-data.md`); what isn't in the data is left out and said so. Anything made up (a spot, a
  schedule, a stand-in) needs the user's OK and a row in this repo's `docs/data-not-from-the-dump.md` (the campus walk's own list; the user, 2026-12-23).
- **Where the game has nothing** (the user, 2026-12-24), take it in this order:
  1. the private backup of the 蓮を散歩 mirror (`~/.cache/hasu-campus/site-mirror-backup/`, e.g. its 蓮ノ湖);
  2. pieces we compose ourselves.

  Each piece gets a row (kind "outside the game", source "蓮を散歩 mirror"). The mirror's files are never committed:
  they stay git-ignored and load locally, like the game's bundles.
- **Minigame rules are borrowed from open-source games** (the game has none), with each game's source named in its row.
  Code ported from an MIT, BSD, Apache, zlib, Unlicense or CC0 project:
  - keeps its copyright notice in the file header and in `THIRD_PARTY_NOTICES.md`;
  - is pinned to the commit it came from, after re-reading that commit's LICENSE.

  GPL or unlicensed games are borrowed for their rules only.
- **Never commit game data** (this repo is public): bundles, decoded tables, fonts, icons and anything generated from
  them stay in git-ignored folders (`Local/`, `campus_manifest.json`, `out/`). Never commit MagicaCloth 2 (paid).
- **Never upload images or videos to Pixelcloud.** PR pictures and videos go to hasu-web-reader's docs bucket
  (`gs://hasu-archive-docs/docs/media/`, as its `scripts/upload_docs_media.sh` does).
- **One heavy thing at a time on the Mac:** run Unity only through `node tools/run_unity.mjs` (the shared heavy lock).

Here:
- `README.md`: setting up, what's in it, checking it (play-mode tests with pictures in `out/`).
- The work is tracked here: `docs/campus-roadmap.md` (update a milestone's row in the same change that moves it) and
  this repo's issues and milestone "Campus walk". Follow-ups go here as issues. A bug in the site's own code (the
  browser viewers) is a hasu-web-reader issue.
- **hasu-web-reader is fixed from its own session, not from here.** If something there turns out broken (its scripts,
  its dump, its heavy lock, the browser viewers), don't fix it or change it from this session, not even in a worktree.
  Stop and tell the user what's broken, with the evidence, so they can start a session in hasu-web-reader. Work around
  it here only with the user's OK. Reading hasu-web-reader (its dump, its code, its docs) is fine.
- `data/campus/` comes from `tools/make_campus_npcs.py`; regenerate it rather than editing it. Don't run `--site` from
  here: when the browser version should get the new data, tell the user, and a session in hasu-web-reader copies it
  over (`--site` into its worktree, then a PR there).
- **PRs show the change on video, recorded from headless Unity** (as hasu-web-reader's PRs carry frames and grids from
  headless Chrome). Anything you can see (walking, a room, the HUD or a menu, faces, the sky, a member's motion) gets a
  short MP4 in its PR: the play-mode test writes frames at a fixed `Time.captureFramerate` in a batch run through
  `node tools/run_unity.mjs`, and ffmpeg joins them (into the git-ignored `out/`). Show before and after when the change
  alters something that's already there. Upload it to the public docs bucket like the pictures, and link it from the
  PR. A session can only draw shaders Metal has already compiled (the launcher's sandbox; README, "Checking it"). When
  `run_unity.mjs` says shaders couldn't compile (or `node tools/metal_cache.mjs <log>` counts any), stop: don't report
  that run's failures or pictures as the change's, and ask the user to run `node tools/warm_metal.mjs <your worktree>`
  from Terminal.app. Don't claim a visual change works without the video or pictures.
- **Mind the picture budget** (the user, 2026-12-26). Every image an agent reads stays in its conversation and is resent
  each turn. A session dies at about 31 MB per request (session 04213c22 did, after 56 sheets of 0.3–1.7 MB). So:
  - write sheets you'll look at at no more than 1024 px on the long side, JPEG quality 70, and crop to what matters;
  - look at many pictures (naming members across takes, frame checks) in subagents, which return text;
  - decide with numbers where the scripts give them, and never read the MP4s;
  - start a fresh session at each PR.
- When a change is done: a PR here, one `/code-review`, the play-mode tests pass, then squash-merge; keep the branch.
  A change that is only docs is committed and pushed straight to main, with no branch or PR.
- Unity 2022.3.62f2 only (the version that loads the game's bundles); the user's game-dev skills are written for Unity 6.
