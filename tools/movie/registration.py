"""Camera controls and foot contacts for a movie song's dance fit (M18; from Hikari's tools/hikari/registration.py,
whose contacts were planned from the marks; these follow the fitted ankles).

Hikari's eye-line guides and dolly keys are its own film's; here every take with dancers is named (names.py) and the
camera's moves come from place.py.
"""

import numpy as np
from scipy.ndimage import gaussian_filter1d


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


def stances(speed, lift, still=0.3, low=0.04, least=3, allowed=None):
    """Runs of frames a foot stands: slow (m/s) and low (m over her standing height), a few frames at least; short
    breaks between two stances on the same spot are the detector's jitter, not a step."""
    on = (speed < still) & (lift < low) & (True if allowed is None else allowed)
    runs, i = [], 0
    while i < len(on):
        if on[i]:
            j = i
            while j < len(on) and on[j]:
                j += 1
            runs.append([i, j])
            i = j
        else:
            i += 1
    merged = []
    for r in runs:
        if merged and r[0] - merged[-1][1] <= 2:
            merged[-1][1] = r[1]
        else:
            merged.append(r)
    return [r for r in merged if r[1] - r[0] >= least]


def contacts_from_ankles(bounds, active, ankles, floor, rest, yaw, floor_at, held=None, fps=24000 / 1001, step=0.2):
    """Foot marks from the fitted ankles, which follow the film: each stance held still on its median spot (no foot
    slides while it stands), and each swing on the fitted path, bent to leave and land on those spots.

    ankles: (frames, members, 2, 3) left and right in stage metres; floor: the floor's height under each member;
    rest: each member's ankle height standing; yaw: her facing (degrees); floor_at(x, z): the floor's height there;
    held: where the film's own ankle holds still (fit.py plants only there; so do these). A foot stands on the floor
    under it when that's within a stair rise of hers (MovieDance's rule), else on hers.
    Returns (frames, members, 8): each foot's x, z, lift and yaw.
    """
    N, M = active.shape
    feet = np.zeros((N, M, 2, 4))
    for l, r in zip(bounds, bounds[1:]):
        for j in np.flatnonzero(active[l]):
            for side, sign in enumerate([-1, 1]):
                xz = ankles[l:r, j, side][:, [0, 2]].copy()
                under = np.array([floor_at(*q) for q in xz])
                own = np.where(np.abs(under - floor[l:r, j]) <= step, under, floor[l:r, j])
                lift = np.maximum(0, ankles[l:r, j, side, 1] - own - rest[j])
                speed = np.r_[0, np.linalg.norm(np.diff(xz, axis=0), axis=1) * fps] if r - l > 1 else np.zeros(1)
                runs = stances(speed, lift, allowed=None if held is None else held[l:r, j, side] > 0.5)
                if not runs and np.linalg.norm(np.ptp(xz, axis=0)) < 0.1:
                    # No stance found, but the foot hardly travels: it stands.
                    runs = [[0, r - l]]
                # Two stances a few centimetres apart are one: the detector's jitter, not a step.
                merged = []
                for a, b in runs:
                    if merged and np.linalg.norm(np.median(xz[a:b], 0) - np.median(xz[slice(*merged[-1])], 0)) < 0.03:
                        merged[-1][1] = b
                    else:
                        merged.append([a, b])
                runs = merged
                out = xz.copy()
                height = lift.copy()
                for a, b in runs:
                    out[a:b] = np.median(xz[a:b], 0)
                    height[a:b] = 0
                # Swings: the fitted path, its ends moved onto the stances around it, and lifted at least as Hikari's
                # steps are, so a travelling foot never glides along the floor.
                edges = [(0, 0)] + runs + [(r - l, r - l)]
                for (a0, a1), (b0, b1) in zip(edges, edges[1:]):
                    if b0 <= a1:
                        continue
                    start = out[a1 - 1] - xz[a1 - 1] if a1 > 0 else np.zeros(2)
                    end = out[b0] - xz[b0] if b0 < r - l else start
                    u = np.linspace(0, 1, b0 - a1 + 2)[1:-1, None]
                    out[a1:b0] = xz[a1:b0] + start * (1 - u) + end * u
                    if (a1 == 0) != (b0 == r - l):
                        # A swing with one planted end (before a take's first stance or after its last): a short one
                        # holds the stance; a longer one eases in from or out to it, lifted on a quarter arc.
                        lead = a1 == 0
                        spot = out[b0].copy() if lead else out[a1 - 1].copy()
                        far = xz[a1] if lead else xz[b0 - 1]
                        if np.linalg.norm(far - spot) < 0.1:
                            out[a1:b0] = spot
                            height[a1:b0] = 0
                        else:
                            v = (1 - u) if lead else u
                            out[a1:b0] = spot + (far - spot) * v * v * (3 - 2 * v)
                            arc = min(0.115, 0.034 + 0.16 * np.linalg.norm(far - spot)) * np.sin(np.pi / 2 * v[:, 0])
                            height[a1:b0] = np.maximum(height[a1:b0], arc)
                    if 0 < a1 and b0 < r - l:
                        # Between two stances: the fitted ankle's own path (the film's step), already moved onto the
                        # stances at its ends above, lifted off the floor at once so it never skims it.
                        a, b = out[a1 - 1].copy(), out[b0].copy()
                        if b0 - a1 > 2:
                            # (the fit's frame-to-frame wobble out of it)
                            out[a1:b0] = gaussian_filter1d(out[a1 - 1 : b0 + 1], 1.5, axis=0, mode="nearest")[1:-1]
                        rise = np.sin(np.pi * u[:, 0])
                        arc = min(0.115, 0.034 + 0.16 * np.linalg.norm(b - a)) * rise * (2 - rise)
                        height[a1:b0] = np.maximum(height[a1:b0], arc)
                feet[l:r, j, side, :2] = out
                feet[l:r, j, side, 2] = height
                feet[l:r, j, side, 3] = yaw[l:r, j] + sign * 8
    return feet.reshape(N, M, 8)
