"""Frame-by-frame position check of rendered Unity bones against the audited names.
uv run --with numpy --with scipy --with opencv-python python -B tools/hikari/check_positions.py BONES.bin [BEFORE.bin]   (bones from the HIKARI_MEASURE pass)
Per shot: median eye error (px at 768x432) over every named detection and hand mark, and the
share of member-frames more than 40 px off. Lists the worst stretches."""
import sys
import numpy as np
from blocking import N, bounds, cast
from check_alignment import read
from labels import MARKS, identities, keypoints

if len(sys.argv) not in (2, 3):
    raise SystemExit(__doc__)

pick, _ = identities()
k = keypoints(pick)
# Reference eye point per (frame, member): named detection eyes, else hand-marked head.
ref = np.full((N, 8, 2), np.nan)
eyes_ok = (k[:, :, 1, 2] > 0.5) & (k[:, :, 2, 2] > 0.5) & (pick >= 0)
ref[eyes_ok] = k[eyes_ok][:, 1:3, :2].mean(1)
for s, ms in MARKS.items():
    for m, n, hx, hy, *_ in ms:
        if pick[n, cast.index(m)] < 0:   # a mark yields to a named detection
            ref[n, cast.index(m)] = (hx, hy)


def errors(path):
    b = read(path)
    eye = b[:, :, 1:3, 3:5].mean(2)
    vis = b[:, :, 17, 1] > 0.2
    has = ~np.isnan(ref[..., 0])
    err = np.where(vis, np.linalg.norm(eye - ref, axis=-1), 999.0)   # a named member not drawn counts as missing
    return np.where(has, err, np.nan)


runs = [errors(p) for p in sys.argv[1:]]
names = ['after', 'before'][:len(runs)]
print('shot frames       ' + '   '.join(f'{n:>18}' for n in names))
worst = []
for s in range(len(bounds) - 1):
    lo, hi = bounds[s:s + 2]
    cells = []
    for e in runs:
        v = e[lo:hi][~np.isnan(e[lo:hi])]
        if len(v) < 5:
            cells.append(None)
            continue
        cells.append((np.median(np.minimum(v, 200)), (v > 40).mean() * 100, (v >= 999).mean() * 100))
    if cells[0] is None:
        continue
    print(f'{s:4d} {lo:4d}-{hi - 1:<4d} ' + '   '.join(
        f'{c[0]:5.1f}px {c[1]:3.0f}%>40 {c[2]:3.0f}%gone' if c else '        -         ' for c in cells))
    e = runs[0][lo:hi]
    for j in range(8):
        bad = np.flatnonzero(e[:, j] > 40)
        if len(bad) >= 6:
            worst.append((len(bad), s, cast[j], lo + bad[0], lo + bad[-1], np.nanmedian(np.minimum(e[bad, j], 200))))
allv = [e[~np.isnan(e)] for e in runs]
print('all: ' + '   '.join(f'median {np.median(np.minimum(v, 200)):.1f}px, >40px {100 * (v > 40).mean():.0f}%, missing {100 * (v >= 999).mean():.1f}%' for v in allv))
print('\nworst stretches in the first file (member-frames > 40 px):')
for n, s, m, a, b_, med in sorted(worst, reverse=True)[:25]:
    print(f'  shot {s:2d} {m}: {n} frames between {a} and {b_}, median {med:.0f} px')
