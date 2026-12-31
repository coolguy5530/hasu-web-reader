#!/usr/bin/env python3
"""The story's bus-snapshot reverbs, captured from CRI's own DSP code running on Android.

The snapshots ([スナップショット設定 bathroom|smallhall|largehall], scripts/export_bus_snapshots.py) send the voices
and SEs to reverb buses whose effects, CRIWARE/Reverb, CRIWARE/I3DL2Reverb and CRIWARE/I3DL2Reverb2, are code
inside CRI's runtime (libcri_ware_unity.so). How they sound isn't in the ACF, so this runs that code: a small app
(scripts/cri_reverb/: harness.c, MainActivity.java) packs the game's own libcri_ware_unity.so and
School_Sound.acf from the 5.1.0 APK, initializes CRI the way the game's CriWareInitializer does (its level0
settings: 48 kHz, Native renderer), registers the ACF, attaches its "main" DSP bus setting and applies a snapshot,
then a bus filter callback (criAtomExAsr_SetBusFilterCallback) writes a test signal into a bus (before its
effects) and another records a bus's output. Run on an arm64 Android device or emulator (the LLLL_alfa AVD on an
Apple Silicon Mac runs arm64 natively).

  capture: build and install the app, record each reverb bus's response to an impulse in its left and in its
           right input, plus checks (a repeat, two impulses, noise, and the whole voice / SE path under each
           snapshot), into --raw (local scratch: the game's output, not committed).
  export:  check the recordings (time-invariant, linear, repeatable; the path = dry + return × the effect's
           response), then write the impulse responses the reader convolves with (src/engine/busSnapshot.ts) to
           public/assets/story/reverb/ (16-bit FLAC, peak-normalized, cut where 70 dB of the energy has decayed)
           and src/engine/reverbImpulses.json (files, gain, input layout per reverb bus).

Usage: uv run scripts/capture_cri_reverb.py capture [--apk PATH] [--serial emulator-5554] [--raw DIR]
       uv run scripts/capture_cri_reverb.py export [--raw DIR]
Then uv run scripts/upload_assets.py story/reverb (it refreshes src/assetVersions.ts).
Needs the Android SDK (NDK, build-tools, a platform android.jar; $ANDROID_HOME, default ~/Library/Android/sdk), a
JDK ($JAVA_HOME, default Android Studio's), adb with the device up, and ffmpeg.
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import time
import wave
import zipfile
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from export_bus_snapshots import ACF_IN_APK, DEFAULT_APK, MAIN, ROOT, parse_utf  # noqa: E402

SRC = ROOT / "scripts" / "cri_reverb"
PACKAGE = "org.hasuarchive.crireverb"
LIB_IN_APK = "lib/arm64-v8a/libcri_ware_unity.so"
DEFAULT_RAW = MAIN / ".inspect-tmp" / "cri-reverb" / "raw"
OUT_DIR = ROOT / "public" / "assets" / "story" / "reverb"
OUT_JSON = ROOT / "src" / "engine" / "reverbImpulses.json"
SNAPSHOTS_JSON = ROOT / "src" / "engine" / "busSnapshots.json"
SECONDS = 4.0  # every response is under -100 dB well before this
CUT_DB = -70.0  # the exported response stops where this much of its energy has decayed
FADE_S = 0.01

# the reverb each effect bus's response is exported as. "mono": a 2-channel response to the same signal in both
# inputs, fed the bus input downmixed to mono, exact when the source is mono (the voices) or when the effect sums
# its inputs (CRIWARE/Reverb, checked in export); "stereo": a true-stereo pair (left input, right input), for
# CRIWARE/I3DL2Reverb2, whose two inputs differ and whose SEs are mostly stereo
LAYOUT = {
    "Effect_Common_VO_Rev1": ("i3dl2reverb", "mono"),
    "Effect_Common_VO_Rev2": ("reverb", "mono"),
    "Effect_Common_SE_Rev1": ("i3dl2reverb2", "stereo"),
    "Effect_Common_SE_Rev2": ("reverb", "mono"),
}


def sdk() -> dict[str, Path]:
    home = Path(os.environ.get("ANDROID_HOME") or Path.home() / "Library" / "Android" / "sdk")
    newest = lambda d: sorted(d.iterdir(), key=lambda p: [int(x) if x.isdigit() else 0 for x in p.name.split(".")])[-1]  # noqa: E731
    ndk = newest(home / "ndk")
    host = next((ndk / "toolchains" / "llvm" / "prebuilt").iterdir())
    plats = sorted((home / "platforms").iterdir(), key=lambda p: int(p.name.split("-")[-1]))
    java = Path(os.environ.get("JAVA_HOME") or "/Applications/Android Studio.app/Contents/jbr/Contents/Home")
    return {
        "clang": host / "bin" / "aarch64-linux-android26-clang",
        "bt": newest(home / "build-tools"),
        "jar": plats[-1] / "android.jar",
        "adb": home / "platform-tools" / "adb",
        "java": java,
    }


def run(cmd: list, **kw) -> subprocess.CompletedProcess:
    return subprocess.run([str(c) for c in cmd], check=True, **kw)


def build_apk(apk: Path, work: Path, tools: dict[str, Path]) -> Path:
    """The capture app: harness.c + MainActivity, with the game's libcri_ware_unity.so and ACF inside."""
    if work.exists():
        shutil.rmtree(work)
    (work / "lib" / "arm64-v8a").mkdir(parents=True)
    (work / "assets").mkdir()
    with zipfile.ZipFile(apk) as z:
        (work / LIB_IN_APK).write_bytes(z.read(LIB_IN_APK))
        (work / "assets" / "School_Sound.acf").write_bytes(z.read(ACF_IN_APK))
    run([tools["clang"], "-O2", "-Wall", "-shared", "-fPIC", "-o", work / "lib/arm64-v8a/libharness.so",
         SRC / "harness.c", "-ldl", "-llog"])
    env = {**os.environ, "JAVA_HOME": str(tools["java"]), "PATH": f"{tools['java'] / 'bin'}:{os.environ['PATH']}"}
    java = sorted((SRC / "java").rglob("*.java"))
    run([tools["java"] / "bin" / "javac", "--release", "11", "-nowarn", "-classpath", tools["jar"],
         "-d", work / "classes", *java], env=env)
    classes = sorted((work / "classes").rglob("*.class"))
    run([tools["bt"] / "d8", "--min-api", "26", "--lib", tools["jar"], "--output", work, *classes], env=env)
    run([tools["bt"] / "aapt2", "link", "-o", work / "base.apk", "--manifest", SRC / "AndroidManifest.xml",
         "-I", tools["jar"], "-A", work / "assets"])
    with zipfile.ZipFile(work / "base.apk", "a") as z:
        z.write(work / "classes.dex", "classes.dex")
        for so in sorted((work / "lib" / "arm64-v8a").iterdir()):
            z.write(so, f"lib/arm64-v8a/{so.name}")
    run([tools["bt"] / "zipalign", "-f", "-p", "4", work / "base.apk", work / "aligned.apk"])
    run([tools["java"] / "bin" / "keytool", "-genkeypair", "-keystore", work / "debug.keystore", "-storepass",
         "android", "-keypass", "android", "-alias", "key", "-keyalg", "RSA", "-validity", "10000", "-dname",
         "CN=crireverb"], env=env, capture_output=True)
    out = work / "crireverb.apk"
    run([tools["bt"] / "apksigner", "sign", "--ks", work / "debug.keystore", "--ks-pass", "pass:android",
         "--out", out, work / "aligned.apk"], env=env)
    return out


