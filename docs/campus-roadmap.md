# Campus walk: roadmap

(Moved back here from hasu-campus's `docs/campus-roadmap.md` on 2026-12-31, as it stood at hasu-campus 5a1c54a, when
hasu-campus was wound down and archived (hasu-campus `docs/wind-down.md`). It had gone there from this repo on
2026-12-22. The text is hasu-campus's, written while the walk was Unity's, with its references rewritten for here:
- `hasu-campus#N` is an issue or PR in [coolguy5530/hasu-campus](https://github.com/coolguy5530/hasu-campus) (archived,
  still readable); `#N` is this repo's.
- The issues still open on 2026-12-31 moved here into the **Campus walk** milestone, renumbered: hasu-campus 8→#974,
  11→#969, 13→#970, 56→#972, 69→#971, 86→#977, 88→#973, 93→#978, 103→#980, 120→#981, 132→#982, 182→#975, 185→#983,
  198→#967, 217→#976. The rest were closed there: the Unity-only ones, and those the three.js walk had already done.
- Paths under `Assets/`, `tools/`, `Local/`, `data/campus/`, and its README and CLAUDE.md are hasu-campus's (read them
  with `git -C ~/github/hasu-campus show origin/main:<path>`); `src/…`, `public/…`, `scripts/…` and `docs/…` are this
  repo's, except where a doc is named as hasu-campus's. The three.js port's plan is [docs/campus-port.md](campus-port.md).)

The campus walk's milestones and where each stands (the user asked for one place to track them, 2026-12-22). How it
works is in `docs/campus.md`; the open work has GitHub issues in this repo's **Campus walk** milestone. Update a row's
status in the same change that moves it. **(ask)**: needs the user's go-ahead first (a new row in
`docs/data-not-from-the-dump.md`, or a bucket write).

