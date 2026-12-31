#!/usr/bin/env python3
"""The Bloom Garden Party's field stage and festival for the campus walk (the three.js port's item 28b, D8; beta only, D5):
hasu-campus's Local/bgp.bin (its tools/make_bgp.py, from the private backup of the 蓮を散歩 mirror; read by its Unity
BloomGardenPartyMirror) as a GLB that src/campus/fieldStage.ts reads.

Not from the game: the game has no outdoor Bloom Garden Party stage and no festival on the campus (hasu-campus's
docs/data-not-from-the-dump.md, "outside the game"; this repo's row for the campus walk's field stage). make_bgp.py stays
the one reader of the mirror: run it there (it writes Local/bgp.bin), then this.

What changes on the way, nothing else:
- Unity's space to glTF's: x mirrored (positions, normals, the placements' matrices), each triangle's winding turned back.
- Sizes for phones (the file is 47.6 MB, 21.6 MB gzipped; this one 29.5 MB, 11.1 MB as the bucket stores it, Brotli):
  positions as 16-bit integers over each piece's box (the node's translation and one scale undo it; KHR_mesh_quantization:
  under 2 mm on the largest piece), normals as bytes, the flowers'
  UVs as 16-bit (all in 0..1), their per-flower light and cell as bytes (`_LIGHTCELL`: light / 2, cell / 255; the light
  is at most 1.93), the textures as lossless WebP (glb_webp_textures.py).

Each piece is a node (in the file's order) whose extras hold its name, group (0 the stage, 1 the opening set, 2 the
closed curtain, 3 the open set, 4 the festival, 5 the festival at night), shading (0 colour, 1 texture, 2 texture's alpha
with the colour, 3 flower, 4 fairy light, 5 lit by its normal), texture (glTF texture index or -1), collides and cut, and
`places`: its placements (glTF space, column-major 4 × 4 each) where make_bgp.py gives any (the mesh at each, under the
node's own dequantizing transform), else none (the mesh where it stands). The fairy lights' corner and phase are
`_CORNER` (float).

Usage: uv run --with pygltflib python -I scripts/make_campus_bgp.py ~/github/hasu-campus/Local/bgp.bin \\
           --out public/assets/live/campus-mirror/bgp
The file is private (the mirror's backup): never commit it; it's served from the bucket on the beta only.
"""
from __future__ import annotations

import argparse
import struct
import sys
from pathlib import Path

import numpy as np
import pygltflib as G

sys.path.insert(0, str(Path(__file__).resolve().parent))  # python -I leaves the script dir off sys.path

FLOAT, BYTE, UBYTE, SHORT, USHORT, UINT = 5126, 5120, 5121, 5122, 5123, 5125
FLIP = np.array([-1.0, 1.0, 1.0])
CONJ = np.diag([-1.0, 1.0, 1.0, 1.0])


class Reader:
    def __init__(self, data: bytes):
        self.d, self.o = data, 0

    def take(self, fmt: str):
        v = struct.unpack_from("<" + fmt, self.d, self.o)
        self.o += struct.calcsize("<" + fmt)
        return v if len(v) > 1 else v[0]

    def raw(self, n: int) -> bytes:
        b = self.d[self.o:self.o + n]
        self.o += n
        return b

    def array(self, dtype, n: int, k: int) -> np.ndarray:
        a = np.frombuffer(self.raw(n * k * np.dtype(dtype).itemsize), dtype).reshape(n, k).copy()
        return a

    def text(self) -> str:
        return self.raw(self.take("H")).decode()


def read_bgp(path: Path) -> tuple[list[tuple[str, bytes]], list[dict]]:
    r = Reader(path.read_bytes())
    if r.raw(4) != b"BGP1":
        raise SystemExit(f"{path}: not a bgp.bin file")
    textures = []
    for _ in range(r.take("I")):
        name = r.text()
        textures.append((name, r.raw(r.take("I"))))
    meshes = []
    for _ in range(r.take("I")):
        m = {"name": r.text()}
        m["group"], m["shading"], m["texture"], collides = r.take("BBbB")
        m["collides"] = bool(collides)
        m["cut"] = r.take("f")
        n = r.take("I")
        m["pos"] = r.array("<f4", n, 3)
        m["nrm"] = r.array("<f4", n, 3)
        m["col"] = r.array("u1", n, 4)
        if m["shading"] in (1, 2, 3):
            m["uv"] = r.array("<f4", n, 2)
        if m["shading"] in (3, 4):
            m["uv1"] = r.array("<f4", n, 4)
        m["idx"] = r.array("<u4", r.take("I"), 1).reshape(-1)
        places = r.take("I")
        m["places"] = [np.array(r.take("16f")).reshape(4, 4, order="F") for _ in range(places)]
        meshes.append(m)
    if r.o != len(r.d):
        raise SystemExit(f"{path}: {len(r.d) - r.o} bytes left over (another layout?)")
    return textures, meshes


