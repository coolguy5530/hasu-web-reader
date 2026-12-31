#!/usr/bin/env python3
"""Is the shared local store (the main checkout's public/assets) the R2 bucket's (scripts/r2.py)? Compares every object
under the given prefixes without downloading them (2026-12-21; R2 since #755, 2026-12-31):

    uv run scripts/check_store.py <prefix> [<prefix>…] [--fix] [--store DIR] [--download-br-under MB]

e.g. `live/fes-20251031 live/fes-20251228`. One listing per prefix; an object whose MD5 (its ETag) is the local file's
is the same, and for the others one ranged read of its last 8 bytes (16 at a time) gives its Content-Encoding (a
listing doesn't) and:
- stored as-is (webp, png, m4a, …): stale;
- gzip-encoded (JSON, live chunks, MV data, older GLBs): the CRC-32 and length in those 8 bytes against the local
  file's: the store keeps them plain, and re-gzipping doesn't reproduce older JSON (gcloud's --gzip-local wrote a
  timestamp);
- Brotli-encoded (GLBs, #196): no trailer and no metadata to go on, so the local file is Brotli-compressed the way
  glb_brotli.py does (quality 11, 16 MB window; deterministic, ~1 MB/s) and the MD5s compared; files over
  --recompress-under (64 MB) aren't. One that doesn't match is "unverified" (stale, or compressed by another Brotli
  build) unless --download-br-under fetches it to compare.

Each comes out same / stale / missing (not in the store) / unverified / error, plus local-only (in the store, not the
bucket) and encoded (the store has the bucket's encoded bytes, not the plain file the viewers and tools expect).

--fix downloads the stale and missing ones into the store at the same path, decoded the way the store keeps them, each
checked against its listed MD5. Over --max-download-gb (1 GB) or when this session can't write the store (sessions get
EPERM on the main checkout), it downloads nothing and writes the commands for the user's own Terminal instead.
--fix also decodes the encoded ones in place (no download). Exit status 0 only when every object is the same (local-only
files are listed but don't count), or --fix made it so.
"""

from __future__ import annotations

import argparse
import base64
import gzip
import hashlib
import os
import posixpath
import shlex
import subprocess
import sys
import tempfile
import zlib
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path

import brotli

sys.path.insert(0, str(Path(__file__).resolve().parent))
import r2  # noqa: E402
from glb_brotli import brotli_encode, decode_glb  # noqa: E402

REPO = Path(__file__).resolve().parent.parent
FIX_SCRIPT = Path.home() / ".cache" / "hasu-web-reader" / "check_store" / "fix.sh"
GZIP_MAGIC = b"\x1f\x8b"


def store_root() -> Path:
    out = subprocess.run(["git", "-C", str(REPO), "worktree", "list", "--porcelain"], capture_output=True, text=True, check=True)
    return Path(out.stdout.splitlines()[0].removeprefix("worktree ")) / "public" / "assets"


def b64md5(b: bytes) -> str:
    return base64.b64encode(hashlib.md5(b).digest()).decode()


def list_objects(prefix: str) -> list[dict]:
    """Every object named `prefix` or under `prefix/`, as {name, size, md5Hash (base64)}; contentEncoding is added once
    an object has been read."""
    return [{"name": o.key, "size": o.size, **({"md5Hash": o.md5_b64} if o.md5_b64 else {})} for o in r2.under(prefix)]


def probe(o: dict) -> tuple[int, int] | None:
    """Sets o["contentEncoding"] from a read of the object's last 8 bytes; returns them as a gzip trailer (CRC-32, length
    mod 2^32) when it's gzip-encoded."""
    t, r = r2.get(o["name"], "bytes=-8")
    o["contentEncoding"] = r.get("ContentEncoding") or ""
    if r.get("ContentRange", "").rsplit("/", 1)[-1] != str(o["size"]) or len(t) != min(8, o["size"]):
        raise RuntimeError(f"ranged read refused ({r.get('ContentRange')}, {len(t)} B)")
    return (int.from_bytes(t[:4], "little"), int.from_bytes(t[4:], "little")) if o["contentEncoding"] == "gzip" else None


