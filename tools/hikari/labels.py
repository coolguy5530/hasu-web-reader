"""Who is who, checked by eye against the 1080p frames.

Each anchor is (member, film frame, x, y): the head point of a detected
person at 768 by 432. It names the whole track through that detection.
When one track carries two names, each frame takes the nearer anchor.
"""

import numpy as np

from blocking import N, bounds, cast
from tracks import detections, head, load

ANCHORS = {
    1: [('C', 112, 520, 275), ('G', 106, 439, 79), ('H', 123, 518, 161), ('I', 106, 250, 159), ('K', 121, 326, 353),
        ('S', 106, 259, 271), ('Z', 102, 332, 91)],
    2: [('K', 166, 518, 290)],
    6: [('C', 314, 635, 264), ('C', 330, 589, 226), ('C', 344, 579, 223), ('G', 317, 481, 291), ('G', 344, 461, 284),
        ('I', 314, 321, 252), ('I', 326, 310, 269), ('I', 343, 291, 255), ('K', 334, 431, 204), ('R', 333, 553, 222),
        ('S', 313, 369, 240), ('S', 324, 361, 278), ('S', 342, 340, 242), ('Z', 349, 371, 288)],
    7: [('C', 381, 619, 167), ('G', 379, 442, 138), ('H', 366, 533, 137), ('H', 379, 554, 143), ('I', 380, 141, 163),
        ('K', 379, 386, 200), ('R', 381, 508, 196), ('S', 381, 269, 185), ('Z', 382, 227, 161)],
    8: [('S', 421, 454, 137), ('Z', 418, 202, 147)],
    9: [('H', 456, 509, 114), ('R', 456, 276, 159)],
    10: [('C', 489, 423, 191), ('G', 486, 392, 54), ('H', 483, 574, 71), ('H', 498, 562, 75), ('K', 487, 88, 87),
        ('K', 499, 94, 87), ('R', 487, 230, 93), ('S', 487, 175, 68), ('Z', 489, 289, 66)],
    11: [('G', 519, 404, 58), ('H', 519, 476, 51), ('I', 519, 328, 137), ('K', 513, 692, 94), ('K', 520, 687, 94),
        ('R', 520, 592, 71), ('S', 518, 537, 96), ('Z', 519, 155, 96), ('Z', 528, 160, 96)],
    12: [('C', 552, 620, 132), ('G', 552, 365, 200), ('H', 552, 531, 162), ('I', 552, 87, 220), ('K', 552, 253, 181),
        ('R', 552, 425, 166), ('S', 551, 205, 208), ('Z', 552, 173, 234)],
    13: [('R', 592, 437, 279)],
    14: [('C', 654, 660, 259), ('H', 642, 585, 318), ('I', 656, 148, 226), ('K', 651, 388, 246),
        ('R', 623, 609, 277), ('R', 651, 509, 266), ('S', 641, 264, 295), ('Z', 639, 194, 337)],
    15: [('K', 734, 385, 339), ('R', 731, 166, 313), ('S', 732, 593, 286)],
    16: [('S', 785, 444, 217)],
    17: [('C', 822, 513, 203), ('C', 878, 512, 207), ('G', 840, 145, 166), ('H', 805, 397, 186),
        ('H', 868, 341, 184), ('I', 809, 40, 92), ('K', 841, 544, 149), ('R', 849, 602, 176), ('S', 807, 438, 146),
        ('S', 850, 332, 128), ('Z', 827, 88, 155)],
    18: [('G', 912, 398, 91), ('H', 902, 744, 92), ('K', 976, 394, 135), ('R', 933, 559, 179), ('R', 1032, 586, 173),
        ('S', 945, 200, 138), ('S', 1044, 142, 186), ('Z', 899, 19, 103)],
    19: [('G', 1109, 254, 336), ('G', 1141, 296, 195), ('H', 1106, 507, 161), ('R', 1136, 552, 216),
        ('Z', 1141, 353, 243)],
    20: [('G', 1190, 269, 135), ('H', 1171, 414, 127), ('K', 1164, 186, 218), ('K', 1191, 411, 163),
        ('R', 1170, 594, 181), ('S', 1204, 186, 177), ('Z', 1158, 6, 227), ('Z', 1217, 234, 148)],
    21: [('S', 1268, 524, 194), ('S', 1313, 540, 182), ('Z', 1268, 254, 229), ('Z', 1314, 266, 241)],
    22: [('H', 1364, 160, 128), ('K', 1360, 592, 163), ('K', 1362, 582, 165), ('R', 1363, 682, 145),
        ('S', 1343, 616, 96), ('S', 1358, 531, 182), ('S', 1363, 521, 183), ('Z', 1335, 91, 81),
        ('Z', 1354, 230, 190), ('Z', 1363, 262, 194)],
    23: [('G', 1415, 403, 160), ('H', 1389, 719, 185), ('H', 1423, 641, 174), ('K', 1383, 469, 236),
        ('S', 1393, 125, 201), ('Z', 1420, 147, 202)],
    24: [('C', 1480, 256, 269), ('I', 1460, 335, 123), ('I', 1471, 414, 106), ('I', 1484, 487, 150)],
    25: [('C', 1516, 305, 133), ('I', 1502, 473, 193), ('I', 1521, 489, 196), ('I', 1532, 521, 240)],
    26: [('G', 1583, 394, 127), ('H', 1556, 254, 169), ('Z', 1604, 602, 136)],
    27: [('C', 1650, 98, 182), ('C', 1652, 104, 184), ('G', 1650, 385, 62), ('H', 1648, 211, 97),
        ('I', 1648, 647, 167), ('K', 1617, 391, 321), ('K', 1636, 385, 385), ('R', 1620, 199, 267),
        ('R', 1635, 152, 285), ('S', 1629, 609, 254), ('S', 1646, 645, 264), ('S', 1654, 681, 275),
        ('Z', 1645, 550, 114)],
    28: [('K', 1695, 277, 310), ('K', 1722, 329, 319), ('R', 1701, 244, 348), ('S', 1693, 460, 280),
        ('S', 1714, 422, 295), ('S', 1717, 455, 291)],
    29: [('K', 1772, 398, 189), ('R', 1772, 631, 203), ('S', 1773, 129, 180)],
    30: [('C', 1940, 480, 203), ('G', 1925, 185, 209), ('H', 1925, 449, 204), ('H', 1942, 266, 186),
        ('H', 1955, 61, 177), ('K', 1926, 301, 204), ('K', 1940, 363, 199), ('K', 1983, 632, 184),
        ('R', 1952, 511, 210), ('R', 1982, 492, 178), ('S', 1935, 160, 200), ('S', 1966, 327, 199),
        ('S', 1985, 219, 172), ('Z', 1925, 4, 214)],
    31: [('C', 2040, 590, 190), ('G', 2029, 352, 146), ('G', 2055, 314, 166), ('G', 2060, 352, 146),
        ('H', 2019, 529, 170), ('H', 2049, 481, 178), ('I', 2028, 151, 174), ('I', 2059, 121, 189),
        ('R', 2038, 458, 205), ('R', 2058, 446, 207), ('S', 2034, 266, 203), ('S', 2059, 259, 199),
        ('Z', 2029, 212, 171), ('Z', 2055, 168, 194)],
    32: [('K', 2089, 381, 346), ('R', 2084, 659, 368), ('R', 2093, 669, 327), ('S', 2093, 134, 305)],
    33: [('C', 2115, 86, 366), ('K', 2116, 408, 242), ('K', 2136, 319, 217), ('K', 2165, 423, 149),
        ('R', 2122, 201, 260), ('R', 2153, 85, 248), ('S', 2113, 598, 260), ('S', 2127, 604, 240),
        ('S', 2156, 685, 214), ('Z', 2123, 495, 403), ('Z', 2171, 549, 358)],
    34: [('C', 2272, 391, 256), ('G', 2195, 401, 256), ('G', 2218, 481, 280), ('H', 2218, 364, 260),
        ('H', 2241, 410, 284), ('I', 2185, 482, 258), ('Z', 2198, 477, 327)],
    35: [('C', 2283, 174, 225), ('C', 2289, 182, 219), ('C', 2298, 189, 234), ('H', 2300, 297, 244),
        ('I', 2295, 598, 213), ('K', 2295, 392, 201), ('R', 2295, 242, 215), ('S', 2294, 563, 215),
        ('Z', 2297, 485, 252)],
    36: [('G', 2327, 652, 206), ('H', 2359, 426, 205), ('K', 2322, 461, 164), ('K', 2358, 210, 170),
        ('K', 2372, 158, 176), ('R', 2331, 121, 264), ('R', 2354, 102, 227), ('S', 2361, 670, 104)],
    39: [('C', 2466, 568, 262), ('G', 2469, 664, 194), ('H', 2458, 599, 234), ('H', 2487, 691, 246),
        ('H', 2496, 640, 213), ('I', 2470, 91, 147), ('I', 2491, 84, 138), ('K', 2466, 227, 240),
        ('K', 2499, 351, 188), ('R', 2459, 337, 260), ('R', 2484, 435, 227), ('R', 2507, 497, 206),
        ('S', 2476, 162, 209), ('S', 2521, 336, 144), ('Z', 2464, 413, 167), ('Z', 2486, 191, 201),
        ('Z', 2521, 278, 194)],
    40: [('G', 2554, 203, 157), ('G', 2578, 301, 67), ('I', 2559, 467, 56), ('I', 2578, 526, 141),
        ('K', 2560, 521, 331), ('S', 2563, 537, 194), ('S', 2579, 517, 268), ('Z', 2533, 217, 129),
        ('Z', 2554, 309, 70), ('Z', 2577, 417, 71)],
    41: [('G', 2587, 260, 216), ('K', 2603, 402, 187)],
    42: [('C', 2628, 109, 128), ('C', 2645, 80, 150), ('C', 2682, 224, 185), ('G', 2629, 378, 67),
        ('G', 2665, 388, 108), ('H', 2648, 182, 104), ('I', 2666, 633, 138), ('K', 2671, 390, 242),
        ('R', 2667, 206, 209), ('S', 2664, 581, 205), ('Z', 2626, 520, 103), ('Z', 2656, 562, 114)],
}

