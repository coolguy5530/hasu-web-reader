# The gacha simulator (#156)

`gacha.html`: pull on any banner the game ran, at its own odds, with its own screens. Built in the beta lane
(`docs/beta.md`); its release to the site, with the card view (`cards.html`), is PR #265 (2026-12-21, waiting on the
user's go). The collection (`collection.html`) and the calendar stay beta only (built with `VITE_BETA=1` only; the menu's
コレクション opens the card view on the site), and so do limit breaks (解放, #381, docs/card-viewer.md "Limit breaks"). Decided with the user on 2026-12-18: the full pull
animation in the first beta version, the banner top videos and UR card-get movies transcoded and uploaded, and a SIsCa
tally, exchange points, pull history and a collection kept per device (the collection page, collection.html: docs/card-viewer.md "The collection").

## The data

| What | Where it comes from |
| --- | --- |
| Rates | `data-inspect/mega-metadata/gacha_details.zip` (MEGA `Metadata/gacha_details.zip`, jayjayli's dump): 215 JSONs, the game's `/v1/webview/gacha/get_detail` answer (`GetGachaDetailResponse`, 5.1.0 dump.cs 122636). `rates` is the card slots of one purchase: `{min 1, max 9}` and `{min 10, max 10}` on every banner. Each slot has `rarities`, `cards` (`rarity`, `name`, `description` = the member, `pickup`, `limited`, `odds`) and `items` (the gift bonus). Odds are in 1/10,000,000; every slot's cards add up to exactly that (the build checks). |
| Dates, order, featured cards | masterdata `gachaseries.tsv` (`GachaSeriesRecord`, dump.cs 414442), same 215 ids. `StartTime`/`EndTime` are UTC (the Izumi birthday banner 1050323 opens 2025-11-30 15:00 = 00:00 JST). 1040401 and 1040402 have 2035-12-30 placeholders (the list sorts them after the banner before them by id and says their dates are unknown); 19 never closed (end 2035). `PickUpCardSeriesId_1..6` are the featured cards, in the game's order; the rates' `pickup` flag marks every rate-up card, SRs included. |
| Prices | `giftbonusgachas.tsv` (174 banners; `GiftBonusGachasRecord` 414979) and `giftlessgachas.tsv` (33; 415204): `SingleGachaPrice` 200, `ConsectiveGachaPrice` 2000 for `ConsectiveGachaTimes` 10, the paid-SIsCa-only button (`PaidSIsCaOnlyGachaPrice` 50 for 1 card, `LimitedPaidGachaCount` 1, `LimitedPaidGachaResetType` 1: once a day; the notices say it resets at 04:00). The Welcome and PREMIUM banners have only a paid 10-pull (1000 / 3000), `LimitedPaidGachaResetType` 0: once ever. `ticketonlygachas.tsv` (8; 433115): `GachaTicketId`, `TicketNum`, `ConsectiveGachaTimes`. Whether a button is enabled also came from the server (`GachaSeries.IsSingleEnable`, `IsConsectiveEnable`, 119674), which no dump has: the simulator shows a button wherever the price table has a price. |
| Cards | `carddatas.tsv` (`CardDatasRecord` 405672), `cardseries.tsv` (`LimitedType`: `CardSeriesMaster.eLimitedType` 397379), `cardrarities.tsv` (3 R, 4 SR, 5 UR, 7 LR, 8 DR, 9 BR, 93–99 mR/mSR/mUR/mBR). The rates name cards, not ids: matched on (card name, member, rarity) with all whitespace removed, since the masterdata writes 「夕霧\xa0綴理」 or 「乙宗梢」 where the rates write 「夕霧 綴理」. All 432 match exactly one card series. A duo or trio card (characters 1020, 1030, 1044, 1053) names its members 「A＆B」; its members come from the character's `CharactersRecord.ContainedCharacters` (`characters.tsv` index 21, counting from 0: "1021,1022,1023"). 1053's, 1054 Maika and 1055 Aoi (the 106th term), have no card of their own, so their names are `characters.tsv`'s NameLast and NameFirst (B.G.P. 撮影係 1953401, #477). |
| Exchange | `exchangepointrate.tsv` (`ExchangePointRateRecord` 413658): per `ExchangePointId` (= `gachaseries.GachaExchangePointId`; banners can share one) the cards (`ExchangeItemType` 2, a carddatas id) at 300 or 600 points. 1 point per card drawn, duplicates included (the notices' `guaranteeMessages`). `ExchangePointNoticeNum` is the total that brings up the "reached" popup. In the game leftover points turned into petal coins at the end; the simulator has no clock, so they stay. |
| Pull-count prizes | `gachaprizes.tsv` (`GachaPrizesRecord` 414371: Id, GachaSeriesId, GachaPlayCount, OrderId; 40 rows) and `gachaprizedatas.tsv` (`GachaPrizeDatasRecord` 414270: Id, GachaPrizeId, ItemType, ItemId, ItemNum, OrderId; 106 rows), on the two banners whose `GachaSeriesRecord.IsGachaPrize` (0xA4, the last column) is 1: 1050318 (2.5th ANNIVERSARY COLLECTION PREMIUM, 2025-11-20 – 12-07 JST: ユメノチケット ×10 every 10 pulls to 300, ×60 at each 50) and 1050408 (2025 STANDARD COLLECTION MEGA with Prize!, 2025-12-10 – 2026-01-05: スタイルPt. ×1,000,000 at 10, then 証, 技能書, the four tiers of ピース, チャーム and at 100 an URセレクトチケット (通常/GP PRIZEのみ)); items by `items.tsv` (name, `Rarity` for the frame). "Pull-count prizes" below |
| Duplicates | `petalcoinexchangerate.tsv` (R 1, SR 3, UR/BR/LR 20, mR 1, mSR 3, mUR/mBR 20 petal coins) and `limitbreakmaterialrate.tsv` (解放Pt. per card series: R 5, SR 10, UR 60, PARTY! and collab URs 100, BR 50), capped at the notices' 9,999 解放Pt. per card and 999,999,999 coins. A new card gives neither. Only 1050317 (2.5th ANNIVERSARY PRIME SELECTION) adds 解放Pt.×300 to its guaranteed 10th card, new or not; only its notice says so (`bonusLimitBreak`, parsed from it). |

`scripts/build_gacha_catalog.py` writes `public/data/gacha_index.json` (the banners and the card table, 143 KB) and
`public/data/gacha/<id>.json` (a banner's slots as `[card series, odds, pickup]`, gift bonus odds, notice, exchange
list and, on the two prize banners, `prizes` as `[prize id, count, [[item id, quantity, rarity, name], …]]`). Banner kinds for the list's filter come from the data that names them: the featured cards'
`LimitedType`, the price table, whether the 10th slot is a single rarity at 10,000,000, and "STANDARD" in the title.
(`GachaType` takes the values 1, 2, 6, 8, 92 and 93, which the dump doesn't name; `FilterType` is 1 on all 215.)

## Drawing

`src/gacha/rng.ts`: a single pull is slot 1; a 10-pull draws slots 1–10, each from the tier whose `min`–`max` holds
it. A card is an integer in [0, 10⁷) from `crypto.getRandomValues` (rejection sampling, no modulo bias) walked through
the slot's cumulative odds; on a gift bonus gacha each card also draws one gift from `items`. The 5.1.0 pull animation
shows every card at its own rarity: `GetCardAnimationSceneController.GetRandomAnimRarity` (RVA 0x4BE1F14, a "show a UR as
an SR, then rank it up" roll) has no caller, and the pack timeline jumps over its Upgrade section. `src/gacha/rng.test.mjs`
(CI) checks the draws against the odds (chi-square over 10⁶ draws per slot of seven banners), the slot tiers, the
rarity groups the animation plays and the duplicate rules.

## Saved on the device

`src/gacha/state.ts`, localStorage `gacha:v1`: SIsCa spent (and the paid-only share), tickets used, the cards you have
(the first pull's time: NEW), petal coins, 解放Pt. per card, exchange points per `ExchangePointId`, exchanged cards,
the cards drawn on each prize banner and the prizes received (2026-12-20), the 解放Pt. each card has had from the
petal coin exchange (`petalLb`, 2026-12-21), each card's limit breaks (`lbLv`, 2026-12-25, docs/card-viewer.md
"Limit breaks"), and the last 1,000 pulls (the game's history was on its server). `storageWorks()` tells whether the
browser keeps it at all; where it doesn't, the save lasts as long as the gacha page and the collection opens over it.

## The screen

Asked for on 2026-12-18 after a first, list-page version (rejected as "vibe coded and boring"): laid out like
Project SEKAI's gacha screen (`ScreenLayerGachaSelect` in its 7.2.0 client, `~/.cache/sekai-re`: a
`UIPartsLeftTabListController` of banner logos down the left over the selected gacha's `GachaAppealContentPlayer`,
which fills the screen; `backgroundClickAreaLeft/Right` switch gachas). `src/gacha/GachaPage.tsx`:

- **The strip** (the site's: the game only showed the banners on at the time, in its top screen's carousel): every
  banner's `image_gacha_banner_<id>`, translucent down the left, a divider at each school year (期, April to March,
  Japan time), newest or oldest first; search (titles, featured card names, member names in Japanese and English), the
  member row (featured on the banner) and the archive list's filter popup (`src/components/GamePopup.tsx`: kind,
  limited type, top rarity, a guaranteed 10th card, per member featured / anywhere in the pool). It folds away to show
  the whole picture. Sort, filters, search and the banner on screen are in the address
  (`?g=<id>&q=&m=&pool=&kind=&lt=&top=&g10=&sort=asc`; `src/gacha/listState.ts`).
  Above the list, apart from its search, filters and order, **This day** (2026-12-22, the user): the gachas the home
  menu's gacha button showed at this moment in each earlier year (below; `src/gacha/onThisDay.ts`), under one 今日 / Today
  heading, each with a red pill naming its year ("2025年の今日" / "On this day in 2025", the user, 2026-12-22) half over its
  top-right corner, in the home menu badge's #ff7433 → #fe5055 and Poppins Medium as the front page's MENU draws its "On
  this day" badge (drawn: the game's red text badges, `ui_common_new_batch`, have their word baked in; its type shrinks to
  8 px on a narrow strip's banner); on a phone the list button
  carries the game's red dot (`ui_common_badgeicone`), with no room for words. `gacha.html?today=1`, the front page's Gacha link, puts the latest of them on screen
  and holds the list at that section (a wide screen's strip opened for that visit, the saved choice untouched) until a
  banner is picked or the list's search, filters or order change. The parameter leaves the address at once, so a reload
  opens the page as usual.
- **The banner** is the game's top screen (`GachaTopUI`): behind, its movie (`picture_gacha_top_<id>`, the featured
  cards' art in turn, each with the member's name plate; looped and muted) or still. On a wider screen (aspect 4:5
  and up) it's the game's portrait frame (1440 × 2020, the screen's
  height) right of the strip, over its own picture blurred, and where there's room (300 px beside the frame) an info
  panel follows it: the banner, the featured cards in their `image_card_middle_vertical` art (what the game's top and
  pickup screens show of them), the name, period and buttons. (The first wide layout left the sides black: "looks
  pretty bad on desktop due to all the empty space", 2026-12-18.) Previous / next (`_buttonPrevBanner` / `_buttonNextBanner`, here over the strip's
  order; arrow keys too), rates, history, exchange with the points, and the select buttons at the banner's prices.
- **The game's parts** (`src/gacha/GameTop.tsx`, `GameResult.tsx`), drawn with its own sprites
  (`scripts/export_gacha_ui.py`: the gacha scene's sprites from the APK's `data.unity3d`, lossless WebP, their 9-slice
  borders in `gacha/ui/ui.json`) at the rects of the prefab trees (`GachaTopUI`, `GachaResultNewUI`,
  `GachaCardResultCell`, dumped 2026-12-18 into `.inspect-tmp/gacha156/phase0/prefab_trees/`), in the game's canvas
  units (1080 × 1920; the gacha canvas scales by height). A button's label is laid out from its prefab's RectTransform, not nudged by
  eye (`TPopup.tsx` `stretchedInsets` turns a stretched rect's pos / size into insets; checked 2026-12-21 against the
  dumped trees, the glyph box measured against the button at 320, 390 and 1440 wide). Most labels fill their button
  (anchors 0–1, pos and size 0) with Text MiddleCenter (4) or TMP Center / Middle (2 / 512), and every button sprite's
  opaque face is centred in its rect, so they sit on the centre. The prefabs' own offsets: ガチャ履歴 / 説明
  (`TextGachaHistory`, pos (0, 1), size (0, −2)) and ポイントで引き換える / プライズ (`TextExchangeByPoint`, pos (0, 1), size
  (0, 2)) 1 unit higher; the ticket shop's 選択 (`ExchangeSelecTicketScrollCell` TextTemp, pos (2.5, 0), size (−5, 0)) 2.5
  right; the exchange list's 詳細 / 引き換え (size (0, −11.68)) shorter but still centred. Not centred at all: the select
  buttons' prices (`TextCountOn`, MiddleRight, its right edge 70 right of the pill's centre; on the paid-only design
  button MiddleLeft, 76 wide ending 10 from the pill's right, best fit up to 30), 有償 (`TextCommentOn`, MiddleLeft, 2
  up) and the shop list's names (`TxtShopName`, MiddleLeft at 40). The select buttons (`GachaSelectButton` 290 × 320: the
  280 × 280 sphere or money-card base, the pack picture, the 「1回引く!」 title sprite, the price pill) with their pops
  (`PopId` in the price tables: 101 「毎日4時にリセット」, 201 「SR以上1枚確定」, 301 「UR1枚確定」), the paid-only
  banners' own button picture (`LimitedPaidButtonDesignType`: `image_limited_paid_gacha_button_00n`), ガチャ詳細 /
  ガチャ履歴, the time pill (「{start} 〜 {end}」 and 「まで」, local time, since 2026-12-20: `GachaTopUI.SetGachaTimeText`), the points row. The result: the cards in two staggered rows of five (or one at (0, 155)), each its
  middle-vertical art in its rarity frame (`image_card_frame_small_<rarity>_<style>`: carddatas `Style`, column 8,
  picks it, as BR has only frames 02/04 and styles 2/4), NEW, the 解放Pt. and coin strips, the points before → after,
  次へ to the gift bonus, and OK / もう1回引く. The gift bonus (2026-12-19) is the game's: one icon per card where its card was (GroupGachaBonusItemMultiple, 180-unit cells, x −390 … 390, y +300 / −100; a single pull's 188 cell at the centre), each the item's `icon_item_<id>` inset 6.25 % in its rarity's `icon_itemframe_item_<r>`, its rank's `ui_gacha_icon_giftbonus_<1–6>` badge (1等–6等) over the top edge and its ×N in the sliced `ui_itemlist_base_blue` pill (GachaGiftBonusIcon.Initialize 0x4BBF68C). The items are `items.tsv` rows matched by name (47); the rank comes from the rates. The icons are read by name from the newer of the dump's two `item` atlases (the bundle index keeps the older). The screen comes
  and goes with the game's own animations (below, "The result's animations").
