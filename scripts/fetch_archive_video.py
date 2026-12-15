#!/usr/bin/env python3
"""Keep the archive videos of the viewer's lives in the local store, downloaded once from the community MEGA dump
(the source the bucket's archive/hls/ was copied from; reading the bucket costs egress), so compare_archive.py and
withmeets_tv_images.py read them from disk.

Each live's index.json names its archive stream (`video`: archive/hls/<stream>/index.m3u8). This downloads that
stream from the dump's archive/hls/<stream>/ to the main checkout's public/assets/archive/hls/<stream>/ (git-ignored)
the way archive_transfer.py copied it into the bucket: the highest-bandwidth video rendition and its audio, the master
playlist trimmed to them (the original kept as index.full.m3u8). Each file is downloaded to <name>.part and renamed
once its size matches the dump's listing, so a file that exists is complete, and a second run fetches only what's
missing. One video rendition a stream, 0.2–3.6 GB: --fes (20 concerts) 49 GB; the 104 streams of every live in the
bucket 146 GB (2026-12-14). From the session MEGA ran at 8.5–23 MB/s (fes-20260330's 2.9 GB in 128 s); when its
transfer quota runs out (HTTP 509), mega_folder.py waits 10 minutes and resumes.

Needs .inspect-tmp/tools/mega/mega_folder.py (git-ignored, in the main checkout). The dump's listing is cached in
.inspect-tmp/mega-archive/listing.txt (--relist refreshes it).

Usage:
  uv run scripts/fetch_archive_video.py fes-20260330 fes-20251031 [--dry-run]
  uv run scripts/fetch_archive_video.py --fes [--dry-run]     # every Fes×LIVE concert in the local store
  uv run scripts/fetch_archive_video.py --all [--dry-run]     # every live in the local store with an archive video
"""
from __future__ import annotations

import argparse
import gzip
import json
import os
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))  # python -I leaves the script dir off sys.path
from archive_transfer import media_files, trim_master  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
BUCKET = "gs://hasu-web-reader-assets"
MEGA_LINK = "https://mega.nz/folder/KSQ2GAjA#DKzVPQBYgMRo1NuvKyMW8A"  # the community dump (Assets/, archive/hls/)


def main_checkout() -> Path:
    """The main checkout (a worktree has no public/assets/ or .inspect-tmp/ of its own)."""
    try:
        common = subprocess.run(["git", "-C", str(ROOT), "rev-parse", "--path-format=absolute", "--git-common-dir"],
                                capture_output=True, text=True, check=True).stdout.strip()
        return Path(common).parent
    except (OSError, subprocess.CalledProcessError):
        return ROOT


def store() -> Path:
    """The shared local copy of the bucket: the main checkout's public/assets/."""
    return main_checkout() / "public" / "assets"


def mega_tool() -> Path:
    return main_checkout() / ".inspect-tmp" / "tools" / "mega"


def listing(relist: bool = False) -> dict[str, int]:
    """The dump's files under archive/hls/: {path: size} (cached)."""
    cache = main_checkout() / ".inspect-tmp" / "mega-archive" / "listing.txt"
    if relist or not cache.is_file():
        cache.parent.mkdir(parents=True, exist_ok=True)
        out = subprocess.run(["uv", "run", "--with", "pycryptodomex", "python", "-I", str(mega_tool() / "mega_folder.py"),
                              "list", MEGA_LINK], capture_output=True, text=True, check=True,
                             env={**os.environ, "SSL_CERT_FILE": str(mega_tool() / "macos-ca.pem")}).stdout
        cache.write_text(out)
    files = {}
    for line in cache.read_text().splitlines():
        size, _, path = line.partition(" ")
        if path.startswith("archive/hls/"):
            files[path] = int(size)
    return files


def mega_get(path: str, dest: Path, size: int) -> None:
    """One file of the dump to dest, through <dest>.part (mega_folder.py resumes it), checked against the listing."""
    if dest.is_file() and dest.stat().st_size == size:
        return
    part = dest.with_name(dest.name + ".part")
    dest.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(["uv", "run", "--with", "pycryptodomex", "python", "-I", str(mega_tool() / "mega_folder.py"),
                    "get", MEGA_LINK, path, str(part)],
                   check=True, env={**os.environ, "SSL_CERT_FILE": str(mega_tool() / "macos-ca.pem")})
    if part.stat().st_size != size:
        raise RuntimeError(f"{path}: got {part.stat().st_size} bytes, the dump lists {size}")
    part.replace(dest)


