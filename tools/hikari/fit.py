"""Fit humanoid muscles and stage positions to visible 2D landmarks.
All losses are local to a shot. Only the resulting motion is needed in play mode.
"""

import torch as th
from torch.nn.functional import silu
import numpy as np
import time

from blocking import N, cast, root, eye, rot, active, bounds, ratio, foc, observe
from gestures import setup
from paths import work, destination
from scipy.ndimage import gaussian_filter1d

th.set_num_threads(4)


def T(x):
    return th.as_tensor(x, dtype=th.float32)


def net(k):
    weights = [T(x) for x in np.load(work / (k + ".npz")).values()]

    def evaluate(x):
        for i in range(0, 6, 2):
            x = th.nn.functional.linear(x, *weights[i : i + 2])
            if i < 4:
                x = silu(x)
        return x.reshape(-1, 3, 3) / 6 if k != "head" else x.reshape(-1, 4, 3) / 6

    return evaluate


armnet, legnet, headnet = map(net, ("arm", "leg", "head"))
mirror = T([1, -1, -1])


def skeleton(x):
    left, right, ll, rl, sp, hd = x.split([4, 4, 4, 4, 3, 3], 1)
    con = lambda a, b: th.cat((a, b), 1)
    unit = T([-1, 1, 1])
    la = armnet(con(left, sp))
    ra = armnet(con(right, sp * mirror)) * unit
    l = legnet(con(ll, sp))
    r = legnet(con(rl, sp * mirror)) * unit
    head = headnet(con(sp, hd))
    center = head[:, 2:].mean(1)
    nose = center + T([0, -0.031, 0])
    return th.stack(
        [
            nose,
            head[:, 2],
            head[:, 3],
            la[:, 0],
            ra[:, 0],
            la[:, 1],
            ra[:, 1],
            la[:, 2],
            ra[:, 2],
            l[:, 0],
            r[:, 0],
            l[:, 1],
            r[:, 1],
            l[:, 2],
            r[:, 2],
        ],
        1,
    )


def moving(x, yaw):
    c, s = th.cos(yaw), th.sin(yaw)
    return th.stack([c * x[..., 0] + s * x[..., 2], x[..., 1], c * x[..., 2] - s * x[..., 0]], -1)


motion = setup(N)
observed, cost = observe()
o = observed[:, :, [0, 1, 2, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]]
conf = np.clip((o[:, :, :, 2] - 0.26) / 0.58, 0, 1) ** 2
conf *= (o[:, :, :, 0] > 4) & (o[:, :, :, 0] < 764) & (o[:, :, :, 1] > 4) & (o[:, :, :, 1] < 428)
conf *= np.maximum(0, 1 - (cost / 0.95) ** 2)[:, :, None]
conf *= np.array([0.53, 0.35, 0.35, 0.86, 0.86, 1, 1, 1.38, 1.38, 0.44, 0.44, 0.81, 0.81, 0.91, 0.91])
# Avoid fitting remembered gestures to an unrelated singer at the edge of the picture.
front = [
    ("K", 133, 189),
    ("S", 398, 439),
    ("R", 439, 473),
    ("C", 473, 505),
    ("I", 505, 533),
    ("R", 571, 615),
    ("S", 751, 795),
    ("KSR", 885, 1067),
    ("H", 1067, 1150),
    ("ZS", 1238, 1328),
    ("I", 1457, 1496),
    ("C", 1496, 1537),
    ("KSR", 1742, 1802),
    ("KSR", 2111, 2173),
    ("K", 2584, 2622),
]
strong = np.zeros_like(active)
for names, l, r in front:
    for m in names:
        strong[l:r, cast.index(m)] = 1
conf *= 1 + 0.8 * strong[:, :, None]
N2 = N * 8
J = T(o[:, :, :, :2]).reshape(-1, 15, 2)
weight = T(conf).reshape(-1, 15)
init = T(motion).reshape(-1, 22)
X = T(root[:, :, :2]).reshape(-1, 2)
Y = T(np.deg2rad(root[:, :, 2])).reshape(-1, 1)
R = T(np.repeat(rot, 8, axis=0))
E = T(np.repeat(eye, 8, axis=0))[:, None, :]
F = T(np.repeat(foc, 8))[:, None, None]
scale = T(np.tile(ratio, N))[:, None, None]
step = th.ones((N - 1, 1, 1))
step[np.array(bounds[1:-1]) - 1] = 0
second = step[1:] * step[:-1]


def forward(V):
    arms = init + V[:, :22]
    z = skeleton(arms)
    h = 0.079 - z[:, 13:, 1].min(1).values
    xyz = X + V[:, 22:24]
    P = th.stack([xyz[:, 0], h * scale[:, 0, 0], xyz[:, 1]], 1)
    joints = moving(z * scale, Y + V[:, 24:25]) + P[:, None, :]
    local = (joints - E).bmm(R)
    uv = T([384, 216]) + local[:, :, :2] * T([1, -1]) * F / local[:, :, 2:3].clamp_min(0.37)
    return uv, arms, joints, local


