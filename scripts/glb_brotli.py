#!/usr/bin/env python3
"""GLBs in the bucket are stored Brotli-encoded (`Content-Encoding: br`, #196); this prepares and undoes that.

    uv run scripts/glb_brotli.py stage <src> <glb_out> <rest_out> [<gz_out>]
    uv run scripts/glb_brotli.py decode <file.glb> [...]

stage: for a file or folder under public/assets, writes each .glb Brotli-compressed (quality 11, 16 MB window) to
<glb_out>/<name of src>/<same relative path>, and links (or symlinks) every other file to the same place under
<rest_out>. upload_assets_gcs.sh uploads the two trees with their own metadata. Brotli instead of gzip because its
window reaches repeats across a costume's textures and meshes, where gzip's 32 KB can't: an ASTC costume downloads
21.5% smaller on average (40 costumes, 2026-12-18; docs/choreo-viewer-performance.md, "Smaller, faster assets"), and
browsers hand the page the same bytes. Each output is decompressed and compared before it's kept. The output has no timestamp, so an unchanged GLB
uploads with the same MD5 and doesn't bump its directory's version (src/assetVersions.ts).

With <gz_out>, a live's motion, lip and sub-bone chunks (`live/<id>/{motion,lip,sub}/chunk_*.bin`) and the MV player's
`.bin` data (`pjsk/mv/`, beta lane; 2026-12-21) are written there
gzip-compressed instead (#302: 57% smaller; gzip rather than Brotli so `gcloud storage cp` still downloads them plain for
the Python tools), the same way every time (level 9, no timestamp or name: gzip_chunk), so an unchanged chunk keeps its
MD5 too and a store's chunk can be checked against the bucket's (MD5 of gzip_chunk's output).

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


def brotli_encode(data: bytes) -> bytes:
    """A GLB as the bucket stores it (check_store.py compares a store's file by the MD5 of this)."""
    return brotli.compress(data, quality=11, lgwin=24)


def compress(src: str, dst: str) -> tuple[str, int, int]:
    data = Path(src).read_bytes()
    out = brotli_encode(data)
    if brotli.decompress(out) != data:
        raise RuntimeError(f"Brotli round trip differs: {src}")
    Path(dst).parent.mkdir(parents=True, exist_ok=True)
    Path(dst).write_bytes(out)
    return src, len(data), len(out)


def is_chunk(path: Path) -> bool:
    """A live's motion, lip or sub-bone chunk (stored gzip-encoded, #302)."""
    p = path.parts
    return path.suffix == ".bin" and path.name.startswith("chunk_") and len(p) >= 4 and p[-2] in ("motion", "lip", "sub") and "live" in p[:-3]


MV_DATA = ("motion", "face", "camera", "stage", "penlight")


def is_mv_bin(path: Path) -> bool:
    """The MV player's binary data (beta lane: `pjsk/mv/<id>/{motion,face,camera,stage,penlight}/…bin`, stage's post LUTs
    too), stored
    gzip-encoded too: the player reads each whole (fetch, arrayBuffer)."""
    p = path.parts
    return path.suffix == ".bin" and any(p[i:i + 2] == ("pjsk", "mv") and len(p) > i + 4 and p[i + 3] in MV_DATA
                                         for i in range(len(p) - 1))


def is_background_ktx2(path: Path) -> bool:
    """A story background's ASTC version (`story/backgrounds/astc/<id>.ktx2`, export_backgrounds.py): 923 KB raw, 698 KB
    as gzip."""
    p = path.parts
    return path.suffix == ".ktx2" and len(p) >= 4 and p[-4:-1] == ("story", "backgrounds", "astc")


def stored_gzipped(path: Path) -> bool:
    """A file the bucket stores gzip-encoded the gzip_chunk way: a live's chunks (#302), the MV data and the story
    backgrounds' ASTC versions."""
    return is_chunk(path) or is_mv_bin(path) or is_background_ktx2(path)


def gzip_chunk(data: bytes) -> bytes:
    """A chunk as the bucket stores it: gzip level 9 without a timestamp or file name, so the same bytes every time, with the
    same zlib: another build (zlib-ng, another platform's) can deflate differently, and every chunk it uploads would get a
    new MD5 and its folder a new version. The bucket's were made by this Mac's uv Python (zlib 1.2.12, 2026-12-20)."""
    return gzip.compress(data, compresslevel=9, mtime=0)


def gzip_file(src: str, dst: str) -> tuple[str, int, int]:
    data = Path(src).read_bytes()
    out = gzip_chunk(data)
    Path(dst).parent.mkdir(parents=True, exist_ok=True)
    Path(dst).write_bytes(out)
    return src, len(data), len(out)


def files_under(src: Path) -> list[Path]:
    if src.is_file():
        return [src]
    return sorted(Path(d) / f for d, _, fs in os.walk(src, followlinks=True) for f in fs)


def stage(src: Path, glb_out: Path, rest_out: Path, gz_out: Path | None = None) -> None:
    base = src.parent  # outputs keep src's own name: <glb_out>/<name>/…, as `gcloud storage cp --recursive` copies
    jobs = []
    chunk_jobs = []
    rest = 0
    for f in files_under(src):
        rel = f.relative_to(base)
        if f.suffix == ".glb":
            jobs.append((str(f), str(glb_out / rel)))
            continue
        if gz_out is not None and stored_gzipped(f):
            chunk_jobs.append((str(f), str(gz_out / rel)))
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
        chunked = list(ex.map(gzip_file, *zip(*chunk_jobs), chunksize=16)) if chunk_jobs else []
        for i, (_, a, b) in enumerate(ex.map(compress, *zip(*jobs)) if jobs else [], 1):
            raw += a
            packed += b
            if i % 50 == 0:
                print(f"  {i}/{len(jobs)} GLBs", file=sys.stderr)
    print(f"staged {len(jobs)} GLBs ({raw / 1e9:.2f} GB raw, {packed / 1e9:.2f} GB Brotli), {len(chunked)} chunks "
          f"({sum(a for _, a, _ in chunked) / 1e9:.2f} GB raw, {sum(b for *_, b in chunked) / 1e9:.2f} GB gzip) and {rest} other files")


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
    if len(sys.argv) in (5, 6) and sys.argv[1] == "stage":
        stage(Path(sys.argv[2]), Path(sys.argv[3]), Path(sys.argv[4]), Path(sys.argv[5]) if len(sys.argv) == 6 else None)
    elif len(sys.argv) >= 3 and sys.argv[1] == "decode":
        decode(sys.argv[2:])
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
