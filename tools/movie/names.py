"""Who is who in a movie song, checked by eye (M18; Hikari's tools/hikari/labels.py).

    uv run --no-project --with numpy --with scipy --with opencv-python-headless python -I tools/movie/names.py --song hanasakeba

Each anchor is (member, song frame, x, y): the head point of a detected person at 768 by 432. It names the whole track
through that detection. When one track carries two names, each frame takes the nearer anchor. A take with no anchors
is a wide shot whose heads are too small to tell apart, a close-up nobody was tracked in, or backing dancers only.
Prints, per named take, the share of its frames each member is seen in.
"""

import argparse
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from song import song  # noqa: E402
from tracks import Detections, head, load  # noqa: E402

ANCHORS = {
    "hanasakeba": {
        1: [('K', 24, 544, 202), ('Z', 16, 384, 179), ('G', 22, 208, 189)],
        2: [('S', 58, 526, 215), ('T', 45, 349, 153), ('C', 54, 163, 224)],
        3: [('H', 72, 119, 301), ('H', 84, 142, 211), ('H', 92, 189, 190), ('M', 79, 397, 183), ('R', 84, 607, 236),
            ('R', 93, 584, 215)],
        4: [('K', 138, 467, 236), ('Z', 136, 384, 213), ('G', 136, 288, 226)],
        5: [('S', 195, 551, 241), ('T', 193, 406, 103), ('C', 193, 155, 184)],
        7: [('H', 288, 172, 128), ('M', 281, 337, 180), ('R', 282, 647, 185)],
        8: [('H', 317, 375, 145)],
        9: [('H', 348, 245, 139), ('M', 344, 392, 158), ('R', 348, 530, 144)],
        10: [('K', 372, 191, 174)],
        11: [('G', 399, 430, 139)],
        12: [('K', 433, 584, 256), ('Z', 445, 388, 199), ('G', 441, 145, 222)],
        13: [('K', 496, 600, 327), ('Z', 484, 494, 158), ('G', 497, 272, 163)],
        14: [('G', 546, 327, 204)],
        15: [('K', 582, 444, 234)],
        16: [('Z', 635, 219, 120)],
        17: [('K', 669, 404, 143), ('Z', 666, 264, 246)],
        19: [('K', 773, 270, 136), ('Z', 763, 368, 218), ('G', 760, 480, 166)],
        20: [('K', 808, 108, 319), ('Z', 811, 389, 171), ('G', 806, 601, 100)],
        21: [('Z', 843, 430, 180)],
        22: [('K', 916, 175, 132), ('Z', 909, 333, 179), ('G', 892, 506, 147)],
        23: [('Z', 936, 403, 166), ('Z', 945, 398, 175), ('S', 1000, 642, 180), ('T', 998, 433, 128),
            ('C', 997, 351, 203)],
        24: [('S', 1061, 556, 222), ('T', 1056, 401, 104), ('T', 1023, 459, 166), ('T', 1051, 435, 155),
            ('C', 1049, 271, 258)],
        25: [('S', 1103, 689, 214), ('T', 1115, 425, 173), ('C', 1094, 115, 247)],
        26: [('C', 1140, 456, 138)],
        27: [('C', 1163, 502, 180)],
        28: [('C', 1175, 476, 152)],
        29: [('C', 1186, 505, 195)],
        30: [('S', 1219, 365, 184), ('T', 1197, 47, 42)],
        31: [('S', 1254, 138, 238)],
        32: [('S', 1262, 248, 169)],
        34: [('S', 1305, 340, 159)],
        35: [('C', 1318, 362, 207)],
        36: [('T', 1329, 371, 157)],
        37: [('S', 1370, 496, 136), ('T', 1370, 324, 149), ('C', 1371, 127, 158)],
        38: [('S', 1430, 562, 167), ('T', 1429, 382, 180), ('C', 1431, 247, 169)],
        39: [('S', 1526, 456, 161), ('T', 1515, 381, 160), ('C', 1509, 231, 139)],
        41: [('H', 1578, 192, 133), ('M', 1582, 378, 114), ('R', 1581, 554, 161)],
        42: [('M', 1624, 412, 173)],
        43: [('H', 1642, 289, 308), ('M', 1637, 451, 169)],
        45: [('M', 1675, 392, 164), ('R', 1672, 729, 310)],
        46: [('H', 1717, 443, 180)],
        47: [('R', 1763, 388, 177)],
        49: [('R', 1792, 387, 313)],
        50: [('R', 1801, 350, 112)],
        51: [('R', 1813, 365, 156)],
        52: [('H', 1837, 267, 109), ('M', 1840, 391, 92), ('R', 1837, 496, 122)],
        53: [('M', 1920, 539, 51), ('R', 1920, 154, 79)],
        54: [('H', 1943, 645, 196), ('M', 1942, 393, 191), ('R', 1942, 131, 215)],
        55: [('H', 1978, 336, 153)],
        56: [('H', 2020, 601, 182), ('M', 2017, 450, 148), ('R', 2019, 258, 161)],
        57: [('Z', 2089, 444, 186)],
        58: [('K', 2129, 367, 189)],
        59: [('Z', 2149, 367, 44)],
        60: [('Z', 2198, 371, 157)],
        61: [('K', 2263, 559, 187), ('Z', 2257, 439, 160), ('G', 2255, 305, 162), ('M', 2257, 191, 181),
            ('R', 2258, 246, 176)],
        62: [('S', 2309, 591, 179), ('T', 2305, 426, 131), ('C', 2310, 179, 171)],
        63: [('H', 2318, 172, 172), ('H', 2345, 171, 160), ('M', 2316, 356, 166), ('M', 2344, 325, 151),
            ('R', 2316, 599, 211), ('R', 2350, 546, 180)],
        64: [('K', 2377, 507, 272), ('K', 2398, 508, 276), ('Z', 2390, 365, 225), ('G', 2399, 249, 249),
            ('G', 2374, 239, 270), ('S', 2371, 692, 331), ('S', 2394, 686, 333),
            ('T', 2392, 632, 315), ('C', 2375, 587, 310), ('C', 2400, 579, 309), ('R', 2392, 189, 303)],
        65: [('K', 2421, 510, 240), ('Z', 2420, 400, 161), ('G', 2416, 241, 238), ('S', 2421, 687, 324),
            ('T', 2421, 639, 296), ('C', 2420, 576, 290), ('R', 2421, 173, 289)],
        66: [('K', 2437, 142, 202), ('Z', 2457, 313, 193), ('Z', 2477, 571, 219), ('G', 2475, 256, 224),
            ('S', 2434, 573, 240), ('T', 2438, 504, 203), ('C', 2436, 332, 236), ('C', 2459, 669, 260)],
        68: [('K', 2549, 597, 194), ('Z', 2538, 379, 173), ('G', 2549, 169, 168), ('C', 2553, 693, 290),
            ('R', 2553, 80, 254)],
        69: [('H', 2574, 172, 196), ('M', 2567, 298, 98), ('M', 2574, 368, 170), ('M', 2583, 388, 139),
            ('R', 2566, 680, 218)],
        70: [('Z', 2620, 351, 170), ('G', 2622, 487, 186), ('S', 2621, 214, 225), ('C', 2622, 144, 243)],
        71: [('S', 2632, 80, 222), ('T', 2632, 176, 190), ('T', 2641, 172, 198)],
        72: [('C', 2652, 115, 217)],
        73: [('S', 2662, 627, 227), ('T', 2662, 380, 175), ('C', 2662, 137, 258)],
        74: [('K', 2686, 554, 187), ('K', 2701, 446, 179), ('Z', 2670, 400, 171), ('Z', 2678, 396, 167),
            ('G', 2689, 258, 176)],
        76: [('K', 2729, 383, 224)],
        77: [('Z', 2779, 385, 256), ('S', 2766, 643, 250), ('M', 2768, 194, 256), ('E', 2853, 461, 182)],
        78: [('I', 2906, 267, 143), ('E', 2896, 560, 91)],
        79: [('I', 2950, 300, 147), ('E', 2941, 523, 216)],
        80: [('I', 3004, 404, 139), ('E', 3007, 484, 186)],
        81: [('I', 3036, 483, 103), ('I', 3063, 451, 137)],
        82: [('I', 3137, 359, 139), ('E', 3076, 531, 256)],
        83: [('I', 3278, 251, 132), ('E', 3205, 326, 225), ('E', 3253, 381, 157), ('E', 3307, 442, 194)],
        84: [('I', 3359, 346, 190), ('E', 3372, 423, 196)],
        85: [('I', 3440, 581, 212)],
        86: [('I', 3456, 501, 162)],
        87: [('I', 3530, 325, 151), ('E', 3518, 458, 223)],
        88: [('I', 3597, 277, 173), ('E', 3596, 397, 240)],
        89: [('I', 3632, 252, 214), ('E', 3630, 524, 216)],
        91: [('S', 3753, 415, 229), ('T', 3746, 634, 230), ('C', 3745, 136, 246)],
        92: [('H', 3841, 128, 119), ('M', 3837, 633, 126), ('R', 3823, 396, 149), ('R', 3866, 382, 199)],
        94: [('K', 3940, 385, 162), ('I', 3931, 194, 218)],
        95: [('K', 3969, 680, 236), ('K', 3992, 221, 235), ('H', 3946, 177, 142)],
        96: [('H', 4041, 338, 197), ('H', 4048, 337, 188), ('M', 4036, 502, 158)],
        97: [('Z', 4106, 536, 136), ('G', 4072, 311, 152), ('G', 4082, 252, 228), ('G', 4101, 262, 153),
            ('M', 4084, 388, 178)],
        99: [('S', 4244, 401, 101), ('S', 4236, 387, 136), ('T', 4243, 612, 63), ('C', 4237, 474, 204)],
        101: [('K', 4290, 408, 179), ('K', 4340, 376, 159), ('M', 4338, 141, 123), ('I', 4323, 495, 156),
            ('I', 4289, 145, 125), ('E', 4314, 199, 207), ('E', 4341, 253, 198), ('E', 4362, 222, 183)],
        102: [('C', 4382, 256, 153), ('H', 4393, 574, 119)],
        103: [('K', 4425, 391, 170), ('R', 4430, 175, 189)],
        104: [('K', 4441, 118, 157), ('K', 4450, 124, 195), ('S', 4439, 318, 201), ('T', 4439, 577, 181),
            ('M', 4439, 522, 201), ('I', 4442, 439, 182)],
        105: [('K', 4455, 602, 199), ('K', 4462, 588, 164), ('K', 4470, 579, 204), ('G', 4464, 177, 198),
            ('C', 4462, 233, 210), ('H', 4462, 284, 198), ('R', 4462, 451, 211)],
        106: [('K', 4493, 383, 207), ('S', 4495, 497, 170), ('R', 4479, 146, 105), ('R', 4496, 286, 170)],
        107: [('K', 4548, 377, 205), ('S', 4549, 481, 270)],
        108: [('K', 4647, 386, 257), ('K', 4760, 389, 201), ('S', 4700, 470, 235)],
    },
}


