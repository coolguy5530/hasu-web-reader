#!/usr/bin/env python3
"""Decode the game's rhythm-game chart `.bytes` files into JSON.

How the game loads and parses charts (client 5.1.0 `libil2cpp.so` / `dump.cs`):
1. Label (`RhythmGameAddresses.Chart.Address`, RVA `0x4996E04`):
   `rhythmgame_chart_{musicsId}_{difficulty:D2}.bytes` where difficulty is
   1=Normal, 2=Hard, 3=Expert, 4=Master (`MusicScoreDifficulty`), plus
   `rhythmgame_chart_system_preview.bytes` (timing/options preview).
2. Raw asset naming (`Catalog.Entry.GetRealName`, RVA `0x4E4AF1C`):
   `raw/xx/<lowercase unpadded base32(MD5(BE64 checksum || BE64 crc64(label) || LEB128 size))>`
   using `manifest.sqlite` (`record(label, size, checksum, seed)`).
3. Layer 1 — Hailstorm `EncodedBin0File` (`resource_type == 192`, `AssetDecoder.DecodeRaw`,
   RVA `0x4EA2BE0`): SHA-256 over `DECODE_RAW_BLOB(64B) || BE64(seed & 0x7fff…) ||
   BE64(crc64(label)) || BE32(crc32("raw")) || LEB128(size)` gives AES-128 key `[0:16]` and
   IV `[16:32]`. Decrypt AES-128-CBC/PKCS7, then decompress an LZ4 frame.
4. Layer 2 — `ChartResolver.ToBuildData` (RVA `0x4AF1984`) calls `DeflateCompressor.Decompress`
   (RVA `0x4C3E52C`, `System.IO.Compression.DeflateStream` = raw RFC 1951 deflate,
   `zlib.decompress(data, -15)`) to obtain a UTF-8 JSON string, then deserializes it with
   `JsonUtility.FromJson<ChartBuildData>` (RVA `0x56FB3B4` -> `0x8AE7614`).
5. Fields (`ChartBuildData`, `ChartNoteUnit`, `ChartBpmUnit`, `NoteFlagsResolver` RVA `0x4990570`):
   - Top-level JSON: `Notes`, `Bpms` (`[{Bpm, Time}]`), plus authoring fields `Beats`
     (`[{Numerator, Denominator, Time}]`) and `Offset` (already baked into note/BPM times;
     ignored by `ChartBuildData` at runtime).
   - `ChartNoteUnit`: `Uid` (ushort), `just` (string -> float seconds), `holds` (string[] ->
     float[] tick/end seconds), `Flags` (ulong bitfield, 28 bits used):
       bits  0..3  (4b): Type  (NoteTypes: 0=Single, 1=Hold, 2=Flick, 3=Trace)
       bits  4..9  (6b): R1Raw (start right sub-lane, 0..59)
       bits 10..15 (6b): R2Raw (end right sub-lane for Hold, 0..59; 0 for non-Hold)
       bits 16..21 (6b): L1Raw (start left sub-lane, 0..59; always L1Raw < R1Raw)
       bits 22..27 (6b): L2Raw (end left sub-lane for Hold, 0..59; 0 for non-Hold)
   - Lane coordinates (`SlopeResolver`, RVA `0x4C31028`): 60 sub-lanes `0..59` left-to-right,
     symmetric about pivot `29.5` (`RhythmGameConsts.Mirror`: `59 - x`).
   - Combined hold/slide chains (`ChartResolver.Prepare`, RVA `0x4AF11A4`;
     `RhythmGameConsts.IsCombine`, RVA `0x4996FAC`; `GetHolds`, RVA `0x49970CC`):
     Consecutive Hold segments where `next.Uid > prev.Uid`, `prev.L2 == next.L1`,
     `prev.R2 == next.R1`, and `|prev.holds[-1] - next.just| < 0.0001` are chained via
     `Prev`/`Next`; the chain head's `Holds` is regenerated at half-beat (`30 / bpm`) intervals
     from `head.just` to `tail.holds[-1]` (dropping the last mid-tick if `trunc(|end - tick| * 10000) <= 1`).
   - `AllNoteSize` (`ChartResolver.Inject`, RVA `0x4AF0CF8`):
     `sum(1 + len(Holds) for note in notes if note.Prev is None)`.

Outputs go to a git-ignored directory (default `.inspect-tmp/charts/`). Never commit decoded
charts. The dump is untrusted input: always run with `python -I`.

Usage:
  uv run --group data python -I scripts/decode_charts.py 405129
  uv run --group data python -I scripts/decode_charts.py rhythmgame_chart_405129_04.bytes
  uv run --group data python -I scripts/decode_charts.py 405129:1 405129:2 405129:3 405129:4
  uv run --group data python -I scripts/decode_charts.py --all
"""
from __future__ import annotations

