# Handoff: the asset server

How hasu-web-reader stores and serves its game assets: where they live, how to get access, how
to download and upload, and how the app loads them. Checked against the live bucket and signer on
2026-12-15, when everything moved to its own project, `hasu-archive`.

## The pieces

| Piece | What it is |
| --- | --- |
| `gs://hasu-archive-assets` | The asset store: a private GCS bucket in project `hasu-archive` (number 396219585185; location `US`, uniform bucket-level access, **public access prevention enforced**). Same layout as `public/assets/`. |
| `hasu-asset-signer` | A Cloud Run service (`us-central1`) at `https://hasu-asset-signer-396219585185.us-central1.run.app`. Code in `services/asset-signer/`. Takes `GET /<path>` and 302-redirects the browser to `<path>` on R2's public domain (`SIGNING_MODE=r2`, since 2026-12-30 08:40 UTC; nothing signed). Before that: a signed Cloud CDN URL for versioned requests (from 2026-12-18), a GCS V4 URL otherwise; `SIGNING_MODE=cdn` is the rollback. |
| GitHub Pages site | `https://coolguy5530.github.io/hasu-web-reader/`, built by `.github/workflows/deploy-pages.yml`. Contains only the app and `public/data/` (scenario JSON); every `/assets/…` URL goes to the signer. |
| Cloud CDN (`hasu-assets-cdn`) | A global external Application Load Balancer with Cloud CDN in front of the same bucket, at `https://249.242.233.8.bc.googleusercontent.com`. From 2026-12-18 01:15 UTC (`SIGNING_MODE=cdn`) to the switch to R2 on 2026-12-30 08:40 UTC the signer sent versioned requests here; it's now the rollback (`SIGNING_MODE=cdn`), kept about two weeks. See "Cloud CDN" below. |
| Cloudflare R2 (`hasu-archive-assets`, `assets.hasu-archive.com`) | A public mirror of the served folders (53 GB) on Cloudflare, which charges nothing for downloads (#753, since 2026-12-29). Filled from the bucket by the Cloud Run job `hasu-r2-sync` (`services/r2-sync/`). Since 2026-12-30 08:40 UTC (`SIGNING_MODE=r2`, signer `00024-8xw`) the signer sends every request there, and pages build their links to it. See "Cloudflare R2" below. |
| `gs://hasu-archive-docs` | A separate **public** bucket for images/videos used in docs (renders of game models). Not involved in the app. |
| `hasu-admin` | The private monitoring site (`services/admin/`, `https://hasu-admin-396219585185.us-central1.run.app`, Google sign-in with an email allowlist): the signer's traffic logs, which lives get opened, real visits' load times (load reports), and bucket sizes, plus the beta's testers and feedback and the review of viewers' karaoke fixes. Its service account reads logs and metrics and reads/writes objects in `gs://hasu-archive-beta` and `gs://hasu-archive-fixes`; it has no access to this bucket. See `docs/monitoring.md`. |
| `gs://hasu-archive-fixes` | Viewers' karaoke fixes waiting for review (#113; `docs/live-viewer.md`, "Fixes from viewers"): private (public access prevention, uniform access), `us-central1`, `karaoke/<id>.json` (`services/shared/fixStore.mjs`). Made by `services/fixes/setup.sh` (needs the user's OK). The signer's account may only create objects in it (`storage.objectCreator`), hasu-admin's reads and updates them (`storage.objectUser`), and `scripts/karaoke_fixes.py` uses the user's own account. |
| `hasu-beta` and `gs://hasu-archive-beta` | The beta lane (`docs/beta.md`): a Cloud Run service (`services/beta/`, `https://hasu-beta-396219585185.us-central1.run.app`) serving the built `beta` branch to signed-in testers (since 2026-12-31 mostly through a Cloudflare Worker at `https://beta.hasu-archive.com`, "At the edge" there), from a private bucket that also holds the tester list and feedback reports. Its pages load assets through the signer like the main site (its hosts are in `ALLOWED_HOSTS`); it never touches this bucket. |
| `hasu-gp` and `gs://hasu-archive-gp` | The Live Grand Prix service (`services/gp/`, `https://hasu-gp-396219585185.us-central1.run.app`, `docs/grand-prix.md`): Discord sign-in, counted runs replayed on the stage engine, rankings. Its private bucket holds players, runs and the days' boards; its service account (`hasu-gp`) has `objectUser` on it, and so does `hasu-admin`. It never touches this bucket. |

Since 2026-12-30 08:40 UTC (`SIGNING_MODE=r2`, "Cloudflare R2" below):

```
browser ── GET signer/sign-prefixes (once a page load; HTTP-cached ≤ 1 h) ──▶ { base: https://assets.hasu-archive.com, prefixes: { "3d/": "", … } }
browser ── GET https://assets.hasu-archive.com/3d/costume/x/x.glb?v=…        (a page with that answer: no signer hop)
browser ── GET https://hasu-asset-signer-…run.app/3d/costume/x/x.glb?v=…     (the first load, unversioned files, live/<id>/index.json)
   │ 302 Location: https://assets.hasu-archive.com/3d/costume/x/x.glb?v=…
   ▼
Cloudflare's cache, filled from the R2 bucket (CORS GET/HEAD from *, Content-Encoding br for GLBs, gzip for JSON)
```

Until then (and on a rollback to `SIGNING_MODE=cdn`) the 302 went to a signed Cloud CDN link for versioned requests
(`https://249.242.233.8.bc.googleusercontent.com/…?v=…&Signature=…`) and to a 1-hour GCS V4 link otherwise, and pages built
prefix-signed CDN links themselves ("Prefix signatures" below).

