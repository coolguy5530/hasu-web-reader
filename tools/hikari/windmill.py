"""Frames 2011–2062: five turning members in front of three facing away.

The screen positions below are in the supplied 768 by 432 working frames.
The detector loses the raised arms against the gallery and identifies the
pictures as extra dancers. Keep identity and limb phase through those gaps.
"""

import numpy as np
from scipy.interpolate import PchipInterpolator
from scipy.optimize import least_squares

from blocking import cast, ratio, eye, rot, foc, cam

SHOT = slice(2011, 2063)
FRAMES = np.arange(SHOT.start, SHOT.stop)
FRONT = "IZGHC"
# Left to right. An orange head is visible behind the lead's dress only
# intermittently. The other two rear members bracket her throughout.
TIMES = [2011, 2016, 2020, 2023, 2026, 2029, 2032, 2035, 2038, 2041, 2044, 2048, 2053, 2056, 2060, 2062]
HEADS = {
    "I": (
        [163, 159, 153, 154, 156, 159, 149, 142, 140, 138, 131, 126, 130, 131, 123, 123],
        [180, 187, 176, 174, 177, 181, 175, 180, 180, 184, 188, 192, 194, 195, 182, 180],
    ),
    "Z": (
        [242, 241, 224, 217, 214, 208, 204, 202, 194, 188, 184, 178, 166, 167, 199, 199],
        [176, 186, 172, 172, 174, 175, 177, 180, 177, 177, 180, 189, 199, 198, 176, 177],
    ),
    "G": (
        [397, 400, 375, 363, 360, 351, 347, 337, 331, 321, 315, 311, 308, 323, 352, 352],
        [159, 165, 152, 150, 150, 148, 150, 156, 157, 158, 162, 168, 173, 169, 148, 149],
    ),
    "H": (
        [543, 543, 527, 519, 518, 510, 505, 499, 496, 482, 482, 480, 480, 488, 515, 515],
        [176, 183, 175, 163, 164, 162, 166, 168, 169, 170, 174, 178, 186, 183, 164, 164],
    ),
    "C": (
        [601, 601, 603, 601, 597, 595, 593, 589, 590, 585, 584, 582, 582, 583, 605, 606],
        [198, 204, 169, 176, 184, 186, 188, 193, 193, 193, 195, 198, 199, 195, 190, 190],
    ),
    "S": ([285, 284, 282, 281, 279, 276, 275, 273, 271, 270, 268, 265, 262, 257, 258, 258], [203] * 16),
    "K": ([375, 374, 371, 368, 367, 365, 364, 362, 361, 360, 359, 358, 357, 357, 356, 355], [200] * 16),
    "R": ([475, 472, 470, 469, 466, 464, 463, 461, 459, 459, 456, 454, 451, 447, 446, 446], [209] * 16),
}


def path(knots, frames=FRAMES):
    a = np.asarray(knots)
    return PchipInterpolator(a[:, 0], a[:, 1:])(np.clip(frames, a[0, 0], a[-1, 0]))


