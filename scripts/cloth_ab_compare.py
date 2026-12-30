"""Compare scripts/cloth_ab.mjs frames' two solvers frame by frame, and make the side-by-side video.

    uv run python -I scripts/cloth_ab_compare.py <dir> [--video out.mp4] [--fps 30] [--stills 0,450,899] [--label "BGP 47:32"]

<dir> holds ts/ and wasm/ (f00000.png, …). Prints, per run, how many pixels differ between the solvers' frames (any
channel off by more than 8 of 255, the eye's floor on a toon render; and by more than 0) and the largest difference,
and writes <dir>/diff.csv (per frame), <dir>/still-<i>.png (TS | WASM | differences x8) for each still and the
frame that differs most, and with --video a 3-panel MP4 (TS | WASM | differences x8) at --fps.
"""

import argparse
import csv
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

FONT = "/System/Library/Fonts/ヒラギノ角ゴシック W6.ttc"  # (song titles are Japanese)
SEEN = 8  # a channel off by more than this is a visible difference


def load(p: Path) -> np.ndarray:
    return np.asarray(Image.open(p).convert("RGB"), dtype=np.int16)


def diff_image(d: np.ndarray) -> Image.Image:
    """The per-pixel largest channel difference, x8, in red on black."""
    m = np.clip(d.max(axis=2) * 8, 0, 255).astype(np.uint8)
    rgb = np.zeros((*m.shape, 3), dtype=np.uint8)
    rgb[..., 0] = m
    rgb[..., 1] = m // 3
    return Image.fromarray(rgb)


def labelled(img: Image.Image, text: str) -> Image.Image:
    img = img.copy()
    draw = ImageDraw.Draw(img)
    size = max(14, img.height // 28)
    font = ImageFont.truetype(FONT, size)
    pad = size // 3
    box = draw.textbbox((0, 0), text, font=font)
    draw.rectangle((0, 0, box[2] + 2 * pad, box[3] + 2 * pad), fill=(0, 0, 0))
    draw.text((pad, pad), text, font=font, fill=(255, 255, 255))
    return img


def three_up(a: np.ndarray, b: np.ndarray, label: str) -> Image.Image:
    d = np.abs(a - b)
    panels = [
        labelled(Image.fromarray(a.astype(np.uint8)), f"Before: TS cloth (main)  {label}"),
        labelled(Image.fromarray(b.astype(np.uint8)), "After: WASM cloth"),
        labelled(diff_image(d), "Difference x8"),
    ]
    w, h = panels[0].size
    out = Image.new("RGB", (w * 3, h))
    for i, p in enumerate(panels):
        out.paste(p, (i * w, 0))
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("dir", type=Path)
    ap.add_argument("--video", type=Path)
    ap.add_argument("--fps", type=float, default=30)
    ap.add_argument("--stills", default="")
    ap.add_argument("--label", default="")
    a = ap.parse_args()

    ts = sorted((a.dir / "ts").glob("f*.png"))
    wasm = sorted((a.dir / "wasm").glob("f*.png"))
    n = min(len(ts), len(wasm))
    if n == 0:
        sys.exit(f"no frames in {a.dir}/ts and {a.dir}/wasm")

    rows = []
    worst = (-1, 0)
    panels_dir = a.dir / "panels"
    if a.video:
        shutil.rmtree(panels_dir, ignore_errors=True)
        panels_dir.mkdir()
    for i in range(n):
        x, y = load(ts[i]), load(wasm[i])
        d = np.abs(x - y).max(axis=2)
        seen = int((d > SEEN).sum())
        rows.append({"frame": i, "pixels_seen": seen, "pixels_any": int((d > 0).sum()), "max": int(d.max())})
        if seen > worst[1] or worst[0] < 0:
            worst = (i, seen)
        if a.video:
            three_up(x, y, a.label).save(panels_dir / f"p{i:05d}.png")

    with open(a.dir / "diff.csv", "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]))
        w.writeheader()
        w.writerows(rows)

    total = load(ts[0]).shape[0] * load(ts[0]).shape[1]
    seen = np.array([r["pixels_seen"] for r in rows])
    anyd = np.array([r["pixels_any"] for r in rows])
    print(f"{n} frames of {total} px")
    print(f"identical frames: {(anyd == 0).sum()}; no visible difference (> {SEEN}/255): {(seen == 0).sum()}")
    print(f"pixels visibly different per frame: median {int(np.median(seen))}, mean {seen.mean():.0f}, "
          f"max {seen.max()} ({100 * seen.max() / total:.3f}% of the frame, frame {worst[0]})")
    print(f"pixels different at all per frame: median {int(np.median(anyd))}, max {anyd.max()}; "
          f"largest channel difference {max(r['max'] for r in rows)}")

    stills = sorted({int(s) for s in a.stills.split(",") if s.strip()} | {worst[0]})
    for i in stills:
        if i < n:
            three_up(load(ts[i]), load(wasm[i]), a.label).save(a.dir / f"still-{i:05d}.png")

    if a.video:
        a.video.parent.mkdir(parents=True, exist_ok=True)
        seconds = n / a.fps
        subprocess.run([
            "ffmpeg", "-y", "-loglevel", "error", "-framerate", str(a.fps), "-i", str(panels_dir / "p%05d.png"),
            "-t", f"{seconds:.3f}", "-fs", "200M",
            "-vf", "scale=trunc(iw/4)*2:trunc(ih/4)*2", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "20",
            "-movflags", "+faststart", str(a.video),
        ], check=True)
        shutil.rmtree(panels_dir)
        print(f"video: {a.video}")


if __name__ == "__main__":
    main()
