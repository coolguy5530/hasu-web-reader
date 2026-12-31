#!/usr/bin/env python3
"""The daily Project SEKAI MV ingest (docs/pjsk-mv.md, "Ingesting new MVs"): new MVs arrive with no one touching them.

Each run:
  1. the master data, EN with the JP rows for songs EN lacks (pjsk_fetch.py master)
  2. the MVs the JP mirror lists (live_pv/mv_data/) that the local store doesn't have yet, plus earlier failures
     (state: ~/Library/Application Support/hasu-web-reader/mv-ingest.json); and the MVs exported from the JP CDN's
     bundles that EN now serves (pjsk_fetch.py's bundles/.jp-sourced.json, re-asked with --recheck-jp): their bundles
     are swapped for EN's and they go through every step again (the EN release can differ; their titles become EN's)
  3. for each: its bundles (EN, else the JP CDN), the Unity bake and export (pjsk_mv_export.py), packaging, the stage,
     effects, post effects, props and penlights (export_pjsk_mv_{stage,effects,post,items,penlight}.py), its jacket
  4. a check: every clip, camera, vocal and stage file mv.json names is there; an MV that fails is left out and retried
     next run
  5. the MV list (build_pjsk_mv_index.py -> pjsk/mv/index.json, which the front page and the player read from the bucket)
  6. with --publish: uploads the new MVs, their jackets and the list (upload_assets.py; the list with no-cache), so
     the site shows them without a deploy. Without it, everything stops before the bucket.
  7. when MVs were uploaded and that changed the asset version tables (src/assetVersions*.ts; the MVs' are src/assetVersionsMv.ts): a pull
     request to main with them (branch ingest/mv-versions, updated by later runs while it's open), so a re-exported MV's
     files aren't served from caches under its old version (CLAUDE.md, "After writing to the bucket"). A person merges it.

Logs to ~/Library/Logs/hasu-web-reader/mv-ingest-<date>.log and says how it went in a macOS notification. One run at a
time (a lock file). Meant for launchd (scripts/launchd/com.hasu-web-reader.mv-ingest.plist), from a checkout on
up-to-date code: it updates its own worktree to --ref first.

  uv run --group pjsk --with pygltflib --with lz4 --with numpy python -I scripts/pjsk_mv_ingest.py [--publish] [--limit N]
"""
from __future__ import annotations

import argparse
import datetime as dt
import fcntl
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MAIN = Path.home() / "github" / "hasu-web-reader"
STORE = MAIN / "public" / "assets"
BUNDLES = MAIN / "data-inspect" / "pjsk" / "bundles"
MASTER = MAIN / "data-inspect" / "pjsk" / "master"
EXPORT = MAIN / ".inspect-tmp" / "pjsk-mv" / "export"
UNITY = MAIN / ".inspect-tmp" / "unity-2022.3.62f2" / "2022.3.62f2" / "Unity.app" / "Contents" / "MacOS" / "Unity"
PROJECT = MAIN / ".inspect-tmp" / "pjsk-mv" / "unity-mv-bake"
VGMSTREAM = MAIN / ".inspect-tmp" / "tools" / "vgmstream-wasm" / "vgmstream-cli.js"
SUPPORT = Path.home() / "Library" / "Application Support" / "hasu-web-reader"
LOGS = Path.home() / "Library" / "Logs" / "hasu-web-reader"
TABLES = ["musics", "musicVocals", "musicTags", "musicDanceMembers", "gameCharacters", "gameCharacterUnits",
          "outsideCharacters", "unitProfiles", "another3dmvCutIns"]
PY = [sys.executable, "-I"]
# the generated asset version tables (scripts/update_asset_versions.py, which upload_assets.py runs)
VERSION_TABLES = ["src/assetVersions.ts", "src/assetVersionsBeta.ts", "src/assetVersionsGacha.ts", "src/assetVersionsMv.ts"]
VERSIONS_BRANCH = "ingest/mv-versions"

log_file = None


def log(msg: str) -> None:
    line = f"{dt.datetime.now():%H:%M:%S} {msg}"
    print(line, flush=True)
    if log_file:
        log_file.write(line + "\n")
        log_file.flush()


def run(cmd: list[str], what: str, timeout: float | None = None) -> bool:
    """Run a step from the repo root; its output goes to the log. False (and logged) when it fails or outlasts `timeout`."""
    log(f"$ {what}")
    try:
        r = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, timeout=timeout)
    except subprocess.TimeoutExpired:
        log(f"  timed out after {timeout:.0f} s: {what}")
        return False
    out = "\n".join(l for l in (r.stdout + r.stderr).splitlines() if "Warning" not in l and "version_str" not in l)
    if log_file and out.strip():
        log_file.write(out.strip()[-4000:] + "\n")
    if r.returncode != 0:
        log(f"  failed ({r.returncode}): {what}")
    return r.returncode == 0


