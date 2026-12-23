#!/usr/bin/env python3
"""Export the gacha simulator's movies (#156, docs/gacha.md) from the raw-asset dump as MP4.

  top     picture_gacha_top_<gacha id>.usm   the banner's top screen when its BgType is 0 (GachaTopUI.SetGachaInfoUI,
                                             5.1.0 RVA 0x4BDB428; BgType 1 shows image_gacha_top_<id> instead)
          -> gacha/top-movie/<id>.mp4
  urget   picture_ur_get_<series:D7>_in.usm / _loop.usm   a UR (BR, LR, mUR) card's get movie: the intro, then the loop
          (CardAnimationPlayer.PlayUrMovieInternal; cardgetmoviesettings.tsv lists the 328 cards that have one)
          -> gacha/ur-get/<series>_in.mp4, <series>_loop.mp4
  urhome  picture_ur_home_<card id>.usm   a card's art animated as the game's home screen loops it (4 s, 1080 × 1920),
          for evolution 0 and 1 (648 files) -> gacha/ur-home/<card id>.mp4

They're CRI Sofdec movies stored plain in llll-assets-raw.7z (resource_type 128), named by the resource catalog
(scripts/export_story_movies.py has the details and the demuxer this reuses): H.264 High, 30 fps, top movies
1440 × 1900 or 2020, get movies 1080 × 1920. Their ADX audio tracks are silence (−91 dB peak on
picture_gacha_top_1050510 and picture_ur_get_1031501_in, checked 2026-12-18; the game plays the sound separately), so
it's dropped. Each is re-encoded H.264 High at WIDTH px wide, CRF CRF capped at MAXRATE, a keyframe every 2 s,
+faststart (a phone starts playing before the file is down); every ffmpeg call bounded by -t and -fs (a runaway
output once filled the disk). Their first frames are black, so no poster is made.
`--variant small` writes the phones' copies of the top and UR get movies (the user's call, 2026-12-20, from a side-by-side
of four settings): 540 px wide at CRF 34 (the same 1.2M cap the approved samples had) -> gacha/top-movie-sm/ and
gacha/ur-get-sm/, about half the size (1453 -> 734 MB); src/gacha/movieVariant.ts picks which a visitor gets.

Usage (sandbox off for ffmpeg):
  uv run --group data python -I scripts/export_gacha_movies.py --set top urget [--only 1050323 1051901] [--width 720]
The dump is untrusted input: always run with `python -I`.
"""

from __future__ import annotations

import argparse
import json
import sqlite3
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_live_index import DATA  # noqa: E402
from export_story_movies import demux_usm, raw_name  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
CATALOG = DATA / "data-inspect" / "mega-metadata" / "ios" / "R2606002" / "manifest.sqlite"
RAW_7Z = DATA / "data-inspect" / "llll-assets-raw.7z"
RAW_DIR = DATA / "data-inspect" / "raw-usm"
MASTER = DATA / ".inspect-tmp" / "gam0454" / "dl" / "masterdata-decoded"
OUT = DATA / "public" / "assets" / "gacha"
INDEX = ROOT / "public" / "data" / "gacha_index.json"


