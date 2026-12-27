"""Stage marks and facing from the named detections, through the fitted camera.

Feet on the deck give the position when they are in frame. Otherwise the eyes
or shoulders at the member's own height do, and in a close-up the spacing of
the eyes of a face seen from the front. Facing comes from the shoulder
line and whether the face is visible, chosen frame by frame with a penalty on
turning. Where a shot has no names, the blocking formation stays.
"""

import numpy as np
from scipy.ndimage import gaussian_filter1d

from blocking import N, bounds, eye, rot, foc, ratio, cam, cast
from labels import COMPLETE, MARKS, NAMED_SHOTS, identities, keypoints
from tracks import detections, head
from registration import dolly

# Overhead shots: the shoulder line says nothing about facing there.
OVERHEAD = {1, 37, 40}
YAWS = np.arange(0, 360, 15)


def camera(advance=None):
    """Camera eyes after the forward shift, kept 0.12 m above the deck as in HikariDance."""
    E = eye + (dolly() if advance is None else advance)[:, None] * rot[:, :, 2]
    E[:, 1] = np.maximum(E[:, 1], 0.12)
    return E


def ray(n, uv, E, f=None):
    f = foc[n] if f is None else f
    d = rot[n] @ np.array([(uv[0] - 384) / f, -(uv[1] - 216) / f, 1.0])
    return E[n], d


def size_depth(n, at, length, span, E, f=None):
    """Depth along the camera axis of a body whose span (m) shows `length` px,
    foreshortened by the elevation of the ray to `at`."""
    f = foc[n] if f is None else f
    d = ray(n, at, E, f)[1]
    return f * span * np.sqrt(1 - min(0.9, (d[1] / np.linalg.norm(d)) ** 2)) / length


def standing(k):
    """Eye and foot midpoints of a detection seen head to foot, or None.
    The detector guesses cut-off feet short of the edge, so they keep a margin."""
    inside = lambda p: 2 < p[0] < 766 and 2 < p[1] < 426
    if not all(k[i, 2] > 0.5 and inside(k[i]) for i in (1, 2)):
        return None
    ankles = [i for i in (15, 16) if k[i, 2] > 0.5 and 14 < k[i, 1] < 418 and 14 < k[i, 0] < 754]
    if not ankles:
        return None
    return k[1:3, :2].mean(0), k[ankles, :2].mean(0)


def ground(n, uv, height, E):
    o, d = ray(n, uv, E)
    if abs(d[1]) < 1e-4:
        return None
    t = (height - o[1]) / d[1]
    if t <= 0.3:
        return None
    p = o + t * d
    return p[[0, 2]], t


# Unity lengths of each member (eye to ankle, eye to hip, shoulder to hip).
SPANS = np.array([
    [1.283, 0.576, 0.406], [1.315, 0.587, 0.422], [1.245, 0.558, 0.395], [1.343, 0.580, 0.404],
    [1.243, 0.533, 0.369], [1.330, 0.566, 0.398], [1.418, 0.605, 0.418], [1.268, 0.544, 0.375],
])
# Unity eye spacing of each member (m), from the HIKARI_MEASURE bones. On faces seen
# from the front it gives the same depth as the head-to-foot span (median 0.98).
EYES = np.array([0.080, 0.086, 0.082, 0.0842, 0.082, 0.078, 0.084, 0.0868])


def frontal(k):
    """Eye spacing (px) of a face seen from the front, nose between the eyes, or None."""
    if k[[0, 1, 2], 2].min() <= 0.5:
        return None
    across = k[1, 0] - k[2, 0]
    spacing = np.linalg.norm(k[1, :2] - k[2, :2])
    if spacing < 20 or abs(across) < 0.5 * spacing or not 0.3 < (k[0, 0] - k[2, 0]) / across < 0.7:
        return None
    return spacing


def nearer(k, n, j, length, span, E):
    """Whether her head says she is much nearer than her head-to-foot span does:
    then the feet found are not hers (someone behind, or a guess at the edge).
    Nose to the farther ear is 0.119 m across the members' heads (IQR 0.105-0.138);
    turned to the lens it reads short, so it can only make her look farther."""
    ears = [i for i in (3, 4) if k[i, 2] > 0.6]
    if k[0, 2] <= 0.6 or not ears:
        return False
    head = max(np.linalg.norm(k[0, :2] - k[i, :2]) for i in ears)
    if head < 6:
        return False
    at = k[1:3, :2].mean(0)
    return size_depth(n, at, length, span, E) > 1.6 * foc[n] * 0.119 * ratio[j] / head


