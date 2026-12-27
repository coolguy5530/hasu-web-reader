# The Live Grand Prix (ライブグランプリ)

The game's competition on School Idol Stage: for 4–6 days every player's best Grand Prix Pt. on a set of stages were ranked, day by
day and over the whole event. The site is to run them again, as personal Grand Prix on the beta first (#638, agreed 2026-12-27:
Discord sign-in, any card at max level, server-checked runs, daily leaderboards). This doc is what the 5.1.0 dump says about it, and
the rules the game kept on its server, reconstructed and approved by the user one by one (2026-12-27;
`docs/data-not-from-the-dump.md`).

## What the dump holds (read 2026-12-27)

**Masterdata** (`.inspect-tmp/gam0454/dl/masterdata-decoded/`, read with `scripts/card_details.py`'s `table()`):

| Table | Rows | What |
|---|---|---|
| `GrandPrix` | 69 | 34 personal (`GrandPrixType` 1, 個人戦: 803101–806101) and 35 circle contests (2, サークル対抗戦). `InfoStart/EndTime`, `Start/EndTime`, ranking tabs |
| `GrandPrixQuestSeries` | 207 | 3 a Grand Prix: ステージA/B/C (`OrderId` 1–3), `PlayLimitCount` (0–3), `RetireLimitCount` 1, the event's times |
| `GrandPrixQuestStages` | 828 | 4 a series (A-1 … A-4: QuestLevel 6, 18, 30, 40): `LiveStagesId`, the song (`QuestMusicsDetail`), three score targets, `ScoreBonusValue0–3`, `SkipRestrictedType` |
| `GrandPrixReleaseCondition` | 828 | a difficulty opens when the one before it is cleared (`ConditionsType` 1, `ConditionsValue` = the stage before) |
| `GrandPrixPointBonuses` | 6,990 | per Grand Prix: `TargetType` 1 LimitBreak (by rarity 3/4/5/7/8/9 and limit break 0–4, 100–140 %) and 2 SeasonFanLevel (by member, level 1–10, 100–170 %) |
| `GrandPrixDailyPoints` | 7 | rank → points, two ladders (`CalculationType` 1: ranks 1–1,000; 2: 1–10,000) |
| `GrandPrixRewards`, `GrandPrixRewardDatas` | 2,118 | prizes by rank (the site has nothing to give: left out) |
| `GrandPrixRhythmGameSeries` | 60 | the rhythm-game variant from 805104 / 705104 on (the site has no rhythm game: left out) |

**The client's code** (`data-inspect/client-dump-5.1.0`; `.inspect-tmp/idol-stage/rd.sh`):
- The screens are `VirtualLoveLive*`: the top panel (period, solo result: name, Pt., rank or 集計中), stage select (a cell per series with the
  day's Pt. and rank, the high score and its rank, plays left), difficulty select (locks), `TPopupVirtualLoveLiveRanking` (tabs
  個人ランキングスコア and ステージ別グランプリPt., 当日 and 前日), the member log, prizes, skip, the start confirm ("※リハーサルではありません").
  The banner's art is `image_grand_prix_logo_<id>` (69, one per Grand Prix); the rest is in the prefabs.
- The result is `LiveResultView.InitializeGrandPrix` (0x42C91F8): the Pt. (`live_result_grand_prix_total_point`, or the rehearsal's
  `live_result_grand_prix_rehearsal_point`), what it added, and five bonus rows by `GrandPrixPointBonusType`: LimitBreak (1),
  SeasonFanLevel (2), ClearStatus (3, the stage rank's), SingerCount (4), PlayCount (5). No play report.
- **A kind's bonuses add up**: `GrandPrixPointLoveBonus.Initialize` (0x42C4834) shows ×(1 + Σ(value / 10000 − 1)) over the kind's rows.
- The client's words: LimitBreak counts for a card in a main place on a song its member sings; SeasonFanLevel for a member in the deck;
  each multiplies "the final Grand Prix Pt." (`card_detail_bonus_*`). DR cards can't be used (`grandprix_description_dr_card_disable`).
- The API (`OutQuestLiveGrandPrixApi`): `GrandPrixGetStageSelect` gives `DailyTotalPoint`, `BestPoint`, each series' `DailyPoint`,
  `DailyRank`, `HighScore`, `HighScoreRank`, `PlayableCount`, `PlayCount`, `PlayCountBonusValue`, the stages' rank info
  (`GrandPrixRankDisplayType`: NotPlay, Safety, Rank, Ratio) and a predicted ranking score. Rankings (`GrandPrixRankingType`):
  PersonalPoint (the whole event), DailyPersonalStageA/B/C, YesterdayPersonal, TodayPersonal. Points come as QuestClear or Guarantee
  (`GrandPrixGetPointType`), the event as Notice → Open → Tally → End (`GrandPrixStatus`).
- **The game didn't check scores**: `SetFinishRequest` carries the client's `Score`, `Score2` (`score.ToString()`) and the play report.
- **Time**: the client's day changes at 04:00 (`ServerTime.DATE_CHANGE_TIME_HOUR`, the day of the week as local time less 4 h), and
  every Grand Prix's `EndTime` is hh 18:59:59, which is 03:59:59 JST in UTC: masterdata times are UTC, a Grand Prix day runs from
  04:00 to 03:59 JST.

The HTTP captures (2026-06) were taken after the service ended and have no Grand Prix traffic.

## Reconstructions (all approved by the user, 2026-12-27)

| # | Rule | Proposal | Evidence |
|---|---|---|---|
| R1 | A run's Pt. | ⌊LOVE × each kind's multiplier⌋, the kinds multiplied together | within a kind the client adds (above); its words say each multiplies the final Pt. |
| R2 | ClearStatus | the stage's `ScoreBonusValue<stars>` (0–3 targets reached) | the stage-rank row shows stars and ×; the table has a value per star count |
| R3 | LimitBreak, SeasonFanLevel | every card at limit break 4, every member at fan level 10 (the user's choice); LimitBreak once for each main card whose member sings the song | the masterdata rows and the client's words |
| R4 | SingerCount, PlayCount | ×1.00 (their values were the server's; no table has them) | not in the dump |
| R5 | Daily ranking | each day, each series is ranked by each player's best Pt. on it that day; a rank gives `BasePoint + (MaxRank − rank) × AdditionalPoint` from ladder 1 (ranks over 1,000 by ladder 2 on their per-10,000 share); the day's ranking score is the three series' sum; the event's is the days' sum | the ranking types; the formula joins every row of both ladders exactly (rank 10: 2,910,000, rank 11: 2,900,000; ladder 1 ends at 1,551,000, ladder 2 starts at 1,549,900) |
| R6 | Plays | `PlayLimitCount` counted runs a series a day (0: no limit); rehearsals any number, not ranked | the field and the "plays left" text |
| R7 | Safety, guarantee, skip | left out (no values in the dump) | not in the dump |
| R8 | Day and times | masterdata times are UTC; a day is 04:00–03:59 JST | above |

## Built so far

- Phase 1 (#640, 2026-12-27): `public/data/idol-stage/grandprix.json` by `build_stage_data.py` (the 34 personal Grand Prix with times,
  term, tabs, bonus ladders keyed by rarity / member then limit break / level, 3 series × 4 stages in the other modes' stage shape plus
  `level`, `clear`, `after`, `skip`; the daily points table; and the sections and live stages they use, kept out of `sections.json`);
  the logos (`export_stage_cards.py logo` → `cards/logo/`) and the screens (`export_stage_ui.py grandprix gpranking gpconfirm` →
  `ui/`), uploaded with the user's OK.
- English (#644, 2026-12-27): `translate_stage_text.py` reads `grandprix.json` (its sections, live stages and names); 17 clause patterns,
  four glossary words, the name rules (Live Grand Prix, #N, Solo, 104th 3rd Term) and the three screens' words; still 100 %.
- Phase 2 (#645, 2026-12-27): Grand Prix stages play as rehearsals on the stage page (the Live Grand Prix mode, locks, DR refused,
  song kinds 5 and 6) with `InitializeGrandPrix`'s result; the Pt. is `src/stage/gp/points.ts`. For kind 0 and 4 stages the game's
  server gave the song list (`GrandPrixGetStageDataResponse.MusicList`), which no dump has. Since #649 every stage that names no song offers
  only the songs out by the Grand Prix's start (the user's pick, 2026-12-27; `canPlay(stage, song, from)`). A song's `since` in
  `songs.json` is the later of `Musics.StartTime` and its term's `Generations.StartTime`. The dump's masterdata is the game's last and
  dates 231 of the 236 songs from launch day (2022-12-31 15:00 UTC), so within a term every song counts as out from the term's start.
  All 408 stages keep a song, and 64 offer fewer.
- Phase 3 (#646, 2026-12-27): every live keeps a record (`src/stage/replay.ts`): its seed (mulberry32) and its inputs after how many
  frames (start, collect, use, special appeal, switch deck, mission skip, the auto switches: every input the page gives a live), each
  frame's song time to 0.1 ms. What the live calls itself inside a frame (its auto play) isn't kept. `replay()` refuses a record
  `problem()` finds wrong (a frame going back, more than 240 frames a second of song plus 600, acts out of order or malformed). The
  bloom flowers' `gauge^1.5` became `gauge × √gauge`, since `Math.pow` isn't promised to round alike in every engine. The two agree,
  after rounding to a float and up, for all 2.8 million gauges. Records made in the real page replay to the same LOVE in Node, Chrome and macOS's JavaScriptCore (Safari's engine;
  Playwright's WebKit is killed on this Mac): `src/stage/tools/replay-check.mjs`, records from `flow.mjs RECORD=…` (`PLAYER=`
  random taps, `APPEAL=`). About 15–50 KB a record, 5 KB gzipped.
- Phases 4 and 5 (2026-12-27): the service and the page's part, below.
- Known limits, accepted by the user 2026-12-27 (#650): the page knows its run's seed (the game's draws were on the client too), so a
  player could plan around coming draws; automated play could post top scores (the admin tab hides a player). The game's play limits are
  kept as they are (`PlayLimitCount`: 1 a series a day in 103期, none in many later ones), not capped further. The page moves the live on
  at most 240 times a second of song (`MAX_RATE`, play.ts; #670), so a faster screen never makes a record the check refuses.
- The result's bonus factors (#659, fixed by #670): the rows sit in a VerticalLayoutGroup that controls their width, which the renderer
  didn't do on a group's other axis, so the factors were drawn off the rows' left edge; `screen.ts` `arrange` now does both axes.

## Discord

The Discord application for sign-in (made by the user, 2026-12-27): client id `1586668121438158973` (public). Sign-in is Discord's
**implicit grant** (`response_type=token`, scope `identify`): Discord sends the page back to `stage.html` with an access token in the
address's fragment; the page sends it to the service once, which asks Discord's `GET /oauth2/@me` whose it is, checks the application is
ours and `identify` was granted, and hands back its own signed token (HMAC, 30 days, kept in the browser's localStorage). No client secret
is needed, so none is stored anywhere. The redirect URLs registered in the Discord application (OAuth2 → Redirects) are the beta's
two addresses' `/stage.html` (`https://hasu-beta-396219585185.us-central1.run.app/stage.html`,
`https://hasu-beta-57nolsptda-uc.a.run.app/stage.html`) and `http://localhost:5173/stage.html` for local runs (added by the user, 2026-12-27). Players appear on the
rankings under their Discord display name (`global_name`, else the username; the user, 2026-12-27).

## The site's run of them

- Personal Grand Prix only, on their anniversaries, one 期 a year in turn (2027 103期, 2028 104期, 2029 105期, then round again): every
  Grand Prix of that year's term on its own month and day, its times moved by whole years (`src/stage/gp/season.ts`). The first is
  103期第7回 on 2027-01-10.
- **Test events** (since 2026-12-27; `events.json` in the bucket, scheduled from the admin site's Grand Prix tab, read within 15 seconds):
  any personal Grand Prix moved by whole days to start on a first day picked in the tab, its own season and scores (`<id>-p<first day>`,
  e.g. `803107-p2026-12-27`), each with **its own clock** to see its later days, a 04:00 JST rollover and its results without waiting
  (−1 day, +1 hour, +1 day, 2 minutes before the next 04:00, the last day, its results, back to the real time; at most ±60 days). The
  newest one that's up shows on the banner (marked Preview, and "Its clock is moved…" when it is); a real Grand Prix that's up always
  comes first. One can be taken off the banner (its rankings stay readable) or deleted (its scores stay in the bucket), at most 10. A run
  keeps the day it started on, and its finish window counts in real time (`testSeason`, `seasonNow`, `currentSeason` in
  `src/stage/gp/season.ts`). The first was 103期第7回 from 2026-12-27 to 2027-01-01 (before 2026-12-28 it was `GP_PREVIEW`, now only
  for local runs). The tab also lists the anniversaries the beta runs, from the service's `GET /schedule`. (The industry's usual tools,
  from a research handoff 2026-12-27: a fake clock in tests, a re-dated copy, a moved clock on a test server or season; per-player clocks
  on shared rankings are avoided.)
- Discord sign-in; any card, max level; DR cards refused; the server replays each run on the engine to get its LOVE. Sign-in moves to
  PKCE for every client (the site, the installed PWA, later apps) in #663.
- Tracking: #638 (phases 0–6). Every Grand Prix issue and PR carries the `grand-prix` label (since 2026-12-27; with `idol-stage`):
  `gh issue list --label grand-prix`.

## The service (`services/gp/`, phase 4)

`hasu-gp` on Cloud Run (`https://hasu-gp-396219585185.us-central1.run.app`, one instance, no framework, `services/shared/` helpers),
its data in the private bucket `gs://hasu-archive-gp` (made 2026-12-27 with the user's OK). It runs the page's own code (`engine.ts`:
`src/stage/library.ts`, `replay.ts`, `gp/points.ts`, `gp/season.ts`, `gp/ranking.ts`, bundled by `deploy.sh` with esbuild) on the page's own
data (`public/data/idol-stage/`, copied into the image), so it must be deployed from the `beta` the site serves: `deploy.sh` refuses
another checkout. Redeploy it after a beta rebuild that changes `src/stage/` or the stage data.

| Route | What |
|---|---|
| `GET /season` | the Grand Prix the banner shows: a real one announced, on or showing its results, else the newest test event up, else the next; its days and series, and `shifted` (a test event's moved clock) |
| `GET /schedule` | for the admin site: every personal Grand Prix, the anniversaries to come, the test events on their clocks, and which is on the banner |
| `POST /auth/discord` | a Discord access token → the service's token and the player (`d<discord id>`, display name) |
| `GET /me`, `DELETE /me` | the player and their part in the current season (clears, plays a day, bests a day); "delete my data": their runs, their season files and their places on every board |
| `POST /run/start` | a counted run: checks the Grand Prix is on, the stage is its, the song is one the stage takes (`canPlay` with the Grand Prix's masterdata start), the deck (`buildSet`'s rules, no DR card), the stage is open (the one before cleared) and a play is left today (`PlayLimitCount`); uses the play and gives a seed |
| `POST /run/finish` | the run's record: replayed on the set the service builds itself (`replay()`, which refuses what `problem()` finds wrong; a record of another seed or that stops before the song ends is refused); its LOVE, stars, bonus rows and Pt. (R1–R4); the day's best on the series and the board if it's higher. What the page says it got is only logged when it differs (`gp_run_differs`) |
| `POST /run/rehearsal` | a rehearsal's record, on the page's own seed (nothing is ranked): replayed the same way, for the stages it clears |
| `GET /ranking?season=&board=solo\|<series id>\|event&day=` | the top 100 and the caller's own place: a series' Pt. that day, the day's ranking score, or the event's (R5) |

- **Storage** (`gs://hasu-archive-gp`): `users/<id>.json` (name, seasons played), `seasons/<key>/players/<id>.json` (clears, plays and
  bests by day), `seasons/<key>/runs/<id>/<run>.json` (each run with its record, kept for re-checks), `days/<key>/<day>.json` (the day's
  board: each player's best on each series, written with generation preconditions; apart from the runs, so the admin site lists the
  boards alone), `moderation.json` (`hidden`: players
  left off the rankings), `events.json` (the test events).
- **Which stages are open**: a stage opens once the one before it is cleared (its first target) in a run the service saw, counted or
  a rehearsal (approved by the user, 2026-12-27; data-not-from-the-dump). A counted run plays once a day per series where `PlayLimitCount` says so (103期: 1); without
  that, clearing A-1 → A-4 by counted runs alone would take four days.
- **Moderation**: the admin site's Grand Prix tab (`docs/monitoring.md`) shows each day's board and hides a player from the rankings
  (`moderation.json`); players delete their own data from the banner.
- **Limits**: 60 runs an hour a player, 20 sign-ins in 10 minutes an address (its real one: the last in X-Forwarded-For that isn't
  Google's), a record up to 512 KB (the longest song at the most frames is 105 KB and replays in 89 ms), a counted run finished within its
  song's length plus 3 hours of its start (loading, pauses, a locked phone). A token stops working once its player's data is deleted.
- **The page** (`src/stage/gp/api.ts`, `page/grandPrix.ts`, `page/GrandPrixPanel.tsx`; phase 5): in the Live Grand Prix mode, a
  banner with the Grand Prix's logo, days, status (Day n of N), sign-in, and each series' plays left and best Pt. today; the rankings
  (個人ランキングスコア, each stage's Pt., the whole Grand Prix; 当日 and 前日) with "Your rank"; the start confirm with the game's words
  (TPopupLiveGrandPrixStartConfirm). A stage of the Grand Prix on now has **Rehearsal** and **Play** (counted; the service's seed; it
  can't be started over); the result shows the service's Pt. and what it added to the day's best. Signed out, or another Grand Prix,
  is a rehearsal in this browser as before.
- **Local run**: `GP_LOCAL_DIR=<folder> GP_DEV_SIGNIN=1 GP_ORIGINS=http://localhost:5173 GP_PREVIEW=803107@<today> node
  --experimental-strip-types services/gp/server.mjs` (port 8080; `POST /auth/dev {name}` signs in from this machine only), and the page
  with `VITE_GP_URL=http://localhost:8080`. `src/stage/tools/gp-flow.mjs <out> 390x844` does it all in Chrome: a counted run, its result
  and the rankings, with pictures (2026-12-27: the service's replay gave the page's LOVE, 3,211,989,369).
- Tests: `node --experimental-strip-types --test services/gp/server.test.mjs src/stage/gp/season.test.mjs` (CI too). One runs a whole
  preview on a stepped clock: closed before it opens, a day's plays used and back the next day, a run started at 03:59 JST and sent at
  04:01 counted for the day it started, a day nobody played, the event's score as the days' added, the last run started before the end and
  sent after it (on 2027-01-01, over the year's turn), runs refused once it's over, its results, then the real one next.
