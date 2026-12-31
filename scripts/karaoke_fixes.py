#!/usr/bin/env python3
"""Apply viewers' reviewed karaoke fixes to karaoke.json (#113; docs/live-viewer.md, "Fixes from viewers").

Viewers send fixes from the choreo viewer (a line early or late, the wrong singer) to the signer, which stores them in
gs://hasu-archive-fixes/karaoke/; they're reviewed on the admin site's Karaoke tab. This takes the accepted ones from
there to the site:

  uv run scripts/karaoke_fixes.py pull           # accepted reports -> scripts/karaoke_fixes.json (the committed log)
  uv run scripts/karaoke_fixes.py apply          # the log -> public/assets/live/<id>/karaoke.json (fresh from the bucket)
  uv run scripts/karaoke_fixes.py upload --yes   # those files to the bucket (the user's OK first), reports marked applied
  uv run scripts/karaoke_fixes.py pr             # commit the log and src/assetVersions.ts, open a PR

A fix says what the line should be (`to`: when its first mora starts; `c`: its singers, [] = the group), so applying it
again changes nothing, and karaoke_align.py re-applies the log after it re-times a song. A line is found by its song
(songId and start), its text, and which time that text comes in the song (`n`: a few songs repeat a line seconds
apart). Applied lines carry the reports' ids in `fx` (checked by a person). The log has no notes, devices or anything
else from the sender: it's in the public repo.

--from-dir DIR reads and marks reports in DIR/karaoke/ instead of the bucket, and --assets DIR reads and writes
DIR/live/<id>/karaoke.json without downloading (local runs: services/fixes, docs/live-viewer.md).
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import subprocess
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import r2 as assets_bucket  # noqa: E402  (the R2 bucket; r2() below rounds)

LOG = ROOT / "scripts" / "karaoke_fixes.json"
# the last upload's fixes, for `pr` to list
LAST_BATCH = Path.home() / ".cache" / "hasu-web-reader" / "karaoke-fixes" / "last-batch.json"
CASES = ROOT / "scripts" / "karaoke_fixes_cases.json"
CACHE = Path.home() / ".cache" / "hasu-web-reader" / "karaoke-fixes"
FIXES_BUCKET = "gs://hasu-archive-fixes"
MAX_SHIFT_S = 3.0


def r2(v: float) -> float:
    """To 0.01 s as karaokeFix.ts rounds (Math.round: floor(x + 0.5), not Python's round half to even)."""
    return math.floor(v * 100 + 0.5) / 100


def line_text(line: dict[str, Any]) -> str:
    """The line's text as the viewer keys it (karaokeLineText in kana mode)."""
    return "".join(f"{r.get('pre', '')}{r['k']}{r.get('post', '')}" for r in line["runs"])


def first_mora(line: dict[str, Any]) -> float:
    for run in line["runs"]:
        if run.get("m"):
            return run["m"][0]["t"]
    return line["s"]


def apply_to_line(line: dict[str, Any], change: dict[str, Any]) -> dict[str, Any]:
    """The line with one fix applied (src/live/karaokeFix.ts applyToLine does the same)."""
    out = json.loads(json.dumps(line))
    if change["kind"] == "time":
        delta = r2(change["to"] - first_mora(line))
        out["s"], out["e"] = r2(line["s"] + delta), r2(line["e"] + delta)
        for run in out["runs"]:
            for m in run.get("m") or []:
                m["t"] = r2(m["t"] + delta)
    else:
        out["c"] = sorted(change["c"])
        for run in out["runs"]:
            run.pop("c", None)
    return out


def find_line(doc: dict[str, Any], fix: dict[str, Any]) -> tuple[dict[str, Any], int] | None:
    """(song, index in song.lines) of the fix's line, or None."""
    for song in doc["songs"]:
        if song.get("songId") != fix["songId"] or abs(round(song["start"]) - fix["songStart"]) > 1:
            continue
        order = sorted(range(len(song["lines"])), key=lambda i: song["lines"][i]["s"])
        same = [i for i in order if line_text(song["lines"][i]) == fix["text"]]
        if fix["n"] < len(same):
            return song, same[fix["n"]]
    return None


def apply_fixes(doc: dict[str, Any], fixes: list[dict[str, Any]]) -> list[dict[str, str]]:
    """
    Applies the fixes to `doc` in place. Returns one result per fix: {id, status, note}, status "applied", "already"
    (the file has it already) or "skipped" (its line isn't there, or the change is out of bounds).
    """
    results = []
    for fix in fixes:
        found = find_line(doc, fix)
        label = f"{fix['id']} {fix['songId']} 「{fix['text']}」"
        done = lambda status, note: results.append({"id": fix["id"], "status": status, "note": note})  # noqa: E731
        if not found:
            done("skipped", f"skipped {label}: line not found")
            continue
        song, i = found
        line = song["lines"][i]
        change = {"kind": fix["kind"], **({"to": fix["to"]} if fix["kind"] == "time" else {"c": fix["c"]})}
        if fix["kind"] == "time":
            if abs(fix["to"] - first_mora(line)) > MAX_SHIFT_S + 0.5:
                done("skipped", f"skipped {label}: {fix['to']} is over {MAX_SHIFT_S} s from the line ({first_mora(line)})")
                continue
            same = sorted((first_mora(l) for l in song["lines"] if l is not line and line_text(l) == fix["text"]))
            if any(min(first_mora(line), fix["to"]) <= t <= max(first_mora(line), fix["to"]) for t in same):
                done("skipped", f"skipped {label}: it would pass the same words sung again")
                continue
        was = {k: v for k, v in line.items() if k != "fx"}
        fixed = apply_to_line(was, change)
        song["lines"][i] = {**fixed, "fx": sorted(set(line.get("fx", [])) | {fix["id"]})}
        same_already = fixed == was
        done("already" if same_already else "applied", f"{'already so' if same_already else 'applied'} {label}: {describe(fix)}")
    for song in doc["songs"]:
        song["lines"].sort(key=lambda l: l["s"])
    return results


def describe(fix: dict[str, Any]) -> str:
    if fix["kind"] == "time":
        return f"first mora at {fix['to']:.2f}"
    return "sung by " + (", ".join(fix.get("names", {}).get(str(c), str(c)) for c in fix["c"]) or "everyone")


def pending_path(assets: Path | None) -> Path:
    """
    What apply left for upload: {"upload": [lives whose karaoke.json changed], "ids": {live: [report ids in the file]}}.
    Only fixes that are in the file (applied, or there already) are marked applied; skipped ones stay accepted.
    """
    return assets / ".karaoke-fixes-pending.json" if assets else CACHE / "pending.json"


def load_log() -> dict[str, list[dict[str, Any]]]:
    return json.loads(LOG.read_text(encoding="utf-8")) if LOG.exists() else {}


def save_json(path: Path, data: Any, indent: int = 1) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=indent, ensure_ascii=False) + "\n", encoding="utf-8")


