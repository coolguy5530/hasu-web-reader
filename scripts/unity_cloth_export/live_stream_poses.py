"""A member's recorded HumanPose (a live's motion chunks, src/live/motion.ts) from t0 to t1 s, resampled at 60 fps as
sampleTrack does (lerp position and muscles, slerp rotation), for StreamPoseOracleProbe (docs/live-viewer.md, Costume
cloth, "Motion oracle"). It doesn't hold across gaps as the viewer does: it prints how many frames fall in one.
  python3 -I scripts/unity_cloth_export/live_stream_poses.py <live dir> <character id> <t0> <t1> <out.json>"""
import json, math, struct, sys
from pathlib import Path

live, cid, t0, t1, out = Path(sys.argv[1]), int(sys.argv[2]), float(sys.argv[3]), float(sys.argv[4]), Path(sys.argv[5])
idx = json.loads((live / "index.json").read_text())
times, pos, rot, mus = [], [], [], []
for ch in idx["chunks"]:
    if ch["end"] < t0 - 1 or ch["start"] > t1 + 1:
        continue
    b = (live / ch["file"]).read_bytes()
    assert b[:4] == b"LLM1"
    members = struct.unpack_from("<H", b, 6)[0]
    o = 16
    for _ in range(members):
        c, _r, n = struct.unpack_from("<HHI", b, o); o += 8
        T = struct.unpack_from(f"<{n}f", b, o); o += n * 4
        P = struct.unpack_from(f"<{n*3}f", b, o); o += n * 12
        R = struct.unpack_from(f"<{n*4}f", b, o); o += n * 16
        M = struct.unpack_from(f"<{n*95}h", b, o); o += n * 190
        o = (o + 3) & ~3
        if c != cid:
            continue
        for k in range(n):
            times.append(T[k]); pos.append(P[k*3:k*3+3]); rot.append(R[k*4:k*4+4]); mus.append(M[k*95:k*95+95])

def slerp(a, b, t):
    d = sum(x * y for x, y in zip(a, b)); s = -1 if d < 0 else 1; d *= s
    if d > 0.9995:
        q = [x + (s * y - x) * t for x, y in zip(a, b)]; l = math.sqrt(sum(x * x for x in q)); return [x / l for x in q]
    th = math.acos(d); k0 = math.sin((1 - t) * th) / math.sin(th); k1 = s * math.sin(t * th) / math.sin(th)
    return [x * k0 + y * k1 for x, y in zip(a, b)]

frames, lo, gaps = [], 0, 0
n = int(round((t1 - t0) * 60))
for f in range(n + 1):
    t = t0 + f / 60
    while lo + 1 < len(times) - 1 and times[lo + 1] <= t:
        lo += 1
    hi = lo + 1
    k = min(1.0, max(0.0, (t - times[lo]) / (times[hi] - times[lo])))
    if times[hi] - times[lo] > 0.5:
        gaps += 1
    frames.append({"t": round(t, 4),
                   "bodyPosition": [p + (q - p) * k for p, q in zip(pos[lo], pos[hi])],
                   "bodyRotation": slerp(rot[lo], rot[hi], k),
                   "muscles": [(a + (b - a) * k) / 1000 for a, b in zip(mus[lo], mus[hi])]})
out.write_text(json.dumps({"live": live.name, "cid": cid, "fps": 60, "t0": t0, "frames": frames}))
print(f"{len(frames)} frames from {len(times)} recorded ({times[0]:.2f}-{times[-1]:.2f} s), gaps {gaps}; pos at t0 {frames[0]['bodyPosition']}, at end {frames[-1]['bodyPosition']}")
