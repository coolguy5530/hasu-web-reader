#!/usr/bin/env python3
"""The card pages' link-preview images (#156, docs/card-viewer.md): gacha/og/<series>.jpg, 1200 × 630 (the size chat
apps show large), cut from the card's full art before training (gacha/card-full/<card id>.webp, export_gacha_art.py:
1280 × 830). The art is taller than 1.91:1, so a band 672 rows high is kept, a third of the way down the spare rows
(the cards put faces in the upper half), and scaled to 1200 wide. JPEG q82, about 120 KB each (66 MB for 549).

A vertical card (BR, mBR: its full art is a portrait picture stored a quarter turn anticlockwise, as CardViewer's
isVertical draws it) gets its whole art turned upright instead, 830 × 1280 (the user's ask, 2026-12-19: "for embeds of
vertical cards like this can we have a vertical embed"); the build gives those pages that size (src/gacha/share.ts).

The signer serves gacha/og/ without an Origin/Referer (PUBLIC_PREFIXES, docs/asset-server.md), so crawlers can fetch
them; the pages are the build's card/<series>.html (vite.config.ts, sharePages).

Usage:
  uv run python -I scripts/export_card_og.py [--only SERIES,SERIES] [--force]
(a picture already written is kept unless --force: after a layout change, run with --force)
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
CARDS = ROOT / "public" / "data" / "cards.json"
ART = ROOT / "public" / "assets" / "gacha" / "card-full"
OUT = ROOT / "public" / "assets" / "gacha" / "og"
W, H = 1200, 630
PORTRAIT = (830, 1280)
VERTICAL = ("BR", "mBR")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--only", default="", help="comma-separated card series")
    ap.add_argument("--force", action="store_true")
    args = ap.parse_args()
    only = set(filter(None, args.only.split(",")))
    cards = json.loads(CARDS.read_text(encoding="utf-8"))["cards"]
    OUT.mkdir(parents=True, exist_ok=True)
    total = written = count = 0
    for series, card in sorted(cards.items()):
        if only and series not in only:
            continue
        dest = OUT / f"{series}.jpg"
        if not dest.exists() or args.force:
            img = Image.open(ART / f"{card['art'][0]}.webp").convert("RGB")
            if card["r"] in VERTICAL:
                # a quarter turn clockwise: upright
                img = img.transpose(Image.Transpose.ROTATE_270).resize(PORTRAIT, Image.LANCZOS)
            else:
                band = round(img.width * H / W)
                top = round((img.height - band) / 3)
                img = img.crop((0, top, img.width, top + band)).resize((W, H), Image.LANCZOS)
            img.save(dest, "JPEG", quality=82, optimize=True, progressive=True)
            written += 1
        total += dest.stat().st_size
        count += 1
    print(f"{written} written, {count} previews, {total / 1e6:.1f} MB in {OUT}")


if __name__ == "__main__":
    main()