def labels(set_name: str) -> list[tuple[str, str]]:
    """(raw label, output path under gacha/ without the extension)."""
    if set_name == "top":
        index = json.loads(INDEX.read_text())
        # and the select tickets' entries whose BgType is 0 (SelectTicketSeriesRecord.GetSelectTicketTopAnimeAddress,
        # picture_selectticket_top_<id:D7>.usm; 4030013), in the same folder: no ticket id is a gacha id
        return [(f"picture_gacha_top_{b['id']}.usm", f"top-movie/{b['id']}") for b in index["banners"] if b["bg"] == 0] + [
            (f"picture_selectticket_top_{t['id']:07d}.usm", f"top-movie/{t['id']}") for t in index.get("tickets", []) if t["bg"] == 0]
    if set_name == "urhome":
        # picture_ur_home_<card id>.usm: a card's art animated as the game's home screen shows it, a 4 s loop, for its
        # first card (before training) and the one after (…1); every one in the catalog
        con = sqlite3.connect(f"file:{CATALOG}?mode=ro", uri=True)
        labels = sorted(r[0] for r in con.execute("select label from record where label like 'picture_ur_home_%.usm'"))
        return [(label, f"ur-home/{label[16:-4]}") for label in labels]
    if set_name == "urget":
        # cardgetmoviesettings: Id (a carddatas id: series * 10 + evolution), CardInfoPositionType, …
        rows = (MASTER / "cardgetmoviesettings.tsv").read_text(encoding="utf-8").split("\n")[1:]
        series = sorted({int(r.split("\t")[0]) // 10 for r in rows if r})
        return [(f"picture_ur_get_{s:07d}_{part}.usm", f"ur-get/{s}_{part}") for s in series for part in ("in", "loop")]
    if set_name == "urtraining":
        # picture_ur_training_<series>_in / _loop.usm: the movie the training screen plays when a UR is trained, for
        # the card page (docs/card-viewer.md); every one in the catalog (354 cards)
        con = sqlite3.connect(f"file:{CATALOG}?mode=ro", uri=True)
        labels = sorted(r[0] for r in con.execute("select label from record where label like 'picture_ur_training_%.usm'"))
        return [(label, f"ur-training/{label[20:-4]}") for label in labels]
    raise SystemExit(f"unknown set {set_name}")


def extract(wanted: list[str], raw_dir: Path = RAW_DIR) -> dict[str, Path]:
    """The raw files for these labels, extracted from the 7z in one pass where they aren't already (into raw_dir; a
    file already in RAW_DIR is read from there)."""
    con = sqlite3.connect(f"file:{CATALOG}?mode=ro", uri=True)
    paths, missing = {}, []
    for label in wanted:
        row = con.execute("select checksum, size from record where label = ?", (label,)).fetchone()
        if row is None:
            print(f"[skip] {label} isn't in the catalog")
            continue
        name = raw_name(label, row[0], row[1])
        member = f"raw/{name[:2]}/{name}"
        paths[label] = RAW_DIR / member if (RAW_DIR / member).exists() else raw_dir / member
        if not paths[label].exists() or paths[label].stat().st_size != row[1]:
            missing.append(member)
    if missing:
        import py7zr  # data group

        print(f"extracting {len(missing)} files from {RAW_7Z.name} (one pass)")
        with py7zr.SevenZipFile(RAW_7Z, "r") as z:
            z.extract(path=raw_dir, targets=missing)
    return paths


def ffmpeg(cmd: list[str]) -> None:
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", *cmd], check=True)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--set", nargs="+", dest="sets", choices=["top", "urget", "urhome", "urtraining"], required=True)
    ap.add_argument("--only", nargs="*", help="just the outputs whose path contains one of these")
    ap.add_argument("--variant", choices=["full", "small"], default="full",
                    help="small: the phones' copies (540 px, CRF 34) into top-movie-sm/ and ur-get-sm/ (top and urget only)")
    ap.add_argument("--width", type=int, default=None, help="default 720 (540 for --variant small)")
    ap.add_argument("--crf", type=int, default=None, help="default 30 (34 for --variant small)")
    ap.add_argument("--maxrate", default="1.2M")
    ap.add_argument("--out", type=Path, default=OUT)
    ap.add_argument("--raw-dir", type=Path, default=RAW_DIR, help="where to extract raw files that RAW_DIR doesn't have")
    args = ap.parse_args()
    small = args.variant == "small"
    if small and not set(args.sets) <= {"top", "urget"}:
        ap.error("--variant small is for --set top and urget")
    args.width = (540 if small else 720) if args.width is None else args.width
    args.crf = (34 if small else 30) if args.crf is None else args.crf

    jobs = [(label, rel) for s in args.sets for label, rel in labels(s) if not args.only or any(o in rel for o in args.only)]
    paths = extract([label for label, _ in jobs], args.raw_dir)
    total_in = total_out = 0
    for label, rel in jobs:
        src = paths.get(label)
        if src is None or not src.exists():
            print(f"[skip] {label}: not in the dump")
            continue
        with tempfile.TemporaryDirectory() as tmp:
            video, audio = Path(tmp) / "video.h264", Path(tmp) / "audio.bin"
            vinfo, _ = demux_usm(src.read_bytes(), video, audio)
            if vinfo.get("mpeg_codec") != 5:
                raise SystemExit(f"{label}: video codec {vinfo.get('mpeg_codec')} isn't H.264")
            fps_n, fps_d = vinfo["framerate_n"], vinfo["framerate_d"]
            w, h = vinfo["disp_width"], vinfo["disp_height"]
            duration = vinfo["total_frames"] * fps_d / fps_n
            folder, name = rel.split("/", 1)
            dest = args.out / (f"{folder}-sm/{name}.mp4" if small else f"{rel}.mp4")
            dest.parent.mkdir(parents=True, exist_ok=True)
            out_w = min(args.width, w)
            cmd = ["-r", f"{fps_n}/{fps_d}", "-f", "h264", "-i", str(video), "-map", "0:v:0", "-an",
                   "-vf", f"crop={w}:{h}:0:0,scale={out_w}:-2:flags=lanczos",
                    "-c:v", "libx264", "-preset", "slow", "-crf", str(args.crf), "-profile:v", "high",
                    "-pix_fmt", "yuv420p", "-maxrate", args.maxrate, "-bufsize", "4M",
                    "-g", str(round(2 * fps_n / fps_d)), "-movflags", "+faststart",
                    "-t", f"{duration + 1:.3f}", "-fs", str(max(src.stat().st_size * 2, 10_000_000)), str(dest)]
            ffmpeg(cmd)
        total_in += src.stat().st_size
        total_out += dest.stat().st_size
        print(f"{label}: {w}x{h} {duration:.1f} s {fps_n / fps_d:.2f} fps "
              f"{src.stat().st_size / 1e6:.1f} MB -> {dest.relative_to(args.out)} {dest.stat().st_size / 1e6:.2f} MB")
    if total_in:
        print(f"{total_in / 1e6:.0f} MB in, {total_out / 1e6:.0f} MB out ({total_out / total_in:.0%})")


if __name__ == "__main__":
    main()
