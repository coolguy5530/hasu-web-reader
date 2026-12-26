"""Stage marks and facing for a movie song's cast, from the named detections through the song's camera (M18; Hikari's
tools/hikari/place.py, without its hand-blocked formations).

    uv run --no-project --with numpy --with scipy --with opencv-python-headless python -I tools/movie/place.py --song hanasakeba

Feet on the deck give the position when they are in frame. Otherwise the eyes or shoulders at the member's own height
do. Facing comes from the shoulder line and whether the face is visible, chosen frame by frame with a penalty on
turning. Hikari's song started from a formation blocked by hand for every shot and moved the camera along its axis to
keep it; here the camera was fitted to the set (PR 1), so the measured marks stand as they are. A member not named in a
take keeps her mark from the nearest take she was measured in, up to CARRY frames away, and is hidden where that mark
would show empty deck (Hikari's rule: not in shots looking down, distant shots or beside an unnamed dancer). Writes
Local/<song>-fit/place.npz (root: x, z, yaw per frame and member; active) and prints each take's marks.
"""

import argparse
import sys
from pathlib import Path

import numpy as np
from scipy.ndimage import gaussian_filter1d, maximum_filter1d

sys.path.insert(0, str(Path(__file__).resolve().parent))
from camera import floor_under  # noqa: E402
from names import identities, keypoints  # noqa: E402
from song import song  # noqa: E402
from stage import H, W, Stage  # noqa: E402
from tracks import Detections, head  # noqa: E402

YAWS = np.arange(0, 360, 15)
# A face this wide (px between the eyes) is measured by it: in a close-up the hips the detector reports are often
# guessed at the frame's edge, which shortens the body and pushes her back.
FACE = 12
CARRY = 240  # ten seconds of film
DOLLY = np.arange(-30, 30.01, 0.25)


def inside(p):
    return 2 < p[0] < W - 2 and 2 < p[1] < H - 6


def ray(st, n, uv):
    f = st.foc[n]
    return st.eye[n], st.rot[n] @ np.array([(uv[0] - W / 2) / f, -(uv[1] - H / 2) / f, 1.0])


def size_depth(st, n, at, length, span):
    """Depth along the camera axis of a body whose span (m) shows `length` px,
    foreshortened by the elevation of the ray to `at`."""
    d = ray(st, n, at)[1]
    return st.foc[n] * span * np.sqrt(1 - min(0.9, (d[1] / np.linalg.norm(d)) ** 2)) / length


def standing(k):
    """Eye and foot midpoints of a detection seen head to foot, or None.
    The detector guesses cut-off feet short of the edge, so they keep a margin."""
    if not all(k[i, 2] > 0.5 and inside(k[i]) for i in (1, 2)):
        return None
    ankles = [i for i in (15, 16) if k[i, 2] > 0.5 and 14 < k[i, 1] < H - 14 and 14 < k[i, 0] < W - 14]
    if not ankles:
        return None
    return k[1:3, :2].mean(0), k[ankles, :2].mean(0)


def ground(st, n, uv, height):
    o, d = ray(st, n, uv)
    if abs(d[1]) < 1e-4:
        return None
    t = (height - o[1]) / d[1]
    if t <= 0.3:
        return None
    p = o + t * d
    return p[[0, 2]], t