def stored_bytes(o: dict) -> bytes:
    """The object as stored (still gzip or Brotli), checked against its listed MD5."""
    b, r = r2.get(o["name"])
    o["contentEncoding"] = r.get("ContentEncoding") or ""
    if b64md5(b) != o.get("md5Hash"):
        raise RuntimeError("downloaded bytes don't match the listed MD5")
    return b


def decoded(o: dict, stored: bytes) -> bytes:
    """An object's bytes the way the store keeps them (plain)."""
    enc = o.get("contentEncoding")
    if enc == "gzip":
        return gzip.decompress(stored)
    if enc == "br":
        return brotli.decompress(stored)
    return stored


@dataclass
class Local:
    size: int
    md5: str
    crc: int
    head: bytes


def read_local(path: Path) -> Local:
    md5, crc, size, head = hashlib.md5(), 0, 0, b""
    with path.open("rb") as f:
        while chunk := f.read(1 << 20):
            if not size:
                head = chunk[:4]
            md5.update(chunk)
            crc = zlib.crc32(chunk, crc)
            size += len(chunk)
    return Local(size, base64.b64encode(md5.digest()).decode(), crc, head)


def brotli_md5(path: str) -> str:
    """MD5 of the file Brotli-compressed as the upload does it."""
    return b64md5(brotli_encode(Path(path).read_bytes()))


def check(objs: list[dict], store: Path, br_cap_mb: float, br_download_mb: float) -> dict[str, tuple[str, str]]:
    """name -> (status, note) for every object."""
    out: dict[str, tuple[str, str]] = {}
    present = [o for o in objs if (store / o["name"]).is_file()]
    for o in objs:
        if not (store / o["name"]).is_file():
            out[o["name"]] = ("missing", "")
    with ThreadPoolExecutor(8) as ex:
        local = dict(zip((o["name"] for o in present), ex.map(lambda o: read_local(store / o["name"]), present)))

    differ, maybe_encoded = [], []
    for o in present:
        loc = local[o["name"]]
        if "md5Hash" not in o:
            out[o["name"]] = ("unverified", "no MD5 listed (multipart upload)")
        elif loc.md5 != o["md5Hash"]:
            differ.append(o)
        # the store has the stored bytes: plain, or still encoded if R2 stores it with a Content-Encoding (looks like gzip,
        # or a GLB that isn't one yet: Brotli); a read of its last bytes says which, before --fix decodes anything
        elif loc.head[:2] == GZIP_MAGIC or (o["name"].endswith(".glb") and loc.head != b"glTF"):
            maybe_encoded.append(o)
        else:
            out[o["name"]] = ("same", "MD5")

    def stored_encoded(o: dict) -> tuple[str, str]:
        try:
            probe(o)
        except Exception as e:  # noqa: BLE001
            return "error", f"encoding: {e}"
        return ("encoded", "the store has the encoded bytes") if o["contentEncoding"] else ("same", "MD5")

    with ThreadPoolExecutor(16) as ex:
        out.update(zip((o["name"] for o in maybe_encoded), ex.map(stored_encoded, maybe_encoded)))

    def compare(o: dict) -> tuple[str, str] | None:
        """gzip: by the trailer; as-is: stale; Brotli: None (recompressed below)."""
        try:
            t = probe(o)
        except Exception as e:  # noqa: BLE001  (reported, never passed off as a match)
            return "error", f"trailer: {e}"
        loc, enc = local[o["name"]], o["contentEncoding"]
        if not enc:
            return "stale", f"MD5 differs ({loc.size} B here, {o['size']} B in the bucket)"
        if enc != "gzip":
            return None
        crc, isize = t
        if (crc, isize) == (loc.crc, loc.size % 2**32):
            return "same", "gzip trailer"
        if loc.head[:2] == GZIP_MAGIC:
            try:
                plain = gzip.decompress((store / o["name"]).read_bytes())
            except (OSError, EOFError, zlib.error):  # (just starts like gzip, or a broken copy)
                plain = None
            if plain is not None and (zlib.crc32(plain), len(plain) % 2**32) == (crc, isize):
                return "encoded", "the store has a gzip-encoded copy"
        return "stale", f"content differs ({loc.size} B here, {isize} B in the bucket)"

    with ThreadPoolExecutor(16) as ex:
        compared = list(ex.map(compare, differ))
    br_jobs = []
    for o, res in zip(differ, compared):
        if res is not None:
            out[o["name"]] = res
        elif o["contentEncoding"] == "br" and local[o["name"]].size <= br_cap_mb * 1e6:
            br_jobs.append(o)
        else:
            out[o["name"]] = ("unverified", f"{o['contentEncoding']}-encoded, {local[o['name']].size / 1e6:.0f} MB")

    if br_jobs:
        print(f"  Brotli-compressing {len(br_jobs)} local files to compare "
              f"({sum(local[o['name']].size for o in br_jobs) / 1e6:.0f} MB)…", file=sys.stderr)
        with ProcessPoolExecutor(min(4, os.cpu_count() or 1)) as ex:
            md5s = list(ex.map(brotli_md5, [str(store / o["name"]) for o in br_jobs]))
        for o, m in zip(br_jobs, md5s):
            out[o["name"]] = ("same", "Brotli recompressed") if m == o["md5Hash"] else ("unverified", "Brotli-encoded, recompressed MD5 differs")

    # Brotli ones still in doubt, fetched under the cap and compared by content
    doubtful = [o for o in objs if out[o["name"]][0] == "unverified" and o.get("contentEncoding") == "br"
                and "md5Hash" in o and int(o["size"]) <= br_download_mb * 1e6]
    def by_content(o: dict) -> tuple[str, str]:
        try:
            plain = decoded(o, stored_bytes(o))
        except Exception as e:  # noqa: BLE001
            return "error", f"download: {e}"
        return ("same", "download") if b64md5(plain) == local[o["name"]].md5 else ("stale", "content differs")
    if doubtful:
        print(f"  downloading {len(doubtful)} Brotli objects to compare "
              f"({sum(int(o['size']) for o in doubtful) / 1e6:.1f} MB)…", file=sys.stderr)
        with ThreadPoolExecutor(4) as ex:
            out.update(zip((o["name"] for o in doubtful), ex.map(by_content, doubtful)))
    return out


