#!/usr/bin/env python3
"""Build public/data/pjsk_mv_index.json: the Project SEKAI MVs the front page's Project SEKAI tab lists (beta).

Reads every pjsk/mv/<id>/mv.json the MV player loads (scripts/pjsk_mv_export.py, docs/pjsk-mv.md) from the local
store (the main checkout's public/assets, the bucket's layout) and keeps the song MVs: the ones with a vocal. The
cut-ins (ids 1xxxxx and 2048xx, one dancer, no vocal) play inside their parent MV, so they aren't listed on their own,
as in the player.

Each entry: [id, Japanese name, English title or null when it's the same, seconds, dancers], by id (the game's order).

Usage:
  uv run scripts/build_pjsk_mv_index.py [--store ~/github/hasu-web-reader/public/assets]
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_STORE = Path.home() / "github" / "hasu-web-reader" / "public" / "assets"
OUT = ROOT / "public" / "data" / "pjsk_mv_index.json"


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--store", type=Path, default=DEFAULT_STORE)
    args = ap.parse_args()
    files = sorted((args.store / "pjsk" / "mv").glob("*/mv.json"))
    if not files:
        raise SystemExit(f"no mv.json under {args.store / 'pjsk' / 'mv'}")
    mvs = []
    cutins = 0
    for f in files:
        mv = json.loads(f.read_text(encoding="utf-8"))
        if not mv.get("vocals"):
            cutins += 1
            continue
        name, title = mv["name"], mv.get("title")
        mvs.append([mv["id"], name, title if title and title != name else None, round(mv["duration"]), len(mv["positions"])])
    mvs.sort(key=lambda m: m[0])
    OUT.write_text(json.dumps({"format": "pjsk-mv-index/1", "mvs": mvs}, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"{OUT.relative_to(ROOT)}: {len(mvs)} MVs ({cutins} cut-ins left out)")


if __name__ == "__main__":
    main()