def fetch_stream(stream: str, files: dict[str, int] | None = None, dry_run: bool = False) -> int:
    """Download a stream (archive/hls/<stream>/) the way the bucket kept it. -> bytes it holds."""
    files = files if files is not None else listing()
    src, dest = f"archive/hls/{stream}", store() / "archive" / "hls" / stream
    if f"{src}/index.m3u8" not in files:
        raise FileNotFoundError(f"{src}/index.m3u8 isn't in the MEGA dump")
    full = dest / "index.full.m3u8"
    if not full.is_file():
        mega_get(f"{src}/index.m3u8", full, files[f"{src}/index.m3u8"])
    trimmed, playlists = trim_master(full.read_text())
    wanted = list(playlists)
    for pl in playlists:
        mega_get(f"{src}/{pl}", dest / pl, files[f"{src}/{pl}"])
        wanted += media_files((dest / pl).read_text())
    missing = [n for n in wanted if f"{src}/{n}" not in files]
    if missing:
        raise RuntimeError(f"{src}: playlists name files not in the dump: {missing[:5]}")
    total = sum(files[f"{src}/{n}"] for n in dict.fromkeys(wanted))
    if dry_run:
        return total
    for name in dict.fromkeys(wanted):
        mega_get(f"{src}/{name}", dest / name, files[f"{src}/{name}"])
    (dest / "index.m3u8").write_text(trimmed)  # last: its presence marks a complete stream
    return total


def stream_of(live: str) -> str | None:
    """index.json's archive stream (`video` without archive/hls/ and the file name), from the local store, or the
    bucket's copy (a few kB) for a live the store doesn't have."""
    local = store() / "live" / live / "index.json"
    if local.is_file():
        video = json.loads(local.read_text()).get("video") or ""
    else:
        try:
            raw = subprocess.run(["gcloud", "storage", "cat", f"{BUCKET}/live/{live}/index.json"],
                                 capture_output=True, check=True).stdout
        except subprocess.CalledProcessError:
            print(f"# {live}: no index.json in the store or the bucket", file=sys.stderr)
            return None
        video = json.loads(gzip.decompress(raw) if raw[:2] == b"\x1f\x8b" else raw).get("video") or ""
    if "archive/hls/" not in video:
        print(f"# {live}: index.json names no archive video", file=sys.stderr)
        return None
    return video.split("archive/hls/")[1].rsplit("/", 1)[0]


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("lives", nargs="*", help="live ids, e.g. fes-20260330")
    ap.add_argument("--fes", action="store_true", help="every Fes×LIVE concert (fes-*) in the local store")
    ap.add_argument("--all", action="store_true", help="every live in the local store")
    ap.add_argument("--dry-run", action="store_true", help="list the streams and sizes without downloading")
    ap.add_argument("--relist", action="store_true", help="refresh the cached MEGA listing")
    a = ap.parse_args()
    lives = list(a.lives)
    if a.fes or a.all:
        found = sorted(p.parent.name for p in (store() / "live").glob("*/index.json"))
        lives += [l for l in found if a.all or l.startswith("fes-")]
    if not lives:
        ap.error("give live ids, --fes or --all")
    streams: dict[str, str] = {}
    for live in dict.fromkeys(lives):
        if (s := stream_of(live)) is not None:
            streams.setdefault(s, live)
    files = listing(a.relist)
    grand = 0
    for stream, live in streams.items():
        try:
            n = fetch_stream(stream, files, a.dry_run)
        except (FileNotFoundError, RuntimeError, subprocess.CalledProcessError) as e:
            print(f"# {live}: {e}", file=sys.stderr)
            continue
        grand += n
        print(f"{live}: archive/hls/{stream} {n / 1e9:.2f} GB{'' if a.dry_run else ' ✓'}", flush=True)
    print(f"{len(streams)} streams, {grand / 1e9:.0f} GB", flush=True)


if __name__ == "__main__":
    main()
