# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy>=2", "opencv-python-headless>=4.10", "pillow>=10", "scipy>=1.13", "torch>=2.5", "kornia>=0.8",
#                 "rembg[cpu]>=2.0.60"]
# ///
"""Rebuild the movies a venue's own screens played (stage 30's OffScreen_2501) from the archive video.

No stage-30 movie is in any dump (docs/live-viewer.md, "Venue screens"); the broadcast shows them on the LED walls
behind the members. This finds the broadcast camera for every frame and copies what each frame shows of the screens
back onto the 1280 x 720 screen layout (the screens' uv0: the movie spread over all 12 panels), then fills what a
frame doesn't show from the nearest frame that does. Pixels off the broadcast, not the game's own files: approved
by the user 2026-12-16 (docs/data-not-from-the-dump.md).

Needs the viewer's render server (scripts/recon_render_server.mjs: the venue, members posed at a time, and the
screens' uv / depth from any camera) and the archive video in the local store (fetch_archive_video.py). Work files go
to <main checkout>/.inspect-tmp/screen-recon/<live>/. Steps:

  shots LIVE                 cuts in the video within each segment (ffmpeg's scene score)
  anchor LIVE --time V --points FILE
                             a camera from hand-picked points: FILE = [[x, y, X, Y, Z], ...], (x, y) in the 1920 x 1080
                             frame at video time V, (X, Y, Z) in the viewer's (three.js) space; PnP over the fov
  track LIVE [--segments i,j]
                             the camera through every frame: frame-to-frame LoFTR matches with 3D from the last frame's
                             depth (PnP + focal); a shot without a camera is found against the previous frame across its
                             cut (the screens' content carries across), solved keyframes (shots reuse camera positions)
                             or from the members (their silhouettes against capsules at their recorded joints, then
                             LoFTR against the viewer's own render); anchors seed shots none of that finds
  observe LIVE               each solved frame copied onto the screen layout (visible texels only: members, truss and
                             anything in front left out; the screens' own shading divided out)
  compose LIVE --mode stills|motion
                             one clip per segment: motion fills each texel from the nearest observation in time;
                             stills holds the best wide frames and fades between them
  export LIVE --mode stills|motion
                             the clips into the store's live/screen/recon-<live>-<NN>.mp4 for export_live_screens.py

Times: "video" times are the archive video's; the viewer's (live) time is video time + --lead (the picture runs ahead
of the audio the viewer plays on: live_picture_lead.py, about 0.23 s).

Usage (sandbox off: Chrome; a render server on --port, e.g.
  node scripts/recon_render_server.mjs --url "http://127.0.0.1:5173/live.html?live=fes-20250126-2"):
  uv run scripts/screen_recon.py shots fes-20250126-2
The dump-derived files read here are our own exports, but run with -I anyway (uv run does).
"""
from __future__ import annotations

import argparse
import json
import subprocess
import time
import urllib.error
import urllib.request
from pathlib import Path

import cv2
import numpy as np

HERE = Path(__file__).resolve().parent


def main_checkout() -> Path:
    out = subprocess.run(["git", "-C", str(HERE), "worktree", "list", "--porcelain"], capture_output=True, text=True).stdout
    return Path(out.splitlines()[0].split(" ", 1)[1]) if out else HERE.parent


MAIN = main_checkout()
STORE = MAIN / "public" / "assets"
W, H = 960, 540  # matching and render size
FW, FH = 1920, 1080  # the archive video
CW, CH = 1280, 720  # the screen movie (the VideoPlayer's RenderTexture)
FPS = 30.0
# segments that show no venue screens: stage 30's AFTER talk, on the other stage dressing (venueSets.ts), whose
# keyframes would also seed the show set's shots with the wrong geometry
NO_SCREENS = {"3d_timeline_0031039304"}


def work(live: str) -> Path:
    p = MAIN / ".inspect-tmp" / "screen-recon" / live
    p.mkdir(parents=True, exist_ok=True)
    return p


def live_index(live: str) -> dict:
    return json.loads((STORE / "live" / live / "index.json").read_text())


def stream_of(live: str) -> str:
    return live_index(live)["video"].split("/")[2]  # archive/hls/<stream>/index.m3u8


# -- cameras -------------------------------------------------------------------------------------------------------
# A pose is [x, y, z, qx, qy, qz, qw, fov]: a three.js camera (looks down -z), vertical fov in degrees.
D = np.diag([1.0, -1.0, -1.0])


def quat_to_mat(q):
    x, y, z, w = q
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                     [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                     [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])


def mat_to_quat(m):
    from scipy.spatial.transform import Rotation
    return Rotation.from_matrix(m).as_quat()


def K_of(fov, w, h):
    f = (h / 2) / np.tan(np.radians(fov) / 2)
    return np.array([[f, 0, w / 2], [0, f, h / 2], [0, 0, 1.0]])


def to_cv(pose):
    Rv = quat_to_mat(pose[3:7]).T
    return D @ Rv, D @ (-Rv @ pose[:3])


def from_cv(R, t, fov):
    Rw = (D @ R).T
    return np.concatenate([-Rw @ (D @ np.ravel(t)), mat_to_quat(Rw), [fov]])


def unproject(xy, depth, pose, w, h):
    K = K_of(pose[7], w, h)
    pc = np.stack([(xy[:, 0] - K[0, 2]) / K[0, 0] * depth, (xy[:, 1] - K[1, 2]) / K[1, 1] * depth, depth], 1)
    R, t = to_cv(pose)
    return (pc - t) @ R


def project(X, pose, w, h):
    K = K_of(pose[7], w, h)
    R, t = to_cv(pose)
    pc = X @ R.T + t
    z = pc[:, 2]
    with np.errstate(divide="ignore", invalid="ignore"):
        xy = pc[:, :2] / z[:, None] * [K[0, 0], K[1, 1]] + K[:2, 2]
    return xy, z


# -- the render server -----------------------------------------------------------------------------------------------
class Renderer:
    def __init__(self, port: int):
        self.url = f"http://127.0.0.1:{port}"
        for k in range(60):  # a server (re)starting takes a minute or two
            try:
                self.size = tuple(json.loads(urllib.request.urlopen(f"{self.url}/info", timeout=600).read())["size"])
                break
            except (urllib.error.URLError, ConnectionError, OSError):
                if k == 59:
                    raise
                time.sleep(10)

    def _post(self, path, body: bytes, tries=40):
        """POST, waiting out a restarting server or a chunk that didn't load (the network can drop a fetch)."""
        for k in range(tries):
            try:
                req = urllib.request.Request(f"{self.url}{path}", data=body, method="POST")
                return urllib.request.urlopen(req, timeout=600).read()
            except urllib.error.HTTPError as e:
                msg = e.read().decode()[:2000]
                if "didn't load" not in msg or k == tries - 1:
                    raise RuntimeError(msg) from None
            except (urllib.error.URLError, ConnectionError, TimeoutError, OSError):
                if k == tries - 1:
                    raise
            time.sleep(15)

    def render(self, t, pose, pass_, white=False, static=False):
        body = json.dumps({"t": float(t), "position": [float(x) for x in pose[:3]], "quaternion": [float(x) for x in pose[3:7]],
                           "fov": float(pose[7]), "pass": pass_, "white": white, "static": static}).encode()
        raw = self._post("/render", body)
        w, h = self.size
        return np.frombuffer(raw, np.uint8).reshape(h, w, 4)[::-1]

    def depth(self, t, pose, static=False):
        return np.ascontiguousarray(self.render(t, pose, "depth", static=static)).view("<f4")[..., 0]

    def joints(self, t):
        return json.loads(self._post("/joints", json.dumps({"t": float(t)}).encode()))

    def uv(self, t, pose, static=False):
        a = self.render(t, pose, "uv", static=static).astype(np.int32)
        u, v = a[..., 0] * 256 + a[..., 1], a[..., 2] * 256 + a[..., 3]
        ok = (u > 0) & (v > 0)
        return (u - 1) / 65534.0, (v - 1) / 65534.0, ok


