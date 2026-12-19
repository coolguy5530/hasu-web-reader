# The gacha simulator (#156)

`gacha.html`: pull on any banner the game ran, at its own odds, with its own screens. It's in the beta lane
(`docs/beta.md`) until the user says it goes to everyone. Decided with the user on 2026-12-18: the full pull
animation in the first beta version, the banner top videos and UR card-get movies transcoded and uploaded, and a SIsCa
tally, exchange points, pull history and a collection kept per device.

## The data

| What | Where it comes from |
| --- | --- |
| Rates | `data-inspect/mega-metadata/gacha_details.zip` (MEGA `Metadata/gacha_details.zip`, jayjayli's dump): 215 JSONs, the game's `/v1/webview/gacha/get_detail` answer (`GetGachaDetailResponse`, 5.1.0 dump.cs 122636). `rates` is the card slots of one purchase: `{min 1, max 9}` and `{min 10, max 10}` on every banner. Each slot has `rarities`, `cards` (`rarity`, `name`, `description` = the member, `pickup`, `limited`, `odds`) and `items` (the gift bonus). Odds are in 1/10,000,000; every slot's cards add up to exactly that (the build checks). |
| Dates, order, featured cards | masterdata `gachaseries.tsv` (`GachaSeriesRecord`, dump.cs 414442), same 215 ids. `StartTime`/`EndTime` are UTC (the Izumi birthday banner 1050323 opens 2025-11-30 15:00 = 00:00 JST). 1040401 and 1040402 have 2035-12-30 placeholders (the list sorts them after the banner before them by id and says their dates are unknown); 19 never closed (end 2035). `PickUpCardSeriesId_1..6` are the featured cards, in the game's order; the rates' `pickup` flag marks every rate-up card, SRs included. |
| Prices | `giftbonusgachas.tsv` (174 banners; `GiftBonusGachasRecord` 414979) and `giftlessgachas.tsv` (33; 415204): `SingleGachaPrice` 200, `ConsectiveGachaPrice` 2000 for `ConsectiveGachaTimes` 10, the paid-SIsCa-only button (`PaidSIsCaOnlyGachaPrice` 50 for 1 card, `LimitedPaidGachaCount` 1, `LimitedPaidGachaResetType` 1: once a day; the notices say it resets at 04:00). The Welcome and PREMIUM banners have only a paid 10-pull (1000 / 3000), `LimitedPaidGachaResetType` 0: once ever. `ticketonlygachas.tsv` (8; 433115): `GachaTicketId`, `TicketNum`, `ConsectiveGachaTimes`. Whether a button is enabled also came from the server (`GachaSeries.IsSingleEnable`, `IsConsectiveEnable`, 119674), which no dump has: the simulator shows a button wherever the price table has a price. |
| Cards | `carddatas.tsv` (`CardDatasRecord` 405672), `cardseries.tsv` (`LimitedType`: `CardSeriesMaster.eLimitedType` 397379), `cardrarities.tsv` (3 R, 4 SR, 5 UR, 7 LR, 8 DR, 9 BR, 93–99 mR/mSR/mUR/mBR). The rates name cards, not ids: matched on (card name, member, rarity) with all whitespace removed, since the masterdata writes 「夕霧\xa0綴理」 or 「乙宗梢」 where the rates write 「夕霧 綴理」. All 432 match exactly one card series. A duo or trio card (characters 1020, 1030, 1044, 1053) names its members 「A＆B」. |
| Exchange | `exchangepointrate.tsv` (`ExchangePointRateRecord` 413658): per `ExchangePointId` (= `gachaseries.GachaExchangePointId`; banners can share one) the cards (`ExchangeItemType` 2, a carddatas id) at 300 or 600 points. 1 point per card drawn, duplicates included (the notices' `guaranteeMessages`). `ExchangePointNoticeNum` is the total that brings up the "reached" popup. In the game leftover points turned into petal coins at the end; the simulator has no clock, so they stay. |
| Duplicates | `petalcoinexchangerate.tsv` (R 1, SR 3, UR/BR/LR 20, mR 1, mSR 3, mUR/mBR 20 petal coins) and `limitbreakmaterialrate.tsv` (解放Pt. per card series: R 5, SR 10, UR 60, PARTY! and collab URs 100, BR 50), capped at the notices' 9,999 解放Pt. per card and 999,999,999 coins. A new card gives neither. Only 1050317 (2.5th ANNIVERSARY PRIME SELECTION) adds 解放Pt.×300 to its guaranteed 10th card, new or not; only its notice says so (`bonusLimitBreak`, parsed from it). |

`scripts/build_gacha_catalog.py` writes `public/data/gacha_index.json` (the banners and the card table, 143 KB) and
`public/data/gacha/<id>.json` (a banner's slots as `[card series, odds, pickup]`, gift bonus odds, notice and
exchange list). Banner kinds for the list's filter come from the data that names them: the featured cards'
`LimitedType`, the price table, whether the 10th slot is a single rarity at 10,000,000, and "STANDARD" in the title.
(`GachaType` takes the values 1, 2, 6, 8, 92 and 93, which the dump doesn't name; `FilterType` is 1 on all 215.)

## Drawing

`src/gacha/rng.ts`: a single pull is slot 1; a 10-pull draws slots 1–10, each from the tier whose `min`–`max` holds
it. A card is an integer in [0, 10⁷) from `crypto.getRandomValues` (rejection sampling, no modulo bias) walked through
the slot's cumulative odds; on a gift bonus gacha each card also draws one gift from `items`. The pull animation's
fake-out is `GetCardAnimationSceneController.GetRandomAnimRarity` (RVA 0x4BE1F14, `Random.Range(0, 100)`): a UR first
shows as UR 60%, SR 30%, R 10%, an SR as SR 80%, R 20%, then ranks up. `src/gacha/rng.test.mjs` (CI) checks the
draws against the odds (chi-square over 10⁶ draws per slot of seven banners), the slot tiers, the fake-out and the
duplicate rules.

## Saved on the device

`src/gacha/state.ts`, localStorage `gacha:v1`: SIsCa spent (and the paid-only share), tickets used, the cards you have
(the first pull's time: NEW), petal coins, 解放Pt. per card, exchange points per `ExchangePointId`, exchanged cards,
and the last 1,000 pulls (the game's history was on its server).

## The list

`src/gacha/GachaBrowser.tsx`, the site's own (the game only showed the banners on at the time, in its top screen's
carousel): sorted by start date, grouped by school year (期, April to March, Japan time), by member (a banner under
each member it features) or not at all; a member row (featured on the banner); one search box over titles, featured
card names and member names in Japanese and English; the archive list's filter popup (`src/components/GamePopup.tsx`):
kind, limited type, top rarity, a guaranteed 10th card, and per member featured / anywhere in the pool. The whole
state is in the address (`?q=&m=&pool=&kind=&lt=&top=&g10=&sort=asc&group=member`); `?g=<id>` opens a banner.

## Art

`scripts/export_gacha_art.py` → `gacha/` in the bucket's layout: `banner/<id>.webp` (`image_gacha_banner_<id>`,
480 × 168, its frame drawn in; 1.9 MB for 215).

## Movies

`scripts/export_gacha_movies.py` (from `llll-assets-raw.7z`, demuxed with `export_story_movies.py`'s reader):
`top-movie/<id>.mp4` (`picture_gacha_top_<id>.usm`, the 151 banners with `BgType` 0; 1440 × 1900 or 2020) and
`ur-get/<series>_in.mp4` / `_loop.mp4` (`picture_ur_get_<series:D7>_in/_loop.usm`, the 328 cards in
`cardgetmoviesettings.tsv`; 1080 × 1920). All 30 fps H.264; their ADX audio is silence (−91 dB peak, checked on two of
them 2026-12-18), so it's dropped, and their first frames are black, so there's no poster. Re-encoded at 720 px wide,
CRF 30 capped at 1.2 Mb/s, the user's pick on 2026-12-18 after five samples at CRF 26 and 30: in stills the two look
the same, and CRF 30 is about a third smaller (a 66 s top movie 6.7 MB, a get movie 1.4 MB + 0.3 MB loop; about
1.6 GB for all of them, from 6.6 GB raw).
