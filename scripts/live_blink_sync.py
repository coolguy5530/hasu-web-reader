#!/usr/bin/env python3
"""Measure how late a live's expression packets sit on its archive video, from the members' blinks (#468).

The game shuts a member's eyes 0.1 s after each switch packet whose expressions allow it (faceTiming.ts switchBlink: 0.1 s
OutQuad closing, then opening). So in the archive video, an eye closure that comes d seconds after one of her switch
packets in <live>/expressions.json means the packets sit 0.1 - d seconds late on the video (positive: they play late, and
mrs_export.py's EXPR_DELAY should move them that much earlier). The switch packets' own times are what the viewer plays,
so a live re-exported with the measured delay should measure about 0.

Closures are counted as the members' iris pixels (hue and saturation ranges) per frame:
  - whole live (the default): one pass over the video's centre (1200 x 600 at half size, cached in
    .inspect-tmp/blink-sync/<live>-<key>.npy) counting four members' irises (Kaho teal, Sayaka blue, Rurino light blue, Kozue
    green; the hue classes don't separate every member, and another member's closure seldom lands at the same offset from
    this one's switches). For each switch, the deepest clean dip in any class from 0.6 s before to 0.4 s after (under
    15% of the window's median, back above 60% within 6 frames); per window, the most common delay (1/30 s bins, +-1 bin)
    and how many closures agree with it. Windows where at least 6 closures and a quarter of them agree are trusted.
    Crowded, light-filled shots (Fes×LIVE songs) give few clean closures and some false ones: check a doubtful window
    with a close-up.
  - one close-up (--member, --range, --crop, --hue): that member's switches in a stretch where her face fills a fixed
    crop, her iris hue only (dip under half the median).

Measured 2026-12-24 for the 2023-format recordings (docs/live-viewer.md, "The 2023 expression packets sit late on the video").

Usage:
  uv run --with numpy scripts/live_blink_sync.py fes-20240131 [--window 600]
  uv run --with numpy scripts/live_blink_sync.py fes-20231129 --member 1021 --range 2636-2662 \\
      --crop 440:160:760:380 --hue 60-150:0.2
"""
from __future__ import annotations

import argparse
import collections
import hashlib
import json
import statistics
import subprocess
from pathlib import Path

import numpy as np

CLASSES = [(160, 200, 0.35), (205, 235, 0.35), (185, 205, 0.35), (60, 150, 0.2)]  # (hue lo, hue hi, min saturation)
SCAN_W, SCAN_H = 600, 300  # the centre crop 1200 x 600 at (360, 60), halved
MIN_AGREE = 6
GAME_DELAY = 0.1  # s from a switch to the shut eyes (AutoBlink.CloseFadeTime_s)


def data_root() -> Path:
    """The main checkout (a worktree has no public/assets or .inspect-tmp of its own)."""
    here = Path(__file__).resolve().parent
    try:
        common = subprocess.run(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"], cwd=here,
                                capture_output=True, text=True, check=True).stdout.strip()
        return Path(common).parent
    except (OSError, subprocess.CalledProcessError):
        return here.parent


def iris_masks(f: np.ndarray):
    """(hue in degrees, saturation, bright enough to be an iris) of f's pixels (H, W, 3 floats 0-1)."""
    mx, mn = f.max(axis=-1), f.min(axis=-1)
    r, g, b = f[..., 0], f[..., 1], f[..., 2]
    hue = np.degrees(np.arctan2(np.sqrt(3) * (g - b), 2 * r - g - b)) % 360
    return hue, (mx - mn) / np.maximum(mx, 1e-6), mx > 0.25


def iris_count(masks, lo: float, hi: float, sat_min: float) -> int:
    """Pixels in the hue range [lo, hi] (wrapping through 0 when lo > hi), saturated and bright enough."""
    hue, sat, bright = masks
    inr = (hue >= lo) & (hue <= hi) if lo <= hi else (hue >= lo) | (hue <= hi)
    return int((inr & (sat > sat_min) & bright).sum())


def frames(video: Path, crop: str, scale: tuple[int, int] | None, start: float = 0.0, dur: float | None = None):
    """The video's frames at 30 fps (from start), cropped (and scaled), as float arrays."""
    w, h = scale or tuple(int(x) for x in crop.split(":")[:2])
    vf = f"crop={crop}" + (f",scale={w}:{h}" if scale else "")
    cmd = ["ffmpeg", "-nostdin", "-loglevel", "error", "-ss", f"{start:.3f}", *(["-t", f"{dur:.3f}"] if dur else []),
           "-i", str(video), "-vf", vf, "-r", "30", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]
    p = subprocess.Popen(cmd, stdout=subprocess.PIPE)
    while len(buf := p.stdout.read(w * h * 3)) == w * h * 3:
        yield np.frombuffer(buf, np.uint8).reshape(h, w, 3).astype(np.float32) / 255
    p.wait()


SCAN_CROP = "1200:600:360:60"
# the cache's name carries what its counts depend on, so a changed class or crop scans again
SCAN_KEY = hashlib.sha1(repr((CLASSES, SCAN_CROP, SCAN_W, SCAN_H)).encode()).hexdigest()[:8]


