#!/usr/bin/env python3
"""Singers from ZuraMaru's colour-coded lyric videos (https://www.youtube.com/@ZuraMaru_5) for the Fes×LIVE karaoke (#139).

ZuraMaru's videos show each member's portrait in a row at the top and write a member's name over their portrait while
they sing (the words are coloured too; white is everyone). The names change within a line as it passes from one member
to the next, so a video gives who sings when on the studio recording's clock. A Fes×LIVE performance sings over the same
arrangement, so one offset puts the video on the live's `audio.m4a` clock: the one that best matches the names to the
members' `lip/` mouths. `karaoke_align.py` then takes a line's singers from the video unless `lip/` clearly disagrees
(and only where the video's lineup is the live's). Everything this script finds goes in `karaoke_zuramaru.json`.

1. Frames, a 960x540 one every 0.5 s. Download the video (picture only) and cut it up (2026-12-19; the session's proxy
   needs the keychain's certificates, which curl uses and yt-dlp's Python doesn't):
     security find-certificate -a -p /Library/Keychains/System.keychain \
       /System/Library/Keychains/SystemRootCertificates.keychain > ca.pem
     SSL_CERT_FILE=ca.pem yt-dlp -f "bv*[height<=1080][vcodec^=avc1]/bv*[height<=1080]" -o "%(id)s.%(ext)s" <url>
     uv run scripts/karaoke_zuramaru.py frames yY2I8LHxNZY --mp4 yY2I8LHxNZY.mp4   # -> .inspect-tmp/zuramaru/<video>/
   Or capture in the VS Code browser (signed in to YouTube): `karaoke_zuramaru_capture.js` plays the video without
   sound (the browser has no AAC/Opus decoder) and posts the frames to:
     uv run python -I scripts/karaoke_zuramaru.py serve
2. Name spans, with the portraits' names left to right:
     uv run python -I scripts/karaoke_zuramaru.py track pirrCC5OE6M --song 756 --slots Izumi,Ceras --title "Retrofuture"
3. The offset of each performance, and the video's singers next to lip/'s, line by line:
     uv run python -I scripts/karaoke_zuramaru.py offset fes-20250430 756 1703.28 pirrCC5OE6M   # [--search=-30,150]
     uv run python -I scripts/karaoke_zuramaru.py compare fes-20250430 756 1703.28
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import karaoke_align as ka  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DATA = Path(__file__).with_name("karaoke_zuramaru.json")
FRAMES = ROOT / ".inspect-tmp" / "zuramaru"
STEP = 0.5  # capture interval (s)
NAME_BAND = (195, 262)  # rows of the 540p frame where the names sit over the portraits
MIN_CORR = 0.5
NAME_TO_CID = {name: cid for cid, (name, _) in ka.MEMBER_NAMES.items()}


def load() -> dict:
    if DATA.exists():
        return json.loads(DATA.read_text(encoding="utf-8"))
    return {"source": "ZuraMaru's colour-coded lyric videos, https://www.youtube.com/@ZuraMaru_5",
            "videos": {}, "performances": {}}


def save(doc: dict) -> None:
    """Indented JSON with each member's spans on one line ([[a, b], ...], not three lines a span)."""
    spans = {}
    out = json.loads(json.dumps(doc))
    for vid, v in out["videos"].items():
        for c in v["members"]:
            spans[f"@spans/{vid}/{c}@"] = json.dumps(v["members"][c])
            v["members"][c] = f"@spans/{vid}/{c}@"
    text = json.dumps(out, indent=1, ensure_ascii=False)
    for key, value in spans.items():
        text = text.replace(json.dumps(key), value, 1)
    DATA.write_text(text + "\n", encoding="utf-8")


# ---------------------------------------------------------------------------
# serve: receive the capture's frames
# ---------------------------------------------------------------------------

def serve(port: int, out: Path) -> None:
    name = re.compile(r"^/([A-Za-z0-9_-]{6,20})/([A-Za-z0-9_-][A-Za-z0-9_.-]{0,79})$")

    class Sink(BaseHTTPRequestHandler):
        def _head(self, code: int) -> None:
            self.send_response(code)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "*")
            self.send_header("Access-Control-Allow-Private-Network", "true")
            self.end_headers()

        def do_OPTIONS(self) -> None:
            self._head(204)

        def do_POST(self) -> None:
            m = name.match(self.path)
            if not m or ".." in m.group(2):
                self._head(400)
                return
            body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
            d = out / m.group(1)
            d.mkdir(parents=True, exist_ok=True)
            (d / m.group(2)).write_bytes(body)
            self._head(200)

        def log_message(self, *a) -> None:
            pass

    print(f"frames -> {out}/<video>/ on http://127.0.0.1:{port}")
    ThreadingHTTPServer(("127.0.0.1", port), Sink).serve_forever()


