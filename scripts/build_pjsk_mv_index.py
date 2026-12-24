#!/usr/bin/env python3
"""Build pjsk/mv/index.json (the local store, uploaded to the bucket): the Project SEKAI MVs the front page's Project SEKAI tab lists (beta).

Reads every pjsk/mv/<id>/mv.json the MV player loads (scripts/pjsk_mv_export.py, docs/pjsk-mv.md) from the local
store (the main checkout's public/assets, the bucket's layout) and keeps the song MVs: the ones with a vocal. The
cut-ins (ids 1xxxxx and 2048xx, one dancer, no vocal) play inside their parent MV, so they aren't listed on their own,
as in the player.

Each entry: [id, Japanese name, English title or null when it's the same, seconds, dancers, units, published,
lyricist, composer, arranger], by id (the game's order). published is the song's publishedAt (the day it was added to
the game, YYYY-MM-DD UTC: the music select's release-date sort), the creators as the musics master gives them (format
/3, 2026-12-21; /2 stopped at units). dancers are the MV's own, one [character id, unit] per position in the MV's order, each once (9 MVs repeat
the set: Dramaturgy's 10 positions are Leo/need and Miku twice; Pentatonic has all 26 characters): an mv.json position's
id is a gameCharacterUnits id (ロキ: 1-4 and 27, Miku in Leo/need's version; 169 of 170 songs give musicDanceMembers'
characters, and 0153 has the sixth, Miku, that its row leaves out). units are the song's music tags as the game's music
select filters by them (musicTags: vocaloid is VIRTUAL SINGER, light_music_club Leo/need and so on, and other; ロキ is
both VIRTUAL SINGER and Leo/need). Both index into the file's units list ([key, name, colour], unitProfiles in the
game's order, then other), and characters gives each dancer's English name (gameCharacters, given name first) and
own unit.

The master tables come from the local copy pjsk_fetch.py writes:
  uv run --group pjsk python -I scripts/pjsk_fetch.py master --out data-inspect/pjsk musics musicTags gameCharacters \\
      gameCharacterUnits unitProfiles

Usage:
  uv run scripts/build_pjsk_mv_index.py [--store ~/github/hasu-web-reader/public/assets] \\
      [--master ~/github/hasu-web-reader/data-inspect/pjsk/master]
"""

from __future__ import annotations

import argparse
import datetime
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_STORE = Path.home() / "github" / "hasu-web-reader" / "public" / "assets"
DEFAULT_MASTER = Path.home() / "github" / "hasu-web-reader" / "data-inspect" / "pjsk" / "master"
# in the bucket's layout (the local store), uploaded with the MVs: the front page and the MV player read it from there,
# so a new MV needs no site deploy (scripts/pjsk_mv_ingest.py)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--store", type=Path, default=DEFAULT_STORE)
    ap.add_argument("--master", type=Path, default=DEFAULT_MASTER)
    ap.add_argument("--out", type=Path, help="default: <store>/pjsk/mv/index.json")
    args = ap.parse_args()
    master = lambda name: json.loads((args.master / f"{name}.json").read_text(encoding="utf-8"))
    profiles = sorted(master("unitProfiles"), key=lambda u: u["seq"])
    units = [[u["unit"], u["unitName"], u["colorCode"]] for u in profiles] + [["other", "Other", None]]
    unit_index = {u[0]: i for i, u in enumerate(units)}
    tag_unit = {"vocaloid": "piapro", "light_music_club": "light_sound", "idol": "idol", "street": "street",
                "theme_park": "theme_park", "school_refusal": "school_refusal", "other": "other"}
    tags: dict[int, list[int]] = {}
    for t in sorted(master("musicTags"), key=lambda t: t["seq"]):
        if t["musicTag"] != "all":
            tags.setdefault(t["musicId"], []).append(unit_index[tag_unit[t["musicTag"]]])
    character_units = {c["id"]: c for c in master("gameCharacterUnits")}
    musics = {m["id"]: m for m in master("musics")}
    day = lambda ms: datetime.datetime.fromtimestamp(ms / 1000, datetime.timezone.utc).strftime("%Y-%m-%d") if ms else None
    names = {c["id"]: [f"{c['givenName']} {c.get('firstName', '')}".strip(), unit_index[c["unit"]]] for c in master("gameCharacters")}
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
        dancers: list[list[int]] = []
        for p in mv["positions"]:
            d = [character_units[p["id"]]["gameCharacterId"], unit_index[character_units[p["id"]]["unit"]]]
            if d not in dancers:
                dancers.append(d)
        m = musics.get(mv["id"], {})
        mvs.append([mv["id"], name, title if title and title != name else None, round(mv["duration"]), dancers, tags.get(mv["id"], []),
                    day(m.get("publishedAt")), m.get("lyricist") or None, m.get("composer") or None, m.get("arranger") or None])
    mvs.sort(key=lambda m: m[0])
    characters = {c: names[c] for c in sorted({d[0] for m in mvs for d in m[4]})}
    index = {"format": "pjsk-mv-index/3", "units": units, "characters": characters, "mvs": mvs}
    out = args.out or args.store / "pjsk" / "mv" / "index.json"
    out.write_text(json.dumps(index, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"{out}: {len(mvs)} MVs ({cutins} cut-ins left out)")


if __name__ == "__main__":
    main()
