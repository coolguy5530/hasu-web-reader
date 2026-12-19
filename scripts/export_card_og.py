#!/usr/bin/env python3
"""The card pages' link-preview images (#156, docs/card-viewer.md): gacha/og/<series>.jpg, 1200 × 630 (the size chat
apps show large), cut from the card's full art before training (gacha/card-full/<card id>.webp, export_gacha_art.py:
1280 × 830). The art is taller than 1.91:1, so a band 672 rows high is kept, a third of the way down the spare rows
(the cards put faces in the upper half), and scaled to 1200 wide. JPEG q82, about 120 KB each (66 MB for 549).

The signer serves gacha/og/ without an Origin/Referer (PUBLIC_PREFIXES, docs/asset-server.md), so crawlers can fetch
them; the pages are the build's card/<series>.html (vite.config.ts, sharePages).

Usage:
  uv run python -I scripts/export_card_og.py [--force]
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


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--force", action="store_true")
    args = ap.parse_args()
    cards = json.loads(CARDS.read_text(encoding="utf-8"))["cards"]
    OUT.mkdir(parents=True, exist_ok=True)
    total = written = 0
    for series, card in sorted(cards.items()):
        dest = OUT / f"{series}.jpg"
        if not dest.exists() or args.force:
            img = Image.open(ART / f"{card['art'][0]}.webp").convert("RGB")
            band = round(img.width * H / W)
            top = round((img.height - band) / 3)
            img.crop((0, top, img.width, top + band)).resize((W, H), Image.LANCZOS).save(dest, "JPEG", quality=82, optimize=True, progressive=True)
            written += 1
        total += dest.stat().st_size
    print(f"{written} written, {len(cards)} previews, {total / 1e6:.1f} MB in {OUT}")


if __name__ == "__main__":
    main()
