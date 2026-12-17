#!/usr/bin/env python3
"""Compare unity_assets.mirror_humanoid with what Unity plays (MirrorPoseProbe.cs's <motion>_pose.json).

  uv run python -I scripts/unity_mirror/compare_mirror.py <probe outDir> mot_00_03971 mot_00_02620 ...

For each clip the probe recorded: the largest muscle difference and the body-rotation difference (1 - |q·q'|), for
the clip's channels as decoded and as mirrored. The mirrored ones should match Unity on mirrored clips
(m_MuscleClip.m_Mirror) and the plain ones on the rest. (bodyPosition isn't compared: GetHumanPose reports it in
another frame, about 1.14 x RootT on Kaho; its x sign follows the mirror.)
"""
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import unity_assets as UA  # noqa: E402
from fetch_archive_video import main_checkout  # noqa: E402

out_dir, motions = Path(sys.argv[1]), sys.argv[2:]
index = UA.BundleIndex(main_checkout() / ".inspect-tmp" / "ios_index.jsonl")  # a worktree has none
for mot in motions:
    unity = json.loads((out_dir / f"{mot}_pose.json").read_text())
    for clip in UA.objects_of_type(index.load_env(mot), "AnimationClip"):
        name = clip["m_Name"]
        if name not in unity["clips"]:
            continue
        times, values, attrs = UA.decode_clip(clip)
        variants = {"plain": values, "mirrored": UA.mirror_humanoid(values, attrs)}
        line = []
        for label, v in variants.items():
            ch = {a: v[i] for i, a in enumerate(attrs)}
            zero = np.zeros(len(times))
            em = eq = 0.0
            for fr in unity["clips"][name]["frames"]:
                f = min(int(round((fr["t"] - times[0]) * 30)), len(times) - 1)
                m = np.array([ch.get(UA.MUSCLE_BASE + i, zero)[f] for i in range(95)])
                em = max(em, float(np.abs(m - np.array(fr["muscles"])).max()))
                q = np.array([ch.get(UA.ROOT_Q + k, zero + (k == 3))[f] for k in range(4)])
                eq = max(eq, 1 - abs(float(np.dot(q / np.linalg.norm(q), fr["bodyRotation"]))))
            line.append(f"{label}: muscles {em:.4f}, rotation {eq:.1e}")
        print(f"{mot} {name} (m_Mirror {clip['m_MuscleClip']['m_Mirror']}): " + "; ".join(line))