# ---------------------------------------------------------------------------
# frames: the same frames from a downloaded video
# ---------------------------------------------------------------------------

def frames(video: str, mp4: Path, out: Path) -> None:
    """A 960x540 JPEG every 0.5 s of `mp4` as f_<ms>_<source height>.jpg, and meta.json, as the capture writes them."""
    import subprocess

    probe = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                            "stream=height:format=duration", "-of", "json", str(mp4)],
                           capture_output=True, text=True, check=True)
    info = json.loads(probe.stdout)
    dur, height = float(info["format"]["duration"]), int(info["streams"][0]["height"])
    out.mkdir(parents=True, exist_ok=True)
    for old in out.glob("f_*.jpg"):
        old.unlink()
    # bounded: -t the video's length, -fs well over 412 frames' size
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", str(mp4), "-t", f"{dur:.3f}", "-vf", "fps=2,scale=960:540",
                    "-q:v", "3", "-fs", "1G", str(out / "tmp_%05d.jpg")], check=True)
    shots = sorted(out.glob("tmp_*.jpg"))
    for i, f in enumerate(shots):
        f.rename(out / f"f_{round(i * STEP * 1000):07d}_{height}.jpg")
    (out / "error.txt").unlink(missing_ok=True)
    (out / "meta.json").write_text(json.dumps({"id": video, "dur": dur, "done": len(shots), "source": mp4.name}))
    print(f"{len(shots)} frames -> {out}")


# ---------------------------------------------------------------------------
# track: the names over the portraits, frame by frame
# ---------------------------------------------------------------------------

def name_ratios(frames: Path, n_slots: int) -> tuple[np.ndarray, np.ndarray]:
    """Per frame and portrait slot: the name band's horizontal edge energy over the slot's 10th percentile.

    A name adds strokes over its portrait. The band's tint changes from line to line, so brightness alone doesn't
    separate a written name from a light costume; edge energy does: 0.95-1.4 without a name, 1.25-5 with one, two clusters
    with a gap between them in each slot (2026-12-17, 13 videos).
    """
    from PIL import Image

    # f_<ms>_<height>.jpg: keep the height most frames have (the stream can drop to 720p, softening the names' edges)
    # and one frame per time
    by_time: dict[int, Path] = {}
    files = sorted(frames.glob("f_*.jpg"))
    heights = [f.stem.split("_")[2] for f in files]
    main_h = max(set(heights), key=heights.count)
    for f, h in zip(files, heights):
        if h == main_h:
            by_time.setdefault(int(f.stem.split("_")[1]), f)
    if len(by_time) < len(files):
        print(f"  left out {len(files) - len(by_time)} frames at another height or a repeated time")
    ts = np.array(sorted(by_time)) / 1000
    edges = np.linspace(0, 959, n_slots + 1).astype(int)
    energy = np.zeros((len(ts), n_slots))
    for i, t in enumerate(sorted(by_time)):
        band = np.asarray(Image.open(by_time[t]).convert("L"), dtype=np.float32)[NAME_BAND[0]:NAME_BAND[1]]
        e = np.abs(np.diff(band, axis=1))
        energy[i] = [e[:, edges[k]:edges[k + 1]].mean() for k in range(n_slots)]
    # each slot's usual, over the frames that show the portraits: a black or plain frame (a fade, the end card) has a
    # fraction of the whole band's energy (one slot alone can't tell: Ceras's plain portrait reads a quarter of her
    # named frames in the B.G.P. video)
    total = energy.sum(axis=1)
    shown = total > 0.3 * np.median(total)
    base = np.percentile(energy[shown], 10, axis=0)
    return ts, energy / base


def spans_of(ts: np.ndarray, on: np.ndarray) -> list[list[float]]:
    out: list[list[float]] = []
    for t, o in zip(ts, on):
        if not o:
            continue
        if out and abs(out[-1][1] - t) < 1e-6:
            out[-1][1] = round(t + STEP, 2)
        else:
            out.append([round(t, 2), round(t + STEP, 2)])
    return out


