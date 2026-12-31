# /// script
# requires-python = ">=3.12"
# dependencies = ["google-cloud-storage>=2.18", "boto3>=1.35"]
# ///
"""Mirror the campus walk's web builds (campus-web/) of gs://hasu-archive-assets into the R2 bucket behind
assets.hasu-archive.com (#753).

Since #755 (2026-12-31) R2 is the only copy of every other served folder (scripts/upload_assets.py writes it), and this
copies only campus-web/: hasu-campus's tools/web_sync.mjs still uploads its builds and the current.json pointer to GCS.
It goes once they write R2 directly. Until then nothing may write campus-web/ straight to R2: this deletes what GCS lacks.

This copies what changed to R2, byte for byte, with the object's headers
(Content-Type, Content-Encoding, Cache-Control, Content-Disposition, Content-Language). The bytes are the stored ones
(`raw_download`: GCS would otherwise decompress gzip-encoded objects on the way out), and each upload carries the GCS
MD5 as Content-MD5, so R2 refuses a copy that doesn't match. A file is changed when its GCS MD5 isn't its R2 ETag
(R2's ETag is the MD5 of a single-part upload, and every upload here is single-part: the largest served file is
137 MiB, a PUT takes up to 5 GiB); objects GCS has no MD5 for (composites) are compared by the crc32c this script
stores in their R2 metadata. Files gone from GCS are deleted from R2, unless a copy failed (a pointer that wasn't
replaced may still name them) or a full run finds more than --max-deletes. R2 is listed before GCS, so a file another
run copies in meanwhile is never taken for one GCS deleted.

Runs as the Cloud Run job hasu-campus-sync (services/r2-sync/deploy.sh) every hour. (It was hasu-r2-sync over every
served folder until #755: renamed so a checkout from before #755, whose update_asset_versions.py runs hasu-r2-sync and
stops when that fails, can't write version tables from GCS's emptied listing.)

    uv run services/r2-sync/sync.py                     # campus-web/ (the hourly run)
    uv run services/r2-sync/sync.py --dirs campus-web/<build>
    uv run services/r2-sync/sync.py --check-headers     # also compare every object's headers (a HEAD each)
    uv run services/r2-sync/sync.py --dry-run

Credentials: GCS from the environment (the job's service account, or `gcloud auth application-default login`); R2 from
R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY (the job's secrets), else ~/.config/hasu/r2-access-key-id and
r2-secret-access-key. Prints one JSON line at the end (`"event": "r2-sync"`, Cloud Logging's jsonPayload) and exits 1
if anything failed.
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass
from pathlib import Path

GCS_BUCKET = os.environ.get("GCS_BUCKET", "hasu-archive-assets")
R2_BUCKET = os.environ.get("R2_BUCKET", "hasu-archive-assets")
R2_ACCOUNT_ID = os.environ.get("R2_ACCOUNT_ID", "657159fc022e92ebe71bbdd3cb483b8c")
# the only served folder still uploaded to GCS (#755). MIRROR_PREFIXES (with GCS_BUCKET) makes a run a one-off copy from
# elsewhere, as for the docs media's move (#962); such a run never deletes, since R2 may hold files the source lacks
# (`upload_docs_media.sh` writes docs/media/ to R2 only).
PREFIXES = tuple(p for p in os.environ.get("MIRROR_PREFIXES", "campus-web/").split(",") if p)
COPY_ONLY = PREFIXES != ("campus-web/",) or GCS_BUCKET != "hasu-archive-assets"
HEADERS = ("ContentType", "ContentEncoding", "CacheControl", "ContentDisposition", "ContentLanguage")
BIG = 64 << 20  # files above this are copied two at a time at most (held in memory while uploaded)
# written last in a run: pointers other files are found through (the campus walk's build id), so a page never reads one
# that names files not copied yet
LAST = ("current.json",)


@dataclass
class Obj:
    key: str
    size: int
    md5: str  # hex, "" when GCS has none
    crc32c: str
    headers: dict


def gcs_objects(client, prefixes: list[str], dirs: list[str]) -> dict[str, Obj]:
    bucket = client.bucket(GCS_BUCKET)
    out: dict[str, Obj] = {}
    scopes = [(d.rstrip("/") + "/", "/") for d in dirs] if dirs else [(p, None) for p in prefixes]
    for prefix, delimiter in scopes:
        for b in client.list_blobs(bucket, prefix=prefix, delimiter=delimiter):
            if b.name.endswith("/"):
                continue
            out[b.name] = Obj(
                key=b.name,
                size=b.size or 0,
                md5=base64.b64decode(b.md5_hash).hex() if b.md5_hash else "",
                crc32c=b.crc32c or "",
                headers={
                    "ContentType": b.content_type or "",
                    "ContentEncoding": b.content_encoding or "",
                    "CacheControl": b.cache_control or "",
                    "ContentDisposition": b.content_disposition or "",
                    "ContentLanguage": b.content_language or "",
                },
            )
    return out


def r2_objects(s3, prefixes: list[str], dirs: list[str]) -> dict[str, tuple[int, str]]:
    out: dict[str, tuple[int, str]] = {}
    scopes = [(d.rstrip("/") + "/", "/") for d in dirs] if dirs else [(p, None) for p in prefixes]
    pages = s3.get_paginator("list_objects_v2")
    for prefix, delimiter in scopes:
        kw = {"Bucket": R2_BUCKET, "Prefix": prefix, **({"Delimiter": delimiter} if delimiter else {})}
        for page in pages.paginate(**kw):
            for o in page.get("Contents", []):
                out[o["Key"]] = (o["Size"], o["ETag"].strip('"'))
    return out


def plan(gcs: dict[str, Obj], r2: dict[str, tuple[int, str]]) -> tuple[list[Obj], list[Obj], list[str]]:
    """(to copy, to check by metadata: no GCS MD5, to delete)"""
    copy, check = [], []
    for key, o in gcs.items():
        have = r2.get(key)
        if have is None or have[0] != o.size:
            copy.append(o)
        elif not o.md5:
            check.append(o)
        elif have[1] != o.md5:
            copy.append(o)
    delete = sorted(k for k in r2 if k not in gcs)
    return copy, check, delete


def split_pointers(objs: list[Obj]) -> tuple[list[Obj], list[Obj]]:
    """(everything else, the pointers in LAST): the pointers are copied after the rest, and only if all of it worked."""
    is_pointer = lambda o: o.key.rsplit("/", 1)[-1] in LAST  # noqa: E731
    return [o for o in objs if not is_pointer(o)], [o for o in objs if is_pointer(o)]


def stored_headers(o: Obj) -> dict:
    """The headers a copy of `o` gets on R2 (and is compared by): GCS's, with the type S3 gives an object without one."""
    return {**o.headers, "ContentType": o.headers["ContentType"] or "application/octet-stream"}


