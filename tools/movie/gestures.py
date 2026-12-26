"""The resting motion a movie song's fit starts from, and keeps where a limb is hidden (M18; Hikari's
tools/hikari/gestures.py without its beats).

Hikari's prior follows its film beat by beat, read by eye. Hana Sakeba has none yet, so a hidden arm rests low and open
and the weight shifts gently from foot to foot; wherever the film shows a limb, the detections move it. Channels are
Hikari's: per arm shoulder elevation, front-back, twist and elbow stretch; per leg four; then three torso and three head
channels, in Unity muscle units.
"""

import numpy as np

LOW = [-0.31, 0.21, 0.08, 0.92]


def setup(N, M):
    t = np.arange(N)[:, None]
    j = np.arange(M)[None, :]
    left = np.broadcast_to(np.array(LOW), (N, M, 4))
    right = left
    phase = 2 * np.pi * t / 40 + 0.11 * np.sin(3 * j)
    sway = np.sin(phase)
    lift = (1 - np.cos(phase * 2)) / 2
    amp = 0.3
    lean = 0.06 * np.sin(phase * 2) + 0.05
    legs = []
    for sign in [-1, 1]:
        step = amp * np.maximum(sign * sway, 0) ** 2
        bend = 0.05 + 0.18 * step + 0.062 * lift
        spread = 0.125 + 0.05 * sign * sway + amp * 0.061
        legs.append(np.stack([0.60 - 0.79 * bend - 0.09 * step, spread, -0.12 * np.ones_like(sway), 1 - bend], -1))
    core = np.stack(
        [lean, -0.075 * sway, 0.091 * np.sin(phase + 0.6), 0.06 * np.cos(phase) - 0.02, 0.14 * sway,
         0.15 * np.cos(phase)],
        -1,
    )
    return np.concatenate([left, right, *legs, core], -1)
