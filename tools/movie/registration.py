"""Camera controls and foot contacts for a movie song's dance fit (M18; from Hikari's tools/hikari/registration.py).

Hikari's eye-line guides and dolly keys are its own film's; here every take with dancers is named (names.py) and the
camera's moves come from place.py.
"""

import numpy as np


def camera_basis(bounds, interval=14):
    """Compact temporal controls. No shared knot or penalty across a cut."""
    shots = np.repeat(np.arange(len(bounds) - 1), np.diff(bounds))
    rows = []
    start = 0
    for l, r in zip(bounds, bounds[1:]):
        count = max(2, int(np.ceil((r - l - 1) / interval)) + 1)
        t = np.linspace(0, count - 1, r - l)
        left = np.minimum(np.floor(t).astype(int), count - 2)
        rows.extend(zip(start + left, t - left))
        start += count
    idx, mix = np.asarray(rows).T
    return shots, start, idx.astype(int), mix


def contacts(bounds, active, ratio, pos, muscles):
    """Fixed marks separated by alternating swing phases, in stage meters.

    Rotation is a reason to step even when the center stays in place.
    Keep the supporting ankle fixed until the opposite heel lands. Never
    generate a foot trajectory across a camera cut.
    """
    N, M = active.shape
    feet = np.zeros((N, M, 2, 4))
    for l, r in zip(bounds, bounds[1:]):
        for j in np.flatnonzero(active[l]):
            track = pos[l:r, j]
            yaw = np.unwrap(np.deg2rad(track[:, 2]))
            # Fit stance width to the observed hip abduction; use a constant
            # stance over a hold instead of following noisy knee estimates.
            width = np.clip(0.061 + 0.64 * np.median(muscles[l:r, j, [9, 13]]), 0.1, 0.225) * ratio[j]
            path = np.c_[track[:, :2], 0.26 * yaw]
            travel = np.linalg.norm(np.diff(path, axis=0), axis=1).cumsum() if r - l > 1 else np.zeros(1)
            # Ignore small weight transfers around the same support.
            span = np.linalg.norm(np.ptp(path, axis=0))
            moves = span > 0.18
            steps = max(2, int(np.ceil(travel[-1] / 0.27))) if moves else 0
            steps = min(steps, (r - l) // 6)
            if steps:
                cuts = np.round(np.linspace(0, r - l - 1, steps + 1)).astype(int)
            for side, sign in enumerate([-1, 1]):

                def mark(k):
                    angle = yaw[k]
                    return np.array(
                        [
                            *(track[k, :2] + sign * width * np.array([np.cos(angle), -np.sin(angle)])),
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
    return feet.reshape(N, M, 8)
