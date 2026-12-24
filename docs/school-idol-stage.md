# School Idol Stage (スクールアイドルステージ) in the browser

The game's card game, `Tecotec.QuestLive` in the code ("スクステ"). Being rebuilt for the beta lane from the game's own code
and data; nothing in it may be invented (the user, 2026-12-23). Out of scope: Live Grand Prix, raids and other multiplayer,
story mode, drops and levelling (every card is at max level).

The code is on `beta-slice/idol-stage` (`docs/beta.md`), not `main`; this page is `main`'s.

**Status (2026-12-23):** the engine plays ハートにQ on stage 1-01 with the captured starter deck, and matches the one recorded
play to the last LOVE. No picture yet. Next: the graphics for that song, then Dream Believers (103112) with the game's
`[103期]レンタルデッキ01` (12 more effects), then the beta's Stage tab.

## Rules for working on it

- Each engine file says which class it ports and the address (RVA, client 5.1.0) of every method. Numbers come from
  masterdata or the binary's own constants.
- An effect, section or stage skill that isn't ported stops the deck or stage from loading and says which. It's never
  skipped or approximated.
- Read the method before porting it. Guesses made while writing this were wrong three times: that a card leaving the hand
  ends its abilities (each one ends itself), the order of the sections, and when a live ends.

## Where things are

| What | Where |
| --- | --- |
| The rules | `Tecotec.QuestLive.Live` and `.Skill`, dump.cs ~363851–385960: 230 classes |
| Engine | `src/stage/engine/`, no DOM: `new Live(set, bonus, rng)`, `start()`, `tick(songTime)`, `use(i)`, `collect()`, `specialAppeal()` |
| Tests | `node --experimental-strip-types --test src/stage/engine/engine.test.mjs` (in CI) |
| A playable set's data | `public/data/idol-stage/<set>.json`, by `scripts/build_stage_data.py` |
| Charts | `musicscore_<id>.csv`, 236: when hearts, mood changes and sections come |
| The recorded play | `src/stage/engine/fixtures/recorded-play.json`, from the MEGA captures (all six that hold a play have the same one) |
| Live screen, result screen | `QuestLive.unity` and `QuestLiveResult.unity`: level5 and level6 of the client's `data.unity3d` |
| Sound effects | `quest.acb`: 31 `se_quest_*` cues, named by use |

**Reading the code.** `.inspect-tmp/idol-stage/` (not in git) turns the compiled methods into readable statements with the
game's own names: `rd.sh <Class::Method | 0xRVA>` reads one, `view/<Class>.txt` has every class of the card game,
`blob.py <hash> <count> <f|i>` reads a C# array's values. It flags a call it couldn't place (`!! LOST`); check the raw
disassembly (`docs/game-data.md`) when something looks missing. `extract_raw.py` decodes the charts and masterdata from
`llll-assets-raw.7z` (all 486 files, about 4 minutes). The masterdata we use is the final version: 249 of 250 tables are
byte-identical to the R2606002 catalog's, and the other (`chaptermissions`) isn't used here.

## How a live works

One frame (`QuestLiveController.AlterUpdate`, 0x433F688), in order: AP, voltage, mental, hand, the chart's keys up to now
(hearts, mood, section changes), hearts running out, then everything timed. It ends with the song's timeline or the chart,
whichever is first (0x43748B8): ハートにQ's timeline is 106.0 s, its chart 106.875 s.

- **Singers.** Only the song's center and singers count for LOVE, mental and beats (`GetMasterData`, 0x434D554). The rest of
  the deck only brings cards. Side styles add a tenth of their stats (`CardParameter`, 0x4339110).