def scan(video: Path, cache: Path) -> np.ndarray:
    if cache.exists():
        return np.load(cache)
    rows = [[iris_count(m, *c) for c in CLASSES] for m in map(iris_masks, frames(video, SCAN_CROP, (SCAN_W, SCAN_H)))]
    cache.parent.mkdir(parents=True, exist_ok=True)
    np.save(cache, np.array(rows, np.int32))
    return np.array(rows)


def closure(n: np.ndarray, depth: float) -> tuple[int, float] | None:
    """The deepest clean dip of a 30-frame count window: (frame, depth relative to the median), or None."""
    med = float(np.median(n))
    k = int(n.argmin())
    if med > 60 and n[k] < depth * med and n[max(0, k - 6)] > 0.6 * med and n[min(len(n) - 1, k + 6)] > 0.6 * med:
        return k, n[k] / med
    return None


def switches(expr: dict, cid: int | None = None) -> list[float]:
    out = set()
    for c, tr in expr.items():
        if cid is None or int(c) == cid:
            out |= {t for t, sw in zip(tr["t"], tr["switch"]) if sw and t > 1}
    return sorted(out)


def whole_live(live: str, video: Path, expr: dict, cache: Path, win: float) -> None:
    trace = scan(video, cache).astype(float)
    found = []  # (switch time, closure's delay after it in s)
    for s in switches(expr):
        a = int(round((s - 0.6) * 30))  # the window's first frame (frame n is at n / 30 s)
        hits = [h for col in range(trace.shape[1]) if len(trace[a:a + 30, col]) == 30
                and (h := closure(trace[a:a + 30, col], 0.15))]
        if hits:
            found.append((s, (a + min(hits, key=lambda h: h[1])[0]) / 30 - s))
    print(f"{live}: {len(found)} closures after {len(switches(expr))} switches")
    trusted = []
    for w in np.arange(0, max((t for t, _ in found), default=0) + win, win):
        ds = [d for t, d in found if w <= t < w + win]
        if not ds:
            continue
        c = collections.Counter(round(d * 30) for d in ds)  # 1/30 s bins
        mode = max(c, key=lambda k: c[k - 1] + c[k] + c[k + 1])
        agree = [d for d in ds if abs(round(d * 30) - mode) <= 1]
        late = GAME_DELAY - statistics.mean(agree)
        ok = len(agree) >= MIN_AGREE and len(agree) >= len(ds) / 4
        print(f" {'*' if ok else ' '}{w:6.0f}-{w + win:<6.0f} {len(agree):3d} of {len(ds):3d} closures agree: "
              f"packets {late:+.3f} s late")
        if ok:
            trusted.append([round(float(w + win / 2)), round(late, 3)])
    print(f"  trusted windows [centre s, late s]: {trusted}")


def close_up(video: Path, expr: dict, cid: int, rng: str, crop: str, hue: str) -> None:
    t0, t1 = (float(x) for x in rng.split("-"))
    lohi, _, sat = hue.partition(":")
    lo, hi = (float(x) for x in lohi.split("-"))
    delays = []
    sw = [s for s in switches(expr, cid) if t0 <= s <= t1]
    for s in sw:
        n = np.array([iris_count(iris_masks(f), lo, hi, float(sat or 0.35))
                      for f in frames(video, crop, None, s - 0.6, 1.0)], float)
        hit = closure(n[:30], 0.5) if len(n) >= 30 else None
        delay = hit[0] / 30 - 0.6 if hit else None
        print(f"  {s:9.3f}  " + (f"closure at {delay:+.3f} s" if hit else "no clean closure"))
        if hit:
            delays.append(delay)
    if delays:
        m = statistics.median(delays)
        print(f"{len(delays)}/{len(sw)} switches with a closure: packets {GAME_DELAY - m:+.3f} s late "
              f"(closures {min(delays):+.3f} to {max(delays):+.3f} s after the switch)")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("live")
    ap.add_argument("--window", type=float, default=600.0, help="seconds per window (whole live)")
    ap.add_argument("--expressions", type=Path,
                    help="an expressions.json to measure instead of the store's (a re-export)")
    ap.add_argument("--member", type=int, help="close-up: the member's character id")
    ap.add_argument("--range", help="close-up: video seconds, a-b")
    ap.add_argument("--crop", help="close-up: her eyes, w:h:x:y in the 1920 x 1080 frame")
    ap.add_argument("--hue", help="close-up: her iris hue range in degrees, lo-hi[:min saturation, 0.35]")
    a = ap.parse_args()
    root = data_root()
    live_dir = root / "public/assets/live" / a.live
    index = json.loads((live_dir / "index.json").read_text())
    video = next((root / "public/assets" / index["video"].lstrip("/")).parent.glob("mux-v-*.m4s"))
    expr = json.loads((a.expressions or live_dir / "expressions.json").read_text())
    if a.member:
        close_up(video, expr, a.member, a.range, a.crop, a.hue)
    else:
        whole_live(a.live, video, expr, root / ".inspect-tmp/blink-sync" / f"{a.live}-{SCAN_KEY}.npy", a.window)


if __name__ == "__main__":
    main()