# Dancers the detector misses (far off, or seen from above), marked by eye on the
# 1080p frames: (member, frame, head x, head y, foot x, foot y, facing) at 768 by
# 432. The foot is None where flowers or the others hide it. Facing is degrees
# away from the lens, positive turned toward image right, or None to keep it.
MARKS = {
    # The opening huddle on the stage, seen past the audience. Hands meet above
    # the middle; it holds still through the shot.
    0: [('I', 40, 328, 178, None, None, 110), ('S', 40, 325, 186, 326, 247, 150),
        ('K', 40, 345, 191, 346, 248, 180), ('Z', 40, 353, 186, None, None, 20),
        ('G', 40, 376, 181, None, None, -20), ('R', 40, 383, 192, 384, 249, 180),
        ('H', 40, 401, 182, None, None, -70), ('C', 40, 408, 188, None, None, -150)],
    # The ring from straight above. Ginko's hair is darker than Izumi's.
    37: [('H', 2380, 286, 64, None, None, None), ('G', 2380, 420, 35, None, None, None),
         ('Z', 2380, 514, 118, None, None, None), ('C', 2380, 220, 165, None, None, None),
         ('I', 2380, 560, 252, None, None, None), ('R', 2380, 237, 306, None, None, None),
         ('K', 2380, 335, 376, None, None, None), ('S', 2380, 476, 333, None, None, None),
         ('H', 2395, 313, 64, None, None, None), ('G', 2395, 445, 45, None, None, None),
         ('Z', 2395, 521, 136, None, None, None), ('C', 2395, 223, 148, None, None, None),
         ('I', 2395, 547, 275, None, None, None), ('R', 2395, 232, 280, None, None, None),
         ('K', 2395, 325, 349, None, None, None), ('S', 2395, 457, 342, None, None, None),
         ('H', 2410, 337, 60, None, None, None), ('G', 2410, 456, 75, None, None, None),
         ('Z', 2410, 519, 165, None, None, None), ('C', 2410, 261, 121, None, None, None),
         ('I', 2410, 523, 289, None, None, None), ('R', 2410, 230, 228, None, None, None),
         ('K', 2410, 301, 329, None, None, None), ('S', 2410, 419, 346, None, None, None)],
    # The far line under the gallery, all backs to the lens. A fifth head at
    # (400, 226) is Kaho or Rurino in the gold light; it stays unnamed.
    38: [('Z', 2440, 339, 210, None, None, 180), ('I', 2440, 372, 210, None, None, 180),
         ('H', 2440, 420, 218, None, None, 180), ('C', 2440, 446, 229, None, None, 180)],
}

