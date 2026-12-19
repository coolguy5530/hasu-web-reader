#!/usr/bin/env python3
"""GLBs in the bucket are stored Brotli-encoded (`Content-Encoding: br`, #196); this prepares and undoes that.

    uv run scripts/glb_brotli.py stage <src> <glb_out> <rest_out>
    uv run scripts/glb_brotli.py decode <file.glb> [...]

stage: for a file or folder under public/assets, writes each .glb Brotli-compressed (quality 11, 16 MB window) to
<glb_out>/<name of src>/<same relative path>, and links (or symlinks) every other file to the same place under
<rest_out>. upload_assets_gcs.sh uploads the two trees with their own metadata. Brotli instead of gzip because its
window reaches repeats across a costume's textures and meshes, where gzip's 32 KB can't: an ASTC costume downloads
21.5% smaller on average (40 costumes, 2026-12-18; docs/choreo-viewer-performance.md, "Smaller, faster assets"), and
browsers hand the page the same bytes. Each output is decompressed and compared before it's kept. The output has no timestamp, so an unchanged GLB
uploads with the same MD5 and doesn't bump its directory's version (src/assetVersions.ts).

decode: `gcloud storage cp` (and plain HTTP clients) save a Brotli-encoded object as stored; this decompresses, in
place, every given GLB stored Brotli- or gzip-encoded (older uploads, and the stage GLBs gcloud left gzipped in the
local store). decode_glb() does the same for callers holding the bytes (cache_episode_assets.py, audit_live_shaders.py).
"""

from __future__ import annotations

import gzip
import os
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import brotli

GLTF_MAGIC = b"glTF"


def decode_glb(data: bytes) -> bytes:
    """A GLB as stored in the bucket (Brotli, gzip or neither) -> the GLB."""
    if data[:4] == GLTF_MAGIC:
        return data
    out = gzip.decompress(data) if data[:2] == b"\x1f\x8b" else brotli.decompress(data)
    if out[:4] != GLTF_MAGIC:
        raise ValueError("not a GLB after decoding")
    return out


def compress(src: str, dst: str) -> tuple[str, int, int]:
    data = Path(src).read_bytes()
    out = brotli.compress(data, quality=11, lgwin=24)
    if brotli.decompress(out) != data:
        raise RuntimeError(f"Brotli round trip differs: {src}")
    Path(dst).parent.mkdir(parents=True, exist_ok=True)
    Path(dst).write_bytes(out)
    return src, len(data), len(out)


def files_under(src: Path) -> list[Path]:
    if src.is_file():
        return [src]
    return sorted(Path(d) / f for d, _, fs in os.walk(src, followlinks=True) for f in fs)


def stage(src: Path, glb_out: Path, rest_out: Path) -> None:
    base = src.parent  # outputs keep src's own name: <glb_out>/<name>/…, as `gcloud storage cp --recursive` copies
    jobs = []
    rest = 0
    for f in files_under(src):
        rel = f.relative_to(base)
        if f.suffix == ".glb":
            jobs.append((str(f), str(glb_out / rel)))
            continue
        dst = rest_out / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        try:
            os.link(f.resolve(), dst)
        except OSError:  # another volume: gcloud follows symlinks, so don't copy (a live's audio is GBs)
            os.symlink(f.resolve(), dst)
        rest += 1
    raw = packed = 0
    with ProcessPoolExecutor(min(10, os.cpu_count() or 1)) as ex:
        for i, (_, a, b) in enumerate(ex.map(compress, *zip(*jobs)) if jobs else [], 1):
            raw += a
            packed += b
            if i % 50 == 0:
                print(f"  {i}/{len(jobs)} GLBs", file=sys.stderr)
    print(f"staged {len(jobs)} GLBs ({raw / 1e9:.2f} GB raw, {packed / 1e9:.2f} GB Brotli) and {rest} other files")


def decode(paths: list[str]) -> None:
    failed = 0
    for p in map(Path, paths):
        data = p.read_bytes()
        try:
            out = decode_glb(data)
        except Exception as e:  # noqa: BLE001  (report it and go on with the rest)
            print(f"{p}: {e}", file=sys.stderr)
            failed += 1
            continue
        if out is data:
            continue
        tmp = p.with_suffix(p.suffix + ".tmp")
        tmp.write_bytes(out)
        tmp.replace(p)
        print(f"{p}: decoded ({len(data)} → {len(out)} B)")
    if failed:
        sys.exit(f"{failed} not decoded")


def main() -> None:
    if len(sys.argv) == 5 and sys.argv[1] == "stage":
        stage(Path(sys.argv[2]), Path(sys.argv[3]), Path(sys.argv[4]))
    elif len(sys.argv) >= 3 and sys.argv[1] == "decode":
        decode(sys.argv[2:])
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
