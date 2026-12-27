"""Frame-by-frame position check of rendered Unity bones against the audited names.
uv run --with numpy --with scipy --with opencv-python python -B tools/hikari/check_positions.py BONES.bin [BEFORE.bin]   (bones from the HIKARI_MEASURE pass)
Per shot: median eye error (px at 768x432) over every named detection and hand mark, and the
share of member-frames more than 40 px off. Size: the film's scale at the head (eye spacing of a
face seen from the front over the member's own, place.EYES) against Unity's (rendered eye spacing
over the eyes' world spacing across the camera, so a turned head doesn't count), as the median
ratio and the share more than 25% off. Extra: member-frames Unity draws in the picture where the film
has no name of hers within 6 frames (the audit's step; a curated shot's marks hold for the shot) and
no detected person within 40 px of her eyes, if she stands at least 100 px tall. Lists the worst stretches."""
import sys
import numpy as np
from blocking import N, bounds, cast, rot
from check_alignment import read
from labels import COMPLETE, MARKS, identities, keypoints
from place import EYES, frontal
from tracks import detections, head

if len(sys.argv) not in (2, 3):
    raise SystemExit(__doc__)

pick, _ = identities()
k = keypoints(pick)
# Reference eye point per (frame, member): named detection eyes, else hand-marked head.
ref = np.full((N, 8, 2), np.nan)
eyes_ok = (k[:, :, 1, 2] > 0.5) & (k[:, :, 2, 2] > 0.5) & (pick >= 0)
ref[eyes_ok] = k[eyes_ok][:, 1:3, :2].mean(1)
# Film scale (px per m at the head) where a face is seen from the front, or a mark gives its eyes.
scale = np.full((N, 8), np.nan)
for n, j in zip(*np.nonzero(pick >= 0)):
    scale[n, j] = (frontal(k[n, j]) or np.nan) / EYES[j]
for s, ms in MARKS.items():
    for m, n, hx, hy, fx, fy, turn, *eyes in ms:
        if pick[n, cast.index(m)] < 0:   # a mark yields to a named detection
            ref[n, cast.index(m)] = (hx, hy)
            if eyes:
                scale[n, cast.index(m)] = eyes[0] / EYES[cast.index(m)]
# Where the film has her: a name within 6 frames in the same shot.
has_ref = ~np.isnan(ref[..., 0])
present = np.zeros((N, 8), bool)
for s, (lo, hi) in enumerate(zip(bounds, bounds[1:])):
    for j in range(8):
        f = np.flatnonzero(has_ref[lo:hi, j])
        if s in COMPLETE and len(f):
            present[lo:hi, j] = True
        for i in f:
            present[lo + max(0, i - 6):lo + min(hi - lo, i + 7), j] = True
# Every detected person's head, to tell an unnamed dancer from empty picture.
heads = []
for n in range(N):
    ids, b, kk = detections(n)
    heads.append(head(b[ids], kk[ids]))


def errors(path):
    b = read(path)
    eye = b[:, :, 1:3, 3:5].mean(2)
    vis = b[:, :, 17, 1] > 0.2
    has = ~np.isnan(ref[..., 0])
    err = np.where(vis, np.linalg.norm(eye - ref, axis=-1), 999.0)   # a named member not drawn counts as missing
    across = np.einsum('tjk,tkl->tjl', b[:, :, 1, :3] - b[:, :, 2, :3], rot[:, :, :2])
    drawn = np.linalg.norm(b[:, :, 1, 3:5] - b[:, :, 2, 3:5], axis=-1)
    width = np.linalg.norm(across, axis=-1)
    size = np.where(vis & (width > 0.3 * EYES), scale * width / np.maximum(drawn, 1e-3), np.nan)
    # Far dancers (under 100 px eye to ankle) are often missed by the detector, so they don't count.
    tall = np.linalg.norm(eye - b[:, :, 13:15, 3:5].mean(2), axis=-1) >= 100
    shown = vis & tall & (eye[..., 0] > 0) & (eye[..., 0] < 768) & (eye[..., 1] > 0) & (eye[..., 1] < 432) & ~present
    extra = np.zeros((N, 8), bool)
    for n, j in zip(*np.nonzero(shown)):
        extra[n, j] = not len(heads[n]) or np.hypot(*(heads[n] - eye[n, j]).T).min() > 40
    return np.where(has, err, np.nan), size, extra


runs, sizes, extras = zip(*[errors(p) for p in sys.argv[1:]])
names = ['after', 'before'][:len(runs)]
print('shot frames       ' + '   '.join(f'{n:>18}' for n in names))
OFF = np.log(1.25)


def size_cell(r):
    return f'x{np.median(r):4.2f} {100 * (np.abs(np.log(r)) > OFF).mean():3.0f}%off' if len(r) >= 3 else ' ' * 12


worst, wrong = [], []
for s in range(len(bounds) - 1):
    lo, hi = bounds[s:s + 2]
    cells = []
    for e, z in zip(runs, sizes):
        v = e[lo:hi][~np.isnan(e[lo:hi])]
        if len(v) < 5:
            cells.append(None)
            continue
        r = z[lo:hi][~np.isnan(z[lo:hi])]
        cells.append(f'{np.median(np.minimum(v, 200)):5.1f}px {(v > 40).mean() * 100:3.0f}%>40 '
                     f'{(v >= 999).mean() * 100:3.0f}%gone  size {size_cell(r)}')
    if cells[0] is None:
        continue
    print(f'{s:4d} {lo:4d}-{hi - 1:<4d} ' + '   '.join(c or ' ' * 45 for c in cells))
    e, z = runs[0][lo:hi], sizes[0][lo:hi]
    for j in range(8):
        bad = np.flatnonzero(e[:, j] > 40)
        if len(bad) >= 6:
            worst.append((len(bad), s, cast[j], lo + bad[0], lo + bad[-1], np.nanmedian(np.minimum(e[bad, j], 200))))
        off = np.flatnonzero(np.abs(np.log(z[:, j])) > OFF)
        if len(off) >= 6:
            wrong.append((len(off), s, cast[j], lo + off[0], lo + off[-1], np.median(z[off, j])))
allv = [e[~np.isnan(e)] for e in runs]
allr = [z[~np.isnan(z)] for z in sizes]
print('all: ' + '   '.join(f'median {np.median(np.minimum(v, 200)):.1f}px, >40px {100 * (v > 40).mean():.2f}%, missing '
                           f'{100 * (v >= 999).mean():.1f}%, size {size_cell(r)}, extra {x.sum()}'
                           for v, r, x in zip(allv, allr, extras)))
print('extra member-frames by shot (first file): ' + ' '.join(
    f'{s}:{extras[0][lo:hi].sum()}' for s, (lo, hi) in enumerate(zip(bounds, bounds[1:])) if extras[0][lo:hi].sum()))
print('\nworst stretches in the first file (member-frames > 40 px):')
for n, s, m, a, b_, med in sorted(worst, reverse=True)[:25]:
    print(f'  shot {s:2d} {m}: {n} frames between {a} and {b_}, median {med:.0f} px')
print('\nworst sizes in the first file (member-frames more than 25% off; above 1 the film is bigger):')
for n, s, m, a, b_, med in sorted(wrong, reverse=True)[:15]:
    print(f'  shot {s:2d} {m}: {n} frames between {a} and {b_}, median x{med:.2f}')
