#!/usr/bin/env python3
"""How the game's CRI runtime plays a story SE cue: which wave, how loud, at what pitch, measured play by play.

The story SE cues (the "adv" cue sheet) aren't one wave each: a motion's footstep, clap or cloth cue is a CRI
sequence that picks one of 2-5 tracks per play (SequenceTable Type 4, "random no repeat"), and the sequence and
synth tables carry commands no public ACB tool names. So rather than read them, this plays each cue through the
game's own libcri_ware_unity.so (scripts/cri_reverb/harness.c, "cue" mode, on the arm64 emulator like
scripts/capture_cri_reverb.py) the way SoundManager.Play does (criAtomExPlayer_SetCueName + Start), records the
input of the bus the cue plays on (SE_Design_Other, before its effects and volume), and matches each recording
against the cue's waves (decoded by vgmstream, as export_voices.py does): the wave, its gain and its pitch.

  capture:  plays every cue --plays times into --raw (local scratch, not committed)
  analyze:  prints per cue the waves picked, the gain (dB re the decoded wave) and pitch (cents) per play

Usage: uv run scripts/capture_cri_cues.py capture [--serial emulator-5554] [--plays 24] [cues...]
       uv run scripts/capture_cri_cues.py analyze [cues...]
Needs what capture_cri_reverb.py needs (the Android SDK, a JDK, adb with the device up).
"""
from __future__ import annotations

import argparse
import struct
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import capture_cri_reverb as CR  # noqa: E402
import export_motion_se as MS  # noqa: E402
from export_bus_snapshots import parse_utf  # noqa: E402

DEFAULT_RAW = Path.home() / ".cache" / "hasu-web-reader" / "cri-cues" / "raw"
BUS = "SE_Design_Other"
SECONDS = 1.5
# the cues story motions play and [SE環境設定] swaps in (scripts/export_motion_se.py)
DEFAULT_CUES = [
    "se_adv_clap_0001", "se_adv_footsteps_wood_0001", "se_adv_footsteps_dirt_0001", "se_adv_footsteps_concrete_0001",
    "se_adv_cloth_shake_0001", "se_adv_boat_0001", "se_adv_stomp_0001", "se_adv_stomp_concrete_0001",
    "se_adv_door_knockmotion_0001", "se_adv_brushoff_0001", "se_adv_brushoff_0002", "se_adv_brushoff_0003",
]


def capture(args) -> None:
    tools = CR.sdk()
    adb = [tools["adb"], "-s", args.serial] if args.serial else [tools["adb"]]
    bus = CR.bus_numbers(args.apk)[BUS]
    acb = MS.se_acb()
    with tempfile.TemporaryDirectory() as tmp:
        apk = CR.build_apk(args.apk, Path(tmp) / "apk", tools)
        subprocess.run([*map(str, adb), "uninstall", CR.PACKAGE], capture_output=True)
        CR.run([*adb, "install", apk], capture_output=True)
    CR.run([*adb, "push", acb, "/data/local/tmp/se.acb"], capture_output=True)
    CR.run([*adb, "shell", f"cat /data/local/tmp/se.acb | run-as {CR.PACKAGE} sh -c 'mkdir -p files && cat > files/se.acb'"])
    args.raw.mkdir(parents=True, exist_ok=True)
    for cue in args.cues:
        CR.run([*adb, "shell", "am", "force-stop", CR.PACKAGE])
        CR.run([*adb, "shell", "run-as", CR.PACKAGE, "rm", "-f", "files/status", "files/out.f32"])
        path = f"/data/data/{CR.PACKAGE}/files/se.acb"
        cmd = f"libcri_ware_unity.so ACF OUT cue {path} {bus} {SECONDS} {args.plays} {cue}"
        CR.run([*adb, "shell", "am", "start", "-n", f"{CR.PACKAGE}/.MainActivity", "--es", "args", f"'{cmd}'"],
               capture_output=True)
        st = ""
        for _ in range(int(SECONDS * args.plays * 2) + 60):
            time.sleep(0.5)
            st = subprocess.run([*map(str, adb), "shell", "run-as", CR.PACKAGE, "cat", "files/status"],
                                capture_output=True, text=True).stdout.strip()
            if st:
                break
        if st != "0":
            log = subprocess.run([*map(str, adb), "logcat", "-d", "-s", "crireverb:*"], capture_output=True,
                                 text=True).stdout
            raise SystemExit(f"{cue}: harness returned {st or 'nothing'}\n{log[-3000:]}")
        data = subprocess.run([*map(str, adb), "exec-out", "run-as", CR.PACKAGE, "cat", "files/out.f32"],
                              capture_output=True, check=True).stdout
        (args.raw / f"{cue}.f32").write_bytes(data)
        print(f"{cue}: {args.plays} plays")


