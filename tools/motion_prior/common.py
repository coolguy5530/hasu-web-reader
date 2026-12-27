"""Shared pieces of the motion prior (M19): the fit's channels, the concerts' motion chunks and the film tracks.

The film fits (tools/movie/fit.py, tools/hikari/fit.py) write 22 Unity humanoid muscles per member and frame; the
Fes×LIVE recordings carry all 95 in the same HumanTrait order (hasu-web-reader scripts/unity_assets.py MUSCLE_NAMES),
so the two compare channel for channel. Nothing here writes outside Local/ and out/.
"""

import json
import os
import struct
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
LOCAL = ROOT / "Local" / "motion-prior"
OUT = ROOT / "out" / "motion-prior"
# The film's clock (MovieTakes.MovieSeconds): every dataset frame is resampled to it.
FPS = 24000 / 1001

# The fit's 22 channels, in its order (fit.py skeleton(): left arm, right arm, left leg, right leg, spine, head), as
# HumanTrait muscle indices (MovieDance.Dancer.Draw).
FIT_MUSCLES = [39, 40, 41, 42, 48, 49, 50, 51, 21, 22, 23, 24, 29, 30, 31, 32, 0, 1, 2, 12, 13, 14]
FIT_NAMES = [
    "L arm down-up", "L arm front-back", "L arm twist", "L forearm stretch",
    "R arm down-up", "R arm front-back", "R arm twist", "R forearm stretch",
    "L leg front-back", "L leg in-out", "L leg twist", "L knee stretch",
    "R leg front-back", "R leg in-out", "R leg twist", "R knee stretch",
    "spine front-back", "spine left-right", "spine twist",
    "head nod", "head tilt", "head turn",
]
# The root channels after the muscles: yaw rate (deg/s), the body's speed forward and sideways in her own heading (m/s)
# and its height (m): bodyPosition times her costume's humanScale (export.py), the film tracks' metres.
ROOT_NAMES = ["yaw rate", "forward speed", "sideways speed", "body height"]
CHANNEL_NAMES = FIT_NAMES + ROOT_NAMES
# The channels by body part, for summaries.
GROUPS = {"arms": range(0, 8), "legs": range(8, 16), "spine": range(16, 19), "head": range(19, 22),
          "turning, travel": range(22, 25)}
# The 55 body muscles' names (HumanTrait.MuscleName), for the statistics of the muscles the fit doesn't drive.
BODY_NAMES = [
    "Spine Front-Back", "Spine Left-Right", "Spine Twist Left-Right",
    "Chest Front-Back", "Chest Left-Right", "Chest Twist Left-Right",
    "UpperChest Front-Back", "UpperChest Left-Right", "UpperChest Twist Left-Right",
    "Neck Nod Down-Up", "Neck Tilt Left-Right", "Neck Turn Left-Right",
    "Head Nod Down-Up", "Head Tilt Left-Right", "Head Turn Left-Right",
    "Left Eye Down-Up", "Left Eye In-Out", "Right Eye Down-Up", "Right Eye In-Out",
    "Jaw Close", "Jaw Left-Right",
    "Left Upper Leg Front-Back", "Left Upper Leg In-Out", "Left Upper Leg Twist In-Out",
    "Left Lower Leg Stretch", "Left Lower Leg Twist In-Out",
    "Left Foot Up-Down", "Left Foot Twist In-Out", "Left Toes Up-Down",
    "Right Upper Leg Front-Back", "Right Upper Leg In-Out", "Right Upper Leg Twist In-Out",
    "Right Lower Leg Stretch", "Right Lower Leg Twist In-Out",
    "Right Foot Up-Down", "Right Foot Twist In-Out", "Right Toes Up-Down",
    "Left Shoulder Down-Up", "Left Shoulder Front-Back",
    "Left Arm Down-Up", "Left Arm Front-Back", "Left Arm Twist In-Out",
    "Left Forearm Stretch", "Left Forearm Twist In-Out", "Left Hand Down-Up", "Left Hand In-Out",
    "Right Shoulder Down-Up", "Right Shoulder Front-Back",
    "Right Arm Down-Up", "Right Arm Front-Back", "Right Arm Twist In-Out",
    "Right Forearm Stretch", "Right Forearm Twist In-Out", "Right Hand Down-Up", "Right Hand In-Out",
]
# Left and right channel pairs among the fit's 22 (for symmetry).
PAIRS = [(i, i + 4) for i in range(4)] + [(i, i + 4) for i in range(8, 12)]
# The muscles MovieDance derives from the fitted ones instead of fitting them (Dancer.Draw): shoulders from the arm,
# the foot from the knee, chest and upper chest from the spine.
DERIVED = {37: "L shoulder down-up", 38: "L shoulder front-back", 46: "R shoulder down-up",
           47: "R shoulder front-back", 26: "L foot up-down", 34: "R foot up-down", 3: "chest front-back",
           4: "chest left-right", 5: "chest twist", 6: "upper chest front-back", 7: "upper chest left-right",
           8: "upper chest twist"}

CHARACTERS = {1021: "Kozue", 1022: "Tsuzuri", 1023: "Megumi", 1031: "Kaho", 1032: "Sayaka", 1033: "Rurino",
              1041: "Ginko", 1042: "Kosuzu", 1043: "Hime", 1051: "Izumi", 1052: "Ceras"}
