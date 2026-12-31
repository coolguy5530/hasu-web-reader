#!/usr/bin/env python3
"""Draw the campus walk's floor plans for Places (docs/campus.md, "Places, the map"; port item 24, part 2).

A plan for each floor of the reference's buildings (src/campus/places/floors.ts FLOORS: School 1F and 2F, Dormitory 1F and
2F), drawn as the Unity walk's CampusFloorPlan draws a hall's: from above, its floor (faces looking up, at the floor's
height) filled, and the walls and furniture standing on it (faces looking sideways, between knee and head height) as
lines, turned so the floor's `up` is the top. Its rooms are where the reference's suite layout puts them (solveSuite,
read through floors.ts with node, so the site and the plans agree), from the reference's room GLBs (the walk's own,
`live/campus-mirror/interiors/`); see-through materials (glass, baked shadows) are left out. Cropped to the floor with a
metre round it, at 48 px a metre, at most 2400 px along its longer side.

Writes <out>/<floor id>.webp (lossless) and <out>/plans.json (each plan's file, its top, where it lies in metres across
and down, its size in pixels; floors.ts FloorPlan), for the bucket's live/campus-mirror/plans/.

Usage:
  uv run --with trimesh python -I scripts/make_campus_plans.py [--store ~/github/hasu-web-reader/public/assets] --out <dir>
"""

from __future__ import annotations

import argparse
import json
import math
import subprocess
import sys
from pathlib import Path

import numpy as np
import trimesh
from PIL import Image, ImageDraw

REPO = Path(__file__).resolve().parent.parent
STORE = Path.home() / "github" / "hasu-web-reader" / "public" / "assets"
INTERIORS = "live/campus-mirror/interiors"
# CampusFloorPlan's colours: the floor, and what stands on it
FLOOR = (0xDC, 0xE1, 0xEC, 0xFF)
WALL = (0x3A, 0x43, 0x5A, 0xFF)
# CampusFloorPlan's tests: a floor face looks up (|n.y| > 0.7) within 0.35 m of the floor; a standing one looks sideways
# (|n.y| < 0.3) and reaches from under 1.5 m to over 0.4 m above it
LEVEL, NEAR, SIDEWAYS, KNEE, HEAD = 0.7, 0.35, 0.3, 0.4, 1.5
LONG_SIDE, MAX_PER_M, MARGIN = 2400, 48.0, 1.0


def floors(manifest: Path) -> list[dict]:
    """FLOORS with their rooms placed (floors.ts floorsForExport), through node."""
    code = (
        "import { floorsForExport } from './src/campus/places/floors.ts';"
        "import { readFileSync } from 'node:fs';"
        "process.stdout.write(JSON.stringify(floorsForExport(JSON.parse(readFileSync(process.argv[1], 'utf8')))));"
    )
    out = subprocess.run(
        ["node", "--experimental-strip-types", "--no-warnings", "--input-type=module", "-e", code, str(manifest)],
        cwd=REPO, check=True, capture_output=True, text=True,
    )
    return json.loads(out.stdout)


def to_suite(points: np.ndarray, frame: dict) -> np.ndarray:
    """A room's points (n × 3) into its suite (suiteLayout.ts localToSuite: rotateXZ by the frame's yaw, then moved)."""
    c, s = math.cos(frame["yaw"]), math.sin(frame["yaw"])
    x, y, z = points[:, 0], points[:, 1], points[:, 2]
    return np.stack([frame["x"] + x * c + z * s, frame["y"] + y, frame["z"] - x * s + z * c], axis=1)


