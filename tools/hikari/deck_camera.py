"""Camera from the deck rim as the film shows it, for HikariCamera's keys.

python tools/hikari/deck_camera.py LEFT RIGHT BACK FRONT [LENS]
The rim's left and right x and its back and front y at the centre line, in a
768 by 432 frame; LENS is the vertical field of view in degrees (default 35).
Prints the eye's distance, elevation and height over the deck's centre and the
matching orbit (target height, range, pitch) and lateral offset. The deck is a
disc of radius 4.4991 m (HikariField); a small elevation is assumed.
"""
import math
import sys

RADIUS = 4.4991


def solve(left, right, back, front, lens=35.0):
    foc = 216 / math.tan(math.radians(lens) / 2)
    width, depth = right - left, front - back
    distance = foc * 2 * RADIUS / width
    elevation = math.asin(depth / width)
    height = distance * math.sin(elevation)
    centre = ((left + right) / 2, (back + front) / 2)
    pitch = math.degrees(elevation) - math.degrees(math.atan((centre[1] - 216) / foc))
    offset = (384 - centre[0]) / foc * distance
    across = distance * math.cos(elevation)
    rng = across / math.cos(math.radians(pitch))
    aim = height - rng * math.sin(math.radians(pitch))
    return dict(distance=distance, elevation=math.degrees(elevation), height=height,
                pitch=pitch, range=rng, target=aim, offset=offset)


if __name__ == "__main__":
    for key, value in solve(*map(float, sys.argv[1:])).items():
        print(f"{key}: {value:.3f}")
