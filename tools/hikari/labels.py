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
    6: [('C', 313, 628, 260), ('R', 331, 589, 227), ('C', 335, 612, 263), ('R', 347, 582, 224), ('R', 344, 579, 223), ('C', 351, 602, 261),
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
        ('R', 847, 603, 176), ('S', 806, 440, 146), ('S', 849, 339, 128), ('Z', 825, 95, 155)],
    18: [('K', 1003, 354, 215), ('G', 1007, 366, 203), ('G', 1003, 410, 202), ('G', 1004, 410, 202),
         ('S', 997, 165, 166), ('S', 998, 165, 166), ('S', 1000, 98, 167), ('S', 1001, 27, 170),
         ('S', 1002, 27, 170), ('K', 997, 524, 174), ('K', 998, 525, 174), ('K', 1000, 466, 192),
         ('K', 1001, 408, 210), ('K', 1002, 408, 212), ('K', 1006, 298, 203), ('K', 1007, 279, 185),
         ('R', 1006, 610, 205),
         ('G', 908, 397, 89), ('G', 931, 414, 118), ('G', 1016, 338, 203), ('H', 900, 740, 93), ('H', 917, 754, 92),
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
    23: [('Z', 1437, 190, 186), ('G', 1415, 403, 160), ('H', 1389, 719, 185), ('H', 1423, 641, 174), ('I', 1448, 95, 165),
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
        ('H', 1958, 8, 173), ('H', 1877, 450, 215), ('H', 1954, 79, 183), ('I', 1950, 55, 190), ('H', 1955, 61, 177), ('I', 1883, 234, 198), ('I', 1917, 16, 201), ('I', 1958, 80, 178), ('I', 1960, 91, 178),
        ('K', 1901, 202, 206), ('K', 1926, 301, 204), ('K', 1940, 363, 199), ('K', 1958, 464, 196),
        ('K', 1983, 632, 184), ('Z', 1887, 357, 205), ('R', 1898, 337, 209), ('R', 1887, 299, 207), ('R', 1917, 407, 219), ('R', 1932, 465, 206),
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
        ('Z', 2167, 535, 354), ('Z', 2171, 549, 358),
        ('Z', 2135, 501, 384), ('I', 2136, 664, 323), ('H', 2163, 178, 344)],
    34: [('C', 2251, 400, 243), ('C', 2263, 370, 227), ('G', 2178, 270, 296), ('G', 2212, 488, 209),
        ('H', 2186, 41, 290), ('H', 2231, 434, 227), ('H', 2241, 410, 284), ('H', 2245, 361, 239),
        ('I', 2173, 489, 230), ('I', 2181, 429, 174), ('I', 2188, 285, 71), ('R', 2275, 392, 233),
        ('Z', 2185, 482, 258), ('Z', 2191, 488, 255), ('Z', 2198, 477, 327),
        # Ceras's face rushing past the lens: too fast for a track, one frame each.
        ('C', 2265, 307, 296), ('C', 2266, 306, 296), ('C', 2267, 307, 297), ('C', 2268, 280, 308),
        ('C', 2269, 280, 309), ('C', 2270, 259, 288), ('C', 2271, 259, 288), ('C', 2274, 49, 165),
        ('C', 2275, 49, 166),
        ('G', 2173, 223, 283), ('G', 2182, 298, 269), ('I', 2193, 110, 82),
        ('I', 2195, 6, 129), ('G', 2197, 416, 281), ('H', 2199, 185, 304), ('Z', 2205, 304, 154), ('Z', 2210, 214, 124),
        ('Z', 2212, 140, 136), ('Z', 2214, 44, 158), ('C', 2218, 126, 282), ('C', 2224, 197, 321),
        ('G', 2224, 415, 237), ('G', 2227, 306, 169), ('H', 2228, 435, 241), ('G', 2230, 256, 128),
        ('G', 2232, 184, 96), ('H', 2236, 430, 241), ('R', 2238, 132, 295),
        ('R', 2240, 153, 294), ('R', 2242, 178, 306), ('C', 2247, 394, 272), ('H', 2247, 276, 173),
        ('H', 2253, 116, 116), ('R', 2254, 286, 274), ('K', 2263, 98, 308),
        ('H', 2246, 326, 207), ('H', 2248, 277, 174), ('H', 2250, 195, 136), ('H', 2252, 117, 116),
        ('H', 2254, 19, 98), ('G', 2218, 481, 280), ('H', 2218, 364, 260), ('G', 2221, 459, 265), ('K', 2259, 73, 277), ('K', 2261, 81, 286),
        ('K', 2268, 143, 311), ('R', 2256, 301, 278)],
    35: [('C', 2283, 174, 225), ('C', 2289, 182, 219), ('C', 2298, 189, 234), ('H', 2300, 297, 244),
        ('I', 2295, 598, 213), ('K', 2295, 392, 201), ('R', 2295, 242, 215), ('S', 2294, 563, 215),
        ('Z', 2297, 485, 252)],
    36: [('K', 2304, 647, 199), ('K', 2313, 569, 223), ('K', 2330, 370, 234), ('R', 2307, 152, 258),
         ('R', 2309, 150, 264), ('R', 2311, 159, 226), ('H', 2306, 372, 227), ('C', 2340, 231, 235),
         ('C', 2338, 214, 226),
         ('G', 2327, 652, 206), ('H', 2359, 426, 205), ('K', 2309, 625, 275), ('K', 2322, 461, 164),
        ('K', 2358, 210, 170), ('K', 2372, 158, 176), ('R', 2331, 121, 264), ('R', 2354, 102, 227),
        ('S', 2361, 670, 104)],
    39: [('H', 2521, 453, 237), ('H', 2522, 447, 232), ('H', 2523, 434, 235), 
         ('C', 2466, 568, 262), ('G', 2469, 664, 194), ('G', 2496, 440, 197), ('G', 2506, 339, 240),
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
        ('I', 2666, 633, 138), ('K', 2671, 390, 242), ('S', 2696, 458, 242), ('R', 2667, 206, 209), ('R', 2714, 329, 271),
        ('S', 2634, 611, 199), ('S', 2664, 581, 205), ('Z', 2626, 520, 103), ('Z', 2656, 562, 114)],
}

