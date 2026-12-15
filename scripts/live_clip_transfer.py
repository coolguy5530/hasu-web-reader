#!/usr/bin/env python3
"""Replay a stretch of one live's recorded motion on another stream's clock, in a room of our choosing.

For streams with only a video (no motion recording): when what they did there is choreography the
same members performed at a recorded live, take that live's motion for those members, shift it onto
the video's clock and stage it in the stream's room. The output is an ordinary live folder
(index.json, motion/ and sub/ chunks, camera.json, audio.m4a) that the choreo viewer plays.

First use: 2024-04-06 「みらぱだって練習してるし！」 (no recording). Rurino and Megumi practise the
opening of 「ド！ド！ド！」 at 551-561 s of the video; 103期11月度 Fes×LIVE (fes-20231129) recorded
them performing it, the same moves about 640 s later on its clock; the practice runs about 8% slower,
so the clock is warped through matched moments (the turn to the front at 552.9 / 1193.27 s, Rurino's
back kick with Megumi's arms up at 556.1 / 1196.22 s, ...).

Usage (the 2024-04-06 clip; the template room is wm-20260131's lesson room):
  live_clip_transfer.py <fes-20231129 dir> public/assets/live/wm-20240406-dododo --members 1033,1023
      --from 1188 --to 1203
      --anchors 552.9:1193.27,555.5:1195.61,556.1:1196.22,558.3:1198.03,558.95:1198.70
      --costumes 1033=3d_costume_3015103301,1023=3d_costume_3015102301
      --root-offsets "1033=-0.1,0;1023=0.1,0" --stage 3d_stage_07
      --camera <template camera.json> --cameras <template index.json>
      --props <template props.json> --prop-offsets "3=-0.39,0"
      --camera-pose "-0.075,1.44,3.66,5.25,27.113" --faces <faces.json> --audio <stream audio>
      --title "..." --video /archive/hls/20240406/index.m3u8

faces.json, on the output clock: {"expressions": {"<cid>": [[t, slot], ...]}, "lipFromAudio": {"member":
<cid>, "audio": <wav>, "from": t0, "to": t1}}.

The source dir needs index.json and the motion/ (and optionally sub/) chunks covering the range.
Positions stay as recorded (root and rotation from the source live, plus --root-offsets), so the
recorded formation is kept; times become source time + --offset, or follow --anchors.
"""
from __future__ import annotations

import argparse
import json
import shutil
import struct
import subprocess
from array import array
from pathlib import Path

CHUNK_SECONDS = 60.0
MUSCLES = 95


def read_motion(path: Path, want: set[int]) -> dict[int, list]:
    """LLM1 chunk -> {cid: [(t, pos3, rot4, muscles bytes)]} for the wanted members."""
    b = path.read_bytes()
    assert b[:4] == b"LLM1", path
    members = struct.unpack_from("<H", b, 6)[0]
    o, out = 16, {}
    for _ in range(members):
        cid, _, n = struct.unpack_from("<HHI", b, o)
        o += 8
        ts = struct.unpack_from(f"<{n}f", b, o); o += 4 * n
        pos = struct.unpack_from(f"<{3 * n}f", b, o); o += 12 * n
        rot = struct.unpack_from(f"<{4 * n}f", b, o); o += 16 * n
        mus = b[o:o + 2 * MUSCLES * n]; o += 2 * MUSCLES * n
        o = (o + 3) & ~3
        if cid in want:
            out[cid] = [(ts[i], pos[3 * i:3 * i + 3], rot[4 * i:4 * i + 4], mus[2 * MUSCLES * i:2 * MUSCLES * (i + 1)])
                        for i in range(n)]
    return out


