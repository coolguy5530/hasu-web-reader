# /// script
# dependencies = ["pillow"]
# ///
"""Crops round flagged tiles, frames i-1, i, i+1 side by side, one row per flag, to look at what flicker_scan.py found.
  uv run trailer/capture/flag_crops.py <frames dir> <out.jpg> <frame>:<x>,<y> ...   (x, y: a flagged tile's 1080p corner)"""
import sys
from pathlib import Path

from PIL import Image, ImageDraw

frames, out, *flags = sys.argv[1:]
rows = []
for f in flags:
    i, xy = f.split(":")
    i = int(i)
    x, y = (int(v) for v in xy.split(","))
    box = (max(0, x - 120), max(0, y - 80), min(1920, x + 240), min(1080, y + 200))
    row = Image.new("RGB", (3 * 360 + 4, 280), "black")
    for k, j in enumerate((i - 1, i, i + 1)):
        im = Image.open(Path(frames) / f"element-{j:04d}.jpeg").crop(box).resize((360, 280))
        row.paste(im, (k * 362, 0))
    ImageDraw.Draw(row).text((4, 4), f"{i} ({i / 30:.2f}s)", fill="yellow")
    rows.append(row)
sheet = Image.new("RGB", (rows[0].width, 282 * len(rows)), "black")
for n, r in enumerate(rows):
    sheet.paste(r, (0, n * 282))
sheet.save(out, quality=85)
print(out, len(rows))
