# School Idol Stage (スクールアイドルステージ) in the browser

The game's card game, `Tecotec.QuestLive` in the code ("スクステ"). Being rebuilt for the beta lane from the game's own code
and data; nothing in it may be invented (the user, 2026-12-23). Out of scope: raids and other multiplayer (the Live Grand Prix is being added: `docs/grand-prix.md`, #638),
story mode, drops and levelling (every card is at max level).

The code is on `beta-slice/idol-stage` (`docs/beta.md`), not `main`; this page is `main`'s.

**Status (2026-12-25):** every card effect, section effect and stage skill, all 236 songs, 549 cards and 3,289 solo stages
(Standard, Learning, Dream, Daily, Grade, Grade Challenge), with the game's deck rules. The page (`stage.html`) picks a stage, song and
deck and plays the live from the countdown to the result. The engine matches the one recorded play to the last LOVE. What isn't the
game's is under "What stands in", below.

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
| Tests | `node --experimental-strip-types --test src/stage/engine/*.test.mjs` (the engine's in CI): the recorded play, every song to its end, every card used, every stage loaded, the lent decks valid |
| Data | `public/data/idol-stage/`: `cards.json`, `songs.json`, `sections.json`, `rental.json`, `chart/<song>.json`, `stages/<mode>.json`, by `scripts/build_stage_data.py`; `src/stage/library.ts` joins them and has the deck rules |
| Page | `src/stage/page/`; `?mode=&group=&stage=&song=` opens a stage, decks are in this browser. Without `mode`, the mode menu (below, "The page's look") |
| Picture | `src/stage/view/`. `node src/stage/tools/flow.mjs <out> 390x844 [skip to second] [query]` plays a stage and takes a picture at each step; `act.mjs <out> 390x844 20/1/0.5,2` uses a card (or `appeal`, or a line of JS on the live) at a song time and takes pictures after it |
| Its assets | `live/idol-stage/` in the bucket and the store: `spine/`, `dance/`, `bg/`, `fx/`, `ui/`, `cards/`, `heart/`, `sound/`, `menu/`, `map/`, by `scripts/export_stage_{spine,background,effects,ui,cards,hearts,sound,menu,maps}.py`. Under `live/` because the signer already serves that prefix |
| Charts | `musicscore_<id>.csv`, 236: when hearts, mood changes and sections come |
| The recorded play | `src/stage/engine/fixtures/recorded-play.json`, from the MEGA captures (all six that hold a play have the same one) |
| Live screen, result screen | `QuestLive.unity` and `QuestLiveResult.unity`: level5 and level6 of the client's `data.unity3d` |
| Sound effects | `quest.acb`: 1,095 `se_quest_*` cues, named by use; 1,044 are special appeals, one a card |
| English | `public/data/idol-stage/en.json` by `scripts/translate_stage_text.py` from `data_cache/stage_text_en/`; `src/stage/english.ts` looks text up (below, "English") |
| Reports | `src/stage/telemetry.ts`: each run (a Play to how it ended: cleared, quit, reloaded, killed, didn't load…) with its stage, song, deck, load time, slow frames and errors, to the signer's `/stage-report`; the admin's Stage tab (`docs/monitoring.md`, "Stage reports", #543) |

**Reading the code.** `.inspect-tmp/idol-stage/` (not in git) turns the compiled methods into readable statements with the
game's own names: `rd.sh <Class::Method | 0xRVA>` reads one, `view/<Class>.txt` has every class of the card game,
`blob.py <hash> <count> <f|i>` reads a C# array's values. It flags a call it couldn't place (`!! LOST`); check the raw
disassembly (`docs/game-data.md`) when something looks missing. `extract_raw.py` decodes the charts and masterdata from
`llll-assets-raw.7z` (all 486 files, about 4 minutes). The masterdata we use is the final version: 249 of 250 tables are
byte-identical to the R2606002 catalog's, and the other (`chaptermissions`) isn't used here.

## The page's look (#692, 2026-12-28)

The user found the list pages flat; they now use the game's own out-game pictures, placed as its code places them (the site's dark page
around them, the user's pick of two mockups).
- **Mode menu** (`page/ModeMenu.tsx`): the スクールアイドルステージ top's six buttons (`StandardLiveQuestSelectSceneView`, level32: the button
  pictures with their icons where their RectTransforms put them), in the game's order; Grade Live opens Grade Quest / Grade Challenge
  (`GradeLiveTopSceneView`, level49). The modes go by the game's names. Each mode's colour, sampled from its button, marks its pages.
- **Quest Live** (`page/GameLists.tsx`): the areas as the area select's seasonal tickets (`image_quest_live_area_button_*_<ImageType>`;
  ImageType 1–4 is the season, the same as the area id's season digits for all 60), and an area as its map, as the stage select draws it
  (`QuestSelectPanel.Setup` 0x3FCFE68, `AreaMapPanel.LoadMapData` 0x49709C4, `AreaMapQuestIcon.Setup` 0x4970D9C): each stage a heart
  (`image_quest_live_stage_icon_on_<season>`: lit when open, unlit when locked) 104 × 80 at its `quest_live_stage_position_<id>` entry
  (mapType 1; mapType 0 entries are the path's dots), with its level (10 above the centre, in the game's digits: `spriteasset_quest_live_num_stage_lv_{on,off}_<season>`, ten 40 × 40
  glyphs, `CreateQuestLevelText` 0x497117C; #718), the stars it has earned (32 below; none shown
  for none, a fourth special star for a challenge clear) and its name (83 below, Mochiy Pop P One, white with a brown outline); the pin
  (`image_quest_live_stage_select`) 90 above the stage to play next (`SetMapPin` 0x3FD0C34). Stages pair with icons in list order; the
  server's order isn't in the dump and is taken as ascending (data-not-from-the-dump). The area's name sits in the game's title tab.
- **The maps** (`scripts/export_stage_maps.py`): each `quest_live_area_bg_<id>` is a UI prefab of about 80 pictures (two ground halves,
  roads, houses, trees: `__ui_map_*`), exported through `export_stage_ui.py` with a bundle adapter, drawn by our own renderer at 1080 ×
  3840 (`src/stage/tools/screen-view/bake.mjs`; `screen-view/` draws any exported screen alone), the dots drawn on, written 810 wide
  (lossy, 64–203 KB). `--work DIR` keeps the in-between files: the 60 bundle loads take about half an hour.
- **Daily Live:** its cells (`image_daily_quest_area_select_<id>_1`). **Grade Quest:** the ranks under each season's ticket
  (`image_grade_live_area_<season>`). **Learning Live:** a grid of the songs' jackets. **Live Grand Prix:** a calendar, each term's school
  year in months with each Grand Prix's logo where it began. Stage rows elsewhere have the game's stars and lock.
- **Dream Live** (#716, 2026-12-29; `scripts/export_stage_dream.py` → `live/idol-stage/dream/`): the series' pages as the stage select drew
  them (`DreamLiveStageSelectPanel.Setup` 0x4B87F70). Each `DreamLiveSeriesList` record's prefab (`dream_member_<ImageId:D4>`) sits under
  the panel's Card, on the panel's background (`top_background_<4:D9>`, `SetBackGround` 0x3FC069C) and title (`top_dream_title_logo`).
  The BGs' `center_to_left` clip (x 4002) puts the panel's middle 94 left of the screen's. A child named for each member gets that
  member's card: `image_card_noget_<series>` before the first clear, then `image_card_get_<series>_<limit break>`, one more limit break a
  clear (`DreamLiveStageSelectMemberCell.Initialize` 0x4B8640C; `DreamLiveStageSelectMemberData`'s ctor 0x4B871F4: ready to get at
  ClearTimes 1, a limit break while ClearTimes − 1 > LimitBreakTimes). On the page, by the clears in this browser. Oracle Étude's page
  is a ScrollRect of 3840 and is drawn whole, its gradient backdrop stretched down it. The exporter draws the pages itself (simple and
  sliced Images; anything else stops it): the scroll view has to be unrolled and level32's panel put around it, which `screen-view/bake.mjs`
  doesn't do. The series button (RightTitlePanels' `DreamLiveSeriesPanel`) opens the three `dream_series_banner_*`
  (`TPopupDreamLiveSeasonList`). The page opens on the open member's series, else the last (`OrderBy(DisplayPosition).Last()`). A card
  opens the member popup (below) and its stage list.
- **The deck** (`page/DeckPanel.tsx`, #896, 2026-12-30): members three to a row, each laid out as the game's deck screens lay out
  `DeckCharaView` (`DeckEditGridCell` and `QuestLiveStandbyGridCell`, 262 × 400, in `resources.assets`): the name at the top right (`frameName`: a
  245 × 39 box 5 from the right, the name picture kept to its own size against its right edge, so it sits over the main card's column,
  not over the figure; ours is the name in white, right-aligned in that box, #908), the main card at the top right (148 wide), the side cards under it from the right (108 wide, 8 apart), the main card's figure on the left (the
  report's `cards/chara/` picture at `charaImageScale` 0.82) and the ace mark on the first card drawn. Nothing in the cell masks the figure: 534 of 534 reach past its left edge (up to 46 of 262) and 273 above it (up to 64 of
  400). The game's grid viewport clips them at its edges; the page leaves that much room around the grid instead (#902), with the
  game's gaps (26 across, 10 down). The rects are copied into the file
  (the cells are in `resources.assets`, not in the standby popup `standby.json` holds). The panel, names and card faces are the site's; the game's coloured frames, MAIN/SIDE marks and the
  member icon (bottom left when there's one side card) aren't drawn.
  The first card drawn is picked as the game's `TPopupAceCard` picks it (#915): the same grid in a popup, a tap picks a card
  (`OnGridCellCardTap`), and the button sets it or, for the card already set, clears it (`UpdateOkButton`: 決定 / 解除). Its long press
  for a card's details isn't there.
- **The game's screens drawn in the page** (`page/Standby.tsx`, #716, 2026-12-31): `export_stage_ui.py` writes a screen's nodes, sprites and
  sheet (`ui/<name>.json`, `-0.webp`); the page lays the nodes out by their RectTransforms (anchors on the parent's box, pivot, size; a
  scene's sizeless root canvas is the whole canvas) in container units of 1080 across, draws simple and sliced Images from the sheet, and
  TMP texts in the page's fonts by their alignment and outline. English is longer than the Japanese the boxes were sized for, so every
  label is one line, shrunk until it fits, down to TMP's own auto-size minimum where it has one, else half its size (as TMP's auto size
  does; checked at 320, 390 and 1280 px). A screen that doesn't load says so with Try again.
- **The setup: the LIVE準備 window** (`page/SetupWindow.tsx`; `TPopupLiveStandby` → `ui/standby.*`): the game's window with the page's
  pieces inside (the user's option A). The venue picture (`live_stage_image_<bg>`, `export_stage_background.py --venues`), its name, the
  stage's Voltage gain and Mental drain dots (`ToggleParam1-3`, the live's `voltageStep` / `mentalStep`), the section icons in the order
  they play (`GetSectionEffectList` 0x4030030: the fever's in the song's fever section), 詳細・ヒント (a sheet with the stage's facts and
  sections), the song (jacket, 課題曲 when it's fixed) and its mood graph (`UpdateMusicParts` → `MoodGraphView.UpdateView` 0x433C2E4: the
  song's chart, `QuestLiveMusicScore.LoadCsv`, as the live's graph draws it (`engine/moodGraph.ts` for both, #1000): the mood line, a section
  line at the start and at every change, with no icons (`SetupSectionViews` with no sections; its loop visits every change), START and
  GOAL at the line's ends, the fever's highlight; the game names the song nowhere here, the page only to a screen reader), the deck a page at a time (‹ › and the deck list: `DeckListPopup`'s copy, Fill, delete, first card drawn), the My deck /
  BEST LOVE時 tabs (the deck of this stage's best LOVE in this browser, `idol-stage:best-deck:<stage>`, played as a lent deck: a change
  makes a copy), LIVE開始 and the settings (auto hearts, subtitles). LIVE開始 opens the friend card's page first, as the game's
  `SetFriendCardSelectPage` does: the Support card, then Start LIVE (or Rehearsal / Sign in for a Live Grand Prix). The window is as tall
  as the screen allows, never shorter than the game's 1920, cropped to its frame.
- **The setup's two looks** (#1011, 2026-12-31; the page's own the default since 2027-01-01, #1049; both the user's ask): the page's own
  setup, the layout from before #716's window: the song and the stage's facts and sections, `DeckPanel` without `frame` (the deck list,
  renaming in place, Copy / Fill / Delete, the grid, the first card drawn), the support card and the settings, Play (or Rehearsal /
  Sign in) in a bar at the foot. "Setup as the game's screen" in the settings (under the deck, or the window's settings sheet) switches
  to the LIVE準備 window above. Kept on this device: `idol-stage:setup-look` = `game` for the window, anything else (nothing, `site`)
  the page's setup. The deck logic, the Grand Prix checks and the live's start are one copy for both looks. The BEST LOVE時 tab is the
  window's only.
- **Grade Challenge** (`page/GradeChallenge.tsx`; `GradeChallengeSceneView`, level52 → `ui/gradechallenge.*`; pictures from
  `export_stage_challenge.py`): the season's background (`BgImageId`), its period in Japan's time, the prize panel (how much more LOVE
  the next of the season's prizes needs, or complete; List opens the ladder), the three stages as medallions (`StageIcon`, a tap opens the
  stage; the member's face in `CharacterFrame`, `CommonCharaIcon.UpdateIconNormal` 0x4B15910; the stars this browser's best has lit)
  and the songs' window (each stage's song, its best LOVE, the season's total). LOVE is this browser's, as the result's season total is.
  The grade, Grade Pt., the rankings and the prizes' items were the server's or a player's: left out.
- **Dream Live's member popup** (`page/DreamDetail.tsx`; `TPopupDreamLiveDetail` → `ui/dreamdetail.*`): the card's rarity and name, its
  full art (the card pages' `gacha/card-full/<card>`, the series' first card, as `DreamLiveStageSelectMemberData`'s ctor picks it) as
  `CardFullFocusView` frames it, by its `CardCoordinates` row for the card-get screen (`eCardCoordSceneType` 4), the limit-break notes
  lit by this browser's clears (`LimitBreakTimes + 1`, from the right), the zoom button (the card's details) and 入手クエスト, which opens the
  next uncleared stage. The release conditions were the server's words (`DreamLiveCondition.ConditionText` in the API, not in
  masterdata), so the popup says they aren't archived. Its rarity tag: `Initialize` renders the `CardRarityLabel` as rarity 8, never
  trained, so always `ui_schoolidolstage_rarity_8_0` (`GetSchoolIdolStageRarityImageAddress` 0x4FA631C:
  `ui_schoolidolstage_rarity_{rarity}_{trained, at most 2}`; the symbol beside it shows only for rarities 91–99, `Render` 0x4A6563C),
  in `menu/` (#1000).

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
- **Auto** (0x4314240) uses the cheapest card, the first in the hand, twice a second at most, and
  collects when hearts are about to run out or 100 are waiting. On the page playing cards starts off and collecting on, both kept in
  this browser (the game's defaults are in its save data's code, not read).
- **Changing decks** (0x4313D00): the hand goes in 0.3 s, the other comes up in 0.15 s, and no card is played until it's there
  (`_isSwitchDeck`, `_isWaitAnimation`: the only time the game waits for cards to move). It ends a hold of the song.
- **Wait** (0x433FB64, `src/stage/wait.ts`): the song holds when the cards that can be played change, until one is, or the button that
  goes on. **Skip** (0x4346894): the rest plays itself in 0.03333 s steps, unseen.

Fixed numbers: skill values are over 10000, percentages over 100. A detail the masterdata leaves out takes its class's default
(`DefaultDetailList` in the constructor, `get_DefaultDetailParams` for sections), else 0: port those lists with the effect. A
section with no voltage-level details is one level more, not nothing.

## The picture

Everything 3D is one camera, `LiveCamera`: 36° at (0, 0, −35) for 9:16, and `CameraAdjuster.Adjust` (0x427CFD0) moves it for
other shapes. The project is in gamma space: colours go to the screen as stored. Sorting layers, back to front: Default (the
background), QuestLiveStage (dancers, hearts), QuestLiveUi, QuestLiveTapEffect, TopObject.

**Dancers.** `ingame_chara_sd_spine_<chara>_<SpineId of the singer's main card>`: a Spine 4.2.43 skeleton, one or more atlas
pages, premultiplied. The center stands at position 0 and the others follow in the song's singer order
(`SingerCharacterPositionId`, 0x4351B2C). The song's prefab `music_timeline_<id>` moves them (position and `OrderInLayer`,
rounded to a whole number) and gives each a playable of animation clips.
- A clip starts with the skeleton's own 0.2 s mix. The `mixDuration` stored in the clip only counts when `customDuration` is set
  (four clips in ハートにQ: 0, a hard cut).
- The slots marked multiply draw as normal ones: the skeleton assets have no blend-mode materials. So `spine-core` with our own
  mesh, not `spine-threejs`, which would honour them (and wants three under 0.185).

**Background.** `quest_bg_<BackGroundId>`, a picture and particle systems on `StageCanvas`: a plane 100 from the camera, scaled so
864 × 864 always fits. The picture is opaque and writes depth (URP Unlit), so particles behind its plane are hidden. The
classroom's light shafts, glow and flare never show in the game: their meshes aren't readable and the stock additive shader
can't draw them instanced, so Unity draws nothing. The exporter leaves such systems out and says so. `src/live/particles.ts` plays the particles, as Unity does since #505 (2026-12-26; docs/live-viewer.md, "Size limits, 3D
rotation and prewarm, measured"): mesh particles turn on all three axes, size limits are a fraction of the view's width at the
particle's depth, and Play's prewarm goes on until the longest-lived particle would have died (the background and the UI
systems no longer add cycles of their own, #616; a UI system warms up once it's set up as carried, trailed and carrying).

**Hearts.** `QuestLiveHeartObject` (0x433578C..0x4337448) moves them with DOTween; `src/stage/view/hearts.ts` does the same sums,
`tween.ts` has the eases as the client's DOTween has them (default OutQuad; the swelling is InOutFlash, a second there and back).
- Up to 50 stay on stage and 50 of a batch are drawn (`HeartShowLimitCount` 50 in a new save); the rest pass and fade, or are only
  counted. Each instance keeps one place on the floor, which curves up and back towards the sides (0x4335810).
- A beat's hearts rise unseen and then appear; a skill's fly in from beside the camera. With under 3 s left they blink every 0.2 s.
- Collected ones jump to the middle of the score board, 50 of the screen's pixels up. We count those 50 at 1080 wide.
- Their colours are the rank's: blue, green, orange, pink, purple.

**Sound.** The song's timeline plays its cue from 0, so the song is the clock (`sound.ts`). `sound.json` has each sheet's AcbVolume (the
song's 0.31), which the game's CRI runtime applies. Not looked at yet: whether the bank limits how many heart chimes sound at once.

**Cut-ins** (`cutins.ts`, `cutin.ts`, `scripts/export_stage_effects.py`). A used card flies to the middle in 0.25 s and flashes; half way
through the flash its skill's window comes in at the right with the card's own dancer (skin `default`; the stage's use `outline`), older
windows moving up 2.2 (0x43184E0, 0x431C40C, 0x431F338). A special appeal switches the live's camera off and takes the screen.
- Both are prefabs with a timeline that starts others inside it (`skill_effect_<look>_<1-3>`, `special_appeal_effect_<look>`; look:
  `CardSkills.ApperanceType`). The exporter lays them out on one clock: on and off, moves, colours, particle starts, Spine clips. 562 of
  them, 96 MB of JSON (about a tenth gzipped) and 185 MB of pictures.
- Everything's on layers the UI camera draws, orthographic and 19.2 high, so the screen's own drawer draws it all in one order: sorting
  layer and order, a SortingGroup's own inside it, then the farther first. A SpriteMask cuts only its own group (a stencil here).
- The same exporter does the section effects (`section_effect_<action>`, `_fever`) and what skills hang on a gauge (`skill_ui_effect_*`).
- A special appeal a skill adds (サモン, for one) has no cut-in in the game either. `Initialize` (0x431CDA0) readies them only
  for the center's card and the deck's EX special appeals, by card, and `PlaySpecialSkill` (0x431EDE0) returns when a card has none. サモン's
  own look, 80345010, is in no catalog, the final R2606002 one included.
- EXスペシャルアピール (12 cards of Kozue, Tsuzuri and Megumi): each can be used once from any place in the deck, and with one in it the button
  opens the list from the start (0x436C9F4).

Measured in Unity 2022.3 for them (2026-12-24; seven cut-ins played from the game's bundles, about 3,000 object states compared, places,
turns, sizes, colours and what's on all the same):
- a finished nested timeline leaves things as they were, and one still switched on starts its play-on-awake particles again;
- a clip that moves its own animator is placed by the asset's offset: `offset + turn × value`;
- sprite swaps are the clip's *discrete* curves, after the streamed ones in its data (`discreteCurveCount`);
- a stretched particle's pivot moves it on along its way by 2 × pivot × size; a cone with no angle ignores Randomize Direction; Burst
  Spread on an edge runs from end to end;
- Max / Min Particle Size are a share of the view's width, for billboards and across stretched ones; meshes have no limit;
- a trail runs from the particle back, as wide as it, the picture once along its length.

- a texture goes on past its edges by its own wrap mode. Without it the glow on the hand's cards (`bu01_cross02_mir`, a quarter of a
  sparkle, mirrored) was solid slabs and the halftones were missing, in 205 effects (2026-12-25). The exporters write `wrap` where a
  material takes its picture past 0..1.
- a SpriteRenderer tiled with borders (Continuous) keeps its corners at their own size and repeats its edges and middle from the bottom
  left, the last one cut (Unity's manual; not measured in Unity: on screen only the middle shows). Every 4★ card's special appeal has one,
  its line `cutinline_SR_<member>_00` (97 × 56, borders 27 at each side, drawn 25 wide), 147 cut-ins. Until 2026-12-27 it threw
  each frame, so the frame stopped part drawn: the stage, the UI and the card's picture went black while the appeal played (#673).

**Popups** (`ui/popups.ts`; the prefabs are in `resources.assets`, `export_stage_ui.py menu settings appeals report`): the live holds while
one's open.
- The menu (`TPopupQuestLiveMenu`): how the live stands, カード確認, 設定 and the way out. The two counts above the hand open it at its card
  list: every card by where it is (the hand, discards, deck, on stage, out), the left one from the top and the right one from the discards.
- 設定 in a live is only at how many waiting hearts they're collected: 50 to 100 in tens (`TPopupQuestLiveSettings`, `TabMode.AutoOnly`).
- The special appeals' list (`TPopupQuestLiveExSpecialAppeal`), once a skill has added some: the first tap says what one does, the next uses it.
- The result's play report (`TPopupPlayReport`, `ui/report.ts`, #597, 2026-12-26), from the result's button (the scene has it on in every
  mode). The live keeps it as `PlayReportDataFolder` does (`engine/report.ts`): LOVE at each change as steps from (0, 0)
  (`QuestLiveScoreGauge.AddPlayReportScore`: a change at the same millisecond replaces the last point), the mood each frame it changes
  (`QuestLiveAnalyzer.UpdateMood`), both ending at the song's end (`FinishLive`); when the center's own special appeal was used and the
  LOVE once it ran (`OnCallbackUseSpecialSkill`; EX ones are left out); and each member's cards with their uses from the hand
  (`QuestLiveDeckManager.ActiveSkill`, by place). The popup (`BindUI`): the total; the LOVE (pink) and mood (yellow, -100 to 100) lines
  in whole seconds (`PlayReportModel`, `time / 1000` in integers) as `Tecotec.QuestLive.LineRenderer` draws them (a quad along each
  segment, a triangle each side at each joint); START and GOAL at the mood's ends; the SP mark; a magenta line and icon where each
  section begins; rows of three members (`FancyGridView` cells 250 × 340, 26 apart, 10 between rows) with the member's deck frame,
  their main card's cut-out (`image_deck_frame_chara_<CardSeriesId>`, cards with a Spine model), MAIN/SIDE marks, the cards
  (`CardView.Initialize`: art, plain small frame, skill icon and cost) and their uses, the center or singer tag, and the lent card's
  own layout (FRIEND, `friendFrameColor`, the card bigger). The popup grows with the rows, to 1920 − 30 at the most. Pictures:
  `export_stage_cards.py frame chara` (`cards/frame/`, 59; `cards/chara/`, 544, 22.7 MB), a play fetching its members' as the result
  comes up. Those sprites are tightly packed (a cut-out's rect 240 × 320, its packed part about 183 × 296 at `textureRectOffset`), so
  they're saved at the rect with the part where it sits (`whole()`, #622, 2026-12-26); the exporter skips files that exist, so delete
  old ones before re-exporting (or pass `--force`). Skill icons are packed the same way (rect 320 × 320 at 100 px a unit, part 284 × 293):
  since #634 (2026-12-26) the stage draws the card pages' one copy, `gacha/icon/skill/` (`export_card_icons.py`, each rect as a 144 px
  file), and its pictures keep the 320 rect, as the cards' SpriteRenderers size an icon by it. No card art or jacket is packed (0 of 1,955).
- Their words are the client's own, 1,529 of them in `TextManager`'s static constructor (0x41A63A8), read by `.inspect-tmp/idol-stage/texts.py`.
- Words with an outline or underlay come from a distance field, as TextMeshPro's do: an atlas pixel is 1 / (2 × `_GradientScale`) of it
  (measured in the client's atlas).

**開花宣言's gauges** are the client's own two shaders (`Shader Graphs/GenesisVerticalGauge`, `GenesisGaugeBarEffect`), ported from its GLSL:
the Android client's `data.unity3d` has every shader's GLES source (`.inspect-tmp/idol-stage/shader.py <name>` prints it). The light along
the bar shows only from 100.

**Card gauges** (`ui/gauge.ts`, `CardGaugeObjects` 0x4A67334): up to six parts, one for each time a card's 特性 can still run (blue over six,
green, yellow at two, red at one), and an arc for how close the next time is.

**Panels** (`panels.ts`): modes, a combo's row, challenges, 開花宣言's gauge, gauges with no end, mental that can't fall, waiting cards.

**Voices** (`voices.ts`, 0x43593A8..): a card's line as it's played (the card pages' files, `gacha/card-voice/`), a singer's cheer a second
after, a singer's word on a section and when mental runs out. One at a time; one that comes up meanwhile isn't said.

**Checked in Unity 2022.3** (2026-12-24, spine-unity 4.2 and the game's bundles, `.inspect-tmp/idol-stage/unity/`): at eight
moments of ハートにQ both dancers have the same clip, time and draw order, places within 0.001 and all 96 bones within 0.005
units (under half a pixel on a phone); mesh particles are placed the same to 5 digits, and counts are the same within one
burst. Pictures: `render.sh` (the client
renders with URP; without it the background is magenta). A first run from Terminal.app warms Unity's Metal cache; after that a
Claude session can render too.

## The recorded play

ハートにQ, 1-01, eight ノヴァホワイト cards at level 1, on auto: 14,562 LOVE. The capture has the score and mood over time and how often
each card was used, but not the shuffle. The test plays 120 shuffles; every one that uses the same two cards gives the same
13 scores, each within two frames of the recorded moment. That covers the core loop and the
effects as they ran: 46 ProxySkill, which takes in hearts, its payoff 1 GetHeart, and 28 TokenCard, which only adds cards.
The others rest on the code, and will be checked against the numbers in each skill's own text.

## Effects

`GameDefine.eActionType` has 63; all 58 a card uses are ported (`src/stage/engine/effects/`), with every section effect but 999 (comparing LOVE, unused in
the data) and all 6 conditions and 10 effects of the stage skills. Of 4,820 numbers in the skills' own text, 4,747 match the data; the rest are thresholds
put the other way, repeat counts or prose.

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

## English

The page and the live show the game's text in English (#528, 2026-12-25), built from the game's own Japanese so that the
same effect, term and clause read the same on every card. `scripts/translate_stage_text.py` reads the built
`public/data/idol-stage/` files and the exported screens in the store (`live/idol-stage/ui/*.json`, for their words) and writes `en.json`, keyed by a hash of each Japanese text (FNV-1a over its UTF-16
code units, base 36; `src/stage/english.ts` does the same), so anything the page or the live shows is looked up by the
Japanese it already has. It's 69 KB gzipped and loads with `cards.json`; what it lacks, or everything if it doesn't load, shows in Japanese, in the
Japanese font.

- **How a text is put into English.** Numbers, members, units, card kinds, moods and 《titles》 become holes. Each sentence (。) is
  cut at its commas into conditions (〜とき, 〜たび, 〜場合: "when…", "if…"), scopes (このステージ中 "for the duration of the live",
  このセクション中, N回の間 "for the next N uses") and items, and each is matched against `clauses.json` (471 patterns). An item
  "<term>を<value>" whose term is in `glossary.json` needs no pattern of its own. Items in a row share their verb ("increase LOVE
  earned by 40% and heart limit by 60"), but not after "worth …" ("gain Skill Hearts worth 1020 Beat Hearts and gain 1020
  Voltage Pt."); a condition after items starts a new sentence, a scope after them follows a semicolon, and a "the higher …,
  the …" item is a sentence of its own.
- **Lists of members and cards** (2026-12-30): a pattern says how its list reads. `{who|either}` is a skill of one of them,
  "Kozue's, Tsuzuri's or Megumi's skill" ("Kozue, Tsuzuri and Megumi's skill" read as one skill they share);
  `{who|cards}` / `{who|skills}` keep kinds of card apart from members, "Kaho and Ginko's cards and Dress Cards";
  `{who|pl}` puts kinds of card in the plural ("used by Cerise Bouquet and Dress Cards"), and `{who|uses}` agrees with the
  list ("the next Love Attract DOLLCHESTRA members use"). Numbers of five digits or more get thousands separators,
  102,000 (the game writes 102000); the card pages group the numbers they fill in the same way.
- **The rhythm game's skills too** (2026-12-30): `translate(…, rhythm=True)` and `card_templates(…, rhythm=True)` read the
  rhythm game's layout (`rhythm_text()`: ／ a sentence break or a list of names, full names as given names; its 【…に発動】
  leads the whole text, "When FEVER starts: …") and try `rhythm.json`'s patterns before `clauses.json`'s; the card pages use them for every rhythm-game skill
  (`docs/card-viewer.md`). `{v|next}` is "the next score skill" for 1, "the next 3" otherwise.
- **The card names itself "this card"** (2026-12-30, the user's call after a bare "It isn't drawn …" read as imprecise),
  the way Yu-Gi-Oh!'s card text does (checked against its 14,764 cards, YGOPRODeck's database): "This card cannot be drawn
  when you use a skill other than …", "When you draw this card, …", "While this card is in your hand, …", "decrease this
  card's AP cost by 3", "send this card to the discard pile". Never a bare "it" for the card (the game's このスキル and
  このカード both say "this card"); "it" only after "this card" in the same clause ("each time you use it"). Items in a row
  say "this card" once ("This card is set on the stage and absorbs Love Attract"), and a count of 1 is "for each"
  (`{v|every}`: "for each of Kozue and Kaho's skills", "for every 3 removed cards").
- **The checks** (any of them fails the run): a segment no pattern matches, listed with how often it comes up; an English text
  that doesn't use every number of its Japanese exactly once (it stops at the first); two texts with the same key; and, when
  the store has the exported screens, a screen word with no English (without them it says so and skips that check). On 2026-12-25 everything is covered: 1,902 skill rows (1,500 texts),
  119 section effects, 353 stage skills, 164 grade skills, 13 challenges, 2,076 names, 236 songs, 14 venues and the screens'
  words (`ui.json`; the six strings the game always overwrites stay).
- **Terms** are the user's picks (2026-12-25): the game's own "skill" and "use", "for the duration of the live" and "cooldown"
  (kachagain's), the deck (デッキ) kept apart from the draw pile (山札), 開花宣言 "Bloom Declaration". Members by given name, as
  `CAST_NAMES_EN`.
- **Names** (`names.json`): a katakana run is split into words of its table, covering it exactly (ドリーミングサポート "Dreaming
  Support"); エクステ is the game's short エクステンド, "Extend": all 39 names with it raise the hand limit, as all 20 with
  エクステンド do. Card titles are the card pages' (`card_titles_en.json`), Hasunosora's songs `hasu_song_titles.json`'s; other
  Love Live! groups' songs come from the same song database (llernote `data/song-info.json`) and the covers of other artists'
  songs are titles the user gave (2026-12-25).
- **The card pages too.** Their School Idol Stage skills use this wording, at every level (#547, the user's call 2026-12-25;
  `card_templates()`, `docs/card-viewer.md`), so a card reads the same on both pages. The script and its tables are main's.
- **Subtitles for the cards' lines** (#545, 2026-12-25): what a card says as its skill or special appeal is used shows in the
  card pages' box under the LOVE counter (the lower half is the game's controls, the middle the cut-ins), from the card pages'
  timed transcripts (`voiceSubs`, English over the Japanese on the beta), fetched for the deck's cards once the live has
  loaded, timed off the line's audio clock (`StageSound.saying()`), hidden while paused. "Show subtitles" on the stage's page
  turns them off; the transcripts' sources are credited under it. The singers' cheers, section words and Mental-out lines
  have none: the dump only labels them (MemberVoices: スキル効果①…), the user's call (2026-12-25).
- lltcgweb, the reference #528 named, is the physical Love Live! card game: only its way of working (one fixed text per card,
  a fixed set of terms, coverage checks) was taken, no wording.

## What stands in, and what's left out

- **The page around the live**: the stage lists, the setup window, Grade Challenge and the Dream popup are the game's screens (above);
  the sheets they open (the stage's hints, the deck list, the settings, a card's details, the song list) and the menu's questions
  before it starts over or quits are the page's own.
- **Bonuses from progress**: fan levels and song mastery are 0, as nobody's progress is kept.
- **The result** (checked against 5.1.0, 2026-12-25, #580) names the stage as the game does (the stage record's name; a Learning
  stage adds its rank, `learning_live_stage_level_<QuestRank>`, I. to EX IV.) and is laid out by the mode's own setup in
  `LiveResultView` (#592): `Initialize` (standard and daily) shows the title, stars, LOVE gauge and best; `InitializeDream` the
  one-star row and no best; `InitializeLearning` no stars; `InitializeGrade` only the title and LOVE; `InitializeGradeChallenge`
  its gauge label and the season's total best LOVE, which here is this browser's bests of the season's stages, with what the play
  added. The `<size>` tags in that total's text read as plain text. What comes from progress (points, mastery, items, Grade Pt.,
  the Grade Live gauge) stays off; so do Learning's Next button and second page (its song and mastery) and the remaining tries. Its
  play report is in (see "Popups"). The center's line by stars reached and `bgm_quest_result_0001` play as it comes up (#587). Its
  background is the scene's own (#582, 2026-12-31; `InitializeSceneAsync` 0x42C6FA0, `SetBG` 0x42C91A0), under its black filter at 0.737:
  cleared, the center's main card's full art in `CardFullFocusView`, `Resize` (0x4B14868) covering the window with it and `SetFocus`
  (0x4B149D8) moving it by the card's `CardCoordinates` row for the result (`eCardCoordSceneType` 1) in millionths of its size and scaling
  it by (scale / 10000 + 100) / 100 (both constants read from the binary); a card trained 3 times or more shows its series' twice-trained
  card's art (`GetCardImageFullAddressExists` 0x4B8BF40), the card pages' `gacha/card-full/<series>2`; `cards.json` keeps `full` and
  `focus`. Failed, or a Live Grand Prix rehearsal even when cleared (`SetBG(false)` for `isRehearsal`), the stage's own picture
  (`image_quest_bg_<id>`, the live's background already has it). A player's chosen "display card" art (`DisplayCardId`) has no
  counterpart here: it's always the card's own.
- **The pause menu** matches 5.1.0 (2026-12-25): the heart limit, the bonus without padding (`{0:D}`) and a black backdrop at
  0.667 (`PopupBackground.BackgroundImageColor`); older clients' videos show none of the three, and a blurred pale backdrop
  (`SetupBackBlur`, which 5.1.0 uses only outside the live).
- **Grade Live** is a list of its stages with the grade's own added skills; the game's route through them isn't there.
- **Decks for generations the game lends none** start as "Strongest cards": the highest numbers that fit.
- **Fonts**: the game's own, Rodin too (since 2026-12-31, #1006; Noto Sans JP stood in before). The client's built-in data holds
  FOT-RODINPRO-B and -EB as whole OpenType files (Font objects, 3.6 and 3.8 MB); its TMP font assets are dynamic, drawn from them, with
  no glyph pair adjustments, so TMP sets Rodin by its advances alone. `scripts/export_stage_fonts.py` cuts each weight to the stage's
  characters without the layout tables (no kerning, as TMP) into `live/idol-stage/fonts/`: a Latin file (ASCII and the English table's
  characters, 14 KB) and a Japanese one (the rest, about 130 KB) a browser fetches only for the characters on screen
  (`unicode-range`), with `fonts.json`; `src/stage/fonts.ts` registers them as `FOT-RodinPro` and holds the one table of the screens'
  fonts for the canvas (`view/ui/text.ts`) and the DOM screens (`page/Standby.tsx`). The live waits up to 8 s for the list and loads
  only the Latin files (the stage is in English). Run the exporter again when the stage's text gains characters; until then a missing
  one, and the 7 symbols Rodin lacks, draw in Noto Sans JP. Legacy Text labels (`UITextSetupper` ManualSetting) draw in their own
  Font, size, colour and alignment: `export_stage_ui.py` names a Text's Font (`{"x": "Font:FOT-RODINPRO-EB"}`).
- **A friend's card.** The game borrows one from someone you follow, for every solo live; here it's any card (the page's Support card).
  It's a side card with no member (id 9999): it adds no stats, and `ExcludeFriendCardCount` (0x4340240) keeps it out of the AP's empty slots.
- **A waiting card that's full** leaves the stage after its animation in the game; the engine takes it off at once.
- **Sub-emitters** played by a timeline run twice as fast in Unity once what carried them is gone. Here they don't.
- **Particle noise** is approximated in `particles.ts` (value noise, no damping): the strength and speed are the data's, the exact paths aren't.
- **Spine.** The dancers are Spine 4.2.43 skeletons. The official web runtime needs whoever ships it to hold a Spine Editor licence at the
  time of integration; the user holds one (confirmed 2026-12-30), so it no longer keeps the stage off `main`. The page ships the runtime's
  licence text (`public/data/idol-stage/SPINE-LICENSE.txt`). Anyone building their own site from these branches needs their own Spine
  licence.