def identities(s, anchors=None):
    """Detection index per song frame and member (-1: not named), and the track that named it."""
    anchors = ANCHORS[s.name] if anchors is None else anchors
    detections, tracks, bounds = Detections(s), load(s), s.bounds
    pick = np.full((s.frames, len(s.cast)), -1)
    which = np.full((s.frames, len(s.cast)), -1)
    for take, marks in anchors.items():
        named = {}
        for member, frame, x, y in marks:
            ids, b, k = detections(frame)
            gap = np.hypot(*(head(b[ids], k[ids]) - (x, y)).T) if len(ids) else np.array([np.inf])
            if gap.min() > 35:
                raise ValueError(f"No detection near {member} at {frame} ({x}, {y})")
            det = ids[gap.argmin()]
            owner = [i for i, t in enumerate(tracks[take]) if (frame, det) in zip(t["frames"], t["det"])]
            if owner:
                named.setdefault(owner[0], []).append((frame, s.cast.index(member)))
            else:
                # A detection too brief to track still names one frame.
                pick[frame, s.cast.index(member)] = det
        for i, names in named.items():
            track = tracks[take][i]
            at = np.array([f for f, _ in names])
            for frame, det in zip(track["frames"], track["det"]):
                j = names[np.abs(at - frame).argmin()][1]
                if pick[frame, j] < 0:
                    pick[frame, j] = det
                    which[frame, j] = i
        stitch(tracks[take], pick, which, *bounds[take : take + 2])
    steady(s, detections, pick, which)
    return pick, which