# Every shot with names, from detections or by hand.
NAMED_SHOTS = sorted(set(ANCHORS) | set(MARKS))


def identities(anchors=None):
    """Detection index per frame and member (-1: not named), and the track ids."""
    anchors = ANCHORS if anchors is None else anchors
    tracks = load()
    pick = np.full((N, 8), -1)
    which = np.full((N, 8), -1)
    for s, marks in anchors.items():
        named = {}
        for member, frame, x, y in marks:
            ids, b, k = detections(frame)
            if not len(ids):
                raise ValueError(f"No detection near {member} at {frame} ({x}, {y})")
            gap = np.hypot(*(head(b[ids], k[ids]) - (x, y)).T)
            if gap.min() > 35:
                raise ValueError(f"No detection near {member} at {frame} ({x}, {y})")
            det = ids[gap.argmin()]
            owner = [i for i, t in enumerate(tracks[s]) if (frame, det) in zip(t["frames"], t["det"])]
            if owner:
                named.setdefault(owner[0], []).append((frame, cast.index(member)))
            else:
                # A detection too brief to track still names one frame.
                pick[frame, cast.index(member)] = det
        for i, names in named.items():
            track = tracks[s][i]
            at = np.array([f for f, _ in names])
            for frame, det in zip(track["frames"], track["det"]):
                j = names[np.abs(at - frame).argmin()][1]
                if pick[frame, j] < 0:
                    pick[frame, j] = det
                    which[frame, j] = i
        stitch(tracks[s], pick, which, *bounds[s : s + 2])
    return pick, which


