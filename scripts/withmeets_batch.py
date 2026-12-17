#!/usr/bin/env python3
"""Export With×MEETS recordings (ALST, and the older MRS ones) for the choreo viewer: one live folder per
stream, plus the rooms, room props and costumes they need.

For each archive (by name, archives_id or recording folder) with a mirrored recording
(.inspect-tmp/chocoie-alst/archive/alst/<rec>/ from .inspect-tmp/tools/fetch_alst.py, or for the streams before
2025-05-29 .inspect-tmp/chocoie-mrs/archive/mrs/<rec>/ from fetch_mrs.py):
  1. audio.m4a: the archive video's audio rendition (archive/hls/<dir>/mux-a-*.m4s, a fragmented MP4) from the
     community MEGA dump (the bucket's copy came from it; reading it there costs egress), remuxed without
     re-encoding
  2. where the video starts in the recording: a With×MEETS video starts when the stream went on air,
     about 540 s after the recording (the room opening, the archive list's live_start_time).
     alst_audio_sync.py measures it from the recording's program audio; if no probe correlates (a
     silent stretch), the archive details' unixtime_live_rec_started (whole seconds) + 0.5 s, which
     the measured offsets of the pilots exceed by 0.0 to 0.6 s
  3. alst_export.py --video-offset: motion, index.json with the archive details' chapters and venue
     (--details), items.json + props.json; then --faces (lip-sync, expressions) and --subbones.
     An MRS recording: mrs_audio_sync.py (searching ±15 min) for --sync, then one mrs_export.py run (motion,
     faces, sub-bones, items, the room's cameras, props, covers and foot shadows); the 2023 SyncMotionData
     recordings need their costumes' avatars, so those are exported first. live_lip_sync.py then checks the
     motion against the audio and, past 0.08 s, the export is redone with the measured lag added
  4. what the streams use and <out> lacks: room scenes (export_live_stage.py → stage/), props
     (export_costume.py 3d_prop_NNN → prop/), costumes (export_costume.py, export_live_avatar.py → ../3d/costume/,
     export_live_face.py → face/)

Some streams have no 3D member at all (朗読するよ！ 2025-10-16 shows a cover image the whole time:
the recording spawns CoverImageReceiver and the room, no costume). They are exported anyway (room,
props, audio, chapters; index.json members = []), and reported.

Live folders are named wm-<yyyymmdd> after the recording folder's date (JST, the archive/hls/
folder's name), with -2, -3 for a second stream that day.

Usage (from a worktree off origin/main; the inputs come from the main checkout):
  uv run --with pygltflib --with lz4 --with av python -I scripts/withmeets_batch.py "Edel Noteの練習配信" ... \
      [--out public/assets/live] [--all] [--skip-assets] [--force]
"""
from __future__ import annotations

import argparse
import datetime
import json
import os
import re
import subprocess
import sys
import tempfile
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent


def data_root() -> Path:
    """Where the git-ignored inputs live: this checkout, or the main one when run from a worktree."""
    if (ROOT / ".inspect-tmp").exists():
        return ROOT
    common = subprocess.run(["git", "-C", str(ROOT), "rev-parse", "--path-format=absolute", "--git-common-dir"],
                            capture_output=True, text=True).stdout.strip()
    return Path(common).parent if common else ROOT


DATA = data_root()
ARCHIVE_LIST = DATA / ".inspect-tmp" / "llll-alfa" / "chocoie" / "archive.json"
DETAILS = DATA / "data-inspect" / "mega-metadata" / "archives" / "archives_metadata"
RECORDINGS = DATA / ".inspect-tmp" / "chocoie-alst"
MRS_RECORDINGS = DATA / ".inspect-tmp" / "chocoie-mrs"
MEGA = DATA / ".inspect-tmp" / "tools" / "mega"
MEGA_LINK = "https://mega.nz/folder/KSQ2GAjA#DKzVPQBYgMRo1NuvKyMW8A"  # the community dump (Assets/, archive/hls/)
# rooms the archive details leave out (live_location_id 0): matched by eye against the archive video, 2026-12-14/15, an
# exception the user approved (CLAUDE.md, "What this is for"). Seven are the club room (部室), some with seasonal
# decorations (birthday, Halloween: props 112-129, gone from the final game data, so they aren't drawn); 2024-04-27's
# interview is in Ginko's room (吟子自室)
STAGE_BY_EYE = {**{name: "3d_stage_03" for name in ("wm-20231102", "wm-20231116", "wm-20231130", "wm-20231231",
                                                     "wm-20240302", "wm-20240330", "wm-20240502")},
                "wm-20240427": "3d_stage_27"}