def steady(s, detections, pick, which, grow=1.8, jump=0.5, half=3):
    """Drop a named frame whose detection suddenly swells past her usual size (two girls merged into one box) or whose
    head jumps away from where it was just before and after (the name gone to someone else as detection falters at a
    take's end). The fit interpolates over what's dropped."""
    for take, (lo, hi) in enumerate(zip(s.bounds, s.bounds[1:])):
        for j in range(pick.shape[1]):
            frames = [n for n in range(lo, hi) if pick[n, j] >= 0]
            if len(frames) < 4:
                continue
            boxes, heads = [], []
            for n in frames:
                ids, b, k = detections(n)
                d = pick[n, j]
                boxes.append(b[d, :4])
                heads.append(head(b[d : d + 1], k[d : d + 1])[0])
            boxes, heads = np.array(boxes), np.array(heads)
            area = (boxes[:, 2] - boxes[:, 0]) * (boxes[:, 3] - boxes[:, 1])
            height = boxes[:, 3] - boxes[:, 1]
            for i, n in enumerate(frames):
                near = [q for q in range(max(0, i - half), min(len(frames), i + half + 1)) if q != i]
                there = np.median(heads[near], 0)
                # (against her neighbouring frames: a push-in grows her steadily, a merge at once)
                if area[i] > grow * np.median(area[near]) or np.linalg.norm(heads[i] - there) > jump * np.median(height[near]):
                    pick[n, j] = -1
                    which[n, j] = -1