def bus_numbers(apk: Path) -> dict[str, int]:
    """Bus index in the ACF's "main" DSP bus setting (what criAtomExAsr_SetBusFilterCallback takes), by name."""
    with zipfile.ZipFile(apk) as z:
        h = parse_utf(z.read(ACF_IN_APK))[0]
    names = [r["StringValue"] for r in h["BusNameTable"]]
    (main,) = [s for s in h["DspSettingTable"] if s["Name"] == "main"]
    rows = h["BusTable"][main["StartIndex"] : main["StartIndex"] + main["NumBuses"]]
    return {names[b["BusNameIndex"]]: b["BusNo"] for b in rows}


def capture(args) -> None:
    tools = sdk()
    adb = [tools["adb"], "-s", args.serial] if args.serial else [tools["adb"]]
    buses = bus_numbers(args.apk)
    with tempfile.TemporaryDirectory() as tmp:
        apk = build_apk(args.apk, Path(tmp) / "apk", tools)
        subprocess.run([*map(str, adb), "uninstall", PACKAGE], capture_output=True)  # signed with a fresh key
        run([*adb, "install", apk], capture_output=True)
    args.raw.mkdir(parents=True, exist_ok=True)

    def job(name: str, snapshot: str, inject: str, mask: int, record: str, signal: str) -> None:
        run([*adb, "shell", "am", "force-stop", PACKAGE])
        run([*adb, "shell", "run-as", PACKAGE, "rm", "-f", "files/status", "files/out.f32"])
        cmd = f"libcri_ware_unity.so ACF OUT {snapshot} {buses[inject]} {mask} {buses[record]} {signal} {SECONDS}"
        run([*adb, "shell", "am", "start", "-n", f"{PACKAGE}/.MainActivity", "--es", "args", f"'{cmd}'"],
            capture_output=True)
        for _ in range(int(SECONDS) * 10 + 60):
            time.sleep(0.5)
            st = subprocess.run([*map(str, adb), "shell", "run-as", PACKAGE, "cat", "files/status"],
                                capture_output=True, text=True).stdout.strip()
            if st:
                break
        if st != "0":
            log = subprocess.run([*map(str, adb), "logcat", "-d", "-s", "crireverb:*"], capture_output=True,
                                 text=True).stdout
            raise SystemExit(f"{name}: harness returned {st or 'nothing'}\n{log[-3000:]}")
        data = subprocess.run([*map(str, adb), "exec-out", "run-as", PACKAGE, "cat", "files/out.f32"],
                              capture_output=True, check=True).stdout
        (args.raw / f"{name}.f32").write_bytes(data)
        rate, ch, frames, at = struct.unpack("<4i", data[:16])
        print(f"{name}: {frames} frames x {ch} ch at {rate} Hz")

    for fx in LAYOUT:
        for side, mask in (("L", 1), ("R", 2)):
            job(f"{fx}_{side}", "-", fx, mask, fx, "impulse")
    first = next(iter(LAYOUT))
    job(f"{first}_L_repeat", "bathroom", first, 1, first, "impulse")  # same again, and under a snapshot
    for fx in LAYOUT:
        job(f"{fx}_L_impulse2", "-", fx, 1, fx, "impulse2")
        job(f"{fx}_LR_noise", "-", fx, 3, fx, "noise")
    snaps = json.loads(SNAPSHOTS_JSON.read_text())
    for snap in snaps["snapshots"]:
        name = "-" if snap == "none" else snap
        job(f"path_voice_{snap}", name, snaps["voiceBus"], 3, "VO_Master", "impulse")
        job(f"path_se_{snap}", name, snaps["seBus"], 3, "SE_Master", "impulse")


