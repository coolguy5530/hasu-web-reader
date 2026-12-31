# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy>=2", "opencv-python-headless>=4.10", "pillow>=10", "scipy>=1.13", "torch>=2.5", "kornia>=0.8",
#                 "rembg[cpu]>=2.0.60"]
# ///
"""Grade screen_recon.py's cameras solved from the archive video against a live's real song cameras (#945).

Bloom Garden Party (fes-20260330) has both the archive video and the song cameras the game played, so the cameras
screen_recon.py's `track` finds in its video can be checked against the true ones before trusting the method on a
live whose song cameras aren't in the dump. Needs the render server (scripts/recon_render_server.mjs, started with
RECON_EVAL=1 for `truth`) on the live, and `shots` / `track` run first. Files go to screen_recon.py's work folder.

  truth LIVE --segments 12 [--until V]
        the viewer's own On air camera at every frame of each segment (gt_<NN>.npz): stepped at 30 fps from the
        segment's start with On air on, so damped shots play in as they did on air (three.js space, the poses
        screen_recon.py uses)
  grade LIVE --segments 12 [--until V] [--every 10]
        every 10th frame: the members' joints projected at 1920 x 1080 through the true camera and the solved one,
        the median distance over the joints the true camera sees; "right" under 2% of the frame width (38 px),
        "close" under 5% (96 px), else "wrong"; grade.json
  sheet LIVE --segment 12
        the archive frame, the true camera's render and the solved one's side by side at a few graded frames
        (camera_grade_<NN>.png)

2026-12-31, 愛し愛しても (segment 12) to 1476 s: solved 15% of the graded frames, right 4%, close 7%, wrong 4%; the
median error of all solved frames 47 px (docs/followups.md, #945).

Usage (sandbox off: the render server's Chrome):
  RECON_EVAL=1 node scripts/recon_render_server.mjs --url "http://127.0.0.1:5173/live.html?live=fes-20260330" --port 8765
  uv run scripts/recon_camera_grade.py truth fes-20260330 --segments 12 --until 1476
"""
from __future__ import annotations

import argparse
import json
import sys
import urllib.request
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))  # python -I leaves the script dir off sys.path
import screen_recon as SR  # noqa: E402

FW, FH = 1920, 1080
STEP_JS = """(async (ts) => {
  const s = window.__liveStage;
  const up = (t) => s.__realUpdate(t);
  if (!s.__gradeOnAir) { s.setOnAir(true); s.__gradeOnAir = true; }
  const out = [];
  for (const t of ts) {
    up(t);
    const started = performance.now();
    while (!(s.store.isReady(t) && s.rigsLoading() === 0 && s.onAirCam.loaded(t))) {
      if (performance.now() - started > 120000) throw new Error('t=' + t + ' did not load');
      await new Promise((r) => setTimeout(r, 50));
      up(t);
    }
    up(t);
    const c = s.camera;
    out.push([...c.position.toArray(), ...c.quaternion.toArray(), c.fov]);
  }
  return out;
})(%s)"""


def evaluate(port: int, js: str):
    req = urllib.request.Request(f"http://127.0.0.1:{port}/eval", data=js.encode(), method="POST")
    return json.loads(urllib.request.urlopen(req, timeout=1200).read())


def cmd_truth(a):
    SR.Renderer(a.port)  # waits for the server to come up
    wdir = SR.work(a.live)
    segs = {s["index"]: s for s in SR.segments(a.live, a.lead)}
    for i in (int(x) for x in a.segments.split(",")):
        s = segs[i]
        vt = s["vstart"] + np.arange(int(round((s["vend"] - s["vstart"]) * SR.FPS))) / SR.FPS
        vt = vt[vt < a.until]
        poses = []
        for k in range(0, len(vt), 150):
            poses += evaluate(a.port, STEP_JS % json.dumps([float(v + a.lead) for v in vt[k:k + 150]]))
            print(f"  segment {i}: {len(poses)}/{len(vt)}", flush=True)
        np.savez(wdir / f"gt_{i:02d}.npz", vt=vt, poses=np.array(poses, float))


