#!/usr/bin/env python3
"""Place the Fes×LIVEs in the story's timeline: public/data/story_lives.json.

The game released its story a few parts at a time, and each Fes×LIVE was streamed on one evening in between: often
the month's last part (its epilogue) opened an hour after the live ended. So each Fes×LIVE goes after the last part
that had opened before it began, compared in UTC:
  AdvDatasRecord.StartTime  when each part opened (the 5.1.0 masterdata, advdatas.tsv; fields from dump.cs)
  liveStart                 when the live began (public/data/live_index.json, the archive's live_start_time)
Only the main story's 103rd to 105th terms (AdvSeries 103xxx to 105xxx) take lives: the 102nd term's Shades of Stars
(102001) is a prequel the game released in 2025 but lists first, and the two special chapters (2000xx) opened after
the last live. Every Fes×LIVE in the archive list (liveType 1) is placed, also the ones the 3D viewer doesn't have
(the reader shows them locked). With×MEETS (liveType 2, 300+) aren't placed.

Only the placement is written (archiveId, after): the site joins each live's name, date, thumbnail and viewer id from
live_index.json when it loads (src/storyTimeline.ts), so rebuilding the live index (a live newly in the viewer) needs no
rerun. Rerun this when a live's start time or the story's parts change.

Usage: uv run scripts/build_story_lives.py   (after build_story_index.py / build_live_index.py)
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_live_index import DATA  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
STORY_INDEX = ROOT / "public" / "data" / "story_index.json"
LIVE_INDEX = ROOT / "public" / "data" / "live_index.json"
OUT = ROOT / "public" / "data" / "story_lives.json"
MASTER = DATA / ".inspect-tmp" / "gam0454" / "dl" / "masterdata-decoded"
DUMP = DATA / "data-inspect" / "client-dump-5.1.0" / "dump.cs"


def advdatas() -> list[dict[str, str]]:
    """advdatas.tsv as dicts, keyed by AdvDatasRecord's fields in dump.cs (the columns are its backing fields in
    declaration order, docs/game-data.md). Split on tabs, never with the csv module; the header row is column hashes."""
    m = re.search(r"public sealed class AdvDatasRecord : MasterdataRecordBase.*?\n\{(.*?)\n\t// Properties", DUMP.read_text(encoding="utf-8"), re.S)
    if not m:
        sys.exit(f"AdvDatasRecord: not in {DUMP}")
    cols = re.findall(r"<(\w+)>k__BackingField", m[1])
    path = MASTER / "advdatas.tsv"
    out = []
    for line in path.read_text(encoding="utf-8").split("\n")[1:]:
        if line:
            v = line.split("\t")
            if len(v) != len(cols):
                sys.exit(f"{path.name}: {len(v)} columns, AdvDatasRecord has {len(cols)}")
            out.append(dict(zip(cols, v)))
    return out


def utc(s: str) -> str:
    """'2023-06-29 12:00:00' (masterdata, UTC) or '2023-06-29T10:50:03.775Z' (archive) as 'YYYY-MM-DDTHH:MM:SS'."""
    return s.replace(" ", "T").rstrip("Z")[:19]


def main() -> None:
    opened = {r["ScriptId"]: utc(r["StartTime"]) for r in advdatas()}
    index = json.loads(STORY_INDEX.read_text(encoding="utf-8"))
    # the main story's parts in the menu's order (series by id, parts in the game's OrderId order)
    parts = [p["scriptId"] for s in index["series"] if s["segment"] == 0 and 103000 < s["id"] < 106000 for p in s["parts"]]
    missing = [p for p in parts if p not in opened]
    if missing:
        sys.exit(f"no StartTime in advdatas.tsv for {missing}")
    # the placement assumes parts opened in the menu's order; stop if a re-export ever breaks that
    for a, b in zip(parts, parts[1:]):
        if opened[b] < opened[a]:
            sys.exit(f"{b} opened before {a} ({opened[b]} < {opened[a]})")

    lives = json.loads(LIVE_INDEX.read_text(encoding="utf-8"))["lives"]
    out = []
    for live in sorted((l for l in lives if (l.get("liveType") or 1) == 1 and l.get("liveStart")), key=lambda l: l["liveStart"]):
        start = utc(live["liveStart"])
        before = [p for p in parts if opened[p] <= start]
        if not before:
            sys.exit(f"{live['name']}: before every part")
        after = before[-1]
        out.append({"archiveId": live["archiveId"], "after": after})
    OUT.write_text(
        json.dumps(
            {
                "source": {
                    "placement": "after the last part whose AdvDatasRecord.StartTime (5.1.0 masterdata advdatas.tsv, UTC) "
                    "is at or before the live's liveStart (live_index.json); main story 103001-105012 only; "
                    "details joined from live_index.json at runtime",
                },
                "lives": out,
            },
            ensure_ascii=False,
            indent=1,
        )
        + "\n",
        encoding="utf-8",
    )
    print(f"{len(out)} Fes×LIVEs -> {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
