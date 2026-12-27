"""Constraints for registering the cast to the supplied cut in stage space."""

import numpy as np
from scipy.interpolate import PchipInterpolator
from scipy.optimize import linear_sum_assignment

from blocking import N, active, bounds, cast, observe, ratio
from paths import work

# Eye-line guides (film frame, x, y at 768x432). These identify the subject
# when someone passes in front of her, a screen contains a face, or the
# automatic detector drops out. The detector supplies the intervening poses.
GUIDES = {
    2: {"K": [(133, 525, 475), (159, 534, 342), (175, 514, 223), (188, 495, 175)]},
    8: {
        "S": [(398, 558, 135), (417, 476, 132), (438, 430, 144)],
        "Z": [(398, 307, 162), (417, 204, 150), (438, 200, 139)],
    },
    9: {"R": [(439, 190, 124), (456, 283, 171), (472, 292, 151)], "H": [(439, 474, 110), (471, 530, 107)]},
    10: {"C": [(475, 432, 190), (490, 422, 204), (503, 394, 186)]},
    11: {"I": [(505, 360, 160), (519, 317, 158), (531, 269, 143)]},
    13: {"R": [(571, 536, 444), (583, 474, 352), (592, 434, 281), (603, 450, 217), (614, 385, 181)]},
    16: {"S": [(751, 490, 333), (762, 476, 313), (772, 460, 255), (782, 449, 225), (794, 434, 192)]},
    18: {
        "S": [
            (886, 207, 139),
            (914, 152, 123),
            (950, 184, 142),
            (975, 122, 133),
            (989, 270, 166),
            (1003, 103, 170),
            (1026, -18, 181),
            (1040, 112, 178),
            (1065, 175, 160),
        ],
        "K": [
            (886, 384, 157),
            (916, 401, 157),
            (951, 366, 156),
            (975, 381, 152),
            (989, 571, 156),
            (1002, 421, 178),
            (1026, 266, 164),
            (1040, 376, 180),
            (1065, 393, 162),
        ],
        "R": [
            (886, 570, 148),
            (914, 640, 138),
            (951, 589, 175),
            (975, 718, 190),
            (989, 856, 161),
            (1003, 733, 181),
            (1026, 564, 179),
            (1040, 623, 169),
            (1065, 563, 174),
        ],
    },
    19: {"H": [(1067, 461, 243), (1085, 433, 203), (1107, 474, 195), (1126, 276, 155), (1148, 200, 138)]},
    20: {
        "H": [(1150, 392, 145), (1172, 420, 125), (1194, 768, 145)],
        "G": [(1151, 172, 184), (1172, 119, 165), (1194, 316, 131), (1214, 682, 117), (1236, 821, 110)],
        "Z": [(1194, 62, 178), (1214, 195, 152), (1235, 347, 146)],
    },
    21: {
        "Z": [(1238, 211, 229), (1261, 226, 220), (1282, 244, 179), (1327, 295, 209)],
        "S": [(1238, 518, 201), (1261, 522, 201), (1282, 534, 147), (1327, 546, 162)],
    },
    23: {
        "G": [(1369, 329, 149), (1390, 295, 171), (1412, 415, 163), (1433, 369, 150), (1456, 485, 175)],
        "Z": [(1369, -4, 228), (1391, 58, 227), (1412, 117, 196), (1433, 163, 184), (1456, 195, 166)],
        "H": [(1369, 812, 140), (1391, 702, 179), (1412, 659, 171), (1433, 618, 169), (1456, 726, 141)],
    },
    24: {"I": [(1457, 325, 130), (1477, 437, 119), (1495, 395, 138)]},
    25: {"C": [(1496, 387, 132), (1515, 312, 135), (1536, 283, 132)]},
    26: {
        "H": [(1537, 542, 161), (1557, 240, 169), (1575, -10, 186)],
        "G": [(1557, 785, 120), (1575, 513, 125), (1593, 246, 127), (1614, -24, 175)],
        "Z": [(1593, 784, 128), (1614, 462, 157)],
    },
    29: {
        "S": [(1742, -42, 138), (1757, 80, 173), (1771, 133, 184), (1799, 151, 219)],
        "K": [(1742, 367, 182), (1757, 374, 208), (1771, 402, 195), (1801, 401, 224)],
        "R": [(1742, 831, 227), (1757, 679, 247), (1771, 643, 205), (1799, 640, 227)],
    },
    30: {"R": [(1982, 580, 211), (1991, 452, 211), (2008, 428, 173)]},
    32: {
        "S": [(2063, 99, 432), (2087, 119, 361), (2110, 183, 268)],
        "K": [(2063, 375, 456), (2087, 397, 378), (2110, 454, 302)],
        "R": [(2063, 614, 430), (2087, 683, 360), (2110, 735, 260)],
    },
    33: {
        "R": [(2111, 177, 237), (2142, 96, 275), (2172, 101, 248)],
        "K": [(2111, 390, 232), (2142, 320, 229), (2172, 364, 247)],
        "S": [(2111, 604, 242), (2142, 567, 242), (2172, 655, 238)],
    },
    34: {
        "I": [(2173, 500, 221), (2178, 453, 180), (2187, 340, 146), (2191, 247, 131)],
        "Z": [(2193, 557, 318), (2200, 463, 294), (2206, 349, 157), (2214, 222, 119)],
        "G": [(2219, 542, 308), (2227, 315, 187), (2233, 190, 128)],
        "H": [(2236, 571, 181), (2245, 333, 171), (2252, 115, 121)],
        "C": [(2259, 566, 313), (2267, 390, 197), (2278, 393, 237)],
    },
    36: {
        "K": [(2308, 651, 275), (2323, 444, 170), (2341, 276, 206), (2357, 209, 171), (2375, 147, 180)],
        "S": [(2352, 780, 131), (2357, 705, 104), (2375, 564, 116)],
    },
    41: {"K": [(2585, 263, 214), (2594, 434, 229), (2602, 400, 190), (2610, 399, 194), (2621, 403, 197)]},
}


