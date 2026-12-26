"""A member's recorded HumanPose (a live's motion chunks) from t0 to t1 s at 60 fps, sampled as src/live/motion.ts does
(dropResetFrames, then bracket and sampleTrack: lerp position and muscles, slerp rotation, holding the earlier frame
across a gap over MAX_BLEND_GAP or a step faster than MAX_BLEND_SPEED and snapping to the later one), for
ClothMotionOracleProbe's HASU_ORACLE_POSES (docs/live-viewer.md, Costume cloth, "Motion oracle").
  uv run python -I scripts/unity_cloth_export/live_stream_poses.py <live dir> <character id> <t0> <t1> <out.json>
"""
import json
import math
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from live_clip_transfer import MUSCLES, read_motion  # noqa: E402

MAX_BLEND_GAP = 0.5  # motion.ts
MAX_BLEND_SPEED = 8.0
RESET_TOLERANCE = 1e-4


def is_reset(rot) -> bool:
    e = RESET_TOLERANCE
    return abs(rot[0]) < e and abs(rot[1]) < e and abs(rot[2]) < e and abs(abs(rot[3]) - 1) < e


def slerp(a, b, t):
    d = sum(x * y for x, y in zip(a, b))
    s = -1 if d < 0 else 1
    d *= s
    if d > 0.9995:
        q = [x + (s * y - x) * t for x, y in zip(a, b)]
        n = math.sqrt(sum(x * x for x in q))
        return [x / n for x in q]
    th = math.acos(d)
    k0, k1 = math.sin((1 - t) * th) / math.sin(th), s * math.sin(t * th) / math.sin(th)
    return [x * k0 + y * k1 for x, y in zip(a, b)]


def main() -> None:
    live, cid, t0, t1, out = Path(sys.argv[1]), int(sys.argv[2]), float(sys.argv[3]), float(sys.argv[4]), Path(sys.argv[5])
    idx = json.loads((live / "index.json").read_text())
    rows = []
    for ch in idx["chunks"]:
        if ch["start"] <= t1 + 1 and ch["end"] >= t0 - 1:
            rows += [r for r in read_motion(live / ch["file"], {cid}).get(cid, []) if not is_reset(r[2])]
    rows.sort(key=lambda r: r[0])
    times = [r[0] for r in rows]
    if len(rows) < 2 or times[0] > t0 or times[-1] < t1:
        sys.exit(f"character {cid} has {len(rows)} frames around {t0}-{t1} s"
                 + (f" ({times[0]:.2f}-{times[-1]:.2f})" if rows else "") + ": not the whole window")
    frames, lo, held = [], 0, 0
    for f in range(int(round((t1 - t0) * 60)) + 1):
        t = t0 + f / 60
        while lo + 2 < len(times) and times[lo + 1] <= t:
            lo += 1
        hi = lo + 1
        (ta, pa, ra, ma), (tb, pb, rb, mb) = rows[lo], rows[hi]
        reach = MAX_BLEND_SPEED * (tb - ta)
        if tb <= ta:
            k = 0.0
        elif tb - ta > MAX_BLEND_GAP or math.dist(pa, pb) > reach:
            k, held = (0.0 if t < tb else 1.0), held + 1
        else:
            k = min(1.0, max(0.0, (t - ta) / (tb - ta)))
        a, b = struct.unpack(f"<{MUSCLES}h", ma), struct.unpack(f"<{MUSCLES}h", mb)
        frames.append({"t": round(t, 4), "bodyPosition": [p + (q - p) * k for p, q in zip(pa, pb)],
                       "bodyRotation": slerp(ra, rb, k), "muscles": [(x + (y - x) * k) / 1000 for x, y in zip(a, b)]})
    out.write_text(json.dumps({"live": live.name, "cid": cid, "fps": 60, "t0": t0, "frames": frames}))
    print(f"{len(frames)} frames from {len(rows)} recorded ({times[0]:.2f}-{times[-1]:.2f} s); "
          f"{held} held across a gap or a teleport")


if __name__ == "__main__":
    main()
