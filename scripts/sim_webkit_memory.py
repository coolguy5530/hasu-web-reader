"""The iPhone simulator's WebKit processes' memory over time (#193): every `--every` s, the physical footprint (what
jetsam counts on a phone: dirty plus compressed memory) and resident size of each WebContent, GPU and Networking process
of one simulator device, from the Mac side (they're Mac processes under the device's launchd_sim). Optionally posts one
of WebKit's simulated memory-pressure notifications in the device every `--notify-every` s (MemoryPressureHandlerCocoa.mm:
`org.WebKit.lowMemory` is a synchronous critical release, a full GC and cache purge in every WebKit process;
`org.WebKit.memoryWarning` the non-critical one).

    uv run scripts/sim_webkit_memory.py --udid <udid> --out mem.jsonl [--every 0.25] [--secs 180] \
        [--notify org.WebKit.lowMemory --notify-every 2]

Each line: {"wall": epoch ms, "procs": [{"pid", "kind", "footprintMB", "residentMB"}]}, and {"wall", "notify"} per post.
slow_network_probe.js logs the page's epoch time at boot, which lines this up with the page's audio log.
"""

import argparse
import ctypes
import json
import subprocess
import time

ap = argparse.ArgumentParser()
ap.add_argument("--udid", required=True)
ap.add_argument("--out", required=True)
ap.add_argument("--every", type=float, default=0.25)
ap.add_argument("--secs", type=float, default=180)
ap.add_argument("--notify", default="")
ap.add_argument("--notify-every", type=float, default=2)
args = ap.parse_args()

libproc = ctypes.CDLL("/usr/lib/libproc.dylib")


class RusageInfoV4(ctypes.Structure):
    _fields_ = [("uuid", ctypes.c_uint8 * 16)] + [
        (n, ctypes.c_uint64)
        for n in (
            "user_time system_time pkg_idle_wkups interrupt_wkups pageins wired_size resident_size phys_footprint"
        ).split()
    ] + [("rest", ctypes.c_uint64 * 64)]


def usage(pid: int):
    r = RusageInfoV4()
    if libproc.proc_pid_rusage(pid, 4, ctypes.byref(r)) != 0:  # RUSAGE_INFO_V4
        return None
    return r


def device_procs():
    ps = subprocess.run(["ps", "-axo", "pid=,ppid=,command="], capture_output=True, text=True).stdout.splitlines()
    rows = [line.split(None, 2) for line in ps if line.strip()]
    launchd = {r[0] for r in rows if len(r) == 3 and "launchd_sim" in r[2] and args.udid in r[2]}
    out = []
    for r in rows:
        if len(r) < 3 or r[1] not in launchd:
            continue
        for kind in ("WebContent", "GPU", "Networking"):
            if f"com.apple.WebKit.{kind}" in r[2]:
                out.append((int(r[0]), kind))
    return out


end = time.time() + args.secs
next_notify = time.time() + args.notify_every
procs: list[tuple[int, str]] = []
last_scan = 0.0
with open(args.out, "w") as f:
    while time.time() < end:
        now = time.time()
        if now - last_scan > 2:
            procs, last_scan = device_procs(), now
        rows = []
        for pid, kind in procs:
            r = usage(pid)
            if r:
                rows.append({"pid": pid, "kind": kind, "footprintMB": round(r.phys_footprint / 1e6, 1),
                             "residentMB": round(r.resident_size / 1e6, 1), "pageins": r.pageins})
        f.write(json.dumps({"wall": round(now * 1000), "procs": rows}) + "\n")
        if args.notify and now >= next_notify:
            # (not waited for: the sampling goes on through the release it sets off)
            subprocess.Popen(["xcrun", "simctl", "spawn", args.udid, "notifyutil", "-p", args.notify],
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            f.write(json.dumps({"wall": round(now * 1000), "notify": args.notify}) + "\n")
            next_notify = now + args.notify_every
        f.flush()
        time.sleep(max(0.0, args.every - (time.time() - now)))