def name_threshold(ratio: np.ndarray) -> float:
    """A slot's threshold between no name and a name: Otsu's on the log ratios (black frames left out).

    Where the two clusters sit differs from video to video and slot to slot (no name reaches 1.35 in KEY of Like!, a
    name starts at 1.25 in Natsumeki Pain, B.G.P.'s Ceras reads over 4), and fades between lines leave a few frames in
    between, which go to the nearer cluster.
    """
    x = np.sort(np.log(ratio[ratio > 0.5]))
    n = np.arange(1, len(x))
    left = np.cumsum(x)[:-1] / n
    right = (x.sum() - np.cumsum(x)[:-1]) / (len(x) - n)
    i = int(np.argmax(n * (len(x) - n) * (left - right) ** 2))
    return float(np.exp((x[i] + x[i + 1]) / 2))


def track(video: str, song: int, slots: list[str], title: str, frames: Path) -> None:
    meta, err = frames / "meta.json", frames / "error.txt"
    if not meta.exists() or (err.exists() and err.stat().st_mtime > meta.stat().st_mtime):
        raise SystemExit(f"{frames}: the capture didn't finish (no meta.json, or an error.txt after it); capture it again")
    ts, ratio = name_ratios(frames, len(slots))
    cuts = np.array([name_threshold(ratio[:, k]) for k in range(len(slots))])
    on = ratio > cuts
    members: dict[str, list[list[float]]] = {}
    for k, name in enumerate(slots):
        members.setdefault(str(NAME_TO_CID[name]), []).extend(spans_of(ts, on[:, k]))
    doc = load()
    doc["videos"][video] = {"title": title, "songId": song, "members": members}
    save(doc)
    for k, name in enumerate(slots):
        near = ((ratio[:, k] > cuts[k] / 1.08) & (ratio[:, k] < cuts[k] * 1.08)).mean() * 100
        print(f"  {name:8s} named {on[:, k].mean() * 100:3.0f}% of frames (threshold {cuts[k]:.2f}, {near:.0f}% of "
              f"frames within 8% of it)")


# ---------------------------------------------------------------------------
# offset: put the video on the live's clock
# ---------------------------------------------------------------------------

def live_lip(live: str, start: float, end: float, step: float = 0.1):
    live_dir = ka.default_store() / live
    ix = json.loads((live_dir / "index.json").read_text(encoding="utf-8"))
    return ka.read_lip_window(live_dir, float(ix.get("chunkSeconds", 60.0)), start, end, step=step)


def song_span(live: str, song: int, start: float) -> tuple[float, float]:
    ix = json.loads((ka.default_store() / live / "index.json").read_text(encoding="utf-8"))
    tls = ix["timelines"]
    i = next(i for i, t in enumerate(tls) if str(t.get("songId")) == str(song) and abs(float(t["start"]) - start) < 2)
    end = float(tls[i + 1]["start"]) if i + 1 < len(tls) else float(ix["duration"])
    return float(tls[i]["start"]), end


def offset(live: str, song: int, start: float, video: str, force: bool, search: tuple[float, float] = (-30.0, 150.0)) -> None:
    doc = load()
    members = doc["videos"][video]["members"]
    t0, t1 = song_span(live, song, start)
    grid, openings, _ = live_lip(live, t0 - 5, t1 + 5)
    common = [int(c) for c in members if int(c) in openings]
    if not common:
        raise SystemExit("no member is both in the video and singing in the live")
    kernel = np.ones(10) / 10
    mouth = {c: np.convolve((openings[c] > 0.22).astype(float), kernel, mode="same") for c in common}
    vid_end = max(b for spans in members.values() for _, b in spans)

    def score(off: float) -> float:
        named = ka.zuramaru_named_on_grid({str(c): members[str(c)] for c in common}, grid, off)
        inside = (grid >= off) & (grid <= off + vid_end)
        if inside.mean() < 0.6:
            return -1.0
        rs = [np.corrcoef(named[c], mouth[c])[0, 1] for c in common if named[c].std() > 0 and mouth[c].std() > 0]
        return float(np.mean(rs)) if rs else -1.0

    if len(search) != 2 or search[1] - search[0] < 10:
        raise SystemExit(f"--search needs two offsets at least 10 s apart (got {search})")
    coarse = np.arange(t0 + search[0], t0 + search[1], 0.1)
    sc = np.array([score(o) for o in coarse])
    best = coarse[int(np.argmax(sc))]
    fine = np.arange(best - 0.3, best + 0.3, 0.02)
    fs = np.array([score(o) for o in fine])
    off, corr = float(fine[int(np.argmax(fs))]), float(fs.max())
    away = sc[np.abs(coarse - best) > 3]
    rival = float(away.max()) if len(away) else -1.0
    print(f"{live} {song} @ {t0:.2f}: video 0 s = live {off:.2f} s, correlation {corr:.3f} (best more than 3 s away "
          f"{rival:.3f}) over {', '.join(ka.MEMBER_NAMES[c][0] for c in common)}")
    if (corr < MIN_CORR or corr - rival < 0.1) and not force:
        raise SystemExit("not a clear match; not saved (--force to save anyway)")
    key = ka.zuramaru_perf_key(live, song, t0)
    doc["performances"][key] = {
        "video": video, "offset": round(off, 2), "corr": round(corr, 3), "rival": round(rival, 3),
    }
    save(doc)