LIP_TOLERANCE = 0.08  # s: a larger measured motion-audio lag gets one corrected re-export (MRS)
INDEX = DATA / ".inspect-tmp" / "ios_index.jsonl"
BUCKET = "gs://hasu-archive-assets"
WITH_MEETS = 2


def run(cmd: list, **kw) -> subprocess.CompletedProcess:
    print("  $", " ".join(str(c) for c in cmd[:6]), "…" if len(cmd) > 6 else "")
    return subprocess.run([str(c) for c in cmd], check=True, **kw)


def py(script: str, *args) -> None:
    run([sys.executable, "-I", HERE / script, *args])


def pick(archives: list[dict], names: list[str], everything: bool, kind: str = "alst|mrs") -> list[dict]:
    wm = [a for a in archives if a["live_type"] == WITH_MEETS and re.search(rf"/({kind})/", a.get("external_link") or "")]
    if everything:
        return sorted(wm, key=lambda a: a["live_start_time"])
    out = []
    for n in names:
        hit = [a for a in wm if n in (a["name"], a["archives_id"]) or n in a["external_link"]]
        if len(hit) != 1:
            sys.exit(f"{n!r}: {len(hit)} With×MEETS archives with a recording match")
        out.append(hit[0])
    return out


def rec_day(link: str) -> str:
    """The recording folder's JST date: /archive/alst/<yyyymmddhhmmss-id>/..., /archive/mrs/<yyyymmdd...>/... or a
    community capture's /archive/mrs/<capturer>/<yyyymmdd...>/...."""
    return next(p[:8] for p in link.split("/") if re.match(r"\d{8}", p))


def live_ids(selected: list[dict], wm_all: list[dict]) -> dict[str, str]:
    """archives_id -> wm-<yyyymmdd>[-n], numbered over every With×MEETS of that day (stable ids)."""
    by_day: dict[str, list[dict]] = {}
    for a in sorted(wm_all, key=lambda a: a["live_start_time"]):
        by_day.setdefault(rec_day(a["external_link"]), []).append(a)
    ids = {}
    for day, lst in by_day.items():
        for i, a in enumerate(lst):
            ids[a["archives_id"]] = f"wm-{day}" + (f"-{i + 1}" if i else "")
    return {a["archives_id"]: ids[a["archives_id"]] for a in selected}


def mega_get(name: str, dest: Path) -> None:
    """One file of the MEGA dump (mega_folder.py, AES-CTR; the bundled CA list for this Mac's TLS proxy)."""
    run(["uv", "run", "--with", "pycryptodomex", "python", "-I", MEGA / "mega_folder.py", "get", MEGA_LINK, name, dest],
        env={**os.environ, "SSL_CERT_FILE": str(MEGA / "macos-ca.pem")}, capture_output=True)


def audio(details: dict, out: Path, force: bool) -> None:
    dest = out / "audio.m4a"
    if dest.exists() and not force:
        return
    hls = details["video_url"].split("/archive/hls/")[1].rsplit("/", 1)[0]
    with tempfile.TemporaryDirectory() as tmp:
        mega_get(f"archive/hls/{hls}/index.m3u8", Path(tmp) / "index.m3u8")
        playlist = (Path(tmp) / "index.m3u8").read_text()
        uri = next(l.split('URI="')[1].split('"')[0] for l in playlist.splitlines() if "TYPE=AUDIO" in l)
        mega_get(f"archive/hls/{hls}/{uri}", Path(tmp) / "media.m3u8")
        files = sorted({l for l in (Path(tmp) / "media.m3u8").read_text().splitlines() if l and not l.startswith("#")})
        if len(files) != 1:
            sys.exit(f"{hls}: expected one byte-range audio file, got {files}")
        src = Path(tmp) / files[0]
        mega_get(f"archive/hls/{hls}/{files[0]}", src)
        run(["ffmpeg", "-loglevel", "error", "-y", "-i", src, "-map", "0:a:0", "-c", "copy", "-movflags", "+faststart", dest])


