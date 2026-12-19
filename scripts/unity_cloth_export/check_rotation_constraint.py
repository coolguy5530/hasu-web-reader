"""Check the RotationConstraint model src/engine/cloth.ts (RotationConstraints) uses against Unity's own results.

RotationConstraintOracle.cs (a BundleProbe play-mode test) has Unity evaluate random constraint setups and writes
them out; this replays each with the model and prints how far it lands from Unity, in degrees:
  HASU_RC_OUT=/tmp/rc_oracle.json Unity -batchmode -projectPath <BundleProbe> -runTests -testPlatform PlayMode \
      -testFilter RotationConstraintOracle -testResults <xml> -logFile <log>
  uv run --with numpy python -I scripts/unity_cloth_export/check_rotation_constraint.py /tmp/rc_oracle.json

The model: the sources' world rotations summed by their normalized weights (signs aligned, normalized), times
Euler(offset), into the parent's space, then lerped (normalized) from Euler(rest) by the weight; the axes it doesn't
affect keep the node's current Euler angles (ZXY). Exact for one or two sources (all the game's costumes use) with
every axis affected. With some axes left alone, the oracle's random setups (any angle up to 180 deg) match where
Unity reads both rotations' Euler angles on the same solution, about 60% of them; in the rest it takes the other
one (x -> 180 - x), by a rule not worked out. The game's skirt constraints turn a node a few tens of degrees from
its rest, where the two agree (Ceras's seated skirt matches Unity exactly). Three or more sources blend some other
way (not needed).
"""
import json
import sys

import numpy as np


def qmul(a, b):
    ax, ay, az, aw = a
    bx, by, bz, bw = b
    return np.array([aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx,
                     aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz])


def qinv(a):
    return np.array([-a[0], -a[1], -a[2], a[3]])


def qaxis(axis, deg):
    r = np.radians(deg) / 2
    v = np.zeros(3)
    v["xyz".index(axis)] = 1
    return np.array([*(v * np.sin(r)), np.cos(r)])


def euler(e):
    """Quaternion.Euler: z, then x, then y."""
    return qmul(qaxis("y", e[1]), qmul(qaxis("x", e[0]), qaxis("z", e[2])))


def to_euler(q):
    x, y, z, w = q / np.linalg.norm(q)
    ex = np.degrees(np.arcsin(np.clip(2 * (w * x - y * z), -1, 1)))
    ey = np.degrees(np.arctan2(2 * (w * y + x * z), 1 - 2 * (x * x + y * y)))
    ez = np.degrees(np.arctan2(2 * (w * z + x * y), 1 - 2 * (x * x + z * z)))
    return np.array([ex, ey, ez])


def nlerp(a, b, t):
    if np.dot(a, b) < 0:
        b = -b
    r = a * (1 - t) + b * t
    return r / np.linalg.norm(r)


def model(c, start):
    acc = np.zeros(4)
    for q, w in zip(c["sources"], c["weights"]):
        q = np.array(q)
        acc += (-q if np.dot(acc, q) < 0 else q) * w
    target = qmul(acc / np.linalg.norm(acc), euler(c["offset"]))
    out = nlerp(euler(c["rest"]), qmul(qinv(np.array(c["parent"])), target), c["weight"])
    if c["axes"] != 7:
        e, s = to_euler(out), to_euler(np.array(start))
        out = euler(np.array([e[k] if c["axes"] >> k & 1 else s[k] for k in range(3)]))
    return out


def angle(a, b):
    return np.degrees(2 * np.arccos(min(1.0, abs(float(np.dot(a, b))))))


cases = [c for c in json.load(open(sys.argv[1])) if len(c["sources"]) <= 2]
errs = np.array([angle(model(c, c["starts"][t]), np.array(c["out"][t])) for c in cases for t in range(2)])
full = np.array([angle(model(c, c["starts"][t]), np.array(c["out"][t])) for c in cases for t in range(2) if c["axes"] == 7])
print(f"{len(errs)} evaluations (1-2 sources): median {np.median(errs):.4f} deg, under 0.01 deg: {np.mean(errs < 0.01):.0%}")
print(f"all axes affected: max {full.max():.4f} deg")