def local_only(prefix: str, store: Path, names: set[str]) -> list[str]:
    root = store / prefix
    if root.is_file():
        return [] if prefix in names else [prefix]
    found = (Path(d, f).relative_to(store).as_posix() for d, _, fs in os.walk(root) for f in fs)
    return sorted(n for n in found if n not in names)


def writable(store: Path) -> bool:
    try:
        with tempfile.NamedTemporaryFile(dir=store, prefix=".check_store."):
            return True
    except OSError:
        return False


def fix(todo: list[dict], encoded: list[dict], store: Path, max_gb: float) -> bool:
    """Downloads `todo` and decodes `encoded` (the store's copies, no download) in place."""
    total = sum(int(o["size"]) for o in todo)
    print(f"\n--fix: {len(todo)} objects, {total / 1e6:.1f} MB to download; {len(encoded)} to decode in place")
    if total > max_gb * 1e9 or not writable(store):
        why = f"over {max_gb:g} GB" if total > max_gb * 1e9 else f"this session can't write {store}"
        write_commands(todo, encoded, store)
        print(f"Not done ({why}). Run in your own Terminal:\n  bash {FIX_SCRIPT}")
        return False

    def write(o: dict, data: bytes) -> None:
        dst = store / o["name"]
        dst.parent.mkdir(parents=True, exist_ok=True)
        tmp = dst.with_name(f".{dst.name}.check_store")
        tmp.write_bytes(data)
        tmp.replace(dst)

    def one(o: dict, download: bool) -> str | None:
        try:
            if download:
                write(o, decoded(o, stored_bytes(o)))
            else:  # (gzip, or a Brotli GLB)
                b = (store / o["name"]).read_bytes()
                write(o, gzip.decompress(b) if b[:2] == GZIP_MAGIC else decode_glb(b))
        except Exception as e:  # noqa: BLE001
            return f"{o['name']}: {e}"
        return None

    jobs = [(o, True) for o in todo] + [(o, False) for o in encoded]
    with ThreadPoolExecutor(4) as ex:
        failed = [f for f in ex.map(lambda j: one(*j), jobs) if f]
    for f in failed:
        print(f"  FAILED {f}", file=sys.stderr)
    print(f"downloaded or decoded {len(jobs) - len(failed)}, failed {len(failed)}")
    return not failed


