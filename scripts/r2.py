#!/usr/bin/env python3
"""The R2 bucket behind assets.hasu-archive.com: the only copy of the site's folders since #755 (2026-12-31; GCS's
gs://hasu-archive-assets keeps the private archive/, dump/ and tools/ in Coldline). A library for the scripts that read
or write it, and a small CLI:

    uv run scripts/r2.py ls [-l] <prefix>            # keys under a prefix (-l: size and MD5 too)
    uv run scripts/r2.py cat <key>                   # one object, gzip decoded (Brotli GLBs as stored)
    uv run scripts/r2.py get <key> [<key>…] <dir>    # download into a folder, gzip decoded
    uv run scripts/r2.py put [--prefix P] [--cache-control …] <file>…   # upload as they are, to P + each path; unchanged skipped
    uv run scripts/r2.py rm <key> [<key>…]           # delete

Over the S3 API (boto3) with an Object Read & Write token on the bucket: R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY, else
~/.config/hasu/r2-access-key-id and r2-secret-access-key. Reads and writes there cost nothing in egress; class A
operations (PUT, LIST) are $4.50 a million. Every upload is a single PUT (up to 5 GiB), so an object's ETag is the MD5 of
its stored bytes, as GCS's md5Hash was: asset versions (update_asset_versions.py) and the store check (check_store.py)
compare those. Uploading: scripts/upload_assets.py.
"""

from __future__ import annotations

import argparse
import base64
import gzip
import os
import signal
import sys
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Iterator

DEFAULT_BUCKET = "hasu-archive-assets"
BUCKET = os.environ.get("R2_BUCKET", DEFAULT_BUCKET)
ACCOUNT_ID = os.environ.get("R2_ACCOUNT_ID", "657159fc022e92ebe71bbdd3cb483b8c")
PUBLIC_BASE = "https://assets.hasu-archive.com"
# what the signer serves (services/asset-signer/env.yaml ALLOWED_PREFIXES)
PREFIXES = ("3d/", "assets/", "bgm/", "campus-web/", "gacha/", "live/", "pjsk/", "sound/", "story/")
DEFAULT_CACHE_CONTROL = "public, max-age=604800"  # 7 days: asset URLs are versioned (update_asset_versions.py)

_client = None
_client_lock = threading.Lock()


def client():
    """One boto3 S3 client for R2, thread-safe once made (made under a lock: boto3's default session isn't; a process
    makes its own)."""
    global _client
    with _client_lock:
        if _client is None:
            import boto3
            from botocore.config import Config

            def cred(env: str, name: str) -> str:
                v = os.environ.get(env, "").strip()
                return v or (Path.home() / ".config" / "hasu" / name).read_text().strip()

            _client = boto3.client(
                "s3",
                endpoint_url=f"https://{ACCOUNT_ID}.r2.cloudflarestorage.com",
                aws_access_key_id=cred("R2_ACCESS_KEY_ID", "r2-access-key-id"),
                aws_secret_access_key=cred("R2_SECRET_ACCESS_KEY", "r2-secret-access-key"),
                region_name="auto",
                # (a session's proxy re-signs TLS with its own CA: SSL_CERT_FILE names it)
                verify=os.environ.get("SSL_CERT_FILE") or None,
                config=Config(retries={"max_attempts": 6, "mode": "adaptive"}, max_pool_connections=64),
            )
        return _client


@dataclass
class Obj:
    key: str
    size: int
    etag: str  # hex MD5 of the stored bytes; "<hex>-<parts>" for a multipart upload (none made here)

    @property
    def md5_b64(self) -> str:
        """The MD5 as GCS listed it (base64), or "" for a multipart upload."""
        return base64.b64encode(bytes.fromhex(self.etag)).decode() if "-" not in self.etag else ""


def list_objects(prefix: str, delimiter: str | None = None) -> Iterator[Obj]:
    """Every object whose key starts with `prefix` (with `delimiter="/"`, only those directly in it)."""
    kw = {"Bucket": BUCKET, "Prefix": prefix, **({"Delimiter": delimiter} if delimiter else {})}
    for page in client().get_paginator("list_objects_v2").paginate(**kw):
        for o in page.get("Contents", []):
            if not o["Key"].endswith("/"):
                yield Obj(o["Key"], o["Size"], o["ETag"].strip('"'))


def list_dirs(prefix: str) -> list[str]:
    """The folders directly under `prefix` ("live/" -> ["live/fes-20231228/", …]), from a delimiter listing."""
    out = []
    for page in client().get_paginator("list_objects_v2").paginate(Bucket=BUCKET, Prefix=prefix, Delimiter="/"):
        out += [p["Prefix"] for p in page.get("CommonPrefixes", [])]
    return out


def under(path: str) -> Iterator[Obj]:
    """The object named `path`, or every object under `path/`."""
    path = path.strip("/")
    for o in list_objects(path):
        if o.key == path or o.key.startswith(path + "/"):
            yield o