import argparse
import base64
import csv
import hashlib
import json
import re
import sqlite3
import struct
import sys
import zlib
from pathlib import Path
from typing import Any

import lz4.frame
import numpy as np
from Cryptodome.Cipher import AES
from Cryptodome.Util.Padding import unpad

ROOT = Path(__file__).resolve().parent.parent

# HashLib.Crc64 (5.1.0 RVA 0x4EA54B0): CRC-64/ECMA, MSB-first, low byte of each UTF-16 char.
_CRC64_POLY = 0x42F0E1EBA9EA3693
_CRC64_TABLE: list[int] = []
for _i in range(256):
    _c = _i << 56
    for _ in range(8):
        _c = ((_c << 1) ^ (_CRC64_POLY if _c >> 63 else 0)) & 0xFFFFFFFFFFFFFFFF
    _CRC64_TABLE.append(_c)

# AssetDecoder.DecodeRaw (5.1.0 RVA 0x4EA2BE0) 64-byte FieldRVA prefix
# (global-metadata.dat fieldDefaultValues entry 5121, dataIndex 720928).
DECODE_RAW_BLOB = bytes.fromhex(
    "c34ea77df4976cd8907096fa47bb97e61852305892494e3692ba0c7eb434f022"
    "c549c96cf7ca0ee1b6ba7f203b6c76e8679699ce9c44af7b1cb000173a515938"
)

NOTE_TYPE_NAMES = {
    0: "single",
    1: "hold",
    2: "flick",
    3: "trace",
}

DIFFICULTY_NAMES = {
    1: "Normal",
    2: "Hard",
    3: "Expert",
    4: "Master",
}

LANE_COUNT = 60
CHART_LABEL_RE = re.compile(r"^rhythmgame_chart_(\d+)_(\d{2})\.bytes$")


def find_main_repo(start: Path) -> Path:
    """Resolve the main checkout root when running from a git worktree."""
    git_path = start / ".git"
    if git_path.is_file():
        text = git_path.read_text(encoding="utf-8").strip()
        if text.startswith("gitdir:"):
            gitdir = Path(text.split(":", 1)[1].strip())
            if not gitdir.is_absolute():
                gitdir = (start / gitdir).resolve()
            # <main>/.git/worktrees/<name> -> <main>
            if gitdir.parent.name == "worktrees" and gitdir.parent.parent.name == ".git":
                return gitdir.parent.parent.parent
    return start


def crc64(s: str) -> int:
    c = 0
    for ch in s:
        c = (_CRC64_TABLE[((c >> 56) ^ (ord(ch) & 0xFF)) & 0xFF] ^ (c << 8)) & 0xFFFFFFFFFFFFFFFF
    return c


def _vlq(v: int) -> bytes:
    out = bytearray()
    while True:
        b = v & 0x7F
        v >>= 7
        out.append(b | (0x80 if v else 0))
        if not v:
            return bytes(out)


def _be64(v: int) -> bytes:
    return struct.pack(">Q", v & 0xFFFFFFFFFFFFFFFF)


