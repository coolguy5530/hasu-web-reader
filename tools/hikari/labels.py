"""Who is who, checked by eye against the 1080p frames.

Each anchor is (member, film frame, x, y): the head point of a detected
person at 768 by 432. It names the whole track through that detection.
When one track carries two names, each frame takes the nearer anchor.
"""

import numpy as np

from blocking import N, bounds, cast
from tracks import detections, head, load

ANCHORS = {
    1: [('C', 112, 520, 275), ('G', 82, 438, 86), ('G', 89, 444, 67), ('G', 114, 441, 72), ('H', 123, 518, 161),
        ('I', 106, 250, 159), ('K', 121, 326, 353), ('S', 106, 259, 271), ('Z', 102, 332, 91)],
    2: [('K', 166, 518, 290)],
    6: [('C', 313, 628, 260), ('C', 331, 589, 227), ('C', 335, 612, 263), ('C', 347, 582, 224), ('C', 351, 602, 261),
        ('G', 317, 481, 291), ('G', 344, 461, 284), ('I', 314, 321, 252), ('I', 317, 319, 257), ('I', 331, 305, 256),
        ('I', 343, 291, 255), ('K', 332, 433, 211), ('R', 313, 563, 228), ('R', 336, 550, 219), ('S', 313, 369, 240),
        ('S', 316, 367, 251), ('S', 324, 361, 278), ('S', 344, 339, 241), ('Z', 351, 370, 291)],
    7: [('C', 381, 619, 167), ('G', 380, 441, 138), ('H', 373, 548, 137), ('H', 387, 571, 159), ('I', 364, 146, 143),
        ('K', 379, 386, 200), ('R', 366, 534, 205), ('R', 382, 507, 196), ('S', 381, 269, 185), ('Z', 358, 136, 95),
        ('Z', 384, 221, 155)],
    8: [('S', 400, 561, 128), ('S', 426, 432, 131), ('Z', 418, 202, 147)],
    9: [('H', 456, 509, 114), ('R', 456, 276, 159)],
    10: [('C', 489, 423, 191), ('G', 486, 392, 54), ('G', 501, 390, 61), ('H', 483, 574, 71), ('H', 498, 562, 75),
        ('K', 487, 88, 87), ('K', 499, 94, 87), ('R', 487, 230, 93), ('S', 487, 175, 68), ('S', 494, 177, 74),
        ('Z', 489, 289, 66)],
    11: [('C', 507, 631, 62), ('G', 519, 404, 58), ('H', 519, 476, 51), ('I', 519, 328, 137), ('K', 516, 689, 91),
        ('K', 521, 688, 92), ('R', 511, 595, 73), ('R', 520, 592, 71), ('S', 519, 537, 96), ('Z', 519, 155, 96),
        ('Z', 528, 160, 96)],
    12: [('C', 552, 620, 132), ('G', 552, 365, 200), ('H', 552, 531, 162), ('I', 552, 87, 220), ('K', 551, 251, 178),
        ('R', 552, 425, 166), ('S', 537, 194, 206), ('S', 555, 205, 214), ('Z', 552, 173, 234)],
    13: [('R', 592, 437, 279)],
    14: [('C', 648, 712, 288), ('C', 666, 563, 220), ('C', 678, 514, 195), ('G', 622, 415, 330),
        ('H', 633, 616, 331), ('H', 659, 513, 242), ('H', 665, 489, 221), ('I', 642, 35, 290), ('I', 659, 170, 229),
        ('I', 672, 244, 201), ('K', 651, 388, 246), ('R', 623, 609, 277), ('R', 651, 509, 266), ('S', 641, 264, 295),
        ('Z', 633, 176, 335), ('Z', 661, 274, 239)],
    15: [('K', 734, 385, 339), ('R', 713, 166, 398), ('R', 729, 168, 297), ('R', 735, 156, 301),
        ('S', 724, 611, 299), ('S', 741, 604, 241)],
    16: [('S', 773, 456, 250)],
    17: [('C', 822, 513, 203), ('C', 878, 512, 207), ('G', 840, 145, 166), ('H', 805, 397, 186),
        ('H', 868, 341, 184), ('I', 808, 45, 92), ('K', 817, 571, 157), ('K', 819, 572, 157), ('K', 842, 543, 147),
        ('R', 813, 577, 158), ('R', 847, 603, 176), ('S', 806, 440, 146), ('S', 849, 339, 128), ('Z', 825, 95, 155)],
    18: [('G', 908, 397, 89), ('G', 931, 414, 118), ('G', 1016, 338, 203), ('H', 900, 740, 93), ('H', 917, 754, 92),
        ('K', 932, 404, 147), ('K', 988, 545, 155), ('K', 1015, 191, 161), ('K', 1044, 357, 185),
        ('R', 932, 571, 158), ('R', 1001, 737, 217), ('R', 1037, 591, 168), ('S', 939, 207, 162),
        ('S', 981, 165, 187), ('S', 1025, 11, 180), ('S', 1031, 68, 154), ('S', 1036, 101, 153),
        ('S', 1043, 143, 186), ('S', 1051, 167, 146), ('S', 1057, 176, 152), ('Z', 898, 21, 103)],
    19: [('G', 1143, 290, 195), ('H', 1069, 461, 233), ('H', 1075, 469, 291), ('H', 1093, 487, 183),
        ('H', 1110, 466, 192), ('H', 1126, 307, 166), ('H', 1139, 220, 151), ('K', 1127, 407, 249),
        ('K', 1133, 454, 235), ('R', 1137, 555, 206), ('S', 1133, 408, 252), ('S', 1145, 455, 235),
        ('Z', 1142, 353, 243)],
    20: [('G', 1190, 269, 135), ('H', 1171, 414, 127), ('H', 1192, 759, 122), ('K', 1164, 186, 218),
        ('K', 1191, 411, 163), ('R', 1150, 498, 185), ('R', 1170, 594, 181), ('R', 1186, 755, 138),
        ('S', 1204, 186, 177), ('Z', 1158, 6, 227), ('Z', 1217, 234, 148)],
    21: [('S', 1268, 524, 194), ('S', 1313, 540, 182), ('Z', 1268, 254, 229), ('Z', 1314, 266, 241)],
    22: [('H', 1364, 160, 128), ('K', 1360, 592, 163), ('K', 1362, 582, 165), ('R', 1363, 682, 145),
        ('S', 1343, 616, 96), ('S', 1358, 531, 182), ('S', 1363, 521, 183), ('Z', 1335, 91, 81),
        ('Z', 1354, 230, 190), ('Z', 1363, 262, 194)],
    23: [('G', 1415, 403, 160), ('H', 1389, 719, 185), ('H', 1423, 641, 174), ('I', 1448, 95, 165),
        ('K', 1383, 469, 236), ('S', 1372, 4, 240), ('S', 1378, 57, 273), ('S', 1393, 125, 201),
        ('S', 1407, 156, 202), ('Z', 1420, 147, 202)],
    24: [('C', 1480, 256, 269), ('C', 1483, 275, 287), ('C', 1493, 206, 218), ('I', 1460, 335, 123),
        ('I', 1484, 487, 150)],
    25: [('C', 1516, 305, 133), ('I', 1502, 473, 193), ('I', 1521, 489, 196), ('I', 1532, 521, 240)],
    26: [('G', 1583, 394, 127), ('H', 1556, 254, 169), ('Z', 1604, 602, 136)],
    27: [('C', 1650, 98, 182), ('C', 1652, 104, 184), ('G', 1650, 385, 62), ('H', 1648, 211, 97),
        ('H', 1683, 159, 76), ('I', 1648, 647, 167), ('K', 1617, 391, 321), ('K', 1623, 403, 349),
        ('K', 1636, 385, 385), ('R', 1620, 199, 267), ('R', 1635, 152, 285), ('S', 1629, 609, 254),
        ('S', 1646, 645, 264), ('S', 1654, 681, 275), ('Z', 1645, 550, 114)],
    28: [('C', 1701, 335, 351), ('H', 1702, 391, 338), ('I', 1712, 454, 294), ('I', 1716, 456, 291),
        ('K', 1695, 277, 310), ('K', 1722, 329, 319), ('R', 1701, 244, 348), ('S', 1692, 456, 273),
        ('S', 1693, 460, 280), ('S', 1704, 442, 272), ('S', 1714, 422, 295), ('S', 1740, 396, 305),
        ('Z', 1738, 478, 318)],
    29: [('K', 1772, 398, 189), ('R', 1772, 631, 203), ('S', 1773, 129, 180)],
    30: [('C', 1940, 480, 203), ('G', 1905, 420, 199), ('H', 1910, 526, 209), ('H', 1942, 266, 186),
        ('H', 1958, 8, 173), ('I', 1883, 234, 198), ('I', 1918, 12, 202), ('I', 1958, 80, 178), ('I', 1960, 91, 178),
        ('K', 1901, 202, 206), ('K', 1926, 301, 204), ('K', 1940, 363, 199), ('K', 1958, 464, 196),
        ('K', 1983, 632, 184), ('R', 1887, 357, 205), ('R', 1917, 407, 219), ('R', 1932, 465, 206),
        ('R', 1952, 511, 210), ('R', 1982, 492, 178), ('S', 1884, 142, 203), ('S', 1935, 160, 200),
        ('S', 1966, 327, 199), ('S', 1995, 575, 204), ('Z', 1894, 303, 203), ('Z', 1923, 20, 216)],
    31: [('C', 2040, 590, 190), ('G', 2029, 352, 146), ('G', 2055, 314, 166), ('G', 2060, 352, 146),
        ('H', 2019, 529, 170), ('H', 2049, 481, 178), ('I', 2028, 151, 174), ('I', 2059, 121, 189),
        ('R', 2038, 458, 205), ('R', 2058, 446, 207), ('S', 2034, 266, 203), ('S', 2059, 259, 199),
        ('Z', 2029, 212, 171), ('Z', 2055, 168, 194)],
    32: [('K', 2089, 381, 346), ('K', 2095, 395, 339), ('R', 2084, 659, 368), ('R', 2093, 669, 327),
        ('S', 2093, 134, 305)],
    33: [('C', 2115, 86, 366), ('C', 2166, 55, 306), ('K', 2116, 408, 242), ('K', 2136, 319, 217),
        ('K', 2165, 423, 149), ('R', 2122, 201, 260), ('R', 2153, 85, 248), ('S', 2113, 598, 260),
        ('S', 2127, 604, 240), ('S', 2156, 685, 214), ('Z', 2123, 495, 403), ('Z', 2161, 518, 357),
        ('Z', 2167, 535, 354), ('Z', 2171, 549, 358)],
    34: [('C', 2251, 400, 243), ('C', 2263, 370, 227), ('G', 2178, 270, 296), ('G', 2212, 488, 209),
        ('H', 2186, 41, 290), ('H', 2231, 434, 227), ('H', 2241, 410, 284), ('H', 2245, 361, 239),
        ('I', 2173, 489, 230), ('I', 2181, 429, 174), ('I', 2188, 285, 71), ('R', 2275, 392, 233),
        ('Z', 2185, 482, 258), ('Z', 2191, 488, 255), ('Z', 2198, 477, 327),
        # Ceras's face rushing past the lens: too fast for a track, one frame each.
        ('C', 2265, 307, 296), ('C', 2266, 306, 296), ('C', 2267, 307, 297), ('C', 2268, 280, 308),
        ('C', 2269, 280, 309), ('C', 2270, 259, 288), ('C', 2271, 259, 288), ('C', 2274, 49, 165),
        ('C', 2275, 49, 166)],
    35: [('C', 2283, 174, 225), ('C', 2289, 182, 219), ('C', 2298, 189, 234), ('H', 2300, 297, 244),
        ('I', 2295, 598, 213), ('K', 2295, 392, 201), ('R', 2295, 242, 215), ('S', 2294, 563, 215),
        ('Z', 2297, 485, 252)],
    36: [('G', 2327, 652, 206), ('H', 2359, 426, 205), ('K', 2309, 625, 275), ('K', 2322, 461, 164),
        ('K', 2358, 210, 170), ('K', 2372, 158, 176), ('R', 2331, 121, 264), ('R', 2354, 102, 227),
        ('S', 2361, 670, 104)],
    39: [('C', 2466, 568, 262), ('G', 2469, 664, 194), ('G', 2496, 440, 197), ('G', 2506, 339, 240),
        ('G', 2516, 293, 211), ('G', 2521, 278, 194), ('H', 2458, 599, 234), ('H', 2496, 640, 213),
        ('H', 2504, 567, 272), ('I', 2470, 91, 147), ('I', 2491, 84, 138), ('I', 2503, 162, 168),
        ('I', 2515, 242, 132), ('K', 2466, 227, 240), ('K', 2499, 351, 188), ('K', 2523, 418, 155),
        ('R', 2459, 337, 260), ('R', 2484, 435, 227), ('R', 2507, 497, 206), ('R', 2523, 493, 196),
        ('S', 2476, 162, 209), ('S', 2503, 268, 177), ('S', 2521, 336, 144), ('Z', 2464, 413, 167),
        ('Z', 2478, 281, 188), ('Z', 2486, 191, 201), ('Z', 2500, 176, 211), ('Z', 2519, 251, 187),
        ('Z', 2526, 264, 181)],
    40: [('C', 2577, 223, 273), ('G', 2554, 203, 157), ('G', 2578, 301, 67), ('I', 2540, 382, 20),
        ('I', 2559, 467, 56), ('I', 2568, 493, 70), ('I', 2578, 526, 141), ('K', 2560, 521, 331),
        ('S', 2551, 524, 130), ('S', 2563, 537, 194), ('S', 2579, 517, 268), ('Z', 2533, 217, 129),
        ('Z', 2554, 309, 70), ('Z', 2577, 417, 71)],
    41: [('G', 2587, 260, 216), ('K', 2603, 402, 187), ('K', 2616, 387, 255)],
    42: [('C', 2628, 109, 128), ('C', 2645, 80, 150), ('C', 2682, 224, 185), ('G', 2629, 378, 67),
        ('G', 2665, 388, 108), ('H', 2633, 211, 112), ('H', 2648, 182, 104), ('H', 2672, 268, 137),
        ('I', 2666, 633, 138), ('K', 2671, 390, 242), ('R', 2667, 206, 209), ('R', 2714, 329, 271),
        ('S', 2634, 611, 199), ('S', 2664, 581, 205), ('Z', 2626, 520, 103), ('Z', 2656, 562, 114)],
}

