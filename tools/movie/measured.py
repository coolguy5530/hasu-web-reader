"""What refine.py and check_alignment.py share (M18): the named landmarks they score against, and Unity's recording.

CampusHanaSakebaTest.Dance with HANASAKEBA_DANCE=1 HANASAKEBA_MEASURE=1 writes Local/<song>-fit/bones.bin: per song
frame, member and bone (head, eyes, upper arms, lower arms, hands, upper legs, lower legs, feet, toes, hips) the
stage-space position and the image point at 768 by 432, as the real rigs stood after planting the feet; and
measured-track.bin, the track it played.
"""

import numpy as np

from names import keypoints

BONES = 18


def bones(s):
    return np.fromfile(s.work / "bones.bin", "<f4").reshape(s.frames, len(s.cast), BONES, 5)


def track(s):
    """The track's bytes and its frames (frames, values)."""
    return read_track(s, s.destination)


def read_track(s, path):
    """A track file's bytes and frames; an HSD3 track from before 2026-12-27 ends in each member's five film limb
    lengths, which are dropped."""
    raw = path.read_bytes()
    if raw[:4] not in (b"HSD2", b"HSD3"):
        raise ValueError("Run fit.py first")
    values = np.frombuffer(raw[4:], "<f4")
    if raw[:4] == b"HSD3" and values.size % s.frames:
        values = values[: -len(s.cast) * 5]
    return raw, values.reshape(s.frames, -1).copy()


def observed(s):
    """Named keypoints (frames, members, 17, 3) at 768 by 432 and a cost per frame and member (0.2 named)."""
    pick = np.load(s.work / "place.npz")["pick"]
    return keypoints(s, pick), np.where(pick >= 0, 0.2, 10.0)
