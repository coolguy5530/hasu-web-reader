"""Train the motion prior (model.py) on the concerts' training songs and test it on the held-out ones (M19).

    node tools/heavy.mjs uv run --no-project --with torch --with numpy python -I tools/motion_prior/train.py \
        --films Local/hanasakeba-dance.bin ~/.cache/hasu-campus/hikari-dance.bin

Needs export.py's dataset and stats.py's stats.json (for score.py's spine scaling of the film tracks). Each step takes
random 2 s windows of the training songs, hides parts of them (a whole limb, the spine, the head or the root, a fifth of
the time each, and every channel for a 4-24 frame stretch two times in five), adds a little noise and learns to give
back the clean window. Writes Local/motion-prior/prior.pt and out/motion-prior/prior.md and prior.json:
- reconstruction error on the held-out songs, per body part, in each channel's spread;
- filling in a hidden part (the whole window) against the training mean, and a 12-frame gap against a straight line;
- energy (model.Prior.energy) of the held-out windows; of the same windows with the free arm at the fit's resting
  pose, with jitter on the spine and head, and frozen; and of the film tracks' windows, each arm in turn.
"""

import argparse
import json
import math
import sys
import time
from pathlib import Path

import numpy as np
import torch as th

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import FPS, LOCAL, OUT, load_dataset, read_track, span_channels  # noqa: E402
from model import PARTS, WINDOW, Prior, canonical  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "movie"))
from gestures import LOW as RESTING_ARM  # noqa: E402

REST = np.array(RESTING_ARM)  # the fit's resting arm
PART_HIDDEN = 0.2
SPAN_HIDDEN = 0.4
NOISE = 0.05  # in spreads
BETA = 1e-3


def free_side(x):
    """The span's free arm: the one that moves more (the other holds the microphone)."""
    v = np.abs(np.diff(x, axis=0))
    return "right" if v[:, 4:8].mean() >= v[:, 0:4].mean() else "left"


def concert(split):
    """The split's spans in the model's channels, concatenated, with each span's [start, end)."""
    body, root, segments = load_dataset()
    parts, bounds, at = [], [], 0
    for s in segments:
        if s["split"] != split or s["frames"] < WINDOW:
            continue
        x = span_channels(body, root, s)
        parts.append(canonical(x, free_side(x)).astype(np.float32))
        bounds.append((at, at + len(x)))
        at += len(x)
    return np.concatenate(parts), bounds


def starts(bounds, stride):
    return np.concatenate([np.arange(a, b - WINDOW + 1, stride) for a, b in bounds])


def windows(data, first):
    return data[first[:, None] + np.arange(WINDOW)]


def masks(batch, channels, device, generator):
    m = th.ones(batch, WINDOW, channels, device=device)
    for idx in PARTS.values():
        hide = th.rand(batch, device=device, generator=generator) < PART_HIDDEN
        m[hide, :, idx.start : idx.stop] = 0
    span = th.rand(batch, device=device, generator=generator) < SPAN_HIDDEN
    length = th.randint(4, 25, (batch,), device=device, generator=generator)
    begin = (th.rand(batch, device=device, generator=generator) * (WINDOW - length)).long()
    t = th.arange(WINDOW, device=device)[None]
    m[span[:, None] & (t >= begin[:, None]) & (t < (begin + length)[:, None])] = 0
    return m


def film_windows(paths, stats):
    """Each film track's windows (stride 12) in the model's channels, once per arm."""
    from score import cuts_for, film_pieces, torso_scale
    out = {}
    for p in paths:
        track = read_track(p)
        pieces = film_pieces(track, cuts_for(p, track["shown"].shape[0]), torso_scale(stats))
        ws = []
        for ps in pieces.values():
            for x in ps:
                if len(x) < WINDOW:
                    continue
                for side in ("right", "left"):
                    c = canonical(x, side).astype(np.float32)
                    ws += [c[i : i + WINDOW] for i in range(0, len(c) - WINDOW + 1, 12)]
        out[p.stem] = np.stack(ws) if ws else np.zeros((0, WINDOW, 21), np.float32)
    return out


@th.no_grad()
def batched(fn, x, device, size=2048):
    return th.cat([fn(th.as_tensor(x[i : i + size], device=device)).cpu() for i in range(0, len(x), size)])


