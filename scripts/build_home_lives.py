#!/usr/bin/env python3
"""Build public/data/home_lives.json: what the front page's stage shows for a Fes×LIVE concert without a clip.

Each concert pointed at in the Lives tab's list puts its setlist on the stage, not only the 8 with a clip
(home_clips.json); this is the same for every concert in 3D (live_index.json's viewer lives, Fes×LIVE):
  - its setlist: the song timelines of its index.json, each to the next timeline's start, the titled ones only (as
    build_home_clips.py), with the game's jacket where it has one (song_jackets.json, export_song_jackets.py);
  - its length (index.json `duration`), for the setlist ribbon;
  - the story part it follows (story_lives.json `after`), its slug and a short label ("103期 Episode 7, Part 2").

Usage:
  uv run scripts/build_home_lives.py            # each live's index.json from the bucket
  uv run scripts/build_home_lives.py --local    # from the local store
"""

from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

from build_live_index import live_files

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "public" / "data"
OUT = DATA / "home_lives.json"


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--local", action="store_true", help="read each live's index.json from the local store")
    args = ap.parse_args()

    index = json.loads((DATA / "live_index.json").read_text())["lives"]
    concerts = {l["viewer"]["id"]: l for l in index if l.get("viewer") and (l.get("liveType") or 1) == 1}
    jackets = json.loads((DATA / "song_jackets.json").read_text())["jackets"]
    after = {x["archiveId"]: x["after"] for x in json.loads((DATA / "story_lives.json").read_text())["lives"]}
    parts = {}
    for s in json.loads((DATA / "story_index.json").read_text())["series"]:
        # "Episode 7" from 'Episode 7: "Senpai and Kouhai"' or 'Episode 11 "A Story…"' ("Chapter 13" for 104期's last; the
        # title itself is the reader's to show)
        m = re.match(r"(Episode|Chapter) \d+", s.get("titleEn") or "")
        episode = m.group(0) if m else s["title"]
        for p in s["parts"]:
            # a numbered part as "Part 8"; a named one as the game names it (WISH2, ED1, CODA3)
            part = f"Part {p['number']}" if p["number"].isdigit() else p["number"]
            parts[p["scriptId"]] = {"slug": p["slug"], "label": f"{s['yearText']} {episode}, {part}"}

    files = live_files("index.json", args.local, only=set(concerts))
    out = {}
    for lid in sorted(concerts):
        ix = files.get(lid)
        if ix is None:
            raise SystemExit(f"no index.json for {lid}")
        tl = ix.get("timelines") or []
        setlist = [
            {"start": round(x["start"], 2), "end": round(tl[i + 1]["start"] if i + 1 < len(tl) else ix["duration"], 2),
             "ja": x["titleJa"], "en": x.get("titleEn") or x["titleJa"],
             **({"jacket": jackets[x["titleJa"]]} if x["titleJa"] in jackets else {})}
            for i, x in enumerate(tl)
            if x.get("kind") == "song" and x.get("titleJa")
        ]
        entry = {"duration": round(ix["duration"], 2), "setlist": setlist}
        part = parts.get(after.get(concerts[lid].get("archiveId", ""), ""))
        if part:
            entry["after"] = part
        out[lid] = entry
    OUT.write_text(json.dumps({"lives": out}, ensure_ascii=False, separators=(",", ":")) + "\n")
    print(f"{OUT}: {len(out)} concerts, {sum(len(e['setlist']) for e in out.values())} songs, "
          f"{sum(1 for e in out.values() if 'after' in e)} placed in the story")


if __name__ == "__main__":
    main()
