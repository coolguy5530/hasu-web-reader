"""Write a BundleProbe manifest (groups of main bundle + dependency closure) for container ids.

uv run python -I scripts/unity_cloth_export/make_probe_manifest.py <out.json> <outDir> <container id> [...]
Groups are named after the container (3d_costume_1002102201, mot_00_20911).
"""
import json
import sys
from pathlib import Path

def _find_main() -> Path:
    # the checkout holding the git-ignored game data (a worktree's parents include it)
    here = Path(__file__).resolve().parent
    for p in [here, *here.parents]:
        if (p / ".inspect-tmp" / "ios_index.jsonl").exists():
            return p
    sys.exit("cannot find the main checkout with .inspect-tmp/ios_index.jsonl")


MAIN = _find_main()
INDEX = MAIN / ".inspect-tmp/ios_index.jsonl"
IOS = MAIN / "data-inspect/ios-full"

out, out_dir, *ids = sys.argv[1:]
by_container, by_cab = {}, {}
for line in INDEX.open(encoding="utf-8"):
    rec = json.loads(line)
    for c in rec.get("containers", []):
        by_container.setdefault(c, rec)
    for cab in rec.get("cabs", []):
        by_cab[cab.lower()] = rec


def path_of(rec):
    p = Path(rec["file"])
    return str(p if p.is_absolute() else IOS / p)


groups = []
for cid in ids:
    rec = by_container.get(cid)
    if rec is None:
        sys.exit(f"no bundle has container {cid}")
    seen, todo, files = set(), [rec], []
    while todo:
        r = todo.pop()
        if r["file"] in seen:
            continue
        seen.add(r["file"])
        files.append(path_of(r))
        for dep in r.get("deps", []):
            d = by_cab.get(dep.lower())
            if d is not None:
                todo.append(d)
    missing = [f for f in files if not Path(f).exists()]
    if missing:
        sys.exit(f"{cid}: missing bundle files {missing[:3]}")
    groups.append({"name": cid, "main": files[0], "files": files})
    print(cid, len(files), "bundles")
json.dump({"outDir": out_dir, "groups": groups}, open(out, "w"), indent=1)
