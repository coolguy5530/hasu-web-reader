# /// script
# requires-python = ">=3.11"
# dependencies = ["brotli"]
# ///
"""Store the bucket's live chunks gzip-encoded (#302): every `live/<id>/{motion,lip,sub}/chunk_*.bin` the bucket has is
uploaded again from the shared local store, gzipped as upload_assets_gcs.sh now stages new exports (glb_brotli.py
gzip_chunk: level 9, no timestamp, so the same bytes every time), with `Content-Encoding: gzip`. They were stored
unencoded: a minute of a live downloaded 4.0-5.4 MB where gzip makes it 1.7-2.4.

    uv run scripts/gzip_live_chunks.py [--only live/fes-20251031] [--ours-between <ISO time> <ISO time>] [--dry-run]
    uv run scripts/gzip_live_chunks.py --only pjsk/mv     # the MV player's .bin data (beta lane), the same way (2026-12-21)

Per object, against the store's file:
- already stored as gzip_chunk makes it (same MD5): left alone (so a run that stopped can be run again);
- unencoded, and the same bytes as the store's (MD5): uploaded gzipped;
- gzip-encoded some other way: uploaded again only if it was last written within `--ours-between`, the window of an
  earlier run of this script from the same store (2026-12-20's first run gzipped with gcloud's `--gzip-local`, whose
  header holds the time). Its content isn't checked (that would mean downloading it), so use it only for a window nobody
  else wrote chunks in: the 2026-12-20 recovery (18:00-20:25 UTC) was checked, every chunk's last write fell in it;
- anything else (missing from the store, different from it, written by someone else): left alone and reported, since a
  stale store must never overwrite a newer export.
Only what the bucket has is uploaded (the store also has side quests' chunks). Afterwards it checks every chunk is stored
as gzip_chunk makes it and refreshes src/assetVersions.ts. The content doesn't change, so a browser or CDN still holding another copy keeps
working meanwhile; `gcloud storage cp` decodes gzip, so downloads into the store stay plain.
"""

import argparse
import base64
import hashlib
import json
import shutil
import zlib
import subprocess
import sys
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from glb_brotli import gzip_chunk, stored_gzipped  # noqa: E402  (the one definition of a chunk and how it's stored)

BUCKET = "gs://hasu-archive-assets"
CACHE_CONTROL = "public, max-age=604800"  # upload_assets_gcs.sh's
REPO = Path(__file__).resolve().parent.parent
STAGE = Path.home() / ".cache" / "hasu-web-reader" / "gzip-live-chunks"


def store_root() -> Path:
    """The main checkout's public/assets (the shared local store; CLAUDE.md, "Workflow")."""
    out = subprocess.run(["git", "-C", str(REPO), "worktree", "list", "--porcelain"], capture_output=True, text=True, check=True)
    return Path(out.stdout.splitlines()[0].removeprefix("worktree ")) / "public" / "assets"


def list_chunks(prefix: str) -> list[dict]:
    out = subprocess.run(
        ["gcloud", "storage", "objects", "list", f"{BUCKET}/{prefix}**",
         "--format=json(name,size,md5_hash,content_encoding,update_time)"],
        capture_output=True, text=True, check=True,
    )
    return [o for o in json.loads(out.stdout or "[]") if stored_gzipped(Path(o["name"]))]


def md5_b64(data: bytes) -> str:
    return base64.b64encode(hashlib.md5(data).digest()).decode()


