#!/usr/bin/env python3
"""The story's 3D sets for the character viewer's Room list: src/characters/storySets.ts.

A set is a story prop (3d/ppadv/ppadvNNN_<name>/, exported by scripts/export_costume.py) numbered 100–299 that the
scripts show with prop_show (public/data/scenarios), less the loose furniture of that range (chairs, desks, tables, a
futon, monitors...). Each keeps its most common prop_show transform (position, rotation, scale), which the viewer turns
into a placement about the member, standing her where the story's characters stand while it's shown (their median
position at floor level, facing 180 as they mostly do); a set never shown with characters takes theirs from the sets
shown at the same transform (the club room's variants), else the story's usual spot (0, -1.25, 0), where 2,103 of the
scripts' character placements are (counted 2026-12-19). Its name is made from the prop's own (clubroom_9_star:
"Club room 9, stars"), its group from the words in it (a name several share gets the prop's number), and sets are listed by group then number.

Usage: uv run scripts/make_story_sets.py
"""

from __future__ import annotations

import json
import re
from collections import Counter, defaultdict
from statistics import median
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "src" / "characters" / "storySets.ts"
STORE = Path.home() / "github" / "hasu-web-reader" / "public" / "assets" / "3d" / "ppadv"

FURNITURE = re.compile(r"(chair|desk|table|futon|monitor|movie|board|_mat$|speaker|usb|deskwithpc|_pc$|inbed|oturu|toumorokoshi|pot$|hallpart)")
MEMBERS = {"kaho": "Kaho", "sayaka": "Sayaka", "kozue": "Kozue", "tuzuri": "Tsuzuri", "megumi": "Megumi", "rurino": "Rurino",
           "ginko": "Ginko", "hime": "Hime", "kosuzu": "Kosuzu", "ceras": "Ceras", "izumi": "Izumi"}
WORDS = {"clubroom": "Club room", "lessonroom": "Lesson room", "schoolgate": "School gate", "schoolyard": "Schoolyard",
         "schoolhouse": "School building", "hallway2f": "2F hallway", "courtyard": "Courtyard", "classroom": "Classroom",
         "corridor": "Corridor", "dorm": "dorm", "hall": "Hall", "hall2": "Hall 2", "hall3": "Hall 3", "rooftop": "Rooftop",
         "beach": "Beach", "bath": "Bath", "onsen": "Onsen", "yunokuni": "Yunokuni", "karaoke": "Karaoke", "lounge": "Lounge",
         "ishikawalibrary": "Ishikawa library", "naganostudio": "Nagano studio", "naganohospital": "Nagano hospital",
         "emptyroom": "Empty room", "akibadome": "Akiba dome", "mizukawa": "Mizukawa", "club": "club", "night": "night",
         "evening": "evening", "snow": "snow", "spring": "spring", "normal": "", "day": "day", "rain": "rain", "star": "stars",
         "flower": "flowers", "villa": "villa", "house": "house", "nowin": "no windows", "nodoor": "no door", "nopot": "no pot",
         "nohouse": "no house", "noneon": "no neon", "event": "event", "back": "back", "left": "left", "right": "right",
         "close": "close", "izumiroom": "Izumi's door"}


def label(name: str) -> str:
    parts = name.split("_")
    head, rest = parts[0], parts[1:]
    for key, who in MEMBERS.items():
        if head.startswith(key):
            kind = head[len(key):] or "room"
            words = [f"{who}'s {WORDS.get(kind, kind)}"]
            break
    else:
        words = [WORDS.get(head, head)]
    for w in rest:
        if w.isdigit():
            words[-1] += f" {w}" if len(w) < 3 else ""
        elif WORDS.get(w, w):
            words.append(WORDS.get(w, w))
    text = words[0] + (", " + " ".join(words[1:]) if len(words) > 1 else "")
    return text[0].upper() + text[1:]


def group(name: str) -> str:
    if any(name.startswith(k) for k in MEMBERS):
        return "Members' homes"
    if name.startswith("clubroom") or name.startswith("lessonroom"):
        return "Club"
    if re.match(r"(school|courtyard|classroom|corridor|hall|rooftop|lounge|emptyroom)", name):
        return "School"
    return "Out and about"


# Sets whose spot is taken from the characters seen (VISIBLE_SPOT), and sets left out, from the viewer's renders of
# every set (2026-12-20): with the usual spot she stood behind a shelf (110), 0.8 m under the ground (153), off the
# floor (168) or without one (236, never shown with characters); the spot of the characters seen fits each. Left out,
# a void round her from every side (222, Kozue's villa: a few pieces of wall; retried 2026-12-21 with the open-floor
# search, which stands her on its floor seen whole), no open floor within 4 m of any spot (295), less than 90% of her
# seen at phone size from the open floor found (123, 87%), no character is ever in it (156), or
# it's a few loose pieces the story shows with another set (117 and 118 with the Mizukawa club, 260 with Rurino's room),
# or a few wall pieces with no floor anywhere to stand her on (232 and 234, Tsuzuri's house; 2026-12-20, when the viewer
# began finding her the nearest open floor: loadStorySet in src/characters/room.ts).
# Sets whose starting view is another side of her (`view`: the set turned about her, degrees): from the story's camera
# side a glazed partition of the club room's wall stood between the viewer's front camera and her in 110 (the user's
# ask, 2026-12-20; 135° picked from renders of it turned every 45°). 152 (a school corridor, back 2026-12-21): from
# the story's side nothing stood behind her, from 270° the corridor's doors and windows do (picked from renders of it
# turned every 90°; 100% of her seen at desktop and phone sizes).
VIEW_TURN = {"ppadv110_clubroom": 135, "ppadv152_corridor": 270}
VISIBLE_SPOT = {"ppadv110_clubroom", "ppadv153_courtyard_evening", "ppadv168_ishikawalibrary", "ppadv236_tuzurihouse"}
LEFT_OUT = {"ppadv222_kozuevilla", "ppadv295_izumiroom", "ppadv123_mizukawa_corridor_nodoor",
            "ppadv156_clubroom_flower", "ppadv117_mizukawa_club_right", "ppadv118_mizukawa_club_left",
            "ppadv260_rurinoroom_set_10510", "ppadv232_tuzurihouse", "ppadv234_tuzurihouse"}


