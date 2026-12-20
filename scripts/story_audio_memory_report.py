"""A scripts/story_audio_sim.py run's memory next to its audio (#193): per `--step` seconds since the page opened, the
largest WebContent process's and the GPU process's physical footprint, the line, and what went wrong in the audio then
(dropouts in what the graph rendered, late renders (the probe's worklet, or the audio clock with probe-lite), main-thread stalls) and WebKit
memory-pressure posts.

    uv run --with numpy scripts/story_audio_memory_report.py .inspect-tmp/slow-network/main-slow [--step 5]

(the run's prefix: <prefix>-page.jsonl, <prefix>.pcm, <prefix>-mem.jsonl)
"""

import json
import sys

import numpy as np

argv = sys.argv[1:]
args = [a for i, a in enumerate(argv) if not a.startswith("--") and not (i and argv[i - 1] == "--step")]
step = float(sys.argv[sys.argv.index("--step") + 1]) if "--step" in sys.argv else 5.0


def dropouts(pcm: str, rate: int) -> list[tuple[float, float]]:
    """(seconds into the recording, ms) of each run of exact zeros inside a sound (story_audio_dropouts.py)."""
    x = np.fromfile(pcm, dtype="<i2").astype(np.float32) / 32768
    zero = x == 0
    edges = np.flatnonzero(np.diff(np.concatenate([[0], zero.astype(np.int8), [0]])))
    ctx = int(0.005 * rate)
    out = []
    for s, e in zip(edges[::2], edges[1::2]):
        if e - s < 32 or s < ctx or e + ctx > len(x):
            continue
        # (longer than 200 ms: a pause between sounds, the BGM on its <audio> fallback outside the graph)
        if (e - s) / rate <= 0.2 and np.sqrt((x[s - ctx:s] ** 2).mean()) > 0.003 and np.sqrt((x[e:e + ctx] ** 2).mean()) > 0.003:
            out.append((s / rate, (e - s) / rate * 1000))
    return out


for prefix in args:
    page = [json.loads(line) for line in open(f"{prefix}-page.jsonl") if line.strip()]
    mem = [json.loads(line) for line in open(f"{prefix}-mem.jsonl") if line.strip()]
    boot = next(e for e in page if e["ev"] == "boot")
    wall0 = boot["wall"]
    rec = next((e for e in page if e["ev"] == "rec-on"), None)
    drops = []
    if rec:
        # the recording's frame f is page time rec.t + (f - rec.frame) / rate
        for sec, ms in dropouts(f"{prefix}.pcm", rec["rate"]):
            drops.append((rec["t"] / 1000 + sec - rec["frame"] / rec["rate"], ms))
    rows = {}
    wc_peak = gpu_peak = 0.0
    curve = []
    notifies = []
    for m in mem:
        t = (m["wall"] - wall0) / 1000
        if "notify" in m:
            notifies.append(t)
            continue
        wc = max((p["footprintMB"] for p in m["procs"] if p["kind"] == "WebContent"), default=0)
        gpu = max((p["footprintMB"] for p in m["procs"] if p["kind"] == "GPU"), default=0)
        curve.append((t, wc, gpu))
        wc_peak, gpu_peak = max(wc_peak, wc), max(gpu_peak, gpu)
    line_at = []
    for e in page:
        if e["ev"] == "line":
            line_at.append((e["t"] / 1000, e["line"]))
    # late renders: the worklet's (underrun) or, with probe-lite, the audio clock's (clock-lag)
    underruns = [(e["t"] / 1000, e["ms"]) for e in page if e["ev"] in ("underrun", "clock-lag")]
    stalls = [(e["t"] / 1000, e["ms"]) for e in page if e["ev"] in ("stall", "longtask")]
    end = max([c[0] for c in curve] + [e["t"] / 1000 for e in page])
    print(f"== {prefix}: WebContent peak {wc_peak:.0f} MB, GPU process peak {gpu_peak:.0f} MB; "
          f"{len(drops)} dropouts ({sum(d for _, d in drops):.0f} ms), {len(underruns)} late renders ({sum(u for _, u in underruns)} ms), "
          f"{len(stalls)} main-thread stalls (max {max([s for _, s in stalls], default=0)} ms), {len(notifies)} pressure posts")
    running = next((e["t"] / 1000 for e in page if e["ev"] == "ctx-state" and e["state"] == "running"), None)
    print(f"  AudioContext running from {running:.1f} s" if running is not None else "  the AudioContext never ran")
    print("  | s | line | WebContent MB (max) | GPU MB (max) | dropouts | late renders | stalls ms | pressure posts |")
    print("  |---|---|---|---|---|---|---|---|")
    t = 0.0
    while t < end:
        win = lambda xs: [x for x in xs if t <= x[0] < t + step]
        c = win(curve)
        lines = [ln for at, ln in line_at if at < t + step]
        print(f"  | {t:.0f} | {lines[-1] if lines else ''} | {max((x[1] for x in c), default=0):.0f} | "
              f"{max((x[2] for x in c), default=0):.0f} | {len(win(drops))} | {len(win(underruns))} | "
              f"{sum(s for _, s in win(stalls))} | {len([n for n in notifies if t <= n < t + step])} |")
        t += step
    lite = any(e["ev"] == "probe-lite" for e in page)
    print(f"  probe {'without' if lite else 'with'} its AudioWorklet")
    if drops:
        print("  dropouts at (s, ms):", [(round(float(a), 2), round(float(b), 1)) for a, b in drops[:20]])
    if underruns:
        print("  late renders at (s, ms):", underruns[:20])
