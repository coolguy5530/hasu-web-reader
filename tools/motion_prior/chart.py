"""A sheet of score.py's results: the film tracks against the held-out concert songs, by body part (M19).

    uv run --no-project --with numpy --with matplotlib --with pillow python -I tools/motion_prior/chart.py \
        out/motion-prior/score-hanasakeba-dance.json out/motion-prior/score-hikari-dance.json

Writes out/motion-prior/score.jpg (1024 px wide, JPEG quality 70: small enough to look at in a session).
"""

import argparse
import json
import sys
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import GROUPS, OUT  # noqa: E402
# The reference palette's first three categorical slots (validated on the light surface; labels carry the values).
COLORS = ["#2a78d6", "#eb6834", "#1baf7a"]
FLOOR = 0.1  # the speed axis's left end
SURFACE, INK, MUTED = "#fcfcfb", "#0b0b0b", "#52514e"


def by_group(m, key, agg):
    return [agg(np.array(m[key])[list(i)]) for i in GROUPS.values()]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("scores", nargs="+", type=Path)
    args = parser.parse_args()
    runs = []
    for i, p in enumerate(args.scores):
        s = json.loads(p.read_text())
        if i == 0:
            runs.append(("concerts (held out)", s["reference"]))
        runs.append((Path(s["track"]).stem.replace("-dance", ""), s["overall"]))
    plt.rcParams.update({"font.size": 9, "axes.edgecolor": MUTED, "axes.labelcolor": INK, "xtick.color": MUTED,
                         "ytick.color": INK, "text.color": INK})
    fig, axes = plt.subplots(1, 2, figsize=(10.24, 4.2), dpi=100, facecolor=SURFACE)
    y = np.arange(len(GROUPS))
    h = 0.8 / len(runs)
    for k, (name, m) in enumerate(runs):
        bad = np.add(by_group(m, "out_of_range", np.mean), by_group(m, "too_sudden", np.mean)) * 100
        speed = by_group(m, "speed_50", np.median)
        off = (k - (len(runs) - 1) / 2) * h
        for ax, vals, fmt, floor in ((axes[0], bad, "{:.1f}%", 0), (axes[1], speed, "{:.2f}x", FLOOR)):
            # (a limb that never moves has no length on the log axis: drawn at its floor, labelled with its value)
            drawn = np.maximum(vals, floor)
            ax.barh(y + off, drawn, h - 0.04, color=COLORS[k % len(COLORS)], label=name)
            for yy, d, v in zip(y + off, drawn, vals):
                ax.text(d, yy, " " + fmt.format(v), va="center", fontsize=7.5, color=MUTED)
    axes[0].set_title("Frames outside the concerts' range or too sudden", loc="left", fontsize=10)
    axes[0].set_xlabel("% of shown member-frames (mean over the part's channels)")
    axes[1].set_title("Typical speed against the concerts'", loc="left", fontsize=10)
    axes[1].set_xlabel("median speed / concerts' median (log; 1 = as in the concerts)")
    axes[1].set_xscale("log")
    axes[1].axvline(1, color=MUTED, lw=1, ls="--")
    axes[1].set_xlim(FLOOR, 30)
    for ax in axes:
        ax.set_facecolor(SURFACE)
        ax.set_yticks(y, list(GROUPS))
        ax.invert_yaxis()
        ax.grid(axis="x", color="#e6e5e1", lw=0.6)
        ax.set_axisbelow(True)
        for side in ("top", "right"):
            ax.spines[side].set_visible(False)
    axes[0].legend(loc="lower right", frameon=False, fontsize=8)
    fig.tight_layout()
    OUT.mkdir(parents=True, exist_ok=True)
    out = OUT / "score.jpg"
    fig.savefig(out, facecolor=SURFACE, pil_kwargs={"quality": 70})
    print("wrote", out)


if __name__ == "__main__":
    main()
