#!/usr/bin/env python3
"""Build the gacha simulator's data (#156, docs/gacha.md) from the game's own data.

- The rates: data-inspect/mega-metadata/gacha_details.zip (MEGA `Metadata/gacha_details.zip`), one JSON per banner,
  the game's `/v1/webview/gacha/get_detail` answer (`GetGachaDetailResponse`, 5.1.0 dump.cs 122636): title, notice,
  and `rates`, the card slots of one purchase (`min`/`max`: cards 1–9 and the 10th of a 10-pull) with each card's odds
  in 1/10,000,000.
- Everything else from the decoded masterdata (.inspect-tmp/gam0454/dl/masterdata-decoded, docs/game-data.md); the
  columns are the record classes' fields in dump.cs order:
  gachaseries (GachaSeriesRecord: dates, order, pickups, BgType, exchange point id), giftbonusgachas / giftlessgachas /
  ticketonlygachas (prices), carddatas / cardseries / cardrarities (the cards), exchangepointrate (the exchange list),
  petalcoinexchangerate and limitbreakmaterialrate (what a card you already have turns into), gachaprizes /
  gachaprizedatas / items (the pull-count prizes).

Writes public/data/gacha_index.json (the banner list and the card table), public/data/gacha/<id>.json (one
banner's slots, gift bonus odds, notice, exchange list and pull-count prizes), public/data/gacha_calendar.json (the
banners' dates and the school years, for the calendar page) and public/data/cards.json (every card series, for the
card viewer, cards.html: name, members, rarity, frame, its art (the first and last card ids that have
image_card_full: before and after it's trained; most series have three, the last two all but the same), whether it
has a UR get movie, and the banners it was featured on or in the pool of, plus the fields the list filters and sorts on)
and public/data/cards/<series>.json (one card's page: scripts/card_details.py).

Usage:
  uv run scripts/build_gacha_catalog.py
"""

from __future__ import annotations

import json
import math
import re
import sqlite3
import sys
import zipfile
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

from build_live_index import DATA
from card_details import CardDetails, table as master_rows

ROOT = Path(__file__).resolve().parent.parent
MASTER = DATA / ".inspect-tmp" / "gam0454" / "dl" / "masterdata-decoded"
DETAILS = DATA / "data-inspect" / "mega-metadata" / "gacha_details.zip"
OUT_INDEX = ROOT / "public" / "data" / "gacha_index.json"
OUT_DIR = ROOT / "public" / "data" / "gacha"
OUT_CARDS = ROOT / "public" / "data" / "cards.json"
OUT_LAUNCHER = ROOT / "public" / "data" / "gacha_launcher.json"
OUT_CALENDAR = ROOT / "public" / "data" / "gacha_calendar.json"
OUT_TICKETS = ROOT / "public" / "data" / "gacha_select_tickets.json"
BUNDLE_INDEX = DATA / ".inspect-tmp" / "ios_index.jsonl"
# the resource catalog (docs/game-data.md): which card ids have a home movie (picture_ur_home_<card id>.usm)
RES_CATALOG = DATA / "data-inspect" / "mega-metadata" / "ios" / "R2606002" / "manifest.sqlite"

JST = timezone(timedelta(hours=9))
# CardSeriesMaster.eLimitedType (dump.cs 397379); 0 is a card that was never limited
LIMITED = {1: "spring", 2: "summer", 3: "autumn", 4: "winter", 5: "graduation", 9: "birthday", 11: "party",
           101: "gp", 201: "collab", 202: "collab", 203: "collab", 204: "collab"}
# rarest first, for a banner's "top rarity"
RARITY_RANK = ["LR", "BR", "mBR", "UR", "mUR", "DR", "SR", "mSR", "R", "mR"]
# GachaSeriesRecord.EndTime on the banners that never closed (Welcome, STANDARD, LEGENDARY, …) and the
# StartTime of the two whose real dates the final masterdata lost (1040401, 1040402)
FAR_FUTURE = 2035


def tsv(name: str) -> list[list[str]]:
    """A decoded masterdata table's rows. Split on tabs: the notices hold quotes that the csv module would read as
    quoting (docs/gacha.md)."""
    lines = (MASTER / name).read_text(encoding="utf-8").split("\n")[1:]  # the header row is column hashes
    return [l.split("\t") for l in lines if l]


def norm(s: str) -> str:
    """For matching the rates' card and member names to carddatas: the masterdata writes 「夕霧\xa0綴理」 or
    「乙宗梢」 where the rates write 「夕霧 綴理」."""
    return re.sub(r"\s", "", s)