def read_sub(path: Path, want: set[int]) -> dict[int, list]:
    """LLS1 chunk -> {cid: [(t, positions bytes, rotations bytes)]} (16 x 3 int16, 26 x 4 int16 per frame)."""
    b = path.read_bytes()
    assert b[:4] == b"LLS1", path
    members = struct.unpack_from("<H", b, 6)[0]
    o, out = 8, {}
    for _ in range(members):
        cid, _, n = struct.unpack_from("<HHI", b, o)
        o += 8
        ts = struct.unpack_from(f"<{n}f", b, o); o += 4 * n
        p = b[o:o + 2 * 48 * n]; o += 2 * 48 * n
        r = b[o:o + 2 * 104 * n]; o += 2 * 104 * n
        o = (o + 3) & ~3
        if cid in want:
            out[cid] = [(ts[i], p[96 * i:96 * (i + 1)], r[208 * i:208 * (i + 1)]) for i in range(n)]
    return out


def write_motion(path: Path, start: float, end: float, members: dict[int, list]) -> None:
    buf = bytearray(b"LLM1") + struct.pack("<HHff", 1, len(members), start, end)
    for cid in sorted(members):
        fr = members[cid]
        buf += struct.pack("<HHI", cid, 0, len(fr))
        buf += array("f", [f[0] for f in fr]).tobytes()
        buf += array("f", [c for f in fr for c in f[1]]).tobytes()
        buf += array("f", [c for f in fr for c in f[2]]).tobytes()
        buf += b"".join(f[3] for f in fr)
        while len(buf) % 4:
            buf += b"\0"
    path.write_bytes(bytes(buf))


def write_sub(path: Path, members: dict[int, list]) -> None:
    buf = bytearray(b"LLS1") + struct.pack("<HH", 1, len(members))
    for cid in sorted(members):
        fr = members[cid]
        buf += struct.pack("<HHI", cid, 0, len(fr))
        buf += array("f", [f[0] for f in fr]).tobytes()
        buf += b"".join(f[1] for f in fr)
        buf += b"".join(f[2] for f in fr)
        while len(buf) % 4:
            buf += b"\0"
    path.write_bytes(bytes(buf))


def make_warp(anchors: str, offset: float | None):
    """Source time -> target time: piecewise linear through target:source anchor pairs (constant offset
    beyond the first and last), or a plain offset."""
    pairs = sorted((float(s), float(t)) for t, s in (p.split(":") for p in anchors.split(",") if p))
    if not pairs:
        if offset is None:
            raise SystemExit("give --offset or --anchors")
        return lambda s: s + offset

    def warp(s: float) -> float:
        if s <= pairs[0][0]:
            return s + pairs[0][1] - pairs[0][0]
        if s >= pairs[-1][0]:
            return s + pairs[-1][1] - pairs[-1][0]
        for (s0, t0), (s1, t1) in zip(pairs, pairs[1:]):
            if s0 <= s <= s1:
                return t0 + (s - s0) * (t1 - t0) / (s1 - s0)
        raise AssertionError(s)

    return warp


def expression_track(changes: list, fade: float = 0.13, steps: int = 4) -> dict:
    """[[t, slot], ...] -> an expressions.json track ({t, next, last, w, switch}, face.ts ExpressionTrack):
    the first slot from 0, then a linear crossfade into each new slot over `fade` seconds."""
    changes = sorted(changes)
    tr = {"t": [0.0], "next": [changes[0][1]], "last": [changes[0][1]], "w": [1.0], "switch": [False]}
    cur = changes[0][1]
    for t, slot in changes[1:]:
        if slot == cur:
            continue
        for k in range(1, steps + 1):
            tr["t"].append(round(t + fade * k / steps, 3))
            tr["next"].append(slot)
            tr["last"].append(cur)
            tr["w"].append(round(k / steps, 3))
            tr["switch"].append(False)
        cur = slot
    return tr


