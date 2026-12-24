#!/usr/bin/env python3
"""Join the play-mode tests' clip frames into MP4s for a PR (CLAUDE.md: PRs show the change on video).

The tests record clips with ClipRecorder (Assets/Campus/Tests/ClipRecorder.cs) as numbered JPEGs in out/clips/<name>/,
at 30 frames a second of game time. Each folder becomes out/clips/<name>.mp4 (H.264, yuv420p, faststart, so a browser
plays it from the docs bucket). out/ is git-ignored: the clips show the game's own assets.

Usage: python3 tools/make_clip.py [name ...]   (no names: every clip in out/clips/)
"""
from __future__ import annotations

import shutil
import subprocess
import sys
from pathlib import Path

CLIPS = Path(__file__).resolve().parent.parent / "out" / "clips"


def make(folder: Path) -> Path | None:
    out = folder.parent / f"{folder.name}.mp4"
    frames = sorted(folder.glob("*.jpg"))
    if not frames:
        # (no stale video from an earlier run left to be uploaded as this one's)
        out.unlink(missing_ok=True)
        print(f"{folder.name}: no frames", file=sys.stderr)
        return None
    run = subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-framerate", "30", "-i", str(folder / "%05d.jpg"),
         "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "23", "-movflags", "+faststart", str(out)],
    )
    if run.returncode != 0:
        out.unlink(missing_ok=True)
        print(f"{folder.name}: ffmpeg failed ({run.returncode})", file=sys.stderr)
        return None
    print(f"{out}: {len(frames)} frames, {len(frames) / 30:.1f} s, {out.stat().st_size / 1e6:.1f} MB")
    return out


def main() -> int:
    if shutil.which("ffmpeg") is None:
        print("ffmpeg isn't on PATH", file=sys.stderr)
        return 1
    if not sys.argv[1:] and not CLIPS.is_dir():
        print(f"no clips in {CLIPS}: run the play-mode tests first", file=sys.stderr)
        return 1
    folders = [CLIPS / n for n in sys.argv[1:]] or sorted(p for p in CLIPS.iterdir() if p.is_dir())
    made = [make(f) for f in folders]
    return 0 if all(made) else 1


if __name__ == "__main__":
    sys.exit(main())