def get(key: str, byte_range: str | None = None) -> tuple[bytes, dict]:
    """(the stored bytes, still gzip or Brotli; the response headers) of an object, or a range of it ("bytes=-8")."""
    r = client().get_object(Bucket=BUCKET, Key=key, **({"Range": byte_range} if byte_range else {}))
    return r["Body"].read(), r


def get_decoded(key: str) -> bytes:
    """An object's bytes with gzip undone (as `gcloud storage cp` downloaded them; Brotli GLBs stay as stored)."""
    body, r = get(key)
    return gzip.decompress(body) if r.get("ContentEncoding") == "gzip" else body


def exists(key: str) -> bool:
    from botocore.exceptions import ClientError

    try:
        client().head_object(Bucket=BUCKET, Key=key)
        return True
    except ClientError as e:
        if e.response.get("Error", {}).get("Code") in ("404", "NoSuchKey", "NotFound"):
            return False
        raise


def put(key: str, body: bytes, *, content_type: str, content_encoding: str = "",
        cache_control: str = DEFAULT_CACHE_CONTROL) -> None:
    """One single-part upload, checked by R2 against its MD5 (Content-MD5)."""
    import hashlib

    kw = {"ContentType": content_type, "CacheControl": cache_control,
          "ContentMD5": base64.b64encode(hashlib.md5(body).digest()).decode()}
    if content_encoding:
        kw["ContentEncoding"] = content_encoding
    client().put_object(Bucket=BUCKET, Key=key, Body=body, **kw)


# types by extension, not the machine's mime table (which lacks some, e.g. .webp on older systems); compressed files
# (.gz, .br, .zip) go as octet-stream: they'd need a Content-Encoding to be shown, so they're downloads
TYPES = {".glb": "model/gltf-binary", ".webm": "audio/webm", ".ktx2": "image/ktx2", ".json": "application/json",
         ".m4a": "audio/mp4", ".mp4": "video/mp4", ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg",
         ".jpeg": "image/jpeg", ".gif": "image/gif", ".svg": "image/svg+xml", ".avif": "image/avif", ".html": "text/html",
         ".bin": "application/octet-stream", ".wasm": "application/wasm", ".txt": "text/plain; charset=utf-8"}


def content_type(name: str) -> str:
    import mimetypes

    suffix = Path(name).suffix.lower()
    if suffix in (".gz", ".br", ".zip", ".7z"):
        return "application/octet-stream"
    return TYPES.get(suffix) or mimetypes.guess_type(name)[0] or "application/octet-stream"


def delete(keys: list[str]) -> list[str]:
    """Deletes `keys` (1,000 a request); returns the ones that failed."""
    failed = []
    for i in range(0, len(keys), 1000):
        r = client().delete_objects(Bucket=BUCKET, Delete={"Objects": [{"Key": k} for k in keys[i:i + 1000]], "Quiet": True})
        failed += [e["Key"] for e in r.get("Errors", [])]
    return failed


def main() -> None:
    signal.signal(signal.SIGPIPE, signal.SIG_DFL)  # (`r2.py ls … | head`)
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("ls")
    p.add_argument("-l", action="store_true")
    p.add_argument("prefix")
    sub.add_parser("cat").add_argument("key")
    p = sub.add_parser("get")
    p.add_argument("args", nargs="+", metavar="key… dir")
    p = sub.add_parser("put")
    p.add_argument("files", nargs="+")
    p.add_argument("--prefix", default="", help="key prefix, e.g. docs/media/ (the key is it + the file's path)")
    p.add_argument("--cache-control", default=DEFAULT_CACHE_CONTROL)
    sub.add_parser("rm").add_argument("keys", nargs="+")
    a = ap.parse_args()
    if a.cmd == "ls":
        for o in list_objects(a.prefix):
            print(f"{o.size}\t{o.etag}\t{o.key}" if a.l else o.key)
    elif a.cmd == "cat":
        sys.stdout.buffer.write(get_decoded(a.key))
    elif a.cmd == "get":
        *keys, dest = a.args
        if not keys:
            sys.exit("usage: r2.py get <key> [<key>…] <dir>")
        Path(dest).mkdir(parents=True, exist_ok=True)
        for k in keys:
            (Path(dest) / k.rsplit("/", 1)[-1]).write_bytes(get_decoded(k))
    elif a.cmd == "put":
        import hashlib

        for f in a.files:
            key, body = a.prefix + f.lstrip("./"), Path(f).read_bytes()
            have = next((o.etag for o in list_objects(key) if o.key == key), "")
            if have == hashlib.md5(body).hexdigest():
                print(f"unchanged {key}", file=sys.stderr)
            else:
                put(key, body, content_type=content_type(f), cache_control=a.cache_control)
            print(f"{PUBLIC_BASE}/{key}")
    elif a.cmd == "rm":
        failed = delete(a.keys)
        if failed:
            sys.exit(f"not deleted: {', '.join(failed)}")


if __name__ == "__main__":
    main()