class Out:
    def __init__(self):
        self.g = G.GLTF2(asset=G.Asset(generator="hasu-web-reader make_campus_bgp.py"), scene=0, scenes=[G.Scene(nodes=[])],
                         extensionsUsed=["KHR_mesh_quantization"], extensionsRequired=["KHR_mesh_quantization"])
        self.blob = bytearray()

    def view(self, data: bytes, target: int | None = None, stride: int | None = None) -> int:
        while len(self.blob) % 4:
            self.blob.append(0)
        self.g.bufferViews.append(G.BufferView(buffer=0, byteOffset=len(self.blob), byteLength=len(data), target=target,
                                               byteStride=stride))
        self.blob += data
        return len(self.g.bufferViews) - 1

    def accessor(self, a: np.ndarray, ctype: int, kind: str, normalized: bool = False, target: int = 34962, minmax=False) -> int:
        """`a` (n × k); a VEC3 of 8- or 16-bit components is padded to 4 per vertex (glTF's strides are multiples of 4)."""
        a = np.ascontiguousarray(a)
        stride = None
        data = a
        if kind == "VEC3" and a.dtype.itemsize < 4:
            data = np.zeros((len(a), 4), a.dtype)
            data[:, :3] = a
            stride = 4 * a.dtype.itemsize
        acc = G.Accessor(bufferView=self.view(np.ascontiguousarray(data).tobytes(), target, stride), componentType=ctype,
                         count=len(a), type=kind, normalized=normalized or None)
        if minmax:
            acc.min = [float(x) for x in a.reshape(len(a), -1).min(axis=0)]
            acc.max = [float(x) for x in a.reshape(len(a), -1).max(axis=0)]
        self.g.accessors.append(acc)
        return len(self.g.accessors) - 1


def convert(textures, meshes, out_dir: Path) -> Path:
    o = Out()
    g = o.g
    g.samplers = [G.Sampler(magFilter=9729, minFilter=9987, wrapS=33071, wrapT=33071)]  # Clamp, as BloomGardenPartyMirror's
    for name, png in textures:
        g.images.append(G.Image(name=name, mimeType="image/png", bufferView=o.view(png)))
        g.textures.append(G.Texture(name=name, source=len(g.images) - 1, sampler=0))
    for m in meshes:
        pos = m["pos"].astype(np.float64) * FLIP
        lo, hi = pos.min(axis=0), pos.max(axis=0)
        # one scale for all three axes: a non-uniform one would bend the normals through the node's normal matrix
        mid, half = (lo + hi) / 2, max(float(((hi - lo) / 2).max()), 1e-6)
        q = np.round((pos - mid) / half * 32767).clip(-32767, 32767).astype("<i2")
        attrs = {"POSITION": o.accessor(q, SHORT, "VEC3", normalized=True, minmax=True)}
        nrm = m["nrm"].astype(np.float64) * FLIP
        nrm /= np.linalg.norm(nrm, axis=1, keepdims=True) + 1e-12
        attrs["NORMAL"] = o.accessor(np.round(nrm * 127).astype("i1"), BYTE, "VEC3", normalized=True)
        attrs["COLOR_0"] = o.accessor(m["col"], UBYTE, "VEC4", normalized=True)
        if "uv" in m:
            uv = m["uv"]
            if m["shading"] == 3 and uv.min() >= 0 and uv.max() <= 1:
                attrs["TEXCOORD_0"] = o.accessor(np.round(uv * 65535).astype("<u2"), USHORT, "VEC2", normalized=True)
            else:
                attrs["TEXCOORD_0"] = o.accessor(uv.astype("<f4"), FLOAT, "VEC2")
        if m["shading"] == 3:
            lc = m["uv1"]
            if lc[:, :3].max() > 2 or lc[:, 3].max() > 255:
                raise SystemExit(f"{m['name']}: a flower's light over 2 or cell over 255 (doesn't fit _LIGHTCELL's bytes)")
            b = np.empty((len(lc), 4), "u1")
            b[:, :3] = np.round(lc[:, :3] / 2 * 255)
            b[:, 3] = np.round(lc[:, 3])
            attrs["_LIGHTCELL"] = o.accessor(b, UBYTE, "VEC4")
        elif m["shading"] == 4:
            attrs["_CORNER"] = o.accessor(m["uv1"].astype("<f4"), FLOAT, "VEC4")
        tri = m["idx"].reshape(-1, 3)[:, [0, 2, 1]].reshape(-1)  # the winding back, with x mirrored
        it = UINT if len(pos) > 65535 else USHORT
        idx = o.accessor(tri.astype("<u4" if it == UINT else "<u2"), it, "SCALAR", target=34963)
        places = [CONJ @ p @ CONJ for p in m["places"]]
        extras = {"name": m["name"], "group": m["group"], "shading": m["shading"], "texture": m["texture"],
                  "collides": m["collides"], "cut": round(m["cut"], 6)}
        if places:
            extras["places"] = [[round(float(x), 5) for x in p.reshape(-1, order="F")] for p in places]
        g.meshes.append(G.Mesh(name=m["name"], primitives=[G.Primitive(attributes=G.Attributes(**attrs), indices=idx, mode=4)]))
        # the node undoes the quantization: position = mid + half × q / 32767 (its extras: GLTFLoader's userData)
        g.nodes.append(G.Node(name=m["name"], mesh=len(g.meshes) - 1, translation=[float(x) for x in mid], scale=[half] * 3,
                              extras=extras))
        g.scenes[0].nodes.append(len(g.nodes) - 1)
    g.buffers = [G.Buffer(byteLength=len(o.blob))]
    g.set_binary_blob(bytes(o.blob))
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / "bgp.glb"
    g.save_binary(str(path))
    from glb_webp_textures import convert as webp
    _, before, after, n = webp(str(path), str(path))
    print(f"{n} textures as lossless WebP: {before / 1e6:.1f} -> {after / 1e6:.1f} MB")
    return path


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("bgp", type=Path, help="hasu-campus's Local/bgp.bin (tools/make_bgp.py)")
    ap.add_argument("--out", type=Path, default=Path("public/assets/live/campus-mirror/bgp"))
    a = ap.parse_args()
    textures, meshes = read_bgp(a.bgp)
    path = convert(textures, meshes, a.out)
    print(f"{a.bgp}: {len(meshes)} pieces, {len(textures)} textures -> {path} ({path.stat().st_size / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()
