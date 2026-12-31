# Dev environment and checking your work

Setup is in the README. This is what trips agents up on the user's Mac.

## Running the app

- Work in a worktree off `origin/main` and run `npm ci` there: the main checkout's `node_modules`
  can be older than `package.json` (on 2026-12-11 it had no `mediabunny`, and Vite failed on
  `src/live/shareRender.ts`).
- `npm run dev` reads assets through the signer when `.env.local` sets `VITE_ASSET_BASE_URL`
  (copy `.env.local` from the main checkout; `localhost` and `127.0.0.1` are allowed origins). Unset
  it to serve `public/assets/` locally (`docs/asset-server.md`, "How the app uses it"). It must name the
  signer in `.github/workflows/deploy-pages.yml`: on 2026-12-15 the main checkout's still named the old
  project's (`…278890546984…`), which serves the old bucket, so new uploads didn't show.
- uv's managed Python 3.12 gets SIGKILLed on this Mac (seen running `withmeets_subs.py`); if a
  `uv run` dies that way, prefix it with
  `UV_PYTHON=/usr/local/fbcode/platform010/Python3.12.framework/Versions/3.12/bin/python3.12`.
- In zsh, don't use `path` as a loop variable; it's tied to `$PATH`.

## Looking at it in a browser

Check rendering in the real viewers (`<StageCanvas />`, `LiveStage`), never with CPU renderers.

- The VS Code browser is the default: it stays visible, but has no Opus decoder, so voices, SEs and
  BGM are silent there (`BGM decode failed` warnings are expected).
