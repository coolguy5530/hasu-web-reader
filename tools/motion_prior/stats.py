"""How the members move in the Fes×LIVE songs (M19): ranges, speeds, accelerations and couplings of the fit's channels.

    uv run --no-project --with numpy python -I tools/motion_prior/stats.py

Reads export.py's Local/motion-prior/dataset/ and writes out/motion-prior/stats.json and stats.md (git-ignored: they
are measured from game data). Speeds and accelerations are per second on the film's clock, within spans only. They
cover:
- per channel: percentiles of value, |speed| and |acceleration|, on the training songs and on the held-out ones. The
  arm and leg twist channels leave out the 2023 recordings, whose twist was converted from bone rotations
  (twistDistribution false) and sits differently;
- the 30 Hz recordings' speeds and accelerations against the 15 Hz ones', for how much the slower stream understates
  fast motion (score.py scales its thresholds by it);
- how the channels move together, and left against right;
- the muscles MovieDance derives instead of fitting (shoulders, feet, chest), against its fixed rules and against a
  least-squares fit on the 22.
"""

import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import CHANNEL_NAMES, DERIVED, FIT_MUSCLES, FPS, OUT, PAIRS, load_dataset, span_channels  # noqa: E402

VALUE_PCT = [0.1, 1, 5, 50, 95, 99, 99.9]
MOTION_PCT = [50, 90, 99, 99.9]
TWISTS = [2, 6, 10, 14]  # arm and leg twist among the fit's channels
EVERY = 4  # row stride for the correlations and the derived muscles' fits


class Spans:
    """Every span's values, speeds and accelerations, computed once; subsets are picked by a test on the span."""

    def __init__(self, body, root, segments):
        self.segments = segments
        self.x, self.v, self.a = [], [], []
        for s in segments:
            x = span_channels(body, root, s).astype(np.float32)
            self.x.append(x)
            self.v.append(np.diff(x, axis=0) * FPS)
            self.a.append(np.diff(x, 2, axis=0) * FPS * FPS)

    def pick(self, keep):
        idx = [i for i, s in enumerate(self.segments) if keep(s)]
        cat = lambda xs: np.concatenate([xs[i] for i in idx]) if idx else np.zeros((0, len(CHANNEL_NAMES)))
        return cat(self.x), cat(self.v), cat(self.a)


def pct(x, p):
    return np.percentile(x, p, axis=0).T.round(4).tolist() if len(x) else None


def percentiles(every, spread):
    """Value, |speed| and |acceleration| percentiles of a split (every), the twist channels from spread (its spans
    without the 2023 recordings)."""
    out = []
    for k, p in enumerate((VALUE_PCT, MOTION_PCT, MOTION_PCT)):
        rows = np.array(pct(every[k] if k == 0 else np.abs(every[k]), p))
        rows[TWISTS] = np.array(pct(spread[k] if k == 0 else np.abs(spread[k]), p))[TWISTS]
        out.append(rows.tolist())
    return out


def derived(body, segments):
    """MovieDance's fixed rules for the muscles it derives, against a least-squares fit on the fitted 22."""
    b = np.concatenate([body[s["offset"] : s["offset"] + s["frames"] : EVERY] for s in segments
                        if s["split"] == "train"]) / 1000.0
    design = np.c_[b[:, FIT_MUSCLES], np.ones(len(b))]

    def rule(j):
        if j in (37, 46):  # m[arm - 2] = max(0, m[arm] - 0.25) * 0.43
            return np.maximum(0, b[:, j + 2] - 0.25) * 0.43
        if j in (38, 47):  # m[arm - 1] = m[arm + 1] * 0.17
            return b[:, j + 2] * 0.17
        if j in (26, 34):  # m[leg + 5] = (1 - m[leg + 3]) * -0.35
            return (1 - b[:, j - 2]) * -0.35
        if j in (3, 4, 5):  # chest = spine
            return b[:, j - 3]
        return b[:, j - 6] * 0.5  # upper chest = half the spine

    out = {}
    for j, name in DERIVED.items():
        y = b[:, j]
        coef, *_ = np.linalg.lstsq(design, y, rcond=None)
        out[name] = {
            "muscle": j,
            "spread": round(float(y.std()), 4),
            "rule_rms": round(float(np.sqrt(np.mean((rule(j) - y) ** 2))), 4),
            "fit_rms": round(float(np.sqrt(np.mean((design @ coef - y) ** 2))), 4),
            "coef": coef.round(4).tolist(),
        }
    return out


