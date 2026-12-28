"""The motion prior (M19): a small masked temporal autoencoder of 2 s of the members' motion, trained on the concerts.

It sees one arm, the legs, the spine, the head and the root's turning and travel. The concerts' members hold a
microphone (their slower arm, the left in 565 of 590 spans; the right moves about twice as fast), and the film's MVs
have none. So the arm the model sees is the free one: a concert span whose left arm is the free one is mirrored, and a
film track is judged once with its right arm and once with its left arm mirrored. Channels are the span layout of
common.span_channels, normalized by the training songs' mean and spread.

Trained with parts of the body hidden (a whole limb, or every channel for a short stretch) and noise added, it gives
back the whole window, so it fills in what's hidden and pulls unlikely motion toward likely motion. energy() is how far
a window moves when passed through it: small for motion like the concerts', large for motion that isn't.
"""

import torch as th
from torch import nn

WINDOW = 48  # frames: 2 s on the film's clock
# The span layout's channels the model sees: the right (free) arm, both legs, spine, head, the root's three rates.
CHANNELS = [4, 5, 6, 7, *range(8, 22), 22, 23, 24]
# The model's channels by body part (for masking and reports).
PARTS = {"free arm": range(0, 4), "left leg": range(4, 8), "right leg": range(8, 12), "spine": range(12, 15),
         "head": range(15, 18), "turning, travel": range(18, 21)}
# Mirroring the span layout: swap the arms and the legs (Unity's muscles mean the same on both sides), negate what
# leans, twists or turns to one side.
SWAP = [4, 5, 6, 7, 0, 1, 2, 3, 12, 13, 14, 15, 8, 9, 10, 11, *range(16, 26)]
NEGATE = [17, 18, 20, 21, 22, 24]  # spine left-right and twist, head tilt and turn, yaw rate, sideways speed


def mirror(x):
    """The span layout (last axis, 25 or 26 channels) seen in a mirror."""
    y = x[..., SWAP[: x.shape[-1]]].clone() if isinstance(x, th.Tensor) else x[..., SWAP[: x.shape[-1]]].copy()
    y[..., NEGATE] = -y[..., NEGATE]
    return y


def canonical(x, side="right"):
    """The model's channels of the span layout, with that side's arm as the free one."""
    return (x if side == "right" else mirror(x))[..., CHANNELS]


class Prior(nn.Module):
    def __init__(self, channels=len(CHANNELS), hidden=160, latent=24):
        super().__init__()
        act = nn.SiLU
        self.encoder = nn.Sequential(
            nn.Conv1d(2 * channels, hidden, 5, padding=2), act(),
            nn.Conv1d(hidden, hidden, 5, stride=2, padding=2), act(),  # 24
            nn.Conv1d(hidden, hidden, 5, stride=2, padding=2), act(),  # 12
            nn.Conv1d(hidden, 2 * latent, 3, stride=2, padding=1),  # 6
        )
        self.decoder = nn.Sequential(
            nn.ConvTranspose1d(latent, hidden, 4, stride=2, padding=1), act(),  # 12
            nn.ConvTranspose1d(hidden, hidden, 4, stride=2, padding=1), act(),  # 24
            nn.ConvTranspose1d(hidden, hidden, 4, stride=2, padding=1), act(),  # 48
            nn.Conv1d(hidden, channels, 5, padding=2),
        )
        self.register_buffer("mean", th.zeros(channels))
        self.register_buffer("scale", th.ones(channels))

    def forward(self, x, mask=None, sample=False):
        """x: (batch, WINDOW, channels), normalized; mask: 1 where seen. Returns the whole window, mu and log variance."""
        if mask is None:
            mask = th.ones_like(x)
        h = self.encoder(th.cat([x * mask, mask], -1).transpose(1, 2))
        mu, logvar = h.chunk(2, 1)
        z = mu + th.randn_like(mu) * th.exp(0.5 * logvar) if sample else mu
        return self.decoder(z).transpose(1, 2), mu, logvar

    def normalize(self, x):
        return (x - self.mean) / self.scale

    def denormalize(self, x):
        return x * self.scale + self.mean

    def energy(self, x, mask=None):
        """Per window, the mean squared change (in spreads) of passing x (model channels, not normalized) through."""
        n = self.normalize(x)
        y, _, _ = self(n, mask)
        return ((y - n) ** 2).mean((1, 2))

    def fill(self, x, mask):
        """x with what mask hides filled in (model channels, not normalized)."""
        y, _, _ = self(self.normalize(x), mask)
        return th.where(mask > 0, x, self.denormalize(y))


def load(path, device="cpu"):
    state = th.load(path, map_location=device, weights_only=True)
    model = Prior(**state["config"]).to(device)
    model.load_state_dict(state["weights"])
    return model.eval()