def load(path: Path) -> tuple[int, np.ndarray, int]:
    data = path.read_bytes()
    rate, ch, frames, at = struct.unpack("<4i", data[:16])
    x = np.frombuffer(data[16:], "<f4").reshape(-1, ch).astype(np.float64)
    return rate, x, at


def xorshift_noise(n: int) -> np.ndarray:
    """harness.c's "noise" signal."""
    out, x = np.empty(n, np.float32), 2463534242
    for i in range(n):
        x ^= (x << 13) & 0xFFFFFFFF
        x ^= x >> 17
        x ^= (x << 5) & 0xFFFFFFFF
        out[i] = (np.float32((x >> 8) / 16777216.0) - np.float32(0.5)) * np.float32(0.5)
    return out.astype(np.float64)


def fftconv(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    n = len(a) + len(b) - 1
    size = 1 << (n - 1).bit_length()
    return np.fft.irfft(np.fft.rfft(a, size) * np.fft.rfft(b, size), size)[:n]


def rel_db(err: np.ndarray, ref: np.ndarray) -> float:
    return float(10 * np.log10((err**2).sum() / (ref**2).sum() + 1e-30))


def write_flac(path: Path, x: np.ndarray, rate: int, peak: float) -> float:
    """16-bit FLAC scaled so `peak` is 0.999; returns the gain that undoes the scaling."""
    pcm = np.round(x / peak * 0.999 * 32767).astype("<i2")
    with tempfile.TemporaryDirectory() as tmp:
        wav = Path(tmp) / "x.wav"
        with wave.open(str(wav), "wb") as w:
            w.setnchannels(x.shape[1])
            w.setsampwidth(2)
            w.setframerate(rate)
            w.writeframes(pcm.tobytes())
        run(["ffmpeg", "-v", "error", "-y", "-i", wav, "-c:a", "flac", "-compression_level", "12", path])
    return peak / (0.999 * 32767) * 32768  # decodeAudioData gives int16 / 32768


def read_flac(path: Path, channels: int) -> np.ndarray:
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-f", "f32le", "-"], capture_output=True,
                         check=True).stdout
    return np.frombuffer(raw, "<f4").reshape(-1, channels).astype(np.float64)


