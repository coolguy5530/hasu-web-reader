# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "scipy", "torch", "transformers", "pillow"]
# ///
"""A second, top-down pose pass over each detected person in a movie song's 1080p frames (M18; Hikari's
tools/hikari/landmarks.py for any song).

    node tools/heavy.mjs uv run --python 3.14 tools/movie/landmarks.py --song hanasakeba /path/to/movie.mkv --device mps

ViTPose+ (a local checkpoint, its own license) on each box detect.py found, at the film's full resolution: steadier and
more exact than the whole-frame pass at 768 x 432. Its keypoints are indexed by the same detections, so names and tracks
keep, and stored at 768 x 432 in Local/<song>-fit/landmarks/NNNN.npy; names.keypoints prefers them. Frames already done
are skipped, so a run can be resumed.
"""

import argparse
import subprocess
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from song import song  # noqa: E402

W, H = 1920, 1080
SCALE = W / 768


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("movie", type=Path)
    parser.add_argument("--song", required=True)
    parser.add_argument("--checkpoint", default="usyd-community/vitpose-plus-large")
    parser.add_argument("--device", default="cpu")
    args = parser.parse_args()
    s = song(args.song)

    import torch
    from transformers import AutoProcessor, VitPoseForPoseEstimation

    processor = AutoProcessor.from_pretrained(args.checkpoint, local_files_only=True)
    model = VitPoseForPoseEstimation.from_pretrained(args.checkpoint, local_files_only=True).eval().to(args.device)
    out = s.work / "landmarks"
    out.mkdir(exist_ok=True)
    images, boxes, frames = [], [], []

    def flush():
        if not images:
            return
        inputs = processor(images, boxes=boxes, return_tensors="pt").to(args.device)
        with torch.no_grad():
            output = model(**inputs, dataset_index=torch.zeros(sum(map(len, boxes)), dtype=torch.long, device=args.device))
        result = processor.post_process_pose_estimation(output, boxes=boxes)
        for (n, indices, count), people in zip(frames, result, strict=True):
            k = np.zeros((count, 17, 3), np.float32)
            for i, p in zip(indices, people, strict=True):
                k[i, :, :2] = p["keypoints"].cpu().numpy() / SCALE
                k[i, :, 2] = p["scores"].cpu().numpy()
            np.save(out / f"{n:04}.npy", k)
        images.clear()
        boxes.clear()
        frames.clear()

    # (from the song's first frame, as the 960 x 540 frames were taken)
    cmd = ["ffmpeg", "-nostdin", "-v", "error", "-ss", f"{s.start_seconds() + 0.037:.3f}", "-i", str(args.movie), "-an",
           "-sn", "-frames:v", str(s.frames), "-fps_mode", "passthrough", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"]
    with subprocess.Popen(cmd, stdout=subprocess.PIPE) as source:
        for n in range(s.frames):
            raw = source.stdout.read(W * H * 3)
            if len(raw) != W * H * 3:
                raise ValueError(f"The movie ended at song frame {n}")
            if (out / f"{n:04}.npy").exists():
                continue
            with np.load(s.work / "poses" / f"{n:04}.npz") as d:
                b = d["b"]
            indices = np.flatnonzero((b[:, 4] > 0.18) & (b[:, 3] - b[:, 1] > 22)) if len(b) else np.zeros(0, int)
            if not len(indices):
                np.save(out / f"{n:04}.npy", np.zeros((len(b), 17, 3), np.float32))
                continue
            rect = b[indices, :4] * SCALE
            rect[:, 2:] -= rect[:, :2]
            rect[:, :2] -= rect[:, 2:] * [0.05, 0.04]
            rect[:, 2:] *= [1.1, 1.08]
            frames.append((n, indices, len(b)))
            images.append(np.frombuffer(raw, np.uint8).reshape(H, W, 3))
            boxes.append(rect.tolist())
            if sum(map(len, boxes)) >= 16:
                flush()
            if n % 250 == 0:
                print(n, flush=True)
        flush()
        if source.wait():
            raise ValueError("Cannot read the movie")


if __name__ == "__main__":
    main()
