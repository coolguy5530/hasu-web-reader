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
- Known limits (followups, #650): the page knows its run's seed (the game's draws are on the client too), so a player could plan
  around coming draws, and automated play could post top scores. A page drawing more than 240 frames a second of song would make a
  record the check refuses.

## Discord

The Discord application for sign-in (made by the user, 2026-12-27): client id `1586668121438158973` (public). Its client secret goes
into Secret Manager in hasu-archive, never into chat, issues or the repo. The redirect URL is set once the Grand Prix service has its
address (phase 4). Sign-in asks only for `identify`.

## The site's run of them

- Personal Grand Prix only, on their anniversaries, one 期 a year in turn (2027 103期, 2028 104期, 2029 105期, then round again).
- Discord sign-in; any card, max level; DR cards refused; the server replays each counted run on the engine to get its LOVE.
- Tracking: #638 (phases 0–6).
