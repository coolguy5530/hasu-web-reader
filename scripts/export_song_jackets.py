#!/usr/bin/env python3
"""Export the game's song jackets for the songs in the lives' setlists.

A song timeline in a live's index.json carries its title (titleJa, from live_song_titles.py); the game's song table,
the 5.1.0 masterdata musics.tsv (docs/game-data.md), has each song's Name (column 2, the version in it: "Dream
Believers（104期Ver.）"), JacketId (column 4) and term (column 7). A jacket is the game's
`image_music_thumbnail_<JacketId>` (288 px, what its song select shows). Each performance is matched by its timeline:
  - a title with its version (or a song with one version) matches the Name (NFKC, no spaces, case-folded);
  - a title without a version where the game has several (105期 竜胆祭's "Dream Believers") takes the version the live
    itself names: the timeline's id holds its livemusic.tsv id (3d_timeline_0050048371 -> 50048, "DreamBelievers(105期)"),
    whose bracket picks the Name's ("（105期Ver.）"); a term bracket with no such version ("(103期)") takes that term's
    unversioned song, and a count ("(11人)") the one version with that many singers (columns 9-11: B.G.P. Ver.'s 11).
On 2026-12-22 all 97 titled songs of the 20 Fes×LIVE concerts in 3D matched (93 song timelines), 78 jackets.

Writes:
  public/assets/live/jacket/<JacketId>.webp    (the local store; upload with upload_assets_gcs.sh)
  public/data/song_jackets.json                 (song timeline -> JacketId, for build_home_clips.py, build_home_lives.py)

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
LIVEMUSIC = DATA / ".inspect-tmp" / "gam0454" / "dl" / "masterdata-decoded" / "livemusic.tsv"
INDEX = DATA / ".inspect-tmp" / "ios_index.jsonl"
STORE = ROOT / "public" / "assets" / "live" / "jacket"
OUT = ROOT / "public" / "data" / "song_jackets.json"


def norm(s: str) -> str:
    """A title's key: NFKC (full-width ！（ → !( ), no spaces, case-folded."""
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", s)).casefold()


BRACKET = re.compile(r"\(([^()]*)\)\s*$")


def split_version(name: str) -> tuple[str, str]:
    """("dreambelievers", "105期") from "Dream Believers（105期Ver.）" or "DreamBelievers(105期)": the base without
    spaces or punctuation, and the bracket without "Ver."."""
    n = unicodedata.normalize("NFKC", name)
    m = BRACKET.search(n)
    version = re.sub(r"ver\.?|\s", "", m.group(1), flags=re.I).casefold() if m else ""
    base = re.sub(r"[\W_]+", "", (n[: m.start()] if m else n)).casefold()
    return base, version


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--local", action="store_true", help="read each live's index.json from the local store")
    args = ap.parse_args()

    csv.field_size_limit(sys.maxsize)
    with open(MUSICS, encoding="utf-8", newline="") as f:
        rows = list(csv.reader(f, delimiter="\t"))[1:]
    with open(LIVEMUSIC, encoding="utf-8", newline="") as f:
        livemusic = {r[0]: r[1] for r in list(csv.reader(f, delimiter="\t"))[1:]}
    by_name = {norm(r[2]): r for r in rows}
    by_base: dict[str, list[list[str]]] = {}
    for r in rows:
        by_base.setdefault(split_version(r[2])[0], []).append(r)

    def pick(title: str, timeline: str) -> tuple[list[str] | None, str]:
        exact = by_name.get(norm(title))
        base, version = split_version(title)
        versions = by_base.get(base, [])
        if version or len(versions) < 2:
            return exact, "name"
        # several versions and the title names none: the live's own name for the song says which
        live_name = livemusic.get(str(int(timeline.rsplit("_", 1)[-1]) // 1000), "")
        _, live_version = split_version(live_name)
        if live_version:
            for r in versions:
                if split_version(r[2])[1] == live_version:
                    return r, f"livemusic {live_name}"
            term = re.fullmatch(r"(\d{3})期", live_version)
            if term:
                for r in versions:
                    if not split_version(r[2])[1] and r[7] == term.group(1):
                        return r, f"livemusic {live_name}"
            # "(11人)": the one version sung by that many (columns 9-11 list them, "0" for none)
            count = re.fullmatch(r"(\d+)人", live_version)
            if count:
                sized = [r for r in versions if sum(1 for c in r[9:12] for x in c.split(",") if x and x != "0") == int(count.group(1))]
                if len(sized) == 1:
                    return sized[0], f"livemusic {live_name}, its singers"
        return exact, "name"

    concerts = {l["viewer"]["id"] for l in json.loads((ROOT / "public/data/live_index.json").read_text())["lives"]
                if l.get("viewer") and (l.get("liveType") or 1) == 1}
    jackets: dict[str, str] = {}
    unmatched: set[str] = set()
    by_live_name: list[str] = []
    for lid, ix in live_files("index.json", args.local, only=concerts).items():
        for t in ix.get("timelines", []):
            if t.get("kind") != "song" or not t.get("titleJa"):
                continue
            row, how = pick(t["titleJa"], t["timeline"])
            if row is None:
                unmatched.add(t["titleJa"])
                continue
            jackets[t["timeline"]] = row[4]
            if how != "name":
                by_live_name.append(f"{lid} {t['titleJa']} -> {row[2]} ({how})")

    bundles = BundleIndex(INDEX)
    STORE.mkdir(parents=True, exist_ok=True)
    missing = []
    for jid in sorted(set(jackets.values())):
        try:
            env = bundles.load_env(f"image_music_thumbnail_{jid}")
        except KeyError:
            missing.append(jid)
            continue
        tex = next(o.read() for o in env.objects if o.type.name == "Texture2D")
        buf = io.BytesIO()
        tex.image.convert("RGB").save(buf, "WEBP", quality=85, method=6)
        (STORE / f"{jid}.webp").write_bytes(buf.getvalue())
    jackets = {k: v for k, v in sorted(jackets.items()) if v not in missing}
    OUT.write_text(json.dumps({"source": "song timeline -> 5.1.0 masterdata musics.tsv JacketId (export_song_jackets.py); "
                               "image_music_thumbnail_<JacketId>", "timelines": jackets}, ensure_ascii=False, indent=1) + "\n")
    print(f"{len(jackets)} song timelines, {len(set(jackets.values()))} jackets -> {STORE}")
    for line in sorted(set(by_live_name)):
        print("  by the live's name:", line)
    if unmatched:
        print("no song in musics.tsv for:", ", ".join(sorted(unmatched)))
    if missing:
        print("no bundle for jackets:", ", ".join(missing))


if __name__ == "__main__":
    main()
