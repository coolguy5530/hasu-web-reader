#!/usr/bin/env python3
"""Build public/data/home_clips.json, what the front page shows with each of its clips.

The moments are picked by hand in scripts/home_clips/moments.json (`render_home_clips.mjs` renders them). For each,
from the live's own files (its index.json and, for a With×MEETS quote, subs.json):
  - the song playing at the moment (the timeline it falls in, with its Japanese and English titles);
  - the members on stage then (each member's `visibility` track; none for a live without those tracks);
  - the live's setlist (its song timelines, each to the next timeline's start) and length, for the page's setlist ribbon,
    each song with the game's jacket where it has one (public/data/song_jackets.json, export_song_jackets.py);
  - the quote: the subtitle cues that start within the moment's `quote` range [start, end];
and from public/data/live_index.json the archive's name and start time.

Usage:
  uv run scripts/build_home_clips.py            # each live's files from the bucket
  uv run scripts/build_home_clips.py --local    # from the main checkout's public/assets/live (may be stale)
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from build_live_index import live_files

ROOT = Path(__file__).resolve().parent.parent
MOMENTS = ROOT / "scripts" / "home_clips" / "moments.json"
LIVE_INDEX = ROOT / "public" / "data" / "live_index.json"
OUT = ROOT / "public" / "data" / "home_clips.json"
JACKETS = ROOT / "public" / "data" / "song_jackets.json"


def visible_at(member: dict, t: float) -> bool:
    """The member's `visibility` track at t: its last change at or before t (none yet: on stage)."""
    seen = True
    for v in member.get("visibility", []):
        if v["t"] > t:
            break
        seen = v["visible"]
    return seen


def setlist_of(ix: dict, jackets: dict[str, str]) -> list[dict]:
    """A live's setlist: its titled song timelines, each to the next timeline's start (the talk that follows is a timeline
    of its own) or the live's end, with the game's jacket where it has one (song_jackets.json, by timeline). Also
    build_home_lives.py's."""
    tl = ix.get("timelines") or []
    return [
        {"start": round(x["start"], 2), "end": round(tl[i + 1]["start"] if i + 1 < len(tl) else ix["duration"], 2),
         "ja": x["titleJa"], "en": x.get("titleEn") or x["titleJa"],
         **({"jacket": jackets[x["timeline"]]} if x.get("timeline") in jackets else {})}
        for i, x in enumerate(tl)
        if x.get("kind") == "song" and x.get("titleJa")
    ]


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--local", action="store_true", help="read each live's files from the local store, not the bucket")
    args = ap.parse_args()

    moments = json.loads(MOMENTS.read_text())["moments"]
    jackets = json.loads(JACKETS.read_text())["timelines"] if JACKETS.exists() else {}
    archives = {l["viewer"]["id"]: l for l in json.loads(LIVE_INDEX.read_text())["lives"] if l.get("viewer")}
    used = {m["live"] for m in moments}
    if missing := used - archives.keys():
        raise SystemExit(f"not in live_index.json's viewer lives: {sorted(missing)}")
    quoted = {m["live"] for m in moments if "quote" in m}
    indexes = live_files("index.json", args.local, only=used)
    subs_by_live = live_files("subs.json", args.local, only=quoted)
    where = " in the local store" if args.local else ""
    if missing := sorted(used - indexes.keys()):
        raise SystemExit(f"no index.json for {missing}{where}")
    if missing := sorted(quoted - subs_by_live.keys()):
        raise SystemExit(f"no subs.json for {missing}{where}")
    clips = []
    for m in moments:
        live = m["live"]
        ix = indexes[live]
        timelines = ix.get("timelines") or []
        # the song playing: the timeline the moment falls in, when that's a song (a talk between songs isn't one)
        current = None
        for i, x in enumerate(timelines):
            end = timelines[i + 1]["start"] if i + 1 < len(timelines) else ix["duration"]
            if x["start"] <= m["t"] < end:
                current = x
        is_song = lambda x: x.get("kind") == "song" and x.get("titleJa")  # noqa: E731
        songs = setlist_of(ix, jackets)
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
            subs = subs_by_live[live]["cues"]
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
