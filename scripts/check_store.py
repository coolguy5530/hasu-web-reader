#!/usr/bin/env python3
"""Is the shared local store (the main checkout's public/assets) the bucket's? Compares every object under the given
prefixes without downloading them (2026-12-21):

    uv run scripts/check_store.py <prefix> [<prefix>…] [--fix] [--store DIR] [--download-br-under MB]

e.g. `live/fes-20251031 live/fes-20251228`. One listing per prefix, then each object is:
- stored as-is (webp, png, m4a, …): its MD5 against the local file's;
- gzip-encoded (JSON, live chunks, MV data, older GLBs): the CRC-32 and length in the object's last 8 bytes (a ranged
  read, 16 at a time) against the local file's: the store keeps them plain, and re-gzipping doesn't reproduce the JSON
  (gcloud's --gzip-local writes a timestamp);
- Brotli-encoded (GLBs, #196): no trailer and no metadata to go on, so the local file is Brotli-compressed the way
  glb_brotli.py does (quality 11, 16 MB window; deterministic, ~1 MB/s) and the MD5s compared; files over
  --recompress-under (64 MB) aren't. One that doesn't match is "unverified" (stale, or compressed by another Brotli
  build) unless --download-br-under fetches it to compare.

Each comes out same / stale / missing (not in the store) / unverified / error, plus local-only (in the store, not the
bucket) and encoded (the store has the bucket's encoded bytes, not the plain file the viewers and tools expect).

--fix downloads the stale and missing ones into the store at the same path, decoded the way the store keeps them, each
checked against its listed MD5. Over --max-download-gb (1 GB) or when this session can't write the store (sessions get
EPERM on the main checkout), it downloads nothing and writes the gcloud commands for the user's own Terminal instead.
--fix also decodes the encoded ones in place (no download). Exit status 0 only when every object is the same (local-only
files are listed but don't count), or --fix made it so.
"""

from __future__ import annotations

import argparse
import base64
import gzip
import hashlib
import http.client
import json
import os
import posixpath
import shlex
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
import zlib
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path

import brotli

sys.path.insert(0, str(Path(__file__).resolve().parent))
from glb_brotli import brotli_encode  # noqa: E402

BUCKET = "hasu-archive-assets"
REPO = Path(__file__).resolve().parent.parent
FIX_SCRIPT = Path.home() / ".cache" / "hasu-web-reader" / "check_store" / "fix.sh"
GZIP_MAGIC = b"\x1f\x8b"


def store_root() -> Path:
    out = subprocess.run(["git", "-C", str(REPO), "worktree", "list", "--porcelain"], capture_output=True, text=True, check=True)
    return Path(out.stdout.splitlines()[0].removeprefix("worktree ")) / "public" / "assets"


def b64md5(b: bytes) -> str:
    return base64.b64encode(hashlib.md5(b).digest()).decode()


class Gcs:
    """The bucket over HTTPS with the gcloud account's token, one kept-alive connection per thread (through the session
    proxy when there is one, HTTPS_PROXY: a new connection per 8-byte read made the reads 2-3x slower, 2026-12-21)."""

    HOST = "storage.googleapis.com"

    def __init__(self) -> None:
        self.token = ""
        self.token_lock = threading.Lock()
        self.refresh("")
        proxy = os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy")
        self.proxy = urllib.parse.urlsplit(proxy) if proxy else None
        self.local = threading.local()

    def refresh(self, expired: str) -> None:
        with self.token_lock:
            if self.token == expired:  # (not already refreshed by another thread)
                self.token = subprocess.run(["gcloud", "auth", "print-access-token"], capture_output=True, text=True,
                                            check=True).stdout.strip()

    def connection(self, fresh: bool) -> http.client.HTTPSConnection:
        c = getattr(self.local, "conn", None)
        if c is None or fresh:
            if c is not None:
                c.close()
            if self.proxy:
                c = http.client.HTTPSConnection(self.proxy.hostname, self.proxy.port, timeout=60)
                c.set_tunnel(self.HOST, 443)
            else:
                c = http.client.HTTPSConnection(self.HOST, timeout=60)
            self.local.conn = c
        return c

    def get(self, path: str, headers: dict[str, str] | None = None, max_body: int | None = None,
            tries: int = 4) -> tuple[int, http.client.HTTPMessage, bytes]:
        """GET with retries: the proxy resets connections now and then, and a failure must never pass for a result. A body
        over max_body isn't read (the connection is dropped instead)."""
        for i in range(tries):
            c = self.connection(fresh=i > 0)
            try:
                token = self.token
                c.request("GET", path, headers={"Authorization": f"Bearer {token}", **(headers or {})})
                r = c.getresponse()
                if r.status >= 400:  # (an error's body is a short XML message)
                    body = r.read()
                    if r.status == 401 and i < tries - 1:  # (the token lasts an hour)
                        self.refresh(token)
                        continue
                    if r.status in (429, 500, 502, 503, 504) and i < tries - 1:
                        time.sleep(0.5 * 2 ** i)
                        continue
                    raise RuntimeError(f"HTTP {r.status}: {body[:200]!r}")
                if max_body is None:
                    body = r.read()
                else:  # (GCS sends ranged reads chunked, without a Content-Length)
                    body = r.read(max_body + 1)
                    if len(body) > max_body:
                        c.close()
                        raise RuntimeError(f"HTTP {r.status} with a body over {max_body} B; not read")
                    body += r.read()  # (the end of a chunked body, so the connection can be reused)
                return r.status, r.headers, body
            except (http.client.HTTPException, OSError):
                if i == tries - 1:
                    raise
                time.sleep(0.5 * 2 ** i)
        raise AssertionError

    def list(self, prefix: str) -> list[dict]:
        """Every object named `prefix` or under `prefix/`."""
        items, page = [], None
        while True:
            q = {"prefix": prefix, "maxResults": "1000",
                 "fields": "nextPageToken,items(name,size,md5Hash,contentEncoding,generation)"}
            if page:
                q["pageToken"] = page
            d = json.loads(self.get(f"/storage/v1/b/{BUCKET}/o?{urllib.parse.urlencode(q)}")[2])
            items += [o for o in d.get("items", []) if o["name"] == prefix or o["name"].startswith(prefix + "/")]
            page = d.get("nextPageToken")
            if not page:
                return items

    def object_path(self, o: dict) -> str:
        return f"/{BUCKET}/{urllib.parse.quote(o['name'])}?generation={o['generation']}"

    def gzip_trailer(self, o: dict) -> tuple[int, int]:
        """(CRC-32, length mod 2^32) of a gzip-encoded object's content, from its last 8 bytes. Accept-Encoding: gzip keeps
        GCS from decompressing it (which would ignore the range and send the whole object)."""
        status, headers, t = self.get(self.object_path(o), {"Range": "bytes=-8", "Accept-Encoding": "gzip"}, max_body=8)
        if status != 206 or not headers.get("Content-Range", "").endswith(f"/{o['size']}") or len(t) != 8:
            raise RuntimeError(f"ranged read refused (HTTP {status}, {headers.get('Content-Range')}, {len(t)} B)")
        return int.from_bytes(t[:4], "little"), int.from_bytes(t[4:], "little")

    def stored_bytes(self, o: dict) -> bytes:
        """The object as stored (still gzip or Brotli), checked against its listed MD5."""
        b = self.get(self.object_path(o), {"Accept-Encoding": "gzip"})[2]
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