- Phone layouts: check them in the VS Code browser too, not on an emulator or simulator. Open the page, then set
  the device through CDP in `runPlaywrightCode` (2026-12-16: held at 390×844, DPR 3, coarse pointer, and the
  portrait reader's stage and subtitles rendered):
  `const s = await page.context().newCDPSession(page); await s.send("Emulation.setDeviceMetricsOverride",
  { width: 390, height: 844, deviceScaleFactor: 3, mobile: true }); await s.send("Emulation.setTouchEmulationEnabled",
  { enabled: true, maxTouchPoints: 5 });` (`Emulation.clearDeviceMetricsOverride` undoes it). The iPhone simulator
  is for Safari-only behaviour (audio unlock, `dvh`, fullscreen) when the user asks; the Android emulator only for
  Android Chrome behaviour, not speed: its software GPU ran the reader at 0.5–2.3 fps (2026-12-16), so its frame
  times measure the emulator. For GPU cost, time the passes with WebGL timer queries in headless Chrome at phone
  canvas sizes.
- A visible Chrome can't be launched from Claude Code on this machine (sandbox). For one, the user starts it
  with `--remote-debugging-port`; attach with `agent-browser --cdp <port>`. Headless Chrome does run from the
  session with the sandbox off and `--no-sandbox` (Chrome's own sandbox fails inside the session's), as
  `scripts/live_capture.mjs` starts it. Chrome reports the tab
  `hidden` when its window is behind VS Code, which stops requestAnimationFrame and smooth
  scrolling (stale screenshots).
- `?debug=1` on either viewer opens the diagnostics panel (device, frame timings, texture memory);
  in the story reader also G, or Performance & diagnostics in the settings.
- Headless Chromium / Playwright works for scripted checks of the real page. Playwright's own browsers weren't downloaded on
  this Mac (2026-12-18): the scripts launch the installed Chrome (`executablePath`, sandbox off). CI's smoke test runs here
  with `SMOKE_CHROME=1 node scripts/smoke.mjs <baseUrl>` (a `vite preview`, a dev server or the deployed site; sandbox off)
  before a PR. That's stable Chrome, a close stand-in for CI's pinned Chromium, not the same browser: CI still decides.
- What a story part downloads before its first line on a throttled phone: `scripts/story_load.mjs --url <link> [--net
  4g|slow4g|none] [--override substr=file]`, then `--table run.json ...` (story-reader.md, "What a part downloads before
  its first line"). Against a branch, measure a production build (`npm run build`, `npx vite preview`), not `npm run dev`.
- How much memory the story reader holds over a long read (parts read in one page, as a phone does): `scripts/story_memory.mjs
  --url <link> [--parts 4] [--every 25] [--timeline 500]`, then `--table before.json after.json` (story-reader.md, "Memory on
  phones"; `--timeline` also samples every 500 ms without a forced GC, garbage included). It takes
  `scripts/slow_network_serve.mjs`'s HTTPS links too (unshaped without `--kbps`), which serve the main checkout's store to
  any production build built for it. In
  Safari, a page its tab reloaded after the process was killed reads `back_forward` as its navigation type; the story
  diagnostics panel shows it, with the AudioContext's state.
- Frame costs of the choreo viewer: `scripts/live_perf.mjs` (playback, a scrub and an orbit, CPU and GPU time per
  frame, variants measured in turn, a CPU throttle for phone-class numbers); `docs/choreo-viewer-performance.md`.
- The two MagicaCloth solvers (the WASM one and `cloth.ts`'s, `?cloth=ts`): `scripts/cloth_ab.mjs perf` (each in a fresh
  page in turn, per-frame CPU, frame and cloth time) and `frames` (the same playback from both as PNGs, `--eval` to set
  the camera up, e.g. the fan cam), then `scripts/cloth_ab_compare.py` (pixels that differ per frame, stills, a TS |
  WASM | difference video); `realtime` records real playback at phone class from each with the page's frame rate on it
  (CDP screencast; stitch with ffmpeg's concat demuxer and `hstack`). Two page loads of the same solver differ too, where a light or lyric effect fires a frame
  apart: capture one solver twice (`--engines ts`) for that floor.

## Sharing the Mac

Every session shares one Mac and its battery. On 2026-12-19 it drew about 55 W (`ioreg -rn AppleSmartBattery`,
`SystemLoad` in mW) on a 60 W charger (`pmset -g ac`), so the battery barely charged, ran down, and the CPU throttled.
The biggest draws were things left drawing frames: a 3D viewer open in a VS Code browser tab (its renderer, the GPU
process and WindowServer, ~170% CPU), a booted iPhone simulator nobody looked at (~76% plus the GPU), and a headless
Chrome a killed capture had left running for 15 hours (~36%). Killing that Chrome alone dropped the draw to about 41 W.

- Heavy jobs (headless Chrome, Unity batch runs) share the Mac through `scripts/heavy_lock.mjs`, as many at once as its
  memory fits (2026-12-28). It ran one at a time until 2026-12-26, when the queue was 10–15 deep, some waiting over an
  hour, while the holder (a Unity compiling shaders) left the Mac 45% idle. Then it fitted jobs to the idle CPU (#600),
  which still left the Mac idle while jobs waited (on 2026-12-28 a Unity waiting for the running one held up the
  browser jobs behind it). The OS scheduler already shares the CPU: oversubscribed, each job runs slower and the total
  stays about the same. So the lock keeps only what the scheduler doesn't handle: memory, one Unity at a time,
  measurements alone, and power and heat. A script calls `holdHeavyLock(what, { kind })` before starting one:
  - `kind`: `"browser"` (the default) shares the Mac. `"unity"` shares it too, but one Unity at a time
    (`HEAVY_UNITY_MAX`, 1): Roslyn's compiler servers share one pipe name per install (CS2012), and hasu-campus's
    `run_unity.mjs` kills them once it holds the lock, so a second Unity's compile would die. `"exclusive"` runs alone,
    for anything that measures time, memory or performance: `story_memory.mjs`, `viewer_room_memory.mjs`,
    `story_audio_slow.mjs`, `story_load.mjs`, `live_cache.mjs` and `live_perf.mjs`. A `what` starting with `Unity` is
    `"unity"` when no kind is given (hasu-campus's `run_unity.mjs`).
  - Waiters queue, first come first served: each leaves a ticket in `~/.cache/hasu-web-reader/heavy-queue/`
    (`<n>-<pid>.json`, n one past the highest there) and says its place, who's running and, when first, why it isn't
    starting yet. Only the first in line tries (every 0.5 s). Before the queue whoever polled first won: on 2026-12-21 a
    probe waited about an hour while another session's back-to-back scripts passed the lock along.
  - Who may pass whom: a `"unity"` waiter while `HEAVY_UNITY_MAX` Unity run is passed by those behind it, in order (it
    says `passing …` in their status). It can't start until that Unity ends, and the jobs passing it don't change when
    that is. If they've taken the memory it needs by then, it's short of memory, and from then on nobody passes it. No
    other waiter is passed: not an `"exclusive"` one, which has to wait for the Mac to drain and would never see it
    drained if jobs kept passing it, and not one short of memory, which a stream of smaller jobs passing it could keep
    waiting for good.
  - Each holder has a file in `heavy-slots/` (`<pid>.json`). With no slot held, the first in line takes one. With slots
    held, it takes one when its expected memory fits. That's the largest peak RSS of the script and everything under it
    over that script's last 10 runs of 20 s or more (`heavy-history.json`, keyed by `what`'s first word; shorter runs
    are mostly ones that failed starting, `HEAVY_MIN_RECORDED_S`). Before there's history it's
    3 GB for browser (a WebGL capture, `web_walk_shots.mjs`, came to 2.6 GB on 2026-12-28) and 6 GB for unity (Unity
    alone takes 3 GB or more, and its tree includes the compilers it starts). The largest rather than the median, since
    a run short of memory is what this guards against, and a guess too high only waits. RSS counts pages shared
    between Chrome's processes once per process, so it errs high, but it leaves out GPU memory (Metal buffers,
    IOSurfaces), so a WebGL Chrome's may read low. The physical footprint that counts it isn't readable from a session
    (`top` and `footprint` gave "operation not permitted" on 2026-12-28); the available memory below has it, and the
    reserve and the pressure check cover the rest. It must fit in:
    - the memory available, `vm_stat`'s free, speculative and inactive pages (inactive ones are the next the kernel
      takes back; 25 GB of the 64 on 2026-12-28 with 13 sessions open),
    - less what the holders may still grow to: each one's expected peak less its RSS now, so a job just started counts
      in full and a burst of starts can't all see the same free memory,
    - less a reserve (`HEAVY_RESERVE_GB`, 4) for everything outside the lock.

    These must hold too:
    - `kern.memorystatus_vm_pressure_level` is 1 (normal), or 2 (warning) with `kern.memorystatus_level` (the free
      memory %, as `memory_pressure` reports it) at `HEAVY_MIN_FREE_MEM_PCT` (25) or more. The warning stays up a while
      after some pageouts: on 2026-12-29 it held three Unity runs back while 44–46% of the 64 GB was free and all else
      passed. 4 (critical) refuses;
    - `pmset -g batt` doesn't say discharging;
    - `pmset -g therm` has no warning.

    A reading that fails counts as a no. `HEAVY_SLOTS_MAX` caps the count (1 is the old one at a time). Nothing is
    preempted: when headroom shrinks the lock just stops admitting. There's no GPU check: #600's (at most 60% busy) was
    a throughput guess, like the CPU fitting, with no failure on record that it prevented.
  - Waits are up to `HEAVY_LOCK_WAIT_MIN`, 30 by default. `HEAVY_LOCK=0` skips the wait, and CI never takes it. Tickets,
    slots and the lock file of gone processes (pid dead, or now another process's), or files that never got their
    contents, are cleared.
  - `node scripts/heavy_lock.mjs` prints who's running (with its RSS now and expected peak), the line with each waiter's
    expected memory and whether it's being passed, and the headroom.
  - `scripts/heavy_lock.test.mjs` (CI) runs dummies in a temporary `HOME`, with the headroom injected
    (`HEAVY_TEST_HEADROOM`). It checks: the order, a killed waiter and holder, runs sharing the Mac, a waiter short of
    memory not passed, memory pressure 2 admitting only at the free memory floor or above, a Unity waiting for a Unity
    passed but an exclusive not, an exclusive one alone, the lock file's handover, the memory history, and `decide()`'s
    rules.
  - Copies from before the slots (other worktrees until they rebase, and hasu-campus while the main checkout is behind)
    only know `~/.cache/hasu-web-reader/heavy-browser.lock`. So it exists while any slot is held, handed from holder to
    holder, and they wait for it to be free. One of them holding it runs alone (`[lock file only, alone]` in the
    status). `OLD_HEAVY_LOCK=<old copy>` runs the test mixing them: with `a7824191` (before the queue) and `3fcc347b`
    (the queue before the slots), they never held it beside anyone in 3 runs each (2026-12-26).
  - Who takes it: `scripts/headless_chrome.mjs` (`launchChrome()`, through `headless_live.mjs` for live captures, clips
    and `live_perf.mjs`, and `render_costume_thumbs.mjs`), the Playwright scripts (`smoke.mjs`, `story_capture.mjs`,
    `story_load.mjs`, `story_memory.mjs`, `story_audio_slow.mjs`) and the compare scripts that run them
    (`check_costume_thumbs.mjs` skips `heavy_lock.mjs`, which isn't drawn). A new script that starts Chrome calls `holdHeavyLock()` first, with `{ kind: "exclusive" }` if it measures.
- Chrome goes with its script, a SIGKILL too. `holdHeavyLock()` starts a detached watchdog (a node process) that kills
  the script's children once it's gone. Playwright's Chrome doesn't quit by itself: on 2026-12-19 it was still running
  33 s after a `kill -9` of its node, though Playwright talks to it over a pipe; with the watchdog, gone within 4 s.
  `headless_chrome.mjs` also talks to Chrome over `--remote-debugging-pipe`, which its Chrome does quit on (gone within
  3 s). The watchdog also:
  - samples the script and everything under it every 2 s (`ps -o rss`);
  - records the peak of their summed RSS over the time it held a slot, for runs of 20 s or more, even when it was
    SIGKILLed (runs recorded before 2026-12-28 have the average cores instead, and don't count);
  - keeps the lock file up while its slot is held.
- One iOS simulator: a `PreToolUse` hook (`.claude/hooks/one-simulator.sh`) refuses `simctl boot` and `open -a Simulator`
  while another device is booted (run as a command; a grep or a commit message naming them passes). Reuse it, and `xcrun
  simctl shutdown <udid>` when done. Running simctl or idb on a booted device (its udid, or simctl's `booted`) touches
  `~/.cache/hasu-web-reader/keep-simulator-<udid>`, the reaper's sign that it's in use.
- Close a VS Code browser tab running a viewer once the check is done, rather than leaving it open behind other tabs.
  Left paused, the viewers already draw nothing (headless Chrome on Metal, 20 s, 2026-12-19: story reader before Start
  and a paused live both 0 WebGL draw calls a second and ~7% CPU, a blank page 1%; the live still runs its animation
  loop at 60 a second), so a tab costs most while it plays.
- Every live Claude session, archived chats' too, keeps its MCP servers, and each `www_mcp_server` reconnects through
  the session proxy (`x2pagentd`, 127.0.0.1:10054) every few seconds: with ~21 sessions up (2026-12-19) that was ~22 new
  connections a second, the proxy held one core at ~95%, and github.io and api.github.com timed out from the sessions
  for minutes at a time. Close sessions that are done.
- What's left anyway, a launchd agent clears every 15 min (`scripts/reap_idle.sh`, log in
  `~/.cache/hasu-web-reader/reaper.log`): a headless Chrome the scripts or Playwright started (a `live-capture-*`,
  `costume-thumbs-*` or `playwright_*` profile, or DevTools over a pipe) whose script is gone (parent launchd, over 20 min old, no DevTools
  client connected; a Chrome started by hand with its own profile is left alone), a simulator nobody has used for 2 h
  (booted that long and its keep file untouched; a session using it some other way, such as the device-control tools,
  touches the file itself), and the `idb_companion` of a simulator that's down. `--dry-run` says what it would do. Install it from the user's Terminal, not the session (it can't write
  `~/Library/LaunchAgents`): `scripts/install_reaper.sh`, again after the script changes; `--uninstall` removes it.
- `SMOKE_CHROME=1` smoke runs draw WebGL on the GPU (Metal); only CI's runs use SwiftShader, which draws on the CPU.

## The choreo viewer next to the archive video

`scripts/compare_archive.py` puts the archive video (the bucket's `archive/hls/`) and the viewer side by side
at the same moments, in `<out>/grid.png` (archive left, viewer right; each pair also as PNGs). It's the
quickest way to find what's off in a live: pick a few times, look at the grid.

```
uv run --with pygltflib --with numpy --with pillow python -I scripts/compare_archive.py fes-20260330 \
    --times 2900,4100,4104 [--picture-lead 0.31] [--view onair] [--site http://127.0.0.1:5173/] [--params "cast=…"] [--out DIR]
```

- The archive frames come from the main checkout's `public/assets/archive/hls/<stream>/` (git-ignored), never
  from the bucket (its `archive/hls/` costs egress): a stream not there yet is downloaded once from the community
  MEGA dump it was copied from (`scripts/fetch_archive_video.py`, which `Video` calls; `.inspect-tmp/tools/mega/
  mega_folder.py`). Fetch ahead with `uv run scripts/fetch_archive_video.py <live>... | --fes | --all
  [--dry-run]`: the highest-bandwidth video rendition and its audio, as the bucket kept them, 0.2–3.6 GB a stream;
  `--fes` (20 concerts) 49 GB; `--all` takes every live in the local store (all 104 streams the bucket's lives use come
  to 146 GB; 2026-12-14). MEGA ran at 8.5–23 MB/s from the session (2.9 GB in 128 s); when its transfer quota runs out (HTTP 509) the tool waits 10 minutes and
  resumes. Files arrive as `.part` and are renamed once their size matches MEGA's listing; `.complete`, written
  last, marks a whole stream, and a lock keeps two runs off the same one. `index.json` still comes from the bucket
  (a few kB; a local copy can be stale).
- Sandbox off (Chrome and gcloud). The viewer frames come from `scripts/live_capture.mjs`: headless Chrome
  (`--no-sandbox`, the GPU through ANGLE/Metal, the session's `HTTPS_PROXY`) loads the page once per time with
  `&t=`, waits for the motion, costumes and venue at that time (what the viewer's own loading waits for), then
  up to 30 s more for the lip and helper-bone chunks and the stream's camera data (it says what it captured
  without), settles 3 s and reads the canvas back through `window.__liveStage` (its TypeScript-private
  members: a rename there breaks the script at run time, not at type-check). `--site` points it at a dev server to
  check a branch; the default is the deployed site. A live without the broadcast's camera data (no `camera` or
  `timelineCameras` in its index.json) has no On air view and falls back to the default camera at stage level, so its
  frames can't match the broadcast's framing; look at its crowd with `--view stand` or `top` instead. Since
  2026-12-31 every Fes×LIVE has the switcher, but the MRS ones have no song cameras: during a song On air holds the
  shot before it, so pick times on the switcher's fixed, Target or virtual shots there.
- The viewer's clock is its `audio.m4a`, remuxed from the archive's HLS audio, so viewer time is video time.
  `--check-sync` measures it by cross-correlating 30 s of both (`audio.m4a` is the local store's when its MD5 matches the bucket's, else downloaded once to
  `.inspect-tmp/archive-compare/`, 35–90 MB): 0.000 s at correlation 1.00 for Bloom Garden Party and
  wm-20250911 (2026-12-13). Below correlation 0.8 (silence, an MC pause) it keeps no offset.
- But the archive's picture runs ahead of its own audio, so the video shows each moment earlier than the viewer:
  `--picture-lead <s>` takes the video frame that much earlier. `scripts/live_picture_lead.py <live>` measures it
  from the song cameras' cuts: about 0.23 s for cuts and lighting, 0.3–0.4 s for the members' poses (they follow the
  voices; live-viewer.md, "The timelines follow the music"). Without it, song-camera shots change a beat before the
  viewer's and fast moves look off.
- The default view is the stream's own camera (`view=onair`). Each time is loaded cold, like opening a
  shared link there: a damped shot that eases in from its clip start can differ from the broadcast for its
  first seconds.
- Only the canvas is captured: the stream's cover stills and the subtitles are HTML over it, so a time
  where the archive shows a cover has the 3D view on the viewer's side.

## The story reader next to the YouTube recordings

`scripts/compare_story_youtube.py` does the same for the story reader: the official channel's 活動記録/ストーリー
recordings (one playlist per year, 103期–105期) on the left, the reader on the right, at the same lines.

```
uv run --with numpy --with pillow --with yt-dlp python -I scripts/compare_story_youtube.py 105-ep4-part3 \
    --lines 3,20,45 [--delay 1.5] [--site http://127.0.0.1:5173/] [--params "cast=…"] [--scale 1] [--out DIR] [--sync-only]
```

- One video per episode, every part back to back (some with that month's Fes×LIVE after it, 103期's 第14話 with 第15話),
  found by `第<n>話` in its year's playlist titles; when there are several, the longest that holds the part (at least
  half the part's 40 s chunks agree on one offset). 38 of the reader's 103–105 episodes have one; 103-ep9 and
  105-ep8 to 105-ep11 don't, and 105-ep7 has only its interlude (幕間) upload: the full episodes went up as watch
  parties with no archive (2026-12-15). In the 2026-12-16 audit (313 parts) the audio placed 299; besides 105-ep7's
  parts (its interlude upload agrees on 4–8% of chunks), 103-ep8-part5, 103-ep10-part7, 103-ep11-part91, 105-ep1-part10
  and 105-ep12-part9 aren't in their episode's video. Each video is downloaded once with yt-dlp into the main checkout's
  `public/assets/archive/youtube/<videoId>/` (`audio.m4a` 65–170 MB, then `video.mp4` at 720p, 0.2–1.3 GB; about
  2 MB/s from the session) and reused; the playlist listings are cached in `playlists/`. Never upload them anywhere.
- The audio places the part and each line: the part's voices (the local store's `story/voice/`, fetched once from the
  signer when missing) at the scenario's turn times make a voice-only track, and its 10 ms loudness envelope is
  cross-correlated with the video's, in 40 s chunks over the whole video (the offset most agree on places the part),
  then ±20 s around each line. The game's pacing drifts from the reader's turn times (2.4 s over 105-ep4-part3's
  12 minutes, 5 s within 104-ep2-part6), so each line gets its own offset, and one under correlation 0.5 is
  interpolated from the lines around it. On nine parts across the three videos (2026-12-15) 67–100% of the chunks
  agreed and most lines matched at 0.5–0.87.
- `scripts/story_capture.mjs` takes the reader's frames: headless Chrome opens the line before, waits for its stage
  (the Next button's `aria-busy`) and its voice to stop, clicks Next (line 1: "Click to start with sound" when the browser blocks autoplay, as headless Chrome did
  on 2026-12-15: the stage stays paused behind it until a click), waits for the new line's stage (opened at line 1, a part
  first plays its opening, which line 1 captures wait out and later lines skip with Next, the Next button carrying
  `data-opening` while it plays), then for the line's voice to play (the scenario's `voiceUrl`; the reader starts the
  line's motions, pans and timed events with it, story-reader.md; a line without one starts with its stage). `--delay`
  after that on the page's clock it freezes the stage with the reader's hidden-tab pause (a screenshot takes 0.25–0.45 s
  in headless Chrome, during which the canvas used to keep moving), hides the HTML over
  the canvas (controls, subtitles; not the fade layer) and captures the canvas. A frame that fails or comes out
  nearly empty (under 0.025 bytes per device pixel of the viewport: the stage still loading on a cold load, 2026-12-16) is captured once
  more; one still nearly empty is a warning (a black fade, or a stage that never loaded). The video frame is the line's video
  time plus the same delay. The game's text box stays in the video's frames.
- The 103期 videos are a 2023 game version: some shading differs from the dump the reader is built from.
- `--scale` is the reader's device pixel ratio: default 2 (since 2026-12-20), a 1964×1104 drawing buffer, what phones
  and Retina screens draw. At `--scale 1` (982×552, the default before) the characters' edges alias where the
  recordings are smooth (105-ep12-part8 line 44: Ceras's eyelashes and hair; at 2, scaled to 720p, they match), and the
  depth of field's blur, at most 14 drawing-buffer pixels, covers twice the share of the frame a 1080p recording's does
  (story-reader.md, "Depth of field"). The recordings are 720p H.264 of a phone's full-resolution frame, which softens
  edges further.
- Before 2026-12-16 the reader started a line's motions and pans ahead of its voice and the capture's screenshot ran on
  0.25–0.45 s past its delay, so a fast motion looked 0.3–0.5 s ahead of the game (103-ep15-part3 line 28: the reader
  at +1.0 s was the game at +1.4 s) and repeated captures differed. Since #117 the frame is at the delay ±0.02 s of
  stage time after the voice, line 28 at +1.0 s matches the recording's pose, and four captures of it differ by a mean
  absolute 5.0 per pixel (the reader before #117, captured the same way: 9.7; line 12's 9.2 is a blink and a smile,
  which are random). Those figures are at `--scale 1`, the default then.

## The MV player next to the official videos

`scripts/compare_mv.py` does the same for the Project SEKAI MV player (`live.html?mv=<id>`): the official 3D MV
upload on the left, the player on the right, at the same timeline times, in `.inspect-tmp/mv-compare/<id>/grid.png`
(main checkout).

```
VITE_ASSET_BASE_URL= npx vite --port 5330 --strictPort --host 127.0.0.1   # a dev server of your checkout
uv run --with pygltflib --with numpy --with pillow python -I scripts/compare_mv.py 0474 \
    (--times 30,41.5 | --auto 6) [--vocal <ab>|sekai] [--offset -7.0] [--site http://127.0.0.1:5330/] [--params "cast=…"] \
    [--size 1280x720] [--preroll 0.5] [--out DIR]
```

- The videos are the user's downloads in the main checkout's `.inspect-tmp/pjsk-mv/official/` (148 on 2026-12-20,
  `videos.tsv`); an MV without one stops the script. The MV's data comes from the local store (`pjsk/mv/<id>/`), so in
  a worktree symlink the main checkout's `public/assets` (and never `vite build` with the link in place).
- It measures video time − timeline time from the audio (compare_archive.py's loudness envelopes) for each of the MV's
  vocals, keeps the vocal that matches best and renders with it, and fits the slow drift most uploads have (about
  62 ms a minute); docs/pjsk-mv.md, "Comparing with the official videos". Without `--times` or `--auto` it only
  prints the measurement (a few seconds, no browser). `--offset` skips it.
- The player's frames come from `scripts/mv_frames.mjs` (headless system Chrome, `holdHeavyLock()`, the sandbox off),
  which waits for the loading gate, sizes the stage itself and steps `window.__mvStage` (dev builds only) from
  `--preroll` before each time, so the cloth has settled. It renders the MV's own camera and the vocal's default cast:
  the official videos show the Project SEKAI characters, the player Hasu members, so faces and costumes never match.

## A slow phone network

`scripts/slow_network_serve.mjs` serves a production build and a stand-in for the asset signer (302 to the file, the
bucket's CORS, caching and gzip) over HTTP/2 + TLS, every response sharing one link of `--kbps` with `--rtt` ms before
each first byte. It shapes the network for any browser, so the iPhone simulator's Safari gets the same link as Chrome
(CDP's throttling only reaches Chrome). The assets come from the main checkout's `public/assets/`, so a part's files must
be there (`npm run cache-assets -- <scriptId>`).

- Build against it: `VITE_ASSET_BASE_URL=https://127.0.0.1:5293/a npx vite build --outDir .inspect-tmp/slow-network/dist`.
- It hands each response to node 64 KiB at a time, waits while the stream's buffer is full, and allows an HTTP/2
  session 256 MB of queued data (`maxSessionMemory`). Until 2026-12-21 it wrote
  a tick's whole share in one go, unshaped the whole file: a live page's `audio.m4a` (asked for as `bytes=0-`, 143 MB
  for fes-20251031) went into node's queue at once, past the HTTP/2 session's `maxSessionMemory` (10 MB), and node then
  refused every new stream on the connection (Chrome's net log: 229 `RST_STREAM ENHANCE_YOUR_CALM`, then `GOAWAY
  INTERNAL_ERROR`; Chrome reports them as `ERR_HTTP2_PROTOCOL_ERROR`, and they never reach `requests.jsonl`). The live
  viewer got its page and audio but no stage, chunks or costumes ("models 2/18"); with `--kbps 2000000` about 100 still
  failed. Raising `maxSessionMemory` alone made them go away, so the server was at fault, not Chrome. A 10 ms tick's share
  is under 64 KiB below about 51 Mbit/s a stream (more after a stalled event loop), so shaped runs send as before:
  103-ep3-part1 at 1600 kbps / 150 ms, the same 80 responses at 1552 kbps and each file's time within run-to-run noise.
- Chrome: `node scripts/story_audio_slow.mjs --dist .inspect-tmp/slow-network/dist --story 103-ep3-part1 --kbps 1600
  --rtt 150 --cpu 4 --secs 150 --name slow` (auto mode; `--manual` presses Next after each voice), then
  `uv run scripts/story_audio_report.py .inspect-tmp/slow-network/slow-page.jsonl`: voices heard twice, when the BGM
  started, when line 1's stage was in and the BGM's file, the GLBs, SEs, stalls mid-play, audio-thread underruns,
  main-thread stalls. The page probe
  (`scripts/slow_network_probe.js`) and `requests.jsonl` (every response's time, bytes, range) have the rest.
- Safari: run the server alone with `--probe`, trust its certificate once (`xcrun simctl keychain <udid> add-root-cert
  .inspect-tmp/slow-network/cert.pem`), `xcrun simctl openurl <udid> https://127.0.0.1:5293/?story=<slug>`; the page posts
  its log to the server (`page.jsonl`) and what its audio graph rendered (`pcm.raw`, 16-bit mono at the context's rate,
  written at each chunk's frame). Clear Safari's caches between runs: terminate `com.apple.mobilesafari` and empty its
  data container's `Library/Caches` and `tmp`. The simulator boots headless here (no Simulator.app in this Xcode,
  2026-12-17); its AudioContext starts `interrupted` and runs after a tap that lands while the page is idle (the Auto
  button once line 1 is up: `idb ui tap 175 508 --udid <udid>`, points), not one during a long task. One simulator at a
  time ("Sharing the Mac" above): reuse the booted one, and shut yours down when the check is done.
- `uv run --with numpy scripts/story_audio_dropouts.py <name>.pcm` counts dropouts (exact digital silence inside a sound)
  and writes `<name>.wav` to listen to; the Chrome runs keep theirs as `<name>.pcm` too.
- Safari with its memory alongside (#193): `uv run scripts/story_audio_sim.py --udid <udid> --dist <dist> --story
  <slug> --kbps 1600 --rtt 150 --secs 120 --name <name> --lite [--notify org.WebKit.lowMemory --notify-every 2]
  [--nocache] [--no-tap]` does a whole run (sandbox off): empties Safari's caches and website data, serves the build,
  samples the device's WebContent, GPU and Networking processes' physical footprint every 250 ms from the Mac
  (`scripts/sim_webkit_memory.py`, libproc's `proc_pid_rusage`; `footprint` needs root), opens the part, taps "Click to start
  with sound" and Auto (points, iPhone 18 Pro portrait), and keeps `<name>-page.jsonl`, `-requests.jsonl`, `-mem.jsonl`
  and `.pcm`. `uv run --with numpy scripts/story_audio_memory_report.py <out>/<name>` lines memory up with late renders,
  dropouts, stalls and pressure posts. Build for its port: `VITE_ASSET_BASE_URL=https://127.0.0.1:5393/a`. Another session's
  server may hold 5293. A build of a worktree whose `node_modules` is a symlink to the main checkout's needs
  `npx vite build --configLoader runner` (the default loader writes into `node_modules`, outside the sandbox).
  - `--lite` (`probe-lite` in the URL) leaves out the probe's AudioWorklets. The site uses none, and in WebKit a worklet
    moves the graph's rendering onto its own thread with its own JS heap. Late renders then come from the audio clock
    alone (`clock-lag`: `ctx.currentTime` falling behind `performance.now()`, sampled every 200 ms; `clock` every 10 s
    with the cumulative lag). It undercounts: freezing the tab's WebContent for 300 ms (`kill -STOP`) showed as 50–66 ms
    of lag each time, because the render thread catches up most of a stall (2026-12-19), so single stalls under ~80 ms
    don't trip its 20 ms threshold, though many small ones add up in the cumulative lag.
  - `--notify org.WebKit.lowMemory` posts WebKit's simulated memory pressure in the device (`xcrun simctl spawn <udid>
    notifyutil -p …`, which every WebKit process listens for in `MemoryPressureHandlerCocoa.mm`): a synchronous critical
    release, a full GC and cache purges. `org.WebKit.memoryWarning` is the non-critical one. The Mac's simulator can't
    compress the tab's memory or jetsam it the way a phone does.
  - `--nocache` (`probe-nocache`) hides the Cache API, so `assetCache.ts` keeps no copies.
- The server compresses each file once, off its event loop. Until 2026-12-19 it Brotli-compressed GLBs (quality 11)
  synchronously, which stopped the whole link for 25 s on 105-ep6-part6's eleven costumes, and Safari failed the BGM's
  fetch ("TypeError: Load failed") after about 13 s without a byte. The page then fell back to `<audio loop>`, a test
  artefact. Runs before that date with many new costumes had such a pause.
- Headless Chrome with `--mute-audio` runs its AudioContext at 24 kHz; without it, 48 kHz like the phones.

## Phones

- **iPhone**: the local Xcode simulators. `xcrun simctl list devices available` has the iPhone 18
  Pro (the regular size) on iOS 27. Open a page with `xcrun simctl openurl <udid> <url>` (it
  reaches the Mac's dev server at 127.0.0.1, or use the Pages site), screenshot with `xcrun simctl io
  <udid> screenshot <png>`. Taps go through the device-control tools in points (402×874), not
  pixels; there's no pinch. iPhone Safari has no element full screen or orientation lock, so the
  viewers use their own CSS full screen there.
- **Android** (the low-end device): the SDK's emulator (`~/Library/Android/sdk/emulator/emulator -avd
  LLLL_alfa -gpu host -feature -Vulkan`; the default Vulkan path draws WebGL blank while still
  reporting 60 fps) and adb (`~/Library/Android/sdk/platform-tools/adb`, not on PATH). Processes
  started from Claude Code get no internet (the emulator neither, even with `-http-proxy`), so for the
  story reader cache the part's assets (`npm run cache-assets -- <scriptId>`; re-run until only real
  misses are left, gcloud times out through the session proxy), serve them locally
  (`VITE_ASSET_BASE_URL= npx vite --port 5264 --host 127.0.0.1`), `adb reverse tcp:5264 tcp:5264`,
  and open `http://localhost:5264/?story=<slug>&debug=1` with `adb shell am start -a
  android.intent.action.VIEW -d '<url>' com.android.chrome`; `adb exec-out screencap -p` and `adb
  shell input tap x y` (device pixels) drive it.