| # | Milestone | Status | Issue |
| --- | --- | --- | --- |
| M1 | v1: the campus at night, walking and running, the members you meet, their story lines, minimap | in beta (2026-12-22, `agents/campus-walk`) | PR #418 |
| M2 | Play as anyone: a character menu; talks become real exchanges between you and her | in progress (pair talks done 2026-12-22; Unity character menu done 2026-12-23; the browser's menu left) | hasu-campus#9 |
| M3 | Rooms and wardrobe: each member's room to walk into; her wardrobe opens the costume changer | done in Unity (2026-12-23): rooms, the way in and out, a wardrobe in all 11; the browser's rooms not started | hasu-campus#10 |
| M4 | More places and seasons: doors into the story's interiors and the two music halls in their dated versions | Unity walk (2026-12-25, `m4-places-seasons`): doors from hasu-campus#54's halls, the campus and the club room; the halls and story sets by season / date; Places (P) as a map of the campus with the halls' floor plans (2026-12-28, hasu-campus#143); the browser's not started | hasu-campus#4 |
| M4 | The campus by day and through the year: the K clock's morning, day and dusk; December's snow, the other months green, spring's blossom | Unity walk (2026-12-28, `campus-day`): merged (2026-12-29, PR hasu-campus#167): stage 38 relit with its own shaders, 蓮を散歩's lights, the yard's sky, stage 33's blossom and stage 04's petals; the story ground's versions by the clock's hour | PR hasu-campus#167 |
| M4 | Student council room (生徒会室) at warm dusk | Unity walk (2026-12-24) | hasu-campus#33 |
| M4 | One campus: the story's courtyard and gate laid on stage 38 by season, no separate story gate and courtyard | Unity walk, merged (2026-12-29, PR hasu-campus#159); the browser's not started | hasu-campus#144 |
| M3/M4 | Walk through the school entrances and along the corridors to all twelve rooms | Unity walk (2026-12-24) | hasu-campus#52 |
| M3/M4 | Sachi seated in the council room; a member's room starts just inside its front door | Unity walk (2026-12-25) | hasu-campus#58 |
| M3/M4 | Story costumes' hair and skirts (UTJ SpringBone) | Unity walk (2026-12-25) | hasu-campus#75 |
| M3/M4 | Seated cloth: a seat under seated skirts | Unity walk, UTJ (2026-12-26); MagicaCloth not yet | #973 |
| M5 | Lines with their motions and expressions | done in Unity (2026-12-27, PR hasu-campus#124): talks with you play each line's story motion and expression on her and you (`TalkStaging`, `StoryEmotion`); voice and lip flap are M5b; the browser's needs the new `data/campus/` copied over from a hasu-web-reader session | hasu-campus#3 |
| M5b | Lines' voices and the story's A/B lip flap | done in Unity (2026-12-28, PR hasu-campus#130): each talk line plays its story voice, and the speaker's mouth flaps while it's audible (`CampusVoice`, `StoryEmotion`'s PlayABLip); the voices are Ogg copies in `Local/voice/` (`tools/make_talk_voices.py`) | hasu-campus#126 |
| M5c | The story's blush and tears on the talks' faces | done in Unity (2026-12-28, PR hasu-campus#156): each line's tears play on the character's own tears prefab (`StoryTears`: the game's TearsHandler on its Animator), and its blush is set as the game sets it (`FaceFlush`), which the game's shaders don't draw | hasu-campus#128 |
| M5d | The members' own chats play their lines' motions, expressions and voices | done in Unity (2026-12-29, PR hasu-campus#152): a chat within the near LOD of you plays each line's story motion and expression on both (`TalkStaging.BeginChat`; seated, walking and lying motions left out, in talks with you too), the one you overhear is voiced from the speaker, and its lines move on as the reader's auto mode does (`CampusLiving.LineSeconds`) | hasu-campus#127 |
| M6 | A living campus: members walking on a day's schedule | Unity walk (2026-12-25, hasu-campus#50): NavMesh walking on a 4-slot, 64-minute school day (48 until hasu-campus#144), pair meetings with the story's exchanges at that place, LOD; the browser's version not yet (it needs the new `data/campus/` copied over from a hasu-web-reader session) | hasu-campus#5 |
| M7 | Performances on the campus; The Buds' crowd | in progress: The Buds' crowd (hasu-campus#7, Unity `CampusCrowd`: off while roaming, `B`/HUD opt-in, walk-through, off by default on phones; user's decisions 2026-12-25); performances (hasu-campus#6 / hasu-campus#34): The Buds after Snowmelt's show calls its performance hook and plays its penlights and triggers (M17a, in review) | hasu-campus#6, hasu-campus#7 |
| M8 | Story quests: the chapters as quests with waypoints, chapter 1 first | scoped | #969 |
| M10 | Minigames from the story: brewing tea, fishing, carrying boxes, rafting, where the story has them | done in Unity (2026-12-25): tea (hasu-campus#61), boxes (hasu-campus#74), fishing (hasu-campus#80), rafting (hasu-campus#40), on one minigame interface (hasu-campus#36); rules borrowed, rows approved; their HUDs redone in UI Toolkit in the game's rhythm-game look, with the text guide's words and key caps first across the campus (hasu-campus#70) | hasu-campus#12 (hasu-campus#36–hasu-campus#40) |
| M10e | The minigames' hosts: a member by each minigame's way in who asks you along, in place of its disc | done in Unity (2026-12-29, PR hasu-campus#184): Rurino and Kosuzu by the lake, Kozue in the club room, Kaho at her door (Hime, Sayaka and Sayaka while you walk as them), composed lines in Japanese and English with their expressions, unvoiced, the minigame offered on the last; plan, hosts and lines approved (the user, 2026-12-29) | hasu-campus#176 |
| M11 | The rhythm game on a stage, the live behind the notes (flagship) | idea **(ask)**; charts to decode first | #970 |
| M13 | Scenes in place with the story's own cameras: roaming blends into the scene's shot, no jump to the reader | done in Unity (2026-12-28, PR hasu-campus#155): talks with you blend into each line's story camera (its cuts, pans and depth of field), placed on the campus by one transform per talk, and back (`TalkCamera`); the members' own chats too when you ask (**Q** on their chip, hasu-campus#164); the browser's needs the new `data/campus/` copied over from a hasu-web-reader session | hasu-campus#15 |
| M12 | A Unity version, after browser v1 (the browser stays the shared-link version) | in progress (hasu-campus): faces (hasu-campus#1), talking, minimap, members near you, character menu (2026-12-23); walk and run on the story's own loops (no seam, run 2.87 m/s; 2026-12-23); a local Mac app: **done**, hasu-campus#115 (2026-12-27: `tools/build_mac.mjs`, the bundles re-marked for macOS, the private pieces left out; hosting it later, hasu-campus#114) | hasu-campus#14 |
| M12w | The Unity walk in a browser, as a WebGL build (instead of rebuilding its features in the site's three.js campus) | **retired** (the user, 2026-12-31): the walk moves to three.js on the site instead (M20), the beta's computers play the three.js walk, and hasu-campus's web build tools, automatic run and the player's web code are removed; the beta's `campus-full.html` keeps playing the last build in `campus-web/` until a hasu-web-reader session removes it. Before that, **on the beta** (2026-12-28): the site's `campus-full.html` plays the walk from `gs://hasu-archive-assets/campus-web/` through the signer's prefix signatures (#693, #695), and replaces the three.js campus walk on desktop (the user, 2026-12-28); built from the game's Android bundles (`WebGLBuild.Walk`, `tools/package_web.py`; README, "The web build"), stage 38 and the members drawn as the editor's (hasu-campus#119, hasu-campus#123), the eyes without their highlight; the small files before the walk 46 MB of them (617 files), the voices, faces, crowds and scenarios (162 MB) fetched once it's up (2026-12-30: at 50 Mbit/s the walk is up in 40 s instead of 62), kept in the browser after; **the Fes×LIVE concerts on the web** (2026-12-28, hasu-campus#139): all twenty, their recordings and audio streamed from the archive's bucket (`live/`) through URLs the page signs (`window.hasuAssetUrl`, a hasu-web-reader change to `campus-full`), checked in headless Chrome against the real bucket at stage 38, both halls and the dome; Hikari and Hana Sakeba not on the web (private music); phones not yet. Kept in step with main by `tools/web_sync.mjs`: it builds what changed, checks it in headless Chrome with numbers, and uploads only the changed files after the user's OK; the version goes to hasu-web-reader as a handoff (hasu-campus#138); each upload goes in a new folder, `campus-web/<build id>/`, the unchanged files copied inside the bucket, never into the folder the beta plays (an in-place upload had the CDN mix two builds until the redeploy), and the handoff has hasu-web-reader point `campus-full` at it, redeploy, then remove the old folders (2026-12-28); then `campus-web/current.json` points the beta at a build, written by `--upload` after the folder's CDN check, so a release needs nothing from hasu-web-reader once its page reads it (one switch, asked by the handoff); `--point <build id>` rolls back (hasu-campus#165, the user, 2026-12-29); one `web_sync` run at a time in its worktree, which it checks out itself (hasu-campus#187); since 2026-12-29 a launchd agent on the Mac builds, checks and uploads the newest main at most every 3 hours, removes the old folders but the last few, and leaves pointing the beta to the user's OK (hasu-campus#188); a place's bundles download together, up to 32 at once (hasu-campus#145: the walk ready in 46–65 s against 88–132 s with 100 ms of latency), and the page's bar follows the start step by step; the members near her built three at a time, and one whose costume didn't load tried again (hasu-campus#149: with hasu-campus#145, the first in 8.5 s and five in 17.5 s after the walk is ready, against 26 s and more than 90 s, at 120 ms of latency). It loads in a background tab too, and logs each step of its start with its time (`[campus] start: …`, hasu-campus#146) | hasu-campus#119, hasu-campus#123, hasu-campus#137, hasu-campus#138, hasu-campus#139, hasu-campus#145, hasu-campus#146, hasu-campus#187, hasu-campus#188, hasu-campus#215 |
| M14 | Bloom Garden Party on the sports field, with three sets to cycle through | Unity walk (2026-12-23); a switch under the season / date's months turns it and the 2nd hall's 39 on or off together (2026-12-29); the 蓮を散歩 mirror's stage in place of ours, with its festival and fairy lights (hasu-campus#177, Mac only for now) | hasu-campus#19 |
| M15 | Hikari no Naka de Hana Saite at the outdoor amphitheater | Unity walk (2026-12-24) | hasu-campus#28 |
| M16 | Start Hikari at the amphitheater and watch the stage change with the song | Unity music and lights (2026-12-24), movie camera, 3D gallery and eight-member dance with planted feet and fitted framing (2026-12-25), named shot by shot in all 40 dancer shots (2026-12-25), audited frame by frame, close-ups sized from the eyes and overlaid on the film to under 0.5% of member-frames off, the set rearranged to the film's, with the lower canopy of shots 7-9 on the show's clock and arranged shot by shot (2026-12-26), the film's clear sky, dark hills, wall, step and blossom colour during the show (2026-12-27). **The dancers are on the `film-dance` branch, not main (the user, 2026-12-28): main's show plays with the stage empty.** Since 2026-12-31 its branches are this repo's `hasu-campus/<name>` (M19, "Where they are now"), and the user keeps the dances for the site (the issues moved here). | hasu-campus#35, hasu-campus#53 |
| M17 | Start recorded Fes×LIVE performances at their own walkable stages | M17.0 done (2026-12-25, hasu-campus#72): the shared performance framework, Hikari its first show; M17a done (2026-12-25, hasu-campus#76): The Buds after Snowmelt's six songs on stage 38 from the recording; M17d done (2026-12-27, hasu-campus#85): the 1st music hall's four concerts; M17b done (2026-12-27, hasu-campus#98): The Buds' songs' own timelines from the game's bundles (lighting, moving lights, follow spots, song cameras, projection); M17c done (2026-12-27, hasu-campus#122): the 2nd music hall's eight concerts, 竜胆祭 and Bloom Garden Party with their own lighting; M17e done (2026-12-27, hasu-campus#134): the seven concerts at the six off-campus venues, through Places' "Fes×LIVE venues" card; on the web build too (hasu-campus#139, M12w); scoped (2026-12-25): seven steps, Otome Anthology first, off-campus venues reachable | hasu-campus#34, hasu-campus#63–hasu-campus#68, #971 |
| M18 | Hana Sakeba Yume Kakeru on the field stage: the movie's opening MV in 3D, like M16 | PR 1 merged (2026-12-26, hasu-campus#91): the show on the field stage, the film's 110 takes, the curtain's cues, the school yard's day. PR 2 merged (2026-12-26, hasu-campus#101): the eleven's dance fitted from the film (`tools/movie/`, `MovieDance`). PR 3 merged (2026-12-26, hasu-campus#104): the stage re-keyed to where the film shows the members, feet that don't slide, film limb lengths. PR 4 merged (2026-12-26, hasu-campus#106): names that stay on their girl, steadier feet and faces; overlay 1.27% of the width as drawn, toward 0.5%. PR 5 merged (2026-12-27, hasu-campus#125): every take checked against the film, its camera corrected, Rurino and Hime the right way round, the members at their own proportions. Hikari onto the shared pieces is #980. **The dancers are on the `film-dance` branch, not main (the user, 2026-12-28): main's show plays with the stage empty.** Since 2026-12-31 its branches are this repo's `hasu-campus/<name>` (M19, "Where they are now"), and the user keeps the dances for the site (the issues moved here). Since hasu-campus#177 the show plays on the mirror's stage, its shots not fitted to it again. | #977 |
| M19 | A human-motion prior learned from the members' own concert motion, for the film dances | PR 1 merged (2026-12-27, hasu-campus#121): `tools/motion_prior/`, the concerts' songs on the film's clock (33 member-hours), their ranges, speeds and couplings, and a score of how human a film track moves. Hana Sakeba's arms sit at the resting pose in 69% of shown frames and its torso is out of the concerts' range in 11%; Hikari's legs reach a quarter of the concerts' fast speeds. PR 2 merged (2026-12-28, hasu-campus#131): the learned prior and the unison cue in M18's fit (`fit.py --prior`). Unity's overlay goes from 1.61% to 1.53% held back, arms at rest from 69% to 39%, and the spine out of range from 11% to 0.3% **Moved to the `film-dance` branch with the dancers (the user, 2026-12-28): it isn't on main.** Its branches are this repo's `hasu-campus/<name>` since 2026-12-31 (M19, "Where they are now"). | #981 |
| M20 | The walk in three.js on the site: the Unity walk's campus-only systems ported into hasu-web-reader, beside the site's toon material, cloth, faces, concerts and story staging (Hikari's set left out) | **in progress** on the beta since 2026-12-30 (planned by the user that day): [docs/campus-port.md](campus-port.md), 33 items in three phases, about 80–90 PRs, eight decisions (D1–D8) before phases 2 and 3, all answered 2026-12-30; each item's port is recorded in `docs/campus.md`; ported from hasu-web-reader sessions, each reading the Unity walk's C# on hasu-campus's `origin/main` as its reference; the beta's computers play the three.js walk since 2026-12-31, so the Unity web build was retired that day (M12w: no new builds, the last one left in the bucket until hasu-web-reader removes it) | #967 |
| Wind-down | hasu-campus frozen and wound down: what's still alive moves to hasu-web-reader, then the repo is archived | **started** (the user, 2026-12-31): [hasu-campus `docs/wind-down.md`](https://github.com/coolguy5530/hasu-campus/blob/main/docs/wind-down.md); the tracking moved here that day (this roadmap, [docs/campus-port.md](campus-port.md), the open issues) | – |

## M19 — A motion prior from the concerts (#981)

**On the `film-dance` branch, not main (the user, 2026-12-28: the film dances look wrong).** With the M16 and M18
dancers, its tools and the fit's hookup moved there; main's shows play with the stage empty. Dance work is based on
`film-dance`.

**Where they are now (2026-12-31):** hasu-campus's `film-dance`, `campus/motion-prior`, `campus/motion-prior-model`,
`m16-hikari-show` and its `campus-hikari-*` and `campus-hanasakeba*` branches are copied into this repo as
`hasu-campus/<name>` (31 branches; their authors rewritten to coolguy5530, so the hashes differ from hasu-campus's).
They carry hasu-campus's own history (Unity C#, `tools/movie/`, `tools/hikari/`, `tools/motion_prior/`), unrelated to
this repo's: never merge them anywhere. The dances' local data (fits, dance `.bin`s, the motion prior) is in
`~/.cache/hasu-campus/film-dance-local/`, never committed.

Follow-up to M16 and M18 (the user, 2026-12-27): the film dances don't move like people. The fit is scored on the
overlay, and its only human checks are hand-set: muscle boxes, fixed smoothing, a resting sway for hidden limbs. The
Fes×LIVE recordings are live motion capture of the members dancing, in the same Unity muscle space the fit writes. M19
learns from them, read in place from the site's store. Everything derived stays in `Local/` and `out/`.

The user's decisions (2026-12-27): Hana Sakeba first, the concert songs only (not the talk shows or story clips), its
own worktree, and the fit's hookup after the hanasakeba branch merges.

PR 1 merged (2026-12-27, hasu-campus#121; `tools/motion_prior/`, README there):
- `export.py`: the songs' spans while each member is on stage, cleaned as the viewer cleans them, on the film's clock.
  A song ends 15 s after its last sung line (karaoke.json), so the bows are left out. That's 590 spans and 2.84 M frames
  (33 member-hours). The held-out songs (by songId) hold 11.5% of the frames.
- `stats.py`: ranges, speeds, accelerations, couplings, left against right. Findings:
  - The left arm is the slower and more bent one, probably the microphone hand, so an arm prior should learn from the
    free arm.
  - The game's chest is exactly twice the spine and its upper chest stays at 0. MovieDance's rule is chest = spine and
    upper chest = half the spine.
  - Its shoulder and foot rules miss by more than the muscles' own spread. A linear fit on the 22 does better
    (0.27–0.40 against 0.37–0.67).
  - The 30 Hz recordings show 13% more 99th-percentile acceleration than the 15 Hz ones, so the scores' thresholds
    are scaled up by the 99.9th-percentile ratio.
  - The 2023 recordings' arm twist sits differently, so the twist channels' ranges leave them out.
- `score.py` / `chart.py`: a film track against the held-out songs (0.1–0.3% out of range, too fast or too sudden).
  - The film's spine is compared as the game spreads a bend over chest and spine.
  - **Hana Sakeba:**
    - arms at the resting pose in 69% of shown frames, at a median speed of 0.00×;
    - the spine out of range in 11% of frames and too sudden in 9%, at 3.9× the speed;
    - the head at 3.0× and sideways hip speed at 4.9×.
  - **Hikari:** arms at 1.2× (its beat prior); the spine out of range in 5% of frames at 4× the speed; the legs' fast
    speeds a quarter of the concerts'.

PR 2 merged (2026-12-28, hasu-campus#131; `fit.py --prior`, `hookup.py`, `model.py`, `train.py`, `unison.py`, `fitcheck.py`):
- a masked temporal VAE on 2 s windows of the 22 muscles and the root's rates, trained on the training songs;
- a `--prior` term in `tools/movie/fit.py`;
- muscle limits and smoothing scales from `stats.json`;
- hidden limbs from the model's infill instead of the resting sway;
- hidden arms also from the unison cue (`unison.py`, the user, 2026-12-27): the shown members' arms, the same or
  mirrored per take, weighted by how far they agree. In the concerts, where the shown members agree, it misses by 0.56
  of the song's average;
- tuned on the fit's held-out frames; before and after video.

- Measured for Hana Sakeba (2026-12-27), on the track merged in hasu-campus#125:
  - **The fit, on its held-back frames:**
    - all joints 10.47 → 9.74 px;
    - elbows and wrists 12.53 → 11.42 px;
    - its fitted frames unchanged at 6.44 px.
  - **Unity's bones against the film:**
    - 1.20% → 1.18% of the width on every named frame;
    - 1.61% → 1.53% on the held-back frames;
    - 1.01% → 0.96% against the smoothed film;
    - all joints 12.38 → 11.74 px, eyes 9.49 → 8.21 px.
  - **Feet:** planted feet slide in 0.7% of foot-frames, against 0.6% before.
  - **Against the concerts:**
    - arms at the resting pose 69% → 39%, the arms' typical speed 0.00× → 1.4×;
    - spine out of range 11% → 0.3% and too sudden 9% → 1.7%;
    - spine and head speed 3.9× / 3.0× → 1.6× / 1.8×.
  - **Weights:** natural 10, 25, 60 and unison 1 and 4 were tried. Past 25 the motion gets more like the concerts' but
    the fit loses the film's joints; a stronger unison pull bought nothing.
- **Unison is partial.** It guesses about a tenth of the arm-frames, the ones where the shown members agree; the prior
  moves the rest.
- **Not yet done (#982):**
  - MovieDance's chest rule (chest = spine, half on the upper chest) against the game's (chest twice the spine), which
    needs the fit's calibration redone;
  - the beat as a cue for hidden arms;
  - Hikari, through #980 or `tools/hikari/fit.py`.

## M18 — Hana Sakeba Yume Kakeru on the field stage (#977)

**The dancers, their tools and their tests below are on the `film-dance` branch, not main (the user, 2026-12-28);
main's show plays with the stage empty.** The branches are this repo's `hasu-campus/<name>` since 2026-12-31 (M19 below, "Where they are now").

Follow-up to M14 and M16: the second of the movie's MVs. ハナ咲けばユメ駆ける plays in the supplied movie from
10:50.82 to 14:15.51 (chapter 4). The clip M14's stage was modelled on (w1gp3F1zKS8) is the film from 1.31 s before it,
uncut: 25 six-second windows agree to the millisecond. The game has four cards for the song but no music, timeline or
MV, so the movie is the motion source ([approved](https://github.com/coolguy5530/hasu-campus/blob/main/docs/data-not-from-the-dump.md)).

- The film has about 117 shots, many under half a second. The plain frame-difference test from Hikari fires on
  flashes, so a cut counts only if the picture doesn't return.
- The 104th term's nine perform by unit. Edel Note join on the staircase after the curtain parts at 12:45, M14's
  cue, and then all eleven are on stage.
- The user's decisions (2026-12-25): the full MV in phased PRs; the song from a local .ogg; series 3033 for all
  eleven; no backup dancers or crowd; a daytime sky from the game if one exists.

Steps: PR 1 is the show on the field stage, with the camera fitted to the movie and the set and cues matched to the
film. PR 2 is the dance, on shared movie-MV pieces (`MovieTakes`, `MovieDance`, `tools/movie/`). Hikari moves onto
those pieces afterwards.

PR 1 (`HanaSakebaPerformance`, `HanaSakebaCamera`, `MovieTakes`):
- **Start performance** on the field in front of the runways' round ends. That's a metre past the curtain's reach,
  so E still works the curtain on the decks.
- The film's 110 takes from its frame times. Keys are estimated against an outline of the stage drawn over the frames
  (`tools/movie/wire.py`), and the wide ones are fitted to marked points (`tools/movie/solve.py`).
- The units dance at the runways' round ends: Cerise and DOLLCHESTRA on the middle one, Mira-Cra Park! on the one at
  x = +11.6.
- The curtain closes over the floral panel at 12:45.0 and parts on the staircase from 12:46.0 to 12:47.9.
- The crest above the arch is 1.45 m higher, as the wide shots have it.
- The day is the story's school yard set laid on the campus track.
- Close-ups are framed on where the members would stand; the dance's detected joints fit them in PR 2.
- The song (the fandom wiki's Ogg, 204.693 s, the user's link, 2026-12-26) starts at 650.820 s in the film: 25
  six-second windows agree to within the 8 kHz alignment's ±0.06 ms, with no edit between (PR 1 had the clip's first sample,
  1.31 s earlier).
- Left for later: the rose niches inside the staircase hall.

PR 2 (`tools/movie/`, `MovieDance`), the dance:
- Who is who, checked by eye in 87 of the 110 takes on 1024 px sheets in subagents. Izumi and Ceras were told apart
  by the game's face icons. The other takes are wide, empty or backup dancers only.
- Each member's size was measured from the game's avatars (`CampusHanaSakebaTest.MemberSpans`).
- Marks come from each member's apparent size, and from her eyes' spacing in close-ups.
- In 37 takes the film draws the members larger than the camera fitted to the set allows. The camera moves along its
  axis until they stand on a floor at their own height (the user's choice, 2026-12-26).
- Hikari's fit, for eleven, on the floors under them.
- Measured in Unity on the held-back frames: 17.1 px median for all joints and 7.5 px for the eyes, at 768 × 432.
  No pair of frames has both ankles sliding.
- Left for later: knees and ankles (36 px median: the foot contacts are planned from the marks, not the film's
  steps); the film's tightest close-ups (still framed looser); a beat-by-beat prior for hidden arms; the 23 unnamed
  takes; moving Hikari onto `tools/movie/` and `MovieDance`.

PR 3, matching the film:
- The stage where the film shows it: subagents read which part of the set each take's members stand on, and the
  camera is moved there, at the distance their size gives, with the push-ins and pull-outs their drift shows, then
  written into `HanaSakebaCamera.cs` (74 takes re-keyed, 40 of them densely; takes 0, 4 and 90 from marked set
  landmarks). Where the film still cheats the members' size, they're drawn by their own camera over the set's.
- Each member's own skeleton and ankle height, and her limbs at the film's lengths (the user, 2026-12-26).
- Feet planted where they hold still: they slide in 0.2% of foot-frames (12% before).
- A 1080p ViTPose+ pass for the landmarks.
- In Unity, against the film's joints: 1.52% of the width over every named frame (1.32% against the joints averaged
  over five frames), from 2.2%. The film's hip and knee marks wander 10 to 17% of a torso under the skirts, and
  0.5% is about the detector's own jitter, so 0.5% isn't reached on this measure yet.
- Also: PR 2's review fixes, which never reached main (its last commit wasn't pushed before the merge).

PR 4, the overlay (two rounds of subagent diagnosis over the worst takes, by error mass):
- Names stay on their girl: a name crosses a break in tracking only to a track that looks like hers (a backup
  dancer had taken Ceras's), and a named frame is dropped where its box swells into two girls or its head jumps.
- Joint offsets only where the detector marks a surface (eyes, shoulders, hips), shared and mirrored, a centimetre
  or two; the face rides on the head as the torso is lengthened, as in Unity.
- A low foot is planted only where the film's own ankle holds still, and a step follows the film's foot path.
- In Unity, Unity's bones as drawn: 1.27% of the width over every named frame (1.11% against the steadied joints),
  from 1.52%; planted feet slide in 0.3% of foot-frames. The fit alone is at 0.86–0.89%: the film's hip and knee marks (14 and 12 px) are
  the bulk, and lighter priors or more iterations no longer move it.

Where M18's overlay stopped (the user, 2026-12-26: accept about 1.2% for this pass), and what's left to try:
- Free collarbones and wider muscle ranges: re-sample the eleven avatars (`CampusHanaSakebaTest.Calibration`), two
  more channels per arm, a new track format. Likely 0.1 to 0.2% better.
- A silhouette score: the film's character masks against Unity's, instead of hip and knee marks the skirts hide.
- The full film render needs the Metal cache warmed from Terminal.app (`tools/warm_metal.mjs`); then a film-versus-
  Unity overlay video, privately, for a take-by-take look.
- Members the detector misses in big close-ups and turned away have no landmarks; they keep a carried mark.
- The members' overlay camera draws over set pieces in front of them, only where the film still cheats (one take).

PR 5, take by take against the film (the user, 2026-12-27: "did you actually try to match frame by frame"):
- The whole film rendered in Unity, frame for frame (`FilmFrames`, the cache warmed from Terminal.app). Each round,
  subagents compared all 110 takes' film and Unity frames side by side and graded them from 0 to 5.
- Rurino and Hime the right way round: the naming had called the pink-haired girl R, but the game's icons have
  Rurino (1033) blonde and Hime (1043) pink, so each was drawn as the other (measured from the hair at every R and H
  anchor). Also 127 more names from that review: a member is named in 75% of frames.
- Each take's camera turned, tilted, zoomed and raised as the reviewers measured it (`tools/movie/turn.py`, blended
  from a take's first key to its last where the film pans or pushes in), then the members re-placed and refitted.
  Mean grade 1.86, then 2.19 and 2.07 over two rounds; takes graded 0–1 went from 34 to 24–27.
- The stage-right takes 85, 86, 88, 96 and 97 stand on the deck in front of the wing niches, not on the staircase.
- The set's camera starts drawing 0.6 m out, so a lens among the flowers shows the members, not flat colour.
- The members keep their avatars' own proportions (the user, 2026-12-27: the film limb lengths of PR 3, which also
  moved the head, looked wrong). Their skeletons were within 3% of the film's spans without them.
- In Unity, Unity's bones as drawn: 1.21% of the width over every named frame (1.02% against the steadied joints;
  1.11% with the limb lengths on the same cameras), on many more named frames than PR 4's 1.27%; planted feet slide
  in 0.6% of foot-frames.
- The set's 0.6 m near plane also drops flowers the film keeps in front of the lens (take 14's roses); a per-take
  value would keep them.
- Left: close-ups aimed at nobody (takes 6, 18, 33, 44, 48, 67, 75, 93); the camera inside the deck's garlands and
  flower banks in some takes; members missing or extra in the wide takes; three takes that need re-staging, not a
  turn (71 and 109 look out from behind the members, 95 from the stage's other side); the members' camera still
  draws over the floral panel where they stand behind it (take 65); the take comments in `HanaSakebaCamera.cs` that
  name Rurino or Hime were written with the old naming and may have them swapped.

## M12w — The Unity walk on WebGL (spike, hasu-campus#119, hasu-campus#123)

(Past: the web build was retired on 2026-12-31 for the three.js port, M20. Its tools and the player's web code are in
the history, at `dac1365`; what follows is how it went.)

The user asked (2026-12-27) to put the current campus in a browser, and to scope a Unity WebGL build instead of
porting the Unity features to the site's three.js campus (still the M1 walk, ~1,500 lines against ~16,500).
The spike's code is on branch `m12-webgl-spike`, not merged:
- `WebGLProbe` loads stage 38 and Kaho over HTTP and logs a report;
- `Editor/WebGLBuild.cs` builds the player;
- `tools/webgl_probe.py` lays the bundles out;
- `tools/webgl_probe_shots.mjs` runs the player in headless Chrome;
- `make_manifest.py --platform android` writes the Android manifest.

**What it found**

| Question | Answer |
| --- | --- |
| The iOS bundles in WebGL | No. Their shaders are Metal only (platform 14). |
| Shaders a browser can run | The Android dump (`llll-assets-android.7z`, extracted outside git) carries GLES2, GLES3 and Vulkan variants of the game's own shaders. WebGL 2 uses the GLES3 ones. |
| Mapping the walk's assets to Android | All 582 groups. A bundle's file names (CAB-…, BuildPlayer-… for scenes) are the same on both platforms, so the iOS closures carry over. The Android files are found from their headers alone in about 1.5 min. |
| Android bundles in a WebGL player | Refused as they are ("File's Build target is: 13"). Re-marked to WebGL (20) with UnityPy, as `package_mac.py` re-marks iOS for macOS, all 312 of stage 38's and Kaho's load in 5.3 s with no failures. |
| A costume | Spawns in 1.6 s, at 65 MB and 16.7 ms a frame. No shader reports unsupported. The ASTC 6×6 textures are taken on Apple silicon. It draws grey with magenta eyes, with no shader errors, likely because stage 38's lighting isn't there; unverified. |
| Stage 38's scene | Every game scene stalled in the player while its objects integrated (`TimeSliceAwakeFromLoadQueue`, found with `tools/webgl_probe_stack.mjs`), with Android or iOS bundles alike (hasu-campus#119). Loading the dependency bundles' assets first (`LoadAllAssets`) opens it in 6.1 s: 309 materials, none unsupported, no errors, 157 MB, 16.7 ms a frame. |
| How it looks | The stage, as the editor's once each mesh's vertex data is copied from its bundle's `.resS` into the mesh (`webgl_probe.py --inline-meshes`); the streamed meshes drew as spikes and a magenta wash. The rainbow rings along the stage's front aren't lens flares: they're the scene's own pale-light particles (`VFX_pale_light_Gakuen`, URP `Particles/Unlit`, additive), which the Mac editor draws too (its walk, 2026-12-28); they fade in over about a second. The members are wrong (hasu-campus#123): the game's `MELPOT/Toon/UberToonShader` and `Character/ToonShader_*` draw her all in shade colour, with solid face layers and magenta eyes, while her meshes are right under URP Unlit. [Editor above, WebGL below, URP Unlit right](https://storage.googleapis.com/hasu-archive-docs/docs/media/campus-m12w-webgl-inline.jpg). |
| The player | 12.8 MB with Brotli (9.6 MB wasm), built in about 3 min. Unity's toolchain needed Santa approvals for this Mac (Lockdown), below. |

**Building it on this Mac.** Santa is in Lockdown mode, and the WebGL module's Emscripten tools are unsigned. Of its 132
binaries, 128 were "Blocked (Unknown)" and exited 137, from Terminal.app too. Appvote approvals for the dozen a build
calls, and for the editor's il2cpp, got it through. The editor with the module is a `cp -c` clone in
`~/.cache/hasu-campus/unity-2022.3.62f2-webgl/`, so the site's copy is untouched. Point `UNITY_EDITOR` at it for
`run_unity.mjs`.

**Before a full port**, each of these is its own question:
- hasu-campus#123, the look. Until stage 38 and a member draw as in the editor, nothing else can be judged: the walk, the
  places, the shows.
- The walk's loading. `BundleStore` would load a place's dependency assets at once before its scene (hasu-campus#119's
  workaround), which costs memory up front.
- Textures. Apple-silicon Chrome takes ASTC. Most Windows and Linux desktops don't, and Unity then decompresses to
  RGBA32 at four to eight times the memory.
- Loading. `BundleStore` and `HasuPaths` read files; a player reads URLs. That includes `data/campus`, the collision
  files, stage cameras, recordings and fonts.
- Audio. Safari doesn't play Ogg.
- The engine. MagicaCloth's jobs run single-threaded, and so does the NavMesh bake.
- Memory per place.
- Hosting is the user's decision and the site's work. The public site would serve the game's raw bundles,
  which it doesn't do today (it serves converted GLBs). That needs a new prefix in `gs://hasu-archive-assets` and the
  asset signer's `ALLOWED_PREFIXES`.
- MagicaCloth 2 compiled into a public player: the Asset Store EULA allows compiled distribution, and its source stays
  uncommitted.
- The private pieces (the mirror's lake, Hikari's media) load only from a local URL when present, as the user chose.

If hasu-campus#123 can't be solved, the fallback is the three.js port (inventoried on 2026-12-27, before the spike): a
recast-navigation navmesh, the site's `characters/performance.ts` for the shows, and `room.ts` for rooms and sets.

### The concerts on the web (hasu-campus#139, 2026-12-28)

Every Fes×LIVE concert plays in the web build, its recording and audio fetched from the archive's bucket when a song
starts, as the site's live viewer streams them (README, "The web build"). Measured in headless Chrome
(`tools/web_live_shots.mjs`: the build from a local server, the recordings and audio from the real CDN):

| | Start-up | The Buds, Otome Anthology | 1st hall, On your mark | 2nd hall, Bloom Garden Party's Overture | The dome, Edelied |
| --- | --- | --- | --- | --- | --- |
| Recording (`live/`, on the wire, gzip) | 0.09 MB (23 indexes) | 12.1 MB (28.4 decoded) | 8.3 MB (22.4) | 10.8 MB (28.1) | 16.0 MB (38.1) |
| Audio (`audio.m4a`, what the browser buffered) | none | about 3.8 MB (189 s) | about 3.3 MB (164 s) | about 4.0 MB (199 s) | about 3.3 MB (165 s) |
| Bundles (`campus-web/`) | 59 MB (stage 38), 100 MB small files, 13 MB player | 52 MB | 36 MB | 140 MB (the hall again in its version 39) | 85 MB |
| Start to playing | walk ready in 17 s | 8.7 s | 10.7 s | 15.4 s | 28.2 s |

The audio sizes come from the seconds the `<audio>` element buffered times the file's bit rate (about 20 KB/s): Chrome's
resource timing gives media range requests no size. The start-up download stays as it was, plus the indexes.
The clock each frame drew from was within 0.3 ms of the audio element's own time in every song (mean 0.1 ms; one motion
frame is 67 ms). Every shader of the shows' bundles (stages, timelines, props: 69) has GLES3 programs, the beams, gobos,
lasers and projection screens among them; on screen nothing was unsupported or magenta. The projection plays the
archive's `live/screen/` export of its clip by URL, as a WebGL player can't play a `VideoClip`.

### Three.js port or WebGL build: the comparison (2026-12-27)

The user asked for this so they could pick the cheaper way onto the site. Sizes are in PRs: S about 1, M 2–3, L 4–6,
XL more.

**Recommendation: WebGL**, if one or two sessions on hasu-campus#123 make stage 38 and a member look like the editor. The work
left for WebGL is a fixed list with one unknown. A three.js port rewrites the Unity version (about 23,000 lines of C#
in 81 files on main) and then has to keep up with it: main took about 80 commits between 2026-12-22 and 2026-12-27.
If hasu-campus#123 can't be fixed, port a smaller set to three.js: the walk, rooms, menu, the living campus and The Buds. Hikari
and the minigames would stay Unity-only.

| Feature | Port to three.js (hasu-web-reader) | WebGL build |
| --- | --- | --- |
| Walk, camera, collision | Mostly there (M1); the seamless gait loops: S | Works |
| Faces, blink, helper bones | In the site already | Works |
| Character menu, pair talks | The menu UI: S | Works |
| Rooms, wardrobe | `room.ts` loads rooms and sets; the wardrobe UI and costume swap: M | Works |
| Doors, hallways, council room | About 1,000 lines of interiors built in code: M–L | Works |
| Places and seasons | M | Works (one place in memory at a time) |
| Living campus (schedule, NavMesh) | A navmesh library, about 1,000 lines of schedule logic: L | The NavMesh bakes single-threaded, or ships prebaked: S–M |
| The crowd | The live viewer's audience code: M | Works |
| Performances, The Buds, song lighting (M17b), the 1st hall (M17d) | `performance.ts`/`liveSetting.ts` help, but the shows now play the game's own timelines: L | Works once hasu-campus#123 is fixed (the same shaders) |
| Hikari (M15/M16) | About 2,500 lines of film-fitted camera, field, screens and miniature sets: XL | Works; its private media stays local-only |
| Minigames | The rules port as is; props, motions, HUD: L | Works; the lake stays local-only |
| HUD and menus | Rewritten in React: M | Works |
| Every new Unity feature | Ported again | Comes with the build |

Total for the three.js port: about 20–30 PRs to catch up, then every new feature again.

**What WebGL needs whatever the features**, about 6–10 PRs plus hasu-campus#123:

| Item | Size | Notes |
| --- | --- | --- |
| hasu-campus#123, the look | Unknown, S to L | The stage is done. The members' toon shaders remain: not the SRP batcher, HDR, skinning, shadows, textures or meshes. Next is a frame capture of one toon draw. |
| Loading over the web | M | 105 file-system calls in 31 files. Cheapest fix: fetch the small files at start into the player's in-memory file system, so the code stays synchronous. Bundles load by URL with hasu-campus#119's preload. |
| Bundle pipeline, hosting | M, plus the user's decision | The Android manifest, the target re-marked, an upload. 2.37 GB in all but fetched per place: the campus start about 111 MB, a room about 11 MB, a hall about 51 MB, a costume about 6 MB. The site has never served raw game bundles (it serves converted GLBs). That needs a bucket prefix, the signer's `ALLOWED_PREFIXES` and a hasu-web-reader session. |
| Devices | M, or accept the limit | The textures are ASTC: fine on Apple-silicon Macs and phones, but Windows and Linux desktops unpack them at 4–8× the memory. Phones are doubtful: stage 38 and one costume take 157 MB already. |
| Audio | S | Safari doesn't play Ogg. |
| Speed | M | No threads: the cloth and the NavMesh run on the main thread, without Burst. |
| Builds | Done | Santa approvals are in place; a build takes about 3 minutes from a session. |

**Where three.js still wins:**
- Phones and shared links: the site's campus already runs on phones, in a low-memory mode.
- The first load: the site's stage 38 GLB is 22 MB, against 12.8 MB of player plus about 111 MB of bundles.
- No raw game bundles in public, and it uses the site's asset and beta process as they are.

A hybrid fits both: the site's three.js M1 campus stays the phone and shared-link version, and the WebGL build becomes
"the full campus" on desktop, linked from it.

## M17 — Walk to a Fes×LIVE and start it there (hasu-campus#34)

Follow-up to M7 (hasu-campus#6) and M16. Walk to the stage, press **Start performance** with E or the HUD and pick the show
and song where a venue has several. Leave or finish to return to the same spot in the same clothes. Keep With×MEETS,
the roadside crowd (hasu-campus#7) and rhythm scoring (#970) separate.

Checked against hasu-web-reader on 2026-12-24. Its `public/data/live_index.json` lists 26 concerts and three
Fes×ReC screenings. Twenty concerts have recorded movement (15 MRS, five ALST), spanning 16 stage IDs.
All 1,272 chunks listed in `public/assets/live/fes-*/index.json` and all 20 `audio.m4a` files were present
locally. The two 2023-10-30 recordings themselves have gaps. The six earlier concerts lack motion recordings.

| Venue in the viewer | Stage IDs and concert dates (YYYYMMDD, -2 for part two) |
| --- | --- |
| School steps | 38 → 20251228 |
| 八重咲ステージ | 26 → 20240328, 20241028, 20241028-2, 20250330 · 33 → 20250430 · 35 → 20250629 · 37 → 20251031 · 39 → 20260330 |
| 音楽堂 | 19 → 20231030 · 18 → 20231030-2 · 22 → 20231228 · 25 → 20240229 |
| Dome | 30 → 20250126, 20250126-2 |
| Kanazawa Castle Park, library, Mt. Utatsu, station, beach | 21 → 20231129 · 23 → 20240131 · 04 → 20240429 · 02 → 20240731 · 36 → 20250829 |

The earlier archive entries have location ID 0. Carry over the viewer's provenance, especially the second
October 2023 recording, whose timeline names missing Stage 20 and whose viewer uses 18.

| Lighting available | Concerts | Unity plan |
| --- | --- | --- |
| Original show timelines | 竜胆祭 (37, 14), The Buds after Snowmelt (38, 13), Bloom Garden Party (39, 21) | Prove one song at the stage by the school steps first. Add the two dated hall sets with M4 (hasu-campus#4). Stage 39 is distinct from the field stage in M14. |
| Partial stand-ins in the browser | 103期3月度, AUTUMN LINKED CARNIVAL part 2, 撫子祭 | Check each borrowed cue and ask before adopting it in Unity. Label missing lighting. |
| Venue materials only | 14 concerts | Use the venue's own materials, tell the player where song lighting is missing and preserve known motion gaps. |

Use the recordings' venue and time offsets. The character motion comes from the streams, while the surviving
timelines drive cameras and scenery. See the site's `docs/live-viewer.md`, `src/live/motion.ts`, `LiveStage.ts`,
`liveVenue.ts`, `stageLighting.ts`, `dmx.ts` and the per-concert renderer and DMX exports. Unity needs playback
of the recorded poses, faces, props, camera and lighting cues, including the game tracks missing their scripts
(M12 below). Check a song against its recording at fixed times, including audio sync and the return to walking.
Add walkable access for the other venues in stages. Any invented entrance or relocation needs approval.

### Scope (2026-12-25)

Refreshed after hasu-campus#49 (the halls walkable), hasu-campus#50 (members on a schedule), hasu-campus#51 (the crowd's performance hook) and
hasu-campus#41/#55/#60 (Hikari). 13 of the 20 recorded concerts are on stages Unity can reach now: The Buds on 38, four in the
1st music hall (18, 19, 22, 25), eight in the 2nd (26, 33, 35, 37, 39). Costumes (all 176 in the manifest), faces
and lip (`FaceRig`), helper bones (`SubBones`), the audio clock (`PerformanceAudio`) and the crowd hooks exist; new
are a `LivePerformer` on `HumanPoseHandler.SetHumanPose` (the game's `MotionController` path), per-song local OGGs
cut from `audio.m4a`, and props on bones (hasu-campus#61). Lighting is the unknown: the game's `Inspix.Timeline.*` /
`Inspix.Dmx.*` tracks load as missing scripts and the beams are a paid asset (VLB), so M17b starts with a spike.

The user's decisions (2026-12-25): Otome Anthology first; the game's cameras by default with a toggle to walk in
the crowd; concerts without song lighting play with the venue's materials and a "no song lighting in the data" note
(no made-up cues); the off-campus concerts get a way to reach them (M17e, a composed route, so a row). Recommended
and not yet confirmed: the hall picker lists every concert in the hall and reloads its version; walking copies of
the performers hidden during a show; a player who's a performer watches hidden; missing audio refuses to start;
songs only in the picker at first; our own beam cylinders. (On hasu-campus#76, 2026-12-25, the user confirmed the hidden walking
copies and songs only, and changed the performer player: she stays in the crowd as herself; M17a below. On hasu-campus#85, 2026-12-25,
the user confirmed the hall picker listing every concert and reloading its version (D7), and, corrected, the 1st hall's
own audience figures left standing still with no crowd tracks (D10); M17d below.)

| Step | Scope | Waits for | Size | Issue |
| --- | --- | --- | --- | --- |
| M17.0 | Shared performance framework, Hikari unchanged; venue registry, show/song picker, replay: **done**, hasu-campus#72 | hasu-campus#61 | M | hasu-campus#63 |
| M17a | The Buds on stage 38: performers, faces, props, audio, cameras, crowd; venue materials: **done**, hasu-campus#76 (all six songs) | M17.0 | L | hasu-campus#64 |
| M17b | Original lighting and timelines, after a one-session spike: **done**, hasu-campus#98 (The Buds' 13 timelines from the game's bundles) | M17a | L–XL | hasu-campus#65 |
| M17c | 2nd music hall, eight concerts (37 and 39 with original lighting): **done**, hasu-campus#122 | M17b | L | hasu-campus#66 |
| M17d | 1st music hall, four MRS concerts, the 2023 twist fix, gaps shown: **done**, hasu-campus#85 | M17a | M | hasu-campus#67 |
| M17e | The off-campus venues, through a Places entry loading the game's own stage scenes: **done**, hasu-campus#134 | M17a | M | hasu-campus#68 |
| M17f | With×MEETS streams in their rooms (hasu-campus#6): **on hold** (the user, 2026-12-25) | M17a | M–L | #971 |

M17.0 (PR hasu-campus#72): `PerformanceSession` (the walk locked and given back, the clock, failure, the drag, Leave and Esc,
Replay and Next song, the members hidden, the crowd hook), `IPerformanceShow` (a show's songs, camera, visuals, End and
Unload), `PerformanceVenues` (a place's venues, each a volume and its shows) and `IPerformanceHost` (CampusBootstrap, or a
test's stand-in). Hikari's optional dance (hasu-campus#71) uses `Preparing` (the clock waits while the dancers load) and `End`
(their bundles and the character light, in hasu-campus#71's order); it hides no members, as hasu-campus#71 didn't (hiding the walking copies is
D8, not yet confirmed). M17a adds a show and registers its venue on stage 38; the session stays as it is. README,
"Performances in general", has the details.

M17a (PR hasu-campus#76): `BudsShow` registers The Buds after Snowmelt on stage 38's gate road (the crowd's front block) with all
six songs. `LiveChunks` and `LiveRecording` read the recording's motion, helper-bone and lip chunks, expression packets,
costumes, visibility and props as the browser's viewer does (`LiveChunksTest` compares every sample with its parsers'
output, `tools/live_reference.mjs`). `LivePerformer` poses each costume with `HumanPoseHandler.SetHumanPose` at its spawn
root (hips and head at the five fixed times of Otome Anthology within 0.01 cm of the browser's LiveStage). `LiveAudience`
plays the show's crowd tracks, and `tools/make_live_audio.py` cuts each song's Ogg locally (Unity's decode 0 samples
off the show's audio). The session gained views (V: the game's Arena and Stand cameras, whose drag stays put) and walking
in the crowd (G). The user's decisions on hasu-campus#76 (2026-12-25): the walking copies of a song's performers hidden (D8,
as built); a player who's one of them stays in the crowd as herself while her recorded self performs, at The Buds'
show (D9, changed from watching hidden; Hikari still hides her); songs only in the picker (D12); Start performance only
on the crowd's front block.

M17d (PR hasu-campus#85): `BudsShow` became `LiveShow`, a show for any recorded concert (its venue's reach, chip and whether the
campus's crowd plays given), and `HallConcerts` registers the 1st music hall's four in every version of the hall (01, 18,
19, 22, 25): 10月度 第1部 on 19, 第2部 on 18 (its timelines name a stage 20 the game hasn't; the viewer's 18), 12月度 on 22,
2月度 on 25. Start performance is on the hall floor where the scene's own audience figures stand, from the stage's edge
to the Stand camera. A concert of another version reloads the hall in its version, she where she stood and the season
unchanged, and the season's version comes back after (D7: the user, 2026-12-25, on hasu-campus#85). None has song lighting or
crowd tracks, so the chip says "No song lighting or crowd tracks in the data" and the hall's own 436 audience figures
stand still as the scene has them (D10, corrected: the user, 2026-12-25, on hasu-campus#85). The 2023 recordings (`twistDistribution: false`)
pose through the costume's Avatar rebuilt from its `HumanDescription` keeping each limb's roll; measured, it changes
nothing for these four (their costumes keep 1, 0, 1, 0 and the recordings carry no forearm or shin roll), and matters for
11月度's and 1月度's costumes that keep half (M17e's venues). One song a concert matches the browser's LiveStage within
0.01 cm (hips, head, elbows, wrists) and 0.00° (arm and leg bones) at five fixed times; each song's audio sits 0.00 ms
from the show's. No song falls in a recording's gap; over 10月度 第1部's gap (856.7–896.7 s, during the change of set) the
performers hold their last frame under "No recording here". 2月度's re-packed muscles were already re-packed by the
exporter (centred on 0, like the others).

M17c (PR hasu-campus#122): `HallConcerts` is now a hall (`First`, `Second`), and the 2nd music hall registers its eight in each of its
versions (26, 33, 35, 37, 39), each concert on the stage its index names: 3月度, ALC 第1部 and 第2部 and 蓮華祭 on 26,
105期OPENING！ on 33, 撫子祭 on 35, 竜胆祭 on 37, Bloom Garden Party on 39. The D7 reload works per hall, so stage 26's four
(March and October, which the season picker resolves to 39, with Bloom Garden Party on, and 37) start from any version. Start performance is on the
crowd's front block (`3d_stage_NN_audience.json`'s area 0, as at The Buds' stage). `CampusCrowd` takes the stage, and
each 2nd-hall version builds its crowd (the scene's seven rigs, 1,819 seats in four areas), shown while a song plays and
playing the concert's own `audience.json` tracks. 竜胆祭's 14 and Bloom Garden Party's 21 timelines play through M17b's
`SongStage`; `DmxConsole` gained the hall's 24 laser fans (the game's `noribenLaserLightSc`, driven as hasu-web-reader's
dmxRender.ts drives them). Bloom Garden Party's `camera.json` fits the camera model: during its songs the switcher shows
only the song cameras (Timeline) and fixed cameras (the stream's 24 director cameras, a few seconds at each song's start
and end), so its first view is **On air** (the user, 2026-12-27, on hasu-campus#122; `BroadcastCamera`, a port of broadcastCamera.ts; Target, LookAt and the
others aren't ported and hold the last pose, and none is on air during a song). The other six play on the venue's
materials, the crowd in its own colours, with "No song lighting or crowd tracks in the data" (none has crowd tracks of
its own); the partial stand-ins the browser borrows for 3月度, ALC 第2部 and 撫子祭
are left out (D4, the user's decision of 2026-12-25), as are the Overture screens it times from the broadcast (蓮華祭,
撫子祭: D5). The recordings' freezes the browser notes fall outside the songs (竜胆祭's Kosuzu 1413–2036 s, ALC 第2部's
parked pose at 2073 s), so the picker (songs only) never plays them. 竜胆祭 sings Dream Believers twice on one timeline, so
`make_live_audio.py` names each cut by its start too. Inside the halls the campus's members aren't loaded, so no walking
copies need hiding; she stays in the crowd as herself.

M17e (hasu-campus#134): the seven concerts held off campus, each at the game's own stage scene for its venue, reached from a
"Fes×LIVE venues" card in Places (P) after the music halls that lists the six (the user's decision of 2026-12-27, on
hasu-campus#68; no spot on the campus leads there): 11月度 at Kanazawa Castle Park (21), 1月度 at the prefectural library (23),
104期OPENING！ on Mt. Utatsu (04), TWINKLE STAR FESTIVAL!! at Kanazawa Station's east plaza (02), the play-off and its
exhibition in the dome (30), A Day in Summer Light on Tokumitsu beach (36), each a `HallConcerts` of one place
(`HallConcerts.Venues`). She arrives behind the audience facing the stage, out of Start performance's reach, walks the
venue's floor (`tools/make_collision.py` on our export of its stage, with the venues' pale-light glow left out and the
beach's sand, named like a crowd, kept) and starts from the floor where the scene's own audience figures stand (21, 23,
04, 02, as in the 1st hall) or from a block of the crowd (the beach's area 0, the dome's centre block, area 2); a white
"Back to the campus" disc behind her and Places' Campus card take her back to where she left the campus. None of the
seven has song lighting in the data (the beach's timelines aren't in the dump): the venue keeps its materials and the
chip says so, at the dome with its LED screens, which the browser rebuilds from the broadcast for its beta, left out
(D5). The dome's and the beach's crowds show while a song plays, in their own colours (no crowd tracks; the browser's
derived penlights left out) with the operator's reactions; the other four's own figures stand as the scene has them
(D10). The dome's post-show dressing, which the browser shows only in the exhibition's AFTER talk, is hidden (and out of
its collision). The exhibition sings four songs on one timeline, so their cuts are named by their starts. One song a
concert matches the browser's LiveStage at five fixed times within 0.05 cm (hips, head, elbows, wrists) and 0.00° (arm
and leg bones); 1月度's costumes keep half of each limb's roll, and Unity's own twist distribution would have put its
limbs up to 28.8° off (11月度's: 0.0°, no roll at its times); each song's audio sits 0.00 ms from the show's. Left out,
as Unity loads them as missing scripts: stage 02's time-driven objects (its fountain clocks and Shinkansen,
`Inspix.TimedAsset`, which the browser animates from `3d_stage_02_timed.json`) stand still (hasu-campus#133).

For a hasu-web-reader session (M17c): Bloom Garden Party's `dmx.json` calls stage 39's 24 lasers "other" (their shader is
`Noriben/noribenLaserLightSc`, as on 37, which `export_live_dmx.py` now calls "laser"): exported before the lasers were,
so the browser's engine leaves them out, and two avatar tracks of one name (mctodark_2603's MatcapColor) come in a
different order from Unity's `GetOutputTracks` (the export walks a group's tracks where the group is); where both write
one property, the later wins.

For a hasu-web-reader session: The Buds', 撫子祭's and Summer Light's `camera.json` (the On-air switcher) were
never exported, and fes-20231228 / fes-20240131 say `camera: true` (fes-20240131 also `props: 1`) with no file in
the local store.

## M16 — Hikari no Naka de Hana Saite, music and lights (hasu-campus#35, hasu-campus#53)

**The dancers, their tools and their tests below are on the `film-dance` branch, not main (the user, 2026-12-28);
main's show plays with the stage empty.** The branches are this repo's `hasu-campus/<name>` since 2026-12-31 (M19 below, "Where they are now").

At M15, press E on the deck, steps or first audience terrace. Drag and scroll to move the camera
during a shot. It eases back onto the song’s camera path. Leave or Esc returns to the walk.

- The supplied movie aligns with the local 4:48 recording at 1:10:06.241 in 23 audio windows. All times
  below are relative to that recording. Camera poses, focal lengths and the sets are estimates.
- `HikariCamera` uses the supplied cut’s 24000/1001 fps presentation times. The first frame after the audio
  origin is at 1:10:06.244. The timestamp calculation matches the first 2,830 video frames to the millisecond.
  Each shot has its own curves for orbit, tilt, distance, lens, bank, focus height and lateral movement.
  The camera interpolates between keys at playback speed. The main cuts include overhead at 0:03.339,
  audience at 0:07.886 and the low angle at 0:22.233.
- To fit motion, track background features between consecutive frames with pyramidal Lucas–Kanade,
  dropping points that do not track back to the original position and separating the gallery from the
  dancers and flowers. The pan from 1:42.397 to 1:45.400 uses the frame borders and the slope and height
  of the gold horizon. Between 1:43.898 and 1:44.148 the frames travel about 60 px right and 14 px up
  in a 576 × 324 picture. `CampusPerformanceTest` checks that movement and the clockwise overhead turns at
  1:39.185 (20.9°) and 1:45.400 (97.7°). The two rotating floor patterns in the first overhead shot
  move in opposite directions relative to the deck. Their mean angular displacement gives the camera
  turn, with the remaining motion applied to the two patterns separately. The camera pose is less
  constrained where performers hide the set.
- At 0:25.68 the view dissolves to `HikariField`. Both views share the same projection. The replacement
  floor uses the same 18 vertices around the rim of the campus deck, 4.4991 m from the center. Stage
  39’s flower texture lights the rosette on the floor. Blue buds open into gold cups in waves from
  1:08 to 1:17. The camera pulls out, banks toward the stage and moves up through the gallery.
- `HikariScreens` hangs frames in three arcs from 1:09.75 to 1:55.48. During the orbit from 1:15.161
  to 1:23.878, the same views complete the far side of the circle. Their pictures come from an
  isolated camera visiting 25 miniature sets in `HikariMemories`. Each has its own framing, with a
  higher-resolution render for the single views at 2:07.5–4:18.75. These are approximations of the
  settings in the credit pictures, without people. The gallery works with just the local song.
- `HikariView` optionally scrolls the local lettering (README) at 550 pixels per 96 movie frames.
  The stars drift down behind the type. The view dissolves into the stationary 3D lookout at 4:35.5
  and fades to black at 4:41.92. The supplied
  movie, soundtrack, lettering and comparison renders stay private.

The three cards titled 光の中で花咲いて have the usual acquisition music. No matching song turned up in the
236 song entries and banks, 114 live music rows, 48 surviving timelines or the available live recordings.
The [approved reconstruction](https://github.com/coolguy5530/hasu-campus/blob/main/docs/data-not-from-the-dump.md) uses the supplied movie as its motion source.
`HikariDance` plays a [locally fitted track](https://github.com/coolguy5530/hasu-campus/blob/main/tools/hikari/README.md) for 2,772 frames (about 1:55.6).
It loads the eight series 3033 humanoid avatars into a separate scene when the show starts. Unity applies
the muscles through `HumanPoseHandler` as in the game's `MotionController.UpdateHumanoidParameters`
(5.1.0, RVA 0x4FD0150). The actor layer is visible on both sides of the dissolve. The gallery keeps
its miniature sets. The actor scene and its bundle references go away on exit, including exits during loading.

The revised track fits camera motion separately from foot placement. Between 1:23.878 and 1:26.047,
the windmill turn uses individual arm and pivot cues. On 2026-12-25, against the hasu-campus#71 render, the median
projection error over 9,245 held-back joint detections went from 29.57 to 15.74 px at 768 × 432.
Both ankles moved horizontally faster than 10 cm/s in 9,463 of 16,624 active member-frame pairs
before and zero after, excluding cuts. This measures foot support. Step timing and occluded limb
positions are still estimates.

The shot-by-shot pass (2026-12-25) names the members in 35 of the 40 dancer shots from anchors checked
against the 1080p frames, then sets each mark and facing from those names. Against the hasu-campus#77 render, on
12,875 held-back joint detections scored against the names, the median error went from 36.7 to 12.8 px
(90th percentile 195 to 44 px; elbows and wrists 36.2 to 11.1 px). Kaho is back in the windmill line,
and the overhead rings keep all eight. The last five shots followed: the Rurino and Sayaka close-ups
from their detections, and the opening huddle, the ring from above and the far line under the gallery
from heads marked by hand where the detector finds no dancers. Unity's eyes now land 5.4, 0.7 and 10.3 px
from those marks (31.3, 29.6 and 72.9 px before). In the far line the camera moves about 0.2 m to meet
them, so the scenery there sits a few px off the film.

The stage is the game's size. In the opening shot the film's deck rim is 407 px wide and 43 px deep at
768 × 432, while the old camera drew it 402 by 81: the deck's width matched, but the camera stood 2.97 m
above the deck where the film's stands about 1.6 m, so the floor and the dancers' size disagreed. With the
eye at 1.6 m and 15.1 m back, pitched 3.4° down, the rim lands within 9 px and the huddle within 5.4 px of
the marks. Comparing floor and size depth for every named detection with both feet in view, shots 7, 14,
27, 30, 35 and 36 agree within 11%, so the deck is right; shots 10, 11, 18, 20 and 42 (floor 1.3–1.8 times
farther) and 39 (0.8) show the same kind of camera error and are next.

`tools/hikari/camera_lift.py` measures that error from the named feet: at the depth her apparent size
gives, each dancer's feet must reach the deck. Shots 10, 11 and the start of 18 had the eye 0.9–1.2 m
too high with the orientation right (height alone explains the feet within 2–4 cm), so their keys
drop by that much and the horizon and gallery stay put. The fit had been hiding the error by zooming
1.28–1.59 times and dropping the camera about 0.5 m, which moved the scenery too; with the keys down it
needs about 1.0–1.1 times. Their fit error fell from 8.2, 10.2 and 10.2 px to 4.8, 3.3 and 7.5 px, and
the real render's held-back median from 12.85 to 12.10 px. Shots 27 and 42
need a tilt as well (height alone made them worse), and in 12, 17 and 31 the camera is too near the
deck for the feet to tell; those wait for the deck rim, as in the opening shot.

A frame-by-frame audit (2026-12-26) went through every dancer shot at every sixth frame and named every
detector track again, with hand marks for 180 dancers the detector never found (big close-ups, backs,
the overhead rings). The spot-checked names had been wrong in places, e.g. the Ceras close-up at 1:35
named on Rurino, with Kaho behind her unnamed. Against the audited names, member-frames more than
40 px off fell from 11% to 6% and missing members from 1.3% to 0.6%. Still open: close-ups marked by
hand take the depth of the shot's other dancers (too small), and a member stays drawn through a shot
the camera sweeps past her in.
Hands and fingers (Rurino's reach at 1:23.75) are not fitted yet.

## M6 — A living campus (hasu-campus#5)

Approved for the Unity walk ([data-not-from-the-dump.md](https://github.com/coolguy5530/hasu-campus/blob/main/docs/data-not-from-the-dump.md)): a 4-slot school day with an
accelerated cycle and a manual override (2026-12-24, as recorded in hasu-campus#50); slots longer than the longest trip and as long
again there, and each meeting's exchange from where it is in the story (the user, 2026-12-25). README, "What's in it",
has the details.

- **NavMesh (`CampusNavMesh`)**: built at load from stage 38's collision mesh and the outdoor stages' colliders with
  Unity's built-in `NavMeshBuilder.UpdateNavMeshDataAsync` (agent radius 0.30 m, height 1.50 m, climb 0.30 m, slope
  45°, 0.25 m voxels, 64-voxel tiles; 0.62 s on the Mac), taken down in rooms and freed with the walk.
- **The day (`CampusSchedule`)**: 64 minutes, four slots of 16: the longest trip between two slots' spots is 274 m on
  the NavMesh (Kosuzu, from Lunch at the cafeteria to After school at the 2nd music hall: 472 s at 0.58 m/s, out of the
  gate and round since the story's courtyard was laid on the campus, hasu-campus#144; 196 m and 12-minute slots before), so a slot
  is at least twice that, rounded up to whole minutes (`CampusLivingTest` measures every trip). Morning at the main
  gate and school front, Lunch outside the cafeteria (`05_syokudo`) and in the courtyard, After school at the school
  front, the 2nd music hall and the gym (the 105th term's units), Night outside the dorm door on the school's steps, the gate
  and the courtyard. **K** or the clock chip pins a slot or pauses.
- **Meetings (`CampusLiving`, `CampusTalks.LoadPairExchange`)**: every exchange's place is the story's own (the
  background or 3D set at its lines); `tools/make_campus_npcs.py` marks those at six outdoor campus places by their own
  names (896 of the 9,466 exchanges between The Buds' eight, 9%; 26 of the 28 pairs have some) and lists them per pair
  (`meet`). Each slot pairs members where they have some, and a meeting plays one from where it is, else one from
  elsewhere at school (logged).
- **LOD**: past 18 m (12 m on phones) cloth off and helpers and face shapes every 2nd frame, every 4th past 35 m,
  with 1.5 m of hysteresis.

## M15 — Hikari no Naka de Hana Saite at the amphitheater (hasu-campus#28)

The character viewer’s `bg=067` selects `story_bg_image_067`, a 1940 × 1100 picture. Stage 38 has a matching
3D space. Its `02_yagaistage` mesh includes the 9 m round deck at (80.085, −9.885, 123.545) in Unity, two steps,
the curved wall and the audience terraces. The walk already has their collision geometry.

The [opening of the song](https://www.youtube.com/watch?v=U9hVPtge3_A) inspired the
[approved arrangement](https://github.com/coolguy5530/hasu-campus/blob/main/docs/data-not-from-the-dump.md). `HikariStage` borrows Stage 33's cherry sprays and their
material and rearranges them as the film's canopy (2026-12-26): a bank row, two middle rows and a crown behind the
wall, and bushes rooted just behind the coping that hang over the wall and its wings, their pots cut away. Two
small speakers on stands (Rurino's desk speaker, in black) and the floor spots (`__moivngspot2501_001.fbx`) stand
where the film has them. The warm
wash on the deck and wall is applied to this renderer’s own copy of the lightmap. The set stays in place as
you walk. M16 adds the optional performance at this spot.

## M14 — Bloom Garden Party on the sports field (hasu-campus#19)

Approved on 2026-12-23 for the Unity walk ([exception](https://github.com/coolguy5530/hasu-campus/blob/main/docs/data-not-from-the-dump.md)). Stage 38 has the track and
the gym facing it. The Buds' smaller stage by the school steps stays where it is.

**Since hasu-campus#177 (the user, 2026-12-29) the stage is the 蓮を散歩 mirror's**, from its private backup
(`tools/make_bgp.py` → `Local/bgp.bin`, git-ignored; `FieldStage`, `BloomGardenPartyMirror`), with its festival on the
campus and its fairy lights at night, all under the Bloom Garden Party switch. Mac only for now: the packaged app and the
web build leave them out.

- The mirror's site built them in code (its `app.js`: `Lb` the stage, `Kb` the festival) and its capture keeps them by
  its own names (`live-set`, `live-sceneB`, `live-sceneC`, `live-theme`, `live-window`, `festival`, `market-goods`,
  `prop-*`, `fairy-lights`). Its space is stage 38's exported as glTF, x mirrored and 1.28 m higher than the walk's.
- The stage stands on its frame `Bn` (the site's centre of the field, turned 0.968 / −0.252), its proscenium 25.65 m
  back (`Cr`). The deck is 2.045 m over the field; the middle runway runs to its round end 23.9 m out, two pairs of
  side runways beside it, access steps (22 cm) beside the middle runway 16.65 m out; the open set's staircase climbs 16
  steps of 22 cm to 3.52 m over the deck (the site's `k1`).
- Its three sets are the site's `sceneStates` (Opening Set, Closed Curtain, Open Set), changed at once.
- Its colours are the site's by day without shadows, drawn unlit; its flowers by the site's own atlas.

Before hasu-campus#177 (2026-12-23 to 2026-12-29) the stage was ours, composed from two film clips: the
[song clip](https://www.youtube.com/watch?v=w1gp3F1zKS8) and the [trailer](https://www.youtube.com/watch?v=n31kKxZ0-mQ),
fitted to the 27.9 m between the inside edges of the straights in `Ground_outfield_track_inside`, with a 1.26 m deck,
`StageScenery`'s decks, proscenium, floral screen and windows, the game's gerberas (`ppadv089_flower`) and Stage 22's
`__curtain_anm.fbx` panels and clips sampled at five times speed. It's in the git history.

## Who's on what (2026-12-22)

Started with the user's approval: each agent in a worktree of its own (`.claude/worktrees/<name>`, the branch of the same
name), Unity agents each with their own copy of the project, Unity runs queued on the Mac's heavy lock
(`tools/run_unity.mjs`). Each opens a draft PR against its base; the orchestrating session reviews
(`/code-review`) and merges, and keeps this table current.

| Workstream | Milestone | Who | Branch (base) | Status |
| --- | --- | --- | --- | --- |
| Faces, blink, helper bones and face bones ported to C# | M12 (groundwork for M5, M13) | Claude sub-session | `campus-unity-face` (here) | merged (hasu-campus#1, 2026-12-23), with story mode's blink in place of the browser's old schedule; 2 browser bugs found (#427, #428) |
| Talking, minimap, members built near you, a character menu | M1 parity, M2 UI | Claude sub-session | `campus-unity-parity` (here) | moved here from #430 (2026-12-23); its tests pass; HUD pictures need one Terminal.app run |
| Members' rooms and the wardrobe's costume list | M3 | Claude sub-session | `campus-unity-rooms` (here) | moved here from #433 (2026-12-23), on `main` after parity; with the user's picks: the marker at the gate, the door back, wardrobe spots (hasu-campus#20, and the last five in hasu-campus#25 after the user's Terminal.app run); merged |
| Decode the rhythm-game charts | M11 step 1 | Antigravity agent | `rhythm-charts` (`main`) | draft PR #424: all 617 charts decode, 74 live performances aligned (median 4.6 ms); uploaded live/charts to the bucket without asking; the user kept it (2026-12-22) |
| Per-character talks (real exchanges per pair), browser and data | M2 data | Antigravity agent | `campus-pair-talks` (hasu-web-reader `agents/campus-walk`) | merged (#426, 2026-12-22): 8 per-player files, school scenes only (the user's pick), 1,109 talks; the generator and data now live here (`tools/`, `data/campus/`) |
| The game's own blink rules in the site's viewers (story mode's blink off a stream, the stream's switches in the choreo viewer) | M5 groundwork | Claude sub-session | hasu-web-reader `agents/game-blink` | started 2026-12-22; the Unity port follows it |
| The game's sky shader in Unity (renderer settings) | M12 | Antigravity agent | `campus-unity-sky` (here) | draft hasu-campus#2 (moved from #429), reviewed 2026-12-23: matches `InspixLiveURPAsset`, the pipeline the game shows stage 38 with (README, "Renderer settings"); the sky has the game's shader, with the stand-in as a fallback; `CampusWalkTest` checks it: passes with the Metal cache warm (2026-12-23), inconclusive while a run can't write that cache |

## Game-dev skills (2026-12-22)

The user installed 27 skills from gamedev-skills/awesome-gamedev-agent-skills (Apache 2.0, at 2edd54a) for agents to
use, at user level (`~/.claude/skills/`; not in hasu-campus): the Unity ones (written for Unity 6: we stay on 2022.3.62f2,
the version that loads the game's bundles), three.js (r187: the site is on r170), and the engine-neutral camera, AI,
dialogue, visual novel, RPG (quests), save, UI, input, audio, performance and game-docs skills. Where they help:
M6 `unity-navmesh` + `game-ai`; M5 and the gaits `unity-animation` (we use Playables: the game's clips bake their
travel); M13 `camera-systems`; M8 `dialogue-systems`, `visual-novel`, `rpg` (quests), `save-systems`; M11
`audio-design`; the UI work `game-ui-ux`, `input-systems`; phones `performance-optimization`; the browser
`threejs-*`, `web-game-playtest`. CLAUDE.md wins where they differ: data and behaviour from the game, not tuned by eye
or authored, and anything composed needs the user's OK. Left out: Godot, Unreal, Roblox and other engines, publishing,
and create-game-assets (generated art isn't the game's).

## M1: v1

Done on `agents/campus-walk`: stage 38 under The Buds' house lights, the player from behind with the walk and run
looped from story motions, collisions over 66,304 m² of campus, The Buds' eight performers placed by where the story has
them speak (123 talks), the story's message window, the minimap with the story's face icons, beta-only build, docs.
Reviewed (`/code-review`, 9 fixes), into `beta` for the testers.

## M2: play as anyone (hasu-campus#9)

A character menu (the Buds' eight, and the others with exported uniforms) swaps who you walk as (`?as=`) and who's on the
campus (everyone but you). What a member says changes with who you are: a talk becomes an exchange the story has between
the two of you, your character's line then her answer (a reply right after your line in a scene at the same place, the
two speaking alone, up to 3 lines each way while alternating). Counted 2026-12-22 over all 398 parts: every pair of The
Buds' members has 39 at least (Izumi answering Rurino) and up to 1,101 (Sayaka answering Kaho); at her zone's places
first, then anywhere else at school. Pair talks done on `campus-pair-talks` (2026-12-22): `make_campus_npcs.py` writes
`npcs-<cid>.json` for all 8 Buds performers (136–140 talks each, 1,109 total, 269 at her spot, the rest elsewhere at school; 49–56 kB each; `npcs.json` kept
as the fallback), `src/campus/npcs.ts` loads the file for the character of `?as=`, and `src/campus/Dialogue.tsx` shows
each line's speaker name. The character menu UI remains.

## M3: rooms and wardrobe (hasu-campus#10)

Every member's room is in the dump as a whole 3D room, the With×MEETS rooms (livelocations 06 花帆, 09 さやか, 10 綴理,
11 梢, 12 慈, 15 瑠璃乃, 27 吟子, 28 姫芽, 29 小鈴, 32 泉, 34 セラス; `ROOMS` in `src/characters/room.ts`, already drawn by
the character viewer), and as the story's room sets (`ppadv201`–`295`). Walk down the dorm corridor to her door or use P for fast travel.
In your own room, the wardrobe opens the costume
changer: the character viewer's Outfit list (`public/data/live_costumes.json`, every exported costume of hers), and you
walk on in what you picked (the walk and run play on any costume: all share the humanoid bones). Where the wardrobe is:
only Megumi's (12, `cloth_stand`) and Izumi's (32) rooms name their clothes; the rest picked by eye per room with the user (2026-12-23, below).

**Wardrobes** (2026-12-23). Megumi's and Izumi's named; Ginko's (the furisode stand), Hime's (the lilac
clothes by her lamp) and Kosuzu's (the rail behind the sofa) spots by clothes that are part of larger meshes; Ceras's a
spot left of her bed (no clothes in her room). After the user's Terminal.app run drew the other five rooms: Tsuzuri's
(her clothes rack), Kozue's (the chest of drawers by her bed) and Rurino's (the purple wardrobe), and Kaho's and Sayaka's
by their white shelves (no clothes in view), hasu-campus#21.

## M4: more places and seasons (hasu-campus#4)

**The walk indoors (hasu-campus#52).** Go round the concert stage to the school steps. Facing the building, the right
glass doors lead to the second floor (`ppadv148_schoolhouse_hallway2f` in 105-ep7-part4), the left to the
dorm (`ppadv190_corridor_dorm` at the story's 1.2 scale). These [approved links](https://github.com/coolguy5530/hasu-campus/blob/main/docs/data-not-from-the-dump.md)
replace the gate markers. The walk changes scene at each doorway. Exits lead back to the same hallway door,
then from the stairs to the corresponding exterior entrance. P still takes you directly to any place.

The dorm stair landing faces the first pair of rooms. The game opens Izumi's `door22` in 105-ep8-part10
(`ppadv196_corridor_dorm_izumiroom`). We assigned the rest in the walk's room order on either side of the carpet.
The plaque beside the central door in the school hall comes from picture 053. There is no room assignment
for that door in the story.

**Student council room (hasu-campus#33).** Enter at the 生徒会室 plaque or choose **Council room** in Places.
The sliding doors opposite the windows lead back to the school hall.
The [approved reconstruction](https://github.com/coolguy5530/hasu-campus/blob/main/docs/data-not-from-the-dump.md) kept the campus at December night (by day and through the
year since 2026-12-28: M4's `CampusDaylight`).

The iOS index (49,007 bundles checked 2026-12-24) has the council furniture and story pictures, with no
matching room scene or prop set. The wall junction, ceiling grid and cabinets in 043 and the furnished view
in 044 guide a 7 × 7.5 × 2.8 m shell. The far sides are estimates. Unity loads the original 043 and 053
textures from the local dump for surfaces including the lace, bookcases, awards and door.

`CouncilRoom` reads the first visible arrangement on 043 in `103-ep12-part7`. The story frames the props
for individual shots. At that scale the table is 1.16 m tall and the backs sit well beyond it. The walk fits
078 uniformly to a 0.73 m tabletop, keeps 084 and 085 together on its corner and draws the four 079 backs up
to the two occupied edges. Only the back (`semotare`) is active in 079. The seats and bases follow 044.
The three window seats keep their story order and angles, with at least 0.60 m between centres for the
full-size chairs. The scene releases its bundles on exit. Subsequent visits reuse the prop layout, shell
geometry and carpet pixels held in memory.

**Sachi and the rooms' front doors (hasu-campus#58).** The same scene labels chair 01 as Sachi's. She sits there in its
costume (`3d_costume_1001900701`) and seated loop, with her hips over the seat. The cushions sit at the height
her loop rests on (`CouncilInterior.SeatTop`). Talking to her keeps her seated and looks across the table;
her line is the scene's first one (line 53). In a member's room the walk now starts about a metre inside
the front door, facing in, from the hall or from Places. The door back is the front door itself (x 3.73), not
the inner end of the passage.

**Story costumes' SpringBone (hasu-campus#75).** Sachi's costume moves its hair and skirt with UTJ SpringBone (96 springs,
14 capsule and 4 sphere colliders on her body), which the game ships as `com.unity.animations.springbone`. The walk
now has that package's runtime (MIT, pinned to `release/1.1`). Her skirt lies over her lap, its front chains' tips
by her knees. The springs collide with her body only, as the game's do, and the chair has no seat in the game, so
the skirt's back hung into our seat, showing from a low angle. hasu-campus#78 kept that. hasu-campus#79 then adds one UTJ panel collider at
the cushion's top for the skirt chains under her (the user, 2026-12-25). It reaches well past their tips, since a tip
at a panel's edge flips on and off it each step (the first version's side chain shook 20 mm a frame). The test now
fails on any skirt or hair tip shaking like that. The skirt's own angle limits (5° to 20° a bone,
applied after collisions) don't let it fold flat, so it stops inside the cushion (0.32 m, under 0.20 m before), and a
corner of the back hem still shows behind it from a low angle. The user chose to stop there rather than loosen the
game's limits. The site's side is #590.

**Seated cloth (#973).** hasu-campus#79's panel became a shared step (the user's OK of the rule, 2026-12-26): `CampusMember.Sit()`
puts a seat under a seated member's skirt, its height her body's lowest point under her bottom (Sachi 0.385 m, the tea
club 8 to 9 cm under their hips), so no chair needs picking. The seat is a 0.6 m sphere, with no edge for a tip to
flip across, falling away beyond her. On Sachi's UTJ skirt it holds as hasu-campus#79's did and steadier (worst jerk 0.1 mm/frame²).
The tea club's MagicaCloth skirts also went through their folding chairs (7 to 19 cm). The sphere lifted three of the
four (Ginko's to 2.5 cm, Rurino's 2.9, Sayaka's 4.5), but it flared their sides out from the narrow seats, left Kozue's
at 9.9 cm and shook Rurino's. The game's backstop isn't what holds them (off, little changed). So MagicaCloth is off
(`SeatedCloth.ForMagicaCloth`) until a seat shaped to the chair; `CampusSeatedClothTest` waits for it (ignored).

**Doors, the halls' versions and the season / date (hasu-campus#4, Unity, `m4-places-seasons`; the user's choices, 2026-12-25).**
The campus outside stays one season: stage 38 is December (The Buds, snow), unchanged (option A: no snow-off version; a
term picker waits for M6/M8). What the game does date is inside: the 1st music hall (`03_ongakudou` on stage 38) comes
as 01 音楽堂ライブステージ, 18 秋装飾Ver, 19 ハロウィン, 22 プロジェクションマッピング and 25 冬装飾Ver, and the 2nd
(`07_dainiongakudou`) as 26 八重咲ステージ, 33 2504, 35 2506, 37 2510 and 39 2603 (the masterdata's livelocations).
Each Fes×LIVE archive names its stage, which dates them: 18 and 19 for 103期10月度's two parts (2023-10-30), 22 for
12月度 (2023-12-28), 25 for 2月度 (2024-02-29), 33 for 105期OPENING！ (2025-04-30), 35 for 撫子祭 (2025-06-29), 37 for
竜胆祭 (2025-10-31), 39 for Bloom Garden Party (2026-03-30). The story's sets come in versions named by season or time
of day: the gate (spring 164, normal 165, snow night 166, 105期12月's event 167), the courtyard (day 139, evening 153,
night 154, snow 157), the dorm's lounge (171, night 180).

- **Season / date** (`CampusSeason`; T, or the button on Places' map): April, June, October, Halloween, December (the default),
  February, March. It picks each hall's version from its concerts (a month without one gets the undecorated hall) and
  the sets' versions by their names. Which month shows which set is ours. Changing it inside a hall or a set loads that
  place's new version. Under the months, the Bloom Garden Party switch (the user, 2026-12-29), on at the start: the
  2nd hall's 39 in every month and M14's field stage, or (off) neither, the 2nd hall by month, March's the
  undecorated 26.
- **Doors** (`CampusDoors`). hasu-campus#54's routes come first (the user, 2026-12-25: they replace this PR's first school and dorm
  chains): the school steps lead to the 2F hallway and the dorm corridor. M4 adds floor discs, each a door like hasu-campus#54's
  (E, the prompt, the HUD's door names):
  - on the campus, on the lit campus's edge towards each building: the two music halls and the club room (With×MEETS
    03; stage 38 has no club building), and the story's gate and courtyard (until 2026-12-28: they're the campus itself
    now, One campus below);
  - in the 2F hallway: the hall (`ppadv141`) by the east stairs, the rooftop at night (`ppadv169`) by the west stairs,
    the classroom (`ppadv161`) before the south wall;
  - in the dorm corridor: the bath (`ppadv111`) at door09 and the lounge at the end of the side passage;
  - in the club room: the lesson room (the story's, `ppadv131`, not With×MEETS 07: a room's complete version, 2026-12-30),
    the studio (24), the story's club room (`ppadv101`);
  - in each M4 place, a white disc back where it came from.

**Places as a map (2026-12-28, hasu-campus#143; the user: "like MMO games").** P opens a map instead of the list of cards
(`CampusAtlas`): the campus from straight above (`CampusMap.RenderArea`, the minimap's view of x −75 to 185, z −55 to
110 at 6 px/m, drawn once at boot) with a node at each disc and the school steps' two entrances, coloured as their discs
are; a click goes there. The school hall, the dorm hall and the club room open a map of their own: the hall's floor plan
(`CampusFloorPlan`, from its collision mesh: the floor's faces filled, what stands on it as lines) with a node at each of
its doors, the members' rooms by their faces (the dorm's door leaves measured from our export of `ppadv190`). Nodes too
close to read are pushed apart with a line back to their spot. Beside it, the place under the pointer (its card) and
every place on the map in a list; the off-campus venues are in that list only (no door leads there), and a building
without its data has its places there too. The 2nd hall's With×MEETS version (31) has no door of its own, so it's in the
list only. `CampusAtlasTest` checks every place is on a map and goes somewhere from each.
- **Story sets** (`CampusPlaces`): each in a scene of its own, its root at the origin, with her where the story's
  characters stand while it's shown (the character viewer's `storySets.ts`), on the floor below, facing as its camera
  looks. The sets bring no light, so each gets a neutral one. Each has a collider from our export of it.
- **The campus by day and through the year** (`CampusDaylight`; the user, 2026-12-28, replacing option A for stage 38).
  The game has no campus by day, so stage 38 is relit with its own shaders: the K clock's Morning, Lunch and After school
  are 蓮を散歩's morning, day and dusk; Night stays the game's own. Each lightbake renderer gets an evened-out copy of its
  baked map and the hour's tint; the lamps' glow, the moon, the stars and the clouds go by day, and the story's school
  yard dome is the sky. December and February keep the snow; the other months hide it and green the trees and lawns,
  March and April planting stage 33's blossom where 蓮を散歩 had its cherry trees, with stage 04's petals falling. Shows
  play on the game's night. The rules are in [data-not-from-the-dump.md](https://github.com/coolguy5530/hasu-campus/blob/main/docs/data-not-from-the-dump.md).
- Left out: the other versions of the classroom (162, 163), the story's club room (124, 134, 144, 155, …) and lesson
  room (138), whose names don't say when they're from; dating them from the episodes that show them is #972.

**One campus (hasu-campus#144, Unity, `campus/story-campus`; the user's choices, 2026-12-28).** The story's courtyard sets
(ppadv139/153/154) turn out to be stage 38's lit main ground in front of the school, drawn in far more detail, and its gate
sets (164/165/166) the gate road; the story's December gate (167) is stage 38's own geometry at its own origin. So instead
of separate "Courtyard (story)" and "School gate (story)" places behind discs, `CampusStoryGround` lays the season's
versions on the campus where they [fit stage 38](https://github.com/coolguy5530/hasu-campus/blob/main/docs/data-not-from-the-dump.md) (by ICP on our exports; the gate within
0.4 m RMS), hides stage 38's pieces under them and each set's pieces that are the other's (the gate sets' ground drawn from cut
copies of our exports, as it lies over the courtyard's banks and steps), and swaps them when the season
changes (the campus reloads where she stands; the NavMesh, discs and minimap follow). The months were matched by time of
day: by day in April, June and March, at evening in October, at night at Halloween, December and February (with stage
38's own gate at Halloween and in December). Since hasu-campus#167 (the user, 2026-12-29) the K clock's hour picks the versions
(day at Morning and Lunch, evening after school, night at Night) and the month the season's gate; the campus is laid
again where she stands when the hour changes them, once she's free (not in a show, a talk or a menu). A day or evening courtyard brings its sky (scaled to take in the whole walk)
and puts stage 38's night sky, snow, fog and far scenery away; the halls, gym, track and roads beyond stay stage 38's
night-baked models. The campus's shows (Hikari, The Buds) play on stage 38 as it was; Hana Sakeba hides the campus itself.
Stage 38's collider comes cut the same way (`make_collision.py`'s `CUTS`). Where the courtyard set's ground ends it can
meet stage 38's outfield in a step (up to 0.9 m at the 2nd music hall's car park); the user kept the steps rather than
blend stage 38's ground in along the edge, so the members' way to the 2nd music hall goes out of the gate and the school
day's slots grow to 16 minutes (the longest trip 274 m). The interiors stay behind their doors.

## M8: story quests (#969)

Re-enacting the story's chapters as quests, chapter 1 (103期 April, five parts, 737 turns) first. A quest is a part;
its steps come from the scenario: each run of dialogue at one place is a step. "Go to" steps put a waypoint on the
minimap and a marker in the world at the campus spot or door for that place, with its name from the story's own
background note (部室, 正門前). Arriving plays the scene: best by handing the turn range to the story reader's own
playback (camera, motions, expressions, voices, already exact), the walk being what joins the scenes.

Chapter 1's places, in order: the bus, the gate (`story_bg_image_002`), the dorm entrance, the classroom; the storeroom,
the club building's corridor, the hall (`ppadv141`), Kaho's room (`ppadv201`); the gate again, the dorm bath
(`ppadv111`), the skating rink in town; the club room (`story_bg_image_016`), the corridor, the lesson room
(`ppadv131`), Kaho's room; the classroom corridor, the club room (`ppadv101`), the rooftop, the music hall's stage wing.
About half are 3D sets the walk can take you into (M3/M4); the bus, the classroom, the rooftop and town are 2D
backgrounds only, so those steps show the story's own picture (as the reader does), with no walking. Two mismatches to
settle **(ask)**: chapter 1 is a spring day in the 103rd term (Kozue, Tsuzuri, Megumi, Sachi), the campus is The Buds'
December night of the 105th; so quests want M4's daytime sets, and the cast in the story's own costumes (each turn's
`costumeId`). You play Kaho, as chapter 1 does.

## Not on the list: driving (#974)

Taken off the milestones on 2026-12-22 (the user: not a priority); the scope stays here and on #974.

the site's `docs/campus.md`, "Driving": no drivable vehicle in the dump (buses and the shinkansen only as window views; stage 02's
shinkansen on rails; a raft). A car or bike from outside the game is the user's call; the rest is a library's ray-cast
vehicle on the same floor mesh, a chase camera and a seated story motion for the driver.

## M10: minigames from the story (hasu-campus#12)

Asked 2026-12-22: small games at the places the story has them happen, with its own props. Tea in the club room
(`ppadv733_kozue_teapot`, `737_teacup_saucer`, `005_japaneseteacup`; the club room set `ppadv101` or With×MEETS room 03),
fishing (`ppadv302`/`303`, Rurino's and Tsuzuri's rods; `025_fish`, `613_getfish`), carrying boxes (cardboard `066`,
`320`, `365`, `765`), rafting (`ppadv328_raft`, `330_paddle`, `329_woodstick`, water surfaces `339`, `606`). Stage 38 has
no lake (its far layer `enkei` is mountains, trees and street lights; 蓮ノ湖 is in the story's 2D backgrounds
`story_bg_image_199`, `512`, `169`), so the lake games are their own places built from the story's raft and fishing
scenes. The story shows these happening but has no rules for them: each game's rules are ours **(ask)**, a row each.

### Scope (2026-12-24)

**The game has no minigames.**
- `dump.cs` 5.1.0 has no minigame classes. `GameContentsType` is only SchoolStage and RhythmGame, and
  `GameDefine.eContentsId` lists no game modes besides the live ones.
- None of the 262 decoded master tables has a minigame, and nor do the API groups.
- The story engine has no input or branch command.

So the rules come from elsewhere. The user picked arcade games, borrowed from open-source games rather than invented
(2026-12-24). An Antigravity agent surveyed them (the report is git-ignored, in `out/minigames-research.md`).
- Each game gets one "borrowed" row naming its source and our changes, and needs the user's OK.
- Ported code keeps its licence notice (CLAUDE.md).
- The way into each game is a marker on the campus (E) plus a P-list entry (composed, a row).
- The lake comes from the private 蓮を散歩 mirror backup (CLAUDE.md's source order).

**What the story gives each game** (`data_cache/motions_meta.json`, the scenarios). The story puts props on bones
with its own offsets (`CharaItemBoneShowCommand`).

| Game | Scene | Motions | Props, sounds |
| --- | --- | --- | --- |
| Tea | `104-ep13-part11` turn 4, set `ppadv133_clubroom_9_nopot` | pour `06190`, finish `06191`, saucer wait `06200`, serve `06201`; seated drink `22850` | teapot `740`, swapped to `741` (with the stream); cup and saucer `737`; `se_adv_pour_tea_0001`, `se_adv_teacup_put_0001` |
| Boxes | `104-ep1-part17`, `103-ep1-part2` | lift `02160`, hold `04490` (a held pose), put down `02161`; no carry-walk | `066`, `320`, `365`, `765` |
| Fishing | `104-ep6-part4` (2D pond) | snatch the rod `05270` (loop), lift `03250`, look `05280`, hold to the front `05281`; no cast or reel | rods `302`/`303` (line already cast), `613_getfish`; the bite and splash SEs |
| Rafting | `104-ep1-part7/8`, `104-ep5-part2` (2D lake) | paddle `04320` (loop, its boat sound built in), capsize `04321`, float `04330`, finishing lunge `04322` | raft `328` on LeftFoot, paddle `330`, branch `329` (breaks into `331`), water `339`/`606` (Plane + `RS_Ocean`, empty in our GLB export) |

**M10.0, the groundwork** (lands with tea):
- **Story motions on a member**: @a, then @l, then @o, then back to the gait, plus holding or scrubbing a clip.
  `CampusMember.Hold` freezes the gait for good today.
- **Props on bones**: a port of `CharaItemBoneShow`, read from the scenario turn.
- **Sound effects**: `se_adv_*`. First check that the archive has them as audio; if not, it's a hasu-web-reader export.
- **A minigame frame**: a spot in `Use()`, the P list, a HUD meter, timer, score and result card, and the best score
  kept in PlayerPrefs.
- **A place kind for prop-built sets**, like `FieldStage`.
- **Rules as pure C#** with EditMode tests.

**Done in Unity (2026-12-24, hasu-campus#36 and hasu-campus#37):** a story motion on any member as the scripts play one
(`CampusMember.Act`: a 0.5 s crossfade into its @a, then its @l), hand props from the scenario's own offsets
(`StoryScene`, a port of `CharaItemBoneShow` reading the site's compiled scenario), the story's sound effects
(`CampusSound`, from `Local/sound/`), and the tea itself (`TeaParty`, `TeaRound`, `TeaHud`): a place of M4's kind
`Minigame` (`CampusPlaces`), built from props in a scene of its own, reached by a "Make tea" disc in the club room (03)
as M4's doors are (the user, 2026-12-25; a marker by the gate until M4 gave the campus its club room door), left with Esc. The scene's cameras are all 10° two-shots or close-ups, so the widest (its pour, turn 4 at 6 s)
stands for the table; one chair across the table is out of its frame (the HUD names who ordered). The tea's liquid is a
shader new to the Metal cache: magenta from a Claude session until a Terminal.app run warms it. The tea's HUD is uGUI on
the camera (it records into clips); moving it into the UI Toolkit HUD and its fonts (hasu-campus#59) is a follow-up.

**M10a, tea (first).** The set and seats are `104-ep13-part11`'s; the club (minus you) sits at the chairs. Rules from
[JustKesha/coffee-shop-game](https://github.com/JustKesha/coffee-shop-game) and
[LiteFeather1/pumpkin-cafe](https://github.com/LiteFeather1/pumpkin-cafe) (both MIT):
- **Orders**: a member asks for half, standard or full (100, 175 or 225 ml of a 250 ml cup).
- **Pour**: hold Space. After 0.35 s she pours at 50 ml/s (`06190` held, `741`, the pour SE).
- **Stop**: release to stop (`06191`). Going over 250 ml spills the cup.
- **Accuracy** is `100 − |v − target| / 250 × 100`: 92 or more is Perfect (100 points), 80 or more is Good (70).
- **Serve**: A/D picks the member, Space serves (`06200`, `06201`), and she drinks (`22850`).
- **Patience** runs 25, then 20, then 16 s. The tip is `clamp(p / 0.7P, 0.33, 1)`, and the streak adds +10% per
  cup.
- **A round** is 6 orders or 120 s.
- **Our changes**: one liquid to a target instead of ingredient ratios; the pour rate doubled to fit `06190`'s
  5.1 s; the readout fades as orders go on.

**Boxes done in Unity (2026-12-25, hasu-campus#38):** Kaho's room from 104-ep1-part17 behind a disc in the dorm corridor; the
rules as approved, and (the user's pick when 8 doubles came to 4.5 m) a stack full to the ceiling, 2.25 m, is carried
further in. Both games are `CampusMinigame`s now (hasu-campus#36's minigame interface), each a `Minigame` place of M4's with
its own HUD on `MinigameHud`.

**Fishing done in Unity (2026-12-25, hasu-campus#39):** the lake from the 蓮を散歩 mirror's backup (`tools/make_lake.py`: its
meshes round the lake, mirrored into Unity's space, drawn with their vertex colours under the site's daylight; its own
shaders not ported), the pier's end, the story's rod, snatch, catch and sounds, hasu-campus#39's rules. A disc past the outfield
track's far end, towards the lake, leads there. Rafting (hasu-campus#40) can use the same `LakePlace`.

**Rafting done in Unity (2026-12-25, hasu-campus#40):** on the fishing's lake, from just off the pier straight across to the far
shore (the user's pick: the story's crossing has no gates), the story's raft, branch, paddling, capsizing and lunge,
hasu-campus#40's rules. A disc beside the fishing's leads there. With it, M10's four games are in.

**The HUDs redone (2026-12-25, hasu-campus#70):** the first ones were uGUI on the camera and looked made up. They're now on the
walk's UI Toolkit panel in the game's rhythm-game look (the user's pick from the survey in `out/game-ui/report.md`):
its digits, judgement words, ring gauges, bars, speech bubble and result screen from the APK (`tools/make_hud_assets.py`),
in FOT-RODIN Pro with its outlines. Their words follow a text guide (`out/game-text/report.md`, the user's OK): a key
cap then a short verb, no warnings ahead, the game's judgements in caps, one-time tips. Key caps go first across the
campus's prompts too. Rows: the HUD, the key caps, the words, the fishing's nibble.

**M10b, boxes.** Rules from [oli-broughton/open-stack-game](https://github.com/oli-broughton/open-stack-game) (MIT),
standing in place, since the story has no carry-walk:
- **Lift** with `02160`, then a marker sweeps (1.25 s at first, down to 0.65 s) while she holds `04490`.
- **Put down** with `02161`.
- **Placement**: within 7.5% is Perfect; within 45% is Good, but the stack wobbles. A miss or a full wobble costs one
  of 3 lives.
- **A/D** picks the single-box or double-box pallet. A round is 15 boxes.

**The lake place** comes before fishing and rafting:
- Convert the mirror backup's 蓮ノ湖, its pier and shore (about 46 × 97 m) into a git-ignored Unity asset, aligned
  with stage 38. Check whether its x is mirrored.
- Its own water if it draws in Unity; otherwise `RS_Ocean` ported onto the story's plane.

**M10c, fishing at the pier.** Rules from [masafykun/sea-fishing](https://github.com/masafykun/sea-fishing) (MIT) and
Animal Crossing (at most 4 nibbles, then the bite):
- **Wait** 1.8 to 5.2 s; pressing early scares the fish.
- **Bite**: press within 0.55 to 1.36 s (the bite SE, `05270`).
- **Fight**: hold and release to keep the tension in a drifting safe zone. At 0.97 the line snaps; slack fills an
  escape meter.
- **Land it**: the splash, `03250`, `05280`, `05281` with `613`.
- **A session** is 120 s, with the combo capped at 2.8×. No cast, as in the story.

**M10d, rafting across the lake.** Stroke physics from
[suhasaraos/local-ai-agent-team-game](https://github.com/suhasaraos/local-ai-agent-team-game) (MIT):
- **Strokes**: A/D, thrust 3.4 m/s², stamina, drag that's stronger sideways than forwards.
- **Capsizing**: `04321` into `04330`; tapping Space climbs back on.
- **The branch oar** wears out and snaps into `331`.
- **The finish**: the lunge `04322`.
- **Open question**: its 265 m slalom is longer than the lake. Either a shorter crossing with gates, which are
  composed unless the game has a buoy prop, or a race to the far shore.

**M10e, the minigames' hosts (hasu-campus#176, PR hasu-campus#184).** The four discs that led into the minigames give way to a member by each who asks
you along (`MinigameHosts`; the user's plan, 2026-12-29, its hosts and lines approved):
- **Who**: Rurino by the lake for the fishing, Kosuzu 5.7 m beside her for the rafting (where M10c's and M10d's discs
  stood), Kozue in the club room for the tea, Kaho a step out from door10 in the dorm corridor for the boxes. Walking as
  the host, Hime, Sayaka and Sayaka take their places; Kozue isn't one you walk as.
- **How**: each stands in her standing motion facing where you come in, built near you as the members are but none of
  them (the living campus and the minimap leave her alone). Her name's minigame floats over her; the prompt names both
  ("Talk to Rurino · Go fishing"). Talking to her, the walk's talk view (no story cameras: there's no story) and her
  composed lines, Japanese and English, with her own expressions, unvoiced: two or three the first time in a walk, then
  a one-line invitation. Her last line offers the minigame (its Start pill, Enter or E) or Not now (Esc); Space only
  reads on.
- **After**: Esc out of the minigame puts you in front of her, facing her, with no talk. Places (P) still goes straight in.

**After M10** (noted only): the batting center (`03030`–`03032`), cleaning (`05480`–`05484` loops), skating (the rink
is 2D only), the pillow fight (`03210`/`03211`, villa `ppadv222`).

## M11: the rhythm game (#970)

Asked 2026-12-22 as the flagship: walk onto a stage (the gate's The Buds stage, the music halls' stages with M4) and
play the game's own rhythm game to a song, its Fes×LIVE performance or an MV behind the notes. First the charts: they're
in the dump as rhythm-game `.bytes`, still scrambled after the AES step (the site's `docs/game-data.md`, "resource_type 192"), so
decoding them from the game's code (`dump.cs`) comes before anything. Then the game's own note look, judgement windows
and options (its UI prefabs, `RhythmGameOptionSlider`), the song from the lives' `audio.m4a` (or the game's song files),
the performance by the choreo viewer's engine, and touch latency measured on phones.

## M5: lines with their story motion and expression (hasu-campus#3)

Scoped 2026-12-27. A talk's lines are text only today: each line's motion id is in the data (`CampusTalks.Line.motion`)
but nothing plays it, and the face stays on the walk's live rig.

The user's decisions (2026-12-27):
- **Motion and face first.** Voice and the A/B lip flap are M5b. The game flaps only while a voice is audible, and
  the story's voices are WebM, which Unity can't play, so they'd be converted to Ogg in `Local/`.
- **Two composed pieces approved, each with a row:**
  - after a talk she goes back to her standing loop (in the story she keeps the last motion's `@l`);
  - during a talk, and only then, her face is driven by the story's expression system (`Tecotec.EmotionHandler`, as
    the story itself does), with the live rig outside talks.
- **Talks with you only.** The members' own chats (CampusLiving) come after.

How the game does it, from the site's `docs/story-reader.md` ("Story motions", "Expressions"), `storyMotion.ts`
and `storyEmotion.ts`:
- **Motions.** A motion crossfades in over 0.5 s (`ModelHandler.Play`). playType 2 plays `@a` then loops `@l`, playType
  1 plays `@l` only, and playType 0 plays `@i @a @l`. Breathing is 0.2 unless the command gives a weight.
- **Expressions.** An emotion sets every key linearly over `TransitionTime` (0.2 s), unless the command gives a time or
  the emotion has `UnuseTransition`.
- **Same face.** Live costumes carry the story emotions' blendshapes (checked on three costumes), so the walk's
  costumes can wear them.

The plan, in one PR:
1. **Data.** `tools/make_campus_npcs.py` writes a 5th element on each line: `cues`, per walk character on it (her, and
   the player too in npcs-&lt;cid&gt;.json). Each cue carries:
   - the motion: `m`, `p` (playType), `s` (starts on this line: `motionStartTurn`), `b` and `n`;
   - the expression: `e` and `et`;
   - `ec`, an unusual emotion file;
   - `ev`, the timed intra-line events.

   npcs.json lines gain her cid as the 4th element. The beta browser reads `line[3] ?? npc.cid` and ignores the 5th.
   Don't run `--site`: a hasu-web-reader session copies the data over.
2. **Bundles.** `tools/make_manifest.py` adds every cue motion: about 490 groups, which aren't in the manifest today.
3. **Unity.**
   - `CampusTalks.Line.Cues`.
   - `StoryEmotion`: a port of `storyEmotion.ts` with its RVAs, using FaceRig's file map and blendshape resolver.
   - `CampusMember`: a story-face mode, `Act` with an optional `@i`, and a per-act breathing weight.
   - `CampusHud.LineShown`.
   - `TalkStaging`, which on each line does three things:
     - starts a motion that begins there, and enters `@l` for one already under way;
     - plays the expression;
     - fires timed events at their offsets, applying the rest at once when you advance early.

     At the end it runs `EndAct` back to standing, hands the face back, and releases the bundles after the blend.

   Seated Sachi is unchanged.
4. **Checks.**
   - EditMode: `StoryEmotion` against Kaho's emotion JSON (0.2 s transitions, `UnuseTransition`, the 5.3 s blink),
     cue parsing, and every cue motion in the manifest.
   - PlayMode: `CampusTalkMotionTest`, walking as Kaho and talking to Ginko. Each line puts the speaker in its clip
     with the emotion's weights, the listener follows her own cues, and the end goes back to standing and the live
     face.
   - A before-and-after clip for the PR.

Follow-ups, each an issue when M5 lands: M5b (voice and lip flap), the members' own chats, blush and tears, and the
browser's M5 (a hasu-web-reader session).

**Done 2026-12-27** (PR hasu-campus#124), as planned, with these specifics:
- The cues: 3,447 lines across `data/campus/` cue 598 motions; the manifest gained the 587 it lacked. A cue's `m` / `e`
  are only for characters shown at the line's start (a hidden one's snapshot is where she was last seen); `ev` lists her
  commands during the line as `[t, "m", motion, playType, immediate, normalizedTime, breathing]` and
  `[t, "e", expression, sec]`.
  The per-player files grew from about 65 kB to 125 kB (32 kB gzipped).
- A motion under way since an earlier line carries `t`, how long it has run at the line's message (from its command's
  time, or the line whose opening ran it): it crossfades in there, through in → action → loop, as the game's skip seeks
  it (`OnSkipAnimationCorrector.GetMotionState`). Next before a line's commands have run drops them: the next line's
  snapshot has them done.
- A talk motion started during another's crossfade blends from the pose on screen (`CampusMember`'s act mixer has three
  slots, the older ones keeping their shares as the newest rises), and a released motion's clips are forgotten only
  once no one's pose has any weight of them.
- When the talk ends, the story face goes to NORMAL_TUUJO over its transition before the live face takes over, so
  the hand-back doesn't jump (part of the face's composed row).
- `CampusBootstrap.stageTalks` turns it off, for the PR's before clip (`CAMPUS_TALK_BEFORE=1`).
- Follow-ups filed: M5b voice and lip flap hasu-campus#126, the members' own chats hasu-campus#127, blush and tears hasu-campus#128 (M5c), the browser's M5 hasu-campus#129.

## M5b: lines' voices and the story's A/B lip flap (hasu-campus#126)

Done 2026-12-28 (PR hasu-campus#130, after M5's hasu-campus#124). How the game does it, from the site's `storyEmotion.ts`,
`AudioMixer.ts` and `StageCanvas.tsx`:
- **The flap.** While the voice is audible, the game's lip-sync callback calls `PlayABLip` every frame. Every
  `LipInterval` (0.125 s) that sets the AB shape (`Face_.Mouth_A`) to a random entry of `LipWeights` ([0, 40, 70]),
  never the same index twice in a row. `SecondsToEndLipSync` (0.2 s) after the last pulse the vowels snap back.
  `[キャラ口パク開始 <char> <sec>]` (`CharaLipCommand`) runs the same flap for `sec` seconds without a voice, every 0.125 s
  unless it gives an interval; leaving its line early closes it (`CloseABLip`).
- **"Audible".** The reader's gate is the RMS of the voice's last 1024 samples, as a level of (dB + 48) / 30, over 0.08
  (about −45.6 dBFS).
- **Shared recordings.** 243 of the talks' lines play only a part of a clip (`voiceStartSec` / `voiceEndSec`, a
  recording spread over several lines), as the reader plays them. The voice stops when you go to the next line.

What changed:
- **Data.** Each line gets a 6th element, its voice: the clip's id, or `[id, start, end]` for a part (end null: to the
  clip's end). A voiced line with no cues has `{}` for its 5th. `ev` gains `[t, "l", sec, interval]` for the story's
  flap commands (21 in the talks). Every one of the 3,447 lines is voiced, with 2,117 clips. The per-player files grow
  from about 125 kB to 140 kB.
- **Voices.** `tools/make_talk_voices.py` copies each clip the talks use from the store's WebM to Ogg Vorbis in
  `Local/voice/<id>.ogg` (git-ignored, 107 MB, about 25 s with ffmpeg on every core).
- **Unity.**
  - `CampusTalks.Line.voice` / `voiceStart` / `voiceEnd`, and lip events.
  - `StoryEmotion` gains `PlayABLip` / `DoPlayABLip` / `CloseABLip` / `TerminateLipSyncTransition`, with the reader's
    RVAs.
  - `CampusVoice` loads the clips and gates them. `TalkStaging` loads a talk's voices as the talk starts, plays each
    line's as it's shown (from when it's in, if still loading), and stops it at the next line or Bye. While it's
    audible, `TalkStaging` calls the speaker's `VoiceActive`.
  - The gate reads the clip's samples at the line's own clock, the game's time, not the sound card's position, so a
    recording at a fixed frame rate flaps where the voice is.
  - When the talk ends, the live face waits for the flap's close too.
  - `TalkStaging.speak` turns it off for the PR's before clip.
- **Checks.**
  - EditMode `StoryEmotionTest`: the flap against Kaho's EmotionData, the gate on a made-up clip, parsing, and every voice
    converted.
  - PlayMode `CampusTalkMotionTest.GinkoTalkSpeaks`: each line's voice starts as the line is shown, and only the
    speaker flaps, with weights among `LipWeights`. The flap closes after the voice, and Bye stops it.
  - The clips carry the voices (`ClipRecorder.Sound`, mixed in by `tools/make_clip.py`).
- **One composed piece** (approved 2026-12-28, a row in `docs/data-not-from-the-dump.md`): 26 voiced lines in the talks
  are off-screen voices in the story, so the game gives the speaker no expression and no flap. On the walk she gets the
  story face for the talk and flaps with the lip data of the emotion it's at (NORMAL_TUUJO's).

## M5c: the story's blush and tears on the talks' faces (hasu-campus#128)

Done 2026-12-28 (PR hasu-campus#156, after M5b's hasu-campus#130). How the game does it, from the site's `docs/story-reader.md`
("Tears", and blush under Expressions), `storyTears.ts`, `faceFlush.ts` and `storyEmotion.ts`:
- **Blush.** `[顔紅潮操作 c lv fade]` (`SchoolTears.FlushingController`) fades `_SecondaryColor.a` on the face material
  (secondary texture `face_cheek_cry`) linearly to the level over 0.1–10 s, from what's on screen.
- **Tears.** `[涙生成 c 3d_tears_<id>]` hangs the character's tears prefab on her costume: its own Spine_03 / Neck / Head
  follow her body through a `FaceBonesCopier`, and its Animator (`tears_controller_<chr>`) has a Hold layer and 15 Flow
  layers. `[涙再生 c store flow]` sets TearsHandler's levels (store 1 or 2: the first or second hold; flow 3–5: random
  Flow_* triggers from `TearsSettings`' lists, 4 and 5 looping); `[全涙停止]` and `[流涙停止]` stop them. Every frame of
  an expression change, `EmotionHandler` tells the tears the expression and its ratio, and each blink the eyelid's weight.

Is the blush drawn? Not by the game, nor here. The costumes' face material is `MELPOT/Toon/UberToonShader` with
`_ENABLESECONDARYTEX_ON` and `face_cheek_cry`, but its iOS bundle (whose Metal programs the Mac editor draws) ships 39
variants, none with that keyword. None samples `_SecondaryTex`, and `_SecondaryColor` appears only in their
per-material constants (checked on the decompressed Metal sources, 2026-12-28). So `[顔紅潮操作]` fades a value nothing
reads, as on an iPhone. The user's pick (2026-12-28): port it as the game has it, with no composed blush.

What changed:
- **Data.** `line_cues` gains `bl` (`[level, fade]`, where she's blushing) and `tr` (`[store, flow, her latest
  expressions]`, where she's crying). `ev` gains `[t, "bl", level, fade]` and `[t, "tr", store, flow]`. A shown
  character without them has none. In the talks: 22 cues cry (Kaho, Ginko, Kosuzu and Ceras), 15 blush, and no line
  has either mid-line. `make_manifest.py` adds the tears prefabs the cues need (`3d_tears_<cid>`, about 70 bundles each).
- **Unity.**
  - `TearsHandler` ports TearsHandler, TearsController and TearsAnimator (levels, the random flow, SetExpression,
    SetBlink) over the Animator's parameters.
  - `StoryTears` puts the prefab on her as `OnTearLoaded` does, its bones copied by the walk's `FaceBones`. The
    prefab's own Animator, meshes and World-space particles run natively.
  - The prefab's `TearsSettings` and `TearsController` are the game's Assembly-CSharp scripts. So their stubs are too
    (`Assets/Campus/GameScriptsAssemblyCSharp/`, no asmdef), read through Core's `ITearsSettings`.
  - `StoryEmotion` gains the tears hook (`ITears`: TransitionEmotions' ratio, TransitionBlink's eyelid).
  - `FaceFlush` ports FlushingController, writing through a property block so the bundle's material is left alone.
  - `TalkStaging`:
    - loads the tears of whoever in the talk cries as the talk starts;
    - restarts them at the first line's levels (the reader's jump: the Animator run 2 s, without particles);
    - sets each later line's levels in order, and sets each line's blush (at once on the first line, faded on later ones);
    - plays the commands during a line.
  - `TalkStaging.cry` turns it off for the PR's before clip.
- **Checks.**
  - EditMode `StoryTearsTest`: the handler on Kaho's own controller parameters and TearsSettings (from the reader's
    export), the story face's hook, parsing, and every crying member's tears in the manifest.
  - PlayMode `CampusTalkTearsTest.KahoCries`: Sayaka's talk 10 as Kaho. The prefab binds, she cries on lines 1–2 (the
    flows fire, the tears show, its Spine_03 sits on her UpperChest), she's dry from line 3, and the prefab goes after
    Bye. Clips `talk-tears-sayaka` and `-faces`, the voices mixed in.
  - PlayMode `KahoBlushes`: Rurino's talk 14. The face's `_SecondaryColor.a` is 0.3 from the first line, the face draws
    the same at 0 and 1, and it's reset after Bye.
- **One composed piece** (approved 2026-12-28, in the talk face's row of `docs/data-not-from-the-dump.md`): at the
  talk's end her tears stop (`StopCry`) and run out, and her blush goes back.

## M5d: the members' own chats play their lines (hasu-campus#127)

Done 2026-12-29 (PR hasu-campus#152, after M5b's hasu-campus#130 and M5c's hasu-campus#156; the members' chats don't cry, M5c's tears and blush staying on talks with you). `CampusLiving`'s pair chats (M6) showed their exchange as overheard
subtitles, a line every 3.2 s, while the members stood. The `meet` exchanges and the pairs' talks already carry each
line's cues for both and its voice (M5, M5b).

The user's decisions (2026-12-28, a row in `docs/data-not-from-the-dump.md`):
- **Voices.** Only the chat whose chip shows (the nearest within 10 m) is heard, from the speaker's head, as loud as
  1 − your distance / 10 m. The others play silent, mouths still (the game flaps only to an audible voice).
- **Pacing.** The reader's auto mode: a line moves on once its voice is over and 0.8 s more (`autoPlayDelaySec`), or
  at once where the next line goes on in the same recording, and not before its last command has run. 396 of the
  meetings' 672 lines have a voice longer than the old 3.2 s (median 3.7 s, longest 15.5 s).
- **Range.** A chat is staged only within the near LOD (18 m, 12 m on phones; let go 1.5 m past it), so its bundles
  load only there. Further off both stand, as before.
- **M5's and M5b's composed rows apply** to the chats: back to standing at the end (or as the chat leaves the near
  LOD), the story's face for the chat only, and an off-screen speaker flapping with NORMAL_TUUJO's lip data.
- **Seated, walking and lying motions are left out**, in talks with you too. The first clip showed Ginko and Ceras
  sitting on air: their courtyard exchange (105-ep1-part6) is on a bench, and every motion it cues is 着座. A motion the
  game's motion list describes with 着座, 歩, 走, 座る or 寝 isn't played (`TalkStaging.Standing`). She stays as she is,
  and her face and voice go on. That's 238 of the 1,476 motions cued in the meetings and 1,136 of the 5,708 in the
  pairs' talks. The browser's M5 (hasu-campus#129) should do the same.

What changed:
- `TalkStaging` plays any number of talks at once: one stage per talk with you or staged chat, over one shared cache
  of motions (held and released per stage). A chat's voices load only once it's heard. Its clock is `CampusLiving`'s,
  held at a line's start while the line's motions and (heard) its voice load (5 s at most). A chat staged partway
  through a line picks it up there: its motions from that far in, its commands so far at once, its voice from there.
- The packaged Mac and web players ship the store's `3d/metadata/motions.json` (`tools/package_mac.py`) for
  `TalkStaging.Standing`.
- `CampusLiving.LineSeconds` paces the lines, staged or not, from each voice's length. `CampusVoice.Seconds` reads that
  from the Ogg's last page without decoding it (equal to ffprobe's on 40 of the 2,117 clips, and to the decoded clip in the test).
- `CampusBootstrap.stageChats` turns it off, for the PR's before clip (`CAMPUS_CHAT_BEFORE=1`).
- `ClipRecorder.Sound` and `tools/make_clip.py` take a gain, so the clip's voice is as loud as the walk heard it.
- Check: PlayMode `CampusChatStagingTest`, Rurino and Hime in the morning at the school front (104-ep3-part5, line 25,
  whose motions are all standing ones but the walk-in they start in, left out). Each frame
  of the chat has both in the motion and expression the story has them in by then, each voice is heard at the speaker
  and only she flaps, and each line stays up past its voice. At the end both go back to standing and their live faces.
  Their next chat, begun 30 m off, isn't staged until you come near partway through a line.

## M12: a Unity version (hasu-campus#14)

The user's pick on 2026-12-22, after v1: "Ship browser v1, then Unity". A Unity 2022.3.62f2 project on its own branch,
from a copy of BundleProbe (`.inspect-tmp/unity-bundles/BundleProbe`, memory `unity-oracle`: every game bundle loads,
the venue and character shaders run on Mac Metal, MagicaCloth 2 is imported), alongside the Quest 3 side quest's native
Unity app. What carries over: `npcs.json`, the zones and spots, the gait windows, the roadmap. What doesn't: the game's
own scripts load as missing scripts (faces and blink, helper bones, the lighting timelines that light this campus), so
they're ported to C# from the browser's ports. Where Unity helps most: M6 (NavMesh), M10 and M11 (input
and physics), and the game's own shading and cloth. Renders from a Claude session need the user to warm the Metal
cache once from Terminal.app. The browser stays the version a shared link opens.

Talking, the minimap, members built near you and a character menu (M1 parity, M2's UI) arrived 2026-12-23, moved here
from #430: `CampusHud` (UI Toolkit: the message window in Klee One, the minimap, the menu), `CampusTalks`
(hasu-campus's `data/campus/`, with the per-player talks), `CampusMap`; members are built within 48 m and freed past 70 m
(`campusStage.ts` NEAR and FAR). A load whose coroutine stopped (a test's teardown) used to block every later load of
its bundle; `BundleStore` now keeps the request itself.

**Gaits** (2026-12-23, the user: the walk hiccuped back to its start, looked like stumbling, and was too slow). The
gait windows didn't carry over after all: the walk-out and run-out strides (`gait.ts`) don't close, so each loop
jumped at its seam (recorded in headless Unity: the run's pose moved 9 times a normal frame's there, the walk's 4
times), and taking the walk-out's travel out evenly made her surge over her feet. The story has looping gaits of its
own, found by scanning every motion's @l for swinging legs: Kaho's 歩く (`mot_00_40420`–`40424`, 105-ep12-part13,
2.73 s), Rurino's (`40440`–`40445`), 上機嫌に歩き続ける (`40230`), and the runs 走る (`01280`, 1.53 s), 走る2/3
(`01284`, `01287`) and Kaho's 走る (`07380`). The Unity version now walks on `40420@l` and runs on `01280@l`: both walk
in place, so her speed is how fast the planted foot slides back (0.58 and 2.87 m/s on Kaho; the run was 1.53 m/s).
The browser still uses the old windows: moving it over is for a hasu-web-reader session.

**A Mac app** (2026-12-26). The user asked how to release the Unity version on the site. A WebGL build can't be made:
the walk loads the game's iOS bundles (8,603 files, 1.8 GB), which a WebGL player can't load, and their shaders come
only compiled. So the user picked a macOS app, built for now to run and test locally, with hosting and sharing it
decided later. Left out are the private pieces: the mirror's lake, the movies' songs and the Hikari dance, and
FOT-RODIN. `tools/build_mac.mjs` builds it, and `tools/package_mac.py` puts the game data it reads into its
StreamingAssets. A player reads only that copy (`HasuPaths.Packaged`).

A macOS player refuses iOS bundles (the editor doesn't check). With the user's OK, the app's copies are re-marked
StandaloneOSX, with only the target-platform field changed. `tools/smoke_mac.mjs` checks a build: the gate, the dorm hall
and a Buds song, recorded. It caught a HUD that cleared the screen, a song deadline that ran out during a slow load, and
the built-in `Unlit/Texture` missing from the build. Running it needs two approvals from this Mac's Santa, for the
player template's binary and for Unity's mono. README, "Building the Mac app".

## M13: scenes in place with the story's cameras (hasu-campus#15)

Asked 2026-12-22: "Read this scene" is a jump out of the game; instead roaming should blend into the story's own shot.
Every story turn's `stateBefore` holds the story camera (`camera.position`, `rotation`, `fov`, e.g. fov 10 at
(−3.45, 0.3, −5.6) in 105-ep12-part9) and each character's `position` and `rotation` in the same space (the story stage's,
with the set placed by its prop_show). So a talk: the two of you placed as the scene has you relative to each other,
about her campus spot (one rigid transform taking her story position and facing to her spot), the follow camera blended
over about a second into the turn's story camera through that transform, the scene's turns played with its camera cuts
(and motions and expressions, M5), then back to the follow camera. Quest scenes (M8) play the same way. To check: the
story's long lenses see past the members into whatever stands behind them on the campus (the story set had a wall or a
backdrop there), and objects between camera and members that the set didn't have.

Scoped 2026-12-28. Today a talk swings the follow camera to an over-the-shoulder view (`CampusBootstrap.TalkView`,
`FollowCamera`) while `TalkStaging` plays each line's motion, expression and voice (M5, M5b).

How the game does it, from the site's `dump.cs` (5.1.0) and `docs/story-reader.md` ("Story scripts", "Depth of
field"):
- **One frame.** `StoryModelSpace` holds the story camera (`storyCamera`: the `StoryCamera` prefab, vertical FOV 10°,
  clip planes 0.3 / 1000), the cast (`modelParentTransform`) and the sets (`ItemShow` sets their local position). So
  turn 0's set transform drops out: one rigid transform from her story pose carries the camera and both of you.
- **Camera commands.**
  - `カメラ移動` is `DOLocalMove` on `localPosition`; `カメラ回転` tweens `localEulerAngles` (`Quaternion.Euler`);
    `カメラズーム` is `DOFieldOfView`.
  - Easing argument 1 is Linear, anything else OutQuad; no time is a cut.
  - A move still running at a line's message is sought into (`CameraMoveCommand.ReStart` 0x41300F4, then
    `Goto(elapsed)`).
- **Depth of field** is URP's Bokeh `DepthOfField` volume (`DepthOfFieldStartCommand` 0x4138A64). This project pins the
  same URP, 14.0.12, so it's the game's own effect, not a port.

Measured across `data/campus/` (2026-12-28; 1,232 talks with you, 2,775 lines; the scripts were throwaway, in `out/`):
- **The lens.** FOV 10° on 2,773 lines (40° on 2), a median 2.2 m from a framed member's head (90% within 4.3 m): hasu-campus#15's
  long lenses are close-ups at about 2 m.
- **Cuts and pans.** 1,204 of the 1,543 line changes within talks cut the camera. 293 lines (11%) pan or turn during
  the line (368 moves, 181 turns, 79 of them already running at the line's message). No zooms.
- **Depth of field** is on for 2,756 lines.
- **The cast.** 601 lines (22%) frame someone of the story who isn't in the talk; 43 frame neither of you; on 177 (6%)
  one of you moves, turns, or appears or vanishes during the line. You're shown in 1,101 talks. You stand a median
  1.1 m from her (90% within 2.2 m).
- **Clear shots.** A line is clear when the segment from its camera to each framed member's head misses
  `Local/collision_38.bin` and no surface is within the 0.3 m near clip. At her spot:

  | Placement | Lines clear | Talks clear throughout | Your story spot is floor, no wall between you |
  |---|---|---|---|
  | A: her campus facing | 92% (gym 60%) | 88% | 91% |
  | B: you stay on the side you came from (mean over 24 approach directions) | 94% | 91% | 92% |
  | C: the best of 24 turns about her spot | 100% | 100% | 1,106 / 1,109 |

  On the living campus (400 talks at random floor points within 10 m of the schedule's spots), B clears 93% of lines
  and C 100%.

The user's decisions (2026-12-28):
- **Placement: B, then C.** She stays where she is. The talk is turned so the story's line from her to you points to
  where you came from. Where any line of the talk would be blocked, or your story spot isn't floor, the nearest of 24
  turns that clears them all is used instead.
- **The absent cast:** a shot that frames someone not on the walk is kept as the story has it, with her place empty.
- **Mid-line moves:** turns (`char_rotate`) play in place; positions stay where the talk's first line put them.
- **Depth of field is in M13.**
- **The defaults, as proposed:**
  - a 1 s smoothstep blend in and out (position, rotation, `tan(fov/2)`);
  - you step to your story place during the blend in, and where the story doesn't show you, you stand outside every
    shot;
  - a line still blocked (other walkers, an odd spot) pulls the camera in front of the obstruction along its line and
    widens the FOV to keep the framing, as `FollowCamera` pulls in.
- **Composed, each a row in `docs/data-not-from-the-dump.md`:**
  - where the scene is set on the campus (B then C);
  - you stepping to your place, and your place off-shot;
  - the blends;
  - the pull-in fallback;
  - the absent cast left out of shots;
  - positions held through a talk.
- **Talks with you only.** The members' own chats (298 meets), quest scenes (M8) and Sachi seated at the council table
  (today's view) are left as they are.

The plan, in one PR:
1. **Data.** `tools/make_campus_npcs.py` writes:
   - a 7th element on each line, `shot`: the camera's position, rotation and FOV at the line's message; its timed moves,
     turns and zooms (`[t, kind, to, duration, easing]`, with `from` and `elapsed` for one already running); and the
     depth of field (focus, focal length, aperture, or off) with its timed changes (`light_dof`). A line's voice is
     null where it has a shot but no voice.
   - per talk, `stage`: her and your story position and yaw on its first line, for the transform.

   Don't run `--site`: a hasu-web-reader session copies the data over.
2. **Unity.**
   - `CampusTalks`: parse `shot` and `stage`.
   - A `TalkCamera`: places the talk (B then C, against the place's colliders), blends in, plays each line's shot
     through the transform (cuts, tweens with the game's easings, sought where already running), runs the pull-in
     fallback, and blends back to the follow camera behind you.
   - `CampusBootstrap`: `StartTalk` / `EndTalk` hand over to it instead of `TalkView`; you step to your place.
   - `TalkStaging`: play `char_rotate` turns.
   - The depth of field: a global URP Volume with Bokeh `DepthOfField` (5 blades, curvature 1), weighted in and out
     with the blends.
3. **Checks.**
   - EditMode: the transform rule against hand-made cases, the shot's parsing, the easings.
   - PlayMode: a talk's camera matches each line's shot through its transform, and is back behind you after it.
   - A before-and-after clip for the PR.

**Done 2026-12-28** (PR hasu-campus#155), as planned, with these specifics:
- The shot is the 7th element of a talk line, `{c, p, d, ev}`: the camera, the poses of the walk characters shown, the
  depth of field and the line's camera, zoom, depth-of-field and turn commands. The stage is read from each one's first
  pose in the talk rather than written per talk. The per-player files grew from about 140 kB to 180 kB (37 kB gzipped).
- The turns are played by `TalkCamera` (it owns where the two of you stand and face), not `TalkStaging`.
- The depth of field needed URP's PostProcessData on the renderer (`ProbeRenderer.asset`), and the camera draws
  post-processing only while a talk's depth of field is up. The message window would have been blurred with the scene
  behind it (a Screen Space - Camera canvas, drawn before post-processing), so while the depth of field is up it draws
  from an overlay camera stacked on the main one (URP 14 applies a camera's post-processing before the next in its
  stack draws), as the game's window is a canvas of its own over the story's 3D view.
- A straight blend from the follow camera behind you to a story shot in front went through Kaho's head; the blends swing
  round the point between your heads instead (`TalkCamera.Arc`).
- `CampusParityTest` keeps the walk's talk view (`storyCameras` off): the browser has no M13 yet.
- Follow-ups: the browser's M13 (a hasu-web-reader session, hasu-campus#163); quest scenes through the story's cameras (hasu-campus#164, they
  wait on M8, #969).
- The members' own chats through the story's cameras, when you ask (hasu-campus#164, the user's pick 2026-12-29; the automatic
  version, blending in whenever you walk near, was rejected). While a chat's chip shows, **Q** (or a click on the chip)
  hands the view to `TalkCamera.Watch` from the line the chat is on, placed as a talk with you is: the one of the two
  nearer you holds her place, the other steps to her story place, and the turn is also the nearest that keeps you out of
  every shot (else you step aside, up to 4 m, and back at the end). Its lines follow the chat's own clock
  (`CampusLiving.LineSeconds`), so the story camera is driven by `chatLineIndex` and `chatTimer`, not the HUD's Next.
  `make_campus_npcs.py` keeps the meetings' shots now: the per-player files grew from 166–187 kB to 177–199 kB (37.8–42.1
  to 39.2–43.0 kB gzipped). Of the 1407 exchanges in them, 2 show neither of the pair and aren't offered.
- What the collision mesh leaves out but the walk draws (hasu-campus#164, 2026-12-29): `make_collision.py` writes it beside each
  collider, `Local/occluders_<id>.bin` (the additive and see-through meshes, the laid sets' leaves and the snow on them),
  and `CampusOccluders` puts it in a physics scene of its own that only `TalkCamera` asks, so nothing that walks or
  bakes the NavMesh meets it. December's light strings at the gate are ribbons 7.6 cm wide wound round the trees, which
  a ray to a head's middle slips past while they cross the face, so the check is a cone from the camera over a 12 cm
  ball round each head. Ginko's first talk now turns from 286° to 1° and both lines see the two of you clear. The
  gate's pale-light particles drift through shots still: particles have no mesh to steer round.

**Its own repo** (the user, 2026-12-22): [coolguy5530/hasu-campus](https://github.com/coolguy5530/hasu-campus),
public, moved out of this repo's `unity/CampusWalk` with its history (`git filter-repo`), so Unity's churn stays out of
the site's repo and its PRs merge into a `main` of their own. It works beside this repo's main checkout
(`HASU_WEB_READER`): the dump, the bundle index, the asset store, the heavy lock and `public/data/campus/` (via
`HASU_CAMPUS_DATA` while that's only on `agents/campus-walk`). This roadmap stays the one place its work is tracked.

### The Unity check (2026-12-22)

A play-mode probe on a copy of BundleProbe (`.inspect-tmp/unity-bundles/BundleProbe-campus`,
`Assets/Tests/CampusFeasibilityProbe.cs`, `campus_manifest.json`; 194 s a run, rendered from the Claude session with the
Metal cache warm) loaded what a Unity campus starts from:

- **Stage 38** (226 bundles): loads in 0.7 s warm, 809 renderers, all 17 shaders supported on Metal. Drawn with nothing
  running, it looks more like the game than our browser port: the gate road's hedges are bushes (the browser draws them
  as black panels: #422), the trees' illuminations glow, the building isn't tinted. 1,108 missing scripts (the game's
  lighting, fixture and crowd components), no colliders (MeshColliders to add), no PlayableDirector.
- **The Buds' house-lights timeline** (`3d_timeline_0031049381`, a prefab of 10 directors): Unity's own tracks load
  (Control, Animation, Activation, Audio, Marker), the game's don't: FixtureSequence and ManualFixtureSequence keep 0
  tracks, CharacterLighting's 2 drive nothing. So the show's lighting would need the browser's port again, in C#.
- **Kaho's winter uniform** (88 bundles): MagicaCloth binds for real (7 cloths, 15 capsule and 2 sphere colliders); the
  avatar and every story motion clip are humanoid, so Unity's Animator retargets any motion onto any body; 34 missing
  scripts (faces and blink, helper bones, face bones), so faces are frozen and helper bones at rest until ported.
- **Where it can run**: the dumped iOS bundles' shaders are Metal, so a build that loads them runs on Mac (checked) and
  iPhone/iPad; Android and Quest would need the Android dump (`data-inspect/android-dl/llll-assets-android.7z`, 18 GB,
  not tried). Not a web link either way.

So for building the game (cloth, retargeting, physics, NavMesh, input for minigames and the rhythm game, and the
game's own look) Unity is easier; for a link that opens on a phone, the browser stays.

### First step (2026-12-22; now hasu-campus's `main` and README)

Kaho walks and runs on stage 38 in Unity, the members stand at the browser's spots. Learned on the way:
- The game's meshes are unreadable to scripts (91 on stage 38) and the scene has no colliders, so the collision mesh
  comes from our GLB export (`tools/make_collision.py`), two-sided (PhysX meets a triangle's front only; the hedge is
  crossed single planes).
- A costume prefab's Animator with the humanoid avatar is on a child, not the root.
- The story's clips bake their travel into the body's pose (no root motion), as the browser found: each stride's hips
  travel is sampled by evaluating the graph, taken back out each frame and used as her speed: 0.70 m/s walking (the
  browser measured 0.70) and 1.53 m/s running on Kaho, hips within 0.06–0.11 m.
- A 0.45 m step (the browser's) let her climb onto the 0.5 m hedge: 0.3 m.
- The sky dome's Shader Graph drew magenta, so it got URP Unlit with its own texture. hasu-campus#2 matches the game's URP asset
  for stage 38 (`InspixLiveURPAsset`, the Fes×LIVE one) and gives the sky its own shader back. The stand-in stays, used
  only when that shader can't be drawn, which is what a run from a Claude session sees: there the Metal compiler can't
  write its cache (`monolithic_metal.pcm: Operation not permitted`), so every shader not compiled yet, URP's own too,
  draws magenta.
