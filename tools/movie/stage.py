"""The camera and the cast's sizes in the stage's space, for a movie song's dance fit (M18; the top of Hikari's
tools/hikari/blocking.py).

Reads Local/<song>-fit/camera.txt (camera.py) and Local/<song>-fit/spans.txt, which CampusHanaSakebaTest.MemberSpans
writes from the game's avatars with HANASAKEBA_SPANS=1: per outfit in the cast's order, humanScale, eye to ankle in the
rest pose, eye to hip, shoulder to hip, the eyes' spacing and the ankle's height standing. Both stay local. Images are 768 by 432, as the detections.
"""

import numpy as np
from scipy.spatial.transform import Rotation

W, H = 768, 432
# Eye height above the deck at humanScale 1 when standing, as Hikari's blocking (1.33 for Kaho at 0.87438 there).
EYE = 1.33 / 0.87438


class Stage:
    def __init__(self, s):
        self.s = s
        cam = np.loadtxt(s.work / "camera.txt")[: s.frames]
        assert len(cam) == s.frames, "rerun camera.py"
        self.cam = cam
        self.eye = cam[:, 2:5].copy()
        self.pitch, self.yaw = cam[:, 5], cam[:, 6]
        self.rot = Rotation.from_euler("YXZ", cam[:, [6, 5, 7]], degrees=True).as_matrix()
        self.foc = H / 2 / np.tan(np.deg2rad(cam[:, 8]) * 0.5)
        spans = np.loadtxt(s.work / "spans.txt", usecols=(1, 2, 3, 4, 5, 6))
        assert len(spans) == len(s.cast), "rerun MemberSpans with HANASAKEBA_SPANS=1"
        self.scale = spans[:, 0]
        # Eye to ankle, eye to hip, shoulder to hip (m), as Hikari's place.SPANS.
        self.spans = spans[:, 1:4]
        self.eyes = spans[:, 4]
        # The ankle's height over the ground standing, as MovieDance plants it.
        self.sole = spans[:, 5]

    def eye_height(self, j):
        return EYE * self.scale[j]

    def project(self, points, lo=0):
        """Image points (frames, k, 2) and depths along the camera axis of stage points (frames, k, 3) seen from
        song frames lo, lo + 1, ..."""
        f = slice(lo, lo + len(points))
        p = np.einsum("tkc,tcd->tkd", points - self.eye[f, None, :], self.rot[f])
        z = p[:, :, 2:3]
        return p[:, :, :2] * np.array([1, -1]) * self.foc[f, None, None] / np.maximum(z, 1e-3) + (W / 2, H / 2), z[..., 0]

    def looking_down(self, lo, hi, steep=55):
        """Whether a take looks down on the dancers, where a shoulder line says nothing about facing."""
        return np.median(self.pitch[lo:hi] % 360) > steep and np.median(self.pitch[lo:hi] % 360) < 180