def export(args) -> None:
    snaps = json.loads(SNAPSHOTS_JSON.read_text())
    resp: dict[str, tuple[np.ndarray, np.ndarray]] = {}
    rate = None
    for fx in LAYOUT:
        rl, left, at_l = load(args.raw / f"{fx}_L.f32")
        rr, right, at_r = load(args.raw / f"{fx}_R.f32")
        assert rl == rr and (rate is None or rate == rl)
        rate = rl
        n = min(len(left) - at_l, len(right) - at_r)
        resp[fx] = (left[at_l : at_l + n], right[at_r : at_r + n])

    print("checks (residual energy re the signal's):")
    first = next(iter(LAYOUT))
    _, rep, at = load(args.raw / f"{first}_L_repeat.f32")
    h = resp[first][0]
    n = min(len(h), len(rep) - at)
    d = rel_db(rep[at : at + n] - h[:n], h[:n])
    print(f"  {first}: again, under bathroom: {d:.1f} dB")
    assert d < -60
    for fx, (hl, hr) in resp.items():
        _, y, at = load(args.raw / f"{fx}_L_impulse2.f32")
        y = y[at:]
        n = min(len(y), len(hl))
        pred = 0.5 * hl[:n].copy()
        pred[12345:] += 0.25 * hl[: n - 12345]
        d1 = rel_db(y[:n] - pred, pred)
        _, y, at = load(args.raw / f"{fx}_LR_noise.f32")
        y = y[at:]
        s = xorshift_noise(rate // 2)
        n = min(len(y), len(hl))
        pred = np.stack([fftconv(s, hl[:, c] + hr[:, c])[:n] for c in range(2)], 1)
        d2 = rel_db(y[:n] - pred, pred)
        print(f"  {fx}: 0.5 + 0.25 impulses 12345 samples apart {d1:.1f} dB, 0.5 s of noise {d2:.1f} dB")
        assert d1 < -50 and d2 < -50
    for kind, bus in (("voice", snaps["voiceBus"]), ("se", snaps["seBus"])):
        for snap, s in snaps["snapshots"].items():
            _, y, at = load(args.raw / f"path_{kind}_{snap}.f32")
            y = y[at:]
            dry = np.zeros_like(y)
            dry[0] = 1.0
            pred = dry.copy()
            for fx, level in s["sends"][bus].items():
                hl, hr = resp[fx]
                n = min(len(y), len(hl))
                pred[:n] += level * s["returns"][fx] * (hl[:n] + hr[:n])
            d = rel_db(y - pred, pred)
            print(f"  {kind} path under {snap}: dry + send x return x response {d:.1f} dB")
            assert d < -50

    def same(a: np.ndarray, b: np.ndarray) -> float:
        n = min(len(a), len(b))
        return rel_db(a[:n] - b[:n], a[:n])

    for name, _ in set(LAYOUT.values()):
        users = [fx for fx, (n, _) in LAYOUT.items() if n == name]
        for fx in users[1:]:
            d = same(resp[users[0]][0], resp[fx][0])
            print(f"  {users[0]} vs {fx}: {d:.1f} dB")
            assert d < -60
    for fx, (name, layout) in LAYOUT.items():
        hl, hr = resp[fx]
        print(f"  {fx}: left vs right input {same(hl, hr):.1f} dB")
        if layout == "mono" and snaps["effects"][fx]["returnTo"] != "VO_Master":
            assert same(hl, hr) < -60, f"{fx} doesn't sum its inputs"

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    doc = {
        "source": "CRI's own DSPs (libcri_ware_unity.so, client 5.1.0 APK) with School_Sound.acf, recorded on "
                  "Android by scripts/capture_cri_reverb.py",
        "sampleRate": rate,
        "effects": {},
    }
    done: dict[str, dict] = {}
    for fx, (name, layout) in LAYOUT.items():
        if name not in done:
            hl, hr = resp[fx]
            parts = [hl + hr] if layout == "mono" else [hl, hr]
            energy = sum((p**2).sum(1) for p in parts)
            left = np.cumsum(energy[::-1])[::-1]
            below = 10 * np.log10(left / left[0] + 1e-30) < CUT_DB
            if not below.any():
                raise SystemExit(f"{fx}: hasn't decayed {-CUT_DB:.0f} dB in {SECONDS} s; record longer (SECONDS)")
            n = int(np.argmax(below))
            fade = int(FADE_S * rate)
            ramp = np.ones(n)
            ramp[n - fade :] = 0.5 + 0.5 * np.cos(np.linspace(0, np.pi, fade))
            files = []
            peak = max(float(np.abs(p[:n]).max()) for p in parts)  # one gain for a true-stereo pair
            for i, p in enumerate(parts):
                x = p[:n] * ramp[:, None]
                file = f"{name}.flac" if layout == "mono" else f"{name}_{'LR'[i]}.flac"
                g = write_flac(OUT_DIR / file, x, rate, peak)
                back = read_flac(OUT_DIR / file, 2) * g
                err = rel_db(back - p[: len(back)], p)
                print(f"  {file}: {n / rate:.2f} s, {(OUT_DIR / file).stat().st_size / 1024:.0f} KB, "
                      f"vs the recording {err:.1f} dB")
                files.append(f"/assets/story/reverb/{file}")
            done[name] = {"files": files, "gain": round(g, 9), "input": layout}
        doc["effects"][fx] = done[name]
    OUT_JSON.write_text(json.dumps(doc, indent=2) + "\n")
    print(f"wrote {OUT_JSON.relative_to(ROOT)} and {OUT_DIR.relative_to(ROOT)}/")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("capture")
    c.add_argument("--apk", type=Path, default=DEFAULT_APK)
    c.add_argument("--serial", help="adb device (default: the only one)")
    c.add_argument("--raw", type=Path, default=DEFAULT_RAW)
    e = sub.add_parser("export")
    e.add_argument("--raw", type=Path, default=DEFAULT_RAW)
    args = ap.parse_args()
    capture(args) if args.cmd == "capture" else export(args)


if __name__ == "__main__":
    main()