@th.no_grad()
def evaluate(model, val, films, device):
    model.eval()
    C = val.shape[-1]
    report = {}
    # reconstruction, per part, in the channels' own units
    scale = model.scale.cpu().numpy()
    recon = batched(lambda x: model.denormalize(model(model.normalize(x))[0]), val, device).numpy()
    report["reconstruction_rms"] = {k: float(np.sqrt(np.mean(((recon - val) / scale)[..., i] ** 2)))
                                    for k, i in PARTS.items()}
    # a whole part hidden, against the training mean
    mean = model.mean.cpu().numpy()
    fill = {}
    for k, i in PARTS.items():
        m = np.ones((1, WINDOW, C), np.float32)
        m[..., i.start : i.stop] = 0
        filled = batched(lambda x: model.fill(x, th.as_tensor(m, device=device).expand_as(x)), val, device).numpy()
        rms = np.sqrt(np.mean(((filled - val) / scale)[..., i] ** 2))
        base = np.sqrt(np.mean(((mean - val) / scale)[..., i] ** 2))
        fill[k] = {"model": float(rms), "training mean": float(base)}
    report["hidden_part_rms"] = fill
    # a 12-frame gap in every channel, against a straight line across it
    a, b = 18, 30
    m = np.ones((1, WINDOW, C), np.float32)
    m[:, a:b] = 0
    filled = batched(lambda x: model.fill(x, th.as_tensor(m, device=device).expand_as(x)), val, device).numpy()
    w = (np.arange(a, b) - (a - 1)) / (b - (a - 1))
    line = val[:, a - 1 : a] * (1 - w[None, :, None]) + val[:, b : b + 1] * w[None, :, None]
    gap = lambda y: float(np.sqrt(np.mean(((y - val[:, a:b]) / scale) ** 2)))
    report["gap_rms_in_spreads"] = {"model": gap(filled[:, a:b]), "straight line": gap(line)}
    # energy: natural, corrupted, film
    energy = lambda x: batched(lambda y: model.energy(y), x, device).numpy()
    natural = energy(val)
    p99 = float(np.percentile(natural, 99))
    rest = val.copy()
    rest[..., 0:4] = REST
    rng = np.random.default_rng(38)
    jitter = val.copy()
    jitter[..., 12:18] += rng.normal(0, 0.03, jitter[..., 12:18].shape).astype(np.float32)
    frozen = np.repeat(val[:, :1], WINDOW, 1)
    rows = {"held-out concert songs": natural, "free arm at the resting pose": energy(rest),
            "spine and head jittered (0.03)": energy(jitter), "frozen": energy(frozen)}
    rows.update({f"film: {k}": energy(v) for k, v in films.items() if len(v)})
    report["energy"] = {k: {"windows": int(len(e)), "median": float(np.median(e)),
                            "over_concert_p99": float((e > p99).mean())} for k, e in rows.items()}
    model.train()
    return report


def write_report(report, steps, seconds):
    lines = [f"# The motion prior ({steps} steps, {seconds / 60:.0f} min)\n",
             "## Reconstruction on the held-out songs (RMS in each channel's spread)\n"]
    lines += [f"- {k}: {v:.3f}" for k, v in report["reconstruction_rms"].items()]
    lines += ["\n## A whole part hidden for 2 s (RMS in spreads): the model against the training mean\n"]
    lines += [f"- {k}: {v['model']:.3f} against {v['training mean']:.3f}" for k, v in report["hidden_part_rms"].items()]
    g = report["gap_rms_in_spreads"]
    lines += [f"\n## A 0.5 s gap in every channel (RMS in spreads): model {g['model']:.3f}, straight line "
              f"{g['straight line']:.3f}\n", "## Energy\n", "| windows | n | median | over the concerts' 99% |",
              "|---|---|---|---|"]
    lines += [f"| {k} | {v['windows']} | {v['median']:.3f} | {v['over_concert_p99']:.1%} |"
              for k, v in report["energy"].items()]
    (OUT / "prior.md").write_text("\n".join(lines) + "\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--steps", type=int, default=12000)
    parser.add_argument("--batch", type=int, default=512)
    parser.add_argument("--device", default="mps" if th.backends.mps.is_available() else "cpu")
    parser.add_argument("--films", nargs="*", type=Path, default=[])
    args = parser.parse_args()
    th.manual_seed(38)
    device = th.device(args.device)
    train, train_bounds = concert("train")
    val_data, val_bounds = concert("validation")
    val = windows(val_data, starts(val_bounds, 24))
    stats = json.loads((OUT / "stats.json").read_text())
    films = film_windows(args.films, stats)
    print(f"{len(train)} training frames, {len(val)} held-out windows, films:",
          {k: len(v) for k, v in films.items()}, "on", device, flush=True)
    model = Prior().to(device)
    model.mean.copy_(th.as_tensor(train.mean(0)))
    model.scale.copy_(th.as_tensor(train.std(0) + 1e-4))
    first = starts(train_bounds, 1)
    data = th.as_tensor(train, device=device)
    offsets = th.arange(WINDOW, device=device)
    opt = th.optim.AdamW(model.parameters(), lr=2e-3, weight_decay=1e-4)
    sched = th.optim.lr_scheduler.LambdaLR(opt, lambda s: 0.5 * (1 + math.cos(math.pi * min(s / args.steps, 1))))
    gen = th.Generator(device=device).manual_seed(38)
    rng = np.random.default_rng(38)
    started = time.time()
    for step in range(1, args.steps + 1):
        idx = th.as_tensor(first[rng.integers(0, len(first), args.batch)], device=device)
        x = model.normalize(data[idx[:, None] + offsets])
        m = masks(args.batch, x.shape[-1], device, gen)
        noisy = x + NOISE * th.randn(x.shape, device=device, generator=gen)
        y, mu, logvar = model(noisy, m, sample=True)
        recon = ((y - x) ** 2).mean()
        kl = -0.5 * (1 + logvar - mu ** 2 - logvar.exp()).mean()
        loss = recon + BETA * kl
        opt.zero_grad()
        loss.backward()
        opt.step()
        sched.step()
        if step % 1000 == 0 or step == args.steps:
            print(f"step {step}: reconstruction {recon.item():.4f}, kl {kl.item():.3f} ({time.time() - started:.0f} s)",
                  flush=True)
    LOCAL.mkdir(parents=True, exist_ok=True)
    th.save({"config": {}, "weights": {k: v.cpu() for k, v in model.state_dict().items()}}, LOCAL / "prior.pt")
    report = evaluate(model, val, films, device)
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "prior.json").write_text(json.dumps(report, indent=1))
    write_report(report, args.steps, time.time() - started)
    print((OUT / "prior.md").read_text())


if __name__ == "__main__":
    main()