def sample(k, n, j, E, overhead=False):
    """Stage x/z, weight and depth for one named detection.

    Depth comes from apparent size: the camera often sits at deck height,
    where intersecting a ray with the floor is badly conditioned. Looking
    down, the body is foreshortened by the ray's elevation, and a steep ray
    to the ankles meets the deck cleanly, so the feet decide there.
    """
    inside = lambda p: 2 < p[0] < 766 and 2 < p[1] < 426
    ok = lambda i: k[i, 2] > 0.5 and inside(k[i])
    mid = lambda a, b: (k[a, :2] + k[b, :2]) / 2
    eyes = ok(1) and ok(2)
    shoulders = ok(5) and ok(6)
    hips = ok(11) and ok(12)
    whole = standing(k)
    if overhead and (eyes or shoulders):
        length, span, weight = 99, 1, 1.0
    elif whole and not nearer(k, n, j, np.linalg.norm(whole[0] - whole[1]), SPANS[j, 0], E):
        length, span, weight = np.linalg.norm(whole[0] - whole[1]), SPANS[j, 0], 1.0
    elif eyes and hips:
        length, span, weight = np.linalg.norm(mid(1, 2) - mid(11, 12)), SPANS[j, 1], 0.6
    elif shoulders and hips:
        length, span, weight = np.linalg.norm(mid(5, 6) - mid(11, 12)), SPANS[j, 2], 0.4
    elif eyes and (spacing := frontal(k)):
        # A close-up face: the eye spacing gives the depth.
        depth = foc[n] * EYES[j] / spacing
        return onto(n, mid(1, 2), depth, E), 0.5, depth
    else:
        return None
    if length < 8:
        return None
    if overhead:
        # Looking straight down, the eyes meet their own height cleanly.
        hit = ground(n, mid(1, 2) if eyes else mid(5, 6), (1.33 if eyes else 1.12) * ratio[j], E)
        return (hit[0], weight, hit[1]) if hit else None
    at = mid(1, 2) if eyes else mid(5, 6)
    depth = size_depth(n, at, length, span, E)
    return onto(n, at, depth, E), weight, depth


def onto(n, uv, depth, E):
    """Stage x/z of the point at this depth on the ray through uv."""
    p = E[n] + rot[n] @ np.array([(uv[0] - 384) / foc[n] * depth, -(uv[1] - 216) / foc[n] * depth, depth])
    return p[[0, 2]]


def facing_cost(k, n, j, depth):
    """Unary cost for each stage yaw in YAWS, or zeros without evidence."""
    ls, rs = k[5], k[6]
    if min(ls[2], rs[2]) < 0.4:
        return np.zeros(len(YAWS))
    if depth is None:
        # Close-ups: the eyes to the shoulder line give the scale.
        if k[1:3, 2].min() < 0.4:
            return np.zeros(len(YAWS))
        rise = np.linalg.norm(k[1:3, :2].mean(0) - (ls[:2] + rs[:2]) / 2)
        depth = foc[n] * 0.172 * ratio[j] / max(rise, 4)
    half = foc[n] * 0.17 * ratio[j] / depth
    rel = np.deg2rad(YAWS - cam[n, 6])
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


def unnamed_near(pick, lo, uv, seen):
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


