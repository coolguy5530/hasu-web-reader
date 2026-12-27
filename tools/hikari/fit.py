"""Fit humanoid muscles and stage positions to visible 2D landmarks.
All losses are local to a shot. Only the resulting motion is needed in play mode.
"""

import torch as th
from torch.nn.functional import silu
import numpy as np
import time

from blocking import N, root, eye, rot, active, bounds, ratio, foc
import registration
from registration import subjects, camera_basis, contacts, dolly
from gestures import setup
import windmill
from labels import COMPLETE
import place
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

    def con(a, b):
        return th.cat((a, b), 1)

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
# Marks and facing from the named detections; the shift moves each shot's
# camera along its axis so the formation keeps its place on the deck.
pick, _, shift = place.apply(root, active)
advance = dolly() + shift
observed, cost, focus, targets = subjects()
o = observed[:, :, [0, 1, 2, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]]
conf = np.clip((o[:, :, :, 2] - 0.26) / 0.58, 0, 1) ** 2
conf *= (o[:, :, :, 0] > 4) & (o[:, :, :, 0] < 764) & (o[:, :, :, 1] > 4) & (o[:, :, :, 1] < 428)
conf *= np.maximum(0, 1 - (cost / 0.95) ** 2)[:, :, None]
conf *= np.array([0.53, 0.35, 0.35, 0.86, 0.86, 1, 1, 1.38, 1.38, 0.44, 0.44, 0.81, 0.81, 0.91, 0.91])
# Favor the subjects of each shot over people at the edges.
conf *= 1 + 1.5 * focus[:, :, None]
N2 = N * 8
J = T(o[:, :, :, :2]).reshape(-1, 15, 2)
weight = T(conf).reshape(-1, 15)
init = T(motion).reshape(-1, 22)
X = T(root[:, :, :2]).reshape(-1, 2)
Y = T(np.deg2rad(root[:, :, 2])).reshape(-1, 1)
R = T(np.repeat(rot, 8, axis=0))
# The eye before its 0.12 m floor: HikariDance applies the floor after the
# fit's camera shift, so the fit does too.
E = T(np.repeat(eye + advance[:, None] * rot[:, :, 2], 8, axis=0))[:, None, :]
F = T(np.repeat(foc, 8))[:, None, None]
scale = T(np.tile(ratio, N))[:, None, None]
# The calibration's head is Kaho's, scaled by height; the others' eyes sit a
# little lower on their own heads in Unity (median over the rendered frames).
head = th.zeros((N * 8, 15, 3))
head[:, :3, 1] = T(np.tile([0, -0.006, -0.002, -0.010, -0.011, -0.026, -0.017, -0.009], N))[:, None]
step = th.ones((N - 1, 1, 1))
step[np.array(bounds[1:-1]) - 1] = 0
second = step[1:] * step[:-1]


# Dancers keep a consistent place within a formation. The stage directions
# in root include deliberate travel. The fit can adjust each mark once per
# shot, with a small allowance for weight transfer. Camera controls are
# shared by everyone in a frame.
shot, count, left, mix = camera_basis()
blend = T(mix[:, None])
# Where the film doesn't show a member the shot names elsewhere, nothing holds
# her to the formation's guess: she may step aside (up to 0.5 m more, eased in
# and out) to keep clear of the others rather than move her whole shot. The
# curated shots (the huddle, the ring, the far line) keep their marks.
seen = (conf > 0.1).any(-1)
unseen = np.zeros((N, 8))
for i, (a, b) in enumerate(zip(bounds, bounds[1:])):
    if i not in COMPLETE:
        unseen[a:b] = gaussian_filter1d((~seen[a:b] & seen[a:b].any(0)).astype(float), 4.0, axis=0, mode="nearest")
