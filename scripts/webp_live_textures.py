# /// script
# requires-python = ">=3.11"
# dependencies = ["pygltflib", "pillow", "numpy", "brotli"]
# ///
"""The venues' texture files as lossless WebP (2026-12-21): every PNG the bucket has under `live/<id>/{dmx,renderers,
screens,effects}/`, `live/crowd/` and `live/stage-fx/` written as a `.webp` beside it, the same pixels 36% smaller (480
files, 41.0 -> 26.1 MB), and the JSON that names them (`live/<id>/{dmx,renderers,screens}.json`) rewritten to the WebP.
The exporters write WebP themselves since (glb_webp_textures.save_webp); the viewers build the effects', stage-fx and
crowd names with `.webp` (timelineEffects.ts, audience.ts). The PNGs stay in the bucket for pages and JSON from before.

    uv run scripts/webp_live_textures.py <stage dir> [--dry-run | --upload]

Writes into <stage dir> the bucket's layout (`live/…`) with only the new and changed files (copy them into the store
afterwards). A file is converted only if the store's copy is the bucket's (a PNG by MD5; a JSON, stored gzip-encoded, by
the CRC-32 and length in its last 8 bytes): a stale store must never overwrite a newer export. With `--upload` it uploads
them too, on conditions that keep that true however long it takes: a JSON only if the bucket's is still the generation
it checked (`--if-generation-match`), a WebP only if there's none yet (`--no-clobber`). (On 2026-12-21 the first run
uploaded an hour after checking, by hand, and a session's upload landed in between; it touched no file this writes.) A
texture WebP wouldn't make smaller, or that isn't a plain 8-bit PNG (glb_webp_textures.to_webp), stays PNG: the JSON keeps
naming it, and the viewers fall back to `.png` for the textures they name themselves.
"""

from __future__ import annotations

import argparse
import base64
import gzip
import hashlib
import json
import re
import subprocess
import sys
import urllib.parse
import urllib.request
import zlib
from pathlib import Path


sys.path.insert(0, str(Path(__file__).resolve().parent))
from glb_webp_textures import to_webp  # noqa: E402

BUCKET = "hasu-archive-assets"
REPO = Path(__file__).resolve().parent.parent
TEXTURES = re.compile(r"^live/([^/]+/(dmx|renderers|screens|effects)|crowd|stage-fx(/.+)?)/[^/]+\.png$")
NAMING_JSON = re.compile(r"^live/[^/]+/(dmx|renderers|screens)\.json$")


def store_root() -> Path:
    out = subprocess.run(["git", "-C", str(REPO), "worktree", "list", "--porcelain"], capture_output=True, text=True, check=True)
    return Path(out.stdout.splitlines()[0].removeprefix("worktree ")) / "public" / "assets"


def listing() -> list[dict]:
    out = subprocess.run(["gcloud", "storage", "objects", "list", f"gs://{BUCKET}/live/**",
                          "--format=json(name,md5_hash,content_encoding,generation)"], capture_output=True, text=True, check=True)
    return json.loads(out.stdout or "[]")


def gzip_trailer(name: str, token: str) -> tuple[int, int]:
    """(CRC-32, length mod 2^32) of a gzip-encoded object's content, from its last 8 bytes."""
    req = urllib.request.Request(f"https://storage.googleapis.com/{BUCKET}/{urllib.parse.quote(name)}",
                                 headers={"Authorization": f"Bearer {token}", "Range": "bytes=-8", "Accept-Encoding": "gzip"})
    with urllib.request.urlopen(req, timeout=60) as r:
        t = r.read()
    return int.from_bytes(t[:4], "little"), int.from_bytes(t[4:], "little")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("stage")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--upload", action="store_true", help="upload what it wrote, on the conditions above")
    a = ap.parse_args()
    store, out = store_root(), Path(a.stage)
    objs = listing()
    pngs = [o for o in objs if TEXTURES.match(o["name"])]
    jsons = [o for o in objs if NAMING_JSON.match(o["name"])]
    token = subprocess.run(["gcloud", "auth", "print-access-token"], capture_output=True, text=True, check=True).stdout.strip()
    stale, converted = [], set()
    raw_png = raw_webp = 0
    for o in pngs:
        f = store / o["name"]
        b = f.read_bytes() if f.exists() else None
        if b is None or o.get("content_encoding") or base64.b64encode(hashlib.md5(b).digest()).decode() != o["md5_hash"]:
            stale.append(o["name"])
            continue
        webp = to_webp(b)  # (pixels compared; None: stays PNG)
        if webp is None:
            continue
        dst = out / o["name"][:-4]
        dst = dst.with_name(dst.name + ".webp")
        if not a.dry_run:
            dst.parent.mkdir(parents=True, exist_ok=True)
            dst.write_bytes(webp)
        raw_png += len(b)
        raw_webp += len(webp)
        converted.add(o["name"])
    rewritten = 0
    checked_gen: dict[str, str] = {}  # a rewritten JSON -> the bucket generation it was checked at
    for o in jsons:
        f = store / o["name"]
        if not f.exists():
            stale.append(o["name"])
            continue
        b = f.read_bytes()
        b = gzip.decompress(b) if b[:2] == b"\x1f\x8b" else b
        if o.get("content_encoding") != "gzip" or gzip_trailer(o["name"], token) != (zlib.crc32(b), len(b) % 2**32):
            stale.append(o["name"])
            continue
        live = o["name"].rsplit("/", 1)[0]  # live/<id>
        text = b.decode("utf-8")
        new = re.sub(r'"((?:dmx|renderers|screens)/[^"]+)\.png"',
                     lambda m: f'"{m.group(1)}.webp"' if f"{live}/{m.group(1)}.png" in converted else m.group(0), text)
        if new == text:
            continue
        rewritten += 1
        checked_gen[o["name"]] = o["generation"]
        if not a.dry_run:
            (out / o["name"]).parent.mkdir(parents=True, exist_ok=True)
            (out / o["name"]).write_text(new, encoding="utf-8")
    print(f"{len(converted)} textures as WebP ({raw_png / 1e6:.1f} MB PNG -> {raw_webp / 1e6:.1f} MB), {rewritten} JSON "
          f"rewritten, {len(stale)} left alone (not the bucket's in the store)")
    for s in stale[:20]:
        print(f"  {s}", file=sys.stderr)
    if a.upload and not a.dry_run:
        upload(out, checked_gen)
    if stale:
        sys.exit(1)


def upload(out: Path, checked_gen: dict[str, str]) -> None:
    """The WebPs where there are none yet, then each JSON only if the bucket's is still the generation checked."""
    cache = "--cache-control=public, max-age=604800"
    webps = sorted(out.rglob("*.webp"))
    for folder in sorted({p.parent for p in webps}):
        files = [str(p) for p in webps if p.parent == folder]
        subprocess.run(["gcloud", "storage", "cp", "--no-clobber", cache, *files,
                        f"gs://{BUCKET}/{folder.relative_to(out).as_posix()}/"], check=True, capture_output=True)
    refused = []
    for name, gen in sorted(checked_gen.items()):
        r = subprocess.run(["gcloud", "storage", "cp", f"--if-generation-match={gen}", "--gzip-local=json", cache,
                            str(out / name), f"gs://{BUCKET}/{name}"], capture_output=True, text=True)
        if r.returncode:
            refused.append(name)
    print(f"uploaded {len(webps)} WebP (none replaced), {len(checked_gen) - len(refused)} JSON; refused (changed in the "
          f"bucket since the check, run again): {refused}")
    if refused:
        sys.exit(1)


if __name__ == "__main__":
    main()
