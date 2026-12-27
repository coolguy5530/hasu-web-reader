"""The song's camera at every film frame, as Unity draws it (M18), for the offline dance fit.

    python3 tools/movie/camera.py --song hanasakeba

Samples HanaSakebaCamera.cs's takes the way MovieTakes does (wire.py) and keeps the eye above the deck, runway, round
end or stair under it as HanaSakebaPerformance does (FieldStage.FloorUnder plus 0.12 m). Writes Local/<song>-fit/
camera.txt in Hikari's format: song frame, song time, eye x y z, Euler x y z (pitch, yaw, bank) and vertical field of
view, in the stage's space.
"""

import argparse
import math
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import wire  # noqa: E402
from song import movie_seconds, song  # noqa: E402

DECK = 1.26
CLEARANCE = 0.12
SONG_START = 650.820


def floor_under(x, z, steps=True):
    """FieldStage.FloorUnder: StageScenery's decks, runways, round ends, their access steps and the stair treads, else
    the field. Without steps: only where the members dance (place.py), not the runway ends' steps down to the field."""
    top = -DECK
    if abs(x) <= 17 and -0.6 <= z <= 6.6:
        top = 0
    for rx, end in ((0, 13.6), (-11.6, 11.5), (11.6, 11.5)):
        if abs(x - rx) <= 1.55 and 6.6 <= z <= end:
            top = 0
        if math.hypot(x - rx, z - end) <= 2.4:
            top = 0
        # Seven access steps either side of the round end, down to the field (StageScenery.Runway).
        for side in ((-1, 1) if steps else ()):
            for i in range(7):
                if abs(x - (rx + side * (2.38 + i * 0.32))) <= 0.16 and abs(z - end) <= 0.85:
                    top = max(top, (7 - i) * 0.18 - DECK)
    for i in range(18):
        z0 = -0.6 - i * 0.35
        if z0 - 0.35 <= z <= z0 and abs(x) <= (14 - 4 * i / 18) / 2:
            top = max(top, (i + 1) * 0.18)
    if -8.1 <= z <= -6.9 and abs(x) <= 5:
        top = max(top, 3.24)
    return top


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--song", required=True)
    s = song(parser.parse_args().song)
    takes = wire.takes()
    s.work.mkdir(parents=True, exist_ok=True)
    rows = []
    for i in range(s.frames):
        t = movie_seconds(s.first + i)
        x, y, z, yaw, pitch, rng, lens, bank = wire.sample(takes, t)
        rot = wire.rotation(pitch, yaw, bank)
        eye = np.array([x, y, z]) + rot @ np.array([0, 0, -rng])
        eye[1] = max(eye[1], floor_under(eye[0], eye[2]) + CLEARANCE)
        rows.append((i, t - SONG_START, *eye, pitch % 360, yaw % 360, bank % 360, lens))
    np.savetxt(s.work / "camera.txt", np.array(rows), fmt="%.6f")
    print("wrote", s.work / "camera.txt", len(rows))


if __name__ == "__main__":
    main()
