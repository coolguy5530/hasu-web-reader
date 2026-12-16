#!/usr/bin/env python3
"""Build public/data/home_calendar.json, what the front page's "This week" needs besides live_index.json.

- `birthdays`: each member's birthday, from the game's member profiles (MemberProfiles, 「誕生日　　6月15日」), with her
  given name as the archive writes it in a birthday stream's title (「徒町小鈴生誕祭 ~17歳編~」), so the page can find her
  birthday streams in live_index.json by name.
- `starts`: where each live's main part begins, so "This week" opens it past the waiting before the show. With×MEETS:
  the 本編開始 chapter (all 145 have one). Fes×LIVE have no chapters; their timelines say it: the 本編開始 timeline
  (2025-04 on), else the house lights going down (`kyakudentodark_*`, 竜胆祭 on), else the first timeline after the
  stream starts that isn't the audience coming in (`kyakuden_*`) or the pre-show (`opening` before 0 s); for the 2023–24
  concerts that skips about a minute of waiting.

Reads each live's index.json from the bucket (`--local`: the main checkout's public/assets/live) and the decoded
masterdata in .inspect-tmp/gam0454/dl/masterdata-decoded (docs/game-data.md).

Usage:
  uv run scripts/build_home_calendar.py [--local]
"""

from __future__ import annotations

import argparse
import csv
import json
import re
import subprocess
import sys
from pathlib import Path

from build_live_index import DATA, read_json_bytes

ROOT = Path(__file__).resolve().parent.parent
MASTER = DATA / ".inspect-tmp" / "gam0454" / "dl" / "masterdata-decoded"
LIVE_INDEX = ROOT / "public" / "data" / "live_index.json"
OUT = ROOT / "public" / "data" / "home_calendar.json"
LOCAL_LIVE = Path.home() / "github" / "hasu-web-reader" / "public" / "assets" / "live"
BUCKET = "gs://hasu-archive-assets"


def tsv(name: str) -> list[list[str]]:
    csv.field_size_limit(sys.maxsize)
    with open(MASTER / name, encoding="utf-8", newline="") as f:
        return list(csv.reader(f, delimiter="\t"))[1:]  # the header row is column hashes


def birthdays() -> list[dict]:
    # Characters: id, family name, given name, ... (the 105th term's Ceras has only a given name)
    given = {r[0]: r[2] for r in tsv("characters.tsv") if r[2]}
    out: dict[str, tuple[int, int]] = {}
    for r in tsv("memberprofiles.tsv"):
        m = re.search(r"誕生日[\s　]*(\d+)月(\d+)日", "\t".join(r))
        if m and r[1] in given:
            out[r[1]] = (int(m[1]), int(m[2]))
    return [{"c": int(c), "month": md[0], "day": md[1], "given": given[c]} for c, md in sorted(out.items())]


def main_start(ix: dict) -> float | None:
    chapters = ix.get("chapters") or []
    for c in chapters:
        if c["name"] == "本編開始":
            return c["start"]
    timelines = ix.get("timelines") or []
    for label in ("本編開始", "kyakudentodark"):
        for t in timelines:
            if t.get("label", "").split("_")[0] == label:
                return t["start"]
    for t in timelines:
        if t["start"] >= 0 and not t.get("label", "").startswith("kyakuden"):
            return t["start"]
    return None


def read_index(live: str, local: bool) -> dict:
    if local:
        return read_json_bytes((LOCAL_LIVE / live / "index.json").read_bytes())
    raw = subprocess.run(["gcloud", "storage", "cat", f"{BUCKET}/live/{live}/index.json"], capture_output=True, check=True).stdout
    return read_json_bytes(raw)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--local", action="store_true", help="read each live's index.json from the local store, not the bucket")
    args = ap.parse_args()
    lives = [l["viewer"]["id"] for l in json.loads(LIVE_INDEX.read_text())["lives"] if l.get("viewer")]
    starts = {}
    for live in sorted(lives):
        s = main_start(read_index(live, args.local))
        if s is not None:
            starts[live] = round(s, 1)
    data = {"birthdays": birthdays(), "starts": starts}
    OUT.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n")
    print(f"{OUT.relative_to(ROOT)}: {len(data['birthdays'])} birthdays, starts for {len(starts)} of {len(lives)} lives")


if __name__ == "__main__":
    main()
