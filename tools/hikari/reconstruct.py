# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "scipy", "opencv-python", "torch", "ultralytics==8.4.236"]
# ///
"""Create the private motion file for the supplied 1080p cut, after Unity
calibration. See README. Requires a trusted local COCO-17 pose checkpoint.
No frames, weights, or calibration data are uploaded or embedded in the game.
"""

import argparse
import os
from pathlib import Path
import subprocess
import sys
import tempfile

from paths import work, destination


def detect(movie, weights, device):
    import numpy as np
    import cv2
    from ultralytics import YOLO

    detector = YOLO(str(weights))
    poses = work / "poses"
    poses.mkdir(exist_ok=True)
    command = [
        "ffmpeg",
        "-v",
        "error",
        "-nostdin",
        "-ss",
        "4206.241",
        "-i",
        str(movie),
        "-an",
        "-sn",
        "-frames:v",
        "2772",
        "-fps_mode",
        "passthrough",
        "-vf",
        "scale=768:432:flags=area",
        "-q:v",
        "2",
        "-start_number",
        "0",
    ]
    with tempfile.TemporaryDirectory(dir=work) as scratch:
        subprocess.run([*command, str(Path(scratch) / "%04d.jpg")], check=True)
        for start in range(0, 2772, 6):
            frames = [cv2.imread(str(Path(scratch) / f"{i:04}.jpg")) for i in range(start, start + 6)]
            if any(frame is None for frame in frames):
                raise ValueError("The supplied cut ended before the end of the dance")
            results = detector.predict(frames, device=device, imgsz=768, conf=0.12, iou=0.62, verbose=False)
            for i, r in enumerate(results):
                np.savez(
                    poses / f"{start+i:04}.npz",
                    b=r.boxes.data.cpu().numpy(),
                    k=r.keypoints.data.cpu().numpy(),
                )
            if start % 300 == 0:
                print("Poses", start, "/ 2772", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("movie", type=Path)
    parser.add_argument("--weights", required=True, type=Path)
    parser.add_argument("--device", default="cpu")
    args = parser.parse_args()
    for file in [args.movie, args.weights, work / "calibration.bin", work / "camera.txt"]:
        if not file.is_file():
            parser.error(f"Missing {file}")
    os.environ["YOLO_CONFIG_DIR"] = str(work / "config")
    os.environ["YOLO_OFFLINE"] = "true"
    detect(args.movie, args.weights, args.device)
    for script in ["calibrate.py", "fit.py"]:
        subprocess.run([sys.executable, str(Path(__file__).with_name(script))], check=True)
    print("Wrote", destination)


if __name__ == "__main__":
    main()