slack = T(0.15 + 0.5 * unseen).reshape(-1, 1)
mark = th.zeros((len(bounds) - 1, 8, 2), requires_grad=True)
camera = th.zeros((count, 3), requires_grad=True)
# Quarter-second samples of the principal subjects. Thin out their
# landmarks for an independent reprojection check.
guide = T(targets.reshape(N2, 2))
leading = T(focus.reshape(N2))
heldout = th.arange(N2) // 8 % 6 == 3
weight[heldout] = 0
leading[heldout] = 0
# Restrict the camera adjustment where the horizon or rostrum gives
# unambiguous motion, especially the orbit at 1:44. Shots 6, 14, 28 and 32
# dolly back under the deck, where the 0.12 m floor holds the eye, so their
# shift needs the wider range.
freedom = T(
    np.repeat(
        np.array(
            [
                (
                    [0.02, 0.02, 0.02]
                    if s == 41  # the film's camera is locked here; Kaho walks up to it
                    else [0.16, 0.3, 0.13]
                    if s in (0, 1, 27, 30, 37, 38, 39, 40, 42)
                    else (
                        [0.69, 0.63, 0.68]
                        if s in (2, 6, 8, 9, 10, 11, 13, 14, 16, 18, 19, 20, 21, 22, 23, 24, 25, 26, 28, 29, 32, 34, 36)
                        else [0.35, 0.42, 0.29]
                    )
                )
                for s in range(len(bounds) - 1)
            ]
        ),
        np.diff(bounds),
        axis=0,
    )
)


def camera_offset():
    values = camera[left] * (1 - blend) + camera[left + 1] * blend
    return freedom * th.tanh(values)


def placement(V):
    return X + mark[shot].reshape(-1, 2) + slack * th.tanh(V[:, 22:24])


def forward(V):
    arms = init + V[:, :22]
    z = skeleton(arms)
    h = 0.079 - z[:, 13:, 1].min(1).values
    xyz = placement(V)
    P = th.stack([xyz[:, 0], h * scale[:, 0, 0], xyz[:, 1]], 1)
    joints = moving(z * scale, Y + V[:, 24:25]) + P[:, None, :] + head
    adjust = camera_offset().repeat_interleave(8, dim=0)[:, None, :]
    lens = E + adjust[:, :, :2].bmm(R[:, :, :2].transpose(1, 2))
    lens = th.cat([lens[..., :1], lens[..., 1:2].clamp_min(0.12), lens[..., 2:]], -1)
    local = (joints - lens).bmm(R)
    uv = T([384, 216]) + local[:, :, :2] * T([1, -1]) * F * th.exp(adjust[:, :, 2:]) / local[:, :, 2:3].clamp_min(0.37)
    return uv, arms, joints, local


start = time.time()
V = th.zeros((N2, 25), requires_grad=True)
optim = th.optim.Adam(
    [{"params": [V]}, {"params": [mark], "lr": 0.028}, {"params": [camera], "lr": 0.05}], lr=0.035
)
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
        0.85,
        0.85,
        0.29,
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
    # Detections far from the first guess are likely someone else; a hand mark is not.
    robust = weight / (1 + (rel.norm(dim=-1) / (0.57 + 1.05 * leading[:, None])) ** 4)
    weight = th.where(T(registration.HAND.reshape(-1, 1)) > 0, weight, robust)
    weight[local[:, :, 2] < 0.38] = 0
