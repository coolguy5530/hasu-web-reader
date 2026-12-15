#!/usr/bin/env python3
"""Keep the archive videos of the viewer's lives in the local store, downloaded once from the community MEGA dump
(the source the bucket's archive/hls/ was copied from; reading the bucket costs egress), so compare_archive.py and
withmeets_tv_images.py read them from disk.

Each live's index.json names its archive stream (`video`: archive/hls/<stream>/index.m3u8). This downloads that
stream from the dump's archive/hls/<stream>/ to the main checkout's public/assets/archive/hls/<stream>/ (git-ignored)
the way archive_transfer.py copied it into the bucket: the highest-bandwidth video rendition and its audio, the master
playlist trimmed to them (the original kept as index.full.m3u8). Each file is downloaded to <name>.part and renamed
once its size matches the dump's listing; `.complete` is written last, and a second run fetches only what's missing.
One video rendition a stream, 0.2–3.6 GB: --fes (20 concerts) 49 GB; the 104 streams of every live in the bucket
146 GB (2026-12-14). From the session MEGA ran at 8.5–23 MB/s (fes-20260330's 2.9 GB in 128 s); when its transfer
quota runs out (HTTP 509), mega_folder.py waits 10 minutes and resumes.

Needs .inspect-tmp/tools/mega/mega_folder.py (git-ignored, in the main checkout) and pycryptodomex (the script
re-runs itself with `uv run --with pycryptodomex` when it's missing). index.json comes from the bucket (a few kB:
a local copy can be stale).

Usage:
  uv run scripts/fetch_archive_video.py fes-20260330 fes-20251031 [--dry-run]
  uv run scripts/fetch_archive_video.py --fes [--dry-run]     # every Fes×LIVE concert
  uv run scripts/fetch_archive_video.py --all [--dry-run]     # every live with an archive video
"""
from __future__ import annotations

import argparse
import fcntl
import functools
import gzip
import json
import os
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))  # python -I leaves the script dir off sys.path
from archive_transfer import media_files, trim_master  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
BUCKET = "gs://hasu-web-reader-assets"
MEGA_LINK = "https://mega.nz/folder/KSQ2GAjA#DKzVPQBYgMRo1NuvKyMW8A"  # the community dump (Assets/, archive/hls/)
COMPLETE = ".complete"  # written last into a stream's folder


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


def index_json(live: str) -> dict | None:
    """A live's index.json from the bucket (stored gzip-encoded); None if there's none."""
    try:
        raw = subprocess.run(["gcloud", "storage", "cat", f"{BUCKET}/live/{live}/index.json"],
                             capture_output=True, check=True).stdout
    except subprocess.CalledProcessError:
        return None
    return json.loads(gzip.decompress(raw) if raw[:2] == b"\x1f\x8b" else raw)


def stream_of(index: dict) -> str | None:
    """The archive stream index.json's `video` names (its folder under archive/hls/), or None."""
    video = index.get("video") or ""
    return video.split("archive/hls/")[1].rsplit("/", 1)[0] if "archive/hls/" in video else None


@functools.cache
def mega():
    """mega_folder.py, with its folder listing fetched once per process (download() lists the folder each time)."""
    tool = main_checkout() / ".inspect-tmp" / "tools" / "mega"
    os.environ.setdefault("SSL_CERT_FILE", str(tool / "macos-ca.pem"))  # this Mac's TLS proxy
    sys.path.insert(0, str(tool))
    import mega_folder  # noqa: PLC0415

    mega_folder.list_nodes = functools.cache(mega_folder.list_nodes)
    return mega_folder


def listing() -> dict[str, int]:
    """The dump's files under archive/hls/: {path: size}."""
    return {n["path"]: n["s"] for n in mega().list_nodes(MEGA_LINK) if n["t"] == 0 and n["path"].startswith("archive/hls/")}


def get(path: str, dest: Path, size: int) -> None:
    """One file of the dump to dest, through <dest>.part (resumed), checked against the listing's size."""
    if dest.is_file() and dest.stat().st_size == size:
        return
    part = dest.with_name(dest.name + ".part")
    if part.is_file() and part.stat().st_size > size:
        part.unlink()  # from another listing: start over
    dest.parent.mkdir(parents=True, exist_ok=True)
    mega().download(MEGA_LINK, path, str(part))
    if part.stat().st_size != size:
        raise RuntimeError(f"{path}: got {part.stat().st_size} bytes, the dump lists {size}")
    part.replace(dest)


