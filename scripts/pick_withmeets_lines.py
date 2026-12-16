#!/usr/bin/env python3
"""Pick one line from every With×MEETS for the front page, written to scripts/home_clips/withmeets_lines.json.

The front page features the With×MEETS whose anniversary is nearest (src/home/clips.tsx); each needs a clip
(render_home_clips.mjs) and, where the stream has subtitles, a line. The subtitles are machine-made and their speakers
can be wrong (docs/live-viewer.md, "With×MEETS subtitles"), so a line is used only when the stream's own lip sync
agrees: during the cue the credited member's mouth is open on average at least MIN_OPEN, and at least RATIO times
more than anyone else's. Among the lines that pass, short exclamations from the main part (本編開始 to the AFTER)
score highest, the stock "どうですか？" to the chat and greetings lower; half sentences and read-out comments are left out.
A stream without a line gets its room a minute into the main part, where one member is talking if the lip test finds one. The streams in moments.json (picked by hand) are left out.

Reads each stream's index.json, subs.json and lip/chunk_NNNN.bin from the local store (the main checkout's
public/assets/live; compare it with the bucket before trusting it, CLAUDE.md "Workflow").

Usage:
  uv run scripts/pick_withmeets_lines.py
"""

from __future__ import annotations

import gzip
import json
import re
import struct
from pathlib import Path

from build_live_index import read_json_bytes

ROOT = Path(__file__).resolve().parent.parent
LIVE = Path.home() / "github" / "hasu-web-reader" / "public" / "assets" / "live"
LIVE_INDEX = ROOT / "public" / "data" / "live_index.json"
MOMENTS = ROOT / "scripts" / "home_clips" / "moments.json"
OUT = ROOT / "scripts" / "home_clips" / "withmeets_lines.json"

MIN_OPEN = 0.15  # the speaker's mean mouth openness (1 - lip_close) during the cue
RATIO = 2.0  # ... over the most open other member's
STEP = 0.1  # seconds between lip samples when averaging
DULL = re.compile(r"こんにちは|こんばんは|ありがと|よろしく|お疲れ|おつかれ|ばいばい|バイバイ|またね|おやすみ|ポチ")
# the stock question to the chat ("どうですか？", "どうだった？")
ASK = re.compile(r"^(?:[あえ]、?)?(?:みんな|皆さん)?(?:は)?どう")


def read_json(p: Path):
    return read_json_bytes(p.read_bytes())


def read_bytes(p: Path) -> bytes:
    """A local store file, some of which gcloud saved gzip-encoded as the bucket stores them."""
    raw = p.read_bytes()
    return gzip.decompress(raw) if raw[:2] == b"\x1f\x8b" else raw