def frame_solos(pos, muscles):
    """Keep the performers inside the close shots with the fitted camera unchanged.

    Some detected torso boxes include only shoulders. In the low-angle handoff the
    unconstrained depth brings the face above the top of the picture. Spread the
    arc out in depth, preserving each singer's horizontal crossing and gesture.
    """
    for name, radius in zip("IZGHC", [2.21, 2.3, 1.83, 1.76, 1.58]):
        j = cast.index(name)
        p = pos[2173:2281, j, :2]
        distance = np.linalg.norm(p, axis=1, keepdims=True)
        p *= (radius + 0.25 * (distance - np.median(distance))) / distance
    # As each singer leans into the phrase, keep the flexion in both legs.
    for name, center in zip("GHC", [2220, 2244, 2269]):
        j = cast.index(name)
        t = np.arange(2173, 2281) - center
        knee = 0.42 * np.exp(-0.5 * (t / 16) ** 2)
        for leg in (8, 12):
            muscles[2173:2281, j, leg] -= 0.71 * knee
            muscles[2173:2281, j, leg + 3] -= knee
    # Keep the soloists clear of the camera during the orbit and the two
    # close shots. The single-view depth fit is weakest at these cuts.
    for name, lo, hi, factor in [
        ("K", 1742, 1802, 0.68),
        ("I", 1457, 1496, 0.78),
        ("K", 2584, 2622, 0.86),
        ("R", 1067, 1150, 0.66),
    ]:
        j = cast.index(name)
        pos[lo:hi, j, :2] *= factor


start = time.time()
V = th.zeros((N2, 25), requires_grad=True)
optim = th.optim.Adam([V], lr=0.035)
reg = T(
    [
        0.27,
        0.24,
        0.32,
        0.36,
        0.42,
        0.34,
        0.37,
        0.54,
        0.20,
        0.19,
        0.10,
        0.23,
        0.20,
        0.19,
        0.10,
        0.23,
        0.16,
        0.14,
        0.18,
        0.26,
        0.3,
        0.37,
        0.33,
        0.41,
        0.42,
    ]
)
low = T(
    [-1, -0.36, -0.94, -0.82] * 2 + [0.19, -0.08, -0.48, 0.05] * 2 + [-0.47, -0.4, -0.4, -0.6, -0.55, -0.65]
)
high = T([1, 0.63, 0.94, 1] * 2 + [0.86, 0.58, 0.53, 1] * 2 + [0.47, 0.4, 0.4, 0.6, 0.55, 0.65])
with th.no_grad():
    uv0, _, _, local = forward(V)
    pix = (F / local[:, 0:1, 2:].clamp_min(0.5) * scale).clamp(55, 970)
    rel = (J - uv0) / pix
    weight = weight / (1 + (rel.norm(dim=-1) / 0.60) ** 4)
    weight[local[:, :, 2] < 0.38] = 0
print("tracked", int((weight.max(1).values > 0.11).sum()), "joints", int((weight > 0.15).sum()), flush=True)
for iteration in range(99):
    if iteration in [43, 73, 88]:
        optim.param_groups[0]["lr"] *= 0.43
    uv, arms, body, lc = forward(V)
    err = (uv - J) / pix
    # Smooth robust reprojection penalty in meters at the subject, damp
    # jitter and penalize acceleration across adjacent frames of this shot.
    fit = (((1 + (err / 0.125) ** 2).sqrt() - 1).sum(2) * weight).sum()
    dev = (V / reg).square().sum() * 0.128
    traj = th.cat((V[:, :22] * 1.8, V[:, 22:] * 2.75), 1).reshape(N, 8, -1)
    d = traj.diff(dim=0)
    smooth = (d.square() * step).sum() * 1.51 + (d.diff(dim=0).square() * second).sum() * 3.8
    slip = body[:, 13:, :].reshape(N, 8, -1).diff(dim=0)
    # Limit the distance the ankles can slide in one frame.
    contact = (slip.square() * step).sum() * 95
    limit = (((arms - high).relu() + (low - arms).relu()).square().sum()) * 68
    # Push nearby hips apart without disturbing the rings or moving anyone off the platform.
    center = (X + V[:, 22:24]).reshape(N, 8, 2)
    dist = th.cdist(center, center)
    show = T(active)
    hit = ((0.52 - dist).relu().square() * show[:, :, None] * show[:, None, :]).sum() * 42
    loss = fit + dev + smooth + contact + limit + hit
    optim.zero_grad()
    loss.backward()
    optim.step()
    if iteration % 20 == 0:
        print(iteration, round(time.time() - start, 2), int(fit.item()), int(smooth.item()), flush=True)
with th.no_grad():
    data = V.numpy().reshape(N, 8, 25)
    for a, b in zip(bounds, bounds[1:]):
        data[a:b] = gaussian_filter1d(data[a:b], 1.54, axis=0, mode="nearest")
    muscles = np.clip(motion + data[:, :, :22], low.numpy(), high.numpy())
    pos = root.copy()
    pos[:, :, :2] += data[:, :, 22:24]
    pos[:, :, 2] += np.rad2deg(data[:, :, 24])
    frame_solos(pos, muscles)
    muscles = np.clip(muscles, low.numpy(), high.numpy())
    out = np.concatenate((pos, muscles, active[:, :, None]), -1).astype("<f4")
    print(
        out.shape,
        "finite",
        np.isfinite(out).all(),
        "peak radius",
        np.linalg.norm(pos[:, :, :2], axis=2).max(),
    )
    assert np.isfinite(out).all()
    temp = work / "fitted.bin"
    temp.write_bytes(b"HSD1" + out.tobytes())
    temp.replace(destination)
