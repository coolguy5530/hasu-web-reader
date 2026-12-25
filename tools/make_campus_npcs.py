#!/usr/bin/env python3
"""The members met on the campus walk and what they say: data/campus/npcs.json and npcs-<cid>.json (hasu-web-reader's docs/campus.md).

The campus is stage 38 (学校前2512), the venue of The Buds (fes-20251228), so the members you meet are the eight who
performed it (its index.json members). Each part of the stage's campus that the story also goes to (ZONES: the gate,
the road in front of the school building, the courtyard, the 2nd music hall, the gym) takes the story's places whose
background notes or 3D sets name it (a turn's place is its visible 3D set numbered 100-299, else its 2D background).
A member stands in the zone where she has the most lines alone, two at most to a zone, in the order of those counts;
one with no lines in any zone isn't on the campus.

What she says when you talk to her is the story's own:
- In the default npcs.json (used when you play someone outside The Buds' eight): a "talk" is up to three of her lines
  in a row (alone, not "花帆＆さやか") in one part, at one of that zone's places, with no one else speaking between
  them, MIN_CHARS long at least; the 105th term's first (the term of The Buds), then the 104th, then the 103rd, each
  in the story's order, the first MAX_TALKS kept.
- In npcs-<cid>.json (one per player character among The Buds' eight): a "talk" is a real exchange between you (<cid>)
  and her in one part at the same place — your line immediately followed by her reply (both speaking alone, characterId
  set), continuing up to MAX_LINES lines each way if they go on alternating, in school scenes only (SCHOOL_NOTE, SCHOOL_SET_GROUPS): at her zone's places first, then anywhere else at school
  in the story, 105th term first, with the same MIN_CHARS / MARKS / MAX_TALKS rules. Each line carries its speaker's
  characterId as a 4th element ([ja, en, motion, cid]).

Where an exchange happens is the story's own too: the place its lines are at (the visible 3D set, else the 2D background,
as above). Where that place is one of the outdoor campus's (PLACES: by the background's own note or the set's own name,
e.g. 学校_中庭_昼, ppadv139_courtyard, 学校_学食_昼), the exchange carries it ("at"). Each member in npcs-<cid>.json also
gets "meet": up to MEET_PER_PLACE exchanges between the two of them (either one speaking first, any term) at each campus
place, which the Unity walk plays when two members meet there (M6).

Each line keeps its English where the reader has one (the reader's order: curated, Riimuda, Idol Story, Hasu-KO), its
line number for the reader's `?line=` link, and the motion the story gives the speaker on it (a char_motion in the line,
else the one she's in).

Where in a zone she stands is the campus walk's own (SPOTS, picked on the walkable floor of stage 38: a row in
hasu-web-reader's docs/data-not-from-the-dump.md); she stands in her most common standing motion at that zone's places (not seated,
walking or running), else the story's 通常立ち.

Usage: HASU_WEB_READER=<an up-to-date hasu-web-reader worktree> uv run tools/make_campus_npcs.py [--site <that worktree>]
(--site also copies them into the worktree's public/data/campus/, which the browser campus walk loads: then a PR there)
"""

from __future__ import annotations

import json
import os
import re
from collections import Counter, defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
MAIN = Path.home() / "github" / "hasu-web-reader"
# the story's compiled scenarios and index and the story sets' list come from a hasu-web-reader checkout: point
# HASU_WEB_READER at an up-to-date one (a worktree off origin/main: the main checkout can lag behind); the asset store
# (The Buds' index, the motions' names) is the main checkout's (worktrees have none: HASU_ASSET_STORE overrides)
HASU = Path(os.environ.get("HASU_WEB_READER", MAIN))
DATA = HASU / "public" / "data"
STORE = Path(os.environ.get("HASU_ASSET_STORE", MAIN / "public" / "assets"))
OUT = REPO / "data" / "campus"
WRITTEN: list[Path] = []
LIVE = "fes-20251228"
EN_ORDER = ["en_curated", "en_riimuda", "en_idolst", "en_hasuko"]
SET = re.compile(r"ppadv(1[0-9]{2}|2[0-9]{2})_")
NOT_STANDING = re.compile(r"着座|歩|走|座る|寝")
DEFAULT_IDLE = "mot_00_00010"  # 通常立ち, the story's most used motion

