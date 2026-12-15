#!/usr/bin/env python3
"""Keep the archive videos of the viewer's lives in the local store, so compare_archive.py (and
withmeets_tv_images.py) read their segments from disk instead of the bucket on every run.

Each live's index.json names its archive stream (archive/hls/<dir>/.../index.m3u8); this mirrors that stream's
folder to the main checkout's public/assets/archive/hls/<dir>/ (the bucket's layout, git-ignored) with
`gcloud storage rsync`, so a second run only fetches what's missing. One video rendition per stream, 0.2–3.6 GB:
--fes (20 concerts) is 49 GB, --all (104 streams) 146 GB (2026-12-14). Video checks each copy against the
bucket's size and MD5 before reading it, so a stale or cut-off copy falls back to the bucket.

Through a Claude Code session's proxy this crawls (CLAUDE.md, "Work from local copies"): print the commands
here and run them in Terminal.app, or run the script there with --run.

Usage:
  uv run scripts/fetch_archive_video.py fes-20260330 fes-20251031 [--run]
  uv run scripts/fetch_archive_video.py --fes [--run]     # every Fes×LIVE concert
  uv run scripts/fetch_archive_video.py --all [--run]     # every live with an archive video
"""
from __future__ import annotations

import argparse
import gzip
import json
import shlex
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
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


def gcloud(*args: str) -> str:
    """gcloud storage's output; `cat` of the bucket's JSON gives its stored gzip (Content-Encoding), unpacked here."""
    out = subprocess.run(["gcloud", "storage", *args], capture_output=True, check=True).stdout
    return (gzip.decompress(out) if out[:2] == b"\x1f\x8b" else out).decode()


def lives_in_bucket() -> list[str]:
    paths = gcloud("ls", f"{BUCKET}/live/*/index.json").split()
    return sorted(p.split("/live/")[1].split("/")[0] for p in paths)


def archive_dir(live: str) -> str | None:
    """index.json's archive stream folder (`video`'s first part under archive/hls/), read from the bucket (a local
    index.json can be stale); None when it names none or the live doesn't exist."""
    try:
        video = json.loads(gcloud("cat", f"{BUCKET}/live/{live}/index.json")).get("video") or ""
    except subprocess.CalledProcessError:
        print(f"# {live}: no live/{live}/index.json in the bucket", file=sys.stderr)
        return None
    if "archive/hls/" not in video:
        print(f"# {live}: index.json names no archive video", file=sys.stderr)
        return None
    return video.split("archive/hls/")[1].split("/")[0]


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("lives", nargs="*", help="live ids, e.g. fes-20260330")
    ap.add_argument("--fes", action="store_true", help="every Fes×LIVE concert (fes-*)")
    ap.add_argument("--all", action="store_true", help="every live with an archive video")
    ap.add_argument("--run", action="store_true", help="run the rsyncs instead of printing them")
    a = ap.parse_args()
    lives = list(a.lives)
    if a.fes or a.all:
        found = [l for l in lives_in_bucket() if a.all or l.startswith("fes-")]
        if not found:
            sys.exit(f"no {'' if a.all else 'fes-* '}live/*/index.json found in {BUCKET}")
        lives += found
    if not lives:
        ap.error("give live ids, --fes or --all")
    lives = list(dict.fromkeys(lives))
    with ThreadPoolExecutor(8) as pool:  # one gcloud cat per live
        found_dirs = list(pool.map(archive_dir, lives))
    dirs: dict[str, str] = {}
    for live, d in zip(lives, found_dirs):
        if d is not None:
            dirs.setdefault(d, live)
    root = store() / "archive" / "hls"
    for d, live in dirs.items():
        dest = root / d
        cmd = ["gcloud", "storage", "rsync", "--recursive", f"{BUCKET}/archive/hls/{d}", str(dest)]
        if a.run:
            print(f"==> {live}: {d}", flush=True)
            dest.mkdir(parents=True, exist_ok=True)
            subprocess.run(cmd, check=True)
        else:
            print(f"mkdir -p {shlex.quote(str(dest))} && {shlex.join(cmd)}  # {live}")


if __name__ == "__main__":
    main()