def main():
    body, root, segments = load_dataset()
    spans = Spans(body, root, segments)
    held = percentiles(spans.pick(lambda s: s["split"] == "validation"),
                       spans.pick(lambda s: s["split"] == "validation" and s["twist"]))
    fast = spans.pick(lambda s: s["split"] == "train" and s["rate"] >= 25)
    slow = spans.pick(lambda s: s["split"] == "train" and s["rate"] < 25)
    placed = spans.pick(lambda s: s["split"] == "train" and not s["twist"])[0][:, TWISTS]
    spread = spans.pick(lambda s: s["split"] == "train" and s["twist"])
    v, sp, ac = spans.pick(lambda s: s["split"] == "train")
    value, speed, accel = percentiles((v, sp, ac), spread)
    spread = spread[0][:, TWISTS]
    corr = np.corrcoef(v[::EVERY, :22].T)
    rate = {}
    for name, k in (("speed", 1), ("acceleration", 2)):
        f = np.percentile(np.abs(fast[k][:, :22]), 99.9, 0)
        s = np.percentile(np.abs(slow[k][:, :22]), 99.9, 0)
        rate[name] = round(float(max(1.0, np.median(f / s))), 3)
    by_rate = {f"{name} {hz}": pct(np.abs(x[k]), MOTION_PCT) for name, k in (("speed", 1), ("acceleration", 2))
               for hz, x in (("30 Hz", fast), ("15 Hz", slow))}
    rows = {"30 Hz": len(fast[0]), "15 Hz": len(slow[0])}
    del fast, slow
    stats = {
        "channels": CHANNEL_NAMES,
        "frames": {"train": len(v), "validation": sum(s["frames"] for s in segments if s["split"] == "validation"),
                   **rows},
        "value_pct": VALUE_PCT,
        "motion_pct": MOTION_PCT,
        "value": {"train": value, "validation": held[0]},
        "speed": {"train": speed, "validation": held[1],
                  "30 Hz": by_rate["speed 30 Hz"], "15 Hz": by_rate["speed 15 Hz"]},
        "acceleration": {"train": accel, "validation": held[2],
                         "30 Hz": by_rate["acceleration 30 Hz"], "15 Hz": by_rate["acceleration 15 Hz"]},
        # How much higher the 30 Hz recordings' 99.9th-percentile speed and acceleration are than the 15 Hz ones'
        # (the median over the 22 muscles, at least 1): score.py's thresholds are the training ones times this.
        "rate_factor": rate,
        "std": v.std(0).round(4).tolist(),
        "speed_std": sp.std(0).round(4).tolist(),
        "acceleration_std": ac.std(0).round(4).tolist(),
        "correlation": corr.round(3).tolist(),
        "speed_correlation": np.corrcoef(sp[::EVERY, :22].T).round(3).tolist(),
        "symmetry": [{"left": CHANNEL_NAMES[a], "right": CHANNEL_NAMES[b],
                      "median": [round(float(np.median(v[:, a])), 3), round(float(np.median(v[:, b])), 3)],
                      "p99_speed": [round(float(np.percentile(np.abs(sp[:, a]), 99)), 3),
                                    round(float(np.percentile(np.abs(sp[:, b]), 99)), 3)],
                      "correlation": round(float(corr[a, b]), 3)} for a, b in PAIRS],
        "derived": derived(body, segments),
        "twist_2023": {CHANNEL_NAMES[c]: {"placed": pct(placed[:, k], [1, 50, 99]),
                                          "spread": pct(spread[:, k], [1, 50, 99])} for k, c in enumerate(TWISTS)},
    }
    # The fit's limits from the data: each muscle's 0.1 and 99.9 percentiles on the training songs.
    p = np.array(value)
    stats["limits"] = {"low": p[:22, 0].tolist(), "high": p[:22, -1].tolist()}
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "stats.json").write_text(json.dumps(stats, ensure_ascii=False, indent=1))
    report(stats)
    print("wrote", OUT / "stats.json", "and", OUT / "stats.md")


def report(s):
    names = s["channels"]
    vt, st, at = (np.array(s[k]["train"]) for k in ("value", "speed", "acceleration"))
    lines = [f"# How the members move in the concerts' songs\n",
             f"{s['frames']['train']} training frames, {s['frames']['validation']} held out, at {FPS:.3f} fps. "
             "Muscles in Unity's units, speeds per second. The first three root channels are already rates (deg/s, "
             "m/s), so their speed and acceleration columns are those rates' first and second changes.\n",
             "| channel | 0.1% | 50% | 99.9% | speed 50% | 99% | 99.9% | accel 99% | 99.9% |",
             "|---|---|---|---|---|---|---|---|---|"]
    for i, n in enumerate(names):
        lines.append(f"| {n} | {vt[i, 0]:.2f} | {vt[i, 3]:.2f} | {vt[i, 6]:.2f} | {st[i, 0]:.2f} | {st[i, 2]:.2f} | "
                     f"{st[i, 3]:.2f} | {at[i, 2]:.1f} | {at[i, 3]:.1f} |")
    f, sl = np.array(s["acceleration"]["30 Hz"]), np.array(s["acceleration"]["15 Hz"])
    fs, ss = np.array(s["speed"]["30 Hz"]), np.array(s["speed"]["15 Hz"])
    lines += ["\n## 30 Hz against 15 Hz recordings (median over the 22 muscles of the ratio)\n",
              f"- 99th-percentile speed: {np.median(fs[:22, 2] / ss[:22, 2]):.2f}x",
              f"- 99th-percentile acceleration: {np.median(f[:22, 2] / sl[:22, 2]):.2f}x",
              f"- 99.9th percentile (score.py's thresholds are scaled by these): speed {s['rate_factor']['speed']}x, "
              f"acceleration {s['rate_factor']['acceleration']}x",
              "\n## Derived muscles: MovieDance's rule against a linear fit on the 22 (RMS, muscle units)\n",
              "| muscle | spread | rule | fit |", "|---|---|---|---|"]
    for n, d in s["derived"].items():
        lines.append(f"| {n} | {d['spread']:.3f} | {d['rule_rms']:.3f} | {d['fit_rms']:.3f} |")
    lines += ["\n## Left against right\n", "| pair | medians | 99% speeds | correlation |", "|---|---|---|---|"]
    for p in s["symmetry"]:
        lines.append(f"| {p['left']} / {p['right']} | {p['median']} | {p['p99_speed']} | {p['correlation']} |")
    lines += ["\n## Twist in the 2023 recordings (1/50/99%; left out of the twist channels' percentiles)\n"]
    for n, d in s["twist_2023"].items():
        lines.append(f"- {n}: placed {d['placed']}, spread {d['spread']}")
    (OUT / "stats.md").write_text("\n".join(lines) + "\n")


if __name__ == "__main__":
    main()
