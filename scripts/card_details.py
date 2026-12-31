"""The card page's data (#156, docs/card-viewer.md), called by build_gacha_catalog.py for every card series it lists.

Writes public/data/cards/<series>.json: each training stage (carddatas, one row per EvolveTimes) with its level range
and stats, the skills of both game modes at every level, the card's voice lines and movies, and how it was given out
besides the gacha (GP prize exchange, select tickets). Returns the few fields the list filters and sorts on, which go
into cards.json.

The masterdata tables are read with their record class's fields from dump.cs (the columns are the backing fields in
declaration order, docs/game-data.md), so the code names columns instead of counting them.
"""

from __future__ import annotations

import json
import re
import sqlite3
from collections import defaultdict
from functools import cache
from pathlib import Path

from build_live_index import DATA
import translate_stage_text as stage_text

ROOT = Path(__file__).resolve().parent.parent
MASTER = DATA / ".inspect-tmp" / "gam0454" / "dl" / "masterdata-decoded"
DUMP = DATA / "data-inspect" / "client-dump-5.1.0" / "dump.cs"
RES_CATALOG = DATA / "data-inspect" / "mega-metadata" / "ios" / "R2606002" / "manifest.sqlite"
OUT = ROOT / "public" / "data" / "cards"
# English card titles (kachagain), select ticket names (linkura-master-translation + a curated fill), and JP voice
# transcripts; the skill text is the site's own (scripts/translate_stage_text.py)
GACHA_VOICE = ROOT / "public" / "assets" / "gacha" / "voice"
SKILLS_EN = ROOT / "data_cache" / "kachagain_skills_en.json"
LINKURA_EN = ROOT / "data_cache" / "linkura_skills_en.json"
EXTRA_EN = ROOT / "data_cache" / "card_skills_en_extra.json"
TITLES_EN = ROOT / "data_cache" / "card_titles_en.json"
VOICES_JA = ROOT / "data_cache" / "card_voices_ja.json"
VOICES_EN = ROOT / "data_cache" / "card_voices_en.json"
# the lines' timings paired with English (scripts/align_card_voices.py); main's build reads the Japanese-only card_voice_subs_ja.json
VOICE_SUBS = ROOT / "data_cache" / "card_voice_subs.json"

# The voice cues in a card's bank (vo_card_<series>.acb), in the order the page lists them. stylevoices names the
# three a live plays (ライブ開始, スキル発動, スペシャルアピール発動); the rest are named by where the game plays them:
# the gacha (gacha_0001 at the card's cut-in, 0002 when it's shown; docs/gacha.md), training (TrainingCardDetailPanel's
# cueVoiceTraining) and the card's voice message (cueVoiceMessage, 「ボイスメッセージ」).
VOICE_ORDER = ["gacha_0001", "gacha_0002", "livestart_0001", "skill_0001", "spappeal_0001", "spappeal_0101",
               "spduet_0101", "training_0001", "message_0001"]


@cache
def _dump() -> str:
    return DUMP.read_text(encoding="utf-8")


def fields(cls: str) -> list[str]:
    m = re.search(r"public sealed class %s : MasterdataRecordBase.*?\n\{(.*?)\n\t// Properties" % re.escape(cls), _dump(), re.S)
    if not m:
        raise SystemExit(f"{cls}: not in {DUMP}")
    return re.findall(r"<(\w+)>k__BackingField", m[1])


def table(name: str) -> list[dict[str, str]]:
    """A masterdata table as dicts, keyed by its record class's fields (`carddatas` → CardDatasRecord). Split on tabs,
    never with the csv module (docs/gacha.md)."""
    path = MASTER / f"{name.lower()}.tsv"
    cols = fields(f"{name}Record")
    out = []
    for line in path.read_text(encoding="utf-8").split("\n")[1:]:  # the header row is column hashes
        if line:
            v = line.split("\t")
            if len(v) != len(cols):
                raise SystemExit(f"{path.name}: {len(v)} columns, {name}Record has {len(cols)}")
            out.append(dict(zip(cols, v)))
    return out