def marked(s, root, E, pick, own):
    """Samples and facings from the hand marks of one shot.

    A mark yields to a named detection of the same member in its frame, but for
    its facing and a measured eye spacing. With a
    foot the head-to-foot span gives the depth, as for a detection; from above
    the eye height does; a marked eye spacing does for a face seen from the
    front. Otherwise the head takes the depth of the member's own
    nearest detection in the shot (own: member -> [(frame index, depth)]), else
    the shot's measured marks (not a close-up face's), else the blocking's, and
    moves onto its own ray.
    """
    lo = bounds[s]
    samples, facing, loose, known = {}, {}, [], []
    for member, n, hx, hy, fx, fy, turn, *eyes in MARKS.get(s, []):
        j = cast.index(member)
        if turn is not None:
            # Measured from her own line of sight to the lens, not the optical axis.
            bearing = np.rad2deg(np.arctan((hx - 384) / foc[n]))
            facing.setdefault(j, []).append((n - lo, cam[n, 6] + bearing + 180 - turn))
        if eyes:
            # A measured size stands even beside a named detection, which may give none.
            depth = foc[n] * EYES[j] / eyes[0]
            samples.setdefault(j, []).append((n - lo, onto(n, (hx, hy), depth, E), 1.0, depth))
            continue
        if pick[n, j] >= 0:
            continue
        k = np.zeros((17, 3))
        k[1:3] = hx, hy, 1
        if fy is not None:
            k[15:17] = fx, fy, 1
        got = sample(k, n, j, E, s in OVERHEAD)
        if got:
            samples.setdefault(j, []).append((n - lo, got[0], 1.0, got[2]))
            known.append(got[2])
        else:
            loose.append((j, n, hx, hy))
    for j, n, hx, hy in loose:
        if own.get(j):
            depth = min(own[j], key=lambda x: abs(x[0] - (n - lo)))[1]
        elif known:
            depth = np.median(known)
        else:
            q = (np.array([root[n, j, 0], 1.33 * ratio[j], root[n, j, 1]]) - E[n]) @ rot[n]
            depth = max(q[2], 0.5)
        samples.setdefault(j, []).append((n - lo, onto(n, (hx, hy), depth, E), 0.6, depth))
    return samples, facing


def apply(root, active):
    """Replace the blocking where a shot has names.

    Returns the names, their keypoints and a forward camera shift per frame.
    Apparent size fixes how far each member is from the lens; the camera then
    moves along its own axis so the formation stays on the deck where the
    blocking had it.
    """
    pick, _ = identities()
    k = keypoints(pick)
    E = camera()
    shift = np.zeros(N)
    for s in NAMED_SHOTS:
        lo, hi = bounds[s : s + 2]
        frames = np.arange(lo, hi)
        detected = (pick[lo:hi] >= 0).any(0)
        found = {}
        for j in np.flatnonzero(detected):
            got = [(i, *r) for i, n in enumerate(frames)
                   if pick[n, j] >= 0 and (r := sample(k[n, j], n, j, E, s in OVERHEAD))]
            if got:
                found[j] = got
        samples, facing = marked(s, root, E, pick, {j: [(i, d) for i, _, _, d in g] for j, g in found.items()})
        for j, got in found.items():
            samples[j] = samples.get(j, []) + got
        named = detected.copy()
        named[list(samples) + list(facing)] = True
        if samples and s not in OVERHEAD:
            ahead = rot[lo:hi, [0, 2], 2]
            num = den = 0.0
            for j, got in samples.items():
                if not active[lo, j]:
                    continue
                for i, xz, w, _ in got:
                    num += w * (root[lo + i, j, :2] - xz) @ ahead[i]
                    den += w * ahead[i] @ ahead[i]
            delta = num / max(den, 1e-6)
            shift[lo:hi] = delta
            for j, got in samples.items():
                samples[j] = [(i, xz + delta * ahead[i], w, d) for i, xz, w, d in got]
        for j in range(8):
            if not named[j]:
                # Never named in this shot. Over an empty patch of deck, keep
                # her out of the picture. Where an unnamed dancer stands at her
                # mark (a ring seen from above, a far line), she is that dancer.
                if s in COMPLETE:
                    # The marks name everyone the film shows in this shot.
                    active[lo:hi, j] = 0
                elif active[lo, j]:
                    p = np.c_[root[lo:hi, j, 0], np.full(hi - lo, 1.3), root[lo:hi, j, 1]]
                    q = np.einsum("tk,tkl->tl", p - (E[lo:hi] + shift[lo:hi, None] * rot[lo:hi, :, 2]), rot[lo:hi])
                    z = np.maximum(q[:, 2], 1e-3)
                    uv = np.c_[384 + q[:, 0] * foc[lo:hi] / z, 216 - q[:, 1] * foc[lo:hi] / z]
                    seen = (q[:, 2] > 0.3) & (np.abs(uv[:, 0] - 384) < 400)
                    # Seen from above or far off, the detector misses whole dancers.
                    small = np.median(foc[lo:hi] * 1.3 / z) < 110
                    if s in OVERHEAD or small:
                        continue
                    if seen.mean() > 0.5 and not unnamed_near(pick, lo, uv, seen):
                        active[lo:hi, j] = 0
                continue
            depth = np.full(hi - lo, np.nan)
            if j in samples:
                a = np.array([(i, *xz) for i, xz, _, _ in samples[j]])
                w = np.array([w for _, _, w, _ in samples[j]])
                for i, _, _, d in samples[j]:
                    depth[i] = d
                # Drop samples far from the median mark of the half second around them
                # (keep the nearest if all are): where the camera orbits, a dancer's
                # mark drifts, and one median for the shot froze her at one end.
                # A sample with fewer than three around it is held to the shot's median.
                near = [np.abs(a[:, 0] - t) <= 12 for t in a[:, 0]]
                local = np.array([np.median(a[m, 1:] if m.sum() >= 3 else a[:, 1:], 0) for m in near])
                gap = np.linalg.norm(a[:, 1:] - local, axis=1)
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
                path = np.stack([np.interp(idx, idx[has], g[has, c] / m[has]) for c in range(2)], 1)
                r = np.linalg.norm(path, axis=1, keepdims=True)
                root[lo:hi, j, :2] = path * np.minimum(1, 3.8 / np.maximum(r, 1e-6))
            elif not active[lo, j]:
                # Named, but never measurable and absent from the blocking:
                # there is no mark to show her at.
                continue
            active[lo:hi, j] = 1
            if s in OVERHEAD and j not in facing:
                continue
            costs = np.array([facing_cost(k[n, j], n, j, None if np.isnan(depth[i]) else depth[i])
                              if pick[n, j] >= 0 and s not in OVERHEAD else np.zeros(len(YAWS))
                              for i, n in enumerate(frames)])
            # A marked facing is a strong vote at its frame, among the detections' own.
            for i, yaw in facing.get(j, []):
                off = (YAWS - yaw + 180) % 360 - 180
                costs[i] = np.minimum(4, (off / 30.0) ** 2)
            if j not in facing and (costs.max(1) > 0).mean() < 0.25:
                continue
            yaw = np.unwrap(np.deg2rad(track_yaw(costs)))
            root[lo:hi, j, 2] = np.rad2deg(gaussian_filter1d(yaw, 2.0, mode="nearest"))
    return pick, k, shift


