"""Fit a movie song's cast, muscles and marks, to the named landmarks through its camera (M18; Hikari's
tools/hikari/fit.py).

    uv run --no-project --with torch --with numpy --with scipy --with opencv-python-headless python -I tools/movie/fit.py --song hanasakeba

Starts from place.py's marks, facings and camera moves and gestures.py's resting motion. All losses are local to a
take; every sixth frame's landmarks are held back for check_alignment.py. Each member stands on the floor under her
mark (deck, runway, stairs or gallery). Writes Local/<song>-dance.bin (HSD2: per frame and member x, z, yaw, 22
muscles, shown, both feet's x, z, lift and yaw; then the camera's right, up, log focal and forward shifts in its own
space) and Local/<song>-fit/preview.npy, the projected joints.
"""

import argparse
import sys
import time
from pathlib import Path

import numpy as np
import torch as th
from scipy.ndimage import gaussian_filter1d
from torch.nn.functional import silu

sys.path.insert(0, str(Path(__file__).resolve().parent))
from camera import floor_under  # noqa: E402
from gestures import setup  # noqa: E402
from names import keypoints  # noqa: E402
from registration import camera_basis, contacts  # noqa: E402
from song import song  # noqa: E402
from stage import H, W, Stage  # noqa: E402

th.set_num_threads(4)


def T(x):
    return th.as_tensor(np.asarray(x), dtype=th.float32)


def nets(work):
    def net(k):
        weights = [T(x) for x in np.load(work / (k + ".npz")).values()]

        def evaluate(x):
            for i in range(0, 6, 2):
                x = th.nn.functional.linear(x, *weights[i : i + 2])
                if i < 4:
                    x = silu(x)
            return x.reshape(-1, 3, 3) / 6 if k != "head" else x.reshape(-1, 4, 3) / 6

        return evaluate

    return map(net, ("arm", "leg", "head"))


def skeleton(x, armnet, legnet, headnet):
    """The 15 fitted joints (nose, eyes, shoulders, elbows, wrists, hips, knees, ankles) relative to the hips."""
    mirror = T([1, -1, -1])
    unit = T([-1, 1, 1])
    left, right, ll, rl, sp, hd = x.split([4, 4, 4, 4, 3, 3], 1)
    con = lambda a, b: th.cat((a, b), 1)
    la = armnet(con(left, sp))
    ra = armnet(con(right, sp * mirror)) * unit
    l = legnet(con(ll, sp))
    r = legnet(con(rl, sp * mirror)) * unit
    head = headnet(con(sp, hd))
    nose = head[:, 2:].mean(1) + T([0, -0.031, 0])
    return th.stack([nose, head[:, 2], head[:, 3], la[:, 0], ra[:, 0], la[:, 1], ra[:, 1], la[:, 2], ra[:, 2],
                     l[:, 0], r[:, 0], l[:, 1], r[:, 1], l[:, 2], r[:, 2]], 1)


def moving(x, yaw):
    c, s = th.cos(yaw), th.sin(yaw)
    return th.stack([c * x[..., 0] + s * x[..., 2], x[..., 1], c * x[..., 2] - s * x[..., 0]], -1)


REG = T([0.27, 0.24, 0.32, 0.36, 0.42, 0.34, 0.37, 0.54, 0.20, 0.19, 0.10, 0.23, 0.20, 0.19, 0.10, 0.23,
         0.16, 0.14, 0.18, 0.26, 0.3, 0.37, 0.85, 0.85, 0.29])
LOW = T([-1, -0.36, -0.94, -0.82] * 2 + [0.19, -0.08, -0.48, 0.05] * 2 + [-0.47, -0.4, -0.4, -0.6, -0.55, -0.65])
HIGH = T([1, 0.63, 0.94, 1] * 2 + [0.86, 0.58, 0.53, 1] * 2 + [0.47, 0.4, 0.4, 0.6, 0.55, 0.65])
FREEDOM = T([0.35, 0.42, 0.29])
KEEP = [0, 1, 2, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]