def sample(st, k, n, j, overhead=False, face=None):
    """Stage x/z, weight, depth and eye height (nan looking down) for one named detection.

    Depth comes from apparent size: the camera often sits at deck height,
    where intersecting a ray with the floor is badly conditioned. Looking
    down, the body is foreshortened by the ray's elevation, and a steep ray
    to the ankles meets the deck cleanly, so the feet decide there.
    """
    ok = lambda i: k[i, 2] > 0.5 and inside(k[i])
    mid = lambda a, b: (k[a, :2] + k[b, :2]) / 2
    eyes = ok(1) and ok(2)
    shoulders = ok(5) and ok(6)
    hips = ok(11) and ok(12)
    whole = standing(k)
    level = False
    if overhead and (eyes or shoulders):
        length, span, weight = 99, 1, 1.0
    elif eyes and face is not None and face >= FACE:
        # (the eyes' spacing is level: looking up or down doesn't foreshorten it)
        length, span, weight, level = face, st.eyes[j], 1.0, True
    elif whole:
        length, span, weight = np.linalg.norm(whole[0] - whole[1]), st.spans[j, 0], 1.0
    elif eyes and hips:
        length, span, weight = np.linalg.norm(mid(1, 2) - mid(11, 12)), st.spans[j, 1], 0.6
    elif shoulders and hips:
        length, span, weight = np.linalg.norm(mid(5, 6) - mid(11, 12)), st.spans[j, 2], 0.4
    else:
        return None
    if length < 8:
        return None
    if overhead:
        # Looking straight down, the eyes meet their own height cleanly.
        hit = ground(st, n, mid(1, 2) if eyes else mid(5, 6), st.eye_height(j) * (1 if eyes else 1.12 / 1.33))
        return (hit[0], weight, hit[1], np.nan) if hit else None
    at = mid(1, 2) if eyes else mid(5, 6)
    depth = st.foc[n] * span / length if level else size_depth(st, n, at, length, span)
    f = st.foc[n]
    p = st.eye[n] + st.rot[n] @ np.array([(at[0] - W / 2) / f * depth, -(at[1] - H / 2) / f * depth, depth])
    # The measured eye (or shoulder) height, to check against the floor under her.
    rise = p[1] if eyes else p[1] + (1.33 - 1.12) / 1.33 * st.eye_height(j)
    return p[[0, 2]], weight, depth, rise


def facing_cost(st, k, n, j, depth):
    """Unary cost for each stage yaw in YAWS, or zeros without evidence."""
    ls, rs = k[5], k[6]
    if min(ls[2], rs[2]) < 0.4:
        return np.zeros(len(YAWS))
    ratio = st.scale[j] / st.scale[0]
    if depth is None:
        # Close-ups: the eyes to the shoulder line give the scale.
        if k[1:3, 2].min() < 0.4:
            return np.zeros(len(YAWS))
        rise = np.linalg.norm(k[1:3, :2].mean(0) - (ls[:2] + rs[:2]) / 2)
        depth = st.foc[n] * 0.172 * ratio / max(rise, 4)
    half = st.foc[n] * 0.17 * ratio / depth
    rel = np.deg2rad(YAWS - st.yaw[n])
    fx, fz = np.sin(rel), np.cos(rel)
    # The member's right shoulder sits at +fz along the image x axis.
    span = (rs[0] - ls[0]) / 2
    face = min(k[0, 2], max(k[1, 2], k[2, 2]))
    mid = (ls[0] + rs[0]) / 2
    cost = ((np.abs(fz) * half - abs(span)) / half) ** 2
    if face > 0.6:
        # A visible face: the labels are trustworthy, she faces the lens.
        cost += ((fz * half - span) / half) ** 2
        cost += (((k[0, 0] - mid) - 0.55 * half * fx) / half) ** 2
        cost += 2.0 * (fz > 0.25)
        eyes = np.linalg.norm(k[1, :2] - k[2, :2])
        turn = abs(k[0, 0] - (k[1, 0] + k[2, 0]) / 2) / max(eyes, 1)
        if eyes >= FACE and turn < 0.35 and k[1:3, 2].min() > 0.6:
            # A close, frontal face (the nose between the eyes): there the shoulders are often cut off and say
            # little, and a body turned from the lens would show her eyes closer together than the film does.
            cost += 6.0 * (1 + fz)
    elif face < 0.25:
        cost += 1.5 * (fz < -0.25)
    return np.minimum(cost, 4)


