# /// script
# dependencies = ["numpy", "pillow"]
# ///
"""Find frames where part of the picture drops out for a frame or two and comes back (a glyph or layer missing in a
rendered frame): per 60x60 tile of a 480x270 copy, frame i differs from both neighbours while the neighbours agree.
  uv run trailer/capture/flicker_scan.py ~/.cache/hasu-web-reader/trailer161/frames
Prints the frames and tiles flagged (frame numbers at 30 fps)."""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

frames = sorted(Path(sys.argv[1]).glob("element-*.jpeg"))
TILE = 30
THRESH = float(sys.argv[2]) if len(sys.argv) > 2 else 10.0


def load(p):
    return np.asarray(Image.open(p).convert("L").resize((480, 270), Image.BILINEAR), dtype=np.float32)


def tiles(a, b):
    d = np.abs(a - b)
    h, w = d.shape
    d = d[: h - h % TILE, : w - w % TILE].reshape(h // TILE, TILE, w // TILE, TILE).mean(axis=(1, 3))
    return d


hits = []
win = [load(p) for p in frames[:4]]
for i in range(1, len(frames) - 2):
    a, b, c, d = win
    # one frame out: b differs from a and c, a ~ c
    ab, bc, ac = tiles(a, b), tiles(b, c), tiles(a, c)
    one = (ab > THRESH) & (bc > THRESH) & (ac < THRESH / 3)
    # two frames out: b, c differ from a and d, a ~ d, b ~ c
    cd, ad = tiles(c, d), tiles(a, d)
    two = (ab > THRESH) & (cd > THRESH) & (ad < THRESH / 3) & (bc < THRESH / 3)
    for kind, m in (("1", one), ("2", two)):
        ys, xs = np.nonzero(m)
        if len(ys):
            hits.append((i, kind, [(int(x) * TILE * 4, int(y) * TILE * 4) for y, x in zip(ys, xs)]))
    win = win[1:] + ([load(frames[i + 3])] if i + 3 < len(frames) else [d])

for i, kind, where in hits:
    print(f"frame {i} ({i / 30:.2f} s) {kind}-frame dropout at 1080p tiles {where[:6]}{' ...' if len(where) > 6 else ''}")
print(f"{len(hits)} flagged of {len(frames)} frames")
