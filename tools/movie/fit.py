"""Fit a movie song's cast, muscles and marks, to the named landmarks through its camera (M18; Hikari's
tools/hikari/fit.py).

    uv run --no-project --with torch --with numpy --with scipy --with opencv-python-headless python -I tools/movie/fit.py --song hanasakeba

Starts from place.py's marks, facings and camera moves and gestures.py's resting motion. All losses are local to a
take; every sixth frame's landmarks are held back for check_alignment.py. Each member stands on the floor under her
mark (deck, runway, stairs or gallery), at her avatar's own proportions. Writes Local/<song>-dance.bin (HSD3: per
frame and member x, z, yaw, 22 muscles, shown, both feet's x, z, lift and yaw; then the whole picture's right, up and
log focal corrections and the members' camera's right, up and forward move, in the camera's own space) and
Local/<song>-fit/preview.npy, the projected joints.

With --prior (M19, tools/motion_prior/hookup.py) the fit also keeps the members' motion like their own in the concerts:
the prior's energy over 2 s windows (FIT_NATURAL), hidden arms toward the shown members' (FIT_UNISON), and the
concerts' muscle limits instead of LOW and HIGH (hookup.py says why). It needs tools/motion_prior's
Local/motion-prior/prior.pt and out/motion-prior/stats.json.
"""

import argparse
import os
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
from registration import camera_basis, contacts_from_ankles  # noqa: E402
from song import song  # noqa: E402
from stage import H, W, Stage  # noqa: E402

th.set_num_threads(4)


def T(x):
    return th.as_tensor(np.asarray(x), dtype=th.float32)


def nets(work, outfit=None):
    """A member's arm, leg and head networks: her own (calibrate.py), else Kaho's (Hikari's calibration)."""
    def net(k):
        own = work / f"{k}-{outfit}.npz"
        weights = [T(x) for x in np.load(own if outfit and own.exists() else work / (k + ".npz")).values()]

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
# The performers' camera may move more than Hikari's, which moved the set too: it's drawn over the set (CameraStack).
FREEDOM = T([float(x) for x in os.environ.get("FIT_FREEDOM", "1.0,1.0,0.6").split(",")])
# How far a hip may stray from her take's mark in a frame (m), and how smooth the channels are kept.
STRAY = float(os.environ.get("FIT_STRAY", 0.25))
SMOOTH = (float(os.environ.get("FIT_SMOOTH", 0.15)), 2.5 * float(os.environ.get("FIT_SMOOTH", 0.15)))
# How firmly a foot near the floor holds still in the fit.
PLANT = float(os.environ.get("FIT_PLANT", 3000))
# How far a joint's detector mark may sit from the rig's pivot (m): shared and mirrored, a few centimetres. Free per
# member and joint at 12 cm they stood in for the pose (8 to 18 cm) and the drawn body missed the film.
OFFSET = float(os.environ.get("FIT_OFFSET", 0.04))
KEEP = [0, 1, 2, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]


NATURAL = float(os.environ.get("FIT_NATURAL", 25))
UNISON = float(os.environ.get("FIT_UNISON", 1.0))