# Member-frames whose eyes come from a hand mark (set by subjects()).
HAND = np.zeros((N, 8), bool)


def subjects():
    """Associate primary actors across occlusions, before fitting any root motion.

    In a shot with names (labels.py) only the named detections count. The
    formation assignment and the guides' reassignment stay for the rest."""
    from labels import ANCHORS, COMPLETE, MARKS, identities, keypoints

    detected, cost = observe()
    pick, _ = identities()
    named = keypoints(pick)
    # Overhead and close-up stretches that observe() leaves out stay out.
    skipped = np.zeros(N, bool)
    # Not Kosuzu's close-up (shot 2): one named face, whose eyes give the size.
    skipped[: bounds[2]] = skipped[bounds[3] : 310] = skipped[2378:2455] = skipped[2527:2584] = True
    for shot in ANCHORS:
        lo, hi = bounds[shot : shot + 2]
        f = np.arange(lo, hi)[~skipped[lo:hi]]
        detected[f] = named[f]
        cost[f] = np.where(pick[f] >= 0, 0.2, 10.0)
    # Hand marks are reliable even where the detector is not: eyes and feet. A
    # mark yields to a named detection in its frame; in the stretches observe()
    # leaves out, only the curated complete shots' marks count.
    for shot, marks in MARKS.items():
        for member, n, hx, hy, fx, fy, turn, *eyes in marks:
            j = cast.index(member)
            if pick[n, j] >= 0 or (skipped[n] and shot not in COMPLETE):
                continue
            detected[n, j] = 0
            detected[n, j, 1:3] = hx, hy, 0.9
            HAND[n, j] = True
            if eyes and turn is not None and abs(turn) < 45:
                # A face from the front: her left eye on the image's right.
                detected[n, j, 1:3, 0] += np.array([0.5, -0.5]) * eyes[0]
            if fy is not None:
                # One marked foot between the two ankles: half weight each.
                detected[n, j, 15:17] = fx, fy, 0.67
            cost[n, j] = 0.2
    focus = np.zeros((N, 8))
    anchors = np.zeros((N, 8, 2))
    for shot, guides in GUIDES.items():
        lo, hi = bounds[shot : shot + 2]
        for member, knots in guides.items():
            j = cast.index(member)
            frames, x, y = np.array(knots).T
            f = np.arange(frames[0], frames[-1] + 1)
            focus[f, j] = 1
            anchors[f, j] = PchipInterpolator(frames, np.c_[x, y])(f)
        if shot in ANCHORS:
            # Named eyes replace the hand guides wherever both are clear.
            both = detected[lo:hi, :, 1:3, 2].min(-1) > 0.45
            eyes = detected[lo:hi, :, 1:3, :2].mean(-2)
            anchors[lo:hi] = np.where((both & (focus[lo:hi] > 0))[..., None], eyes, anchors[lo:hi])
            continue
        for n in range(lo, hi):
            ids = np.flatnonzero(focus[n])
            if not len(ids):
                continue
            detected[n, ids] = 0
            cost[n, ids] = 1
            with np.load(work / "poses" / f"{n:04}.npz") as d:
                boxes, poses = d["b"], d["k"]
            use = (boxes[:, 4] > 0.27) & (boxes[:, 3] - boxes[:, 1] > 75)
            if n > 1685:
                use &= boxes[:, 3] > 190
            poses = poses[use]
            if not len(poses):
                continue
            eyes = np.where(
                poses[:, 1:3, 2].min(axis=1)[:, None] > 0.4, poses[:, 1:3, :2].mean(1), poses[:, 0, :2]
            )
            delta = (eyes[None, :, :] - anchors[n, ids, None, :]) / [105, 86]
            d = np.linalg.norm(delta, axis=2) + 0.24 * (1 - poses[:, 0, 2])
            u, v = linear_sum_assignment(d)
            for a, b in zip(u, v):
                if d[a, b] > 1.48:
                    continue
                j = ids[a]
                # Don't assign the same detection to a background singer.
                duplicate = np.all(detected[n, :, 0, :2] == poses[b, 0, :2], axis=1)
                detected[n, duplicate] = 0
                detected[n, j] = poses[b]
                cost[n, j] = min(0.59, d[a, b] * 0.44)
                if min(poses[b, 1:3, 2]) > 0.45:
                    anchors[n, j] += np.clip(eyes[b] - anchors[n, j], -63, 63) * 0.85
    return detected, cost, focus, anchors