def gcloud(*args: str, capture: bool = False) -> str:
    out = subprocess.run(["gcloud", *args], check=True, text=True, capture_output=capture)
    return out.stdout if capture else ""


def report_dir(from_dir: Path | None) -> Path:
    """A folder of the reports: --from-dir's, or a copy of the bucket's (small JSON files)."""
    if from_dir:
        return from_dir / "karaoke"
    dest = CACHE / "reports"
    dest.mkdir(parents=True, exist_ok=True)
    gcloud("storage", "rsync", f"{FIXES_BUCKET}/karaoke", str(dest), "--quiet")
    return dest


def log_entry(r: dict[str, Any]) -> dict[str, Any]:
    """A report as the public log keeps it: its line and the reviewed change, nothing from the sender."""
    final = r.get("final") or {}
    entry = {
        "id": r["id"], "songId": r["songId"], "songStart": r["songStart"], "n": r["line"]["n"], "text": r["line"]["text"],
        "s": r["line"]["s"], "kind": r["kind"],
        **({"to": final.get("to", r.get("to"))} if r["kind"] == "time" else {"c": final.get("c", r.get("c"))}),
        "accepted": (r.get("reviewedAt") or "")[:10],
    }
    if r["kind"] == "singers":
        entry["names"] = {str(k): v for k, v in (r.get("names") or {}).items() if int(k) in entry["c"]}
    return entry