def _skill_text(rows: list[dict], text: str, *extra: str) -> dict:
    """One skill's levels: its text at each level, and the AP where it has one, written once when every level has the
    same. Rows come sorted by level (a center skill has a row per effect at each level: the first holds the text)."""
    by_level: dict[int, dict] = {}
    for r in rows:
        by_level.setdefault(int(r["SkillLevel"]), r)
    levels = [by_level[k] for k in sorted(by_level)]
    out: dict = {"t": [r[text] for r in levels]}
    for key, col in zip(("ap",), extra):
        vals = [int(r[col]) for r in levels]
        out[key] = vals[0] if len(set(vals)) == 1 else vals
    if len(set(out["t"])) == 1:
        out["t"] = out["t"][:1]
    return out


class CardDetails:
    """Reads the tables once; `write(series, entry)` writes one card's file and returns its list fields."""

    def __init__(self, banner_dates: dict[int, str]):
        self.banner_dates = banner_dates
        self.rarity = {int(r["Id"]): r for r in table("CardRarities")}
        self.datas: dict[int, list[dict]] = defaultdict(list)
        for r in table("CardDatas"):
            self.datas[int(r["CardSeriesId"])].append(r)
        for rows in self.datas.values():
            rows.sort(key=lambda r: int(r["EvolveTimes"]))
        self.card_skill_series = {r["Id"]: r for r in table("CardSkillSeries")}
        self.card_skills: dict[str, list[dict]] = defaultdict(list)
        for r in table("CardSkills"):
            self.card_skills[r["CardSkillSeriesId"]].append(r)
        self.center_skills: dict[str, list[dict]] = defaultdict(list)
        for r in table("CenterSkills"):
            self.center_skills[r["CenterSkillSeriesId"]].append(r)
        self.rhythm_skills: dict[str, list[dict]] = defaultdict(list)
        for r in table("RhythmGameSkills"):
            self.rhythm_skills[r["RhythmGameSkillSeriesId"]].append(r)
        # a center 特性 is a row per effect (smile, pure, cool, …), all with the same name and text
        self.center_attrs: dict[str, list[dict]] = defaultdict(list)
        for r in table("CenterAttributes"):
            self.center_attrs[r["CenterAttributeSeriesId"]].append(r)
        for d in (self.card_skills, self.center_skills, self.rhythm_skills):
            for rows in d.values():
                rows.sort(key=lambda r: (int(r["SkillLevel"]), int(r.get("OrderId") or 0)))
        self.style_voices = {r["VoiceName"]: r["Name"] for r in table("StyleVoices")}
        self.style_movies: dict[int, list[dict]] = defaultdict(list)
        for r in table("StyleMovies"):
            self.style_movies[int(r["CardSeriesId"])].append(r)

        con = sqlite3.connect(f"file:{RES_CATALOG}?mode=ro", uri=True)
        labels = {r[0] for r in con.execute("select label from record")}
        self.training_movie = {int(m[1]) for l in labels if (m := re.fullmatch(r"picture_ur_training_(\d{7})_in\.usm", l))}
        self.voice_banks = {int(m[1]) for l in labels if (m := re.fullmatch(r"vo_card_(\d{7})\.acb", l))}
        # the cues each bank holds, from scripts/export_card_voices.py's run, and kachagain's English: without them every
        # card file would quietly lose its voices or English, so a checkout without them stops here
        voices_json = ROOT / "public" / "assets" / "gacha" / "card-voice" / "voices.json"
        for need, how in ((voices_json, "scripts/export_card_voices.py, or the bucket's gacha/card-voice/voices.json"),
                          (SKILLS_EN, "scripts/import_kachagain_skills.py"),
                          (LINKURA_EN, "scripts/import_linkura_skills.py"),
                          (EXTRA_EN, "data_cache/card_skills_en_extra.json"),
                          (TITLES_EN, "scripts/import_card_titles.py")):
            if not need.exists():
                raise SystemExit(f"{need.relative_to(ROOT)} is missing (from {how}); the card files need it")
        self.voices = json.loads(voices_json.read_text(encoding="utf-8"))
        self.skills_en = json.loads(SKILLS_EN.read_text(encoding="utf-8"))
        self.linkura_en = json.loads(LINKURA_EN.read_text(encoding="utf-8"))
        self.extra_en = json.loads(EXTRA_EN.read_text(encoding="utf-8"))
        self.titles_en = json.loads(TITLES_EN.read_text(encoding="utf-8"))["titles"]
        self.voices_ja = json.loads(VOICES_JA.read_text(encoding="utf-8"))["cards"] if VOICES_JA.exists() else {}
        self.voices_en = json.loads(VOICES_EN.read_text(encoding="utf-8"))["cards"] if VOICES_EN.exists() else {}
        self.voice_subs = json.loads(VOICE_SUBS.read_text(encoding="utf-8"))["cards"] if VOICE_SUBS.exists() else {}

        # GP prize exchange (gpprizeexchanges: a card, ProductItemType 2, for MaterialItemNum GP coins from StartTime)
        self.gp: dict[int, list[dict]] = defaultdict(list)
        for r in table("GpPrizeExchanges"):
            if r["ProductItemType"] == "2":
                self.gp[int(r["ProductItemId"]) // 10].append({"cost": int(r["MaterialItemNum"]), "from": r["StartTime"][:10]})
        # select tickets (selectticketseries + selectticketexchangerate: the cards a ticket could be exchanged for)
        tickets = {r["Id"]: r for r in table("SelectTicketSeries")}
        tk_en = {**self.linkura_en.get("tickets", {}), **self.extra_en.get("tickets", {})}
        self.tickets: dict[int, list[dict]] = defaultdict(list)
        self.linkura_tickets: set[str] = set()  # ticket names whose English is linkura's (credited 'l')
        for r in table("SelectTicketExchangeRate"):
            if r["ExchangeItemType"] != "2":
                continue
            t = tickets[r["SelectTicketSeriesId"]]
            entry = {"name": t["ExchangeTicketName"], "from": t["StartTime"][:10]}
            if en_t := tk_en.get(t["ExchangeTicketName"]):
                entry["en"] = en_t
                if t["ExchangeTicketName"] in self.linkura_en.get("tickets", {}):
                    self.linkura_tickets.add(t["ExchangeTicketName"])
            # tickets that never expired end in 2035 or 2038 (placeholders, as GachaSeriesRecord's 2035)
            if int(t["EndTime"][:4]) < 2035:
                entry["to"] = t["EndTime"][:10]
            s = int(r["ExchangeItemId"]) // 10
            if entry not in self.tickets[s]:
                self.tickets[s].append(entry)

    def _card_skill(self, sid: str, skills: dict) -> str | None:
        if sid == "0" or sid not in self.card_skill_series:
            return None
        if sid not in skills:
            s = self.card_skill_series[sid]
            skills[sid] = {"n": s["Name"], "i": int(s["SkillIcon"]), **_skill_text(self.card_skills[sid], "Description", "SkillCost")}
            if s["IsExSpecialAppeal"] == "1":
                skills[sid]["ex"] = 1
        return sid

    def _center(self, sid: str, skills: dict) -> str | None:
        rows = self.center_skills.get(sid)
        if not rows:
            return None
        key = f"c{sid}"
        skills.setdefault(key, {"n": rows[0]["CenterSkillName"], **_skill_text(rows, "Description")})
        return key

    def _rhythm(self, sid: str, skills: dict) -> str | None:
        rows = self.rhythm_skills.get(sid)
        if not rows:
            return None
        key = f"r{sid}"
        skills.setdefault(key, {"n": rows[0]["RhythmGameSkillName"], **_skill_text(rows, "Description", "ConsumeAP")})
        return key

    def _attr(self, sid: str, skills: dict) -> str | None:
        rows = self.center_attrs.get(sid)
        if not rows:
            return None
        key = f"a{sid}"
        skills.setdefault(key, {"n": rows[0]["CenterAttributeName"], "t": [rows[0]["Description"]]})
        return key

    @staticmethod
    def _own_english(sid: str, skill: dict, rhythm: bool) -> dict:
        """A skill's English (translate_stage_text.py), or the build stops, naming what no pattern covers: a card is never
        written without it."""
        name, tpl = stage_text.name(skill["n"]), stage_text.card_templates(skill["t"], rhythm=rhythm)
        if name.en is None or tpl is None:
            missing = name.missing + [m for ja in skill["t"] for m in stage_text.translate(ja, True, rhythm).missing]
            raise SystemExit(f"no English for skill {sid} ({skill['n']}): {sorted(set(missing)) or 'its levels give no template'}"
                             " (data_cache/stage_text_en/)")
        return {"n": name.en, "t": tpl, "a": 1}

    def _english(self, series: int, jp_name: str, stages: list[dict], skills: dict[str, dict]) -> dict:
        """English card title and skill text for both game modes.

        Every skill, both games, is the site's own English, built from the game's Japanese with one wording per effect
        (scripts/translate_stage_text.py, 's'): School Idol Stage's since #547 (the user's call 2026-12-25), the same the
        card game shows, and the rhythm game's since 2026-12-30 (rhythm=True, data_cache/stage_text_en/rhythm.json; the
        user's call: linkura-master-translation's skill text is no longer used, its select ticket names still are, 'l').
        It was written with AI: every skill carries "a": 1, and the page labels them. Nothing else stands in for a skill
        with no English (kachagain's skill text, 'k', isn't used either; its card names are).
        """
        out: dict[str, dict] = {}
        sources: set[str] = set()

        # every School Idol Stage skill is the site's own, or has no English: never a fan source's, so the credits stay exact
        sis = {k for st in stages for k in st["sis"] if k}
        for sid in sorted(sis):
            out[sid] = self._own_english(sid, skills[sid], rhythm=False)
            sources.add("s")

        raw = self.skills_en.get(str(series))

        # the rhythm game's: センタースキル, スキル, センター特性
        rg = {k for st in stages for k in st["rg"] if k}
        for sid in sorted(rg - sis):
            out[sid] = self._own_english(sid, skills[sid], rhythm=True)
            sources.add("s")

        en_name = self.titles_en.get(jp_name) or (raw["name"] if raw else jp_name)
        en_block: dict = {"name": en_name, "skills": dict(sorted(out.items()))}
        if sources:
            en_block["src"] = sorted(sources)
        return {"en": en_block}

    def write(self, series: int, entry: dict) -> dict:
        rows = self.datas[series]
        rarity = self.rarity[int(rows[0]["Rarity"])]
        skills: dict[str, dict] = {}
        stages = []
        for r in rows:
            e = int(r["EvolveTimes"])
            top = int(rarity[f"Evolution{e}_MaxLevel"])
            # UserOwnCard.GetLevelBoundaries (5.1.0 RVA 0x46F5B64): a stage runs from the previous stage's top level to
            # its own; from 1 at EvolveTimes 0, and at 1 for DR, BR and mBR (Rarity 8, 9, 99), whose cards start there
            # (an LR, which starts at 1 too, still counts from Evolution0_MaxLevel, 0); CalculateParam (0x46F5A30)
            # interpolates the stats between them
            first = e == 0 or (e == 1 and int(rows[0]["Rarity"]) in (8, 9, 99))
            stage = {
                "e": e, "lv": [1 if first else int(rarity[f"Evolution{e - 1}_MaxLevel"]), top],
                "s0": [int(r[f"Initial{k}"]) for k in ("Smile", "Pure", "Cool", "Mental")],
                "s1": [int(r[f"Max{k}"]) for k in ("Smile", "Pure", "Cool", "Mental")],
                # School Idol Stage: スペシャルアピール, スキル, 特性; rhythm game: センタースキル, スキル, センター特性
                "sis": [self._card_skill(r["SpecialAppealSeriesId"], skills), self._card_skill(r["SkillSeriesId"], skills),
                        self._card_skill(r["AttributeId"], skills)],
                "rg": [self._center(r["CenterSkillSeriesId"], skills), self._rhythm(r["RhythmGameSkillSeriesId"], skills),
                       self._attr(r["CenterAttributeSeriesId"], skills)],
            }
            stages.append(stage)

        # [cue, stylevoices' name, 1 where the file is the gacha's own gacha/voice/<series>_<1|2>.webm]
        voices = []
        for cue in VOICE_ORDER:
            if cue in self.voices.get(str(series), {}):
                g = re.fullmatch(r"gacha_000([12])", cue)
                in_gacha = bool(g) and (GACHA_VOICE / f"{series}_{g[1]}.webm").exists()
                voices.append([cue, self.style_voices.get(f"vo_card_{series}_{cue}")] + ([1] if in_gacha else []))
        movies = [m["Name"] for m in sorted(self.style_movies.get(series, []), key=lambda m: int(m["MovieType"]))]
        gacha_dates = sorted(d for g in entry.get("pool", []) + entry.get("fb", []) if (d := self.banner_dates.get(g)))
        en_data = self._english(series, entry["name"], stages, skills)
        if any(tk["name"] in self.linkura_tickets for tk in self.tickets.get(series, [])):
            en_data["en"]["src"] = sorted({*en_data["en"].get("src", []), "l"})
        vtext = self.voices_ja.get(str(series))
        ven_entry = self.voices_en.get(str(series))
        ven_text = ven_entry.get("t") if ven_entry else None
        ven_human = ven_entry.get("h") if ven_entry else None
        vsubs = self.voice_subs.get(str(series))
        out = {
            "style": int(rows[0]["Style"]), "mood": int(rows[0]["Mood"]),
            "stages": stages, "skills": skills,
            **({"voices": voices, "voiceLen": self.voices[str(series)]} if voices else {}),
            **({"voiceText": vtext} if vtext else {}),
            **({"voiceEn": ven_text} if ven_text else {}),
            **({"voiceEnHuman": ven_human} if ven_human else {}),
            **({"voiceSubs": vsubs} if vsubs else {}),
            **({"training": 1} if series in self.training_movie else {}),
            **({"movies": movies} if movies else {}),
            **({"gp": self.gp[series]} if series in self.gp else {}),
            **({"tickets": self.tickets[series]} if series in self.tickets else {}),
            **({"firstGacha": gacha_dates[0][:10]} if gacha_dates else {}),
            **en_data,
        }
        OUT.mkdir(parents=True, exist_ok=True)
        (OUT / f"{series}.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")

        last = stages[-1]
        sis_skill = skills.get(last["sis"][1] or "")
        rg_skill = skills.get(last["rg"][1] or "")
        en_name = en_data.get("en", {}).get("name")
        sn_jp = sorted({skills[k]["n"] for st in stages for k in st["sis"] + st["rg"] if k})
        sn_en = sorted({en_data["en"]["skills"][k]["n"] for st in stages for k in st["sis"] + st["rg"]
                        if k and k in en_data.get("en", {}).get("skills", {})} - set(sn_jp))
        # the list's filters and sorts, as the game's card list has them (FilterListStyle / Mood / SkillAP,
        # CardSortModel.SortType): style, mood, the stats at the top of the last stage, the skill's AP; and the skill's
        # icon, which CardView's top-left corner shows under that AP
        return {
            **({"en": en_name} if en_name and en_name != entry["name"] else {}),
            "st": out["style"], "mo": out["mood"], "x": last["s1"],
            **({"sk": sis_skill["i"]} if sis_skill else {}),
            **({"ap": sis_skill["ap"] if isinstance(sis_skill["ap"], int) else sis_skill["ap"][-1]} if sis_skill and "ap" in sis_skill else {}),
            **({"rap": rg_skill["ap"] if isinstance(rg_skill["ap"], int) else rg_skill["ap"][-1]} if rg_skill and "ap" in rg_skill else {}),
            "sn": sn_jp,
            **({"sne": sn_en} if sn_en else {}),
            **({"d": out["firstGacha"]} if "firstGacha" in out else {}),
            **({"gp": 1} if series in self.gp else {}),
            **({"tk": 1} if series in self.tickets else {}),
        }