def real_name(label: str, checksum: int, size: int) -> str:
    """Catalog.Entry.GetRealName (5.1.0 RVA 0x4E4AF1C)."""
    h = hashlib.md5(_be64(checksum) + _be64(crc64(label)) + _vlq(size)).digest()
    return base64.b32encode(h).decode("ascii").rstrip("=").lower()


def decode_hailstorm_raw(data: bytes, label: str, seed: int, size: int) -> bytes:
    """AssetDecoder.DecodeRaw (5.1.0 RVA 0x4EA2BE0): AES-128-CBC/PKCS7 + LZ4 frame."""
    buf = (
        DECODE_RAW_BLOB
        + _be64(seed & 0x7FFFFFFFFFFFFFFF)
        + _be64(crc64(label))
        + struct.pack(">I", zlib.crc32(b"raw"))
        + _vlq(size)
    )
    h = hashlib.sha256(buf).digest()
    plain = unpad(AES.new(h[:16], AES.MODE_CBC, h[16:32]).decrypt(data), 16)
    return lz4.frame.decompress(plain)


def decompress_chart_json(hailstorm_payload: bytes) -> dict[str, Any]:
    """ChartResolver.ToBuildData -> DeflateCompressor.Decompress (raw RFC 1951 deflate -> UTF-8 JSON)."""
    text = zlib.decompress(hailstorm_payload, -15).decode("utf-8")
    return json.loads(text)


def _f32(x: float) -> np.float32:
    return np.float32(x)


def _loose_equals(a: float, b: float) -> bool:
    """RhythmGameConsts.LooseEquals (RVA 0x4996ECC): |a - b| < 0.0001f (NoteError)."""
    return abs(float(_f32(a)) - float(_f32(b))) < float(_f32(0.0001))


def _bpm_at(bpms: list[dict[str, Any]], time_s: float) -> int:
    """RhythmGameConsts.Get(IEnumerable<IBpmUnit>, float) (RVA 0x49973C0)."""
    t32 = _f32(time_s)
    cur = bpms[0]
    for b in bpms:
        if _f32(b["Time"]) <= t32:
            cur = b
    return int(cur["Bpm"])


def _get_holds(start: float, end: float, bpms: list[dict[str, Any]]) -> list[float]:
    """Exact float32 port of RhythmGameConsts.GetHolds (RVA 0x49970CC)."""
    s = _f32(start)
    e = _f32(end)
    holds: list[float] = []
    if s < e:
        while True:
            bpm = _bpm_at(bpms, float(s))
            step = _f32(_f32(60.0) / _f32(bpm)) * _f32(0.5)
            s = _f32(s + step)
            if s > e or _loose_equals(float(s), float(e)):
                break
            holds.append(float(s))
            if not (s < e):
                break
        if holds:
            diff = abs(float(e) - float(_f32(holds[-1])))
            prod = _f32(_f32(diff) * _f32(10000.0))
            if not np.isinf(prod) and int(prod) <= 1:
                holds.pop()
    holds.append(float(e))
    return holds


def _build_beat_map(bpms: list[dict[str, Any]]) -> list[tuple[float, int, float]]:
    """Precompute (start_time, bpm, start_beat) tuples for time -> beat conversion."""
    ordered = sorted(bpms, key=lambda b: float(b["Time"]))
    result: list[tuple[float, int, float]] = []
    cur_beat = 0.0
    prev_t = float(ordered[0]["Time"])
    prev_bpm = int(ordered[0]["Bpm"])
    for i, b in enumerate(ordered):
        t = float(b["Time"])
        bpm = int(b["Bpm"])
        if i > 0:
            cur_beat += (t - prev_t) * prev_bpm / 60.0
        result.append((t, bpm, cur_beat))
        prev_t, prev_bpm = t, bpm
    return result


def time_to_beat(t: float, beat_map: list[tuple[float, int, float]]) -> float:
    """Convert time in seconds to cumulative quarter-note beats from Bpms[0].Time."""
    t0, bpm, b0 = beat_map[0]
    for st, sbpm, sb in beat_map:
        if st <= t + 1e-6:
            t0, bpm, b0 = st, sbpm, sb
        else:
            break
    return b0 + (t - t0) * bpm / 60.0


