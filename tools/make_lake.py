#!/usr/bin/env python3
"""The lake for the walk's fishing (and rafting), from the private backup of the 蓮を散歩 mirror: Local/lake.bin.

Not from the game: 蓮ノ湖 exists in the game only as 2D story backgrounds. The user's source order (CLAUDE.md, the user
2026-12-24): the game first, then the mirror's backup, then our own; so the lake, its shores and reeds come from the
mirror's outdoor scene (~/.cache/hasu-campus/site-mirror-backup/site/scene/raw: scene.json and its gzip packs, the
site's three.js scene). Never committed: it stays in Local/ (git-ignored), as the game's data does
(docs/data-not-from-the-dump.md, "outside the game").

What it takes: every mesh (not hidden, not one of stage 38's own, `campus_*`, which the walk has from the game, not the
site's sky) with triangles in the lake's region, only those triangles, instances expanded, in world space. A mesh draws
only its draw range of its geometry's indices (`dr`: start, count, −1 for the rest; the terrain is one geometry drawn
in 100 ranges), and the same geometry drawn twice in the same place is kept once. The site's space is stage 38 exported as glTF, x
mirrored (its outfield track's centre is x −163.84 where Unity has +163.85), so each point becomes (−x, y, z) and each
triangle's winding is turned back (checked: every face's front then lies on its normals' side). Colour: the site's lake material (m3) shades from `tone` (rgb the colour, a the
kind); meshes with another colour attribute (`tint`) use theirs, the rest a neutral grey. Water is the meshes named so
(`water`, the lake, its kind 11; `water-stream`, the streams). Its own
shaders (procedural stone, leaves, water bed) aren't ported: the walk draws the colours with the sun.

Local/lake.bin, little-endian: "LAKE", u32 meshes; per mesh: u16 name length, name (utf-8), u8 kind (0 ground, 1
water), u32 vertices, f32 xyz × n, f32 normal × n, u8 rgba × n, u32 indices, u32 × indices.

Usage: python3 -I tools/make_lake.py [--list]
"""
from __future__ import annotations

import gzip
import json
import os
import struct
import sys
from array import array
from pathlib import Path

HERE = Path(__file__).resolve().parent
LOCAL = HERE.parent / "Local"
MIRROR = Path(os.environ.get("HASU_MIRROR_BACKUP", Path.home() / ".cache" / "hasu-campus" / "site-mirror-backup")) / "site" / "scene" / "raw"
# the lake's region in the site's space (x, z): its water spans x −298 to −106, z −252 to −80; its shores round it,
# the lakeside's pier (story-lakeside, x −214 to −159) on its near side. Triangles outside it are left out.
REGION = (-310.0, -265.0, -95.0, -40.0)
GREY = (0.55, 0.55, 0.52)


class Packs:
    def __init__(self, root: Path):
        self.root = root
        self.index = json.loads((root / "packs" / "index.json").read_text(encoding="utf-8"))["packs"]
        self.cache: dict[str, bytes] = {}

    def read(self, name: str) -> bytes | None:
        for p in self.index:
            if name in p["entries"]:
                if p["file"] not in self.cache:
                    self.cache[p["file"]] = gzip.decompress((self.root / p["file"]).read_bytes())
                off, n = p["entries"][name]
                return self.cache[p["file"]][off:off + n]
        loose = self.root / name
        return loose.read_bytes() if loose.exists() else None


def floats(b: bytes) -> array:
    a = array("f")
    a.frombytes(b)
    return a


def mul(m, x, y, z, w=1.0):
    # column-major 4×4 (three.js Matrix4.elements)
    return (m[0] * x + m[4] * y + m[8] * z + m[12] * w,
            m[1] * x + m[5] * y + m[9] * z + m[13] * w,
            m[2] * x + m[6] * y + m[10] * z + m[14] * w)


def compose(a, b):
    return [sum(a[r + 4 * k] * b[k + 4 * c] for k in range(4)) for c in range(4) for r in range(4)]


