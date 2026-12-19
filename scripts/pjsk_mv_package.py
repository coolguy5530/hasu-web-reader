#!/usr/bin/env python3
"""Package pjsk_mv_export.py's intermediate store for the site (docs/pjsk-mv.md, "The site's format"): the bucket's
layout under pjsk/mv/<id>/, written to the main checkout's public/assets/ (the shared local store).

  mv.json             format "pjsk-mv/1": the MV's positions, its dancers' tracks (motion and face clips per Character
                      track, with start, clipIn, timeScale, duration and extrapolation), each clip's frames and fps, the
                      camera's schedule and clips, the vocals, cut-ins
  motion/<clip>.bin   30 fps; per frame 21 float32 (bodyPosition xyz per unit of humanScale, bodyRotation xyzw, Position
                      pos xyz + rot xyzw, PositionOffset pos xyz + rot xyzw), all frames, then 95 int16 muscles × 1/8192
                      (HumanTrait order) for all frames. Unity axes.
  face/<clip>.bin     60 fps; per frame one uint8 per listed shape (the clip's shapes that ever move), weight × 2.55
  camera/<clip>.bin   60 fps; per frame 9 float32: mainCam's (or for sub_camera_ clips subCam's, or subCam/Camera's where
                      that's what moves) position xyz, rotation xyzw, vertical FOV in degrees (the parameter node's
                      z × 100 at 16:9, or the Camera's own field of view) and focus distance (the parameter node's
                      scale.x), NaN where the clip doesn't say. Unity axes. mv.json's clip entry lists the frame runs
                      the camera is off (`off`).
  vocal/<ab>.m4a      as exported

  uv run --with numpy python -I scripts/pjsk_mv_package.py --export <dir> --out <public/assets/pjsk/mv> (<id>... | --all)
"""
from __future__ import annotations

import argparse
import json
import re
import shutil
import zlib
from pathlib import Path

import numpy as np

FORMAT = "pjsk-mv/1"
MUSCLE_SCALE = 8192  # muscles reach −3.5..+1.8 (docs), inside ±4
MAIN_CAM = zlib.crc32(b"mainCam")
SUB_CAM = zlib.crc32(b"subCam")
SUB_CAM_CAMERA = zlib.crc32(b"subCam/Camera")
CHAR_TRACK = re.compile(r"^Character(\d+)(?:_(Female|Male))?$")


