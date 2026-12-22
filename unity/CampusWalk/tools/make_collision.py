#!/usr/bin/env python3
"""The campus's collision mesh for Unity: unity/CampusWalk/Local/campus_collision.bin (git-ignored: game geometry).

Stage 38's meshes come out of the game's bundles unreadable to scripts (91 of them, 2026-12-22: Unity keeps them on the
GPU only, and the scene has no colliders), so the collision comes from our own export of the same scene,
public/assets/live/stage/3d_stage_38.glb (export_live_stage.py), cut down as the browser's floor is (src/campus/ground.ts):
every mesh but the moving lights, beams, effects, the sky's effect set, the crowd, the far base plane under everything
(Ground_outfield_base), additive materials and those Unity draws see-through (_Surface 1 or _ZWrite 0). Inactive
objects aren't in the export.

Format (little-endian): uint32 vertex count, uint32 index count, float32 xyz per vertex (glTF space: Unity mirrors x
and turns the triangles round), uint32 per index.

Usage: uv run --with numpy unity/CampusWalk/tools/make_collision.py
"""
from __future__ import annotations

import gzip
import json
import re
import struct
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
OUT = HERE.parent / "Local" / "campus_collision.bin"
GLB = Path.home() / "github" / "hasu-web-reader" / "public" / "assets" / "live" / "stage" / "3d_stage_38.glb"
SKIP = re.compile(r"fixture|movingspot|beam|effect|skyeffect|flare|laser|outfield_base|audience|mob_", re.I)
CT = {5126: np.float32, 5125: np.uint32, 5123: np.uint16, 5121: np.uint8}
NC = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}


def main():
    b = GLB.read_bytes()
    if b[:2] == b"\x1f\x8b":
        b = gzip.decompress(b)
    if b[:4] != b"glTF":
        import brotli  # noqa: PLC0415 (the store keeps GLBs Brotli-encoded since #196)
        b = brotli.decompress(b)
    n = struct.unpack("<I", b[12:16])[0]
    j = json.loads(b[20:20 + n])
    off = 20 + n
    blen = struct.unpack("<I", b[off:off + 4])[0]
    binc = b[off + 8: off + 8 + blen]

    def acc(i):
        a = j["accessors"][i]
        bv = j["bufferViews"][a["bufferView"]]
        k, dt = NC[a["type"]], np.dtype(CT[a["componentType"]])
        o = bv.get("byteOffset", 0) + a.get("byteOffset", 0)
        st = bv.get("byteStride") or dt.itemsize * k
        raw = np.frombuffer(binc, np.uint8, st * (a["count"] - 1) + dt.itemsize * k, o)
        rows = np.lib.stride_tricks.as_strided(raw, (a["count"], dt.itemsize * k), (st, 1))
        return np.ascontiguousarray(rows).view(dt).reshape(a["count"], k)

    def local(nd):
        if "matrix" in nd:
            return np.array(nd["matrix"], dtype=np.float64).reshape(4, 4).T
        t = nd.get("translation", [0, 0, 0])
        x, y, z, w = nd.get("rotation", [0, 0, 0, 1])
        s = nd.get("scale", [1, 1, 1])
        r = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                      [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                      [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
        m = np.eye(4)
        m[:3, :3] = r * np.array(s)
        m[:3, 3] = t
        return m

    def solid(mat_index):
        if mat_index is None:
            return True
        m = j["materials"][mat_index]
        ex = m.get("extras") or {}
        f = (ex.get("unity") or {}).get("floats") or {}
        return not ex.get("additive") and f.get("_Surface", 0) != 1 and f.get("_ZWrite", 1) != 0

    verts, idx, used, left = [], [], 0, 0
    base = 0

    def walk(i, parent, path):
        nonlocal base, used, left
        nd = j["nodes"][i]
        m = parent @ local(nd)
        p = f"{path}/{nd.get('name', '')}"
        if "mesh" in nd and not nd.get("skin") and not SKIP.search(p):
            for pr in j["meshes"][nd["mesh"]]["primitives"]:
                if pr.get("mode", 4) != 4 or not solid(pr.get("material")):
                    left += 1
                    continue
                pos = acc(pr["attributes"]["POSITION"]).astype(np.float64)
                w = (np.c_[pos, np.ones(len(pos))] @ m.T)[:, :3]
                ind = acc(pr["indices"]).reshape(-1).astype(np.uint32) if "indices" in pr else np.arange(len(pos), dtype=np.uint32)
                verts.append(w.astype(np.float32))
                idx.append(ind + base)
                base += len(pos)
                used += 1
        for c in nd.get("children", []):
            walk(c, m, p)

    for root in j["scenes"][j.get("scene", 0)]["nodes"]:
        walk(root, np.eye(4), "")
    v = np.concatenate(verts)
    ix = np.concatenate(idx)
    OUT.parent.mkdir(exist_ok=True)
    with OUT.open("wb") as f:
        f.write(struct.pack("<II", len(v), len(ix)))
        f.write(v.astype("<f4").tobytes())
        f.write(ix.astype("<u4").tobytes())
    print(f"{OUT}: {used} primitives ({left} left out), {len(v)} vertices, {len(ix) // 3} triangles, {OUT.stat().st_size / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
