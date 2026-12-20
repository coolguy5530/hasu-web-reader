# /// script
# requires-python = ">=3.11"
# ///
"""Store the bucket's live chunks gzip-encoded (#302): re-upload every `live/<id>/{motion,lip,sub}/chunk_*.bin` the bucket
has, from the shared local store, with `--gzip-local=bin` (Content-Encoding: gzip), as upload_assets_gcs.sh now does for
new exports. The chunks were stored unencoded, so a minute of a live downloaded 4.0-5.4 MB where gzip makes it 1.7-2.4.

    uv run scripts/gzip_live_chunks.py [--only live/fes-20251031] [--dry-run]

Only what the bucket has is uploaded (the store also has side quests' chunks), and a directory is skipped, and reported,
if any of its files is missing from the store or differs from the bucket's (MD5): a stale store must never overwrite a
newer export. A directory already stored gzip-encoded is skipped, so a run that stopped can be run again. Afterwards it
checks every chunk in the bucket is gzip-encoded, and refreshes src/assetVersions.ts (commit it and deploy). The content
doesn't change, so a browser or CDN still holding an unencoded copy keeps working meanwhile; `gcloud storage cp` decodes
gzip, so downloads into the store stay as they were.
"""

import argparse
import base64
import hashlib
import json
import shutil
import subprocess
import sys
from collections import defaultdict
from pathlib import Path

BUCKET = "gs://hasu-archive-assets"
CACHE_CONTROL = "public, max-age=604800"
REPO = Path(__file__).resolve().parent.parent
STAGE = Path.home() / ".cache" / "hasu-web-reader" / "gzip-live-chunks"


def store_root() -> Path:
    """The main checkout's public/assets (the shared local store; CLAUDE.md, "Workflow")."""
    out = subprocess.run(["git", "-C", str(REPO), "worktree", "list", "--porcelain"], capture_output=True, text=True, check=True)
    main = out.stdout.splitlines()[0].removeprefix("worktree ")
    return Path(main) / "public" / "assets"


def list_chunks(prefix: str) -> list[dict]:
    out = subprocess.run(
        ["gcloud", "storage", "objects", "list", f"{BUCKET}/{prefix}**", "--format=json(name,size,md5_hash,content_encoding)"],
        capture_output=True, text=True, check=True,
    )
    objs = json.loads(out.stdout or "[]")
    return [o for o in objs if o["name"].rsplit("/", 1)[-1].startswith("chunk_") and o["name"].rsplit("/", 2)[-2] in ("motion", "lip", "sub")]


def md5_b64(path: Path) -> str:
    return base64.b64encode(hashlib.md5(path.read_bytes()).digest()).decode()


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", default="live/", help="a prefix under the bucket (default: every live)")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()
    store = store_root()
    by_dir: dict[str, list[dict]] = defaultdict(list)
    for o in list_chunks(a.only):
        by_dir[o["name"].rsplit("/", 1)[0]].append(o)
    print(f"{sum(len(v) for v in by_dir.values())} chunks in {len(by_dir)} directories under {BUCKET}/{a.only}")
    skipped, done, sent = [], 0, 0
    for d in sorted(by_dir):
        objs = by_dir[d]
        if all(o.get("content_encoding") == "gzip" for o in objs):
            continue
        files = [store / o["name"] for o in objs]
        stale = [o["name"] for o, f in zip(objs, files) if not f.exists() or o.get("content_encoding") != "gzip" and md5_b64(f) != o["md5_hash"]]
        if stale:
            skipped.append((d, len(stale)))
            print(f"SKIP {d}: {len(stale)} file(s) missing from the store or different from the bucket", file=sys.stderr)
            continue
        raw = sum(f.stat().st_size for f in files)
        print(f"{d}: {len(files)} chunks, {raw / 1e6:.1f} MB")
        if not a.dry_run:
            # (from clones in a stage of our own: --gzip-local writes its gzipped copy next to each file, and the store may be
            # read-only to this process; cp -c clones on APFS, no extra disk)
            stage = STAGE / d
            shutil.rmtree(stage, ignore_errors=True)
            stage.mkdir(parents=True)
            subprocess.run(["cp", "-c", *map(str, files), str(stage)], check=True)
            subprocess.run(
                ["gcloud", "storage", "cp", "--gzip-local=bin", f"--cache-control={CACHE_CONTROL}",
                 *(str(stage / f.name) for f in files), f"{BUCKET}/{d}/"],
                check=True, stdout=subprocess.DEVNULL,
            )
            shutil.rmtree(stage)
        done += 1
        sent += raw
    print(f"{done} directories re-uploaded ({sent / 1e9:.2f} GB before gzip), {len(skipped)} skipped")
    if a.dry_run:
        return
    after = list_chunks(a.only)
    plain = [o["name"] for o in after if o.get("content_encoding") != "gzip"]
    stored = sum(int(o["size"]) for o in after)
    print(f"check: {len(after)} chunks, {len(after) - len(plain)} gzip-encoded, {stored / 1e9:.2f} GB stored")
    for n in plain[:20]:
        print(f"  not gzip-encoded: {n}", file=sys.stderr)
    subprocess.run(["uv", "run", str(REPO / "scripts" / "update_asset_versions.py")], check=True)
    print("Commit src/assetVersions.ts and deploy.")
    if plain or skipped:
        sys.exit(1)


if __name__ == "__main__":
    main()