def cmd_pull(args: argparse.Namespace) -> None:
    """The log in step with the reviews: accepted reports added, or updated if re-reviewed; reopened or rejected ones out."""
    log = load_log()
    reports = {}
    for p in sorted(report_dir(args.from_dir).glob("*.json")):
        r = json.loads(p.read_text(encoding="utf-8"))
        reports[r["id"]] = r
    added = changed = removed = 0
    for live in list(log):
        kept = []
        for f in log[live]:
            r = reports.get(f["id"])
            if r is None or r.get("status") == "applied":
                kept.append(f)  # (applied: in the bucket's karaoke.json; a review can't reopen it)
            elif r.get("status") == "accepted":
                new = log_entry(r)
                if new != f:
                    changed += 1
                    print(f"~ {live} {describe(new)} 「{new['text']}」 ({f['id']}, re-reviewed)")
                kept.append(new)
            else:
                removed += 1
                print(f"- {live} 「{f['text']}」 ({f['id']}, now {r.get('status')})")
        log[live] = kept
    known = {f["id"] for fixes in log.values() for f in fixes}
    for r in reports.values():
        if r.get("status") != "accepted" or r["id"] in known:
            continue
        entry = log_entry(r)
        log.setdefault(r["live"], []).append(entry)
        added += 1
        print(f"+ {r['live']} {describe(entry)} 「{entry['text']}」 ({r['id']})")
    for fixes in log.values():
        fixes.sort(key=lambda f: f["id"])
    save_json(LOG, {k: v for k, v in sorted(log.items()) if v})
    print(f"{added} added, {changed} updated, {removed} removed in {LOG}")


def cmd_apply(args: argparse.Namespace) -> None:
    log = load_log()
    lives = args.live or sorted(log)
    assets = args.assets or ROOT / "public" / "assets"
    pending_file = pending_path(args.assets)
    pending = json.loads(pending_file.read_text()) if pending_file.exists() else {"upload": [], "ids": {}}
    for live in lives:
        fixes = log.get(live, [])
        if not fixes:
            continue
        path = assets / "live" / live / "karaoke.json"
        if not args.assets:
            path.parent.mkdir(parents=True, exist_ok=True)
            print(f"downloading live/{live}/karaoke.json from R2")
            path.write_bytes(assets_bucket.get_decoded(f"live/{live}/karaoke.json"))
        doc = json.loads(path.read_text(encoding="utf-8"))
        before = json.dumps(doc, ensure_ascii=False)
        results = apply_fixes(doc, fixes)
        for res in results:
            print(f"  {live}: {res['note']}")
        in_file = {res["id"] for res in results if res["status"] != "skipped"}
        if in_file:
            pending["ids"][live] = sorted(in_file | set(pending["ids"].get(live, [])))
        if json.dumps(doc, ensure_ascii=False) == before:
            print(f"  {live}: no change")
            continue
        save_json(path, doc)
        pending["upload"] = sorted(set(pending["upload"]) | {live})
        print(f"  wrote {path}")
    save_json(pending_file, pending, indent=2)
    if pending["upload"] and not args.assets:
        print("Next: show the user what changed, and with their OK: uv run scripts/karaoke_fixes.py upload --yes")


def mark_applied(ids: list[str], from_dir: Path | None) -> None:
    now = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
    for rid in ids:
        if from_dir:
            p = from_dir / "karaoke" / f"{rid}.json"
            r = json.loads(p.read_text(encoding="utf-8"))
            if r.get("status") == "accepted":
                save_json(p, {**r, "status": "applied", "appliedAt": now}, indent=None)
            continue
        url = f"{FIXES_BUCKET}/karaoke/{rid}.json"
        gen = json.loads(gcloud("storage", "objects", "describe", url, "--format=json", capture=True))["generation"]
        r = json.loads(gcloud("storage", "cat", url, capture=True))
        if r.get("status") != "accepted":
            continue
        tmp = CACHE / f"{rid}.json"
        save_json(tmp, {**r, "status": "applied", "appliedAt": now}, indent=None)
        gcloud("storage", "cp", str(tmp), url, f"--if-generation-match={gen}", "--content-type=application/json", "--quiet")
        tmp.unlink()


