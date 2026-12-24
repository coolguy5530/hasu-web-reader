#!/usr/bin/env python3
"""School Idol Stage's data for the browser engine (docs/school-idol-stage.md): one JSON per playable set (a song, a stage
and a deck), with every skill, effect, section and chart row that set can reach.

  uv run --group data scripts/build_stage_data.py            # writes public/data/idol-stage/<set>.json

Everything is masterdata (5.1.0, read by record class field like scripts/card_details.py) or the game's own chart
(musicscore_<id>.csv, decoded from llll-assets-raw.7z; docs/game-data.md, "Decoding raw assets"). Effects keep the game's
ids, detail names and raw numbers; the engine does the game's own conversions.
"""

from __future__ import annotations

import csv
import json
import re
from collections import defaultdict
from functools import cache

import UnityPy

from build_live_index import DATA
from card_details import ROOT, table

CHARTS = DATA / ".inspect-tmp" / "idol-stage" / "raw192"
OUT = ROOT / "public" / "data" / "idol-stage"

# the captured play (data-inspect/mega-metadata/captures): 105th WINTER 1-01, a starter deck at level 1, no side styles
CAPTURE_DECK = {1: 10523010, 2: 10513010, 4: 10413030, 5: 10423030, 6: 10433030, 7: 10313050, 8: 10323050, 9: 10333050}
SETS = {
    "heart-ni-q": {"music": 405113, "stage": ("StandardQuestStages", 105040101), "deck": CAPTURE_DECK},
}


@cache
def rows(name: str) -> dict[str, dict]:
    return {r["Id"]: r for r in table(name)}


@cache
def grouped(name: str, key: str) -> dict[str, list[dict]]:
    out = defaultdict(list)
    for r in table(name):
        out[r[key]].append(r)
    return out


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

    def effect(self, eid: int, level: int) -> None:
        if str(eid) in self.effects:
            return
        r = rows("CardSkillEffects")[str(eid)]
        d, p = {}, {}
        for x in details("CardSkillEffectDetails")[eid]:
            d[x["SkillEffectDetailType"]] = [int(x["TargetMood"]), int(x["EffectValue"]), int(x["Id"])]
            # a detail whose value names a params row (…_PARAMS_ID, TOKEN_CARD_SERIES_ID) has its list there
            q = rows("CardSkillEffectDetailParams").get(x["EffectValue"])
            if q:
                p[x["SkillEffectDetailType"]] = [int(v) for v in list(q.values())[-1].split(",")]
        self.effects[str(eid)] = {"a": int(r["ActionType"]), "d": d, **({"p": p} if p else {})}
        for k, (_, value, _id) in d.items():
            if re.search(r"EFFECT_ID\d?$", k) and str(value) in rows("CardSkillEffects"):
                self.effect(value, level)
            if re.search(r"CARD_SKILL_SERIES_ID$", k) and value:
                self.skill(value, level)
        for k, v in p.items():
            if k.endswith("INDUCE_EFFECT_PARAMS_ID"):
                for e in v:
                    self.effect(e, level)

    def skill(self, series: int, level: int) -> str | None:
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
                                "main": int(s["SkillMainEffect"]), "ex": int(s["IsExSpecialAppeal"]) or None,
                                "text": r["Description"], "effects": es}
            for e in es:
                self.effect(e, level)
        return key


def card(cid: int, c: Closure, stats: str, level: int) -> dict:
    r = rows("CardDatas")[str(cid)]
    n = lambda k: int(r[f"{stats}{k}"])
    sk = {"sa": r["SpecialAppealSeriesId"], "skill": r["SkillSeriesId"], "ability": r["AttributeId"]}
    skills = {k: c.skill(int(v), level) for k, v in sk.items() if int(v or 0)}
    return {"id": cid, "series": int(r["CardSeriesId"]), "name": r["Name"], "chara": int(r["CharactersId"]),
            "rarity": int(r["Rarity"]), "mood": int(r["Mood"]), "style": int(r["Style"]), "bp": int(r["BeatPoint"]),
            "smile": n("Smile"), "pure": n("Pure"), "cool": n("Cool"), "mental": n("Mental"),
            **skills}


def chart(music: int) -> list[list[int]]:
    with open(CHARTS / f"musicscore_{music}.csv", encoding="utf-8-sig") as f:
        return [[int(r["song_time"]), int(r["key_type"]), int(r["key_value"]), int(r["heart_appear_ratio"])]
                for r in csv.DictReader(f)]