def fit(s, iterations=175):
    st = Stage(s)
    placed = np.load(s.work / "place.npz")
    root, active, pick, shift = placed["root"].copy(), placed["active"], placed["pick"], placed["shift"]
    st.eye += shift
    N, M = active.shape
    bounds = s.bounds
    armnet, legnet, headnet = nets(s.work)
    ratio = st.scale / st.scale[s.cast.index("K")]
    motion = setup(N, M)

    observed = keypoints(s, pick)
    cost = np.where(pick >= 0, 0.2, 10.0)
    eyes_seen = observed[:, :, 1:3, 2].min(-1) > 0.45
    focus = ((pick >= 0) & eyes_seen).astype(float)
    targets = observed[:, :, 1:3, :2].mean(-2)
    o = observed[:, :, KEEP]
    conf = np.clip((o[:, :, :, 2] - 0.26) / 0.58, 0, 1) ** 2
    conf *= (o[:, :, :, 0] > 4) & (o[:, :, :, 0] < W - 4) & (o[:, :, :, 1] > 4) & (o[:, :, :, 1] < H - 4)
    conf *= np.maximum(0, 1 - (cost / 0.95) ** 2)[:, :, None]
    conf *= np.array([0.53, 0.35, 0.35, 0.86, 0.86, 1, 1, 1.38, 1.38, 0.44, 0.44, 0.81, 0.81, 0.91, 0.91])
    conf *= 1 + 1.5 * focus[:, :, None]
    floor = np.array([[floor_under(*root[n, j, :2]) for j in range(M)] for n in range(N)])

    N2 = N * M
    J = T(o[:, :, :, :2]).reshape(-1, 15, 2)
    weight = T(conf).reshape(-1, 15)
    init = T(motion).reshape(-1, 22)
    X = T(root[:, :, :2]).reshape(-1, 2)
    Y = T(np.deg2rad(root[:, :, 2])).reshape(-1, 1)
    R = T(np.repeat(st.rot, M, axis=0))
    E = T(np.repeat(st.eye, M, axis=0))[:, None, :]
    F = T(np.repeat(st.foc, M))[:, None, None]
    scale = T(np.tile(ratio, N))[:, None, None]
    ground = T(floor.reshape(-1))
    step = th.ones((N - 1, 1, 1))
    step[np.array(bounds[1:-1]) - 1] = 0
    second = step[1:] * step[:-1]

    # Dancers keep a consistent place within a take. The fit can adjust each mark once per take, with a small
    # allowance for weight transfer. Camera controls are shared by everyone in a frame.
    shot, count, left, mix = camera_basis(bounds)
    blend = T(mix[:, None])
    mark = th.zeros((len(bounds) - 1, M, 2), requires_grad=True)
    camera = th.zeros((count, 3), requires_grad=True)
    guide = T(targets.reshape(N2, 2))
    leading = T(focus.reshape(N2))
    heldout = th.arange(N2) // M % 6 == 3
    weight[heldout] = 0
    leading[heldout] = 0

    def camera_offset():
        values = camera[left] * (1 - blend) + camera[left + 1] * blend
        return FREEDOM * th.tanh(values)

    def placement(V):
        return X + mark[shot].reshape(-1, 2) + 0.055 * th.tanh(V[:, 22:24])

    def forward(V):
        arms = init + V[:, :22]
        z = skeleton(arms, armnet, legnet, headnet)
        h = 0.079 - z[:, 13:, 1].min(1).values
        xyz = placement(V)
        P = th.stack([xyz[:, 0], h * scale[:, 0, 0] + ground, xyz[:, 1]], 1)
        joints = moving(z * scale, Y + V[:, 24:25]) + P[:, None, :]
        local = (joints - E).bmm(R)
        adjust = camera_offset().repeat_interleave(M, dim=0)[:, None, :]
        uv = T([W / 2, H / 2]) + (local[:, :, :2] - adjust[:, :, :2]) * T([1, -1]) * F * th.exp(
            adjust[:, :, 2:]) / local[:, :, 2:3].clamp_min(0.37)
        return uv, arms, joints, local

    start = time.time()
    V = th.zeros((N2, 25), requires_grad=True)
    optim = th.optim.Adam([{"params": [V]}, {"params": [mark], "lr": 0.028}, {"params": [camera], "lr": 0.05}],
                          lr=0.035)
    with th.no_grad():
        uv0, _, _, local = forward(V)
        pix = (F / local[:, 0:1, 2:].clamp_min(0.5) * scale).clamp(55, 970)
        rel = (J - uv0) / pix
        weight = weight / (1 + (rel.norm(dim=-1) / (0.57 + 1.05 * leading[:, None])) ** 4)
        weight[local[:, :, 2] < 0.38] = 0
    print("tracked", int((weight.max(1).values > 0.11).sum()), "joints", int((weight > 0.15).sum()), flush=True)
    show = T(active)
    for iteration in range(iterations):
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
        control = (camera.square().sum() * 0.74 + (velocity.square() * step[:, 0]).sum() * 48
                   + (accel.square() * second[:, 0]).sum() * 365)
        # A change in lens should explain the apparent size of close-ups.
        observedSpan = J[:, 3:5, 1].mean(1) - J[:, 1:3, 1].mean(1)
        predictedSpan = uv[:, 3:5, 1].mean(1) - face[:, 1]
        trust = weight[:, 1:5].min(1).values * (observedSpan > 22) * leading
        size = (th.log(predictedSpan.clamp_min(8) / observedSpan.clamp_min(8)).square() * trust).sum() * 17
        # Paired eyes provide a second scale cue in head-and-shoulders shots, where the shoulders can be outside.
        span = (J[:, 1] - J[:, 2]).norm(dim=1)
        face_weight = leading * weight[:, 1:3].min(1).values * (span > 20)
        actual = (uv[:, 1] - uv[:, 2]).norm(dim=1)
        size += (th.log(actual.clamp_min(8) / span.clamp_min(8)).square() * face_weight).sum() * 10
        # Smooth robust reprojection penalty in meters at the subject, damp jitter and penalize acceleration across
        # adjacent frames of this take.
        fit_ = (((1 + (err / 0.125) ** 2).sqrt() - 1).sum(2) * weight).sum()
        dev = (V / REG).square().sum() * 0.085 + mark.square().sum() * 13
        traj = th.cat((V[:, :22] * 1.8, V[:, 22:] * 2.75), 1).reshape(N, M, -1)
        d = traj.diff(dim=0)
        smooth = (d.square() * step).sum() * 1.51 + (d.diff(dim=0).square() * second).sum() * 3.8
        slip = body[:, 13:, :].reshape(N, M, -1).diff(dim=0)
        # Limit the distance the ankles can slide in one frame.
        contact = (slip.square() * step).sum() * 125
        limit = (((arms - HIGH).relu() + (LOW - arms).relu()).square().sum()) * 68
        # Push nearby hips apart.
        center = placement(V).reshape(N, M, 2)
        dist = th.cdist(center, center)
        hit = ((0.52 - dist).relu().square() * show[:, :, None] * show[:, None, :]).sum() * 42
        loss = fit_ + dev + smooth + contact + limit + hit + control + location + size
        optim.zero_grad()
        loss.backward()
        optim.step()
        if iteration % 20 == 0:
            print(iteration, round(time.time() - start, 1), int(fit_.item()), int(smooth.item()), flush=True)
    with th.no_grad():
        np.save(s.work / "preview.npy", forward(V)[0].numpy().reshape(N, M, 15, 2))
        data = V.numpy().reshape(N, M, 25)
        for a, b in zip(bounds, bounds[1:]):
            data[a:b] = gaussian_filter1d(data[a:b], 1.54, axis=0, mode="nearest")
        muscles = np.clip(motion + data[:, :, :22], LOW.numpy(), HIGH.numpy())
        pos = root.copy()
        pos[:, :, :2] = placement(V).numpy().reshape(N, M, 2)
        pos[:, :, 2] += np.rad2deg(data[:, :, 24])
        adjust = camera_offset().numpy()
        for l, r in zip(bounds, bounds[1:]):
            adjust[l:r] = gaussian_filter1d(adjust[l:r], 1.85, axis=0, mode="nearest")
        # place.py's move, in the camera's own space, joins the fitted right and up shifts; forward is its own value.
        moved = np.einsum("tc,tcd->td", shift, st.rot)
        values = np.c_[adjust[:, 0] + moved[:, 0], adjust[:, 1] + moved[:, 1], adjust[:, 2], moved[:, 2]]
        feet = contacts(bounds, active, ratio, pos, muscles)
        body = np.concatenate((pos, muscles, active[:, :, None], feet), -1)
        out = np.concatenate([body.reshape(N, -1), values], axis=1).astype("<f4")
        if not np.isfinite(out).all():
            raise ValueError("Non-finite fit")
        print("camera values", values.min(0).round(2), values.max(0).round(2))
        temp = s.work / "fitted.bin"
        temp.write_bytes(b"HSD2" + out.tobytes())
        temp.replace(s.destination)
        print("wrote", s.destination, out.shape)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--song", required=True)
    parser.add_argument("--iterations", type=int, default=175)
    args = parser.parse_args()
    fit(song(args.song), args.iterations)