def notify(title: str, text: str) -> None:
    subprocess.run(["osascript", "-e", f'display notification "{text}" with title "{title}"'], capture_output=True)


def tracked(paths: list[str]) -> list[str]:
    r = subprocess.run(["git", "ls-files", "--", *paths], cwd=ROOT, capture_output=True, text=True)
    return r.stdout.split()


def propose_versions(done: list[str], reissued: list[str]) -> str | None:
    """Step 7: the version tables the upload regenerated, as a pull request to main (one open at a time, on
    VERSIONS_BRANCH, force-pushed by later runs). Its URL, or None when nothing changed or it failed (logged)."""
    changed = subprocess.run(["git", "status", "--porcelain", "--", *VERSION_TABLES], cwd=ROOT, capture_output=True,
                             text=True).stdout.strip()
    if not changed:
        return None
    mvs = " ".join(done)
    title = f"Asset versions after the MV ingest ({dt.date.today()}: {mvs})"
    # (committed on the detached HEAD: the worktree stays off any branch, and the next run's checkout finds it clean.
    # Unsigned: the repo's commits are signed with a key that may not be in the agent at 04:30, and a commit waiting for
    # its passphrase would hold the lock for good. Timeouts for the same reason; GitHub signs the squash.)
    if not (run(["git", "add", "--", *VERSION_TABLES], "stage the version tables", 60)
            and run(["git", "-c", "commit.gpgsign=false", "commit", "-q", "-m", title], "commit the version tables", 60)
            and run(["git", "push", "-q", "-f", "origin", f"HEAD:refs/heads/{VERSIONS_BRANCH}"], f"push {VERSIONS_BRANCH}", 300)):
        return None
    try:
        r = subprocess.run(["gh", "pr", "list", "--head", VERSIONS_BRANCH, "--state", "open", "--json", "url", "--jq", ".[0].url"],
                           cwd=ROOT, capture_output=True, text=True, timeout=120)
    except subprocess.TimeoutExpired:
        log("  failed: gh pr list timed out")
        return None
    if r.returncode == 0 and r.stdout.strip():
        log(f"  updated {r.stdout.strip()}")
        return r.stdout.strip()
    body = (f"The daily MV ingest (`scripts/pjsk_mv_ingest.py`) uploaded {mvs}"
            + (f" ({' '.join(reissued)} re-exported from EN's bundles over their JP export)" if reissued else "")
            + " and regenerated the asset version tables. Merge so the site asks for the new files under new versions "
            "(CLAUDE.md, \"After writing to the bucket\"); later runs update this PR while it's open.\n\n"
            "Generated by the ingest: no code changes.")
    try:
        r = subprocess.run(["gh", "pr", "create", "--base", "main", "--head", VERSIONS_BRANCH, "--title", title, "--body", body],
                           cwd=ROOT, capture_output=True, text=True, timeout=120)
    except subprocess.TimeoutExpired:
        log("  failed: gh pr create timed out")
        return None
    if r.returncode != 0:
        log(f"  failed: gh pr create: {(r.stdout + r.stderr).strip()[-500:]}")
        return None
    log(f"  opened {r.stdout.strip()}")
    return r.stdout.strip()


def mirror_ids() -> list[str]:
    r = subprocess.run(PY + ["scripts/pjsk_fetch.py", "ls", "live_pv/mv_data/"], cwd=ROOT, capture_output=True, text=True, check=True)
    return sorted({m.group(1) for m in re.finditer(r"live_pv/mv_data/(\d+)/?", r.stdout)})


def stored_ids() -> set[str]:
    return {p.parent.name for p in (STORE / "pjsk" / "mv").glob("*/mv.json")}


def bundle_list(mv: str) -> list[str]:
    """The bundles pjsk_mv_export.py reads for one MV (the stage exporters fetch their own)."""
    vocals = json.loads((MASTER / "musicVocals.json").read_text(encoding="utf-8"))
    musics = {m["id"]: m for m in json.loads((MASTER / "musics.json").read_text(encoding="utf-8"))}
    i = int(mv)
    out = [f"live_pv/mv_data/{mv}"] + [f"live_pv/timeline/{mv}/{p}" for p in ("character", "camera", "stage", "light", "effect", "penlight")]
    out += [f"music/long/{v['assetbundleName']}" for v in vocals if v["musicId"] == i]
    if i in musics:
        out.append(f"music/jacket/{musics[i]['assetbundleName']}")
    return out


