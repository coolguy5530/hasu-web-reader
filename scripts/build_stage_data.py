#!/usr/bin/env python3
"""School Idol Stage's data for the browser engine (docs/school-idol-stage.md).

  uv run --group data scripts/build_stage_data.py            # everything below
  uv run --group data scripts/build_stage_data.py --set      # only the recorded play's, for the engine's tests

Under public/data/idol-stage/:
  cards.json           every card at its last training stage and highest level, with every skill, effect, ドレスカード,
                       mission and extra special appeal they can reach; who stands where; which cards go in whose side slots
  songs.json           every song's numbers, its singers and the length of its timeline
  chart/<song>.json    its beats, mood and sections
  stages/<mode>.json   the solo modes: standard, learning, dream, daily, grade, challenge
  grandprix.json       the personal Live Grand Prix (docs/grand-prix.md): times, series, stages, bonus rows, daily points, and the
                       sections and live stages they use
  sections.json        what those stages name: the 119 different section skills (by place in the list), the live stages with
                       their own skills, and the skills grades add
  rental.json          the ten decks the game lends
and src/stage/engine/fixtures/recorded-set.json: the captured play's song, stage and level 1 deck in one piece.

Everything is masterdata (5.1.0, read by record class field like scripts/card_details.py) or the game's own chart
(musicscore_<id>.csv, decoded from llll-assets-raw.7z; docs/game-data.md, "Decoding raw assets"). Effects keep the game's
ids, detail names and raw numbers; the engine does the game's own conversions.
"""

from __future__ import annotations

import csv
import json
import re
import sys
from collections import defaultdict
from functools import cache

import UnityPy

from build_live_index import DATA
from card_details import ROOT, table

CHARTS = DATA / ".inspect-tmp" / "idol-stage" / "raw192"
OUT = ROOT / "public" / "data" / "idol-stage"
FIXTURE = ROOT / "src" / "stage" / "engine" / "fixtures" / "recorded-set.json"
# スペシャルアピール and スキル go to 14 with every limit break; a 特性 has one level
TOP = 14

# the captured play (data-inspect/mega-metadata/captures): 105th WINTER 1-01, a starter deck at level 1, no side styles
CAPTURE_DECK = {1: 10523010, 2: 10513010, 4: 10413030, 5: 10423030, 6: 10433030, 7: 10313050, 8: 10323050, 9: 10333050}
CAPTURE = {"music": 405113, "stage": ("StandardQuestStages", 105040101), "deck": CAPTURE_DECK}


@cache
def rows(name: str) -> dict[str, dict]:
    return {r["Id"]: r for r in table(name)}


