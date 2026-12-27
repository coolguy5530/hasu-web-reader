"""Learn each member's own humanoid forward kinematics for a movie song's fit (M18; Hikari's tools/hikari/calibrate.py,
which learns Kaho's).

    uv run --no-project --with torch --with numpy python -I tools/movie/calibrate.py --song hanasakeba

Reads Local/<song>-fit/calibration-<outfit>.bin (CampusHanaSakebaTest.Calibration, HANASAKEBA_CALIBRATE=1) and writes
arm-<outfit>.npz, leg-<outfit>.npz and head-<outfit>.npz beside it: small networks from the fitted muscle channels to
bone positions relative to the hips, in the member's own metres. Without them fit.py scales Kaho's.
"""

import argparse
import sys
from pathlib import Path

import numpy as np
import torch
from torch import nn

sys.path.insert(0, str(Path(__file__).resolve().parent))
from song import song  # noqa: E402

torch.set_num_threads(5)

# The series 3033 outfits in the cast's order (HanaSakebaPerformance.Outfits).
OUTFITS = {"hanasakeba": ["3033103110", "3033102111", "3033104104", "3033103211", "3033102210", "3033104203",
                          "3033103310", "3033102310", "3033104303", "3033105103", "3033105204"]}


def learn(x, path, inputs, outputs):
    torch.manual_seed(44)
    m = nn.Sequential(nn.Linear(len(inputs), 96), nn.SiLU(), nn.Linear(96, 96), nn.SiLU(), nn.Linear(96, outputs.shape[1]))
    opt = torch.optim.AdamW(m.parameters(), lr=0.006, weight_decay=1e-4)
    a = x[:, inputs]
    b = outputs * 6
    for epoch in range(76):
        if epoch in [42, 61, 71]:
            opt.param_groups[0]["lr"] *= 0.32
        for ii in torch.randperm(len(x) - 1000).split(768):
            loss = (m(a[ii]) - b[ii]).square().mean()
            opt.zero_grad()
            loss.backward()
            opt.step()
    with torch.no_grad():
        err = ((m(a[-1000:]) - b[-1000:]).abs() / 6).mean().item()
        np.savez(path, *[t.numpy() for t in m.parameters()])
    return err


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--song", required=True)
    s = song(parser.parse_args().song)
    for outfit in OUTFITS[s.name]:
        x = torch.from_numpy(np.fromfile(s.work / f"calibration-{outfit}.bin", np.float32).reshape(-1, 63))[32:]
        p = x[:, 15:].reshape(-1, 16, 3)
        errs = [learn(x, s.work / f"arm-{outfit}.npz", [0, 1, 2, 3, 9, 10, 11], (p[:, [9, 10, 11]] - p[:, 0:1]).flatten(1)),
                learn(x, s.work / f"leg-{outfit}.npz", [5, 6, 7, 8, 9, 10, 11], (p[:, [1, 2, 3]] - p[:, 0:1]).flatten(1)),
                learn(x, s.work / f"head-{outfit}.npz", [9, 10, 11, 12, 13, 14], (p[:, [6, 7, 13, 15]] - p[:, 0:1]).flatten(1))]
        print(outfit, "held-back error (m): arm %.4f leg %.4f head %.4f" % tuple(errs), flush=True)


if __name__ == "__main__":
    main()