def lip_from_audio(audio: Path, t0: float, t1: float, rate: float = 30.0) -> list:
    """Mouth frames [(t, (A, I, U, E, O, Close) x255)] from a voice track: loudness opens the mouth
    (silent below -40 dB, fully open from -22 dB), the spectral centroid of the voice band picks the
    vowel (low = O/U, middle = A, high = E/I). An approximation for streams without recorded lip sync."""
    import numpy as np
    sr = 16000
    pcm = subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-ss", str(t0), "-t", str(t1 - t0),
                          "-i", str(audio), "-ac", "1", "-ar", str(sr), "-f", "s16le", "-"],
                         capture_output=True, check=True).stdout
    x = np.frombuffer(pcm, np.int16).astype(np.float32) / 32768
    win, hop = int(sr * 0.05), int(sr / rate)
    freqs = np.fft.rfftfreq(win, 1 / sr)
    band = (freqs > 250) & (freqs < 3500)
    out = []
    for i in range(0, len(x) - win, hop):
        seg = x[i:i + win]
        db = 20 * np.log10(np.sqrt((seg ** 2).mean()) + 1e-9)
        openness = float(np.clip((db + 40) / 18, 0, 1))
        spec = np.abs(np.fft.rfft(seg * np.hanning(win)))[band]
        c = float((freqs[band] * spec).sum() / (spec.sum() + 1e-9))
        vowel = np.zeros(5)  # A, I, U, E, O
        if c < 900:
            vowel[4], vowel[2] = 0.7, 0.3
        elif c < 1500:
            vowel[0] = 1.0
        else:
            vowel[3], vowel[1] = 0.6, 0.4
        v = [int(round(255 * openness * w)) for w in vowel] + [0]
        out.append((t0 + i / sr, tuple(v)))
    return out


