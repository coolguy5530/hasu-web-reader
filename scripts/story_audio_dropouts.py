"""Dropouts in the audio the story reader rendered (#193): the page probe's recording (scripts/slow_network_probe.js,
16-bit mono at the AudioContext's rate, `<name>.pcm`), checked for digital silence inside a sound. A run of exact zeros
with sound on both sides is audio the graph didn't get in time (a media element's feed coming up empty, a late render
quantum): heard as crackle when they come in quick succession. Writes `<name>.wav` next to it to listen to.

    uv run --with numpy scripts/story_audio_dropouts.py .inspect-tmp/slow-network/safari.pcm [--rate 48000]
"""

import sys
import wave

import numpy as np

args = [a for a in sys.argv[1:] if not a.startswith("--")]
rate = int(sys.argv[sys.argv.index("--rate") + 1]) if "--rate" in sys.argv else 48000
for path in args:
    raw = np.fromfile(path, dtype="<i2")
    with wave.open(path.rsplit(".", 1)[0] + ".wav", "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(raw.tobytes())
    x = raw.astype(np.float32) / 32768
    zero = x == 0
    # runs of exact zeros
    edges = np.flatnonzero(np.diff(np.concatenate([[0], zero.astype(np.int8), [0]])))
    starts, ends = edges[::2], edges[1::2]
    ctx = int(0.005 * rate)
    drops = []
    for s, e in zip(starts, ends):
        if e - s < 32 or s < ctx or e + ctx > len(x):
            continue
        before = np.sqrt((x[s - ctx:s] ** 2).mean())
        after = np.sqrt((x[e:e + ctx] ** 2).mean())
        if before > 0.003 and after > 0.003:
            drops.append((s / rate, (e - s) / rate * 1000))
    sound = np.sqrt(np.convolve(x ** 2, np.ones(ctx) / ctx, "same")) > 0.003
    print(f"== {path}: {len(x) / rate:.1f} s recorded, {sound.mean() * 100:.0f}% with sound")
    print(f"  dropouts (exact silence inside a sound): {len(drops)}, {sum(d for _, d in drops):.0f} ms")
    if drops:
        secs = np.array([t for t, _ in drops])
        per_s = np.bincount(secs.astype(int))
        busy = np.flatnonzero(per_s)
        print(f"  in {len(busy)} different seconds; worst second {per_s.argmax()} s with {per_s.max()}")
        print("  first:", [(round(t, 3), round(d, 1)) for t, d in drops[:12]])