def fit(s, iterations=800, prior=False):
    st = Stage(s)
    placed = np.load(s.work / "place.npz")
    root, active, pick, shift = placed["root"].copy(), placed["active"], placed["pick"], placed["shift"]
    st.eye += shift
    N, M = active.shape
    bounds = s.bounds
    from calibrate import OUTFITS
    outfits = OUTFITS[s.name]
    own = all((s.work / f"arm-{o}.npz").exists() for o in outfits)
    rigs = [tuple(nets(s.work, o if own else None)) for o in outfits]
    # Her own networks are in her own metres; Kaho's are scaled by height.
    ratio = np.ones(M) if own else st.scale / st.scale[s.cast.index("K")]
    print("forward kinematics:", "each member's own" if own else "Kaho's, scaled", flush=True)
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
    ankle = T(np.tile(st.sole, N))
    step = th.ones((N - 1, 1, 1))
    step[np.array(bounds[1:-1]) - 1] = 0
    second = step[1:] * step[:-1]

    # Dancers keep a consistent place within a take. The fit can adjust each mark once per take, with a small
    # allowance for weight transfer. Camera controls are shared by everyone in a frame.
    # Where the film's own ankle holds still: measured against her own hips (so the camera's pans, pushes and zooms
    # cancel), in torsos a frame, smoothed over three frames against the detector's jitter, never across a cut. Only
    # there is a low foot planted, so the fit follows the film's pivots and slide-steps.
    seen_ankle = observed[:, :, 15:17, 2] > 0.5
    hips_px = (observed[:, :, 11, :2] + observed[:, :, 12, :2]) / 2
    torso_px = np.linalg.norm((observed[:, :, 5, :2] + observed[:, :, 6, :2]) / 2 - hips_px, axis=-1)
    rel = observed[:, :, 15:17, :2] - hips_px[:, :, None]
    pace = np.zeros((N, M, 2))
    pace[1:] = np.linalg.norm(np.diff(rel, axis=0), axis=-1) / np.maximum(torso_px[1:, :, None], 20)
    pace[np.array(bounds[1:-1])] = 0
    both = seen_ankle & np.r_[np.zeros((1, M, 2), bool), seen_ankle[:-1]]
    pace = np.where(both, pace, 0)
    for a, b in zip(bounds, bounds[1:]):
        pace[a:b] = gaussian_filter1d(pace[a:b], 1.0, axis=0, mode="nearest")
    stepping = pace > 0.08
    still = T(1 - stepping)
    shot, count, left, mix = camera_basis(bounds, interval=int(os.environ.get("FIT_KNOTS", 3)))
    blend = T(mix[:, None])
    mark = th.zeros((len(bounds) - 1, M, 2), requires_grad=True)
    # Where the film's detector marks a joint on her drawn body against the rig's pivot inside it, only where it marks
    # a surface: the pupils over the eyeballs' pivots, the shoulders' outer edges, a skirt's sides at the hips. One
    # offset per pair (eyes, shoulders, hips), mirrored left to right, shared by all eleven, a few centimetres: too few
    # numbers to stand in for a pose, as per-member ones did. Elbows, wrists, knees, ankles and the nose sit on the
    # same point in both.
    pair = th.zeros((3, 3), requires_grad=True)
    which = [None, 0, 0, 1, 1, None, None, None, None, 2, 2, None, None, None, None]
    flip = T([[1, 1, 1]] + [[1, 1, 1] if i % 2 else [-1, 1, 1] for i in range(1, 15)])

    def offsets():
        rows = [pair[i] if i is not None else th.zeros(3) for i in which]
        return th.stack(rows) * flip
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
        return X + mark[shot].reshape(-1, 2) + STRAY * th.tanh(V[:, 22:24])

    def forward(V):
        arms = init + V[:, :22]
        per = arms.reshape(N, M, 22)
        bones = th.stack([skeleton(per[:, j], *rigs[j]) for j in range(M)], 1).reshape(N2, 15, 3)
        # Where the detector marks each joint, in her own frame: COCO's hips, shoulders and elbows aren't the rig's
        # pivots, and bending the pose to put the pivots on them would distort her.
        z = bones + offsets()
        # The lowest ankle at her ankle's height over the floor standing (MemberSpans's, as MovieDance plants it).
        height = ankle - bones[:, 13:, 1].min(1).values * scale[:, 0, 0]
        xyz = placement(V)
        P = th.stack([xyz[:, 0], height + ground, xyz[:, 1]], 1)
        turn = Y + V[:, 24:25]
        joints = moving(z * scale, turn) + P[:, None, :]
        # The rig's own joints, without the detector's offsets: where Unity's bones are, for the feet.
        rig = moving(bones * scale, turn) + P[:, None, :]
        local = (joints - E).bmm(R)
        adjust = camera_offset().repeat_interleave(M, dim=0)[:, None, :]
        uv = T([W / 2, H / 2]) + (local[:, :, :2] - adjust[:, :, :2]) * T([1, -1]) * F * th.exp(
            adjust[:, :, 2:]) / local[:, :, 2:3].clamp_min(0.37)
        return uv, arms, rig, local

    start = time.time()
    V = th.zeros((N2, 25), requires_grad=True)
    optim = th.optim.Adam([{"params": [V]}, {"params": [mark], "lr": 0.028}, {"params": [camera], "lr": 0.05},
                           {"params": [pair], "lr": 0.002 * OFFSET / 0.03}], lr=0.035)
    with th.no_grad():
        uv0, _, _, local = forward(V)
        pix = (F / local[:, 0:1, 2:].clamp_min(0.5) * scale).clamp(55, 970)
        rel = (J - uv0) / pix
        weight = weight / (1 + (rel.norm(dim=-1) / (0.57 + 1.05 * leading[:, None])) ** 4)
        weight[local[:, :, 2] < 0.38] = 0
    print("tracked", int((weight.max(1).values > 0.11).sum()), "joints", int((weight > 0.15).sum()), flush=True)
    muscle_low, muscle_high = LOW, HIGH
    if prior:
        sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "motion_prior"))
        import json
        import hookup
        stats = json.loads((hookup.OUT / "stats.json").read_text())
        muscle_low, muscle_high = (T(x) for x in hookup.limits(stats))
        natural_term = hookup.Natural(N, M, bounds, stats)
        unison_term = hookup.Unison(bounds, hookup.arm_spread(stats))
        # How surely the film shows each arm in a frame: its elbow and wrist both confidently marked. (The held-back
        # frames show no one's, so the cue has nothing to copy there: they're covered by the frames around them.)
        w = weight.reshape(N, M, 15).numpy()
        arm_seen = np.clip((np.minimum(w[..., [5, 6]], w[..., [7, 8]]) - 0.05) / 0.2, 0, 1)
        print("prior on: natural", NATURAL, "unison", UNISON, "on", natural_term.device, flush=True)
    show = T(active)
    for iteration in range(iterations):
        if iteration and iteration % 100 == 0:
            # Her floor where the fit has her now (a hip may stray a quarter metre over a tread's or the deck's edge),
            # as Unity finds it under her hips.
            with th.no_grad():
                at = placement(V).numpy().reshape(N, M, 2)
            ground = T(np.array([[floor_under(*at[n, j]) for j in range(M)] for n in range(N)]).reshape(-1))
        if iteration in [int(iterations * f) for f in (0.43, 0.71, 0.9)]:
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
        dev = (V / REG).square().sum() * 0.085 * float(os.environ.get("FIT_PRIOR", 0.2)) + mark.square().sum() * 13 + (pair / OFFSET).square().sum() * 50
        traj = th.cat((V[:, :22] * 1.8, V[:, 22:] * 2.75), 1).reshape(N, M, -1)
        d = traj.diff(dim=0)
        smooth = (d.square() * step).sum() * SMOOTH[0] + (d.diff(dim=0).square() * second).sum() * SMOOTH[1]
        slip = body[:, 13:, :].reshape(N, M, -1).diff(dim=0)
        # Limit the distance the ankles can slide in one frame.
        contact = (slip.square() * step).sum() * 125
        # A foot near the floor stands still: the fit plants it as Unity will (contacts_from_ankles), so the planted
        # foot and the fitted leg agree and Unity's knee lands where the fit's does.
        feet = body[:, 13:15].reshape(N, M, 2, 3)
        low = th.sigmoid((0.04 - (feet[..., 1] - ground.reshape(N, M, 1) - ankle.reshape(N, M, 1))) / 0.01) * still
        glide = feet[..., [0, 2]].diff(dim=0).square().sum(-1)
        contact = contact + (glide * low[1:] * low[:-1] * step[:, :, :1]).sum() * PLANT
        limit = (((arms - muscle_high).relu() + (muscle_low - arms).relu()).square().sum()) * 68
        natural = unison = th.zeros(())
        if prior:
            if iteration >= iterations // 4 and iteration % 50 == 0:
                with th.no_grad():
                    share = unison_term.update(arms.reshape(N, M, 22)[..., :8].numpy(), arm_seen)
                if iteration < iterations // 4 + 50:
                    print(f"unison: {share:.1%} of arm-frames hidden and guessed", flush=True)
            natural = natural_term(arms.reshape(N, M, 22), placement(V).reshape(N, M, 2),
                                   (Y + V[:, 24:25]).reshape(N, M)) * NATURAL
            unison = unison_term.loss(arms.reshape(N, M, 22)[..., :8]) * UNISON
        # Push nearby hips apart.
        center = placement(V).reshape(N, M, 2)
        dist = th.cdist(center, center)
        hit = ((0.52 - dist).relu().square() * show[:, :, None] * show[:, None, :]).sum() * 42
        loss = fit_ + dev + smooth + contact + limit + hit + control + location + size + natural + unison
        optim.zero_grad()
        loss.backward()
        optim.step()
        if iteration % 20 == 0:
            print(iteration, round(time.time() - start, 1), int(fit_.item()), int(smooth.item()),
                  *([int(natural.item()), int(unison.item())] if prior else []), flush=True)
    with th.no_grad():
        np.save(s.work / "preview.npy", forward(V)[0].numpy().reshape(N, M, 15, 2))
        # The rig's joints through the same camera, to compare with what Unity posed (measured.py's bones).
        _, _, rig, _ = forward(V)
        local = (rig - E).bmm(R)
        adjust = camera_offset().repeat_interleave(M, dim=0)[:, None, :]
        flat = T([W / 2, H / 2]) + (local[:, :, :2] - adjust[:, :, :2]) * T([1, -1]) * F * th.exp(adjust[:, :, 2:]) / local[:, :, 2:3].clamp_min(0.37)
        np.save(s.work / "preview-rig.npy", flat.numpy().reshape(N, M, 15, 2))
        np.save(s.work / "preview-rig-stage.npy", rig.numpy().reshape(N, M, 15, 3).astype(np.float32))
        # (each member's, at her own scale: check_alignment adds them to Unity's bones)
        np.save(s.work / "keypoint-bias.npy", (offsets().numpy()[None] * ratio[:, None, None]).astype(np.float32))
        print("keypoint offsets (cm; eyes, shoulders, hips):", (pair.numpy() * 100).round(1).tolist())
        # (as fitted: the loss's own smoothing keeps the channels steady, and smoothing them again here moved the
        # drawn body off the landmarks it was fitted to)
        data = V.numpy().reshape(N, M, 25)
        muscles = np.clip(motion + data[:, :, :22], muscle_low.numpy(), muscle_high.numpy())
        pos = root.copy()
        pos[:, :, :2] = placement(V).numpy().reshape(N, M, 2)
        pos[:, :, 2] += np.rad2deg(data[:, :, 24])
        # (as fitted, as the body: the loss already holds the camera's speed and acceleration down)
        adjust = camera_offset().numpy()
        # The fitted correction moves the whole picture (the set too, so the members stay on its deck); place.py's
        # leftover move, in the camera's own space, moves only the members' camera (where the film cheats).
        moved = np.einsum("tc,tcd->td", shift, st.rot)
        values = np.c_[adjust, moved]
        # The feet where the fitted ankles put them, with the smoothed channels (the film's feet, held still in stance).
        _, _, joints, _ = forward(T(data.reshape(N2, 25)))
        ankles = joints.numpy().reshape(N, M, 15, 3)[:, :, 13:15]
        floor = np.array([[floor_under(*pos[n, j, :2]) for j in range(M)] for n in range(N)])
        feet = contacts_from_ankles(bounds, active, ankles, floor, st.sole, pos[:, :, 2], floor_under, 1 - stepping)
        body = np.concatenate((pos, muscles, active[:, :, None], feet), -1)
        out = np.concatenate([body.reshape(N, -1), values], axis=1).astype("<f4")
        if not np.isfinite(out).all():
            raise ValueError("Non-finite fit")
        print("camera values", values.min(0).round(2), values.max(0).round(2))
        temp = s.work / "fitted.bin"
        # HSD3: HSD2's members, with the members' own camera's three values after the whole picture's.
        temp.write_bytes(b"HSD3" + out.tobytes())
        temp.replace(s.destination)
        print("wrote", s.destination, out.shape)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--song", required=True)
    parser.add_argument("--iterations", type=int, default=800)
    parser.add_argument("--prior", action="store_true", help="the motion prior's terms (M19, tools/motion_prior)")
    args = parser.parse_args()
    fit(song(args.song), args.iterations, args.prior)
