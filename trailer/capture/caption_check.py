# /// script
# dependencies = ["numpy", "pillow"]
# ///
"""Every caption of a render against a captions-only render of the same frames (render.mjs --captions-only): where the
captions-only frame has a caption's bright pixels (fill, white edge, band; eroded 2 px off the antialiased edges), the
real frame must show the same. A glyph missing its fill, or a fill drawn off its outline, differs there. Frames where
over 2% of those pixels differ by more than 60 (of 255) are listed, in runs; captions fading in or out over a picture
differ too (they're semi-transparent), so look at the runs, not single edge frames.
  uv run capture/caption_check.py <frames dir> <frames-captions dir>"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

real_dir, cap_dir = Path(sys.argv[1]), Path(sys.argv[2])
frames = sorted(cap_dir.glob("element-*.jpeg"))
flagged = []
checked = 0
for p in frames:
    cap = Image.open(p).convert("RGB").resize((960, 540), Image.BILINEAR)
    lum = cap.convert("L")
    mask = np.asarray(lum.point(lambda v: 255 if v > 70 else 0).filter(ImageFilter.MinFilter(5))) > 0
    if mask.sum() < 400:
        continue
    checked += 1
    real = np.asarray(Image.open(real_dir / p.name).convert("RGB").resize((960, 540), Image.BILINEAR), dtype=np.int16)
    c = np.asarray(cap, dtype=np.int16)
    diff = np.abs(real - c).max(axis=2)
    frac = float((diff[mask] > 60).mean())
    if frac > 0.02:
        flagged.append((int(p.stem.split("-")[1]), frac))
runs = []
for f, frac in flagged:
    if runs and f == runs[-1][1] + 1:
        runs[-1][1] = f
        runs[-1][2] = max(runs[-1][2], frac)
    else:
        runs.append([f, f, frac])
print(f"{checked} frames with captions checked, {len(flagged)} differ")
for a, b, m in runs:
    print(f"  frames {a}-{b} ({a / 30:.2f}-{b / 30:.2f} s): up to {m * 100:.0f}% of caption pixels")