def track_yaw(costs, turn=0.6):
    """Viterbi over stage yaw candidates with a quadratic turning penalty."""
    steps = (YAWS[:, None] - YAWS[None, :] + 180) % 360 - 180
    trans = turn * (steps / 30.0) ** 2
    total = costs[0].copy()
    back = np.zeros(costs.shape, int)
    for t in range(1, len(costs)):
        options = total[:, None] + trans
        back[t] = options.argmin(0)
        total = options.min(0) + costs[t]
    path = [int(total.argmin())]
    for t in range(len(costs) - 1, 0, -1):
        path.append(back[t, path[-1]])
    return YAWS[path[::-1]].astype(float)


def unnamed_near(detections, pick, lo, uv, seen):
    """Whether a detection nobody was named for sits by these head points."""
    hits = 0
    frames = np.flatnonzero(seen)
    for i in frames:
        ids, b, k = detections(lo + i)
        ids = [d for d in ids if d not in pick[lo + i]]
        if ids:
            gap = np.hypot(*(head(b[ids], k[ids]) - uv[i]).T)
            hits += (gap < 0.6 * (b[ids, 3] - b[ids, 1])).any()
    return hits >= 0.3 * len(frames)


def measure(st, pick, k, take):
    """One take's marks from its named detections: {member: (frames x 2 path, depth per frame)} and facings."""
    lo, hi = st.s.bounds[take : take + 2]
    overhead = st.looking_down(lo, hi)
    marks, yaws, rises = {}, {}, {}
    for j in np.flatnonzero((pick[lo:hi] >= 0).any(0)):
        # The eyes' widest spacing nearby: turning the head only ever narrows it.
        seen = (pick[lo:hi, j] >= 0) & (k[lo:hi, j, 1:3, 2].min(-1) > 0.5)
        span = np.where(seen, np.linalg.norm(k[lo:hi, j, 1, :2] - k[lo:hi, j, 2, :2], axis=-1), 0)
        face = maximum_filter1d(span, 13, mode="nearest")
        got = [(i, *r) for i, n in enumerate(range(lo, hi))
               if pick[n, j] >= 0 and (r := sample(st, k[n, j], n, j, overhead, face[i]))]
        depth = np.full(hi - lo, np.nan)
        if got:
            a = np.array([(i, *xz) for i, xz, _, _, _ in got])
            w = np.array([w for _, _, w, _, _ in got])
            for i, _, _, d, _ in got:
                depth[i] = d
            rises[j] = (np.median(a[:, 1:], 0), np.nanmedian([r for *_, r in got]) if any(np.isfinite(r) for *_, r in got) else np.nan)
            # Drop samples far from the take's median mark (keep the nearest if all are).
            gap = np.linalg.norm(a[:, 1:] - np.median(a[:, 1:], 0), axis=1)
            ok = (gap < 1.2) | (gap == gap.min())
            a, w = a[ok], w[ok]
            grid = np.zeros((hi - lo, 2))
            mass = np.zeros(hi - lo)
            np.add.at(grid, a[:, 0].astype(int), a[:, 1:] * w[:, None])
            np.add.at(mass, a[:, 0].astype(int), w)
            g = gaussian_filter1d(grid, 5.0, axis=0, mode="nearest")
            m = gaussian_filter1d(mass, 5.0, mode="nearest")
            has = m > 1e-3
            idx = np.arange(hi - lo)
            marks[j] = np.stack([np.interp(idx, idx[has], g[has, c] / m[has]) for c in range(2)], 1)
        if overhead:
            continue
        costs = np.array([facing_cost(st, k[n, j], n, j, None if np.isnan(depth[i]) else depth[i])
                          if pick[n, j] >= 0 else np.zeros(len(YAWS)) for i, n in enumerate(range(lo, hi))])
        if (costs.max(1) > 0).mean() >= 0.25:
            yaw = np.unwrap(np.deg2rad(track_yaw(costs)))
            yaws[j] = np.rad2deg(gaussian_filter1d(yaw, 2.0, mode="nearest"))
    return marks, yaws, rises