- **Beat hearts** (0x433465C): each singer's `ceil(BeatPoint × song's BeatPointCoefficient / 10000 × 0.01 × mood)`, averaged,
  rounded up. Mood is ×(1 + |mood| / 100) for the singers who like that side, half as much for ニュートラル ones.
- **Hearts** last 1/12 of the song, and every skill used gives them 1/120 more. Ones that run out, or don't fit under the
  limit (100), are worth a fifth.
- **LOVE** (0x4329E64): `ceil(average appeal × 120000) × heart rank × hearts × LOVE bonuses`, rounded up. Appeal is each stat
  (×1.5 for the song's type) over the song's seconds and 1000. The ranks are ×1, 2, 2.5, 3, 3.5.
- **Heart rank** (0x4340518): voltage level × hearts on stage against 100 / 200 / 360 / 720, kept inside the level's range in
  `StageVoltageLevelSettings`: level 5 and up is never under rank 1.
- **Voltage**: a point every `SongTime × BaseGainVoltage / 10000` ms. **Mental**: the singers' average, one lost every
  `SongTime × BaseUseMental / 10000` ms. At 0 it's down: AP and skills stop and voltage drops 3 levels, until 60 % is back
  (1/20 of the song).
- **AP**: a point every `ApIncrement` ms, slowed by `1 / (1 - 0.1 × empty slots)`, at most 20 times. An empty slot is a missing
  main card or side style (two a member up to the 103rd's songs, one after).
- **Hand**: starts at 5, never under 3 or over 8. Draws are by weight (`UnityEngine.Random.Range`), the discards go back when
  the deck is out, and a deck holds at most 100 cards. A skill can be used every 1/256 of the song.
- **Sections** (0x43518C8): the stage's section 0 is the *fever's*. It plays in the song's fever section (`FeverSectionNo`),
  and the others follow in order around it.
- **Auto** (0x4314240) is on by default. It uses the cheapest card, the first in the hand, twice a second at most, and
  collects when hearts are about to run out or 100 are waiting.

Fixed numbers: skill values are over 10000, percentages over 100. A detail the masterdata leaves out takes its class's default
(`DefaultDetailList` in the constructor, `get_DefaultDetailParams` for sections), else 0: port those lists with the effect. A
section with no voltage-level details is one level more, not nothing.

## The recorded play

ハートにQ, 1-01, eight ノヴァホワイト cards at level 1, on auto: 14,562 LOVE. The capture has the score and mood over time and how often
each card was used, but not the shuffle. The test plays 120 shuffles; every one that uses the same two cards gives the same
13 scores, each within two frames of the recorded moment. That covers the core loop and the
effects as they ran: 46 ProxySkill, which takes in hearts, its payoff 1 GetHeart, and 28 TokenCard, which only adds cards.
The others rest on the code, and will be checked against the numbers in each skill's own text.

## Effects

`GameDefine.eActionType` has 63. Ported (14): 1 GetHeart, 5 RecoverMental, 7 MentalBarrier, 10 AddVoltage, 13 Reshuffle,
14 RecoverAP, 16 HeartUp, 19 CardMove, 20 ChangeHandCardCount, 28 TokenCard, 46 ProxySkill, 47 ChangeBeatHeartValue,
48 ChangeMoodValue, 905 UseInduce. Section effects ported: 1001, 1002, 1003, 1005, 1013 of 17. Stage skills: none (6 conditions
and 10 effects).

How many of the 551 cards use each, at their last training stage (direct links only):

| Group | Effects |
| --- | --- |
| Hearts and LOVE | GetHeart 262, LoveUpBuff 240, HeartUp 115, LoveUpAdditionalBuff 108, ChangeHeartLimit 69, ChangeBeatHeartValue 38, ChangeHeartLimitBoost 12, GetAdditionalHeart 2, BpUpBuff 0 |
| Voltage | AddVoltage 199, AddVoltageAdditionalBuff 61, RegenVoltage 10, ChangeVoltageLevel 2, ConvertVoltageUp 1, StopVoltageIncrease 1 |
| Mental | RecoverMental 162, MentalBarrier 76, RecoverMentalAdditionalBuff 33, DisableMentalDown 28, MentalShield 11, MentalBarrierAdditionalBuff 10, RegenMental 9, MentalHeartInduce 3 |
| AP and cost | ChangeAP 178, RecoverAP 153, ChangeDeckSkillCost 108, ChangeAPIncreaseSpeed 89 |
| Hand and deck | Reshuffle 170, ChangeHandCardCount 140, TokenCard 85, CardSearch 48, CardMove 32, UseAllHandSkill 3, SwitchTokenCardDeck 2, BoostTokenCard 1, ChangeHandCardToMax 1 |
| Mood | ChangeMoodValue 58, ChangeMoodValueBoost 8 |
| Logic and boosts | Branch 293 (13 conditions), ChangeParamValue 60, SkillBoost 27, ProxySkill 21, ComboInduce 11, InduceSkillEffect 11, InfinityGauge 11, FixedParameterExtend 6, SkillCoolTime 2, IngameMissionSkill 2, ProxySkillForcedActivation 0 |
| Modes and special appeal | ModeSkillChange 20, ChangeMode 17, ResetSpecialAppealCount 4, AddSpecialAppealTokenSkill 3, ModeChangeInduce 2, GenesisSkill 1 |
| Triggers (特性) | HandInduce 251, DrawSuccessInduce 234, HandPermanent 140, OnDrawInduce 101, UseCountInduce 28, UseInduce 16, EffectInduce 1, CardMoveInduce 1 |

## Not settled yet

- **Waiting for card animations.** The game takes no skill while cards are moving (`_isWaitAnimation`), and a card that absorbed
  its fill leaves the stage after its animation. The engine does both at once until those clips are exported.
- **Spine.** The dancers are Spine 4.2.43 skeletons. The official web runtime needs whoever ships it to hold a Spine Editor
  licence; the user will (2026-12-23) before testers get it. `spine-threejs` 4.2 asks for three under 0.185, and the site has 0.187.
