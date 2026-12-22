#!/usr/bin/env python3
"""Export the game's song jackets for the songs in the lives' setlists.

A song timeline in a live's index.json carries its title (titleJa, from live_song_titles.py); the game's song table,
the 5.1.0 masterdata musics.tsv (docs/game-data.md), has each song's Name (column 2, the version in it: "Dream
Believers（104期Ver.）") and JacketId (column 4). A jacket is the game's `image_music_thumbnail_<JacketId>` (288 px,
what its song select shows). Titles are matched on the name (NFKC, no spaces, case-folded); on 2026-12-22 all 97
titled songs of the 20 Fes×LIVE concerts in 3D matched, 80 jackets.

Writes:
  public/assets/live/jacket/<JacketId>.webp    (the local store; upload with upload_assets_gcs.sh)
  public/data/song_jackets.json                 (titleJa -> JacketId, for build_home_clips.py)

Usage:
  uv run scripts/export_song_jackets.py            # each live's index.json from the bucket
  uv run scripts/export_song_jackets.py --local    # from the local store
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import re
import sys
import unicodedata
from pathlib import Path

from build_live_index import DATA, live_files
from unity_assets import BundleIndex

ROOT = Path(__file__).resolve().parent.parent
MUSICS = DATA / ".inspect-tmp" / "gam0454" / "dl" / "masterdata-decoded" / "musics.tsv"
INDEX = DATA / ".inspect-tmp" / "ios_index.jsonl"
STORE = ROOT / "public" / "assets" / "live" / "jacket"
OUT = ROOT / "public" / "data" / "song_jackets.json"


def norm(s: str) -> str:
    """A title's key: NFKC (full-width ！（ → !( ), no spaces, case-folded."""
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", s)).casefold()


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--local", action="store_true", help="read each live's index.json from the local store")
    args = ap.parse_args()

    csv.field_size_limit(sys.maxsize)
    with open(MUSICS, encoding="utf-8", newline="") as f:
        rows = list(csv.reader(f, delimiter="\t"))[1:]
    jacket_of: dict[str, str] = {}
    for r in rows:
        jacket_of.setdefault(norm(r[2]), r[4])

    titles: dict[str, str] = {}
    unmatched: set[str] = set()
    for ix in live_files("index.json", args.local).values():
        for t in ix.get("timelines", []):
            if t.get("kind") != "song" or not t.get("titleJa"):
                continue
            jid = jacket_of.get(norm(t["titleJa"]))
            if jid:
                titles[t["titleJa"]] = jid
            else:
                unmatched.add(t["titleJa"])

    bundles = BundleIndex(INDEX)
    STORE.mkdir(parents=True, exist_ok=True)
    missing = []
    for jid in sorted(set(titles.values())):
        try:
            env = bundles.load_env(f"image_music_thumbnail_{jid}")
        except KeyError:
            missing.append(jid)
            continue
        tex = next(o.read() for o in env.objects if o.type.name == "Texture2D")
        buf = io.BytesIO()
        tex.image.convert("RGB").save(buf, "WEBP", quality=85, method=6)
        (STORE / f"{jid}.webp").write_bytes(buf.getvalue())
    titles = {k: v for k, v in sorted(titles.items()) if v not in missing}
    OUT.write_text(json.dumps({"source": "5.1.0 masterdata musics.tsv Name -> JacketId; image_music_thumbnail_<JacketId>",
                               "jackets": titles}, ensure_ascii=False, indent=1) + "\n")
    print(f"{len(titles)} titles, {len(set(titles.values()))} jackets -> {STORE}")
    if unmatched:
        print("no song in musics.tsv for:", ", ".join(sorted(unmatched)))
    if missing:
        print("no bundle for jackets:", ", ".join(missing))


if __name__ == "__main__":
    main()
