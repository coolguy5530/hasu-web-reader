# The card pages (#156)

A page for each card at its own address, and the list of every card, asked for on 2026-12-19 ("a full card viewer
page, not just the modal"). Stacks on the gacha simulator (`docs/gacha.md`, branch `agents/156-gacha`). In the beta lane
since 2026-12-19 (`beta` ed33cb19, the user's request; `docs/beta.md`).

## Addresses

- `cards.html`: every card. The list's search, filters and sort are in the query (`q`, `m`, `r`, `lt`, `st`, `mo`,
  `ap`, `src`, `own`, `sort`, `dir=asc`).
- `card/<series>.html`: one card, over the same list (the query keeps the list, so prev / next step through it as
  filtered). The build writes one per card (`vite.config.ts`, `sharePages`): the built `cards.html` with the card's
  name, rarity and member as its title and description and `gacha/og/<series>.jpg` as its link preview, so a link
  pasted into a chat shows the card (the user's pick, 2026-12-19). A vertical card's (BR, mBR: 17) is portrait,
  830 × 1280, its art turned upright (asked for 2026-12-19). The dev server answers these paths with
  `cards.html`. `cards.html?c=<series>`, the first version's links, still opens the card.
- The gacha's card popup (`CardViewer`, over a result) links to the card's page.
- `collection.html`: the cards you have in the simulator ("The collection" below); its filters, sort and the card
  open (`c`) are in the query (`m`, `r`, `st`, `mo`, `ap`, `src`, `sort`, `dir=asc`, `c`).

## What the references do (surveyed 2026-12-19)

- **sekai.best** (Project SEKAI): art tabs (normal / trimmed / trained), a list of label: value rows with links,
  the skill with a level slider, stats with a card-level slider, side stories. No prev / next. On the list: grid /
  agenda / comfy views, a filter panel, sort by id / rarity / release / power; filters kept in localStorage.
- **hamproductions/llll** (UI ideas only; no assets from it): before and after art side by side, rarity and style
  icons, a 2×2 stat grid, a limit-break select that changes every number, tabs for the two game modes with the skills.
- **kachagain**: one table per card (art before / after, source, style, mood, skills as "12..30%" ranges); phones get
  separate pages with portrait crops.
- **wikiwiki llll_wiki**: card info, stats at several levels, the スクステ and スクショウ skills as Lv.1–14 tables,
  voices, related cards.
- **Hearthstone** (the official library, hearthpwn, HearthstoneTopDecks): big art next to linked facts, related
  cards; the official library steps prev / next through the filtered list (arrow keys, swipe), filters in the address.

## The data

`scripts/build_gacha_catalog.py` calls `scripts/card_details.py`, which writes `public/data/cards/<series>.json`
(about 1.6 KB gzipped each) and adds the list's fields to `cards.json`. It reads the 5.1.0 masterdata with each table's
record class fields from `dump.cs`:

| What | Where |
| --- | --- |
| Training stages: one `carddatas` row per `EvolveTimes` (0–4; DR, BR, LR start at 1) | `CardDatasRecord` (dump.cs 405672) |
| Stats: スマイル / ピュア / クール / メンタル at the stage's first and top level (`Initial*`, `Max*`); `BeatPoint` is 100 on all 2,695 rows, so it isn't shown | `carddatas` |
| Level ranges: each stage's top level (UR 60 / 80 / 100 / 110 / 120; LR and DR 100–140) | `cardrarities` `Evolution<n>_MaxLevel` |
| School Idol Stage: スペシャルアピール (`SpecialAppealSeriesId`, changes with training), スキル (`SkillSeriesId`), 特性 (`AttributeId`): name, icon, AP (`SkillCost`), text at Lv.1–14 | `cardskillseries`, `cardskills` |
| Rhythm game: センタースキル, スキル (`ConsumeAP`, which drops with training: Dream Believers 11 → 8), センター特性 (a row per effect, one text) | `centerskills`, `rhythmgameskills`, `centerattributes` |
| Style (`Style` 1–4: Performer / Moodmaker / Cheerleader / Trickstar, `FilterListStyle`) and mood (`Mood` 1–3: Happy / Neutral / Mellow, `FilterListMood`) | `carddatas` |
| Voices: the cues of the card's bank `vo_card_<series>.acb` (538 cards): `gacha_0001/0002`, `livestart_0001`, `skill_0001`, `spappeal_0001` (the last three named in `stylevoices`), on some cards `spappeal_0101` and `spduet_0101`, and `training_0001` / `message_0001` (`TPopupTrainingVoicePlayer`'s two buttons; 「ボイスメッセージ」) | raw CRI banks |
| Movies: the home movies and get movie (`docs/gacha.md`) and `picture_ur_training_<series>_in/_loop` (354 cards) | raw USM |
| How it was given out: the gacha banners (first date = the earliest banner start), GP PRIZE exchange (`gpprizeexchanges`: GP PRIZE交換チケット ×n from a date), select tickets (`selectticketseries` + `selectticketexchangerate`; end dates in 2035 and 2038 are "never closed" placeholders) | those tables |

**Stats at a level** follow the game's code: `UserOwnCard.GetLevelBoundaries` (5.1.0 RVA 0x46F5B64) gives a stage's
range as the previous stage's top level to its own (from 1 at stage 0, and at stage 1 for DR, BR and mBR, whose cards
start there; an LR also starts at stage 1 but counts from its `Evolution0_MaxLevel`, 0), and
`CalculateParam` (0x46F5A30) is `initial + ceil((max − initial) / (hi − lo) × (level − lo))`, the initial value
where the range is empty. Limit break changes neither the stats nor the level cap (`GetStyleLevelRange`, 0x43EC1DC,
returns the same range). The page's level slider runs over the chosen stage's range.