# -- the video ---------------------------------------------------------------------------------------------------------
def read_frames(stream: str, v0: float, n: int, size=(W, H)):
    """n consecutive frames from video time v0 (the frame shown at v0 first)."""
    src = STORE / "archive" / "hls" / stream / "index.m3u8"
    w, h = size
    p = subprocess.Popen(["ffmpeg", "-loglevel", "error", "-ss", f"{v0:.4f}", "-i", str(src), "-frames:v", str(n),
                          "-vf", f"scale={w}:{h}:flags=area", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], stdout=subprocess.PIPE)
    out = []
    while len(out) < n:
        b = p.stdout.read(w * h * 3)
        if len(b) < w * h * 3:
            break
        out.append(np.frombuffer(b, np.uint8).reshape(h, w, 3))
    p.stdout.close()
    p.wait()
    return out


# -- matching and PnP --------------------------------------------------------------------------------------------------
_loftr = None


def loftr(a, b, conf=0.5):
    """LoFTR (outdoor) matches between two RGB frames of the same size."""
    global _loftr
    import torch
    import kornia.feature as KF
    dev = torch.device("mps" if torch.backends.mps.is_available() else "cpu")
    if _loftr is None:
        _loftr = KF.LoFTR(pretrained="outdoor").eval().to(dev)
    ga = torch.from_numpy(cv2.cvtColor(a, cv2.COLOR_RGB2GRAY)).float()[None, None].to(dev) / 255
    gb = torch.from_numpy(cv2.cvtColor(b, cv2.COLOR_RGB2GRAY)).float()[None, None].to(dev) / 255
    with torch.inference_mode():
        r = _loftr({"image0": ga, "image1": gb})
    c = r["confidence"].cpu().numpy()
    k = c > conf
    return r["keypoints0"].cpu().numpy()[k], r["keypoints1"].cpu().numpy()[k]


CALIB = (cv2.CALIB_USE_INTRINSIC_GUESS | cv2.CALIB_FIX_PRINCIPAL_POINT | cv2.CALIB_FIX_ASPECT_RATIO |
         cv2.CALIB_ZERO_TANGENT_DIST | cv2.CALIB_FIX_K1 | cv2.CALIB_FIX_K2 | cv2.CALIB_FIX_K3 | cv2.CALIB_USE_EXTRINSIC_GUESS)


def pnp(X, x, pose0, w=W, h=H, thresh=3.0, min_inliers=30, focal=True):
    """Pose for 3D points X seen at pixels x, from pose0 (RANSAC, then focal with the inliers). -> (pose, n, rms)."""
    if len(X) < min_inliers:
        return None, len(X), None
    K = K_of(pose0[7], w, h)
    R0, t0 = to_cv(pose0)
    rv0, _ = cv2.Rodrigues(R0)
    ok, rv, tv, inl = cv2.solvePnPRansac(X.astype(np.float64), x.astype(np.float64), K, None, rvec=rv0.copy(),
                                         tvec=t0.reshape(3, 1).copy(), useExtrinsicGuess=True, reprojectionError=thresh,
                                         iterationsCount=500, flags=cv2.SOLVEPNP_ITERATIVE)
    if not ok or inl is None or len(inl) < min_inliers:
        return None, 0 if inl is None else len(inl), None
    obj, img = X[inl[:, 0]].astype(np.float32), x[inl[:, 0]].astype(np.float32)
    if focal:
        err, K1, _, rvs, tvs = cv2.calibrateCamera([obj], [img], (w, h), K.copy(), None, rvecs=[rv], tvecs=[tv], flags=CALIB)
        rv, tv, K = rvs[0], tvs[0], K1
    proj, _ = cv2.projectPoints(obj, rv, tv, K, None)
    rms = float(np.sqrt(((proj[:, 0] - img) ** 2).sum(1).mean()))
    R, _ = cv2.Rodrigues(rv)
    fov = float(np.degrees(2 * np.arctan((h / 2) / K[1, 1])))
    return from_cv(R, tv, fov), len(inl), rms


def pose_from(frame_a, pose_a, depth_a, frame_b, min_inliers=30):
    """Frame b's pose from frame a's (pose and depth at it): LoFTR a->b, 3D from a, PnP for b."""
    pa, pb = loftr(frame_a, frame_b)
    if len(pa) < min_inliers:
        return None, len(pa), None
    d = depth_a[np.clip(pa[:, 1].astype(int), 0, H - 1), np.clip(pa[:, 0].astype(int), 0, W - 1)]
    ok = (d > 0.5) & (d < 190)
    return pnp(unproject(pa[ok], d[ok], pose_a, W, H), pb[ok], pose_a, min_inliers=min_inliers)


# -- finding the camera from the members ------------------------------------------------------------------------------
_seg = None


def members_mask(frame):
    """The members' silhouettes in a broadcast frame (rembg's isnet-anime), 0-1 float at the frame's size."""
    global _seg
    from PIL import Image
    from rembg import new_session, remove
    if _seg is None:
        _seg = new_session("isnet-anime")
    return np.asarray(remove(Image.fromarray(frame), session=_seg, only_mask=True), np.float32) / 255


def members_cut(frame, grow=8):
    """The members' silhouettes in a broadcast frame, grown by `grow` pixels (hair edges, motion blur): what observe
    skips."""
    m = (members_mask(frame) > 0.3).astype(np.uint8)
    return cv2.dilate(m, np.ones((2 * grow + 1, 2 * grow + 1), np.uint8)) > 0


# body parts as capsules between humanoid joints (radius in metres); the skirt as a wide one from the hips
BODY = [("Hips", "Spine", .13), ("Spine", "Chest", .13), ("Chest", "UpperChest", .12), ("UpperChest", "Neck", .07),
        ("Neck", "Head", .06), ("Hips", "LeftLowerLeg", .2), ("Hips", "RightLowerLeg", .2)]
for side in ("Left", "Right"):
    BODY += [(f"{side}Shoulder", f"{side}UpperArm", .05), (f"{side}UpperArm", f"{side}LowerArm", .045),
             (f"{side}LowerArm", f"{side}Hand", .04), (f"{side}UpperLeg", f"{side}LowerLeg", .065),
             (f"{side}LowerLeg", f"{side}Foot", .05), (f"{side}Foot", f"{side}Toes", .04)]


def body_mask(joints, pose, w, h):
    """The members drawn as capsules from their joints, for a camera pose (w x h, uint8 0/1)."""
    m = np.zeros((h, w), np.uint8)
    K = K_of(pose[7], w, h)
    for _, j in joints:
        parts = [(j[a], j[b], r) for a, b, r in BODY if a in j and b in j]
        if "Head" in j:
            hp = np.array(j["Head"]) + [0, 0.09, 0]
            parts.append((hp, hp, .12))
        pts = np.array([[*a, *b] for a, b, _ in parts], float)
        xy0, z0 = project(pts[:, :3], pose, w, h)
        xy1, z1 = project(pts[:, 3:], pose, w, h)
        for (a, b, r), p0, p1, za, zb in zip(parts, xy0, xy1, z0, z1):
            if za < 0.2 or zb < 0.2:
                continue
            rp = max(1, int(r * K[0, 0] / ((za + zb) / 2)))
            if rp > 4 * w or not (np.isfinite(p0).all() and np.isfinite(p1).all()):
                continue
            cv2.line(m, tuple(np.clip(p0, -4 * w, 4 * w).astype(int)), tuple(np.clip(p1, -4 * w, 4 * w).astype(int)), 1, 2 * rp)
            cv2.circle(m, tuple(np.clip(p0, -4 * w, 4 * w).astype(int)), rp, 1, -1)
    return m


def look_at(pos, target, fov):
    z = np.asarray(pos, float) - target
    z /= np.linalg.norm(z)
    x = np.cross([0, 1, 0], z)
    if np.linalg.norm(x) < 1e-6:
        return None
    x /= np.linalg.norm(x)
    return np.concatenate([pos, mat_to_quat(np.stack([x, np.cross(z, x), z], 1)), [fov]])


