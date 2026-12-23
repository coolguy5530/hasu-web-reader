#!/usr/bin/env python3
"""The campus walk's Unity bundle manifest: campus_manifest.json (git-ignored: it names local files).

Unity loads the game's own iOS asset bundles at run time from the local dump (data-inspect/ios-full, docs/game-data.md),
never from the project. This lists, for each asset the campus needs, its bundle and every bundle it depends on (from
.inspect-tmp/ios_index.jsonl in the main checkout): stage 38, The Buds' members' winter uniforms with loafers (series
1006, as the browser's campusCostume), the story motions for standing, walking and running, and each member's standing
motion from this repo's data/campus/npcs.json. The 2-byte prefix the game adds is stripped when Unity loads them.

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

STAGE = "Assets/school-resources/AssetBundles/Live/3d/Scenes/3d_stage_38.unity"
MOTIONS = ["mot_00_00010", "mot_00_40004", "mot_00_40002"]  # standing (通常立ち), the walk and the run (gait.ts)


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
    wanted = [("3d_stage_38", STAGE)] + [(costume(c), costume(c)) for c in dict.fromkeys(cids)]
    wanted += [(m, m) for m in dict.fromkeys(MOTIONS + [n["idle"] for n in npcs["npcs"]])]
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
        print(f"{name}: {len(files)} bundles")
    out = PROJECT / "campus_manifest.json"
    out.write_text(json.dumps({"outDir": str(PROJECT / "out"), "groups": groups}, indent=1), encoding="utf-8")
    print(f"{out}: {len(groups)} groups")


if __name__ == "__main__":
    main()