Not in the dump, so left out: a release date (`cardseries.StartTime` is the placeholder 2022-12-31 15:00 on 531 of
551 series; the page says when the card was first in a gacha instead), and how the 26 DR cards were given out (the
page says the data doesn't have it).

**English card text** (updated 2026-12-30): 100% coverage across all 549 cards for card titles, School Idol Stage skills
(2,624/2,624), Rhythm Game skills (3,284/3,284), and select tickets (1,947/1,947). Both games' skills are the site's own
English; the fan sources (card titles: kachagain and Idol Story; select ticket names: linkura) are credited and linked under
the skills:
- **Card titles** (`data_cache/card_titles_en.json`, `scripts/import_card_titles.py`): 207 unique titles from kachagain
  (131), official English song titles (`data_cache/hasu_song_titles.json`, 47), Idol Story (`idol.st/LinkLike/cards/`, 26),
  and 3 curated fills (`105/Setsuna & Ceranyan`, `B.G.P. Photographer`, `Hasunosora School Idol Club 103rd generation
  student`). Shown across `cards.html`, `card/<series>.html` (with the Japanese title muted underneath), the hover
  preview / popup (`CardViewer`), and `collection.html`, and indexed in the list search (`cards.json` `en` / `sne`).
- **School Idol Stage skills** (since 2026-12-25, #547, the user's call): the site's own English, the card game's
  (`scripts/translate_stage_text.py`, `docs/school-idol-stage.md`, "English"): one wording per effect, built from the game's
  Japanese, all 2,624 at every level. `card_templates()` turns each skill's levels into one template (the numbers that change
  with the level as `{k}`, the k-th `$…$` number of that level's text, checked at every level), or, for the 29 whose higher
  levels add a clause, a template per run of levels (`[[from level, template], …]`, `englishAt` takes the last reached).
  No credit: kachagain's skill text is no longer used (its card titles still are).
- **Rhythm Game skills** (since 2026-12-30, the user's call; `centerskills`, `rhythmgameskills`, `centerattributes`): the
  site's own English too, by the same script with `rhythm=True`: the rhythm game's patterns in
  `data_cache/stage_text_en/rhythm.json` first, then the ones the two games share, in the same wording ("this card", "recover 4
  AP"). Its 【…に発動】 leads the whole text ("When FEVER starts: Gain …. If …, …."), its ／ ends a sentence (or, between names, makes a list), full
  names are given names, and its が sentences stay statements ("The Appeal of Kaho, Sayaka and Rurino increases by 200%"). All
  3,284 skills, 38,891 level texts and 138 names (the effect names' words in `names.json`: "Score Gain Up", "Deck Reset", "AP
  Loss"; 三連華【想造】 "Triple Bloom [Creation]"). linkura-master-translation's skill text (and `card_skills_en_extra.json`'s
  skill fills) is no longer used. A skill with no English stops the card build, naming what no pattern covers.
- **Select tickets**: 52/53 names from `idol-bbq-utils/linkura-master-translation` (`data_cache/linkura_skills_en.json`,
  `scripts/import_linkura_skills.py`), 1 in `data_cache/card_skills_en_extra.json`; a card showing one of linkura's has `"l"`
  in its `en.src`, and a credit under the tickets names linkura.
- **AI label** (2026-12-30, the user's ask): the site's own skill English (both games) was written with AI, so every skill
  carries `"a": 1` in `cards/<series>.json`, shows a small "AI" pill next to its name, and the credit line under the skills
  says "Skills marked AI were translated with AI and may have mistakes."
  The page fills each `{n}` placeholder with the game's own number at the chosen level.

**Card voice transcriptions** (added 2026-12-22): Japanese transcriptions for all 4,216 voice lines across all 538 voiced
cards (`data_cache/card_voices_ja.json`, `scripts/import_card_voices.py`), stored in each card's `voiceText` map and
displayed under each playable voice line on the card page (credited and linked below the voices):
- **Irodori** (`irodori-drop.com/others/lovelive/hasunosora/linklikecard-portal/`): 549/549 cards matched, 4,212/4,216
  cues (`入手時`, `特訓1回目`/`特訓2回目`/`特訓時`, `ライブ開始時`, `スキル発動時`, `スペシャルアピール`,
  `スキル発動時(クロスボイス)`). On DR cards (no gacha cues), `入手時` maps to `training_0001` and `特訓時` to
  `message_0001`; on BR/LR/single-training cards, `特訓時` maps to `message_0001`.
- **Link! Like! Love Live! Wiki*** (`wikiwiki.jp/llll_wiki/`): fills the 2 `training_0001` cues missing on Irodori
  (`1021502`, `1031502`).
- **Audio boundary alignment**: Irodori writes `gacha_0001` + `gacha_0002` together under `入手時` and multi-line cross
  voices under `クロスボイス`; `whisper-large-v3-mlx` was run over the short `gacha_0001` and `spappeal_0101` clips solely
  to locate the exact split boundary inside the human-written text (keeping 100% of the human transcription), and to
  transcribe the 2 unused duet cues on `1021506` (`spappeal_0101` / `spduet_0101`).
- **English voice translations**: 4,216/4,216 cues (`data_cache/card_voices_en.json`, `scripts/import_card_voices_en.py`,
  `voiceEn`). On `main` (since 2026-12-30, the user's call: "launch all translations that are ours") every line is the
  site's own, AI-translated (`import_card_voices_en.py --ai-only`: the AI batches, which held our own translation of 895 of
  the 907 lines LLLL Voices also translated, and hand-written fills, 12 of them that day for the two graduation cards'
  lines); each row says AI, and the credit adds "Lines marked AI were translated with AI and may have mistakes." The beta
  (`beta-slice/gacha`'s own copy of both data files) keeps the 907 human translations across 187 cards from **LLLL
  Voices** (`ginkle.top`; Afi, Penggu, Alex, Riimuda, Toad, Luna; no per-card or per-line translator names published),
  labelled "LLLL Voices" (`voiceEnHuman`), until their owner agrees; none of their text is on `main`, not even inside
  the subtitle data (3 short lines read the same in both, independently: "Come on, let's run, Kaho-san!").
- **Subtitles** (main since 2026-12-23): each line's phrases timed by forced-aligning the transcript to the card's own
  voice file with the Fes×LIVE karaoke's aligner (`NextFire/mms-300m-ForcedAligner-karaoke-ja-Latn`, no Demucs: the
  voices are dry). `scripts/align_card_voices.py --ja-only` writes `data_cache/card_voice_subs_ja.json` (19,464
  phrases, at most 53 characters; 14 min on this Mac's GPU (MPS) for 24.7 h of audio), which `card_details.py` stores as
  `voiceSubs` (about 0.5 KB gzipped a card). `data_cache/card_voice_subs.json` (main's from the AI English, the beta's from its own) is that same file with each
  phrase given its own piece of the English (since 2026-12-29, #744; `align_card_voices.py` without `--ja-only`,
  3.5 min, no audio): the Japanese phrasing is the source of truth, and the English line is cut at its punctuation and
  conjunctions into one piece per phrase. The cuts come from a DP scored by break quality, how the phrase ends
  (。/？ against . / ?), length drift, names and quotes, and a multilingual sentence embedding
  (`paraphrase-multilingual-MiniLM-L12-v2`, pinned, from the local Hugging Face cache) matching each piece's
  meaning to its phrase. Of 17,333 phrases, 41 get no English on `main` (43 on the beta) (a phrase the translator folded into a neighbour, or
  ふふっ left out); the page shows their Japanese alone. The earlier pairing merged Japanese phrases to fit English
  sentences and could slip a sentence, showing the previous phrase's English (AURORA FLOWER's message line). Lines
  with several speakers carry each phrase's speaker for its colour.
- **Where they show** (`src/gacha/CardVoiceSubtitles.tsx`): LiveSubtitles' box (the speaker's colour on black) over
  the card page's picture, with a 字幕 / Subtitles toggle in its corner, and over the popup's get movie. Every card voice
  plays on `gachaSound`'s one voice channel (`playCardVoice`, `src/gacha/sound.ts`), timed off its audio clock: the get
  movie's `gacha_0002` 5 s into the intro, the training movie's line (below), and a line tapped in Voices, which fades
  out a movie's line (cancelling its timer) and takes over the subtitles; the get movie's BGM stays under it and fades
  out when it ends. A tap on the page's 獲得演出 / 特訓演出 plays sound even with the gacha's sound off (its mute button
  isn't on the card page); the popup, which is in the gacha, keeps to it.
  Those taps also set `navigator.audioSession.type` to `playback`: Web Audio on an iPhone otherwise follows the ringer
  switch, which the old `<audio>` element of Voices didn't. A card voice's file is let go once it has played (a 70 s
  line is about 13 MB decoded); the pull's own preloaded voices stay.
- **Get movie BGM** (#508, 2026-12-24): the game gallery's `MemberMovieListScrollCell.OpenCharaMoviePopupAsync`
  (5.1.0 RVA 0x4CEB1CC) uses the selected `StyleMoviesRecord`. For an acquisition movie (`MovieType = 1`),
  `GetCueOverrideBGMNameAddress` (0x4ED49CC) formats `OverrideBgm` as `bgm_collection_gacha_<id:D8>`.
  The standard value is 1. Eleven cards with playable Get movies specify another value, including Kozue's
  「いつでも、いつまでも」 (`1021527`, cue `01040051`). Their three collection cues and the standard cue have
  byte-identical HCA waves and matching loop points, sheet volumes and categories in the corresponding
  `bgm_gacha_start` banks. The card page and gacha popup reuse those exports.
  The training movies work the same way (#514): a non-empty name goes to `BgmPlayManager.PlayCollectionBgm` (0x4CA4E14,
  `PlayBgm` if `IsExistCue` finds it) from the popup's `PlayAnimation`, before the animation, and plays until the popup
  closes (`PlayHome`). An empty one (`OverrideBgm` 0, every other UR) leaves the BGM stopped (`SoundManager.Stop`). The 26
  DR cards set `10000001` on both rows (入手時 and 特訓時, the DR popups `TPopupMemberGetDrCardAnimation` /
  `TPopupMemberEvolveCardAnimation`). Its sheet is `bgm_collection_gacha_10000001@quest_dreamlive_0001`, Link-Like System,
  whose AWB is byte-identical to `bgm_quest_dreamlive_0001`'s. No pull uses it, so `export_gacha_sound.py` exports it
  under its own name. Its 32-byte AFS2 header matches three banks, so `export_bgm.find_awb` picks by the sheet's
  `StreamAwbHash` (the AWB's MD5). The 11 URs above repeat their Get movie value on their training rows. The card page's
  training movie plays `trainBgm` under its line, faded in and out over 0.4 s.
  廻天の車窓 and 再臨の車窓 (1051511, 1052511), the second 2025 PARTY!'s cards, follow the dump: 入手時 has `OverrideBgm` 1
  (今を輝く、その瞬間) and their training rows 0 (no BGM), though the first PARTY!'s cards set `10501101` (絢爛たる舞台) on all
  three. A recording from the card's release day (youtube.com/watch?v=-JLnIAyrY6E, 2026-02-05) matches: 今を輝く、その瞬間
  under the Get movie (cross-correlation 0.37–0.96 per 5 s window, in step with the video), no gacha BGM under the training
  movie (≤ 0.06). A report and an X clip of the gallery's 特訓2回目 with 絢爛たる舞台 (2026-12-24, #515) can't come from the
  5.1.0 client with this masterdata (checked 2026-12-24): the gallery takes each button's `movies_id` from the server
  (`collection/get_character_info`), `OpenCharaMoviePopupAsync` reads that `StyleMovies` row and leaves the name
  `string.Empty` when `OverrideBgm` is 0, `PlayCollectionBgm` returns on an empty name, the training scene plays only
  voices and the training USM has no audio; the catalog's `stylemovies.tsv` (R2606002) decodes byte-identical to ours.
- **The training movie's line** (#489, `TrainingMovieAnimationSceneController.StartTrainingVideo`, 5.1.0 RVA
  0x4220524): 特訓1回目 (`EvolveTimes` 1) plays `_in`, then `_loop`, with `training_0001` 4 s in (a 1 s wait and the
  cover's 3 s fade); the voice message (`EvolveTimes` 2) plays `_loop` alone with `message_0001` 1 s in. Cards with
  both get a 特訓1回目 / ボイスメッセージ switch; a card with only `message_0001` plays it as the first.
- **The play bar** (2026-12-24, `src/gacha/VoiceBar.tsx`): the card page's picture carries the line's controls, so
  Voices needn't be scrolled to: YouTube's play bar (play / pause, stop, a playhead to tap or drag, the time: on a phone
  only where it stands, none under 375 px, the whole length from 640 px) while a line is on the channel. As on YouTube
  (2026-12-25) it hides itself only while the line plays, 3 s after a touch or the mouse's last move over the picture;
  held, ended or its file downloading, it stays. From 640 px the mouse moving over the picture brings it back (resting
  on a control keeps it up; a click only shows it); leaving the picture hides it; a tap on the picture shows or hides
  it, and so does a click under 640 px; Space or K plays and pauses. The picture keeps one row of controls (the user's
  call, 2026-12-24). On a phone (under 640 px): the bar at its left while it's up, and the picture's ♪, subtitles and
  full-screen buttons always at its right, in place. From 640 px, while a line is on, the ♪, subtitles and full-screen
  buttons are at the bar's right end, shown and hidden with it as YouTube's are (the user, 2026-12-25: the buttons alone
  in a row under the bar looked unfinished). Hidden, that row only fades out, so its buttons stay in the tab order
  (focusing one brings it back) and nothing moves; a control with keyboard focus keeps it up, as the mouse resting on
  one does. The 特訓前 / 特訓後 (or 特訓1回目 / ボイスメッセージ) switch is under the picture, at the right of the
  イラスト / ホーム / 獲得演出 / 特訓演出 segment, or on a line of its own under it where both don't fit, and at the
  picture's top left in full screen, which shows the picture's box alone (the user,
  2026-12-28: a row for it under the play bar left a gap; before that it sat in the picture's row, under the bar from
  640 px). The subtitle
  rises above the rows. The ♪ button opens the card's lines as a menu growing out of it, above it and inside the picture
  (scrolling where they don't fit); a tap outside closes only the menu, and the bar stays up while it's open (the user,
  2026-12-29: the list covering the whole picture looked terrible, worst in full screen). Scrolled
  away from the picture, the bar docks at the screen's bottom with the subtitle being said; a tap on it goes back.
  Underneath, each line is a transport on `gachaSound` (`ActiveVoice`): one clock that plays, pauses and seeks. A line
  on its own starts at 0 on it; a movie's line sits at the movie's wait (5 s, 4 s or 1 s), the clock counting from the
  movie's start, so the bar drives the movie and its line together (the user's call, 2026-12-24): the movie holds when
  the line does, and a seek moves it to the same point, its intro up to the intro's length, then around its loop (a part
  not on screen loads from there, `ViewVideo`'s `startAt`). The get movie's BGM holds with it and fades out at the
  line's end, as before; play or a seek back from the end brings it back. A training movie's own BGM (#516) holds
  with it too, and plays on past the line's end, as the gallery keeps it until the movie closes. Stop puts a movie back at its start, held, and
  ends a line on its own. A Voices row's button pauses and plays its line the same way. While a line's file downloads (seconds on a slow link), the bar's
  track fills with the download and its time shows the percentage (pulsing while there's no size to go by, or while it
  decodes), its play button spins, and the tapped Voices row spins with a thin download line (`lineLoading`). The gacha's popup has no bar
  or list (the user's call).
- On `main` with the English since 2026-12-30: the playing line's subtitles inside its Voices row with the phrase
  highlighted, and transcripts collapsed by default. Beta only: a replay button (↺, from #459) with the picture's buttons while a get or
  training movie is full screen. The beta's full screen is `main`'s (below) since 2026-12-26, in place of #459's own
  (a fixed overlay on an iPhone, a close button at the top right).

## The page

`src/gacha/CardPage.tsx`, data helpers in `src/gacha/cardDetail.ts`:

- Header: back to the list, the name, its place in the list, prev / next (arrow keys; a horizontal swipe on the art).
- The art (landscape, full width on a phone) with 特訓前 / 特訓後 (not on the 64 series whose art training doesn't change: every
  LR, DR and BR and 12 URs, whose two arts and home movies are the same picture in two copies, 2026-12-20; their stats
  still go through the stages), the subtitles toggle (above), a full-screen view of the art (pinch to zoom; 回転 or R
  turns it a quarter clockwise, animated, rotation and fit as one transform so it always fits; a BR opens upright; the
  voice lines as on the picture, 2026-12-28: the line list and 字幕 at the bottom right, the play bar beside them while a
  line is on, hidden and shown as the picture's (a tap on the art), the line subtitled, Space / K), full
  screen for the home, get and training movies (#412, 2026-12-25; `src/gacha/fullscreen.ts`), and a row of thumbnails: イラスト, ホーム (before / after), 獲得演出, 特訓演出 (movies play portrait over the art blurred; get and training
  movies play the intro, then loop; tapping the movie that's on, or 最初から再生 / Replay in its full screen, starts it
  over from the intro with its line, 2026-12-25). A switch keeps the view on screen until the next has a frame, with the loading pill
  in the picture's top-right corner while it waits (2026-12-20; `src/gacha/cardMedia.tsx`, shared with the popup).
- A movie's full screen: where the browser puts any element full screen (desktop, Android, iPad), the picture itself
  goes, its sound, subtitles, play bar and buttons with it, the movie filling the screen's height (a portrait movie on a
  phone held upright fills it); turning the phone just lays it out again. A swipe or the arrow keys don't change the
  card while it's full screen; a card change ends it. An iPhone's Safari puts only a `<video>` full screen, so there
  the movie on screen opens in the system's player (`webkitEnterFullscreen`): the sound (Web Audio, not the movie's)
  plays on, the player's pause and play hold and play the line with it, and the get and training movies go on from
  their intro into their loop in the same element (a new element would end the full screen, and only a tap can start
  one); back on the page the loop moves to its own layer from where it was, and the movie back onto the line's clock.
  A drag on the system's bar (or its 10 s skips) moves the line too: the movie's time on the line's clock, in a loop the
  time around it nearest the clock, so the loop's own wrap to its start doesn't count; inside a 4 s loop a drag only
  reaches 2 s either way. The line's subtitles show in the system's player as a text track (#558, 2026-12-25): one
  cue as long as any movie, its text the phrase where the line's clock stands, swapped on a 100 ms timer and the
  movie's time updates (timers and media events run while the page is behind the player; not checked for animation
  frames, which the page's own subtitles tick on). Between phrases it's an empty cue, not none: the simulator's player
  (iOS 27) kept drawing a removed cue, even with the track hidden, until another was added. Japanese only, plain white
  (the player's caption style, not the speaker's colour); none while the page's subtitles are turned off.
- Rarity, name, member(s) with the game's symbols (`icon_charasymbol`; Sachi has none, so her badge), style and mood
  with their icons, limited type, pulled in this browser's gacha.
- ステータス: the training stage (as the game counts it), a level slider over its range, the four stats (bars against
  the highest value any card has).
- スキル: スクールアイドルステージ / リズムゲーム (the game's `StatusViewSwitch`), a skill-level slider, each skill's
  icon, name, AP and text with the game's numbers highlighted.
- ボイス: each line with its length and Japanese transcription; one plays at a time.
- 入手: first in a gacha, GP PRIZE, the banners that featured it and had it in their pool (links into the gacha),
  select tickets (three, then the rest on a tap).
- The member's other cards, then prev / next. A duo or trio card has a row (and See all) for each member who has other
  cards (#476, 2026-12-26): the 102期 trio's 1020501 shows Kozue's, Tsuzuri's and Megumi's.
- On a wide screen the picture and the voices / how to get are on the left, the facts, stats and skills on the right.

## The list

`src/gacha/CardsPage.tsx`: in sections by rarity (`RARITY_ORDER`, rarest first) unless the user picks By member or No
groups (the user, 2026-12-23; `?group=member|none`, rarity when absent). By member, a duo or trio card has a section of
its own ("Kozue, Tsuzuri & Megumi", after the solo ones, #474). The sort orders each section; with none, members run in
the game's order inside a rarity and rarity inside a member, then the series order. With the search (card, member and skill names), the
member row, the rarity chips, and the game's own card-list filter popup look (`GamePopup`): rarity, style, mood, skill
AP (1–7, 8+, `FilterListSkillAP`), limited type, how it was given out, pulled. Sorts after the game's
`CardSortModel.SortType`: rarity, each stat, AP, plus the first gacha; a sorted list shows the value under each card.

Each card is drawn as the game's CardView: the art after training (`card/<series>_after.webp`), its rarity frame and the top-left corner, the School Idol Stage
skill's AP in the mood's digits over its skill icon (`src/gacha/CardCorner.tsx`, cards.json `sk`, `ap`, `mo`; the
last training stage's skill). The same corner is on the gacha result, the hover preview and the card page's strip
(2026-12-19; until then only the result had it).

The list's filters, sorts and their labels are shared with the collection (`src/gacha/cardList.ts`, the filter popup's
rows `CardFilterRows.tsx`).

## The collection

`collection.html` (`src/gacha/CollectionPage.tsx`, asked for 2026-12-21: "a card collection page similar to the game",
where the gacha menu's 所持カード led to a dialog): the cards you have in the simulator (the save's `owned`,
docs/gacha.md "Saved on the device"), laid out as the game's own list of them.

- **Which screen.** The game's コレクション scene (`Collection.unity`, level25 of the APK's data.unity3d) lists stickers,
  music, the gallery, members and emoji, not cards. Its cards are in two lists, both of the cards you own only: the
  Member scene's (level27, `MemberCardListScrollView`, from `GetCharacterInfoResponse`'s card list, with
  「表示するカードがありません。」 (`member_no_card`) when there are none; `MemberDetailPanel.IsDisplayTargetCard` 0x4CE7B18
  checks only the member) and the Training scene's grid (level37, `TrainingCardListPanel`, titled 「カード一覧」
  (`training_title_card_choice`, also the Member screen's `member_go_to_card_list`), CardView cells, 「条件に合うカードを
  所持していません。」 (`training_filter_card_empty`) when a filter leaves none). The page follows the Training grid: it's
  the game's list of every card you own, with its filter and sort. Cards you don't own aren't listed, as in both.
- **Layout** at the panel's own rects (level37's prefab tree, in the scene's units; the canvas is landscape,
  1920 × 1080), with its sprites (`ui_sukusute_*`, `scripts/export_gacha_ui.py`), on every screen (2026-12-21: the first
  version was a phone column with the members in a row that scrolled sideways, which the game never had):
  - the title band (`ui_sukusute_obi_title`, 429 × 156 at the top left), and the site's links where the game's 期
    dropdown sits (top right);
  - **the member selector:** `SideMenu`, a column 259 wide from 155 down to the bottom (`ui_sukusute_window_03`): 全員
    (its check box and tick) at the top, a line (`ui_sukusute_line_01`) at 178, and the members in
    `TrainingCharaIconListView`, a `Scroller` with `scrollDirection` 0 (the dump's `ScrollDirection.Vertical`) behind a
    `RectMask2D`, 140-unit cells 10 apart in a 160.9-wide view, so one across: a column that scrolls up and down. The
    picked member gets `ui_sukusute_icon_frame_01_on` (150, behind the icon). Nothing scrolls sideways;
  - **the card window** from 241 to the right edge, 155 down to 20 above the bottom (`ui_sukusute_window_03_re`), the grid
    inset 85 / 37 / 40 / 40 in it (`TrainingCardListView`: 162 × 220 cells, 14 apart across, 10 down, as many across as
    fit, 60 above the first row and 125 under the last), scrolling on its own;
  - **its bottom row,** 123 above the window's foot: 所持数 (`ui_sukusute_obi_card_num`, 252 × 72 centred 221 in: the
    label on its light part, the count on its dark one), and at the right 絞り込み (`ui_sukusute_btn_filter(_off)`,
    93 × 99) against the sort button (`ui_sukusute_btn_07_on`, 290.7 × 80, its right edge 3 in;
    `ui_sukusute_icon_sort_01/02`). The grid scrolls under it, as the game's does.

  A wide screen gets the scene fitted (the smaller of width / 1920 and height / 1080: 0.75 at 1440 × 900, 1 at
  1920 × 1080, eight cells across). An upright phone, which the landscape scene doesn't fit, keeps the game's column and
  window but readable (the user's pick, 2026-12-21, after the whole scene scaled down made cards 63 px wide at 390): the
  side menu narrowed to 16 % of the width (全員 over the line, the icons smaller, still one across, scrolling up and
  down), the card window the rest with three cells across (98 px at 390, 80 at 320, 109 at 430), and the bottom row
  (所持数, 絞り込み, the sort) in a bar under the window rather than over its foot, so it never covers a card. The chrome
  is at 877 units across. The game's own font (FOT-RodinPro) is replaced by Noto Sans JP.
- **Background** (2026-12-21; until then a pale gradient stood in, against which the windows' translucent rims read as
  a second, doubled outline): the scene's own. Its `BGs` node is a `DeckEditBackground`, whose `Initialize` (0x4B6CCAC)
  loads the five live-select backgrounds, `top_background_{0:D9}` (`GameDefine.GetTopBackgroundAddress` 0x5063F44) for
  each `eSelectLivePanelMove` in its `Backgrounds` (Top, Questlive, Dailylive, Dreamlive, Gradelive: 1–5), into
  `listBackgroundImages` in that order (BG_LiveTop, BG_QuestLive_Seamless, BG_DaliyLive_Seamless,
  BG_DreamLive_Seamless, BG_GradeLive_Seamless). They're 2048-unit squares laid out as live select's map, and only
  BG_LiveTop sits on screen, at the canvas's centre (the others 2048 off it), untinted, over the overlay's white
  `ImgBack`. Nothing picks among them by member, season or setting: the collection shows `top_background_000000001`
  (2048 × 2048, `gacha/bg/top_background_1.webp`, 30 KB; `export_gacha_art.py --set bg`), centred at 2048 units and at
  least covering the screen (a phone on its side, wider than the scene's 2048 at its scale, would otherwise show white
  at the sides). The windows' rims (`ui_sukusute_window_03` / `_03_re`, 60 % white with a soft shadow) are drawn for
  it: the window sprites are the game's at the game's slice scale (Sliced, pixelsPerUnitMultiplier 1, 100 px per unit
  against the canvas's 100), with nothing layered on them.

  A phone held sideways (under 520 px tall, 2026-12-21, the user's pick "bigger cards") keeps the landscape scene, but
  with the cells 90 px wide and 8 apart instead of the scene's scale (which made them about 60 px at 844 × 390), and the
  card window scrolling: seven across at 844 × 390, eight at 932 × 430, five at 667 × 375. There the grid stops above
  the window's bottom row (所持数, 絞り込み, the sort), which would otherwise cover most of a row, rather than scrolling
  under it as the game's does (and as the wide screen keeps, its 125 units of padding clearing the last row).
- **Member icons** (2026-12-21; until then the site's `MemberBadge`): the game's own, `CommonCharaIcon` as
  `TrainingCharaIconListCell.UpdateContent` (0x4213740) draws it: `UpdateIconMini` (0x4B15E78) → `UpdateIcon` (0x4B15924,
  `CharaIconType.Mini`), whose face is `CharactersRecord.GetIconFaceSdAddress` (0x4EBF9A8, `icon_face_sd_{0:0000}_{1:00}`
  with face 1: `icon_face_sd_<chara>_01`), and whose frame is the member's colour in the characters table (parsed with
  `ColorUtility.TryParseHtmlString`; gacha_index / cards.json `colors`). The prefab's layers (a 256-unit icon at 0.6 in
  the 140 cell): a black shadow 2 in with a 22-unit falloff, a white back 1 in, the face masked to the circle 2 in, the
  8-unit frame (`src/gacha/CharaIcon.tsx`). The petal exchange's member list (`PetalCoinExchangeLeftSectionCell`) uses
  the same icon at 120 units. The faces: `gacha/icon/face/<chara>.webp` (`scripts/export_card_icons.py`), for the 11
  members the bundles have one for; Sachi (1011) has none, so her `MemberBadge` art stands in inside the same frame.
- **Cells.** CardView, 162 × 220: the art you have (before training: the simulator doesn't train), its frame and corner,
  and for the sorts other than 入手順 the sort view (`TrainingCardListCell.SetSortView`: the value sorted by) over its
  foot, the cell having no room under the card. Sorted by 解放Lv. it's the prefab's own `LimitBreakCount` view
  (`TrainingCardListCell`, sharedassets37): a `ui_sukusute_icon_limitbreak` mark (50 units at 1.2) per break, at x 68.6,
  43.6, 18.6, −6.4 (and −31.4) and y −86.7 off the cell's centre, filled from the right. The other sorts' view is still
  drawn as a plain strip. Sorted by 入手順 there's none (the user, 2026-12-21: no time on the cards): when a card came is on its own
  page and in the card popup instead, as 「入手日時 2026/12/21 10:35」 / "Obtained 2026/12/21 10:35" (yyyy/M/d H:mm, local
  time, the game's time format; only for a card you have).
- **Sorts** (`CardSortModel.SortType`), the ones the simulator has data for: 入手順 (Time: when first drawn; the default,
  newest first), レアリティ, 解放Lv. (LimitBreak: the breaks paid for with 解放Pt., "Limit breaks" below; until
  2026-12-25 the held 解放Pt. stood in), the four stats (the card's at the top of its last stage) and 消費AP. Level,
  skill levels and training count have nothing to sort by: the simulator doesn't train cards, so every card would tie
  (left out on the user's call, 2026-12-21, issue #375). Filters: the card list's (rarity, style, mood, skill AP,
  limited type, how it was given out) plus the member.
- A tap opens the card's page over the collection (prev / next through it, back to it).
- The gacha page's menu entry 所持カード opens it (its old dialog is gone).
- **Where the browser won't keep the save** (localStorage blocked or refusing writes, `storageWorks()` in
  `src/gacha/state.ts`; some private modes), collection.html couldn't see the cards pulled on the gacha page, whose
  save lasts only as long as the page. So there the menu entry opens the collection over the gacha page instead
  (`CollectionPage` with `embedded`: the page's in-memory save, no URL changes, ガチャ and Escape close it), and
  collection.html opened on its own says why it's empty (「このブラウザはこのサイトの記録を残さないため、ガチャで引いたカードは
  ここに出ません。」). Checked 2026-12-21 with `window.localStorage` stubbed to throw: a 10-pull's 9 cards show in the
  overlay and the address stays the gacha's.

## Limit breaks

The game's 解放 (spending a card's 解放Pt. on its limit breaks), beta only (the `gacha` slice, PR #564, 2026-12-25): an
owned card's page and the card popup have a 解放 section, and its button opens the popup
(`src/gacha/LimitBreakPanel.tsx`, the rules in `src/gacha/limitBreak.ts`).

**The look.** Built first on 2026-12-21 (draft PR #379) as the game's own `TPopupTrainingLimitBreak`, its sprites at
its prefab's rects; the user held it back ("it looks a little weird, the game menu UI against our UI", #381). On
2026-12-25 the user picked from three mock-ups in the site's look
([A](https://storage.googleapis.com/hasu-archive-docs/docs/media/issue381-sheet-a.png): a section and a dialog laid out
as the game's popup; [B](https://storage.googleapis.com/hasu-archive-docs/docs/media/issue381-sheet-b.png): the breaks
as steps picked in place, no popup; [C](https://storage.googleapis.com/hasu-archive-docs/docs/media/issue381-sheet-c.png):
one line and a sheet with a slider): **A**. So the game's functions and numbers, in the site's tokens (docs/ui.md): the
`surface` dialog (a sheet from the bottom on a phone), `action-gradient` on the filled 解放, the warning in amber. Of the
game's pictures only the gauge's notes stay.

- **Costs** are the `cardlimitbreakmaterials` table's (`lbc` per card in cards.json and gacha_index.json, by
  LimitBreakTimes): four breaks for every rarity in 5.1.0, each costing the same 解放Pt.: R 25, SR 50, BR 75, UR / LR /
  mUR 100, DR 200. They add up to the card's `limit_break_max` (the petal exchange's cap, docs/gacha.md).
- **The section** (the game's `TrainingCardDetailPanel`, level37): the `LimitBreakGauge`'s four notes
  (`ui_sukusute_icon_onpu` for a break done, `_onpu_gray` to come), 解放Lv. n / 4, the held 解放Pt., and 解放: filled
  where the game puts its `ui_sukusute_batch` accent (the held Pt. pay for the next break), outlined otherwise; MAX at
  the last break. On the card page it sits under 入手日時; in the card popup under the same line.
- **The dialog** (`TPopupTrainingLimitBreak`, resources.assets path id 29975): スキルLv上限 and スペシャルアピールLv上限
  before → after (the skill cap is the break plus 10, `DefaultSkillLevelMax` 10 to `MaximumSkillLevelMax` 14; the
  special appeal row only for a card that has one); the steps (it opens on the next break, InitAsync 0x41F4474; ‹‹ and ‹,
  the game's `Rewind` and `Back`, go down to the breaks done, › and ››, `Step` and `Forward`, up to the last; cost
  doesn't limit the steps) round five notes lit up to one more than the breaks picked (the first is the card unbroken;
  DrawParameters 0x41F50E4); 必要素材 (解放Pt. held / needed); キャンセル and 解放, off with 「素材が不足しています」 when the
  held points don't cover it, off with 0 needed and no message when no break is picked. TextManager's `training_*`
  keys give the labels. It closes on Escape, the backdrop, or the page moving to another card; while it's up no key
  reaches the page (the card page's arrows and Space) and Tab stays in it. Left out: the support-skill row (rarity 9 and
  99 only, which the simulator doesn't model), the material's item icon and the level-up effect.
- **The save** keeps each card's breaks (`lbLv`, docs/gacha.md); the petal exchange's room is the cap less what's been
  spent on breaks and what's held.

## Assets

Exported 2026-12-19 and uploaded the same day (by the user, from the worktree, which also copied them into the main
checkout's store): `icon/` (13 MB), `card-voice/`
(Opus 48 kb/s since the evening of 2026-12-19, about 475 MB: 24 kb/s, the first pick from samples at 48 / 32 / 24 / 16, kept 1.1 dB SNR above 5 kHz against the HCA decode, so the user moved it up), `ur-training/` (787 MB), `og/` (66 MB). The signer's `PUBLIC_PREFIXES` (`gacha/og/`) is live since revision
`hasu-asset-signer-00013-8dt` (`docs/asset-server.md`).

Left out on purpose: the card's special appeal cut-in (the user's call, 2026-12-19). The game plays it only in the School
Idol Stage, when a special appeal is used (`QuestLiveController.OnCallbackUseSpecialSkill` is the one caller of
`QuestLiveSkillCutIn.PlaySpecialSkill`, 0x431EDE0), and it's no movie: `special_appeal_effect_<card id>` (1,034 prefabs)
is a Timeline of particles, sprites and a Spine SD chibi (Spine 4.2.43; 531 chibis, 797 MB raw, an estimated 300–500 MB
for the web), so it would take a Spine port for a card-page extra. The light graphics mode's shared version
(`special_appeal_effect_lightweighting` with the card's half art) was the cheap alternative, also skipped.