# The film tracks' casts, in their rows' order (HanaSakebaPerformance.Outfits by calibrate.OUTFITS; Hikari's README).
CASTS = {
    "hanasakeba": [1031, 1021, 1041, 1032, 1022, 1042, 1033, 1023, 1043, 1051, 1052],
    "hikari": [1031, 1032, 1033, 1041, 1042, 1043, 1051, 1052],
}


def load_dataset():
    """export.py's dataset: body muscles and root channels (memory-mapped), and its spans."""
    d = LOCAL / "dataset"
    return (np.load(d / "body.npy", mmap_mode="r"), np.load(d / "root.npy", mmap_mode="r"),
            json.loads((d / "segments.json").read_text()))


def span_channels(body, root, segment) -> np.ndarray:
    """A span's 26 channels: the fit's 22 muscles (in muscle units) and the root's four."""
    a, n = segment["offset"], segment["frames"]
    return np.c_[body[a : a + n][:, FIT_MUSCLES] / 1000.0, root[a : a + n]]


def asset_store() -> Path:
    """HASU_ASSET_STORE, else the hasu-web-reader checkout's public/assets (AssetStore.Root's order)."""
    if os.environ.get("HASU_ASSET_STORE"):
        return Path(os.environ["HASU_ASSET_STORE"])
    checkout = os.environ.get("HASU_WEB_READER") or Path.home() / "github" / "hasu-web-reader"
    return Path(checkout) / "public" / "assets"


def read_chunk(path: Path) -> dict:
    """One LLM1 motion chunk (hasu-web-reader src/live/motion.ts parseChunk): character id -> (time[n],
    position[n, 3], rotation[n, 4] as x y z w, muscles[n, 95] as int16 x1000)."""
    b = path.read_bytes()
    if b[:4] != b"LLM1":
        raise ValueError(f"{path}: not a motion chunk")
    members = struct.unpack_from("<H", b, 6)[0]
    o = 16
    out = {}
    for _ in range(members):
        cid, _, n = struct.unpack_from("<HHI", b, o)
        o += 8
        t = np.frombuffer(b, "<f4", n, o)
        o += 4 * n
        pos = np.frombuffer(b, "<f4", 3 * n, o).reshape(n, 3)
        o += 12 * n
        rot = np.frombuffer(b, "<f4", 4 * n, o).reshape(n, 4)
        o += 16 * n
        mus = np.frombuffer(b, "<i2", 95 * n, o).reshape(n, 95)
        o = (o + 190 * n + 3) & ~3
        out[cid] = (t, pos, rot, mus)
    return out


def read_track(path: Path, members: int | None = None) -> dict:
    """A film dance track (HSD1/HSD2/HSD3, tools/movie/fit.py and tools/hikari/fit.py): per frame and member the
    stage x and z (m), yaw (deg), the 22 fitted muscles and whether she's shown. members defaults to the cast of the
    song the file is named after."""
    b = path.read_bytes()
    magic = b[:4].decode("ascii", "replace")
    if members is None:
        song = next((k for k in CASTS if k in path.name), None)
        if song is None:
            raise ValueError(f"{path.name}: pass --members (no known song in the name)")
        members = len(CASTS[song])
    data = np.frombuffer(b, "<f4", offset=4)
    row, camera = {"HSD1": (26, 0), "HSD2": (34, 4), "HSD3": (34, 6)}[magic]
    stride = members * row + camera
    tail = data.size % stride
    if tail and magic == "HSD3" and tail == members * 5:
        data = data[: -tail]  # the limb lengths the earlier HSD3 tracks carried after their frames
    elif tail:
        raise ValueError(f"{path.name}: {data.size} floats aren't frames of {stride}")
    rows = data.reshape(-1, stride)[:, : members * row].reshape(-1, members, row)
    return {"format": magic, "xz": rows[:, :, :2], "yaw": rows[:, :, 2], "muscles": rows[:, :, 3:25],
            "shown": rows[:, :, 25] > 0.5}


def yaw_of(rot: np.ndarray) -> np.ndarray:
    """Heading (rad, about Unity's up axis) of x y z w quaternions: where their forward (0, 0, 1) points."""
    x, y, z, w = rot[..., 0], rot[..., 1], rot[..., 2], rot[..., 3]
    fx = 2 * (x * z + w * y)
    fz = 1 - 2 * (x * x + y * y)
    return np.arctan2(fx, fz)


def root_channels(t: np.ndarray, xz: np.ndarray, yaw: np.ndarray, height: np.ndarray | None = None) -> np.ndarray:
    """The four root channels of a contiguous span at times t: yaw rate (deg/s), speed forward and sideways in her own
    heading, height (zeros if not given). Yaw is in radians, unwrapped or not."""
    yaw = np.unwrap(yaw)
    rate = np.rad2deg(np.gradient(yaw, t))
    v = np.gradient(xz, t, axis=0)
    c, s = np.cos(yaw), np.sin(yaw)
    forward = v[:, 0] * s + v[:, 1] * c
    side = v[:, 0] * c - v[:, 1] * s
    return np.stack([rate, forward, side, np.zeros_like(rate) if height is None else height], -1)