def cmd_upload(args: argparse.Namespace) -> None:
    pending_file = pending_path(args.assets)
    pending = json.loads(pending_file.read_text()) if pending_file.exists() else {}
    if args.assets or args.from_dir:
        # a local run: nothing goes to the bucket, the local reports are marked
        if not (args.assets and args.from_dir):
            sys.exit("A local run needs both --assets and --from-dir.")
        for ids in pending.get("ids", {}).values():
            mark_applied(ids, args.from_dir)
        pending_file.unlink(missing_ok=True)
        print(f"marked {sum(len(v) for v in pending.get('ids', {}).values())} report(s) applied in {args.from_dir}")
        return
    if not pending.get("ids"):
        sys.exit("Nothing to upload: run apply first.")
    if pending["upload"] and not args.yes:
        sys.exit("This writes to the asset bucket: run it with --yes once the user has said so.")
    for live in pending["upload"]:
        subprocess.run(["uv", "run", str(ROOT / "scripts" / "upload_assets.py"), f"live/{live}/karaoke.json"], check=True)
    for ids in pending["ids"].values():
        mark_applied(ids, None)
    save_json(LAST_BATCH, pending["ids"], indent=2)
    pending_file.unlink()
    print("Uploaded. Next: uv run scripts/karaoke_fixes.py pr")


def cmd_pr(args: argparse.Namespace) -> None:
    branch = subprocess.run(["git", "branch", "--show-current"], cwd=ROOT, check=True, text=True, capture_output=True).stdout.strip()
    if branch in ("", "main", "master", "beta"):
        sys.exit(f"On {branch or 'a detached HEAD'}: switch to a branch of your own off origin/main first.")
    if not LAST_BATCH.exists():
        sys.exit("No uploaded batch to describe: run upload first.")
    batch = {i for ids in json.loads(LAST_BATCH.read_text()).values() for i in ids}
    log = load_log()
    changed = subprocess.run(["git", "status", "--porcelain", "scripts/karaoke_fixes.json", "src/assetVersions.ts"],
                             cwd=ROOT, check=True, text=True, capture_output=True).stdout.split("\n")
    files = [l[3:] for l in changed if l.strip()]
    if not files:
        sys.exit("Nothing to commit.")
    applied = [f"- `{live}` 「{f['text']}」: {describe(f)} (`{f['id']}`)" for live, fixes in log.items() for f in fixes
               if f["id"] in batch]
    title = f"Karaoke: viewers' fixes ({len(applied)} line{'s' if len(applied) != 1 else ''})"
    body = "\n".join(["Reviewed fixes from viewers, applied to karaoke.json and uploaded (`scripts/karaoke_fixes.py`).", "",
                      *applied, "", "This PR carries the fix log and the new asset versions, so the files show once it's deployed."])
    subprocess.run(["git", "add", *files], cwd=ROOT, check=True)
    subprocess.run(["git", "commit", "-m", title], cwd=ROOT, check=True)
    subprocess.run(["git", "push", "-u", "origin", "HEAD"], cwd=ROOT, check=True)
    subprocess.run(["gh", "pr", "create", "--title", title, "--body", body], cwd=ROOT, check=True)
    LAST_BATCH.unlink()


def main_args(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("pull", help="accepted reports into the log")
    p.add_argument("--from-dir", type=Path)
    p = sub.add_parser("apply", help="the log into karaoke.json")
    p.add_argument("--live", nargs="*")
    p.add_argument("--assets", type=Path, help="read and write DIR/live/<id>/karaoke.json, no download")
    p = sub.add_parser("upload", help="upload the applied files, mark their reports applied")
    p.add_argument("--yes", action="store_true")
    p.add_argument("--assets", type=Path, help="a local run: apply --assets' folder (nothing is uploaded)")
    p.add_argument("--from-dir", type=Path)
    sub.add_parser("pr", help="commit the log and versions, open a PR (lists the last upload's fixes)")
    args = ap.parse_args(argv)
    {"pull": cmd_pull, "apply": cmd_apply, "upload": cmd_upload, "pr": cmd_pr}[args.cmd](args)


if __name__ == "__main__":
    main_args()