@cache
def details(name: str) -> dict[int, list[dict]]:
    """An effect's detail rows: their id is the effect's with one more digit."""
    out = defaultdict(list)
    for r in table(name):
        out[int(r["Id"]) // 10].append(r)
    return out


def ids(text: str) -> list[int]:
    return [int(x) for x in re.split(r"[,|]", text) if x.strip()]


class Closure:
    """Every skill and effect a set's cards can reach, at the levels it plays them."""

    def __init__(self) -> None:
        self.effects: dict[str, dict] = {}
        self.skills: dict[str, dict] = {}
        self.missions: dict[str, list[dict]] = {}
        self.appeals: dict[str, list[dict]] = {}
        self.seen: set = set()

    def effect(self, eid: int, level: int, own: tuple[int, int] = (0, 0)) -> None:
        """`own` is what a 特性 needs of its card: its スペシャルアピール's and スキル's levels, (0, 0) for the others."""
        if (eid, level, own) in self.seen:
            return
        self.seen.add((eid, level, own))
        r = rows("CardSkillEffects")[str(eid)]
        d, p = {}, {}
        for x in details("CardSkillEffectDetails")[eid]:
            d[x["SkillEffectDetailType"]] = [int(x["TargetMood"]), int(x["EffectValue"]), int(x["Id"]) % 10]
            # a detail whose value names a params row (…_PARAMS_ID, TOKEN_CARD_SERIES_ID) has its list there
            q = rows("CardSkillEffectDetailParams").get(x["EffectValue"])
            if q:
                p[x["SkillEffectDetailType"]] = [int(v) for v in list(q.values())[-1].split(",")]
        self.effects[str(eid)] = {"a": int(r["ActionType"]), "d": d, **({"p": p} if p else {})}
        # a 特性 that adds a ドレスカード can have it follow another skill's level (CardSkillEffect.CreateCardSkillEffect 0x42EBEF4)
        ref = d.get("TOKEN_CARD_ABILITY_LEVEL_REFERENCE", [0, 0])[1]
        token = (own[ref - 1] if ref in (1, 2) else 0) or level
        for k, (_, value, _id) in d.items():
            if (re.search(r"EFFECT_ID\d?$", k) or k == "EFFECT_INDUCE_ACTION") and str(value) in rows("CardSkillEffects"):
                self.effect(value, level, own)
            if k == "TOKEN_CARD_SKILL_CARD_SKILL_SERIES_ID" and value:
                self.skill(value, token)
            if k == "TOKEN_CARD_ABILITY_CARD_SKILL_SERIES_ID" and value:
                self.skill(value, 1, (0, token))
            if k.startswith("MODE_SKILL_CHANGE_CARD_SKILL_SERIES_ID"):
                self.skill(value, level, own)
            if k == "INGAME_MISSION_SKILL_GROUP_ID":
                self.missions[str(value)] = [mission(m) for m in table("IngameMissionSkillDetails") if m["GroupId"] == str(value)]
            if k == "SPECIAL_APPEAL_TOKEN_SET_ID":
                self.appeals[str(value)] = [
                    {"id": int(t["Id"]), "card": int(t["SpecialAppealTokenResourceId"]), "chara": int(t["TargetParameter"]),
                     "skill": int(t["SkillSeriesId"]), "mood": int(t["Mood"]), "style": int(t["Style"])}
                    for t in table("SpecialappealTokenCardSets") if t["SpecialAppealTokenSetId"] == str(value)]
                for t in self.appeals[str(value)]:
                    self.skill(t["skill"], (own[0] if d.get("SPECIAL_APPEAL_TOKEN_LEVEL_TYPE", [0, 0])[1] == 1 else level) or level)
        for k, v in p.items():
            if k.endswith("INDUCE_EFFECT_PARAMS_ID") or k in ("INDUCE_SKILL_EFFECT_PARAMS_ID", "COMBO_INDUCE_EFFECT_PARAMS"):
                for e in v:
                    self.effect(e, level, own)

    def skill(self, series: int, level: int, own: tuple[int, int] = (0, 0)) -> str | None:
        """The series' row at a level, or its top one when it has fewer; its key in `skills`."""
        rs = sorted(grouped("CardSkills", "CardSkillSeriesId").get(str(series), []), key=lambda r: int(r["SkillLevel"]))
        if not rs:
            return None
        r = next((r for r in rs if int(r["SkillLevel"]) == level), rs[-1])
        key = f"{series}:{level}"
        if key not in self.skills:
            s = rows("CardSkillSeries")[str(series)]
            es = sorted(ids(r["CardSkillEffectId"]), key=lambda e: int(rows("CardSkillEffects")[str(e)]["OrderId"]))
            self.skills[key] = {"name": s["Name"], "cost": int(r["SkillCost"]), "icon": int(s["SkillIcon"]),
                                "main": int(s["SkillMainEffect"]), "look": int(r["ApperanceType"]), "ex": int(s["IsExSpecialAppeal"]) or None,
                                "text": r["Description"], "effects": es}
            for e in es:
                self.effect(e, level, own)
        return key


def mission(r: dict) -> dict:
    n = lambda k: int(r[k])
    return {"rare": n("RareFlag") != 0, "type": n("MissionType"), "param1": n("Param1"), "param2": n("Param2"), "addParam": n("AddParam"),
            "baseScore": n("BaseScore"), "addScore": n("AddScore"), "weight": n("Probability"), "text": r["MissionText"]}


def card(cid: int, c: Closure, stats: str, level: int) -> dict:
    r = rows("CardDatas")[str(cid)]
    n = lambda k: int(r[f"{stats}{k}"])
    sk = {"sa": r["SpecialAppealSeriesId"], "skill": r["SkillSeriesId"], "ability": r["AttributeId"]}
    # an initial card's are all at 1, and so is every 特性
    skills = {k: c.skill(int(v), 1 if k == "ability" else level, (level, level) if k == "ability" else (0, 0))
              for k, v in sk.items() if int(v or 0)}
    return {"id": cid, "series": int(r["CardSeriesId"]), "name": r["Name"], "chara": int(r["CharactersId"]),
            "rarity": int(r["Rarity"]), "mood": int(r["Mood"]), "style": int(r["Style"]), "bp": int(r["BeatPoint"]),
            "smile": n("Smile"), "pure": n("Pure"), "cool": n("Cool"), "mental": n("Mental"), "levels": [level, level],
            **skills}


def chart(music: int) -> list[list[int]]:
    with open(CHARTS / f"musicscore_{music}.csv", encoding="utf-8-sig") as f:
        return [[int(r["song_time"]), int(r["key_type"]), int(r["key_value"]), int(r["heart_appear_ratio"])]
                for r in csv.DictReader(f)]


@cache
def timelines() -> dict[str, str]:
    """Each song's timeline and the bundle it's in: __live_<song or sound id>_timeline.playable (Blessing's is …_livetimeline)"""
    out = {}
    with open(DATA / ".inspect-tmp" / "ios_index.jsonl") as f:
        for l in f:
            for m in re.finditer(r'"__live_(\d+)_(?:live)?timeline\.playable"', l):
                out[m[1]] = json.loads(l)["file"]
    return out


def timeline_seconds(m: dict) -> float:
    """How long the song's timeline runs, the end of its last clip (its duration mode is BasedOnClips): the live ends there
    when it's before the chart's end (QuestLiveTimelineController.IsFinish, 0x43748B8)."""
    file = timelines().get(m["Id"]) or timelines().get(m["SoundId"])
    if not file:
        raise SystemExit(f"{m['Id']} {m['Title']}: no timeline")
    b = next(p for p in (DATA / "data-inspect/ios-full/ios" / file, DATA / "data-inspect/ios-full" / file) if p.exists()).read_bytes()
    end = 0.0
    for o in UnityPy.load(b[2:] if b[:2] == b"\xab\x00" else b).objects:
        if o.type.name == "MonoBehaviour":
            t = o.read_typetree()
            if t.get("m_DurationMode"):
                raise SystemExit(f"{m['Id']}: a fixed duration, not handled")
            end = max([end, *(c["m_Start"] + c["m_Duration"] for c in t.get("m_Clips") or [])])
    if not end:
        raise SystemExit(f"{m['Id']}: no clips")
    return end


@cache
def term_start(term: str) -> str:
    return next(g["StartTime"] for g in table("Generations") if g["Id"] == term)


def song(m: dict) -> dict:
    # since: when it was out at the earliest. The dump's masterdata is the game's last, which dates nearly every song from launch
    # (Musics.StartTime 2022-12-31 15:00 for 231 of 236); its term's start (Generations.StartTime) is later for every song past 103期
    return {"id": int(m["Id"]), "title": m["Title"], "term": int(m["GenerationsId"]), "center": int(m["CenterCharacterId"]),
            "singers": ids(m["SingerCharacterId"]), "type": int(m["MusicType"]), "beatPoint": int(m["BeatPointCoefficient"]),
            "apIncrement": int(m["ApIncrement"]), "songTime": int(m["SongTime"]), "playTime": int(m["PlayTime"]),
            "fever": int(m["FeverSectionNo"]), "maxAp": int(m["MaxAp"]), "sound": int(m["SoundId"]), "jacket": int(m["JacketId"]),
            "timeline": timeline_seconds(m), "since": max(m["StartTime"], term_start(m["GenerationsId"]))}


@cache
def section(skill: str) -> dict:
    k = rows("SectionSkills")[skill]
    return {"text": k["Description"], "icon": int(k["SkillIcon"]), "effects": [
        {"a": int(rows("SectionSkillEffects")[str(e)]["ActionType"]),
         "d": {x["SkillEffectDetailType"]: [int(x["TargetMood"]), int(x["EffectValue"])]
               for x in details("SectionSkillEffectDetails")[e]}} for e in ids(k["SectionSkillsEffectId"])]}


@cache
def section_rows() -> dict[str, list[dict]]:
    out = defaultdict(list)
    for r in table("QuestSections"):
        out[r["QuestStagesId"]].append(r)
    for v in out.values():
        v.sort(key=lambda r: int(r["SectionNo"]))
    return out


def live_stage(sid: str) -> dict:
    st = rows("LiveStages")[sid]
    return {"place": st["Name"], "bg": int(st["BackGroundId"]), "mental": int(st["BaseUseMental"]), "voltage": int(st["BaseGainVoltage"]),
            "stageSkills": st["StageSkillSetIds"], "collectCooldown": int(st["IsHeartCollectCTAvailable"]),
            # the LIVE準備 window's dots, how many of three lit (QuestLiveStandbyStageView.Init 0x4040D1C): 盛り上がりやすさ, 疲れやすさ
            "voltageStep": int(st["VoltageStepClass"]), "mentalStep": int(st["MentalStepClass"])}


def shared() -> dict:
    """The tables every live reads."""
    num = lambda t, *ks: [[int(r[k]) for k in ks] for r in table(t)]
    return {
        "voltageLevels": num("StageVoltageLevelThresholds", "VoltageLevel", "RequiredVoltagePoint"),
        "voltageRanks": num("StageVoltageLevelSettings", "VoltageLevel", "MinHeartRank", "MaxHeartRank", "ScoreMultiplier"),
        "scoreCaps": num("StageScoreMultiplierSettings", "MinTargetNum", "MaxTargetNum", "BaseMultiplier", "AdditionalMultiplier"),
    }


def places(term: str) -> list[list[int]]:
    """a generation's nine places in a deck: [order, member]"""
    return sorted([int(r["OrderId"]), int(r["CharactersId"])] for r in table("DeckMemberPositions") if r["GenerationsId"] == term)


def build(spec: dict) -> dict:
    """One song, stage and deck in one piece."""
    m = rows("Musics")[str(spec["music"])]
    kind, sid = spec["stage"]
    q = rows(kind)[str(sid)]
    c = Closure()
    deck = [{"slot": s, "chara": ch, "main": card(spec["deck"][s], c, "Initial", 1) if s in spec["deck"] else None, "sides": []}
            for s, ch in places(m["GenerationsId"])]
    return {
        "music": song(m), "stage": {"id": sid, "name": q["Name"], **live_stage(q["LiveStagesId"]), "scores": [int(q[f"Score{i}"]) for i in (1, 2, 3)]},
        "sections": [section(r["SectionSkillsId"]) for r in section_rows()[str(sid)]],
        "chart": chart(spec["music"]), "deck": deck, "skills": c.skills, "effects": c.effects, **shared(),
    }


def first_banners() -> dict[int, str]:
    """When each card series first came out on a gacha banner, in masterdata's time format (UTC): the earliest start of the
    banners it was featured on or in the odds of (`fb`, `pool` in public/data/cards.json, scripts/build_gacha_catalog.py), the
    card pages' firstGacha to the second. Exchange lists don't count: a season's banners share one. CardSeries.ReleaseTime is
    launch day for 531 of 551 series, so it can't date them; cards never on a banner (event rewards, DR) have none. A Live
    Grand Prix takes only cards out by its start (docs/grand-prix.md, #686)."""
    data = ROOT / "public" / "data"
    start = {b["id"]: b["start"] for b in json.loads((data / "gacha_index.json").read_text())["banners"] if b.get("start")}
    first: dict[int, str] = {}
    for sid, c in json.loads((data / "cards.json").read_text())["cards"].items():
        dates = sorted(start[g] for g in c.get("pool", []) + c.get("fb", []) if g in start)
        if dates:
            first[int(sid)] = dates[0].replace("T", " ").removesuffix("Z")
    return first


def all_cards() -> dict:
    since = first_banners()
    last: dict[str, dict] = {}
    for r in table("CardDatas"):
        if int(r["EvolveTimes"]) >= int(last.get(r["CardSeriesId"], r)["EvolveTimes"]):
            last[r["CardSeriesId"]] = r
    c = Closure()
    # the result's background (QuestLiveResultSceneController.InitializeSceneAsync 0x42C6FA0): the center's full art, which for a card
    # trained 3 times or more is its series' twice-trained card's (CardDatasMasterExtension.GetCardImageFullAddressExists 0x4B8BF40),
    # framed by its CardCoordinates row for the result (eCardCoordSceneType.Result, 1): signed ints the table keeps unsigned
    twice = {r["CardSeriesId"]: int(r["Id"]) for r in table("CardDatas") if int(r["EvolveTimes"]) == 2}
    signed = lambda v: int(v) - (1 << 32) if int(v) >= 1 << 31 else int(v)
    focus = {r["CardDatasId"]: [signed(r[k]) for k in ("XCoord", "YCoord", "Scale")] for r in table("CardCoordinates") if r["CardCoordSceneType"] == "1"}
    out = []
    for r in sorted(last.values(), key=lambda r: int(r["Id"])):
        if r["Name"] == "？？？":  # two placeholders, with no picture
            continue
        s = rows("CardSeries")[r["CardSeriesId"]]
        d = card(int(r["Id"]), c, "Max", TOP)
        # CardSeriesMaster.eStyleSettingType: 2 only goes in side slots, 3 in either; both also with the members its rows name
        if s["StyleSettingType"] != "1":
            d["fits"] = int(s["StyleSettingType"])
        d["limited"] = int(s["LimitedType"])
        d["spine"] = int(r["SpineId"])
        full = int(r["Id"]) if int(r["EvolveTimes"]) < 3 else twice.get(r["CardSeriesId"])
        if not full:
            raise SystemExit(f"card {r['Id']}: trained {r['EvolveTimes']} times but its series has no twice-trained card for its full art")
        if full and full != int(r["Id"]):
            d["full"] = full
        if any(focus.get(r["Id"], [])):
            d["focus"] = focus[r["Id"]]
        if d["series"] in since:
            d["since"] = since[d["series"]]
        out.append(d)
    side = defaultdict(dict)
    for r in table("SideStyleSettings"):
        side[r["CardSeriesId"]][r["GenerationsId"]] = ids(r["SideStyleSetCharacterIds"])
    units = defaultdict(list)
    for r in table("UnitCharacters"):
        units[r["UnitsId"] if "UnitsId" in r else r["UnitId"]].append(int(r["CharactersId"]))
    # extra special appeals come in the members' order for the song's generation (AddSpecialAppealTokenSkill 0x43835E4)
    return {"cards": out, "side": side, "units": units, "missions": c.missions, "appealTokens": c.appeals,
            "places": {g["GenerationsId"]: places(g["GenerationsId"]) for g in table("DeckMemberPositions")},
            "skills": c.skills, "effects": c.effects, **shared()}


def stage_skills(text: str) -> list[dict]:
    """A live stage's own skills, one condition and one effect each"""
    out = []
    for sid in ids(text):
        r = rows("StageSkillSets")[str(sid)]
        when, effect = r["StageSkillConditionId"], r["StageSkillEffectId"]
        out.append({
            "when": {"a": int(rows("StageSkillConditions")[when]["ConditionType"]),
                     "d": {x["SkillConditionDetailType"]: int(x["ConditionValue"]) for x in grouped("StageSkillConditionDetails", "StageSkillConditionId").get(when, [])}},
            "effect": {"a": int(rows("StageSkillEffects")[effect]["ActionType"]),
                       "d": {x["SkillEffectDetailType"]: int(x["EffectValue"]) for x in grouped("StageSkillEffectDetails", "StageSkillEffectId").get(effect, [])}}})
    return out


def grade_skill(sid: str) -> dict:
    r = rows("GradeAddSkills")[sid]
    es = ids(r[next(k for k in r if k.startswith("GradeAddSkillEffect"))])
    return {"name": r["Name"], "text": r["Description"], "effects": [
        {"a": int(rows("GradeAddSkillEffects")[str(e)]["ActionType"]),
         "d": {x["SkillEffectDetailType"]: [int(x["TargetMood"]), int(x["EffectValue"])] for x in details("GradeAddSkillEffectDetails")[e]}}
        for e in sorted(es, key=lambda e: int(rows("GradeAddSkillEffects")[str(e)]["OrderId"]))]}


# each mode: its stages, the table its groups are in, and which column of a stage names its group
MODES = {
    "standard": ("StandardQuestStages", "StandardQuestAreas", "StandardQuestAreasId"),
    "learning": ("MusicLearningQuestStages", "MusicLearningQuestSeries", "LearningLiveSeriesId"),
    "dream": ("DreamQuestStages", "DreamQuestSeries", "DreamQuestSeriesId"),
    "daily": ("DailyQuestStages", "DailyQuestSeries", "DailyQuestSeriesId"),
    "grade": ("GradeQuestStages", "GradeQuestSeries", None),
    "challenge": ("GradeChalQuestStages", "GradeChalSeason", "GradeChalSeasonId"),
}


def targets(mode: str, r: dict) -> list[int]:
    """A stage's LOVE targets, as QuestLiveSceneModel.GetMasterData (0x434D554) takes them: three to light up, or one. A grade's
    is always 5,000,000; a challenge's come from its rewards (GradeChallengeMasterExtension.GetChallengeScores 0x4B94498)."""
    if mode == "grade":
        return [5_000_000]
    if mode == "challenge":
        mine = grouped("GradeChalQuestStagesRewards", "GradeChalQuestStagesId")[r["Id"]]
        return sorted(n for n in (int(list(x.values())[-1]) for x in mine) if n)[:3]
    return [int(r[k]) for k in ("Score1", "Score2", "Score3") if int(r.get(k) or 0)]


def stage_entry(mode: str, r: dict, used: list[dict], lives: set[str]) -> dict:
    """A stage as the page plays it: its live stage (kept in `lives`), songs, sections (indexes into `used`) and targets."""
    index = lambda s: used.index(s) if s in used else used.append(s) or len(used) - 1
    lives.add(r["LiveStagesId"])
    return {"id": int(r["Id"]), "name": r["Name"], "live": int(r["LiveStagesId"]), "songs": [int(r["QuestMusicsType"]), int(r["QuestMusicsDetail"])],
            "sections": [index(section(x["SectionSkillsId"])) for x in section_rows()[r["Id"]]], "scores": targets(mode, r),
            # its QuestLevel, which the game shows on its map and select icons (AreaMapQuestIcon.CreateQuestLevelText)
            **({"level": int(r["QuestLevel"])} if r.get("QuestLevel") else {})}


def stages(mode: str, used: list[dict], lives: set[str]) -> dict:
    kind, group, key = MODES[mode]
    groups = {}
    for g in table(group):
        groups[g["Id"]] = {"id": int(g["Id"]), "name": g["Name"], "stages": [],
                           **({"term": int(g["GenerationsId"])} if g.get("GenerationsId") else {}),
                           **({"chara": int(g["CharactersId"])} if g.get("CharactersId") else {}),
                           **({"song": int(g["MusicsId"])} if g.get("MusicsId") else {})}
    # a grade's stages are squares of its map, which name them (SquareType 2 and up, TargetId)
    owner = {}
    if mode == "grade":
        for sq in table("GradeQuestSquare"):
            t = rows("GradeQuestSquareDatas")[sq["SquareId"]]["TargetId"]
            if t in rows(kind):
                owner[t] = sq["GradeQuestSeriesId"]
        season = rows("GradeQuestSeason")
        for g in table(group):
            groups[g["Id"]]["name"] = f"{season[g['GradeQuestSeasonId']]['Name']} {g['Name']}"
            groups[g["Id"]]["skills"] = ids(g["DefaultGradeAddSkillsId"])
    # a Grade Challenge season's screen (GradeChallengeSceneView, level52): its period (masterdata's UTC), its background
    # (image_grade_challenge_background_<BgImageId>) and its prize ladder, the season's total LOVE each prize needs
    # (GradeChalTotalScoreRewards); each stage's medallion (image_grade_challenge_stage_icon/frame_<StageIconId>) and member
    # a Dream Live member's card (DreamLiveStageSelectMemberData's ctor 0x4B871F4: the series is digits 1-7 of the stage's id, the card
    # its first CardDatas row) and its CardCoordinates row for TPopupDreamLiveDetail's CardFullFocusView (eCardCoordSceneType 4)
    if mode == "dream":
        first = {}
        for c in sorted(table("CardDatas"), key=lambda r: int(r["Id"])):
            first.setdefault(c["CardSeriesId"], c)
        signed = lambda v: int(v) - (1 << 32) if int(v) >= 1 << 31 else int(v)
        get = {r["CardDatasId"]: [signed(r[k]) for k in ("XCoord", "YCoord", "Scale")] for r in table("CardCoordinates") if r["CardCoordSceneType"] == "4"}
        for r in table(kind):
            g = groups.get(r[key])
            if g is None or "card" in g:
                continue
            card = first[r["Id"][1:8]]
            g["card"] = int(card["Id"])
            if any(get.get(card["Id"], [])):
                g["focus"] = get[card["Id"]]
    if mode == "challenge":
        ladder = grouped("GradeChalTotalScoreRewards", "GradeChalSeasonId")
        for g in table(group):
            groups[g["Id"]].update({"times": [g["StartTime"], g["EndTime"]], "bg": int(g["BgImageId"]),
                                    "prizes": sorted(int(x["TotalScore"]) for x in ladder.get(g["Id"], []))})
    for r in sorted(table(kind), key=lambda r: int(r["Id"])):
        g = owner.get(r["Id"]) if key is None else r[key]
        if g not in groups:
            continue
        groups[g]["stages"].append({**stage_entry(mode, r, used, lives),
                                    **({"icon": int(r["StageIconId"]), "chara": int(r["CharacterId"])} if mode == "challenge" else {})})
    return {"groups": [g for g in groups.values() if g["stages"]]}


def grand_prix() -> dict:
    """The personal Live Grand Prix (GrandPrixType 1; docs/grand-prix.md): each with its times (masterdata's, UTC), the 期 it ran in
    (its id's: 803xxx 103期, for the site's schedule; a stage's deck follows its song, as everywhere), three series (ステージA/B/C) of four
    stages, and its bonus rows; the daily points table; and the sections and live stages its stages use, kept here so the other modes'
    pages don't load them. Circle contests (type 2) and the rhythm-game series are left out. A stage is as stage_entry() writes one,
    with its level, its clear-status bonus by stars reached (ScoreBonusValue0-3), the stage that opens it (GrandPrixReleaseCondition)
    and whether it may be skipped."""
    used: list[dict] = []
    lives: set[str] = set()
    series = grouped("GrandPrixQuestSeries", "GrandPrixesId")
    stages_of = grouped("GrandPrixQuestStages", "GrandPrixSeriesId")
    opens = {r["ReleaseGrandPrixId"]: int(r["ConditionsValue"]) if r["ConditionsType"] == "1" else 0 for r in table("GrandPrixReleaseCondition")}
    bonuses = grouped("GrandPrixPointBonuses", "GrandPrixesId")
    out = []
    for g in sorted(table("GrandPrix"), key=lambda r: int(r["Id"])):
        if g["GrandPrixType"] != "1":
            continue
        # by TargetDetail (a rarity, a member), then TargetNum (limit break 0-4, fan level 1-10): BonusValue / 10000 is the factor
        ladder = lambda kind: {d: {r["TargetNum"]: int(r["BonusValue"]) for r in rs}
                               for d, rs in group_rows([r for r in bonuses[g["Id"]] if r["TargetType"] == kind], "TargetDetail").items()}
        gp = {"id": int(g["Id"]), "name": g["Name"], "term": 100 + int(g["Id"][1:3]), "info": [g["InfoStartTime"], g["InfoEndTime"]],
              "times": [g["StartTime"], g["EndTime"]], "tabs": [int(x) for x in g["PersonalRankingTabs"].split(",")],
              "limitBreak": ladder("1"), "fanLevel": ladder("2"), "series": []}
        for sr in sorted(series[g["Id"]], key=lambda r: int(r["OrderId"])):
            ss = {"id": int(sr["Id"]), "name": sr["Name"], "plays": int(sr["PlayLimitCount"]), "retires": int(sr["RetireLimitCount"]), "stages": []}
            for r in sorted(stages_of[sr["Id"]], key=lambda r: int(r["OrderId"])):
                ss["stages"].append({**stage_entry("grandprix", r, used, lives), "level": int(r["QuestLevel"]),
                                     "clear": [int(r[f"ScoreBonusValue{i}"]) for i in range(4)], "after": opens.get(r["Id"], 0),
                                     "skip": int(r["SkipRestrictedType"])})
            gp["series"].append(ss)
        out.append(gp)
    daily = [[int(r[k]) for k in ("CalculationType", "MinRank", "MaxRank", "BasePoint", "AdditionalPoint")] for r in table("GrandPrixDailyPoints")]
    return {"grandPrix": out, "dailyPoints": daily, "sections": used, "lives": lives_entries(lives)}


@cache
def grouped(name: str, key: str) -> dict[str, list[dict]]:
    return group_rows(table(name), key)


def group_rows(rs: list[dict], key: str) -> dict[str, list[dict]]:
    out = defaultdict(list)
    for r in rs:
        out[r[key]].append(r)
    return out


def lives_entries(lives: set[str]) -> dict:
    """the live stages a set of stages uses, with their stage skills"""
    return {k: {**(v := live_stage(k)), "stageSkills": stage_skills(v["stageSkills"]), "text": rows("LiveStages")[k]["StageSkillDescription"]} for k in sorted(lives)}


def write(path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"{path.relative_to(ROOT)}  {path.stat().st_size / 1000:.0f} KB")


def main() -> None:
    write(FIXTURE, build(CAPTURE))
    if "--set" in sys.argv:
        return
    cards = all_cards()
    write(OUT / "cards.json", cards)
    print(len(cards["cards"]), "cards,", len(cards["skills"]), "skills,", len(cards["effects"]), "effects, actions",
          sorted({e["a"] for e in cards["effects"].values()}))
    songs = [song(m) for m in sorted(table("Musics"), key=lambda m: int(m["OrderId"]))]
    write(OUT / "songs.json", songs)
    for m in songs:
        write(OUT / "chart" / f"{m['id']}.json", chart(m["id"]))
    used: list[dict] = []
    lives: set[str] = set()
    for mode in MODES:
        d = stages(mode, used, lives)
        write(OUT / "stages" / f"{mode}.json", d)
        print(mode, len(d["groups"]), "groups,", sum(len(g["stages"]) for g in d["groups"]), "stages")
    write(OUT / "sections.json", {
        "sections": used,
        "lives": lives_entries(lives),
        "gradeSkills": {r["Id"]: grade_skill(r["Id"]) for r in table("GradeAddSkills")}})
    # lent at a lower level; here every card is the library's, so the same card at its last stage
    top = {str(d["series"]): d["id"] for d in cards["cards"]}
    lent = lambda i: top[rows("CardDatas")[rows("RentalCardDatas")[i]["CardDatasId"]]["CardSeriesId"]] if i in rows("RentalCardDatas") else 0
    decks = []
    for r in table("RentalDecks"):
        slots = [[int(x["CharactersId"]), *(lent(x[k])
                  for k in ("RentalCardId_Main", "RentalCardId_Side1", "RentalCardId_Side2"))]
                 for x in table("RentalDeckCards") if x["RentalDecksId"] == r["Id"]]
        decks.append({"id": int(r["Id"]), "name": r["DeckName"], "term": int(r["GenerationsId"]), "ace": lent(r["AceCardId"]), "slots": slots})
    write(OUT / "rental.json", decks)
    gp = grand_prix()
    write(OUT / "grandprix.json", gp)
    print("grand prix", len(gp["grandPrix"]), "personal,", sum(len(s["stages"]) for g in gp["grandPrix"] for s in g["series"]), "stages,",
          len(gp["sections"]), "sections,", len(gp["lives"]), "live stages")


if __name__ == "__main__":
    main()
