#!/usr/bin/env python3
"""Upload files from public/assets/ to the R2 bucket (scripts/r2.py), at the same paths:
    public/assets/3d/costume/x/x.glb  ->  3d/costume/x/x.glb

    uv run scripts/upload_assets.py <path-under-public/assets> [...]
      e.g. uv run scripts/upload_assets.py 3d/costume     # every costume model in the store
           uv run scripts/upload_assets.py live/x/karaoke.json

Env: HASU_ASSET_CACHE_CONTROL (default "public, max-age=604800": 7 days, safe because asset URLs are versioned).

Stored the way the viewers fetch them (browsers decode both):
- GLBs Brotli-encoded (quality 11, 16 MB window; glb_brotli.py, #196): an ASTC costume downloads ~21% smaller than as
  gzip. `no-transform`, so nothing re-encodes them.
- a live's motion, lip and sub-bone chunks, the MV data, the story backgrounds' ASTC, and every JSON and KTX2,
  gzip-encoded the same way every time (level 9, no timestamp: glb_brotli.gzip_chunk).
- everything else as it is (voice and SE clips as audio/webm: they're audio-only Opus).
Both encodings are deterministic, so an unchanged file keeps its MD5: in a folder, files whose MD5 R2 already has aren't
sent again and don't bump their directory's version. A single file is always sent (as `cp` would; to change its headers).

A costume's split (export_astc_split.py: _astc_lo/_mip0/_lo256/_top256.glb) that the export no longer has is deleted:
the viewers load it before _astc.glb, so a stale one would show the old model.

Run from a worktree, it also copies what it uploaded into the main checkout's public/assets (the shared local store), so
that copy matches R2 without downloading anything. Then it rewrites the asset version tables (update_asset_versions.py):
commit them and deploy, or browsers keep the old files for up to 6 days. Before #755 (2026-12-31) this was
upload_assets_gcs.sh, writing GCS, which a job mirrored to R2.
"""

from __future__ import annotations

import argparse
import mimetypes
import os
import shutil
import subprocess
import sys
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import r2  # noqa: E402
import brotli  # noqa: E402
from glb_brotli import brotli_encode, files_under, gzip_chunk, stored_gzipped  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "public" / "assets"
SPLITS = ("_astc_lo.glb", "_astc_mip0.glb", "_astc_lo256.glb", "_astc_top256.glb")
TYPES = {".glb": "model/gltf-binary", ".webm": "audio/webm", ".ktx2": "image/ktx2", ".json": "application/json",
         ".m4a": "audio/mp4", ".webp": "image/webp", ".bin": "application/octet-stream", ".wasm": "application/wasm"}


def store_root() -> Path | None:
    out = subprocess.run(["git", "-C", str(ROOT), "worktree", "list", "--porcelain"], capture_output=True, text=True)
    return Path(out.stdout.splitlines()[0].removeprefix("worktree ")) / "public" / "assets" if out.returncode == 0 else None


def encoded(path: Path, cache_control: str) -> tuple[bytes, dict]:
    """(the bytes to store, put()'s headers) for one file."""
    data = path.read_bytes()
    ctype = TYPES.get(path.suffix.lower()) or mimetypes.guess_type(path.name)[0] or "application/octet-stream"
    if path.suffix == ".glb":
        out = brotli_encode(data)
        if brotli.decompress(out) != data:  # (checked before it goes up: R2 would take bad bytes with a matching MD5)
            raise RuntimeError("Brotli round trip differs")
        return out, {"content_type": ctype, "content_encoding": "br", "cache_control": f"{cache_control}, no-transform"}
    if stored_gzipped(path) or path.suffix in (".json", ".ktx2"):
        return gzip_chunk(data), {"content_type": ctype, "content_encoding": "gzip", "cache_control": cache_control}
    return data, {"content_type": ctype, "cache_control": cache_control}


