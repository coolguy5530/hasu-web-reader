#!/usr/bin/env python3
"""Keep the archive videos of the viewer's lives in the local store, so compare_archive.py (and
withmeets_tv_images.py) read their segments from disk instead of the bucket on every run.

Each live's index.json names its archive stream (archive/hls/<dir>/.../index.m3u8); this mirrors that stream's
folder to the main checkout's public/assets/archive/hls/<dir>/ (the bucket's layout, git-ignored) with
`gcloud storage rsync`, so a second run only fetches what's missing. One video rendition per stream: about
0.5–2.7 GB a live; the 21 Fes×LIVE concerts come to about 50 GB, all 82 lives about 123 GB (2026-12-14).

Through a Claude Code session's proxy this crawls (CLAUDE.md, "Work from local copies"): print the commands
here and run them in Terminal.app, or run the script there with --run.

Usage:
  uv run scripts/fetch_archive_video.py fes-20260330 fes-20251031 [--run]
  uv run scripts/fetch_archive_video.py --fes [--run]     # every Fes×LIVE concert
  uv run scripts/fetch_archive_video.py --all [--run]     # every live with an archive video
"""
from __future__ import annotations

import argparse
import json
import shlex
import subprocess
import sys
from pathlib import Path

BUCKET = "gs://hasu-web-reader-assets"
ROOT = Path(__file__).resolve().parent.parent


def store() -> Path:
    """The shared local copy of the bucket: the main checkout's public/assets/ (a worktree has none of its own)."""
    try:
        common = subprocess.run(["git", "-C", str(ROOT), "rev-parse", "--path-format=absolute", "--git-common-dir"],
                                capture_output=True, text=True, check=True).stdout.strip()
        return Path(common).parent / "public" / "assets"
    except (OSError, subprocess.CalledProcessError):
        return ROOT / "public" / "assets"


STORE = store()


def gcloud(*args: str) -> str:
    return subprocess.run(["gcloud", "storage", *args], capture_output=True, text=True, check=True).stdout


def lives_in_bucket() -> list[str]:
    paths = gcloud("ls", f"{BUCKET}/live/*/index.json").split()
    return sorted(p.split("/live/")[1].split("/")[0] for p in paths)


def archive_dir(live: str) -> str | None:
    """index.json's archive stream folder (`video`'s first part under archive/hls/), from the local store or the
    bucket."""
    local = STORE / "live" / live / "index.json"
    text = local.read_text() if local.is_file() else gcloud("cat", f"{BUCKET}/live/{live}/index.json")
    video = json.loads(text).get("video") or ""
    return video.split("archive/hls/")[1].split("/")[0] if "archive/hls/" in video else None


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("lives", nargs="*", help="live ids, e.g. fes-20260330")
    ap.add_argument("--fes", action="store_true", help="every Fes×LIVE concert (fes-*)")
    ap.add_argument("--all", action="store_true", help="every live with an archive video")
    ap.add_argument("--run", action="store_true", help="run the rsyncs instead of printing them")
    a = ap.parse_args()
    lives = list(a.lives)
    if a.fes or a.all:
        lives += [l for l in lives_in_bucket() if a.all or l.startswith("fes-")]
    if not lives:
        ap.error("give live ids, --fes or --all")
    dirs: dict[str, str] = {}
    for live in dict.fromkeys(lives):
        d = archive_dir(live)
        if d is None:
            print(f"# {live}: index.json names no archive video", file=sys.stderr)
        else:
            dirs.setdefault(d, live)
    for d, live in dirs.items():
        dest = STORE / "archive" / "hls" / d
        cmd = ["gcloud", "storage", "rsync", "--recursive", f"{BUCKET}/archive/hls/{d}", str(dest)]
        if a.run:
            print(f"==> {live}: {d}", flush=True)
            dest.mkdir(parents=True, exist_ok=True)
            subprocess.run(cmd, check=True)
        else:
            print(f"mkdir -p {shlex.quote(str(dest))} && {shlex.join(cmd)}  # {live}")


if __name__ == "__main__":
    main()
