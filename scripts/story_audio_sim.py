"""One story part read in iPhone-simulator Safari on the slow link, with its WebKit processes' memory alongside (#193).

Starts scripts/slow_network_serve.mjs (with the page probe) on a build, empties Safari's caches and website data (the
Cache API's copies too), starts scripts/sim_webkit_memory.py, opens the part, taps "Click to start with sound" once
line 1 is up and then Auto, lets it read for `--secs`, and keeps `<name>-page.jsonl`, `<name>-requests.jsonl`,
`<name>.pcm` (what the audio graph rendered) and `<name>-mem.jsonl` in `--out`. Then
scripts/story_audio_memory_report.py lines them up.

    VITE_ASSET_BASE_URL=https://127.0.0.1:5393/a npx vite build --outDir <dist>
    uv run scripts/story_audio_sim.py --udid <udid> --dist <dist> --story 103-ep3-part1 --kbps 1600 --rtt 150 \
        --secs 120 --name main-slow [--lite] [--nocache] [--no-tap] [--notify org.WebKit.lowMemory --notify-every 2] [--port 5393] [--out DIR]

Use a simulator no other session has booted (docs/dev-environment.md, "A slow phone network"); the taps are in points
for an iPhone 18 Pro in portrait. Sandbox off (simctl, idb, the server's port).
"""

import argparse
import json
import os
import shutil
import subprocess
import sys
import time

here = os.path.dirname(os.path.abspath(__file__))
ap = argparse.ArgumentParser()
ap.add_argument("--udid", required=True)
ap.add_argument("--dist", required=True)
ap.add_argument("--story", default="103-ep3-part1")
ap.add_argument("--kbps", default="1600")
ap.add_argument("--rtt", default="150")
ap.add_argument("--secs", type=float, default=120)
ap.add_argument("--name", default="run")
ap.add_argument("--port", default="5393")
ap.add_argument("--out", default=".inspect-tmp/slow-network")
ap.add_argument("--notify", default="")
ap.add_argument("--notify-every", default="2")
ap.add_argument("--load-timeout", type=float, default=300)
ap.add_argument("--no-tap", action="store_true", help="never tap (the AudioContext stays interrupted): the loading alone")
ap.add_argument("--nocache", action="store_true", help="no Cache API (probe-nocache): assetCache.ts keeps no copies")
ap.add_argument("--lite", action="store_true", help="no AudioWorklet in the probe (probe-lite): late renders from the audio clock only")
args = ap.parse_args()

START = (200, 279)  # "Click to start with sound" (points)
AUTO = (164, 437)  # Auto
page_log = os.path.join(args.out, "page.jsonl")


def sh(*cmd, check=False):
    return subprocess.run(cmd, capture_output=True, text=True, check=check)


def log():
    try:
        return [json.loads(line) for line in open(page_log) if line.strip()]
    except (FileNotFoundError, json.JSONDecodeError):
        return []


def tap(xy, why):
    sh("idb", "ui", "tap", str(xy[0]), str(xy[1]), "--udid", args.udid, "--reason", why)


def wait(pred, secs):
    end = time.time() + secs
    while time.time() < end:
        if pred(log()):
            return True
        time.sleep(0.5)
    return False


# a clean Safari: no HTTP cache, no Cache API copies (#216), no service workers
sh("xcrun", "simctl", "terminate", args.udid, "com.apple.mobilesafari")
container = sh("xcrun", "simctl", "get_app_container", args.udid, "com.apple.mobilesafari", "data")
data = container.stdout.strip()
# (only inside the device's own Safari container: an empty answer would make these paths relative to here)
if container.returncode != 0 or not os.path.isabs(data) or args.udid not in data:
    sys.exit(f"no Safari data container for {args.udid}: {container.stderr.strip()}")
for sub in ("Library/Caches", "tmp", "Library/WebKit"):
    shutil.rmtree(os.path.join(data, sub), ignore_errors=True)

server = subprocess.Popen(["node", os.path.join(here, "slow_network_serve.mjs"), "--dist", args.dist, "--port", args.port,
                           "--kbps", args.kbps, "--rtt", args.rtt, "--probe", "--out", args.out])
time.sleep(1.5)
mem_file = os.path.join(args.out, f"{args.name}-mem.jsonl")
sampler = subprocess.Popen([sys.executable, "-I", os.path.join(here, "sim_webkit_memory.py"), "--udid", args.udid, "--out", mem_file,
                            "--secs", str(args.load_timeout + args.secs + 30)]
                           + (["--notify", args.notify, "--notify-every", args.notify_every] if args.notify else []))
try:
    sh("xcrun", "simctl", "openurl", args.udid, f"https://127.0.0.1:{args.port}/?story={args.story}" + ("&probe-lite" if args.lite else "") + ("&probe-nocache" if args.nocache else ""), check=True)
    shown = lambda lg: any(e["ev"] == "status" and e["text"] == "" for e in lg) and any(
        e["ev"] == "status" and e["text"].startswith("Loading") for e in lg)
    if not wait(shown, args.load_timeout):
        print("line 1 never came up", file=sys.stderr)
    running = lambda lg: any(e["ev"] == "ctx-state" and e["state"] == "running" for e in lg)
    for _ in range(0 if args.no_tap else 4):
        time.sleep(1.5)
        tap(START, "the start button is a canvas overlay without an accessibility label in Safari's tree")
        if wait(running, 4):
            break
    time.sleep(1.5)
    if not args.no_tap:
        tap(AUTO, "same layout as the start button; Auto starts auto mode")
    time.sleep(args.secs)
    time.sleep(1.5)  # the probe's last post
finally:
    sampler.terminate()
    server.terminate()
    server.wait()
for src, dst in (("page.jsonl", f"{args.name}-page.jsonl"), ("requests.jsonl", f"{args.name}-requests.jsonl"), ("pcm.raw", f"{args.name}.pcm")):
    shutil.copyfile(os.path.join(args.out, src), os.path.join(args.out, dst))
lines = [e["line"] for e in log() if e["ev"] == "line"]
print(f"{args.name}: read to line {lines[-1] if lines else '?'}; wrote {args.out}/{args.name}-*")