def absent(face, depth, pick):
    """Frames to hide a member: Unity would draw her in the picture where the film
    has nobody, no name of hers within 6 frames (the audit's step) and no detected
    person within 40 px of her eyes. Not in the overhead or curated shots, nor
    where she is small (the detector misses whole far dancers); runs under 4
    frames stay drawn, so nobody flickers."""
    named = pick >= 0
    for s, marks in MARKS.items():
        for member, n, *_ in marks:
            named[n, cast.index(member)] = True
    inside = (face[..., 0] > 0) & (face[..., 0] < 768) & (face[..., 1] > 0) & (face[..., 1] < 432) & (depth > 0.3)
    big = foc[:, None] * 1.3 / np.maximum(depth, 1e-3) >= 110
    hide = np.zeros((N, 8), bool)
    for s, (lo, hi) in enumerate(zip(bounds, bounds[1:])):
        if s in OVERHEAD or s in COMPLETE or not named[lo:hi].any():
            continue
        near = named[lo:hi].copy()
        for j in range(8):
            for i in np.flatnonzero(named[lo:hi, j]):
                near[max(0, i - 6):i + 7, j] = True
        for i in range(hi - lo):
            n = lo + i
            maybe = np.flatnonzero(inside[n] & big[n] & ~near[i])
            if not len(maybe):
                continue
            ids, b, k = detections(n)
            heads = head(b[ids], k[ids])
            for j in maybe:
                hide[n, j] = not len(heads) or np.hypot(*(heads - face[n, j]).T).min() > 40
        for j in range(8):
            run = np.r_[0, hide[lo:hi, j].astype(int), 0]
            edges = np.flatnonzero(np.diff(run))
            for a, b_ in zip(edges[::2], edges[1::2]):
                if b_ - a < 4:
                    hide[lo + a:lo + b_, j] = False
    return hide


if __name__ == "__main__":
    from blocking import root, active

    before = root.copy()
    _, _, shift = apply(root, active)
    for s in NAMED_SHOTS:
        lo, hi = bounds[s : s + 2]
        n = (lo + hi) // 2
        moved = np.linalg.norm(root[n, :, :2] - before[n, :, :2], axis=1)
        turned = (root[n, :, 2] - before[n, :, 2] + 180) % 360 - 180
        print(s, n, "dolly %+.1f" % shift[n], " ".join(f"{m}{d:.1f}/{t:+.0f}" + ("" if active[n, j] else "x")
                             for j, (m, d, t) in enumerate(zip(cast, moved, turned))))