def video_offset(rec: Path, out: Path, arc: dict, details: dict) -> tuple[float, str]:
    """-> (record seconds where the archive video starts, how it was found)."""
    res = subprocess.run([sys.executable, "-I", HERE / "alst_audio_sync.py", rec, out / "audio.m4a",
                          "--live-start", arc["live_start_time"]], capture_output=True, text=True)
    print(res.stdout, end="")
    m = re.search(r"--video-offset (\S+)", res.stdout)
    if res.returncode == 0 and m:
        return float(m.group(1)), "audio"
    start = datetime.datetime.fromisoformat(arc["live_start_time"].replace("Z", "+00:00")).timestamp()
    return round(details["unixtime_live_rec_started"] + 0.5 - start, 3), "unixtime_live_rec_started"


def mrs_segments(rec: Path) -> tuple[int, int]:
    """-> (segments the .iarc index names, how many are mirrored)."""
    iarc = next(rec.glob("*.iarc"), None) if rec.exists() else None
    if not iarc:
        return 0, 0
    names = sorted(set(re.findall(rb"segment_[0-9a-f-]+_\d+\.ias", iarc.read_bytes())))
    return len(names), sum((rec / n.decode()).exists() and (rec / n.decode()).stat().st_size > 0 for n in names)


def mrs_costumes(rec: Path) -> set[str]:
    """The costumes an MRS recording spawns (every segment repeats the spawn list: a sample is enough)."""
    segs = sorted(rec.glob("segment_*.ias"))
    return {m.decode() for s in segs[::10] + segs[-1:] for m in re.findall(rb"3d_costume_\d{10}", s.read_bytes())}


def mrs_sync(rec: Path, out: Path, arc: dict, details: dict) -> tuple[str, str]:
    """-> (mrs_export.py --sync, how it was found): the recording's program audio against the video's, searched
    ±15 min (a With×MEETS video starts about 540 s into the recording); else unixtime_live_rec_started + 0.5 s."""
    res = subprocess.run([sys.executable, "-I", HERE / "mrs_audio_sync.py", rec, out / "audio.m4a", "--search", "900"],
                         capture_output=True, text=True)
    print(res.stdout, end="")
    m = re.search(r"--sync (\S+)", res.stdout)
    if res.returncode == 0 and m:
        return m.group(1), "audio"
    start = datetime.datetime.fromisoformat(arc["live_start_time"].replace("Z", "+00:00")).timestamp()
    return f"0:{-(details['unixtime_live_rec_started'] + 0.5 - start):.3f}", "unixtime_live_rec_started"


def shift_sync(sync: str, lag: float) -> str:
    """--sync pairs with lag seconds added (the motion lands that much later)."""
    return ",".join(f"{t}:{float(v) + lag:.3f}" for t, v in (p.split(":") for p in sync.split(",")))


def costume_dir(live_root: Path) -> Path:
    """Costume GLBs and avatars: 3d/costume/ beside live/ (both viewers load them from there)."""
    return live_root.parent / "3d" / "costume"


def export_costumes(todo: list[str], out: Path) -> None:
    if todo:
        py("export_costume.py", *todo, "--out", costume_dir(out), "--index", INDEX)
        py("export_live_avatar.py", costume_dir(out), *todo)
        py("export_live_face.py", out, *todo)


