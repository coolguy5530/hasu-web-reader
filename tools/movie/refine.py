"""A last registration pass on a movie song's camera, from the bones Unity posed after planting the feet (M18; Hikari's
tools/hikari/refine.py).

    uv run --no-project --with numpy --with scipy --with opencv-python-headless python -I tools/movie/refine.py --song hanasakeba

Run after fit.py and the HANASAKEBA_MEASURE recording of the same track. Per take it fits one small change of framing
(the image's shift and the lens's log focal length) against the named landmarks, held-back frames left out. It never
edits a body channel.
"""

import argparse
import sys
from pathlib import Path

import numpy as np
from scipy import sparse
from scipy.sparse.linalg import spsolve

sys.path.insert(0, str(Path(__file__).resolve().parent))
from measured import bones, observed, track  # noqa: E402
from song import song  # noqa: E402
from stage import H, W, Stage  # noqa: E402


def solve(points, depth, focal, target, confidence, limit):
    """Robust least squares for translation in the image plane and log focal length."""
    n = len(points)
    jac = np.zeros((*points.shape, 3))
    jac[..., 0, 0] = -focal[:, None, None] / depth
    jac[..., 1, 1] = -jac[..., 0, 0]
    jac[..., 2] = points - [W / 2, H / 2]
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
        delta = spsolve((sparse.block_diag([sparse.coo_matrix(block) for block in A]) + regularizer).tocsc(),
                        b.ravel()).reshape(n, 3)
    return np.clip(delta, -limit, limit)


def refine(s, data, posed):
    st = Stage(s)
    poses, cost = observed(s)
    k = poses[:, :, [1, 2, *range(5, 17)]]
    target = k[..., :2]
    confidence = np.clip((k[..., 2] - 0.4) / 0.5, 0, 1) ** 2
    confidence *= np.maximum(0, 1 - (cost[..., None] / 0.78) ** 2)
    confidence *= np.array([2, 2, 1, 1, 0.4, 0.4, 0.3, 0.3, 0.35, 0.35, 0.3, 0.3, 0.6, 0.6])
    both = np.min(k[:, :, :2, 2], axis=2) > 0.45
    confidence[:, :, :2] += np.where(both, 4.0, 0)[:, :, None]
    confidence[3::6] = 0
    points = posed[:, :, 1:15, :]
    # The whole picture's correction (right, up, log focal) and the members' own move (right, up, forward), each on
    # the camera's axes (HSD3).
    offsets = data[:, -6:]
    cameras = st.eye + np.einsum("tij,tj->ti", st.rot, np.c_[offsets[:, :2], np.zeros(len(offsets))] + offsets[:, 3:])
    depth = np.einsum("tabj,tj->tab", points[..., :3] - cameras[:, None, None, :], st.rot[:, :, 2])
    confidence *= (depth > 0.36) & (posed[:, :, 17, 1:2] > 0.2)
    moved = 0
    for l, r in zip(s.bounds, s.bounds[1:]):
        if confidence[l:r].sum() < 10:
            continue
        limit = np.array([0.145, 0.145, 0.135])
        shift = solve(points[l:r, ..., 3:], np.maximum(0.36, depth[l:r]), st.foc[l:r] * np.exp(offsets[l:r, 2]),
                      target[l:r], confidence[l:r], limit)
        offsets[l:r, :3] += shift
        moved += 1
    if not np.isfinite(data).all():
        raise ValueError("Invalid final pose")
    print("refined", moved, "takes")
    return data


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--song", required=True)
    s = song(parser.parse_args().song)
    raw, data, lengths = track(s)
    if (s.work / "measured-track.bin").read_bytes() != raw:
        raise ValueError("The measured poses belong to a different track. Rerun the Unity measurement.")
    updated = refine(s, data, bones(s))
    temp = s.work / "refined.bin"
    tail = b"" if lengths is None else lengths.astype("<f4").tobytes()
    temp.write_bytes(raw[:4] + updated.astype("<f4").tobytes() + tail)
    temp.replace(s.destination)
    print("wrote", s.destination)
