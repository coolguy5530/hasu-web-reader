"""Write src/assetVersions.ts: a short content hash per directory of the R2 bucket (scripts/r2.py).

The reader appends `?v=<hash of the file's directory>` to every asset URL (remoteAssets.assetUrl), and R2's domain
caches each URL with its `v`. So once a re-export is uploaded and this file is regenerated, committed and deployed,
browsers ask for URLs they have never cached and get the new files at once, instead of old copies for up to 7 days.

A directory's hash covers the names and MD5s of the files directly in it: R2's ETags (the MD5 of a single-part upload,
the only kind upload_assets.py makes), written in base64 as GCS listed them until #755 (2026-12-31), so the move to R2
changed no version. upload_assets.py stores every file deterministically, so re-uploading an unchanged file keeps its MD5
(older JSON was gzipped by gcloud with a timestamp: its first re-upload bumps its folder once). Per directory, not per
file: 1.5k entries instead of 50k (a changed file also re-keys its neighbours, a cost directories with real changes pay
anyway). Only the prefixes the signer serves are listed.

Run after any write to the bucket (upload_assets.py and update_store_manifest.sh run it; scripts/r2.py and fetch_alst.py
don't), then commit the four src/assetVersions*.ts tables, and deploy:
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

The two shared tables also list, per costume or story prop folder, the ASTC GLBs it doesn't have (`MISSING_ASTC_GLBS`,
`BETA_MISSING_ASTC_GLBS`; #1026): of `<id>_astc.glb`, `_astc_lo.glb` and `_astc_lo256.glb`, which the loaders try in turn
(src/engine/deferredMip0.ts loGlbUrls). export_astc_split.py writes no split for a model with nothing to defer (textures
of one level, or none: 85 props on 2026-12-31) and no 256 px pair where every texture is 256 px or less (18 more), and
export_astc.py no ASTC version for the 6 props why_not_astc keeps plain; without the list each of those costs a 404 round
trip before the model loads (about 0.3 s, measured on R2 2026-12-31). The loaders skip what's listed (assetPaths.ts
notInBucket).

The campus walk's Unity WebGL build (campus-web/, the beta's campus-full.html) isn't in any table: each build has a folder
of its own that's never written again, and the page versions its files by the build's id, read from campus-web/current.json
(docs/asset-server.md, "The campus walk's web build").
"""

from __future__ import annotations

import hashlib
import json
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import r2  # noqa: E402

OUT = ROOT / "src" / "assetVersions.ts"
OUT_BETA = ROOT / "src" / "assetVersionsBeta.ts"
OUT_GACHA = ROOT / "src" / "assetVersionsGacha.ts"
OUT_MV = ROOT / "src" / "assetVersionsMv.ts"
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
# the folders of models the loaders try ASTC GLBs for (`3d/<kind>/<id>/<id>.glb`), and those GLBs in the order they try them
ASTC_FOLDERS = ("3d/costume/", "3d/ppadv/", "3d/ppadv-campus/")
ASTC_GLBS = ("_astc_lo.glb", "_astc_lo256.glb", "_astc.glb")


def is_beta(d: str) -> bool:
    return d.split("/", 1)[0] in BETA_PREFIXES or f"{d}/".startswith(BETA_FOLDERS)


def module(name: str, versions: dict[str, str], about: str, missing: tuple[str, dict[str, list[str]]] | None = None) -> str:
    lines = [
        "// Generated by scripts/update_asset_versions.py from the asset bucket: do not edit.",
        f"// {about}",
        f"export const {name}: Record<string, string> = {{",
        *(f"  {json.dumps(d, ensure_ascii=False)}: {json.dumps(v)}," for d, v in sorted(versions.items())),
        "};",
    ]
    if missing:
        lines += [
            "// The ASTC GLBs a costume or story prop folder doesn't have, which the loaders skip (assetPaths.ts notInBucket).",
            f"export const {missing[0]}: Record<string, string[]> = {{",
            *(f"  {json.dumps(d, ensure_ascii=False)}: {json.dumps(m)}," for d, m in sorted(missing[1].items())),
            "};",
        ]
    return "\n".join(lines + [""])


def missing_astc(by_dir: dict[str, list[str]]) -> dict[str, list[str]]:
    """Per model folder under ASTC_FOLDERS (one with `<id>.glb` or `<id>_astc.glb`), the ASTC_GLBS it lacks, where any."""
    out = {}
    for d, files in by_dir.items():
        if not f"{d}/".startswith(ASTC_FOLDERS):
            continue
        cid = d.rsplit("/", 1)[1]
        names = {f.split("\t", 1)[0] for f in files}
        if f"{cid}.glb" not in names and f"{cid}_astc.glb" not in names:
            continue
        if lacks := [s for s in ASTC_GLBS if f"{cid}{s}" not in names]:
            out[d] = lacks
    return out


def list_bucket() -> list[tuple[str, str]]:
    """(name, fingerprint) of every object under the listed prefixes: its MD5 in base64 (the ETag for a multipart upload,
    which none of ours is)."""
    return [(o.key, o.md5_b64 or o.etag) for p in PREFIXES + (GACHA_PREFIX,) + BETA_PREFIXES for o in r2.list_objects(p + "/")]


def fingerprint(files: list[str]) -> str:
    return hashlib.sha1("\n".join(sorted(files)).encode()).hexdigest()[:8]


def main() -> None:
    objects = list_bucket()
    if not objects:
        sys.exit(f"no objects listed in the R2 bucket {r2.BUCKET}")
    by_dir: dict[str, list[str]] = defaultdict(list)
    for name, fp in objects:
        d, _, base = name.rpartition("/")
        by_dir[d].append(f"{base}\t{fp}")
    versions = {d: fingerprint(files) for d, files in by_dir.items()}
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
    missing = missing_astc(by_dir)
    main_m = {d: m for d, m in missing.items() if d in main_v}
    beta_m = {d: m for d, m in missing.items() if d in beta_v}
    OUT.write_text(module("ASSET_VERSIONS", main_v, "A content hash per bucket directory, appended to asset URLs as ?v= (remoteAssets.ts).",
                          ("MISSING_ASTC_GLBS", main_m)))
    OUT_BETA.write_text(module("BETA_ASSET_VERSIONS", beta_v, "The beta lane's folders, read only by the beta build (assetPaths.ts; #310).",
                               ("BETA_MISSING_ASTC_GLBS", beta_m)))
    OUT_GACHA.write_text(module("GACHA_ASSET_VERSIONS", gacha_v, "The gacha's folders, registered by its pages only (assetPaths.ts addAssetVersions)."))
    OUT_MV.write_text(module("MV_ASSET_VERSIONS", mv_v, "The MV player's folders, registered by it and its song list only (src/mv/versions.ts)."))
    print(f"{len(objects)} objects in {len(versions)} directories -> {OUT.relative_to(ROOT)} ({len(main_v)}), "
          f"{OUT_BETA.relative_to(ROOT)} ({len(beta_v)}, the beta build's), {OUT_GACHA.relative_to(ROOT)} ({len(gacha_v)}, the gacha's pages'), "
          f"{OUT_MV.relative_to(ROOT)} ({len(mv_v)}, the MV player's); {len(missing)} model folders missing ASTC GLBs")


if __name__ == "__main__":
    main()