**The old project.** Until 2026-12-15 all of this lived in the shared project `future-name-201021`
(`gs://hasu-web-reader-assets`, `gs://hasu-web-reader-docs`, `https://hasu-asset-signer-278890546984.us-central1.run.app`).
Everything was copied to `hasu-archive` with matching object counts and sizes (the served folders, `docs/` and `tools/`
on 2026-12-15, `archive/` and `dump/` the same evening, checked by size and hash), and agents stopped writing to the
old buckets that day. The old buckets are frozen and nothing in the repo reads them. `archive/` and `dump/` were deleted
from the old bucket that evening (restorable until 2026-12-22 from soft delete), leaving its 36 GB of served folders,
`docs/` and `tools/`. The old signer and admin were deleted on 2026-12-16 (no requests for 2.5 h; the last ones came
from tabs opened before the switch and a pre-switch clone's dev server). The rest went on 2026-12-23, when the last
link the old signer handed out had expired (#158, the user's OK): both old buckets, the `hasu-asset-signer` and
`hasu-admin` service accounts, the `hasu-dev-access-key` and `hasu-admin-session-key` secrets, the `hasu_live_opens`
metric, the signer-5xx alert and the `hasu-web-reader` dashboard. Before that, every object written to the old buckets
after the move was checked against the new ones (the old assets bucket's 9,995 were all there, the same or newer;
3,316 `pjsk/mv` files had gone to it on 2026-12-19 from a stale checkout), the 14 docs images only the old docs bucket
had were copied to `gs://hasu-archive-docs`, and the 41 PR, issue and comment images that loaded from the old docs
bucket's URL were relinked to the new one. The user deleted the old "Hasu Admin" OAuth client in the console the
same day. The old project's budget and its non-hasu services stay.

The CORS rule (on the bucket, and on the signer's redirect) is required: the live viewer loads its
audio with `crossOrigin="anonymous"` so offline MP4 export (`src/live/videoExport.ts`) can fetch and decode
it, and without CORS that audio wouldn't load at all.

Local dev doesn't need the signer at all: with `VITE_ASSET_BASE_URL` unset, Vite serves
`public/assets/` as `/assets/…`.

## How the bucket is organized

The bucket holds two kinds of things side by side:

- **Served assets**: what the app loads, exported by our scripts. The path in the bucket is
  exactly the path under `public/assets/` and the URL path after `/assets/`, so
  `gs://hasu-archive-assets/3d/motions/mot_00_00010.glb` = `public/assets/3d/motions/mot_00_00010.glb`
  = `/assets/3d/motions/mot_00_00010.glb` in the app. Nothing is renamed, hashed or versioned.
- **Source material and storage**: `dump/`, `archive/`, `tools/`, `docs/`. The app never loads
  these and the signer refuses them.

Counts and sizes as of 2026-12-15 (about 593 GB in total, almost all of it `archive/hls/`):

| Prefix | Objects | Size | Served? |
| --- | ---: | ---: | --- |
| `3d/` (costume, ppadv, motions, emotions, tears, animations, metadata) | 8,541 (2026-12-19) | 6.3 GB (2026-12-19; `3d/costume` 4.7 GB: 1,900 Brotli GLBs with the split files, #196) | yes |
| `story/` (voice, backgrounds, activity_record) | 37,166 | 1.3 GB | yes |
| `sound/effects/` | 172 | < 0.1 GB | yes |
| `bgm/` | 58 | 0.1 GB (51 Opus at 96 kbps since 2026-12-17, #196; 0.2 GB before) | yes |
| `assets/charaicon/` | 11 | < 0.1 GB | yes |
| `assets/official/` | 3 (2026-12-19) | < 0.1 GB | yes |
| `live/` | 22,690 | 28.5 GB | yes |
| `pjsk/` | 946 | 0.2 GB | yes |
| `gacha/` (since 2026-12-18; the card pages' folders since 2026-12-19) | 15,692 | 3.3 GB | yes |
| `campus-web/` (since 2026-12-27: the campus walk's Unity web build, below; a folder per build, one on 2026-12-29) | 12,797 | 3.5 GB | yes (loaded only by a beta page, but signed for every allowed origin) |
| `tools/` | 183 | 0.7 GB | no |
| `docs/` | 7 | < 0.1 GB | no |
| `archive/hls/` | 2,417 | 503 GB | no |
| `archive/alst/` | 24,257 | 17.2 GB | no |
| `dump/` | 16 | 36.3 GB | no |

The served prefixes are `ALLOWED_PREFIXES` in `services/asset-signer/env.yaml`; anything else
returns 403 from the signer even if the object exists. A new top-level folder the app should load
has to be added there and redeployed. Deploy the signer only from a checkout whose `env.yaml` has every prefix the
live site and the beta lane load: on 2026-12-21 a deploy from `main` (revision 00017, for #317) dropped `gacha/` and
`PUBLIC_PREFIXES` (`gacha/og/`, the gacha's link previews, served without an Origin), which until then were only on the
beta lane's branch, and the beta's gacha got 403s until both were added back (00018, then this file).

### Story reader assets

```
3d/
  costume/<costumeId>/            one folder per costume (475), for the story reader and the choreo viewer
                                  alike (one export since #121): every member costume model in the
                                  masterdata, the 8 NPC costumes (story only), and the 106th term's
                                  uniforms (3d_costume_1001901201 Maika, 1001901301 Aoi)
    <costumeId>.glb                 body + face model (scripts/export_costume.py)
    <costumeId>_astc.glb            the same model with the game's ASTC 6x6 textures as KTX2
                                    (export_astc.py), loaded where WebGL has ASTC
    <costumeId>_astc_lo.glb         _astc.glb without its textures' top mip level, loaded first
    <costumeId>_astc_mip0.glb       that level, fetched after (export_astc_split.py, #196)
    <costumeId>_astc_lo256.glb      _astc.glb with its textures cut to 256 px, loaded first instead on
                                    a slow connection (slowLink.ts)
    <costumeId>_astc_top256.glb     the levels lo256 leaves out, fetched after it
    <costumeId>_materials.json      UberToon material values (export_costume.py)
    <costumeId>_avatar.json         the humanoid Avatar, for the choreo viewer (export_live_avatar.py;
                                    467: not the NPCs')
    SCSch0NN<Chr>_Eye_highlightmain.png   4 left from the hamproductions GLBs, unused
  ppadv/<propId>/                 571 story props and sets: <propId>.glb (raw-data exports; a few
                                  folders still hold unreferenced hamproductions GLBs/textures),
                                  and the same five ASTC files as a costume (<propId>_astc.glb, _astc_lo,
                                  _astc_mip0, _astc_lo256, _astc_top256: export_astc.py) except for the
                                  4 sets with the venues' lightbake shaders
  ppadv-campus/<setId>/           the campus walk's copies of the 7 story courtyard and gate sets it lays on stage 38
                                  (139, 153, 154, 157; 164, 165, 166), all six files of each, without the pieces it never
                                  draws (scripts/make_campus_story_sets.py, a side quest on the beta only: its code and
                                  docs/campus.md "The story ground" are on beta-slice/campus-walk). 42 files, 1.2 GB raw;
                                  uploaded 2026-12-31 with the user's OK (#860's follow-up). A gate set loses 59% of its
                                  triangles; a spring day downloads 56.2 → 42.7 MB on a phone
  motions/mot_00_NNNNN.glb        2,533 body animations (scripts/export_motions.py)
  motion_thumbs/<motionId>.webp   the character viewer's motion thumbnails (2026-12-18): 12 frames a second of the
                                  motion (8 to 36) in one strip of 96×120 frames, rendered in the viewer
                                  (scripts/render_motion_thumbs.mjs), about 47 KB each, 2,522 files, 109 MB; index.json
                                  gives each one's [length (s), frames], which the list plays its loop with
  room_thumbs/<roomId>.webp       the character viewer's Room tiles (2026-12-20): each 3D room (03 for a With×MEETS
                                  room, 139_courtyard for a story set) from the front without the member, cropped to the
                                  room, 256 x 144 (scripts/render_room_thumbs.mjs), about 6 KB each, 93 files
  tears/3d_tears_<charId>/        11 tears prefabs ([涙生成], scripts/export_tears.py): <id>.glb (meshes, rig,
                                  toon materials), <id>.json (Animator controller, clips, particle systems),
                                  particle textures (.png)
  emotions/emotion_<name>.json    per-character EmotionData (scripts/export_emotions.py)
  metadata/motions.json           motion id -> Japanese description
  animations/<char>_expressions.json   old hand-made expression presets, no longer used
story/
  voice/vo_adv_<scriptId>_<seq4>_m<charId>_01[@<name>].webm   36,250 voice clips (Opus)
  backgrounds/story_bg_image_NNN.webp                         2D backgrounds (000 = none)
  backgrounds/thumbs/story_bg_image_NNN.webp                  256 x 144 picker tiles (scripts/make_background_thumbs.py)
  backgrounds/astc/story_bg_image_NNN.ktx2                    the same, the game's ASTC 6x6 blocks (export_backgrounds.py;
                                                              471, stored gzip-encoded like a live's chunks), loaded where
                                                              WebGL has ASTC and the connection isn't slow; a folder of
                                                              their own, so the WebPs' folder version stays put
  stills/<name>.webp                                          66 still pictures ([一枚絵口パク開始 <name>], scripts/export_stills.py)
  movies/<name>.mp4                                           the movie [動画表示 <name>] plays (1: the opening movie,
                                                              scripts/export_story_movies.py; H.264 720p + AAC, 26 MB)
  novel/KleeOne-SemiBold-novel.woff2                          the novel page's font (scripts/export_novel_font.py): the client's
                                                              Klee One SemiBold (OFL) cut to the novel texts' 1,620 characters,
                                                              0.77 MB; loaded only once a novel page shows (2026-12-16)
  reverb/<dsp>.flac                                           the bus snapshots' reverbs ([スナップショット設定]): CRI's own impulse
                                                              responses (scripts/capture_cri_reverb.py, src/engine/reverbImpulses.json),
                                                              16-bit FLAC, 48 kHz: reverb, i3dl2reverb, i3dl2reverb2_L/_R, 454 KB (2026-12-16)
  scene/skybox_reflection_<0-5>.png                           the story scene's generated skybox reflection (level9 in the APK;
                                                              scripts/export_story_reflection.py): 6 faces, 128², 16 KB; the 4 sets
                                                              with RS_LightBake_Ref reflect it (2026-12-16)
  activity_record/series/<seriesId>.webp, parts/<scriptId>.webp
                                  catalog artwork (scripts/build_story_index.py)
sound/effects/se_adv_<name>_NNNN.webm      SEs
bgm/bgm_adv_<mood>_NNNN.webm (+ older .mp3)  BGM; song BGMs are bgm_adv_<id>@<song>.webm
assets/charaicon/charamini_icon_face_sd_<charId>_01.webp      speaker icons
assets/official/member_<n>_face.webp  the official site's member close-ups (front page Members row: the 106th term)
```

Id formats (script ids `TTTEEEPP`, character ids, costume ids `3d_costume_1001<charId><variant>`)
are in `docs/game-data.md` under "Ids".

### Live viewer assets (`live/`)

```
live/
  fes-<yyyymmdd>[-2]/      20 Fes×LIVE concerts (-2 = second show that day)
  wm-<yyyymmdd>/           145 With×MEETS streams: 84 ALST (2025-05-29 on) and 61 MRS (2023-11 to 2025-05-19)
                           (withmeets_batch.py; -2 would be a second stream that day)
  idol-stage/              School Idol Stage, the card game (beta only, stage.html; docs/school-idol-stage.md): spine/ (531 dancers: .skel and
                           .atlas gzipped, .webp), dance/, bg/, fx/ (cut-ins), ui/, cards/ (with frame/ and chara/ for
                           the result's play report since 2026-12-26: 59 deck frames, 544 cut-outs, 23 MB; logo/, the 34
                           personal Live Grand Prix logos, 2.9 MB, 2026-12-27, docs/grand-prix.md), heart/,
                           sound/, menu/ (77 of the game's out-game pictures: mode buttons, tickets, hearts, pins, Daily cells,
                           the hearts' level digits, 1.4 MB, export_stage_menu.py) and map/ (the 60 Quest Live area maps, 9 MB, and maps.json, the stages'
                           places, export_stage_maps.py; both 2026-12-28), dream/ (Dream Live's 3 series pages, their 156 card pictures, banners and dream.json, 4.1 MB,
                           export_stage_dream.py, 2026-12-29). Under live/ because the signer already serves that prefix
  campus-hud/              the campus walk's minigame HUD (a side quest on the beta only: its code, make_campus_hud.py and
                           docs/campus.md "Minigames" are on beta-slice/campus-walk; 2026-12-30): 40 of the rhythm game's
                           HUD sprites from the APK's built-in data (score and combo digits, judgement words, ring gauges,
                           the clock icon, the rank hexagon, the RESULT letters, the speech bubble, the glossy key-cap
                           button) as lossless WebP, 205 KB, and hud.json (each one's size and nine-slice border). Under
                           live/ for the same reason. (The key-cap button isn't in the bucket's gacha/ui/, 2026-12-30.)
  campus-mirror/           the campus walk's places from its reference (a side quest on the beta only: its code and
                           docs/campus.md "Places" are on beta-slice/campus-walk; 2026-12-30, the user's OK, the port plan's D2):
                           hoo-knows' campus archive of 蓮を散歩, its `?seamless` preview's files, from the private backup
                           (~/.cache/hasu-campus/site-mirror-backup/site/preview/transitions/scene/). interiors/: its
                           manifest.json (57 KB), its 33 room GLBs (47.6 MB: KHR_mesh_quantization, WebP textures, unlit,
                           lightmaps in material extras) and shared/ (73 WebP textures several rooms share, 4.6 MB, which the
                           GLBs point at). campus/ (2026-12-31, the user's OK, #853): its outdoor scene as its viewer reads it,
                           index.json (693 KB) and the packs and pictures the walk's club building and dorm read (26 of its
                           289 files, 3.7 MB), the lake's for the minigames' fishing and rafting (21 more, 2.3 MB,
                           2026-12-31, the user's OK, #888), and the rest the walk's streamed campus reads (153 more, 23.2 MB,
                           2026-12-31, the user's OK, #857): 200 files, 168 of them read (32 are its festival's, which the
                           field stage draws from its own bgp/ file, #914). Not its other 89 (22.1 MB: its high quality's
                           picture sizes, its third part of grass, its ground's heights, its sky, its copies of the story's
                           sets), which the walk doesn't read. Under live/ for the same reason.
                           bgp/ (2026-12-31, the user's OK, #914): bgp.glb, the Bloom Garden Party field stage and
                           festival from the mirror's raw scene (hasu-campus's tools/make_bgp.py → Local/bgp.bin, converted by
                           scripts/make_campus_bgp.py: KHR_mesh_quantization, WebP pictures), 29.5 MB, 11.1 MB stored (Brotli).
                           plans/: the buildings' floor plans for the walk's Places map (2026-12-30, the user's OK): 4 lossless
                           WebPs (School 1F and 2F, Dormitory 1F and 2F, 3–10 KB each) and plans.json (each one's top and where
                           it lies), 37 KB in all, drawn from interiors/ by scripts/make_campus_plans.py (docs/campus.md on the
                           slice, "Places, the map").
  campus-day/              the campus walk's day pieces (a side quest on the beta only: its code, make_campus_day.py and
                           docs/campus.md "By day and through the year" are on beta-slice/campus-walk; 2026-12-30), copied
                           out of our exports as they are: sky.glb, the story's school yard set's sky dome (ppadv159,
                           0.06 MB), and sakura.glb, stage 33's two dense cherry sprays with their blossom material
                           (2.1 MB), instead of the 13 MB set and the 21 MB stage (the user, 2026-12-30). Under live/ for
                           the same reason.
  sifas-so1060/            a SIFAS MV danced by Hasu members (sifas_export.py, a side quest on the beta only;
                           uploaded 2026-12-19, nothing on main links to it): no venue, expressions or items
    index.json               members, costumes, timing, setlist cues, stage (alst_export.py)
    audio.m4a                the stream's audio, the viewer's clock
    motion/chunk_NNNN.bin    body motion        ┐
    sub/chunk_NNNN.bin       helper bones       ├ chunked so the viewer streams them
    lip/chunk_NNNN.bin       lip sync           ┘
    expressions.json, items.json (some lives also have moves.json, unread since the spin & walk cues went)
    Fes×LIVE only, when the venue's timeline bundles exist:
      renderers.json + renderers/ (lightmaps), dmx.json + dmx/ (per-timeline lighting, textures (the venues' texture files
      in renderers/, dmx/, screens/, effects/, crowd/ and stage-fx/ are lossless WebP since 2026-12-21, the same pixels 36% smaller,
      `scripts/webp_live_textures.py`; the PNGs before stay for older pages and JSON), the 3D noise textures `vlb_noise3d.bin` and
      `Laser3Dtex2510.bin`),
      camera/<timeline>.json (each song's own camera work, export_live_timeline_camera.py; listed in
      index.json timelineCameras; fes-20260330, fes-20251031, fes-20251228 since 2026-12-30)
      effects.json + effects/ (the timelines' particle effects and light patterns on the members:
      <timeline>.json and their .webp textures (lossless; .png before 2026-12-21, kept),
      export_live_effects.py; fes-20260330, fes-20251031, fes-20251228, fes-20250629)
      screens.json + screens/ (the video the timelines play on the venue's screens: clip windows, the screen
      meshes and materials, their textures; export_live_screens.py; fes-20251031, fes-20251228, fes-20260330,
      broadcast-timed fes-20250330, fes-20250629, and the play-offs fes-20250126 and fes-20250126-2, whose "venue" block is
      stage 30's own LED screens, off)
      timeline-props.json + timeline-props.glb (the timeline prefabs' own meshes and the venue objects stored
      inactive that timelines switch on: BGP's neon flowers and the hall's screen frame, 竜胆祭's mirror ball and its
      dots, with their windows and curves; export_live_timeline_props.py; fes-20260330, fes-20251031)
    camera.json (the switcher's cameras, alst_export.py): the With×MEETS, and fes-20260330
    audience.json + audience/<timeline>.json (the timelines' crowd tracks: body colour, penlight colours,
      animation triggers; export_live_audience.py --live): the lives with timeline bundles (fes-20241028-2,
      fes-20250629, fes-20251031, fes-20251228, fes-20260330); audience.json alone for the other crowd lives
      (fes-20240328, fes-20241028, fes-20250126, -2, fes-20250330, fes-20250430, fes-20250829). In audience.json:
      `penlights` (the live's own default list: the 103rd and 104th lives in the hall, fes-20240328, fes-20241028,
      fes-20241028-2, fes-20250330) and `derivedPenlight` (the clips of each timeline the dump lacks: one at its start, plus
      one-colour clips timed from the broadcast in fes-20240328's 抱きしめる花びら; those seven, plus fes-20241028-2 and
      fes-20250629; 73 timelines in all)
    With×MEETS only: props.json (room props, screen pictures)
    subs.json (machine-made Japanese + English subtitles, withmeets_subs.py; named by index.json subs):
      the With×MEETS, and fes-20260330 (Bloom Garden Party, since 2026-12-15)
    karaoke.json (Fes×LIVE song lyrics timed per mora, karaoke_align.py; named by index.json karaoke):
      all 20 Fes×LIVEs since 2026-12-16 (97 songs since 2026-12-22, about 8.2 MB raw)
  ui/symbol/icon_charasymbol_<id>.webp  the 11 members' 80×80 symbol icons (export_live_charasymbols.py,
      from the game's charasymbol bundle): the lyrics' singer marks and every member badge (`MemberBadge`)
  ui/chara/                the character viewer's game sprites (export_character_ui.py, 32 files, about 490 KB): the
                           member select cards image_chara_face_<id><term>.webp (the 105th term's 050 for 13, and
                           since 2026-12-17 the 102nd term's 040, which the viewer shows; their 050s stay unused),
                           the name plates learning_member_name_<id>.webp (11) and the unit logos
                           image_unit_logo_<unit>.webp (4), and DOLLCHESTRA's white logo from the gacha banners,
                           image_gacha_unit_logo_102.webp (the front page's Members row, 2026-12-18)
  costume/<costumeId>/     the second costume export (export_live_costume.py), unused since #121: the
                           viewer loads 3d/costume/; to be deleted (docs/followups.md)
  costume-thumb/<costumeId>.webp the cast editor's costume pictures, 300×400, rendered by the viewer
                                 (scripts/costume_thumbs_driver.js + costume_thumbs_receiver.py,
                                 headless: render_costume_thumbs.mjs); a
                                 folder of their own so adding them doesn't re-version 3d/costume/<id>/.
                                 Their MD5s are recorded in data_cache/costume_thumbs.json, which CI checks
                                 against this folder's version (check_costume_thumbs.mjs): after uploading
                                 any, record them again (docs/live-viewer.md, "Keeping thumbnails current")
  face/<costumeId>_face.json     face rig data (export_live_face.py)
  shadow/3d_texture_crossshadow.png the Fes×LIVE foot shadow's texture (export_live_shadow.py, from the client APK)
  cloth/<costumeId>_cloth.json   secondary physics parameters for all 467 costumes (export_live_cloth.py:
                                 203 UTJ SpringBone via UnityPy + 264 MagicaCloth 2 via BundleProbe batchmode,
                                 each MagicaCloth cloth with the game's proxy topology from ClothTopologyProbe,
                                 plus, read from the prefab with UnityPy (--extras-only refreshes just these):
                                 custom skinning bones, a non-prebuilt cloth's normal alignment, the prebuilt
                                 proxy's vertex rotations (bone) or normals (mesh), and the prefab's Unity
                                 RotationConstraints; the story reader reads them too)
  stage/3d_stage_NN.glb (+ _report.json)   venue models and With×MEETS rooms (export_live_stage.py)
  stage/probe-decode.json  how each venue's probe cubemaps decode (RGBM, double-LDR), for the GLBs exported before
                           their probes carried it (scripts/export_probe_decode.py; 2026-12-15, ~2 KB)
  stage-fx/3d_stage_NN.json + 3d_stage_NN/<texture>.webp   the venue scene's own particles, the ones that run from the
                           moment the venue loads (pale-light motes, clouds, snow, sakura, fountain splashes;
                           export_live_effects.py --venue; 17 of the 34 venues as of 2026-12-13; since
                           2026-12-15 also the ones stored inactive that timelines switch on, e.g. 3d_stage_38's
                           per-song snow). Their own
                           folder, so uploading them doesn't re-version stage/'s GLBs
  screen/<clip>.mp4        the venue screens' video clips (export_live_screens.py): 15 clips, H.264 1280 × 720,
                           297 MB as of 2026-12-15, shared between lives (BGP's EdelinieN names 竜胆祭's
                           Retrofuture clip); stream-copied with +faststart, so a browser starts before the file is down
  crowd/3d_stage_NN_audience.glb + .json + _*.webp   the venue's crowd (export_live_audience.py): the base
                           characters' rigs, LOD meshes and clips, the seats per area, the penlight meshes and
                           materials, the body atlas; the 8 concert venues (26, 30, 33, 35–39). Their own folder,
                           so uploading them doesn't re-version stage/'s GLBs
  crowd/3d_stage_NN_figures.glb + .json + _*.webp    the scene's own audience figures (export_live_audience.py
                           --figures, #818, uploaded 2026-12-30): 01, 02, 04, 18, 19, 21, 22, 23, 25, 1.2 MB in all
  ui/<sprite>.png          the game's live-screen UI sprites the viewer reuses (the camera menu's ic_dynamic,
                           ic_arena, ic_sky, ic_focus, ic_view, ic_close, ic_not_allowed, sellect), from the APK's built-in
                           data (data.unity3d resources.assets); 8 files, ~6 KB
    home/                  the front page (src/Home.tsx): image_home_wallpaper_default.webp (the game's default
                           wallpaper, 1600 px) and its easter egg, Project SEKAI's stamp0488 (sekai_stamp0488.webp). Also
                           the game home menu's launcher_1_0.webp / launcher_2_0.webp (on the beta, MENU's buttons
                           into the lives and the story; in the page until 2026-12-22) and its footer button's ui_footer_menubtn_line.png (196
                           bytes, the beta's MENU button); ~330 KB. The beta's navigation (src/home/HomeNav.tsx,
                           scripts/export_home_tabs_ui.py, 2026-12-20): the five tab icons
                           tab_icon_{lives,story,characters,gacha,sekai}.png and the screens' title bar ui_common_title_bg.png (the
                           Story row's heading); 6 files, ~14 KB. The beta's home menu (uploaded 2026-12-20 with the user's OK):
                           the badges ui_homemenu_batch_feslive.png (8,007
                           bytes) and ui_homemenu_batch_withmeets.png (10,585), and the Icons grid's icons
                           ui_homemenu_missionicon.png (12,638), _presenticon (5,514), _shopicon (5,515), _collection
                           (4,727), _circleicon (8,063), _announceicon (4,762), _friendicon (7,359), _itemicon_mini
                           (1,274), _soundsettingicon_mini (1,740), _settingicon_mini (2,564) and _etcicon_mini (973);
                           13 files, 73,721 bytes; and the menu window ui_homemenu_contentwindow_kado60.png (6,206; light mode's
                           window, the dark one is the page's panel). The beta menu's game widget (uploaded 2026-12-27
                           with the user's OK, #708; `export_home_tabs_ui.py --launchers`, from the asset bundles):
                           launcher_4_0.webp (School Idol Stage, 35,550 bytes) and launcher_5_0.webp (School Idol
                           Show, 32,610). (The exporter writes
                           ui_footer_menubtn_line.png as RGBA, 187 bytes with the same pixels: keep the bucket's.)
    face/icon_face_<id>_01.webp  the members' normal face icons the camera dial's idol list shows
                           (the icon_face_* atlas bundle, each sprite on its full 256 px canvas), plus
                           icon_face_<id>_01_{64,96,128,192}.webp: Lanczos-shrunk copies for the dial's
                           srcset; 11 members, 55 files, ~700 KB
  stage/3d_stage_02_timed.json, _timed.glb, _timed_<texture>.webp
                                            stage 02's fountain clocks (and their particle texture) and
                                            Shinkansen, run on the index.json dateTime
                                            (export_live_timed.py, live_datetime.py)
  prop/<3d_prop_NNN>/<3d_prop_NNN>.glb      With×MEETS room props (export_costume.py)
  recon/<name>.glb                          room dressing rebuilt from the archive video, in no dump (recon_ema.py;
                                            src/live/venueDressing.ts): recon_ema_clubroom.glb, 2026-12-24
  tv/<name>.webp                            whiteboard / TV pictures recovered from the videos
  cover/<name>.webp                         the streams' full-screen stills, recovered from the videos
                                            (both: scripts/withmeets_tv_images.py)
  item/<itemId>/<itemId>.glb, item/items.json   hand items (43)
  icons/icon_charasymbol_<charId>.png           member symbols, cast editor (9012 Maika and 9013 Aoi: made from the
                                                official site's member icons, for the cast editor)
  thumbnails/<uuid>.webp                        archive thumbnails
  clips/<id>.mp4 + <id>.webp                    the front page's clips: 4–7 s of the viewer, silent H.264 (960×540,
                                                or 540×960 for an upright With×MEETS) and its first frame: the 12
                                                hand-picked moments (render_home_clips.mjs; docs/live-viewer.md,
                                                "Front page clips"). Also 128 unused wm-*-line / wm-*-room clips from
                                                a dropped try on 2026-12-17 (about 20 MB), kept at the user's word
  clips/viewer-demo.mp4 + viewer-demo.webp      uploaded 2026-12-20 with the user's OK (1,596,645 + 67,248 bytes):
                                                the beta front page's 3D Viewer demo, a screen recording of the
                                                character viewer, silent H.264 960×540, and its finished scene as the
                                                poster (render_viewer_demo.mjs; docs/ui.md, "Tabs"). Its link timeline
                                                ships with the site (public/data/home_viewer_demo.json)
  jacket/<JacketId>.webp                        the game's song jackets (image_music_thumbnail_<JacketId>, 288 px,
                                                WebP q85, about 24 KB each): the 78 the Fes×LIVE setlists use, for
                                                the front page's phone setlist sheet (export_song_jackets.py, which
                                                also writes public/data/song_jackets.json; docs/ui.md, "The whole
                                                width"). Uploaded 2026-12-22 with the user's OK
  charts/                                       decoded rhythm-game charts (`scripts/decode_charts.py`, `scripts/align_charts.py`;
                                                uploaded 2026-12-22, 619 gzipped JSON files, 66.9 MiB raw / 7.7 MiB stored):
                                                `index.json` (154 songs + system preview), `alignments.json` (all 74 chart-matched
                                                Fes×LIVE performances across 20 concerts aligned to `audio.m4a`; re-uploaded 2026-12-23 with the
                                                splices to 20 ms, the user's OK), and
                                                `rhythmgame_chart_<musicId>_<01..04>.json` (616 song charts + `system_preview`)
  effect_forms.json
```

The viewer URL is `live.html?live=<folder>` (e.g. `live=fes-20251031`). Costumes live once in
`3d/costume/` (the story reader's) rather than per live, so a new live only needs its own folder plus
any costumes not already there. Where WebGL has `WEBGL_compressed_texture_astc` (iPhones, Android,
Apple Silicon Macs) both viewers load `<costumeId>_astc.glb` (~22 MB of GPU textures instead of
100-200 MB decoded) and fall back to `<costumeId>.glb` on a 404; `?astc=0` forces the plain one
(astcSupport.ts). Of the ASTC model they load `<costumeId>_astc_lo.glb` first (its textures from mip level 1, about
40% of the download) and put level 0 back from `<costumeId>_astc_mip0.glb` afterwards (deferredMip0.ts): the story
reader for a line's members once its stage is in, the choreo viewer once no costume is loading (members on stage
first); a 404 falls back to `_astc.glb`. On a slow connection (under 2 MB/s measured from the page's own downloads, or
data saver / 2g / 3g where the browser says so; `src/engine/slowLink.ts`) they load `<costumeId>_astc_lo256.glb`
instead (textures cut to 256 px, about 31% of the download under Brotli) and its left-out levels from
`<costumeId>_astc_top256.glb`; a copy the site kept (`assetCache.ts`) wins over the connection's pick, and a 404 falls
back to `_astc_lo.glb`. Either pair adds up to `_astc.glb`, so a visitor downloads a costume's bytes once; the bucket
holds both pairs (about 1.7 GB more as Brotli for the 475 ASTC costumes). A freed costume (a part change, a costume
unloaded while seeking) aborts its top levels' download. `export_costume.py` writes the `_astc.glb` and both splits
next to each costume it exports (`--no-astc` skips them and removes older ones), so upload all six files; for a `.glb` exported some other way, run
`export_astc.py <costumeId> --src <dir with <id>/<id>.glb>` (it writes the split too).
The cast editor (pick any costume or character for a member) lists costumes from the committed
`public/data/live_costumes.json` (`scripts/build_live_costume_catalog.py`, which reads which costumes
have an avatar, a face and a thumbnail here): re-run it after exporting costumes or rendering thumbnails.
Bloom Garden Party (`fes-20260330`) has extra files from older work
(`lighting/`, `beats.json`, `keyposes.json`); keep them (see `docs/live-viewer.md`, "BGP extras").

### Project Sekai models (`pjsk/`)

`pjsk/models.json` (the model list) and `pjsk/3d/model/<NN><name>/` (e.g. `01ichika/`), for the
reader's Project SEKAI cast swap (docs/pjsk-cast-swap.md). Public since
2026-12-13; it was dev-key only before. Each model folder has `<id>.glb` and, since 2026-12-15, `<id>_avatar.json`
(its Unity-built humanoid Avatar, `scripts/export_pjsk_avatars.py`), which the live viewer's stand-ins solve the stream
on. Upload a single file with `upload_assets_gcs.sh pjsk/3d/model/<NN><name>/<file>` rather than the whole
`pjsk/3d/model`, which re-uploads every GLB and JSON (JSON's gzip timestamps: new versions, re-downloads).

`pjsk/thumb/<id>.webp` (26 WebPs, 300×400, about 200 KB, 2026-12-31): the costume picker's Project SEKAI tiles, a
picture of each model standing in Kaho's slot in the choreo viewer, rendered by `scripts/render_pjsk_thumbs.mjs` as the Hasu
costumes' `live/costume-thumb/` are (docs/live-viewer.md, "Thumbnails"), with their camera, so a model is the Hasu members'
size; the five whose heads would reach the top (Akito, Toya, Tsukasa, Rui, KAITO, 1.72–1.80 m) are framed from just far
enough back to clear it by 10 px. (The first upload, #893 on 2026-12-31, version `b7920cba`, framed all 26 from 5% further back; this framing is #907,
`0ae111a5`.) In the main table (`src/assetVersions.ts`), not the
MV player's. A model exported later has none until it's rendered (its tile keeps the plain card).

`pjsk/ui/` (45 WebPs, about 300 KB, 2026-12-21) holds the icons of the front page's Project SEKAI view (the song list the stamp opens, since 2026-12-27 on the site): `chr_ts_<1-26>_g2.webp`,
the game's round character icons, `unit_<unit>.webp`, its square unit icons, and from 2026-12-21 `tab_<unit>_<on|off>.webp`
(the music select's unit tabs) and `jacket_empty.webp` (its empty jacket), cut from the app's CommonAtlas. They are built into the app rather
than on the CDN, so `scripts/export_pjsk_ui_icons.py` reads them from the app's asset pack (docs/pjsk-mv.md).

`pjsk/mv/<id>/items/` (72 MVs: 63 on 2026-12-20, then 9 of the JP-only ones; about 6 MB each before gzip): an MV's props in the stage's format
(`stage.json` + `stage.glb` + `tex/`, `scripts/export_pjsk_mv_items.py`); MVs without props have none.

`pjsk/jacket/<music id>.webp` (187 WebPs, about 3 MB, exported 2026-12-20 (the 17 JP-only songs' from the JP CDN) by `scripts/export_pjsk_jackets.py` from the EN
CDN's `music/jacket/` bundles, 256 px): the song jackets of the Project SEKAI MVs, for the MV player's Up next card.

### Gacha simulator (`gacha/`)

The gacha simulator's files (#156, docs/gacha.md), uploaded 2026-12-18 with `upload_assets_gcs.sh gacha` and served
since `gacha/` joined `ALLOWED_PREFIXES` (signer revision `hasu-asset-signer-00012-bqn`, deployed 2026-12-19). Exported from the game's data by `scripts/export_gacha_art.py`,
`export_gacha_ui.py`, `export_gacha_anim.py`, `export_gacha_movies.py` and `export_gacha_sound.py`:

| Folder | What | Size |
| --- | --- | ---: |
| `banner/`, `top/`, `pack/<id>/`, `pop/` | each banner's carousel image, still top screen, pack sprites (with `pack.json`) and pops | 133 MB |
| `top-movie/` | the 151 banners' top movies (H.264, CRF 30, 720 wide) | 910 MB |
| `top-movie-sm/`, `ur-get-sm/` | the phones' copies of the top and UR get movies (540 wide, CRF 34; `export_gacha_movies.py --variant small`, `src/gacha/movieVariant.ts`), uploaded 2026-12-20 with the user's OK | 734 MB |
| `ticket/banner/`, `ticket/top/` | the select tickets' entries on the gacha screen: their banners (`image_selectticket_banner_<id:D7>`, 53, 0.6 MB) and the top stills (`image_selectticket_top_<id:D7>`, 52, 14 MB; ticket 4030013's top movie is in `top-movie/` and `top-movie-sm/`, 6.2 / 2.7 MB) — `export_gacha_art.py --set ticket`, `export_gacha_movies.py --set top`; exported 2026-12-21, uploaded 2026-12-21 with the user's OK | 23.5 MB |
| `card/`, `card-full/`, `card-face/`, `frame/` | cards' middle-vertical and full art, the pull's card faces (`card-face/<card id>.webp`: the part of an R or SR card's full art the card shape shows, at the game's resolution, 193 files, 21.0 MB, uploaded 2026-12-21 with the user's OK; `export_gacha_art.py --set face`), and the rarity frames; `card/<series>_after.webp` (549, after training, for the card list; uploaded 2026-12-19 with the user's OK, 48 MB) | 232 MB |
| `ur-get/`, `ur-home/` | UR / LR / BR get movies (`<series>_in` / `_loop`) and home movies | 904 MB |
| `anim/`, `anim-art/` | the pull animation's scene, particles and textures, and its run-time sprites | 36 MB |
| `launcher/` | the home menu's gacha button pictures (`launcher_<id>`, 942 × 278), uploaded 2026-12-19 | 8 MB |
| `item/`, `skill/` | the gift bonus's item icons, frames and rank badges; the result cards' AP digits (CardView's corner), uploaded 2026-12-19 (its skill icons, 519 with the select tickets' 87 below, about 4.4 MB of these two rows' sizes, were removed 2026-12-26 with the user's OK: the corner draws `icon/skill/`); the pull-count prizes' 77 item icons (0.76 MB, uploaded 2026-12-20 with the user's OK); the result's sheets, `skill/ap_<mood>.webp` (3, 11 KB) and `item/gift_sheet.webp` (71 KB), uploaded 2026-12-21 with the user's OK | 5.4 MB |
| `shop/3001.webp`, `shop/tab_3001.webp`, `shop/tab_7001.webp`, `item/3007001.webp`, 11 `ui/` sprites (`ui_shop_*`, `ui_common_obi_pink_h50` / `_gray_h48`, `ui_common_btn_170x100_positive` / `100x100_white` / `plus` / `minus`, `ui_profile_btn_detail`, `ui_common_icon_attention`, `ui_sukusute_icon_onpu_white`) and their `ui/ui.json` entries | the petal coin exchange (docs/gacha.md "Petal coin exchange"): the shop's banner, the shop list's two pictures, the petal coin's icon, the exchange's and confirm's sprites; uploaded 2026-12-21 with the user's OK | 0.04 MB |
| `item/3003*.webp`, `shop/7001.webp`, `ui/ui_common_btn_160x70_positive.webp`, 87 `skill/`, 174 `voice/`, `sound.json` | the select tickets (docs/gacha.md "Select tickets"): 52 ticket icons (3003028 came with the prizes), the exchange's banner and button, and the 87 cards no gacha had: skill icons (removed 2026-12-26, as above), gacha voices (and `sound.json` with their durations); uploaded 2026-12-20 with the user's OK | 27.8 MB |
| `icon/face/` (11) | the game's member icons' faces (`icon_face_sd_<chara>_01`, `export_card_icons.py`; docs/card-viewer.md "Member icons"); uploaded 2026-12-21 with the user's OK | 0.2 MB |
| `bg/top_background_1.webp` | the collection's background, the Training scene's DeckEditBackground (`top_background_000000001`, `export_gacha_art.py --set bg`; docs/card-viewer.md "Background"); uploaded 2026-12-21 with the user's OK | 0.03 MB |
| `ui/` | the gacha screens' sprites (`ui.json`: their 9-slice borders); `result_anim.json`, the result screen's Animator clips (`export_gacha_result_anim.py`, 134.5 KB, uploaded 2026-12-20 with the user's OK); the menu's and the exchange's close sprites (`ui_homemenu_*`, `ui_footer_*`, `ui_profile_btn_close`: 11, 19 KB, uploaded 2026-12-21 with the user's OK); the collection's 14 `ui_sukusute_*` sprites (52 KB, uploaded 2026-12-21; their border rows reached the bucket's `ui.json` with the petal exchange's upload the same day); the limit breaks' notes and the collection cell's mark (`ui_sukusute_icon_onpu`, `_onpu_gray`, `_icon_limitbreak`: 3, 15 KB, uploaded 2026-12-25 with the user's OK, #381) | 1.1 MB |
| `sound/`, `voice/`, `sound.json` | the gacha BGMs and SEs, each card's two gacha voices, their durations; the home screen's eight BGMs the select-ticket exchange plays (`bgm_home_<id>`, 9.7 MB, uploaded 2026-12-21 with the user's OK) | 78 MB |

The 28 rarity frames in `gacha/frame/` come from the game's `image_card_frame_small_<rarity>_<style>` sprites.
`export_gacha_art.py --set frame` reads both the gacha pool and full card catalogs. The five frames used only by 26 DR cards
and mSR 1953401 were added on 2026-12-24 (#512).

The card pages (#156, docs/card-viewer.md) add four folders, exported and uploaded 2026-12-19 (`upload_assets_gcs.sh`, run by the user):

| Folder | What | Size |
| --- | --- | ---: |
| `icon/` | `skill/<SkillIcon>` (every skill icon, 1,872: each sprite's whole 320 × 320 rect as 144 px, WebP q90; the one copy the card pages, the gacha's card corner and School Idol Stage draw, 2026-12-26, versioned in the shared table), `style/`, `mood/`, `member/` (lossless) — `scripts/export_card_icons.py` | 13.4 MB |
| `card-voice/` | every card voice line but the gacha's two (`<series>/<cue>.webm`, Opus 48 kb/s since 2026-12-19 evening (24 before), 538 banks: 3,377 files, the 4,225 cues less the gacha lines already in `voice/`) and `voices.json` — `scripts/export_card_voices.py` | ~475 MB |
| `ur-training/` | the training movies, `<series>_in` / `_loop` (354 cards, H.264 CRF 30, 720 wide) — `export_gacha_movies.py --set urtraining` | 787 MB |
| `og/` | each card's link-preview picture (`<series>.jpg`, 1200 × 630; 830 × 1280 for the 17 BR / mBR cards, 2026-12-19), the one prefix served to any origin (`PUBLIC_PREFIXES`, below) — `scripts/export_card_og.py` | 67 MB |

`og/banner/` (each banner's link-preview picture, `<id>.jpg`, 1200 × 630, or 830 × 1280 for the 26 with one BR card; 215, 32 MB; `scripts/export_gacha_og.py`,
docs/gacha.md "Shared links") was uploaded 2026-12-19 (`upload_assets_gcs.sh gacha/og/banner`, the user's OK). It sits
under the card pages' `og/`, which the signer serves to any origin (`PUBLIC_PREFIXES`).

### The campus walk's web build (`campus-web/`)

The campus walk's Unity version (coolguy5530/hasu-campus, Unity 2022.3.62f2) built for WebGL, uploaded 2026-12-27 by a
hasu-campus session with the user's OK, in the layout of Unity's output folder: `index.html` and `TemplateData/` (Unity's
own page, unused here), `Build/CampusWeb.{loader.js,data.unityweb,framework.js.unityweb,wasm.unityweb}` (Brotli inside,
decompressed by the loader: no `Content-Encoding` needed), and `StreamingAssets/` (2.9 GB): `files.json`, `project/` (the
walk's manifest and data), `hasu-web-reader/` (the store's pieces the walk reads) and `bundles/` (10,078 of **the game's
own Android asset bundles**, re-marked for WebGL). Everything else the site serves is our exporters' output; this is the
first prefix that serves the game's raw bundles. Built and uploaded from hasu-campus (its README, "The web build"), not
from here, and not kept in `public/assets/`. The beta's `campus-full.html` plays it (docs/campus.md on its slice).

- **One folder per build** (since 2026-12-28, hasu-campus #151): each build goes to its own `campus-web/<build id>/`, in
  the layout above (the unchanged files copied inside the bucket), never into the folder the beta plays: an in-place
  upload had the CDN mix two builds until the redeploy, and the beta crashed (2026-12-28). A build's folder is never
  written again once it's up. 2026-12-29: the beta plays `campus-web/2516986dd42f/` (hasu-campus `fa512c5`, 3.46 GB, with
  the concerts); the first build at the folder's top (`Build/`, `StreamingAssets/`, `TemplateData/`, `index.html`) was
  removed once the beta played it, and `5020cc26c884/` (3.46 GB, another hasu-campus checkout's upload of the same hour,
  never played) once the beta followed the pointer (2026-12-29, the user's OK).
- **The pointer** (since 2026-12-29, hasu-campus #165): `campus-web/current.json` (`Cache-Control: no-store`,
  `application/json`), `{ "folder": "campus-web/2516986dd42f/", "build": "2516986dd42f", "at": … }`, names the build the
  beta plays, and the page (`POINTER` in the beta's `src/campus/full/main.ts`) reads it before the player loads. hasu-campus's
  `web_sync.mjs --upload` rewrites it only after a new folder passes its check through the CDN, and only if nothing moved
  it meanwhile; `--point <build id>` rolls back to an older folder. So **a campus release needs nothing from
  hasu-web-reader**: no constant, no regenerated versions, no beta deploy. `web_sync.mjs` takes the `const POINTER =
  "campus-web/current.json";` declaration on `beta` as the sign that the page follows the pointer, reads the pointer for
  the folder the beta plays, and never uploads into that one. The page fetches it **through the signer**, not the CDN,
  whose `FORCE_CACHE_ALL` keeps everything a week whatever its `Cache-Control`: unversioned, the signer 302s to a short
  GCS link (its own 302 has `max-age=900`, which the page's `cache: "no-store"` skips), so the object's `no-store` holds.
  Since `SIGNING_MODE=r2` (2026-12-30) the 302 goes to `assets.hasu-archive.com/campus-web/current.json`, which a Cache
  Rule keeps out of Cloudflare's cache ("Cloudflare R2" below, "The campus pointer").
  `build` must be 12 hex digits and `folder` `campus-web/<build>/`; a pointer that can't be read stops the page with
  "Couldn't load the campus" (as an unreachable signer does) and no fallback folder, which would need keeping in step.
  Checked 2026-12-29 with the beta's `Origin`: signer 302 → GCS 200, both `Access-Control-Allow-Origin: *`; beta
  `8e76f4d5` deployed with it. Never remove `current.json` or the folder it names. An older folder is still read by tabs
  opened before the pointer moved (the player fetches each place's bundles as it's walked to) and is `--point`'s way back,
  so remove one only once neither matters.
- **Uploaded on its own, pointed by the user** (since 2026-12-29, hasu-campus #188). A launchd agent on the Mac
  (hasu-campus `tools/web_sync_auto.mjs`) builds, checks and uploads the newest hasu-campus main, at most every 3 hours,
  into a new folder. It doesn't move the pointer: the user OKs each build onto the beta (`web_sync.mjs --point <build
  id>`). After each upload it removes old folders itself (`--remove-old`). It keeps the newest 3 whole builds, the folder
  the pointer names and the one it named before (`previous` in `current.json`, the rollback). So a hasu-web-reader
  session doesn't remove `campus-web/` folders any more.
- **Signed by prefix.** At start the player fetches `files.json` and about 1,631 small files (99.5 MB, 2026-12-29), then
  bundles per place, all under its `streamingAssetsUrl`; it appends the page's `window.hasuAssetQuery` to each of those
  URLs. The page sets that to `v=<build id>&<the campus-web/ prefix signature>` from `GET /sign-prefixes` and points the
  player at `<cdn>/<folder>StreamingAssets`, so every file is one direct CDN request ("Prefix signatures" below). The
  signature is the signer's one for `campus-web/`, which covers every build folder: there's none keyed by the build's
  folder, and the page looking one up that way would send every file through the signer. With prefix
  signing off (the rollback) the page points the player at the signer instead: a round trip per file, about 1,664
  redirects for a start, and the build's 11,760 files can fill half of the signer's 20,000-entry link cache.
- **The build's id is the version** (since 2026-12-29): the player adds the same query to every URL, so a version per
  directory couldn't be used, and a build's folder never changes, so its id versions every file in it (`v=<build>`).
  `campus-web/` is in none of the `update_asset_versions.py` tables. A new build leaves the cached files of the one the
  beta plays alone. From 2026-12-27 to 2026-12-29 the whole prefix had one version (`WHOLE_FOLDERS`, `"campus-web"` in
  `src/assetVersionsBeta.ts`), so any upload refetched the build the beta played (#733).
- **The concerts come from `live/`** (since 2026-12-29, hasu-campus #142): the player asks the page for each concert
  file's URL through `window.hasuAssetUrl(path)` (`index.json`, the motion/lip chunks, `audio.m4a`,
  `live/screen/<clip>.mp4`), and the page answers with a direct CDN link on the `live/` prefix signature and the
  directory's version from `src/assetVersions.ts`, `index.json` included (the site's `assetUrl` keeps it on the signer to
  count live-viewer opens; the walk lists all twenty concerts each visit). Nothing for the concerts is in `campus-web/`.
  Checked 2026-12-29 against beta `05ad9b2f`'s page in headless Chrome (hasu-campus's `livecheck=1`): The Buds, both halls
  and the dome played, clock within 0.3 ms of the audio; 7,115 requests to `campus-web/2516986dd42f/` and 159 to `live/`,
  all direct, signed and versioned; the signer saw only `/sign-prefixes`. In an earlier run, four bundles there came back
  403 from the CDN and gave 200 with the same signature a minute later (not seen again).
- **No `Cache-Control` on the build's files** (uploaded by hasu-campus, not `upload_assets_gcs.sh`; only `current.json`
  has one, `no-store`): the CDN's `FORCE_CACHE_ALL`
  gives browsers its 7-day client TTL anyway, but a link to GCS itself (`SIGNING_MODE=gcs`, or unversioned) isn't cached.
- **Live since signer revision `hasu-asset-signer-00022-5sr`** (2026-12-27, deployed from `main` 5dafa120): checked that
  day, a `campus-web/` file with its prefix signature → 200 from the CDN (`Access-Control-Allow-Origin: *`,
  `Cache-Control: public,max-age=604800`); unsigned, or with the `3d/` signature → 403. The beta's page then loaded the
  walk in headless Chrome with all of its 239 requests direct to the CDN (docs/campus.md on its slice).
- **Exposure.** Its prefix signature opens every build folder in it (3.5 GB on 2026-12-29), the game's bundles included, to whoever forges an allowed `Origin`
  for a week (as every served prefix is: "Prefix signatures", "Exposure"). Taking `campus-web/` off `ALLOWED_PREFIXES`
  and redeploying the signer stops new links; links already handed out work until they expire.

### Source material (not served)

```
dump/                    the community dumps of the game's asset server
  llll-assets-{ios,android,raw,feslive,news,with_meets,with_station}.7z (+ .sha256)
  story_main_txt.zip     decoded story scripts
  README.md              the dump's own description of the layout
archive/                 the stream archive, in the game server's layout
  hls/<streamUuid>/<date>T<time>/hls/…   403 streams: byte-range fMP4 HLS video, best video
                                         and audio rendition only
  alst/<yyyymmddHHMMSS>-<uuid>/          71 live-motion recordings: <id>.m3u8, <id>.md and
                                         <id>_segmentNNNNN.ts (the ALST packets alst_export.py decodes)
tools/
  backups/               copies of files taken before overwriting them in place
                         (named <path>-<date>-before-<change>)
  archive-mover-logs/    logs of the archive copy (copy.log, done.txt)
  il2cpp-dump-android-5.0.1/   the older client dump
docs/media/              old copy of docs media; the live copy is gs://hasu-archive-docs
```

`dump/` is where the raw game data comes from: download a `.7z`, extract it under
`data-inspect/`, and run the exporters on it. The `.7z` files are Coldline (`story_main_txt.zip` is Standard):
reading one costs $0.02/GB (the 8 GB android dump: about $0.16), and replacing or deleting one within 90 days of its
upload bills the rest of those 90 days. Download a dump once into `data-inspect/` and reuse it; upload a new one with
`--storage-class=COLDLINE`. `archive/` is the input for the live exports
(`alst/` → `live/<folder>/` motion via `alst_export.py`, `hls/` audio → `audio.m4a`). Before
overwriting a served file by hand, copy the old one to `tools/backups/` the same way.

## Access

Everything in the bucket is private. You need a Google account with a role on project
`hasu-archive`:

- **Project owners/editors** (the project owner's Google account) can read and
  write every object (legacy bucket/object owner bindings).
- **Project viewers** can read.
- `hasu-asset-signer@hasu-archive.iam.gserviceaccount.com`: `roles/storage.objectViewer`
  on the bucket (read only), `roles/iam.serviceAccountTokenCreator` on itself (to sign), and
  secret accessor on `hasu-dev-access-key` and `hasu-cdn-signing-key`.
- `service-396219585185@cloud-cdn-fill.iam.gserviceaccount.com` (owned by Cloud CDN, not listed
  among the project's service accounts): `roles/storage.objectViewer` on the bucket since 2026-12-17,
  so the CDN can fill its cache for signed requests.

Setup on a new machine:

```sh
gcloud auth login                       # account with a role on the project
gcloud config set project hasu-archive
gcloud storage ls gs://hasu-archive-assets/   # should list 3d/, assets/, …
```

Plain `https://storage.googleapis.com/hasu-archive-assets/…` URLs return **403** (the old bucket's too, since
2026-11-25, when its `allUsers` reader binding was removed). Use `gcloud`, or the signer from an
allowed origin.

## Downloading

**For local dev, per story part** (the usual case):

```sh
npm run cache-assets -- 10300101 10300102     # scripts/cache_episode_assets.py
```

It parses the story scripts, works out every costume (with its `live/cloth/` physics), prop, motion, background, icon, voice, SE,
BGM and emotion file they need, and downloads the missing ones into `public/assets/` with
`gcloud storage cp` (thread pool). Env overrides: `HASU_ASSET_BUCKET` (default
`gs://hasu-archive-assets`), `HASU_ASSET_BASE_URL` (download over HTTP instead of gcloud;
only useful for a public mirror now).

**Anything else**, mirror the path directly:

```sh
gcloud storage cp -r gs://hasu-archive-assets/live/fes-20251031 public/assets/live/
gcloud storage cp gs://hasu-archive-assets/dump/llll-assets-ios.7z data-inspect/
```

GLBs are uploaded with `Content-Encoding: br` (Brotli, since 2026-12-18, #196; every `3d/costume` GLB since
2026-12-19, uploaded from the owner's Terminal with the split files: 1,900 files, 4.69 GB; `3d/motions` (2,533, 0.95 →
0.38 GB) and the venues `live/stage` (35, 0.54 → 0.35 GB with their textures as lossless WebP) since 2026-12-21, both
checked against the store first by the CRC-32 and length in each gzip object's last 8 bytes; other folders' GLBs switch
as they're next uploaded, so the bucket holds both), and JSON and a live's motion, lip and sub-bone `.bin` chunks with
`Content-Encoding: gzip` (the chunks since 2026-12-20, #302: all 16,902 re-uploaded by `scripts/gzip_live_chunks.py`, 15.56 GB
raw, 6.74 GB stored; gzip -9 is
0.41 of a chunk and Brotli 11 0.31, but gzip keeps `gcloud storage cp` handing the
Python tools plain chunks). The MV player's `.bin` data (`pjsk/mv/<id>/{motion,face,camera,stage,penlight}/`) is stored the same way since
2026-12-21: 3,925 files, 1.26 → 0.78 GB (gzip -9 keeps 0.63 of it). Chunks are gzipped the same way every time (`glb_brotli.py gzip_chunk`: level 9, no timestamp
or name), so the bucket's MD5 of a chunk is the MD5 of `gzip_chunk` of the store's file, not of the file itself: check a
live's chunks in the store against the bucket with `uv run scripts/check_store.py live/<id>` (below), not with
`gcloud storage ls -L` MD5s, and don't `gcloud storage rsync` chunk
folders down (it can't match them and downloads them all again; `cp` the files you need). Browsers decompress all of it. `gcloud storage cp` decompresses
only gzip: a GLB comes down as Brotli bytes, so run `uv run scripts/glb_brotli.py decode <files>` on it
(`cache_episode_assets.py` does). The costumes were checked before the switch on GCS, the CDN, Chrome and iPhone Safari
(iOS 27 simulator): a Brotli test object came back with `Content-Encoding: br` and decoded to the exact GLB on all of
them.

### Is the local store current?

```sh
uv run scripts/check_store.py live/fes-20251031 live/fes-20251228   # any paths in the bucket
uv run scripts/check_store.py live/fes-20251228 --fix               # then download what's stale or missing
```

The store keeps every file plain while the bucket holds most of them encoded, so `gcloud storage ls -L` MD5s only match
for objects stored as-is. `check_store.py` (2026-12-21) lists each prefix once (JSON API) and compares every object
without downloading it:

| Object | Compared by | Cost |
|---|---|---|
| stored as-is (webp, png, m4a, …) | MD5 | none |
| gzip-encoded (JSON, chunks, MV data, older GLBs) | the CRC-32 and length in its last 8 bytes (ranged read) against the store file's | 8 bytes each, 16 in parallel on kept-alive connections |
| Brotli-encoded (GLBs) | the store file Brotli-compressed as `glb_brotli.py` uploads it (quality 11, 16 MB window), MD5 | CPU: ~1 MB/s per core, 4 at once; files over `--recompress-under` (64 MB) are "unverified" |

The bucket records nothing else per object (no custom metadata). Brotli output is the same for the same input, and it
reproduced the bucket's MD5 for every motion and venue GLB tried (`3d/motions`, `live/stage/3d_stage_01.glb`, 25 MB in
30 s). One that doesn't match comes out "unverified" (stale, or another Brotli build); `--download-br-under <MB>` downloads
those up to that size and compares the content. Each object is reported same / stale / missing / unverified / error,
plus local-only (in the store, not the bucket) and encoded (the store holds the bucket's gzip or Brotli bytes instead of the
plain file). It exits 0 only when every object is the same (local-only files don't count) or `--fix` made it so. Checking a
whole GLB folder costs CPU, not egress (`3d/costume`, 4.7 GB, would be over an hour of 4 cores): `--recompress-under 0`
skips the Brotli step and reports those as unverified. Measured 2026-12-21: 2,223 objects (eight lives) in 12.5 s; a new
connection per read took 53 s for 1,279. Re-gzipping isn't a way round: chunks do reproduce with `gzip_chunk`, but JSON
went up through gcloud's `--gzip-local`, whose header has a timestamp.

`--fix` downloads the stale and missing objects into the store, decoded, each checked against its listed MD5, and decodes
the encoded ones in place. It prints
the total first, and over `--max-download-gb` (1) or when it can't write the store (sessions get EPERM on the main
checkout), it downloads nothing and writes `~/.cache/hasu-web-reader/check_store/fix.sh` instead: a `gcloud storage cp`
per folder, `glb_brotli.py decode` for the GLBs and `gzip -dc` for other encoded files, for the owner's Terminal. `--store <dir>` checks another copy (a
scratch clone, for testing).

## Uploading

The bucket is the source of truth for exported assets. Export into `public/assets/`, then:

```sh
scripts/upload_assets_gcs.sh 3d/costume/3d_costume_1001103101   # any path under public/assets/
scripts/upload_assets_gcs.sh live/fes-20251228
scripts/update_store_manifest.sh
# then commit data_cache/asset_store_manifest.txt and the src/assetVersions*.ts tables, and deploy
```

`upload_assets_gcs.sh`:
- mirrors `public/assets/<rel>` to `gs://hasu-archive-assets/<rel>` (`gcloud storage cp
  --recursive`);
- Brotli-encodes `.glb` (`scripts/glb_brotli.py stage` writes quality 11 copies, checked by decoding them, uploaded with
  `--content-encoding=br`, `Content-Type: model/gltf-binary` and `no-transform`; an ASTC costume is about 21% smaller
  than as gzip, a plain one 8%), gzip-encodes a live's chunks, the MV data and the story backgrounds' `.ktx2` (`glb_brotli.py stored_gzipped`, `gzip_chunk`, the same bytes every time, sent
  with `gcloud storage rsync --checksums-only` so unchanged ones aren't; #302) and `.json` and `.ktx2` (`--gzip-local=json,ktx2`; the MV stages' raw
  ASTC KTX2s shrink to about 17%);
- removes a costume's `_astc_lo.glb` / `_astc_mip0.glb` from the bucket when the folder it uploads no longer has them
  (the viewers load them before `_astc.glb`, so a stale pair would show the old model);
- sets `Cache-Control: public, max-age=604800`, 7 days (`HASU_ASSET_CACHE_CONTROL` to override). Safe
  because asset URLs are versioned and versioned signed links stay identical for 6 days (see "Asset
  versions and caching"). Every object under the six public prefixes was set to this on 2026-12-09;
- fixes content types gcloud guesses wrong: `.glb` → `model/gltf-binary`, `.webm` → `audio/webm`;
- run from a worktree, copies what it uploaded into the main checkout's `public/assets/` (the shared
  local store; `cp -cRLp`, an APFS clone), so the store keeps up with the bucket. It does this only
  for the default bucket, and only if the store exists. A failed copy prints a warning and
  doesn't stop the upload. On 2026-12-16 the store was 18,909 files (13.5 GB) short of the bucket and
  2,985 files (4.6 GB) out of date, because worktree exports were uploaded but never copied back, and
  the user had to download them again;
- finally runs `scripts/update_asset_versions.py`, which regenerates `src/assetVersions.ts` (see
  "Asset versions" below). Since #753 it first runs the R2 mirror (`hasu-r2-sync`) over the folders whose versions
  changed and waits for it, and writes nothing if that fails ("Cloudflare R2" below; `HASU_R2_SYNC=off` skips it).

`update_store_manifest.sh` lists `story/voice`, `story/stills`, `story/movies`, `assets/charaicon`, `3d/motions`, `3d/ppadv`, `3d/tears` and
`bgm` into `data_cache/asset_store_manifest.txt`, then also refreshes `src/assetVersions.ts`.
`npm run build-scenarios` checks references against the manifest, not against your local cache, so
**re-run it after every upload** or the build will report assets as missing.

**After any write to the bucket, commit `src/assetVersions.ts` (and `src/assetVersionsGacha.ts` for `gacha/`, its own table registered by the gacha's pages since PR #265; `src/assetVersionsMv.ts` for `pjsk/mv/` and
`pjsk/ui/`, the MV player's own since 2026-12-27; `src/assetVersionsBeta.ts` for the beta lane's folders) and deploy the site**, or viewers
can keep getting the old files for up to 7 days (the CDN's copy for that version, which every viewer shares; or
purge it, "Cloud CDN" below). Upload only what changed:
re-uploading unchanged JSON still bumps its directory's version (gcloud's gzip header holds a
timestamp; Brotli GLBs don't, so an unchanged GLB keeps its MD5), and returning users then re-download that whole directory. Uploads made some other way (a direct
`gcloud storage cp`, `.inspect-tmp/tools/fetch_alst.py`) don't regenerate it; run
`uv run scripts/update_asset_versions.py` yourself. They don't copy into the local store either:
copy the files you uploaded to the same path under the main checkout's `public/assets/`. An upload that adds files a
story part or a live loads also needs the downloads' lists rebuilt (`uv run scripts/build_download_lists.py`, then commit
`public/data/downloads/`; "Downloads" below).

Docs media goes to the other bucket: `scripts/upload_docs_media.sh [files…]` uploads
`docs/media/` to `gs://hasu-archive-docs/docs/media/` and prints the public URLs to link.

## How the app uses it

All asset URLs in the app and in the compiled scenario JSON are written as `/assets/<path>`.
`src/remoteAssets.ts` decides where they actually go:

- `VITE_ASSET_BASE_URL` (build-time env): if set, `/assets/<path>` becomes
  `${VITE_ASSET_BASE_URL}/<path>`. Locally it's in `.env.local` (pointing at the signer); in CI
  the Pages workflow sets it.
- `VITE_REMOTE_ASSET_PREFIXES`: comma list limiting which paths go remote (e.g. `3d/` to load
  models from the bucket but everything else from `public/assets/`). Empty = all.
- `VITE_BASE_PATH`: the site subpath (`/hasu-web-reader/` on Pages); local `/assets/` and
  `data/` URLs get it prepended.

`installRemoteAssets()` runs at startup in both entry points (`src/main.tsx`,
`src/live/main.tsx`) and hooks three places, so call sites don't need to know:
1. `THREE.DefaultLoadingManager.setURLModifier(assetUrl)` for GLTF/texture loads,
2. a `window.fetch` wrapper for string URLs,
3. `rewriteAssetUrls(data)`, called on scenario/catalog JSON after load, which rewrites every
   `/assets/…` string inside it (audio `src`, `<img>`, prefetch lists).

`<img>` / `<audio>` sources built by joining a bucket base and a file name don't pass through any
of these, so that code calls `assetUrl` itself (the live viewer's audio, the member symbols).

On top of them, `src/loadReport.ts` (story reader and live pages only, not localhost) adds a fetch wrapper that only
reads each bucket response's `Content-Length` for the load report (docs/monitoring.md, "Load reports").

**Direct CDN links** (`src/assetSigning.ts`, the client side of "Prefix signatures" below): `assetUrl` turns a
versioned signer URL into a direct, prefix-signed CDN link once the page has the signatures, and the fetch wrapper
does the same at the bottom of its stack, so the site's own copies (`assetCache.ts`) keep being keyed by the signer
URL (`canonicalUrl`) and survive a new window's signatures. A URL resolved against a direct link (a GLB's textures)
comes back through `assetUrl` as the signer URL it stands for and is signed again. Unversioned files and
`live/<id>/index.json` (the admin's live-open count reads the signer's log of it) keep going through the signer.
A page with no signatures yet (a first visit, a new window, a private tab) gets signer URLs, which redirect. **WebKit
(every iPhone browser) draws no CSS mask whose fetch was redirected**, where Chrome does (checked in the iPhone 18 Pro
simulator, 2026-12-31: the same icon blank as a mask via the signer, drawn direct, as a `blob:`, or as an `<img>`
via the signer). So a mask image from the bucket goes in as a same-origin `blob:` URL (`useMaskUrl` in
`src/home/HomeNav.tsx`, the phone bar's tab icons, which were blank on such loads).

Under those wrappers, a GET or HEAD that fails at the network level is retried after about 1 s and 3 s
(±25%; not when offline or aborted). An HTTP error status isn't retried, and the bucket's 404s for files a
live lacks (`dmx.json`, `renderers.json`) do reach the page as 404s. A dropped connection fails every download riding on it at once: on 2026-12-14
all of a live's in-flight bucket downloads failed together (`ERR_QUIC_PROTOCOL_ERROR`) and the members
stayed skeletons until a reload. Images and `<audio>` don't use fetch and aren't retried.

For a production build with all assets remote (`VITE_ASSET_BASE_URL` set,
`VITE_REMOTE_ASSET_PREFIXES` empty), `vite.config.ts` disables `publicDir` and copies only the folders
in its `PUBLIC_DIRS` (`public/data/`, and `public/pjsk/`, the redirect for old `/pjsk/` links) and the
files at the top of `public/` (web app manifest, icon) into `dist/`, so the multi-GB local cache never
ships. A new folder under `public/` that must ship goes in `PUBLIC_DIRS`.

### Asset versions and caching

Paths in the bucket aren't versioned, so the URLs are:
- **Assets:** `assetUrl` appends `?v=<hash>` to every bucket file URL. The hash belongs to the
  file's directory and comes from `src/assetVersions.ts`, a generated module with one entry per
  directory (about 1,400). `scripts/update_asset_versions.py` builds it from the bucket's MD5s. When
  an upload changes a directory, its hash changes, so browsers request URLs they've never cached.
  Only file paths are versioned (the last segment has an extension). Code that derives a sibling URL
  from an asset URL must keep the query (`x.glb?v=…` → `x_materials.json?v=…`). The module
  puts the beta lane's folders (`live/sifas-*`, `live/idol-stage/`, `live/campus-hud/`, `live/campus-mirror/`,
  `live/campus-day/`, `3d/ppadv-campus/`) in
  `src/assetVersionsBeta.ts` instead, which only the beta build and dev servers read (docs/beta.md, #310), and the gacha's
  (`gacha/`) and the MV player's (`pjsk/mv/`, `pjsk/ui/`, 2,545 entries) in tables of their own that only their pages
  register (`addAssetVersions`: `src/gacha/versions.ts`, `src/mv/versions.ts`). The campus walk's web build
  (`campus-web/`) is in none: its page versions each build's files by the build's id (above, "The campus walk's web
  build"). The tables cover the signer's public prefixes (`pjsk/` too since 2026-12-13, when the cast swap joined the main
  reader), not the private dumps.
- **Scenario data:** `dataUrl` adds `?b=<build id>` (`__BUILD_ID__`, a Vite `define`) to
  `public/data/` URLs, so a new deploy never reads the previous deploy's JSON from the Pages cache
  (10 minutes).

Re-uploading JSON that didn't change still changes its directory's hash, because gzip writes a
timestamp into the file (Brotli GLBs and gzipped chunks come out the same). That only costs one extra download.

How long browsers keep a file:
- **Versioned requests** (`?v=`, everything under the public prefixes): the signer signs `v` into the
  GCS URL and dates it at the start of the current 6-day window (epoch-aligned, `STABLE_WINDOW_SEC`),
  valid 7 days (the V4 maximum). Every instance hands out the identical link for the whole window, the
  302 is cached for a day (never past the link's expiry, less an hour), and the object's 7-day
  `Cache-Control` lets the browser reuse the file. So a file is downloaded at most once per window, and a
  new version always means a new link. **A file overwritten without regenerating the versions stays
  stale for up to 7 days, for every viewer**: the CDN keys its copy on path + `v`, so a new window's link still
  gets it (see "Cloud CDN" for purging). Before the CDN (until 2026-12-18) it was up to 6 days, in the browsers
  that had it. Google rotating the signBlob key occasionally
  changes a link mid-window (one extra download).
- **Unversioned requests** (pages from before versioning): 1-hour links re-signed every 45
  minutes and a 15-minute 302, so at most about an hour.
- **The site's own copies** (`src/assetCache.ts`, #165; the story reader since 2026-12-17, the choreo viewer since
  2026-12-19): versioned fetches of costumes, motions, emotions, props, tears, cloth JSON, reverbs and BGM
  (`3d/{costume,motions,emotions,ppadv,tears}/`, `story/reverb/`, `bgm/`) and everything the choreo viewer fetches under
  `live/` (motion, lip and sub-bone chunks, venues and their textures, props, items, the live's JSON; not `.m4a`, `.mp4`
  or `.m3u8`) are kept in the Cache API (`hasu-assets-v1`), keyed by the URL the page asks for (`<signer>/<path>?v=…`,
  before the redirect), and served from there next time. Unlike the HTTP cache they survive the 6-day window's new links
  and the browser's own eviction (iPhone Safari keeps little; Safari does still delete a site's storage after 7 days
  without a visit). **A copy is used for as long as its directory's `v` stays the same**, so a file overwritten without
  new versions stays stale in these copies indefinitely, not 7 days; regenerating `src/assetVersions.ts` after every
  upload is what moves them on. GLBs, JSON and chunks are stored gzipped (`CompressionStream`; fetch hands the page the
  decoded body, an ASTC costume decoded is 4–5× its download, and a live's `.bin` chunks, gzip-encoded in the bucket since
  #302, decode to 2.3×) and decompressed as they're read; BGM, reverbs and images, compressed already, are stored as they are; a browser
  without `CompressionStream` keeps nothing. The choreo viewer's `TextureLoader` images (under `live/`: a venue's
  lightmaps, gobos and crowd atlas, and a GLB's own images on iPhone Safari, where GLTFLoader loads them with an `<img>`)
  are fetched and shown from a blob URL so they're kept too, and a copy that won't decode is dropped (`installImageCopies`
  in `remoteAssets.ts`); the reader's still load as `<img>`. **Two budgets**, least recently used first,
  checked 30 s after the first kept file and after new copies: a live's chunks get 150 MB (about an hour of a live,
  1.7–2.4 MB a minute stored), by sizes recorded as they're stored (`hasu-assets-v1.size`); everything else 200 MB of the
  origin's storage less the chunks (`navigator.storage.estimate`; three to six story parts, or about three lives' venues
  and costumes, 50–60 MB a live); and the whole stays under half the origin's quota. Each is trimmed to a fifth under.
  Files the page has used are never deleted; chunks go by when they were played, the page's too. Once a copy fails with
  `QuotaExceededError` nothing more is stored (or compressed) until the next tidying, 30 s on; reads go on. Without
  `navigator.storage.estimate` (Safari before 17) the chunks' budget still holds, by their recorded sizes. When each
  copy was last used is in localStorage (`hasu-assets-v1.lastUsed`, merged across tabs), with the time it was stored in a
  header to fall back on. A copy isn't deleted just for being another version: a tab still on the previous deploy would
  delete the new deploy's copies and the two would trade downloads. Why one store with two budgets rather than one per
  viewer: costumes are the same files in both viewers (#121), and a live's chunks are what would otherwise push a
  reader's parts out (fes-20251031's two hours are 200 MB of chunks stored). `<audio>` (voices, SEs, a live's `audio.m4a`, and the
  BGM where there's no Web Audio, which then downloads twice) and the reader's backgrounds and stills aren't kept. Both
  entry points ask for copies (`installRemoteAssets(true)` in `src/main.tsx` and `src/live/main.tsx`). A copy that won't
  read is dropped and fetched again. Private windows: without the Cache API, or where `caches.open` refuses (Firefox),
  everything comes from the network; a private window's small quota caps the copies at half of it. Files served from the
  copies make no network request, so the load reports (#197) don't count them. Reload latest files empties the cache.
  Measured in docs/choreo-viewer-performance.md, "Kept between visits" (`scripts/live_cache.mjs`); the checks of the
  budgets and fallbacks are `scripts/asset_cache_check.mjs`.

**Reload latest files** (`ReloadLatestFilesButton`, `refreshAssets()` in `remoteAssets.ts`) reloads
the page and sends each fetch to the network once (`cache: "reload"`), replacing the cached copies, and
empties the site's own Cache API copies.
Since the CDN (2026-12-18) that only skips the browser's cache: a versioned file still comes from the CDN's copy,
so a re-upload with the same `v` needs new versions or a purge.
Three.js `TextureLoader` images and `<audio>` elements don't go through `fetch`, so it doesn't
refresh those.

To test against the bucket locally, keep `.env.local` as is and run `npm run dev`;
`localhost` and `127.0.0.1` are allowed origins. To work offline from `public/assets/`, comment
out `VITE_ASSET_BASE_URL` and restart Vite.

### Offline: the service worker (`sw/sw.ts`, since #654, 2026-12-27)

The installed app (`docs/standalone-app.md`) opens without a network. `vite-plugin-pwa` builds `sw/sw.ts` (Workbox,
`injectManifest`) into `dist/sw.js`, last in the build, once the share pages and `public/`'s files are in `dist/`.
- **Registered only when the site runs installed** (`src/app/pwa.ts`, from every page's entry, after its load):
  `display-mode: standalone` or iOS's `navigator.standalone`. A browser tab registers nothing, so a shared link on a
  phone doesn't download the precache alongside its first files. Once the installed app has registered the worker, it
  also answers that browser's tabs of the site, the same way online. The beta's build has its own (`docs/beta.md`, "The
  installed beta"). Not on the dev server.
- **Precached:** the pages at the site's top (`index.html`, `live.html`, `gacha.html`, `cards.html`, `characters.html`,
  and `offline.html`, a Vite input so its link gets `%BASE_URL%`), the manifests and icons, and `static/` (73 files,
  5.4 MB on 2026-12-27). Not `data/`'s folders (500 MB), not the share pages. CI checks both builds: the site's has
  `sw.js` without them in its list, and the beta's has none.
- **Page loads go to the network first**, so online a deploy shows on the next load as before. Offline the precached
  page answers: a share page (`card/<series>.html`, `gacha/<id>.html`) gets its template, whose app reads the path, and a
  path that isn't one of ours gets `offline.html`.
- **`data/` goes to the network first** too. What was read is kept for offline use, keyed without `dataUrl`'s
  `?b=<build>`:
  - the top-level indexes in `hasu-data`, also fetched when the worker installs (3.8 MB), so the front page's lists are
    there offline from the start;
  - the scenarios in `hasu-scenarios`, the last 60, about 1.2 MB each;
  - the other folders' small files in `hasu-data-parts`, the last 400: cards, banners and the story's line lists.
- **No network timeouts.** Online, a slow link waits for the network as it did before the worker, because a kept `data/`
  file could be older than the page's code.
- **Google Fonts** (the gacha and card pages) are kept, up to 600 files, enough for Noto Sans JP's slices. Nothing else
  from another origin is touched: the signer, the CDN and `storage.googleapis.com` stay with `assetCache.ts`'s copies
  and the HTTP cache, except for downloaded files (below, "Downloads").
- **The first worker takes the open page at once** (`clientsClaim`), so what the first installed session reads is kept.
  A new build's worker installs in the background and waits until the site's pages are closed, so an open page never
  loses the code it was loaded with. Every page offers it ("New version · Reload", `src/app/pwa.ts`, since #656). Reload
  makes it take over (`skip-waiting`), and every page of the site on the old build reloads onto the new one. The worker adds no headers, so there
  is no cross-origin isolation (`docs/choreo-viewer-performance.md`).
- **Reload latest files** leaves the worker's caches alone. It empties only `assetCache.ts`'s `hasu-assets-v1`.
- **To check it:** build with `VITE_BASE_PATH=/hasu-web-reader/`, then `npx vite preview` with the same variable. Make
  the page think it's installed and reload. Chrome ignored CDP's `display-mode` emulation on 2026-12-27, so fake iOS's
  flag instead: Playwright `addInitScript(() => Object.defineProperty(Navigator.prototype, "standalone", { get: () =>
  true }))`. The worker registers. Then go offline in DevTools and reload.

### Downloads (`src/downloads/`, since #655, 2026-12-27)

In the installed app (where the worker runs), a story episode or a live can be downloaded whole and played without a
network, the way the game downloaded each episode and live (`docs/standalone-app.md`, phase 0.5).
- **What a download fetches** is its list in `public/data/downloads/story/<slug>.json` or `…/live/<id>.json`, built
  from the bucket's own listing by `scripts/build_download_lists.py`. Each list holds bucket paths with their sizes, and
  costumes, props and backgrounds as choices: plain, ASTC (the lo GLB with its top mips), or ASTC at 256 px
  (`astcSmall`, the `_astc_lo256.glb` alone). `downloads.ts` takes one choice by the device and the quality setting:
  High takes the lo GLB with its top mips, Standard the 256 px one (on 2026-12-28, all 398 parts: 25.1 GB High,
  13.4 GB Standard; all 165 lives 18.3 GB and 16.9 GB, being mostly motion and audio). Offline, a Standard costume
  stays at 256 px: the worker's own 404 for its top levels carries `x-hasu-download`, which `deferredMip0.ts` doesn't
  count as missing. Online, the worker doesn't add a page's fetch of top levels (`_astc_mip0`, `_astc_top256`:
  `isTopLevels`) to a download, so a Standard one stays Standard. **Re-run the script and commit
  `public/data/downloads/` after an upload that adds files a part or a live loads.**
  - A story part's list: everything its scenario names, cloth, avatars, motion sound effects, tears, reverbs, the
    reflection cubemap and the novel font. Its scenario JSON is stored with it.
  - A live's list: its folder, less `lighting/`, `keyposes`, `beats`, `moves` and PNGs with a WebP twin. Plus its venue,
    venue particles and crowd, screen clips, props, items, its members' costumes and the shared UI sprites.
  - On 2026-12-27 the median was 55 MB a part (the most 187 MB) and 88 MB a live (the most 540 MB, fes-20251031).
- **How it runs:** the game's flow (`AssetDownloaderAdapter`).
  1. The size of what isn't stored yet.
  2. The size popup (`TPopupConfirmMovieDownload`; `ConfirmPopup` in `GamePopup.tsx`).
  3. Into the queue (`queue.ts`, since 2026-12-28), which runs one download at a time, six files at a time, with a
     progress ring on its button.
  - **The queue** is kept in localStorage (`hasu-downloads-v1.queue`) and goes on when the app is opened again. A
    download can be paused (Resume picks up where it stopped), resumed and cancelled (what it fetched is removed). It
    waits while offline, and on mobile data when Wi-Fi only is on (`navigator.connection.type`: Chrome on Android
    only), stopping one that's running when the connection drops to either. Every window of the app sees the queue
    (a BroadcastChannel); one download runs at a time across them (the Web Lock `hasu-downloads-run`), and a pause or
    cancel reaches the window running it through the channel.
  - **Settings** (`settings.ts`, `hasu-downloads-v1.settings`): Smart Downloads (off by default), Wi-Fi only (on), and
    quality (High; shown only where the device draws ASTC).
  - **Smart Downloads:** reading a downloaded part to its last line (from an earlier line: not opening it there, a
    reload or a shared link) queues the timeline's next part (`smartAdvance`, planned when its turn comes, so it waits
    offline), and the finished part is removed once the next is in, or at once when there's no next part.
  - Files go into the `hasu-downloads-v1` cache, in the same format and under the same keys as `assetCache.ts`'s copies
    (`src/downloads/format.ts`). A file already in `hasu-assets-v1` is copied rather than fetched again.
  - Each part or live gets a record, and a file two downloads share is stored once. A download unopened for 14 days is
    removed (`DeleteExpiredCachesAsync`).
  - Records since 2026-12-28 hold the item's picture (`thumb`, downloaded with it) and its episode (`group`).
- **Where it shows** (since 2026-12-28): a ring on every live tile and beside every story part's picture (under it, at
  the right of PART n), Download all for an episode, and a Download button in the viewers themselves (the reader's top
  bar beside Search, the live viewer's header beside Share); a tap while it runs gives Pause / Cancel, once it's in
  Play / Remove (`ActionPopup` in `GamePopup.tsx`).
  The **Downloads tab** (`DownloadsScreen.tsx`; the front page's `?tab=downloads`, last in the phone's bar, and the
  Settings sheet's Downloads) has the storage bar, what's downloading, what's downloaded, the settings and Remove all (the
  title menu's cache clear). What's downloaded is one list as a video app's, the last added first (2026-12-28): a story
  episode is one row (its card from `story_index.json`, offline its first part's picture; its term, how many parts) that
  opens a page of its parts, a live a row of its own that plays; every picture is cropped to 16:9. The episode's page is
  the screen's own state, not a history entry (the front page switches tabs with `replaceState` and has no `popstate`). The installed app opened offline starts
  on it. Offline, the other tabs are a blank page saying so, with a Go to Downloads button, as a phone's video app
  has it (2026-12-29; their lists, the tagline and the footer come back, and their files load, when the connection
  does; without downloads here it says to connect). In a browser tab that can install the site, the
  buttons say downloads are in the app and how to install it (`install.tsx`); in one that can't, there are none. The
  phone's bar has the Downloads tab in every browser (2026-12-28, so MENU stays in the middle); outside the app it says
  how to install it, or that this browser can't.
- **The worker answers bucket requests from the downloads first:** `<audio>`, `<img>` and fetch, whether the page asked
  the signer or the CDN (`downloadKey` maps both to the same key; files only, not `/sign-prefixes`), with media ranges cut
  from the stored copy.
  - With nothing downloaded, every request goes straight to the network.
  - A live's `index.json` goes to the network first, with the download as the offline fallback: the signer's log of it
    counts the lives opened (`docs/monitoring.md`).
  - Offline, a file missing at its version falls back to another export of the same path.
  - Offline, a file a downloaded page asks for that isn't in its download gets a 404, as the bucket gives for files a
    live lacks (`dmx.json`), not a network error.
  - Online, a file a downloaded page fetches that its download has no version of is added to it, so a list's miss fills
    itself in. Not the download manager's own fetches (they skip the HTTP cache), and not a newer export of a file it
    has, which stays as downloaded.
- **Re-running a download** skips the parts already finished, and an unfinished one picks up where it stopped, keeping
  its files. The page and the worker both write records: the worker re-reads a record before adding to it, and the page
  tells it when records change.
- **The lists script** keeps its copies of the bucket's JSON under `.inspect-tmp/download-lists/`, fetched again whenever
  an object's generation changes. A re-export is never read stale, and the main checkout's store isn't writable from
  sessions.
- **Interplay with the rest:** `assetCache.ts` doesn't keep a second copy of what came from a download (the
  `x-hasu-download` header). `storedCopy` counts downloaded files, so the costume loaders pick the lo GLB that was
  downloaded even on a slow link.
- **Checked on 2026-12-27** (Chrome, the installed app faked as above): downloaded 102期 Shades of Stars (8 parts,
  406 MB, 60 s) and wm-20250120 (39 MB). Offline, the part opened at lines 1 and 12 with no failed request, and the live
  played (its clock moved) with only the four files the bucket lacks for it answered 404.

### Protected prefixes (dev key)

The signer can still require a shared secret for a prefix (`PROTECTED_PREFIXES`, none since `pjsk/` went
public on 2026-12-13): such paths are requested as `${BASE}/_k/<key>/<path>`, and the signer compares the key
(constant time) against `DEV_ACCESS_KEY`, which Cloud Run reads from Secret Manager secret
`hasu-dev-access-key` (`gcloud secrets versions access latest --secret=hasu-dev-access-key`; don't commit it).
A `/_k/<key>/` URL for a public path is served as the plain path. The app no longer sends keys.

## The signer in detail (`services/asset-signer/server.mjs`)

Per request:
0. `POST /load-report`, `POST /read-report`, `POST /viewer-report`, `POST /gacha-report` and `POST /stage-report`: a
   browser's load or reading report, a visit to the character viewer, the gacha page's loads and waits, or a run of a
   School Idol Stage live (docs/monitoring.md, "Load reports", "Read reports", "Viewer reports", "Gacha", "Stage
   reports"; `loadReport.mjs`), logged as a `load-report` / `read-report` / `viewer-report` / `gacha-report` /
   `stage-report` event and answered 204; their Cloud Run request lines (which carry the visitor's IP
   and user agent) are kept out of the logs by `services/monitoring/setup.sh`'s exclusion. Needs an allowed `Origin`; localhost origins
   (`LOAD_REPORT_IGNORED_HOSTS`, default `localhost,127.0.0.1`) are answered but not logged; bodies over 4 KB get
   413; at most 120 are logged per instance per minute.
   `POST /karaoke-fix` (since #113, 2026-12-19): a viewer's fix to a karaoke line (`karaokeFix.mjs`; `docs/live-viewer.md`,
   "Fixes from viewers"). Needs an allowed `Origin`, a body of 2 KB at most, and passes 20 an hour per sender and 500 a
   day per instance; checked against the live's `karaoke.json` and `index.json`, which the signer reads from this
   bucket with its own token (its `objectViewer` already covers it; cached 10 minutes), then written to
   `FIXES_BUCKET` (`env.yaml`, `gs://hasu-archive-fixes`) and logged as a `karaoke-fix` NOTICE (no note, no sender).
   Pages on localhost get 403 and nothing is stored, unless the signer itself runs locally with `FIXES_LOCAL_DIR`.
   Answers 201 `{ id }`, or 400, 403, 404, 409 (the line isn't there any more), 413, 429, 502, or 503 when
   `FIXES_BUCKET` isn't set.
1. `OPTIONS` → 204 with CORS headers if the origin is allowed.
2. Only `GET`/`HEAD`.
3. **Origin check**: the `Origin` (or else `Referer`) host must be in `ALLOWED_HOSTS`
   (`coolguy5530.github.io,localhost,127.0.0.1`, plus the beta site `hasu-beta` under both of its Cloud Run URLs, added
   2026-12-17, and at the edge, `beta.hasu-archive.com` and its Previews' `*-hasu-beta.hasu-archive.workers.dev`, added
   2026-12-31, `docs/beta.md`). An entry starting with `*` matches every host ending in the rest. No header → 403, except under `PUBLIC_PREFIXES` (`gacha/og/`, the gacha's link-preview
   pictures, which chat apps' crawlers fetch with no Origin or Referer; checked after the path is validated, so a
   traversal can't reach past it; none unless `env.yaml` lists them). So `curl` without
   `-H "Origin: http://localhost"` gets `Forbidden: origin not allowed`. This only stops casual
   hotlinking: headers are easy to forge. The exception is `PUBLIC_PREFIXES` (`gacha/og/`, added for the card pages'
   link previews, docs/card-viewer.md): chat apps' crawlers fetch an `og:image` with neither header, so a valid path
   under it is signed for any origin. Live since signer revision `hasu-asset-signer-00013-8dt` (2026-12-19); checked
   that day: `gacha/og/1032501.jpg` with no headers → 302 → the file, byte-identical; `gacha/card-full/` with no headers
   → 403.
4. Strips an optional `/_k/<key>/` prefix, then validates the path (no `..`, `//`, `\`, NUL,
   trailing `/`) and the prefix (403 `prefix not allowed`); a `PROTECTED_PREFIXES` path needs a valid key.
5. Signs a GCS V4 URL without a key file: it gets a token from the metadata server and calls IAM
   Credentials `signBlob` as its own service account. With a valid `?v=` (`parseVersion`) the URL
   includes `v` as a signed query parameter and is dated at the start of the current 6-day window
   (`stableWindow`, `STABLE_WINDOW_SEC`) with a 7-day expiry, so it's identical across instances for
   the whole window; it's cached until the window ends. Without `v` it's dated now, valid 60 min
   (`SIGN_EXPIRES_SEC`) and cached 45 min (`CACHE_TTL_MS`). The cache (max 20,000 entries) keeps one
   entry per object; a different version replaces it, so made-up `v` values can't grow it.
   With `SIGNING_MODE=cdn` it signs a Cloud CDN link instead, with the same dates and expiry (see "Cloud CDN"
   below); `CDN_BASE_URL`, `CDN_KEY_NAME` (`env.yaml`) and `CDN_SIGNING_KEY` (secret) must all be valid or the
   revision fails to start. With `SIGNING_MODE=r2` (#753) every request, versioned or not, gets a plain link to
   `R2_BASE_URL` (`<R2_BASE_URL>/<path>[?v=…]`, nothing signed; an invalid one fails the start too), except under
   `PROTECTED_PREFIXES`, which keep their signed GCS links; `/sign-prefixes` names that domain with an empty string
   per prefix ("Cloudflare R2" below).
6. 302 (its CORS headers include `Timing-Allow-Origin: *`, for the load reports' Resource Timing) with `Cache-Control: private, max-age=86400` for versioned requests (capped an hour before the
   link expires), `max-age=900` otherwise. It never checks that the object exists: a
   missing file shows up as a 404 after the redirect: from the CDN host for versioned requests (cached for 60 s,
   so a file uploaded right after can 404 for another minute), from `storage.googleapis.com` otherwise.

Signing errors return 502 `Signing unavailable` and are logged as `[asset-signer] failed to sign`
(Cloud Run logs). For how long things are cached, see "Asset versions and caching" above.

`GET /sign-prefixes` (origin-checked like the files; CORS the same) answers, in `cdn` mode, one Cloud CDN URL-prefix
signature per allowed prefix: `{ v: 1, base, expires, prefixes: { "3d/": "URLPrefix=…&Expires=…&KeyName=…&Signature=…", … } }`
("Prefix signatures" below). `Cache-Control: private, max-age` an hour at most and never past the window's end. In
`gcs` mode, or with `PREFIX_SIGNING=off` (`false`, `0`, `no`, any case), it answers 404 and pages go back to asking
for each file. With it on, a versioned request under a signed prefix is redirected to the prefix-signed link itself
(`<cdn>/<path encoded as encodeGcsPath>?v=…&URLPrefix=…`), the very URL a page with the signatures builds, so the
browser's HTTP cache holds one copy whichever way the page asked; other requests keep their per-file links.

### Local capture & offline MP4 export (browser-only)

The choreo viewer's former server-side shared clip upload routes (`services/asset-signer/share.mjs`,
`gs://hasu-web-reader-share` in the old project, reCAPTCHA Enterprise, Firestore daily quota, and server-side ffmpeg
audio muxing) were removed and replaced with client-only capture tools modeled after `uma.cleista.cc`:

- **Timestamped link copy** (`src/live/ShareButton.tsx`): copies `?live=<id>&t=<s>&cast=…` with no server upload.
- **Hide UI, PNG Screenshot & Photo Studio** (`src/live/screenshot.ts`, `src/live/ScreenshotPopover.tsx`, `src/live/PhotoStudio.tsx`): tiled 1×/2×/4× resolution + 2×/4× supersampled PNG save/copy, drag-select crop, framing guides, lighting/lens/gaze controls, camera bookmarks, and 6-expression contact sheets.
- **Offline MP4 Export** (`src/live/videoExport.ts`, `src/live/VideoExportDialog.tsx`): renders offline frame-by-frame with WebCodecs + `mediabunny` (720p–4K, 30/60/120 fps, H.264/HEVC/AV1), decodes & muxes `audio.m4a` locally via `OfflineAudioContext`, supports burned-in subtitles and File System Access API streaming.
  Exports estimated over 400 MB (`STREAM_ABOVE_BYTES`) stream to a `showSaveFilePicker` file; smaller ones are
  buffered and downloaded. mediabunny 1.66.6's `StreamTarget` locks the stream it's given and closes it (saving the
  file) on finalize and on cancel alike, so it gets a pass-through and `videoExport.ts` keeps the file's writer:
  close after a finished export, abort after a failed or canceled one (nothing partial is saved; the empty file the
  picker created stays). Closing the stream ourselves after mediabunny threw "Cannot close a locked stream" on every
  streamed export, and a cancel saved a truncated MP4, until #261 (2026-12-18). VS Code's browser (Electron) refuses `createWritable` on picked files, so
  test the streamed path there with `showSaveFilePicker` stubbed to an OPFS handle (same stream class), or the
  same stub in headless Chrome launched with the session's proxy as `scripts/headless_live.mjs` does (it has the
  AAC decoder the VS Code browser lacks, so the export gets its audio).
- **Under 20 MB (Discord)** (2026-12-19): a checkbox in the export dialog that keeps the file under
  `SIZE_TARGET_MB` (`videoExport.ts`; Discord's upload limit, 20 MB as of 2026-12-19, up from 10 MB), so a
  clip posts without re-encoding. The video bitrate is `(limit × 0.9 − 64 KB) × 8 / duration − the audio's 192 kbps`
  (`targetVideoBitrate`), never above the Quality setting's. With it off, an estimate over that budget ("Over" or
  "Close to 20 MB for Discord") gets a hint: the largest smaller size and frame rate that fits, or "Lower bitrate"
  (turns the option on). A finished export still over the limit says so in the status line.
  - Why 0.9: the browser's encoder is one-pass. Asked for the whole 20 MB (headless Chrome on this Mac, VideoToolbox,
    fes-20251031), H.264 came out 0.9–4% over at 2.5–16 Mbps (10 s, 19 s, 30 s 1080p60; 60 s 720p60; Dream Believers
    and BLAST!!), HEVC 1.9% (19 s 1080p60). The MP4's own overhead was 11–29 KB; AAC came in at ~189 kbps.
    `bitrateMode: "constant"` gave the same bitrates to 0.1% (19 s, 120 s, 180 s), floor included, so it isn't used.
  - The encoder has a floor: asked for 1.14 Mbps at 720p30 it gave 1.26 (+10%), asked for 0.69 it gave 1.13 (+63%,
    a 29.8 MB file). So under the target, `FLOOR_SHARE` (0.28 of a size's High bitrate; the overshoot was ≤ 4% at
    ≥ 0.29 and 10% at 0.21) is the lowest the dialog allows: below it, "Too long for 20 MB at this size" and a
    smaller size, or "Pick a shorter range". That caps a 20 MB clip with audio at ~82 s (720p30), ~60 s (720p60),
    ~39 s (1080p30), ~28 s (1080p60). Below `SOFT_SHARE` (0.35) it says "Soft at 20 MB" and suggests a smaller
    size: 720p60 at 2.5 Mbps smeared the faces; 1080p60 at 5.2 Mbps showed blocking on the stage floor next to
    8.3 Mbps.
  - The floor was measured at 720p30 only and assumed to scale with `defaultBitrate`'s High (pixels, and the frame
    rate up to 30 then its square root). Check it with `scripts/export_size_check.mjs` (an export in headless system
    Chrome with the session's proxy, the file saved and ffprobed) on other machines and encoders.

**Deploy / change config**: edit `env.yaml` or `server.mjs`, then
`services/asset-signer/deploy.sh`. Traffic follows the latest revision; if it was ever pinned (`gcloud run
services update-traffic --to-revisions=…`, e.g. after testing a `--no-traffic --tag` revision), a deploy
leaves it on the old one until `gcloud run services update-traffic hasu-asset-signer --region=us-central1
--to-latest`. It creates the service account if missing, (re)applies the
IAM bindings (four, and `objectCreator` on `gs://hasu-archive-fixes` once that exists), and runs `gcloud run deploy
--source` on a staging folder holding `asset-signer/` and `shared/` (since 2026-12-19: the fixes store and GCS helper
in `services/shared/`, as hasu-admin's image has them; 1 CPU, 512 MiB, concurrency 250,
max 5 instances, unauthenticated invocations allowed). Overrides: `GCP_PROJECT`, `GCP_REGION`,
`CLOUD_RUN_SERVICE`, `HASU_ASSET_BUCKET`, `DEV_KEY_SECRET`, `CDN_KEY_SECRET`, `FIXES_BUCKET`, and `EXTRA_ALLOWED_HOSTS` (comma-separated hosts
appended to `ALLOWED_HOSTS` for that deploy only, for an origin that must keep working but isn't in the
repo). To serve a new site origin for good, add its host to `ALLOWED_HOSTS`; for a new top-level folder, add it to `ALLOWED_PREFIXES`.

**Tests**: `node services/asset-signer/server.test.mjs` (CI runs it before every Pages build).

Quick check that it's up:

```sh
curl -sI -H "Origin: http://localhost:5173" \
  https://hasu-asset-signer-396219585185.us-central1.run.app/3d/metadata/motions.json
# expect: HTTP/2 302, location: https://storage.googleapis.com/hasu-archive-assets/… (no ?v=, so GCS;
# with ?v=x: https://249.242.233.8.bc.googleusercontent.com/…)
```

Don't use `/healthz` for this: the handler has the route, but on Cloud Run the request is answered
by Google's front end with its own 404 page and never reaches the container.

## Cloud CDN

Built 2026-12-17 in `hasu-archive` because asset egress went from $0 a day to $23–85 a day after the site was
shared (Dec 8–16: about 2,550 GiB, $276 in GCS download SKUs, mostly to Asia-Pacific, ~70% referred by github.io).
A 1/16 sample of the signer's logs (302,169 GETs, Dec 8–17) put the byte hit ratio at 96.7% for one cache with
a 24 h TTL and 73–85% spread over 10–20 edge caches with 7 days; break-even against GCS egress is ~63%. `live/` is
90% of the bytes, mostly the large `audio.m4a` files.

```
browser ── GET signer/<path>?v=… ──▶ hasu-asset-signer (SIGNING_MODE=cdn)
   │ 302 Location: https://249.242.233.8.bc.googleusercontent.com/<path>?v=…&Expires=…&KeyName=hasu-cdn-key-1&Signature=…
   ▼
forwarding rule hasu-assets-cdn-https (:443, IP hasu-assets-cdn-ip = 8.233.242.249, cert hasu-assets-cdn-cert)
   ▼ target proxy hasu-assets-cdn-https ─ URL map hasu-assets-cdn (everything)
backend bucket hasu-assets-cdn (Cloud CDN) ── fills from gs://hasu-archive-assets as the cloud-cdn-fill account
```

`hasu-assets-cdn-http` (:80) only redirects to HTTPS (URL map `hasu-assets-cdn-redirect`). All of it is
`services/cdn/setup.sh` (safe to re-run: creates what's missing, re-applies the cache settings and the fill
account's IAM; it generates the signing key only if the backend bucket has none, straight into Secret Manager).

**The hostname is Google's.** `249.242.233.8.bc.googleusercontent.com` is the reverse-DNS name Google gives the
reserved IP; it resolves back to it, and `googleusercontent.com`'s CAA allows `pki.goog`, so the Google-managed
certificate provisioned in 8 minutes (2026-12-17). No domain to buy or DNS to manage, and nothing ties it to the
site's owner. It isn't a documented use, though, and the name exists only while the IP is reserved: **never
release `hasu-assets-cdn-ip`.** A custom domain later is a new certificate on the proxy plus `CDN_BASE_URL`.

**Backend bucket settings** (`gcloud compute backend-buckets describe hasu-assets-cdn`):
- `FORCE_CACHE_ALL`, default TTL and client TTL 7 days (604800 s), signed-URL cache max age 7 days (overridden by
  `FORCE_CACHE_ALL`'s default TTL anyway). Google's docs name this mode for Cloud Storage buckets; under
  `CACHE_ALL_STATIC` our `application/json` and `model/gltf-binary` would only be cached because the objects happen
  to carry `Cache-Control: public, max-age=604800`. Everything here is versioned and the same for every viewer.
- Cache key: path plus `v` only (`--cache-key-query-string-whitelist=v`). `Expires`, `KeyName` and `Signature`
  never split the cache, so every link to an object and version shares one entry; a new `v` is a new entry.
- Serve-while-stale 1 day, request coalescing on, negative caching: 404 and 410 for 60 s.
- Custom response header `Timing-Allow-Origin: *` (since 2026-12-18), so the pages' Resource Timing can size the
  files for the load reports (docs/monitoring.md, "Load reports").
- Signed request key `hasu-cdn-key-1`. Its value is only in Secret Manager (`hasu-cdn-signing-key`), which the
  signer reads as `CDN_SIGNING_KEY`. To rotate: add a second key to the backend bucket (up to 3), add it as a new
  secret version, set `CDN_KEY_NAME` and redeploy, then delete the old key once the links it signed have expired
  (7 days).

**Made-up versions.** The signer can't tell a real `v` from a made-up one (the versions live in the client), so
anyone sending an allowed `Origin` can mint links that miss the cache: each costs fill and processing on top of
egress, about $0.14/GiB against $0.12 for the same abuse of a GCS link, and can push real entries out of an edge.
Not mitigated; the 500 GiB/day alert would show it.

**Access stays the same.** The bucket is still private with public access prevention enforced. Cloud CDN doesn't
block unsigned requests itself: it forwards them to the bucket without credentials, and the bucket answers 403;
only requests with a valid signature are filled with the cloud-cdn-fill account's access, and signed and unsigned
responses are cached apart. The fill account can read the whole bucket (`dump/` and `archive/` too), just like
the signer's own account; the signing key is the gate, and the signer only signs `ALLOWED_PREFIXES`.

**Only versioned requests use it.** With `SIGNING_MODE=cdn` a request with a valid `?v=` gets a CDN link; one
without keeps its 1-hour GCS link, since nothing would bust 7 days of edge cache for an unversioned path.

**A file re-uploaded without regenerating `src/assetVersions.ts`** now stays stale for everyone, not only for
browsers that had it: the CDN keeps serving its copy for that `v` for up to 7 days. Regenerate the versions (the
upload scripts do), or purge it:
`gcloud compute url-maps invalidate-cdn-cache hasu-assets-cdn --project=hasu-archive --path="/live/fes-20251031/*"`
(asynchronous, takes minutes; the path ignores the query, so every `v` of it goes).

**Signing** (`createCdnSigner` in `server.mjs`): HMAC-SHA1 with the raw 16-byte key over the whole URL ending
`?v=…&Expires=<unix s>&KeyName=hasu-cdn-key-1`, base64url (padding kept) appended as `&Signature=`. Tests check it
against output of Google's published Python sample. Expiry and caching are unchanged from GCS mode: versioned
links are dated at the 6-day window's start and expire 7 days later, so they're identical across instances for
the whole window and browsers reuse the file.

**Live since 2026-12-18 01:15 UTC** (revision `hasu-asset-signer-00007-q2z`). The rollback was tested on the way:
`cdn` (00005), `gcs` (00006: every link back on GCS), `cdn` again (00007).

**Checked 2026-12-17 against the CDN directly** (production on GCS links), from this Mac (US) through the session
proxy:
- A signed request → 200, then a second, different signature for the same object and `v` → served from cache
  (`Age` header). Unsigned, unsigned with `v`, expired, tampered signature, a signature for another path, `v`
  changed after signing, and unsigned `dump/` → all 403.
- `Range` on the 143 MB `live/fes-20251031/audio.m4a` → 206 with `Content-Range: bytes 0-1023/143635917`; later
  ranges came from cache. Content types (`audio/mp4a-latm`, `image/webp`, `model/gltf-binary`, `application/json`)
  and `Content-Encoding: gzip` come through; the 35 MB gzipped `live/stage/3d_stage_23.glb` is cached (browsers send
  `Accept-Encoding: gzip`; Google's docs warn that GCS won't serve ranges of gzip objects otherwise). CORS
  responses and preflights are identical to the bucket's own.
- The front page, the archive list, `?story=103-ep1-part1` and `live.html?live=fes-20251031&t=600` on a dev
  server with a local signer in CDN mode: 255 CDN responses, no 4xx/5xx, no page errors, the live's audio loaded
  (7115 s) and seeked.
- 109 MB `audio.m4a`: CDN 14–20 MB/s (first byte 0.2–0.4 s), GCS link 9.5–15 MB/s; the proxy limits both, and
  the gain is for viewers far from `us-central1`, which this Mac isn't.

**Prefix signatures** (2026-12-20, the user's go-ahead: "one signature per folder"). Every bucket file used to cost a
round trip to the signer in us-central1 before its download, about 80 for a first-time 10-pull from Japan at ~150 ms
each (the browser keeps each 302 a day, so it was first visits and new files that paid). Cloud CDN also accepts a
signature over a URL prefix (cloud.google.com/cdn/docs/using-signed-urls, "Use URL prefixes for signed URLs"):
HMAC-SHA1 with the same raw key over `URLPrefix=<base64url of e.g. https://<cdn>/3d/, padding kept>&Expires=<unix s>&KeyName=<name>`,
base64url, appended as `&Signature=`; the four parameters added to any URL under the prefix make a valid request,
and other query parameters (`v`) may come before them unsigned. The signer signs each prefix it serves
(`signablePrefixes`: `ALLOWED_PREFIXES` that end in `/`, none overlapping a protected prefix; `gacha/og/`, public,
is under `gacha/` anyway; `campus-web/` since 2026-12-27, the game's raw bundles for the campus walk's web build,
which the site hadn't served before: "The campus walk's web build"), dated at the 6-day window's start with the 7-day expiry, exactly like the per-file
versioned links, so the answer is the same from every instance all window and the URLs, and the browser's HTTP cache
under them, change once a window as before (`signCdnPrefix`, tested against Google's `sign_url_prefix` sample).

- **The CDN's cache doesn't split**: its cache key is path + `v` (`--cache-key-query-string-whitelist=v`), so a
  per-file link and a prefix-signed one share one entry (checked 2026-12-20: a prefix-signed request right after a
  per-file one for `3d/metadata/motions.json` carried the same `Age`).
- **Checked against the CDN** (2026-12-20, local signer in `cdn` mode with the real key): a prefix-signed request →
  200; the `3d/` signature on a `live/` path, on `dump/`, and a tampered signature → 403.
- **Headers**: the CDN's direct responses carry `Access-Control-Allow-Origin: *` (the bucket's CORS rule, with or
  without an `Origin`), answer preflights (`Range`), and send `Timing-Allow-Origin: *` (the backend bucket's custom
  header), so crossorigin loads and the load reports' sizes work without the signer's hop. No infra change.
- **The client** (`src/assetSigning.ts`, pure helpers in `assetSigningCore.ts`, tests `src/assetSigning.test.mjs`):
  every page load asks for the answer in the background and keeps it in localStorage (`hasu-asset-sigs-v1`) for the
  next one. A page builds its links on the set kept when it loaded and never switches while open (a link it made must
  stay the link it gets again: an `<audio>` given a new `src` reloads, in-memory caches are keyed by URL), so a first
  visit goes through the signer, and the next window's set starts with the next page load. It never starts on a set
  with under 6 h left. A 404 forgets the kept set (within the hour, the answer's HTTP cache). A refused direct fetch
  is retried through the signer and the page's later links and fetches go that way too; the set isn't kept or stored
  again. The CDN's own refusal of a signature (403) carries no CORS headers, so a crossorigin fetch sees it as a
  network error: a direct fetch that fails is tried once through the signer, and a success there counts as a refusal
  (checked 2026-12-20 with a tampered set and the copies cleared). Links already in `<img>`/`<audio>` stay until the next page load (a refused signature means a revoked key:
  rotate keys as below, the old one kept until its links expire).
- **One URL per file**: the signer's redirect for a versioned file goes to the same prefix-signed link a page builds
  (above), and the page writes paths the way the signer does (`encodeAssetPath`: RFC 3986 per segment, so `@`, `(`,
  `!` and non-ASCII are percent-encoded), so the browser's HTTP cache is shared between a first visit through the
  signer and later direct ones. Once, at the deploy, files cached under the old per-file links download again (as a
  window change already did), and the site's own copies of files whose paths the new encoding writes differently
  (non-ASCII or `@()!*'` in a path) are fetched again once.
- **Exposure**: a prefix signature opens every object under one served prefix until it expires, where a per-file link
  opened one. The signer still only signs its served prefixes (never the bucket root, `dump/` or `archive/`), and
  `/sign-prefixes` checks Origin like the files, but that check is a header anyone can forge: one forged request now
  gets a week's links to whole folders, where minting per-file links took one forged request per file (each cheap
  too). Hotlinking cost is what's at stake (the bucket holds nothing that isn't served); the 500 GiB/day alert
  watches it.
- **Rollback**, fastest first: `--update-env-vars=PREFIX_SIGNING=off` (pages drop their sets within the hour; the
  per-file CDN links stay), or `SIGNING_MODE=gcs` (does that and moves the per-file links back to GCS).

**Cutover and rollback** are one environment variable (a new revision with the same image, no rebuild; browsers
keep 302s they already have for up to a day, and both kinds of link keep working):

```sh
gcloud run services update hasu-asset-signer --project=hasu-archive --region=us-central1 --update-env-vars=SIGNING_MODE=cdn
gcloud run services update hasu-asset-signer --project=hasu-archive --region=us-central1 --update-env-vars=SIGNING_MODE=gcs   # rollback
curl -sI -H "Origin: http://localhost:5173" "https://hasu-asset-signer-396219585185.us-central1.run.app/3d/metadata/motions.json?v=x" | grep -i location
```

Then make `env.yaml` match, or the next `deploy.sh` switches it back. Switching changes every asset URL, so
returning viewers download everything once more (their browser cache is keyed on the full link) through a CDN
that starts cold: the first day's bytes and hit ratio aren't representative. A rollback does the same again.

**Cost** (Google's prices on 2026-12-17): cache egress $0.09/GiB Asia-Pacific, $0.08 North America/Europe, $0.11
Oceania, $0.20 China (first 10 TiB a month); cache fill $0.01/GiB within North America, $0.04 between regions; $0.0075 per
10,000 lookups; $0.008/GiB load balancer outbound processing on what isn't served from cache; Cloud Storage
transfer to the CDN is free. Fixed: $0.025/hour for up to 5 forwarding rules (both rules together, ~$18.25/month)
even with no traffic; the IP is free while a forwarding rule uses it, $0.01/hour if not.

## Cloudflare R2

Set up 2026-12-29 (#753) to take the site's downloads off Google's egress, about $550–650 of December's bill
(`docs/monitoring.md`, "Not covered yet"). R2 charges nothing for downloads. The user chose a **public** bucket: it
holds only what pages already hand to anyone who opens the site; `archive/`, `dump/` and `tools/` stay private on GCS.

**The mirror below is transitional** (the user's decision, 2026-12-29; #755): it exists so GCS can stay the source of
truth through the switch and `SIGNING_MODE=cdn` stays a rollback. Don't build on it. About two quiet weeks after the
switch, everything that writes the served folders (the upload and version scripts, `check_store.py`, the exporters, the
signer, monitoring and the admin site, hasu-campus's `web_sync.mjs` / `web_sync_auto.mjs`) moves to writing R2 directly,
then the mirror is retired and, the user's call, the GCS copies and the Cloud CDN go. **Until then nothing may write a
served folder straight to R2**: the mirror deletes R2 objects GCS doesn't have and copies pointers (`campus-web/current.json`)
over from GCS, so a direct write would be undone within the hour. hasu-campus keeps uploading `campus-web/` to GCS.

```
upload ──▶ gs://hasu-archive-assets (still the source of truth; every script writes here)
              │ hasu-r2-sync (Cloud Run job): hourly over everything, and from update_asset_versions.py over changed folders
              ▼
         R2 bucket hasu-archive-assets (APAC) ── https://assets.hasu-archive.com (Cloudflare cache in front)
              ▲
browser ──────┘ direct links (/sign-prefixes names the domain with empty "signatures"), or the signer's 302 (SIGNING_MODE=r2)
```

**Cloudflare side** (account and the `hasu-archive.com` domain are the user's; zone on the Free plan). Set with the API
token in `~/.config/hasu/cloudflare-api-token` (account-level R2 edit, zone settings, DNS, Cache Rules, Transform Rules, WAF);
since 2026-12-30 described in `services/cloudflare/` ("Cloudflare as code" below), which is where to change it:
- Bucket `hasu-archive-assets`, Standard, location hint **APAC**: on Dec 26–29 about 80% of the CDN's bytes went to Asian
  edges (Hong Kong 42%, Osaka 16%, Tokyo 14%, then Singapore, Bangkok, Taipei). A bucket's location can't change.
- Custom domain `assets.hasu-archive.com` (min TLS 1.2); `r2.dev` access stays off.
- CORS as on the GCS bucket: GET/HEAD from `*`, `Range` allowed, Content-Type/Length/Encoding/Range and Accept-Ranges
  exposed, max age 3600.
- Cache Rules: everything cached at the edge for 7 days, keyed on the full URL (so `?v=` busts it), browser TTL from the
  object (`max-age=604800`), a 4xx for 60 s, never a 5xx; URLs without `v=` an hour at the edge; last (a later rule
  wins), `/campus-web/current.json` never cached (since 2026-12-30, below).
- Transform Rules: `Timing-Allow-Origin: *` (the load reports' sizes), and `Cache-Control: public, max-age=3600` on
  200s without `v=` (an unversioned R2 URL never changes, unlike the hourly GCS links it replaces; a Cache Rule's browser
  TTL can't shorten a longer origin header), except `/campus-web/current.json`.
- **The campus pointer** is the one unversioned file that changes. Until 2026-12-30 the two rules above kept it an hour at
  the edge and in browsers (`cf-cache-status: HIT`, `age: 1739` seen), so a re-point or rollback took up to an hour to
  reach the beta. Since 2026-12-30 (~23:00 UTC) it bypasses the cache and keeps R2's `no-store` (copied from GCS by the
  mirror): checked with curl, `cf-cache-status: DYNAMIC`, `cache-control: no-store`, through the signer's 302 too, while
  another unversioned file still gets `public, max-age=3600`. A new pointer reaches R2 when hasu-campus's `web_sync`
  runs the mirror over `campus-web` (about 2 minutes), and the beta plays it on its next load.
- A 404 from R2 is Cloudflare's own HTML page (`text/html`, no `Cache-Control`, CORS headers as for a 200), so a
  Unity file requested before the mirror copied it fails as "Unable to parse …", not as a 404. The edge keeps it 60 s
  (checked 2026-12-30: `HIT`, then `EXPIRED` and refetched after 70 s). A campus build checked through R2 before the
  mirror had it still failed under the same `v=` about 50 minutes later, while curl got 200: that copy was kept by the
  browser (its profile's cache or Unity's IndexedDB cache, not narrowed down), not by the edge. hasu-campus has run
  the mirror before its checks since its #210.
- Smart Tiered Cache on.
- The zone's own settings (the user, 2026-12-30 morning; checked by API at 08:53 UTC): DNSSEC on (`pending` at the
  registry then), Always Use HTTPS, minimum TLS 1.2, SSL `full`. The domain sends no mail, and says so: a null MX
  (`MX 0 .`), SPF `v=spf1 -all`, DMARC `p=reject; sp=reject; adkim=s; aspf=s`. The only other record is the R2 custom
  domain's `assets` CNAME.
- Two WAF rules, made 2026-12-29 **disabled**, to enable at the switch (curl checks like `check.sh` would be blocked
  before it). Measured on 6 h of Cloud CDN logs (Dec 26, 27 and 29; 246k requests, 1,888 IPs), each IP's busiest 10 s:
  real browsers median 45–49, p90 306–322, max about 1,200–1,500 (iPhones loading a live or a story set reach
  1,100–1,250); a crawler `archive-mirror/1.0` from one IP made 14% of all requests at 3,444 per 10 s;
  `hasu-archive-personal/1.0` came from about 1,470 rotating IPs at ~5 requests each. With the signer's
  `hasu-web-reader-mirror/1.0` and `hasu-web-reader-inventory/1.0` (#752) and a `node` client, none sends a `Mozilla/`
  user agent.
  - Custom rule (Block): `http.host eq "assets.hasu-archive.com" and not starts_with(http.user_agent, "Mozilla/") and not
    cf.client.bot and not starts_with(http.request.uri.path, "/gacha/og/")`: link previews (`gacha/og/`, e.g.
    Twitterbot, whose user agent has no `Mozilla/`) and verified bots pass. Our own tools that fetch assets must send a
    `Mozilla/` user agent (`compare_story_youtube.py` does); the mirror uses the S3 endpoint, not this domain.
  - Rate limiting (the Free plan's one rule: path and verified-bot fields only, counted per IP and data centre, 10 s
    window, 10 s block): 2,500 requests per 10 s on every path, about 1.7× the busiest real browser. A backstop: on its
    own it only halves `archive-mirror`.
  - Left out: a Referer rule (the crawlers already fake `Origin`, so it stops nothing, and it risks the installed app
    and embeds), and Bot Fight Mode (it can challenge asset fetches, and no rule can skip it).

**Cloudflare as code** (since 2026-12-30, #757). `services/cloudflare/` describes everything above in Terraform
(1.17.3, the cloudflare provider 5.30.0): the bucket and its custom domain, CORS, the four rulesets, Smart Tiered Cache,
the zone settings, DNSSEC and the three mail records. Not in it: the custom domain's CNAME (Cloudflare's, read-only)
and the bucket's r2.dev address (off, R2's default; the provider can neither import nor read it).
- **Applied only from GitHub Actions** (`.github/workflows/cloudflare.yml`). A plan runs on every PR that touches the
  folder (the job summary shows it) and every morning at 06:23 UTC, which fails, and so emails the user, when Cloudflare
  and the repo differ. Apply: Actions → Cloudflare → Run workflow on `main` with "apply" ticked, **only with the user's
  OK**; the apply job waits in the `cloudflare` environment for an approval, plans again, and applies only if that plan
  is the one its plan job showed (else it stops: run it again). `.terraform.lock.hcl` pins the provider's hashes, and CI
  runs `init -lockfile=readonly`: after changing the provider version, run `terraform providers lock
  -platform=linux_amd64 -platform=darwin_arm64` and commit the file.
- **Plans on the Mac**: Santa allows the HashiCorp-signed `terraform` (the user, 2026-12-30; kept in
  `~/.cache/hasu-tools/terraform-1.17.3/`), but the provider is only ad-hoc signed and Santa kills it (exit 137) until
  its SHA-256 is allowed too, again for each provider version. Then, in `services/cloudflare/`: `terraform init`, and
  `CLOUDFLARE_API_TOKEN=$(cat ~/.config/hasu/cloudflare-api-token) terraform plan -lock=false`. Never `apply` locally.
- **No state is kept** (the user's choice): every run imports everything from `imports.tf`, so nothing is stored,
  locked or left stale by another session's run. Removing a whole resource from the config doesn't delete it in
  Cloudflare (remove it there too); a new one is created by its first apply and then needs an import block. A rule
  removed from a ruleset is deleted normally, since the whole ruleset is one resource. Rules keep their ids through `ref`.
- **The bucket's CORS can't be imported**: a `check` compares the live CORS with `r2.tf` on every plan (a failing check
  fails the daily run), and only the apply job writes it (`-var apply=true`, the same PUT each time).
- **Tokens**: the repo secret `CLOUDFLARE_PLAN_TOKEN` is read-only; `CLOUDFLARE_APPLY_TOKEN`, the edit one, is a
  secret of the `cloudflare` environment, which only `main` can deploy to, so a PR's workflow never sees it. Both are
  custom tokens with the same six permissions, Read for the plan token and Edit for the apply token (dashboard names;
  checked against Cloudflare's OpenAPI `x-api-token-group` per endpoint, 2026-12-30): Account › Workers R2 Storage (the
  bucket, its CORS and custom domain); Zone › Zone Settings (the three settings, Smart Tiered Cache), DNS (records,
  DNSSEC), Cache Rules, Transform Rules, Zone WAF (custom and rate-limit rules), the zone `hasu-archive.com` only.
- **Don't change the zone with curl any more**: a ruleset write replaces its whole list, and the next apply would undo
  a hand edit. If something has to change by hand in a hurry, put it in `services/cloudflare/` straight after; the
  morning plan fails until then.

**The mirror** (transitional, above; `services/r2-sync/sync.py`, deployed by `services/r2-sync/deploy.sh` as the Cloud Run job `hasu-r2-sync`,
2 vCPU / 4 GiB, its own account `hasu-r2-sync` with `storage.objectViewer` on this bucket and the secrets
`hasu-r2-access-key-id` / `hasu-r2-secret-access-key`: an R2 Object Read & Write token on the bucket, also in
`~/.config/hasu/r2-access-key-id` and `r2-secret-access-key`). It copies the stored bytes (`raw_download`; GCS would
decompress gzip-encoded objects for a client that doesn't ask for gzip) with Content-Type, Content-Encoding,
Cache-Control, Content-Disposition and Content-Language, and sends the GCS MD5 as Content-MD5, so R2 refuses a copy that
doesn't match. A file has changed when its GCS MD5 isn't its R2 ETag (R2's ETag is the MD5 of a single-part upload; every
copy is one, as the largest served file is 137 MiB). It deletes what GCS no longer has (a full run at most `--max-deletes`, 2000;
none in a run where a copy failed), lists R2 before GCS (so a file another run copies in meanwhile isn't taken for a
deleted one), and copies `current.json` pointers last, only once everything else went in. One JSON line per run (`"event": "r2-sync"`) in the job's log.
- `scripts/update_asset_versions.py` runs it over the folders whose versions changed and waits, before writing the
  tables: a page given a new `v` before R2 has the file would get the old one under the new URL, kept for 7 days.
- An hourly Cloud Scheduler trigger (`hasu-r2-sync-hourly`, :17) runs it over everything: direct `gcloud storage cp`
  uploads, the campus walk's builds (not in the version tables), deletions.
- By hand: `gcloud run jobs execute hasu-r2-sync --project=hasu-archive --region=us-central1 --wait
  [--args=^|^--dirs=live/x,3d/y]`, or locally `uv run services/r2-sync/sync.py [--dirs …] [--check-headers] [--dry-run]`.
- The local store keeps GLBs, KTX2, JSON and chunks **decoded**, the bucket encoded: never fill R2 from
  `public/assets/`.

**Checked 2026-12-29** on 15 real files (Brotli and gzip GLBs, gzip KTX2/JSON/lip chunk, m4a up to 137 MB, mp4, webm,
WebP, a campus bundle; `.inspect-tmp/gcp-cost/r2-test/check.sh`): byte-identical bodies, `Content-Length` and
`Content-Encoding` passed through (so `src/engine/download.ts`'s progress still works), 206 Range responses from cache,
CORS preflight for `range`, and, in Chrome from the site's origin, Brotli/gzip decoding and Resource Timing sizes.
`<audio>`/`<video>` playback needs real Chrome and iPhone Safari (the VS Code browser plays neither AAC nor WebM).

**Switched 2026-12-30 08:40 UTC** with the user's OK (signer `00024-8xw`), after: the full copy (159,681 files,
53.2 GB, 0 errors, 73 min), a `--check-headers` run (160,165 of 160,165 match), the hourly trigger, both WAF rules
enabled (curl → 403, a browser and Twitterbot on `gacha/og/` → 200), and Chrome on a story part and a live, first
through a local r2-mode signer, then on the deployed site: every asset from `assets.hasu-archive.com`, none failed, the
live's `audio.m4a` playing. iPhone Safari wasn't checked before the switch (the user's call; the rollback is one setting).

The steps, for a rollback and the record:
1. Make sure the mirror is current (`--check-headers` once) and the hourly trigger is on.
2. Enable the two WAF rules (done 2026-12-29 with a curl `PATCH`; since 2026-12-30 set `enabled` on them in
   `services/cloudflare/rules.tf` and apply, "Cloudflare as code" above. They stay on through a rollback to `cdn`, which
   doesn't use this domain).
3. Move the signer:
```sh
gcloud run services update hasu-asset-signer --project=hasu-archive --region=us-central1 --update-env-vars=SIGNING_MODE=r2
gcloud run services update hasu-asset-signer --project=hasu-archive --region=us-central1 --update-env-vars=SIGNING_MODE=cdn  # rollback
```
   and make `env.yaml` match. From then on the signer hands out no GCS or Cloud CDN links (dev-key prefixes aside,
   none set), which ends the crawls' GCS egress (#752). Pages pick up the new `/sign-prefixes` answer on their next
   load (it's HTTP-cached up to an hour); until then they keep building CDN links, which keep working.
4. Keep the Cloud CDN and its signing key for two quiet weeks (the rollback needs both), then remove the load balancer
   and retire the key. Don't release the CDN's IP without the user's word.

**Cost** (Cloudflare's prices on 2026-12-29): storage $0.015/GB-month for subscriptions started before 2027-01-01 until
2027-03-15, then $0.0185; Class A (writes, lists) $4.50 per million, Class B (reads, HEADs) $0.36 per million, with 10 GB,
1M and 10M a month free; no egress fees. Only cache misses reach R2. The hourly run lists the bucket (about 160 Class A
list calls), so 115k a month.

## GCP drift

`uv run scripts/gcp_drift.py` (since 2026-12-31, #757) lists where project hasu-archive differs from the repo, one line
each, and exits 1 if anything does. Read-only, with your gcloud account; about a minute. Run it after changing anything
by hand (a `SIGNING_MODE` flip, a scheduler paused in the console) and make the repo match, and before a deploy from a
checkout you aren't sure of. 2026-12-31: no differences. The Cloudflare side has its own check ("Cloudflare as code").

It reads what the repo says from the scripts that set things up, so nothing is written twice:
- **Cloud Run**: every `services/*/deploy.sh` with a `gcloud run [jobs] deploy` (2026-12-31: hasu-asset-signer,
  hasu-admin, hasu-beta, the jobs hasu-r2-sync and hasu-cf-watch, and hasu-gp from `origin/beta`, where its deploy
  lives): the flags (service account, CPU, memory, concurrency, max instances, tasks, retries, timeout, public or not),
  env vars and secrets against `env.yaml` / `--set-env-vars` / `--set-secrets`, and that the latest revision is ready
  and serves all the traffic (a rollback with `update-traffic` shows up until the repo and a deploy catch up). hasu-admin's `ALLOWED_EMAILS` is only checked to be there (not in the
  repo, `services/admin/deploy.sh`). The Cloud Scheduler triggers in the same scripts: schedule, target, account, and
  that they aren't paused.
- **Cloud CDN** (`services/cdn/setup.sh`): the backend bucket's cache flags and signing key, the certificate is active,
  every load-balancer piece exists, and the IP's hostname is still the signer's `CDN_BASE_URL`.
- **Cloud Monitoring** (`services/monitoring/`): every log metric, the log exclusion, every alert policy (enabled, with
  a channel) and the dashboard; a live `hasu_*` metric or alert policy the repo doesn't have is listed too. A live value
  may add server defaults; zero values the API leaves out count as zero.
- **IAM**: every `add-iam-policy-binding` in `services/*/*.sh` (and hasu-gp's) is live; on every bucket a script grants
  on and every secret, a member no script grants is listed, conditional grants included (legacy
  `projectOwner/Editor/Viewer` members aside).

Not checked: which code a service runs (deployed from source), secret values, bucket settings (location, uniform access,
public-access prevention), Cloud Run settings no deploy flag sets (request timeout, CPU boost), and project-level IAM
beyond the grants above.

**Why not Terraform for GCP** (#757): the services deploy from source with `gcloud run deploy`, and settings get flipped
by hand in a hurry (`SIGNING_MODE`); a Terraform `apply` would revert those, or Terraform and `deploy.sh` would both own
the same thing. Several sessions work here at once, and a replace could release the Cloud CDN's IP, which must never
happen.

## Deploying the site

Push to `main`, or run the workflow by hand. The workflow runs `npm ci`,
the signer tests, and `npm run build` with `VITE_BASE_PATH=/hasu-web-reader/` and
`VITE_ASSET_BASE_URL=<signer>`, then publishes `dist/` to Pages. Assets are fetched from the
bucket at runtime, so a new asset works without a deploy. A deploy that includes the regenerated
`src/assetVersions.ts` is what makes browsers pick up a re-uploaded file straight away. New or
rebuilt scenario JSON in `public/data/` always needs a deploy.

The beta (`docs/beta.md`) isn't on Pages: `services/beta/deploy-site.sh`, run by hand from the `beta` branch, builds
it with `VITE_BETA=1 VITE_BASE_PATH=/` and the same signer, and uploads `dist/` to `gs://hasu-archive-beta/site/`.

## Gotchas

- The bucket and the signer have had their own project (`hasu-archive`, same billing account) since 2026-12-15. Don't
  create or delete GCP projects without asking the user: the account is near its project quota, and a deleted project
  keeps counting against it for 30 days.
- Never fetch from or point at hamproductions' `llll-card` bucket. Missing assets get exported
  from the raw game data (`dump/` in this bucket, extracted under `data-inspect/`) and uploaded.
- Run exporters from an up-to-date `origin/main` before uploading; stale checkouts have
  overwritten good exports in the bucket before (see `docs/live-viewer.md`, "Which lives we have").
- `public/assets/` is git-ignored. Never commit assets, and don't put game renders in the public
  docs bucket beyond what the docs link.
- **Deploy the signer only from a checkout with every route and prefix the site and the beta use.** Since #328
  (2026-12-21) `main`'s signer has the gacha's (`gacha/`, `PUBLIC_PREFIXES`, `/gacha-report`) next to its own viewer
  reports (#317); `beta` gets the viewer reports when it next merges `main`. `deploy.sh` refuses an `env.yaml` that would
  drop an `ALLOWED_PREFIXES` / `PUBLIC_PREFIXES` entry the live revision has (`ALLOW_PREFIX_DROP=1` to drop one on
  purpose); routes it can't check, so compare `server.mjs` too. hasu-admin is still built from `beta` (`main`'s has no
  Gacha tab yet). On 2026-12-21 a signer deployed from `main` for #317 (`00017-56c`) dropped `gacha/` and
  `PUBLIC_PREFIXES` again: the beta's gacha got 403s until `gacha/` was added back (`00018-mk6`) and #328 deployed.
  On 2026-12-20 a signer deployed from `main` + #113 (`00015-t2l`) dropped `gacha/` (403 for about 6 minutes, until
  traffic went back to `00014-bm9`), and its admin dropped the Gacha tab; both were redeployed from the merged `beta`
  (`00016-spr`, `hasu-admin-00009-kgd`). A traffic move with `--to-revisions` pins it: the next deploy then needs
  `gcloud run services update-traffic … --to-latest`.

## Keeping this doc current

A project hook (`.claude/hooks/asset-doc-reminder.sh`, registered in `.claude/settings.json`)
reminds Claude Code agents to check this doc after they upload to or delete from the bucket, run
`upload_assets_gcs.sh` / `update_store_manifest.sh` / the signer's `deploy.sh`, or edit
`services/asset-signer/`, `src/remoteAssets.ts`, the upload/cache/version scripts or the Pages
workflow.
Update this doc when a top-level folder or a folder layout changes, when the signer's env, prefixes,
hosts or IAM change, or when the counts drift noticeably. Downloads and small uploads into existing
folders don't need an edit.

Refresh the counts and sizes in the organization table with:

```sh
B=gs://hasu-archive-assets
for p in 3d story sound bgm assets live pjsk archive/hls archive/alst dump tools docs; do (
  n=$(gcloud storage ls -r "$B/$p/**" | grep -vc '/$')
  s=$(gcloud storage du -s "$B/$p" | awk '{printf "%.1f GB", $1/1e9}')
  echo "$p  $n objects  $s" ) & done; wait
```

and update the "Checked against …" date at the top.
