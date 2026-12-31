"""Write src/assetVersions.ts: a short content hash per directory of the asset bucket.

The reader appends `?v=<hash of the file's directory>` to every bucket URL (remoteAssets.assetUrl), and
the signer (services/asset-signer) keys its signed URLs on it. So once a re-export is uploaded and
this file is regenerated, committed and deployed, browsers ask for URLs they have never cached and
get the new files at once, instead of old copies for up to 6 days (a versioned signed link stays the
same for a 6-day window, and the objects are cached for 7).

A directory's hash covers the names and MD5s (CRC32C or generation for objects without one) of the
files directly in it. JSON uploaded with --gzip-local gets a new MD5 even when unchanged (gcloud's
gzip header holds a timestamp; GLBs, stored Brotli-encoded since #196, don't), so re-uploading unchanged
files makes returning users re-download that directory: upload only what changed. Per directory, not per file: 1.5k entries instead of 50k
(a changed file also re-keys its neighbours, a cost directories with real changes pay anyway). Only the prefixes the signer serves publicly are listed, so the bundle doesn't name anything
in the private dumps.

Run after any write to the bucket (upload_assets_gcs.sh and update_store_manifest.sh run it; a direct
`gcloud storage cp` or fetch_alst.py doesn't), then commit the four src/assetVersions*.ts tables, and deploy:
    uv run scripts/update_asset_versions.py

The beta lane's folders (BETA_PREFIXES and BETA_FOLDERS: School Idol Stage, the SIFAS dances and the campus walk's
minigame HUD, reference rooms, day pieces and story set copies; docs/beta.md) go in src/assetVersionsBeta.ts, which only the beta build (and dev servers) read
(assetPaths.ts), so main's pages don't carry their 2,191+ entries (19 KB gzipped, +75%, for features main doesn't have;
#310). Every branch writes both files the same way, so a feature branch's upload can't drop the other's. A feature
that goes to main comes off those lists.

The gacha's folders (gacha/, live on the site since its first release; docs/gacha.md) go in src/assetVersionsGacha.ts,
which only its pages (gacha.html, cards.html, card/<series>.html, and on the beta collection.html) load and register
(assetPaths.ts addAssetVersions): 789 entries, 538 of them card voices' folders, would put +7.3 KB gzipped (+28%) on every
page's table. The front page's gacha button pictures (gacha/launcher) and the skill icons, which School Idol Stage draws
too (gacha/icon/skill, the one copy since 2026-12-26), stay in the shared one.

The Project SEKAI MV player's folders (pjsk/mv/, pjsk/ui/; on the site since 2026-12-27, behind the front page's stamp)
go in src/assetVersionsMv.ts the same way, registered by the MV player and its song list (src/mv/versions.ts): 2,545
entries would have nearly doubled every page's table (+96 KB before compression).

The campus walk's Unity WebGL build (campus-web/, the beta's campus-full.html) isn't in any table: each build has a folder
of its own that's never written again, and the page versions its files by the build's id, read from campus-web/current.json
(docs/asset-server.md, "The campus walk's web build").

Before writing the tables it brings the R2 mirror up to date for the folders whose versions changed (the Cloud Run job
hasu-r2-sync, services/r2-sync/sync.py, #753), and stops if that fails: pages that get a new version from R2 before R2
has the new file would be served the old one under the new URL, and Cloudflare would keep it for 7 days. HASU_R2_SYNC=off
skips it (the tables are then written without R2 being checked).
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import subprocess
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "src" / "assetVersions.ts"
OUT_BETA = ROOT / "src" / "assetVersionsBeta.ts"
OUT_GACHA = ROOT / "src" / "assetVersionsGacha.ts"
OUT_MV = ROOT / "src" / "assetVersionsMv.ts"
BUCKET = os.environ.get("HASU_ASSET_BUCKET", "gs://hasu-archive-assets").rstrip("/")
# the signer's public prefixes (services/asset-signer DEFAULT_PREFIXES)
PREFIXES = ("3d", "assets", "bgm", "live", "pjsk", "sound", "story")
# the beta lane's (#310), versioned in OUT_BETA: whole prefixes, and folders under the public ones (a feature that goes to
# main comes off these)
BETA_PREFIXES: tuple[str, ...] = ()
# the gacha's own table (OUT_GACHA): every gacha/ folder but those the shared table keeps (the front page's)
GACHA_PREFIX = "gacha"
GACHA_SHARED = ("gacha/launcher", "gacha/icon/skill")
BETA_FOLDERS = ("live/idol-stage/", "live/sifas-", "live/campus-hud/", "live/campus-mirror/", "live/campus-day/", "3d/ppadv-campus/")
# the MV player's own table (OUT_MV)
MV_FOLDERS = ("pjsk/mv/", "pjsk/ui/")


def is_beta(d: str) -> bool:
    return d.split("/", 1)[0] in BETA_PREFIXES or f"{d}/".startswith(BETA_FOLDERS)


def module(name: str, versions: dict[str, str], about: str) -> str:
    return "\n".join([
        "// Generated by scripts/update_asset_versions.py from the asset bucket: do not edit.",
        f"// {about}",
        f"export const {name}: Record<string, string> = {{",
        *(f"  {json.dumps(d, ensure_ascii=False)}: {json.dumps(v)}," for d, v in sorted(versions.items())),
        "};",
        "",
    ])


def listing(prefixes: tuple[str, ...], must: bool) -> str:
    r = subprocess.run(
        ["gcloud", "storage", "objects", "list", *(f"{BUCKET}/{p}/**" for p in prefixes),
         "--format=value(name,md5_hash,crc32c_hash,generation)"],
        capture_output=True, text=True,
    )
    # (the beta prefixes may be empty, or absent from another bucket: gcloud then fails with "matched no objects")
    if r.returncode and (must or "matched no objects" not in r.stderr):
        sys.exit(f"gcloud storage objects list failed: {r.stderr.strip()[-500:]}")
    return r.stdout


def parse(out: str) -> list[tuple[str, str]]:
    objects = []
    for line in out.splitlines():
        name, md5, crc, gen = (line.split("\t") + ["", "", "", ""])[:4]
        if not name or name.endswith("/"):
            continue
        objects.append((name, md5 or crc or gen))
    return objects


def list_bucket() -> list[tuple[str, str]]:
    return parse(listing(PREFIXES + (GACHA_PREFIX,), True) + (listing(BETA_PREFIXES, False) if BETA_PREFIXES else ""))


def fingerprint(files: list[str]) -> str:
    return hashlib.sha1("\n".join(sorted(files)).encode()).hexdigest()[:8]


def current_versions() -> dict[str, str]:
    """The folders and versions the checked-out tables hold now."""
    out: dict[str, str] = {}
    for path in (OUT, OUT_BETA, OUT_GACHA, OUT_MV):
        if path.exists():
            for k, v in re.findall(r'^\s*("(?:[^"\\]|\\.)*"): ("[0-9a-f]+"),$', path.read_text(), re.M):
                out[json.loads(k)] = json.loads(v)
    return out


R2_SYNC_JOB = ("hasu-r2-sync", "hasu-archive", "us-central1")  # services/r2-sync/deploy.sh
R2_SYNC_ARGS_MAX = 3000  # past this many characters of folder names, the job runs over everything instead


def sync_r2(changed: list[str]) -> None:
    """Run hasu-r2-sync over `changed` folders and wait; exit if it fails (see the module docstring)."""
    if not changed or os.environ.get("HASU_R2_SYNC", "").lower() == "off" or BUCKET != "gs://hasu-archive-assets":
        return
    job, project, region = R2_SYNC_JOB
    dirs = ",".join(sorted(changed))
    # "^|^": a list separator other than the comma, so the folder list stays one argument
    args = [f"--args=^|^--dirs={dirs}"] if len(dirs) <= R2_SYNC_ARGS_MAX else []
    print(f"syncing R2 for {len(changed)} changed folders{'' if args else ' (all of it: too many to list)'} ...", flush=True)
    r = subprocess.run(["gcloud", "run", "jobs", "execute", job, f"--project={project}", f"--region={region}", "--wait", *args])
    if r.returncode:
        sys.exit(f"the R2 sync failed, so the tables weren't written (its log: gcloud logging read "
                 f"'resource.type=\"cloud_run_job\" resource.labels.job_name=\"{job}\"' --project={project} --limit=5). "
                 "Fix it and re-run. HASU_R2_SYNC=off writes them without syncing: then run the job over these folders "
                 "yourself before the deploy, or R2 serves the old files under the new versions.")


def main() -> None:
    objects = list_bucket()
    if not objects:
        sys.exit(f"no objects listed under {BUCKET}")
    by_dir: dict[str, list[str]] = defaultdict(list)
    for name, fp in objects:
        d, _, base = name.rpartition("/")
        by_dir[d].append(f"{base}\t{fp}")
    versions = {d: fingerprint(files) for d, files in by_dir.items()}
    before = current_versions()
    # new or changed folders, and emptied ones (their files are deleted from R2 too)
    sync_r2([d for d, v in versions.items() if before.get(d) != v] + [d for d in before if d not in versions])
    main_v: dict[str, str] = {}
    beta_v: dict[str, str] = {}
    gacha_v: dict[str, str] = {}
    mv_v: dict[str, str] = {}
    for d, v in versions.items():
        top = d.split("/", 1)[0]
        if top == GACHA_PREFIX and d not in GACHA_SHARED:
            gacha_v[d] = v
        elif f"{d}/".startswith(MV_FOLDERS):
            mv_v[d] = v
        else:
            (beta_v if is_beta(d) else main_v)[d] = v
    OUT.write_text(module("ASSET_VERSIONS", main_v, "A content hash per bucket directory, appended to asset URLs as ?v= (remoteAssets.ts)."))
    OUT_BETA.write_text(module("BETA_ASSET_VERSIONS", beta_v, "The beta lane's folders, read only by the beta build (assetPaths.ts; #310)."))
    OUT_GACHA.write_text(module("GACHA_ASSET_VERSIONS", gacha_v, "The gacha's folders, registered by its pages only (assetPaths.ts addAssetVersions)."))
    OUT_MV.write_text(module("MV_ASSET_VERSIONS", mv_v, "The MV player's folders, registered by it and its song list only (src/mv/versions.ts)."))
    print(f"{len(objects)} objects in {len(versions)} directories -> {OUT.relative_to(ROOT)} ({len(main_v)}), "
          f"{OUT_BETA.relative_to(ROOT)} ({len(beta_v)}, the beta build's), {OUT_GACHA.relative_to(ROOT)} ({len(gacha_v)}, the gacha's pages'), "
          f"{OUT_MV.relative_to(ROOT)} ({len(mv_v)}, the MV player's)")


if __name__ == "__main__":
    main()
