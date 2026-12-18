#!/usr/bin/env python3
"""Export the movies the story scripts play ([動画表示 <name>]) for the reader, from the raw-asset dump.

The game (5.1.0) loads `<name>.usm` (VideoShowCommand.GetAssetName, RVA 0x41478E4: the command's string + ".usm"),
a CRI Sofdec movie played by CriManaMovieHelper on the story's StoryTransitionWindow (docs/story-reader.md, "Movies").
It's a raw file (resource_type 128, stored plain) in `llll-assets-raw.7z`, named by the resource catalog:
`raw/xx/<base32 MD5(BE64 checksum ‖ BE64 crc64(label) ‖ LEB128 size)>` (Catalog.Entry.GetRealName, RVA 0x4E4AF1C;
docs/game-data.md, "Decoding raw assets"). A USM is a chunk stream (@SFV video, @SFA audio, each chunk's payload
after its own header); the one movie the scripts use, story_movie_001, holds H.264 High 1920 x 1088 (shown at its
`disp_height` 1080) at 29.97 fps and CRI ADX stereo 48 kHz, unencrypted. ffmpeg reads both elementary streams.

Writes <out>/<name>.mp4 (H.264 High 1280 x 720 CRF 27 capped at 2 Mb/s, AAC 128 kb/s, +faststart so a phone starts
playing before the file is down) and the movie's play time to data_cache/story_movies.json, which the scenario build
waits out (VideoShowCommand.IsWaitPlayEnd is true, DoGetPlayTime = the movie's length).

Usage (sandbox off for ffmpeg):
  uv run --group data python -I scripts/export_story_movies.py [--raw data-inspect/llll-assets-raw.7z] \
      [--raw-dir data-inspect/raw-usm] [--out public/assets/story/movies]
The dump is untrusted input: always run with `python -I`.
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import json
import re
import sqlite3
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
STORY_DIR = ROOT / "data-inspect" / "story_main_txt"
CATALOG = ROOT / "data-inspect" / "mega-metadata" / "ios" / "R2606002" / "manifest.sqlite"
LAYOUT_PATH = ROOT / "data_cache" / "story_movies.json"

# HashLib.Crc64 (5.1.0 RVA 0x4EA54B0): CRC-64/ECMA, MSB-first, over the low byte of each UTF-16 unit
_POLY = 0x42F0E1EBA9EA3693
_TABLE = []
for _i in range(256):
    _c = _i << 56
    for _ in range(8):
        _c = ((_c << 1) ^ (_POLY if _c >> 63 else 0)) & 0xFFFFFFFFFFFFFFFF
    _TABLE.append(_c)


def crc64(s: str) -> int:
    c = 0
    for ch in s:
        c = (_TABLE[((c >> 56) ^ (ord(ch) & 0xFF)) & 0xFF] ^ (c << 8)) & 0xFFFFFFFFFFFFFFFF
    return c


def raw_name(label: str, checksum: int, size: int) -> str:
    """Catalog.Entry.GetRealName: the raw file's name in the dump."""
    leb = bytearray()
    v = size
    while True:
        b, v = v & 0x7F, v >> 7
        leb.append(b | (0x80 if v else 0))
        if not v:
            break
    u64 = lambda x: struct.pack(">Q", x & 0xFFFFFFFFFFFFFFFF)
    digest = hashlib.md5(u64(checksum) + u64(crc64(label)) + bytes(leb)).digest()
    return base64.b32encode(digest).decode().rstrip("=").lower()


def utf_table(b: bytes) -> list[dict]:
    """Rows of a CRI @UTF table (the USM header's VIDEO_HDRINFO / AUDIO_HDRINFO)."""
    if b[:4] != b"@UTF":
        raise ValueError("not a @UTF table")
    (size,) = struct.unpack_from(">I", b, 4)
    t = b[8 : 8 + size]
    _, rows_off, str_off, _, _, ncols, row_len, nrows = struct.unpack_from(">HHIIIHHI", t, 0)
    text = lambda o: t[str_off + o : t.index(b"\0", str_off + o)].decode("utf-8", "replace")
    fmts = {0: "B", 1: "b", 2: "H", 3: "h", 4: "I", 5: "i", 6: "Q", 7: "q", 8: "f", 9: "d", 0xA: "I", 0xB: "II"}
    p, cols = 24, []
    for _ in range(ncols):
        flags = t[p]
        (name,) = struct.unpack_from(">I", t, p + 1)
        p += 5
        typ, storage, fmt = flags & 0xF, flags & 0xF0, ">" + fmts[flags & 0xF]
        const = None
        if storage == 0x30:  # constant: stored in the column list
            const = struct.unpack_from(fmt, t, p)
            p += struct.calcsize(fmt)
        cols.append((text(name), typ, storage, fmt, const))
    rows = []
    for r in range(nrows):
        q, row = rows_off + r * row_len, {}
        for name, typ, storage, fmt, const in cols:
            if storage == 0x50:  # per row
                v = struct.unpack_from(fmt, t, q)
                q += struct.calcsize(fmt)
            elif storage == 0x30:
                v = const
            else:
                continue
            row[name] = text(v[0]) if typ == 0xA else v[0] if len(v) == 1 else v
        rows.append(row)
    return rows