def formation(yaw):
    # Fit the projected eye lines and feet together. Solve for eight fixed
    # marks and a single smoothly varying lens and camera truck.
    names = FRONT + "SKR"
    ids = [cast.index(k) for k in names]
    target = np.stack([PchipInterpolator(TIMES, np.array(HEADS[k]).T)(FRAMES) for k in names], axis=1)
    base = np.array(
        [
            [-2.63, -0.72],
            [-1.57, -2.25],
            [-0.24, -3.3],
            [1.28, -2.45],
            [2.4, -0.90],
            [-1.48, 0.87],
            [-0.25, 1.51],
            [1.09, 0.89],
        ]
    )
    angles = np.deg2rad(yaw[:, ids])
    # Weight transfers on the two accents, not travel along the camera arc.
    sway = path(
        [(2011, 0.11), (2016, 0.14), (2023, 0.01), (2033, -0.06), (2046, -0.12), (2053, -0.115), (2062, 0.08)]
    )
    shift = sway * np.array([0.58, 0.86, 1, 0.94, 0.8, 0, 0, 0])
    height = 1.361 * ratio[ids] - 0.034
    settle = path(
        [
            (2011, 0.055),
            (2016, 0.105),
            (2023, 0.016),
            (2031, 0.012),
            (2038, 0.024),
            (2044, 0.045),
            (2053, 0.125),
            (2060, 0),
            (2062, 0),
        ]
    )
    y = height - settle * np.array([0.86, 1, 1, 0.95, 0.9, 0, 0, 0])
    y[:, 5:] -= 0.07
    knots = [2011, 2020, 2031, 2041, 2053, 2062]
    basis = np.column_stack([np.interp(FRAMES, knots, v) for v in np.eye(len(knots))])

    def place(values):
        marks = base + values[:16].reshape(8, 2)
        centers = np.repeat(marks[None], len(FRAMES), 0)
        centers[:, :, 0] += shift
        control = values[16:].reshape(-1, 3)
        adjust = basis @ control
        return centers, adjust, control

    def residual(values):
        xz, adjust, control = place(values)
        p = np.stack([xz[:, :, 0] + 0.055 * np.sin(angles), y, xz[:, :, 1] + 0.055 * np.cos(angles)], -1)

        def project(w):
            q = (w - eye[SHOT, None]) @ rot[SHOT]
            return [384, 216] + (q[:, :, :2] - adjust[:, None, :2]) * [1, -1] * (
                foc[SHOT] * np.exp(adjust[:, 2])
            )[:, None, None] / q[:, :, 2:]

        uv = project(p)
        ground = p.copy()
        ground[:, :, 1] = 0.018
        feet = project(ground)
        return np.r_[
            ((uv - target) * [1, 1.28]).ravel(),
            ((feet[:, :, 1] - [320, 326, 330, 326, 320, 313, 310, 313]) * 0.54).ravel(),
            values[:16] * 19,
            (control * [19, 26, 12]).ravel(),
            (np.diff(control, axis=0) * [60, 62, 110]).ravel(),
        ]

    initial = np.tile([0, -0.28, 0.25], len(knots))
    solution = least_squares(residual, np.r_[np.zeros(16), initial], loss="soft_l1", f_scale=10)
    xz, correction, _ = place(solution.x)
    positions = np.empty_like(xz)
    positions[:, ids] = xz
    # Height of the actual 3033 eye bones after the knees and heels
    # settle. A small shared pedestal correction keeps the rear row visible.
    correction[:, 1] += np.interp(
        FRAMES,
        [2011, 2016, 2023, 2031, 2036, 2045, 2053, 2056, 2061],
        [0.065, 0.113, 0.035, 0.022, 0.072, 0.093, 0.155, 0.14, 0.05],
    )
    # Follow-through after the turn. The five finish on different feet.
    for member, dx in zip(FRONT, [-0.15, 0.13, 0.24, 0.13, 0.035]):
        positions[:, cast.index(member), 0] += np.interp(
            FRAMES, [2053, 2056, 2060, 2062], [0, dx * 0.3, dx, dx]
        )
    return positions, correction