# ---------------------------------------------------------------------------
# compare: lip/ and the video, line by line
# ---------------------------------------------------------------------------

def compare(live: str, song: int, start: float, karaoke: Path | None) -> None:
    doc = load()
    start, _ = song_span(live, song, start)
    perf = doc["performances"][ka.zuramaru_perf_key(live, song, start)]
    members = doc["videos"][perf["video"]]["members"]
    kj = json.loads((karaoke or ka.default_store() / live / "karaoke.json").read_text(encoding="utf-8"))
    entry = next(s for s in kj["songs"] if s["songId"] == song and abs(s["start"] - start) < 2)
    grid, openings, _ = live_lip(live, entry["start"] - 5, entry["end"] + 5, step=ka.LIP_STEP)
    named = ka.zuramaru_named_on_grid(members, grid, perf["offset"])

    def label(cs: list[int]) -> str:
        return "+".join(ka.MEMBER_NAMES[c][0] for c in cs) if cs else "ALL"

    differ = 0
    for i, line in enumerate(entry["lines"]):
        ms = [m for r in line["runs"] for m in (r.get("m") or [])]
        a, b = ms[0]["t"], ms[-1]["t"] + ms[-1]["d"]
        zm = ka.zuramaru_named(named, grid, a, b)
        zm = None if zm is None else ka.group_or(zm, len(openings))  # the video's whole group is [] too
        zm_s = "-" if zm is None else label(zm)
        lip_s = label(line["c"])
        mark = "" if zm is None or zm == line["c"] else "  <<"
        differ += bool(mark)
        text = "".join(f"{r.get('pre', '')}{r['k']}{r.get('post', '')}" for r in line["runs"])
        print(f"{i:3d} {a:8.2f}-{b:8.2f}  karaoke: {lip_s:30s} video: {zm_s:30s}{mark} {text}")
    print(f"{differ} of {len(entry['lines'])} lines differ")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("serve")
    p.add_argument("--port", type=int, default=18765)
    p.add_argument("--out", type=Path, default=FRAMES)
    p = sub.add_parser("frames")
    p.add_argument("video")
    p.add_argument("--mp4", type=Path, required=True, help="the video, downloaded with yt-dlp (picture only is enough)")
    p.add_argument("--frames", type=Path, default=None)
    p = sub.add_parser("track")
    p.add_argument("video")
    p.add_argument("--song", type=int, required=True)
    p.add_argument("--slots", required=True, help="the portraits' names, left to right (Kaho, Sayaka, ...)")
    p.add_argument("--title", default="")
    p.add_argument("--frames", type=Path, default=None)
    p = sub.add_parser("offset")
    p.add_argument("live")
    p.add_argument("song", type=int)
    p.add_argument("start", type=float)
    p.add_argument("video")
    p.add_argument("--force", action="store_true")
    p.add_argument("--search", default="-30,150",
                   help="offsets to try relative to the song's start, as --search=-30,150 (a song can start a minute "
                        "into its timeline, after an MC)")
    p = sub.add_parser("compare")
    p.add_argument("live")
    p.add_argument("song", type=int)
    p.add_argument("start", type=float)
    p.add_argument("--karaoke", type=Path, default=None)
    args = ap.parse_args()
    if args.cmd == "serve":
        serve(args.port, args.out)
    elif args.cmd == "frames":
        frames(args.video, args.mp4, args.frames or FRAMES / args.video)
    elif args.cmd == "track":
        slots = [s.strip() for s in args.slots.split(",")]
        track(args.video, args.song, slots, args.title, args.frames or FRAMES / args.video)
    elif args.cmd == "offset":
        offset(args.live, args.song, args.start, args.video, args.force, tuple(map(float, args.search.split(","))))
    else:
        compare(args.live, args.song, args.start, args.karaoke)


if __name__ == "__main__":
    main()