def err_px(joints, gt, solved) -> float | None:
    """Median distance at 1080p between the joints through the solved camera and through the true one, over the joints
    the true camera sees in frame; inf if the solved camera has any behind it."""
    X = np.array([p for _, j in joints for p in j.values()], float)
    if not len(X):
        return None
    xg, zg = SR.project(X, gt, FW, FH)
    keep = (zg > 0.2) & (xg[:, 0] >= 0) & (xg[:, 0] < FW) & (xg[:, 1] >= 0) & (xg[:, 1] < FH)
    if keep.sum() < 3:
        return None
    xs, zs = SR.project(X[keep], solved, FW, FH)
    if (zs <= 0.2).any():
        return float("inf")
    return float(np.median(np.linalg.norm(xs - xg[keep], axis=1)))


def cmd_grade(a):
    wdir = SR.work(a.live)
    r = SR.Renderer(a.port)
    report = {}
    for i in (int(x) for x in a.segments.split(",")):
        g, z = np.load(wdir / f"gt_{i:02d}.npz"), np.load(wdir / f"poses_{i:02d}.npz")
        rows = []
        for k in range(0, min(len(g["vt"]), len(z["vt"])), a.every):
            if z["vt"][k] >= a.until:
                break
            solved = z["status"][k] > 0
            e = err_px(r.joints(float(z["vt"][k]) + a.lead), g["poses"][k], z["poses"][k]) if solved else None
            rows.append((float(z["vt"][k]), int(z["status"][k]), e))
        errs = [e for _, st, e in rows if st > 0 and e is not None]
        n = max(len(rows), 1)
        print(f"segment {i}: {len(rows)} frames graded; solved {sum(st > 0 for _, st, _ in rows) / n:.0%}; "
              f"right {sum(e < 38 for e in errs) / n:.0%}, close {sum(38 <= e < 96 for e in errs) / n:.0%}, "
              f"wrong {sum(e >= 96 for e in errs) / n:.0%} (median error of the solved {np.median(errs) if errs else float('nan'):.1f} px)",
              flush=True)
        report[i] = rows
    (wdir / "grade.json").write_text(json.dumps(report))


def cmd_sheet(a):
    import cv2
    wdir = SR.work(a.live)
    g, z = np.load(wdir / f"gt_{a.segment:02d}.npz"), np.load(wdir / f"poses_{a.segment:02d}.npz")
    rows_ = json.loads((wdir / "grade.json").read_text())[str(a.segment)]
    stream = json.loads((wdir / "shots.json").read_text())["stream"]
    r = SR.Renderer(a.port)
    solved = sorted((x for x in rows_ if x[1] > 0 and x[2] is not None), key=lambda x: x[2])
    picks = ([solved[0], solved[len(solved) // 2], solved[-1]] if solved else []) + [x for x in rows_ if x[1] == 0][::40][:3]
    out = []
    for vt, st, e in picks:
        k = int(round((vt - z["vt"][0]) * SR.FPS))
        frame = SR.read_frames(stream, vt, 1)[0]
        true = r.render(vt + a.lead, g["poses"][k], "color")[..., :3]
        found = r.render(vt + a.lead, z["poses"][k], "color")[..., :3] if st > 0 else np.zeros_like(true)
        row = np.concatenate([frame, true, found], 1)
        cv2.putText(row, f"{vt:.2f} err {'-' if e is None else round(e)}", (10, 40), cv2.FONT_HERSHEY_SIMPLEX, 1.2, (255, 255, 0), 3)
        out.append(cv2.resize(row, (1440, 270)))
    path = wdir / f"camera_grade_{a.segment:02d}.png"
    cv2.imwrite(str(path), cv2.cvtColor(np.concatenate(out), cv2.COLOR_RGB2BGR))
    print(path)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    for name in ("truth", "grade", "sheet"):
        p = sub.add_parser(name)
        p.add_argument("live")
        p.add_argument("--port", type=int, default=8765)
        p.add_argument("--lead", type=float, default=0.23, help="the picture's lead over the audio (screen_recon.py's)")
        if name == "sheet":
            p.add_argument("--segment", type=int, required=True)
        else:
            p.add_argument("--segments", required=True)
            p.add_argument("--until", type=float, default=1e9, help="video time to stop at")
        if name == "grade":
            p.add_argument("--every", type=int, default=10)
    a = ap.parse_args()
    {"truth": cmd_truth, "grade": cmd_grade, "sheet": cmd_sheet}[a.cmd](a)


if __name__ == "__main__":
    main()