# Frame, hand on the mic (left), free hand (right). The sign is the
# elevation from horizontal in body space. From the camera the high hand
# changes sides again as the performer turns her back.
SWEEP = [
    (2011, -8, -8),
    (2013, -17, -16),
    (2015, -22, 0),
    (2017, -36, 39),
    (2019, -45, 65),
    (2020, -46, 77),
    (2021, -45, 85),
    (2023, -35, 81),
    (2025, -28, 76),
    (2027, -18, 65),
    (2029, -5, 47),
    (2031, 14, 26),
    (2032, 24, 12),
    (2033, 35, -4),
    (2034, 47, -21),
    (2035, 62, -40),
    (2036, 75, -54),
    (2037, 84, -64),
    (2038, 77, -62),
    (2039, 59, -49),
    (2041, 30, -27),
    (2043, 4, -3),
    (2044, -3, 7),
    (2045, -13, 16),
    (2047, -27, 26),
    (2049, -36, 34),
    (2052, -42, 43),
    (2054, -47, 56),
    (2056, -59, 76),
    (2057, -63, 85),
    (2059, -51, 67),
    (2061, -36, 49),
    (2062, -34, 47),
]
# Each of the front five turns her back to the lens and then comes back the
# way she went: a reversal, not a full spin. Side +1 turns through the profile
# facing image right, -1 through image left. Values are degrees away from
# facing the lens, read frame by frame from the 1080p movie. The flare hides
# 2048-2052. The two on the left start several frames before the lead.
TURNS = {
    "I": (1, [(2011, 0), (2016, 5), (2020, 25), (2024, 80), (2028, 125), (2032, 115), (2035, 165), (2041, 180),
              (2053, 178), (2056, 165), (2058, 90), (2060, 25), (2062, 5)]),
    "Z": (1, [(2011, 0), (2020, 10), (2024, 30), (2028, 70), (2032, 65), (2035, 100), (2038, 140), (2041, 178),
              (2053, 172), (2056, 150), (2058, 25), (2062, 5)]),
    "G": (-1, [(2011, 0), (2030, 5), (2035, 25), (2038, 55), (2041, 150), (2044, 180), (2048, 178), (2053, 95),
               (2056, 90), (2058, 15), (2062, 0)]),
    "H": (1, [(2011, 0), (2032, 5), (2036, 15), (2040, 80), (2044, 150), (2047, 170), (2050, 135), (2052, 100),
              (2054, 88), (2056, 50), (2058, 10), (2062, 0)]),
    "C": (1, [(2011, 0), (2032, 10), (2036, 20), (2040, 60), (2044, 170), (2048, 150), (2052, 50), (2054, 40),
              (2056, 20), (2058, 5), (2062, 0)]),
}


def pivot(xz, yaw, side, scale):
    # Step out, gather, then pivot. Each pair of consecutive landing
    # intervals belongs to opposite feet. The flare covers frames 2049–52.
    beats = np.array([2011, 2015, 2021, 2026, 2032, 2038, 2043, 2049, 2055, 2060, 2062])
    widths = np.array([0.11, 0.085, 0.205, 0.235, 0.098, 0.079, 0.108, 0.082, 0.093, 0.13, 0.14]) * scale

    def landing(k):
        i = beats[k] - 2011
        angle = yaw[i] + side * 8
        q = np.deg2rad(angle)
        return np.r_[xz[i] + side * widths[k] * np.array([np.cos(q), -np.sin(q)]), 0.0, angle]

    foot = np.tile(landing(0), (len(FRAMES), 1))
    for k in range(1, len(beats) - 1):
        if (1 if k % 2 == 0 else -1) != side:
            continue
        first, last = beats[k - 1 : k + 1] - 2011
        u = np.linspace(0, 1, last - first + 1)[:, None]
        end = landing(k)
        foot[first : last + 1] = foot[first] + (end - foot[first]) * u * u * (3 - 2 * u)
        foot[first : last + 1, 2] = (0.053 if k < 4 else 0.077) * np.sin(u[:, 0] * np.pi) ** 2
        foot[last:] = end
    return foot


