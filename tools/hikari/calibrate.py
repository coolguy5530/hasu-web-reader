"""Learn the game's humanoid forward kinematics for the offline fit.
Unity samples the avatar. The measured positions and fitted weights stay local.
"""

import torch
import numpy as np
from paths import work
from torch import nn

torch.set_num_threads(5)
torch.manual_seed(44)
x = torch.from_numpy(np.fromfile(work / "calibration.bin", np.float32).reshape(-1, 63))[32:]
p = x[:, 15:].reshape(-1, 16, 3)


def learn(name, inputs, outputs):
    m = nn.Sequential(
        nn.Linear(len(inputs), 96), nn.SiLU(), nn.Linear(96, 96), nn.SiLU(), nn.Linear(96, outputs.shape[1])
    )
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
        print(name, ((m(a[-1000:]) - b[-1000:]).abs() / 6).mean(0))
        np.savez(work / (name + ".npz"), *[t.numpy() for t in m.parameters()])


# Learn the mapping into each bone's position relative to the hips, using this game's native avatar.
learn("arm", [0, 1, 2, 3, 9, 10, 11], (p[:, [9, 10, 11]] - p[:, 0:1]).flatten(1))
learn("leg", [5, 6, 7, 8, 9, 10, 11], (p[:, [1, 2, 3]] - p[:, 0:1]).flatten(1))
learn("head", [9, 10, 11, 12, 13, 14], (p[:, [6, 7, 13, 15]] - p[:, 0:1]).flatten(1))
