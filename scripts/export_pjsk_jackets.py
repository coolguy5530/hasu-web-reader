#!/usr/bin/env python3
"""Export the song jackets of the Project SEKAI MVs into pjsk/jacket/<music id>.webp (the MV player's Up next card).

For each packaged MV with a vocal (pjsk/mv/<id>/mv.json in the local store; the cut-ins have none), the music's
`assetbundleName` (musics master) names its jacket bundle, `music/jacket/<ab>` on the EN CDN (pjsk_fetch.py, fetched
into --bundles when missing). Its texture is written at 256 × 256 (the bundle's is 740), WebP q85.

Usage:
  uv run --group pjsk python -I scripts/export_pjsk_jackets.py [--store ~/github/hasu-web-reader/public/assets] \\
      [--bundles ~/github/hasu-web-reader/data-inspect/pjsk/bundles] [--master ~/github/hasu-web-reader/data-inspect/pjsk/master]
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import warnings
from pathlib import Path

import UnityPy

UnityPy.config.FALLBACK_UNITY_VERSION = "2022.3.52f1"
warnings.filterwarnings("ignore")

MAIN = Path.home() / "github" / "hasu-web-reader"
SIZE = 256


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--store", type=Path, default=MAIN / "public" / "assets")
    ap.add_argument("--bundles", type=Path, default=MAIN / "data-inspect" / "pjsk" / "bundles")
    ap.add_argument("--master", type=Path, default=MAIN / "data-inspect" / "pjsk" / "master")
    ap.add_argument("ids", nargs="*", help="only these MVs (4-digit ids; default: every packaged MV)")
    args = ap.parse_args()
    musics = {m["id"]: m for m in json.loads((args.master / "musics.json").read_text(encoding="utf-8"))}
    wanted: dict[int, str] = {}
    for f in sorted((args.store / "pjsk" / "mv").glob("*/mv.json")):
        if args.ids and f.parent.name not in args.ids:
            continue
        mv = json.loads(f.read_text(encoding="utf-8"))
        music = musics.get(mv["id"])
        if mv.get("vocals") and music:
            wanted[mv["id"]] = f"music/jacket/{music['assetbundleName']}"
    missing = [b for b in wanted.values() if not (args.bundles / b).exists()]
    if missing:
        subprocess.run([sys.executable, "-I", str(Path(__file__).with_name("pjsk_fetch.py")), "--out", str(args.bundles.parent), "get", *missing], check=True)
    out = args.store / "pjsk" / "jacket"
    out.mkdir(parents=True, exist_ok=True)
    done, failed = 0, []
    for mid, bundle in sorted(wanted.items()):
        path = args.bundles / bundle
        textures = [o.read() for o in UnityPy.load(str(path)).objects if o.type.name == "Texture2D"] if path.exists() else []
        if not textures:
            failed.append(mid)
            continue
        img = max(textures, key=lambda t: t.m_Width * t.m_Height).image.convert("RGB")
        img.resize((SIZE, SIZE), resample=3).save(out / f"{mid}.webp", "WEBP", quality=85, method=6)
        done += 1
    print(f"{out}: {done} jackets" + (f"; none for {failed}" if failed else ""))


if __name__ == "__main__":
    main()