def write_commands(todo: list[dict], encoded: list[dict], store: Path) -> None:
    """r2.py get per folder (it decodes gzip), then glb_brotli.py decode for the GLBs (they come down Brotli-encoded; a
    plain one is left as it is) and the store's encoded GLBs, and gunzip for its other encoded files."""
    q = shlex.quote
    lines = ["#!/usr/bin/env bash", "# written by scripts/check_store.py --fix", "set -euo pipefail"]
    for folder in sorted({posixpath.dirname(o["name"]) for o in todo}):
        keys = [o["name"] for o in todo if posixpath.dirname(o["name"]) == folder]
        lines.append(f"cd {q(str(REPO))} && uv run scripts/r2.py get {' '.join(map(q, keys))} {q(str(store / folder))}")
    for o in encoded:
        if not o["name"].endswith(".glb"):
            f = q(str(store / o["name"]))
            lines.append(f"gzip -dc {f} > {f}.tmp && mv {f}.tmp {f}")
    glbs = [str(store / o["name"]) for o in todo if o["name"].endswith(".glb")]
    glbs += [str(store / o["name"]) for o in encoded if o["name"].endswith(".glb")]
    if glbs:
        lines.append(f"cd {q(str(REPO))} && uv run scripts/glb_brotli.py decode " + " ".join(map(q, glbs)))
    FIX_SCRIPT.parent.mkdir(parents=True, exist_ok=True)
    FIX_SCRIPT.write_text("\n".join(lines) + "\n")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("prefixes", nargs="+", help="paths in the bucket, e.g. live/fes-20251031")
    ap.add_argument("--store", type=Path, help="the store to check (default: the main checkout's public/assets)")
    ap.add_argument("--fix", action="store_true", help="download the stale and missing objects into the store")
    ap.add_argument("--max-download-gb", type=float, default=1.0,
                    help="--fix downloads nothing over this and prints the commands instead (default 1)")
    ap.add_argument("--recompress-under", type=float, default=64, metavar="MB",
                    help="Brotli-compress local files up to this size to compare (default 64; 0 = never)")
    ap.add_argument("--download-br-under", type=float, default=0, metavar="MB",
                    help="download Brotli objects still unverified up to this size to compare by content (default 0)")
    ap.add_argument("-v", "--verbose", action="store_true", help="list the ones that are the same too")
    a = ap.parse_args()
    store = (a.store or store_root()).resolve()
    order = ["stale", "missing", "error", "encoded", "unverified", "local-only", "same"]
    todo: dict[str, dict] = {}  # (by name: prefixes can overlap)
    encoded: dict[str, dict] = {}
    unsure = False  # an error, an unverified object or a prefix with nothing in it
    for prefix in dict.fromkeys(p.strip("/") for p in a.prefixes):
        objs = list_objects(prefix)
        res = check(objs, store, a.recompress_under, a.download_br_under)
        for n in local_only(prefix, store, {o["name"] for o in objs}):
            res[n] = ("local-only", "")
        if not res:
            print(f"{prefix}: nothing in the bucket or the store (a typo?)")
            unsure = True
            continue
        counts = {s: sum(1 for v in res.values() if v[0] == s) for s in order}
        how = {m: sum(1 for v in res.values() if v == ("same", m)) for m in sorted({v[1] for v in res.values() if v[0] == "same"})}
        print(f"{prefix}: {len(objs)} in the bucket; " + ", ".join(f"{c} {s}" for s, c in counts.items() if c)
              + (f" (by {', '.join(f'{m} {c}' for m, c in how.items())})" if how else ""))
        for name, (status, note) in sorted(res.items(), key=lambda kv: (order.index(kv[1][0]), kv[0])):
            if status != "same" or a.verbose:
                print(f"  {status:10} {name}" + (f"  ({note})" if note else ""))
        todo |= {o["name"]: o for o in objs if res[o["name"]][0] in ("stale", "missing")}
        encoded |= {o["name"]: o for o in objs if res[o["name"]][0] == "encoded"}
        unsure |= any(v[0] in ("error", "unverified") for v in res.values())
    fixable = bool(todo or encoded)
    fixed = a.fix and fixable and fix(list(todo.values()), list(encoded.values()), store, a.max_download_gb)
    sys.exit(1 if unsure or (fixable and not fixed) else 0)


if __name__ == "__main__":
    main()