def mrs_export(rec: Path, out: Path, arc: dict, details: dict, details_path: Path, portrait: list, force: bool) -> str:
    """Export one MRS With×MEETS; -> a report note (sync source, measured lag)."""
    todo = sorted(c for c in mrs_costumes(rec) if force or not (costume_dir(out.parent) / c / f"{c}.glb").exists())
    export_costumes(todo, out.parent)  # SyncMotionData (2023) is decoded through each costume's avatar
    sync, how = mrs_sync(rec, out, arc, details)
    common = ["--live-start", arc["live_start_time"], "--title", arc["name"], "--details", details_path,
              "--video", details["video_url"].split("link-like-lovelive.app")[-1], "--avatars", costume_dir(out.parent), *portrait,
              *(["--stage", STAGE_BY_EYE[out.name]] if out.name in STAGE_BY_EYE else [])]
    py("mrs_export.py", rec, out, "--sync", sync, *common)
    sys.path.insert(0, str(HERE))
    import live_lip_sync
    r = live_lip_sync.measure(out.name, out.parent, out.parent, 300.0)
    lag = r.get("lag")
    note = f", sync {how}, lip lag {lag}"
    smd = json.loads((out / "index.json").read_text()).get("twistDistribution") is False
    if smd:
        note += " (SyncMotionData: lips and body are timed apart, no lip correction)"
    elif lag is not None and abs(lag) > LIP_TOLERANCE:
        py("mrs_export.py", rec, out, "--sync", shift_sync(sync, lag), *common)
        lag2 = live_lip_sync.measure(out.name, out.parent, out.parent, 300.0).get("lag")
        note += f" -> re-exported, now {lag2}"
    return note


def complete(out: Path) -> bool:
    """A finished live folder: index.json plus, with members, the faces and sub-bones passes' output
    (a run stopped between the passes leaves only the first)."""
    if not (out / "index.json").exists():
        return False
    if not json.loads((out / "index.json").read_text())["members"]:
        return True
    return (out / "expressions.json").exists() and (out / "sub").is_dir() and (out / "lip").is_dir()