def pack(path: str) -> tuple[str, bytes] | None:
    """A store file -> (its MD5, its bytes as the bucket stores them), or None when it isn't there."""
    f = Path(path)
    if not f.exists():
        return None
    raw = f.read_bytes()
    return md5_b64(raw), gzip_chunk(raw)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", default="live/", help="a folder under the bucket (default: every live; pjsk/mv for the MV data)")
    ap.add_argument("--ours-between", nargs=2, metavar=("FROM", "TO"), help="gzip-encoded objects last written then are ours")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()
    prefix = a.only.rstrip("/") + "/"  # (a folder: live/fes-20231030 isn't live/fes-20231030-2)
    # (a time without an offset is UTC, as gcloud's update_time is)
    ours = [datetime.fromisoformat(t) for t in a.ours_between] if a.ours_between else None
    if ours:
        ours = [t if t.tzinfo else t.replace(tzinfo=timezone.utc) for t in ours]
    print(f"zlib {zlib.ZLIB_RUNTIME_VERSION} (the bucket's chunks were gzipped with 1.2.12: another may deflate differently)")
    store = store_root()
    by_dir: dict[str, list[dict]] = defaultdict(list)
    for o in list_chunks(prefix):
        by_dir[o["name"].rsplit("/", 1)[0]].append(o)
    print(f"{sum(len(v) for v in by_dir.values())} files in {len(by_dir)} folders under {BUCKET}/{prefix}", flush=True)
    reported: list[str] = []
    expected: dict[str, str] = {}  # name -> the MD5 its object should have once this run is done
    sent = sent_bytes = 0
    pool = ProcessPoolExecutor()
    for d in sorted(by_dir):
        todo: list[tuple[str, bytes]] = []
        for o, p in zip(by_dir[d], pool.map(pack, [str(store / o["name"]) for o in by_dir[d]])):
            if p is None:
                reported.append(f"{o['name']}: not in the store")
                continue
            raw_md5, packed = p
            md5 = o.get("md5_hash")
            expected[o["name"]] = md5_b64(packed)
            if md5 == expected[o["name"]]:
                continue
            if o.get("content_encoding") != "gzip":
                ok = md5 == raw_md5
            else:
                ok = ours is not None and ours[0] <= datetime.fromisoformat(o["update_time"]) <= ours[1]
            if not ok:
                reported.append(f"{o['name']}: differs from the store, or written by someone else")
                continue
            todo.append((o["name"].rsplit("/", 1)[-1], packed))
        if not todo:
            continue
        print(f"{d}: {len(todo)} chunks, {sum(len(p) for _, p in todo) / 1e6:.1f} MB gzipped", flush=True)
        sent += len(todo)
        sent_bytes += sum(len(p) for _, p in todo)
        if a.dry_run:
            continue
        stage = STAGE / d
        shutil.rmtree(stage, ignore_errors=True)
        stage.mkdir(parents=True)
        for name, packed in todo:
            (stage / name).write_bytes(packed)
        r = subprocess.run(
            ["gcloud", "storage", "cp", "--content-encoding=gzip", f"--cache-control={CACHE_CONTROL}",
             *(str(stage / name) for name, _ in todo), f"{BUCKET}/{d}/"],
            capture_output=True, text=True,
        )
        if r.returncode:
            sys.exit(f"gcloud storage cp failed for {d} (run again to resume):\n{r.stderr[-2000:]}")
        shutil.rmtree(stage)
    print(f"{sent} files uploaded ({sent_bytes / 1e9:.2f} GB), {len(reported)} left alone", flush=True)
    for r in reported[:50]:
        print(f"  {r}", file=sys.stderr)
    if a.dry_run:
        return
    after = list_chunks(prefix)
    # (against this run's own encodings: no second gzip of the store)
    wrong = [o["name"] for o in after if o.get("content_encoding") != "gzip" or o.get("md5_hash") != expected.get(o["name"])]
    print(f"check: {len(after)} files, {len(after) - len(wrong)} stored as gzip_chunk makes them, "
          f"{sum(int(o['size']) for o in after) / 1e9:.2f} GB stored", flush=True)
    for n in wrong[:20]:
        print(f"  not as gzip_chunk makes it: {n}", file=sys.stderr)
    subprocess.run(["uv", "run", str(REPO / "scripts" / "update_asset_versions.py")], check=True)
    print("Commit the lines for the folders you changed in src/assetVersions.ts, or for pjsk/mv in src/assetVersionsBeta.ts (both "
          "also list other sessions' uploads), and deploy.")
    if wrong or reported:
        sys.exit(1)


if __name__ == "__main__":
    main()