def main():
    listing = "--list" in sys.argv
    scene = json.loads((MIRROR / "scene.json").read_text(encoding="utf-8"))
    packs = Packs(MIRROR)
    x0, z0, x1, z1 = REGION
    out = []
    seen = set()
    worlds: dict = {}
    for mesh in scene["meshes"]:
        if mesh.get("hidden") or mesh["name"].startswith("campus_") or mesh["name"] == "sky":
            continue
        geo = scene["geos"].get(mesh["geo"])
        if not geo or "position" not in geo["attrs"]:
            continue
        mats = [mesh["m"]]
        if mesh.get("inst"):
            im = mesh["im"]
            mats = [compose(mesh["m"], im[16 * i:16 * i + 16]) for i in range(mesh["inst"])]
        pos_b = packs.read(geo["attrs"]["position"]["file"])
        if pos_b is None:
            continue
        pos = floats(pos_b)
        nrm_b = packs.read(geo["attrs"]["normal"]["file"]) if "normal" in geo["attrs"] else None
        nrm = floats(nrm_b) if nrm_b else None
        col, size = None, 0
        for attr in ("tone", "tint"):
            if attr in geo["attrs"]:
                cb = packs.read(geo["attrs"][attr]["file"])
                if cb:
                    col, size = floats(cb), geo["attrs"][attr]["size"]
                    break
        idx = None
        if geo.get("index"):
            ib = packs.read(geo["index"]["file"])
            if ib:
                idx = array("I")
                idx.frombytes(ib)
        n = len(pos) // 3
        if idx is None:
            idx = array("I", range(n))
        start, count = (mesh.get("dr") or [0, -1])[:2]
        end = len(idx) if count is None or count < 0 else min(len(idx), start + count)
        for m in mats:
            key = (mesh["geo"], start, end, tuple(round(v, 3) for v in m))
            if key in seen:
                continue
            seen.add(key)
            # (each geometry where it stands, once: the terrain is one geometry drawn in 100 ranges)
            wkey = (mesh["geo"], key[3])
            if wkey not in worlds:
                world = [mul(m, pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]) for i in range(n)]
                worlds = {wkey: (world, [x0 <= p[0] <= x1 and z0 <= p[2] <= z1 for p in world])}
            world, inside = worlds[wkey]
            keep = [t for t in range(start - start % 3, end - 2, 3) if inside[idx[t]] or inside[idx[t + 1]] or inside[idx[t + 2]]]
            if not keep:
                continue
            # the triangles kept, their vertices renumbered from 0
            remap: dict[int, int] = {}
            tris = array("I")
            for t in keep:
                # (mirrored: the winding turned back, so each face's front is still on the side its normals give)
                a, b, c = (remap.setdefault(idx[t + k], len(remap)) for k in (0, 2, 1))
                tris.extend((a, b, c))
            order = sorted(remap, key=remap.get)
            verts, norms, cols = array("f"), array("f"), bytearray()
            water = False
            for i in order:
                x, y, z = world[i]
                verts.extend((-x, y, z))
                if nrm:
                    a, b, c = mul(m, nrm[3 * i], nrm[3 * i + 1], nrm[3 * i + 2], 0.0)
                    l = (a * a + b * b + c * c) ** 0.5 or 1.0
                    norms.extend((-a / l, b / l, c / l))
                else:
                    norms.extend((0.0, 1.0, 0.0))
                if col is not None:
                    r, g, bl = col[size * i], col[size * i + 1], col[size * i + 2]
                else:
                    r, g, bl = GREY
                cols += bytes((max(0, min(255, int(r * 255))), max(0, min(255, int(g * 255))), max(0, min(255, int(bl * 255))), 255))
            water = mesh["name"] in ("water", "water-stream")
            out.append((mesh["name"], 1 if water else 0, verts, norms, bytes(cols), tris))
    LOCAL.mkdir(exist_ok=True)
    path = LOCAL / "lake.bin"
    with path.open("wb") as f:
        f.write(b"LAKE")
        f.write(struct.pack("<I", len(out)))
        for name, kind, verts, norms, cols, tris in out:
            nb = name.encode("utf-8")
            f.write(struct.pack("<H", len(nb)))
            f.write(nb)
            f.write(struct.pack("<BI", kind, len(verts) // 3))
            f.write(verts.tobytes())
            f.write(norms.tobytes())
            f.write(cols)
            f.write(struct.pack("<I", len(tris)))
            f.write(tris.tobytes())
    if listing:
        for name, kind, verts, *_ in out:
            xs, zs = verts[0::3], verts[2::3]
            print(f"{name:28} {'water' if kind else '':5} {len(verts) // 3:7} verts  x {min(xs):7.1f}..{max(xs):7.1f}  z {min(zs):7.1f}..{max(zs):7.1f}")
    print(f"{path}: {len(out)} meshes, {sum(len(v) // 3 for _, _, v, *_ in out)} vertices, {path.stat().st_size / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
