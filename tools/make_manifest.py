#!/usr/bin/env python3
"""The campus walk's Unity bundle manifest: campus_manifest.json (git-ignored: it names local files).

Unity loads the game's own iOS asset bundles at run time from the local dump (data-inspect/ios-full, docs/game-data.md),
never from the project. This lists, for each asset the campus needs, its bundle and every bundle it depends on (from
.inspect-tmp/ios_index.jsonl in the main checkout): stage 38, the members' With×MEETS rooms (ROOMS, as
src/characters/room.ts; CampusRooms.cs), every exported costume of the members who have a room or are on the campus
(hasu-web-reader's public/data/live_costumes.json, the wardrobe's list; their winter uniforms with loafers, series 1006, are the campus's,
as the browser's campusCostume), the story motions for standing, walking and running (and the run-out CampusFaceTest holds), and each member's standing motion
from this repo's data/campus/npcs.json. The 2-byte prefix the game adds is stripped when Unity loads them.

Usage: uv run tools/make_manifest.py
"""
from __future__ import annotations

import json
import os
from pathlib import Path

HERE = Path(__file__).resolve().parent
PROJECT = HERE.parent
# the hasu-web-reader main checkout: the dump, the bundle index and the asset store live there only
MAIN = Path(os.environ.get("HASU_WEB_READER", Path.home() / "github" / "hasu-web-reader"))


def campus_data() -> Path:
    """The campus walk's data (npcs.json): HASU_CAMPUS_DATA, else this repo's data/campus (tools/make_campus_npcs.py)."""
    d = Path(os.environ.get("HASU_CAMPUS_DATA", PROJECT / "data" / "campus"))
    if not (d / "npcs.json").exists():
        raise SystemExit(f"no campus data in {d}: run tools/make_campus_npcs.py")
    return d
INDEX = MAIN / ".inspect-tmp" / "ios_index.jsonl"

SCENE = "Assets/school-resources/AssetBundles/Live/3d/Scenes/3d_stage_{}.unity"
# the members' own rooms (livelocations NN 名前自室) and whose they are: CampusRooms.cs
ROOMS = {"06": 1031, "09": 1032, "10": 1022, "11": 1021, "12": 1023, "15": 1033, "27": 1041, "28": 1043, "29": 1042,
         "32": 1051, "34": 1052}
# M4: dated 1st & 2nd music halls (01/18/19/22/25, 26/31/33/35/37/39) and With×MEETS club/lesson/studio rooms (03/07/24)
EXTRA_STAGES = ["01", "18", "19", "22", "25", "26", "31", "33", "35", "37", "39", "03", "07", "24"]
# M4: story 3D sets (prefab bundles) behind campus & hub doors (CampusPlaces.cs, CampusDoors.cs)
STORY_SETS = [
    "ppadv141_hall", "ppadv161_classroom", "ppadv169_rooftop_night",
    "ppadv101_clubroom", "ppadv131_lessonroom",
    "ppadv171_lounge", "ppadv180_lounge_night", "ppadv111_bath",
    "ppadv164_schoolgate_spring", "ppadv165_schoolgate_normal", "ppadv166_schoolgate_snow_night",
    "ppadv167_schoolgate_event_10512",
    "ppadv139_courtyard", "ppadv153_courtyard_evening", "ppadv154_courtyard_night", "ppadv157_courtyard_snow",
]
# standing (通常立ち), the walk (Kaho's 歩く loop) and the run (走る loop), and the run-out (前に走り出る) CampusFaceTest
# holds for its comparison with the browser
MOTIONS = ["mot_00_00010", "mot_00_40420", "mot_00_01280", "mot_00_40002"]
# Tea in the club room (TeaParty, from 104-ep13-part11 turn 4): pour, finish, hold the saucer, serve; seated, drinking
TEA_MOTIONS = ["mot_00_06190", "mot_00_06191", "mot_00_06200", "mot_00_06201", "mot_00_20011", "mot_00_22850"]
# its set and props come from the scene itself, as TeaParty reads it: every prop and hand prop up to that turn's end
TEA_SCENE, TEA_TURN = "104-ep13-part11", 4
# and its guests beyond the campus's: Kozue, as the scene has her
TEA_GUESTS = [1021]
# Boxes into Kaho's room (BoxParty, from 104-ep1-part17 turn 0, and the lift and put of 103-ep1-part2 / 104-ep4-part1):
# lift, put down, hold the box; the double box Sayaka carries in 104-ep3-part8
BOX_MOTIONS = ["mot_00_02160", "mot_00_02161", "mot_00_04490"]
BOX_SCENE, BOX_TURN = "104-ep1-part17", 0
BOX_EXTRA = ["ppadv365_cardboard_doble"]
# Fishing (FishParty): standing with a rod (103-ep17-part5), snatching it up, looking at the catch and holding it up
# (104-ep6-part4); the rod and the fish on its line
FISH_MOTIONS = ["mot_00_04311", "mot_00_05270", "mot_00_05280", "mot_00_05281"]
FISH_PROPS = ["ppadv303_fishingrod_tsuzuri", "ppadv613_getfish"]
# Rafting (RaftParty, 104-ep1-part8): paddling, capsizing, floating, the finish's lunge; the raft, its wake, the branch
# and the broken one, the human-sized splash
RAFT_MOTIONS = ["mot_00_04320", "mot_00_04321", "mot_00_04330", "mot_00_04322"]
RAFT_PROPS = ["ppadv328_raft", "ppadv337_watersplash_rack", "ppadv329_woodstick", "ppadv331_woodstick_broke", "ppadv346_watersplash_humansize"]
# M17a/M17c/M17d: the recorded Fes×LIVE concerts the walk plays (LiveShow: The Buds after Snowmelt on stage 38, the four
# in the 1st music hall, the eight in the 2nd), from the local live store: each member's costumes (index.json
# members[].costumes) and hand props (items.json: 3d_item_<id:D9>, as the browser's items.ts itemAssetId)
LIVES = ["fes-20251228", "fes-20231030", "fes-20231030-2", "fes-20231228", "fes-20240229",
         "fes-20240328", "fes-20241028", "fes-20241028-2", "fes-20250330", "fes-20250430", "fes-20250629",
         "fes-20251031", "fes-20260330"]