# A zone: its stage 38 part (the scene's own node names), the story's places there (2D backgrounds by their notes, and
# 3D sets), and the spots its members stand on (x, floor height y, z in the live's stage space, facing in degrees about
# y, 0 = +z), picked on the walkable floor (a 1 m flood fill from the gate, which measured the heights, 2026-12-22).
ZONES = [
    {
        "id": "gate", "ja": "正門前", "en": "Main gate", "part": "seimon_road, seimon_gate",
        "bgs": ["story_bg_image_200", "story_bg_image_002", "story_bg_image_160"],
        "sets": ["ppadv164_schoolgate_spring", "ppadv165_schoolgate_normal", "ppadv166_schoolgate_snow_night",
                 "ppadv167_schoolgate_event_10512"],
        "spots": [(6.0, -1.2, 46.0, 200), (-6.0, -1.2, 42.0, 160)],
    },
    {
        "id": "front", "ja": "校舎前", "en": "In front of the school", "part": "Ground_main",
        "bgs": ["story_bg_image_522"], "sets": [],
        "spots": [(14.0, -1.06, 12.0, 220), (-14.0, -2.41, 12.0, 140)],
    },
    {
        "id": "courtyard", "ja": "中庭", "en": "Courtyard", "part": "Ground_main_nakaniwa",
        "bgs": ["story_bg_image_104", "story_bg_image_103", "story_bg_image_107", "story_bg_image_502"],
        "sets": ["ppadv139_courtyard", "ppadv153_courtyard_evening", "ppadv154_courtyard_night", "ppadv157_courtyard_snow"],
        "spots": [(-37.0, -4.49, 25.0, 90), (-35.0, -4.49, 28.0, 250)],
    },
    {
        "id": "hall2", "ja": "第二音楽堂前", "en": "2nd music hall", "part": "07_dainiongakudou",
        "bgs": ["story_bg_image_264"], "sets": [],
        "spots": [(112.0, 1.05, 20.0, 270), (112.0, 1.05, 24.0, 250)],
    },
    {
        "id": "gym", "ja": "体育館前", "en": "Gym", "part": "04_taikukan",
        "bgs": ["story_bg_image_005"], "sets": [],
        "spots": [(-90.0, -10.33, 10.0, 90), (-90.0, -10.3, 14.0, 110)],
    },
]
MAX_PER_ZONE = 2
# The outdoor campus's places an exchange can be at, by the story's own names for them: (id, a background's note, a 3D
# set's id). The five zones' parts of stage 38, and the cafeteria (05_syokudo, 食堂: the story's 学食), whose exchanges
# are inside it (the walk plays them outside the building). The 2nd music hall's and the gym's insides (ppadv142_hall2,
# 体育館_館内) aren't the outdoor campus. Notes that name another school's or the dorm's gate are left out (NOT_CAMPUS).
PLACES = [
    ("gate", re.compile(r"正門"), re.compile(r"schoolgate")),
    ("front", re.compile(r"校舎前の道"), None),
    ("courtyard", re.compile(r"中庭"), re.compile(r"courtyard")),
    ("hall2", re.compile(r"第二音楽堂.*外観"), None),
    ("gym", re.compile(r"体育館(_昼\(校庭\)|前)"), None),
    ("cafeteria", re.compile(r"学食"), None),
]
NOT_CAMPUS = re.compile(r"寮|瑞河|高校|学校外|都内")
MEET_PER_PLACE = 2
# School scenes, by the story's own place names (the user's pick for the per-player talks, 2026-12-22: school scenes
# only, her own spot's places first): a 2D background whose note names a school place (not the dorm), or a 3D set in
# the story sets' "School" or "Club" groups (hasu-web-reader's src/characters/storySets.ts, scripts/make_story_sets.py).
SCHOOL_NOTE = re.compile(r"学校|学院|部室|校門|正門|校舎|中庭|教室|廊下|屋上|グラウンド|校庭|体育館|音楽堂|図書室|食堂|レッスンルーム|倉庫|物置")
# notes that name somewhere else with the same words (checked against every note the scripts use, 2026-12-22): the dorm,
# off campus (学校外), other schools (瑞河女子, 長町高校, a 高校's gate), members' homes and villas, a hospital, the market's
# warehouse, a theatre troupe's lesson room
NOT_SCHOOL_NOTE = re.compile(r"寮|学校外|瑞河|高校|家_|別荘|病院|市場|劇団|ホテル|旅館|大学")
SCHOOL_SET_GROUPS = ("School", "Club")
# the "School" group was made by matching names, so it also holds the dorm's lounge, corridors and an empty dorm room
NOT_SCHOOL_SET = re.compile(r"lounge|dorm|emptyroom")
MAX_LINES = 3
# talks kept per member (the first, by term): enough to come back to, small enough for a phone (npcs.json about 42 kB;
# each per-player npcs-<cid>.json, the file a phone downloads, about 65 kB with the meetings' exchanges)
MAX_TALKS = 20
# a talk shorter than this in all (Japanese characters, less dots and marks) says too little alone ("……え？")
MIN_CHARS = 12
MARKS = re.compile(r"[\s…・。、！？!?♪「」『』（）()ー〜~]")