def utc(s: str) -> datetime:
    return datetime.strptime(s, "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc)


def iso(d: datetime) -> str:
    return d.strftime("%Y-%m-%dT%H:%M:%SZ")


# The game's service ended 2026-06-30 12:00 JST (03:00 UTC); the launcher rows still running then carry placeholder ends
SERVICE_END = datetime(2026, 6, 30, 3, 0, tzinfo=timezone.utc)
# Launcher banners that start together with more than one gacha: the gacha the image shows (its title is in the art;
# checked by eye 2026-12-19). 3154 / 3155 show two (a GRADUATION gacha beside 102ND LEGENDARY): the first is named.
LAUNCHER_GACHA = {
    3006: 1030137, 3009: 1040101, 3016: 1040201, 3023: 1040209, 3027: 1040301, 3039: 1040404, 3052: 1040421,
    3053: 1040422, 3054: 1040423, 3101: 1050101, 3102: 1050102, 3106: 1050108, 3107: 1050111, 3110: 1050201,
    3114: 1050208, 3118: 1050217, 3120: 1050219, 3121: 1050301, 3123: 1050305, 3127: 1050310, 3131: 1050316,
    3133: 1050320, 3137: 1050401, 3142: 1050414, 3148: 1050501, 3149: 1050502,
}


_ITEMS: dict[str, tuple[int, int]] | None = None


def item_of(name: str) -> tuple[int, int]:
    """A gift bonus item's id and rarity by its name (items.tsv, ItemsRecord: Id, Name, NameFurigana, ItemType,
    ItemCategory, Rarity, …; the gift items are 2003011–2003115, ItemType 1, ItemCategory 2): the rates carry only the
    name, and each of their 47 names is one row. Its icon is icon_item_<id:D7>, its frame icon_itemframe_item_<rarity:D2>."""
    global _ITEMS
    if _ITEMS is None:
        _ITEMS = {}
        for r in tsv("items.tsv"):
            if r[3] == "1" and r[4] == "2":
                _ITEMS.setdefault(r[1], (int(r[0]), int(r[5])))
    if name not in _ITEMS:
        sys.exit(f"gift item {name!r}: not in items.tsv")
    return _ITEMS[name]


def launchers(banners: list[dict]) -> list[list]:
    """The home menu's gacha button (HomeMenu's GachaButton: LauncherBannerImage, eDisplayPosition 3): which
    launcher_<ImageId:D4> it showed when (launcherbanners.tsv, LauncherBannersRecord: Id, DisplayPosition, ImageId,
    StartTime, EndTime; UTC), each with the gacha it advertised. The table names no gacha: the one starting at the same
    time, or LAUNCHER_GACHA where several do. [id, image, start, end, gacha]. The game shows the active row with the
    highest Id (SetRecordOnTime), so the page applies that rule to these spans."""
    by_start: dict[str, list[int]] = {}
    for b in banners:
        if b["start"]:
            by_start.setdefault(b["start"], []).append(b["id"])
    out = []
    for r in tsv("launcherbanners.tsv"):
        rid, pos, image = int(r[0]), int(r[1]), int(r[2])
        if pos != 3:
            continue
        start, end = utc(r[3]), min(utc(r[4]), SERVICE_END)
        same = by_start.get(iso(start), [])
        gacha = LAUNCHER_GACHA.get(rid) or (same[0] if len(same) == 1 else None)
        if gacha is None:
            sys.exit(f"launcher {rid}: no gacha for it ({same}); add it to LAUNCHER_GACHA")
        out.append([rid, image, iso(start), iso(end), gacha])
    return out


def term(d: datetime) -> int:
    """The school year (期) a time falls in: 103期 is April 2023 – March 2024, Japan time."""
    j = d.astimezone(JST)
    return j.year - 1920 - (1 if j.month < 4 else 0)


def ticket_entries(cards: dict, tickets: list[dict]) -> list[dict]:
    """The select tickets as the gacha screen lists them (GachaSceneController.SetGachaInfoList 0x4BC5C4C: each
    SelectTicketSeries the server sent becomes a GachaInfoData of InfoType 1; GachaTopUI.InitGachaBannerCarouselView
    0x4BD9B4C shows it while the time is between its StartTime and EndTime, `image_selectticket_banner_<id:D7>`; the list
    is sorted by OrderId, a gacha before a ticket at the same OrderId, 0x4BCC380). Which tickets the server sent (and
    whether `IsSaleSelectTicket`, the shop button) isn't in the dump: every ticket is listed, at its masterdata dates.
    The fields the banner strip, its filters and the top screen read: the dates (UTC; an end past FAR_FUTURE is none),
    the school year, OrderId, BgType (0 the top screen plays picture_selectticket_top_<id:D7>.usm, 1 shows
    image_selectticket_top_<id:D7>), the pickups (PickUpCardSeriesId_1..6) and their members, every member and rarity it
    offers, and the Description the 説明 button's page showed (a web page in the game, URL_GACHA_DESCRIPTION, which no
    dump has)."""
    choices = {t["id"]: t["cards"] for t in tickets}  # select_tickets' card lists (checked there: one card a row)
    out = []
    for r in tsv("selectticketseries.tsv"):
        tid = int(r[0])
        start, end = utc(r[12]), utc(r[13])
        featured = [int(x) for x in r[5:11] if x not in ("", "0")]
        pool = choices[tid]
        rarities = sorted({cards[c]["r"] for c in pool}, key=RARITY_RANK.index)
        out.append({
            # (the masterdata writes a line break as the two characters \\n: 4030002–4030004)
            "id": tid, "title": r[1], "desc": r[2].replace("\\n", "\n"), "start": iso(start), "end": iso(end) if end.year < FAR_FUTURE else None,
            "sort": iso(start), "term": term(start), "order": int(r[4]), "bg": int(r[11]),
            "top": rarities[0], "rarities": rarities, "featured": featured,
            "fm": sorted({m for c in featured if c in cards for m in cards[c]["m"]}),
            "members": sorted({m for c in pool for m in cards[c]["m"]}),
            "limited": sorted({cards[c]["lt"] for c in featured if c in cards and cards[c]["lt"]}),
        })
    return out


def home_bgms() -> list[list]:
    """The home screen's BGM by period (HomeBgmsRecord: Id, DaytimeBgmId, NighttimeBgmId, StartTime, EndTime; UTC), which
    the shop plays too: SceneChanger scene 18 (the shop) isn't one of BgmPlayManager.PlaySceneChange's (0x4CA423C) keep or
    Grand Prix scenes, so it calls PlayHome, GameDefine.GetHomeBGM (0x3F1B230): the row whose period holds the time, its
    daytime cue from 06:00 to 17:59 local time, else its nighttime one (bgm_home_<id:D7>). [start, end, day, night]."""
    return [[iso(utc(r[3])), iso(utc(r[4])), int(r[1]), int(r[2])] for r in tsv("homebgms.tsv")]


def select_tickets(add_card) -> list[dict]:
    """The select tickets (docs/gacha.md, "Select tickets"): SelectTicketSeriesRecord (Id, ExchangeTicketName,
    Description, ExchangeTicketId (its item), OrderId, PickUpCardSeriesId_1..6, BgType, StartTime, EndTime,
    IsVisibleEndTime) and the cards each can be exchanged for (SelectTicketExchangeRateRecord: Id, SelectTicketSeriesId,
    ExchangeItemType (2: a card, on all 1,947 rows), ExchangeItemId (a carddatas id), ExchangeItemQuantity, StartTime,
    EndTime), in the masterdata's order. And how the game gave each one out, where its masterdata says: the reward
    tables that name the ticket's item (login bonuses, event missions, grade rewards, rhythm-game class missions, chapter
    point rewards, a gacha's pull-count prize, the item exchange); the rest (anniversary gifts, shop packs, the
    membership) came from the server, which no dump has."""
    item_rarity = {int(r[0]): int(r[5]) for r in tsv("items.tsv")}
    item_name = {int(r[0]): r[1] for r in tsv("items.tsv")}
    choices: dict[int, list[int]] = defaultdict(list)
    for r in tsv("selectticketexchangerate.tsv"):
        if r[2] != "2" or r[4] != "1":
            sys.exit(f"selectticketexchangerate {r[0]}: item type {r[2]} ×{r[4]}, not one card")
        choices[int(r[1])].append(add_card(int(r[3]) // 10))
    # where each ticket item came from (RewardType 3: an item)
    login_name = {int(r[2]): r[1] for t in ("loginbonuses.tsv", "eventloginbonuses.tsv") for r in tsv(t)}
    mission_name = {int(r[0]): r[1] for r in tsv("eventmissionseries.tsv")}
    grade_num = {int(r[0]): int(r[1]) for r in tsv("graderewards.tsv")}
    class_row = {int(r[0]): r for r in tsv("rhythmgameclassdatas.tsv")}
    chapter_of = {int(r[0]): (int(r[1]), int(r[2])) for r in tsv("chapterpointrewards.tsv")}
    chapter_name = {int(r[0]): r[1] for r in tsv("chapters.tsv")}
    prize_of = {int(r[0]): (int(r[1]), int(r[2])) for r in tsv("gachaprizes.tsv")}
    sources: dict[int, list[dict]] = defaultdict(list)

    def add(item: int, src: dict) -> None:
        if src not in sources[item]:
            sources[item].append(src)

    for r in tsv("loginbonusrewarddatas.tsv"):  # Id, LoginBonusRewardSeriesId, DayCount, RewardType, RewardId, RewardNum
        if r[3] == "3":
            add(int(r[4]), {"k": "login", "n": login_name.get(int(r[1]), ""), "day": int(r[2])})
    for r in tsv("eventmissionrewards.tsv"):  # Id, EventMissionSeriesId, EventMissionsId, RewardCategory, RewardType, ItemsId, RewardNum
        if r[4] == "3":
            add(int(r[5]), {"k": "mission", "n": mission_name.get(int(r[1]), "")})
    for r in tsv("graderewarddatas.tsv"):  # Id, GradeRewardsId, RewardType, RewardItemId, RewardNum
        if r[2] == "3":
            add(int(r[3]), {"k": "grade", "v": grade_num[int(r[1])]})
    for r in tsv("rhythmgameclassmissionrewards.tsv"):  # Id, RhythmGameClassDatasId, RewardType, RewardItemId, RewardNum
        if r[2] == "3":
            # RhythmGameClassDatasRecord: Id, Name, RhythmGameConditionType (1 clears, 2 total score, 3 high score), ClassesId
            c = class_row[int(r[1])]
            add(int(r[3]), {"k": "class", "n": c[1], "v": int(c[2])})
    for r in tsv("chapterpointrewarddetails.tsv"):  # Id, ChapterPointRewardsId, RewardType, RewardItemId, RewardNum
        if r[2] == "3":
            ch, pt = chapter_of[int(r[1])]
            add(int(r[3]), {"k": "chapter", "n": chapter_name.get(ch, ""), "v": pt})
    for r in tsv("gachaprizedatas.tsv"):  # Id, GachaPrizeId, ItemType, ItemId, ItemNum
        if r[2] == "3":
            g, n = prize_of[int(r[1])]
            # `p`: the prize (GachaPrizesRecord.Id), so a save that received it before prizes kept items gets its ticket
            add(int(r[3]), {"k": "prize", "g": g, "v": n, "p": int(r[1])})
    for r in tsv("itemexchanges.tsv"):  # Id, Category, ProductItemType, ProductItemId, ProductItemNum, MaterialItemType, MaterialItemId, MaterialItemNum
        if r[2] == "3":
            add(int(r[3]), {"k": "exchange", "n": item_name.get(int(r[6]), ""), "v": int(r[7])})
    out = []
    for r in tsv("selectticketseries.tsv"):
        tid, item = int(r[0]), int(r[3])
        # what the exchange shows: the name, the item's icon and frame, the cards (the time left, IsVisibleEndTime, is left
        # out: there's no clock here)
        t = {"id": tid, "item": item, "r": item_rarity.get(item, 0), "name": r[1], "cards": choices.get(tid, [])}
        if sources.get(item):
            t["from"] = sources[item]
        if not t["cards"]:
            sys.exit(f"select ticket {tid}: no cards")
        out.append(t)
    return out


FACE_RECTS = ROOT / "scripts" / "gacha_face_rects.json"
# what face_box takes from the pull's scene (5.1.0): card_open_front's tilt (scene.json, its euler z, where every clip
# leaves it) and the mask's sprite, image_gacha_card_back (anim-art.json: 720 × 990 px at 100, pivot centred);
# export_gacha_art.py --set face checks them against the exported scene before it crops
FACE_TILT_DEG = 5.000002
CARD_BACK_UNITS = (7.2, 9.9)


def face_box(fc: list[int] | None, w: int = 1728, h: int = 1120) -> list[int]:
    """The part of a card's full art (image_card_full: 1728 × 1120 px at 100 a unit, pivot centred, for all but a few
    cards, whose sizes export_gacha_art.py --set face records in FACE_RECTS) the pull's card shape can show, in its pixels
    from the top left: [x0, y0, x1, y1], 8 px of margin round it. The mask is the card back (image_gacha_card_back,
    720 × 990 px, pivot centred) on card_open_front, the art its child placed by CardFullFocusView3d.Apply
    (src/gacha/anim/cardFocus.ts: the cover fit c of the mask's and the art's world bounds along y with the card's 5°
    tilt, the offset and the scale); the clips move card_open_front, which carries both, and only switch the art on and
    off, so this region is all of it the pull ever shows. export_gacha_art.py --set face writes it
    (card-face/<card id>.webp) at the game's resolution; the pull draws it with its pivot moved so it lands where the
    whole art would."""
    x, y, s = fc or [0, 0, 0]
    scale = (s / 10000 + 100) / 100 if fc else 1
    bw, bh = CARD_BACK_UNITS
    # the cover fit along y: every face art is wider than the card's shape (cardFocus.ts picks the axis by the aspects)
    assert w / h > bw / bh, f"a {w} × {h} art is narrower than the card: cardFocus fits it along x, which this doesn't"
    sin, cos = math.sin(math.radians(FACE_TILT_DEG)), math.cos(math.radians(FACE_TILT_DEG))
    c = (sin * bw + cos * bh) / (sin * w / 100 + cos * h / 100)
    k = scale * c
    ox, oy = (x / 1e6) * w / 100 * c, (y / 1e6) * h / 100 * c
    margin = 8
    return [
        max(0, math.floor(w / 2 + (-bw / 2 - ox) / k * 100 - margin)),
        max(0, math.floor(h / 2 - (bh / 2 - oy) / k * 100 - margin)),
        min(w, math.ceil(w / 2 + (bw / 2 - ox) / k * 100 + margin)),
        min(h, math.ceil(h / 2 - (-bh / 2 - oy) / k * 100 + margin)),
    ]


def main() -> None:
    rarity_name = {int(r[0]): r[1] for r in tsv("cardrarities.tsv")}
    petal = {rarity_name[int(r[1])]: int(r[2]) for r in tsv("petalcoinexchangerate.tsv")}
    limit_break = {int(r[1]): int(r[3]) for r in tsv("limitbreakmaterialrate.tsv")}
    # the 解放Pt. a card needs to reach its last limit break: CardLimitBreakMaterialsRecord (Id, CardSeriesId,
    # LimitBreakTimes, CostItemsId, CostNum), summed per series, as PetalCoinExchangeInfo's limitBreakTotalNum
    # (.ctor 0x40D2478: Enumerable.Sum over the card's records); the petal exchange sells up to that
    limit_break_max: dict[int, int] = defaultdict(int)
    # and each limit break's own cost in order (LimitBreakTimes 1, 2, …): the 解放 popup adds up the steps it takes
    # (TPopupTrainingLimitBreak.CreateTmpRequireItemList); 4 breaks for every rarity in 5.1.0 (R 25 each, SR 50, BR 75,
    # UR/LR/mUR 100, DR 200)
    # (keyed by LimitBreakTimes, so a break with two material rows stays one break)
    limit_break_steps: dict[int, dict[int, int]] = defaultdict(lambda: defaultdict(int))
    for r in tsv("cardlimitbreakmaterials.tsv"):
        limit_break_max[int(r[1])] += int(r[4])
        limit_break_steps[int(r[1])][int(r[2])] += int(r[4])
    limit_break_costs = {s: [c for _, c in sorted(steps.items())] for s, steps in limit_break_steps.items()}
    # the petal coin exchange's unit prices (PetalExchangeRatesRecord: Id, Rarity, Price, ExchangeLimitLower,
    # ExchangeLimitUpper): per rarity, [lower, upper, price] by how many 解放Pt. the card has had from it
    # (PetalCoinExchangeInfo.GetNextCost 0x40D0D80)
    petal_rates: dict[str, list[list[int]]] = defaultdict(list)
    for r in sorted(tsv("petalexchangerates.tsv"), key=lambda r: (int(r[1]), int(r[3]))):
        petal_rates[rarity_name[int(r[1])]].append([int(r[3]), int(r[4]), int(r[2])])
    series_limited = {int(r[0]): int(r[11]) for r in tsv("cardseries.tsv") if r[11].isdigit()}

    # carddatas: Id, CardSeriesId, Name, Description (the member), CharactersId, Rarity, EvolveTimes, …
    carddatas = tsv("carddatas.tsv")
    by_key: dict[tuple[str, str, str], set[int]] = defaultdict(set)
    series_info: dict[int, tuple[str, str, int, str]] = {}
    # Style (column 8, 1–4): which rarity frame the card wears (image_card_frame_small_<rarity:D2>_<style:D2>; BR has
    # only frames 02 and 04 and only styles 2 and 4, mSR only 02/03 and 2/3)
    style: dict[int, int] = {}
    rarity_no: dict[int, int] = {}
    # a series' first card (its lowest carddatas id): what a pull gives, and whose art the lists show. Most start at
    # evolution 0 (series × 10); BR, LR and a few others at 1 (1021901 → 10219011)
    first_card: dict[int, int] = {}
    member_names: dict[int, Counter] = defaultdict(Counter)
    for r in carddatas:
        cid, series, rarity = int(r[4]), int(r[1]), rarity_name.get(int(r[5]), r[5])
        by_key[(norm(r[2]), norm(r[3]), rarity)].add(series)
        series_info.setdefault(series, (r[2], r[3], cid, rarity))
        first_card[series] = min(first_card.get(series, int(r[0])), int(r[0]))
        style.setdefault(series, int(r[8]))
        rarity_no.setdefault(series, int(r[5]))
        if "＆" not in r[3]:
            member_names[cid][r[3].replace("\xa0", " ")] += 1
    member_ja = {cid: names.most_common(1)[0][0] for cid, names in member_names.items()}
    # CharactersRecord (dump.cs TypeDefIndex 11787; characters.tsv: Id, NameLast, NameFirst, …, ContainedCharacters at
    # index 21, counting from 0): a duo or trio card's character (1020, 1030, 1044, 1053) lists its members, "1021,1022,1023". 1053's,
    # 1054 Maika and 1055 Aoi (the 106th term), have no card of their own (B.G.P. 撮影係 is theirs, #477), so their
    # names come from NameLast and NameFirst
    chara_rows = {int(r[0]): r for r in tsv("characters.tsv")}
    contained = {cid: [int(x) for x in r[21].split(",")] for cid, r in chara_rows.items() if r[21].strip()}
    for m in {m for ms in contained.values() for m in ms} - member_ja.keys():
        member_ja[m] = " ".join(n for n in chara_rows[m][1:3] if n)

    def members_of(cid: int) -> list[int]:
        """A card's members: a duo or trio card's own, else its character."""
        return contained.get(cid, [cid])

    # GachaSeriesRecord: Id, GachaSeriesName, Description, GachaType, LimitedGachaCount, LimitedGachaResetType,
    # GachaExchangePointId, ExchangePointNoticeNum, ExchangePointLockFlag, OrderId, FilterType,
    # PickUpCardSeriesId_1, PickUpCardBonusItemQuantity_1, … _6, BgType, StartTime, EndTime, NoticeText,
    # GachaTimeLimitType, AvailableTime, GachaStartBgm, IsGachaPrize
    series_rows = {int(r[0]): r for r in tsv("gachaseries.tsv")}

    # Gift bonus / giftless gachas: Id, SingleGachaPrice, SingleGachaPopId, ConsectiveGachaPrice, ConsectiveGachaTimes,
    # ConsectiveGachaPopId, PaidSIsCaOnlyGachaFlag, PaidSIsCaOnlyGachaPrice, PaidSIsCaOnlyGachaTimes, …,
    # LimitedPaidGachaCount, LimitedPaidGachaResetType, …
    prices: dict[int, dict] = {}
    for table, gift in (("giftbonusgachas.tsv", True), ("giftlessgachas.tsv", False)):
        for r in tsv(table):
            p: dict = {"gift": gift}
            if int(r[1]):
                p["single"] = int(r[1])
            if int(r[3]):
                p["multi"] = [int(r[3]), int(r[4])]
            # each button's pop (GachaInfoData.GetGachaPopId: image_gacha_pop_<id:D3> over the button), and for the
            # paid-only gachas the button's own picture (LimitedPaidButtonDesignType: image_limited_paid_gacha_button)
            pops = {k: int(r[i]) for k, i in (("one", 2), ("ten", 5), ("paid", 10)) if int(r[i])}
            if pops:
                p["pops"] = pops
            if int(r[13]):
                p["paidButton"] = int(r[13])
            if int(r[6]):
                p["paid"] = [int(r[7]), int(r[8])]
                if int(r[11]):
                    # how many times, and LimitedPaidGachaResetType: 1 a day (the notice: resets at 04:00), 0 ever
                    p["paidLimit"] = [int(r[11]), int(r[12])]
            prices[int(r[0])] = p
    # Ticket-only gachas: Id, GachaTicketId, TicketNum, ConsectiveGachaTimes, …
    for r in tsv("ticketonlygachas.tsv"):
        prices[int(r[0])] = {"gift": False, "ticket": [int(r[1]), int(r[2]), int(r[3])], **({"pops": {"ticket": int(r[5])}} if int(r[5]) else {})}

    # Pull-count prizes, on the banners whose IsGachaPrize is 1 (1050318 and 1050408 in 5.1.0): GachaPrizesRecord (Id,
    # GachaSeriesId, GachaPlayCount, OrderId) one per count, each with its GachaPrizeDatasRecord rows (Id, GachaPrizeId,
    # ItemType, ItemId, ItemNum, OrderId). The prize list (TPopupGachaPrizeList.InitAsync 0x4C05324) orders a banner's
    # prizes by OrderId and keeps each prize's items in their table order. Each item as [id, quantity, rarity, name]:
    # its icon is icon_item_<id:D7> in icon_itemframe_item_<rarity:D2> (ItemsRecord.GetItemIconAddress 0x4ECAF6C,
    # GetFrameItemAddress 0x4ECAEE8)
    item_rows = {int(r[0]): r for r in tsv("items.tsv")}
    prize_items: dict[int, list[list]] = defaultdict(list)
    for r in tsv("gachaprizedatas.tsv"):
        # ItemType 1 (items) and 3 (スタイルPt., the select ticket) both name an items.tsv row in 5.1.0 (their own
        # ItemType column is 3 for those two too); anything else would need another table
        if r[2] not in ("1", "3") or int(r[3]) not in item_rows:
            sys.exit(f"gachaprizedatas {r[0]}: ItemType {r[2]}, item {r[3]} isn't an items.tsv row")
        it = item_rows[int(r[3])]
        prize_items[int(r[1])].append([int(r[3]), int(r[4]), int(it[5]), it[1].replace("\xa0", " ")])
    prizes: dict[int, list[list]] = defaultdict(list)
    for r in sorted(tsv("gachaprizes.tsv"), key=lambda r: int(r[3])):
        prizes[int(r[1])].append([int(r[0]), int(r[2]), prize_items[int(r[0])]])

    # ExchangePointRateRecord: Id, ExchangePointId, ExchangeItemType (2: a card), ExchangeItemId (a carddatas id),
    # ExchangeItemQuantity, ExchangePrice, LimitedCount, StartTime, EndTime, GachaSeriesId, BonusItemQuantity
    exchange: dict[int, list[dict]] = defaultdict(list)
    for r in tsv("exchangepointrate.tsv"):
        if r[2] != "2":
            sys.exit(f"exchangepointrate {r[0]}: item type {r[2]}, not a card")
        e = {"card": int(r[3]) // 10, "price": int(r[5])}
        if int(r[6]):
            e["limit"] = int(r[6])
        exchange[int(r[1])].append(e)

    details: dict[int, dict] = {}
    with zipfile.ZipFile(DETAILS) as z:
        for name in z.namelist():
            if m := re.fullmatch(r"gacha_details/(\d+)\.json", name):
                details[int(m[1])] = json.loads(z.read(name))
    if details.keys() != series_rows.keys():
        sys.exit(f"gacha_details and gachaseries differ: {sorted(details.keys() ^ series_rows.keys())}")

    cards: dict[int, dict] = {}
    # for the pull animation's UR cut-in: its background (CardGetMovieSettingsRecord.UrCardEffectBackgroundId, keyed by
    # the carddatas id) and the unit logo (UnitCharactersRecord.UnitsId of the card's character; unit 100, the whole
    # club, has no image_gacha_unit_logo, so the member's other unit)
    # and when its card info comes up once the get movie starts (CardInfoDisplayStartTimeSeconds, in milliseconds
    # despite its name: ShowCardInfo's Observable.Timer reads it as ms); every row's CardInfoPositionType is 3 (bottom left)
    movie_rows = tsv("cardgetmoviesettings.tsv")
    effect_bg = {int(r[0]): int(r[3]) for r in movie_rows}
    info_ms = {int(r[0]): int(r[2]) for r in movie_rows}
    chara_color = {cid: r[9] for cid, r in chara_rows.items() if re.fullmatch(r"#[0-9a-fA-F]{6}", r[9])}
    carddata_row = {int(r[0]): r for r in tsv("carddatas.tsv")}
    skill_icon = {int(r[0]): int(r[2]) for r in tsv("cardskillseries.tsv")}
    skill_cost = {int(r[1]): int(r[3]) for r in tsv("cardskills.tsv") if r[2] == "1"}
    # where the pull animation crops the card's full art (CardCoordinatesRecord: Id, CardDatasId, CardCoordSceneType,
    # XCoord, YCoord, Scale; GetCardAnimationSceneController.InitializeGachaAnimation picks the row whose CardDatasId is
    # the card's and whose scene type is 4, CardGetAnimation; the cells hold int32s written unsigned)
    def s32(v: str) -> int:
        n = int(v)
        return n - (1 << 32) if n >= 1 << 31 else n
    focus = {int(r[1]): [s32(r[3]), s32(r[4]), s32(r[5])] for r in tsv("cardcoordinates.tsv") if r[2] == "4"}
    # the face cards whose full art isn't 1728 × 1120 (export_gacha_art.py --set face writes them)
    face_rects = json.loads(FACE_RECTS.read_text()) if FACE_RECTS.exists() else {}

    unit_of: dict[int, int] = {}
    for r in tsv("unitcharacters.tsv"):
        if r[1] != "100":
            unit_of.setdefault(int(r[2]), int(r[1]))

    def card_id(c: dict) -> int:
        found = by_key.get((norm(c["name"]), norm(c["description"]), c["rarity"]), set())
        if len(found) != 1:
            sys.exit(f"card {c['rarity']} {c['name']} / {c['description']}: {len(found)} carddatas series")
        return add_card(next(iter(found)))

    def add_card(s: int) -> int:
        """The card table's entry for a series (what the result, the reveal and the lists draw)."""
        if s not in cards:
            name, desc, cid, rarity = series_info[s]
            cards[s] = {"name": name, "c": first_card[s], "f": f"{rarity_no[s]:02d}_{style[s]:02d}", "m": members_of(cid), "r": rarity,
                        "lt": LIMITED.get(series_limited.get(s, 0), None), "lb": limit_break.get(s, 0), "ch": cid}
            if limit_break_max.get(s):
                cards[s]["lbMax"] = limit_break_max[s]
                cards[s]["lbc"] = limit_break_costs[s]
            # CardView's top-left corner (GachaCardResultCell.Initialize -> CardView.Initialize): the skill's icon
            # (CardSkillSeriesRecord.SkillIcon: icon_skill_<id:D8>), its AP cost at skill level 1 (CardSkillsRecord.SkillCost,
            # as OnGachaExecute fills GachaCardResultData.SkillCost) in the card's mood's digits
            # (spriteasset_card_view_num_card_ap_<Mood>); carddatas: Mood column 9, SkillSeriesId column 21
            row = carddata_row[first_card[s]]
            ssid = int(row[21])
            cards[s]["sk"] = skill_icon[ssid]
            cards[s]["md"] = int(row[9])
            cards[s]["ap"] = skill_cost[ssid]
            # the card info's name colour (GachaCardInfo.SetInfo: the character's CharactersRecord colour)
            if cid in chara_color:
                cards[s]["col"] = chara_color[cid]
            if first_card[s] in effect_bg:
                cards[s]["ebg"] = effect_bg[first_card[s]]
                cards[s]["info"] = info_ms[first_card[s]]
            if cid in unit_of:
                cards[s]["unit"] = unit_of[cid]
            # CardFullFocusView3d.SetFocus(XCoord, YCoord, Scale); none: SetFocusDefault (every gacha card has one, 5.1.0)
            if first_card[s] in focus:
                cards[s]["fc"] = focus[first_card[s]]
            # the part of the art the pull shows, for the cards whose face it shows (R, SR: no get movie)
            if first_card[s] not in effect_bg:
                w, h = face_rects.get(str(first_card[s]), [1728, 1120])
                cards[s]["fb"] = face_box(focus.get(first_card[s]), w, h)
                if (w, h) != (1728, 1120):
                    cards[s]["fs"] = [w, h]
        return s

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    banners = []
    last_start: datetime | None = None
    for gid in sorted(series_rows):
        r, d = series_rows[gid], details[gid]
        start, end = utc(r[24]), utc(r[25])
        tiers = []
        for t in d["rates"]:
            total = sum(c["odds"] for c in t["cards"])
            if total != 10_000_000:
                sys.exit(f"{gid} slots {t['min']}–{t['max']}: card odds add up to {total}")
            tiers.append({
                "min": t["min"], "max": t["max"],
                "rarities": [[x["name"], x["odds"]] for x in t["rarities"]],
                "cards": [[card_id(c), c["odds"]] + ([1] if c["pickup"] else []) for c in t["cards"]],
                # [name, quantity, odds, rank (the result's 1等–6等 badge), item id, item rarity (its icon's frame)]
                "items": [[x["name"], x["quantity"], x["odds"], x.get("rank", 0), *item_of(x["name"])] for x in t.get("items", [])],
            })
        notice = json.loads(d["notice"]) if d["notice"] else {}
        pool = sorted({s for t in tiers for s, *_ in t["cards"]})
        # the rates' pickup flag marks every rate-up card (SRs too); PickUpCardSeriesId_1..6 are the ones the banner
        # features, in the game's order
        pickups = sorted({s for t in tiers for s, _, *p in t["cards"] if p})
        featured = [int(r[i]) for i in range(11, 23, 2) if int(r[i])] or pickups
        if missing := [s for s in featured if s not in cards]:
            sys.exit(f"{gid}: featured cards {missing} aren't in its rates")
        last = tiers[-1]
        guaranteed = [n for n, o in last["rarities"] if o == 10_000_000]
        # 「10枚目がUR確定となり、カードに対応した解放Pt.×300を獲得できます」: only the notice says it
        bonus_lb = None
        for msg in notice.get("noteMessages", []) + notice.get("mainMessages", []):
            if m := re.search(r"10枚目が\w+確定となり、カードに対応した解放Pt\.×(\d+)", msg):
                bonus_lb = int(m[1])
        exchange_id = int(r[6])
        dates_known = start.year < FAR_FUTURE
        sort_start = start if dates_known else last_start
        if dates_known:
            last_start = start
        # every rarity a purchase can give, rarest first (1050317's UR is only in its 10th slot)
        tops = sorted({n for t in tiers for n, _ in t["rarities"]}, key=RARITY_RANK.index)
        price = prices.get(gid)
        kinds = []
        if price is None:
            sys.exit(f"{gid}: in no price table")
        if "ticket" in price:
            kinds.append("ticket")
        elif "single" not in price and "multi" not in price:
            kinds.append("paid")
        if guaranteed:
            kinds.append("guaranteed")
        if "STANDARD" in r[1]:
            kinds.append("standard")
        limited = sorted({cards[s]["lt"] for s in featured if cards[s]["lt"]})
        b = {
            "id": gid, "title": d["title"], "short": r[2],
            "start": iso(start) if dates_known else None, "end": iso(end) if end.year < FAR_FUTURE else None,
            "sort": iso(sort_start), "term": term(sort_start), "order": int(r[9]), "bg": int(r[23]),
            "top": tops[0], "rarities": tops, "price": price, "kinds": kinds, "limited": limited,
            "featured": featured, "fm": sorted({m for s in featured for m in cards[s]["m"]}),
            "members": sorted({m for s in pool for m in cards[s]["m"]}),
        }
        if exchange_id:
            b["exchange"] = [exchange_id, int(r[7])]
        if r[30] == "1":
            if not prizes.get(gid):
                sys.exit(f"{gid}: IsGachaPrize but no gachaprizes rows")
            b["prize"] = 1
        if guaranteed:
            b["guaranteed"] = guaranteed[0]
        # the pull's own BGM (GachaStartBgm: bgm_gacha_start_<id:D7>, InitializeGachaAnimation); 0 plays the default
        if int(r[29]):
            b["startBgm"] = int(r[29])
        banners.append(b)
        out = {"id": gid, "title": d["title"], "tiers": tiers, "notice": notice,
               "exchange": exchange.get(exchange_id, []) if exchange_id else []}
        if bonus_lb:
            out["bonusLimitBreak"] = bonus_lb
        if r[30] == "1":
            out["prizes"] = prizes[gid]
        (OUT_DIR / f"{gid}.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n")

    # the select tickets: their cards join the card table (87 of them were never in a gacha: GP PRIZE cards and a few
    # others), so the result, the reveal, the history and the exporters (art, skill icons, voices) cover them
    gacha_cards = set(cards)
    tickets = select_tickets(add_card)
    OUT_TICKETS.write_text(json.dumps({"tickets": tickets}, ensure_ascii=False, separators=(",", ":")) + "\n")
    print(f"{len(tickets)} select tickets ({sum(len(t['cards']) for t in tickets)} choices, {len(set(cards) - gacha_cards)} cards no gacha had) -> "
          f"{OUT_TICKETS.relative_to(ROOT)} ({OUT_TICKETS.stat().st_size // 1024} KB)")

    # every card series, for the card viewer
    with_art: set[int] = set()
    with BUNDLE_INDEX.open() as fh:
        for line in fh:
            for c in json.loads(line)["containers"]:
                if m := re.fullmatch(r"image_card_full_(\d{8})", c):
                    with_art.add(int(m[1]))
    ids_of: dict[int, list[int]] = defaultdict(list)
    for r in carddatas:
        ids_of[int(r[1])].append(int(r[0]))
    movies = {int(l.split("\t")[0]) // 10 for l in (MASTER / "cardgetmoviesettings.tsv").read_text().split("\n")[1:] if l}
    con = sqlite3.connect(f"file:{RES_CATALOG}?mode=ro", uri=True)
    home = {int(r[0][16:-4]) for r in con.execute("select label from record where label like 'picture_ur_home_%.usm'")}
    featured_in: dict[int, list[int]] = defaultdict(list)
    pool_of: dict[int, list[int]] = defaultdict(list)
    for b in banners:
        for c in b["featured"]:
            featured_in[c].append(b["id"])
    for gid in sorted(series_rows):
        for t in json.loads((OUT_DIR / f"{gid}.json").read_text())["tiers"][:1]:
            for c, *_ in t["cards"]:
                pool_of[c].append(gid)
    all_cards = {}
    # Get movie (MovieType 1 in the card gallery). OverrideBgm 1 is the standard cue; the other cues for playable
    # movies share audio with bgm_gacha_start files (docs/card-viewer.md, "Get movie BGM").
    style_movies = master_rows("StyleMovies")
    get_movie_bgm = {
        int(r["CardSeriesId"]): int(r["OverrideBgm"])
        for r in style_movies
        if r["MovieType"] == "1" and int(r["OverrideBgm"]) > 1 and int(r["CardSeriesId"]) in movies
    }
    # The training movie's BGM (MovieType 2; a MovieType 3 row has the same value). The 26 DR cards set 10000001
    # (Link-Like System) and the 11 URs with their own get movie BGM repeat it. Every other card has 0, so no BGM plays
    # (docs/card-viewer.md, "Get movie BGM")
    train_bgm = {int(r["CardSeriesId"]): int(r["OverrideBgm"]) for r in style_movies if r["MovieType"] == "2" and int(r["OverrideBgm"]) > 1}
    # the card page plays it for the voice message too (the MovieType 3 row), so the two must agree; a training row of 1
    # (a cue the game would play, which > 1 drops) stops the build too
    for r in style_movies:
        if r["MovieType"] in ("2", "3") and int(r["OverrideBgm"]) != train_bgm.get(int(r["CardSeriesId"]), 0):
            sys.exit(f"{r['CardSeriesId']}: StyleMovies' training row {r['MovieType']} sets OverrideBgm {r['OverrideBgm']}, not {train_bgm.get(int(r['CardSeriesId']), 0)}")
    full_art = ROOT / "public" / "assets" / "gacha" / "card-full"
    one_art = 0
    for sid in sorted(series_info):
        art = sorted(c for c in ids_of[sid] if c in with_art)
        if not art:
            continue  # 1010400, 1010500: 「？？？」 placeholders with no art
        homes = sorted(c for c in ids_of[sid] if c in home)
        # a series whose first and last art are the same picture has no art of its own after training: the game ships it
        # twice (every LR, DR and BR, whose art starts at evolution 1, and a few URs; 64 series in 5.1.0, byte-identical
        # once exported, their two home movies the same frames too), so it gets one art, one home movie and no 特訓前 / 特訓後
        # switch. Read off the exported full art (export_gacha_art.py --set full); without it both stay
        if len(art) > 1:
            a, b = full_art / f"{art[0]}.webp", full_art / f"{art[-1]}.webp"
            if a.exists() and b.exists() and a.read_bytes() == b.read_bytes():
                art, homes = art[:1], homes[:1]
                one_art += 1
            elif not (a.exists() and b.exists()):
                print(f"[warn] {sid}: no exported full art to compare ({full_art}); keeping both", file=sys.stderr)
        name, desc, cid, rarity = series_info[sid]
        all_cards[str(sid)] = {
            "name": name, "m": members_of(cid),
            "r": rarity, "f": f"{rarity_no[sid]:02d}_{style[sid]:02d}",
            "lt": LIMITED.get(series_limited.get(sid, 0), None), "art": [art[0], art[-1]] if len(art) > 1 else art,
            **({"movie": 1} if sid in movies else {}),
            **({"getBgm": get_movie_bgm[sid]} if sid in get_movie_bgm else {}),
            **({"trainBgm": train_bgm[sid]} if sid in train_bgm else {}),
            # its home movies (picture_ur_home), before and after training
            **({"home": homes} if homes else {}),
            **({"fb": featured_in[sid]} if featured_in.get(sid) else {}),
            **({"pool": pool_of[sid]} if pool_of.get(sid) else {}),
            # its limit breaks' costs in 解放Pt., in order (the 解放 popup on its page)
            **({"lbc": limit_break_costs[sid]} if limit_break_costs.get(sid) else {}),
        }
    # each card's own page data (public/data/cards/<series>.json) and what the list filters and sorts on
    details = CardDetails({b["id"]: b["start"] for b in banners if b["start"]})
    for sid, entry in all_cards.items():
        entry.update(details.write(int(sid), entry))
    card_members = sorted({m for c in all_cards.values() for m in c["m"]})
    # each member's own colour (CharactersRecord's, characters.tsv column 10), which the game's CommonCharaIcon frames
    # her face in (UpdateIcon: ColorUtility.TryParseHtmlString of it on imageFrame): the collection's member column
    member_colors = {str(m): chara_color[m] for m in card_members if m in chara_color}
    OUT_CARDS.write_text(json.dumps({"members": {str(m): member_ja[m] for m in card_members if m in member_ja}, "colors": member_colors, "cards": all_cards}, ensure_ascii=False, separators=(",", ":")) + "\n")
    print(f"{len(all_cards)} card series ({one_art} with one art) -> {OUT_CARDS.relative_to(ROOT)} ({OUT_CARDS.stat().st_size // 1024} KB)")

    used = sorted({m for c in cards.values() for m in c["m"]})
    index = {
        "members": {str(m): member_ja[m] for m in used},
        "colors": {str(m): chara_color[m] for m in used if m in chara_color},
        "petal": petal,
        "petalRates": dict(petal_rates),
        "cards": {str(s): c for s, c in sorted(cards.items())},
        "banners": banners,
        "tickets": ticket_entries(cards, tickets),
        "homeBgm": home_bgms(),
        "launcher": launchers(banners),
    }
    OUT_INDEX.write_text(json.dumps(index, ensure_ascii=False, separators=(",", ":")) + "\n")
    # the "on this date" gacha buttons (src/gacha/onThisDay.ts: the gacha page's This day section, the front page's
    # menu): the launcher rows and their gachas' titles, small enough not to load the catalog for them
    title = {b["id"]: b["title"] for b in banners}
    OUT_LAUNCHER.write_text(json.dumps({"rows": index["launcher"], "titles": {str(r[4]): title[r[4]] for r in index["launcher"]}},
                                       ensure_ascii=False, separators=(",", ":")) + "\n")
    print(f"{len(banners)} banners, {len(cards)} cards, {len(used)} members -> {OUT_INDEX.relative_to(ROOT)}, "
          f"{OUT_DIR.relative_to(ROOT)}/ ({OUT_INDEX.stat().st_size // 1024} KB index)")
    write_calendar(banners)


def write_calendar(banners: list[dict]) -> None:
    """The calendar page's banners (calendar.html, src/calendar/; docs/ui.md "Calendar"), without the prices, card
    lists and order the simulator needs, and the school years (期) as the game switched them: generations.tsv
    (GenerationsRecord: Id, Name, StartTime, EndTime, EditOnlyDisplay, OrderId; UTC), the rows that aren't
    EditOnlyDisplay (the deck editor's 105期ft.梢 and the like). 104期 began 2024-04-13 12:00 UTC (21:00 JST), not on
    1 April. The table has no 106期: 105期 ends 2026-03-31 14:59:59 UTC."""
    terms = [{"id": int(r[0]), "name": r[1], "start": iso(utc(r[2])), "end": iso(utc(r[3]))}
             for r in tsv("generations.tsv") if r[4] == "0"]
    # CharactersRecord (dump.cs 409614): Id, NameLast, NameFirst, LatinAlphabetNameLast, LatinAlphabetNameFirst,
    # GenerationsId, SeriesType, IconOrderId, CharacterVoice, ThemeColor, Introduction, ShowSeasonFanLvStartTime, …:
    # when a member's fan level began to show, i.e. she was in the game (Rurino 2023-07-26, Megumi 2023-08-25, the
    # 104th 2024-04-12 15:00 UTC, the 105th 2025-04-09 15:00 UTC; 2022-12-31 for the first four). The calendar shows a
    # birthday from then on, and on after a member graduated: Kozue's, Tsuzuri's and Megumi's banners ran in 105期 too.
    joined = {r[0]: iso(utc(r[11])) for r in tsv("characters.tsv") if r[5] in ("102", "103", "104", "105")}
    keep = ("id", "title", "short", "start", "end", "kinds", "limited", "fm", "members", "rarities", "guaranteed")
    slim = [{k: b[k] for k in keep if k in b} for b in banners]
    out = {
        "serviceEnd": iso(SERVICE_END),
        "terms": sorted(terms, key=lambda t: t["start"]),
        "joined": joined,
        "banners": [b for b in slim if b["start"]],
        # 1040401 and 1040402, whose dates the final masterdata lost
        "undated": [b for b in slim if not b["start"]],
    }
    OUT_CALENDAR.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n")
    print(f"{len(out['banners'])} dated banners, {len(terms)} terms -> {OUT_CALENDAR.relative_to(ROOT)} "
          f"({OUT_CALENDAR.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