def load(path: Path):
    data = path.read_bytes()
    rate, ch, frames, n = struct.unpack("<4i", data[:16])
    out, o = [], 16
    for _ in range(n):
        (samples,) = struct.unpack("<q", data[o : o + 8])
        x = np.frombuffer(data[o + 8 : o + 8 + frames * ch * 4], "<f4").reshape(frames, ch).astype(np.float64)
        out.append((samples, x))
        o += 8 + frames * ch * 4
    return rate, out


def decode_waves(acb: Path, ids: list[int], work: Path) -> dict[int, np.ndarray]:
    """The cue sheet's waves by memory-AWB id, as float stereo."""
    out = {}
    for i in sorted(set(ids)):
        raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(MS.decode_wave(acb, i, work)), "-f", "f32le", "-ac", "2",
                              "-"], capture_output=True, check=True).stdout
        out[i] = np.frombuffer(raw, "<f4").reshape(-1, 2).astype(np.float64)
    return out


def match(rec: np.ndarray, wave: np.ndarray) -> tuple[float, float, float]:
    """Best (residual dB, gain dB, pitch cents) of `rec` against `wave` resampled over ±400 cents (5-cent steps,
    then 0.5 around the best)."""
    r = rec.mean(1)
    size = 1 << (len(r) + len(wave) * 2).bit_length()
    fr = np.fft.rfft(r, size)

    def fit(cents: float) -> tuple[float, float, float]:
        ratio = 2 ** (cents / 1200)  # played faster = higher
        n = int(len(wave) / ratio)
        if n < 8 or n > len(r):
            return (np.inf, 0.0, cents)
        w = np.interp(np.arange(n) * ratio, np.arange(len(wave)), wave.mean(1))
        corr = np.fft.irfft(fr * np.conj(np.fft.rfft(w, size)), size)[: len(r) - n + 1]
        k = int(np.argmax(np.abs(corr)))
        seg = r[k : k + n]
        g = float(seg @ w / (w @ w))
        res = float(10 * np.log10(((seg - g * w) ** 2).sum() / (seg**2).sum() + 1e-30))
        return (res, 20 * np.log10(abs(g) + 1e-30), float(cents))

    best = min(fit(c) for c in np.arange(-400, 401, 5))
    return min(fit(c) for c in np.arange(best[2] - 5, best[2] + 5.01, 0.5))


def analyze(args) -> None:
    acb = MS.se_acb()
    sheet = parse_utf(acb.read_bytes())[0]
    with tempfile.TemporaryDirectory() as tmp:
        for cue in args.cues:
            path = args.raw / f"{cue}.f32"
            if not path.exists():
                print(f"{cue}: not captured")
                continue
            spec = MS.read_cue(sheet, cue)
            if spec is None:
                print(f"{cue}: not in the adv cue sheet")
                continue
            ids = spec["awb"]
            waves = decode_waves(acb, ids, Path(tmp))
            by_len: dict[int, list[int]] = {}
            for i, w in waves.items():
                by_len.setdefault(len(w), []).append(i)
            rate, plays = load(path)
            print(f"{cue}: waves {ids} ({', '.join(str(len(waves[i])) for i in ids)} samples)")
            prev = None
            for p, (samples, x) in enumerate(plays):
                if samples not in by_len:
                    print(f"  play {p}: wave of {samples} samples isn't one of the cue's")
                    continue
                # waves of the same length (the wood footsteps' five): the one that fits
                (res, gain, cents), wid = min((match(x, waves[i]), i) for i in by_len[samples])
                print(f"  play {p:2d}: wave {ids.index(wid)}{' (repeat)' if wid == prev else ''}  gain {gain:6.2f} dB  "
                      f"pitch {cents:+5.0f} cents  residual {res:6.1f} dB")
                prev = wid


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    for name in ("capture", "analyze"):
        p = sub.add_parser(name)
        p.add_argument("cues", nargs="*", default=DEFAULT_CUES)
        p.add_argument("--raw", type=Path, default=DEFAULT_RAW)
        if name == "capture":
            p.add_argument("--apk", type=Path, default=CR.DEFAULT_APK)
            p.add_argument("--serial")
            p.add_argument("--plays", type=int, default=24)
    args = ap.parse_args()
    capture(args) if args.cmd == "capture" else analyze(args)


if __name__ == "__main__":
    main()