def on_sheet(up: list[float], x: np.ndarray, z: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """floors.ts onSheet: metres across and down a sheet with `up` at its top."""
    return -up[1] * x + up[0] * z, -(up[0] * x + up[1] * z)


def triangles(glb: Path, frame: dict) -> np.ndarray:
    """A room's opaque triangles (n × 3 corners × xyz) in its suite."""
    scene = trimesh.load(glb, force="scene")
    tris = []
    for name in scene.graph.nodes_geometry:
        transform, geometry = scene.graph[name]
        mesh = scene.geometry[geometry]
        material = getattr(mesh.visual, "material", None)
        if getattr(material, "alphaMode", None) == "BLEND":
            continue
        verts = trimesh.transform_points(mesh.vertices, transform)
        tris.append(to_suite(verts, frame)[mesh.faces])
    return np.concatenate(tris) if tris else np.zeros((0, 3, 3))


def draw(floor: dict, interiors: Path, floor_y: dict[str, float]) -> tuple[Image.Image, dict]:
    up = floor["up"]
    fill, stand = [], []
    for room in floor["rooms"]:
        if not room["drawn"]:
            continue
        t = triangles(interiors / f"{room['scene']}.glb", room["frame"])
        n = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])
        length = np.linalg.norm(n, axis=1)
        keep = length > 1e-12
        t, ny = t[keep], np.abs(n[keep, 1] / length[keep])
        y0 = floor_y.get(room["scene"], 0.0) + room["frame"]["y"]
        ys = t[:, :, 1] - y0
        fill.append(t[(ny > LEVEL) & (np.abs(ys.mean(axis=1)) < NEAR)])
        stand.append(t[(ny < SIDEWAYS) & (ys.min(axis=1) < HEAD) & (ys.max(axis=1) > KNEE)])
    if not sum(len(t) for t in fill):
        raise SystemExit(f"{floor['id']}: no floor drawn (its rooms off its level, or none of their faces at their floor)")
    fill_t, stand_t = np.concatenate(fill), np.concatenate(stand)
    # the sheet's coordinates (m across, m down) of every corner; cropped to the floor and a metre round it
    fx, fy = on_sheet(up, fill_t[:, :, 0], fill_t[:, :, 2])
    sx, sy = on_sheet(up, stand_t[:, :, 0], stand_t[:, :, 2])
    lo = [float(fx.min()) - MARGIN, float(fy.min()) - MARGIN]
    size = [float(fx.max()) + MARGIN - lo[0], float(fy.max()) + MARGIN - lo[1]]
    per_m = min(MAX_PER_M, LONG_SIDE / max(size))
    w, h = math.ceil(size[0] * per_m), math.ceil(size[1] * per_m)
    image = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    pen = ImageDraw.Draw(image)
    px = lambda x, y: np.stack([(x - lo[0]) * per_m, (y - lo[1]) * per_m], axis=-1)  # noqa: E731
    for tri in px(fx, fy):
        pen.polygon([tuple(p) for p in tri], fill=FLOOR)
    # (the standing faces after the floor, so it doesn't cover them; each face's edges, two pixels wide)
    for tri in px(sx, sy):
        pts = [tuple(p) for p in tri]
        pen.line(pts + [pts[0]], fill=WALL, width=2)
    plan = {"file": f"{floor['id']}.webp", "up": up, "lo": lo, "size": size, "width": w, "height": h}
    print(f"{floor['id']}: {w}×{h} px, {per_m:.1f} px/m, {len(fill_t)} floor and {len(stand_t)} standing faces", file=sys.stderr)
    return image, plan


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--store", type=Path, default=STORE)
    ap.add_argument("--out", type=Path, required=True)
    args = ap.parse_args()
    interiors = args.store / INTERIORS
    manifest = interiors / "manifest.json"
    floor_y = {s["id"]: s.get("floorY", 0.0) for s in json.loads(manifest.read_text())["scenes"]}
    args.out.mkdir(parents=True, exist_ok=True)
    plans = {}
    for floor in floors(manifest):
        image, plan = draw(floor, interiors, floor_y)
        image.save(args.out / plan["file"], "WEBP", lossless=True, quality=100, method=6)
        plans[floor["id"]] = plan
    (args.out / "plans.json").write_text(json.dumps({"version": 1, "floors": plans}, indent=1) + "\n")


if __name__ == "__main__":
    main()