def unpack_flags(flags: int) -> tuple[int, int, int, int, int]:
    """NoteFlagsResolver..ctor (5.1.0 RVA 0x4990570) bit layout."""
    if flags >> 28:
        raise ValueError(f"Unexpected high bits in note Flags: {flags:#x}")
    note_type = flags & 0xF
    r1 = (flags >> 4) & 0x3F
    r2 = (flags >> 10) & 0x3F
    l1 = (flags >> 16) & 0x3F
    l2 = (flags >> 22) & 0x3F
    return note_type, l1, r1, l2, r2


def decode_chart_object(
    raw_obj: dict[str, Any],
    label: str,
    *,
    music_meta: dict[int, dict[str, Any]] | None = None,
    score_meta: dict[int, dict[int, tuple[int, int]]] | None = None,
) -> dict[str, Any]:
    """Decode raw ChartBuildData JSON into structured notes, BPMs, time signatures, and combo count."""
    bpms_raw = raw_obj["Bpms"]
    beats_raw = raw_obj.get("Beats", [])
    offset = round(float(raw_obj.get("Offset", 0.0)), 6)
    beat_map = _build_beat_map(bpms_raw)

    # 1. Unpack raw ChartNoteUnit entries (ChartNoteUnit.OnAfterDeserialize + NoteFlagsResolver)
    raw_notes: list[dict[str, Any]] = []
    for n in raw_obj["Notes"]:
        ntype, l1, r1, l2, r2 = unpack_flags(int(n["Flags"]))
        if ntype not in NOTE_TYPE_NAMES:
            raise ValueError(f"{label}: unknown note type {ntype} on Uid {n['Uid']}")
        just = float(_f32(float(n["just"])))
        holds = [float(_f32(float(h))) for h in n["holds"]]
        raw_notes.append(
            {
                "uid": int(n["Uid"]),
                "type_id": ntype,
                "l1": l1,
                "r1": r1,
                "l2": l2,
                "r2": r2,
                "just": just,
                "holds": holds,
                "prev": None,
                "next": None,
            }
        )

    # 2. Link combined hold/slide chains (ChartResolver.Prepare, RVA 0x4AF11A4).
    # Bucket holds by (l1, r1) in array order to match C# Array.Find's first-match semantics in O(N).
    holds_by_start_span: dict[tuple[int, int], list[dict[str, Any]]] = {}
    for n in raw_notes:
        if n["type_id"] == 1:
            holds_by_start_span.setdefault((n["l1"], n["r1"]), []).append(n)

    for p in raw_notes:
        if p["type_id"] != 1 or not p["holds"]:
            continue
        p_end = p["holds"][-1]
        for q in holds_by_start_span.get((p["l2"], p["r2"]), ()):
            if q["uid"] > p["uid"] and _loose_equals(p_end, q["just"]):
                p["next"] = q
                q["prev"] = p
                break

    # 3. Regenerate combined hold ticks on chain heads (ChartResolver.Prepare -> RhythmGameConsts.GetHolds)
    for p in raw_notes:
        if p["prev"] is None and p["next"] is not None:
            tail = p
            while tail["next"] is not None:
                tail = tail["next"]
            p["holds"] = _get_holds(p["just"], tail["holds"][-1], bpms_raw)

    # 4. Build clean output notes (one entry per playable note / hold chain, Prev == None)
    all_note_size = 0
    out_notes: list[dict[str, Any]] = []
    for p in raw_notes:
        if p["prev"] is not None:
            continue
        ntype = p["type_id"]
        t_start = round(p["just"], 6)
        b_start = round(time_to_beat(p["just"], beat_map), 6)
        l1, r1 = p["l1"], p["r1"]

        entry: dict[str, Any] = {
            "uid": p["uid"],
            "type": NOTE_TYPE_NAMES[ntype],
            "typeId": ntype,
            "time": t_start,
            "beat": b_start,
            "laneLeft": l1,
            "laneRight": r1,
            "laneCenter": (l1 + r1) / 2.0,
            "laneWidth": r1 - l1 + 1,
        }

        if ntype == 1:
            # Walk segments to capture full piecewise-linear slide geometry
            segs: list[dict[str, Any]] = []
            cur = p
            while cur is not None:
                seg_end = cur["holds"][-1] if cur["next"] is None else cur["next"]["just"]
                segs.append(
                    {
                        "uid": cur["uid"],
                        "time": round(cur["just"], 6),
                        "beat": round(time_to_beat(cur["just"], beat_map), 6),
                        "endTime": round(seg_end, 6),
                        "endBeat": round(time_to_beat(seg_end, beat_map), 6),
                        "laneLeft": cur["l1"],
                        "laneRight": cur["r1"],
                        "endLaneLeft": cur["l2"],
                        "endLaneRight": cur["r2"],
                    }
                )
                cur = cur["next"]

            tail_seg = segs[-1]
            t_end = round(p["holds"][-1], 6)
            b_end = round(time_to_beat(p["holds"][-1], beat_map), 6)
            el, er = tail_seg["endLaneLeft"], tail_seg["endLaneRight"]
            curved = len(segs) > 1 or any(
                s["laneLeft"] != s["endLaneLeft"] or s["laneRight"] != s["endLaneRight"] for s in segs
            )
            entry.update(
                {
                    "endTime": t_end,
                    "endBeat": b_end,
                    "duration": round(t_end - t_start, 6),
                    "endLaneLeft": el,
                    "endLaneRight": er,
                    "endLaneCenter": (el + er) / 2.0,
                    "endLaneWidth": er - el + 1,
                    "curved": curved,
                    "holdTicks": [round(h, 6) for h in p["holds"]],
                    "segments": segs,
                }
            )
            all_note_size += 1 + len(p["holds"])
        else:
            all_note_size += 1

        out_notes.append(entry)

    out_notes.sort(key=lambda x: (x["time"], x["uid"]))

    out: dict[str, Any] = {
        "format": "rhythm-chart/1",
        "label": label,
    }
    m = CHART_LABEL_RE.match(label)
    if m:
        mid, diff = int(m.group(1)), int(m.group(2))
        out["musicId"] = mid
        if music_meta and mid in music_meta:
            out["title"] = music_meta[mid]["title"]
            out["soundId"] = music_meta[mid]["soundId"]
            out["playTimeMs"] = music_meta[mid]["playTimeMs"]
        out["difficulty"] = diff
        out["difficultyName"] = DIFFICULTY_NAMES.get(diff, str(diff))
        if score_meta and mid in score_meta and diff in score_meta[mid]:
            lvl, expected_combo = score_meta[mid][diff]
            out["level"] = lvl
            out["expectedMaxCombo"] = expected_combo

    out["maxCombo"] = all_note_size
    out["rawSegmentCount"] = len(raw_notes)
    out["noteCount"] = len(out_notes)
    out["laneCount"] = LANE_COUNT
    out["offset"] = offset
    out["bpms"] = [
        {
            "bpm": int(b["Bpm"]),
            "time": round(float(b["Time"]), 6),
            "beat": round(time_to_beat(float(b["Time"]), beat_map), 6),
        }
        for b in sorted(bpms_raw, key=lambda x: float(x["Time"]))
    ]
    out["beats"] = [
        {
            "numerator": int(b["Numerator"]),
            "denominator": int(b["Denominator"]),
            "time": round(float(b["Time"]), 6),
            "beat": round(time_to_beat(float(b["Time"]), beat_map), 6),
        }
        for b in sorted(beats_raw, key=lambda x: float(x["Time"]))
    ]
    out["notes"] = out_notes
    return out