- **On a phone** (narrower than 4:5; `src/gacha/PhoneTop.tsx`) it's the game's own top screen, as asked on
  2026-12-18 after the strip over the full-screen banner "looks terrible" there. In canvas units, scaled by height:
  the header (`title_bg` sliced, home, 「ガチャ」, the SIsCa pill, then the list and menu buttons), the time pill
  (shrunk to fit beside ガチャ詳細 / ガチャ履歴 at top 130, right 30 on a narrow screen), the 1440 × 2020 background
  centred 70 lower, the select buttons at bottom 447, the points row (scaled down to fit a 320 px screen; with both rows, 1050318's
exchange and prizes, the game's 170 units centred at 375 ran 13 over the buttons and 6 over the carousel on a phone, so
since 2026-12-20 the pair is scaled into the gap between them, 6 clear of each), and the
  banner carousel (`GachaBannerCarouselView`) in its 280-high footer at bottom 16. The carousel follows the prefab:
  `cellInterval` 0.37, `scrollOffset` 0.5, a 0.3 s snap, and each cell (576 × 202) on `GachaBannerCell`'s clip at its
  place p across the view: scale 0.8 + 0.2·w, alpha 0.5 + 0.5·w with w = (1 − cos 2πp) / 2, anchored at x = p with
  pivot x = 1 − p, so it rides in from off the left edge to off the right. Dragged, tapped, or stepped with the
  arrows (`ui_gacha_main_swipe_left/right`). It shows the filtered banners in the list's order, not just those on at
  the time; where the game had its dots (`CommonCarouselIndicator`, one per banner on at the time), a scrubber over the whole list
  and an "N / total" count stand instead (2026-12-19: a window of dots over 215 banners didn't say where you were). The strip becomes a drawer from the list button (search, filters and sort included), and picking a banner
  closes it. A phone on its side gets the wide layout, the header scaled down with the frame.
- **A pull:** the confirm (`TPopupGachaJewelConfirm`, `src/gacha/GameConfirm.tsx`, since 2026-12-19 the game's white popup
  like the exchange's below: 「ガチャ確認」, the game's message with the jewel, カード引き換えPt. before → after the pull, and
  ガチャを引く; its 特定商取引法に基づく表示 link and the not-enough-SIsCa warning are left out), the draw, the result, and the reached popup when the points cross the
  next multiple of `ExchangePointNoticeNum` (`GachaResultNewUI.CheckExchangePointMax`, 0x4BC36C8), which leads to the
  exchange list (below). The rates were a web page in the game (`/explain/provided_gacha/{id}`),
  which no dump has: drawn from the same data, slot by slot, at the notices' 「小数点第3位以下を切り捨て」.

## The menu

The header's menu button (≡, the site's: the game's gacha header has none, its MENU is on the footer) opens
`src/gacha/GameMenu.tsx`, the game's MENU (asked for 2026-12-21: "more faithful to the game menu design"; it was a
dark list in the site's dialog). From the APK's data.unity3d, HeadFootCanvas: `HomeMenu` over `CommonFooter`:
- the footer bar (`ui_footer_bg`, sliced left/right 60, top 80) with 戻る (`ui_footer_returnbtn`, closes), the MENU
  button's two lines (`ui_footer_menubtn_line`) crossed into an X by `FooterMenuBtn_In` (closes) and ホーム
  (`ui_footer_homebtn`, the site's front page);
- above it `HomeMenuPanel` (964 wide, its bottom at `_panelHeight` 160) in `ui_homemenu_contentwindow_kado60` (sliced
  80; white at 30%, over the screen blurred and dimmed as the game's `HomeMenuBG` capture); the `GameWidget` band (882 ×
  218, white at 70%, radius 90: `ui_homemenu_gamewidget_kado60` is a disc with no middle to stretch, so it's drawn as
  the box it makes) holds the site's tallies (SIsCa spent, petal coins) where the game had its stamina;
- the `Icons` grid (`HomeMenuCommonIcons`): 168 × 168 white cells, radius 40, centres 238 apart (±119, ±357), rows 228
  apart from 84 down. The game's icons where the entry is the game's: コレクション (`ui_homemenu_collection` →
  `collection.html`, the cards you have, beta only) and ショップ (`ui_homemenu_shopicon` → the セレクトチケット交換所,
  which was in the game's shop). The site's own entries take the SubMenu cell's mini icons where one fits
  (`ui_homemenu_etcicon_mini` ガチャ履歴, `soundsettingicon_mini` サウンド, `settingicon_mini` UR以上確定, each with its
  ON / OFF), a label alone otherwise (English / 日本語, 記録をリセット); labels in the game's #65defc→#938aff gradient.
- The game's banners (スクールアイドルコネクト, 活動記録, ガチャ) and the entries the site doesn't have (ミッション,
  プレゼント, サークル, お知らせ, フレンド) are left out.
- It opens and closes as `HomeMenu.PlayOpenAnimation` / `PlayCloseAnimation` (from below at 20% × 80% and 10% opacity,
  up in 0.3 s OutQuart, the dimming 0.3 s OutCirc; out narrowing to 40% in 0.3 s InCubic; the home-game-menu branch's
  port), Escape through the shared stack.

The select-ticket exchange has an X (2026-12-21, asked for): the game's close disc (`ui_profile_btn_close`, 100 × 100,
drawn at 84) in its title bar's right end closes the whole exchange; the title bar's back arrow still steps back a
level.

## Petal coin exchange

The game's ペタルコイン交換所 (shops.tsv 3001, ShopType 4; asked for 2026-12-21), `src/gacha/GamePetalExchange.tsx` and
`src/gacha/petal.ts`: petal coins, which a copy of a card you have turns into (petalcoinexchangerate), buy that card's
解放Pt. (its limit-break material). From the 5.1.0 client:
- **What's listed.** `PetalExchangeGetList` (the server) sends `petal_coin_num` and, per member
  (`CharacterPetalExchangeInfo.CharacterId`), the player's cards (`LimitBreakExchangeInfo`: CardSeriesId, CardDatasId,
  TotalNum, LimitBreakTimes, ItemNum); a real account's response is in the MEGA dump's HTTP captures
  (`data-inspect/mega-metadata/captures/*.har`, 2026-06-22: 12 members, 22 cards, `item_num` the card's 解放Pt.). No
  purchase was captured. Here every card you have is listed, grouped by its member (CardDatasRecord.CharactersId), with
  the game's character icons (`CommonCharaIcon` at 120 units, `src/gacha/CharaIcon.tsx`; docs/card-viewer.md, "Member
  icons").
- **Price.** The n-th 解放Pt. a card has from the exchange costs the `petalexchangerates` row of its rarity whose
  ExchangeLimitLower ≤ n ≤ ExchangeLimitUpper (PetalExchangeRatesRecord: Id, Rarity, Price, Lower, Upper; every rarity:
  1 coin for the 1st–25th, 2 / 3 / 4 for the next 25s, 5 from the 101st; `PetalCoinExchangeInfo.GetNextCost`
  0x40D0D80), so a card's count (`TotalNum`, here `petalLb`) sets its next price; `GetCost` sums them for a count.
- **Room.** A card takes up to the 解放Pt. its last limit break still needs: its `cardlimitbreakmaterials` CostNum
  summed (`limitBreakTotalNum`, PetalCoinExchangeInfo's .ctor 0x40D2478; R 100, SR 200, UR / LR 400, BR 300; the catalog's
  `lbMax`), less the Pt. its limit breaks used (`haveLimitBreakCostNum`) and the Pt. it holds: `lbMax` less the costs
  of the save's `lbLv` breaks less its `lb` (`roomFor`; a card past it, from copies, has nothing to buy). Until the beta's
  limit breaks (2026-12-25) the room was `lbMax` less `lb`, as it still is on the site, which has none.
- **The confirm** (`TPopupPetalExchangeItemConfirm`, Init 0x4101C7C): the count starts at 1; + and MAX stop at the room
  and the coins, − and MIN at 1 (`decideButtonEnable` 0x4102978: + while held + count + used < total and the next Pt.'s
  price fits the coins; `SetExchangeCountMax` 0x4103014); 解放Pt.所持数, the coins before → after, the 単価 band and its
  help (`TPopupPetalExchangeCostHelp`: the rarity's tiers, `shop_type_petal_cost_description`), and at the room's end
  `shop_type_petal_limit_message` 「解放Lv.最大に必要なPt.数まで指定できます。」. OK is `PetalExchangeSetPurchase`
  (CardSeriesId, Num): here the coins go, the card gets the Pt. and its count goes up (`applyPetalExchange`).
- **Layout** from the prefabs (resources.assets; trees in `.inspect-tmp/gacha156/petal/trees/`): TPopupShopItemLayer's
  `PetalCoinShopView` (the members down the left, `PetalCoinExchangeLeftSectionCell` 120 × 120 with
  `ui_shop_frame_choice` on the chosen one; `PetalCoinExchangeItemScrollCell` 284 high: CardView with its 解放Pt. band
  `ui_shop_list_obi_blue_h38`, name, rarity · style · member, the 単価 band `ui_common_obi_pink_h50`, 交換
  `ui_common_btn_160x70_positive`, greyed when the room or the coins run out), the coins in the title bar
  (ShopHeaderView's `PetalCoinContents`, the coin `icon_item_3007001`), the shop's banner `image_shop_banner_3001`
  (the same linklike.store picture as 7001's).
- **The menu's ショップ** opens the shop scene's list (`ShopMenuScrollView` → `ShopMenuScrollCell`: the shop's name, its
  `image_shop_tab_<id>`), of the game's six (shops.tsv: SIsCaストア, ペタルコイン交換所, GP PRIZE交換所, アイテム交換所,
  セレクトチケット交換所, ステッカー交換所) the two the simulator has, in its order. The shop scene plays the home BGM
  (as the select-ticket exchange).

## The result's animations

Added 2026-12-20. GachaResultNewUI's `_animator` (controller `GachaResultAnime`, sharedassets4.assets) plays one state
per phase, by name (`GachaResultNewUI.SetPhase` 0x4BC32A0, names from its static constructor 0x4BC3CBC; the single
pull's states are the `OneShot…` ones):

| Phase (SetPhase) | State → clip | What moves |
| --- | --- | --- |
| 2 CardAnimation | `Result_In` → `GachaResult_In` (1.45 s; single `OneShotGachaResult_In`, 1.467 s) | each card slides in from (−1302, its row + 129), top left off the screen, all ten together on their own baked curves, in place by 0.583 s (the single group from (−1302, 649) to (0, 100)); the prize strips fade in 0.55–1.167 s and settle 15 units down 0.683–1.167 s; the points row fades in 0.55–1.167 s, its after value 1.167–1.45 s; 次へ fades in 1.167–1.45 s. OK / もう1回引く aren't animated: there from the start |
| 4 CardOutAnimation (次へ: `OnButtonNext` 0x4BC392C, after `CheckExchangePointMax`) | `Result_Out` → `GachaResult_Out` (0.667 s) | the cards slide off to x 1302; 次へ fades out |
| 5–6 (`OnStateExit` 0x4BC34F0 at Result_Out's end; `InitGiftBonusUI` 0x4BC233C) | `BonusItem_In` → `GachaBonus_In` (0.75 s; single 0.933 s) | each gift icon from 50 higher, scale 0.9 and alpha 0 into place over 0.333–0.75 s, its own timing (icon 5 has no scale curve: it doesn't grow); OK / もう1回引く rise from y −149.3 to 20 (single −861.7 to −400). The points row stays: `InitGiftBonusUI` leaves `groupExchangePoints` on |
| 7 GiftBonusOutAnimation (OK: `WaitEnd` 0x4BC53E4, then the top screen 800 ms later) | `BonusItem_Out` → `GachaBonus_Out` (0.5 s; single 0.6 s) | gifts and points fade out, the buttons drop away. もう1回引く (`OnButtonGacha` 0x4BC38F0) calls `OnGacha` at once, no exit |

`scripts/export_gacha_result_anim.py` reads the eight clips with `export_gacha_anim.py`'s AnimationClip decoder (largest
key error against the stored curves 0.0022 units) and keeps their positions, scales and alphas, constant ones too (a
constant curve holds its property for the whole state; nothing else in them moves but the icons' z scale), 134.5 KB as
`gacha/ui/result_anim.json`; `src/gacha/resultAnim.ts` plays them with the pull's Hermite evaluator (`evalCurve`). A
property the playing clip doesn't animate keeps the layout's value, so a finished `Result_In` holds cell 4 at x 372.3
(the clip's end; the prefab and `Result_Out`'s start have 366). The cards start once their art is in (the game has it
loaded before the screen), and the screen waits for the clips (loaded with the pull, `loadPull`; a failed load is
reported and the screen shows without them); 次へ takes a tap once Result_In is over (SetPhase 3, Next), and the reached
popup doesn't come up once OK has been tapped. With reduced motion each clip is at its end at
once and OK leaves without the 800 ms. Each part of the points row fades on its own curve, as Unity's per-Graphic alpha. The canvas column clips what's outside it, so on a wide screen the cards come in
from its edge as from the game's screen edge.

## The exchange

Redone on 2026-12-19 as the game's popups, after the first version (a generic dialog with one long list) "looks really
ugly". `src/gacha/GameExchange.tsx`, from the prefab trees (`TPopupGachaExchangeList`, `GachaExchangeListItem`,
`TPopupGachaExchangeConfirm`, `TPopupGachaExchangeReach`) and the 5.1.0 code, in canvas units fitted to the window
(`min(w / 1080, h / 1920)`), with the popups' own sprites (`ui_common_popup_l` / `_m`: white, the blue title band and
the shadow drawn in; `ui_common_base_gray` bodies, `ui_common_base_white` cells, `ui_common_obi_pink_h40` bands, the
140 × 80 buttons, `ui_common_mishoji_batch`, `ui_common_scroll`; `scripts/export_gacha_ui.py`). Their words are the
client's built-in texts: `TextManager`'s table is filled in its static constructor (0x419E1A8, 1,528 `Add(key, text)`
calls; `OverwriteFromMaster` is empty in 5.1.0), e.g. `gacha_popup_exchange_list_title` 「引き換え対象カード」.

- **Getting there:** the top screen's 「ポイントで引き換える」, or the reached popup's 「カード引き換えへ」
  (`OnGoTopToExchange`: back to the top screen, then the list).
- **The list** (1062 × 1722; `InitAsync` 0x4C00714): one 924 × 274 cell per card (`GachaExchangeListItem.Initialize`
  0x4BBEB0C): its art in its small frame, name (#73A1FF), rarity, style icon (`icon_style_type_0<n>`, the card
  viewer's `gacha/icon/style/`), member, 必要引き換えPt., 引き換え可能回数 (「あと{0}回」, or 「無制限」 when the server's
  `RemainingExchangeNum` is negative: `ExchangeLimit` is 0 on all 1,459 `exchangepointrate` rows), 未所持 when you don't
  have it (`!IsHaving`), 詳細, and 引き換え, live when your points cover the price (and there's one left), else the grey
  one. No sort in the client: the game lists them in the server's order (`GachaGetGuaranteePointList`), the simulator
  in the masterdata's. The popup doesn't show your points; the confirm does.
- **The confirm** (1062 × 1250; `Initialize` 0x4BFFC78): 「引き換えカード確認」, the card at 1.5×, 「引き換えPt.を消費して」 /
  the card's name and info / 「を引き換えますか？」 (one text with three blank lines the name and info sit in), and
  引き換えPt. before → after (`UserHaveNum`, `UserHaveNum − ExchangePrice`). It opens over the list (キャンセル goes back
  to it) and, unlike the list, without the open animation (its `popupAnimation` is empty).
- **After 引き換える** (`ExcuteExchange` → `ExchangeDirection` 0x4BCB538): the popups close, the game plays the card's
  reveal alone (`GetCardAnimationSceneController.PlayCardAnimation`, no pack) and then the result screen with
  `IsExchange` set, which hides もう1回引く and (the points having gone down) the points row: one card and OK, back to
  the top screen. The simulator does the same (`GachaAnimation`'s `cardOnly`).
- **詳細** opened the game's own full-screen card detail (`OnSelectExchangeItem` → `GachaExchangeCardDetailUI`: the card's
  detail screen plus ‹ › through the list (`_prevButton` / `_nextButton`) and its own 引き換え (`_exchangeButtonOn` /
  `_exchangeButtonOff`)). Here it opens the site's card viewer (art, movies, voices, the card's page) with those three
  added, the user's pick on 2026-12-19 over rebuilding the game's detail screen: ‹ › (and the arrow keys) step through
  the list, 引き換え (grey when the points don't cover it) opens the confirm, whose キャンセル goes back to the viewer.
- **The reached popup** (1062 × 862; `TPopupGachaExchangeReach.Initialize` 0x4C02508): 930 ms after the result's cards
  come in (after 次へ when there's a gift bonus), 「引き換えPt.が貯まりました。…(後からでも実行できます)」 and the points
  after the pull (`ExchangePointAfter`). Its locked twin `TPopupGachaExchangeMax` never shows: `ExchangePointLockFlag`
  is 0 on every banner.
- **Opening:** `PopupScaleAnimation` (0x45128E8): alpha 0 → 1 in 0.1 s, scale 0.2 → 1 in 0.2 s, DOTween ease 12
  (OutQuart); its fields' defaults are the constants its constructor loads from 0x1AFFE60.
- The cards carry the CardView's skill icon and AP cost, as the result's cells do (`CardCorner`). Left out: the
  FOT-RodinPro EB of the small buttons (Noto Sans JP Bold stands in).

## Pull-count prizes

Added on 2026-12-20 (`src/gacha/GamePrize.tsx`; the prefab trees `TPopupGachaPrizeList`, `GachaPrizeListItem` and
`TPopupGachaPrizeReceivedDialog` dumped into `.inspect-tmp/gacha156/prizes/`, with `phase0/tools/tree.py`). Two banners have
them, both ticket-only 10-pulls (the notices: 「本ガチャを引いた累計回数に応じて、ガチャ表示画面よりプライズを獲得できます」).

- **The count** is the server's `GachaSeries.UserSeriesExecCount` for that banner (dump.cs 119685), which
  `GachaTopUI.UpdatePrizePoint` (0x4BD9ADC) writes into GachaPrizePoints' 「引いた回数」 when the banner's
  `IsGachaPrize` is set. The server's counting isn't in the dump. The simulator counts cards drawn (a 10-pull adds 10):
  the game calls a 10-pull 「10回引く」, and the prizes come every 10 on banners that sell only 10-pulls. Exchanged
  cards don't count.
- **The row:** PointsRoot stacks GroupGuaranteePoints (1050318 has an exchange too) over GachaPrizePoints, 30 between
  the 48-high bars: 「引いた回数」, the count, and 「プライズ」 on the same button sprite as the exchange's, with a
  CircleBadge (`ui_common_badgeicone`, 32 × 32, 11 in from the button's top right) while a prize can be received:
  `UpdatePrizeBadge` (0x4BDAF60) looks for one of the banner's prizes with `GachaPlayCount` ≤ the count that isn't in
  `ReceivedGachaPrizeList`. With both rows (1050318) PointsRoot, centred 375 up, reaches from 290 to 460: over the
  select buttons' bottom (447) and the carousel's top (296) by a few units, as the game's own rects put it. プライズ is
  greyed until the banner's detail (with its prizes) has loaded.
- **The list** (`TPopupGachaPrizeList`, 1062 × 1722; `InitAsync` 0x4C05324): 「プライズ一覧」, the banner's prizes by
  `OrderId` (the received ones too), each a `GachaPrizeListItem` (`Initialize` 0x4BC066C): 「{0}回」 (`gacha_prize_text`,
  #73A1FF), the items in a 4-wide grid of 120 cells (each a CommonItemIcon with the Small label: ×N in a 32-high pill) and
  the button (`UpdateButtonState` 0x4BC0EA4): received, no button image and 「受取済み」 in #FF4D56; reached, 「受取」 on
  `ui_common_btn_140x80_positive`; not yet, the grey one, not pressable. The item is as tall as its grid (100 + 120 a
  row) and the three parts sit at 0, 146.6 and 747.4 across its 924 (the HorizontalLayoutGroup spreads the spare 80).
- **Receiving** (`ReceiveItem` → `GachaSetPrizeReceive`, then `TPopupGachaPrizeReceivedDialog`, 1062 × 1200,
  `InitAsync` 0x4C068D4): 「プレゼント受取」, 「以下のプレゼントを受け取りました。」, the items listed with their icons and
  「{name}   (×{n})」 (`GachaPrizeReceivedScrollCell.UpdateContent` 0x4BC1CB8) on `ui_common_popup_gray_obi`, and OK
  back to the list. The simulator keeps the items as held items (`GachaSave.items`; since the select tickets, 2026-12-20,
  1050408's 100-pull URセレクトチケット can be used in the セレクトチケット交換所); the dialog's 「所持上限のため…」
  line never comes up. The notices let prizes be received only while the banner ran; here, as the points, they stay.
- **Assets:** the 77 prize items' icons (`gacha/item/<id>.webp`, 256 px, 0.76 MB; `export_gacha_art.py --set gift`,
  which now also looks past the newer item atlas for the growth items and tickets) and the two sprites above
  (`gacha/ui/`).

## Select tickets

Added 2026-12-20 (`src/gacha/GameSelectTicket.tsx`, the menu's セレクトチケット交換所). A select ticket is an item
(`ItemsRecord`, 3003001–3003053) that buys one card of its list.

**The data** (`scripts/build_gacha_catalog.py` `select_tickets` → `public/data/gacha_select_tickets.json`, 23 KB,
loaded when the menu, the history or the exchange opens): 53 tickets (`SelectTicketSeriesRecord`: Id,
ExchangeTicketName, Description, ExchangeTicketId = the item, OrderId, PickUpCardSeriesId_1..6, BgType, StartTime,
EndTime, IsVisibleEndTime; dump.cs 429680) and 1,947 choices (`SelectTicketExchangeRateRecord`: ExchangeItemType 2 (a
card) and quantity 1 on every row, the card a carddatas id), 2 to 431 cards a ticket. 87 of their 445 cards were never
in a gacha (83 GP PRIZE cards, 4 others); they join `gacha_index.json`'s card table (432 → 519), so the exporters cover
them: their skill icons and their gacha voices (`export_gacha_sound.py`, as every card's: their banks hold the
`_gacha_0001` / `_0002` cues, VO_system, so the BGM ducks to ×0.7), which their card pages then use too.

**How the game gave them out**, where its masterdata says (the reward tables whose RewardType 3 item is a ticket):
login bonuses (2 tickets), event missions (3), grade rewards (4), rhythm-game class missions (5), chapter points (1:
the 103-105 Trilogy ticket, 10,000 points in each of three chapters), the item exchange (5: クリスタルティア ×200, the
Edel Note membership ticket ×1) and one gacha's pull-count prize (`gachaprizedatas` 105040801001: 100 pulls on 1050408
give 3003028). 35 of the 53 aren't in any table: the anniversary gifts, the memberships and the shop's packs came from
the server, which no dump has. The simulator has no logins, missions or shop, so the exchange's ticket list (below)
hands out any ticket itself: a small 受け取る in each row while you hold none of it (one a tap; the user's call,
2026-12-20, in place of a separate site dialog), and one line in the row says where the data has it come from (or
「配布元はデータにありません」 for the 35). A pull-count prize that gives a ticket adds it to the same held items (`GachaSave.items`, by item id); a save
that received 1050408's 100-pull prize before then gets its ticket once the ticket data loads (`prizeItems`).

**Where they were used:** the shop's セレクトチケット交換所 (shop 7001, `ShopType` 8). The gacha screen listed a ticket
too (`GachaInfoData.InfoType` 1, `image_selectticket_banner_<id>` / `_top_<id>`, `GachaTopUI.SetGachaInfoUI` 0x4BDB428
hiding 詳細 / 履歴 and showing 説明), but its one button (`GroupSelectGachaSalesPeriodButtons`, while the server said
`IsSaleSelectTicket`) went to the shop (`OnButtonBuySelectTicket` 0x4BDC41C → `SceneChanger.ChangeScene(18)`), and its
own card list (`TPopupGachaSelectTicketList`) is only reopened coming back from a card's detail
(`OnBackSelectTicketExchangeDetail`): no 5.1.0 code opens it first. The simulator uses the shop's screens, laid out from
their prefabs (`resources.assets`; trees and tables in `.inspect-tmp/gacha156/select/trees/`) with their sprites:
- **The ticket list** (`TPopupShopItemLayer`'s `ExchangeSelectTicketScrollView`): the title bar 「セレクトチケット交換所」,
  the shop's banner (`ShopsRecord.GetShopBannerImageAddress`: `image_shop_banner_7001`, which in the final data, like
  every exchange shop's, is a plain "linklike.store" picture), the #73A1FF band 「使用したいセレクトチケットを選択して
  ください。」, then a row per ticket (`ExchangeSelecTicketScrollCell.UpdateContent` 0x40C2694: 1024 × 267, the item's
  icon in its frame, the name in #73A1FF, 所持数 on `ui_common_base_gray`, 選択 on `ui_common_btn_160x70_positive`; cells
  263 apart, cellSize 267 and spacing −4). The game listed only the tickets you held (and 「使用可能なセレクトチケットが
  ありません。」 with none); the simulator lists all 53, each row 40 taller for its source line, with 受け取る (the
  exchange's 140 × 80 button) beside 所持数 and 選択 greyed while you hold none. The time left (`DayLeftFormat`: 「あと{0}日」 on `ui_common_obi_pink_h32`) shows only where
  `IsVisibleEndTime` is 1 (ticket 1020001, ended 2024-03-31): there's no clock here, so it's left out.
- **The cards** (`TPopupShopSelectCardLayer`, `InitAsync` 0x410E250): the ticket's name in the band and a 1024 × 307
  row per card (`CardExchangeScrollCell.UpdateContent` 0x40C1638: CardView with its corner, name, rarity · style ·
  member, 詳細, 引き換え, 未所持), 303 apart. 詳細 opened `TPopupGpExchangeCardDetailUI`; here the card viewer with ‹ ›
  through the list and 引き換え, as the point exchange does.
- **The confirm** (`TPopupGpExchangeConfirm`, shared with GP PRIZE; `InitAsync` 0x40F65A0): 「セレクトチケット使用確認」,
  the card (204 × 280), 「セレクトチケットを消費して」 (`shop_select_ticket_exchange_confirm_text` with
  `shop_select_ticket_item_name`), its name and rarity row, 「を引き替えますか？」 (the prefab's own 替), the ticket's
  icon and count before → after, and for a card you have 「※所持済みカードのため、解放 Pt. {0}pt に変換されます。」 with its
  `limitbreakmaterialrate` value: a copy gives its 解放Pt. and no petal coins.
- **After 引き換える** (`CardExchangAsync`: `GachaSetSelectTicketExchange`, then `PlayCardAnimation` with the card's
  style movie BGM, which no `stylemovies` row overrides, so the default; then `ClosePopups` closes the confirm and the
  card list): the card's reveal alone (`GachaAnimation`'s `cardOnly`), then back to the ticket list. The history keeps
  it as the ticket's.
- Texts are the client's (`TextManager..cctor`; all 1,529 `Add(key, text)` pairs resolved by
  `.inspect-tmp/gacha156/select/texts.py`). Left out: the time left (no clock here).

**On the gacha screen** (#299, 2026-12-21). `GachaSceneController.SetGachaInfoList` (0x4BC5C4C) turns each
`SelectTicketSeries` the server sent (`SelectTicketSeriesId`, `UserExchangeTicketNum`, `IsSaleSelectTicket`; dump.cs
159771) into a `GachaInfoData` of `InfoType` 1 beside the gachas, sorted by `OrderId` with a gacha before a ticket at
the same `OrderId` (the comparison 0x4BCC380); `InitGachaBannerCarouselView` (0x4BD9B4C) shows each entry while the time
is between its `StartTime` and `EndTime`, a ticket with `image_selectticket_banner_<id:D7>`. For a ticket,
`SetGachaInfoUI` (0x4BDB428) hides ガチャ詳細, ガチャ履歴, 特定商取引法, カード詳細, the points and the prize row, shows 説明
(`ButtonGachaDescription`, 216 × 72 at (−30, −30) from the top right), and the background is
`picture_selectticket_top_<id:D7>.usm` where `BgType` is 0 (one ticket, 4030013) or `image_selectticket_top_<id:D7>`
(the other 52); `SetGachaTimeText` (0x4BDA2B4) returns at once for `InfoType` 1, so no time; `SetGachaButton`
(0x4BDB724) hides the pull buttons and, while `IsSaleSelectTicket`, shows `GroupSelectGachaSalesPeriodButtons`: one
290 × 320 `GachaSelectButtonShop` (`ui_gacha_main_money_card_base` and its title `ui_gacha_main_money_text04`,
「セレクトチケットを購入」), which went to the shop (`OnButtonBuySelectTicket` → `ChangeScene(18)`). 説明 opened a web page
(`OnButtonDescription`: `TPopupWebView` on `GameDefine.URL_GACHA_DESCRIPTION`). The simulator
(`build_gacha_catalog.py` `ticket_entries` → `gacha_index.json` `tickets`; `catalog.ts` `ticketBanner`;
`GameTicketEntry.tsx`): which tickets the server sent, and `IsSaleSelectTicket`, aren't in the dump, so all 53 are in
the list at their masterdata dates (sorted by date like the gachas, the strip's own order; an end past 2035 counts as
none), the filter's kind 「セレクトチケット」 picks them, and the shop button always shows and opens the exchange (where
受け取る hands the ticket out) rather than a shop; 説明 shows the ticket's masterdata `Description` (a line or two, at
most 67 characters; its `\n` a line break) in the game's white popup, as the rates are drawn from the data. A ticket's entry has no page of its
own (the share pages are the gachas'): its address is `gacha.html?g=<id>`.

**The exchange's sound and footer.** The shop (scene 18) isn't one of `BgmPlayManager.PlaySceneChange`'s (0x4CA423C)
keep or Grand Prix scenes, so it plays `PlayHome`: `GameDefine.GetHomeBGM` (0x3F1B230) takes the `homebgms` row whose
period holds the time (24 rows to 2029, four seasons; where a season's row starts at 15:00 UTC and the one before it
ends at 20:59:59 the first in the table's order wins, as LINQ's FirstOrDefault takes it: 3010011/12 spring, 21/22 summer, 31/32 autumn, 41/42 winter) and
its daytime cue from 06:00 to 17:59 local time, else its nighttime one (`bgm_home_<id:D7>`; `HomeBgmsRecord`). The
exchange plays the same (`catalog.ts` `homeBgmNow` on `gacha_index.json`'s `homeBgm`; the eight cues exported by
`export_gacha_sound.py` at their sheets' AcbVolume 0.25 with their loops). Its footer: the shop's `FooterBanner` is a
`ShopMenuBannerCell` (1600 × 200) that `TPopupShopItemLayer.SetShopFooterBannerImage` (0x4108538) fills from
`shopbanners` rows of the shop's id in their period; shop 7001 has none (the table's four rows are shops 1001 and 4001),
so the game hid it, and so does the simulator.

## Art

`scripts/export_gacha_art.py` → `gacha/` in the bucket's layout: `banner/<id>.webp` (`image_gacha_banner_<id>`,
480 × 168, its frame drawn in; 1.9 MB for 215), `top/<id>.webp` (`image_gacha_top_<id>`, 1440 × 2020, the 64
banners with `BgType` 1; 17.6 MB) and `card/<series>.webp` (`image_card_middle_vertical_<card id>`, 512 × 704, all 432
cards in the rates, 24.9 MB). The card id is the series' first card (catalog `c`): most series start at evolution 0
(series × 10), but 34 (BR, LR and a few URs, e.g. 1021901 → 10219011) start at 1 and have no art at 0.
`card/<series>_after.webp` (`--set card-after`, 2026-12-19) is the same for the series' last card, after training: the
card list, the card page's strip and the viewer's thumbnail show it, as the game's list shows a card at its training
stage (and the corner's AP is the last stage's); the result, the top screen and the exchange keep the untrained art,
which is what a pull gives. 549, 48 MB, uploaded 2026-12-19. A few are the game's own sideways crops of a landscape art (1011501).

**Sheets for the result's small sprites** (2026-12-20, fewer requests a pull): the CardView corner's AP digits come
from each mood's whole TMP sprite sheet, as the game keeps them (`skill/ap_<mood>.webp`, 480 × 48: digit d at x = 48 d,
checked against `spriteasset_card_view_num_card_ap_<mood>`'s glyph table; `export_gacha_art.py --set apsheet`), and the
gift bonus's four rarity frames and six rank badges from one sheet (`item/gift_sheet.webp`, 1036 × 364, frames 256 × 256
along the top, badges 140 × 104 under them, 4 px of clear between cells; `--set giftsheet`); `src/gacha/sheets.ts` draws each as a CSS background at
its place. The single files (`skill/ap_<mood>_<d>.webp`, `item/frame_<r>.webp`, `item/grade_<g>.webp`) stay for pages
that haven't updated and the select tickets' list. The same seeded 10-pull on banner 1050401 (dev server, 390 × 844,
PR #345): 220 requests and 8.08 MB before, 195 and 7.94 MB after; the result's small files 15 → 4 (the sheets weigh 85 KB
against the singles' 62 KB, as they hold every digit, frame and badge), and one full art fewer for its one movie card.

**Escape** (the game's Back) goes through one stack for every gacha popup and screen (`src/gacha/escape.ts`,
2026-12-20; three ways before): a press closes only the most recently opened popup, the card viewer over a list or a
result included, and the page's own "close the dialog" is a base entry below every popup; a dialog outside the app's
root (the beta's feedback form) keeps its own Escape.

## Shared links

Asked for on 2026-12-19 ("the gacha banner image and some gacha details will show in discord embed, maybe the headline
card names + character name", for the beta and the live site). Chat apps' crawlers read a page's tags without running
it, so each banner has a page of its own, `gacha/<id>.html`: the build (`vite.config.ts`, `sharePages`) writes one per
banner, the built `gacha.html` with the banner's title as its title, its period (Japan time) and featured cards as
the description (`src/gacha/share.ts`: one line per card name, as the card pages write a card, `UR 百生吟子・日野下花帆
「乙女詞華集」`, the members of a pair of same-named cards together), `twitter:card` `summary_large_image` and its
picture as `og:image`. On the Pages build (base `/hasu-web-reader/`) they also get `og:url` and a canonical link; the
beta's build goes without (`VITE_SITE_ORIGIN` sets one). The page reads the banner from the path as well as `?g=`, and
writes the banner on screen as the path (`gacha/<id>.html?q=…`), so a copied address shows the banner it was copied on;
`gacha.html?g=<id>` links keep working (the front page's banner links go to the share paths). The dev server answers
`gacha/<id>.html` with `gacha.html`.

The picture: `gacha/og/banner/<id>.jpg`, 1200 × 630, `scripts/export_gacha_og.py`. The featured cards' middle-vertical
art side by side, full height (a single card: its full art), the banner art at 1.35× bottom centre over a dark
gradient; the five 2023 MEMORY banners that feature no card show their top still. A banner whose one featured card is
vertical (BR / mBR, its full art stored a quarter turn round: the 26 birthday banners) gets a portrait picture,
830 × 1280, the art upright and the banner over its foot (asked for 2026-12-19: "for embeds of vertical cards like this
can we have a vertical embed"); the build writes each page's size (`shareImageSize`, src/gacha/share.ts). 215 pictures, 32 MB (JPEG q82). The
signer serves `gacha/og/` to any origin (`PUBLIC_PREFIXES`, from the card pages, docs/card-viewer.md; live since signer
revision 00013, and in this branch's `services/asset-signer` too, so a redeploy from it keeps it), as crawlers send no
Origin. The build names the picture only once `gacha/og/banner` has a version in `src/assetVersions.ts` (so after the
upload and `update_asset_versions.py`) and at an absolute address; before that the pages keep `gacha.html`'s icon and
the build warns. Uploaded 2026-12-19 (the user's OK).

On the beta (signed in only), a crawler gets the signed-out page with the page's own preview tags copied in
(docs/beta.md, "Link previews").

## Movies

`scripts/export_gacha_movies.py` (from `llll-assets-raw.7z`, demuxed with `export_story_movies.py`'s reader):
`top-movie/<id>.mp4` (`picture_gacha_top_<id>.usm`, the 151 banners with `BgType` 0; 1440 × 1900 or 2020) and
`ur-get/<series>_in.mp4` / `_loop.mp4` (`picture_ur_get_<series:D7>_in/_loop.usm`, the 328 cards in
`cardgetmoviesettings.tsv`; 1080 × 1920). All 30 fps H.264; their ADX audio is silence (−91 dB peak, checked on two of
them 2026-12-18), so it's dropped, and their first frames are black, so there's no poster. Re-encoded at 720 px wide,
CRF 30 capped at 1.2 Mb/s, the user's pick on 2026-12-18 after five samples at CRF 26 and 30: in stills the two look
the same, and CRF 30 is about a third smaller (a 66 s top movie 6.7 MB, a get movie 1.4 MB + 0.3 MB loop; about
1.6 GB for all of them, from 6.6 GB raw).

**Phones get smaller copies** (the user's call, 2026-12-20, from a side-by-side of 720 / 540 px at CRF 30 / 34 on two
banners: "on cellular mobile, can we go with the smallest size you suggested? It looks acceptable"):
`export_gacha_movies.py --variant small` writes `top-movie-sm/` and `ur-get-sm/` at 540 px wide, CRF 34, the same 1.2
Mb/s cap and 2 s keyframes. Top movies 874 → 453 MB (151), UR get movies 579 → 281 MB (656); 1050409's 83 s top movie
6.52 → 2.90 MB, 1052509's intro 1.6 → 0.77 MB. `src/gacha/movieVariant.ts` picks the copy once per browser tab (sessionStorage, so the gacha and card pages
ask for the same file): the live viewer's data-saver answer where the visitor gave one ("1" small, "0" large); mobile data
or the browser's data saver where the browser says (`meteredConnection`: small; Wi-Fi or Ethernet: large); downloads
measured under 2 MB/s (16 Mbps, the story reader's slow link, `src/engine/slowLink.ts`): small; and
where the connection can't be read (Safari never says), a phone (`isMobilePhone`): small. A computer or tablet on a fast
or unmeasured link gets the 720 px copy. The top screen, the pull (its whole-pull prefetch unchanged) and the card
viewer and page's Get movie all ask it.

## Cards: the hover preview and the card viewer

Asked for on 2026-12-18. `public/data/cards.json` (the catalog build) has every card series in carddatas (549; the
two 「？？？」 placeholders, 1010400 and 1010500, have no art): name, members, rarity, frame, limited type, its art,
whether it has a UR get movie, its home movies, and the banners that featured it or had it in their pool.

- **Art:** `card-full/<card id>.webp` (`image_card_full`, 1728 × 1120, written 1280 wide), the series' first and
  last card ids: before and after training, the game's own words (card names in masterdata read 「（特訓前）」 /
  「（特訓後）」; a mission hint 「1回目の特訓：特訓後イラストの解放」). Most series have three images (evolution 0,
  1, 2), the last two all but the same; BR, LR and a few URs start at 1.
- **Animation:** `ur-home/<card id>.mp4` (`picture_ur_home_<card id>.usm`: the card's art animated as the game's home
  screen loops it, 4 s, 1080 × 1920), for evolution 0 (294) and 1 (354); encoded like the other movies (CRF 30,
  720 wide, silent, about 0.24 MB each). And the UR get movie (intro, then its loop, as the pull plays it).
- **Hover** (`src/gacha/CardViewer.tsx`, `cardHover()` + `CardHoverLayer`): a fine pointer over a card (the results,
  the featured cards, the rates, history, exchange and collection lists, the card page) shows the art beside its home
  movie. A click (a tap on a phone) opens the card viewer: as a popup in the gacha page, so a result stays behind it.
  Its picture is one box size for every view (min(56vh, 110vw) on a phone, min(70vh, 640 px) beside the details), and
  a switch keeps the view on screen until the next has a frame: a picture decoded, a movie playing with enough in to go on
  (it plays hidden until it can play through, then goes back to its start and shows; after 3 s from its start if it's
  playing at all, at once paused on its first frame where autoplay is refused, after 8 s whatever it has), with the gacha's own loading pill (loading.tsx's look: 「Now Loading」 and the
  movie's downloaded fraction, or the sliding bar for a picture) in the box's bottom-right corner while it waits, after
  200 ms and for at least 400 ms, so a tap on a slow link shows it was taken (the user's ask, 2026-12-20); the card page
  does the same (`src/gacha/cardMedia.tsx`). Until 2026-12-20 each switch remounted the media, so the box went empty
  (only the blurred backdrop) for 1–7 frames and resized between the landscape art and the portrait movies, and a get
  movie that started before it had buffered sat on its white first frame (the user's report).
- **The cards** (`cards.html`, and each card's own page `card/<series>.html`, asked for on 2026-12-19): stats at any
  level, both skill sets, voices, how it was given out, the game's list filters and sorts; `docs/card-viewer.md`. The
  popup links to the card's page.

## The pull animation

`scripts/export_gacha_anim.py` exports the client's `GetCardAnimation` scene (`level51`, with clips from
`sharedassets51/45`) to `gacha/anim/`: `scene.json` (760 nodes with transforms, sprite renderers, components and
serialized fields; 12 sprites; 34 clips, 776 curves as Unity keyframes, checked against the stored curves to
1.4e-4; 15 timelines with groups, tracks, clips and markers), `particles.json` (583 systems in `particles.ts`'s format)
and their textures, 4.4 MB. The camera is perspective (vertical fov 60° at z −15), not orthographic. Its README lists
what's unresolved: two `set_to_open_card_*` curves on an object that isn't in the scene (Unity skips them), 64 particle
renderers without a material (they draw nothing), and `FadeOutEffect`, whose renderer has no sprite (so `FadeScreen`
draws nothing).

`export_gacha_art.py` adds what the code sets at run time: each banner's pack (`pack/<id>/`: `full`, `01` and the 19
turn frames `turn_00..18`, 870 × 1058 when padded to their rects; `PackAnimationPlayer.SetPackSprites`; pivots in
`pack/<id>/pack.json`; about 0.5 MB a banner, 114 MB for all 215; `image_gacha_pack_turn_00_1050401` is the one bundle
with only its Texture2D and no Sprite: written whole, 1024 × 1024 at a centred pivot, so that frame may draw at a
slightly different size from its siblings' 870 × 1058) and `anim-art/`: the card back (`image_gacha_card_back`, 720 × 990 = the
card renderer's 7.2 × 9.9 units), the UR cut-in backgrounds (`image_gacha_effect_bg_<id:D5>`, 144, from
`cardgetmoviesettings.UrCardEffectBackgroundId`), the unit logos (`image_gacha_unit_logo_<unit>`: the card member's
`unitcharacters` unit other than 100, the whole club, which has no logo) and the card-info plates
(`image_gacha_cardinfo_<chara:D4>_<rarity:D2>`).

`src/gacha/anim/`: `timeline.ts` evaluates a timeline (Unity's Hermite keys with stepped keys; clip windows, time scale
and clip-in; extrapolation only filling the gaps between a track's clips, as Timeline does; activation, control and
oneshot activation tracks, the effect sub-timelines those start; markers; a property the playing clip doesn't animate keeps the value an earlier clip on the same track left it at, on / off states included, as the footage shows twice: through the pack's tap wait, where `pack_entry_loop` has no alpha curve and the sprite's stored alpha is 0, the pack stays; and once it's opened, where `pack_open` switches `pack_01` off and `card_set` doesn't animate it, it stays gone), tested in `timeline.test.mjs`. `scene.ts`
builds the scene in three.js (z and the x / y rotations flipped for the handedness, Unity's ZXY euler order, sprites
as quads in sorting-layer / order, additive or normal blending). `GachaAnimation.tsx` plays a pull with the 5.1.0
code's state machines: the pack (group Single or Multi; the tap wait on EntryLoop; Upgrade always jumped over to OpenIn;
the skip button at Open for a 1-pull, at the first card for a 10-pull), then each card in its rarity's group (R / SR:
a tap in In turns it, a tap in Loop ends it; UR / LR: the cut-in, which a card you already had can be tapped
through after 1.5 s, then the get movie's intro and its loop while the timeline runs on through Start, a tap going
straight to the loop), Skip dropping cards you already had below UR. A tap counts only while the player's IsSelfSkip
is on, which the timeline's SelfSkipActiveMaker markers switch (R / SR: on at 0.1 s, off during Out, on at Loop; UR /
LR: off for the cut-in of a card you didn't have, on for one you did, on again at Start). Only the markers on tracks
bound to the player reach it (`GetCardMarkerTrack`): the 1-pull pack's `se_gacha_start_0002` sits on an activation
track bound to `FadeOutEffect`, which has no receiver, so it never plays. A jump forward (a tap's GoTo) still fires
the markers it crosses, all `_emitOnce`. **On screen** (asked for 2026-12-18): the scene and its overlays sit in a portrait column at the
game's 1080 × 1920, the whole screen on a phone (scaled by width, as the animation canvas is; the camera keeps its 60°
vertical fov, so a phone taller than 9:16 sees a little less at the sides) and the screen's height on a wider one. The
backgrounds are portrait particle effects that end at the column's edges, so on a wide screen a blurred copy of each
frame (36 × 64, drawn after the render) fills the sides. Skip sits top right and the card info bottom left of the
column, inside the safe area; the UR movie (720 × 1280) takes the column's width, centred, with the card's cut-in
background (`image_gacha_effect_bg`, black where it has none) filling the rest. The result's sky fills the screen,
the cards centred in a 1080-unit column (fitted by width on a phone, by height on a wider screen) and the ten-pull's
buttons at the bottom of the screen. The card face is the game's `CardFullFocusView3d` (2026-12-19; `src/gacha/anim/cardFocus.ts`): the
card's first card's full art (`image_card_full`, 1728 × 1120 for all but 15 gacha cards; since 2026-12-20 the R and SR
cards, the 193 whose face the pull shows, load only the part the card shape can show, `card-face/<card id>.webp` at the
game's resolution, about 741 × 1012 px: the catalog's `fb`, from `build_gacha_catalog.py face_box`, which maps the card
back's rectangle through the card's focus, plus 8 px; the clips move `card_open_front`, which carries the mask and the
art together, and only switch the art on and off, so that region is all the pull ever shows. Drawn with its pivot at
the whole art's centre, it lands where the whole art would. 106 KB a card on average against 102 KB for the 1280-wide
whole art the pull loaded before (21.0 MB for the 193), at 1.35 × its pixels across, which a phone at 3 × and a
desktop at 2 × had been upscaling; a 1728-wide whole art would be about 157 KB. Three face cards' art isn't 1728 × 1120
(SR 1033411: 1724 × 1120; SR 1042405, 1043406: 1730 × 1122; `scripts/gacha_face_rects.json`, the catalog's `fs`), and
their fit and box use their own size, as Apply does; a crop that fails to load falls back to the whole art; the other cards keep `card-full/<card id>`, written 1280 wide) under a
SpriteMask of the card back (`image_gacha_card_back`, alpha cutoff 0.2; a stencil in three.js), over a black fill of
the same shape. `CardAnimationPlayer`'s PlayInternalAsync (0x4BF45B8) sets the card back, the front, `SetMaskSprite`
(0x4B14C64) with the card back, then `SetFocus` (0x4B14FDC) with the card's `CardCoordinatesRecord` (13,477 rows: per
carddatas id and `CardCoordSceneType`, 1 Result, 2 CardDetail, 3 OwnedCardList, 4 CardGetAnimation, 5 PortraitCard,
6 SquareEtc; InitializeGachaAnimation's lambda 0x4BE22FC picks scene 4 for the card's carddatas id, which every one
of the 432 gacha cards has; the catalog's `fc`), or `SetFocusDefault` (0x4B14FCC) without one. `Apply` (0x4B14CFC):
the art's localScale to one; a correction, the mask's `Renderer.bounds` extent over the art's along y (along x for
an art narrower than the card; every full art is landscape), i.e. a cover fit; localPosition (XCoord / 10⁶ × the
art's width in px / 100 × the correction, the same for y); localScale (Scale / 10000 + 100) / 100 × the correction.
The bounds are world-space boxes and the card is tilted 5° (card_open_front's z, where every clip leaves it), which
widens both boxes: the correction is 0.828 for a 1728 × 1120 art, not the rects' 0.884. Measured on the footage below
(村野さやか R レインボーシフォン: hair top and belt at 0.079 and 0.79 of the card's height) it's 0.818, the tilted
value; the untilted one would crop 7 % tighter. The 432 gacha cards' coordinates: 391 at Scale 200000 (× 1.2), 38 at 0
(14 BR, 6 LR, 10 mUR, 8 UR: × 1, which with the tilted correction leaves the black fill as bands 3 % high above and below
the art, as Apply gives in the game; but these all play the get movie where an R or SR turns its card, and in the checks of
2026-12-19 their face never came up), 2 at 500000, 1 at
230000; 350 with an XCoord (−240000 … 240000), 5 with a YCoord. The particle systems
(`particles.json`, simulated by the live viewer's `particles.ts` and drawn by its `SystemDraw`) start when their object
comes on in the hierarchy (`playOnAwake`) and stop when it goes off; each simulates in its own space and draws under its
node, so the node's animated transform carries it (exact for Local simulation space; the live viewer's particle
shaders skip the model matrix, so the gacha scene adds it). Since #613 (2026-12-26) the camera passes its aspect, so Min / Max Particle
Size go by the view's width at the particle's depth, as Unity's do (docs/live-viewer.md, "Size limits, 3D rotation and prewarm,
measured"; the card-open burst stays under them at 390 × 844), and `particles.json` carries the 3D start angles: 36 of the LR
background's petal systems are turned 15–90° on y (`effect_gacha_bira_lr_*`), the rest 0. Play On Awake is shared by a whole effect, as Unity's
inspector marks it ("Play On Awake*"): the topmost system decides. The code also plays some itself: each card's
background (CardAnimationPlayer turns on and plays `effect_bg_particle_r` / `sr` / `ur` / `lr` for the card's
rarity: the pale blue R, the warm striped SR backgrounds) and the pack's background through a `GameParticleSystemTrack`.

Checked against footage of the game on 2026-12-18 (`youtube.com/watch?v=m4WQe1tgtyw`, 【リンクラ】乙宗梢18歳BRガチャ, a
40-pull; frames read in headless Chrome through the session proxy, `.inspect-tmp/gacha156/yt/`): the pack on white
with bubbles, R cards on pale blue, SR on warm orange, the card back turning in 3D, the result's staggered rows on the
sky, the gift bonus as item icons, and the BR: the card back on a pink star burst, a black screen with the unit logo
(Cerise Bouquet) and sparkles for about 7 s, the get movie's intro (a close-up), a white flash, then its loop with the
info plate. The cut-in ends when the card's start voice does (the PlayVoiceMarker at 2.833 s has IsStateSkipVoiceAfter:
SkipVoiceAfter moves on to Start once the voice stops, and a UR intro movie if one is playing), not at the clip's 20 s:
Kozue's 18th Birthday start voice is 6.31 s, so its cut-in ends at 9.1 s, as in the footage.

LR cards play the same timeline as UR (the same states, sounds and voice marker, a 20 s `card_open_LR` on the same
nodes, the get movie), with their own background (`effect_bg_particle_lr`: 168 systems, against UR's 45, R's 35 and
SR's 18; LR streamers, pattern and backdrop textures), their own card-open bursts (`effect_card_open_in_lr` /
`out_lr`), card back in the pack's ring (`card_set_back_sprite_lr`) and frames (`image_card_frame_small_07_*`), and get
movies for all 9.

An LR pull checked against footage on 2026-12-20 (`youtube.com/watch?v=mq9a6MjE15s` at 19:42, found by the user: a 10-pull
on 1050320 102ND LEGENDARY COLLECTION -Shades of Stars- whose first card is the LR 1022702 Sparkly Spot/102, 夕霧綴理,
DOLLCHESTRA). The same pull forced in the simulator (the slot draws pinned through `crypto.getRandomValues`; the
scripts and frames are local scratch in `.inspect-tmp/gacha156/lr-verify/`, not committed) plays the same sequence: the
pack tears into a cyan flash, the LR card-open burst (cyan and yellow panels in a ring on white), the card back on dark
with pink petals, the black screen with the DOLLCHESTRA logo, then the get movie, its frames matching ours at
real-time speed, and no card info over it (1022702's `CardInfoDisplayStartTimeSeconds` is 70.5 s into the movie; the
footage taps on about 30 s into it); then R cards on pale blue, SR on warm orange, and the result. Timed from the
cyan flash, game / ours: the formed burst ring ≤ +1.6 s / +2.4 s, the card back +3.7 / +3.4, the logo fully on
≤ +6.6 / +7.0 (ours after a black stretch the footage's held frame can't show or rule out), the movie about +10.8 by
frame matching / +11.3 (the start voice, 5.0 s from the marker at 2.833 s, ends the cut-in). The footage holds each
frame for 1.5–3 s and two of its times are only upper bounds, so the check can't rule out ours being up to about a
second late around the burst and the logo; but the card back comes earlier in ours, and our cut-in plays the game's
own timeline clips with the voice timing the BR check confirmed, so no cause for a lag was found. Its card back and
burst look larger only because its phone is taller than the cropped recording (at 390 × 844, about 9:19.5, ours
matches their size and place). Its soundtrack doesn't carry the card's voices clearly enough to time them.

**The home menu's gacha button** (researched 2026-12-19; `src/gacha/onThisDay.ts`: the strip's This day section, the
front page's MENU and its "Gacha" section, `src/home/gacha.tsx`). The game's gacha entry wasn't on the home screen itself (level16's `HomeTopPanel` has an inactive
`Banners` carousel no code points at) but in the menu that opens from the footer (`HeadFootCanvas > SafeArea > Footer
(CommonFooter) > HomeMenu`, at 95 %): `HomeMenuPanel` (964 × 1590, a 9-sliced `ui_homemenu_contentwindow_kado60`)
stacks スクールアイドルコネクト (y 1330), 活動記録 (1052), the **GachaButton** (777, 882 × 218), the stage / show widget (496)
and the icons. Its `GachaBanner` image shows one picture per period, `launcher_<ImageId:D4>` (942 × 278: the button
and a 30 px glow each side; the running gacha's title plate and a large crop of a featured card), chosen by
`HomeMenu.InitAfterMasterLoad` (0x4B179A4) and `LauncherBannerImage.SetRecordOnTime` (0x3F14DE4): of the
`launcherbanners.tsv` rows (`LauncherBannersRecord`: Id, DisplayPosition, ImageId, StartTime, EndTime; UTC) with
DisplayPosition 3 running at the server time, the highest Id; none running shows `launcher_3_0` (CLOSED; `_3_1` when
the menu item isn't released). 113 rows, from 2024-01-20 (3001–3055, 3101–3158; ImageId = Id); the table names no
gacha, so `build_gacha_catalog.py` matches each by its start time (identical to a gachaseries StartTime on every row)
and `LAUNCHER_GACHA` where several gachas start together (checked by eye against the pictures, which carry the
titles). The last rows' placeholder 2035 ends are cut at the service's end, 2026-06-30 12:00 JST (03:00 UTC, as
announced). Under that rule 3101 and 3131 (the half-year STANDARD pictures) never showed. The front page runs the
rule on today's date and Japan time of day in each year the game was open, newest first, each picture opening its
gacha (`public/data/gacha_launcher.json`, 13 KB, so the page doesn't load the catalog); 1–19 January has no 2024
picture. Unused in 5.1.0 (no call sites): `launcher_gacha_size2_*` and `launcher_gacha_filter_*`, probably the menu
before 2024-01-20. The NEW / PARTY badges on the button come from server flags no dump has, so they're left out.

**The calendar** (`calendar.html`, 2026-12-19; docs/ui.md "Calendar") shows every dated banner on its days, with a link
into the simulator, and the simulator's wide info panel links a banner's opening day there. Its data is
`public/data/gacha_calendar.json` (`write_calendar` in `build_gacha_catalog.py`): the banners' dates, kinds, limited
types and members without the prices and cards, and the school years from `generations.tsv` (the game's own switch
times, unlike the strip's April-to-March dividers).

**Loading** (`src/gacha/anim/assets.ts`), after Project SEKAI's client (7.2.0, `~/.cache/sekai-re`; notes in
`.inspect-tmp/gacha156/pjsk-loading.md`), which never downloads during a pull, and Link! Like!'s, which fetches the
result cards' art after the purchase, before the animation: the animation's code and shared files (the scene, its
particles, the sprites' sizes, the sound list, the card back) load when the browser is idle once the page is up; the
banner's pack sprites when its confirm opens; every pulled card's info plate and, for a card that turns its face up
(one without a get movie; since 2026-12-20 a movie card's full art isn't loaded at all, its front gets the card back),
its full art, and a UR / LR card's cut-in
background, unit logo and get movies (intro and loop, downloaded whole and played from memory as blob URLs), plus the SEs, the cards' voices and the start and result BGMs when the sound is on, and (since 2026-12-20: the result
sat on its loading pill while it fetched them) the result screen's files: each card's portrait art, frame, skill icon
and its mood's AP digit sheet, its gift's icon and the gift sheet (frames and rank badges), and the screen's sprites, all before the pull starts (`loadPull`, since 2026-12-19 at the user's request: as Link! Like! downloads the result's files right after the purchase, before the animation), behind the white loading screen and its pill. Measured on a production build at 4 Mbps: a single pull ready in 3.5 s, a 10-pull with a UR in 12.8 s, and no wait during the pull after that. The SEs and the pulled cards' voices are fetched at the same time. A movie that won't load
doesn't stall the pull: a failed intro counts as ended, a failed loop leaves the scene showing; a missing voice is
silence on the same timing. Measured 2026-12-18 on the dev server: the pack's 22 files before the pull, the ten cards'
files 35 ms after it, a UR intro 53 ms after it.

**Waiting** (`src/gacha/loading.tsx`; the pill itself is `src/components/LoadingPill.tsx`'s light look, shared with the
choreo viewer's dark one since 2026-12-24, and the streamed bytes `src/engine/download.ts`; asked for 2026-12-19: "just like Project SEKAI, loading bars in all parts of the
gacha"). Project SEKAI 7.2.0 has two: `ScreenLayerNetworkIndicator`, a small spinner in the bottom-right corner while
something loads, and `ScreenLayerLoading`, a full screen with a gauge filled by (files done + the current file's
fraction) / count, never going down, shown when a batch must arrive before a screen (research in
`.inspect-tmp/gacha156/pjsk-loading-ui/`). Link! Like!'s own loading art is a Spine chibi prefab (`chara_loading_*`) and
download-screen posters (`image_download_os_*`), so the site keeps PJSK's placement with the game's gradient: one
pill in the bottom-right corner, "Now Loading" with a bar and percent (a sliding bar where nothing reports progress),
shown after 200 ms (so cached loads don't flash; PJSK's loads are local and it shows at once) and kept 400 ms. It
reports the BGM still downloading ("BGM", from `sound.ts`'s streamed bytes; since 2026-12-19 also before the first tap,
while the shared-files prefetch (or the banner's own start BGM's preload) is fetching it; since 2026-12-20 the download
starts as soon as a screen wants its BGM, and after the first tap the bar stays, sliding, while the BGM decodes, until it
plays: on a fast link the download was over before the pill's 200 ms, so the wait that remained, the decode, showed
nothing; not after its download failed; the animation and result BGMs are fetched ahead with the shared files), the top screen's movie or still, the pull's files before it starts (over a white screen,
as the game whites out while it loads: `NodeWhiteOutLoading`; the pull waits for the particles, the pack, the card
backs and the first card), a card or UR movie still loading mid-pull (the card holds at its start), and the result's
card art.

**Sound** (`scripts/export_gacha_sound.py` → `gacha/sound/`, `gacha/voice/`, `gacha/sound.json`; `src/gacha/sound.ts`),
exported 2026-12-18 from the CRI banks (`data-inspect/raw-cri`) as export_voices / export_bgm do:
- The BGMs, looped at their waves' loop points: `bgm_gacha_home_0001` on the top screen, `bgm_gacha_start_0001` for the
  animation, `bgm_gacha_result_0001` on the result (`BgmPlayManager.PlayGacha*`, always with 1).
  The game, an app, starts its BGM with the screen; a browser plays sound only after a tap, unless it allows autoplay. So
  `sound.ts` (`autoStart`, since 2026-12-21) makes the audio context as the page opens and starts the BGM if the browser
  lets it run (measured in Chrome: arriving by a click on the site, e.g. the front page's gacha button, or a browser that
  allows autoplay: the BGM about 1.5 s after load with no tap); otherwise the BGM is downloaded and decoded already and
  starts, from its beginning, at the first tap, click or key anywhere on the page (decoding it took about 0.1 s after its
  download; the "couple of seconds" before it was the wait for a tap, not silence in the files: the gacha's three BGMs
  are at about −17 dB from their first quarter second; the shop's home BGMs open with 0.3–1.1 s of their own silence).
- A banner's own animation BGM (added 2026-12-19, from a tester's "the BGP ones had a different song"): six banners set
  `GachaSeriesRecord.GachaStartBgm` (the index's `startBgm`), and `InitializeGachaAnimation` (0x4BE5090) then preloads
  `bgm_gacha_start_<id:D7>.acb` and passes that cue to `PlayGachaStart`, which plays it if `SoundManager.IsExistCue`
  finds it, else the default. The sheets' cues carry a suffix (`bgm_gacha_start_1040051@graduation_0001`):
  `SoundManager.SetCueNameDictionary` splits each cue name at `@` and `GetCueNameOffset` looks the short name up through
  it. 1040051 (88 s, loop from 13.6 s): 2024 GRADUATION and its AFTER (1040423, 1040425), 2025 GRADUATION PERIOD
  (1050511); 10500501 (`@graduation_0002`, 231 s, loop from 25.6 s, AcbVolume 0.28): 102ND LEGENDARY -Bloom Garden
  Party- (1050510) and 2025 GRADUATION VOL.5 (1050509); 10501101 (`@party_0001`, 99 s): 2025 PARTY! (1050307). Until
  then the exporter looked for the exact name, missed the suffixed sheets and wrote that the dump didn't have them; and
  `export_bgm.find_awb` paired these sheets' own embedded AFS2 header (`AwbFile`) with an unrelated stream bank, so it
  now reads only `StreamAwbAfs2Header` (of the raw-cri's 1,519 ACBs only these three pair differently). The page
  fetches a banner's track once the banner shows (up to 2.8 MB; by its confirm it would still be loading on a phone); a
  track that can't load falls back to the default, as `PlayGachaStart` does. The point exchange's card reveal
  (`cardOnly`) keeps the default.
- The 10 `se_gacha_*` effects, played by the timelines' PlaySeMaker markers and the card info's first tick.
- Each card's two gacha voices (mono Opus at 96 kb/s since 2026-12-19 evening, 48 before: 22.6 dB SNR against the HCA decode, 12.6 above 5 kHz; `vo_card_<series>_gacha_0001` Start, `_0002` Get; 424 of the 432 gacha cards: the 8
  music cards ハナ咲けばユメ駆ける, ペレニアル and 光の中で花咲いて (mUR 1921502, 1923501, 1931501, 1931502, 1933501,
  1942502, 1951501, 1952501) have no voice bank in the game at all: the 5.1.0 resource catalog (R2606002
  `manifest.sqlite`) lists their art, icons and special appeal effects but no `vo_card_<series>.acb`, which is the only
  name `CardDatasRecord.GetAcbVoiceCardAddress` (0x4EBB8E8) asks for, and neither the iOS nor the Android dump nor
  chocoie's archive (motion recordings only) has one (checked 2026-12-20; the six 今、過去、未来の三原色 music cards do have
  theirs). So their cut-in moves on at once, as the game's would on a voice that doesn't play). PlayVoiceMarker: StartCardGet plays the start voice, EndCardGet the get voice (26.5 s, 5 s into
  Start), StartToEnd (R at 2.083 s, SR at 2.9 s) the start voice, then the get voice 1.5 s after it ends.
- The card info (`ShowCardInfo`): a timer due `CardInfoDisplayStartTimeSeconds` after its marker (milliseconds despite
  the name; 1 s without a movie setting; 17–43.5 s for the UR movies, so it comes up in the loop), then alpha + 0.2
  every 50 ms, its first tick playing the marker's SE once per card (`_cardInfoSEActed`, shared with the tap to the
  loop, which shows it at once). R / SR: a tap that turns the card drops the timer, and Loop shows the info.
- Voices and SEs stop when a tap ends a card (`SoundManager.Stop` Voice 3 and SE 1; the BGM, 2, plays on); the voice
  stops at each new card.
- **The mix** (measured 2026-12-19 on the game's own CRI runtime, `libcri_ware_unity.so` with `School_Sound.acf` on the
  LLLL_alfa emulator: it plays each cue as the vgmstream decode times a fixed gain; tools in
  `.inspect-tmp/gacha156/sound-mix/`): the default volume setting 0.7 is a bus volume of 1.0
  (`SoundManager.ConvertSettingToBus` 0x418E9AC: s < 0.7 → s × 1.442, else (s − 0.7) × 1.667 + 1); each BGM plays at its
  cue sheet's `AcbVolume` (0.25 on the gacha's three; vgmstream ignores it: `scripts/cri_acb.py` reads it into
  `sound.json`); SEs at 1.0; a mono voice is panned to the centre at equal power (0.707 a channel); and the ACF's
  ReactTable ducks the BGM under a voice by the voice's category (`BGM_system_ducking_01`: ×0.7 under VO_system, 345 of
  the 424 cards; ×0.6 under VO_adv, 4; VO_other and none don't duck), down over 0.3 s, back 0.1 s after the voice ends
  over 0.3 s. Before, everything went through 0.7: the BGM was 8.9 dB too loud and the voices sat under it.
- **SEs at 160 kbps** (2026-12-19): at 64 kbps the Opus encode kept each band's energy but chopped the stereo side
  channel above 5 kHz into on/off blocks, a stuttering "missing samples" sound; at 160 the image is within 1 dB of the
  HCA's (536 KB for the 10).
- The timings use `sound.json`'s durations, so the cut-in ends at the same time with the sound off. A speaker button
  in the header turns it off (saved on the device); browsers start sound only from a tap, so the top screen's BGM
  starts with the first one.