def check(objs: list[dict], store: Path, gcs: Gcs, br_cap_mb: float, br_download_mb: float) -> dict[str, tuple[str, str]]:
    """name -> (status, note) for every object."""
    out: dict[str, tuple[str, str]] = {}
    present = [o for o in objs if (store / o["name"]).is_file()]
    for o in objs:
        if not (store / o["name"]).is_file():
            out[o["name"]] = ("missing", "")
    with ThreadPoolExecutor(8) as ex:
        local = dict(zip((o["name"] for o in present), ex.map(lambda o: read_local(store / o["name"]), present)))

    trailer_jobs, br_jobs = [], []
    for o in present:
        loc, enc = local[o["name"]], o.get("contentEncoding")
        if "md5Hash" not in o:
            out[o["name"]] = ("unverified", "no MD5 listed (composite object)")
        elif loc.md5 == o["md5Hash"]:
            out[o["name"]] = ("encoded", f"the store has the {enc}-encoded bytes") if enc else ("same", "MD5")
        elif not enc:
            out[o["name"]] = ("stale", f"MD5 differs ({loc.size} B here, {o['size']} B in the bucket)")
        elif enc == "gzip":
            trailer_jobs.append(o)
        elif enc == "br" and loc.size <= br_cap_mb * 1e6:
            br_jobs.append(o)
        else:
            out[o["name"]] = ("unverified", f"{enc}-encoded, {loc.size / 1e6:.0f} MB")

    def trailer(o: dict) -> tuple[str, str]:
        try:
            crc, isize = gcs.gzip_trailer(o)
        except Exception as e:  # noqa: BLE001  (reported, never passed off as a match)
            return "error", f"trailer: {e}"
        loc = local[o["name"]]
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
        out.update(zip((o["name"] for o in trailer_jobs), ex.map(trailer, trailer_jobs)))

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
            plain = decoded(o, gcs.stored_bytes(o))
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


def fix(todo: list[dict], encoded: list[dict], store: Path, gcs: Gcs, max_gb: float) -> bool:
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
                write(o, decoded(o, gcs.stored_bytes(o)))
            else:
                b = (store / o["name"]).read_bytes()
                write(o, gzip.decompress(b) if b[:2] == GZIP_MAGIC else decoded(o, b))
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
    """gcloud cp per folder (it decompresses gzip on download), then glb_brotli.py decode for the GLBs that come down
    Brotli-encoded and the store's encoded GLBs, and gunzip for its other encoded files."""
    q = shlex.quote
    lines = ["#!/usr/bin/env bash", "# written by scripts/check_store.py --fix", "set -euo pipefail"]
    for folder in sorted({posixpath.dirname(o["name"]) for o in todo}):
        srcs = [f"gs://{BUCKET}/{o['name']}" for o in todo if posixpath.dirname(o["name"]) == folder]
        dst = store / folder
        lines += [f"mkdir -p {q(str(dst))}", f"gcloud storage cp {' '.join(map(q, srcs))} {q(str(dst))}/"]
    for o in encoded:
        if not o["name"].endswith(".glb"):
            f = q(str(store / o["name"]))
            lines.append(f"gzip -dc {f} > {f}.tmp && mv {f}.tmp {f}")
    glbs = [str(store / o["name"]) for o in todo if o.get("contentEncoding") == "br"]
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
    gcs = Gcs()
    order = ["stale", "missing", "error", "encoded", "unverified", "local-only", "same"]
    todo: dict[str, dict] = {}  # (by name: prefixes can overlap)
    encoded: dict[str, dict] = {}
    unsure = False  # an error, an unverified object or a prefix with nothing in it
    for prefix in dict.fromkeys(p.strip("/") for p in a.prefixes):
        objs = gcs.list(prefix)
        res = check(objs, store, gcs, a.recompress_under, a.download_br_under)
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
    fixed = a.fix and fixable and fix(list(todo.values()), list(encoded.values()), store, gcs, a.max_download_gb)
    sys.exit(1 if unsure or (fixable and not fixed) else 0)


if __name__ == "__main__":
    main()