def load_masterdata(masterdata_dir: Path) -> tuple[dict[int, dict[str, Any]], dict[int, dict[int, tuple[int, int]]]]:
    """Read musics.tsv and musicscores.tsv if present."""
    music_meta: dict[int, dict[str, Any]] = {}
    score_meta: dict[int, dict[int, tuple[int, int]]] = {}

    musics_tsv = masterdata_dir / "musics.tsv"
    if musics_tsv.is_file():
        with open(musics_tsv, encoding="utf-8") as f:
            for row in list(csv.reader(f, delimiter="\t", quoting=csv.QUOTE_NONE))[1:]:
                if len(row) >= 18 and row[0].isdigit():
                    music_meta[int(row[0])] = {
                        "title": row[2],
                        "soundId": int(row[5]),
                        "playTimeMs": int(row[17]),
                    }

    scores_tsv = masterdata_dir / "musicscores.tsv"
    if scores_tsv.is_file():
        with open(scores_tsv, encoding="utf-8") as f:
            for row in list(csv.reader(f, delimiter="\t", quoting=csv.QUOTE_NONE))[1:]:
                if len(row) >= 9 and row[0].isdigit():
                    score_meta[int(row[0])] = {
                        1: (int(row[1]), int(row[5])),
                        2: (int(row[2]), int(row[6])),
                        3: (int(row[3]), int(row[7])),
                        4: (int(row[4]), int(row[8])),
                    }

    return music_meta, score_meta