def video_offset_spec(v) -> str:
    """index.json videoOffset (a number, or alst_export.py's [record_s, offset] pairs) -> --video-offset"""
    return ",".join(f"{t:.3f}:{o:.3f}" for t, o in v) if isinstance(v, list) else f"{v:.3f}"


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("archives", nargs="*", help="archive names, archives_ids or recording folder names")
    ap.add_argument("--all", action="store_true", help="every With×MEETS with a recording (ALST or MRS)")
    ap.add_argument("--mrs", action="store_true", help="only the MRS recordings (before 2025-05-29), e.g. with --all")
    ap.add_argument("--out", type=Path, default=ROOT / "public" / "assets" / "live")
    ap.add_argument("--skip-assets", action="store_true", help="only the live folders (no rooms, props, costumes)")
    ap.add_argument("--force", action="store_true", help="redo lives and assets that exist")
    ap.add_argument("--reindex", action="store_true",
                    help="only rebuild finished lives' index.json, props.json, items.json and camera.json (alst_export.py "
                         "--index-only, keeping the measured video offset and the motion, faces and sub-bones)")
    a = ap.parse_args()

    archives = json.loads(ARCHIVE_LIST.read_text(encoding="utf-8"))
    wm_all = [x for x in archives if x["live_type"] == WITH_MEETS and x.get("external_link")]
    selected = pick(archives, a.archives, a.all, "mrs" if a.mrs else "alst|mrs")
    ids = live_ids(selected, wm_all)
    stages, props, costumes, report = set(), set(), set(), []
    for arc in selected:
        live = ids[arc["archives_id"]]
        is_mrs = "/mrs/" in arc["external_link"]
        rec = (MRS_RECORDINGS if is_mrs else RECORDINGS) / arc["external_link"].lstrip("/").rsplit("/", 1)[0]
        details_path = DETAILS / f"{arc['archives_id']}.json"
        out = a.out / live
        print(f"{live}: {arc['name']}")
        if is_mrs:
            n_segments, have = mrs_segments(rec)
        else:
            playlist = next(rec.glob("*.m3u8"), None) if rec.exists() else None
            names = [l.strip() for l in playlist.read_text().splitlines() if l.strip() and not l.startswith("#")] if playlist else []
            n_segments, have = len(names), sum((rec / n).exists() and (rec / n).stat().st_size > 0 for n in names)
        if not n_segments or have < 0.9 * n_segments:
            report.append((live, arc["name"], f"recording not mirrored ({have}/{n_segments} segments)"))
            continue  # a few missing segments become index.json gaps; more is a failed download
        details = json.loads(details_path.read_text())
        out.mkdir(parents=True, exist_ok=True)
        try:
            audio(details, out, a.force)
        except (subprocess.CalledProcessError, StopIteration) as e:
            report.append((live, arc["name"], f"failed: audio from MEGA ({type(e).__name__})"))
            continue
        sync = ""
        # upright streams (1080×1920 video) lack is_horizontal: the API omits false (so do the Fes×LIVEs'
        # details, which are all landscape, hence only here)
        portrait = [] if details.get("is_horizontal") else ["--portrait"]
        if is_mrs:
            if a.force or not complete(out):
                try:
                    sync = mrs_export(rec, out, arc, details, details_path, portrait, a.force)
                except (subprocess.CalledProcessError, StopIteration, KeyError, ValueError) as e:
                    report.append((live, arc["name"], f"failed: {type(e).__name__} {str(e)[:120]}"))
                    continue
        elif a.reindex and complete(out):
            old = json.loads((out / "index.json").read_text())
            py("alst_export.py", rec, out, "--live-start", arc["live_start_time"], f"--video-offset={video_offset_spec(old.get('videoOffset', 0))}",
               "--title", arc["name"], "--video", details["video_url"].split("link-like-lovelive.app")[-1],
               "--details", details_path, "--index-only", *portrait)
        elif a.force or not complete(out):
            offset, how = video_offset(rec, out, arc, details)
            sync = f", video starts {offset:.2f} s in ({how})"
            common = ["--live-start", arc["live_start_time"], "--video-offset", f"{offset:.3f}", "--title", arc["name"],
                      "--video", details["video_url"].split("link-like-lovelive.app")[-1], "--details", details_path, *portrait]
            py("alst_export.py", rec, out, *common)
            py("alst_export.py", rec, out, *common, "--faces")
            py("alst_export.py", rec, out, *common, "--subbones")
        index = json.loads((out / "index.json").read_text())
        if index.get("stage"):
            stages.add(index["stage"])
        if (out / "props.json").exists():
            props |= {p["prop"] for p in json.loads((out / "props.json").read_text())["props"]}
        for m in index["members"]:
            costumes |= {c["costume"] for c in m["costumes"]}
        gaps = f", {n_segments - have} segments missing" if have < n_segments else ""
        report.append((live, arc["name"], (f"{len(index['members'])} members" if index["members"]
                                           else "no 3D member (audio + room only)") + sync + gaps))

    if not a.skip_assets:
        for st in sorted(stages):
            if a.force or not (a.out / "stage" / f"{st}.glb").exists():
                py("export_live_stage.py", st, "--out", a.out / "stage")
        in_dump = INDEX.read_text()
        todo = [f"3d_prop_{p:03d}" for p in sorted(props)
                if a.force or not (a.out / "prop" / f"3d_prop_{p:03d}" / f"3d_prop_{p:03d}.glb").exists()]
        gone = [p for p in todo if f'"{p}"' not in in_dump]  # 2023 seasonal props the final game data dropped
        if gone:
            print(f"not in the bundle index (not drawn): {', '.join(gone)}")
        todo = [p for p in todo if p not in gone]
        if todo:
            py("export_costume.py", *todo, "--out", a.out / "prop", "--index", INDEX)
        export_costumes(sorted(c for c in costumes if a.force or not (costume_dir(a.out) / c / f"{c}.glb").exists()), a.out)

    print()
    for live, name, what in report:
        print(f"{live:16} {what:72} {name}")
    print(Counter(w.split(",")[0].split(" (")[0] for _, _, w in report))


if __name__ == "__main__":
    main()