def apply(track):
    # Work on this shot only. The rest of the fit and the cut boundaries
    # are unchanged. The front five do the sweep; the rear trio stays put.
    shot = track[SHOT]
    rows = shot[:, :272].reshape(-1, 8, 34)
    yaw = rows[:, :, 2]
    for m, a in zip("SKR", [25, 0, -25]):
        yaw[:, cast.index(m)] = a
    phase = [1.1, 0.6, 0, -0.55, -1.2]
    # The camera yaw wraps from 0 to 360 inside the shot; playback lerps yaw.
    lens = np.rad2deg(np.unwrap(np.deg2rad(cam[SHOT, 6]))) + 180
    for m in FRONT:
        side, turn = TURNS[m]
        yaw[:, cast.index(m)] = lens - side * path(turn)[:, 0]
    pos, adjust = formation(yaw)
    rows[:, :, :2] = pos
    # All eight are marked here. Kaho stays visible behind Ginko even where
    # the detector never finds her, so the "never named" rule must not hide her.
    rows[:, :, 25] = 1
    shot[:, 272:275] = adjust
    shot[:, 275] = 0
    for m in "SKR":
        j = cast.index(m)
        rows[:, j, 3:11] = [-0.42, -0.19, -0.22, -0.46, -0.3, -0.19, -0.24, -0.45]
        rows[:, j, 11:19] = [0.35, 0.07, -0.1, 0.66] * 2
        for side, q in [(-1, 26), (1, 30)]:
            a = yaw[:, j] + side * 8
            rows[:, j, q : q + 2] = pos[:, j] + side * 0.105 * np.stack(
                [np.cos(np.deg2rad(a)), -np.sin(np.deg2rad(a))], 1
            )
            rows[:, j, q + 2] = 0
            rows[:, j, q + 3] = a
    for m, lead in zip(FRONT, phase):
        j = cast.index(m)
        row = rows[:, j]
        t = FRAMES + lead
        arms = path(SWEEP, t)
        reach = path(
            [
                (2011, -0.45, 0.68),
                (2014, -0.21, -0.31),
                (2016, -0.20, -0.43),
                (2018, 0.02, 0.25),
                (2021, 0.21, 0.91),
                (2031, 0.23, 0.99),
                (2044, 0.25, 0.95),
                (2053, 0.21, 0.91),
                (2062, 0.20, 0.95),
            ],
            t,
        )
        for hand, side in enumerate([-1, 1]):
            u = 3 + 4 * hand
            row[:, u] = np.interp(
                arms[:, hand],
                [-86, -70, -59, -51, -37, -20, 0, 29, 67, 86],
                [-0.84, -0.55, -0.34, -0.2, 0, 0.2, 0.4, 0.65, 1, 1.17],
            )
            row[:, u + 1] = reach[:, 0]
            row[:, u + 2] = np.interp(
                t, [2011, 2015, 2020, 2033, 2044, 2062], [0.04, 0.22, 0.14, 0.08, 0.06, 0.15]
            )
            row[:, u + 3] = reach[:, 1]
            if hand == 0:
                row[:, u + 1] = np.interp(
                    t,
                    [2011, 2014, 2018, 2022, 2034, 2044, 2058],
                    [-0.28, -0.22, -0.18, 0.21, 0.24, 0.21, 0.23],
                )
            row[:, 26 + hand * 4 : 30 + hand * 4] = pivot(pos[:, j], yaw[:, j], side, ratio[j])
        bend = np.interp(
            t,
            [2011, 2015, 2020, 2024, 2031, 2041, 2048, 2053, 2060],
            [0.20, 0.34, 0.10, 0.09, 0.12, 0.19, 0.28, 0.37, 0.07],
        )
        for u in [11, 15]:
            row[:, u] = 0.60 - 0.74 * bend
            row[:, u + 1] = 0.12
            row[:, u + 2] = -0.07
            row[:, u + 3] = 1 - bend
        row[:, 19] = np.interp(
            t, [2011, 2016, 2023, 2032, 2041, 2051, 2062], [0, -0.14, 0.09, 0.13, 0.1, -0.13, 0.11]
        )
        row[:, 20] = np.interp(
            t, [2011, 2019, 2026, 2036, 2045, 2053, 2062], [0.1, -0.03, 0.11, -0.1, 0.03, 0.23, 0.12]
        )
        row[:, 21] = np.interp(
            t,
            [2011, 2016, 2023, 2033, 2040, 2048, 2057, 2062],
            [0.1, -0.23, 0.1, 0.19, 0.07, -0.12, -0.17, 0.06],
        )
        row[:, 22] = np.interp(
            t, [2011, 2016, 2021, 2031, 2044, 2050, 2062], [0.03, -0.2, 0.23, 0.08, 0.02, -0.24, 0.18]
        )
        row[:, 23] = row[:, 20] * 0.64
        row[:, 24] = np.interp(
            t, [2011, 2016, 2023, 2035, 2044, 2053, 2060], [-0.2, 0.24, 0.07, 0.34, 0.02, 0.27, 0]
        )