def extract_missing_from_7z(raw_7z: Path, raw_dir: Path, needed_members: set[str]) -> None:
    """Stream llll-assets-raw.7z in one pass to extract only missing chart members."""
    import py7zr
    from py7zr.io import Py7zIO, WriterFactory

    class _FilterWriter(Py7zIO):
        def __init__(self, dest: Path | None):
            self.fh = None
            self.n = 0
            if dest is not None:
                dest.parent.mkdir(parents=True, exist_ok=True)
                self.fh = open(dest, "wb")

        def write(self, s):
            self.n += len(s)
            if self.fh is not None:
                self.fh.write(s)
            return len(s)

        def read(self, size=None):
            return b""

        def seek(self, offset, whence=0):
            return 0

        def flush(self):
            pass

        def size(self):
            return self.n

        def close(self):
            if self.fh is not None:
                self.fh.close()
                self.fh = None

    class _FilterFactory(WriterFactory):
        def __init__(self):
            self.kept = 0

        def create(self, filename):
            if filename in needed_members:
                self.kept += 1
                return _FilterWriter(raw_dir / filename)
            return _FilterWriter(None)

    print(f"Extracting {len(needed_members)} missing chart file(s) from {raw_7z.name} (solid archive, one pass)...")
    factory = _FilterFactory()
    with py7zr.SevenZipFile(raw_7z, "r") as z:
        z.extractall(factory=factory)
    print(f"Extracted {factory.kept}/{len(needed_members)} files -> {raw_dir}")


def resolve_targets(
    con: sqlite3.Connection, targets: list[str], decode_all: bool, difficulty: int | None
) -> list[tuple[str, int, int, int]]:
    """Resolve CLI targets (labels, musicIds, musicId:diff, or --all) into manifest rows."""
    all_rows = con.execute(
        "select label, size, checksum, seed from record where label like 'rhythmgame_chart_%.bytes' order by label"
    ).fetchall()
    by_label = {r[0]: r for r in all_rows}

    if decode_all:
        selected = list(all_rows)
    else:
        selected = []
        seen: set[str] = set()
        for t in targets:
            if t in by_label:
                if t not in seen:
                    seen.add(t)
                    selected.append(by_label[t])
                continue
            m = re.match(r"^(\d+)(?:[:_](\d{1,2}))?$", t)
            if not m:
                raise SystemExit(f"Unknown target {t!r}: give a chart label, musicId (e.g. 405129), or musicId:diff")
            mid = int(m.group(1))
            diffs = [int(m.group(2))] if m.group(2) else [1, 2, 3, 4]
            matched_any = False
            for d in diffs:
                lbl = f"rhythmgame_chart_{mid}_{d:02d}.bytes"
                if lbl in by_label:
                    matched_any = True
                    if lbl not in seen:
                        seen.add(lbl)
                        selected.append(by_label[lbl])
            if not matched_any:
                raise SystemExit(f"No chart records in manifest for {t!r}")

    if difficulty is not None:
        suffix = f"_{difficulty:02d}.bytes"
        selected = [r for r in selected if r[0].endswith(suffix)]

    return selected