def write_lip(path: Path, members: dict[int, list]) -> None:
    buf = bytearray(b"LLL1") + struct.pack("<HH", 1, len(members))
    for cid in sorted(members):
        fr = members[cid]
        buf += struct.pack("<HHI", cid, 0, len(fr))
        buf += array("f", [f[0] for f in fr]).tobytes()
        buf += bytes(b for f in fr for b in f[1])
        while len(buf) % 4:
            buf += b"\0"
    path.write_bytes(bytes(buf))


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("src", type=Path)
    ap.add_argument("out", type=Path)
    ap.add_argument("--members", required=True, help="character ids, comma-separated")
    ap.add_argument("--from", dest="t0", type=float, required=True, help="source time the stretch starts")
    ap.add_argument("--to", dest="t1", type=float, required=True, help="source time the stretch ends")
    ap.add_argument("--offset", type=float, default=None,
                    help="added to source times (target = source + offset); or give --anchors")
    ap.add_argument("--anchors", default="",
                    help="target:source time pairs of the same moves, comma-separated: source times map onto the "
                         "target piecewise linearly between them (constant offset outside), for a pace that drifts")
    ap.add_argument("--faces", type=Path,
                    help="JSON: {\"expressions\": {cid: [[target t, slot], ...]}, \"lipFromAudio\": {\"member\": cid, "
                         "\"audio\": path, \"from\": t, \"to\": t}}: expression slots per member, and one member's "
                         "mouth driven by an audio track (loudness opens it, spectral centroid picks the vowel)")
    ap.add_argument("--costumes", default="", help="cid=costume pairs, comma-separated (default: the source's)")
    ap.add_argument("--root-offsets", default="",
                    help="cid=dx,dz pairs separated by ';' (Unity metres): shifts a member's root, e.g. to close up "
                         "a formation that was wider on the recorded stage than in the target room")
    ap.add_argument("--stage", required=True, help="venue scene, e.g. 3d_stage_07")
    ap.add_argument("--camera", type=Path, help="camera.json to copy (the room's fixed camera)")
    ap.add_argument("--cameras", type=Path, help="index.json whose `cameras` to copy")
    ap.add_argument("--props", type=Path, help="props.json of a stream in the same room, copied with its pictures "
                                                  "(whiteboard / TV images) removed: they belong to that stream")
    ap.add_argument("--prop-offsets", default="",
                    help="prop=dx,dz pairs separated by ';' (Unity metres, by liveprops id): where the target stream's "
                         "props stood elsewhere than the template's")
    ap.add_argument("--camera-pose", default="",
                    help="x,y,z,pitch,fov (Unity, degrees): replaces the copied fixed camera's pose, for a room "
                         "whose camera in the target stream differs from the template's (looks along -z)")
    ap.add_argument("--audio", type=Path, help="audio for the target clock, copied to audio.m4a (remuxed)")
    ap.add_argument("--title", default="")
    ap.add_argument("--video", default="", help="the target stream's video playlist, recorded in index.json")
    a = ap.parse_args()

    want = {int(c) for c in a.members.split(",")}
    src_ix = json.loads((a.src / "index.json").read_text())
    costumes = dict(kv.split("=") for kv in a.costumes.split(",") if kv)
    offsets = {int(c): tuple(float(v) for v in d.split(","))
               for c, d in (kv.split("=") for kv in a.root_offsets.split(";") if kv)}

    to_target = make_warp(a.anchors, a.offset)
    motion: dict[int, list] = {c: [] for c in want}
    sub: dict[int, list] = {c: [] for c in want}
    first, last = int(a.t0 // src_ix["chunkSeconds"]), int(a.t1 // src_ix["chunkSeconds"])
    for i in range(first, last + 1):
        for cid, fr in read_motion(a.src / "motion" / f"chunk_{i:04d}.bin", want).items():
            motion[cid] += [(to_target(t), p, r, m) for t, p, r, m in fr if a.t0 <= t <= a.t1]
        sp = a.src / "sub" / f"chunk_{i:04d}.bin"
        if sp.exists():
            for cid, fr in read_sub(sp, want).items():
                sub[cid] += [(to_target(t), p, r) for t, p, r in fr if a.t0 <= t <= a.t1]

    a.out.mkdir(parents=True, exist_ok=True)
    for d in ("motion", "sub", "lip"):  # no chunks left over from an earlier run with other timing
        shutil.rmtree(a.out / d, ignore_errors=True)
    (a.out / "motion").mkdir()
    t_start, t_end = to_target(a.t0), to_target(a.t1)
    chunks = []
    for i in range(int(t_start // CHUNK_SECONDS), int(t_end // CHUNK_SECONDS) + 1):
        s, e = i * CHUNK_SECONDS, (i + 1) * CHUNK_SECONDS
        part = {c: [f for f in fr if s <= f[0] < e] for c, fr in motion.items()}
        part = {c: fr for c, fr in part.items() if fr}
        if not part:
            continue
        name = f"chunk_{i:04d}.bin"
        write_motion(a.out / "motion" / name, s, e, part)
        entry = {"file": f"motion/{name}", "start": s, "end": e, "frames": {str(c): len(fr) for c, fr in part.items()}}
        sub_part = {c: [f for f in fr if s <= f[0] < e] for c, fr in sub.items()}
        sub_part = {c: fr for c, fr in sub_part.items() if fr}
        if sub_part:
            (a.out / "sub").mkdir(exist_ok=True)
            write_sub(a.out / "sub" / name, sub_part)  # found by name, like motion/ (subbones.ts)
        chunks.append(entry)

    members = []
    for m in src_ix["members"]:
        cid = m["characterId"]
        if cid not in want:
            continue
        # the costume entry in effect at the stretch's start keeps its recorded root and rotation
        entry = [c for c in m["costumes"] if c["from"] <= a.t0][-1]
        dx, dz = offsets.get(cid, (0.0, 0.0))
        root = [entry["root"][0] + dx, entry["root"][1], entry["root"][2] + dz]
        members.append({
            "characterId": cid,
            "name": m.get("name", ""),
            "costumes": [{"from": 0.0, "costume": costumes.get(str(cid), entry["costume"]),
                          "root": root, "rootRotation": entry["rootRotation"]}],
            "visibility": [{"t": 0.0, "visible": False}, {"t": round(t_start, 3), "visible": True},
                           {"t": round(t_end, 3), "visible": False}],
            "footShadow": [[0.0, 1]],
            "frames": len(motion[cid]),
        })

    duration = t_end + 5.0
    ix = {
        "title": a.title,
        "format": src_ix.get("format", "mrs-motion-chunks/1"),
        "fps": src_ix.get("fps", 15),
        "chunkSeconds": CHUNK_SECONDS,
        "duration": duration,
        "stage": a.stage,
        "members": members,
        "chunks": chunks,
        "gaps": [],
        "timelines": [],
        "clipSource": {"live": a.src.name, "from": a.t0, "to": a.t1,
                       **({"anchors": a.anchors} if a.anchors else {"offset": a.offset})},
    }
    # the viewer prefetches lip/ and sub/ chunks by number around the playhead: an empty chunk where
    # there's nothing (rather than a 404, which the dev server answers with its HTML page)
    n_chunks = int((t_end + 600) // CHUNK_SECONDS) + 1
    (a.out / "lip").mkdir(exist_ok=True)
    (a.out / "sub").mkdir(exist_ok=True)
    lip: dict[int, list] = {}
    if a.faces:
        faces = json.loads(a.faces.read_text())
        if faces.get("expressions"):
            (a.out / "expressions.json").write_text(json.dumps(
                {cid: expression_track(ch) for cid, ch in faces["expressions"].items()}))
        if faces.get("lipFromAudio"):
            spec = faces["lipFromAudio"]
            lip[int(spec["member"])] = lip_from_audio(Path(spec["audio"]), float(spec["from"]), float(spec["to"]))
    for i in range(n_chunks):
        name = f"chunk_{i:04d}.bin"
        s, e = i * CHUNK_SECONDS, (i + 1) * CHUNK_SECONDS
        write_lip(a.out / "lip" / name, {c: [f for f in fr if s <= f[0] < e] for c, fr in lip.items()
                                         if any(s <= f[0] < e for f in fr)})
        if not (a.out / "sub" / name).exists():
            write_sub(a.out / "sub" / name, {})
    if a.video:
        ix["video"] = a.video
    if a.cameras:
        ix["cameras"] = json.loads(a.cameras.read_text()).get("cameras", [])
    if a.camera:
        shutil.copy(a.camera, a.out / "camera.json")
        ix["camera"] = True
    if a.props:
        props = json.loads(a.props.read_text())
        moved = {int(k): tuple(float(v) for v in d.split(","))
                 for k, d in (kv.split("=") for kv in a.prop_offsets.split(";") if kv)}
        for p in props.get("props", []):
            p["images"] = []
            if p["prop"] in moved:
                dx, dz = moved[p["prop"]]
                p["position"] = [[t, [x + dx, y, z + dz]] for t, (x, y, z) in p["position"]]
        (a.out / "props.json").write_text(json.dumps(props, ensure_ascii=False))
        ix["props"] = len(props.get("props", []))
    if a.camera_pose:
        import math
        x, y, z, pitch, fov = (float(v) for v in a.camera_pose.split(","))
        # Euler (pitch, 180, 0) as a Unity quaternion (ZXY order): yaw 180 about y, then pitch about x
        h = math.radians(pitch) / 2
        quat = [0.0, math.cos(h), -math.sin(h), 0.0]
        for cam in ix.get("cameras", []):
            cam.update({"name": "estimated from the stream's video", "position": [x, y, z],
                        "euler": [pitch, 180.0, 0.0], "fov": fov})
        cj = json.loads((a.out / "camera.json").read_text()) if (a.out / "camera.json").exists() else {
            "format": "live-camera/1", "switch": [[0.0, 1, 9]], "virtual": [], "virtualFov": []}
        cj["cameraman"] = [[0.0, x, y, z, *quat, fov]]
        (a.out / "camera.json").write_text(json.dumps(cj))
        ix["camera"] = True
    if a.audio:
        subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-i", str(a.audio), "-vn", "-c:a", "copy",
                        "-movflags", "+faststart", "-y", str(a.out / "audio.m4a")], check=True)
        dur = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0",
                              str(a.out / "audio.m4a")], capture_output=True, text=True).stdout.strip()
        if dur:
            ix["duration"] = float(dur)
    (a.out / "index.json").write_text(json.dumps(ix, ensure_ascii=False, indent=1))
    print(f"{a.out}: {', '.join(f'{c}: {len(motion[c])} frames' for c in sorted(want))}, "
          f"{sum(len(v) for v in sub.values())} sub frames, {len(chunks)} chunk(s), t {t_start:.1f}-{t_end:.1f}")


if __name__ == "__main__":
    main()
