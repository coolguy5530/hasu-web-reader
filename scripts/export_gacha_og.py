#!/usr/bin/env python3
"""The gacha banners' link-preview images (#156, docs/gacha.md "Shared links"): gacha/og/banner/<id>.jpg, 1200 × 630
(the size chat apps show large), each the banner's featured cards side by side with the banner over them.

- The featured cards (`PickUpCardSeriesId_1..6`, the game's order) fill the picture as equal panels, the full height:
  each card's middle-vertical art (gacha/card/<series>.webp, 512 × 704, what the game's top screen shows of them) cut
  to its panel; a single card, its full art before training (gacha/card-full/<card id>.webp, 1280 × 830) instead.
  A single vertical card (BR, mBR: the birthday banners, 26; its full art a portrait picture stored a quarter turn
  anticlockwise) makes the picture portrait, 830 × 1280, the art turned upright (the user's ask, 2026-12-19); the
  build gives those pages that size (src/gacha/share.ts, shareImageSize).
  The five banners that feature no card (2023's MEMORY banners) show their top still (gacha/top/<id>.webp, a collage
  of the pool's cards); a banner with neither would show its banner art, blurred.
- The banner (gacha/banner/<id>.webp, 480 × 168, the game's `image_gacha_banner_<id>` with its frame) at 1.35×, bottom
  centre, over a dark gradient so it reads on any art.

JPEG q82, about 100–150 KB each. They're served the way the card pages' previews are (gacha/og/, the signer's
PUBLIC_PREFIXES, docs/asset-server.md), for the build's gacha/<id>.html (vite.config.ts, sharePages).

Usage:
  uv run python -I scripts/export_gacha_og.py [--store DIR] [--only ID,ID] [--force]
(a picture already written is kept unless --force: after a layout change, run with --force)
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
INDEX = ROOT / "public" / "data" / "gacha_index.json"
PORTRAIT = (830, 1280)
VERTICAL = ("BR", "mBR")
BANNER_SCALE = 1.35
MARGIN = 30
GAP = 4  # the dark line between panels


def cover(img: Image.Image, w: int, h: int, top: float = 0.5) -> Image.Image:
    """Scaled to fill w × h, cut around the middle across and `top` of the spare rows from the top."""
    s = max(w / img.width, h / img.height)
    img = img.resize((max(w, round(img.width * s)), max(h, round(img.height * s))), Image.LANCZOS)
    x, y = (img.width - w) // 2, round((img.height - h) * top)
    return img.crop((x, y, x + w, y + h))


def compose(banner: dict, cards: dict, store: Path) -> Image.Image:
    gacha = store / "gacha"
    featured = [s for s in banner["featured"] if str(s) in cards]
    vertical = len(featured) == 1 and cards[str(featured[0])]["r"] in VERTICAL
    W, H = PORTRAIT if vertical else (1200, 630)
    out = Image.new("RGB", (W, H), (11, 14, 20))
    if vertical:
        art = Image.open(gacha / "card-full" / f"{cards[str(featured[0])]['c']}.webp").convert("RGB")
        # a quarter turn clockwise: upright
        out = cover(art.transpose(Image.Transpose.ROTATE_270), W, H)
    elif featured:
        n = len(featured)
        for i, series in enumerate(featured):
            x0, x1 = round(i * W / n), round((i + 1) * W / n)
            if n == 1:
                art = Image.open(gacha / "card-full" / f"{cards[str(series)]['c']}.webp")
            else:
                art = Image.open(gacha / "card" / f"{series}.webp")
            # two panels are wider than the art at full height: it's cut nearer the top, where the faces are
            out.paste(cover(art.convert("RGB"), x1 - x0, H, 0.5 if n != 2 else 0.2), (x0, 0))
        line = ImageDraw.Draw(out)
        for i in range(1, n):
            x = round(i * W / n)
            line.rectangle((x - GAP // 2, 0, x + GAP // 2 - 1, H), fill=(11, 14, 20))
    else:
        top = gacha / "top" / f"{banner['id']}.webp"
        if top.exists():
            out = cover(Image.open(top).convert("RGB"), W, H, 0.4)
        else:
            out = cover(Image.open(gacha / "banner" / f"{banner['id']}.webp").convert("RGB"), W, H).filter(ImageFilter.GaussianBlur(18))

    logo = Image.open(gacha / "banner" / f"{banner['id']}.webp").convert("RGBA")
    logo = logo.resize((round(logo.width * BANNER_SCALE), round(logo.height * BANNER_SCALE)), Image.LANCZOS)
    x, y = (W - logo.width) // 2, H - MARGIN - logo.height

    # a gradient to 70 % black at the bottom, under the banner, from clear 45 % down (landscape) or 90 px above the banner
    # (portrait, where 45 % down would shade half the art)
    start = H * 0.45 if W > H else y - 90
    shade = Image.new("L", (1, H))
    for row in range(H):
        t = max(0.0, (row - start) / (H - start))
        shade.putpixel((0, row), round(178 * t * t))
    out = Image.composite(Image.new("RGB", (W, H), (0, 0, 0)), out, shade.resize((W, H)))
    # a soft shadow under it
    shadow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    shadow.paste((0, 0, 0, 150), (x + 4, y + 8, x + 4 + logo.width, y + 8 + logo.height), logo.getchannel("A"))
    out = Image.alpha_composite(out.convert("RGBA"), shadow.filter(ImageFilter.GaussianBlur(10)))
    out.alpha_composite(logo, (x, y))
    return out.convert("RGB")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--store", type=Path, default=ROOT / "public" / "assets", help="the local store (the bucket's layout)")
    ap.add_argument("--only", default="", help="comma-separated banner ids")
    ap.add_argument("--force", action="store_true")
    args = ap.parse_args()
    index = json.loads(INDEX.read_text(encoding="utf-8"))
    only = {int(x) for x in args.only.split(",") if x}
    out_dir = args.store / "gacha" / "og" / "banner"
    out_dir.mkdir(parents=True, exist_ok=True)
    total = written = count = 0
    missing = []
    for banner in index["banners"]:
        if only and banner["id"] not in only:
            continue
        dest = out_dir / f"{banner['id']}.jpg"
        if not dest.exists() or args.force:
            try:
                img = compose(banner, index["cards"], args.store)
            except FileNotFoundError as e:
                missing.append(f"{banner['id']}: {e.filename}")
                continue
            img.save(dest, "JPEG", quality=82, optimize=True, progressive=True)
            written += 1
        total += dest.stat().st_size
        count += 1
    print(f"{written} written, {count} previews, {total / 1e6:.1f} MB in {out_dir}")
    if missing:
        raise SystemExit("art missing, not written:\n  " + "\n  ".join(missing))


if __name__ == "__main__":
    main()
