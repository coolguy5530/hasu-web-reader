#!/usr/bin/env python3
"""Fetch Project Sekai (EN) asset bundles from the game's own CDN, for the PJSK cast swap.

The storage.sekai.best mirror only serves pre-extracted textures/JSON (no meshes, skins or
Avatars), so 3D models have to come from the official CDN as raw bundles:

  handshake  https://game-version.sekai-en.com/{appVersion}/{appHash}
             -> {profile, assetbundleHostHash} (msgpack under AES, EN keyset)
  bundle     https://n-{profile}-{hostHash}-assetbundle.sekai-en.com/{assetVersion}/{assetHash}/android/{bundleName}

The current (appVersion, appHash, assetVersion, assetHash) come from Sekai-World's
sekai-master-db-en-diff versions.json. The CDN's bundle index
(…-assetbundle-info.sekai-en.com) answers 403 without a logged-in game session, and we don't
register guest accounts, so bundle names come from the storage.sekai.best mirror's folder listing
(`ls`) and dependencies from each bundle's own AssetBundle object. Bundles are stored de-obfuscated (sssekai's decrypt_iter), so UnityPy.load opens
them directly.

JP (`--region jp`, for songs not yet on EN: 18 MVs on 2026-12-16): the same flow on the JP hosts with the JP keyset,
plus a signature cookie the bundle host wants first (as sssekai's AbCache does):

  handshake  https://game-version.sekai.colorfulpalette.org/{appVersion}/{appHash}
  signature  POST https://issue.sekai.colorfulpalette.org/api/signature -> Set-Cookie, sent with the bundle requests
  bundle     https://{profile}-{hostHash}-assetbundle.sekai.colorfulpalette.org/{assetVersion}/{assetHash}/android/{name}

with (appVersion, appHash, assetVersion, assetHash) from Sekai-World's sekai-master-db-diff versions.json, and the
`master` tables from that JP mirror.

Usage (uv group `pjsk`):
  uv run --group pjsk python -I scripts/pjsk_fetch.py ls live_pv/model/
  uv run --group pjsk python -I scripts/pjsk_fetch.py master --out data-inspect/pjsk costume3dModels character3ds
  uv run --group pjsk python -I scripts/pjsk_fetch.py get    --out data-inspect/pjsk <bundle name> ...
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from io import BytesIO
from pathlib import Path

import msgpack
import requests
from sssekai.crypto.APIManager import SEKAI_APIMANAGER_KEYSETS, decrypt
from sssekai.crypto.AssetBundle import decrypt_iter

GAME_VERSION_EN = "https://game-version.sekai-en.com"
GAME_VERSION_JP = "https://game-version.sekai.colorfulpalette.org"
ISSUE_JP = "https://issue.sekai.colorfulpalette.org"
MIRROR = "https://storage.sekai.best"
BROWSER_UA = "Mozilla/5.0 Chrome/158"  # Cloudflare 403s python's default User-Agent
MASTER_EN = "https://sekai-world.github.io/sekai-master-db-en-diff"
MASTER_JP = "https://sekai-world.github.io/sekai-master-db-diff"
MASTER = {"en": MASTER_EN, "jp": MASTER_JP}
UNITY_VERSION = "2022.3.52f1"

session = requests.Session()


def client_headers(app_version: str, app_hash: str) -> dict[str, str]:
    return {
        "Accept": "application/octet-stream",
        "Content-Type": "application/octet-stream",
        "User-Agent": f"UnityPlayer/{UNITY_VERSION}",
        "X-Platform": "Android",
        "X-DeviceModel": "sssekai",
        "X-OperatingSystem": "Android",
        "X-Unity-Version": UNITY_VERSION,
        "X-App-Version": app_version,
        "X-App-Hash": app_hash,
    }


def unpack(resp: requests.Response, region: str = "en") -> dict:
    resp.raise_for_status()
    return msgpack.unpackb(decrypt(resp.content, SEKAI_APIMANAGER_KEYSETS[region]), strict_map_key=False)


def latest_versions(region: str = "en") -> dict:
    """{appVersion, appHash, assetVersion, assetHash, ...} of the current release in a region."""
    resp = session.get(f"{MASTER[region]}/versions.json", timeout=30)
    resp.raise_for_status()
    return resp.json()


class Cdn:
    def __init__(self, asset_version: str | None = None, asset_hash: str | None = None, region: str = "en"):
        v = latest_versions(region)
        # its own session: the two regions' clients send different headers and cookies
        self.session = requests.Session()
        self.session.headers.update(client_headers(v["appVersion"], v["appHash"]))
        game_version = GAME_VERSION_JP if region == "jp" else GAME_VERSION_EN
        gv = unpack(self.session.get(f"{game_version}/{v['appVersion']}/{v['appHash']}", timeout=45), region)
        self.profile, self.host_hash = gv["profile"], gv["assetbundleHostHash"]
        if not asset_version or not asset_hash:
            asset_version, asset_hash = v["assetVersion"], v["assetHash"]
        self.asset_version, self.asset_hash = asset_version, asset_hash
        if region == "jp":
            # the bundle host wants the issue server's signature cookie first (sssekai AbCache.update_signatures)
            resp = self.session.post(f"{ISSUE_JP}/api/signature", timeout=45, headers={"Cookie": ""})
            resp.raise_for_status()
            self.session.headers["Cookie"] = resp.headers.get("Set-Cookie", "")
            host = f"https://{self.profile}-{self.host_hash}-assetbundle.sekai.colorfulpalette.org"
        else:
            host = f"https://n-{self.profile}-{self.host_hash}-assetbundle.sekai-en.com"
        self.base = f"{host}/{asset_version}/{asset_hash}/android"

    def bundle(self, name: str) -> bytes:
        resp = self.session.get(f"{self.base}/{name}", timeout=180)
        resp.raise_for_status()
        src = BytesIO(resp.content)
        return b"".join(decrypt_iter(lambda n: src.read(n)))


def bundle_dependencies(blob: bytes) -> list[str]:
    """Bundle names this bundle depends on, from its own AssetBundle object."""
    import UnityPy

    UnityPy.config.FALLBACK_UNITY_VERSION = UNITY_VERSION  # PJSK strips the version from headers
    env = UnityPy.load(blob)
    for obj in env.objects:
        if obj.type.name == "AssetBundle":
            return list(obj.read_typetree().get("m_Dependencies") or [])
    return []


def mirror_ls(bucket: str, prefix: str) -> tuple[list[str], list[str]]:
    """Folders and files under prefix on the storage.sekai.best mirror (S3 ListObjectsV2).
    The mirror's folder names are the bundle names, so this finds bundles without the CDN's
    index (which needs a logged-in game session)."""
    folders: list[str] = []
    keys: list[str] = []
    token = None
    while True:
        params = {"list-type": "2", "delimiter": "/", "prefix": prefix}
        if token:
            params["continuation-token"] = token
        resp = requests.get(f"{MIRROR}/{bucket}", params=params, timeout=60, headers={"User-Agent": BROWSER_UA})
        resp.raise_for_status()
        t = resp.text
        folders += [f for f in re.findall(r"<Prefix>([^<]*)</Prefix>", t) if f != prefix]
        keys += re.findall(r"<Key>([^<]*)</Key>", t)
        m = re.search(r"<NextContinuationToken>([^<]*)</NextContinuationToken>", t)
        if not m:
            return folders, keys
        token = m.group(1)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("command", choices=["ls", "master", "get"])
    ap.add_argument("args", nargs="*", help="ls: mirror prefixes; master: table names; get: bundle names")
    ap.add_argument("--out", type=Path, default=Path("data-inspect/pjsk"))
    ap.add_argument("--bucket", default="sekai-jp-assets",
                    help="ls: mirror bucket (the EN bucket has no live_pv/)")
    ap.add_argument("--asset-version", help="default: latest in sekai-master-db-en-diff versions.json")
    ap.add_argument("--asset-hash")
    ap.add_argument("--no-deps", action="store_true", help="get: skip the dependency closure")
    ap.add_argument("--recheck-jp", action="store_true",
                    help="get: a bundle held from the JP CDN is asked of EN again, and replaced (and unmarked) once EN serves it")
    ap.add_argument("--region", choices=["auto", "en", "jp"], default="auto",
                    help="get: auto (default) asks the EN CDN and the JP one for what EN refuses (403: songs not yet on EN); "
                         "master: auto adds the JP tables' rows the EN ones lack")
    a = ap.parse_intermixed_args()
    args: list[str] = []
    for arg in a.args:  # "@file" = one argument per line
        args += Path(arg[1:]).read_text().split() if arg.startswith("@") else [arg]
    a.args = args

    if a.command == "ls":
        for prefix in a.args:
            folders, keys = mirror_ls(a.bucket, prefix)
            for f in folders:
                print(f)
            for k in keys:
                print(k)
        return

    a.out.mkdir(parents=True, exist_ok=True)
    if a.command == "master":
        dest = a.out / "master"
        dest.mkdir(exist_ok=True)
        # EN's names and captions; with auto, the JP rows EN doesn't have: a song's rows for songs not yet on EN, other
        # tables' rows by id; a JP vocal's caption in English by its type (EN's most common caption for that type)
        for table in a.args:
            regions = ["en", "jp"] if a.region == "auto" else [a.region]
            rows: list = []
            for region in regions:
                resp = session.get(f"{MASTER[region]}/{table}.json", timeout=60)
                resp.raise_for_status()
                got = resp.json()
                if not rows:
                    rows = got
                    continue
                if got and isinstance(got[0], dict) and "musicId" in got[0]:
                    # a song's rows (vocals, tags, dancers): only for songs EN doesn't have (the servers number their
                    # rows apart, and EN songs keep EN's own rows)
                    en_songs = {r["id"] for r in session.get(f"{MASTER_EN}/musics.json", timeout=60).json()}
                    extra = [r for r in got if r.get("musicId") not in en_songs]
                else:
                    have = {r.get("id") for r in rows if isinstance(r, dict)}
                    extra = [r for r in got if isinstance(r, dict) and r.get("id") not in have]
                if table == "musicVocals":
                    by_type: dict = {}
                    for r in rows:
                        by_type.setdefault(r.get("musicVocalType"), []).append(r.get("caption"))
                    caption = {k: max(set(v), key=v.count) for k, v in by_type.items()}
                    for r in extra:
                        r["caption"] = caption.get(r.get("musicVocalType"), r.get("caption"))
                for r in extra:
                    r["masterRegion"] = region
                rows = rows + extra
                print(f"  {table}: {len(extra)} rows from the {region.upper()} tables")
            (dest / f"{table}.json").write_text(json.dumps(rows, ensure_ascii=False))
            print(f"{table}: {len(rows)} rows")
        return

    cdn = Cdn(a.asset_version, a.asset_hash, "jp" if a.region == "jp" else "en")
    print(f"asset version {cdn.asset_version}")
    jp: Cdn | None = cdn if a.region == "jp" else None
    # the bundles held from the JP CDN (songs not yet on EN): bundles/.jp-sourced.json, so a later run can tell when EN
    # has them (--recheck-jp, pjsk_mv_ingest.py re-exports those MVs from EN's)
    registry_path = a.out / "bundles" / ".jp-sourced.json"
    jp_sourced: set[str] = set(json.loads(registry_path.read_text())) if registry_path.exists() else set()
    marked: set[str] = set()  # this run's changes, merged into the file as it is then (save_registry)
    unmarked: set[str] = set()

    def mark(name: str, jp_only: bool) -> None:
        (marked if jp_only else unmarked).add(name)
        (unmarked if jp_only else marked).discard(name)
        (jp_sourced.add if jp_only else jp_sourced.discard)(name)

    todo = [n.rstrip("/") for n in a.args]  # mirror folder names (trailing "/") work as bundle names
    seen: set[str] = set()
    try:
        while todo:
            name = todo.pop(0)
            if name in seen:
                continue
            seen.add(name)
            dest = a.out / "bundles" / name
            if dest.exists() and a.recheck_jp and name in jp_sourced and a.region != "jp":
                try:
                    blob = cdn.bundle(name)
                    dest.write_bytes(blob)
                    mark(name, False)
                    print(f"  {name}: now on EN, replaced  {len(blob) / 1e6:.2f} MB")
                except requests.RequestException:
                    blob = dest.read_bytes()  # still JP only (or EN didn't answer: asked again next time)
            elif dest.exists():
                blob = dest.read_bytes()
            else:
                try:
                    blob = cdn.bundle(name)
                    if a.region != "jp":
                        mark(name, False)  # from EN: a stale mark (the file deleted and fetched again) goes
                except requests.HTTPError as e:
                    if a.region != "auto" or e.response.status_code != 403:
                        print(f"  {name}: {e.response.status_code}")
                        continue
                    # not on EN (yet): the JP CDN's
                    try:
                        jp = jp or Cdn(region="jp")
                        blob = jp.bundle(name)
                        mark(name, True)
                        print(f"  {name}: from the JP CDN ({jp.asset_version})")
                    except requests.HTTPError as e2:
                        print(f"  {name}: {e.response.status_code} (EN), {e2.response.status_code} (JP)")
                        continue
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(blob)
                if a.region == "jp":
                    mark(name, True)
                print(f"  {name}  {len(blob) / 1e6:.2f} MB")
            if not a.no_deps:
                todo += bundle_dependencies(blob)
    finally:
        # even when the run fails part-way: a JP bundle left unmarked would never be asked of EN again
        save_registry(registry_path, marked, unmarked)


def save_registry(path: Path, marked: set[str], unmarked: set[str]) -> None:
    """This run's marks merged into the registry as it is now (another fetch on the shared store may have changed it
    since it was read), under a lock, written whole (a temporary file renamed over it)."""
    import fcntl
    import os

    if not marked and not unmarked and path.exists():
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path.with_name(path.name + ".lock"), "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        now = set(json.loads(path.read_text())) if path.exists() else set()
        tmp = path.with_name(path.name + ".tmp")
        tmp.write_text(json.dumps(sorted((now | marked) - unmarked), indent=0))
        os.replace(tmp, path)

if __name__ == "__main__":
    main()