# M17b/M17c: the concerts whose show timelines survive in the game's bundles (The Buds', 竜胆祭's, Bloom Garden Party's;
# none of the others' is in the bundle index)
LIT = ["fes-20251228", "fes-20251031", "fes-20260330"]


def live_assets(live: str) -> list[str]:
    """A recorded concert's costumes and hand props (the live store's index.json and items.json), or none without them."""
    base = Path(os.environ.get("HASU_ASSET_STORE", MAIN / "public" / "assets")) / "live" / live
    if not (base / "index.json").exists():
        print(f"{live}: not in the local live store")
        return []
    index = json.loads((base / "index.json").read_text(encoding="utf-8"))
    ids = [c["costume"] for m in index["members"] for c in m["costumes"]]
    items = base / "items.json"
    if items.exists():
        for entries in json.loads(items.read_text(encoding="utf-8"))["members"].values():
            ids += [f"3d_item_{e['item']:09d}" for e in entries]
    return list(dict.fromkeys(ids))


def live_timelines(live: str) -> list[str]:
    """M17b: a recorded concert's show timelines (index.json timelines[]: 3d_timeline_*), each once, or none."""
    index = Path(os.environ.get("HASU_ASSET_STORE", MAIN / "public" / "assets")) / "live" / live / "index.json"
    if not index.exists():
        return []
    timelines = json.loads(index.read_text(encoding="utf-8")).get("timelines", [])
    return list(dict.fromkeys(t["timeline"] for t in timelines if t.get("timeline")))


def scene_props(slug: str, last_turn: int) -> list[str]:
    """The props and hand props of a minigame's scene (hasu-web-reader's compiled scenario), up to a turn."""
    scenario = json.loads((MAIN / "public" / "data" / "scenarios" / f"{slug}.json").read_text(encoding="utf-8"))
    ids = []
    for turn in scenario["turns"][: last_turn + 1]:
        for e in turn.get("preEvents", []) + turn.get("intraEvents", []):
            if e.get("type") in ("prop_show", "char_item") and e.get("id"):
                ids.append(e["id"])
    return list(dict.fromkeys(ids))


def costume(cid: int) -> str:
    # Kozue's and Sayaka's loafer uniform is hairstyle 02 (src/campus/npcs.ts campusCostume)
    return f"3d_costume_1006{cid}{'02' if cid in (1021, 1032) else '01'}"