# Dancers the detector misses (far off, or seen from above), marked by eye on the
# 1080p frames: (member, frame, head x, head y, foot x, foot y, facing) at 768 by
# 432. The foot is None where flowers or the others hide it. Facing is degrees
# away from the lens, positive turned toward image right, or None to keep it.
# An optional eighth value is the eye spacing in px of a face seen from the
# front: a close-up then takes its depth from it.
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

# Marks from the frame-by-frame audit of every dancer shot (Local/audit sheets).
AUDIT_MARKS = {
    1: [('H', 80, 523, 157, None, None, None), ('R', 80, 447, 337, None, None, None),
        ('H', 92, 520, 158, None, None, None), ('H', 104, 525, 161, None, None, None),
        ('R', 116, 440, 344, None, None, None), ('R', 128, 460, 355, None, None, None)],
    6: [('Z', 310, 390, 285, None, None, None), ('G', 322, 483, 303, None, None, 0),
        ('G', 328, 475, 295, None, None, 0), ('Z', 328, 377, 293, None, None, None),
        ('Z', 346, 365, 285, None, None, None), ('H', 352, 530, 270, None, None, None),
        ('H', 357, 527, 285, None, None, 0)],
    7: [('K', 358, 400, 265, None, None, None), ('Z', 370, 246, 145, None, None, 0)],
    8: [('S', 404, 537, 165, None, None, None), ('S', 416, 427, 138, None, None, 180)],
    10: [('I', 473, 147, 45, None, None, None), ('I', 491, 152, 55, None, None, None),
        ('R', 497, 237, 103, None, None, 0), ('H', 503, 563, 75, None, None, -15),
        ('I', 503, 159, 52, None, None, None), ('H', 504, 562, 72, None, None, -15)],
    12: [('K', 563, 266, 175, None, None, None), ('S', 563, 213, 204, None, None, None)],
    14: [('G', 645, 402, 308, None, None, 80), ('H', 669, 475, 207, None, None, None),
        ('Z', 669, 296, 214, None, None, None)],
    15: [('R', 706, 165, 425, None, None, 180), ('S', 706, 600, 400, None, None, 180),
        ('S', 712, 600, 375, None, None, 180), ('S', 748, 604, 215, None, None, 180)],
    18: [('G', 897, 395, 88, None, None, None), ('K', 999, 465, 195, None, None, 30),
        ('S', 999, 96, 171, None, None, 35), ('G', 1005, 382, 198, None, None, None),
        ('K', 1005, 292, 214, None, None, 40), ('R', 1005, 618, 216, None, None, -30)],
    19: [('G', 1097, 169, 339, None, None, 20), ('G', 1103, 345, 305, None, None, None),
        ('Z', 1103, 80, 380, None, None, None), ('R', 1109, 72, 284, None, None, 60),
        ('Z', 1109, 257, 344, None, None, None), ('H', 1115, 440, 210, None, None, 160),
        ('R', 1115, 268, 303, None, None, 30), ('G', 1127, 340, 200, None, None, None),
        ('G', 1133, 318, 200, None, None, 60), ('K', 1139, 482, 228, None, None, None)],
    22: [('S', 1334, 695, 55, None, None, -90), ('G', 1346, 60, 15, None, None, -90),
        ('S', 1346, 615, 130, None, None, -100), ('Z', 1346, 190, 145, None, None, -90),
        ('G', 1352, 130, 95, None, None, -90), ('G', 1364, 130, 139, None, None, -90),
        ('G', 1368, 137, 151, None, None, -90)],
    23: [('K', 1435, 445, 200, None, None, 160), ('R', 1435, 650, 205, None, None, None),
        ('S', 1435, 215, 200, None, None, 160)],
    24: [('C', 1469, 245, 280, None, None, 180), ('C', 1487, 217, 265, None, None, 180)],
    25: [('I', 1496, 500, 205, None, None, 180), ('I', 1508, 490, 205, None, None, 180)],
    27: [('S', 1615, 585, 238, None, None, None), ('K', 1627, 390, 358, None, None, 180),
        ('K', 1645, 402, 401, None, None, 180), ('R', 1645, 122, 301, None, None, 180),
        ('R', 1657, 70, 315, None, None, 180), ('S', 1663, 745, 300, None, None, 180),
        ('Z', 1681, 632, 88, None, None, 0), ('Z', 1685, 630, 91, None, None, 0)],
    28: [('Z', 1704, 484, 314, None, None, None), ('R', 1722, 290, 354, None, None, 180),
        ('Z', 1722, 486, 316, None, None, -45), ('Z', 1734, 484, 317, None, None, -40),
        ('I', 1740, 453, 292, None, None, 110), ('R', 1740, 297, 350, None, None, 180),
        ('I', 1741, 452, 290, None, None, 110), ('K', 1741, 325, 326, None, None, None)],
    30: [('K', 1892, 189, 202, None, None, None), ('K', 1916, 265, 216, None, None, None),
        ('S', 1916, 112, 202, None, None, None), ('Z', 1916, 85, 207, None, None, 0),
        ('K', 1922, 290, 211, None, None, 180), ('R', 1922, 425, 214, None, None, None)],
    32: [('R', 2105, 640, 265, None, None, 180), ('S', 2105, 150, 255, None, None, 180),
        ('K', 2110, 390, 280, None, None, 180), ('R', 2110, 630, 240, None, None, 180),
        ('S', 2110, 165, 245, None, None, 180)],
    33: [('C', 2135, 77, 336, None, None, None), ('H', 2147, 190, 364, None, None, None),
        ('H', 2159, 189, 346, None, None, None), ('H', 2165, 187, 340, None, None, None)],
    34: [('G', 2173, 232, 290, None, None, 180), ('Z', 2173, 400, 290, None, None, None),
        ('G', 2197, 382, 271, None, None, None), ('H', 2203, 217, 286, None, None, None),
        ('Z', 2203, 355, 216, None, None, 0), ('Z', 2209, 215, 129, None, None, -15),
        ('G', 2227, 283, 175, None, None, 10), ('H', 2227, 422, 260, None, None, None),
        ('C', 2233, 290, 258, None, None, None), ('G', 2233, 103, 112, None, None, 10),
        ('R', 2239, 137, 288, None, None, None), ('H', 2251, 195, 144, None, None, -30),
        ('K', 2263, 83, 300, None, None, None), ('C', 2269, 281, 311, None, None, -20),
        ('K', 2269, 150, 293, None, None, None), ('R', 2269, 393, 280, None, None, None),
        ('C', 2275, 53, 168, None, None, None), ('K', 2280, 220, 273, None, None, None),
        ('R', 2280, 381, 280, None, None, -10),
        # Ceras's face between the frames the detector found (on its scale).
        ('C', 2272, 170, 216, None, None, None, 68), ('C', 2273, 170, 216, None, None, None, 68)],
    35: [('G', 2281, 366, 210, 370, 330, 180), ('K', 2281, 455, 165, 430, 334, None),
        ('R', 2281, 262, 187, 266, 344, None), ('H', 2287, 302, 220, None, None, None),
        ('I', 2287, 599, 197, None, None, None), ('R', 2287, 239, 200, None, None, None),
        ('Z', 2287, 482, 237, None, None, 180), ('H', 2293, 302, 230, None, None, None),
        ('Z', 2293, 480, 250, None, None, 180)],
    36: [('H', 2304, 345, 215, None, None, None), ('K', 2304, 605, 195, None, None, 70),
        ('R', 2304, 165, 230, None, None, 180), ('H', 2316, 370, 203, None, None, None),
        ('R', 2322, 122, 208, None, None, -80), ('R', 2328, 125, 228, None, None, -70),
        ('K', 2334, 370, 260, None, None, 180), ('G', 2340, 680, 195, None, None, None),
        ('K', 2340, 305, 230, None, None, 170)],
    39: [('H', 2479, 713, 222, None, None, None), ('H', 2485, 697, 233, None, None, -60),
        ('G', 2491, 535, 205, None, None, 180), ('H', 2491, 680, 247, None, None, -60),
        ('S', 2491, 200, 170, None, None, None), ('I', 2497, 100, 145, None, None, None),
        ('C', 2509, 567, 233, None, None, None), ('C', 2515, 530, 232, None, None, None),
        ('S', 2515, 313, 153, None, None, None), ('C', 2521, 527, 230, None, None, None),
        ('C', 2526, 520, 228, None, None, None)],
    40: [('G', 2527, 157, 337, None, None, None), ('I', 2527, 287, 13, None, None, None),
        ('K', 2527, 613, 127, None, None, None), ('R', 2527, 593, 307, None, None, None),
        ('S', 2527, 460, 13, None, None, None), ('C', 2545, 327, 407, None, None, None),
        ('G', 2545, 170, 190, None, None, None), ('H', 2545, 213, 347, None, None, None),
        ('I', 2545, 410, 10, None, None, None), ('K', 2545, 590, 253, None, None, None),
        ('R', 2545, 493, 373, None, None, None), ('S', 2545, 533, 100, None, None, None),
        ('Z', 2545, 263, 77, None, None, None), ('I', 2551, 440, 13, None, None, None),
        ('Z', 2551, 290, 60, None, None, None), ('C', 2557, 267, 360, None, None, None),
        ('H', 2557, 167, 273, None, None, None), ('R', 2563, 387, 383, None, None, None),
        ('C', 2569, 247, 300, None, None, None), ('G', 2569, 260, 73, None, None, None),
        ('H', 2569, 193, 200, None, None, None), ('K', 2569, 487, 347, None, None, None),
        ('S', 2569, 543, 230, None, None, None), ('Z', 2569, 387, 57, None, None, None),
        ('C', 2583, 220, 237, None, None, None), ('H', 2583, 220, 127, None, None, None),
        ('K', 2583, 420, 373, None, None, None), ('R', 2583, 290, 340, None, None, None)],
    41: [('K', 2584, 555, 180, None, None, 180), ('G', 2590, 225, 215, None, None, None),
        ('K', 2596, 418, 194, None, None, 0)],
    42: [('H', 2622, 237, 82, None, None, None), ('H', 2628, 235, 80, None, None, None),
        ('G', 2634, 377, 90, None, None, 180), ('G', 2640, 382, 88, None, None, 180),
        ('H', 2664, 230, 113, None, None, None), ('H', 2688, 293, 170, None, None, None),
        ('H', 2706, 316, 206, None, None, None), ('C', 2712, 293, 239, None, None, None)],
}
# The curated shots name everyone the film shows; an audit shot may leave a dancer unnamed.
COMPLETE = set(MARKS)
for _shot, _marks in AUDIT_MARKS.items():
    MARKS.setdefault(_shot, []).extend(_marks)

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
    # A hand mark on the eyes of a detection nobody was named for (a face
    # rushing past the lens, too fast to track) names it in that frame: it
    # brings the eyes, and with them a size. A marked foot keeps its mark.
    for frame in sorted({m[1] for s, marks in MARKS.items() if s not in COMPLETE for m in marks}):
        ids, b, k = detections(frame)
        ids = ids[k[ids, 1:3, 2].min(1) > 0.4]
        for s, marks in MARKS.items():
            for member, n, x, y, fx, fy, *_ in marks:
                j = cast.index(member)
                if n != frame or s in COMPLETE or fy is not None or pick[n, j] >= 0:
                    continue
                free = ids[~np.isin(ids, pick[n])]
                if len(free):
                    gap = np.hypot(*(k[free, 1:3, :2].mean(1) - (x, y)).T)
                    if gap.min() <= 12:
                        pick[n, j] = free[gap.argmin()]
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
