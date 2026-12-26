# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "opencv-python", "torch", "ultralytics==8.4.236"]
# ///
"""COCO-17 poses on every frame of a movie song (M18), as Hikari's reconstruct.py detects them.

    uv run --python 3.14 tools/movie/detect.py --song hanasakeba /path/to/movie.mkv \
        --weights /path/to/yolo11x-pose.pt --device mps

Decodes the song's frames at 768 x 432 from its first frame, keeping the film's cadence, and writes each frame's boxes
and keypoints to Local/<song>-fit/poses/NNNN.npz. Requires a trusted local checkpoint; no frames, weights or detections
leave Local/. Frames already done are skipped, so a run can be resumed.
"""

import argparse
import os
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from song import song  # noqa: E402

BATCH = 6
CHUNK = 600


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("movie", type=Path)
    parser.add_argument("--song", required=True)
    parser.add_argument("--weights", required=True, type=Path)
    parser.add_argument("--device", default="cpu")
    args = parser.parse_args()
    s = song(args.song)
    for file in [args.movie, args.weights]:
        if not file.is_file():
            parser.error(f"Missing {file}")
    poses = s.work / "poses"
    poses.mkdir(parents=True, exist_ok=True)
    os.environ["YOLO_CONFIG_DIR"] = str(s.work / "config")
    os.environ["YOLO_OFFLINE"] = "true"

    import cv2
    import numpy as np
    from ultralytics import YOLO

    detector = YOLO(str(args.weights))
    for lo in range(0, s.frames, CHUNK):
        hi = min(s.frames, lo + CHUNK)
        if all((poses / f"{i:04}.npz").exists() for i in range(lo, hi)):
            continue
        with tempfile.TemporaryDirectory(dir=s.work) as scratch:
            # (the chunk's first frame by its own time: ffmpeg's accurate seek lands on it)
            subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-ss", f"{s.start_seconds() + lo * 1001 / 24000 - 0.002:.4f}",
                            "-i", str(args.movie), "-an", "-sn", "-frames:v", str(hi - lo), "-fps_mode", "passthrough",
                            "-vf", "scale=768:432:flags=area", "-q:v", "2", "-start_number", str(lo),
                            str(Path(scratch) / "%04d.jpg")], check=True)
            for start in range(lo, hi, BATCH):
                idx = list(range(start, min(hi, start + BATCH)))
                frames = [cv2.imread(str(Path(scratch) / f"{i:04}.jpg")) for i in idx]
                if any(f is None for f in frames):
                    raise ValueError(f"The cut ended before frame {idx[0]} of the song")
                results = detector.predict(frames, device=args.device, imgsz=768, conf=0.12, iou=0.62, verbose=False)
                for i, r in zip(idx, results):
                    np.savez(poses / f"{i:04}.npz", b=r.boxes.data.cpu().numpy(), k=r.keypoints.data.cpu().numpy())
        print("poses", hi, "/", s.frames, flush=True)


if __name__ == "__main__":
    main()