def demux_usm(data: bytes, video_out: Path, audio_out: Path) -> tuple[dict, dict]:
    """Split a USM into its first video and audio elementary streams; returns (VIDEO_HDRINFO, AUDIO_HDRINFO)."""
    pos, vinfo, ainfo = 0, {}, {}
    with open(video_out, "wb") as fv, open(audio_out, "wb") as fa:
        while pos + 32 <= len(data):
            sig = data[pos : pos + 4]
            (size,) = struct.unpack_from(">I", data, pos + 4)
            header_len, (padding,), channel, kind = data[pos + 9], struct.unpack_from(">H", data, pos + 10), data[pos + 12], data[pos + 15] & 3
            payload = data[pos + 8 + header_len : pos + 8 + size - padding]
            if channel == 0 and sig in (b"@SFV", b"@SFA"):
                if kind == 0:  # stream data
                    (fv if sig == b"@SFV" else fa).write(payload)
                elif kind == 1 and payload[:4] == b"@UTF":  # header
                    rows = utf_table(payload)
                    if sig == b"@SFV":
                        vinfo = rows[0]
                    else:
                        ainfo = rows[0]
            pos += 8 + size
    return vinfo, ainfo


def raw_file(label: str, raw_dir: Path, raw_7z: Path | None) -> Path:
    con = sqlite3.connect(f"file:{CATALOG}?mode=ro", uri=True)
    row = con.execute("select checksum, size from record where label = ?", (label,)).fetchone()
    if row is None:
        raise SystemExit(f"{label} isn't in the catalog {CATALOG}")
    name = raw_name(label, row[0], row[1])
    member = f"raw/{name[:2]}/{name}"
    path = raw_dir / member
    if not path.exists():
        if raw_7z is None:
            raise SystemExit(f"{label}: {path} isn't there; pass --raw <llll-assets-raw.7z> to extract it")
        import py7zr  # data group

        print(f"  extracting {member} from {raw_7z.name}")
        with py7zr.SevenZipFile(raw_7z, "r") as z:
            z.extract(path=raw_dir, targets=[member])
    if path.stat().st_size != row[1]:
        raise SystemExit(f"{label}: {path} is {path.stat().st_size} bytes, the catalog says {row[1]}")
    return path


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--raw", type=Path, default=ROOT / "data-inspect" / "llll-assets-raw.7z")
    ap.add_argument("--raw-dir", type=Path, default=ROOT / "data-inspect" / "raw-usm",
                    help="where raw files are (raw/xx/<name>), and extracted to")
    ap.add_argument("--out", type=Path, default=ROOT / "public" / "assets" / "story" / "movies")
    args = ap.parse_args()

    names = sorted({m.group(1) for p in STORY_DIR.glob("story_main_*.txt")
                    for m in re.finditer(r"^\[動画表示\s+([^\s\]]+)", p.read_text(encoding="utf-8-sig"), re.M)})
    print(f"{len(names)} movie(s) in the scripts: {', '.join(names)}")
    layouts = json.loads(LAYOUT_PATH.read_text()) if LAYOUT_PATH.exists() else {}
    args.out.mkdir(parents=True, exist_ok=True)
    for name in names:
        src = raw_file(f"{name}.usm", args.raw_dir, args.raw if args.raw.exists() else None)
        with tempfile.TemporaryDirectory() as tmp:
            video, audio = Path(tmp) / "video.h264", Path(tmp) / "audio.adx"
            vinfo, ainfo = demux_usm(src.read_bytes(), video, audio)
            if vinfo.get("mpeg_codec") != 5:  # 5 = H.264; VP9 / Sofdec Prime movies would need another decoder
                raise SystemExit(f"{name}: video codec {vinfo.get('mpeg_codec')} isn't H.264")
            fps_n, fps_d = vinfo["framerate_n"], vinfo["framerate_d"]
            w, h = vinfo["disp_width"], vinfo["disp_height"]
            dest = args.out / f"{name}.mp4"
            cmd = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
                   "-r", f"{fps_n}/{fps_d}", "-f", "h264", "-i", str(video)]
            if audio.stat().st_size:
                cmd += ["-f", "adx" if ainfo.get("audio_codec") == 2 else "hca", "-i", str(audio)]
            cmd += ["-map", "0:v:0", *(["-map", "1:a:0"] if audio.stat().st_size else []),
                    "-vf", f"crop={w}:{h}:0:0,scale=1280:720:flags=lanczos",
                    "-c:v", "libx264", "-preset", "slow", "-crf", "27", "-profile:v", "high", "-level", "3.1",
                    "-pix_fmt", "yuv420p", "-maxrate", "2M", "-bufsize", "4M", "-g", "60",
                    "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", str(dest)]
            subprocess.run(cmd, check=True)
        duration = round(vinfo["total_frames"] * fps_d / fps_n, 3)
        layouts[name] = {"file": f"story/movies/{name}.mp4", "durationSec": duration, "width": w, "height": h,
                         "audio": bool(ainfo)}
        print(f"  {name}: {w} x {h}, {vinfo['total_frames']} frames at {fps_n / fps_d:.3f} fps = {duration} s, "
              f"audio {ainfo.get('num_channels')} ch {ainfo.get('sampling_rate')} Hz -> {dest} "
              f"({dest.stat().st_size / 1e6:.1f} MB)")
    LAYOUT_PATH.write_text(json.dumps(layouts, ensure_ascii=False, indent=1) + "\n")
    print(f"wrote {LAYOUT_PATH.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