def onto_deck(xz, reach=0.75):
    """The nearest point on a floor (not the field) within reach of a mark measured just past an edge, or the mark."""
    if floor_under(*xz) >= 0:
        return xz
    for r in np.arange(0.05, reach + 0.01, 0.05):
        ring = [xz + r * np.array([np.cos(a), np.sin(a)]) for a in np.linspace(0, 2 * np.pi, 48, endpoint=False)]
        on = [q for q in ring if floor_under(*q) >= 0]
        if on:
            return on[0]
    return xz


def solve_shift(st, take, rises):
    """One camera move for a take whose camera disagrees with its dancers' size: along the camera's horizontal axis
    and up or down, so each measured member stands on a floor (deck, runway, stairs or gallery, not the field) with
    her eyes at her own height over it. A take disagrees when a measured member stands on the field or the take's
    median eye height is off by over a quarter; the others keep PR 1's camera. The smallest such move."""
    lo, hi = st.s.bounds[take : take + 2]
    n = (lo + hi) // 2
    js = list(rises)
    xz = np.array([rises[j][0] for j in js])
    rise = np.array([rises[j][1] for j in js])
    eh = np.array([st.eye_height(j) for j in js])
    level = np.isfinite(rise)
    floor0 = np.array([floor_under(*q) for q in xz])
    off = level.any() and abs(np.median(((rise - floor0) / eh)[level]) - 1) > 0.25
    if not off and (floor0 >= 0).all():
        return np.zeros(3)
    a = st.rot[n][[0, 2], 2]
    a = a / max(np.linalg.norm(a), 1e-6)

    def cost(d):
        p = xz + d * a
        floor = np.array([floor_under(*q) for q in p])
        need = (floor + eh - rise)[level]
        h = np.median(need) if level.any() else 0.0
        # A leap or a crouch is one member: the median deviation, not the worst.
        spread = (np.median(np.abs(need - h)) / 0.15) ** 2 if level.any() else 0.0
        field = 10.0 * (floor < 0).sum()
        under = 10.0 * (st.eye[lo:hi, 1].min() + h < floor_under(*(st.eye[n, [0, 2]] + d * a)) + 0.12)
        return spread + field + under + (d / 6) ** 2 + 0.5 * h**2, h

    best = min(DOLLY, key=lambda d: cost(d)[0])
    return np.array([best * a[0], cost(best)[1], best * a[1]])