def timeline_seconds(music: int) -> float:
    """How long the song's timeline runs, the end of its last clip (its duration mode is BasedOnClips): the live ends there
    when it's before the chart's end (QuestLiveTimelineController.IsFinish, 0x43748B8)."""
    name = f"__live_{music}_timeline.playable"
    with open(DATA / ".inspect-tmp" / "ios_index.jsonl") as f:
        file = next(json.loads(l)["file"] for l in f if f'"{name}"' in l)
    b = next(p for p in (DATA / "data-inspect/ios-full/ios" / file, DATA / "data-inspect/ios-full" / file) if p.exists()).read_bytes()
    end = 0.0
    for o in UnityPy.load(b[2:] if b[:2] == b"\xab\x00" else b).objects:
        if o.type.name == "MonoBehaviour":
            t = o.read_typetree()
            if t.get("m_DurationMode"):
                raise SystemExit(f"{name}: a fixed duration, not handled")
            end = max([end, *(c["m_Start"] + c["m_Duration"] for c in t.get("m_Clips") or [])])
    if not end:
        raise SystemExit(f"{name}: no clips")
    return end


def build(name: str, spec: dict) -> dict:
    m = rows("Musics")[str(spec["music"])]
    kind, sid = spec["stage"]
    q = rows(kind)[str(sid)]
    st = rows("LiveStages")[q["LiveStagesId"]]
    c = Closure()
    slots = {int(r["OrderId"]): int(r["CharactersId"]) for r in table("DeckMemberPositions")
             if r["GenerationsId"] == m["GenerationsId"]}
    deck = [{"slot": s, "chara": ch, "main": card(spec["deck"][s], c, "Initial", 1) if s in spec["deck"] else None, "sides": []}
            for s, ch in sorted(slots.items())]
    sections = []
    for r in sorted((r for r in table("QuestSections") if r["QuestStagesId"] == str(sid)), key=lambda r: int(r["SectionNo"])):
        k = rows("SectionSkills")[r["SectionSkillsId"]]
        sections.append({"text": k["Description"], "icon": int(k["SkillIcon"]), "effects": [
            {"a": int(rows("SectionSkillEffects")[str(e)]["ActionType"]),
             "d": {x["SkillEffectDetailType"]: [int(x["TargetMood"]), int(x["EffectValue"])]
                   for x in details("SectionSkillEffectDetails")[e]}} for e in ids(k["SectionSkillsEffectId"])]})
    num = lambda t, *ks: [[int(r[k]) for k in ks] for r in table(t)]
    # who stands where: the center at position 0, then the singers in the song's order (QuestLiveSceneModel.
    # SingerCharacterPositionId, 0x4351B2C); the model is their main card's (SpineId 0: none)
    main = {d["chara"]: d["main"] for d in deck if d["main"]}
    spine = lambda ch: int(rows("CardDatas")[str(main[ch]["id"])]["SpineId"]) if ch in main else 0
    cast = [int(m["CenterCharacterId"]), *ids(m["SingerCharacterId"])]
    return {
        "dancers": [f"{ch:04d}_{spine(ch):03d}" if spine(ch) else None for ch in cast],
        "music": {"id": int(m["Id"]), "title": m["Title"], "term": int(m["GenerationsId"]), "center": int(m["CenterCharacterId"]),
                  "singers": ids(m["SingerCharacterId"]), "type": int(m["MusicType"]), "beatPoint": int(m["BeatPointCoefficient"]),
                  "apIncrement": int(m["ApIncrement"]), "songTime": int(m["SongTime"]), "playTime": int(m["PlayTime"]),
                  "fever": int(m["FeverSectionNo"]), "maxAp": int(m["MaxAp"]), "sound": int(m["SoundId"]),
                  "timeline": timeline_seconds(spec["music"])},
        "stage": {"id": sid, "name": q["Name"], "place": st["Name"], "bg": int(st["BackGroundId"]), "mental": int(st["BaseUseMental"]),
                  "voltage": int(st["BaseGainVoltage"]), "stageSkills": st["StageSkillSetIds"],
                  "collectCooldown": int(st["IsHeartCollectCTAvailable"]), "scores": [int(q[f"Score{i}"]) for i in (1, 2, 3)]},
        "sections": sections, "chart": chart(spec["music"]), "deck": deck, "skills": c.skills, "effects": c.effects,
        "voltageLevels": num("StageVoltageLevelThresholds", "VoltageLevel", "RequiredVoltagePoint"),
        "voltageRanks": num("StageVoltageLevelSettings", "VoltageLevel", "MinHeartRank", "MaxHeartRank", "ScoreMultiplier"),
        "scoreCaps": num("StageScoreMultiplierSettings", "MinTargetNum", "MaxTargetNum", "BaseMultiplier", "AdditionalMultiplier"),
    }


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    for name, spec in SETS.items():
        d = build(name, spec)
        (OUT / f"{name}.json").write_text(json.dumps(d, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
        print(name, d["music"]["title"], "|", d["stage"]["name"], "|", sum(1 for s in d["deck"] if s["main"]), "cards |",
              len(d["skills"]), "skills |", len(d["effects"]), "effects | actions", sorted({e["a"] for e in d["effects"].values()}))