def search_members(r: Renderer, t, frame, joints, log=lambda s: None, debug=None):
    """A camera for a frame from the members: their silhouettes (segmented) against capsule bodies at their recorded
    joints, over cameras around them, then LoFTR + PnP against the viewer's own render. -> (pose, inliers, rms) or None."""
    from scipy.optimize import minimize
    from scipy.spatial.transform import Rotation
    if not joints:
        return None
    sw, sh = 240, 135
    seg = cv2.resize(members_mask(frame), (sw, sh), interpolation=cv2.INTER_AREA) > 0.5
    if seg.sum() < 30:
        return None
    allj = np.array([p for _, j in joints for p in j.values()])
    c = allj.mean(0)
    height = np.ptp(allj[:, 1]) + 0.25
    ys = np.nonzero(seg.any(1))[0]
    frac = max((ys[-1] - ys[0] + 1) / sh, 0.1)

    def iou(pose, coarse=False):
        if coarse:  # the global sweep at a quarter of the pixels
            m = body_mask(joints, pose, sw // 2, sh // 2).astype(bool)
            u = (m | seg_c).sum()
            return (m & seg_c).sum() / u if u else 0.0
        m = body_mask(joints, pose, sw, sh).astype(bool)
        u = (m | seg).sum()
        return (m & seg).sum() / u if u else 0.0

    seg_c = cv2.resize(seg.astype(np.uint8), (sw // 2, sh // 2), interpolation=cv2.INTER_NEAREST) > 0

    # cameras around the group and around each member (close-ups frame a few), fov from how tall they show
    targets = [c] + [np.array(j.get("UpperChest", j.get("Chest", j["Hips"]))) for _, j in joints if "Hips" in j]
    cands = []
    for tgt in targets:
        for d in (1.8, 2.5, 3.5, 5, 7, 10, 14, 20, 30, 45, 65):
            for az in range(-90, 91, 15):
                for el in (-10, 0, 10, 20, 32, 45):
                    a, e = np.radians(az), np.radians(el)
                    pos = tgt + d * np.array([np.sin(a) * np.cos(e), np.sin(e), np.cos(a) * np.cos(e)])
                    fov = float(np.clip(np.degrees(2 * np.arctan(height / frac / 2 / d)), 5, 100))
                    pose = look_at(pos, tgt, fov)
                    if pose is not None:
                        cands.append((iou(pose, coarse=True), pose))
    cands.sort(key=lambda x: -x[0])

    def to_x(pose):
        return np.concatenate([Rotation.from_quat(pose[3:7]).as_rotvec(), pose[:3], [pose[7]]])

    def to_pose(x):
        return np.concatenate([x[3:6], Rotation.from_rotvec(x[:3]).as_quat(), [np.clip(x[6], 4, 110)]])

    refined = []
    for sc, pose in cands[:12]:
        x0 = to_x(pose)
        simplex = [x0] + [x0 + np.eye(7)[k] * s_ for k, s_ in enumerate([0.04, 0.04, 0.04, 0.5, 0.5, 0.5, 3.0])]
        res = minimize(lambda x: -iou(to_pose(x)), x0, method="Nelder-Mead",
                       options={"initial_simplex": simplex, "maxfev": 400, "xatol": 1e-3, "fatol": 1e-4})
        refined.append((-res.fun, to_pose(res.x)))
    refined.sort(key=lambda x: -x[0])
    log(f"    members search: capsule IoU {refined[0][0]:.2f}")
    # the members' own outline (the viewer's render of them) against the segmentation, which the capsules only
    # approximate; then LoFTR against the viewer's render to polish where it can
    def mesh_iou(pose):
        m = cv2.resize(r.render(t, pose, "members")[..., 0], (sw, sh), interpolation=cv2.INTER_AREA) > 127
        u = (m | seg).sum()
        return (m & seg).sum() / u if u else 0.0

    best = None
    for sc, pose in refined[:3]:
        if sc < 0.3:
            break
        x0 = to_x(pose)
        simplex = [x0] + [x0 + np.eye(7)[k] * s_ for k, s_ in enumerate([0.02, 0.02, 0.02, 0.25, 0.25, 0.25, 1.5])]
        res = minimize(lambda x: -mesh_iou(to_pose(x)), x0, method="Nelder-Mead",
                       options={"initial_simplex": simplex, "maxfev": 120, "xatol": 1e-3, "fatol": 1e-3})
        if best is None or -res.fun > best[0]:
            best = (-res.fun, to_pose(res.x))
    if debug is not None and best is not None:
        debug["pose"], debug["seg"], debug["mesh"] = best[1], seg, cv2.resize(r.render(t, best[1], "members")[..., 0], (sw, sh)) > 127
    if best is None or best[0] < 0.6:
        log(f"    members search: mesh IoU {0 if best is None else best[0]:.2f}, not enough")
        return None
    iou_m, p = best
    log(f"    members search: mesh IoU {iou_m:.2f}")
    out = (p, int(iou_m * 100), 0.0)  # the silhouette's own fit, if LoFTR can't do better
    for _ in range(3):
        col = r.render(t, p, "color")[..., :3]
        q, k, rms = pose_from(col, p, r.depth(t, p), frame, min_inliers=25)
        if q is None or rms > 2.5 or mesh_iou(q) < iou_m - 0.05:
            break
        p = q
        out = (q, k, rms)
    if check_pose(r, t, frame, out[0], seg=seg) is False:
        log("    members search: outline check failed")
        return None
    return out


def check_pose(r: Renderer, t, frame, pose, seg=None):
    """Whether a camera fits a frame, by the members: their outline at it against their silhouettes in the frame (at
    240 x 135, each dilated 2 px for the recorded positions' small errors): True where most of the outline lands on
    silhouettes (>= 80%) and most silhouette on outline (>= 60%; a member the broadcast shows can be off in the viewer),
    None where neither shows members. Calibrated 2026-12-17 on hand-checked frames: right cameras 0.85-1.00 / 0.66-0.99,
    wrong ones 0.48-0.63 for the first (IoU alone didn't separate them: small members score low when right)."""
    if seg is None:
        seg = cv2.resize(members_mask(frame), (240, 135), interpolation=cv2.INTER_AREA) > 0.5
    m = cv2.resize(r.render(t, pose, "members")[..., 0], (240, 135), interpolation=cv2.INTER_AREA) > 127
    if seg.mean() < 0.005 and m.mean() < 0.005:
        return None
    k = np.ones((5, 5), np.uint8)
    sd, md = cv2.dilate(seg.astype(np.uint8), k) > 0, cv2.dilate(m.astype(np.uint8), k) > 0
    prec = (m & sd).sum() / max(m.sum(), 1)
    rec = (seg & md).sum() / max(seg.sum(), 1)
    return bool(prec >= 0.8 and rec >= 0.6)


def cmd_verify(a):
    """Drops tracked shots whose camera doesn't fit: each run of solved frames (split at cuts) is checked at three
    frames by the members' outline (check_pose); runs failing most, or with no members to tell by and no anchor, are
    cleared, and so are their keyframes."""
    wdir = work(a.live)
    shots = json.loads((wdir / "shots.json").read_text())
    stream, lead = shots["stream"], shots["lead"]
    r = Renderer(a.port)
    kdir = wdir.parent / f"keyframes-{live_index(a.live)['stage']}"
    want = {int(x) for x in a.segments.split(",")} if a.segments else None
    for s in shots["segments"]:
        f = wdir / f"poses_{s['index']:02d}.npz"
        if (want is not None and s["index"] not in want) or not f.exists():
            continue
        z = np.load(f)
        vt, poses, status, inliers = z["vt"], z["poses"].copy(), z["status"].copy(), z["inliers"].copy()
        on = status > 0
        edges_ = np.flatnonzero(np.diff(np.r_[0, on.astype(np.int8), 0]))
        cuts = sorted({int(round((c - s["vstart"]) * FPS)) for c in s["cuts"]})
        runs = []  # runs of solved frames, split at the cuts too (a wrong seed can chain across them)
        for b0, b1 in zip(edges_[::2], edges_[1::2]):
            inner = [c for c in cuts if b0 < c < b1]
            runs += list(zip([b0] + inner, inner + [b1]))
        kept = dropped = 0
        for b0, b1 in runs:
            probes = sorted({b0 + (b1 - b0) // 4, b0 + (b1 - b0) // 2, b0 + 3 * (b1 - b0) // 4})
            scores = [check_pose(r, vt[i] + lead, read_frames(stream, vt[i], 1)[0], poses[i]) for i in probes]
            known = [x for x in scores if x is not None]
            anchored = (status[b0:b1] == 2).any()
            good = anchored or (known and sum(known) * 2 > len(known))
            if good:
                kept += b1 - b0
                continue
            dropped += b1 - b0
            poses[b0:b1], status[b0:b1], inliers[b0:b1] = np.nan, 0, 0
            for kf in kdir.glob(f"kf_{a.live}_*.npz"):  # this live's only (the folder is shared by the stage's lives)
                kv = float(kf.stem.removeprefix(f"kf_{a.live}_"))
                if vt[b0] - 1e-3 <= kv <= vt[b1 - 1] + 1e-3:
                    kf.unlink()
            print(f"  {s['index']}: dropped {vt[b0]:.2f}-{vt[b1 - 1]:.2f} (outline fits {scores})", flush=True)
        np.savez(f, vt=vt, poses=poses, status=status, inliers=inliers)
        print(f"segment {s['index']}: kept {kept}, dropped {dropped} frames", flush=True)


# -- shots ------------------------------------------------------------------------------------------------------------
def segments(live: str, lead: float) -> list[dict]:
    idx = live_index(live)
    tl = idx["timelines"]
    out = []
    for i, s in enumerate(tl):
        end = tl[i + 1]["start"] if i + 1 < len(tl) else idx["duration"]
        out.append({"index": i, "timeline": s["timeline"], "label": s.get("label", ""), "kind": s.get("kind", ""),
                    "start": s["start"], "end": end, "vstart": s["start"] - lead, "vend": end - lead})
    return out


def cmd_shots(a):
    stream = stream_of(a.live)
    src = STORE / "archive" / "hls" / stream / "index.m3u8"
    segs = segments(a.live, a.lead)
    for s in segs:
        r = subprocess.run(["ffmpeg", "-hide_banner", "-ss", f"{s['vstart']:.3f}", "-t", f"{s['vend'] - s['vstart']:.3f}",
                            "-i", str(src), "-vf", "scale=320:180,select='gt(scene,0.25)',showinfo", "-an", "-f", "null", "-"],
                           capture_output=True, text=True)
        cuts = [round(s["vstart"] + float(x.split("pts_time:")[1].split()[0]), 3) for x in r.stderr.splitlines() if "pts_time:" in x]
        s["cuts"] = cuts
        print(f"  {s['index']} {s['label'][:30]:30s} {s['vstart']:8.2f}-{s['vend']:8.2f}: {len(cuts)} cuts")
    (work(a.live) / "shots.json").write_text(json.dumps({"stream": stream, "lead": a.lead, "segments": segs}, indent=1))


# -- anchors -----------------------------------------------------------------------------------------------------------
def cmd_anchor(a):
    pts = np.array(json.loads(Path(a.points).read_text()), float)
    img, obj = pts[:, :2].astype(np.float32), pts[:, 2:].astype(np.float32)
    best = None
    for fov in np.linspace(8, 100, 185):
        K = K_of(fov, FW, FH)
        ok, rv, tv = cv2.solvePnP(obj, img, K, None, flags=cv2.SOLVEPNP_SQPNP)
        proj, _ = cv2.projectPoints(obj, rv, tv, K, None)
        err = float(np.sqrt(((proj[:, 0] - img) ** 2).sum(1).mean()))
        if best is None or err < best[0]:
            best = (err, fov, rv, tv)
    err, fov, rv, tv = best
    R, _ = cv2.Rodrigues(rv)
    pose = from_cv(R, tv, fov)
    K = K_of(fov, FW, FH)
    proj, _ = cv2.projectPoints(obj, rv, tv, K, None)
    print(f"rms {err:.1f} px (1080p), fov {fov:.1f}, position {np.round(pose[:3], 2)}")
    for p, q in zip(img, proj[:, 0]):
        print(f"  {p.round(0)} -> off by {np.round(q - p, 1)}")
    wdir = work(a.live)
    path = wdir / "anchors.json"
    anchors = json.loads(path.read_text()) if path.exists() else []
    anchors = [x for x in anchors if abs(x["time"] - a.time) > 1e-3] + [{"time": a.time, "pose": pose.tolist(), "rms": err}]
    path.write_text(json.dumps(sorted(anchors, key=lambda x: x["time"]), indent=1))
    if a.port:
        overlay(Renderer(a.port), stream_of(a.live), a.time, a.time + a.lead, pose, wdir / f"anchor_{a.time:.2f}.png")


def overlay(r: Renderer, stream: str, v: float, t: float, pose, path: Path):
    """The screens' outline (red) over the frame at that pose."""
    from PIL import Image
    fr = read_frames(stream, v, 1)[0].copy()
    _, _, ok = r.uv(t, pose)
    e = cv2.dilate(cv2.Canny((ok * 255).astype(np.uint8), 50, 150), np.ones((2, 2), np.uint8)) > 0
    fr[e] = [255, 0, 0]
    Image.fromarray(fr).save(path)


# -- tracking ----------------------------------------------------------------------------------------------------------
def thumb(frame):
    """A small edge picture for ranking keyframes (lighting changes less of it than of the colours)."""
    g = cv2.cvtColor(cv2.resize(frame, (160, 90), interpolation=cv2.INTER_AREA), cv2.COLOR_RGB2GRAY).astype(np.float32)
    m = cv2.resize(np.hypot(cv2.Sobel(g, cv2.CV_32F, 1, 0), cv2.Sobel(g, cv2.CV_32F, 0, 1)), (40, 22), interpolation=cv2.INTER_AREA)
    m = m.ravel() - m.mean()
    return m / (np.linalg.norm(m) + 1e-6)


class Keyframes:
    """Solved frames kept for re-finding the camera after a cut: frame, pose and the static depth at it."""

    def __init__(self, path: Path):
        self.path = path
        path.mkdir(parents=True, exist_ok=True)
        self.items = []
        for f in sorted(path.glob("kf_*.npz")):
            if ".tmp" in f.name:
                f.unlink()
                continue
            try:
                z = np.load(f)
                self.items.append({"v": float(z["v"]), "pose": z["pose"], "small": z["small"], "thumb": thumb(z["small"]), "file": f})
            except Exception:  # noqa: BLE001  (cut short by a killed run)
                f.unlink()

    def add(self, v, frame, pose, depth, live=""):
        small = cv2.resize(frame, (320, 180), interpolation=cv2.INTER_AREA)
        f = self.path / f"kf_{live}_{v:09.3f}.npz"  # the live in the name: lives on a stage share the folder
        tmp = f.with_suffix(".tmp.npz")
        with np.errstate(over="ignore"):
            np.savez_compressed(tmp, v=v, pose=pose, frame=frame, depth=np.minimum(depth, 6e4).astype(np.float16), small=small,
                                live=live)
        tmp.rename(f)
        self.items.append({"v": v, "pose": pose, "small": small, "thumb": thumb(small), "file": f})

    def candidates(self, frame, k=4, since=0, shortlist=12):
        """Among keyframes from index `since` on: the shortlist closest by edge thumbnail, then the k with the most
        low-res LoFTR matches."""
        pool = self.items[since:]
        if not pool:
            return []
        small = cv2.resize(frame, (320, 180), interpolation=cv2.INTER_AREA)
        th = thumb(small)
        pool = sorted(pool, key=lambda it: -float(th @ it["thumb"]))[:shortlist]
        scored = [(len(loftr(small, it["small"], conf=0.5)[0]), it) for it in pool]
        scored.sort(key=lambda s: -s[0])
        return [it for n, it in scored[:k] if n >= 15]

    def load(self, it):
        z = np.load(it["file"])
        return z["frame"], z["pose"], z["depth"].astype(np.float32)


def cmd_track(a):
    wdir = work(a.live)
    shots = json.loads((wdir / "shots.json").read_text())
    stream, lead = shots["stream"], shots["lead"]
    anchors = json.loads((wdir / "anchors.json").read_text()) if (wdir / "anchors.json").exists() else []
    r = Renderer(a.port)
    kfs = Keyframes(wdir.parent / f"keyframes-{live_index(a.live)['stage']}")  # shared by the lives on a stage
    want = {int(x) for x in a.segments.split(",")} if a.segments else None
    for s in shots["segments"]:
        if want is not None and s["index"] not in want:
            continue
        if s["timeline"] in NO_SCREENS:
            continue
        track_segment(a, r, kfs, stream, lead, s, anchors, wdir)


def track_segment(a, r, kfs, stream, lead, s, anchors, wdir):
    """Every shot of the segment, seeded from an anchor, a neighbouring shot across its cut or a keyframe, then
    tracked frame to frame both ways. Passes repeat while a pass solves a new shot."""
    out = wdir / f"poses_{s['index']:02d}.npz"
    n = int(round((s["vend"] - s["vstart"]) * FPS))
    vt = s["vstart"] + np.arange(n) / FPS
    poses = np.full((n, 8), np.nan)
    status = np.zeros(n, np.int8)  # 0 unsolved, 1 tracked, 2 anchor, 3 across a cut or from a keyframe, 4 from the members
    inliers = np.zeros(n, np.int32)
    if out.exists() and not a.redo:
        z = np.load(out)
        poses[:], status[:], inliers[:] = z["poses"], z["status"], z["inliers"]
    bounds = [0] + sorted({int(round((c - s["vstart"]) * FPS)) for c in s["cuts"] if 0 < (c - s["vstart"]) * FPS < n}) + [n]
    shots = list(zip(bounds[:-1], bounds[1:]))
    print(f"segment {s['index']} {s['label'][:40]}: {n} frames, {len(shots)} shots", flush=True)
    seg_anchors = [(int(round((x["time"] - s["vstart"]) * FPS)), np.array(x["pose"])) for x in anchors
                   if s["vstart"] <= x["time"] < s["vend"]]
    for i, p in seg_anchors:
        if status[i] != 2:
            poses[i], status[i], inliers[i] = p, 2, 999
    t_start = time.time()
    depth_cache = {}

    def depth_at(i):
        if i not in depth_cache:
            if len(depth_cache) > 64:
                depth_cache.clear()
            depth_cache[i] = r.depth(vt[i] + lead, poses[i], static=True)
        return depth_cache[i]

    def frame_at(i):
        return read_frames(stream, vt[i], 1)[0]

    # the neighbouring segments' edge frames: a segment change isn't always a cut
    edges = []
    for nb_i, edge in ((s["index"] - 1, -1), (s["index"] + 1, 0)):
        f = wdir / f"poses_{nb_i:02d}.npz"
        if f.exists():
            z = np.load(f)
            if z["status"][edge] > 0:
                edges.append((float(z["vt"][edge]), z["poses"][edge], 0 if edge == -1 else n - 1))
    for ev, ep, mine in edges:
        if status[mine] == 0:
            ed = r.depth(ev + lead, ep, static=True)
            p, k, rms = pose_from(read_frames(stream, ev, 1)[0], ep, ed, frame_at(mine))
            if p is not None and rms < 2.0:
                poses[mine], status[mine], inliers[mine] = p, 3, k
                print(f"  seeded from the neighbouring segment at {vt[mine]:.2f} ({k} inliers)", flush=True)
    tried = set()  # shots whose neighbours across the cut were tried
    rejected = set()  # shots whose camera failed the outline check: not tried again this run
    kf_tried = {}  # shot -> keyframes it was tried against
    progress = True
    while progress:
        progress = False
        # a shot where tracking was lost part-way (a cut the scene score missed) splits there
        split = []
        for b0, b1 in shots:
            run = status[b0:b1] > 0
            if run.any() and not run.all():
                edges_ = [b0] + [b0 + k for k in range(1, b1 - b0) if run[k] != run[k - 1]] + [b1]
                split += list(zip(edges_[:-1], edges_[1:]))
            else:
                split.append((b0, b1))
        shots = split
        for b0, b1 in shots:
            if (status[b0:b1] > 0).any() or (b0, b1) in rejected:
                continue
            seed = None
            # across the cut: the screens' content carries over from the neighbouring shot's edge frame
            if (b0, b1, "nb") not in tried:
                tried.add((b0, b1, "nb"))
                for nb, mine in ((b0 - 1, b0), (b1, b1 - 1)):
                    if 0 <= nb < n and status[nb] > 0:
                        p, k, rms = pose_from(frame_at(nb), poses[nb], depth_at(nb), frame_at(mine))
                        if p is not None and rms < 2.0:
                            poses[mine], status[mine], inliers[mine], seed = p, 3, k, mine
                            break
            since = kf_tried.get((b0, b1), 0)
            if seed is None and len(kfs.items) > since:
                kf_tried[(b0, b1)] = len(kfs.items)  # next time only against keyframes added since
                for j in sorted({0, (b1 - b0) // 2, b1 - b0 - 1}):
                    probe = frame_at(b0 + j)
                    for it in kfs.candidates(probe, since=since):
                        kf, kp, kd = kfs.load(it)
                        p, k, rms = pose_from(kf, kp, kd, probe, min_inliers=60)
                        if p is not None and rms < 2.0:
                            poses[b0 + j], status[b0 + j], inliers[b0 + j], seed = p, 3, k, b0 + j
                            break
                    if seed is not None:
                        break
            # the members: their silhouettes against their recorded joints, then LoFTR against the viewer's render
            if seed is None and (b0, b1, "members") not in tried:
                tried.add((b0, b1, "members"))
                for j in [(b1 - b0) // 2]:  # the middle frame (a search takes a minute or more)
                    tj = vt[b0 + j] + lead
                    res = search_members(r, tj, frame_at(b0 + j), r.joints(tj))
                    if res is not None:
                        p, k, rms = res
                        poses[b0 + j], status[b0 + j], inliers[b0 + j], seed = p, 4, k, b0 + j
                        print(f"  {vt[b0 + j]:.2f}: found from the members ({k} inliers)", flush=True)
                        break
            if seed is None:
                continue
            frames = read_frames(stream, vt[b0], b1 - b0)
            shot = (b0, b1)
            b1 = b0 + len(frames)  # a short read near the stream's end
            if not b0 <= seed < b1:
                rejected.add(shot)
                continue
            for direction in (1, -1):
                # matched against a reference frame (its depth rendered once) until the overlap thins, then re-keyed
                ref = seed
                ref_n = None
                i = seed
                while b0 <= i + direction < b1:
                    j = i + direction
                    if status[j] > 0:
                        break
                    p, k, rms = pose_from(frames[ref - b0], poses[ref], depth_at(ref), frames[j - b0])
                    weak = p is None or rms > 2.5 or (ref_n and k < 0.5 * ref_n) or abs(j - ref) > 30
                    if weak and ref != i:
                        ref, ref_n = i, None
                        p, k, rms = pose_from(frames[ref - b0], poses[ref], depth_at(ref), frames[j - b0])
                    if p is None or rms > 2.5 or abs(p[7] - poses[i][7]) > 8:
                        print(f"  lost at {vt[j]:.2f} ({k} inliers)", flush=True)
                        break
                    ref_n = ref_n or k
                    poses[j], status[j], inliers[j] = p, 1, k
                    i = j
                    if j % 150 == 0:
                        print(f"    {vt[j]:.2f}: {k} inliers, fov {p[7]:.1f} ({time.time() - t_start:.0f}s)", flush=True)
            got = np.nonzero(status[b0:b1] > 0)[0]
            # a seed or a track gone wrong shows as the members' outline missing theirs (cross-cut matches can
            # pair a close-up's members with a wide shot's); without members to tell by, only an anchor counts
            if not (status[b0:b1] == 2).any():
                probes = sorted({b0 + int(got[len(got) // 4]), b0 + int(got[len(got) // 2]), b0 + int(got[3 * len(got) // 4])})
                scores = [check_pose(r, vt[i] + lead, frames[i - b0], poses[i]) for i in probes]
                known = [x for x in scores if x is not None]
                if not known or sum(known) * 2 <= len(known):
                    print(f"  shot {vt[b0]:.2f}-{vt[b1 - 1]:.2f}: camera rejected (outline fits {scores})", flush=True)
                    poses[shot[0]:shot[1]], status[shot[0]:shot[1]], inliers[shot[0]:shot[1]] = np.nan, 0, 0
                    rejected.add(shot)
                    continue
            for j in got[:: int(FPS)]:
                kfs.add(float(vt[b0 + j]), frames[j], poses[b0 + j], depth_at(b0 + j), live=a.live)
            progress = True
            np.savez(out, vt=vt, poses=poses, status=status, inliers=inliers)
            print(f"  shot {vt[b0]:.2f}-{vt[b1 - 1]:.2f}: {len(got)}/{b1 - b0} frames; segment {(status > 0).mean():.0%} "
                  f"({time.time() - t_start:.0f}s)", flush=True)
    missing = [(round(vt[b0], 2), round(vt[b1 - 1], 2)) for b0, b1 in shots if not (status[b0:b1] > 0).any()]
    if missing:
        print(f"  {len(missing)} shots without a camera: {missing}", flush=True)
    np.savez(out, vt=vt, poses=poses, status=status, inliers=inliers)


# -- the screen layout ----------------------------------------------------------------------------------------------
class Canvas:
    """The venue screens (screens.json "venue") rasterized onto the 1280 x 720 movie: per texel, the 3D point it shows
    on each screen that uses it (layers: two screens can share texels, as the two stand ribbons do), its uv1, and the
    material's shading (AO, dot-mask overlay, reflection), in the viewer's (three.js) space."""

    def __init__(self, live: str):
        d = json.loads((STORE / "live" / live / "screens.json").read_text())
        self.layers = []  # [(xyz HxWx3, mask HxW)]
        uv1map = np.zeros((CH, CW, 2), np.float32)
        mat = None
        for sc in d["venue"]["screens"]:
            P = np.array(sc["mesh"]["position"], float).reshape(-1, 3)
            M = np.array(sc["matrix"], float).reshape(4, 4).T
            Pw = (M @ np.c_[P, np.ones(len(P))].T).T[:, :3] * [-1, 1, 1]  # Unity -> three: x negated
            uv = np.array(sc["mesh"]["uv"], float).reshape(-1, 2)
            uv1 = np.array(sc["mesh"].get("uv1") or [0, 0] * len(P), float).reshape(-1, 2)
            mat = mat or next(m for m in sc["materials"] if m)
            for sub in sc["mesh"]["index"]:
                for tri in np.array(sub).reshape(-1, 3):
                    self._raster(uv[tri], Pw[tri], uv1[tri], uv1map)
        self.uv1 = uv1map
        self.mat = mat
        tex = {k: STORE / "live" / live / v["file"] for k, v in d["textures"].items()}
        from PIL import Image
        img = lambda name: np.asarray(Image.open(tex[name]).convert("RGB"), np.float32) / 255
        # textures as the viewer samples them (flipY: row 0 is v = 1)
        self.ao = cv2.resize(img(mat["tex"]["_ScreenAOTex"][0]), (CW, CH), interpolation=cv2.INTER_AREA)
        refl = img(mat["tex"]["_ReRrangeTex"][0])
        rh, rw = refl.shape[:2]
        mx = (np.clip(uv1map[..., 0], 0, 1) * (rw - 1)).astype(np.float32)
        my = ((1 - np.clip(uv1map[..., 1], 0, 1)) * (rh - 1)).astype(np.float32)
        ref_col = np.array(mat["colors"].get("_RefColor", [0, 0, 0, 1])[:3], np.float32)
        self.refl = cv2.remap(refl, mx, my, cv2.INTER_LINEAR) * ref_col
        dots = img(mat["tex"]["_ScreenDotAlphaTexture"][0])
        o = np.array(mat["colors"].get("_DisplayOverlayColor", [1, 1, 1, 1])[:3], np.float32)
        o = np.where(o <= 0.0031308, o * 12.9232101, 1.055 * np.abs(o) ** (1 / 2.4) - 0.055)
        a = dots * mat["floats"].get("_MovieAlpha", 1.0)
        ov = np.where(a <= 0.5, 2 * a * o, 1 - 2 * (1 - a) * (1 - o))
        self.overlay = ov.reshape(-1, 3).mean(0)  # the dots average out at the broadcast's resolution
        self.gain = np.maximum(self.ao * self.overlay, 0.05)  # movie -> screen
        self.covered = np.zeros((CH, CW), bool)
        for _, m in self.layers:
            self.covered |= m

    def _raster(self, uv, P, uv1, uv1map):
        px = np.stack([uv[:, 0] * CW, (1 - uv[:, 1]) * CH], 1)
        x0, y0 = np.floor(px.min(0)).astype(int)
        x1, y1 = np.ceil(px.max(0)).astype(int)
        x0, y0, x1, y1 = max(x0, 0), max(y0, 0), min(x1, CW), min(y1, CH)
        if x1 <= x0 or y1 <= y0:
            return
        gx, gy = np.meshgrid(np.arange(x0, x1) + 0.5, np.arange(y0, y1) + 0.5)
        a, b, c = px
        den = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
        if abs(den) < 1e-9:
            return
        l0 = ((b[1] - c[1]) * (gx - c[0]) + (c[0] - b[0]) * (gy - c[1])) / den
        l1 = ((c[1] - a[1]) * (gx - c[0]) + (a[0] - c[0]) * (gy - c[1])) / den
        l2 = 1 - l0 - l1
        inside = (l0 >= -1e-4) & (l1 >= -1e-4) & (l2 >= -1e-4)
        if not inside.any():
            return
        xyz = l0[..., None] * P[0] + l1[..., None] * P[1] + l2[..., None] * P[2]
        for layer in self.layers + [None]:
            if layer is None:
                layer = (np.zeros((CH, CW, 3), np.float32), np.zeros((CH, CW), bool))
                self.layers.append(layer)
            lx, lm = layer
            reg = lm[y0:y1, x0:x1]
            free = inside & ~reg
            if free.sum() == inside.sum():  # all free in this layer
                lx[y0:y1, x0:x1][inside] = xyz[inside]
                reg[inside] = True
                break
        uvi = l0[..., None] * uv1[0] + l1[..., None] * uv1[1] + l2[..., None] * uv1[2]
        uv1map[y0:y1, x0:x1][inside] = uvi[inside]


def observe_frame(cv: Canvas, frame, pose, uvpass, margin=6, cut=None):
    """What a frame (1920 x 1080 RGB) shows of the movie: canvas RGB (0-1, the screens' shading divided out) and a
    weight (0 where not seen; more video pixels per texel weigh more). uvpass: the render's (u, v, ok) at the pose
    (W x H), without the members: a texel counts where the render shows that very texel there, `margin` render pixels
    clear of anything in front (truss, lights: their modelled outline can be a little off the broadcast's). cut: the
    members as the frame itself shows them (FW x FH bool, members_cut), skipped too: the viewer's members stand where
    the recording puts them, which isn't always where the broadcast shows them (#304), and masking by theirs painted
    the real ones onto the screen and left holes where the viewer had one."""
    u_r, v_r, ok_r = uvpass
    clear = cv2.erode(ok_r.astype(np.uint8), np.ones((2 * margin + 1, 2 * margin + 1), np.uint8)) > 0
    best_w = np.zeros((CH, CW), np.float32)
    out = np.zeros((CH, CW, 3), np.float32)
    gy, gx = np.mgrid[0:CH, 0:CW]
    tu, tv = (gx + 0.5) / CW, 1 - (gy + 0.5) / CH
    for xyz, m in cv.layers:
        X = xyz[m]
        xy, z = project(X, pose, FW, FH)
        inframe = (z > 0.3) & (xy[:, 0] >= 1) & (xy[:, 0] < FW - 2) & (xy[:, 1] >= 1) & (xy[:, 1] < FH - 2)
        dx = np.clip((xy[:, 0] * W / FW).astype(int), 0, W - 1)
        dy = np.clip((xy[:, 1] * H / FH).astype(int), 0, H - 1)
        same = (np.abs(u_r[dy, dx] - tu[m]) < 3.0 / CW) & (np.abs(v_r[dy, dx] - tv[m]) < 3.0 / CH)
        vis = inframe & clear[dy, dx] & same
        if cut is not None:
            vis &= ~cut[np.clip(xy[:, 1].astype(int), 0, FH - 1), np.clip(xy[:, 0].astype(int), 0, FW - 1)]
        mapx = np.full((CH, CW), -1, np.float32)
        mapy = np.full((CH, CW), -1, np.float32)
        mapx[m], mapy[m] = xy[:, 0], xy[:, 1]
        vmap = np.zeros((CH, CW), bool)
        vmap[m] = vis
        # video pixels per texel: the map's local stretch
        gxx = np.gradient(mapx, axis=1); gxy = np.gradient(mapx, axis=0)
        gyx = np.gradient(mapy, axis=1); gyy = np.gradient(mapy, axis=0)
        area = np.abs(gxx * gyy - gxy * gyx)
        w = np.where(vmap, np.clip(area, 0, 4.0) / 4.0, 0).astype(np.float32)
        w[vmap] = np.maximum(w[vmap], 1e-3)
        col = cv2.remap(frame, mapx, mapy, cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT).astype(np.float32) / 255
        better = w > best_w
        out[better] = col[better]
        best_w[better] = w[better]
    movie = np.clip((out - cv.refl) / cv.gain, 0, 1)
    movie[best_w <= 0] = 0
    return movie, best_w


class Writer:
    """Frames to a video file through ffmpeg (rgb24 in)."""

    def __init__(self, path: Path, w=CW, h=CH, pix="rgb24", codec=("-c:v", "libx264rgb", "-crf", "10", "-preset", "fast")):
        self.p = subprocess.Popen(["ffmpeg", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", pix, "-s", f"{w}x{h}",
                                   "-r", str(FPS), "-i", "-", *codec, str(path)], stdin=subprocess.PIPE)

    def write(self, a):
        self.p.stdin.write(np.ascontiguousarray(a).tobytes())

    def close(self):
        self.p.stdin.close()
        self.p.wait()


class Reader:
    """Frames of a video file (rgb24 or gray), forward."""

    def __init__(self, path: Path, w=CW, h=CH, pix="rgb24", start=0):
        self.w, self.h, self.c = w, h, 3 if pix == "rgb24" else 1
        self.p = subprocess.Popen(["ffmpeg", "-loglevel", "error", "-ss", f"{max(start - 0.25, 0) / FPS:.6f}", "-i", str(path),
                                   "-f", "rawvideo", "-pix_fmt", pix, "-"], stdout=subprocess.PIPE)

    def read(self):
        n = self.w * self.h * self.c
        b = self.p.stdout.read(n)
        if len(b) < n:
            return None
        a = np.frombuffer(b, np.uint8).reshape(self.h, self.w, self.c)
        return a if self.c == 3 else a[..., 0]

    def close(self):
        self.p.stdout.close()
        self.p.kill()
        self.p.wait()


def cmd_observe(a):
    """Per segment: obs_<i>.mkv (the movie as each frame shows it, 30 fps from the segment's start) and
    obsw_<i>.mkv (its weight, 0 = not seen)."""
    wdir = work(a.live)
    shots = json.loads((wdir / "shots.json").read_text())
    stream, lead = shots["stream"], shots["lead"]
    r = Renderer(a.port)
    cv = Canvas(a.live)
    want = {int(x) for x in a.segments.split(",")} if a.segments else None
    for s in shots["segments"]:
        if want is not None and s["index"] not in want:
            continue
        pf = wdir / f"poses_{s['index']:02d}.npz"
        if not pf.exists():
            continue
        z = np.load(pf)
        vt, poses, status = z["vt"], z["poses"], z["status"]
        out_rgb, out_w = wdir / f"obs_{s['index']:02d}.mkv", wdir / f"obsw_{s['index']:02d}.mkv"
        if out_rgb.exists() and not a.redo:
            continue
        wr = Writer(out_rgb)
        ww = Writer(out_w, pix="gray", codec=("-c:v", "ffv1"))
        t0 = time.time()
        chunk = 60  # 1080p frames: ~370 MB a chunk
        for c0 in range(0, len(vt), chunk):
            c1 = min(c0 + chunk, len(vt))
            need = status[c0:c1] > 0
            frames = read_frames(stream, vt[c0], c1 - c0, size=(FW, FH)) if need.any() else []
            for i in range(c0, c1):
                k = i - c0
                if status[i] > 0 and k < len(frames):
                    movie, w = observe_frame(cv, frames[k], poses[i], r.uv(vt[i] + lead, poses[i], static=True),
                                             cut=members_cut(frames[k]))
                    wr.write((movie * 255 + 0.5).astype(np.uint8))
                    ww.write(np.clip(w * 254 + 1, 0, 255).astype(np.uint8) * (w > 0))
                else:
                    wr.write(np.zeros((CH, CW, 3), np.uint8))
                    ww.write(np.zeros((CH, CW), np.uint8))
            print(f"  segment {s['index']}: {c1}/{len(vt)} frames ({time.time() - t0:.0f}s)", flush=True)
        wr.close()
        ww.close()


def cmd_compose(a):
    """Per segment: clip_<i>.mp4, the movie from the segment's start (H.264, 1280 x 720, 30 fps)."""
    wdir = work(a.live)
    shots = json.loads((wdir / "shots.json").read_text())
    want = {int(x) for x in a.segments.split(",")} if a.segments else None
    for s in shots["segments"]:
        if want is not None and s["index"] not in want:
            continue
        f_rgb, f_w = wdir / f"obs_{s['index']:02d}.mkv", wdir / f"obsw_{s['index']:02d}.mkv"
        if not f_rgb.exists():
            continue
        out = wdir / f"clip_{s['index']:02d}_{a.mode}.mp4"
        global MASK, MAX_HOLD
        MAX_HOLD = a.max_hold
        if a.panels:
            from PIL import Image
            MASK = wdir / "panels_mask.png"
            Image.fromarray(np.repeat(panel_mask(a.live, a.panels.split(","))[..., None], 3, 2)).save(MASK)
        (compose_motion if a.mode == "motion" else compose_stills)(f_rgb, f_w, out, s)
        print(f"  wrote {out}", flush=True)


def compose_motion(f_rgb, f_w, out, s, chunk=240):
    """Each texel from the nearest frame in time that saw it (forward and backward holds, the nearer wins)."""
    n = int(round((s["vend"] - s["vstart"]) * FPS))
    tmp = out.with_suffix(".parts")
    tmp.mkdir(exist_ok=True)
    # forward pass: for each chunk, the hold state at its start
    rr, rw = Reader(f_rgb), Reader(f_w, pix="gray")
    state = np.zeros((CH, CW, 3), np.uint8)
    age = np.full((CH, CW), 1 << 30, np.int64)
    starts = {}
    for i in range(n):
        if i % chunk == 0:
            starts[i] = (state.copy(), age.copy())
        c, w = rr.read(), rw.read()
        if c is None:
            n = i
            break
        seen = w > 0
        state[seen] = c[seen]
        age[seen] = 0
        age[~seen] += 1
    rr.close(); rw.close()
    # backward: chunks from the end; inside a chunk, frames forward (from its start state) and backward
    bstate = np.zeros((CH, CW, 3), np.uint8)
    bage = np.full((CH, CW), 1 << 30, np.int64)
    parts = []
    for c0 in sorted(starts, reverse=True):
        c1 = min(c0 + chunk, n)
        rr, rw = Reader(f_rgb, start=c0), Reader(f_w, pix="gray", start=c0)
        cs, ws = [], []
        for _ in range(c1 - c0):
            cs.append(rr.read()); ws.append(rw.read())
        rr.close(); rw.close()
        fst, fage = starts[c0][0].copy(), starts[c0][1].copy()
        fwd = []
        for c, w in zip(cs, ws):
            seen = w > 0
            fst[seen] = c[seen]
            fage[seen] = 0
            fage[~seen] += 1
            fwd.append((fst.copy(), fage.copy()))
        outs = [None] * len(cs)
        for k in range(len(cs) - 1, -1, -1):
            seen = ws[k] > 0
            bstate[seen] = cs[k][seen]
            bage[seen] = 0
            fs, fa = fwd[k]
            use_b = bage < fa
            o = fs.copy()
            o[use_b] = bstate[use_b]
            o[np.minimum(bage, fa) > MAX_HOLD * FPS] = 0  # not seen within MAX_HOLD s either way: off, not stale
            outs[k] = o
            bage[~seen] += 1
        part = tmp / f"{c0:07d}.mkv"
        wr = Writer(part, codec=("-c:v", "libx264rgb", "-crf", "8", "-preset", "fast"))
        for o in outs:
            wr.write(o)
        wr.close()
        parts.append(part)
    finalize(sorted(parts), out)


MAX_HOLD = 3.0  # s: compose --max-hold; a texel unseen for longer either way goes back to the screen's off look
MASK: Path | None = None  # compose --panels: everything outside these screens stays black (the screen's off look)


def panel_mask(live: str, panels: list[str]) -> np.ndarray:
    """The screen layout's texels on the named screens (screens.json venue paths' last part, e.g. Screen_Cycle)."""
    d = json.loads((STORE / "live" / live / "screens.json").read_text())
    m = np.zeros((CH, CW), np.uint8)
    for sc in d["venue"]["screens"]:
        if sc["path"].split("/")[-1] not in panels:
            continue
        uv = np.array(sc["mesh"]["uv"], float).reshape(-1, 2)
        for sub in sc["mesh"]["index"]:
            for tri in np.array(sub).reshape(-1, 3):
                pts = np.stack([uv[tri, 0] * CW, (1 - uv[tri, 1]) * CH], 1)
                cv2.fillConvexPoly(m, np.round(pts * 8).astype(np.int32), 255, shift=3)
    return m


def finalize(parts, out):
    lst = out.with_suffix(".txt")
    lst.write_text("".join(f"file '{p}'\n" for p in parts))
    masking = ["-loop", "1", "-i", str(MASK), "-filter_complex", "[0:v][1:v]blend=all_mode=multiply:shortest=1"] if MASK else []
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(lst), *masking, "-c:v", "libx264",
                    "-profile:v", "main", "-pix_fmt", "yuv420p", "-crf", "18", "-preset", "slow", "-movflags", "+faststart",
                    "-an", str(out)], check=True)


def compose_stills(f_rgb, f_w, out, s, spacing=4.0, fade=0.5):
    """The best-covered frames held and faded between (holes from the neighbouring stills)."""
    n = int(round((s["vend"] - s["vstart"]) * FPS))
    rr, rw = Reader(f_rgb), Reader(f_w, pix="gray")
    score = []
    for i in range(n):
        c, w = rr.read(), rw.read()
        if c is None:
            break
        score.append(float((w.astype(np.float32) / 255).sum()))
    rr.close(); rw.close()
    score = np.array(score)
    n = len(score)
    step_n = int(spacing * FPS)
    picks = []
    for b in range(0, n, step_n):
        seg = score[b:b + step_n]
        if len(seg) and seg.max() > 0:
            picks.append(b + int(np.argmax(seg)))
    if not picks:
        return
    stills = {}
    rr, rw = Reader(f_rgb), Reader(f_w, pix="gray")
    for i in range(n):
        c, w = rr.read(), rw.read()
        if i in picks:
            stills[i] = (c.copy(), w > 0)
    rr.close(); rw.close()
    # fill each still's holes from the nearest other stills
    filled = {}
    for i in picks:
        img, m = stills[i][0].copy(), stills[i][1].copy()
        for j in sorted(picks, key=lambda j: abs(j - i)):
            if j == i:
                continue
            add = stills[j][1] & ~m
            img[add] = stills[j][0][add]
            m |= add
        filled[i] = img.astype(np.float32)
    tmp = out.with_suffix(".parts")
    tmp.mkdir(exist_ok=True)
    part = tmp / "stills.mkv"
    wr = Writer(part, codec=("-c:v", "libx264rgb", "-crf", "8", "-preset", "fast"))
    mids = [(picks[k] + picks[k + 1]) / 2 for k in range(len(picks) - 1)]
    fn = fade * FPS
    for i in range(n):
        k = int(np.searchsorted(mids, i))
        img = filled[picks[k]]
        # fade into the next still around the midpoint
        if k < len(mids) and i > mids[k] - fn / 2:
            t = min(1.0, (i - (mids[k] - fn / 2)) / fn)
            img = img * (1 - t) + filled[picks[k + 1]] * t
        wr.write(np.clip(img, 0, 255).astype(np.uint8))
    wr.close()
    finalize([part], out)


def cmd_export(a):
    """The composed clips into the local store's live/screen/ as recon-<live>-<NN>.mp4, which export_live_screens.py
    puts on the venue's own screens (screens.json venue clips)."""
    import shutil
    wdir = work(a.live)
    dest = STORE / "live" / "screen"
    for f in sorted(wdir.glob(f"clip_*_{a.mode}.mp4")):
        seg = int(f.name.split("_")[1])
        out = dest / f"recon-{a.live}-{seg:02d}.mp4"
        shutil.copyfile(f, out)
        print(f"  {out}")
    print(f"now: uv run python -I scripts/export_live_screens.py {STORE / 'live' / a.live}")


def main():
    import faulthandler, signal
    faulthandler.register(signal.SIGUSR1)  # kill -USR1: where a long run is
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    for name in ("shots", "anchor", "track", "verify", "observe", "compose", "export"):
        p = sub.add_parser(name)
        p.add_argument("live")
        p.add_argument("--lead", type=float, default=0.23)
        p.add_argument("--port", type=int, default=8765)
        if name == "anchor":
            p.add_argument("--time", type=float, required=True)
            p.add_argument("--points", required=True)
        if name in ("track", "verify", "observe", "compose"):
            p.add_argument("--segments")
            p.add_argument("--redo", action="store_true")
        if name == "compose":
            p.add_argument("--panels", help="only these screens, e.g. Screen_Cycle,Stairs (the rest stays off)")
            p.add_argument("--max-hold", type=float, default=3.0, help="seconds a texel is held from the nearest frame that saw it")
        if name in ("compose", "export"):
            p.add_argument("--mode", choices=("stills", "motion"), default="motion")
    a = ap.parse_args()
    {"shots": cmd_shots, "anchor": cmd_anchor, "track": cmd_track, "verify": cmd_verify, "observe": cmd_observe,
     "compose": cmd_compose, "export": cmd_export}[a.cmd](a)


if __name__ == "__main__":
    main()