print("tracked", int((weight.max(1).values > 0.11).sum()), "joints", int((weight > 0.15).sum()), flush=True)
for iteration in range(175):
    if iteration in [75, 125, 158]:
        for group in optim.param_groups:
            group["lr"] *= 0.4
    uv, arms, body, _ = forward(V)
    err = (uv - J) / (pix * 0.82)
    face = uv[:, 1:3].mean(1)
    location = (((1 + ((face - guide) / 13).square()).sqrt() - 1).sum(-1) * leading).sum() * 5
    adjust = camera_offset()
    velocity = adjust.diff(dim=0)
    accel = velocity.diff(dim=0)
    control = (
        camera.square().sum() * 0.74
        + (velocity.square() * step[:, 0]).sum() * 48
        + (accel.square() * second[:, 0]).sum() * 365
    )
    # A change in lens should explain the apparent size of close-ups.
    observedSpan = J[:, 3:5, 1].mean(1) - J[:, 1:3, 1].mean(1)
    predictedSpan = uv[:, 3:5, 1].mean(1) - face[:, 1]
    trust = weight[:, 1:5].min(1).values * (observedSpan > 22) * leading
    size = (th.log(predictedSpan.clamp_min(8) / observedSpan.clamp_min(8)).square() * trust).sum() * 17
    # Paired eyes provide a useful second scale cue in head-and-shoulders
    # shots, where the shoulders can be outside the image.
    span = (J[:, 1] - J[:, 2]).norm(dim=1)
    face_weight = leading * weight[:, 1:3].min(1).values * (span > 20)
    actual = (uv[:, 1] - uv[:, 2]).norm(dim=1)
    size += (th.log(actual.clamp_min(8) / span.clamp_min(8)).square() * face_weight).sum() * 10
    # Smooth robust reprojection penalty in meters at the subject, damp
    # jitter and penalize acceleration across adjacent frames of this shot.
    fit = (((1 + (err / 0.125) ** 2).sqrt() - 1).sum(2) * weight).sum()
    dev = (V / reg).square().sum() * 0.085 + mark.square().sum() * 13
    traj = th.cat((V[:, :22] * 1.8, V[:, 22:] * 2.75), 1).reshape(N, 8, -1)
    d = traj.diff(dim=0)
    smooth = (d.square() * step).sum() * 1.51 + (d.diff(dim=0).square() * second).sum() * 3.8
    slip = body[:, 13:, :].reshape(N, 8, -1).diff(dim=0)
    # Limit the distance the ankles can slide in one frame.
    contact = (slip.square() * step).sum() * 125
    limit = (((arms - high).relu() + (low - arms).relu()).square().sum()) * 68
    # Push nearby hips apart without disturbing the rings or moving anyone off the platform.
    center = placement(V).reshape(N, 8, 2)
    dist = th.cdist(center, center)
    show = T(active)
    hit = ((0.52 - dist).relu().square() * show[:, :, None] * show[:, None, :]).sum() * 42
    edge = ((center.norm(dim=2) - 3.85).relu().square() * show).sum() * 150
    loss = fit + dev + smooth + contact + limit + hit + edge + control + location + size
    optim.zero_grad()
    loss.backward()
    optim.step()
    if iteration % 20 == 0:
        print(iteration, round(time.time() - start, 2), int(fit.item()), int(smooth.item()), flush=True)
with th.no_grad():
    # Projected joints before smoothing, for a quick look without Unity.
    np.save(work / "preview.npy", forward(V)[0].numpy().reshape(N, 8, 15, 2))
    data = V.numpy().reshape(N, 8, 25)
    for a, b in zip(bounds, bounds[1:]):
        data[a:b] = gaussian_filter1d(data[a:b], 0.8, axis=0, mode="nearest")
    muscles = np.clip(motion + data[:, :, :22], low.numpy(), high.numpy())
    pos = root.copy()
    pos[:, :, :2] = placement(V).numpy().reshape(N, 8, 2)
    pos[:, :, 2] += np.rad2deg(data[:, :, 24])
    adjust = camera_offset().numpy()
    for l, r in zip(bounds, bounds[1:]):
        adjust[l:r] = gaussian_filter1d(adjust[l:r], 1.0, axis=0, mode="nearest")
    adjust = np.c_[adjust, advance]
    feet = contacts(pos, muscles)
    # Off the picture's people: hide her where the film shows nobody.
    uv, _, _, local = forward(V)
    face = uv[:, 1:3].mean(1).numpy().reshape(N, 8, 2)
    hide = place.absent(face, local[:, 1:3, 2].mean(1).numpy().reshape(N, 8), pick)
    print("hidden member-frames", int((hide & (active > 0)).sum()))
    body = np.concatenate((pos, muscles, (active * ~hide)[:, :, None], feet), -1)
    out = np.concatenate([body.reshape(N, -1), adjust], axis=1).astype("<f4")
    windmill.apply(out)
    if not np.isfinite(out).all():
        raise ValueError("Non-finite fit")
    print("camera range", adjust.min(0), adjust.max(0))
    print("peak radius", np.linalg.norm(pos[:, :, :2], axis=2).max())
    temp = work / "fitted.bin"
    temp.write_bytes(b"HSD2" + out.tobytes())
    temp.replace(destination)