def stage_bundles(mv: str) -> list[str]:
    """The stage, decorations, override textures, camera decoration, height fog, flare textures and penlights an MV's stage
    needs."""
    import UnityPy

    UnityPy.config.FALLBACK_UNITY_VERSION = "2022.3.52f1"
    data = None
    for o in UnityPy.load(str(BUNDLES / f"live_pv/mv_data/{mv}")).objects:
        if o.type.name == "MonoBehaviour":
            tt = o.read_typetree()
            if "stageInfo" in tt:
                data = tt
    if data is None:
        return []
    s = data["stageInfo"]
    names = [f"live_pv/model/stage/{s['id']:04d}"] + [f"live_pv/model/stage_decoration/{x['id']:04d}" for x in s.get("stageDecorationInfos", [])]
    if s.get("overrideTexture"):
        names.append(f"live_pv/model/stage_override_texture/{mv}")
    if data.get("cameraInfo", {}).get("hasCameraDecoration"):
        names.append(f"live_pv/model/camera_decoration/{mv}")
    if s.get("enableHeightFog"):
        names.append(f"live_pv/model/height_fog/{mv}")
    names.append(f"live_pv/model/mesh_flare_para/textures/{mv}")
    # (the crowd's penlights, export_pjsk_mv_penlight.py; 1000 is none)
    if s.get("penlightInfo", {}).get("id", 1000) != 1000:
        names.append(f"live_pv/model/penlight/{s['penlightInfo']['id']:04d}")
    return names


def item_bundles(mv: str) -> list[str]:
    """The prop prefabs an MV's positions hold (export_pjsk_mv_items.py fetches them too; listed so --recheck-jp sees them)."""
    import UnityPy

    UnityPy.config.FALLBACK_UNITY_VERSION = "2022.3.52f1"
    for o in UnityPy.load(str(BUNDLES / f"live_pv/mv_data/{mv}")).objects:
        if o.type.name == "MonoBehaviour":
            tt = o.read_typetree()
            if "characterInfos" in tt:
                return sorted({f"live_pv/model/music_item/{it['id']:04d}" for ci in tt["characterInfos"] for it in ci.get("musicItemInfos") or []})
    return []


