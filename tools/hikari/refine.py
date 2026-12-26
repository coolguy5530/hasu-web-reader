"""A final registration pass on the posed Unity bones, after foot placement.

Run once after the fit and the HIKARI_MEASURE play-mode check. Fit one small
change in framing for the whole image. This pass never edits a body channel.
"""

import numpy as np
from scipy import sparse
from scipy.sparse.linalg import spsolve

from blocking import N, bounds, rot, eye, foc
from paths import destination, work
from registration import subjects
from windmill import SHOT


def solve(points, depth, focal, target, confidence, limit):
    """Robust least squares for translation in the image plane and log focal length."""
    n = len(points)
    # Derivatives of screen-space x/y with respect to camera x/y and zoom.
    jac = np.zeros((*points.shape, 3))
    jac[..., 0, 0] = -focal[:, None, None] / depth
    jac[..., 1, 1] = -jac[..., 0, 0]
    jac[..., 2] = points - [384, 216]
    y = (target - points).reshape(n, -1, 2)
    jac = jac.reshape(n, -1, 2, 3)
    weight = confidence.reshape(n, -1)
    # Penalize drift, speed and acceleration at the source frame rate.
    unit = sparse.eye(n, format="csr")
    d = unit[1:] - unit[:-1]
    dd = d[1:] - d[:-1]
    regularizer = sparse.kron(unit + 48 * (d.T @ d) + 850 * (dd.T @ dd), np.diag((9 / limit) ** 2))
    delta = np.zeros((n, 3))
    for _ in range(5):
        diff = (jac @ delta[:, None, :, None])[..., 0] - y
        conf = weight / np.sqrt(1 + np.sum(diff**2, axis=-1) / 225)
        A = np.einsum("ntij,ntik,nt->njk", jac, jac, conf)
        b = np.einsum("ntij,nti,nt->nj", jac, y, conf)
        delta = spsolve(
            (sparse.block_diag([sparse.coo_matrix(block) for block in A]) + regularizer).tocsc(), b.ravel()
        ).reshape(n, 3)
    return np.clip(delta, -limit, limit)


def refine(data, bones):
    observed, cost, focus, guides = subjects()
    k = observed[:, :, [1, 2, *range(5, 17)]]
    target = k[..., :2].copy()
    confidence = np.clip((k[..., 2] - 0.4) / 0.5, 0, 1) ** 2
    confidence *= np.maximum(0, 1 - (cost[..., None] / 0.78) ** 2)
    confidence *= np.array([2, 2, 1, 1, 0.4, 0.4, 0.3, 0.3, 0.35, 0.35, 0.3, 0.3, 0.6, 0.6])
    # Use the guides for the eye center when only the profile is visible.
    both = np.min(k[:, :, :2, 2], axis=2) > 0.45
    target[:, :, :2] = np.where(
        ((focus > 0) & ~both)[:, :, None, None], guides[:, :, None, :], target[:, :, :2]
    )
    confidence[:, :, :2] += np.where(both, 4.0, 2.0)[:, :, None] * focus[:, :, None]
    confidence[3::6] = 0
    points = bones[:, :, 1:15, :]
    # The previous correction moves the camera on its own axes. Only
    # forward travel changes depth, except where the eye hit the floor.
    offsets = data[:, -4:]
    cameras = eye + np.einsum("tij,tj->ti", rot, offsets[:, [0, 1, 3]])
    cameras[:, 1] = np.maximum(cameras[:, 1], 0.12)
    depth = np.einsum("tabj,tj->tab", points[..., :3] - cameras[:, None, None, :], rot[:, :, 2])
    confidence *= (depth > 0.36) & (bones[:, :, 17, 1:2] > 0.2)
    for i, (l, r) in enumerate(zip(bounds, bounds[1:])):
        if l == SHOT.start or confidence[l:r].sum() < 10:
            continue
        limit = np.array([0.145, 0.145, 0.135]) if focus[l:r].any() else np.array([0.115, 0.115, 0.045])
        shift = solve(
            points[l:r, ..., 3:],
            np.maximum(0.36, depth[l:r]),
            foc[l:r] * np.exp(offsets[l:r, 2]),
            target[l:r],
            confidence[l:r],
            limit,
        )
        offsets[l:r, :3] += shift
    if not np.isfinite(data).all():
        raise ValueError("Invalid final pose")
    return data


if __name__ == "__main__":
    raw = destination.read_bytes()
    if raw[:4] != b"HSD2":
        raise ValueError("Run the joint fit first")
    if (work / "measured-track.bin").read_bytes() != raw:
        raise ValueError("The measured poses belong to a different track. Rerun the Unity measurement.")
    track = np.frombuffer(raw[4:], "<f4").reshape(N, 276).copy()
    bones = np.fromfile(work / "bones.bin", "<f4").reshape(N, 8, 18, 5)
    updated = refine(track, bones)
    temp = work / "refined.bin"
    temp.write_bytes(b"HSD2" + updated.tobytes())
    temp.replace(destination)
