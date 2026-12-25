#!/usr/bin/env python3
"""Recover the optional local Hikari credit lettering from the supplied 1080p cut.

uv run --with numpy --with pillow python -I tools/hikari_credits.py /path/to/movie.mkv
Requires ffmpeg. Only the white type and the end marks survive as monochrome masks.
No frames of the performance or gallery are used by the player.
"""
import argparse
from pathlib import Path
import subprocess

import numpy as np
from PIL import Image

SONG = 4206.241
OUTPUT = Path(__file__).resolve().parents[1] / "Local" / "hikari-credits"


def extract(movie, seconds, count, width, height, filters):
    cmd = ["ffmpeg", "-nostdin", "-v", "error", "-threads", "3", "-ss", str(SONG + seconds), "-i", movie,
           "-an", "-sn", "-vf", filters, "-fps_mode", "passthrough", "-frames:v", str(count),
           "-pix_fmt", "rgb24", "-f", "rawvideo", "-"]
    rgb = np.frombuffer(subprocess.check_output(cmd), dtype=np.uint8).reshape(count, height, width, 3)
    return np.clip((rgb.min(axis=-1).astype(np.float32) - 68) * (255 / 175), 0, 255).astype(np.uint8)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("movie", type=Path)
    args = parser.parse_args()
    # One sample every 96 source frames. Overlap the white lettering to recover
    # the continuous vertical roll. Discard the picture on the left before joining.
    strips = extract(args.movie, 119, 40, 960, 1080, r"select=not(mod(n\,96)),crop=960:1080:864:0")
    # The scroll advances exactly 550 pixels per sample. Validate the match on
    # interior samples, where there is text on both sides of every seam.
    rows = strips.sum(axis=-1, dtype=np.float32)
    for prev, cur in zip(rows[1:37], rows[2:38]):
        delta = min(range(525, 570), key=lambda dy: np.square(prev[dy:dy+504] - cur[:504]).sum())
        if delta != 550 or not cur.any():
            raise SystemExit("Credit scroll does not match this cut")
    roll = np.concatenate([strips[0, :265], *strips[:, 265:815]])
    end = extract(args.movie, 287, 1, 1920, 216, "crop=1920:216:0:864")[0]
    OUTPUT.mkdir(exist_ok=True, parents=True)
    for i in range(6):
        page = Image.fromarray(roll[i*3600:(i+1)*3600])
        page.resize((640, 2400), Image.Resampling.LANCZOS).convert("RGB").save(OUTPUT / f"{i}.png")
    Image.fromarray(end).convert("RGB").save(OUTPUT / "end.png")
    print(f"Six pages and the end marks in {OUTPUT}")


if __name__ == "__main__":
    main()