def gcs_client(project: str, workers: int):
    """A storage client whose connection pool holds a connection per worker (requests' default keeps 10)."""
    import google.auth
    import requests.adapters
    from google.auth.transport.requests import AuthorizedSession
    from google.cloud import storage

    creds, _ = google.auth.default(scopes=["https://www.googleapis.com/auth/devstorage.read_only"])
    session = AuthorizedSession(creds)
    session.mount("https://", requests.adapters.HTTPAdapter(pool_connections=4, pool_maxsize=workers))
    return storage.Client(project=project, credentials=creds, _http=session)


def r2_client():
    import boto3
    from botocore.config import Config

    def cred(env: str, name: str) -> str:
        v = os.environ.get(env, "").strip()
        return v or (Path.home() / ".config" / "hasu" / name).read_text().strip()

    return boto3.client(
        "s3",
        endpoint_url=f"https://{R2_ACCOUNT_ID}.r2.cloudflarestorage.com",
        aws_access_key_id=cred("R2_ACCESS_KEY_ID", "r2-access-key-id"),
        aws_secret_access_key=cred("R2_SECRET_ACCESS_KEY", "r2-secret-access-key"),
        region_name="auto",
        config=Config(retries={"max_attempts": 5, "mode": "adaptive"}, max_pool_connections=64),
    )


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--dirs", default="", help="comma-separated folders: only the files directly in them")
    ap.add_argument("--prefixes", default=",".join(PREFIXES), help="comma-separated top-level prefixes (without --dirs)")
    ap.add_argument("--check-headers", action="store_true", help="HEAD every R2 object and re-copy those whose headers differ")
    ap.add_argument("--max-deletes", type=int, default=2000,
                    help="a full run refuses to delete more than this many objects (a --dirs run deletes what its folders lost)")
    ap.add_argument("--workers", type=int, default=32)
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    t0 = time.time()
    dirs = [d.strip().strip("/") for d in args.dirs.split(",") if d.strip()]
    prefixes = [p.strip() for p in args.prefixes.split(",") if p.strip()]
    bad = [p for p in [*dirs, *prefixes] if not (p if p.endswith("/") else p + "/").startswith(PREFIXES)]
    if bad:
        sys.exit(f"not a mirrored prefix (PREFIXES): {', '.join(bad)}")

    gcs_api = gcs_client(os.environ.get("GCP_PROJECT", "hasu-archive"), args.workers)
    s3 = r2_client()
    # R2 first: a file that reaches both while GCS is being listed is then in the GCS list too, never taken for one GCS
    # deleted (a --dirs run from update_asset_versions.py copies files in while the hourly run lists)
    r2 = r2_objects(s3, prefixes, dirs)
    gcs = gcs_objects(gcs_api, prefixes, dirs)
    copy, check, delete = plan(gcs, r2)
    summary = {"event": "r2-sync", "scope": dirs or prefixes, "gcs": len(gcs), "r2": len(r2), "dryRun": args.dry_run}
    errors: list[str] = []
    lock = threading.Lock()

    def head(o: Obj) -> dict:
        return s3.head_object(Bucket=R2_BUCKET, Key=o.key)

    # composites (no GCS MD5): compare the crc32c stored on the last copy; --check-headers: every object's headers
    planned = {o.key for o in copy} | {o.key for o in check}
    checked = check + ([o for o in gcs.values() if o.key in r2 and o.key not in planned] if args.check_headers else [])
    if checked:
        with ThreadPoolExecutor(args.workers) as pool:
            futures = {pool.submit(head, o): o for o in checked}
            for f in as_completed(futures):
                o = futures[f]
                try:
                    h = f.result()
                except Exception as e:  # noqa: BLE001 (any failure is reported, the rest go on)
                    errors.append(f"head {o.key}: {e}")
                    continue
                want = stored_headers(o)
                stale = (not o.md5 and h.get("Metadata", {}).get("gcs-crc32c") != o.crc32c) or any(
                    (h.get(k) or "") != want[k] for k in HEADERS
                )
                if stale:
                    copy.append(o)
    summary["headersChecked"] = len(checked)

    big = threading.Semaphore(2)
    copied = {"n": 0, "bytes": 0}

    def put(o: Obj) -> None:
        sem = big if o.size > BIG else None
        if sem:
            sem.acquire()
        try:
            data = gcs_api.bucket(GCS_BUCKET).blob(o.key).download_as_bytes(raw_download=True)
            if len(data) != o.size:
                raise RuntimeError(f"read {len(data)} bytes, GCS lists {o.size} (changed mid-run?)")
            kw = {k: v for k, v in stored_headers(o).items() if v}
            if o.md5:
                kw["ContentMD5"] = base64.b64encode(bytes.fromhex(o.md5)).decode()
            s3.put_object(Bucket=R2_BUCKET, Key=o.key, Body=data, Metadata={"gcs-crc32c": o.crc32c}, **kw)
            with lock:
                copied["n"] += 1
                copied["bytes"] += len(data)
        finally:
            if sem:
                sem.release()

    if not args.dry_run and copy:
        for part in split_pointers(copy):
            with ThreadPoolExecutor(args.workers) as pool:
                futures = {pool.submit(put, o): o for o in part}
                for f in as_completed(futures):
                    try:
                        f.result()
                    except Exception as e:  # noqa: BLE001
                        errors.append(f"copy {futures[f].key}: {e}")
            if errors:  # don't publish pointers to files that failed
                break
    summary["toCopy"] = len(copy)
    summary["copied"] = copied["n"]
    summary["copiedBytes"] = copied["bytes"]

    summary["toDelete"] = len(delete)
    deleted = 0
    if COPY_ONLY:  # a one-off copy (MIRROR_PREFIXES / GCS_BUCKET): never delete
        summary["deletesSkipped"] = True
    elif errors:  # a pointer that wasn't replaced may still name files this run would delete: leave them for a run that works
        summary["deletesSkipped"] = True
    elif not dirs and len(delete) > args.max_deletes:
        errors.append(f"{len(delete)} objects to delete is over --max-deletes {args.max_deletes}: none deleted")
    elif delete and not args.dry_run:
        for i in range(0, len(delete), 1000):
            batch = delete[i : i + 1000]
            r = s3.delete_objects(Bucket=R2_BUCKET, Delete={"Objects": [{"Key": k} for k in batch], "Quiet": True})
            failed = r.get("Errors", [])
            errors += [f"delete {e['Key']}: {e.get('Message')}" for e in failed]
            deleted += len(batch) - len(failed)
    summary["deleted"] = deleted

    summary["errors"] = len(errors)
    summary["firstErrors"] = errors[:20]
    summary["seconds"] = round(time.time() - t0, 1)
    if args.dry_run:
        summary["sampleCopy"] = [o.key for o in copy[:20]]
        summary["sampleDelete"] = delete[:20]
    print(json.dumps({"severity": "ERROR" if errors else "INFO", **summary}), flush=True)
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