def complete(mv: str) -> str | None:
    """None when every file mv.json names is there, else what's missing."""
    d = STORE / "pjsk" / "mv" / mv
    try:
        m = json.loads((d / "mv.json").read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        return f"mv.json: {e}"
    missing = [c["clip"] for t in m["tracks"] for c in t["clips"]
               if not (d / ("motion" if c["clip"].startswith("motion") else "face") / f"{c['clip']}.bin").exists()]
    missing += [n for n in m["camera"]["clips"] if not (d / "camera" / f"{n}.bin").exists()]
    missing += [v["assetbundleName"] for v in m["vocals"] if not (d / "vocal" / f"{v['assetbundleName']}.m4a").exists()]
    missing += [f for f in ("stage/stage.json", "stage/stage.glb") if not (d / f).exists()]
    return f"missing {missing[:5]}" if missing else None


def main() -> None:
    global log_file
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--publish", action="store_true", help="upload the new MVs, their jackets and the list")
    ap.add_argument("--ref", default="origin/main", help="the code to run: this worktree is updated to it first")
    ap.add_argument("--no-update", action="store_true", help="run the worktree as it is")
    ap.add_argument("--limit", type=int, default=20, help="at most this many new MVs a run")
    ap.add_argument("ids", nargs="*", help="these MVs instead of the new ones")
    a = ap.parse_args()

    SUPPORT.mkdir(parents=True, exist_ok=True)
    LOGS.mkdir(parents=True, exist_ok=True)
    lock = open(SUPPORT / "mv-ingest.lock", "w")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        print("another ingest is running")
        return
    log_file = open(LOGS / f"mv-ingest-{dt.date.today()}.log", "a")
    state_path = SUPPORT / "mv-ingest.json"
    state = json.loads(state_path.read_text()) if state_path.exists() else {"failed": {}, "runs": []}
    t0 = time.time()
    log(f"== ingest ({'publish' if a.publish else 'dry run'}) in {ROOT}")

    if not a.no_update:
        # up-to-date code (CLAUDE.md, "Workflow": stale checkouts have overwritten good exports before); only in its own
        # worktree, kept detached: a checkout on a branch (someone's work) is never moved
        on_branch = subprocess.run(["git", "symbolic-ref", "-q", "HEAD"], cwd=ROOT, capture_output=True).returncode == 0
        if on_branch:
            log("  this checkout is on a branch: run from the ingest's own detached worktree, or pass --no-update")
            notify("MV ingest stopped", "its checkout is on a branch")
            return
        # the version tables an earlier run's upload regenerated go back first (step 7 proposed them to main), or the
        # checkout refuses to overwrite them: every run from 2026-12-22 to 12-27 stopped there. From HEAD, not the index:
        # step 7 may have staged them and then failed to commit
        restore = tracked(VERSION_TABLES)
        if restore:
            run(["git", "checkout", "-q", "HEAD", "--", *restore], "restore the version tables")
        if not (run(["git", "fetch", "-q", "origin"], "git fetch") and run(["git", "checkout", "-q", "--detach", a.ref], f"git checkout {a.ref}")):
            notify("MV ingest failed", "couldn't update its code")
            return
        # start again on the code just checked out (this process still runs the old copy of this file)
        lock.close()
        log_file.close()
        os.execv(sys.executable, [sys.executable, "-I", str(ROOT / "scripts" / "pjsk_mv_ingest.py"), *sys.argv[1:], "--no-update"])
    # the node packages the exporters use (scripts/ktx2_write.mjs: three's KTX parser), when missing or the lockfile moved
    lock_json = ROOT / "package-lock.json"
    stamp = ROOT / "node_modules" / ".package-lock.json"
    if not stamp.exists() or lock_json.stat().st_mtime > stamp.stat().st_mtime:
        if not run(["npm", "ci", "--no-audit", "--no-fund"], "npm ci"):
            notify("MV ingest failed", "npm ci failed")
            return
    if not run(PY + ["scripts/pjsk_fetch.py", "--out", str(MASTER.parent), "master", *TABLES], "master data (EN + JP)"):
        notify("MV ingest failed", "the master data didn't fetch")
        return
    ids = a.ids or sorted((set(mirror_ids()) - stored_ids()) | set(state["failed"]))
    # JP-only MVs EN has released since: its data bundle answers on EN now
    registry = BUNDLES / ".jp-sourced.json"
    jp_held = set(json.loads(registry.read_text())) if registry.exists() else set()
    reissued = []
    if not a.ids:
        for mv in sorted(stored_ids()):
            if f"live_pv/mv_data/{mv}" not in jp_held:
                continue
            run(PY + ["scripts/pjsk_fetch.py", "--out", str(BUNDLES.parent), "--no-deps", "--recheck-jp", "get", f"live_pv/mv_data/{mv}"], f"{mv}: on EN yet?")
            if f"live_pv/mv_data/{mv}" not in set(json.loads(registry.read_text())):
                reissued.append(mv)
                log(f"  {mv}: EN has it now: re-exporting from EN's bundles")
    # the re-issued first: --recheck-jp has unmarked them already, so one cut by the limit would never be seen again
    ids = (reissued + sorted(set(ids) - set(reissued)))[: a.limit]
    log(f"MVs to ingest: {' '.join(ids) or 'none'}")
    done, failed = [], {}
    if ids:
        for mv in ids:
            # (--recheck-jp: an MV EN has released gets EN's bundles for everything it had from JP)
            run(PY + ["scripts/pjsk_fetch.py", "--out", str(BUNDLES.parent), "--no-deps", "--recheck-jp", "get", *bundle_list(mv)], f"{mv}: bundles")
            # its cut-ins' timeline (pjsk_mv_package.py's cut_ins), which most MVs don't have (a 403 there is the usual answer)
            run(PY + ["scripts/pjsk_fetch.py", "--out", str(BUNDLES.parent), "--no-deps", "get", f"live_pv/timeline/{mv}/cutin"], f"{mv}: cut-in timeline, if any")
        # --force: a re-issued MV's export is redone even where its old one looks complete
        ok = run(PY + ["scripts/pjsk_mv_export.py", "--bundles", str(BUNDLES), "--out", str(EXPORT), "--unity", str(UNITY),
                       "--project", str(PROJECT), "--vgmstream", str(VGMSTREAM), "--force", *ids], "Unity bake and export")
        if not ok:
            log("  (some MVs may have failed; each is checked below)")
        run(PY + ["scripts/pjsk_mv_package.py", "--export", str(EXPORT), "--out", str(STORE / "pjsk" / "mv"), *ids], "package")
        for mv in ids:
            dest = STORE / "pjsk" / "mv" / mv
            if not (dest / "mv.json").exists():
                failed[mv] = "not exported"
                continue
            # (with their dependencies; the effect timeline's too: its shaders' bundle shader/particles was missed until
            # 2026-12-22, and 15 materials in 10 MVs drew opaque)
            run(PY + ["scripts/pjsk_fetch.py", "--out", str(BUNDLES.parent), "--recheck-jp", "get", *stage_bundles(mv), *item_bundles(mv),
                      f"live_pv/timeline/{mv}/effect"], f"{mv}: stage, prop and effect bundles")
            steps = [
                (["scripts/export_pjsk_mv_stage.py", "--bundles", str(BUNDLES), "--mv", mv, "--out", str(dest / "stage")], "stage"),
                (["scripts/export_pjsk_mv_effects.py", "--bundles", str(BUNDLES), "--mv", mv, "--out", str(dest / "effects")], "effects"),
                (["scripts/export_pjsk_mv_post.py", "--bundles", str(BUNDLES), "--mv", mv, "--out", str(dest / "stage")], "post"),
                (["scripts/export_pjsk_mv_items.py", "--bundles", str(BUNDLES), "--mv", mv, "--out", str(dest / "items")], "props"),
                (["scripts/export_pjsk_mv_penlight.py", "--bundles", str(BUNDLES), "--mv", mv, "--out", str(dest / "penlight")], "penlights"),
            ]
            broken = [what for cmd, what in steps if not run(PY + cmd, f"{mv}: {what}")]
            why = f"{', '.join(broken)} failed" if broken else complete(mv)
            if why:
                failed[mv] = why
                log(f"  {mv} left out: {why}")
            else:
                done.append(mv)
        if done:
            run(PY + ["scripts/export_pjsk_jackets.py", *done], "jackets")
            # values in the new MVs the player has never been checked against (logged, not a reason to leave one out)
            if not run(PY + ["scripts/check_mv_coverage.py", str(STORE / "pjsk" / "mv"), "--mv", *done], "coverage check"):
                log("  NEW values the player hasn't been checked against: see the coverage check's output above (docs/pjsk-mv.md)")
    run(PY + ["scripts/build_pjsk_mv_index.py", "--store", str(STORE), "--master", str(MASTER)], "the MV list")
    for mv in failed:
        log(f"failed: {mv}: {failed[mv]}")

    published = uploaded = False
    if a.publish and (done or ids == []):
        paths = [f"pjsk/mv/{mv}" for mv in done] + [f"pjsk/jacket/{int(mv)}.webp" for mv in done
                                                    if (STORE / "pjsk" / "jacket" / f"{int(mv)}.webp").exists()]
        if paths:
            published = uploaded = run(["uv", "run", "scripts/upload_assets.py", *paths], f"upload {len(done)} MVs")
        # the list last, with no-cache: the front page and the player revalidate it each visit
        env_cmd = ["env", "HASU_ASSET_CACHE_CONTROL=no-cache, max-age=0", "uv", "run", "scripts/upload_assets.py", "pjsk/mv/index.json"]
        published = run(env_cmd, "upload the MV list") and (published or not paths)
    re_done = [mv for mv in done if mv in reissued]
    # (only after MVs went up, even if the list's upload then failed: the list alone is re-uploaded every run, and its
    # folder's version moves whenever it changed)
    versions_pr = propose_versions(done, re_done) if uploaded else None
    state["failed"] = {**{k: v for k, v in state["failed"].items() if k not in done}, **failed}
    state["runs"] = (state["runs"] + [{"at": dt.datetime.now().isoformat(timespec="seconds"), "new": done, "reissued": re_done, "failed": failed,
                                       "published": published, "versions_pr": versions_pr,
                                       "minutes": round((time.time() - t0) / 60, 1)}])[-60:]
    state_path.write_text(json.dumps(state, ensure_ascii=False, indent=1))
    summary = (f"{len(done) - len(re_done)} new MV{'s' if len(done) - len(re_done) != 1 else ''}"
               + (f", {len(re_done)} re-exported from EN" if re_done else "") + (f", {len(failed)} failed" if failed else "")
               + ("" if not done else (", published" if published else ", not published (dry run)" if not a.publish else ", upload FAILED"))
               + (", versions PR open" if versions_pr else ""))
    log(f"== {summary} ({(time.time() - t0) / 60:.1f} min)")
    if done or failed:
        notify("Project SEKAI MV ingest", summary)


if __name__ == "__main__":
    main()