def package(src: Path, dest: Path) -> dict:
    m = json.loads((src / "mv.json").read_text())
    if not m.get("complete"):
        raise ValueError("export not complete")
    for sub in ("motion", "face", "camera", "vocal"):
        (dest / sub).mkdir(parents=True, exist_ok=True)

    motions = {}
    for name in m["clips"]["motion"]:
        meta = json.loads((src / "motion" / f"{name}.json").read_text())
        a = np.fromfile(src / "motion" / f"{name}.bin", dtype="<f4").reshape(meta["frames"], meta["stride"])
        q = np.clip(np.round(a[:, :95] * MUSCLE_SCALE), -32767, 32767).astype("<i2")
        with open(dest / "motion" / f"{name}.bin", "wb") as f:
            f.write(np.ascontiguousarray(a[:, 95:116], dtype="<f4").tobytes())
            f.write(q.tobytes())
        motions[name] = {"frames": meta["frames"], "fps": meta["fps"], "still": m["motions"][name]["still"]}

    faces = {}
    for name in m["clips"]["face"]:
        d = json.loads((src / "face" / f"{name}.json").read_text())
        a = np.array(d["data"], dtype=np.float32).reshape(d["frames"], -1)
        keep = [i for i in range(a.shape[1]) if np.abs(a[:, i]).max() > 0.01]
        np.clip(np.round(a[:, keep] * 2.55), 0, 255).astype(np.uint8).tofile(dest / "face" / f"{name}.bin")
        faces[name] = {"frames": d["frames"], "fps": d["fps"], "shapes": [d["shapes"][i] for i in keep]}

    cameras = {}
    clips = [(n, MAIN_CAM) for n in m["clips"]["camera"]] + [(n, SUB_CAM) for n in m["clips"].get("subCamera", [])]
    for name, anchor in clips:
        d = json.loads((src / "camera" / f"{name}.json").read_text())
        a = np.array(d["data"], dtype=np.float32).reshape(d["frames"], len(d["paths"]), 10)
        if anchor == SUB_CAM and anchor not in d["paths"] and SUB_CAM_CAMERA in d["paths"]:
            anchor = SUB_CAM_CAMERA  # KILLER's layout: subCam/Camera posed, the Camera's own field of view
        cam = d["paths"].index(anchor)
        # the parameter node: the other one (PostEffectV2.parameterTransform for the main camera, SubCamera.cameraParameter
        # for the sub camera), position.z × 100 = FOV, scale.x = focus
        others = [i for i in range(len(d["paths"])) if i != cam]
        if len(others) > 1:
            raise ValueError(f"{name}: expected the camera and one parameter node, got {d['paths']}")
        if others:
            prm = others[0]
            out = np.concatenate([a[:, cam, 0:7], a[:, prm, 2:3] * 100, a[:, prm, 7:8]], axis=1)
        elif "fov" in d:
            # the Camera's field of view (vertical, Unity's Camera.fieldOfView); no focus distance
            fov = np.array(d["fov"], np.float32)[:, None]
            out = np.concatenate([a[:, cam, 0:7], fov, np.full((len(a), 1), np.nan, np.float32)], axis=1)
        else:
            # a fixed camera (MVs 0212, 0325: mainCam's constant pose only): the parameter node keeps the rig prefab's
            # values, which aren't in the CDN bundles; NaN, and the player falls back (mvCamera.ts)
            out = np.concatenate([a[:, cam, 0:7], np.full((len(a), 2), np.nan, np.float32)], axis=1)
        out.astype("<f4").tofile(dest / "camera" / f"{name}.bin")
        cameras[name] = {"frames": d["frames"], "fps": d["fps"]}
        on = d.get("on")
        if on and not all(on):
            # [first, last] frame of each run the camera is off (its Camera disabled or a GameObject inactive)
            off, start = [], None
            for f, v in enumerate(on + [1]):
                if not v and start is None:
                    start = f
                elif v and start is not None:
                    off.append([start, f - 1])
                    start = None
            cameras[name]["off"] = off

    for v in m["vocals"]:
        shutil.copyfile(src / "vocal" / f"{v['assetbundleName']}.m4a", dest / "vocal" / f"{v['assetbundleName']}.m4a")

    tracks = []
    for t in m["tracks"]["character"]:
        g = CHAR_TRACK.match(t["name"])
        clips = [c for c in t["clips"] if c["clip"] and (c["clip"].startswith("motion_") or c["clip"].startswith("face_"))]
        if not g or not clips or t["muted"]:
            continue
        kinds = {c["clip"].split("_")[0] for c in clips}
        tracks.append({
            "position": int(g.group(1)), "variant": (g.group(2) or "").lower() or None,
            "kind": "motion" if kinds == {"motion"} else "face" if kinds == {"face"} else "mixed",
            "clips": [{k: c[k] for k in ("clip", "start", "clipIn", "timeScale", "duration", "pre", "post")} for c in clips],
        })
    def track_of(rig: str, prefix: str) -> list[dict]:
        return [{k: c[k] for k in ("clip", "start", "clipIn", "timeScale", "duration", "pre", "post")}
                for t in m["tracks"]["camera"] if t["name"] == rig and not t["muted"]
                for c in t["clips"] if c["clip"] in cameras and c["clip"].startswith(prefix)]
    cam_track = track_of("MainCamera", "main_camera_")
    sub_track = track_of("SubCamera", "sub_camera_")
    data = m["musicVideoData"]
    ends = [c["start"] + c["duration"] for t in tracks for c in t["clips"]] + [c["start"] + c["duration"] for c in cam_track]
    cut = data.get("cutinInfo") or {}
    out = {
        "format": FORMAT,
        "id": m["id"],
        "name": m["name"],
        "title": m["title"],
        "fillerSec": m["fillerSec"],
        "duration": max(ends) if ends else 0,
        "positions": [{k: ci.get(k) for k in ("id", "prefabType", "isHeelOffset", "defaultHeelOffset")}
                      | {"motionType": ci["motionInfo"]["motionType"], "uniqueCharacterIds": ci["motionInfo"]["uniqueCharacterIds"]}
                      for ci in data["characterInfos"]],
        "tracks": tracks,
        "camera": {"track": cam_track, "subTrack": sub_track, "clips": cameras},
        "motions": motions,
        "faces": faces,
        "vocals": m["vocals"],
        "cutin": {"parent": cut.get("ParentId") or None, "children": cut.get("ChildIds") or []},
        "sources": m["sources"],
    }
    (dest / "mv.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("ids", nargs="*")
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--export", type=Path, required=True)
    ap.add_argument("--out", type=Path, required=True)
    a = ap.parse_args()
    ids = sorted(p.parent.name for p in a.export.glob("*/mv.json")) if a.all else a.ids
    failed = []
    for n, mv in enumerate(ids, 1):
        try:
            package(a.export / mv, a.out / mv)
            print(f"[{mv}] {n}/{len(ids)} packaged", flush=True)
        except Exception as e:
            print(f"[{mv}] {n}/{len(ids)} failed: {e}", flush=True)
            failed.append(mv)
    if failed:
        raise SystemExit("failed: " + " ".join(failed))


if __name__ == "__main__":
    main()