def upload_one(path: str, key: str, have_etag: str, cache_control: str) -> tuple[str, int, bool]:
    """(key, stored size, sent): skipped when R2's ETag is already this file's MD5 (have_etag "" = always send)."""
    import hashlib

    body, headers = encoded(Path(path), cache_control)
    if have_etag and hashlib.md5(body).hexdigest() == have_etag:
        return key, len(body), False
    r2.put(key, body, **headers)
    return key, len(body), True


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("paths", nargs="+", help="paths under public/assets, e.g. 3d/costume or live/x/karaoke.json")
    ap.add_argument("--no-versions", action="store_true", help="don't rewrite the asset version tables afterwards")
    a = ap.parse_args()
    cache_control = os.environ.get("HASU_ASSET_CACHE_CONTROL", r2.DEFAULT_CACHE_CONTROL)
    # a trial upload to another bucket (R2_BUCKET) touches neither the shared store nor the version tables
    production = r2.BUCKET == r2.DEFAULT_BUCKET
    store = store_root() if production else None
    failed = 0
    for rel in (p.strip("/") for p in a.paths):
        src = ASSETS / rel
        if not src.exists():
            sys.exit(f"not found: {src}")
        if not (rel + "/").startswith(r2.PREFIXES):
            sys.exit(f"{rel}: not under a served prefix ({', '.join(r2.PREFIXES)})")
        if (rel + "/").startswith("campus-web/"):
            # hasu-campus uploads its builds to GCS and hasu-campus-sync mirrors them, deleting from R2 what GCS lacks (#961)
            sys.exit("campus-web/ is uploaded by hasu-campus's web_sync.mjs, not from here")
        files = files_under(src)
        # in a folder, what R2 has already (an unchanged file isn't sent); a single file is always sent
        have = {o.key: o.etag for o in r2.under(rel)} if src.is_dir() else {}
        print(f"==> {rel}: {len(files)} files", flush=True)
        sent = skipped = 0
        with ProcessPoolExecutor(min(8, os.cpu_count() or 1)) as ex:
            futures = {ex.submit(upload_one, str(f), f.relative_to(ASSETS).as_posix(),
                                 have.get(f.relative_to(ASSETS).as_posix(), ""), cache_control): f for f in files}
            for fut in as_completed(futures):
                try:
                    _, _, was_sent = fut.result()
                except Exception as e:  # noqa: BLE001 (reported; the rest go on)
                    print(f"  FAILED {futures[fut].relative_to(ASSETS)}: {e}", file=sys.stderr)
                    failed += 1
                    continue
                sent += was_sent
                skipped += not was_sent
        print(f"    sent {sent}, unchanged {skipped}", flush=True)
        # splits the export no longer has (a folder: every split under it; an _astc.glb: its own)
        if src.is_dir():
            stale = [k for k in have if k.endswith(SPLITS) and not (ASSETS / k).exists()]
        elif rel.endswith("_astc.glb"):
            stale = [k for k in (rel.removesuffix("_astc.glb") + s for s in SPLITS) if not (ASSETS / k).exists() and r2.exists(k)]
        else:
            stale = []
        for k in stale:
            print(f"    removing {k} (not in the export)")
        if stale and (left := r2.delete(stale)):
            print(f"WARNING: couldn't remove {', '.join(left)}; remove them yourself (scripts/r2.py rm)", file=sys.stderr)
        # the shared local store (best effort: a failed copy mustn't stop the rest). Clones on APFS (no extra disk);
        # a symlink's target is copied, as it was uploaded.
        if store and store.is_dir() and src.resolve() != (store / rel).resolve() and ASSETS.resolve() != store.resolve():
            print(f"    copying to the local store: {store / rel}")
            try:
                (store / rel).parent.mkdir(parents=True, exist_ok=True)
                ok = subprocess.run(["cp", "-cRLp", str(src), str((store / rel).parent) + "/"]).returncode == 0
            except OSError:
                ok = False
            if not ok:
                print(f"WARNING: not copied to the local store; copy {src} to {store / rel} yourself", file=sys.stderr)
    if not a.no_versions and production:
        subprocess.run([shutil.which("uv") or "uv", "run", str(ROOT / "scripts" / "update_asset_versions.py")], check=True)
        print("Commit the src/assetVersions*.ts tables (the folders you changed) and deploy, so browsers fetch the new "
              "files instead of cached ones.")
    if failed:
        sys.exit(f"{failed} files failed; run again (unchanged files aren't sent twice)")


if __name__ == "__main__":
    main()