def alike(a, b, apart=30.0):
    """Whether two tracks' hair and outfit colours (tracks.py's Lab samples, medians) are near enough to be one person;
    without samples on either side, they may be."""
    def median(t):
        x = np.array(t["samples"], float)
        hair, outfit = x[:, :3][x[:, 0] >= 0], x[:, 3:][x[:, 3] >= 0]
        return (np.median(hair, 0) if len(hair) else None), (np.median(outfit, 0) if len(outfit) else None)

    for p, q in zip(median(a), median(b)):
        if p is not None and q is not None and np.linalg.norm(p - q) > apart:
            return False
    return True


def stitch(tracks, pick, which, lo, hi, gap=8):
    """Carry a name across a short break to an unnamed track that starts
    (or ends) where the named one stopped, if she is not already in view
    and the two look alike."""
    changed = True
    while changed:
        changed = False
        for u, t in enumerate(tracks):
            if any((which[f] == u).any() for f in t["frames"]):
                continue
            first, last = t["frames"][0], t["frames"][-1]
            size = np.mean([b[3] - b[1] for b in t["box"]])
            best, score = None, 0.6
            for j in range(pick.shape[1]):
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
                            # ...and she looks like her: another girl (or a backup dancer in black) can step into
                            # the gap where the named one went out of view.
                            if near / size < score and alike(t, other):
                                best, score = j, near / size
                            break
            if best is not None:
                for f, det in zip(t["frames"], t["det"]):
                    pick[f, best] = det
                    which[f, best] = u
                changed = True


def keypoints(s, pick, landmarks=True):
    """Named keypoints (frames, members, 17, 3) at 768 by 432, zero where unnamed: the 1080p top-down pass's
    (landmarks.py) where it has the detection, else the detector's own."""
    detections = Detections(s)
    out = np.zeros((s.frames, len(s.cast), 17, 3), np.float32)
    folder = s.work / "landmarks"
    for n in np.flatnonzero((pick >= 0).any(1)):
        _, b, k = detections(n)
        path = folder / f"{n:04}.npy"
        fine = np.load(path) if landmarks and path.exists() else None
        for j in np.flatnonzero(pick[n] >= 0):
            d = pick[n, j]
            out[n, j] = fine[d] if fine is not None and d < len(fine) and fine[d, :, 2].max() > 0 else k[d]
    return out


def check(s):
    pick, _ = identities(s)
    for take in ANCHORS[s.name]:
        lo, hi = s.bounds[take : take + 2]
        seen = (pick[lo:hi] >= 0).mean(0)
        print(take, lo, " ".join(f"{m}{round(100 * v)}" for m, v in zip(s.cast, seen) if v))
    named = (pick >= 0).any(1).mean()
    print(f"{len(ANCHORS[s.name])} takes named; someone named in {100 * named:.0f}% of the song's frames")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--song", required=True)
    check(song(parser.parse_args().song))