def term_rank(slug: str) -> int:
    """105th term first (The Buds' term), then 104th, 103rd; anything else last."""
    m = re.match(r"(\d{3})-", slug)
    return {"105": 0, "104": 1, "103": 2}.get(m.group(1) if m else "", 3)


def main():
    live = json.loads((STORE / "live" / LIVE / "index.json").read_text(encoding="utf-8"))
    roster = [(m["characterId"], m["name"]) for m in live["members"]]
    motions = {m["id"]: m.get("description", "") for m in json.loads((STORE / "3d" / "metadata" / "motions.json").read_text(encoding="utf-8"))}
    zone_of_place = {}
    for z in ZONES:
        for p in z["bgs"] + z["sets"]:
            zone_of_place[p] = z["id"]
    index = json.loads((DATA / "story_index.json").read_text(encoding="utf-8"))
    parts: list[tuple[str, str]] = []
    for series in index["series"]:
        for part in series["parts"]:
            parts.append((part["slug"], f"{series['yearText']} {series['monthText']} · {part['label']}"))

    school_sets = set(re.findall(r'id: "(ppadv[^"]+)"[^}]*group: "(?:' + "|".join(SCHOOL_SET_GROUPS) + r')"',
                                 (HASU / "src" / "characters" / "storySets.ts").read_text(encoding="utf-8")))
    school_sets = {x for x in school_sets if not NOT_SCHOOL_SET.search(x)}
    if not school_sets:
        raise SystemExit("no school sets read from src/characters/storySets.ts: has its layout changed?")
    bg_notes: dict[str, Counter] = defaultdict(Counter)

    # every member's solo talks per zone, pair exchanges across the story, and her standing motions per zone
    talks: dict[tuple[int, str], list[dict]] = defaultdict(list)
    pair_talks: dict[tuple[int, int], list[dict]] = defaultdict(list)
    lines_in: Counter = Counter()
    idles: dict[tuple[int, str], Counter] = defaultdict(Counter)
    names_ja: dict[int, Counter] = defaultdict(Counter)
    cids = {cid for cid, _ in roster}
    for pi, (slug, _) in enumerate(parts):
        path = DATA / "scenarios" / f"{slug}.json"
        if not path.exists():
            continue
        run: dict | None = None
        # dialogue turns in this part for pair exchanges; None marks a speaker outside cids or a non-dialogue turn
        dturns: list[tuple[int, str | None, str | None, int, list] | None] = []
        for turn in json.loads(path.read_text(encoding="utf-8"))["turns"]:
            text = (turn.get("textJp") or "").strip()
            if turn.get("type") != "dialogue":
                dturns.append(None)
                continue
            if not text:
                continue
            sb = turn.get("stateBefore") or {}
            sets = [v["id"] for v in (sb.get("props") or {}).values() if v.get("visible") and SET.match(v["id"])]
            place = sets[0] if sets else (sb.get("background") or {}).get("bgId")
            if not sets and place and (sb.get("background") or {}).get("comment"):
                bg_notes[place][sb["background"]["comment"]] += 1
            zone = zone_of_place.get(place or "")
            cid = turn.get("characterId")
            if cid not in cids:
                run = None  # someone else speaks (or a joint speaker): a talk ends
                dturns.append(None)
                continue
            name = turn.get("speakerJp")
            char = (sb.get("characters") or {}).get(name) or {}
            motion = next((e["motionId"] for e in turn.get("intraEvents") or []
                           if e.get("type") == "char_motion" and e.get("character") == name and e.get("motionId")), None)
            standing = char.get("motionId")
            tr = turn.get("translations") or {}
            en = next((tr[k]["text"].strip() for k in EN_ORDER if tr.get(k, {}).get("text")), None)
            dturns.append((cid, place, zone, turn["lineNumber"], [text, en, motion or standing, cid]))
            if not zone:
                run = None  # elsewhere: a zone solo talk ends
                continue
            names_ja[cid][name] += 1
            if standing and not NOT_STANDING.search(motions.get(standing, "")):
                idles[(cid, zone)][standing] += 1
            line = [text, en, motion or standing]
            lines_in[(cid, zone)] += 1
            if not MARKS.sub("", text):
                continue  # only dots or marks ("……。"): nothing to read alone, though the talk goes on past it
            if run and run["cid"] == cid and run["zone"] == zone and len(run["lines"]) < MAX_LINES:
                run["lines"].append(line)
                continue
            run = {"cid": cid, "zone": zone, "part": pi, "line": turn["lineNumber"], "lines": [line]}
            talks[(cid, zone)].append(run)

        # pair exchanges: player line immediately followed by member reply at the same place, up to MAX_LINES each way
        consumed: dict[tuple[int, int], set[int]] = defaultdict(set)
        for i in range(len(dturns) - 1):
            t0, t1 = dturns[i], dturns[i + 1]
            if not t0 or not t1:
                continue
            p, pl0, z0, ln0, l0 = t0
            n, pl1, _, _, l1 = t1
            if p == n or pl0 != pl1 or i in consumed[(p, n)]:
                continue
            if not MARKS.sub("", l0[0]) or not MARKS.sub("", l1[0]):
                continue
            lines = [l0, l1]
            j = i + 2
            while len(lines) < MAX_LINES * 2 and j + 1 < len(dturns):
                ta, tb = dturns[j], dturns[j + 1]
                if not ta or not tb:
                    break
                a, pla, _, _, la = ta
                b, plb, _, _, lb = tb
                if a != p or b != n or pla != pl0 or plb != pl0:
                    break
                if not MARKS.sub("", la[0]) or not MARKS.sub("", lb[0]):
                    break
                lines.extend([la, lb])
                j += 2
            if len(MARKS.sub("", "".join(l[0] for l in lines))) < MIN_CHARS:
                continue
            for k in range(i, i + len(lines)):
                consumed[(p, n)].add(k)
            pair_talks[(p, n)].append({"zone": z0, "place": pl0, "part": pi, "line": ln0, "lines": lines})

    # members to zones: the largest counts first, two at most to a zone
    placed: dict[int, str] = {}
    per_zone: Counter = Counter()
    for (cid, zone), n in lines_in.most_common():
        if cid in placed or per_zone[zone] >= MAX_PER_ZONE:
            continue
        placed[cid] = zone
        per_zone[zone] += 1
    base_npcs = []
    seats: Counter = Counter()
    for cid, name in roster:
        zone = placed.get(cid)
        if not zone:
            print(f"{name}: no lines at any campus place, not on the campus")
            continue
        z = next(x for x in ZONES if x["id"] == zone)
        x, y, zz, yaw = z["spots"][seats[zone]]
        seats[zone] += 1
        idle = (idles[(cid, zone)].most_common(1) or [(DEFAULT_IDLE, 0)])[0][0]
        base_npcs.append({"cid": cid, "name": name, "ja": names_ja[cid].most_common(1)[0][0], "zone": zone, "at": [x, y, zz], "yaw": yaw, "idle": idle})

    zones_out = [{k: z[k] for k in ("id", "ja", "en")} for z in ZONES]
    dest = OUT
    dest.mkdir(parents=True, exist_ok=True)

    # default npcs.json: each member's solo lines at her zone
    used_parts: dict[int, int] = {}
    npcs = []
    for base in base_npcs:
        cid, zone = base["cid"], base["zone"]
        z = next(x for x in ZONES if x["id"] == zone)
        mine = [t for t in talks[(cid, zone)] if len(MARKS.sub("", "".join(l[0] for l in t["lines"]))) >= MIN_CHARS]
        mine = sorted(mine, key=lambda t: (term_rank(parts[t["part"]][0]), t["part"], t["line"]))
        out_talks = []
        for t in mine[:MAX_TALKS]:
            p = used_parts.setdefault(t["part"], len(used_parts))
            out_talks.append({"p": p, "l": t["line"], "lines": t["lines"]})
        npcs.append({**base, "talks": out_talks})
        print(f"{base['name']}: {z['en']} ({lines_in[(cid, zone)]} lines, {len(out_talks)} talks), standing in {base['idle']} {motions.get(base['idle'], '')}")
    part_list = [None] * len(used_parts)
    for pi, i in used_parts.items():
        part_list[i] = list(parts[pi])
    out = {"live": LIVE, "zones": zones_out, "parts": part_list, "npcs": npcs}
    path = dest / "npcs.json"
    path.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    WRITTEN.append(path)
    print(f"{path.relative_to(REPO)}: {len(npcs)} members, {sum(len(n['talks']) for n in npcs)} talks, {path.stat().st_size / 1e3:.0f} kB")

    def note_of(place: str) -> str:
        return (bg_notes[place].most_common(1) or [("", 0)])[0][0]

    def campus_place(place: str | None) -> str | None:
        """The outdoor campus place (PLACES) the story's place is, by its own name, or None."""
        if not place:
            return None
        if place.startswith("ppadv"):
            return next((pid for pid, _, s in PLACES if s and s.search(place)), None)
        note = note_of(place)
        if not note or NOT_CAMPUS.search(note):
            return None
        return next((pid for pid, n, _ in PLACES if n.search(note)), None)

    def talk_out(t: dict, used: dict[int, int]) -> dict:
        p = used.setdefault(t["part"], len(used))
        out = {"p": p, "l": t["line"], "lines": t["lines"]}
        at = campus_place(t["place"])
        if at:
            out["at"] = at
        return out

    def is_school(place: str | None) -> bool:
        if not place:
            return False
        if place.startswith("ppadv"):
            return place in school_sets
        # a background's note: its most common one (a turn can carry the last background's note over)
        note = (bg_notes[place].most_common(1) or [("", 0)])[0][0]
        return bool(SCHOOL_NOTE.search(note)) and not NOT_SCHOOL_NOTE.search(note)

    # per-player npcs-<cid>.json: real exchanges between you (pcid) and each member on the campus, in school scenes
    # only, at her own spot's places first
    meet_counts: dict[tuple[int, int], dict[str, int]] = {}
    total = sum(len(v) for (a, b), v in pair_talks.items() if a in cids and b in cids)
    at_campus = sum(1 for (a, b), v in pair_talks.items() if a in cids and b in cids for t in v if campus_place(t["place"]))
    print(f"exchanges between The Buds' eight: {total}, {at_campus} at an outdoor campus place ({at_campus / max(1, total):.0%})")
    for pcid, pname in roster:
        p_used_parts: dict[int, int] = {}
        p_npcs = []
        zone_hits = 0
        for base in base_npcs:
            ncid, zone = base["cid"], base["zone"]
            if ncid == pcid:
                p_npcs.append({**base, "talks": []})
                continue
            cand = sorted(
                [t for t in pair_talks[(pcid, ncid)] if t["zone"] == zone or is_school(t["place"])],
                key=lambda t: (0 if t["zone"] == zone else 1, term_rank(parts[t["part"]][0]), t["part"], t["line"]),
            )
            picked = cand[:MAX_TALKS]
            zone_hits += sum(1 for t in picked if t["zone"] == zone)
            out_talks = [talk_out(t, p_used_parts) for t in picked]
            # for two members meeting at a campus place: their exchanges there, either one speaking first
            by_place: dict[str, list[dict]] = defaultdict(list)
            for t in sorted(pair_talks[(pcid, ncid)] + pair_talks[(ncid, pcid)],
                            key=lambda t: (term_rank(parts[t["part"]][0]), t["part"], t["line"])):
                at = campus_place(t["place"])
                if at and len(by_place[at]) < MEET_PER_PLACE:
                    by_place[at].append(t)
            meet = [talk_out(t, p_used_parts) for pid, _, _ in PLACES for t in by_place[pid]]
            meet_counts[(min(pcid, ncid), max(pcid, ncid))] = {pid: len(by_place[pid]) for pid, _, _ in PLACES if by_place[pid]}
            p_npcs.append({**base, "talks": out_talks, "meet": meet})
        p_part_list = [None] * len(p_used_parts)
        for pi, i in p_used_parts.items():
            p_part_list[i] = list(parts[pi])
        p_out = {"live": LIVE, "as": pcid, "asJa": names_ja[pcid].most_common(1)[0][0] if names_ja[pcid] else pname,
                 "zones": zones_out, "parts": p_part_list, "npcs": p_npcs}
        p_path = dest / f"npcs-{pcid}.json"
        p_path.write_text(json.dumps(p_out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        WRITTEN.append(p_path)
        few = [f"{n['name']} {len(n['talks'])}" for n in p_npcs if n["cid"] != pcid and len(n["talks"]) < MAX_TALKS]
        few += [f"{n['name']} meets nowhere" for n in p_npcs if n["cid"] != pcid and not n.get("meet")]
        print(f"{p_path.relative_to(REPO)} ({pname}): {sum(len(n['talks']) for n in p_npcs)} talks ({zone_hits} at her spot), "
              f"{len(p_part_list)} parts, {p_path.stat().st_size / 1e3:.0f} kB" + (f"; under {MAX_TALKS}: {', '.join(few)}" if few else ""))
    names = dict(roster)
    for (a, b), c in sorted(meet_counts.items()):
        print(f"meet {names[a]} + {names[b]}: " + (", ".join(f"{k} {v}" for k, v in c.items()) or "none at a campus place"))


def publish_to_site(site_checkout: Path):
    """Copy this run's files into a hasu-web-reader worktree's public/data/campus/ (the browser campus walk loads
    them), removing the npcs*.json files there this run didn't write; then a PR in that worktree. Never the main
    checkout (hasu-web-reader's CLAUDE.md: don't edit it)."""
    import shutil
    import subprocess
    root = site_checkout.resolve()
    main_checkout = subprocess.run(["git", "-C", str(root), "worktree", "list", "--porcelain"], capture_output=True,
                                   text=True, check=True).stdout.splitlines()[0].removeprefix("worktree ")
    if Path(main_checkout).resolve() == root:
        raise SystemExit(f"--site {root} is hasu-web-reader's main checkout: give a worktree of it")
    site = root / "public" / "data" / "campus"
    site.mkdir(parents=True, exist_ok=True)
    names = {f.name for f in WRITTEN}
    for f in WRITTEN:
        shutil.copy2(f, site / f.name)
    stale = [f for f in site.glob("npcs*.json") if f.name not in names]
    for f in stale:
        f.unlink()
    print(f"copied {len(WRITTEN)} files to {site}" + (f", removed {len(stale)} the generator no longer makes" if stale else ""))


if __name__ == "__main__":
    import sys
    main()
    if "--site" in sys.argv:
        i = sys.argv.index("--site")
        if i + 1 >= len(sys.argv):
            raise SystemExit("--site <a hasu-web-reader worktree>")
        publish_to_site(Path(sys.argv[i + 1]))
