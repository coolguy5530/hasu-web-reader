"""Where on the set each take's members stand, read by eye from the film (M18): subagents' notes on each take's middle
frame, turned into regions place.py's camera moves keep the measured members in. A take without one keeps the smallest
move onto any floor. Stage left is the members' left facing the audience (-x, the picture's right from the field).
"""

# deck: anywhere on the main deck; panel: the deck's middle in front of the floral panel or staircase (|x| < 7.25);
# left / right: the deck's stage-left (-x) or stage-right (+x) side; runway: the middle runway; end: its round end;
# side: a side runway or its round end; stairs: the staircase; gallery: the landing at its top; left wing / right wing:
# the deck in front of that side's red wing wall and its flower niches (|x| > 7.25).
REGIONS = {
    "hanasakeba": {
        0: "panel", 1: "panel", 2: "right", 3: "panel", 4: "runway", 5: "left", 6: "panel", 7: "right", 8: "deck",
        9: "runway", 10: "panel", 11: "panel", 12: "panel", 14: "right", 15: "left", 16: "left", 17: "right",
        19: "panel", 20: "panel", 21: "deck", 22: "right", 23: "side", 24: "deck", 25: "panel", 26: "deck",
        27: "end", 30: "panel", 31: "panel", 32: "panel", 33: "end", 36: "panel", 37: "panel", 38: "panel",
        39: "panel", 40: "deck", 41: "panel", 45: "deck", 46: "left", 51: "runway", 52: "end", 54: "end",
        55: "deck", 56: "deck", 57: "panel", 58: "panel", 60: "panel", 61: "panel", 62: "panel", 63: "panel",
        64: "deck", 65: "deck", 66: "panel", 68: "panel", 69: "panel", 70: "deck", 71: "deck", 72: "panel",
        73: "panel", 74: "panel", 77: "stairs", 79: "stairs", 80: "stairs", 82: "stairs", 83: "stairs", 84: "stairs",
        85: "right wing", 86: "right wing", 87: "stairs", 88: "right wing", 90: "panel", 91: "panel", 92: "panel",
        93: "panel", 94: "panel", 95: "panel", 96: "right wing", 97: "right wing", 98: "panel", 99: "right",
        101: "panel", 102: "panel", 103: "panel", 104: "left", 105: "right", 106: "panel", 107: "panel", 108: "panel",
        109: "deck",
    },
}


def inside(region, x, z, floor):
    """Whether a mark (stage x, z, the floor's height under it) is in a region."""
    deck = -0.6 <= z <= 6.6 and abs(x) <= 17 and floor == 0
    return {
        "deck": deck,
        "panel": deck and abs(x) <= 7.25,
        "left": deck and x <= 1,
        "right": deck and x >= -1,
        "left wing": deck and x <= -7.25,
        "right wing": deck and x >= 7.25,
        "runway": abs(x) <= 1.55 and 6.6 <= z <= 13.6,
        "end": (x ** 2 + (z - 13.6) ** 2) ** 0.5 <= 2.4,
        "side": abs(abs(x) - 11.6) <= 2.4 and 6.6 <= z <= 13.9,
        "stairs": -6.9 <= z < -0.6 and floor > 0,
        "gallery": -8.1 <= z <= -6.9 and floor > 3,
    }[region]