class Lips:
    """lip/chunk_NNNN.bin, as src/live/face.ts parseLipChunk reads it: per member, times (f32) and 6 u8 weights
    (a i u e o close) per sample."""

    def __init__(self, live: str, chunk_seconds: float):
        self.dir = LIVE / live / "lip"
        self.chunk_seconds = chunk_seconds
        self.chunks: dict[int, dict[int, tuple[list[float], bytes]]] = {}

    def chunk(self, i: int) -> dict[int, tuple[list[float], bytes]]:
        if i not in self.chunks:
            p = self.dir / f"chunk_{i:04d}.bin"
            out: dict[int, tuple[list[float], bytes]] = {}
            if p.exists():
                buf = read_bytes(p)
                (members,) = struct.unpack_from("<H", buf, 6)
                o = 8
                for _ in range(members):
                    cid, n = struct.unpack_from("<H2xI", buf, o)
                    o += 8
                    times = list(struct.unpack_from(f"<{n}f", buf, o))
                    o += n * 4
                    values = buf[o : o + n * 6]
                    o = (o + n * 6 + 3) & ~3
                    out[cid] = (times, values)
            self.chunks[i] = out
        return self.chunks[i]

    def openness(self, cid: int, t: float) -> float:
        """1 - lip_close at t (the sample at or before t), 0 where there's no track."""
        tr = self.chunk(int(t // self.chunk_seconds)).get(cid)
        if not tr or not tr[0]:
            return 0.0
        times, values = tr
        lo, hi = 0, len(times) - 1
        if t < times[0]:
            return 0.0
        while hi - lo > 1:
            mid = (lo + hi) // 2
            if times[mid] <= t:
                lo = mid
            else:
                hi = mid
        k = hi if times[hi] <= t else lo
        return 1 - values[k * 6 + 5] / 255

    def mean(self, cid: int, a: float, b: float) -> float:
        n = max(1, int((b - a) / STEP) + 1)
        return sum(self.openness(cid, a + i * STEP) for i in range(n)) / n


def speaking(lips: Lips, members: list[int], cid: int, a: float, b: float) -> bool:
    mine = lips.mean(cid, a, b)
    others = max((lips.mean(m, a, b) for m in members if m != cid), default=0.0)
    return mine >= MIN_OPEN and mine >= RATIO * others


def main_part(ix: dict) -> tuple[float, float]:
    """本編開始 to the first AFTER chapter (or the end)."""
    chapters = ix.get("chapters") or []
    start = next((c["start"] for c in chapters if c["name"] == "本編開始"), 0.0)
    end = min([c["start"] for c in chapters if c.get("extra")] or [ix["duration"]])
    return start, end


def score(cue: dict, a: float, b: float) -> float:
    ja = cue["ja"]
    s = 0.0
    if re.search(r"[！!]$", ja):
        s += 2
    elif re.search(r"[？?]$", ja):
        s += 1
    if ASK.search(ja):
        s -= 2
    if 8 <= len(ja) <= 18:
        s += 1
    if DULL.search(ja):
        s -= 3
    if a + 0.2 * (b - a) <= cue["s"] <= a + 0.8 * (b - a):  # not the opening hellos or the goodbyes
        s += 1
    return s


def main() -> None:
    picked_by_hand = {m["live"] for m in json.loads(MOMENTS.read_text())["moments"]}
    streams = [l["viewer"]["id"] for l in json.loads(LIVE_INDEX.read_text())["lives"] if l.get("viewer") and l.get("liveType") == 2]
    lines, rooms, none = [], [], []
    for live in sorted(streams):
        if live in picked_by_hand:
            continue
        ix = read_json(LIVE / live / "index.json")
        members = [m["characterId"] for m in ix.get("members") or []]
        if not members:
            none.append(live)  # a stream with no 3D member (docs/live-viewer.md): nothing to show
            continue
        lips = Lips(live, ix["chunkSeconds"])
        a, b = main_part(ix)
        subs_path = LIVE / live / "subs.json"
        best = None
        if subs_path.exists():
            for c in read_json(subs_path)["cues"]:
                dur = c["e"] - c["s"]
                if c.get("r") or c.get("c") not in members or not (a <= c["s"] < b) or not (0.8 <= dur <= 4):
                    continue
                if not (6 <= len(c["ja"]) <= 24) or len(c["en"]) > 70:
                    continue
                # not half a sentence (the English carries on from the cue before) nor a viewer's comment read out
                if c["en"][:1].islower() or '"' in c["en"] or "「" in c["ja"] or "」" in c["ja"]:
                    continue
                if (best is None or score(c, a, b) > best[0]) and speaking(lips, members, c["c"], c["s"], c["e"]):
                    best = (score(c, a, b), c)
        if best:
            c = best[1]
            lines.append({"id": f"{live}-line", "live": live, "t": round(c["s"] - 0.5, 2), "dur": round(min(7, max(4, c["e"] - c["s"] + 1.5)), 2), "quote": [c["s"], c["s"]]})
            continue
        # no subtitles (or no line passed): the room a little into the main part, where one member is talking if the
        # lip sync finds one (an ASMR stream's whisper or the 2023 streams' separately timed lips may not)
        t = a + 60
        while t < b - 10 and not any(speaking(lips, members, m, t, t + 2) for m in members):
            t += 5
        rooms.append({"id": f"{live}-room", "live": live, "t": round((t if t < b - 10 else a + 60) - 0.5, 2), "dur": 5})
    OUT.write_text(json.dumps({"moments": lines + rooms}, ensure_ascii=False, indent=1) + "\n")
    print(f"{OUT.relative_to(ROOT)}: {len(lines)} lines, {len(rooms)} rooms without a line; none for {none} (no 3D member)")


if __name__ == "__main__":
    main()
