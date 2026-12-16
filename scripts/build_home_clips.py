#!/usr/bin/env python3
"""Build public/data/home_clips.json, what the front page shows with each of its clips.

The moments are picked by hand in scripts/home_clips/moments.json, plus one per With×MEETS in withmeets_lines.json
(pick_withmeets_lines.py); `render_home_clips.mjs` renders them. For each,
from the live's own files (its index.json and, for a With×MEETS quote, subs.json):
  - the song playing at the moment (the timeline it falls in, with its Japanese and English titles);
  - the members on stage then (each member's `visibility` track; none for a live without those tracks);
  - the live's setlist (its song timelines, each to the next timeline's start) and length, for the page's setlist ribbon;
  - the quote: the subtitle cues that start within the moment's `quote` range [start, end];
and from public/data/live_index.json the archive's name and start time.

Usage:
  uv run scripts/build_home_clips.py            # each live's files from the bucket
  uv run scripts/build_home_clips.py --local    # from the main checkout's public/assets/live (may be stale)
"""

from __future__ import annotations

import argparse
import json
import subprocess
from pathlib import Path

from build_live_index import read_json_bytes

ROOT = Path(__file__).resolve().parent.parent
MOMENTS = [ROOT / "scripts" / "home_clips" / f for f in ("moments.json", "withmeets_lines.json")]
LIVE_INDEX = ROOT / "public" / "data" / "live_index.json"
OUT = ROOT / "public" / "data" / "home_clips.json"
LOCAL_LIVE = Path.home() / "github" / "hasu-web-reader" / "public" / "assets" / "live"
BUCKET = "gs://hasu-archive-assets"


def read_live_file(live: str, name: str, local: bool):
    if local:
        raw = (LOCAL_LIVE / live / name).read_bytes()
    else:
        raw = subprocess.run(["gcloud", "storage", "cat", f"{BUCKET}/live/{live}/{name}"], capture_output=True, check=True).stdout
    return read_json_bytes(raw)


def visible_at(member: dict, t: float) -> bool:
    """The member's `visibility` track at t: its last change at or before t (none yet: on stage)."""
    seen = True
    for v in member.get("visibility", []):
        if v["t"] > t:
            break
        seen = v["visible"]
    return seen


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--local", action="store_true", help="read each live's files from the local store, not the bucket")
    args = ap.parse_args()

    moments = [m for f in MOMENTS for m in json.loads(f.read_text())["moments"]]
    archives = {l["viewer"]["id"]: l for l in json.loads(LIVE_INDEX.read_text())["lives"] if l.get("viewer")}
    indexes: dict[str, dict] = {}
    clips = []
    for m in moments:
        live = m["live"]
        if live not in archives:
            raise SystemExit(f"{m['id']}: {live} isn't in live_index.json's viewer lives")
        if live not in indexes:
            indexes[live] = read_live_file(live, "index.json", args.local)
        ix = indexes[live]
        timelines = ix.get("timelines") or []
        # the song playing: the timeline the moment falls in, when that's a song (a talk between songs isn't one)
        current = None
        for i, x in enumerate(timelines):
            end = timelines[i + 1]["start"] if i + 1 < len(timelines) else ix["duration"]
            if x["start"] <= m["t"] < end:
                current = x
        is_song = lambda x: x.get("kind") == "song" and x.get("titleJa")  # noqa: E731
        # each song to the next timeline's start (the talk that follows is a timeline of its own) or the live's end
        songs = [
            {"start": round(x["start"], 2), "end": round(timelines[i + 1]["start"] if i + 1 < len(timelines) else ix["duration"], 2),
             "ja": x["titleJa"], "en": x.get("titleEn") or x["titleJa"]}
            for i, x in enumerate(timelines)
            if is_song(x)
        ]
        song = {"ja": current["titleJa"], "en": current.get("titleEn") or current["titleJa"]} if current and is_song(current) else None
        clip = {
            "id": m["id"],
            "live": live,
            "t": m["t"],
            "dur": m["dur"],
            "portrait": bool(ix.get("portrait")),
            "name": archives[live]["name"],
            "liveStart": archives[live]["liveStart"],
            "duration": round(ix["duration"], 2),
            # a live without visibility tracks (撫子祭, fes-20250629) can't say who's on stage: none listed
            "members": [x["characterId"] for x in ix["members"] if visible_at(x, m["t"])] if any(x.get("visibility") for x in ix["members"]) else [],
            "song": song,
            "setlist": songs,
        }
        if "quote" in m:
            subs = read_live_file(live, "subs.json", args.local)["cues"]
            a, b = m["quote"]
            cues = [{"s": c["s"], "e": c["e"], "c": c.get("c"), "ja": c["ja"], "en": c["en"]} for c in subs if a <= c["s"] <= b]
            if not cues:
                raise SystemExit(f"{m['id']}: no subtitle starts within {m['quote']}")
            clip["quote"] = cues
        clips.append(clip)
    OUT.write_text(json.dumps({"clips": clips}, ensure_ascii=False, indent=1) + "\n")
    print(f"{OUT.relative_to(ROOT)}: {len(clips)} clips")


if __name__ == "__main__":
    main()