def fetch_stream(stream: str, files: dict[str, int], dry_run: bool = False) -> int:
    """Download a stream (archive/hls/<stream>/) the way the bucket kept it. -> the bytes it holds. A dry run only
    reads the playlists, into a temporary folder."""
    src = f"archive/hls/{stream}"
    if f"{src}/index.m3u8" not in files:
        raise FileNotFoundError(f"{src}/index.m3u8 isn't in the MEGA dump")
    with tempfile.TemporaryDirectory() as tmp:
        dest = Path(tmp) if dry_run else store() / "archive" / "hls" / stream
        dest.mkdir(parents=True, exist_ok=True)
        with open(dest / ".lock", "w") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)  # another process fetching the same stream waits, then finds it done
            if (dest / COMPLETE).is_file():
                return sum(files[f"{src}/{p.name}"] for p in dest.iterdir() if f"{src}/{p.name}" in files)
            get(f"{src}/index.m3u8", dest / "index.full.m3u8", files[f"{src}/index.m3u8"])
            master = (dest / "index.full.m3u8").read_text()
            trimmed, playlists = trim_master(master)
            if playlists:
                wanted = list(playlists)
                for pl in playlists:
                    get(f"{src}/{pl}", dest / pl, files[f"{src}/{pl}"])
                    wanted += media_files((dest / pl).read_text())
            else:  # not a master playlist: the whole folder, as archive_transfer.py copied it
                trimmed = master
                wanted = [p.removeprefix(f"{src}/") for p in files if p.startswith(f"{src}/") and p != f"{src}/index.m3u8"]
            missing = [n for n in wanted if f"{src}/{n}" not in files]
            if missing:
                raise RuntimeError(f"{src}: playlists name files not in the dump: {missing[:5]}")
            total = sum(files[f"{src}/{n}"] for n in dict.fromkeys(wanted))
            if dry_run:
                return total
            for name in dict.fromkeys(wanted):
                get(f"{src}/{name}", dest / name, files[f"{src}/{name}"])
            (dest / "index.m3u8").write_text(trimmed)
            (dest / COMPLETE).write_text("")
            return total


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("lives", nargs="*", help="live ids, e.g. fes-20260330")
    ap.add_argument("--fes", action="store_true", help="every Fes×LIVE concert (fes-*)")
    ap.add_argument("--all", action="store_true", help="every live with an archive video")
    ap.add_argument("--stream", action="append", default=[], help="an archive/hls/ folder (withmeets_tv_images.Video)")
    ap.add_argument("--dry-run", action="store_true", help="list the streams and sizes (reads only the playlists)")
    a = ap.parse_args()
    try:
        import Cryptodome  # noqa: F401, PLC0415
    except ImportError:
        os.execvp("uv", ["uv", "run", "--with", "pycryptodomex", "python", "-I", __file__, *sys.argv[1:]])
    lives = list(a.lives)
    if a.fes or a.all:
        paths = subprocess.run(["gcloud", "storage", "ls", f"{BUCKET}/live/*/index.json"],
                               capture_output=True, text=True, check=True).stdout.split()
        lives += [l for l in sorted(p.split("/live/")[1].split("/")[0] for p in paths) if a.all or l.startswith("fes-")]
    if not lives and not a.stream:
        ap.error("give live ids, --fes, --all or --stream")
    lives = list(dict.fromkeys(lives))
    with ThreadPoolExecutor(8) as pool:  # one small gcloud cat each
        indexes = list(pool.map(index_json, lives))
    streams: dict[str, str] = {s: s for s in a.stream}
    failed = 0
    for live, index in zip(lives, indexes):
        s = stream_of(index) if index else None
        if s is None:
            print(f"# {live}: {'no archive video in its index.json' if index else 'no index.json in the bucket'}",
                  file=sys.stderr)
            failed += 1
        else:
            streams.setdefault(s, live)
    files = listing()
    grand = 0
    for stream, live in streams.items():
        try:
            n = fetch_stream(stream, files, a.dry_run)
        except (OSError, RuntimeError) as e:  # FileNotFoundError is an OSError
            print(f"# {live}: {e}", file=sys.stderr)
            failed += 1
            continue
        grand += n
        print(f"{live}: archive/hls/{stream} {n / 1e9:.2f} GB{'' if a.dry_run else ' ✓'}", flush=True)
    print(f"{len(streams)} streams, {grand / 1e9:.0f} GB{f'; {failed} failed' if failed else ''}", flush=True)
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