def main():
    by_file, by_cab, by_container = {}, {}, {}
    for line in INDEX.open(encoding="utf-8"):
        r = json.loads(line)
        by_file[r["file"]] = r
        for c in r.get("cabs", []):
            by_cab[c.lower()] = r["file"]
        for c in r.get("containers", []):
            by_container.setdefault(c, r["file"])  # the first bundle that holds it (the scene has two copies)

    def closure(f: str) -> list[str]:
        out, seen, todo = [], set(), [f]
        while todo:
            x = todo.pop()
            if x in seen:
                continue
            seen.add(x)
            out.append(x)
            for d in by_file[x].get("deps", []):
                t = by_cab.get(d.lower())
                if t and t not in seen:
                    todo.append(t)
        return out

    npcs = json.loads((campus_data() / "npcs.json").read_text(encoding="utf-8"))
    cids = [1031] + [n["cid"] for n in npcs["npcs"]]
    catalog = json.loads((MAIN / "public" / "data" / "live_costumes.json").read_text(encoding="utf-8"))
    wears = set(cids) | set(ROOMS.values())
    wardrobe = [c["id"] for c in catalog["costumes"] if c["exported"] and c["characterId"] in wears]
    wanted = [(f"3d_stage_{n}", SCENE.format(n)) for n in ["38", *ROOMS, *EXTRA_STAGES]]
    wanted += [(s, s) for s in STORY_SETS]
    wanted += [(c, c) for c in dict.fromkeys([costume(c) for c in cids + TEA_GUESTS] + wardrobe)]
    wanted += [(m, m) for m in dict.fromkeys(MOTIONS + TEA_MOTIONS + BOX_MOTIONS + FISH_MOTIONS + RAFT_MOTIONS + [n["idle"] for n in npcs["npcs"]])]
    wanted += [(p, p) for p in dict.fromkeys(scene_props(TEA_SCENE, TEA_TURN) + scene_props(BOX_SCENE, BOX_TURN) + BOX_EXTRA + FISH_PROPS + RAFT_PROPS)]
    # The field stage borrows the skinned panels and both sub-clips from one FBX. No second venue scene.
    wanted += [(asset, asset) for asset in ("__curtain_anm.fbx", "ppadv089_flower")]
    # M18's daytime sky over the field stage: the story's school yard set carries the game's own day dome.
    wanted += [("ppadv159_schoolyard", "ppadv159_schoolyard")]
    # The amphitheater is part of Stage 38. Only its decorations come from other bundles.
    wanted += [(asset, asset) for asset in ("__sc_bg033_sakura.fbx", "__sc_bg033_sakura.mat",
                                           "__sc_ppadv000_ownrromrur_speaker.fbx", "__moivngspot2501_001.fbx",
                                           "__sc_bg039_props_flower.mat",
                                           # stage 38's own model, unbatched: the show's hills (HikariStage.Treeline)
                                           "__sc_bg038_gakuen_all_00.fbx")]
    # The Buds' left-hand LiveMic props, liveitems 1171031 .. 1171052.
    wanted += [(mic, mic) for cid in (1031, 1032, 1033, 1041, 1042, 1043, 1051, 1052)
               for mic in [f"3d_item_00117{cid}"]]
    # M17's concerts: their costumes and hand props (most already listed above; dict.fromkeys below drops repeats)
    wanted += [(a, a) for live in LIVES for a in live_assets(live)]
    # M17b/M17c: the lit ones' show timelines (the songs' lighting, cameras and effects)
    wanted += [(t, t) for live in LIT for t in live_timelines(live)]
    wanted = list(dict.fromkeys(wanted))
    # M4. 043 is the empty room, 053 its door. Load the originals as textures in Unity.
    wanted += [(asset, asset) for asset in ("story_bg_image_043", "story_bg_image_053",
                                           "ppadv078_seitokaitable", "ppadv079_seitokaichair",
                                           "ppadv084_cookiebox", "ppadv085_tablet",
                                           # Sachi in 103-ep12-part7, seated at the table.
                                           "3d_costume_1001900701", "mot_00_20911")]
    # Walk from the two pairs of school doors through the story's actual corridors.
    wanted += [(asset, asset) for asset in ("ppadv148_schoolhouse_hallway2f", "ppadv190_corridor_dorm")]
    groups = []
    for name, container in wanted:
        main_file = by_container.get(container)
        if not main_file:
            print(f"{name}: not in the bundle index")
            continue
        files = closure(main_file)
        svc = by_container.get(f"{name}_svc")  # the shader variant collection, where there is one
        if svc and svc not in files:
            files.append(svc)
        groups.append({"name": name, "main": main_file, "files": files})
        if not name.startswith("3d_costume_"):
            print(f"{name}: {len(files)} bundles")
    out = PROJECT / "campus_manifest.json"
    out.write_text(json.dumps({"outDir": str(PROJECT / "out"), "groups": groups}, indent=1), encoding="utf-8")
    costumes = [g for g in groups if g["name"].startswith("3d_costume_")]
    print(f"{len(costumes)} costumes, {sum(len(g['files']) for g in costumes) / len(costumes):.0f} bundles each on average")
    print(f"{out}: {len(groups)} groups, {out.stat().st_size / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