def camera_basis():
    """Compact temporal controls. No shared knot or penalty across a cut."""
    shots = np.repeat(np.arange(len(bounds) - 1), np.diff(bounds))
    rows = []
    start = 0
    for i, (l, r) in enumerate(zip(bounds, bounds[1:])):
        interval = 7 if i in GUIDES else 14
        count = max(2, int(np.ceil((r - l - 1) / interval)) + 1)
        t = np.linspace(0, count - 1, r - l)
        left = np.minimum(np.floor(t).astype(int), count - 2)
        rows.extend(zip(start + left, t - left))
        start += count
    idx, mix = np.asarray(rows).T
    return shots, start, idx.astype(int), mix


REACH = 0.28


def contacts(pos, muscles):
    """Fixed marks separated by alternating swing phases, in stage meters.

    Rotation is a reason to step even when the center stays in place.
    Keep the supporting ankle fixed until the opposite heel lands. Never
    generate a foot trajectory across a camera cut.
    """
    feet = np.zeros((N, 8, 2, 4))
    for i, (l, r) in enumerate(zip(bounds, bounds[1:])):
        for j in np.flatnonzero(active[l]):
            track = pos[l:r, j]
            yaw = np.unwrap(np.deg2rad(track[:, 2]))
            # Fit stance width to the observed hip abduction; use a constant
            # stance over a hold instead of following noisy knee estimates.
            width = np.clip(0.061 + 0.64 * np.median(muscles[l:r, j, [9, 13]]), 0.1, 0.225) * ratio[j]
            path = np.c_[track[:, :2], 0.26 * yaw]
            travel = np.linalg.norm(np.diff(path, axis=0), axis=1).cumsum()
            # Ignore small weight transfers around the same support.
            span = np.linalg.norm(np.ptp(path, axis=0))
            moves = span > 0.18
            steps = max(2, int(np.ceil(travel[-1] / 0.27))) if moves else 0
            steps = min(steps, (r - l) // 6)
            if steps:
                # Step as she travels: equal shares of the travel, half-way to even
                # timing, so the support foot doesn't stay behind while the hips go on.
                even = np.linspace(0, r - l - 1, steps + 1)
                share = np.interp(np.linspace(0, travel[-1], steps + 1), np.r_[0, travel], np.arange(r - l))
                cuts = np.round((even + share) / 2).astype(int)
                for c in range(1, steps):
                    cuts[c] = max(cuts[c], cuts[c - 1] + 3)
            for side, sign in enumerate([-1, 1]):

                def mark(k):
                    # A hold stands about its middle, so the sway reaches both ways.
                    angle = yaw[k] if steps else np.median(yaw)
                    at = track[k, :2] if steps else track[:, :2].mean(0)
                    return np.array(
                        [
                            *(at + sign * width * np.array([np.cos(angle), -np.sin(angle)])),
                            0,
                            np.rad2deg(angle) + sign * 8,
                        ]
                    )

                foot = feet[l:r, j, side]
                foot[:] = mark(0)
                for s in range(steps):
                    if (s + j) % 2 != side:
                        continue
                    a, b = cuts[s : s + 2]
                    k = (b + cuts[s + 2]) // 2 if s + 2 < steps else r - l - 1
                    to = mark(k)
                    u = np.linspace(0, 1, b - a + 1)[:, None]
                    height = min(0.115, 0.034 + 0.16 * np.linalg.norm(foot[a, :2] - to[:2]))
                    foot[a : b + 1] = foot[a] + (to - foot[a]) * u * u * (3 - 2 * u)
                    foot[a : b + 1, 2] = height * np.sin(np.pi * u[:, 0]) ** 2
                    foot[b:] = to
            # No foot further than a stride from the hips: when she travels faster
            # than the steps (a depth that jumps, a dash), the leg would bend to
            # the floor to reach a planted ankle. The foot slides along instead.
            for side in range(2):
                off = feet[l:r, j, side, :2] - track[:, :2]
                far = np.linalg.norm(off, axis=1, keepdims=True)
                reach = max(REACH * ratio[j], width + 0.1)   # a hold's stance and sway stay planted
                feet[l:r, j, side, :2] = track[:, :2] + off * np.minimum(1, reach / np.maximum(far, 1e-6))
    return feet.reshape(N, 8, 8)


def dolly():
    """Advance along the existing optical axis to resolve ambiguous depth.
    Preserve the angular sweep of the distant background."""
    delta = np.zeros(N)
    for s, keys in {
        2: [(133, 0.55), (160, 0.93), (188, 1.14)],
        13: [(571, 0.45), (592, 0.62), (614, 0.76)],
        19: [(1067, 1.86), (1084, 1.76), (1109, 1.39), (1149, 1.94)],
        26: [(1537, 3.10), (1614, 3.10)],
    }.items():
        l, r = bounds[s : s + 2]
        t, d = np.array(keys).T
        delta[l:r] = np.interp(np.arange(l, r), t, d)
    return delta