def place(s):
    st = Stage(s)
    detections = Detections(s)
    pick, _ = identities(s)
    k = keypoints(s, pick)
    M, takes = len(s.cast), len(s.bounds) - 1
    root = np.zeros((s.frames, M, 3))
    active = np.zeros((s.frames, M), bool)
    measured = {}  # (take, member) -> mark at the take's middle, facing
    named = np.zeros((takes, M), bool)
    heights = np.full((takes, M), np.nan)  # measured eye height over the floor under her, in her own eye heights
    fixed = np.full((takes, M), np.nan)  # the same after the take's camera move
    shift = np.zeros((s.frames, 3))  # the camera's move per frame, in the stage's space
    for take in range(takes):
        lo, hi = s.bounds[take : take + 2]
        named[take] = (pick[lo:hi] >= 0).any(0)
        marks, yaws, rises = measure(st, pick, k, take)
        for j, (xz, rise) in rises.items():
            heights[take, j] = (rise - floor_under(*xz)) / st.eye_height(j)
        if rises:
            # The dancers and the camera move together: the picture stays the film's.
            v = solve_shift(st, take, rises)
            shift[lo:hi] = v
            for j in marks:
                marks[j] = marks[j] + v[[0, 2]]
                # A mark a few centimetres past an edge is the measurement's error, not a dancer in the audience.
                mid = marks[j][len(marks[j]) // 2]
                marks[j] = marks[j] + (onto_deck(mid) - mid)
                fixed[take, j] = (rises[j][1] + v[1] - floor_under(*(rises[j][0] + v[[0, 2]]))) / st.eye_height(j)
        for j, path in marks.items():
            root[lo:hi, j, :2] = path
            # Facing the lens when nothing says otherwise.
            root[lo:hi, j, 2] = yaws[j] if j in yaws else st.yaw[lo:hi] + 180
            active[lo:hi, j] = True
            measured[take, j] = (path[(hi - lo) // 2], root[(lo + hi) // 2, j, 2])
    st.eye += shift
    mids = np.array([(a + b) // 2 for a, b in zip(s.bounds, s.bounds[1:])])
    carried = np.zeros((takes, M), bool)
    for take in range(takes):
        lo, hi = s.bounds[take : take + 2]
        for j in range(M):
            if active[lo, j]:
                continue
            near = [(abs(mids[t] - mids[take]), t) for t in range(takes) if (t, j) in measured]
            if not near or min(near)[0] > CARRY:
                continue
            xz, yaw = measured[min(near)[1], j]
            root[lo:hi, j] = (*xz, yaw)
            if named[take, j]:
                # Named in the take but never measurable: keep her where she was.
                active[lo:hi, j] = True
                continue
            # Never named here. Over an empty patch of deck, keep her out of the picture; where an unnamed dancer
            # stands at her mark, or the take looks down or is distant (the detector misses whole dancers), keep her.
            p = np.c_[root[lo:hi, j, 0], np.full(hi - lo, st.eye_height(j)), root[lo:hi, j, 1]][:, None]
            uv, z = st.project(p, lo)
            uv, z = uv[:, 0], z[:, 0]
            seen = (z > 0.3) & (np.abs(uv[:, 0] - W / 2) < W / 2 + 16) & (uv[:, 1] > -16) & (uv[:, 1] < H + 16)
            small = np.median(st.foc[lo:hi] * 1.3 / np.maximum(z, 1e-3)) < 110
            if st.looking_down(lo, hi) or small or seen.mean() <= 0.5 or unnamed_near(detections, pick, lo, uv, seen):
                active[lo:hi, j] = True
                carried[take, j] = True
    np.savez(s.work / "place.npz", root=root, active=active, pick=pick, shift=shift)
    return st, root, active, named, carried, measured, heights, fixed, shift


def report(s, st, root, active, named, carried, measured, heights, fixed, shift):
    off = []
    for take in range(len(s.bounds) - 1):
        lo, hi = s.bounds[take : take + 2]
        n = (lo + hi) // 2
        row = []
        for j, m in enumerate(s.cast):
            if not active[n, j]:
                continue
            x, z, yaw = root[n, j]
            tag = "" if (take, j) in measured else "~"
            row.append(f"{m}{tag}({x:+.1f},{z:+.1f},{yaw % 360:.0f})")
            if (take, j) in measured and floor_under(x, z) < 0:
                off.append((take, m, round(x, 2), round(z, 2)))
        print(take, lo, " ".join(row))
    print(f"measured {len(measured)} take marks; carried {int(carried.sum())}; off the deck: {off}")
    for label, hs in (("as measured", heights), ("after the camera moves", fixed)):
        h = np.nanmedian(hs, 1)
        bad = [(t, round(float(v), 2)) for t, v in enumerate(h) if np.isfinite(v) and abs(v - 1) > 0.25]
        print(f"eye height over the floor / her own, {label}: median {np.nanmedian(h):.2f}; off by over 25%: {bad}")
    moved = [(t, *np.round(shift[s.bounds[t]], 1)) for t in range(len(s.bounds) - 1) if np.any(shift[s.bounds[t]])]
    print(f"camera moved in {len(moved)} takes (x, y, z m): {moved}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--song", required=True)
    s = song(parser.parse_args().song)
    report(s, *place(s))