def main() -> None:
    placed: dict[str, Counter[str]] = defaultdict(Counter)
    # where the characters stand while each set is shown (char_spawn / char_move positions), and where those seen
    # stand at each line (visible ones, at dialogue: weighted by how long they're on screen)
    standing: dict[str, list[list[float]]] = defaultdict(list)
    seen: dict[str, list[list[float]]] = defaultdict(list)
    for f in sorted((ROOT / "public" / "data" / "scenarios").glob("*.json")):
        events: list[dict] = []
        def walk(o):
            if isinstance(o, dict):
                if o.get("type") in ("prop_show", "prop_hide", "char_spawn", "char_move", "char_visibility", "char_hide", "dialogue"):
                    events.append(o)
                for v in o.values():
                    walk(v)
            elif isinstance(o, list):
                for v in o:
                    walk(v)
        walk(json.loads(f.read_text()))
        shown: dict[str, str] = {}
        pos: dict[str, list[float]] = {}
        visible: dict[str, bool] = {}
        for o in events:
            pid = str(o.get("id", ""))
            who = o.get("character")
            if o["type"] == "char_spawn":
                visible[who] = True
            elif o["type"] == "char_visibility":
                visible[who] = bool(o.get("visible"))
            elif o["type"] == "char_hide":
                visible[who] = False
            if o["type"] in ("char_spawn", "char_move") and isinstance(o.get("position"), list):
                pos[who] = o["position"]
            if o["type"] == "dialogue":
                for sid in set(shown.values()):
                    seen[sid] += [pos[c] for c, v in visible.items() if v and c in pos and -4 < pos[c][1] < 2]
            elif o["type"] == "prop_show" and pid.startswith("ppadv"):
                shown[o.get("alias")] = pid
                if pid[5:8].isdigit() and 100 <= int(pid[5:8]) < 300:
                    placed[pid][json.dumps([o.get("position"), o.get("rotation"), o.get("scale")])] += 1
            elif o["type"] == "prop_hide":
                shown.pop(o.get("alias"), None)
            # (a character parked out of sight, 1000 m up or 7 m over a room, isn't standing in it)
            elif o["type"] in ("char_spawn", "char_move") and isinstance(o.get("position"), list) and -4 < o["position"][1] < 2:
                for sid in shown.values():
                    standing[sid].append(o["position"])
    order = ["Club", "School", "Members' homes", "Out and about"]
    rows = []
    for pid, counts in placed.items():
        name = pid.split("_", 1)[1]
        if FURNITURE.search(name) or pid in LEFT_OUT:
            continue
        if not (STORE / pid / f"{pid}.glb").exists():
            print(f"[skip] {pid}: not in the store")
            continue
        transform = counts.most_common(1)[0][0]
        pos, rot, scale = json.loads(transform)
        # her spot: where the story's characters stand while it's shown (their median); a set never shown with any takes
        # the characters' spot of the sets shown where it is (the club room's variants), else the story's usual
        ps = (pid in VISIBLE_SPOT and seen.get(pid)) or standing.get(pid) or [p for other, c in placed.items() if c.most_common(1)[0][0] == transform for p in standing.get(other, [])]
        stand = [round(median(p[i] for p in ps), 3) for i in range(3)] if ps else [0, -1.25, 0]
        rows.append((order.index(group(name)), pid, label(name), group(name), pos, rot, scale or [1, 1, 1], stand))
    rows.sort()
    # names several sets share get their prop's number (Club room 101, Club room 102...)
    names = Counter(r[2] for r in rows)
    rows = [(*r[:2], f"{r[2]} · {r[1][5:8]}" if names[r[2]] > 1 else r[2], *r[3:]) for r in rows]
    lines = [
        f'  {{ id: "{pid}", name: {json.dumps(lab)}, group: {json.dumps(grp)}, at: {json.dumps(pos)}, turn: {json.dumps(rot)}, scale: {json.dumps(scale)}, stand: {json.dumps(stand)}'
        + (f", view: {VIEW_TURN[pid]}" if pid in VIEW_TURN else "") + " },"
        for _, pid, lab, grp, pos, rot, scale, stand in rows
    ]
    OUT.write_text(
        "// Generated by scripts/make_story_sets.py: don't edit by hand.\n\n"
        "/**\n * A story set: its prop id, a name and group for the list, its most common prop_show transform (Unity's) and where the\n"
        " * story's characters stand while it's shown (their median height and depth; across at 0); `view`, where there's one,\n"
        " * turns the set about her (degrees) for a clearer starting view.\n */\n"
        "export interface StorySet { id: string; name: string; group: string; at: number[]; turn: number[]; scale: number[]; stand: number[]; view?: number }\n\n"
        f"/** The story's 3D sets ({len(rows)}), by group then number. */\n"
        "export const STORY_SETS: StorySet[] = [\n" + "\n".join(lines) + "\n];\n"
    )
    print(f"{OUT.relative_to(ROOT)}: {len(rows)} sets")
    for g in order:
        print(f"  {g}: {', '.join(r[2] for r in rows if r[3] == g)}")


if __name__ == "__main__":
    main()