def stitch(tracks, pick, which, lo, hi, gap=8):
    """Carry a name across a short break to an unnamed track that starts
    (or ends) where the named one stopped, if she is not already in view."""
    changed = True
    while changed:
        changed = False
        for u, t in enumerate(tracks):
            if any((which[f] == u).any() for f in t["frames"]):
                continue
            first, last = t["frames"][0], t["frames"][-1]
            size = np.mean([b[3] - b[1] for b in t["box"]])
            best, score = None, 0.6
            for j in range(8):
                if (pick[first : last + 1, j] >= 0).any():
                    continue
                for f, ends in ((first, t["head"][0]), (last, t["head"][-1])):
                    step = -1 if f == first else 1
                    for d in range(1, gap + 1):
                        g = f + step * d
                        if lo <= g < hi and which[g, j] >= 0:
                            other = tracks[which[g, j]]
                            if g not in other["frames"]:
                                break
                            near = np.hypot(*(np.array(other["head"][other["frames"].index(g)]) - ends))
                            if near / size < score:
                                best, score = j, near / size
                            break
            if best is not None:
                for f, det in zip(t["frames"], t["det"]):
                    pick[f, best] = det
                    which[f, best] = u
                changed = True


def keypoints(pick):
    """Named keypoints (N, 8, 17, 3) at 768 by 432, zero where unnamed."""
    out = np.zeros((N, 8, 17, 3), np.float32)
    for n in np.flatnonzero((pick >= 0).any(1)):
        _, b, k = detections(n)
        for j in np.flatnonzero(pick[n] >= 0):
            out[n, j] = k[pick[n, j]]
    return out


def check():
    lo = np.array(bounds[:-1])
    pick, _ = identities()
    for s in ANCHORS:
        l, r = bounds[s : s + 2]
        seen = (pick[l:r] >= 0).mean(0)
        print(s, l, " ".join(f"{m}{round(100 * v)}" for m, v in zip(cast, seen) if v))
    return lo


if __name__ == "__main__":
    check()