# Dancers the detector misses (far off, or seen from above), marked by eye on the
# 1080p frames: (member, frame, head x, head y, foot x, foot y, facing) at 768 by
# 432. The foot is None where flowers or the others hide it. Facing is degrees
# away from the lens, positive turned toward image right, or None to keep it.
# An optional eighth value is the eye spacing in px the face would have seen
# from the front (from its own scale when turned): a close-up then takes its
# depth from it.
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
    7: [('Z', 370, 246, 145, None, None, 0)],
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
    19: [('H', 1119, 355, 140, None, None, 165), ('H', 1122, 312, 150, None, None, 145),
         ('H', 1125, 301, 172, None, None, 80, 47), ('H', 1130, 259, 166, None, None, 35, 47),
         ('H', 1135, 234, 156, None, None, 20, 47),
         ('R', 1112, 163, 289, None, None, 40, 42), ('R', 1125, 482, 262, None, None, None, 51),
         ('R', 1140, 555, 206, None, None, -25, 48), ('R', 1149, 534, 181, None, None, None, 47),
         ('G', 1097, 168, 341, None, None, -25, 32), ('G', 1103, 346, 304, None, None, None, 29),
         ('Z', 1103, 76, 391, None, None, None, 21), ('Z', 1109, 255, 338, None, None, 0, 20),
         ('R', 1109, 103, 294, None, None, 60, 39), ('R', 1107, 34, 304, None, None, 90, 37),
         ('R', 1111, 164, 289, None, None, 40, 41), ('R', 1113, 220, 296, None, None, 35, 43),
         ('R', 1123, 443, 276, None, None, -20, 48), ('H', 1115, 440, 210, None, None, 160),
        ('R', 1115, 268, 303, None, None, 30), ('G', 1127, 338, 198, None, None, 150, 25),
        ('G', 1133, 318, 200, None, None, 60), ('K', 1139, 482, 228, None, None, None)],
    17: [('R', 813, 610, 181, None, None, None)],
    20: [('S', 1190, 37, 179, None, None, None, 20.5), ('S', 1194, 71, 179, None, None, 0, 20.5),
         ('S', 1198, 114, 182, None, None, 0, 20.5), ('S', 1202, 164, 177, None, None, 10, 20.5),
         ('Z', 1200, 8, 166, None, None, -15, 21), ('Z', 1202, 30, 165, None, None, -15, 21),
         ('Z', 1205, 70, 156, None, None, -10, 22), ('Z', 1194, -58, 163, None, None, -15, 21)],
    22: [('H', 1356, 44, 91, None, None, -90, 50),
         ('H', 1358, 83, 112, None, None, -85, 46), ('H', 1361, 119, 116, None, None, -80, 44),
         ('S', 1332, 634, 35, None, None, -90, 62), ('Z', 1329, 185, 47, None, None, None, 96), ('G', 1349, 65, 47, None, None, -90, 48),
         ('S', 1334, 632, 62, None, None, -90, 62), ('G', 1346, 12, 7, None, None, -65, 58),
         ('S', 1336, 630, 66, None, None, -90, 60), ('S', 1338, 629, 70, None, None, -90, 58),
         ('Z', 1333, 116, 82, None, None, -75, 72), ('Z', 1336, 93, 80, None, None, -90, 72),
         ('Z', 1338, 99, 90, None, None, -90, 60), ('Z', 1340, 110, 101, None, None, -90, 52),
        ('S', 1346, 597, 132, None, None, -100, 31), ('Z', 1346, 190, 145, None, None, -90, 36),
        ('G', 1352, 113, 108, None, None, -90, 44), ('G', 1364, 133, 158, None, None, 45, 20),
        ('G', 1368, 124, 160, None, None, None, 20)],
    23: [('K', 1447, 605, 212, None, None, 160, 13), ('S', 1447, 392, 195, None, None, 160, 14),
         ('S', 1435, 222, 200, None, None, 160, 14), ('S', 1441, 272, 197, None, None, 160, 14),
         ('S', 1445, 337, 194, None, None, 160, 14), ('S', 1449, 417, 193, None, None, 160, 14),
         ('K', 1435, 446, 201, None, None, 160, 13), ('K', 1441, 497, 203, None, None, 160, 13),
         ('K', 1449, 645, 215, None, None, 160, 13), ('R', 1437, 692, 202, None, None, None, 12),
         ('R', 1441, 735, 204, None, None, None, 12), ('R', 1443, 752, 200, None, None, None, 12)],
    24: [('C', 1469, 245, 280, None, None, 180), ('C', 1487, 217, 265, None, None, 180)],
    25: [('I', 1496, 500, 205, None, None, 180), ('I', 1508, 490, 205, None, None, 180)],
    27: [('S', 1640, 646, 268, None, None, 180, 14.5), ('S', 1645, 660, 271, None, None, 180, 14.5),
         ('S', 1650, 677, 277, None, None, 180, 14), ('S', 1655, 698, 286, None, None, 180, 14.5),
         ('S', 1660, 735, 296, None, None, 180, 14.5),
         ('K', 1627, 402, 368, None, None, 180, 15.5), ('K', 1633, 405, 383, None, None, 180, 16.5),
         ('K', 1630, 404, 373, None, None, 180, 16), ('K', 1637, 406, 391, None, None, 180, 17.5),
         ('K', 1640, 407, 404, None, None, 180, 18.5),
         ('S', 1615, 585, 238, None, None, None),
        ('K', 1645, 407, 420, None, None, 180, 20), ('R', 1645, 122, 301, None, None, 180),
        ('R', 1657, 70, 315, None, None, 180), ('S', 1663, 745, 300, None, None, 180),
        ('Z', 1681, 632, 88, None, None, 0), ('Z', 1685, 630, 91, None, None, 0)],
    28: [('R', 1698, 223, 352, None, None, 135, 8.0), ('R', 1706, 253, 359, None, None, 110, 7.0),
         ('C', 1689, 329, 348, None, None, 100, 6.0), ('C', 1698, 333, 351, None, None, 110, 6.2),
         ('C', 1706, 338, 353, None, None, 110, 5.6), ('H', 1698, 386, 338, None, None, 160, 5.8),
         ('H', 1706, 386, 336, None, None, 160, 5.8),
         ('Z', 1704, 484, 314, None, None, None), ('R', 1722, 290, 354, None, None, 180),
        ('Z', 1722, 486, 316, None, None, -45), ('Z', 1734, 484, 317, None, None, -40),
        ('I', 1740, 453, 292, None, None, 110), ('R', 1740, 297, 350, None, None, 180),
        ('I', 1741, 452, 290, None, None, 110), ('K', 1741, 325, 326, None, None, None)],
    30: [('K', 1892, 189, 202, None, None, None), ('K', 1916, 265, 216, None, None, None),
        ('S', 1916, 112, 202, None, None, None), ('Z', 1916, 85, 207, None, None, 0),
        ('K', 1922, 290, 211, None, None, 180), ('R', 1922, 425, 214, None, None, None),
        ('R', 1869, 256, 220, None, None, 180), ('R', 1871, 262, 218, None, None, 180),
        ('C', 1869, 342, 226, None, None, 180), ('C', 1877, 374, 218, None, None, 180)],
    32: [('S', 2104, 148, 266, None, None, 180), ('S', 2106, 153, 264, None, None, 180),
         ('S', 2107, 158, 262, None, None, 180), ('S', 2108, 160, 260, None, None, 180),
         ('R', 2105, 640, 265, None, None, 180), ('S', 2105, 150, 255, None, None, 180),
        ('K', 2110, 390, 280, None, None, 180), ('R', 2110, 630, 240, None, None, 180),
        ('S', 2110, 165, 245, None, None, 180)],
    33: [('Z', 2111, 500, 400, None, None, -150, 7.0), ('Z', 2123, 503, 396, None, None, -150, 6.5),
         ('Z', 2135, 509, 379, None, None, -150, 7.3),
         ('G', 2112, 359, 407, None, None, None), ('H', 2135, 188, 367, None, None, None),
         ('Z', 2147, 517, 365, None, None, 180), ('I', 2147, 679, 328, None, None, 180),
         ('I', 2160, 697, 297, None, None, 180),
         ('C', 2135, 77, 336, None, None, None), ('H', 2147, 190, 364, None, None, None),
        ('H', 2159, 189, 346, None, None, None), ('H', 2165, 187, 340, None, None, None)],
    34: [('I', 2184, 385, 125, None, None, None, 51),
         ('C', 2224, 176, 322, None, None, 120, 18), ('C', 2253, 399, 240, None, None, 35, 22),
         ('C', 2259, 383, 231, None, None, 45, 35),
         ('G', 2235, -25, 139, None, None, 10, 72), ('G', 2236, -25, 138, None, None, 10, 72),
         ('I', 2193, 112, 91, None, None, -30, 72), ('Z', 2205, 304, 154, None, None, 0, 64),
         ('H', 2253, 117, 117, None, None, -40, 58), ('C', 2265, 309, 296, None, None, -10, 47),
         ('C', 2271, 260, 289, None, None, None, 63), ('C', 2262, 377, 229, None, None, None, 36),
         ('G', 2233, 93, 106, None, None, None, 72),
         ('H', 2190, 68, 277, None, None, 180), ('H', 2201, 190, 286, None, None, 180, 18),
         ('G', 2173, 232, 290, None, None, 180), ('Z', 2173, 400, 290, None, None, None),
        ('H', 2203, 211, 289, None, None, 180, 18),
         ('C', 2257, 382, 230, None, None, 45, 32), ('C', 2258, 382, 230, None, None, 45, 32),
         ('C', 2260, 382, 230, None, None, 45, 32),
        ('Z', 2203, 355, 216, None, None, 0), ('Z', 2209, 215, 129, None, None, -15),
        ('G', 2227, 283, 175, None, None, 10), ('H', 2227, 422, 260, None, None, None),
        ('C', 2233, 290, 258, None, None, None),
        ('R', 2239, 137, 288, None, None, None), ('H', 2251, 195, 144, None, None, -30),
        ('C', 2269, 281, 311, None, None, -20),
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
    36: [('S', 2345, 772, 112, None, None, -35, 48), ('S', 2347, 770, 114, None, None, -35, 48),
         ('H', 2304, 345, 215, None, None, None), ('H', 2308, 365, 220, None, None, None),
         ('S', 2348, 766, 110, None, None, None, 48), ('S', 2352, 745, 104, None, None, None, 48),
         ('S', 2358, 701, 100, None, None, None, 50),
        ('R', 2304, 165, 230, None, None, 180), ('H', 2316, 370, 203, None, None, None),
        ('R', 2322, 122, 208, None, None, -80), ('R', 2328, 125, 228, None, None, -70),
        ('K', 2334, 360, 246, None, None, 180, 48), ('G', 2340, 680, 195, None, None, None),
        ('K', 2340, 305, 230, None, None, 170)],
    39: [('H', 2479, 713, 222, None, None, None), ('H', 2485, 697, 233, None, None, -60),
        ('G', 2491, 535, 205, None, None, 180), ('H', 2491, 680, 247, None, None, -60),
        ('S', 2491, 200, 170, None, None, None), ('I', 2497, 100, 145, None, None, None),
                 ('C', 2509, 560, 230, None, None, None, 14), ('C', 2515, 516, 240, None, None, -80, 17),
         ('S', 2515, 313, 153, None, None, None), ('C', 2521, 507, 224, None, None, -80, 16.5),
         ('H', 2515, 476, 234, None, None, 180, 17), ('R', 2510, 505, 190, None, None, 180), ('H', 2510, 510, 238, None, None, 180, 17), ('R', 2515, 498, 190, None, None, None, 10),
         ('R', 2521, 491, 191, None, None, None, 10),
        ('C', 2526, 489, 238, None, None, -70, 17)],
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
    41: [('K', 2584, 550, 175, None, None, 180, 100), ('G', 2590, 272, 223, None, None, None),
         ('K', 2586, 480, 190, None, None, -135, 100), ('K', 2588, 440, 221, None, None, -90, 95),
        ('K', 2596, 418, 194, None, None, 0)],
    42: [('H', 2622, 237, 82, None, None, None), ('H', 2628, 235, 80, None, None, None),
        ('G', 2634, 377, 90, None, None, 180), ('G', 2640, 382, 88, None, None, 180),
        ('H', 2664, 230, 113, None, None, None), ('H', 2688, 293, 170, None, None, None),
        ('H', 2706, 316, 206, None, None, None), ('C', 2712, 293, 239, None, None, None),
        ('Z', 2696, 460, 188, None, None, None)],
}
# Detections a track or stitch() names wrongly in single frames, unnamed again
# (member, first frame, last frame): Hime's sleeve once her face has left the
# frame, a painted portrait in the gallery, eye points on an eyelid or a cheek.
UNNAMED = [('H', 1195, 1196), ('S', 2104, 2108), ('Z', 1329, 1329), ('I', 2193, 2193)]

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
    for member, first, last in UNNAMED:
        pick[first : last + 1, cast.index(member)] = -1
        which[first : last + 1, cast.index(member)] = -1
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
    # On a big face the detector puts the eyes on the upper lids: the irises sit
    # about a tenth of the eye spacing lower (hand-measured on six close-ups).
    spacing = np.linalg.norm(out[:, :, 1, :2] - out[:, :, 2, :2], axis=-1)
    big = (out[:, :, 1, 2] > 0.5) & (out[:, :, 2, 2] > 0.5) & (spacing >= 30)
    out[:, :, 1:3, 1] += np.where(big, 0.1 * spacing, 0)[..., None]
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