def shared_cache(main_root: Path, name: str) -> Path:
    """`.inspect-tmp/charts/<name>`: the main checkout's when it has one (worktrees share it), else this worktree's."""
    shared = main_root / ".inspect-tmp" / "charts" / name
    return shared if shared.is_dir() else ROOT / ".inspect-tmp" / "charts" / name


def main() -> None:
    main_root = find_main_repo(ROOT)
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("targets", nargs="*", help="chart labels, musicIds (e.g. 405129), or musicId:diff (e.g. 405129:4)")
    ap.add_argument("--all", action="store_true", help="decode all rhythmgame_chart_*.bytes in the manifest")
    ap.add_argument("--difficulty", type=int, choices=[1, 2, 3, 4], help="filter to one difficulty (1..4)")
    ap.add_argument(
        "--manifest",
        type=Path,
        default=main_root / "data-inspect" / "mega-metadata" / "ios" / "R2606002" / "manifest.sqlite",
        help="path to R2606002 manifest.sqlite",
    )
    ap.add_argument(
        "--raw",
        type=Path,
        default=main_root / "data-inspect" / "llll-assets-raw.7z",
        help="path to llll-assets-raw.7z (used only if files are missing from --raw-dir)",
    )
    ap.add_argument(
        "--raw-dir",
        type=Path,
        default=shared_cache(main_root, "raw"),
        help="cache directory holding extracted encrypted raw/xx/<name> files (default: the main checkout's, if it has one)",
    )
    ap.add_argument(
        "--masterdata",
        type=Path,
        default=main_root / ".inspect-tmp" / "gam0454" / "dl" / "masterdata-decoded",
        help="decoded masterdata directory (musics.tsv, musicscores.tsv) for metadata and MaxCombo verification",
    )
    ap.add_argument(
        "--out",
        type=Path,
        default=ROOT / ".inspect-tmp" / "charts",
        help="output directory for decoded JSON files (must be git-ignored)",
    )
    ap.add_argument("--pretty", action="store_true", help="pretty-print output JSON")
    ap.add_argument("--write-index", action="store_true", help="write index.json summarizing every chart (needs --all, every difficulty)")
    ap.add_argument("--no-verify", action="store_true", help="do not fail if maxCombo differs from musicscores.tsv")
    args = ap.parse_args()

    if not args.all and not args.targets:
        ap.error("specify one or more targets (e.g. 405129) or --all")
    if args.write_index and (not args.all or args.difficulty):
        ap.error("--write-index lists every chart: run it with --all and no --difficulty")

    if not args.manifest.is_file():
        raise SystemExit(f"manifest not found: {args.manifest}")

    con = sqlite3.connect(f"file:{args.manifest}?mode=ro", uri=True)
    selected = resolve_targets(con, args.targets, args.all, args.difficulty)
    if not selected:
        raise SystemExit("No matching chart records selected.")

    # Check which encrypted raw files need extracting from llll-assets-raw.7z
    members: dict[str, tuple[str, int, int, int]] = {}
    missing: set[str] = set()
    for lbl, size, checksum, seed in selected:
        rn = real_name(lbl, checksum, size)
        member = f"raw/{rn[:2]}/{rn}"
        members[lbl] = (member, size, checksum, seed)
        p = args.raw_dir / member
        if not p.is_file() or p.stat().st_size != size:
            missing.add(member)

    if missing:
        if not args.raw.is_file():
            raise SystemExit(f"{len(missing)} raw file(s) missing from {args.raw_dir}, and {args.raw} not found")
        extract_missing_from_7z(args.raw, args.raw_dir, missing)

    music_meta, score_meta = load_masterdata(args.masterdata)
    song_titles_en: dict[str, str] = {}
    en_path = ROOT / "data_cache" / "hasu_song_titles.json"
    if en_path.is_file():
        song_titles_en = json.loads(en_path.read_text(encoding="utf-8"))

    args.out.mkdir(parents=True, exist_ok=True)

    verified = 0
    mismatches: list[tuple[str, int, int]] = []
    songs_index: dict[int, dict[str, Any]] = {}
    preview_entry: dict[str, Any] | None = None
    for lbl, size, checksum, seed in selected:
        member = members[lbl][0]
        enc_path = args.raw_dir / member
        enc_bytes = enc_path.read_bytes()
        if len(enc_bytes) != size:
            raise SystemExit(f"{lbl}: expected {size} bytes, got {len(enc_bytes)}")

        hailstorm_payload = decode_hailstorm_raw(enc_bytes, lbl, seed, size)
        raw_obj = decompress_chart_json(hailstorm_payload)
        chart = decode_chart_object(raw_obj, lbl, music_meta=music_meta, score_meta=score_meta)

        if "expectedMaxCombo" in chart:
            if chart["maxCombo"] == chart["expectedMaxCombo"]:
                verified += 1
            else:
                mismatches.append((lbl, chart["maxCombo"], chart["expectedMaxCombo"]))

        out_name = lbl.removesuffix(".bytes") + ".json"
        out_path = args.out / out_name
        if args.pretty:
            out_path.write_text(json.dumps(chart, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        else:
            out_path.write_text(json.dumps(chart, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

        if "musicId" in chart:
            mid = chart["musicId"]
            rec = songs_index.setdefault(
                mid,
                {
                    "musicId": mid,
                    "title": chart.get("title"),
                    "titleEn": song_titles_en.get(chart.get("title", "")),
                    "soundId": chart.get("soundId"),
                    "playTimeMs": chart.get("playTimeMs"),
                    "bpms": chart["bpms"],
                    "difficulties": {},
                },
            )
            if chart["difficulty"] == 4:
                rec["bpms"] = chart["bpms"]
            rec["difficulties"][str(chart["difficulty"])] = {
                "file": out_name,
                "name": chart["difficultyName"],
                "level": chart.get("level"),
                "maxCombo": chart["maxCombo"],
                "noteCount": chart["noteCount"],
            }
        elif lbl == "rhythmgame_chart_system_preview.bytes":
            preview_entry = {
                "file": out_name,
                "noteCount": chart["noteCount"],
                "bpms": chart["bpms"],
            }

        if len(selected) <= 20:
            title = f" ({chart['title']})" if "title" in chart else ""
            diff_str = f" {chart['difficultyName']} Lv.{chart.get('level', '?')}" if "difficultyName" in chart else ""
            bpms_str = ",".join(str(b["bpm"]) for b in chart["bpms"])
            print(
                f"  {out_name}{title}{diff_str}: "
                f"{chart['noteCount']} notes ({chart['rawSegmentCount']} raw segs), "
                f"maxCombo={chart['maxCombo']}, BPM={bpms_str}"
            )

    if args.write_index:
        index_obj: dict[str, Any] = {
            "format": "rhythm-chart-index/1",
            "songCount": len(songs_index),
            "chartCount": len(selected),
            "songs": [songs_index[k] for k in sorted(songs_index)],
        }
        if preview_entry is not None:
            index_obj["preview"] = preview_entry
        idx_path = args.out / "index.json"
        idx_path.write_text(json.dumps(index_obj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        print(f"Wrote {idx_path} ({len(songs_index)} songs, {len(selected)} charts)")

    print(f"Decoded {len(selected)} chart(s) -> {args.out} (MaxCombo verified: {verified}/{len(selected)})")
    if mismatches:
        msg = f"MaxCombo mismatch on {len(mismatches)} chart(s): {mismatches[:5]}"
        if args.no_verify:
            print(f"WARNING: {msg}", file=sys.stderr)
        else:
            raise SystemExit(msg)


if __name__ == "__main__":
    main()
