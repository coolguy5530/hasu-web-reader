# The card viewer (#156, plan)

A page for each card at its own address, and a browse page, asked for on 2026-12-19: "a full card viewer page,
not just the modal". Stacks on the gacha simulator (`docs/gacha.md`, branch `agents/156-gacha`). This is the plan,
written before the build. The open questions at the end are for the user.

## What the references do (surveyed 2026-12-19)

- **sekai.best** (Project SEKAI): art tabs (normal / trimmed / trained), a list of label: value rows with links,
  the skill with a level slider, stats with a card-level slider, side stories, comments. No prev / next. On the list:
  grid / agenda / comfy views, a filter panel (unit, character, attribute, rarity, skill, supply type), sort by id /
  rarity / release / power. Filters are kept in localStorage, not the address.
- **hamproductions/llll** (UI ideas only; no assets from it): before and after art side by side, rarity and style
  icons, a 2×2 stat grid, a limit-break select that changes every number, tabs for the two game modes with the skills
  (level select, AP, numbers highlighted), then style movies and voices. The list has a before / after toggle for
  every tile and pages of 30.
- **kachagain**: one long table per card (art before / after, source, chibi, style, mood, skills with ranges such as
  "12..30%"). Phones go to separate pages with portrait crops.
- **wikiwiki llll_wiki**: card info (rarity, limited, style, mood, how to get), stats at several levels, the
  materials, スクステ and スクショウ skills as Lv.1–14 tables, voices, related cards.
- **Hearthstone** (the official library, hearthpwn, HearthstoneTopDecks): big art next to the facts, the facts
  linked (set, artist), related cards; the official library steps prev / next through the filtered list (arrow
  keys, swipe), and its filters and view mode are in the address.

What most of them share: the art first with before / after; a block of label: value facts; numbers that change with
the level; related cards; a search, icon filters, a sort and a count on the list.

## What the game's data has for a card

From the 5.1.0 masterdata (`.inspect-tmp/gam0454/dl/masterdata-decoded/`, fields in `dump.cs` order):

| What | Where |
| --- | --- |
| Name, member, rarity, style (`Style` 1–4: Performer / Moodmaker / Cheerleader / Trickstar, `FilterListStyle`), mood (`Mood` 1–3: Happy / Neutral / Mellow, `FilterListMood`) | `carddatas` (`CardDatasRecord`, dump.cs 405672), one row per training stage (`EvolveTimes` 0–4) |
| Stats: スマイル / ピュア / クール / メンタル at Lv.1 and at the stage's top level (`Initial*`, `Max*`); `BeatPoint` is 100 on all 2,695 rows | `carddatas` |
| The top level of each stage (UR 60 / 80 / 100 / 110 / 120) | `cardrarities` `Evolution<n>_MaxLevel` |
| School Idol Stage: スペシャルアピール (`SpecialAppealSeriesId`), スキル (`SkillSeriesId`), 特性 (`AttributeId`): name, icon, AP (`SkillCost`) and text at Lv.1–14 | `cardskillseries`, `cardskills` |
| Rhythm game: センタースキル, スキル (with `ConsumeAP`, which can drop with training: Dream Believers 11 → 8), センター特性 | `centerskills`, `rhythmgameskills`, `centerattributes` |
| Voices: ライブ開始 / スキル発動 / スペシャルアピール発動 named in `stylevoices`; the card's bank `vo_card_<series>.acb` (538) also has `gacha_0001/0002`, `training_0001`, `message_0001` and on some cards `spappeal_0101`, `spduet_0101` | `stylevoices`, raw CRI banks |
| Movies: 入手時 / 特訓1回目 / 特訓2回目 (`stylemovies`); `picture_ur_training_<series>_in/_loop.usm` for 354 cards (not exported yet) | `stylemovies`, raw USM |
| How to get: the gacha banners (already in `cards.json`), GP prize exchange (`gpprizeexchanges`), select tickets (`selectticketseries`) | those tables |
| Icons: `icon_skill_<SkillIcon>` (1,882), `icon_style_type_01–04`, `icon_mood_1–3`, `icon_charasymbol_<chara>` | iOS bundles |

Not in the dump, so left out: a release date (`cardseries.StartTime` is the placeholder 2022-12-31 15:00 on 531 of
551 series; the page says when the card was first in a gacha instead), stats between the stage tops (the game's
growth curve isn't traced yet; the page shows each stage's top), what 26 DR cards were given for.

The game's own detail screen (`CardDetailPanel`, dump.cs 355909) shows: the art, rarity label, member symbol and
name, card name, the limit-break gauge, style icon and text, the good-mood label, the four stats and BP, then the
skills, with a switch between School Idol Stage and Rhythm game (`StatusViewSwitch.View`). Its card list filters on
rarity, style, mood, skill AP (1–7, 8+) and limited type (`FilterList*`), and sorts on time, rarity, level, limit
break, skill levels, the four stats, training and AP (`CardSortModel.SortType`).

## The design (proposed)

Mockups (local): `~/.cache/hasu-web-reader/card-viewer/shots/mock-card-390.png`, `mock-card-1280.png`.

**Card page**, `cards.html?c=<series>` (the address the popup already uses, so old links keep working), a page of its
own rather than a popup:
- Header: back to the list, the name, its place in the list (48 / 549) and prev / next through the list as filtered
  (arrow keys; a swipe on the art on a phone).
- The art, full width on a phone, with 特訓前 / 特訓後 over it and a button for a full-screen, zoomable view. Under it a
  row of thumbnails: イラスト, ホーム (before / after), 獲得演出, 特訓演出.
- Rarity, name, member(s) with their symbols, style, mood, limited type.
- ステータス: the four stats at the top of each training stage (特訓前, 1–4回), with the stage's level.
- スキル: School Idol Stage / Rhythm game, as the game switches them; one skill-level slider (1–14) for both; icon,
  name, AP and the text with the game's `$…$` numbers highlighted.
- ボイス: each line with a play button.
- 入手: first in a gacha (date), the banners that featured it and had it in their pool (links into the gacha), GP
  prize exchange, select tickets; pulled in this browser's gacha.
- The member's other cards, then prev / next again at the bottom.
- On a wide screen: the art and its thumbnails in a column on the left that stays put, the facts on the right.

**Browse page**, `cards.html`: the grid stays (by member or flat), with the game's own filters added (style, mood,
skill AP, source: gacha / GP prize / other) beside member, rarity, limited and pulled; a sort (first gacha date,
rarity, each stat, AP); a before / after toggle for the whole grid; search over card and skill names. All of it in the
address, so a shared link opens the same list and prev / next steps through it.

**The gacha's popup** stays a popup (a result stays behind it), with a link to the full page.

**Data**: `scripts/build_gacha_catalog.py` writes a per-card file (`public/data/cards/<series>.json`: stages, stats,
skills at every level, voices, sources), so `cards.json` stays small for the list; the list's filter fields (style,
mood, AP) go into `cards.json`.

## Open questions

See the PR / the session's report: which exports to make and upload, stats at every level, English skill text, and
link previews per card.
