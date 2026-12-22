# /// script
# dependencies = ["numpy", "pillow"]
# ///
"""Every telop of the gacha trailer at full size, each settled (70% of the way through its time on screen), cut from the
captions-only render (render.mjs --captions-only), stacked into one sheet: for looking at letters against each other
(caption_check.py can't see that: both its renders draw the same letters).
  uv run capture/caption_sheet.py <frames-captions dir> <out.png>"""
import re
import sys
from pathlib import Path

import numpy as np
from PIL import Image

here = Path(__file__).resolve().parent.parent / "src" / "gacha"
frames, out = Path(sys.argv[1]), sys.argv[2]
secs = [(m.group(1), int(m.group(2))) for m in re.finditer(r'\{ id: "(\w+)", beats: (\d+) \}', (here / "beats.ts").read_text())]
start, b = {}, 0
for k, n in secs:
    start[k] = b
    b += n
names = {"Title": "title", "Top": "top", "Pull": "pull", "Result": "result", "Exchange": "exchange", "Prizes": "prizes",
         "Tickets": "tickets", "Petal": "petal", "Cards": "cards", "Card": "card", "Share": "share", "EndCard": "end"}
src = (here / "sections.tsx").read_text()
crops = []
for m in re.finditer(r"export const (\w+): React\.FC = \(\) => (.*?)(?=\nexport const|\n// \d+\.|\Z)", src, re.S):
    sec = names.get(m.group(1))
    if not sec:
        continue
    for t in re.finditer(r'<Telop text="([^"]+)" at=\{([\d.]+)\} until=\{([\d.]+)\}[^>]*?(?:y=\{(\d+)\})?[^>]*?size=\{(\d+)\}', m.group(2)):
        text, at, until, size = t.group(1), float(t.group(2)), float(t.group(3)), int(t.group(5))
        y = int(re.search(r"y=\{(\d+)\}", t.group(0)).group(1)) if "y={" in t.group(0) else 900
        f = round((start[sec] + at + 0.7 * (until - at)) * 15)
        img = Image.open(frames / f"element-{f:04d}.jpeg").convert("RGB")
        band = img.crop((0, max(0, y - int(size * 0.9)), 1920, min(1080, y + int(size * 1.4))))
        a = np.asarray(band).max(axis=2).max(axis=0)
        cols = np.where(a > 40)[0]
        if len(cols):
            band = band.crop((max(0, cols[0] - 20), 0, min(1920, cols[-1] + 20), band.height))
        crops.append(band)
        print(f"{sec:9} frame {f:5}  {text}")
w = max(c.width for c in crops)
sheet = Image.new("RGB", (w, sum(c.height for c in crops)), (0, 0, 0))
yy = 0
for c in crops:
    sheet.paste(c, (0, yy))
    yy += c.height
sheet.save(out)
print(f"{len(crops)} telops -> {out}")
